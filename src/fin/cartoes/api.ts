// src/fin/cartoes/api.ts
// -----------------------------------------------------------------------------
// CARTÕES DA EMPRESA — conversa com o banco (0330–0333). As contas puras
// (fatura, parcelas, limite, câmbio, CSV) ficam em ./contas.ts.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import type { StatusLanc } from "./contas";

export type TipoCartao = "credito" | "debito" | "virtual";
export type Bandeira = "visa" | "mastercard" | "elo" | "amex" | "hipercard" | "outra";
export type SetorPedido = "comercial" | "marketing" | "operacional" | "relacionamento" | "financeiro" | "administrativo";

export const NOME_TIPO: Record<TipoCartao, string> = { credito: "Crédito", debito: "Débito", virtual: "Virtual" };
export const NOME_BANDEIRA: Record<Bandeira, string> = { visa: "Visa", mastercard: "Mastercard", elo: "Elo", amex: "Amex", hipercard: "Hipercard", outra: "Outra" };
export const NOME_STATUS: Record<StatusLanc, string> = {
  provisionado: "Provisionado", realizado: "Realizado", conciliado: "Conciliado", cancelado: "Cancelado", estornado: "Estornado",
};
export const NOME_SETOR_PEDIDO: Record<SetorPedido, string> = {
  comercial: "Comercial", marketing: "Marketing", operacional: "Operacional", relacionamento: "Relacionamento", financeiro: "Financeiro", administrativo: "Administrativo",
};
export const TIPOS_AJUSTE: [string, string][] = [
  ["taxa", "Taxa"], ["iof", "IOF"], ["juros", "Juros"], ["anuidade", "Anuidade"], ["estorno", "Estorno (crédito)"], ["credito", "Outro crédito"], ["outro", "Outro"],
];

export interface Cadastro { id: string; nome: string; ordem: number; ativo: boolean }

export interface Cartao {
  id: string; apelido: string; banco: string | null; bandeira: Bandeira | null; final: string; titular: string; tipo: TipoCartao;
  pai_id: string | null; limite: number | null; dia_fechamento: number | null; dia_vencimento: number | null;
  centro_custo_padrao_id: string | null; responsavel_id: string | null; ativo: boolean; obs: string | null;
  conta_id: string; pai_apelido: string | null; pai_final: string | null; fechamento_dia: number | null; vencimento_dia: number | null;
  centro_custo_padrao_nome: string | null; responsavel_nome: string | null;
  limite_total: number | null; usado_realizado: number; usado_provisionado: number; disponivel: number | null;
  conta_limite: number | null; virtuais: number;
}

export interface Lancamento {
  id: string; cartao_id: string; data_compra: string; descricao: string; fornecedor: string | null;
  moeda: string; valor_moeda: number; cambio: number; iof_pct: number; valor_brl: number; parcelas: number;
  centro_custo_id: string; categoria_id: string | null; expedicao_id: string | null; expedicao_nome: string | null;
  pedido_por_id: string | null; pedido_setor: SetorPedido | null; solicitacao_id: string | null;
  status: StatusLanc; status_motivo: string | null; estouro_motivo: string | null; obs: string | null;
  criado_em: string; atualizado_em: string;
  cartao_apelido: string; cartao_final: string; cartao_tipo: TipoCartao; conta_id: string;
  centro_custo_nome: string | null; categoria_nome: string | null; pedido_por_nome: string | null; criado_por_nome: string | null;
  solicitacao_numero: number | null; solicitacao_titulo: string | null; solicitacao_status: string | null;
  parcelas_geradas: number; parcelas_conciliadas: number; primeira_fatura: string | null; primeiro_vencimento: string | null; anexos: number;
}

export interface ParcelaFatura {
  id: string; lancamento_id: string; numero: number; total: number; valor: number; fatura_id: string;
  conciliado: boolean; conciliado_em: string | null; valor_fatura: number | null; diferenca_motivo: string | null; conciliado_por_nome: string | null;
  cartao_id: string; cartao_apelido: string; cartao_final: string; data_compra: string; descricao: string; fornecedor: string | null;
  moeda: string; valor_moeda: number; status: StatusLanc; solicitacao_id: string | null;
  centro_custo_id: string; centro_custo_nome: string | null; categoria_id: string | null; categoria_nome: string | null;
  expedicao_id: string | null; expedicao_nome: string | null; pedido_setor: string | null;
  conta_id: string; competencia: string; fechamento: string; vencimento: string; fatura_pago_em: string | null;
}

