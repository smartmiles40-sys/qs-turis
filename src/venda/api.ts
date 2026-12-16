// src/venda/api.ts
// -----------------------------------------------------------------------------
// SUBIR VENDA (0214, Bruno 28/10/2026) — o banco por trás da tela única de
// venda (Closer, Relacionamento e Operacional usam a mesma, src/venda/SubirVenda.tsx).
//
//   • exp_vagas_para_venda(p_venda?) — expedições à venda + vagas (pax_planejados − pagantes ativos
//     − os que esperam na fila do espelho, 0368); com p_venda, quantos já são desta venda;
//   • exp_passageiros_para_quarto — quem já está na expedição, pra "divide o quarto com";
//   • exp_vagas_ajustar           — o Ops abre vaga, com motivo registrado;
//   • venda_subir(p)              — grava tudo numa transação: pessoa (rel_clientes),
//     cabeçalho (qs_vendas), itens (qs_venda_itens) e passageiros da expedição.
//
// O Bitrix NÃO é chamado aqui: a venda do closer continua indo pro Bitrix pela
// pré-venda da 0207 (marcarPreVenda em src/closer/vendaItens.ts).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { erroAmigavel } from "@/closer/lib";
import { novaChave, type TipoItem } from "@/propostas/lib";
import { itemDoBanco, type ItemVenda } from "@/closer/vendaItens";
import { lerPessoa, pessoaDoLead, type Pessoa } from "@/clientes/cadastro/api";
import {
  lerValor, pagamentoDaVenda, viajanteVazio,
  type PagamentoVenda, type PaxLinha, type PessoaVenda, type Viajante,
} from "./vendaRegras";
import { familiaParaPayload, lerCancelamento, lerVendaDoContrato, linhasParaPayload, type ContratoDoCartao, type PaxAtivo, type ResultadoCancelamento, type VendaDoContrato } from "./vendaFinal";
import { condicaoDe, extrasParaPayload, vinculoDeValido } from "./vendaRegras";
import { comTrechos, dadosParaBanco, lerTrechos } from "./iata";
import { semAcento } from "@/lib/semAcento";

export type OrigemVenda = "closer" | "rel" | "ops";

export interface ExpedicaoVaga {
  id: string;
  codigo: string;
  nome: string;
  destino: string | null;
  data_embarque: string | null;
  data_retorno: string | null;
  status: string;
  /** Preço de tabela por pessoa COM aéreo (o Operacional cadastra). */
  preco_venda_brl: number | null;
  /** Preço de tabela por pessoa SEM aéreo (0220). A exp_vagas_para_venda ainda não devolve: ver listarExpedicoesParaVenda. */
  preco_sem_aereo_brl?: number | null;
  /** 0444: preço de fechamento em call (condição especial). */
  preco_call_brl?: number | null;
  /** 0529: sem aéreo de quem fecha em call. */
  preco_sem_aereo_call_brl?: number | null;
  pax_planejados: number;
  ocupados: number;
  vagas: number;
  /** 0368: quantos dos ocupados ainda esperam a troca do sistema (fila do espelho). Ausente = banco sem a 0368. */
  na_fila?: number;
  /** 0368: com a venda informada, quantos ocupados já são DESTA venda (tabela ou fila). Ausente = banco sem a 0368. */
  desta_venda?: number;
  /** 0426: turmas da expedição (vazio = expedição de turma única). Ausente = banco sem a 0426. */
  grupos?: GrupoExpedicao[];
}

/** 0426: turma da expedição (G1/G2… ou subgrupo de voo), com datas e lugares próprios. */
export interface GrupoExpedicao {
  id: string; nome: string; data_embarque: string | null; data_retorno: string | null;
  pax_planejados: number | null; ocupados: number;
}

export interface PaxParaQuarto { id: string; nome: string; quarto_desejado: string | null; tem_par: boolean; venda_id: string | null }

// Tipos e regras puras moram em ./vendaRegras (testadas no node); aqui só reexporta.
export {
  lerValor, mostrarValor, pagamentoVendaVazio, pessoaVazia,
  type PagamentoVenda, type PessoaVenda, type Viajante, type VinculoViajante,
} from "./vendaRegras";

/** Viajante novo na tela (o comprador ou quem vai junto). */
export const viajanteNovo = (comprador = false, nome = ""): Viajante => viajanteVazio(comprador, nome, novaChave());

