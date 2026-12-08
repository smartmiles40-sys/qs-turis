// src/lib/qs/closerAgenda.ts
// -----------------------------------------------------------------------------
// A AGENDA DOS CLOSERS — leitura do banco (migration 0027) e, principalmente, o
// cálculo dos HORÁRIOS LIVRES.
//
// A regra é uma subtração:
//
//     janela de atendimento do closer
//   − reuniões já agendadas (+ intervalo entre elas)
//   − bloqueios (férias, compromisso)
//   − antecedência mínima ("não me agende pra daqui 10 minutos")
//   − teto de reuniões no dia
//   = slots que o SDR pode clicar
//
// `computeDaySlots` é PURA (recebe os dados, devolve os slots) de propósito: é a
// regra que decide o que o SDR enxerga, então precisa ser previsível e testável
// sem banco. Quem busca os dados é a parte de cima do arquivo.
//
// Fuso: tudo em horário LOCAL do navegador (America/Sao_Paulo na operação), igual
// ao resto do QS. `time` do Postgres ("HH:MM:SS") é aplicado sobre o DIA local.
// -----------------------------------------------------------------------------

import { supabase } from "@/lib/supabase";
import type { CloserAvailability, CloserBlock, CloserConfig, Meeting, SdrUser } from "@/components/sdr/types";

// ── Cores dos closers no calendário ──────────────────────────────────────────
// Paleta fixa e determinística (pelo índice do closer na lista ordenada), pra
// cor não dançar entre um refresh e outro. `color` na qs_closer_config vence.
export const CLOSER_COLORS = [
  "#0147FF", // azul QS
  "#059669", // verde
  "#D97706", // âmbar
  "#7C3AED", // roxo
  "#DB2777", // rosa
  "#0891B2", // ciano
  "#CA8A04", // mostarda
  "#DC2626", // vermelho
];

export function closerColor(_closerId: string, index: number, config?: CloserConfig | null): string {
  return config?.color || CLOSER_COLORS[index % CLOSER_COLORS.length];
}

/** Toda reunião dura 1 hora (Bruno, 17/08). Não é mais escolha de ninguém. */
export const DURACAO_PADRAO_MIN = 60;

export const DEFAULT_CLOSER_CONFIG: Omit<CloserConfig, "closer_id"> = {
  slot_minutes: DURACAO_PADRAO_MIN,
  buffer_minutes: 0,
  min_notice_minutes: 0,
  max_per_day: null,
  is_bookable: true,
  color: null,
  default_link: null,
};

/**
 * Config do closer — com a AGENDA ABERTA (decisão do Bruno, 17/08).
 *
 * O que era configurável por closer (duração do slot, intervalo entre reuniões,
 * antecedência mínima, teto diário, "aceita agendamento") virou fonte de
 * confusão: o SDR via horário sumindo da grade sem entender por quê e o
 * agendamento simplesmente não acontecia. Agora a linha do banco só é lida pro
 * que é cosmético/prático — cor e link padrão. As travas vêm zeradas SEMPRE,
 * inclusive pra quem já tem configuração salva.
 *
 * O que continua protegendo é só o que é FÍSICO: dois clientes na mesma hora
 * com o mesmo especialista (trava do banco, 0032) e horário no passado.
 */
export function configFor(closerId: string, all: CloserConfig[]): CloserConfig {
  const found = all.find((c) => c.closer_id === closerId);
  return {
    closer_id: closerId,
    ...DEFAULT_CLOSER_CONFIG,
    color: found?.color ?? null,
    default_link: found?.default_link ?? null,
  };
}

// ── Janela COMERCIAL de agendamento — DESATIVADA (14/08) ────────────────────
// Existiu de 07/08 a 14/08: a grade só oferecia 09:00–19:30. O Bruno reverteu
// ("abrir para marcarem em qualquer horário, sem limitação — ficávamos
// pendentes de fazer agendamento"). O corte saiu do computeDaySlots; estas
// exports ficam só pra não quebrar código antigo e podem ser removidas na
// próxima limpeza. O que segue protegendo a agenda é o que é real: choque de
// horário (trava do banco), bloqueios e antecedência mínima.

export interface JanelaAgendamento { inicio: string; fim: string }

export const JANELA_AGENDAMENTO_KEY = "agenda_janela_agendamento";
export const JANELA_AGENDAMENTO_PADRAO: JanelaAgendamento = { inicio: "09:00", fim: "19:30" };

