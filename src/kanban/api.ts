// src/kanban/api.ts
// -----------------------------------------------------------------------------
// Tudo que o Kanban lê e escreve (07/12/2026). Contrato em docs/KANBAN.md:
//   - LÊ direto do Supabase (kb_funis, kb_etapas, kb_cartoes, kb_campos e a
//     linha do tempo pela rpc kb_linha_do_tempo) — o banco filtra pelo setor (RLS);
//   - ESCREVE nos cartões só pela API /api/kanban (o servidor fala com o Bitrix);
//   - a CONFIGURAÇÃO (setores do funil e campos) o admin grava direto no banco.
//
// Modo demonstração: só no `npm run dev` com ?kanbanDemo=1 no endereço — usa dados
// falsos de ./demo.ts e não toca no banco. No build de produção esse caminho some
// (import.meta.env.DEV vira false e o Vite corta o import do demo).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { CAMPO_DATA_VENDA, SEM_DATA_VENDA, filtroDeBusca, intervaloDoMes } from "./logica";
import type {
  CampoBitrixDisponivel, ExtrasDoLead, FiltrosQuadro, ItemLinhaDoTempo, KbCampo, KbCartao, KbEtapa, KbFunil,
  PaginaColuna, UsuarioQs,
} from "./tipos";

/** Ligado só em dev com ?kanbanDemo=1. */
export function ehDemo(): boolean {
  if (!import.meta.env.DEV) return false;
  try { return new URLSearchParams(window.location.search).get("kanbanDemo") === "1"; } catch { return false; }
}
const demo = () => import("./demo");

/** Erro de "as tabelas kb_* ainda não existem" (migration 0498 não aplicada). */
export class KanbanSemTabelas extends Error {
  constructor() { super("O Kanban ainda não foi sincronizado com o Bitrix."); this.name = "KanbanSemTabelas"; }
}
function tabelaFaltando(e: { code?: string; message?: string } | null): boolean {
  if (!e) return false;
  return e.code === "42P01" || e.code === "PGRST205" || e.code === "PGRST202"
    || /does not exist|could not find the (table|function)/i.test(e.message ?? "");
}
/** Lança o erro do Supabase com uma frase que a pessoa entende. */
function falhou(e: { code?: string; message?: string }): never {
  if (tabelaFaltando(e)) throw new KanbanSemTabelas();
  throw new Error(e.message || "Não consegui ler o Kanban agora.");
}

// Colunas que o cartão usa (evita trazer coluna que não aparece).
const COLUNAS_CARTAO = "id, bitrix_deal_id, funil_id, etapa_id, titulo, valor, moeda, responsavel_bitrix_id, responsavel_id, contato_bitrix_id, contato_nome, telefone, email, fonte, lead_id, fechado, criado_em_bitrix, etapa_desde, modificado_em_bitrix, campos_bitrix, campos_qs, bitrix_erro, sincronizado_em, criado_em";

// ── Leitura ──────────────────────────────────────────────────────────────────
/** Funis que a pessoa vê (o banco já filtra pelo setor dela). */
export async function listarFunis(): Promise<KbFunil[]> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoFunis();
  const { data, error } = await supabase.from("kb_funis").select("*").eq("ativo", true).order("ordem");
  if (error) falhou(error);
  return (data ?? []) as KbFunil[];
}

export async function listarEtapas(funilId: string): Promise<KbEtapa[]> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoEtapas(funilId);
  const { data, error } = await supabase.from("kb_etapas").select("*").eq("funil_id", funilId).eq("ativo", true).order("ordem");
  if (error) falhou(error);
  return (data ?? []) as KbEtapa[];
}

/** Campos do funil + os globais. Sem funil (tela de configuração): todos, até os desativados. */
export async function listarCampos(funilId: string | null): Promise<KbCampo[]> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoCampos(funilId);
  let q = supabase.from("kb_campos").select("*").order("ordem");
  if (funilId) q = q.or(`funil_id.is.null,funil_id.eq.${funilId}`).eq("ativo", true);
  const { data, error } = await q;
  if (error) falhou(error);
  return ((data ?? []) as KbCampo[]).map((c) => ({ ...c, opcoes: Array.isArray(c.opcoes) ? c.opcoes : [] }));
}