// ── Leitura ────────────────────────────────────────────────────────────────
/** vendaId (0368): a lista já diz quantos ocupados são desta venda — reabrir não trava na vaga dela mesma. */
export async function listarExpedicoesParaVenda(vendaId?: string | null): Promise<ExpedicaoVaga[]> {
  let { data, error } = vendaId
    ? await supabase.rpc("exp_vagas_para_venda", { p_venda: vendaId })
    : await supabase.rpc("exp_vagas_para_venda");
  // Banco ainda sem a 0368 (função sem parâmetro): pede sem a venda.
  if (error && vendaId) ({ data, error } = await supabase.rpc("exp_vagas_para_venda"));
  if (error) throw new Error(/exp_vagas_para_venda/.test(error.message) ? "A lista de vagas ainda não está ligada no banco (falta aplicar a 0214)." : error.message);
  const lista = ((data ?? []) as ExpedicaoVaga[]).map((e) => ({
    ...e, pax_planejados: Number(e.pax_planejados) || 0, ocupados: Number(e.ocupados) || 0, vagas: Number(e.vagas) || 0,
    ...(e.na_fila != null ? { na_fila: Number(e.na_fila) || 0 } : {}),
    ...(e.desta_venda != null ? { desta_venda: Number(e.desta_venda) || 0 } : {}),
    grupos: Array.isArray(e.grupos) ? e.grupos.map((g) => ({
      ...g, pax_planejados: g.pax_planejados != null ? Number(g.pax_planejados) : null, ocupados: Number(g.ocupados) || 0,
    })) : [],
  }));
  // Preço SEM aéreo (0220): a RPC da 0214 não devolve. Quem tem acesso às Expedições
  // (Ops) lê direto; o closer não enxerga a tabela (RLS exp_tem_acesso) e fica sem —
  // até a RPC passar a devolver a coluna (SQL proposto no relatório de 09/11).
  const faltam = lista.filter((e) => !("preco_sem_aereo_brl" in e)).map((e) => e.id);
  if (faltam.length) {
    const { data: px } = await supabase.from("expedicoes").select("id, preco_sem_aereo_brl").in("id", faltam);
    const mapa = new Map(((px ?? []) as { id: string; preco_sem_aereo_brl: number | string | null }[]).map((r) => [r.id, r.preco_sem_aereo_brl]));
    for (const e of lista) if (!("preco_sem_aereo_brl" in e)) e.preco_sem_aereo_brl = mapa.get(e.id) != null ? Number(mapa.get(e.id)) : null;
  }
  for (const e of lista) {
    e.preco_venda_brl = e.preco_venda_brl != null ? Number(e.preco_venda_brl) : null;
    e.preco_sem_aereo_brl = e.preco_sem_aereo_brl != null ? Number(e.preco_sem_aereo_brl) : null;
    e.preco_call_brl = e.preco_call_brl != null ? Number(e.preco_call_brl) : null;
    e.preco_sem_aereo_call_brl = e.preco_sem_aereo_call_brl != null ? Number(e.preco_sem_aereo_call_brl) : null;
  }
  return lista;
}

// ── Reabrir a venda: o que já foi gravado ──────────────────────────────────
export interface VendaGravada {
  id: string;
  cliente_id: string | null;
  pagamento: PagamentoVenda;
  condicao_especial: boolean;
  condicao_obs: string;
  observacoes: string;
  atualizado_em: string | null;
  /** Sprint final (0356+): null = banco ainda sem a coluna (a tela deduz do cartão). */
  estado: string | null;
  obs_financeiro: string;
  rascunho: unknown;
  /** Linhas de qs_venda_pagamentos; null = tabela ainda não existe (usa o `pagamento` antigo). */
  pagamentos: unknown[] | null;
  /** 0423: quem cuida no Relacionamento (null = fila sem dono). undefined = banco sem a coluna. */
  rel_responsavel_id?: string | null;
  /** 30/11 (vendaPorId): de onde veio, o cartão do closer ligado e a viagem. */
  origem?: string | null;
  negocio_id?: string | null;
  viagem_id?: string | null;
  /** 0437: quem vendeu (Ops/Rel escolhem). undefined = banco sem a coluna. */
  vendedor_id?: string | null;
}

/** O banco já tem o modelo da sprint final (qs_vendas.estado)? Uma consulta por sessão. */
let modeloNovo: Promise<boolean> | null = null;
export function temModeloNovo(): Promise<boolean> {
  if (!modeloNovo) {
    modeloNovo = Promise.resolve(supabase.from("qs_vendas").select("estado").limit(1))
      .then(({ error }) => !error)
      .catch(() => false);
  }
  return modeloNovo;
}

type Extras = Pick<VendaGravada, "estado" | "obs_financeiro" | "rascunho" | "pagamentos" | "rel_responsavel_id" | "vendedor_id">;
/** Colunas/tabelas novas da sprint final, lidas à parte: banco sem a migration devolve o "jeito antigo". */
async function extrasDaVenda(vendaId: string): Promise<Extras> {
  const out: Extras = { estado: null, obs_financeiro: "", rascunho: null, pagamentos: null };
  const { data: v, error: e1 } = await supabase.from("qs_vendas").select("estado, obs_financeiro, rascunho").eq("id", vendaId).maybeSingle();
  if (!e1 && v) {
    const r = v as Record<string, unknown>;
    out.estado = (r.estado as string | null) ?? null;
    out.obs_financeiro = (r.obs_financeiro as string | null) ?? "";
    out.rascunho = r.rascunho ?? null;
  }
  const { data: pg, error: e2 } = await supabase.from("qs_venda_pagamentos").select("ordem, forma, valor, data, parcelas, obs").eq("venda_id", vendaId).order("ordem");
  if (!e2) out.pagamentos = (pg ?? []) as unknown[];
  // 0423: à parte — banco sem a coluna só não traz o dono.
  const { data: rr, error: e3 } = await supabase.from("qs_vendas").select("rel_responsavel_id").eq("id", vendaId).maybeSingle();
  if (!e3 && rr) out.rel_responsavel_id = ((rr as { rel_responsavel_id: string | null }).rel_responsavel_id) ?? null;
  // 0437: quem vendeu — à parte (banco sem a coluna só não traz).
  const { data: vd, error: e4 } = await supabase.from("qs_vendas").select("vendedor_id").eq("id", vendaId).maybeSingle();
  if (!e4 && vd) out.vendedor_id = ((vd as { vendedor_id: string | null }).vendedor_id) ?? null;
  return out;
}