export interface Fatura {
  id: string; cartao_id: string; competencia: string; fechamento: string; vencimento: string;
  pago_em: string | null; valor_pago: number | null; obs: string | null; pago_por_nome: string | null;
  cartao_apelido: string; cartao_final: string; cartao_banco: string | null; cartao_bandeira: string | null;
  itens: number; conciliados: number; provisionados: number;
  total_realizado: number; total_provisionado: number; diferenca_itens: number; total_ajustes: number; ajustes: number; total: number;
  anexos: number; situacao: "aberta" | "fechada" | "paga"; dias_para_vencer: number;
}

export interface Ajuste { id: string; fatura_id: string; tipo: string; descricao: string; valor: number; criado_em: string }
export interface Anexo { id: string; lancamento_id: string | null; fatura_id: string | null; path: string; nome: string; criado_em: string }
export interface Historico { id: number; entidade: string; registro_id: string; acao: string; mudancas: Record<string, unknown> | null; autor_nome: string | null; em: string }
export interface Pessoa { id: string; name: string; role: string; setores: string[] | null }

function falhou(e: { message: string } | null): void {
  if (!e) return;
  if (/fin_cart|fin_centros|fin_categorias|does not exist|schema cache/i.test(e.message) && /relation|schema cache|does not exist/i.test(e.message)) {
    throw new Error("Os cartões ainda não estão ligados no banco (faltam as migrations 0330–0333).");
  }
  throw new Error(e.message);
}

/** Lê tudo, em páginas de 1000 (o PostgREST corta em silêncio). */
async function todas<T>(montar: (de: number, ate: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await montar(de, de + 999);
    falhou(error);
    const pg = (data ?? []) as T[];
    out.push(...pg);
    if (pg.length < 1000) return out;
  }
}

// ── Cadastros ───────────────────────────────────────────────────────────────
export async function listarCentros(): Promise<Cadastro[]> {
  const { data, error } = await supabase.from("fin_centros_custo").select("id, nome, ordem, ativo").order("ordem").order("nome");
  falhou(error); return (data ?? []) as Cadastro[];
}
export async function listarCategorias(): Promise<Cadastro[]> {
  const { data, error } = await supabase.from("fin_categorias_gasto").select("id, nome, ordem, ativo").order("ordem").order("nome");
  falhou(error); return (data ?? []) as Cadastro[];
}
export async function salvarCadastro(tabela: "centros" | "categorias", c: { id?: string; nome: string; ordem?: number; ativo?: boolean }) {
  const t = tabela === "centros" ? "fin_centros_custo" : "fin_categorias_gasto";
  const linha = { nome: c.nome.trim(), ...(c.ordem !== undefined ? { ordem: c.ordem } : {}), ...(c.ativo !== undefined ? { ativo: c.ativo } : {}) };
  const { error } = c.id ? await supabase.from(t).update(linha).eq("id", c.id) : await supabase.from(t).insert(linha);
  if (error?.code === "23505") throw new Error("Já existe um com esse nome.");
  falhou(error);
}

export async function listarPessoas(): Promise<Pessoa[]> {
  const { data, error } = await supabase.from("qs_users").select("id, name, role, setores").eq("is_active", true).order("name");
  falhou(error); return (data ?? []) as Pessoa[];
}

// ── Cartões ─────────────────────────────────────────────────────────────────
export async function listarCartoes(): Promise<Cartao[]> {
  const { data, error } = await supabase.from("fin_cartoes_v").select("*").order("ativo", { ascending: false }).order("apelido");
  falhou(error);
  return ((data ?? []) as Cartao[]).map((c) => ({
    ...c, limite: c.limite === null ? null : Number(c.limite), limite_total: c.limite_total === null ? null : Number(c.limite_total),
    usado_realizado: Number(c.usado_realizado ?? 0), usado_provisionado: Number(c.usado_provisionado ?? 0),
    disponivel: c.disponivel === null ? null : Number(c.disponivel), conta_limite: c.conta_limite === null ? null : Number(c.conta_limite),
  }));
}

export type CartaoForm = Pick<Cartao, "apelido" | "banco" | "bandeira" | "final" | "titular" | "tipo" | "pai_id" | "limite" | "dia_fechamento" | "dia_vencimento" | "centro_custo_padrao_id" | "responsavel_id" | "ativo" | "obs">;
export async function salvarCartao(id: string | null, c: CartaoForm) {
  const { error } = id ? await supabase.from("fin_cartoes").update(c).eq("id", id) : await supabase.from("fin_cartoes").insert(c);
  if (error && /row-level security/i.test(error.message)) throw new Error("Só quem configura o Financeiro (gestor ou admin) cadastra cartão e limite.");
  falhou(error);
}