// Filtros comuns da coluna e da soma (mesmo recorte nas duas).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function comFiltros<Q extends { eq: any; gte: any; lt: any; or: any }>(q: Q, f: FiltrosQuadro): Q {
  if (f.responsavelId) q = q.eq("responsavel_id", f.responsavelId);
  if (f.criadoDias) q = q.gte("criado_em_bitrix", new Date(Date.now() - f.criadoDias * 86_400_000).toISOString());
  const campoVenda = `campos_bitrix->>${CAMPO_DATA_VENDA}`;
  if (f.mesVenda === SEM_DATA_VENDA) q = q.or(`${campoVenda}.is.null,${campoVenda}.eq.`);
  else if (f.mesVenda) {
    const ib = intervaloDoMes(f.mesVenda);
    if (ib) q = q.gte(campoVenda, ib[0]).lt(campoVenda, ib[1]);
  }
  const busca = filtroDeBusca(f.busca);
  if (busca) q = q.or(busca);
  return q;
}

/**
 * Soma exata (R$) de cada coluna com os filtros do topo — no funil de vendas o
 * Financeiro precisa do total do mês, não do "≥" dos cards carregados.
 * Lê só etapa e valor, de 1.000 em 1.000.
 */
export async function somaDasColunas(funilId: string, etapaIds: string[], f: FiltrosQuadro): Promise<Record<string, number>> {
  const soma: Record<string, number> = Object.fromEntries(etapaIds.map((e) => [e, 0]));
  if (import.meta.env.DEV && ehDemo()) return soma;
  for (let de = 0; de < 50_000; de += 1000) {
    let q = supabase.from("kb_cartoes").select("etapa_id, valor").eq("funil_id", funilId).in("etapa_id", etapaIds);
    q = comFiltros(q, f);
    const { data, error } = await q.order("id").range(de, de + 999);
    if (error) falhou(error);
    for (const c of (data ?? []) as { etapa_id: string; valor: number | null }[]) soma[c.etapa_id] = (soma[c.etapa_id] ?? 0) + (Number(c.valor) || 0);
    if ((data ?? []).length < 1000) break;
  }
  return soma;
}

/** Quantos cartões carrega por vez em cada coluna. */
export const POR_PAGINA = 20;

/** Uma página de uma coluna, do mais mexido pro menos (igual ao Bitrix). */
export async function carregarColuna(funilId: string, etapaId: string, f: FiltrosQuadro, offset: number): Promise<PaginaColuna> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoColuna(funilId, etapaId, f, offset);
  let q = supabase.from("kb_cartoes").select(COLUNAS_CARTAO, { count: "exact" })
    .eq("funil_id", funilId).eq("etapa_id", etapaId);
  if (f.responsavelId) q = q.eq("responsavel_id", f.responsavelId);
  q = comFiltros(q, f);
  const { data, error, count } = await q
    .order("modificado_em_bitrix", { ascending: false, nullsFirst: false })
    .order("id") // desempate estável: a página seguinte não repete nem pula cartão
    .range(offset, offset + POR_PAGINA - 1);
  if (error) falhou(error);
  return { cartoes: (data ?? []) as KbCartao[], total: count ?? null };
}

export async function carregarCartao(id: string): Promise<KbCartao | null> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoCartao(id);
  const { data, error } = await supabase.from("kb_cartoes").select(COLUNAS_CARTAO).eq("id", id).maybeSingle();
  if (error) falhou(error);
  return (data as KbCartao | null) ?? null;
}

