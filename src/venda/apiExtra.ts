// src/venda/apiExtra.ts
// -----------------------------------------------------------------------------
// 30/11 (ajustes do Subir venda, frente C): o que as OUTRAS telas (ficha do
// cliente, Ops, Financeiro, SDR, cancelamento) precisam da venda. As RPCs são as
// do contrato comum (migration 0437): venda_resumo_do_lead, fin_vendas_reservadas.
// Se a frente B exportar as mesmas funções em src/venda/api.ts, troque os imports
// e apague as duplicatas daqui (mesmos nomes e mesmas RPCs).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { setoresDe } from "@/contexts/QsAuthContext";
import { podeAbrirGestao } from "@/gestao/acesso";
import type { SdrUser } from "@/components/sdr/types";

const falta0437 = (m: string) => /venda_resumo_do_lead|fin_vendas_reservadas|Could not find the function|schema cache|does not exist/i.test(m);
export const AVISO_0437 = "Esta parte ainda não está ligada no banco (falta aplicar a 0437).";

// ── Quem sobe venda pela ficha (Rel/Ops) ────────────────────────────────────
/** Mesma regra do venda_subir sem cartão: rel_tem_acesso() OR ops_tem_acesso() OR qs_is_manager(). */
export function podeSubirVendaRelOps(u: Pick<SdrUser, "role" | "setores" | "coordena"> | null | undefined): boolean {
  if (!u) return false;
  if (u.role === "admin") return true;
  const s = setoresDe(u);
  return s.includes("relacionamento") || s.includes("operacional") || podeAbrirGestao(u);
}

/** Quem marca a revisão do Operacional (venda_marcar_revisada: ops_tem_acesso() OR qs_is_manager()). */
export function podeRevisarVenda(u: Pick<SdrUser, "role" | "setores" | "coordena"> | null | undefined): boolean {
  if (!u) return false;
  if (u.role === "admin") return true;
  return setoresDe(u).includes("operacional") || podeAbrirGestao(u);
}

// ── Estado da venda (rótulos) ───────────────────────────────────────────────
export type EstadoVenda = "negociacao" | "reservada" | "consolidada" | "cancelada";
export const ROTULO_ESTADO: Record<string, string> = {
  negociacao: "Em negociação", reservada: "Vaga reservada", consolidada: "Consolidada", cancelada: "Cancelada",
};
export const ROTULO_ORIGEM: Record<string, string> = { closer: "Closer", rel: "Relacionamento", ops: "Operacional" };
export const TOM_ESTADO: Record<string, "rel" | "aviso" | "erro" | "neutro"> = {
  negociacao: "neutro", reservada: "aviso", consolidada: "rel", cancelada: "erro",
};

// ── Vendas de um cliente (ficha) ────────────────────────────────────────────
export interface VendaDoCliente {
  id: string; origem: string; estado: string | null; valor_total: number | null;
  criado_em: string; reservada_em: string | null; consolidada_em: string | null; cancelada_em: string | null;
  negocio_id: string | null; viagem_id: string | null;
  /** true = a pessoa está na venda como viajante (a venda é de outro titular). */
  comoViajante: boolean;
}
const COLS_VENDA = "id,origem,estado,valor_total,criado_em,reservada_em,consolidada_em,cancelada_em,negocio_id,viagem_id,cliente_id";

/** As vendas em que a pessoa é o titular OU um dos viajantes (qs_venda_pessoas). RLS manda no que aparece. */
export async function vendasDoCliente(clienteId: string): Promise<VendaDoCliente[]> {
  const [titular, comoPessoa] = await Promise.all([
    supabase.from("qs_vendas").select(COLS_VENDA).eq("cliente_id", clienteId).order("criado_em", { ascending: false }).limit(50),
    supabase.from("qs_venda_pessoas").select("venda_id").eq("cliente_id", clienteId).is("removida_em", null).limit(50),
  ]);
  if (titular.error) throw new Error(titular.error.message);
  const out = new Map<string, VendaDoCliente>();
  for (const v of (titular.data ?? []) as (Omit<VendaDoCliente, "comoViajante"> & { cliente_id: string | null })[]) {
    out.set(v.id, { ...v, valor_total: v.valor_total == null ? null : Number(v.valor_total), comoViajante: false });
  }
  const extras = [...new Set(((comoPessoa.data ?? []) as { venda_id: string | null }[]).map((p) => p.venda_id).filter((x): x is string => !!x && !out.has(x)))];
  if (extras.length) {
    const { data } = await supabase.from("qs_vendas").select(COLS_VENDA).in("id", extras);
    for (const v of (data ?? []) as (Omit<VendaDoCliente, "comoViajante"> & { cliente_id: string | null })[]) {
      out.set(v.id, { ...v, valor_total: v.valor_total == null ? null : Number(v.valor_total), comoViajante: v.cliente_id !== clienteId });
    }
  }
  return [...out.values()].sort((a, b) => b.criado_em.localeCompare(a.criado_em));
}

