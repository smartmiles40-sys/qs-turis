// src/fin-stfv/fluxoRegras.ts — regras puras do detalhe do fluxo de caixa (sem banco, testáveis).

/** Último dia do mês "AAAA-MM". */
export function fimDoMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${mes}-${String(new Date(a, m, 0).getDate()).padStart(2, "0")}`;
}
/** Filtro de categoria do PostgREST: o "sem categoria" é nulo, então não cabe num in(). */
export function filtroDeCategoria(cats: string[] | null): { tipo: "todas" } | { tipo: "in"; ids: string[] } | { tipo: "nulo" } | { tipo: "or"; expr: string } {
  if (!cats) return { tipo: "todas" };
  const ids = cats.filter((c) => c !== "_sem");
  if (!cats.includes("_sem")) return { tipo: "in", ids };
  return ids.length ? { tipo: "or", expr: `categoria_id.is.null,categoria_id.in.(${ids.join(",")})` } : { tipo: "nulo" };
}
