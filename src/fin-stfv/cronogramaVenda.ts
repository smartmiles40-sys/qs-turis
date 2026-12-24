// src/fin-stfv/cronogramaVenda.ts — regra pura (testada em tests/fin/cronogramaVenda.test.ts).
import { r2, somaMeses } from "./fmt";
const somaDiasIso = (d: string, n: number) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);

// ── 16/12 (Everton): "em aberto ≠ em atraso" ─────────────────────────────────
// O vencimento vem das linhas de pagamento da venda: Link de pagamento = 1 cobrança
// do valor cheio na data; Pix / Pix de entrada / Crédito recorrente = N parcelas mensais
// a partir da data. O que caiu pelo QS (links pagos + Pix recebidos) abate na ordem.
// Transferência e formas antigas não passam pelo QS: não entram no atraso.
const FORMAS_UMA = new Set(["credito", "link", "cartao"]);
const FORMAS_MES = new Set(["pix", "pix_entrada", "credito_recorrente"]);
//
// 16/12 (2ª volta): (a) linha ligada a um link ("Link QS <id>" na obs) usa o "paga até" do link, se houver;
// (b) data mais de 30 dias ANTES da venda é erro de digitação (ex.: 2025 no lugar de 2026): não vira atraso,
// vira aviso "datasEstranhas" para conferir.
const MARCA_LINK = /Link QS ([0-9a-f-]{36})/i;
export function cronogramaCompleto(
  linhas: { forma: string; valor: number; data: string | null; parcelas: number | null; obs?: string | null }[],
  recebido: number, dia: string,
  opts: { inicioVenda?: string; vencLink?: Map<string, string> } = {},
) {
  const itens: { data: string; valor: number }[] = [];
  // 24/12 (Everton): o Financeiro controla só o PRIMEIRO pagamento de cada linha (entrada, 1ª parcela, link);
  // da 2ª parcela em diante quem cobra é o Asaas, sozinho.
  const primeiros: { data: string; valor: number }[] = [];
  const limite = opts.inicioVenda ? somaDiasIso(opts.inicioVenda.slice(0, 10), -30) : null;
  let datasEstranhas = 0;
  for (const l of linhas) {
    if (!l.data || !(l.valor > 0)) continue;
    const idLink = l.obs?.match(MARCA_LINK)?.[1];
    const d = (idLink && opts.vencLink?.get(idLink)) || l.data.slice(0, 10);
    if (limite && d < limite) { datasEstranhas++; continue; }
    if (FORMAS_UMA.has(l.forma)) { itens.push({ data: d, valor: l.valor }); primeiros.push({ data: d, valor: l.valor }); continue; }
    if (!FORMAS_MES.has(l.forma)) continue;
    const n = l.forma === "pix_entrada" ? 1 : Math.max(1, Math.min(48, Number(l.parcelas) || 1));
    const base = Math.floor((l.valor * 100) / n) / 100;
    for (let i = 0; i < n; i++) itens.push({ data: somaMeses(d, i), valor: i === n - 1 ? r2(l.valor - base * (n - 1)) : base });
    primeiros.push({ data: d, valor: n === 1 ? l.valor : base });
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
  // O primeiro pagamento: o recebido abate as primeiras parcelas, da mais antiga para a mais nova.
  primeiros.sort((a, b) => a.data.localeCompare(b.data));
  let sobraI = recebido;
  const inicial = { total: r2(primeiros.reduce((t, x) => t + x.valor, 0)), falta: 0, atraso: 0, atrasoDesde: null as string | null, proximo: null as { data: string; valor: number } | null };
  for (const it of primeiros) {
    const coberto = Math.min(sobraI, it.valor);
    sobraI = r2(sobraI - coberto);
    const falta = r2(it.valor - coberto);
    if (falta < 0.01) continue;
    inicial.falta = r2(inicial.falta + falta);
    if (it.data < dia) { inicial.atraso = r2(inicial.atraso + falta); inicial.atrasoDesde ??= it.data; }
    else if (!inicial.proximo) inicial.proximo = { data: it.data, valor: falta };
  }
  return { atraso, atrasoDesde, proximo, datasEstranhas, inicial };
}

/** O cronograma de sempre (sem o primeiro pagamento). */
export function cronograma(...a: Parameters<typeof cronogramaCompleto>) {
  const { inicial: _i, ...r } = cronogramaCompleto(...a);
  return r;
}