const COLS_VENDA = "id, cliente_id, pagamento, condicao_especial, condicao_obs, observacoes, atualizado_em, origem, negocio_id, viagem_id";
function vendaDaLinha(r: Record<string, unknown>): Omit<VendaGravada, keyof Extras> {
  return {
    id: r.id as string, cliente_id: (r.cliente_id as string | null) ?? null,
    pagamento: pagamentoDaVenda(r.pagamento),
    condicao_especial: !!r.condicao_especial,
    condicao_obs: (r.condicao_obs as string | null) ?? "",
    observacoes: (r.observacoes as string | null) ?? "",
    atualizado_em: (r.atualizado_em as string | null) ?? null,
    origem: (r.origem as string | null) ?? null,
    negocio_id: (r.negocio_id as string | null) ?? null,
    viagem_id: (r.viagem_id as string | null) ?? null,
  };
}

/** A venda (qs_vendas) já confirmada deste cartão do closer — pra reabrir sem zerar pagamento/condição/observações. */
export async function vendaDoNegocio(negocioId: string): Promise<VendaGravada | null> {
  const { data, error } = await supabase.from("qs_vendas")
    .select(COLS_VENDA)
    .eq("negocio_id", negocioId).order("criado_em", { ascending: false }).limit(1).maybeSingle();
  if (error) {
    if (/qs_vendas/.test(error.message)) return null; // banco sem a 0214
    throw new Error(error.message);
  }
  if (!data) return null;
  const r = data as Record<string, unknown>;
  return { ...vendaDaLinha(r), ...(await extrasDaVenda(r.id as string)) } as VendaGravada;
}

/** 30/11: QUALQUER venda pelo id (Rel/Ops corrigindo; o RLS de qs_vendas deixa Rel/Ops/Fin/gestão lerem). */
export async function vendaPorId(vendaId: string): Promise<VendaGravada | null> {
  const { data, error } = await supabase.from("qs_vendas").select(COLS_VENDA).eq("id", vendaId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return { ...vendaDaLinha(data as Record<string, unknown>), ...(await extrasDaVenda(vendaId)) } as VendaGravada;
}

/** Itens de uma venda pelo id (venda sem cartão; com cartão, use listarItensDaVenda(negocio)). */
export async function itensDaVenda(vendaId: string): Promise<ItemVenda[]> {
  const { data, error } = await supabase.from("qs_venda_itens").select("*").eq("venda_id", vendaId).order("ordem");
  if (error) throw new Error(error.message);
  return ((data ?? []) as Record<string, unknown>[]).map(itemDoBanco);
}

/**
 * A ficha única de quem comprou (rel_clientes, via cad_ler_pessoa — que já checa
 * quem pode ver: o closer vê a ficha ligada ao lead dele). Ordem: a ficha da venda
 * gravada → a ficha ligada ao lead (qs_leads.cliente_id). Sem ficha ou sem acesso: null.
 */
export async function fichaDoComprador(p: { clienteId?: string | null; leadId?: string | null }): Promise<Pessoa | null> {
  let id = p.clienteId ?? null;
  if (!id && p.leadId) id = (await pessoaDoLead(p.leadId).catch(() => null))?.clienteId ?? null;
  if (!id) return null;
  return lerPessoa(id).catch(() => null);
}

/** Linhas de `passageiros` ligadas aos itens da venda (só quem tem acesso às Expedições enxerga; o resto recebe []). */
export async function passageirosDosItens(itemIds: string[]): Promise<Record<string, PaxLinha[]>> {
  if (!itemIds.length) return {};
  const { data, error } = await supabase.from("passageiros")
    .select("id, venda_item_id, cliente_id, nome_completo, telefone, email, cpf, data_nascimento, valor_contratado_brl, valor_pago_brl, aereo_incluso, condicao_pagamento, quarto_desejado, quarto_par_id, acompanhante_dividir_com, status_reserva, grupo_id")
    .in("venda_item_id", itemIds);
  if (error) return {};
  const out: Record<string, PaxLinha[]> = {};
  for (const r of (data ?? []) as (PaxLinha & { venda_item_id: string })[]) (out[r.venda_item_id] ??= []).push(r);
  return out;
}

export async function passageirosParaQuarto(expedicaoId: string): Promise<PaxParaQuarto[]> {
  const { data, error } = await supabase.rpc("exp_passageiros_para_quarto", { p_exp: expedicaoId });
  if (error) return [];
  return (data ?? []) as PaxParaQuarto[];
}

/** 30/11 (0437): quem já está ATIVO na expedição — pra não contar contra a vaga e pra escolher da lista. [] = sem acesso/banco antigo. */
export async function passageirosAtivos(expedicaoId: string): Promise<PaxAtivo[]> {
  const { data, error } = await supabase.rpc("exp_passageiros_ativos", { p_expedicao: expedicaoId });
  if (error) return [];
  return ((data ?? []) as PaxAtivo[]).map((p) => ({ ...p, valor_contratado_brl: p.valor_contratado_brl != null ? Number(p.valor_contratado_brl) : null }));
}

export interface ResumoVendaLead {
  venda_id: string; estado: string; total: number; consolidada_em: string | null;
  itens: { tipo: string; descricao: string; valor: number | null }[];
}
/** 30/11 (0437): a venda ativa do cartão do closer ligado ao lead (pro SDR ver). null = nenhuma ou banco antigo. */
export async function vendaResumoDoLead(leadId: string): Promise<ResumoVendaLead | null> {
  const { data, error } = await supabase.rpc("venda_resumo_do_lead", { p_lead_id: leadId });
  if (error || !data || typeof data !== "object") return null;
  const o = data as Partial<ResumoVendaLead>;
  if (!o.venda_id) return null;
  return {
    venda_id: o.venda_id, estado: String(o.estado ?? ""), total: Number(o.total) || 0, consolidada_em: o.consolidada_em ?? null,
    itens: Array.isArray(o.itens)
      ? o.itens.map((i) => ({ tipo: String(i?.tipo ?? ""), descricao: String(i?.descricao ?? ""), valor: i?.valor != null ? Number(i.valor) : null }))
      : [],
  };
}

export interface VendaReservadaFin {
  venda_id: string; cliente_nome: string | null; origem: string | null; total: number; reservada_em: string | null;
  obs_financeiro: string | null; pagamentos: unknown[]; expedicao: string | null;
}
/** 30/11 (0437): vendas reservadas que ainda não têm plano no Financeiro. */
export async function vendasReservadasFin(): Promise<VendaReservadaFin[]> {
  const { data, error } = await supabase.rpc("fin_vendas_reservadas");
  if (error) {
    if (semFuncao(error.message, "fin_vendas_reservadas")) throw new Error("A lista de vendas reservadas ainda não está ligada no banco (falta aplicar a 0437).");
    throw new Error(error.message);
  }
  return ((data ?? []) as VendaReservadaFin[]).map((v) => ({ ...v, total: Number(v.total) || 0, pagamentos: Array.isArray(v.pagamentos) ? v.pagamentos : [] }));
}

/** 30/11: quem pode ser "Quem vendeu" (usuários ativos). */
export async function usuariosAtivos(): Promise<{ id: string; name: string; role: string }[]> {
  const { data, error } = await supabase.from("qs_users").select("id, name, role").eq("is_active", true).order("name");
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; name: string; role: string }[];
}

