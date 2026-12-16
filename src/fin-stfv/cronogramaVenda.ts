// src/fin-stfv/cronogramaVenda.ts — regra pura (testada em tests/fin/cronogramaVenda.test.ts).
import { r2, somaMeses } from "./fmt";

// ── 16/12 (Everton): "em aberto ≠ em atraso" ─────────────────────────────────
// O vencimento vem das linhas de pagamento da venda: Link de pagamento = 1 cobrança
// do valor cheio na data; Pix / Pix de entrada / Crédito recorrente = N parcelas mensais
// a partir da data. O que caiu pelo QS (links pagos + Pix recebidos) abate na ordem.
// Transferência e formas antigas não passam pelo QS: não entram no atraso.
const FORMAS_UMA = new Set(["credito", "link", "cartao"]);
const FORMAS_MES = new Set(["pix", "pix_entrada", "credito_recorrente"]);
export function cronograma(linhas: { forma: string; valor: number; data: string | null; parcelas: number | null }[], recebido: number, dia: string) {
  const itens: { data: string; valor: number }[] = [];
  for (const l of linhas) {
    if (!l.data || !(l.valor > 0)) continue;
    const d = l.data.slice(0, 10);
    if (FORMAS_UMA.has(l.forma)) { itens.push({ data: d, valor: l.valor }); continue; }
    if (!FORMAS_MES.has(l.forma)) continue;
    const n = l.forma === "pix_entrada" ? 1 : Math.max(1, Math.min(48, Number(l.parcelas) || 1));
    const base = Math.floor((l.valor * 100) / n) / 100;
    for (let i = 0; i < n; i++) itens.push({ data: somaMeses(d, i), valor: i === n - 1 ? r2(l.valor - base * (n - 1)) : base });
  }
  itens.sort((a, b) => a.data.localeCompare(b.data));
  let sobra = recebido, atraso = 0, atrasoDesde: string | null = null, proximo: { data: string; valor: number } | null = null;
  for (const it of itens) {
    const coberto = Math.min(sobra, it.valor);
    sobra = r2(sobra - coberto);
    const falta = r2(it.valor - coberto);
    if (falta < 0.01) continue;
    if (it.data < dia) { atraso = r2(atraso + falta); atrasoDesde ??= it.data; }
    else if (!proximo) proximo = { data: it.data, valor: falta };
  }
  return { atraso, atrasoDesde, proximo };
}
