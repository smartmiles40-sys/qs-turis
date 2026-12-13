// src/venda/juntarPix.ts — regra pura (sem navegador), testada em tests/venda/juntarPix.test.ts.
import { linhaVazia, type LinhaPagamento } from "./vendaFinal";
import { lerValor } from "./vendaRegras";

/** O que a regra precisa de um Pix do QS. */
export interface PixRecebido { txid: string; valor: number; recebido_em: string | null }
const diaBr = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

/**
 * 13/12: põe os Pix que caíram nas linhas de pagamento da venda, sem repetir.
 * • já tem a marca do Pix (obs "Pix QS <txid>") → nada;
 * • o 1º vira a linha "Pix entrada" (aproveita a que está em branco ou a digitada à mão com o mesmo valor);
 * • os outros entram como "Pix" (aproveitando linha digitada à mão com mesmo valor e sem marca).
 */
export function juntarPixNasLinhas(atual: LinhaPagamento[], caiu: PixRecebido[]): LinhaPagamento[] {
  let l = atual.filter((x) => x.forma || x.valor.trim() || x.data);   // tira as linhas em branco
  const marca = (p: PixRecebido) => `Pix QS ${p.txid}`;
  const igual = (x: LinhaPagamento, p: PixRecebido) => Math.abs((lerValor(x.valor) ?? -1) - Number(p.valor)) < 0.005;
  let somaNova = 0;
  for (const p of caiu) {
    if (l.some((x) => x.obs.includes(p.txid))) continue;
    somaNova += Number(p.valor);
    const dia = diaBr(p.recebido_em!);
    const dados = { valor: String(Number(p.valor)).replace(".", ","), data: dia, parcelas: "1" };
    const obs = (x: LinhaPagamento) => (x.obs.trim() ? `${x.obs.trim()} · ${marca(p)}` : marca(p));
    const aMao = l.findIndex((x) => (x.forma === "pix_entrada" || x.forma === "pix") && igual(x, p) && !x.obs.includes("Pix QS"));
    if (aMao >= 0) { l = l.map((x, i) => (i === aMao ? { ...x, ...dados, data: x.data || dia, obs: obs(x) } : x)); continue; }
    const temEntrada = l.some((x) => x.forma === "pix_entrada" && (lerValor(x.valor) ?? 0) > 0);
    const entradaVazia = l.findIndex((x) => x.forma === "pix_entrada" && !(lerValor(x.valor) ?? 0));
    if (!temEntrada && entradaVazia >= 0) { l = l.map((x, i) => (i === entradaVazia ? { ...x, ...dados, obs: obs(x) } : x)); continue; }
    const nova = { ...linhaVazia(), forma: temEntrada ? "pix" as const : "pix_entrada" as const, ...dados, obs: marca(p) };
    l = temEntrada ? [...l, nova] : [nova, ...l];
  }
  // A linha "do resto" que a tela pré-preenche com o total (sem forma, sem data) desconta o que já caiu.
  const resto = l.findIndex((x) => !x.forma && !x.data && (lerValor(x.valor) ?? 0) > 0);
  if (somaNova > 0 && resto >= 0) {
    const v = Math.round(((lerValor(l[resto].valor) ?? 0) - somaNova) * 100) / 100;
    l = v > 0 ? l.map((x, i) => (i === resto ? { ...x, valor: String(v).replace(".", ",") } : x)) : l.filter((_, i) => i !== resto);
  }
  return l.length ? l : [linhaVazia()];
}