export interface CartaoParaLigar { id: string; nome: string; closer: string | null; etapa: string | null }
/**
 * 30/11: cartões ABERTOS do closer pra ligar a venda do Ops/Rel (busca pelo nome do cliente).
 * Tenta a RPC `venda_cartoes_abertos(p_busca)` (Rel/Ops não leem qs_closer_negocios pelo RLS);
 * sem ela, lê direto (só a gestão enxerga).
 */
export async function cartoesParaLigar(busca: string): Promise<CartaoParaLigar[]> {
  const q = busca.trim();
  if (q.length < 3) return [];
  const r = await supabase.rpc("venda_cartoes_abertos", { p_busca: q });
  if (!r.error) return ((r.data ?? []) as CartaoParaLigar[]).slice(0, 20);
  const { data, error } = await supabase.from("qs_closer_negocios")
    .select("id, etapa, lead:qs_leads!inner(full_name, first_name, last_name), closer:qs_users!qs_closer_negocios_closer_id_fkey(name)")
    .is("arquivado_em", null).not("etapa", "in", "(perdido,venda_cancelada)")
    .ilike("lead.full_name_busca", `%${semAcento(q)}%`).limit(20);
  if (error) return [];
  type Linha = { id: string; etapa: string | null; lead: { full_name: string | null; first_name: string | null; last_name: string | null } | null; closer: { name: string | null } | null };
  return ((data ?? []) as unknown as Linha[]).map((n) => ({
    id: n.id, etapa: n.etapa, closer: n.closer?.name ?? null,
    nome: n.lead?.full_name || [n.lead?.first_name, n.lead?.last_name].filter(Boolean).join(" ") || "Sem nome",
  }));
}

/** 30/11: datas da viagem do Rel (venda lançada de dentro dela). null = sem acesso/sem datas. */
export async function datasDaViagem(viagemId: string): Promise<{ inicio: string; fim: string | null } | null> {
  const { data, error } = await supabase.from("rel_viagens").select("data_embarque, data_retorno").eq("id", viagemId).maybeSingle();
  if (error || !data) return null;
  const r = data as { data_embarque: string | null; data_retorno: string | null };
  return r.data_embarque ? { inicio: r.data_embarque.slice(0, 10), fim: r.data_retorno ? r.data_retorno.slice(0, 10) : null } : null;
}

// ── Ops: abrir vaga ────────────────────────────────────────────────────────
export async function ajustarVagas(expedicaoId: string, novo: number, motivo: string): Promise<{ vagas: number }> {
  const { data, error } = await supabase.rpc("exp_vagas_ajustar", { p_exp: expedicaoId, p_novo: novo, p_motivo: motivo });
  if (error) throw new Error(erroDaVenda(error));
  return data as { vagas: number };
}

