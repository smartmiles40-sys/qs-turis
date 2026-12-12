// src/fin-stfv/fmt.ts — formatos e datas do Financeiro - STFV.

export const brl = (v: number | null | undefined) =>
  (v ?? 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const brlR = (v: number | null | undefined) => `R$ ${brl(v)}`;

/** "AAAA-MM-DD" de hoje no fuso de Brasília (toISOString vira o dia às 21h). */
export function hoje(): string {
  const d = new Date();
  return ymd(d);
}
export function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function deYmd(s: string): Date {
  const [a, m, d] = s.split("-").map(Number);
  return new Date(a, m - 1, d);
}
export const dataBR = (s: string | null | undefined) => (s ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : "—");

/** Soma meses mantendo o dia (31/01 + 1 mês = 28/02). */
export function somaMeses(s: string, n: number, diaFixo?: number | null): string {
  const d = deYmd(s);
  const alvo = new Date(d.getFullYear(), d.getMonth() + n, 1);
  const ultimo = new Date(alvo.getFullYear(), alvo.getMonth() + 1, 0).getDate();
  const dia = diaFixo === 0 ? ultimo : Math.min(diaFixo ?? d.getDate(), ultimo);
  alvo.setDate(dia);
  return ymd(alvo);
}
export function somaDias(s: string, n: number): string {
  const d = deYmd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const nomeMes = (i: number) => MESES[i];

/** Período dos filtros (igual ao Conta Azul: mês com setas + atalhos). */
export type Atalho = "hoje" | "semana" | "mes" | "ano" | "30d" | "12m" | "tudo" | "personalizado";
export interface Periodo { atalho: Atalho; de: string; ate: string }

export function periodoDoMes(ref: string): Periodo {
  const d = deYmd(ref);
  return { atalho: "mes", de: ymd(new Date(d.getFullYear(), d.getMonth(), 1)), ate: ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
}
export function periodoDe(atalho: Atalho, ref = hoje()): Periodo {
  const d = deYmd(ref);
  switch (atalho) {
    case "hoje": return { atalho, de: ref, ate: ref };
    case "semana": {
      const ini = new Date(d); ini.setDate(d.getDate() - d.getDay());
      const fim = new Date(ini); fim.setDate(ini.getDate() + 6);
      return { atalho, de: ymd(ini), ate: ymd(fim) };
    }
    case "ano": return { atalho, de: `${d.getFullYear()}-01-01`, ate: `${d.getFullYear()}-12-31` };
    case "30d": return { atalho, de: somaDias(ref, -29), ate: ref };
    case "12m": return { atalho, de: somaMeses(ref, -12), ate: ref };
    case "tudo": return { atalho, de: "1900-01-01", ate: "2999-12-31" };
    default: return periodoDoMes(ref);
  }
}
export function moverPeriodo(p: Periodo, dir: 1 | -1): Periodo {
  if (p.atalho === "mes") return periodoDoMes(somaMeses(p.de, dir));
  if (p.atalho === "ano") { const a = Number(p.de.slice(0, 4)) + dir; return { atalho: "ano", de: `${a}-01-01`, ate: `${a}-12-31` }; }
  if (p.atalho === "hoje") { const n = somaDias(p.de, dir); return { atalho: "hoje", de: n, ate: n }; }
  if (p.atalho === "semana") return { atalho: "semana", de: somaDias(p.de, 7 * dir), ate: somaDias(p.ate, 7 * dir) };
  return p;
}
export function rotuloPeriodo(p: Periodo): string {
  if (p.atalho === "mes") { const d = deYmd(p.de); return `${nomeMes(d.getMonth())} de ${d.getFullYear()}`; }
  if (p.atalho === "ano") return p.de.slice(0, 4);
  if (p.atalho === "tudo") return "Todo o período";
  if (p.atalho === "hoje") return dataBR(p.de);
  return `${dataBR(p.de)} a ${dataBR(p.ate)}`;
}

/**
 * Lê valor digitado no jeito brasileiro (12/12/2026: "1.500" era lido como 1,50).
 *  - com vírgula: ponto é milhar e vírgula é decimal  → "1.234,56" = 1234,56
 *  - sem vírgula e cada grupo após o ponto com 3 dígitos → ponto é milhar → "1.500" = 1500, "1.234.567" = 1234567
 *  - sem vírgula e outro formato ("12.5", "1234.56", vindo do Excel) → ponto é decimal
 */
export function lerValor(s: string): number {
  const bruto = String(s ?? "").trim();
  const t = bruto.replace(/[^\d,.-]/g, "");
  if (!t || t === "-") return 0;
  const neg = t.includes("-") || /^\(.*\)$/.test(bruto);
  const d = t.replace(/-/g, "");
  let n: string;
  if (d.includes(",") && d.includes(".")) { const dec = d.lastIndexOf(",") > d.lastIndexOf(".") ? "," : "."; n = d.split(dec === "," ? "." : ",").join("").replace(dec, "."); }
  else if (d.includes(",")) n = d.replace(/,(?=[^,]*,)/g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(d)) n = d.replace(/\./g, "");
  else { const partes = d.split("."); n = partes.length > 2 ? partes.slice(0, -1).join("") + "." + partes.at(-1) : d; }
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return neg ? -v : v;
}
export const r2 = (n: number) => Math.round(n * 100) / 100;

/** Divide o valor em N parcelas; a sobra de centavos vai na primeira. */
export function dividir(total: number, n: number): number[] {
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / n);
  const sobra = cents - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i === 0 ? sobra : 0)) / 100);
}

export const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