/** Próxima tarefa pendente e temperatura de cada lead ligado (só pra quem tem lead_id). */
export async function extrasDosLeads(leadIds: string[]): Promise<Map<string, ExtrasDoLead>> {
  const mapa = new Map<string, ExtrasDoLead>();
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (!ids.length) return mapa;
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoExtras(ids);
  // em lotes de 100 pra URL não estourar
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    const [leads, tarefas] = await Promise.all([
      supabase.from("qs_leads").select("id, lead_score").in("id", lote),
      supabase.from("qs_tasks").select("lead_id, scheduled_at, notes, channel_type")
        .in("lead_id", lote).in("status", ["pendente", "atrasada"]).order("scheduled_at").limit(500),
    ]);
    for (const id of lote) mapa.set(id, { proxima_tarefa: null, temperatura: null });
    for (const l of (leads.data ?? []) as { id: string; lead_score: string | null }[]) {
      mapa.get(l.id)!.temperatura = l.lead_score;
    }
    for (const t of (tarefas.data ?? []) as { lead_id: string; scheduled_at: string; notes: string | null; channel_type: string | null }[]) {
      const ex = mapa.get(t.lead_id);
      // ordenado por data: a primeira de cada lead é a próxima
      if (ex && !ex.proxima_tarefa) ex.proxima_tarefa = { quando: t.scheduled_at, texto: (t.notes || t.channel_type || "").slice(0, 60) };
    }
  }
  return mapa;
}

/** Pessoas ativas do QS (responsável, avatar, filtro). */
export async function listarUsuarios(): Promise<UsuarioQs[]> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoUsuarios();
  const { data, error } = await supabase.from("qs_users").select("id, name, role, setores").eq("is_active", true).order("name");
  if (error) return [];
  return (data ?? []) as UsuarioQs[];
}

/** A linha do tempo única do cartão (kb_eventos + o que o QS grava do lead). */
export async function linhaDoTempo(cartaoId: string, limite = 300): Promise<ItemLinhaDoTempo[]> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoLinha(cartaoId);
  const { data, error } = await supabase.rpc("kb_linha_do_tempo", { p_cartao: cartaoId, p_limite: limite });
  if (error) falhou(error);
  return (data ?? []) as ItemLinhaDoTempo[];
}

// ── Escrita pela API (/api/kanban) ───────────────────────────────────────────
type Resposta = { ok?: boolean; erro?: string; error?: string } & Record<string, unknown>;

