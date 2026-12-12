// src/fin-stfv/relatorios.ts
// -----------------------------------------------------------------------------
// Cálculos dos relatórios (mapa §7): Fluxo de caixa diário e mensal (previsto ×
// realizado, por categoria) e DRE Gerencial por competência.
// Rateio: o lançamento é dividido entre as categorias/centros pela porcentagem.
// -----------------------------------------------------------------------------
import { fin, numerar, ok, todos, type Categoria, type Lancamento, type ParcelaV, type Rateio } from "./db";
import { transferenciasNoPeriodo } from "./api";
import { r2, somaDias } from "./fmt";

export async function saldoAte(data: string, contas: string[] | null): Promise<number> {
  const r = await fin.rpc("stfv_saldo_ate", { p_data: data, p_contas: contas && contas.length ? contas : null });
  return Number(ok(r) ?? 0);
}

export async function rateiosDosLancamentos(ids: string[]): Promise<Record<string, Rateio[]>> {
  const out: Record<string, Rateio[]> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const rs = ok(await fin.from("stfv_rateios").select("*").in("lancamento_id", ids.slice(i, i + 200))) as Rateio[];
    for (const r of rs) (out[r.lancamento_id!] ??= []).push({ ...r, valor: Number(r.valor), percentual: Number(r.percentual) });
  }
  return out;
}

/** Divide um valor entre categorias/centros (rateio) ou devolve a categoria do lançamento. */
export function dividirPorCategoria(valor: number, categoria: string | null, centro: string | null, rateios?: Rateio[]): { categoria: string | null; centro: string | null; valor: number }[] {
  if (!rateios?.length) return [{ categoria, centro, valor }];
  const soma = rateios.reduce((s, r) => s + r.percentual, 0) || 100;
  return rateios.map((r) => ({ categoria: r.categoria_id, centro: r.centro_custo_id, valor: (valor * r.percentual) / soma }));
}

// ── Fluxo de caixa diário ────────────────────────────────────────────────────
export interface DiaFluxo { data: string; rec: number; pag: number; te: number; ts: number; saldo: number; projetado: boolean }
export async function fluxoDiario(de: string, ate: string, contas: string[], hoje: string): Promise<{ inicial: number; dias: DiaFluxo[] }> {
  const filtro = (id: string | null) => !contas.length || (id != null && contas.includes(id));
  const [inicial, movs, abertas] = await Promise.all([
    saldoAte(somaDias(de, -1), contas),
    todos<{ data: string; valor: number; origem: string; conta_id: string }>((a, b) => fin.from("stfv_v_movimentos").select("id, data, valor, origem, conta_id").gte("data", de).lte("data", ate).order("id").order("origem").range(a, b)),
    abertasAte(ate),
  ]);
  const dias: DiaFluxo[] = [];
  let saldo = inicial;
  // Mês futuro: o saldo de abertura já inclui o que está em aberto até a véspera (projeção).
  if (de > hoje) {
    for (const p of abertas) if (filtro(p.conta_id) && p.vencimento < de) saldo += (p.tipo === "receber" ? 1 : -1) * Number(p.saldo);
    saldo = r2(saldo);
  }
  const abertura = saldo;
  for (let d = de; d <= ate; d = somaDias(d, 1)) {
    const dia: DiaFluxo = { data: d, rec: 0, pag: 0, te: 0, ts: 0, saldo: 0, projetado: d >= hoje };
    if (d <= hoje) {
      for (const m of movs) {
        if (m.data !== d || !filtro(m.conta_id)) continue;
        const v = Number(m.valor);
        if (m.origem === "transf_entrada") dia.te += v;
        else if (m.origem === "transf_saida") dia.ts += -v;
        else if (v >= 0) dia.rec += v; else dia.pag += -v;
      }
    }
    if (d >= hoje) {
      for (const p of abertas) {
        if (!filtro(p.conta_id)) continue;
        const entra = d === hoje ? p.vencimento <= hoje : p.vencimento === d;
        if (!entra) continue;
        const s = Number(p.saldo);
        if (p.tipo === "receber") dia.rec += s; else dia.pag += s;
      }
    }
    saldo = r2(saldo + dia.rec - dia.pag + dia.te - dia.ts);
    dia.saldo = saldo;
    dias.push(dia);
  }
  return { inicial: abertura, dias };
}

