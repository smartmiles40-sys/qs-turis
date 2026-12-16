// src/expedicoes/valores/dados.ts
// Valor de cada passageiro (pedido do Bruno, 28/10): contratado, condição (padrão /
// sem aéreo / ExpedAmigo / especial com texto), pago, saldo e status. Migration 0220:
//   - exp_pax_salvar_valores(p_pax, p_patch) → grava e o banco registra quem mudou
//     (exp_valor_historico) e recalcula status_financeiro;
//   - exp_valores_financeiro(p_exp) → plano de parcelas do Financeiro (fin_planos/
//     fin_parcelas) ligado a cada passageiro, quando existir;
//   - expedicoes.preco_sem_aereo_brl → preço de referência sem aéreo.
// O saldo (saldo_brl) é coluna gerada no banco: contratado − pago.
import { supabase, lerTudo, erroOuDados, traduzirErro } from "../lib/banco";
import type { CondicaoPagamento, PassageiroRow } from "../lib/database";
import { pagoEfetivo } from "./fontePago";

export const CONDICOES: { id: CondicaoPagamento; rotulo: string; dica: string }[] = [
  { id: "padrao", rotulo: "Padrão", dica: "preço cheio, com aéreo" },
  { id: "sem_aereo", rotulo: "Sem aéreo", dica: "cliente comprou só o terrestre" },
  { id: "sem_aereo_call", rotulo: "Sem aéreo + call", dica: "só o terrestre, fechado na call" },
  { id: "expedamigo", rotulo: "ExpedAmigo", dica: "condição de quem já viajou com a gente" },
  { id: "especial", rotulo: "Especial", dica: "descreva a condição" },
];
export const rotuloCondicao = (c: CondicaoPagamento | null | undefined) => CONDICOES.find((x) => x.id === (c ?? "padrao"))?.rotulo ?? "Padrão";

export type StatusFin = "Sem valor" | "Em aberto" | "Parcial" | "Quitado";
/** Mesma conta do gatilho da 0220 (vale mesmo antes da migration, quando o banco ainda grava "Em aberto"). */
export function statusFin(contratado: number, pago: number): StatusFin {
  if (!(contratado > 0)) return pago > 0 ? "Parcial" : "Sem valor";
  if (pago >= contratado) return "Quitado";
  return pago > 0 ? "Parcial" : "Em aberto";
}
export const TOM_STATUS: Record<StatusFin, "ok" | "aviso" | "erro" | "neutro"> = {
  "Sem valor": "neutro", "Em aberto": "erro", Parcial: "aviso", Quitado: "ok",
};

export type PaxValor = Pick<PassageiroRow,
  "id" | "nome_completo" | "tipo" | "status_reserva" | "cpf" | "cliente_id" | "valor_contratado_brl" | "valor_pago_brl" | "saldo_brl" | "status_financeiro"
  | "condicao_pagamento" | "condicao_obs" | "valor_atualizado_em" | "valor_atualizado_por_nome" | "created_at">
  // 0214: passageiro que veio de uma venda do QS (o valor dele volta pra venda — 0338).
  & { venda_id?: string | null };

export type PlanoFin = {
  passageiro_id: string; plano_id: string; plano_total: number | null; recebido: number; a_receber: number;
  parcelas_abertas: number; proximo_vencimento: string | null; pax_no_plano: number;
  // Ponte 0387 (v_pax_financeiro): vencido por passageiro e por onde o plano foi achado.
  vencido?: number; parcelas_vencidas?: number; ultima_baixa_em?: string | null; ligado_por?: "venda" | "viagem";
};

export type Historico = {
  id: string; passageiro_id: string; campo: string; antes: string | null; depois: string | null; usuario_nome: string | null; criado_em: string;
};

const COLS_BASE = "id, nome_completo, tipo, status_reserva, cpf, cliente_id, valor_contratado_brl, valor_pago_brl, saldo_brl, status_financeiro, created_at";
const COLS_0220 = ", condicao_pagamento, condicao_obs, valor_atualizado_em, valor_atualizado_por_nome, venda_id";

