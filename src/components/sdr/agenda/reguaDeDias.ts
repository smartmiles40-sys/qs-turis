// src/components/sdr/agenda/reguaDeDias.ts
// -----------------------------------------------------------------------------
// Onde a régua de dias do SlotPicker começa e até onde ela volta.
//
// ANTECIPAR (18/12/2026): ao remarcar, a régua abria no dia da reunião antiga.
// Reunião de amanhã → a régua começava amanhã e o HOJE não aparecia: a SDR não
// conseguia trazer a reunião para hoje quando a cliente podia antes. O "‹ semana"
// até voltava, mas pulava 7 dias para o passado, e ninguém achava o hoje ali.
// Agora a régua abre em hoje sempre que o dia da reunião cabe nela, e o
// "‹ semana" nunca passa de hoje.
// -----------------------------------------------------------------------------

const DIA_MS = 86_400_000;

function inicioDoDia(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Dias inteiros de `a` até `b` (pelo calendário, imune a horário de verão). */
function diasEntre(a: Date, b: Date): number {
  return Math.round((inicioDoDia(b).getTime() - inicioDoDia(a).getTime()) / DIA_MS);
}

/** Dia que começa selecionado: o pedido, mas nunca um dia que já passou. */
export function diaInicial(pedido: Date | null | undefined, agora: Date = new Date()): Date {
  const hoje = inicioDoDia(agora);
  if (!pedido || Number.isNaN(pedido.getTime())) return hoje;
  const dia = inicioDoDia(pedido);
  return dia.getTime() < hoje.getTime() ? hoje : dia;
}

/**
 * Primeiro dia da régua. Abre em HOJE quando o dia escolhido cabe na régua
 * (assim dá para antecipar); só começa mais à frente quando o dia está além dela.
 */
export function inicioDaRegua(selecionado: Date, diasNaRegua: number, agora: Date = new Date()): Date {
  const hoje = inicioDoDia(agora);
  return diasEntre(hoje, selecionado) < diasNaRegua ? hoje : inicioDoDia(selecionado);
}

/** "‹ semana": volta 7 dias, mas para em hoje (o passado não tem horário livre). */
export function voltarSemana(inicioAtual: Date, agora: Date = new Date()): Date {
  const hoje = inicioDoDia(agora);
  const volta = inicioDoDia(inicioAtual);
  volta.setDate(volta.getDate() - 7);
  return volta.getTime() < hoje.getTime() ? hoje : volta;
}