// ── Lançamentos ─────────────────────────────────────────────────────────────
export interface FiltroLanc { de?: string; ate?: string; cartao?: string; centro?: string; status?: StatusLanc | ""; expedicao?: string }
export async function listarLancamentos(f: FiltroLanc = {}): Promise<Lancamento[]> {
  const linhas = await todas<Lancamento>((de, ate) => {
    let q = supabase.from("fin_cartao_lancamentos_v").select("*");
    if (f.de) q = q.gte("data_compra", f.de);
    if (f.ate) q = q.lte("data_compra", f.ate);
    if (f.cartao) q = q.eq("cartao_id", f.cartao);
    if (f.centro) q = q.eq("centro_custo_id", f.centro);
    if (f.status) q = q.eq("status", f.status);
    if (f.expedicao) q = q.eq("expedicao_id", f.expedicao);
    return q.order("data_compra", { ascending: false }).order("id").range(de, ate);
  });
  return linhas.map((l) => ({ ...l, valor_moeda: Number(l.valor_moeda), valor_brl: Number(l.valor_brl), cambio: Number(l.cambio), iof_pct: Number(l.iof_pct) }));
}

export async function lancamentosDoPedido(solIds: string[]): Promise<Pick<Lancamento, "id" | "solicitacao_id" | "status" | "cartao_apelido" | "cartao_final" | "valor_brl">[]> {
  if (!solIds.length) return [];
  const { data, error } = await supabase.from("fin_cartao_lancamentos_v").select("id, solicitacao_id, status, cartao_apelido, cartao_final, valor_brl").in("solicitacao_id", solIds);
  falhou(error); return (data ?? []) as never;
}

export type LancForm = Pick<Lancamento, "cartao_id" | "data_compra" | "descricao" | "fornecedor" | "moeda" | "valor_moeda" | "cambio" | "iof_pct" | "parcelas"
  | "centro_custo_id" | "categoria_id" | "expedicao_id" | "pedido_por_id" | "pedido_setor" | "solicitacao_id" | "status" | "status_motivo" | "estouro_motivo" | "obs">;

/** Grava (novo ou edição) e devolve o id. Erro do limite começa com "LIMITE:". */
export async function salvarLancamento(id: string | null, l: LancForm): Promise<string> {
  // valor_brl é calculado pelo banco; manda um provisório só pra passar o not null.
  const linha = { ...l, valor_brl: l.valor_moeda };
  const r = id
    ? await supabase.from("fin_cartao_lancamentos").update(linha).eq("id", id).select("id").single()
    : await supabase.from("fin_cartao_lancamentos").insert(linha).select("id").single();
  falhou(r.error);
  return (r.data as { id: string }).id;
}

export async function mudarStatus(id: string, status: StatusLanc, motivo?: string) {
  const { error } = await supabase.from("fin_cartao_lancamentos").update({ status, status_motivo: motivo ?? null }).eq("id", id);
  falhou(error);
}

export async function concluirPedido(lancId: string) {
  const { error } = await supabase.rpc("fin_cartao_concluir_pedido", { p_lanc: lancId });
  falhou(error);
}

export async function historicoDe(registroId: string): Promise<Historico[]> {
  const { data, error } = await supabase.from("fin_cartao_historico").select("id, entidade, registro_id, acao, mudancas, autor_nome, em")
    .or(`registro_id.eq.${registroId},lancamento_id.eq.${registroId}`).order("em", { ascending: false }).limit(100);
  falhou(error); return (data ?? []) as Historico[];
}

// ── Faturas, parcelas, ajustes ──────────────────────────────────────────────
export async function listarFaturas(f: { cartao?: string; de?: string; ate?: string } = {}): Promise<Fatura[]> {
  let q = supabase.from("fin_cartao_faturas_v").select("*");
  if (f.cartao) q = q.eq("cartao_id", f.cartao);
  if (f.de) q = q.gte("competencia", f.de);
  if (f.ate) q = q.lte("competencia", f.ate);
  const { data, error } = await q.order("vencimento", { ascending: true }).limit(1000);
  falhou(error);
  return ((data ?? []) as Fatura[]).map((x) => ({
    ...x, total: Number(x.total), total_realizado: Number(x.total_realizado), total_provisionado: Number(x.total_provisionado),
    total_ajustes: Number(x.total_ajustes), diferenca_itens: Number(x.diferenca_itens), valor_pago: x.valor_pago === null ? null : Number(x.valor_pago),
  }));
}