// ── Gravar ─────────────────────────────────────────────────────────────────
export interface PayloadVenda {
  origem: OrigemVenda;
  negocio_id?: string | null;
  viagem_id?: string | null;
  cliente: PessoaVenda;
  itens: ItemVenda[];
  /** Viajantes por item de expedição (chave = ItemVenda.k). */
  viajantes: Record<string, Viajante[]>;
  pagamento: PagamentoVenda;
  condicao_especial: boolean;
  condicao_obs: string;
  observacoes: string;
  /** Sprint final: linhas de pagamento (soma = total), obs pro Financeiro, ação e o rascunho da tela. */
  pagamentos?: ReturnType<typeof linhasParaPayload>;
  obs_financeiro?: string;
  acao?: "salvar" | "reservar";
  rascunho?: unknown;
  /** Rel/Ops: re-salvar na mesma janela atualiza a mesma venda (a RPC ignora se não souber). */
  venda_id?: string | null;
  /** 0423: quem cuida no Relacionamento. undefined = não mexe; null/"" = fila sem dono. */
  rel_responsavel_id?: string | null;
  /** 0437: quem vendeu (Ops/Rel). undefined = não manda. */
  vendedor_id?: string | null;
}

export interface ResultadoVenda {
  venda_id: string; cliente_id: string; itens: number; passageiros: number; total: number;
  /** 0351: quantas pessoas a venda tem (titular + família) e, se a pasta falhou, o porquê (a venda gravou). */
  pessoas?: number; familia_erro?: string | null;
  /** Sprint final: estado depois de gravar (negociacao/reservada/consolidada). Ausente = RPC antiga. */
  estado?: string;
}

/** Monta o jsonb que a venda_subir espera (ver o cabeçalho da 0214). */
export function montarPayload(p: PayloadVenda, nomeDoItem: (i: ItemVenda) => string) {
  const itens = p.itens.map((i) => ({
    id: i.id ?? null, tipo: i.tipo, nome: i.nome.trim() || nomeDoItem(i),
    data_inicio: i.data_inicio || null, data_fim: i.data_fim || null,
    // Só o que tem valor; trechos do aéreo viram array no formato de rel_viagem_trechos (src/venda/iata.ts).
    dados: dadosParaBanco(i.dados), passageiros: i.passageiros.filter((x) => x.nome.trim()),
    valor: i.valor, custo: i.custo, fornecedor: i.fornecedor,
  }));
  // 0351: viajantes de QUALQUER item que tenha a lista (expedição sempre; os outros
  // só quando o closer pôs "Quem viaja") — a venda_subir grava a família (qs_venda_pessoas).
  const viajantes = p.itens.flatMap((i, n) => (i.tipo !== "expedicao" && !(p.viajantes[i.k]?.length)) ? [] : (p.viajantes[i.k] ?? []).map((v) => ({
    chave: v.chave, item: n + 1, comprador: v.comprador,
    nome: v.comprador ? p.cliente.nome : v.nome, telefone: v.telefone || null, cpf: v.cpf || null,
    // email/cpf: a venda_subir já completa a ficha (só o vazio). nascimento/vinculo: a 0214
    // ainda ignora (SQL proposto em 09/11); vão no json do item enquanto isso.
    email: v.comprador ? null : v.email.trim() || null, nascimento: v.comprador ? null : v.nascimento || null,
    // 30/11: passaporte de quem vai junto (o do comprador vai em `cliente`). A venda_subir repassa pra ficha (0437).
    passaporte: v.comprador ? null : (v.passaporte ?? "").trim() || null,
    passaporte_validade: v.comprador ? null : v.passaporte_validade || null,
    vinculo: v.comprador ? null : v.vinculo || null, cliente_id: v.comprador ? null : v.cliente_id || null,
    // 02/12 (0445): de quem é o vínculo (chave de outra pessoa desta lista; null = titular) +
    // o que veio da busca na hora (contato do Bitrix, RG, endereço — a ficha só completa o vazio).
    vinculo_de_chave: v.comprador ? null : vinculoDeValido(v, p.viajantes[i.k] ?? []) || null,
    ...(v.comprador ? {} : extrasParaPayload(v.extras)),
    valor_contratado: lerValor(v.valor_contratado), valor_pago: lerValor(v.valor_pago) ?? 0,
    aereo_incluso: i.tipo === "expedicao" ? v.aereo_incluso : null, quarto_desejado: v.quarto_desejado || null,
    // 0444: qual preço da tabela (padrão / em call / sem aéreo) — a venda_subir grava em condicao_pagamento.
    condicao: i.tipo === "expedicao" ? condicaoDe(v) : null,
    divide_com_chave: v.divide.startsWith("v:") ? v.divide.slice(2) : null,
    divide_com_passageiro_id: v.divide.startsWith("p:") ? v.divide.slice(2) : null,
    divide_com_nome: v.divide === "t" ? v.divide_nome : null,
    responsavel_chave: v.comprador ? null : v.responsavel || null,
    // 0426: turma só desta pessoa (vazio = a do item, dados.grupo_id).
    grupo_id: i.tipo === "expedicao" ? v.grupo_id || null : null,
  })));
  const pg = p.pagamento;
  return {
    origem: p.origem, negocio_id: p.negocio_id ?? null, viagem_id: p.viagem_id ?? null,
    cliente: (({ extras, ...c }) => ({ ...c, ...extrasParaPayload(extras), id: c.id || null, passaporte_validade: c.passaporte_validade || null }))(p.cliente),
    itens, viajantes,
    pagamento: {
      forma: pg.forma, condicao: pg.condicao,
      entrada: pg.condicao === "entrada" ? lerValor(pg.entrada) : null,
      entrada_data: pg.condicao === "entrada" ? pg.entrada_data || null : null,
      parcelas: pg.condicao === "avista" ? 1 : Number(pg.parcelas) || null,
      primeira_parcela: pg.condicao === "avista" ? null : pg.primeira_parcela || null,
      obs: pg.obs.trim() || null,
    },
    condicao_especial: p.condicao_especial,
    condicao_obs: p.condicao_especial ? p.condicao_obs.trim() : null,
    observacoes: p.observacoes.trim() || null,
    // Sprint final (docs/SUBIR-VENDA-FINAL.md) — a venda_subir antiga ignora estes campos.
    ...(p.pagamentos ? { pagamentos: p.pagamentos } : {}),
    ...(p.obs_financeiro != null ? { obs_financeiro: p.obs_financeiro.trim() || null } : {}),
    ...(p.acao ? { acao: p.acao } : {}),
    ...(p.rascunho !== undefined ? { rascunho: p.rascunho } : {}),
    ...(p.venda_id ? { venda_id: p.venda_id } : {}),
    ...(p.rel_responsavel_id !== undefined ? { rel_responsavel_id: p.rel_responsavel_id || null } : {}),
    ...(p.vendedor_id !== undefined ? { vendedor_id: p.vendedor_id || null } : {}),
  };
}