// ── Fluxo de caixa mensal (previsto × realizado por categoria) ───────────────
export interface CelulaMes { prev: number; real: number }
export interface FluxoMensal {
  meses: string[]; // "AAAA-MM"
  saldoAnterior: CelulaMes[];
  rec: Record<string, CelulaMes[]>; // categoria → meses
  pag: Record<string, CelulaMes[]>;
  te: CelulaMes[]; ts: CelulaMes[];
}
export async function fluxoMensal(ano: number, contas: string[]): Promise<FluxoMensal> {
  const de = `${ano}-01-01`, ate = `${ano}-12-31`;
  const filtro = (id: string | null) => !contas.length || (id != null && contas.includes(id));
  // 12/12: previsto e realizado já vêm divididos por categoria/rateio do banco.
  type L = { mes: string; tipo: "pagar" | "receber"; categoria_id: string | null; previsto: number; realizado: number };
  const [inicial, linhas, transf] = await Promise.all([saldoAte(`${ano - 1}-12-31`, contas),
    todos<L>((a, b) => fin.rpc("stfv_fluxo_mensal", { p_de: de, p_ate: ate, p_contas: contas.length ? contas : null }).order("mes").order("tipo").order("categoria_id").range(a, b)),
    transferenciasNoPeriodo(de, ate)]);
  const meses = Array.from({ length: 12 }, (_, i) => `${ano}-${String(i + 1).padStart(2, "0")}`);
  const vazio = () => meses.map(() => ({ prev: 0, real: 0 }));
  const f: FluxoMensal = { meses, saldoAnterior: vazio(), rec: {}, pag: {}, te: vazio(), ts: vazio() };
  for (const l of linhas) {
    const alvo = l.tipo === "receber" ? f.rec : f.pag;
    const cel = (alvo[l.categoria_id ?? "_sem"] ??= vazio())[Number(l.mes.slice(5, 7)) - 1];
    cel.prev += Number(l.previsto); cel.real += Number(l.realizado);
  }
  for (const t of transf) {
    const m = Number(t.data.slice(5, 7)) - 1;
    if (filtro(t.conta_destino_id)) { f.te[m].prev += t.valor; f.te[m].real += t.valor; }
    if (filtro(t.conta_origem_id)) { f.ts[m].prev += t.valor; f.ts[m].real += t.valor; }
  }
  let prev = inicial, real = inicial;
  meses.forEach((_, i) => {
    f.saldoAnterior[i] = { prev, real };
    const tot = (o: Record<string, CelulaMes[]>, c: "prev" | "real") => Object.values(o).reduce((s, arr) => s + arr[i][c], 0);
    prev += tot(f.rec, "prev") - tot(f.pag, "prev") + f.te[i].prev - f.ts[i].prev;
    real += tot(f.rec, "real") - tot(f.pag, "real") + f.te[i].real - f.ts[i].real;
  });
  return f;
}

