// src/fin/cartoes/contas.ts
// -----------------------------------------------------------------------------
// CARTÕES DA EMPRESA — as CONTAS puras (Bruno, 06/11/2026: "toda vez que
// tivermos gastos no cartão deve ser provisionado qual foi o cartão… até mesmo
// para não estourarmos limites e conseguirmos fazer todo centro de custos").
//
// Nada aqui fala com o banco (os testes importam este arquivo). O banco faz as
// MESMAS contas em SQL (migration 0331: fin_cartao_fatura_de / gerar parcelas);
// se mudar uma regra aqui, mude lá também — os testes em tests/fin/ descrevem a regra.
//
// Regras:
//   • Dia de fechamento F: compra ANTES do dia F cai na fatura que fecha neste
//     mês; compra NO dia F ou depois cai na fatura do mês seguinte ("melhor dia
//     de compra" = dia do fechamento). Mês curto: F=31 vira o último dia do mês.
//   • Vencimento V: se V > F vence no mesmo mês do fechamento; senão, no mês
//     seguinte. A fatura é identificada pelo mês em que FECHA (competência).
//   • Parcelado em N: parcela i cai na competência + (i-1) meses. Os centavos
//     que sobram da divisão vão na 1ª parcela (como os bancos fazem).
//   • Moeda estrangeira: valor em reais = valor × câmbio × (1 + IOF%/100),
//     arredondado em centavos.
//   • Limite usado = tudo que ainda não foi pago (realizado + provisionado +
//     parcelas futuras); pagar a fatura libera o que estava nela.
// -----------------------------------------------------------------------------

/** "2026-11-06" → [2026, 11, 6] */
function partes(iso: string): [number, number, number] {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  return [a, m, d];
}
const dois = (n: number) => String(n).padStart(2, "0");
const iso = (a: number, m: number, d: number) => `${a}-${dois(m)}-${dois(d)}`;

