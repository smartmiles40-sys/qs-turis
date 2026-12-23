// 23/12/2026: a venda vira Contas a receber no Financeiro - STFV sozinha (função venda-receber, banco do financeiro).
// O QS só manda o id da venda + nome/CPF de quem está nela + a expedição; valores e formas o Financeiro lê
// da venda gravada. Não mostra nada do financeiro aqui (nem saldo, nem extrato).
import { supabase } from "@/lib/supabase";

const URL_RECEBER = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/venda-receber";

export interface DadosReceber {
  /** Quem comprou primeiro; depois quem vai junto. */
  pessoas: { nome: string; cpf?: string | null }[];
  expedicao?: { id: string; nome: string } | null;
}
export interface ResultadoReceber { ok?: boolean; titulos?: number; pulado?: string; erro?: string; sem_centro?: boolean }

async function chamar(corpo: Record<string, unknown>): Promise<ResultadoReceber> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { erro: "Entre no Agente Pro de novo." };
  try {
    const r = await fetch(URL_RECEBER, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify(corpo) });
    const j = (await r.json().catch(() => ({}))) as ResultadoReceber;
    return r.ok ? j : { erro: j.erro ?? `Financeiro fora do ar (${r.status})` };
  } catch (e) {
    return { erro: (e as Error).message };
  }
}

export const lancarNoReceber = (vendaId: string, d: DadosReceber) =>
  chamar({ acao: "lancar", venda_id: vendaId, pessoas: d.pessoas.map((p) => ({ nome: p.nome.trim(), cpf: p.cpf ?? "" })), expedicao: d.expedicao ?? null });

export const cancelarNoReceber = (vendaId: string) => chamar({ acao: "cancelar", venda_id: vendaId });

/** Texto curto para o aviso depois de gravar (vazio quando deu certo). */
export function avisoDoReceber(r: ResultadoReceber): string {
  if (r.erro) return ` Atenção: a venda gravou, mas não entrou no Contas a receber do Financeiro (${r.erro}). O financeiro lança pela Conferência de vendas.`;
  return "";
}

/** Para lançar uma venda já gravada (Conferência de vendas): pessoas e expedição lidas do QS. */
export async function dadosDaVendaGravada(vendaId: string, clienteId: string | null): Promise<DadosReceber> {
  const [ps, its] = await Promise.all([
    supabase.from("qs_venda_pessoas").select("cliente_id,comprador,removida_em").eq("venda_id", vendaId),
    supabase.from("qs_venda_itens").select("nome,dados").eq("venda_id", vendaId).eq("tipo", "expedicao").limit(1),
  ]);
  const vivas = ((ps.data ?? []) as { cliente_id: string; comprador: boolean; removida_em: string | null }[]).filter((p) => !p.removida_em);
  const ordem = [...new Set([...(clienteId ? [clienteId] : []), ...vivas.filter((p) => p.comprador).map((p) => p.cliente_id), ...vivas.map((p) => p.cliente_id)])];
  const { data: cls } = ordem.length ? await supabase.from("rel_clientes").select("id,nome,cpf").in("id", ordem) : { data: [] };
  const porId = new Map(((cls ?? []) as { id: string; nome: string; cpf: string | null }[]).map((c) => [c.id, c]));
  const pessoas = ordem.map((id) => porId.get(id)).filter((c): c is { id: string; nome: string; cpf: string | null } => !!c?.nome)
    .map((c) => ({ nome: c.nome, cpf: c.cpf ?? "" }));
  const it = (its.data ?? [])[0] as { nome: string; dados: { expedicao_id?: string } | null } | undefined;
  return { pessoas, expedicao: it?.dados?.expedicao_id ? { id: it.dados.expedicao_id, nome: it.nome } : null };
}

// ── 23/12 (Everton): situação do CLIENTE na venda (aba Financeiro da viagem) — só pagamentos dele ────────
export type SituacaoParcela = "pago" | "aberto" | "atrasado";
export interface SituacaoVenda {
  ok?: boolean; erro?: string; cancelada?: boolean; acompanhado?: boolean;
  status?: "quitado" | "entrada_paga" | "em_aberto" | "em_atraso" | "sem_pagamento";
  total?: number; pago?: number; aberto?: number; atrasado?: number;
  linhas?: { pessoa: string | null; forma: string; total: number; parcelas: { n: number; vencimento: string; valor: number; situacao: SituacaoParcela }[] }[];
}
export const situacaoDaVenda = (vendaId: string) => chamar({ acao: "situacao", venda_id: vendaId }) as unknown as Promise<SituacaoVenda>;
