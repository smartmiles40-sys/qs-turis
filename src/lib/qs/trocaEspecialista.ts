// Troca de especialista no handover (16/12/2026): regras puras, sem banco.
// O especialista não pode mais fazer a reunião e o coordenador passa pra outro:
// vão o lead E a reunião, no MESMO horário. Não é reagendamento — não conta como um.

export interface ReuniaoDaTroca {
  id: string;
  status: string;
  scheduled_at: string;
  ends_at?: string | null;
  duration_min?: number | null;
  closer_id?: string | null;
}

/** Inclui o pedido de fim de semana/feriado: ele também está no nome de um especialista. */
export const STATUS_QUE_ACOMPANHAM = ["agendada", "confirmada", "aguardando_aprovacao"] as const;

export function fimDaReuniao(m: Pick<ReuniaoDaTroca, "scheduled_at" | "ends_at" | "duration_min">): number {
  return m.ends_at ? new Date(m.ends_at).getTime() : new Date(m.scheduled_at).getTime() + (m.duration_min ?? 60) * 60_000;
}

/** Reuniões do lead que ainda vão acontecer e estão com outro especialista. A que já passou fica com quem fez. */
export function reunioesQueAcompanham<T extends ReuniaoDaTroca>(reunioes: T[], paraCloser: string, agora = Date.now()): T[] {
  if (!paraCloser) return [];
  return reunioes
    .filter((m) => (STATUS_QUE_ACOMPANHAM as readonly string[]).includes(m.status) && m.closer_id !== paraCloser && fimDaReuniao(m) > agora)
    .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
}

/** Horários encostados (uma acaba às 15h, outra começa às 15h) não batem — igual à trava do banco. */
export function achaChoque<T extends ReuniaoDaTroca>(reuniao: ReuniaoDaTroca, agenda: T[]): T | null {
  const ini = new Date(reuniao.scheduled_at).getTime();
  const fim = fimDaReuniao(reuniao);
  return agenda.find((a) => a.id !== reuniao.id && new Date(a.scheduled_at).getTime() < fim && fimDaReuniao(a) > ini) ?? null;
}
