// src/cancelamento/api.ts
// -----------------------------------------------------------------------------
// CANCELAR VENDA — UM PROCESSO SÓ PARA TODAS AS ÁREAS (0433, Bruno 30/11/2026).
//
// O mesmo botão no Closer, no Operacional (passageiro da expedição), no Rel
// (viagem) e no Financeiro. Serve para venda feita no QS E para venda antiga que
// veio do Bitrix (passageiro sem venda_id). Tira de tudo: vaga da expedição,
// viagem do Rel, parcelas a receber, comissão, portal do passageiro, card do
// Bitrix (venda do QS). Valor já pago → o Financeiro decide em "Cancelamentos".
//
//   venda_cancelamento_previa(p_passageiros, p_vendas, p_viagem) — quem sai, quanto foi pago
//   venda_cancelamento(p_passageiros, p_vendas, p_viagens, p_motivo, p_area) — o botão
//   cancelamento_decidir_fin(p_id, p_decisao, p_valor, p_obs) — Financeiro
//   qs_cancelamentos — o registro (RLS: quem pode cancelar lê)
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";

export type AreaCancelamento = "closer" | "operacional" | "relacionamento" | "financeiro" | "gestao";

export const ROTULO_AREA: Record<AreaCancelamento, string> = {
  closer: "Closer", operacional: "Operacional", relacionamento: "Relacionamento", financeiro: "Financeiro", gestao: "Gestão",
};

export type PaxPrevia = {
  id: string; nome: string; tipo: string; status: string;
  expedicao_id: string | null; expedicao: string | null; embarque: string | null;
  venda_id: string | null; bitrix_deal_id: string | null;
  valor_contratado: number; valor_pago: number;
  escolhido: boolean; ja_cancelado: boolean; sugerido: boolean;
};
export type VendaPrevia = { id: string; estado: string; negocio_id: string | null; viagem_id: string | null; pago: number; a_receber: number };
export type ViagemPrevia = { id: string; titulo: string; status: string; embarque: string | null; pago: number; a_receber: number };
export type Previa = { passageiros: PaxPrevia[]; vendas: VendaPrevia[]; viagens: ViagemPrevia[] };

export type ResultadoCancelamentoUnico = {
  id: string; passageiros_cancelados: number; vendas_canceladas: number; viagens_canceladas: number;
  parcelas_canceladas: number; valor_pago: number; vagas_liberadas: number;
};

export type DecisaoFin = "reembolso_total" | "reembolso_parcial" | "reter_multa" | "credito" | "sem_reembolso";
export const ROTULO_DECISAO: Record<DecisaoFin, string> = {
  reembolso_total: "Reembolso total",
  reembolso_parcial: "Reembolso parcial",
  reter_multa: "Reter multa e devolver o resto",
  credito: "Vira crédito para outra viagem",
  sem_reembolso: "Sem reembolso",
};

export type Cancelamento = {
  id: string; criado_em: string; criado_por_nome: string | null; area: AreaCancelamento; motivo: string;
  titulo: string | null; pessoas: { id: string; nome: string; expedicao: string | null; valor_pago: number }[];
  venda_ids: string[]; passageiro_ids: string[]; viagem_ids: string[];
  valor_pago: number; parcelas_canceladas: number;
  fin_status: "sem_valor" | "a_decidir" | "decidido"; fin_decisao: DecisaoFin | null;
  fin_valor_devolver: number | null; fin_obs: string | null; fin_decidido_em: string | null;
};

const MSG: Record<string, string> = {
  "sem-permissao": "Você não tem permissão para cancelar esta venda.",
  "motivo-obrigatorio": "Escreva o motivo do cancelamento (mínimo 3 letras).",
  "nada-para-cancelar": "Nada para cancelar: escolha pelo menos uma pessoa.",
  "area-invalida": "Área inválida.",
  "decisao-invalida": "Escolha uma decisão.",
  "valor-obrigatorio": "Informe o valor a devolver.",
  "nao-encontrado": "Cancelamento não encontrado.",
};
function erro(e: { message: string }): Error {
  const chave = Object.keys(MSG).find((k) => e.message.includes(k));
  if (chave) return new Error(MSG[chave]);
  if (/function .*(venda_cancelamento|cancelamento_decidir_fin)|Could not find the function/i.test(e.message)) {
    return new Error("O cancelamento ainda não está ligado no banco (migration 0433).");
  }
  return new Error(e.message);
}

export async function previaCancelamento(o: { passageiros?: string[]; vendas?: string[]; viagem?: string | null }): Promise<Previa> {
  const { data, error } = await supabase.rpc("venda_cancelamento_previa", {
    p_passageiros: o.passageiros?.length ? o.passageiros : null,
    p_vendas: o.vendas?.length ? o.vendas : null,
    p_viagem: o.viagem ?? null,
  });
  if (error) throw erro(error);
  const d = (data ?? {}) as Partial<Previa>;
  return {
    passageiros: (d.passageiros ?? []).map((p) => ({ ...p, valor_pago: Number(p.valor_pago) || 0, valor_contratado: Number(p.valor_contratado) || 0 })),
    vendas: (d.vendas ?? []).map((v) => ({ ...v, pago: Number(v.pago) || 0, a_receber: Number(v.a_receber) || 0 })),
    viagens: (d.viagens ?? []).map((v) => ({ ...v, pago: Number(v.pago) || 0, a_receber: Number(v.a_receber) || 0 })),
  };
}

