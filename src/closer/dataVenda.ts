// src/closer/dataVenda.ts — 17/12/2026: a "Data da venda realizada" do cartão (0533). Regras puras.
const SO_DIA = /^\d{4}-\d{2}-\d{2}$/;
/** Dia (AAAA-MM-DD) no horário de Brasília. */
export const diaSp = (quando: string | number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(quando));

export interface CartaoComData { data_venda_realizada?: string | null; pre_venda_em?: string | null; consolidada_em?: string | null }
/** O que já foi gravado ou, sem isso, o dia em que a venda foi reservada/lançada. */
export function dataVendaSugerida(n: CartaoComData): string {
  if (n.data_venda_realizada) return n.data_venda_realizada.slice(0, 10);
  const quando = n.pre_venda_em || n.consolidada_em;
  return quando ? diaSp(quando) : "";
}
/** null = pode gravar. */
export function problemaDataVenda(dia: string, hoje = diaSp(Date.now())): string | null {
  if (!SO_DIA.test(dia) || dia < "2020-01-01") return "Preencha a data da venda realizada.";
  if (dia > hoje) return "A data da venda não pode ser no futuro.";
  return null;
}