/** Sem a 0220 aplicada as colunas novas não existem: lê as antigas e avisa. */
export async function carregarValores(expId: string): Promise<{ pax: PaxValor[]; planos: Map<string, PlanoFin>; historico: Historico[]; migracao: boolean }> {
  let migracao = true;
  let pax: PaxValor[];
  try {
    pax = await lerTudo<PaxValor>("passageiros", (q) => q.eq("expedicao_id", expId), COLS_BASE + COLS_0220);
  } catch {
    migracao = false;
    pax = await lerTudo<PaxValor>("passageiros", (q) => q.eq("expedicao_id", expId), COLS_BASE);
  }
  const planos = new Map<string, PlanoFin>();
  let historico: Historico[] = [];
  if (migracao) {
    const [rp, rh] = await Promise.all([
      supabase.rpc("exp_valores_financeiro", { p_exp: expId }),
      supabase.from("exp_valor_historico").select("id, passageiro_id, campo, antes, depois, usuario_nome, criado_em")
        .eq("expedicao_id", expId).order("criado_em", { ascending: false }).limit(60),
    ]);
    for (const p of (rp.data ?? []) as PlanoFin[]) planos.set(p.passageiro_id, p);
    historico = (rh.data ?? []) as Historico[];
    // Ponte 0387: v_pax_financeiro acha o plano também pela venda do QS (venda_id) e traz o
    // vencido. Sem a migration, ou sem acesso ao Financeiro (RLS), fica só o RPC acima.
    try {
      const rv = await supabase.from("v_pax_financeiro")
        .select("passageiro_id, plano_id, plano_total, recebido, a_receber, vencido, parcelas_abertas, parcelas_vencidas, proximo_vencimento, ultima_baixa_em, pax_no_plano, ligado_por")
        .eq("expedicao_id", expId);
      if (!rv.error) for (const v of (rv.data ?? []) as PlanoFin[]) planos.set(v.passageiro_id, { ...planos.get(v.passageiro_id), ...v });
    } catch { /* sem a view: segue com o RPC */ }
  }
  pax.sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR"));
  return { pax, planos, historico, migracao };
}

export type PatchValor = Partial<Pick<PassageiroRow, "valor_contratado_brl" | "valor_pago_brl" | "condicao_pagamento" | "condicao_obs">>;

export async function salvarValores(paxId: string, patch: PatchValor) {
  const { data, error } = await supabase.rpc("exp_pax_salvar_valores", { p_pax: paxId, p_patch: patch });
  if (error) {
    if (/exp_pax_salvar_valores/.test(error.message) && /not find|does not exist|schema cache/i.test(error.message)) {
      throw new Error("Falta aplicar a migration 0220 no banco pra salvar valores.");
    }
    throw new Error(traduzirErro(error.message));
  }
  return data;
}

/** Os preços da expedição (0439 + 0529): padrão = preco_venda_brl · em call = preco_call_brl · sem aéreo = preco_sem_aereo_brl · sem aéreo + call = preco_sem_aereo_call_brl. */
export type CampoPreco = "preco_venda_brl" | "preco_call_brl" | "preco_sem_aereo_brl" | "preco_sem_aereo_call_brl";
export async function salvarPrecoReferencia(expId: string, campo: CampoPreco, valor: number | null) {
  const patch = campo === "preco_venda_brl" ? { preco_venda_brl: valor ?? 0 } : { [campo]: valor };
  erroOuDados(await supabase.from("expedicoes").update(patch).eq("id", expId));
}

/** Referência sugerida pra condição (ExpedAmigo não tem preço de tabela). */
export function precoSugerido(c: CondicaoPagamento | null | undefined, comAereo: number | null | undefined, semAereo: number | null | undefined, call?: number | null, semAereoCall?: number | null): number | null {
  if ((c ?? "padrao") === "padrao") return comAereo && comAereo > 0 ? comAereo : null;
  if (c === "sem_aereo") return semAereo && semAereo > 0 ? semAereo : null;
  if (c === "sem_aereo_call") return semAereoCall && Number(semAereoCall) > 0 ? Number(semAereoCall) : null;
  if (c === "especial") return call && Number(call) > 0 ? Number(call) : null;
  return null;
}

/** Pago que vale para o passageiro: o do Financeiro quando o plano é só dele (ponte 0387). */
export const pagoDe = (p: PaxValor, planos?: Map<string, PlanoFin>) => pagoEfetivo(p.valor_pago_brl, planos?.get(p.id)).valor;

/** Totais da expedição (cancelados ficam de fora). Com `planos`, o recebido segue o Financeiro. */
export function totais(pax: PaxValor[], planos?: Map<string, PlanoFin>) {
  const ativos = pax.filter((p) => p.status_reserva !== "Cancelado");
  const vendido = ativos.reduce((s, p) => s + Number(p.valor_contratado_brl || 0), 0);
  const recebido = ativos.reduce((s, p) => s + pagoDe(p, planos), 0);
  const aReceber = ativos.reduce((s, p) => s + Math.max(0, Number(p.valor_contratado_brl || 0) - pagoDe(p, planos)), 0);
  const porStatus: Record<StatusFin, number> = { "Sem valor": 0, "Em aberto": 0, Parcial: 0, Quitado: 0 };
  const porCondicao: Record<CondicaoPagamento, number> = { padrao: 0, sem_aereo: 0, sem_aereo_call: 0, expedamigo: 0, especial: 0 };
  for (const p of ativos) {
    porStatus[statusFin(Number(p.valor_contratado_brl || 0), pagoDe(p, planos))]++;
    porCondicao[p.condicao_pagamento ?? "padrao"]++;
  }
  return { ativos: ativos.length, vendido, recebido, aReceber, porStatus, porCondicao };
}

const NOMES_CAMPO: Record<string, string> = {
  valor_contratado_brl: "Contratado", valor_pago_brl: "Pago", condicao_pagamento: "Condição", condicao_obs: "Texto da condição",
};
export const nomeCampo = (c: string) => NOMES_CAMPO[c] ?? c;