export async function subirVenda(payload: ReturnType<typeof montarPayload>): Promise<ResultadoVenda> {
  const { data, error } = await supabase.rpc("venda_subir", { p: payload });
  if (error) throw new Error(erroDaVenda(error));
  return data as ResultadoVenda;
}

// ── Sprint final: família no cartão, consolidar, cancelar, blocos, contrato ──
const FALTA_FINAL = "falta aplicar as migrations 0356–0358 da sprint final do Subir venda";
const semFuncao = (m: string, nome: string) => m.includes(nome) && /does not exist|schema cache|Could not find|não existe/i.test(m);

export interface ResultadoFamilia { venda_id: string; pessoas: number; ids: { chave: string; pessoa_id: string }[] }

/** "Quem vai" no cartão do closer → venda_familia_salvar (cria a venda em negociação se não existir). */
export async function salvarFamilia(payload: ReturnType<typeof familiaParaPayload>): Promise<ResultadoFamilia> {
  const { data, error } = await supabase.rpc("venda_familia_salvar", { p: payload });
  if (error) {
    if (semFuncao(error.message, "venda_familia_salvar")) throw new Error(`Cadastrar quem vai pelo cartão ainda não está ligado no banco (${FALTA_FINAL}).`);
    throw new Error(erroDaVenda(error));
  }
  const r = (data ?? {}) as Partial<ResultadoFamilia>;
  return { venda_id: r.venda_id ?? "", pessoas: Number(r.pessoas) || 0, ids: Array.isArray(r.ids) ? r.ids : [] };
}

export interface ResultadoConsolidar { ok: boolean; faltas: string[]; /** 0425: não barram (ex.: item sem valor entrou como incluso). */ avisos: string[] }

export async function consolidarVenda(vendaId: string): Promise<ResultadoConsolidar> {
  const { data, error } = await supabase.rpc("venda_consolidar", { p_venda: vendaId });
  if (error) {
    if (semFuncao(error.message, "venda_consolidar")) throw new Error(`Consolidar a venda ainda não está ligado no banco (${FALTA_FINAL}). A venda ficou salva.`);
    throw new Error(erroDaVenda(error));
  }
  const r = (data ?? {}) as { ok?: boolean; faltas?: unknown; avisos?: unknown };
  const faltas = Array.isArray(r.faltas) ? r.faltas.map(String).filter(Boolean) : [];
  const avisos = Array.isArray(r.avisos) ? r.avisos.map(String).filter(Boolean) : [];
  return { ok: r.ok === true && !faltas.length, faltas, avisos };
}

/** Cancela a venda (0367): vaga volta, comissão sai, a receber cancelado, viagem do Rel e Bitrix sinalizados. */
export async function cancelarVenda(vendaId: string, motivo: string): Promise<ResultadoCancelamento> {
  const { data, error } = await supabase.rpc("venda_cancelar", { p_venda: vendaId, p_motivo: motivo });
  if (error) {
    if (semFuncao(error.message, "venda_cancelar")) throw new Error(`Cancelar a venda ainda não está ligado no banco (${FALTA_FINAL}).`);
    throw new Error(erroDaVenda(error));
  }
  return lerCancelamento(data);
}

/** 04/12: a venda já tem o Pix de entrada lançado (valor > 0)? — etapa 1 do passo a passo do cartão. */
export async function temPixDeEntrada(vendaId: string): Promise<boolean> {
  const { data, error } = await supabase.from("qs_venda_pagamentos").select("valor").eq("venda_id", vendaId).eq("forma", "pix_entrada").gt("valor", 0).limit(1);
  return !error && (data ?? []).length > 0;
}

/** A venda deste cartão que ainda vale (não cancelada) — pro botão "Cancelar venda". null = nenhuma (ou banco antigo). */
export async function vendaAtivaDoCartao(negocioId: string): Promise<{ id: string; estado: string } | null> {
  const { data, error } = await supabase.from("qs_vendas").select("id, estado").eq("negocio_id", negocioId).maybeSingle();
  if (error || !data) return null;
  const r = data as { id: string; estado: string | null };
  if (!r.estado || r.estado === "cancelada") return null;
  return { id: r.id, estado: r.estado };
}