export async function cancelarVendaUnico(o: {
  passageiros: string[]; vendas: string[]; viagens: string[]; motivo: string; area: AreaCancelamento;
}): Promise<ResultadoCancelamentoUnico> {
  const { data, error } = await supabase.rpc("venda_cancelamento", {
    p_passageiros: o.passageiros, p_vendas: o.vendas, p_viagens: o.viagens, p_motivo: o.motivo.trim(), p_area: o.area,
  });
  if (error) throw erro(error);
  const r = (data ?? {}) as Record<string, unknown>;
  const n = (k: string) => Number(r[k]) || 0;
  return {
    id: String(r.id ?? ""), passageiros_cancelados: n("passageiros_cancelados"), vendas_canceladas: n("vendas_canceladas"),
    viagens_canceladas: n("viagens_canceladas"), parcelas_canceladas: n("parcelas_canceladas"),
    valor_pago: n("valor_pago"), vagas_liberadas: n("vagas_liberadas"),
  };
}

export function mensagemCancelamento(r: ResultadoCancelamentoUnico): string {
  const p: string[] = [];
  // 30/11: venda sem passageiro de expedição (aéreo, seguro…) não fala de vaga.
  if (r.passageiros_cancelados > 0) {
    p.push(r.passageiros_cancelados === 1 ? "1 passageiro cancelado (a vaga voltou)" : `${r.passageiros_cancelados} passageiros cancelados (as vagas voltaram)`);
  }
  if (r.viagens_canceladas) p.push(r.viagens_canceladas === 1 ? "viagem do Rel cancelada" : `${r.viagens_canceladas} viagens do Rel canceladas`);
  if (r.parcelas_canceladas) p.push(`${r.parcelas_canceladas} parcela(s) a receber cancelada(s)`);
  if (r.valor_pago > 0) p.push(`${brl(r.valor_pago)} já pagos: o Financeiro decide o reembolso`);
  return p.length ? "Venda cancelada: " + p.join("; ") + "." : "Venda cancelada.";
}

export async function listarCancelamentos(o: { soAdecidir?: boolean; limite?: number } = {}): Promise<Cancelamento[]> {
  let q = supabase.from("qs_cancelamentos")
    .select("id, criado_em, criado_por_nome, area, motivo, titulo, pessoas, venda_ids, passageiro_ids, viagem_ids, valor_pago, parcelas_canceladas, fin_status, fin_decisao, fin_valor_devolver, fin_obs, fin_decidido_em")
    .order("criado_em", { ascending: false })
    .limit(o.limite ?? 300);
  if (o.soAdecidir) q = q.eq("fin_status", "a_decidir");
  const { data, error } = await q;
  if (error) {
    if (/qs_cancelamentos/.test(error.message) && /does not exist|schema cache/i.test(error.message)) return [];
    throw erro(error);
  }
  return ((data ?? []) as Cancelamento[]).map((c) => ({
    ...c, valor_pago: Number(c.valor_pago) || 0,
    fin_valor_devolver: c.fin_valor_devolver == null ? null : Number(c.fin_valor_devolver),
    pessoas: Array.isArray(c.pessoas) ? c.pessoas : [],
  }));
}

export async function contarCancelamentosAdecidir(): Promise<number> {
  const { count, error } = await supabase.from("qs_cancelamentos").select("id", { count: "exact", head: true }).eq("fin_status", "a_decidir");
  if (error) return 0;
  return count ?? 0;
}

export async function decidirCancelamentoFin(id: string, decisao: DecisaoFin, valor: number | null, obs: string): Promise<void> {
  const { error } = await supabase.rpc("cancelamento_decidir_fin", { p_id: id, p_decisao: decisao, p_valor: valor, p_obs: obs });
  if (error) throw erro(error);
}

export const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const dataBr = (d: string | null | undefined) => {
  if (!d) return "";
  const s = d.slice(0, 10).split("-");
  return s.length === 3 ? `${s[2]}/${s[1]}/${s[0]}` : d;
};

export type PaxBusca = {
  id: string; nome: string; cpf: string | null; expedicao: string | null; embarque: string | null;
  status: string; venda_id: string | null; bitrix_deal_id: string | null;
};
/** Passageiro ativo (Pré-reserva/Confirmado) por nome ou CPF — a partir de 3 letras. */
export async function buscarPaxParaCancelar(termo: string): Promise<PaxBusca[]> {
  if (termo.trim().length < 3) return [];
  const { data, error } = await supabase.rpc("venda_cancelamento_buscar", { p_termo: termo.trim() });
  if (error) throw erro(error);
  return (data ?? []) as PaxBusca[];
}