/** Quantos dias tem o mês (m de 1 a 12). */
export function diasNoMes(ano: number, mes: number): number {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

/** Soma meses a (ano, mês) → [ano, mês]. */
export function somarMeses(ano: number, mes: number, n: number): [number, number] {
  const t = ano * 12 + (mes - 1) + n;
  return [Math.floor(t / 12), (t % 12) + 1];
}

/** Dia `dia` no mês, sem passar do último dia (31 em fevereiro → 28/29). */
function diaNoMes(ano: number, mes: number, dia: number): string {
  return iso(ano, mes, Math.min(Math.max(1, dia), diasNoMes(ano, mes)));
}

export interface FaturaCalc {
  /** 1º dia do mês em que a fatura fecha ("2026-11-01"). */
  competencia: string;
  fechamento: string;
  vencimento: string;
}

/** A fatura que fecha no mês (ano, mes) de um cartão com fechamento F e vencimento V. */
export function faturaDoMes(ano: number, mes: number, diaFechamento: number, diaVencimento: number): FaturaCalc {
  const fechamento = diaNoMes(ano, mes, diaFechamento);
  const [va, vm] = diaVencimento > diaFechamento ? [ano, mes] : somarMeses(ano, mes, 1);
  return { competencia: iso(ano, mes, 1), fechamento, vencimento: diaNoMes(va, vm, diaVencimento) };
}

/** Em qual fatura cai uma compra feita em `dataCompra`. */
export function faturaDaCompra(dataCompra: string, diaFechamento: number, diaVencimento: number): FaturaCalc {
  const [a, m, d] = partes(dataCompra);
  const fechaEste = Math.min(diaFechamento, diasNoMes(a, m));
  const [ca, cm] = d < fechaEste ? [a, m] : somarMeses(a, m, 1);
  return faturaDoMes(ca, cm, diaFechamento, diaVencimento);
}

/** Divide `total` (reais) em `n` parcelas de centavos exatos; a sobra vai na 1ª. */
export function dividirParcelas(total: number, n: number): number[] {
  const q = Math.max(1, Math.floor(n));
  const centavos = Math.round(total * 100);
  const base = Math.trunc(centavos / q);
  const sobra = centavos - base * q;
  return Array.from({ length: q }, (_, i) => (i === 0 ? base + sobra : base) / 100);
}

export interface ParcelaCalc extends FaturaCalc { numero: number; total: number; valor: number }

/** As parcelas de uma compra, cada uma na sua fatura. */
export function parcelasDaCompra(dataCompra: string, valorBrl: number, n: number, diaFechamento: number, diaVencimento: number): ParcelaCalc[] {
  const primeira = faturaDaCompra(dataCompra, diaFechamento, diaVencimento);
  const [a, m] = partes(primeira.competencia);
  const valores = dividirParcelas(valorBrl, n);
  return valores.map((valor, i) => {
    const [pa, pm] = somarMeses(a, m, i);
    return { numero: i + 1, total: valores.length, valor, ...faturaDoMes(pa, pm, diaFechamento, diaVencimento) };
  });
}

/** Valor em reais de uma compra em moeda estrangeira (com IOF). Em BRL, câmbio 1 e IOF 0. */
export function paraReais(valor: number, cambio: number, iofPct: number): number {
  if (!Number.isFinite(valor) || !Number.isFinite(cambio) || !Number.isFinite(iofPct)) return NaN;
  return Math.round(valor * cambio * (1 + iofPct / 100) * 100) / 100;
}

/** IOF padrão de compra no cartão em moeda estrangeira (o financeiro pode trocar no lançamento). */
export const IOF_PADRAO = 3.5;

// ── Limite ──────────────────────────────────────────────────────────────────

export type StatusLanc = "provisionado" | "realizado" | "conciliado" | "cancelado" | "estornado";
export const STATUS_QUE_OCUPAM: StatusLanc[] = ["provisionado", "realizado", "conciliado"];

export interface ParcelaDoLimite { valor: number; status: StatusLanc; faturaPaga: boolean }
export interface Limite {
  limite: number | null;
  realizado: number;
  provisionado: number;
  usado: number;
  /** null = cartão sem limite cadastrado (débito). */
  disponivel: number | null;
  /** 0–100+ (pode passar de 100 quando estourou). */
  pct: number | null;
  faixa: "ok" | "atencao" | "estourado" | "sem_limite";
}

const centavos = (n: number) => Math.round(n * 100) / 100;

/** Faixa da barra: 80% acende o aviso, 100% é estouro. */
export function faixaDoUso(pct: number | null): Limite["faixa"] {
  if (pct === null) return "sem_limite";
  if (pct >= 100) return "estourado";
  if (pct >= 80) return "atencao";
  return "ok";
}

/** Limite total, usado (realizado + provisionado, só parcelas de fatura ainda não paga) e disponível. */
export function calcularLimite(limite: number | null, parcelas: ParcelaDoLimite[]): Limite {
  let realizado = 0, provisionado = 0;
  for (const p of parcelas) {
    if (p.faturaPaga || !STATUS_QUE_OCUPAM.includes(p.status)) continue;
    if (p.status === "provisionado") provisionado += p.valor; else realizado += p.valor;
  }
  realizado = centavos(realizado); provisionado = centavos(provisionado);
  const usado = centavos(realizado + provisionado);
  if (limite === null || !(limite > 0)) return { limite: null, realizado, provisionado, usado, disponivel: null, pct: null, faixa: "sem_limite" };
  const pct = Math.round((usado / limite) * 1000) / 10;
  return { limite, realizado, provisionado, usado, disponivel: centavos(limite - usado), pct, faixa: faixaDoUso(pct) };
}

/** Um lançamento novo de `valor` passa do disponível? (null = sem limite: nunca passa). */
export function estouraLimite(disponivel: number | null, valor: number): boolean {
  return disponivel !== null && valor > disponivel + 0.004;
}

/** Disponível de um cartão virtual que divide o limite do físico: o menor entre o sublimite dele e o do pai. */
export function disponivelDoFilho(subDisponivel: number | null, paiDisponivel: number | null): number | null {
  if (subDisponivel === null) return paiDisponivel;
  if (paiDisponivel === null) return subDisponivel;
  return Math.min(subDisponivel, paiDisponivel);
}

// ── Textos e CSV ────────────────────────────────────────────────────────────

/** "1234,56" / "1.234,56" / "1234.56" → 1234.56 (NaN se não for número). */
export function lerNumero(s: string | number | null | undefined): number {
  if (typeof s === "number") return s;
  const t = String(s ?? "").trim().replace(/\s/g, "").replace(/^R\$/, "");
  if (!t) return NaN;
  const n = t.includes(",") ? Number(t.replace(/\./g, "").replace(",", ".")) : Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** 1234.5 → "1.234,50" (número brasileiro, sem símbolo — pro CSV). */
export function numeroBr(n: number | null | undefined, casas = 2): string {
  const v = Number(n ?? 0);
  const [int, dec] = Math.abs(v).toFixed(casas).split(".");
  const milhar = int.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${v < 0 ? "-" : ""}${milhar}${casas ? `,${dec}` : ""}`;
}

/** Uma célula do CSV: aspas quando tem ; " ou quebra de linha. */
function celula(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : typeof v === "number" ? numeroBr(v) : String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV com separador ";" (Excel em português), CRLF e números brasileiros. */
export function montarCsv(cabecalho: string[], linhas: (string | number | null | undefined)[][]): string {
  return [cabecalho, ...linhas].map((l) => l.map(celula).join(";")).join("\r\n");
}

const MESES_CURTOS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** "2026-11-01" → "nov/26" */
export function mesCurto(iso: string): string {
  const [a, m] = partes(iso);
  return `${MESES_CURTOS[m - 1]}/${String(a).slice(2)}`;
}
/** "2026-11-01" → "novembro de 2026" */
export function mesLongo(iso: string): string {
  const [a, m] = partes(iso);
  return `${MESES_LONGOS[m - 1]} de ${a}`;
}
/** Os meses de `de` até `ate` ("AAAA-MM"), inclusive → ["2026-09-01", …]. Máx. 36. */
export function mesesEntre(de: string, ate: string): string[] {
  const [a1, m1] = partes(`${de.slice(0, 7)}-01`);
  const [a2, m2] = partes(`${ate.slice(0, 7)}-01`);
  const n = Math.min(36, (a2 * 12 + m2) - (a1 * 12 + m1) + 1);
  return Array.from({ length: Math.max(0, n) }, (_, i) => { const [a, m] = somarMeses(a1, m1, i); return iso(a, m, 1); });
}

/** Só os 4 últimos dígitos (o cadastro nunca guarda o número completo). */
export function finalValido(s: string): boolean {
  return /^\d{4}$/.test(s.trim());
}