export interface BlocosVenda {
  marketing: { origem?: string | null; utm_source?: string | null; utm_campaign?: string | null; utm_content?: string | null; lp?: string | null } | null;
  sdr: { nome?: string | null; agendou_em?: string | null } | null;
  closer: { nome?: string | null } | null;
  pos_venda: { nome?: string | null } | null;
}

/** Os 4 blocos (Marketing / SDR / Closer / Pós-venda). null = banco sem a RPC (a tela só não mostra). */
export async function blocosDaVenda(vendaId: string): Promise<BlocosVenda | null> {
  const { data, error } = await supabase.rpc("venda_blocos", { p_venda: vendaId });
  if (error) {
    if (semFuncao(error.message, "venda_blocos")) return null;
    throw new Error(error.message);
  }
  const o = (data ?? {}) as Partial<BlocosVenda>;
  return { marketing: o.marketing ?? null, sdr: o.sdr ?? null, closer: o.closer ?? null, pos_venda: o.pos_venda ?? null };
}

/**
 * 02/12 (Bruno): os contratos VIVOS do cartão com os campos como o closer digitou/corrigiu
 * (qs_contratos.campos: nome, CPF, RG, nascimento, endereço, e-mail, telefone, viajante menor,
 * ida/volta, valor, forma de pagamento…). O RLS deixa o closer do cartão e a gestão lerem;
 * quem não pode recebe [] (a tela só não pré-preenche). Escolha do titular: dadosDoContrato.
 */
export async function contratosDoCartao(negocioId: string): Promise<ContratoDoCartao[]> {
  const sel = (cols: string) => supabase.from("qs_contratos").select(cols).eq("negocio_id", negocioId)
    .in("status", ["enviado", "visualizado", "assinado"]).order("criado_em", { ascending: false }).limit(20);
  let { data, error } = await sel("id, status, criado_em, venda_pessoa_id, campos");
  if (error && /venda_pessoa_id/.test(error.message)) ({ data, error } = await sel("id, status, criado_em, campos")); // banco sem a 0352
  if (error) return [];
  return (data ?? []) as unknown as ContratoDoCartao[];
}
export { copiarContratoParaFicha } from "@/closer/contrato";

/** O que os contratos já enviados do cartão dizem (pessoas e tipo). null = banco sem a RPC ou nada útil. */
export async function vendaDoContrato(negocioId: string): Promise<VendaDoContrato | null> {
  const { data, error } = await supabase.rpc("venda_do_contrato", { p_negocio: negocioId });
  if (error) return null; // só não pré-preenche
  return lerVendaDoContrato(data);
}

export function erroDaVenda(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e ?? "");
  const sv = m.match(/sem-vaga:([^:]+):(\d+)/);
  if (sv) return `A expedição ${sv[1]} não tem vaga pra todos (${sv[2]} livre${sv[2] === "1" ? "" : "s"}). Peça pro Operacional abrir vaga.`;
  const sq = m.match(/quarto-obrigatorio:([^\n"]*)/);
  if (sq) return `Escolha o tipo de quarto de ${sq[1].trim() || "cada pessoa"} na expedição (Duplo, Twin, Triplo, Single ou Compartilhado) — é ele que monta o rooming do Operacional.`;
  const ab = m.match(/abaixo-dos-ocupados:(\d+)/);
  if (ab) return `Não dá pra deixar menos que os ${ab[1]} lugares já vendidos.`;
  const psv = m.match(/pagamento-sem-valor:(\d+)/);
  if (psv) return `Pagamento ${psv[1]}: coloque o valor (maior que zero) ou apague a linha.`;
  const pfi = m.match(/pagamento-forma-invalida:(\d+)/);
  if (pfi) return `Pagamento ${pfi[1]}: escolha a forma (Pix, cartão, boleto…).`;
  const ppi = m.match(/pagamento-parcelas-invalidas:(\d+)/);
  if (ppi) return `Pagamento ${ppi[1]}: nº de parcelas de 1 a 48.`;
  const mapa: Record<string, string> = {
    "venda_subir": "A tela de venda ainda não está ligada no banco (falta aplicar a 0214).",
    "venda-cancelada": "Esta venda está cancelada: só quem pode reabrir (o closer do cartão ou a gestão) consegue mexer nela.",
    "venda-nao-encontrada": "Venda não encontrada (atualize a tela).",
    "exp_vagas_ajustar": "Abrir vaga ainda não está ligado no banco (falta aplicar a 0214).",
    "pessoa-sem-nome": "Escreva o nome de quem comprou (e de quem viaja junto).",
    "expedicao-obrigatoria": "Escolha qual expedição foi vendida.",
    "expedicao-nao-encontrada": "Essa expedição não existe mais. Atualize a tela.",
    "par-de-quarto-invalido": "A pessoa escolhida pra dividir o quarto não está mais nessa expedição.",
    "negocio-obrigatorio": "A venda do closer precisa sair do cartão do cliente.",
    "origem-invalida": "Origem da venda inválida.",
    "viajante-sem-chave": "A lista de quem viaja veio quebrada. Feche e abra de novo.",
    "vagas-invalidas": "Número de vagas inválido.",
    "motivo-obrigatorio": "Escreva o motivo (fica registrado).",
    "grupo-invalido": "A turma escolhida não é dessa expedição. Escolha a turma de novo (atualize a tela se a expedição mudou).",
    "responsavel-invalido": "Quem vai cuidar no Relacionamento precisa ser alguém ativo do Relacionamento. Escolha outra pessoa.",
    "sem-permissao": "Você não tem permissão pra mexer nesta venda. Venda de cartão do closer ainda em negociação só o closer dono (ou a gestão) altera.",
    "item-ja-emitido": "Um item que você tirou já foi emitido — ele não sai por aqui. Fale com o Relacionamento.",
    "valor-total-obrigatorio": "Coloque o valor de pelo menos um item (o total não pode ficar zerado).",
    "venda-de-outro-cartao": "Esta venda está ligada a outro cartão do closer. Feche e abra pela venda certa.",
    "vendedor-invalido": "\"Quem vendeu\" precisa ser um usuário ativo do QS. Escolha outra pessoa.",
    "cartao-ja-tem-venda": "Esse cartão do closer já tem outra venda. Abra a venda dele (ou ligue a outro cartão).",
    "rateio-maior-que-total":"A soma dos valores de cada pessoa passa do total da venda. Confira o valor de cada um.",
    "item-sem-nome": "Um item ficou sem nome. Confira os itens da venda.",
    "volta-antes-da-ida": "Num dos itens a data de volta está antes da ida.",
    "itens-invalidos": "Toque em pelo menos um cartão: o que o cliente comprou?",
    "pagamentos-demais": "Linhas de pagamento demais (até 30).",
  };
  for (const [k, v] of Object.entries(mapa)) if (m.includes(k)) return v;
  return erroAmigavel(e);
}

// ── Voucher (frente ia-voucher: api/venda-voucher.js) ──────────────────────
export interface LeituraVoucher {
  itens: { tipo: TipoItem; nome: string; data_inicio?: string | null; data_fim?: string | null; dados?: Record<string, unknown>; passageiros?: { nome: string }[]; valor?: number | null; custo?: number | null; fornecedor?: string | null }[];
  pessoas: { nome: string; cpf?: string; passaporte?: string; nascimento?: string }[];
  avisos: string[];
}

function emBase64(f: File): Promise<string> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ""));
    r.onerror = () => falha(new Error("Não consegui ler o arquivo."));
    r.readAsDataURL(f);
  });
}