export async function listarParcelas(f: { fatura?: string; lancamento?: string; de?: string; ate?: string } = {}): Promise<ParcelaFatura[]> {
  const linhas = await todas<ParcelaFatura>((de, ate) => {
    let q = supabase.from("fin_cartao_parcelas_v").select("*");
    if (f.fatura) q = q.eq("fatura_id", f.fatura);
    if (f.lancamento) q = q.eq("lancamento_id", f.lancamento);
    if (f.de) q = q.gte("competencia", f.de);
    if (f.ate) q = q.lte("competencia", f.ate);
    return q.order("competencia").order("data_compra").order("id").range(de, ate);
  });
  return linhas.map((p) => ({ ...p, valor: Number(p.valor), valor_fatura: p.valor_fatura === null ? null : Number(p.valor_fatura) }));
}

export async function conciliar(parcelaId: string, ok: boolean, valorFatura?: number | null, motivo?: string) {
  const { error } = await supabase.rpc("fin_cartao_conciliar", { p_parcela: parcelaId, p_ok: ok, p_valor_fatura: valorFatura ?? null, p_motivo: motivo || null });
  falhou(error);
}

export async function acaoFatura(faturaId: string, acao: "pagar" | "desfazer", p: { data?: string; valor?: number | null; obs?: string } = {}) {
  const { error } = await supabase.rpc("fin_cartao_fatura_acao", { p_fatura: faturaId, p_acao: acao, p_data: p.data || null, p_valor: p.valor ?? null, p_obs: p.obs || null });
  falhou(error);
}

export async function listarAjustes(faturaId: string): Promise<Ajuste[]> {
  const { data, error } = await supabase.from("fin_cartao_fatura_ajustes").select("id, fatura_id, tipo, descricao, valor, criado_em").eq("fatura_id", faturaId).order("criado_em");
  falhou(error); return ((data ?? []) as Ajuste[]).map((a) => ({ ...a, valor: Number(a.valor) }));
}
export async function criarAjuste(a: { fatura_id: string; tipo: string; descricao: string; valor: number }) {
  const { error } = await supabase.from("fin_cartao_fatura_ajustes").insert(a);
  falhou(error);
}
export async function apagarAjuste(id: string) {
  const { error } = await supabase.from("fin_cartao_fatura_ajustes").delete().eq("id", id);
  falhou(error);
}

// ── Anexos (bucket privado fin-cartoes; pasta = id do gasto ou da fatura) ──
const BUCKET = "fin-cartoes";
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic", "image/heif": "heif", "application/pdf": "pdf" };
export const ACEITA_ARQUIVO = "application/pdf,image/png,image/jpeg,image/webp,image/heic,image/heif";

export async function listarAnexos(dono: { lancamento?: string; fatura?: string }): Promise<Anexo[]> {
  let q = supabase.from("fin_cartao_anexos").select("id, lancamento_id, fatura_id, path, nome, criado_em");
  q = dono.lancamento ? q.eq("lancamento_id", dono.lancamento) : q.eq("fatura_id", dono.fatura ?? "");
  const { data, error } = await q.order("criado_em");
  falhou(error); return (data ?? []) as Anexo[];
}

export async function anexar(dono: { lancamento?: string; fatura?: string }, arquivo: File) {
  if (arquivo.size > 15 * 1024 * 1024) throw new Error(`"${arquivo.name}" passa de 15 MB.`);
  if (!EXT[arquivo.type]) throw new Error(`"${arquivo.name}": mande PDF ou foto (JPG, PNG, WEBP, HEIC).`);
  const pasta = dono.lancamento ?? dono.fatura;
  const path = `${pasta}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${EXT[arquivo.type]}`;
  const up = await supabase.storage.from(BUCKET).upload(path, arquivo, { contentType: arquivo.type, upsert: false });
  if (up.error) throw new Error(`"${arquivo.name}" não subiu: ${up.error.message}`);
  const { error } = await supabase.rpc("fin_cartao_anexar", { p_lanc: dono.lancamento ?? null, p_fatura: dono.fatura ?? null, p_path: path, p_nome: arquivo.name });
  if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message); }
}

export async function abrirAnexo(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) throw new Error("Não consegui abrir o arquivo.");
  return data.signedUrl;
}
