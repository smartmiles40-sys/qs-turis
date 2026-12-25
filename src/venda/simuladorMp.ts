// src/venda/simuladorMp.ts
// -----------------------------------------------------------------------------
// SIMULADOR MERCADO PAGO (24/12/2026, Everton): pacote e outros produtos são parcelados no cartão
// para o cliente, sem juros na tela dele (a empresa assume), e o dinheiro cai de uma vez.
// O vendedor diz quanto precisa receber LÍQUIDO e em quantas vezes; o simulador diz quanto cobrar.
//   • valor da venda = o que o cliente paga (Everton: "o valor da venda tem que ser o total que o cliente pagou");
//   • a taxa do Mercado Pago entra como CUSTO do item (a margem continua certa).
// As taxas ficam só no banco do Financeiro (função mp-taxas, lida em ./taxasMp); este arquivo não guarda nenhuma.
// -----------------------------------------------------------------------------
export interface TaxaMp { parcelas: number; taxa_venda: number; taxa_parcelamento: number }
export interface Simulacao {
  parcelas: number;
  /** % total que o Mercado Pago desconta (venda + parcelamento). */
  taxaPct: number;
  /** O que o cliente paga (valor do link e da venda). */
  cobrar: number;
  /** Valor de cada parcela que o cliente vê. */
  parcela: number;
  /** Quanto o Mercado Pago desconta: vira custo. */
  taxa: number;
  /** Quanto cai na conta. */
  liquido: number;
}

const centavos = (n: number) => Math.round(n * 100) / 100;

/** Quanto cobrar para cair `liquido` limpo. Arredonda PARA CIMA no centavo (nunca falta dinheiro). */
export function simular(liquido: number, parcelas: number, taxas: TaxaMp[]): Simulacao | null {
  const t = taxas.find((x) => x.parcelas === parcelas);
  if (!t || !(liquido > 0)) return null;
  const taxaPct = t.taxa_venda + t.taxa_parcelamento;
  if (!(taxaPct >= 0 && taxaPct < 100)) return null;
  const cobrar = Math.ceil(centavos((liquido / (1 - taxaPct / 100)) * 100)) / 100;
  // A taxa (custo) é o que sobe acima do líquido: assim valor da venda = líquido + taxa, sem sobrar centavo.
  // (O Mercado Pago desconta cobrar × %, que dá no máximo 1 centavo a menos que isto.)
  const taxa = centavos(cobrar - liquido);
  return { parcelas, taxaPct: centavos(taxaPct), cobrar, parcela: centavos(cobrar / parcelas), taxa, liquido: centavos(liquido) };
}

/** Texto que vai na linha de pagamento (o Financeiro lê). */
export function textoDaLinha(s: Simulacao): string {
  const f = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return `Mercado Pago · ${s.parcelas}x de ${f(s.parcela)} sem juros · taxa ${f(s.taxa)} (${String(s.taxaPct).replace(".", ",")}%) · líquido ${f(s.liquido)}`;
}
/** 24/12 (Everton): na linha fica só o nº do pagamento (valor, parcelas e dia já estão nos campos; a taxa, no custo). */
export const textoPagamentoMp = (id: number | string) => `Mercado Pago · pagamento nº ${id}`;
export const ehLinhaMp = (obs: string | null | undefined) => /(^|·\s*)Mercado Pago ·/.test(obs ?? "");
/** Taxa já lançada nesta linha (simulou antes): para não somar no custo duas vezes. */
export function taxaMpDaLinha(obs: string | null | undefined): number {
  const m = /Mercado Pago ·.*?taxa R\$\s*([\d.]+,\d{2})/.exec(obs ?? "");
  return m ? Number(m[1].replace(/\./g, "").replace(",", ".")) : 0;
}
/** Tira o texto do Mercado Pago da observação (para trocar por um novo ou voltar ao Pagar.me). */
export const semTextoMp = (obs: string) => obs.replace(/(^|\s*·\s*)Mercado Pago · .*$/, "").trim();