/**
 * Manda o voucher pra IA ler (api/venda-voucher.js, frente ia-voucher). Se a
 * rota não existir/responder, a tela avisa e segue no manual.
 * Contrato do corpo combinado no merge: { arquivo_base64, nome, mime }.
 */
export async function lerVoucher(arquivo: File): Promise<LeituraVoucher> {
  // Envio direto até ~3 MB: a Vercel recusa corpo acima de 4,5 MB depois do base64
  // (limite medido na frente ia-voucher; arquivo maior teria de ir pelo Storage).
  if (arquivo.size > 3 * 1024 * 1024) throw new Error("Arquivo grande demais pra leitura direta (até 3 MB). Mande uma foto ou um PDF menor.");
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sessão expirada. Entre de novo.");
  const r = await fetch("/api/venda-voucher", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    // Formato da rota api/venda-voucher.js: lista `arquivos` com { nome, mime, base64 }.
    body: JSON.stringify({ arquivos: [{ base64: await emBase64(arquivo), nome: arquivo.name, mime: arquivo.type || "application/octet-stream" }] }),
  });
  const j = await r.json().catch(() => null) as (Partial<LeituraVoucher> & { error?: string }) | null;
  if (!r.ok || !j) throw new Error(j?.error || (r.status === 404 ? "A leitura de voucher ainda não está no ar." : `A leitura falhou (HTTP ${r.status}).`));
  return { itens: Array.isArray(j.itens) ? j.itens : [], pessoas: Array.isArray(j.pessoas) ? j.pessoas : [], avisos: Array.isArray(j.avisos) ? j.avisos : [] };
}

/**
 * Item do voucher → item da tela (dados viram texto, como o catálogo espera).
 * Trechos do aéreo: normalizados pra IATA (src/venda/iata.ts) — cidade/país que a
 * IA devolveu no lugar do código fica PENDENTE (origem_texto/destino_texto) pro closer corrigir.
 */
export function itemDoVoucher(i: LeituraVoucher["itens"][number]): ItemVenda {
  let dados: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.dados ?? {})) {
    if (v == null || k === "trechos") continue;
    if (typeof v === "boolean") { if (v) dados[k] = "sim"; continue; }
    if (typeof v !== "object") dados[k] = String(v);
  }
  if (Array.isArray(i.dados?.trechos) && i.dados.trechos.length) dados = comTrechos(dados, lerTrechos({ trechos: i.dados.trechos }));
  return {
    k: novaChave(), tipo: i.tipo, nome: i.nome ?? "", data_inicio: i.data_inicio ?? "", data_fim: i.data_fim ?? "",
    dados, passageiros: (i.passageiros ?? []).filter((p) => p?.nome).map((p) => ({ nome: p.nome })),
    valor: i.valor ?? null, custo: i.custo ?? null, fornecedor: i.fornecedor ?? "", status: "vendido",
  };
}

/** Rascunho da tela inteira no banco (0357 venda_rascunho_salvar): cria a venda em negociação se preciso. */
export async function salvarRascunhoNoBanco(negocioId: string, rascunho: unknown): Promise<void> {
  const { error } = await supabase.rpc("venda_rascunho_salvar", { p: { negocio_id: negocioId, rascunho } });
  if (error) throw new Error(error.message);
}