/** POST /api/kanban com o token da pessoa. Devolve o JSON ou lança o erro legível. */
async function chamar<T = Record<string, unknown>>(acao: string, corpo: Record<string, unknown> = {}): Promise<T> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoApi(acao, corpo) as T;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sessão expirada. Entre de novo.");
  let r: Response;
  try {
    r = await fetch(`/api/kanban?acao=${encodeURIComponent(acao)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ acao, ...corpo }),
    });
  } catch {
    throw new Error("Sem conexão com o servidor. Tente de novo.");
  }
  return lerResposta<T>(r);
}

async function lerResposta<T>(r: Response): Promise<T> {
  const j = (await r.json().catch(() => ({}))) as Resposta;
  if (r.status === 404 && !j.erro) throw new Error("O servidor do Kanban ainda não está no ar.");
  if (!r.ok || j.ok === false) throw new Error(j.erro || j.error || `Falhou (HTTP ${r.status}).`);
  return j as T;
}

/** Move o cartão de coluna (no Bitrix também). Pode trocar de funil. */
export const moverCartao = (cartao_id: string, etapa_id: string) =>
  chamar<{ cartao?: KbCartao }>("mover", { cartao_id, etapa_id });

export const comentar = (cartao_id: string, texto: string) => chamar("comentar", { cartao_id, texto });

export const salvarCampo = (cartao_id: string, chave: string, valor: unknown) =>
  chamar<{ cartao?: KbCartao }>("campo", { cartao_id, chave, valor });

export interface NovoNegocio {
  funil_id: string; etapa_id: string; titulo: string; valor?: number | null; responsavel_id?: string | null;
  contato_nome?: string; telefone?: string; email?: string;
}
export const criarNegocio = (n: NovoNegocio) =>
  chamar<{ cartao?: KbCartao; cartao_id?: string }>("criar", n as unknown as Record<string, unknown>);

/** Lista os UF_CRM_* do Bitrix (tela de configuração, só admin). */
export async function camposDoBitrix(funilId?: string): Promise<CampoBitrixDisponivel[]> {
  const j = await chamar<{ campos?: CampoBitrixDisponivel[] }>("campos-bitrix", funilId ? { funil_id: funilId } : {});
  return j.campos ?? [];
}

export const sincronizarAgora = (funilId?: string) => chamar("sincronizar", funilId ? { funil_id: funilId } : {});

/** Pede ao servidor o histórico/comentários do Bitrix deste cartão (sob demanda). */
export const puxarHistorico = (cartao_id: string) => chamar("puxar-historico", { cartao_id });

/** Progresso da importação e último sync (GET, só admin). */
export async function statusDaSync(): Promise<Record<string, unknown>> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoStatus();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sessão expirada. Entre de novo.");
  const r = await fetch("/api/kanban?acao=status", { headers: { Authorization: `Bearer ${session.access_token}` } });
  return lerResposta<Record<string, unknown>>(r);
}

// ── Configuração (admin grava direto; a RLS só deixa admin) ──────────────────
export async function salvarSetoresDoFunil(funilId: string, setores: string[]) {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoSetores(funilId, setores);
  const { error } = await supabase.from("kb_funis").update({ setores }).eq("id", funilId);
  if (error) falhou(error);
}

export type CampoNovo = Omit<KbCampo, "id" | "criado_em">;
export async function criarCampo(c: CampoNovo): Promise<KbCampo> {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoCriarCampo(c);
  const { data, error } = await supabase.from("kb_campos").insert(c).select("*").single();
  if (error) {
    if (error.code === "23505") throw new Error("Já existe um campo com essa chave neste funil.");
    falhou(error);
  }
  return data as KbCampo;
}

export async function atualizarCampo(id: string, patch: Partial<CampoNovo>) {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoAtualizarCampo(id, patch);
  const { error } = await supabase.from("kb_campos").update(patch).eq("id", id);
  if (error) falhou(error);
}

// ── Estrutura dos funis (0503): colunas e funis novos ────────────────────────
/**
 * A pessoa pode criar/renomear/mover/apagar colunas deste funil? (rpc do banco,
 * mesma regra que o servidor confere). Sem a migration 0503: false, sem erro.
 */
export async function podeEstruturar(funilId: string): Promise<boolean> {
  if (import.meta.env.DEV && ehDemo()) return true;
  const { data, error } = await supabase.rpc("kb_pode_estruturar", { p_funil: funilId });
  return !error && data === true;
}

/** Pode criar funil novo do grupo (ex.: 'expedicoes')? */
export async function podeCriarFunil(grupo: string): Promise<boolean> {
  if (import.meta.env.DEV && ehDemo()) return true;
  const { data, error } = await supabase.rpc("kb_pode_criar_funil", { p_grupo: grupo });
  return !error && data === true;
}

/** Cria o funil no Bitrix (com as colunas pedidas) e no QS. */
export const criarFunil = (nome: string, grupo: string, colunas: string[]) =>
  chamar<{ funil_id: string; bitrix_category_id: number; etapas: number }>("criar-funil", { nome, grupo, colunas });

/** Coluna nova (no Bitrix também). `depois_de` = id da coluna à esquerda; vazio = no fim. */
export const criarEtapa = (funil_id: string, nome: string, cor?: string | null, depois_de?: string | null) =>
  chamar<{ funil_id: string; etapa_id: string }>("criar-etapa", { funil_id, nome, ...(cor ? { cor } : {}), ...(depois_de ? { depois_de } : {}) });

/** Renomeia, recolore ou move uma coluna uma casa (← / →). */
export const editarEtapa = (etapa_id: string, mudanca: { nome?: string; cor?: string; ordem?: "esquerda" | "direita" }) =>
  chamar<{ funil_id: string; etapa_id: string }>("editar-etapa", { etapa_id, ...mudanca });

/** Apaga uma coluna VAZIA (o servidor confere no QS e no Bitrix). */
export const apagarEtapa = (etapa_id: string) => chamar<{ funil_id: string; etapa_id: string }>("apagar-etapa", { etapa_id });

/** Configuração do funil que só o admin muda (grava direto; a RLS só deixa admin). */
export async function salvarConfigDoFunil(funilId: string, patch: { descontinuado?: boolean; grupo?: string | null; estrutura_setores?: string[] }) {
  if (import.meta.env.DEV && ehDemo()) return (await demo()).demoConfigFunil(funilId, patch);
  const { error } = await supabase.from("kb_funis").update(patch).eq("id", funilId);
  if (error) falhou(error);
}