// ── SDR: resumo da venda do lead (venda_resumo_do_lead, 0437) ───────────────
export interface ResumoVendaDoLead {
  venda_id: string; estado: string; total: number; consolidada_em: string | null;
  itens: { tipo: string; descricao: string; valor: number }[];
}
/** null = o lead não tem venda ativa (ou o banco ainda não tem a 0437 — aí a tela só não mostra). */
export async function vendaResumoDoLead(leadId: string): Promise<ResumoVendaDoLead | null> {
  const { data, error } = await supabase.rpc("venda_resumo_do_lead", { p_lead_id: leadId });
  if (error) {
    if (falta0437(error.message) || /sem-permissao/.test(error.message)) return null;
    throw new Error(error.message);
  }
  if (!data || typeof data !== "object") return null;
  const d = data as Partial<ResumoVendaDoLead>;
  if (!d.venda_id) return null;
  return {
    venda_id: String(d.venda_id), estado: String(d.estado ?? ""), total: Number(d.total) || 0, consolidada_em: d.consolidada_em ?? null,
    itens: (Array.isArray(d.itens) ? d.itens : []).map((i) => ({ tipo: String(i?.tipo ?? ""), descricao: String(i?.descricao ?? ""), valor: Number(i?.valor) || 0 })),
  };
}

// ── Financeiro: vendas reservadas, ainda sem contas a receber (0437) ────────
export interface PagamentoPrevisto { forma?: string | null; valor?: number | null; data?: string | null; parcelas?: number | null; obs?: string | null }
export interface VendaReservadaFin {
  venda_id: string; cliente_nome: string | null; origem: string; total: number; reservada_em: string | null;
  obs_financeiro: string | null; pagamentos: PagamentoPrevisto[]; expedicao: string | null;
}
export async function vendasReservadasFin(): Promise<VendaReservadaFin[]> {
  const { data, error } = await supabase.rpc("fin_vendas_reservadas");
  if (error) throw new Error(falta0437(error.message) ? AVISO_0437 : /sem-permissao/.test(error.message) ? "Só o Financeiro (ou a gestão) vê esta lista." : error.message);
  return ((data ?? []) as VendaReservadaFin[]).map((v) => ({
    ...v,
    total: Number(v.total) || 0,
    pagamentos: Array.isArray(v.pagamentos) ? v.pagamentos.map((p) => ({ ...p, valor: p?.valor == null ? null : Number(p.valor) })) : [],
  }));
}

// ── Cancelamento: o card do closer vai pro Bitrix agora (api/closer.js) ─────
/** Depois do venda_cancelamento: reenvia ao Bitrix os cartões do closer das vendas canceladas. Best-effort. */
export async function espelharCancelamentoNoBitrix(cancelamentoId: string): Promise<{ ok: boolean; cartoes: number } | null> {
  if (!cancelamentoId) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const r = await fetch("/api/closer?acao=espelhar-cancelamento", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "espelhar-cancelamento", cancelamentoId }),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; cartoes?: number };
  if (!r.ok) return null;
  return { ok: !!j.ok, cartoes: Number(j.cartoes) || 0 };
}

/** 30/11: venda do Rel/Ops ligada a um cartão do closer → cartão vai pro Bitrix na hora. */
export async function espelharVendaLigadaNoBitrix(vendaId: string): Promise<{ ok: boolean; mensagem: string | null } | null> {
  if (!vendaId) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const r = await fetch("/api/closer?acao=espelhar-venda-ligada", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "espelhar-venda-ligada", vendaId }),
  });
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; mensagem?: string | null; error?: string };
  if (!r.ok) return { ok: false, mensagem: j.error ?? null };
  return { ok: !!j.ok, mensagem: j.mensagem ?? null };
}

// ── 0537 (17/12/2026): data da venda realizada da venda do Rel/Ops ────────────
/** O que a venda já tem gravado pra sugerir a data (select=* funciona antes e depois da 0537). */
export async function datasDaVenda(vendaId: string): Promise<{ data_venda_realizada: string | null; reservada_em: string | null; consolidada_em: string | null } | null> {
  const { data, error } = await supabase.from("qs_vendas").select("*").eq("id", vendaId).maybeSingle();
  if (error || !data) return null;
  const v = data as Record<string, unknown>;
  const s = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : null);
  return { data_venda_realizada: s("data_venda_realizada"), reservada_em: s("reservada_em"), consolidada_em: s("consolidada_em") };
}
/**
 * Grava a data na venda (e no cartão ligado e na viagem). Devolve null se gravou,
 * ou o aviso pra mostrar (a venda já foi salva: a data não trava o resto).
 */
export async function gravarDataDaVenda(vendaId: string, dia: string): Promise<string | null> {
  const { error } = await supabase.rpc("venda_data_venda", { p_venda: vendaId, p_data: dia });
  if (!error) return null;
  const m = `${error.message ?? ""} ${error.code ?? ""}`;
  if (/PGRST202|venda_data_venda/.test(m) && /not find|não|PGRST202/i.test(m)) return " A data da venda ainda não foi gravada: falta aplicar a migration 0537 no banco.";
  if (/data-da-venda-futura/.test(m)) return " A data da venda não pode ser no futuro.";
  if (/sem-permissao/.test(m)) return " Sem permissão para gravar a data da venda.";
  return ` A data da venda não foi gravada (${error.message}).`;
}