// ── DRE Gerencial (competência) ──────────────────────────────────────────────
export const LINHAS_DRE: { id: string; nome: string; total?: { id: string; nome: string } }[] = [
  { id: "01", nome: "Receitas Operacionais", total: { id: "01T", nome: "Receita Bruta de Vendas" } },
  { id: "02", nome: "Deduções da Receita Bruta", total: { id: "02T", nome: "Receita Líquida de Vendas" } },
  { id: "03", nome: "Custos Operacionais", total: { id: "03T", nome: "Lucro Bruto" } },
  { id: "04", nome: "Despesas Operacionais", total: { id: "04T", nome: "Lucro / Prejuízo Operacional" } },
  { id: "05", nome: "Receitas e Despesas Financeiras" },
  { id: "06", nome: "Outras Receitas e Despesas Não Operacionais", total: { id: "06T", nome: "Lucro / Prejuízo Líquido" } },
  { id: "07", nome: "Despesas com Investimentos e Empréstimos", total: { id: "07T", nome: "Lucro / Prejuízo Final" } },
];
/** Linha do DRE de uma categoria: a dela, senão a do grupo, senão 06. Transferências ficam fora. */
export function linhaDaCategoria(c: Categoria | undefined, porId: Record<string, Categoria>): string | null {
  if (!c) return "06";
  if (/transfer[eê]ncia entre contas/i.test(c.nome)) return null;
  return c.dre_linha ?? (c.grupo_id ? porId[c.grupo_id]?.dre_linha : null) ?? "06";
}
export interface Dre {
  meses: string[];
  /** linha → categoria → valores por mês (receita +, despesa −) */
  linhas: Record<string, Record<string, number[]>>;
}
export async function dre(de: string, ate: string, centros: string[], categorias: Categoria[]): Promise<Dre> {
  const porId = Object.fromEntries(categorias.map((c) => [c.id, c]));
  const lancs = (await todos<Lancamento>((a, b) => fin.from("stfv_lancamentos").select("*").gte("data_competencia", de).lte("data_competencia", ate).order("id").range(a, b)))
    .map((l) => ({ ...l, valor: Number(l.valor) }));
  const rateios = await rateiosDosLancamentos(lancs.filter((l) => l.rateio).map((l) => l.id));
  const meses: string[] = [];
  for (let m = de.slice(0, 7); m <= ate.slice(0, 7); ) {
    meses.push(m);
    const [a, mm] = m.split("-").map(Number);
    m = mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, "0")}`;
  }
  const out: Dre = { meses, linhas: {} };
  for (const l of lancs) {
    const i = meses.indexOf(l.data_competencia.slice(0, 7));
    if (i < 0) continue;
    for (const parte of dividirPorCategoria(l.valor, l.categoria_id, l.centro_custo_id, rateios[l.id])) {
      if (centros.length && !centros.includes(parte.centro ?? "")) continue;
      const linha = linhaDaCategoria(parte.categoria ? porId[parte.categoria] : undefined, porId);
      if (!linha) continue;
      const k = parte.categoria ?? "_sem";
      const arr = ((out.linhas[linha] ??= {})[k] ??= meses.map(() => 0));
      arr[i] += l.tipo === "receber" ? parte.valor : -parte.valor;
    }
  }
  return out;
}
export function totaisDre(d: Dre): Record<string, number[]> {
  const soma = (id: string) => d.meses.map((_, i) => Object.values(d.linhas[id] ?? {}).reduce((s, arr) => s + arr[i], 0));
  const t: Record<string, number[]> = {};
  for (const l of LINHAS_DRE) t[l.id] = soma(l.id);
  const add = (...xs: number[][]) => d.meses.map((_, i) => xs.reduce((s, x) => s + x[i], 0));
  t["01T"] = t["01"];
  t["02T"] = add(t["01T"], t["02"]);
  t["03T"] = add(t["02T"], t["03"]);
  t["04T"] = add(t["03T"], t["04"]);
  t["06T"] = add(t["04T"], t["05"], t["06"]);
  t["07T"] = add(t["06T"], t["07"]);
  return t;
}

// ── Base única das análises: cada item = valor de uma categoria/centro/pessoa numa data ─────
export type Regime = "competencia" | "vencimento" | "caixa";
export interface Item { data: string; tipo: "pagar" | "receber"; categoria: string | null; centro: string | null; pessoa: string | null; valor: number; aberto: number; descricao: string; situacao?: string; conta: string | null }
export async function itens(regime: Regime, de: string, ate: string): Promise<Item[]> {
  const out: Item[] = [];
  if (regime === "competencia") {
    const lancs = (await todos<Lancamento>((a, b) => fin.from("stfv_lancamentos").select("*").gte("data_competencia", de).lte("data_competencia", ate).order("id").range(a, b))).map((l) => ({ ...l, valor: Number(l.valor) }));
    const rat = await rateiosDosLancamentos(lancs.filter((l) => l.rateio).map((l) => l.id));
    for (const l of lancs) for (const p of dividirPorCategoria(l.valor, l.categoria_id, l.centro_custo_id, rat[l.id]))
      out.push({ data: l.data_competencia, tipo: l.tipo, categoria: p.categoria, centro: p.centro, pessoa: l.pessoa_id, valor: p.valor, aberto: 0, descricao: l.descricao, conta: null });
    return out;
  }
  // 12/12: caixa e vencimento vêm já somados/divididos pelo banco (antes: ~30 s baixando milhares de linhas).
  type Linha = { chave: string; data: string; tipo: "pagar" | "receber"; categoria_id: string | null; centro_custo_id: string | null; pessoa_id: string | null; conta_id: string | null; descricao: string; valor: number; aberto?: number; situacao?: string };
  const fn = regime === "vencimento" ? "stfv_itens_vencimento" : "stfv_itens_caixa";
  const linhas = await todos<Linha>((a, b) => fin.rpc(fn, { p_de: de, p_ate: ate }).order("chave").range(a, b));
  for (const l of linhas) out.push({ data: l.data, tipo: l.tipo, categoria: l.categoria_id, centro: l.centro_custo_id, pessoa: l.pessoa_id, valor: Number(l.valor), aberto: Number(l.aberto ?? 0), descricao: l.descricao, situacao: l.situacao, conta: l.conta_id });
  return out;
}

export async function resumoCaixaMensal(de: string, ate: string): Promise<{ mes: string; tipo: "pagar" | "receber"; total: number }[]> {
  return (ok(await fin.rpc("stfv_resumo_caixa_mensal", { p_de: de, p_ate: ate })) as { mes: string; tipo: "pagar" | "receber"; total: number }[]).map((x) => ({ ...x, total: Number(x.total) }));
}
export async function abertasAte(ate: string): Promise<ParcelaV[]> {
  return (await todos<ParcelaV>((a, b) => fin.rpc("stfv_abertas_ate", { p_ate: ate }).order("vencimento").order("id").range(a, b))).map(numerar);
}

/** DRE montado a partir de itens (competência = DRE Gerencial; caixa = "Visão de caixa"). Colunas = meses ou centros de custo. */
export function dreDeItens(its: Item[], colunas: string[], colDe: (i: Item) => string | null, categorias: Categoria[]): Dre {
  const porId = Object.fromEntries(categorias.map((c) => [c.id, c]));
  const out: Dre = { meses: colunas, linhas: {} };
  for (const i of its) {
    const col = colunas.indexOf(colDe(i) ?? "");
    if (col < 0) continue;
    const linha = linhaDaCategoria(i.categoria ? porId[i.categoria] : undefined, porId);
    if (!linha) continue;
    const arr = ((out.linhas[linha] ??= {})[i.categoria ?? "_sem"] ??= colunas.map(() => 0));
    arr[col] += i.tipo === "receber" ? i.valor : -i.valor;
  }
  return out;
}
export function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  for (let m = de.slice(0, 7); m <= ate.slice(0, 7) && out.length < 120; ) {
    out.push(m);
    const [a, mm] = m.split("-").map(Number);
    m = mm === 12 ? `${a + 1}-01` : `${a}-${String(mm + 1).padStart(2, "0")}`;
  }
  return out;
}
