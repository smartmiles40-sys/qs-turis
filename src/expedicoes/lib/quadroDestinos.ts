// src/expedicoes/lib/quadroDestinos.ts
// -----------------------------------------------------------------------------
// QUADRO POR DESTINO (Bruno, 04/12: "montar a visualização das expedições igual
// do Bitrix! Uma coluna pra expedição Tailândia, outra pra Turquia e assim vai,
// mas isso vai ser somente por ano").
//
//   [2026] [2027] [2028]            ← filtro de ano (ano da data de embarque)
//   Turquia e Grécia | Islândia | Tailândia | …   ← 1 coluna por destino
//     G1 · mai  12/20                ← as TURMAS daquele destino no ano
//     G2 · jun  20/20
//
// 11/12 (Bruno: "dividir não por destino e sim por expedição e em ordem cronológica —
// Japão e China tem mar e out juntos"): 1 coluna por EXPEDIÇÃO = destino + temporada.
// Turmas do mesmo destino que saem até 45 dias uma da outra são a mesma
// expedição (G1, G2… juntas); mais longe que isso abre outra coluna (Japão mar ≠ Japão out).
// Destinos iguais com grafia diferente (maiúscula, acento, espaço, "&" × "e")
// caem na mesma expedição. Colunas em ordem da primeira saída do ano; turmas por
// data de embarque. Canceladas ficam fora (e fora das contas), a não ser que o
// usuário peça pra ver. Lógica PURA (sem React, sem banco, sem "@/") pra rodar no
// node:test — tests/expedicoes/quadroDestinos.test.ts.
// -----------------------------------------------------------------------------
import { anoDe } from "./anoExpedicao.ts";

/** O que o quadro precisa de cada expedição (a tela diz como ler). */
export interface LeituraTurma {
  inicio: string | null;
  destino: string | null;
  cancelada: boolean;
  /** Pax vendidos (confirmados, sem líderes). */
  vendidos: number;
  /** Vagas planejadas. */
  vagas: number;
  /** Desempate na ordem das turmas (ex.: "G1", "G2"). */
  rotulo?: string | null;
}

export interface ColunaDestino<T> {
  /** Chave única da coluna: destino normalizado + 1ª saída da temporada. */
  chave: string;
  /** Destino normalizado (sem acento/maiúscula/espaço extra) — várias colunas podem ter o mesmo. */
  chaveDestino: string;
  /** Meses de saída da temporada: "mar", "mai–jun". */
  periodo: string;
  /** Nome mostrado: a grafia mais usada no ano. */
  destino: string;
  /** Turmas do ano, por data de embarque. */
  turmas: T[];
  /** Somas só das turmas não canceladas. */
  vendidos: number;
  vagas: number;
  nTurmas: number;
  /** Primeira saída (não cancelada; se só houver canceladas, a delas). */
  primeiraSaida: string | null;
}

export const SEM_DESTINO = "Sem destino";

/** Saídas do mesmo destino até este tanto de dias uma da outra = mesma expedição (temporada). */
export const GAP_TEMPORADA_DIAS = 45;

const diasEntre = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000);