const HORA_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** "HH:MM" → minutos desde a meia-noite. null quando o texto não presta. */
function minutosDoDia(hhmm: string): number | null {
  const m = HORA_RE.exec(String(hhmm || "").trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

let janelaCache: JanelaAgendamento | null = null;

/**
 * A janela configurada. Uma busca por sessão — isto muda uma vez por ano, e a
 * grade é recalculada a cada clique de dia.
 *
 * Valor inválido ou banco fora do ar caem no padrão: melhor a grade comercial
 * do que a grade crua das 6h às 23h.
 */
export async function loadJanelaAgendamento(force = false): Promise<JanelaAgendamento> {
  if (janelaCache && !force) return janelaCache;
  try {
    const { getSetting } = await import("@/lib/qsSettings");
    const v = await getSetting<Partial<JanelaAgendamento>>(JANELA_AGENDAMENTO_KEY);
    const inicio = minutosDoDia(v?.inicio ?? "") != null ? String(v?.inicio) : JANELA_AGENDAMENTO_PADRAO.inicio;
    const fim = minutosDoDia(v?.fim ?? "") != null ? String(v?.fim) : JANELA_AGENDAMENTO_PADRAO.fim;
    janelaCache = minutosDoDia(inicio)! < minutosDoDia(fim)! ? { inicio, fim } : JANELA_AGENDAMENTO_PADRAO;
  } catch {
    janelaCache = JANELA_AGENDAMENTO_PADRAO;
  }
  return janelaCache;
}

// ─────────────────────────────────────────────────────────────────────────────
// LEITURA
// ─────────────────────────────────────────────────────────────────────────────

/** Closers ativos, em ordem alfabética. */
export async function fetchClosers(): Promise<SdrUser[]> {
  const { data, error } = await supabase
    .from("qs_users")
    .select("id, name, email, role, is_active, created_at")
    .eq("role", "closer")
    .eq("is_active", true)
    .order("name");
  if (error) {
    console.warn("[closerAgenda] falha ao buscar closers:", error.message);
    return [];
  }
  return (data as SdrUser[]) ?? [];
}

/**
 * Ponte entre o mundo antigo (nome em texto, vindo da lista "Equipe da reunião"
 * das Configurações) e o novo (`closer_id`). Mesma regra do backfill da 0027:
 * compara sem caixa e sem espaços nas pontas. Empate resolve pra quem é closer.
 *
 * Devolve null quando não casa — e nesse caso a reunião nasce como sempre nasceu,
 * sem closer. Melhor sem dono do que com o dono errado.
 */
export async function findUserIdByName(name: string | null | undefined): Promise<string | null> {
  const alvo = (name ?? "").trim().toLowerCase();
  if (!alvo) return null;
  const { data, error } = await supabase
    .from("qs_users")
    .select("id, name, role")
    .eq("is_active", true);
  if (error) {
    console.warn("[closerAgenda] falha ao resolver o responsável pelo nome:", error.message);
    return null;
  }
  const matches = ((data as { id: string; name: string | null; role: string }[]) ?? []).filter(
    (u) => (u.name ?? "").trim().toLowerCase() === alvo
  );
  if (!matches.length) return null;
  return (matches.find((u) => u.role === "closer") ?? matches[0]).id;
}

export async function fetchAvailability(closerIds?: string[]): Promise<CloserAvailability[]> {
  let q = supabase.from("qs_closer_availability").select("*").order("weekday").order("start_time");
  if (closerIds?.length) q = q.in("closer_id", closerIds);
  const { data, error } = await q;
  if (error) {
    console.warn("[closerAgenda] falha ao buscar disponibilidade:", error.message);
    return [];
  }
  return (data as CloserAvailability[]) ?? [];
}

export async function fetchCloserConfigs(): Promise<CloserConfig[]> {
  const { data, error } = await supabase.from("qs_closer_config").select("*");
  if (error) {
    console.warn("[closerAgenda] falha ao buscar config dos closers:", error.message);
    return [];
  }
  return (data as CloserConfig[]) ?? [];
}

/** Bloqueios que TOCAM a janela [from, to) — inclui os que começaram antes. */
export async function fetchBlocks(from: Date, to: Date, closerIds?: string[]): Promise<CloserBlock[]> {
  let q = supabase
    .from("qs_closer_blocks")
    .select("*")
    .lt("starts_at", to.toISOString())
    .gt("ends_at", from.toISOString())
    .order("starts_at");
  if (closerIds?.length) q = q.in("closer_id", closerIds);
  const { data, error } = await q;
  if (error) {
    console.warn("[closerAgenda] falha ao buscar bloqueios:", error.message);
    return [];
  }
  return (data as CloserBlock[]) ?? [];
}

/**
 * Reuniões da janela [from, to). Traz o dono (SDR) e o closer pelo join em
 * qs_users — que é legível por todo mundo. O LEAD não vem pelo join de propósito:
 * sob a RLS ele volta nulo quando é de outro SDR. O nome sai de `lead_name`.
 */
export async function fetchMeetingsInRange(from: Date, to: Date, closerIds?: string[]): Promise<Meeting[]> {
  const janela = (sel: string) => {
    let q = supabase
      .from("qs_meetings")
      .select(sel)
      .gte("scheduled_at", from.toISOString())
      .lt("scheduled_at", to.toISOString())
      .order("scheduled_at");
    if (closerIds?.length) q = q.in("closer_id", closerIds);
    return q;
  };

  const { data, error } = await janela(
    "*, owner:qs_users!qs_meetings_owner_id_fkey(id,name,role), closer:qs_users!qs_meetings_closer_id_fkey(id,name,role)"
  );
  if (!error) return (data as unknown as Meeting[]) ?? [];

  // Sem a 0027 não existe a relação closer_id → o embed derruba a query inteira.
  // Em vez de devolver um calendário vazio (que parece "não tem reunião nenhuma"),
  // cai pra leitura simples: as reuniões aparecem, só que sem dono de horário.
  if (!closerIds?.length) {
    const simples = await janela("*");
    if (!simples.error) {
      console.warn("[closerAgenda] lendo reuniões sem o vínculo de closer (aplicar a migration 0027).");
      return (simples.data as unknown as Meeting[]) ?? [];
    }
  }
  console.warn("[closerAgenda] falha ao buscar reuniões:", error.message);
  return [];
}

/**
 * As tabelas da 0027 já existem no banco? A tela usa isso pra avisar o usuário
 * em vez de mostrar uma agenda vazia sem explicação.
 */
export async function agendaSchemaReady(): Promise<boolean> {
  const { error } = await supabase.from("qs_closer_config").select("closer_id", { count: "exact", head: true });
  return !error;
}

/** Tudo o que o calendário precisa numa janela, numa ida só. */
export interface AgendaData {
  closers: SdrUser[];
  configs: CloserConfig[];
  availability: CloserAvailability[];
  blocks: CloserBlock[];
  meetings: Meeting[];
}

// ─────────────────────────────────────────────────────────────────────────────
// CÁLCULO DOS SLOTS (puro)
// ─────────────────────────────────────────────────────────────────────────────

export type SlotReason = "livre" | "ocupado" | "bloqueio" | "antecedencia" | "passado" | "limite_diario";

export interface Slot {
  start: Date;
  end: Date;
  available: boolean;
  reason: SlotReason;
  /** Reunião que ocupa este slot (quando reason = "ocupado"). */
  meeting?: Meeting;
  /** Bloqueio que cobre este slot (quando reason = "bloqueio"). */
  block?: CloserBlock;
}

export interface SlotInput {
  closerId: string;
  availability: CloserAvailability[]; // pode vir a lista completa; filtramos aqui
  blocks: CloserBlock[];
  meetings: Meeting[];
  config: CloserConfig;
}

export interface SlotOptions {
  /** Ignora esta reunião ao calcular ocupação — usado ao REMARCAR (o horário
   *  atual dela não pode aparecer como ocupado por ela mesma). */
  ignoreMeetingId?: string;
  now?: Date;
  /** Devolve só os livres (o padrão devolve todos, marcados). */
  onlyFree?: boolean;
  /**
   * Recorte comercial da grade. Omitido = usa o padrão (09:00–19:30), que é o
   * que o SDR deve ver. Passe `null` para ver a janela CRUA do closer — é o que
   * o encaixe manual do gestor precisa.
   */
  janela?: JanelaAgendamento | null;
  /**
   * Duração da reunião que se quer marcar. A grade passa a ser feita de blocos
   * DESSE tamanho, colados: escolher 30 min faz aparecer 09:00, 09:30, 10:00…
   *
   * Antes era fixo em 60 e o horário quebrado não existia na tela — o time
   * reclamou de não conseguir marcar 14:30 pela agenda, sendo que pelo card de
   * Ganho e pela lista de reuniões conseguia. Grade e formulário agora oferecem
   * a mesma liberdade.
   */
  duracaoMin?: number;
}

function parseTime(hms: string): [number, number] {
  const [h, m] = (hms || "00:00").split(":").map(Number);
  return [h || 0, m || 0];
}

function atTime(day: Date, hms: string): Date {
  const [h, m] = parseTime(hms);
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/** Início do dia (00:00 local). */
export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Os slots de UM closer em UM dia. Devolve também os ocupados (com o motivo),
 * porque numa ferramenta interna ver "14h — ocupado com Fulano" vale mais do que
 * o horário simplesmente sumir da grade.
 */
/**
 * Os status que OCUPAM o horário do closer (28/09, 0096). É a MESMA lista da
 * trava do banco (qs_meetings_closer_no_overlap) e do servidor (api/_agenda.js).
 * Antes a grade olhava só "agendada": reunião confirmada aparecia livre (e o
 * banco recusava ao marcar), e desistência/no-show ficavam presas no banco.
 * Desistência, no-show, arquivada, cancelada e reagendada LIBERAM o horário.
 */
export const STATUS_QUE_OCUPA: readonly string[] = ["agendada", "confirmada", "realizada", "aguardando_aprovacao"];

// ── FORA DO HORÁRIO → APROVAÇÃO DO GESTOR (Bruno, 04/12/2026; 0493) ─────────
// A agenda continua aberta (17/08), mas o SDR que marca longe do expediente não
// agenda direto: pede ao gestor. "Longe" = 1h ou mais fora da janela comercial
// (09:00–19:30 → 20:30 em diante e 08:00 pra trás passam pelo gestor; 19:45 e
// 08:30 não) e QUALQUER horário no sábado ou domingo. A referência é a janela
// comercial (qs_settings.agenda_janela_agendamento), não o expediente de cada
// closer — o cadastrado hoje (07:30–22:30) é largo de propósito, pra grade.

/** Folga em volta da janela antes de precisar do gestor. */
export const FOLGA_APROVACAO_MIN = 60;

/**
 * Por que este horário precisa do gestor — ou null quando o SDR marca direto.
 * O texto vai pro aviso do gestor e pra tela, então é frase pronta.
 */
export function motivoDeAprovacao(inicio: Date, janela: JanelaAgendamento = JANELA_AGENDAMENTO_PADRAO): string | null {
  if (Number.isNaN(inicio.getTime())) return null;
  const dia = inicio.getDay();
  if (dia === 0) return "Domingo";
  if (dia === 6) return "Sábado";
  const ini = minutosDoDia(janela.inicio) ?? minutosDoDia(JANELA_AGENDAMENTO_PADRAO.inicio)!;
  const fim = minutosDoDia(janela.fim) ?? minutosDoDia(JANELA_AGENDAMENTO_PADRAO.fim)!;
  const agora = inicio.getHours() * 60 + inicio.getMinutes();
  if (agora >= fim + FOLGA_APROVACAO_MIN) return `Fora do horário (depois das ${janela.fim})`;
  if (agora <= ini - FOLGA_APROVACAO_MIN) return `Fora do horário (antes das ${janela.inicio})`;
  return null;
}

/** Igual ao motivoDeAprovacao, já com a janela configurada no banco. */
export async function precisaAprovacao(inicio: Date): Promise<string | null> {
  return motivoDeAprovacao(inicio, await loadJanelaAgendamento());
}

/**
 * INDICAÇÃO (0493): a reunião vai pro closer de quem indicou, não pro rodízio.
 * Confere só o que é físico — ele tem outra reunião (ou pedido) nesse horário?
 */
export async function closerFixoLivre(
  closerId: string,
  inicio: Date,
  duracaoMin: number,
  ignoreMeetingId?: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (Number.isNaN(inicio.getTime())) return { ok: false, error: "Data e hora inválidas." };
  if (inicio.getTime() < Date.now()) return { ok: false, error: "Esse horário já passou." };
  const fim = new Date(inicio.getTime() + duracaoMin * 60_000);
  const { data, error } = await supabase
    .from("qs_meetings")
    .select("id, scheduled_at, ends_at, duration_min, status")
    .eq("closer_id", closerId)
    .in("status", STATUS_QUE_OCUPA as string[])
    .gte("scheduled_at", new Date(inicio.getTime() - 6 * 3_600_000).toISOString())
    .lt("scheduled_at", fim.toISOString());
  if (error) return { ok: true }; // o banco ainda barra o choque na gravação
  const choca = (data ?? []).some((m) => {
    if (ignoreMeetingId && m.id === ignoreMeetingId) return false;
    const s = new Date(m.scheduled_at).getTime();
    const e = m.ends_at ? new Date(m.ends_at).getTime() : s + (m.duration_min ?? DURACAO_PADRAO_MIN) * 60_000;
    return s < fim.getTime() && e > inicio.getTime();
  });
  return choca
    ? { ok: false, error: "O especialista de quem indicou já tem reunião nesse horário. Escolha outro horário." }
    : { ok: true };
}

/** O especialista que atendeu/vendeu pra quem indicou (RPC 0493). null = rodízio. */
export async function closerDaIndicacao(indicadorLeadId: string): Promise<{ id: string; name: string } | null> {
  const { data, error } = await supabase.rpc("qs_closer_da_indicacao", { p_indicador: indicadorLeadId });
  if (error) return null;
  const r = (Array.isArray(data) ? data[0] : data) as { closer_id?: string; closer_nome?: string } | null;
  return r?.closer_id ? { id: r.closer_id, name: r.closer_nome ?? "Especialista" } : null;
}

export function computeDaySlots(input: SlotInput, day: Date, opts: SlotOptions = {}): Slot[] {
  const { closerId } = input;
  const now = opts.now ?? new Date();
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);

  // AGENDA ABERTA (Bruno, 17/08): a grade do dia é sempre a mesma pra todo
  // especialista — 07:00 às 22:00, de hora em hora. A janela cadastrada por
  // closer deixou de recortar a grade: era ela que fazia horário sumir da tela
  // sem explicação e travava o SDR ("muito problema com o agendamento").
  const windows: CloserAvailability[] = [
    { closer_id: closerId, weekday: day.getDay(), start_time: "07:00", end_time: "22:00" } as CloserAvailability,
  ];

  // Reuniões do closer que TOCAM o dia (uma de 23:30 invade o dia seguinte).
  const dayMeetings = input.meetings.filter((m) => {
    if (m.closer_id !== closerId) return false;
    if (!STATUS_QUE_OCUPA.includes(m.status)) return false;
    if (opts.ignoreMeetingId && m.id === opts.ignoreMeetingId) return false;
    const s = new Date(m.scheduled_at).getTime();
    const e = s + (m.duration_min ?? 30) * 60_000;
    return overlaps(s, e, dayStart.getTime(), dayEnd.getTime());
  });

  const dayBlocks = input.blocks.filter((b) => {
    if (b.closer_id !== closerId) return false;
    return overlaps(
      new Date(b.starts_at).getTime(),
      new Date(b.ends_at).getTime(),
      dayStart.getTime(),
      dayEnd.getTime()
    );
  });

  // Teto diário e antecedência mínima SAÍRAM (Bruno, 17/08): eram limite de
  // configuração, não da realidade — o especialista podia ter a hora livre e o
  // SDR não conseguia marcar. Sem buffer entre reuniões pelo mesmo motivo.
  // A grade acompanha a duração escolhida (ver SlotOptions.duracaoMin): cada
  // slot É a reunião inteira, então não existe mais "emendar blocos".
  const dur = Math.max(5, Math.round(opts.duracaoMin ?? DURACAO_PADRAO_MIN));
  const step = dur;
  const buffer = 0;

  // O recorte comercial (09:00–19:30) FOI REMOVIDO a pedido do Bruno (14/08):
  // a grade oferece qualquer horário da janela do closer, sem corte — os SDRs
  // ficavam sem conseguir agendar fora do comercial. `opts.janela` é ignorado
  // de propósito (mantido na assinatura pra não quebrar caller antigo).

  const slots: Slot[] = [];
  for (const w of windows) {
    const wStart = atTime(dayStart, w.start_time);
    const wEnd = atTime(dayStart, w.end_time);
    // Trava de segurança: janela absurda não pode virar loop infinito.
    for (let i = 0, t = wStart.getTime(); i < 400; i++, t += step * 60_000) {
      const sStart = t;
      const sEnd = t + dur * 60_000;
      if (sEnd > wEnd.getTime()) break;

      const start = new Date(sStart);
      const end = new Date(sEnd);

      // A ordem importa: o motivo mais informativo ganha. "Ocupado com Fulano"
      // diz mais do que "passado" num slot que é as duas coisas.
      const meeting = dayMeetings.find((m) => {
        const ms = new Date(m.scheduled_at).getTime();
        const me = ms + (m.duration_min ?? 30) * 60_000;
        return overlaps(sStart, sEnd, ms - buffer, me + buffer);
      });
      const block = dayBlocks.find((b) =>
        overlaps(sStart, sEnd, new Date(b.starts_at).getTime(), new Date(b.ends_at).getTime())
      );

      // Só sobra o que é REAL: já tem alguém nessa hora, o especialista marcou
      // bloqueio (férias/almoço) ou o horário já passou.
      let reason: SlotReason = "livre";
      if (meeting) reason = "ocupado";
      else if (block) reason = "bloqueio";
      else if (sStart < now.getTime()) reason = "passado";

      const slot: Slot = { start, end, available: reason === "livre", reason, meeting, block };
      if (!opts.onlyFree || slot.available) slots.push(slot);
    }
  }

  return slots.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Quantos slots livres o closer tem no dia. */
export function countFreeSlots(input: SlotInput, day: Date, opts: SlotOptions = {}): number {
  return computeDaySlots(input, day, { ...opts, onlyFree: true }).length;
}

/**
 * Próximo horário livre do closer a partir de `from`, varrendo no máximo
 * `maxDays` dias. Alimenta o "Próximo livre: ter 14:00" do painel.
 */
export function nextFreeSlot(input: SlotInput, from: Date = new Date(), maxDays = 30): Slot | null {
  for (let i = 0; i < maxDays; i++) {
    const day = addDays(startOfDay(from), i);
    const free = computeDaySlots(input, day, { now: from, onlyFree: true });
    if (free.length) return free[0];
  }
  return null;
}

/**
 * O horário [start, start+duration) cabe na agenda do closer? Última conferência
 * antes de gravar — o banco tem a trava definitiva (constraint EXCLUDE), esta
 * aqui existe pra dar uma mensagem decente em vez de um erro de Postgres.
 */
export function isSlotBookable(
  input: SlotInput,
  start: Date,
  durationMin: number,
  opts: SlotOptions = {}
): { ok: true } | { ok: false; reason: SlotReason; message: string } {
  const now = opts.now ?? new Date();
  const sStart = start.getTime();
  const sEnd = sStart + durationMin * 60_000;
  const buffer = input.config.buffer_minutes * 60_000;

  // AGENDA ABERTA (17/08): "não aceita agendamento", antecedência mínima e
  // janela de atendimento saíram daqui. Sobraram as três checagens que
  // correspondem a algo real no mundo — passado, choque e bloqueio.
  if (sStart < now.getTime()) {
    return { ok: false, reason: "passado", message: "Esse horário já passou." };
  }

  const conflito = input.meetings.find((m) => {
    if (m.closer_id !== input.closerId || !STATUS_QUE_OCUPA.includes(m.status)) return false;
    if (opts.ignoreMeetingId && m.id === opts.ignoreMeetingId) return false;
    const ms = new Date(m.scheduled_at).getTime();
    const me = ms + (m.duration_min ?? 30) * 60_000;
    return overlaps(sStart, sEnd, ms - buffer, me + buffer);
  });
  if (conflito) {
    return { ok: false, reason: "ocupado", message: "O closer já tem reunião nesse horário." };
  }

  const bloqueio = input.blocks.find(
    (b) =>
      b.closer_id === input.closerId &&
      overlaps(sStart, sEnd, new Date(b.starts_at).getTime(), new Date(b.ends_at).getTime())
  );
  if (bloqueio) {
    return {
      ok: false,
      reason: "bloqueio",
      message: `O closer está indisponível nesse horário${bloqueio.reason ? ` (${bloqueio.reason})` : ""}.`,
    };
  }

  return { ok: true };
}

/**
 * A conferência do horário ANTES de gravar, buscando o que precisa no banco.
 *
 * Existia `isSlotBookable` (pura, testável) desde a 0031 — e ninguém a chamava.
 * O campo de data/hora do Ganho é um `datetime-local` solto: aceitava horário no
 * passado e fora da janela do closer sem piscar. O banco só barra CHOQUE de
 * agenda (constraint EXCLUDE); o resto passava. Medido na base real em 05/08:
 * uma reunião marcada para 23h50 e outra às 20h40, fora da janela da closer.
 *
 * Devolve `null` quando está tudo certo, ou a mensagem pro usuário.
 */
export async function validarHorario(
  closerId: string,
  inicio: Date,
  duracaoMin: number,
  opts: { ignoreMeetingId?: string } = {}
): Promise<string | null> {
  if (Number.isNaN(inicio.getTime())) return "Data e hora inválidas.";
  const de = startOfDay(inicio);
  const ate = addDays(de, 1);
  const [configs, availability, blocks, meetings] = await Promise.all([
    fetchCloserConfigs(),
    fetchAvailability([closerId]),
    fetchBlocks(de, ate, [closerId]),
    fetchMeetingsInRange(de, ate, [closerId]),
  ]);
  const r = isSlotBookable(
    { closerId, config: configFor(closerId, configs), availability, blocks, meetings },
    inicio,
    duracaoMin,
    opts
  );
  return r.ok ? null : r.message;
}

// ─────────────────────────────────────────────────────────────────────────────
// ESCRITA DA DISPONIBILIDADE (Configurações → Agenda dos Closers)
// ─────────────────────────────────────────────────────────────────────────────

/** Substitui a grade semanal INTEIRA do closer (apaga e regrava). */
export async function saveAvailability(
  closerId: string,
  windows: { weekday: number; start_time: string; end_time: string }[]
): Promise<{ ok: boolean; error?: string }> {
  const del = await supabase.from("qs_closer_availability").delete().eq("closer_id", closerId);
  if (del.error) return { ok: false, error: del.error.message };
  if (!windows.length) return { ok: true };
  const { error } = await supabase
    .from("qs_closer_availability")
    .insert(windows.map((w) => ({ ...w, closer_id: closerId })));
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function saveCloserConfig(config: CloserConfig): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.from("qs_closer_config").upsert(
    {
      closer_id: config.closer_id,
      slot_minutes: config.slot_minutes,
      buffer_minutes: config.buffer_minutes,
      min_notice_minutes: config.min_notice_minutes,
      max_per_day: config.max_per_day,
      is_bookable: config.is_bookable,
      color: config.color,
      default_link: config.default_link,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "closer_id" }
  );
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function createBlock(
  closerId: string,
  startsAt: Date,
  endsAt: Date,
  reason: string | null,
  createdBy?: string | null
): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase
    .from("qs_closer_blocks")
    .insert({
      closer_id: closerId,
      starts_at: startsAt.toISOString(),
      ends_at: endsAt.toISOString(),
      reason,
      created_by: createdBy ?? null,
    })
    .select();
  if (error) return { ok: false, error: error.message };
  // .select() vazio = RLS barrou (um SDR tentando bloquear a agenda alheia).
  if (!data || data.length === 0) {
    return { ok: false, error: "Você não tem permissão para bloquear a agenda deste closer." };
  }
  return { ok: true };
}

export async function deleteBlock(id: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.from("qs_closer_blocks").delete().eq("id", id).select();
  if (error) return { ok: false, error: error.message };
  if (!data || data.length === 0) {
    return { ok: false, error: "Você não tem permissão para remover este bloqueio." };
  }
  return { ok: true };
}

// ── Identidade e desfecho da reunião ─────────────────────────────────────────
// Moradia comum destes três: a Agenda precisa saber DE QUEM é a reunião e SE ela
// ficou sem desfecho, e essa regra não pode divergir entre telas.

/** Fim real da reunião: `ends_at` quando existe (0027), senão início + duração. */
export function fimDaReuniao(m: Meeting): Date {
  if (m.ends_at) return new Date(m.ends_at);
  return new Date(new Date(m.scheduled_at).getTime() + (m.duration_min ?? 30) * 60_000);
}

/** Terminou e ninguém disse no que deu — o número que expõe o funil furado. */
export function semDesfecho(m: Meeting, agora: Date): boolean {
  return (m.status === "agendada" || m.status === "confirmada") && fimDaReuniao(m) < agora;
}

/**
 * De quem é esta reunião. Closer de verdade quando existe; senão o nome do
 * responsável em texto livre (`meeting_owner`), que é o que a operação usa
 * enquanto ninguém tem o papel `closer` no QS.
 */
export function chaveDoEspecialista(m: Meeting): string {
  if (m.closer_id) return m.closer_id;
  const nome = (m.closer?.name || m.meeting_owner || "").trim();
  return nome ? `nome:${nome.toLowerCase()}` : "sem";
}

// ─────────────────────────────────────────────────────────────────────────────
// AGENDA DO TIME — o SDR não escolhe o especialista (Bruno, 02/12/2026)
// ─────────────────────────────────────────────────────────────────────────────
//
// "Os SDRs só devem fazer o agendamento seguindo os fluxos e não ficar vendo de
// quem é realmente o agendamento." O SDR passou a ver UMA agenda só — a do time
// — e um horário aparece livre quando PELO MENOS UM especialista está livre
// nele. Quem leva a reunião o sistema decide na hora de gravar, com os dados
// buscados de novo (a grade pode ter envelhecido enquanto o SDR falava).
//
// A REGRA DE QUEM LEVA — RODÍZIO 1 PRA 1 (Bruno, 08/12/2026; 0505):
//   1. só quem está livre nesse horário (mesma conferência do validarHorario);
//      titulares antes da reserva (qs_settings.agenda_closers_reserva);
//   2. DUAS FILAS: expedição e pacote (pacote + "outros");
//   3. a vez é de quem recebeu MENOS agendamentos da fila no mês (todo
//      agendamento do SDR conta, mesmo que depois cancele); empate → quem NÃO
//      recebeu o último. Com dois especialistas: um pra cada, alternando;
//   4. o "da vez" já tem reunião nesse horário → vai pro próximo livre, e o da
//      vez continua primeiro na fila (recebe o próximo).
// Só entra na fila o que o SDR agenda no automático: o que closer e gestor
// marcam (retorno, retomada…) e remarcação não contam. A conta antiga (mês da
// reunião, só as que ocupam, desempate por semana/dia) saiu.

export interface Especialista { id: string; name: string }

/** Closers ativos E aceitando agendamento — os únicos que entram no rodízio. */
export async function closersDoRodizio(): Promise<{ closers: SdrUser[]; configs: CloserConfig[] }> {
  const [lista, configs] = await Promise.all([fetchClosers(), fetchCloserConfigs()]);
  return { closers: lista.filter((c) => configFor(c.id, configs).is_bookable), configs };
}

/** Ids marcados como reserva (supervisor). Leitura falhou = ninguém é reserva. */
export async function fetchReservaIds(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("qs_settings")
    .select("value")
    .eq("key", "agenda_closers_reserva")
    .maybeSingle();
  if (error || !data) return new Set();
  const v = (data as { value: unknown }).value as unknown;
  const lista = Array.isArray(v) ? v : Array.isArray((v as { ids?: unknown })?.ids) ? (v as { ids: unknown[] }).ids : [];
  return new Set(lista.map(String));
}

/** Dia 1º 00:00 do mês de `d`. */
export function inicioDoMesDe(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** Dia 1º 00:00 do mês seguinte ao de `d` (fim exclusivo). */
export function fimDoMesDe(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 1);
}

/** Segunda-feira 00:00 da semana de `d`. */
export function inicioDaSemanaDe(d: Date): Date {
  const base = startOfDay(d);
  return addDays(base, -((base.getDay() + 6) % 7));
}

export interface DadosDoTime {
  closers: SdrUser[];
  configs: CloserConfig[];
  availability: CloserAvailability[];
  blocks: CloserBlock[];
  meetings: Meeting[];
  reserva: Set<string>;
}

function entradaDo(closerId: string, d: DadosDoTime): SlotInput {
  return { closerId, config: configFor(closerId, d.configs), availability: d.availability, blocks: d.blocks, meetings: d.meetings };
}

/** Titulares; se todo mundo for reserva, todo mundo vira titular. */
function titularesDe(d: DadosDoTime): SdrUser[] {
  const t = d.closers.filter((c) => !d.reserva.has(c.id));
  return t.length ? t : d.closers;
}

/**
 * Os horários do dia na agenda do TIME: um início é livre quando algum
 * especialista está livre nele. A reserva só soma quando nenhum titular tem
 * horário livre no dia (mesma regra da gradePublica do servidor).
 */
export function slotsDoTime(d: DadosDoTime, day: Date, opts: SlotOptions = {}): Slot[] {
  const titulares = titularesDe(d);
  const reservas = d.closers.filter((c) => !titulares.includes(c));
  const juntar = (lista: SdrUser[]) => {
    const porInicio = new Map<number, Slot>();
    for (const c of lista) {
      for (const s of computeDaySlots(entradaDo(c.id, d), day, opts)) {
        const k = s.start.getTime();
        const atual = porInicio.get(k);
        if (!atual || (!atual.available && s.available)) {
          // Nada de reunião/bloqueio de alguém específico na grade do time.
          porInicio.set(k, { start: s.start, end: s.end, available: s.available, reason: s.available ? "livre" : s.reason });
        }
      }
    }
    return [...porInicio.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
  };
  const dosTitulares = juntar(titulares);
  if (!reservas.length || dosTitulares.some((s) => s.available)) return dosTitulares;
  return juntar(d.closers);
}

/** As duas filas do rodízio (0505). */
export type FilaRodizio = "expedicao" | "pacote";
export const ROTULO_FILA: Record<FilaRodizio, string> = { expedicao: "Expedição", pacote: "Pacote" };

/** Expedição tem fila própria; pacote e "outros" dividem a outra. */
export function filaDoProduto(produto: string | null | undefined): FilaRodizio {
  return produto === "expedicao" ? "expedicao" : "pacote";
}

/** Um agendamento da fila (RPC qs_rodizio_fila). */
export interface AgendamentoDaFila {
  id: string;
  criado_em: string;
  fila: FilaRodizio;
  closer_id: string | null;
  closer_nome: string | null;
  da_vez_id: string | null;
  da_vez_nome: string | null;
  motivo: string | null;
  agendado_por: string | null;
  lead_nome: string | null;
  reuniao_em: string | null;
  status: string | null;
  /** Último da fila ANTES do mês — só decide o empate na virada. */
  anterior: boolean;
}

/** Os agendamentos das filas desde o dia 1º do mês de `ref` (+ o último de antes). */
export async function fetchFilaDoRodizio(ref: Date = new Date()): Promise<{ ok: true; linhas: AgendamentoDaFila[] } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("qs_rodizio_fila", { p_desde: inicioDoMesDe(ref).toISOString() });
  if (error) return { ok: false, error: error.message };
  return { ok: true, linhas: (data ?? []) as AgendamentoDaFila[] };
}

export interface PosicaoNaFila { id: string; name: string; recebidos: number; recebeuOUltimo: boolean }

/**
 * A ordem da fila agora: menos recebidos no mês primeiro; empate → quem não
 * recebeu o último; ainda empatado → ordem alfabética (estável, sem sorteio,
 * pra todo mundo ver a mesma coisa).
 */
export function ordemDaFila(closers: { id: string; name: string }[], linhas: AgendamentoDaFila[], fila: FilaRodizio): PosicaoNaFila[] {
  const daFila = linhas.filter((l) => l.fila === fila);
  const doMes = daFila.filter((l) => !l.anterior);
  const ultimo = daFila.length ? daFila[daFila.length - 1].closer_id : null;
  return closers
    .map((c) => ({
      id: c.id,
      name: c.name,
      recebidos: doMes.filter((l) => l.closer_id === c.id).length,
      recebeuOUltimo: c.id === ultimo,
    }))
    .sort((a, b) => a.recebidos - b.recebidos || Number(a.recebeuOUltimo) - Number(b.recebeuOUltimo) || a.name.localeCompare(b.name, "pt-BR"));
}

/** Quem leva + o registro do rodízio (quem era a vez e por que pulou). */
export interface EscolhaDoRodizio extends Especialista {
  daVezId: string | null;
  motivo: string;
}

/**
 * Quem leva a reunião deste horário (regra no topo da seção). null = ninguém livre.
 * `ordem` = ids na ordem da fila (ordemDaFila). Sem ela (prévia do clique na
 * grade) vale a ordem da lista — a decisão de verdade é no escolherEspecialista.
 */
export function escolherNoHorario(
  d: DadosDoTime,
  inicio: Date,
  duracaoMin: number,
  opts: { ignoreMeetingId?: string; ordem?: string[] } = {}
): EscolhaDoRodizio | null {
  // isSlotBookable não olha o expediente (agenda aberta desde 17/08), então
  // "livre" sozinho daria um horário da grade a quem nem trabalha nessa hora.
  // Primeiro quem ATENDE no horário; quem está só "sem reunião" fica de último
  // recurso (horário digitado fora da grade de todo mundo).
  const fim = inicio.getTime() + duracaoMin * 60_000;
  const atende = (closerId: string) =>
    d.availability.some((a) => {
      if (a.closer_id !== closerId || a.weekday !== inicio.getDay()) return false;
      return atTime(inicio, a.start_time).getTime() <= inicio.getTime() && atTime(inicio, a.end_time).getTime() >= fim;
    });
  const livre = (c: SdrUser) => isSlotBookable(entradaDo(c.id, d), inicio, duracaoMin, opts).ok;
  const titulares = titularesDe(d);
  const reservas = d.closers.filter((c) => !titulares.includes(c));

  // A fila: titulares na ordem do rodízio, depois a reserva.
  const pos = (id: string) => {
    const i = opts.ordem?.indexOf(id) ?? -1;
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const naOrdem = (lista: SdrUser[]) => [...lista].sort((a, b) => pos(a.id) - pos(b.id));
  const fila = [...naOrdem(titulares), ...naOrdem(reservas)];
  const daVez = fila[0] ?? null;

  const grupos = [
    naOrdem(titulares).filter((c) => livre(c) && atende(c.id)),
    naOrdem(reservas).filter((c) => livre(c) && atende(c.id)),
    naOrdem(titulares).filter(livre),
    naOrdem(reservas).filter(livre),
  ];
  const v = grupos.find((g) => g.length)?.[0];
  if (!v) return null;

  let motivo = "Era a vez";
  if (daVez && v.id !== daVez.id) {
    motivo = livre(daVez)
      ? `${daVez.name} não atende nesse horário`
      : `${daVez.name} já tinha reunião nesse horário`;
  }
  return { id: v.id, name: v.name, daVezId: daVez?.id ?? null, motivo };
}

/** Busca a agenda do time no intervalo (closers do rodízio + o que os ocupa). */
export async function carregarDadosDoTime(de: Date, ate: Date): Promise<DadosDoTime> {
  const [{ closers, configs }, reserva] = await Promise.all([closersDoRodizio(), fetchReservaIds()]);
  const ids = closers.map((c) => c.id);
  if (!ids.length) return { closers, configs, availability: [], blocks: [], meetings: [], reserva };
  const [availability, blocks, meetings] = await Promise.all([
    fetchAvailability(ids),
    fetchBlocks(de, ate, ids),
    fetchMeetingsInRange(de, ate, ids),
  ]);
  return { closers, configs, availability, blocks, meetings, reserva };
}

/**
 * Na hora de GRAVAR: busca a agenda do dia e a fila do mês de novo e decide
 * quem leva. `fila` = agendamento do SDR (entra no rodízio); sem fila é só
 * "quem está livre" (remarcação de reunião antiga sem especialista).
 */
export async function escolherEspecialista(
  inicio: Date,
  duracaoMin: number,
  opts: { ignoreMeetingId?: string; fila?: FilaRodizio } = {}
): Promise<
  | { ok: true; especialista: Especialista; rodizio: { fila: FilaRodizio; daVezId: string | null; motivo: string } | null }
  | { ok: false; error: string }
> {
  if (Number.isNaN(inicio.getTime())) return { ok: false, error: "Data e hora inválidas." };
  if (inicio.getTime() < Date.now()) return { ok: false, error: "Esse horário já passou." };
  // O dia do horário (com folga pra reunião que atravessa a meia-noite).
  const dia = startOfDay(inicio);
  const [dados, filaLida] = await Promise.all([
    carregarDadosDoTime(addDays(dia, -1), addDays(dia, 2)),
    opts.fila ? fetchFilaDoRodizio(new Date()) : Promise.resolve(null),
  ]);
  if (!dados.closers.length) {
    return { ok: false, error: "Nenhum especialista está aceitando agendamentos agora. Avise a gestão." };
  }
  if (filaLida && !filaLida.ok) {
    return { ok: false, error: "Não consegui ler a fila do rodízio. Tente de novo em instantes." };
  }
  const ordem = opts.fila && filaLida?.ok
    ? ordemDaFila(titularesDe(dados), filaLida.linhas, opts.fila).map((p) => p.id)
    : undefined;
  const v = escolherNoHorario(dados, inicio, duracaoMin, { ignoreMeetingId: opts.ignoreMeetingId, ordem });
  if (!v) return { ok: false, error: "Nenhum especialista está livre nesse horário. Escolha outro horário na agenda." };
  return {
    ok: true,
    especialista: { id: v.id, name: v.name },
    rodizio: opts.fila ? { fila: opts.fila, daVezId: v.daVezId, motivo: v.motivo } : null,
  };
}
