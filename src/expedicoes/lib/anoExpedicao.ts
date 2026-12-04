// src/expedicoes/lib/anoExpedicao.ts
// -----------------------------------------------------------------------------
// ANO DA EXPEDIÇÃO (Bruno, 04/12: "na hora que eles forem criar uma expedição tem
// que falar o ano, assim conseguimos ter o filtro de expedições 2026, 2027, 2028").
// O ano NÃO é coluna nova: é o ano da data de embarque. O formulário pede o ano
// primeiro e só aceita embarque dentro dele. Lógica PURA (node:test).
// -----------------------------------------------------------------------------

/** Ano da data ISO ("2027-06-05" → 2027); null sem data. */
export function anoDe(iso: string | null | undefined): number | null {
  const a = Number((iso ?? "").slice(0, 4));
  return Number.isInteger(a) && a > 1900 ? a : null;
}

/** Quantos anos pra frente dá pra escolher ao criar (ano atual até +3). */
export const ANOS_A_FRENTE = 3;

/** Anos do seletor: do atual até +3. `incluir` entra junto (ex.: o ano de uma expedição antiga em edição). */
export function anosParaEscolher(anoAtual: number, incluir?: number | null): number[] {
  const anos = new Set<number>();
  for (let a = anoAtual; a <= anoAtual + ANOS_A_FRENTE; a++) anos.add(a);
  if (incluir) anos.add(incluir);
  return [...anos].sort((a, b) => a - b);
}

/** Ano que o formulário já traz marcado: o pedido, se estiver na lista; senão o atual. */
export function anoInicialDoForm(anoAtual: number, pedido?: number | null): number {
  return pedido && anosParaEscolher(anoAtual).includes(pedido) ? pedido : anoAtual;
}

/** min/max do campo de data pro ano escolhido. */
export function limitesDoAno(ano: number | null): { min?: string; max?: string } {
  return ano ? { min: `${ano}-01-01`, max: `${ano}-12-31` } : {};
}

/** Mensagem clara quando o ano não foi escolhido ou o embarque não bate com ele; null = ok. */
export function erroAnoEmbarque(ano: number | null, embarque: string | null | undefined): string | null {
  if (!ano) return "Escolha o ano da expedição.";
  if (!embarque) return null;
  const a = anoDe(embarque);
  if (a !== ano) {
    return `A data de embarque precisa ser em ${ano}. Se a viagem sai em ${a ?? "outro ano"}, troque o "Ano da expedição" no primeiro campo.`;
  }
  return null;
}