/** "Turquia & Grécia", "turquia  e grecia " → "turquia e grecia". */
export function chaveDestino(destino: string | null | undefined): string {
  return (destino ?? "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " e ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Anos com expedição (não cancelada), do mais antigo pro mais novo. */
export function anosDisponiveis<T>(itens: readonly T[], ler: (t: T) => LeituraTurma): number[] {
  const anos = new Set<number>();
  for (const t of itens) {
    const l = ler(t);
    const a = anoDe(l.inicio);
    if (a && !l.cancelada) anos.add(a);
  }
  return [...anos].sort((a, b) => a - b);
}

/** Ano que o quadro abre: o da próxima expedição a embarcar; sem nenhuma pela frente, o mais recente; sem nada, o de hoje. */
export function anoPadrao<T>(itens: readonly T[], ler: (t: T) => LeituraTurma, hoje: string): number {
  let prox: string | null = null;
  for (const t of itens) {
    const l = ler(t);
    if (l.cancelada || !l.inicio || l.inicio < hoje) continue;
    if (!prox || l.inicio < prox) prox = l.inicio;
  }
  if (prox) return anoDe(prox)!;
  const anos = anosDisponiveis(itens, ler);
  return anos.length ? anos[anos.length - 1] : anoDe(hoje)!;
}

const porData = (a: string | null, b: string | null) => (a ?? "9999").localeCompare(b ?? "9999");

/** Distribui as expedições do ANO em colunas por destino. */
export function montarQuadroDestinos<T>(
  itens: readonly T[],
  ler: (t: T) => LeituraTurma,
  ano: number,
  opcoes: { mostrarCanceladas?: boolean } = {},
): { colunas: ColunaDestino<T>[]; canceladasNoAno: number } {
  const grupos = new Map<string, { itens: { t: T; l: LeituraTurma }[]; grafias: Map<string, number> }>();
  let canceladasNoAno = 0;
  for (const t of itens) {
    const l = ler(t);
    if (anoDe(l.inicio) !== ano) continue;
    if (l.cancelada) {
      canceladasNoAno++;
      if (!opcoes.mostrarCanceladas) continue;
    }
    const chave = chaveDestino(l.destino);
    const g = grupos.get(chave) ?? { itens: [], grafias: new Map<string, number>() };
    g.itens.push({ t, l });
    const grafia = (l.destino ?? "").trim().replace(/\s+/g, " ");
    if (grafia) g.grafias.set(grafia, (g.grafias.get(grafia) ?? 0) + 1);
    grupos.set(chave, g);
  }

  const colunas: ColunaDestino<T>[] = [];
  for (const [chave, g] of grupos) {
    g.itens.sort((a, b) => porData(a.l.inicio, b.l.inicio)
      || (a.l.rotulo ?? "").localeCompare(b.l.rotulo ?? "", "pt-BR", { numeric: true }));
    // Corta o destino em temporadas: saída mais de GAP_TEMPORADA_DIAS depois da anterior = outra expedição.
    const temporadas: { t: T; l: LeituraTurma }[][] = [];
    for (const x of g.itens) {
      const atual = temporadas[temporadas.length - 1];
      const anterior = atual?.[atual.length - 1]?.l.inicio;
      if (atual && (!anterior || !x.l.inicio || diasEntre(anterior, x.l.inicio) <= GAP_TEMPORADA_DIAS)) atual.push(x);
      else temporadas.push([x]);
    }
    for (const itensT of temporadas) colunas.push(montarColuna(chave, itensT, g.grafias));
  }
  colunas.sort((a, b) => porData(a.primeiraSaida, b.primeiraSaida) || a.destino.localeCompare(b.destino, "pt-BR"));
  return { colunas, canceladasNoAno };
}

function montarColuna<T>(chave: string, itens: { t: T; l: LeituraTurma }[], grafias: Map<string, number>): ColunaDestino<T> {
    const g = { itens, grafias };
    const ativas = g.itens.filter((x) => !x.l.cancelada);
    // Nome: a grafia mais usada; empate → a que aparece primeiro (turma que sai antes).
    let destino = SEM_DESTINO;
    let maior = 0;
    for (const x of g.itens) {
      const grafia = (x.l.destino ?? "").trim().replace(/\s+/g, " ");
      const n = g.grafias.get(grafia) ?? 0;
      if (grafia && n > maior) { destino = grafia; maior = n; }
    }
    const meses = [...new Set(g.itens.map((x) => mesCurto(x.l.inicio)).filter(Boolean))];
    const periodo = meses.length > 1 ? `${meses[0]}–${meses[meses.length - 1]}` : (meses[0] ?? "");
    return {
      chave: `${chave}@${g.itens[0]?.l.inicio ?? ""}`, chaveDestino: chave, destino, periodo,
      turmas: g.itens.map((x) => x.t),
      vendidos: ativas.reduce((s, x) => s + (x.l.vendidos || 0), 0),
      vagas: ativas.reduce((s, x) => s + (x.l.vagas || 0), 0),
      nTurmas: ativas.length,
      primeiraSaida: (ativas[0] ?? g.itens[0])?.l.inicio ?? null,
    };
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** "2027-06-05" → "jun". */
export function mesCurto(iso: string | null | undefined): string {
  const m = Number((iso ?? "").slice(5, 7));
  return m >= 1 && m <= 12 ? MESES[m - 1] : "";
}
