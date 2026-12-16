// src/lib/qs/meetings.ts
// -----------------------------------------------------------------------------
// O CICLO DE VIDA DA REUNIÃO, num lugar só.
//
// Antes disto, `insert into qs_meetings` aparecia em TRÊS telas (MeetingsPage,
// LeadDetailPage e o modal de Ganho do Painel), cada uma com suas regras e seu
// pedaço de Bitrix. Agendar por um caminho não gerava a mesma coisa que agendar
// por outro. Aqui a reunião nasce, remarca, muda de status e morre sempre igual:
//
//   agendar   → grava + cria a ATIVIDADE DE CONFIRMAÇÃO + avisa o Bitrix
//   remarcar  → grava + MOVE a atividade de confirmação + nota no Bitrix
//   desfecho  → grava + ENCERRA a atividade de confirmação + nota no Bitrix
//   excluir   → apaga + encerra a atividade de confirmação
//
// A "atividade de cobrar reunião" (decisão do Bruno) é a de CONFIRMAÇÃO: uma
// tarefa na fila do SDR, X horas antes, pra ele confirmar a presença do lead.
// Ela é amarrada à reunião pela tag `meeting:<id>` — é assim que remarcação e
// cancelamento acham a tarefa depois.
// -----------------------------------------------------------------------------

import { supabase } from "@/lib/supabase";
import { authHeaders } from "@/lib/qs/waInbox";
import { getSetting } from "@/lib/qsSettings";
import { notifyBitrix, enviarAoBitrix } from "@/lib/qs/bitrixSync";
import { notifyError } from "@/lib/qs/notify";
import { cancelarEvento, criarEvento, reagendarEvento } from "@/lib/qs/agendaMeet";
import { loadWorkHours, nextWorkMoment, clampToWorkWindow, type WorkHours } from "@/lib/workHours";
import { recarregarBloqueio } from "@/lib/qs/bloqueioDesfecho";
import { chipDaTemperatura, normalizeTemperature } from "@/lib/leadScore";
import { ehProdutoTipo, rotuloDoProduto } from "@/lib/qs/produtoGanho";
import { fetchRotas } from "@/lib/qs/produtoGanhoDados";
import { achaChoque, fimDaReuniao, reunioesQueAcompanham, STATUS_QUE_ACOMPANHAM, type ReuniaoDaTroca } from "@/lib/qs/trocaEspecialista";
import type { ChannelType, Meeting, MeetingSal, MeetingStatus, MeetingTipo } from "@/components/sdr/types";

// ── Configuração da atividade de confirmação ────────────────────────────────

export const MEETING_CONFIRM_KEY = "meeting_confirm";

export interface MeetingConfirmConfig {
  enabled: boolean;
  /** Quantas horas antes da reunião a tarefa entra na fila do SDR. */
  hours_before: number;
  channel: ChannelType;
}

export const DEFAULT_MEETING_CONFIRM: MeetingConfirmConfig = {
  enabled: true,
  hours_before: 24,
  channel: "whatsapp",
};

export async function loadMeetingConfirmConfig(): Promise<MeetingConfirmConfig> {
  const saved = await getSetting<Partial<MeetingConfirmConfig>>(MEETING_CONFIRM_KEY);
  return { ...DEFAULT_MEETING_CONFIRM, ...(saved ?? {}) };
}

// Horário de trabalho é lido uma vez por sessão — a tarefa de confirmação nunca
// pode nascer às 3h da manhã ou num domingo.
let workHoursCache: WorkHours | null = null;
async function getWorkHours(): Promise<WorkHours> {
  if (!workHoursCache) workHoursCache = await loadWorkHours();
  return workHoursCache;
}

// ── Helpers ─────────────────────────────────────────────────────────────────

export function meetingTag(meetingId: string): string {
  return `meeting:${meetingId}`;
}

export function formatDateTime(iso: string | Date): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Quando a tarefa de confirmação deve entrar na fila.
 *
 * Alvo = reunião − X horas. Aí passa pelo expediente: se cair de madrugada ou no
 * domingo, anda pro próximo momento útil. Se ESSE momento já for depois da
 * reunião (típico do "24h antes" de uma reunião de segunda de manhã, que cai no
 * domingo), recua pro último horário útil ANTES dela — confirmar depois da
 * reunião não confirma nada.
 *
 * Devolve null quando não faz sentido criar a tarefa (reunião já passou).
 */
export function confirmTaskMoment(
  wh: WorkHours,
  meetingAt: Date,
  hoursBefore: number,
  now: Date = new Date()
): Date | null {
  if (meetingAt.getTime() <= now.getTime()) return null;

  const target = new Date(meetingAt.getTime() - hoursBefore * 3_600_000);
  let at = target.getTime() < now.getTime() ? new Date(now) : target;
  at = nextWorkMoment(wh, at);

  if (at.getTime() >= meetingAt.getTime()) {
    // Recua: mesmo dia da reunião, 1h antes, encaixado na janela de expediente.
    const recuo = clampToWorkWindow(wh, new Date(meetingAt.getTime() - 3_600_000));
    at = recuo.getTime() < meetingAt.getTime() ? recuo : new Date(meetingAt.getTime() - 1_800_000);
    if (at.getTime() < now.getTime()) at = new Date(now);
  }
  // Última guarda: nunca depois da reunião.
  if (at.getTime() >= meetingAt.getTime()) return new Date(now);
  return at;
}

function confirmTaskNotes(m: { scheduled_at: string; lead_name?: string | null }, closerName?: string | null): string {
  const quem = closerName ? ` com ${closerName}` : "";
  return `Confirmar presença na reunião de ${formatDateTime(m.scheduled_at)}${quem}. Se o lead não confirmar, remarque pela Agenda.`;
}

// ── A atividade de confirmação ──────────────────────────────────────────────

interface ConfirmTaskInput {
  meetingId: string;
  leadId: string;
  ownerId: string | null;
  cadenceId?: string | null;
  scheduledAt: string;
  leadName?: string | null;
  closerName?: string | null;
}

/**
 * Cria (ou reposiciona) a tarefa de confirmação da reunião. Idempotente: se já
 * existe uma aberta com a tag da reunião, ela é MOVIDA em vez de duplicada.
 */
export async function ensureConfirmTask(input: ConfirmTaskInput): Promise<void> {
  try {
    const cfg = await loadMeetingConfirmConfig();
    if (!cfg.enabled) return;

    const wh = await getWorkHours();
    const when = confirmTaskMoment(wh, new Date(input.scheduledAt), cfg.hours_before);
    if (!when) return; // reunião no passado — não há o que confirmar

    const tag = meetingTag(input.meetingId);
    const notes = confirmTaskNotes({ scheduled_at: input.scheduledAt, lead_name: input.leadName }, input.closerName);

    // Mesma regra do desfecho (ver ensureOutcomeTask): erro na checagem NÃO pode
    // virar um INSERT às cegas.
    const { data: existing, error: erroExistente } = await supabase
      .from("qs_tasks")
      .select("id")
      .contains("tags", [tag])
      .in("status", ["pendente", "atrasada"])
      .limit(1);

    if (erroExistente) {
      console.warn("[meetings] não deu pra checar a atividade de confirmação; não vou duplicar:", erroExistente.message);
      return;
    }

    if (existing && existing.length > 0) {
      await supabase
        .from("qs_tasks")
        .update({ scheduled_at: when.toISOString(), status: "pendente", notes })
        .eq("id", existing[0].id);
      return;
    }

    const { error } = await supabase.from("qs_tasks").insert({
      lead_id: input.leadId,
      cadence_id: input.cadenceId ?? null,
      owner_id: input.ownerId,
      channel_type: cfg.channel,
      priority: "alta",
      scheduled_at: when.toISOString(),
      status: "pendente",
      is_extra: true,
      notes,
      tags: ["reuniao", "confirmar", tag],
    });
    if (error) console.warn("[meetings] atividade de confirmação não criada:", error.message);
  } catch (e) {
    // Nunca derruba o agendamento: a reunião é o que importa.
    console.warn("[meetings] falha ao preparar a atividade de confirmação:", e);
  }
}

// ── A atividade de DESFECHO ─────────────────────────────────────────────────
// A de confirmação cobra ANTES ("o cliente vem?"). Faltava a de DEPOIS: "no que
// deu?". É a lacuna que produz o número mais feio do sistema — reunião que
// acontece e nunca vira dado. Hoje a tela mostra o contador, mas só pra quem
// abre a tela; ninguém é cobrado.
//
// Ela nasce JUNTO com a reunião, agendada pro fim dela + 5 minutos. Sem cron:
// quando o horário chega, ela simplesmente aparece na fila. E não precisa ser
// concluída na mão — registrar o desfecho na Agenda já a encerra, porque o
// closeConfirmTask (sem soConfirmacao) varre TODA tarefa com a tag desta reunião.
//
// Dono: o CLOSER, não o SDR. Quem sabe no que deu é quem esteve na reunião.
// Sem closer definido, cai pro SDR que agendou — melhor cobrar alguém do que
// ninguém.

interface OutcomeTaskInput {
  meetingId: string;
  leadId: string;
  closerId?: string | null;
  ownerId: string | null;
  scheduledAt: string;
  endsAt?: string | null;
  durationMin?: number | null;
  leadName?: string | null;
}

export async function ensureOutcomeTask(input: OutcomeTaskInput): Promise<void> {
  try {
    const fim = input.endsAt
      ? new Date(input.endsAt)
      : new Date(new Date(input.scheduledAt).getTime() + (input.durationMin ?? 60) * 60_000);
    const when = new Date(fim.getTime() + 5 * 60_000);

    const tag = meetingTag(input.meetingId);
    const dono = input.closerId ?? input.ownerId;
    if (!dono) return; // sem ninguém pra cobrar, não adianta criar

    const notes =
      `Registre o desfecho da reunião com ${input.leadName ?? "o lead"} ` +
      `(${formatDateTime(input.scheduledAt)}): realizada, no-show ou reagendada — e o SAL. ` +
      `Abra Reuniões → o card da reunião.`;

    // Já existe uma de desfecho aberta pra esta reunião? Move em vez de duplicar.
    //
    // O ERRO NÃO PODE SER IGNORADO. Ele era, e custou caro: em 07/08 havia 458
    // tarefas de desfecho abertas para 40 reuniões, uma delas com 27 cópias.
    // Esta checagem roda no navegador, sob RLS — leitura vazia por recusa da RLS
    // ou falha de rede era indistinguível de "não existe", e virava INSERT. Como
    // o `sweepOutcomeTasks` roda a cada abertura da Agenda, cada visita à tela
    // empilhava mais uma.
    //
    // Na dúvida agora NÃO cria: cobrança faltando é um problema menor do que a
    // fila do closer entupida. A garantia de verdade é o índice único da 0044.
    const { data: existing, error: erroExistente } = await supabase
      .from("qs_tasks")
      .select("id, scheduled_at, status, notes, owner_id")
      .contains("tags", [tag, "desfecho"])
      .in("status", ["pendente", "atrasada"])
      .limit(1);

    if (erroExistente) {
      console.warn("[meetings] não deu pra checar se a cobrança já existe; não vou duplicar:", erroExistente.message);
      return;
    }

    if (existing && existing.length > 0) {
      // 04/11: igual ao que já está gravado → não grava. A varredura roda a cada
      // abertura da Agenda e regravava as MESMAS tarefas; cada gravação acordava
      // o realtime e fazia a Fila de todo o time recarregar.
      const atual = existing[0] as { id: string; scheduled_at: string | null; status: string; notes: string | null; owner_id: string | null };
      const mesmaHora = atual.scheduled_at && new Date(atual.scheduled_at).getTime() === when.getTime();
      if (mesmaHora && atual.status === "pendente" && atual.notes === notes && atual.owner_id === dono) return;
      await supabase
        .from("qs_tasks")
        .update({ scheduled_at: when.toISOString(), status: "pendente", notes, owner_id: dono })
        .eq("id", existing[0].id);
      return;
    }

    const { error } = await supabase.from("qs_tasks").insert({
      lead_id: input.leadId,
      owner_id: dono,
      channel_type: "pesquisa",   // não é contato com o cliente: é registro interno
      priority: "alta",
      scheduled_at: when.toISOString(),
      status: "pendente",
      is_extra: true,
      notes,
      tags: ["reuniao", "desfecho", tag],
    });
    // 23505 = a cobrança já existe (é de outra pessoa e a RLS não deixa ver): não é erro.
    if (error && error.code !== "23505") console.warn("[meetings] atividade de desfecho não criada:", error.message);
  } catch (e) {
    // Nunca derruba o agendamento: a reunião é o que importa.
    console.warn("[meetings] falha ao preparar a atividade de desfecho:", e);
  }
}

/**
 * Cria as atividades de desfecho que faltam para reuniões que JÁ venceram sem
 * resposta. Serve pro passivo que existe hoje (as que aconteceram antes desta
 * função existir) — sem isto, a cobrança só valeria daqui pra frente.
 *
 * Chamada quando a Agenda carrega. É idempotente e barata: uma consulta e, na
 * imensa maioria das vezes, nenhuma escrita.
 */
export async function sweepOutcomeTasks(quem?: { id: string; vejoTudo?: boolean } | null): Promise<void> {
  try {
    let q = supabase
      .from("qs_meetings")
      .select("id, lead_id, closer_id, owner_id, scheduled_at, ends_at, duration_min, lead_name")
      .in("status", ["agendada", "confirmada"])
      .lt("ends_at", new Date().toISOString());
    // 08/12: a varredura pegava reuniões de QUALQUER pessoa — pra quem não é gestor, o banco recusava
    // fechar a confirmação (403 "não é sua", ~300/dia) e recriar a cobrança que ele não enxerga (409, ~250/dia).
    // Agora cada um varre só as suas (quem agendou ou o closer); a gestão segue varrendo todas.
    if (quem && !quem.vejoTudo) q = q.or(`owner_id.eq.${quem.id},closer_id.eq.${quem.id}`);
    const { data: vencidas } = await q.order("ends_at", { ascending: false }).limit(50);

    // 04/11: as reuniões são independentes — tratadas ao mesmo tempo (eram uma
    // por vez: 6 reuniões × 3 idas ao banco ≈ 5 s de rede presa).
    await Promise.all((vencidas ?? []).map(async (m) => {
      await ensureOutcomeTask({
        meetingId: m.id,
        leadId: m.lead_id,
        closerId: m.closer_id,
        ownerId: m.owner_id,
        scheduledAt: m.scheduled_at,
        endsAt: m.ends_at,
        durationMin: m.duration_min,
        leadName: m.lead_name,
      });
      // Reunião que JÁ PASSOU não tem mais o que confirmar — a cobrança de
      // confirmação vencida só empilhava na fila (medido em 14/08: 11 abertas
      // de reuniões passadas). O que importa agora é o DESFECHO, garantido
      // logo acima. Idempotente: já encerrada, o update não acha linha.
      //
      // SÓ A DE CONFIRMAÇÃO (12/11): encerrar "tudo da reunião" aqui matava a
      // cobrança de desfecho criada uma linha acima — a próxima abertura da
      // Agenda recriava e matava de novo (3.104 tarefas-lixo em 30 dias).
      await closeConfirmTask(m.id, "Reunião já passou — confirmação perdeu o objeto", { soConfirmacao: true });
    }));
  } catch (e) {
    console.warn("[meetings] varredura de desfechos pendentes falhou:", e);
  }
}

/**
 * Encerra as tarefas da reunião (reunião cancelada, realizada, no-show ou excluída).
 *
 * `soConfirmacao: true` encerra APENAS a de confirmação (tag `confirmar`) e deixa
 * a cobrança de desfecho viva — é o caso da reunião que já passou sem desfecho
 * (sweepOutcomeTasks) e da reunião "confirmada", que ainda vai acontecer.
 */
export async function closeConfirmTask(
  meetingId: string,
  motivo: string,
  opts: { soConfirmacao?: boolean } = {},
): Promise<void> {
  const soConfirmacao = opts.soConfirmacao === true;
  try {
    // Via RPC: a tarefa de confirmação é do SDR que agendou, e tasks_update
    // exige owner_id = auth.uid(). Quando quem registra o desfecho é o CLOSER,
    // o update direto atingia zero linhas sem erro — a reunião ficava
    // registrada como realizada e o SDR seguia com "confirmar reunião"
    // pendente na fila. A função da 0052 confere quem pode mexer NAQUELA
    // reunião e só encosta nas tarefas com a tag dela.
    // p_so_confirmacao só é enviado quando true: assim a chamada "encerra tudo"
    // segue idêntica à de antes e funciona com ou sem a 0370 no banco.
    const { error } = await supabase.rpc("qs_encerrar_confirmacao", {
      p_meeting: meetingId,
      p_motivo: motivo,
      ...(soConfirmacao ? { p_so_confirmacao: true } : {}),
    });
    if (error) {
      // Enquanto a 0052/0370 não estiver aplicada, mantém o caminho antigo — que
      // funciona pro SDR dono e é inofensivo pros demais. Com o MESMO filtro:
      // sem a 0370, o soConfirmacao cai aqui e continua poupando o desfecho.
      await supabase
        .from("qs_tasks")
        .update({ status: "ignorada", skip_reason: motivo })
        .contains("tags", soConfirmacao ? [meetingTag(meetingId), "confirmar"] : [meetingTag(meetingId)])
        .in("status", ["pendente", "atrasada"]);
    }
  } catch (e) {
    console.warn("[meetings] falha ao encerrar a atividade de confirmação:", e);
  }
}

// ── O lead vai junto com a reunião ──────────────────────────────────────────

/**
 * Agendou com um especialista → o LEAD passa a ser dele (decisão do Bruno,
 * 14/08: "o número vai pros closers, não fica mais com os SDRs"). A conversa
 * de WhatsApp segue o dono pela RLS, então transferir o lead é o que põe o
 * cliente na tela do closer.
 *
 * Usa a RPC qs_transferir_lead (0040): atômica, move as tarefas abertas junto
 * e deixa rastro em qs_handovers. Best-effort — a reunião já está gravada;
 * se a transferência falhar (RLS, rede), avisa e alguém transfere na mão.
 *
 * ⚠️ ORDEM IMPORTA no fluxo de Ganho: chamar isto ANTES de marcar o lead como
 * ganho faria a RLS recusar o update do SDR (ele já não seria o dono). Por
 * isso quem chama é o FIM de cada fluxo, nunca o meio.
 */
export async function transferirLeadProCloser(
  leadId: string,
  closerId: string | null | undefined,
  closerNome?: string | null
): Promise<void> {
  if (!leadId || !closerId) return;
  try {
    const { data: rows } = await supabase.from("qs_leads").select("owner_id").eq("id", leadId).limit(1);
    if (rows?.[0]?.owner_id === closerId) return; // já é dele
    const { error } = await supabase.rpc("qs_transferir_lead", {
      p_lead: leadId,
      p_para: closerId,
      p_motivo: `Reunião agendada — atendimento passa pro especialista${closerNome ? ` ${closerNome}` : ""}`,
    });
    if (error) {
      console.warn("[meetings] transferência pro closer falhou:", error);
      notifyError(`A reunião foi gravada, mas o lead NÃO passou pro especialista (${error.message}). Transfira pelo card do lead.`);
    }
  } catch (e) {
    console.warn("[meetings] transferência pro closer falhou:", e);
  }
}

// ── Trocar o especialista (handover, 16/12/2026) ────────────────────────────
// Mesmo horário, outro especialista: mexe na PRÓPRIA linha, então não conta como
// reagendamento. Três tempos, nesta ordem: trocar → passar o lead → efeitos.
// Se o lead não passar, `desfazer` devolve a reunião a quem estava.

export interface TrocaDeEspecialista {
  trocadas: { antes: Meeting; depois: Meeting }[];
  desfazer: () => Promise<boolean>;
}

export async function trocarEspecialista(input: {
  leadId: string;
  closerId: string;
  closerNome: string;
  por?: string | null;
}): Promise<{ ok: true; troca: TrocaDeEspecialista } | { ok: false; error: string }> {
  // Lê do banco, não da tela: a ficha pode estar aberta há horas.
  const { data, error } = await supabase
    .from("qs_meetings")
    .select("*, lead:qs_leads(*)")
    .eq("lead_id", input.leadId)
    .in("status", [...STATUS_QUE_ACOMPANHAM]);
  if (error) return { ok: false, error: `Não deu para conferir as reuniões do lead: ${error.message}` };
  const alvo = reunioesQueAcompanham((data ?? []) as Meeting[], input.closerId);

  const trocadas: TrocaDeEspecialista["trocadas"] = [];
  const desfazer = async () => {
    let tudo = true;
    for (const { antes } of trocadas) {
      const { data: volta, error: erro } = await supabase
        .from("qs_meetings")
        .update({ closer_id: antes.closer_id ?? null, meeting_owner: antes.meeting_owner ?? null, notes: antes.notes ?? null })
        .eq("id", antes.id)
        .select("id");
      if (erro || !volta?.length) tudo = false;
    }
    return tudo;
  };
  if (!alvo.length) return { ok: true, troca: { trocadas, desfazer } };

  // Confere a agenda do novo especialista ANTES de mexer em qualquer coisa. A trava do banco segue valendo.
  const { data: agenda, error: erroAgenda } = await supabase
    .from("qs_meetings")
    .select("id, status, scheduled_at, ends_at, duration_min, closer_id")
    .eq("closer_id", input.closerId)
    .in("status", ["agendada", "confirmada", "realizada", "aguardando_aprovacao"])
    .lt("scheduled_at", new Date(Math.max(...alvo.map(fimDaReuniao))).toISOString())
    .gt("ends_at", alvo[0].scheduled_at);
  if (erroAgenda) return { ok: false, error: `Não deu para conferir a agenda de ${input.closerNome}: ${erroAgenda.message}` };
  const ocupado = (quando: string) => `${input.closerNome} já tem reunião nesse horário (${formatDateTime(quando)}). Escolha outro especialista ou remarque a reunião.`;
  for (const m of alvo) {
    if (achaChoque(m, (agenda ?? []) as ReuniaoDaTroca[])) return { ok: false, error: ocupado(m.scheduled_at) };
  }

  const hoje = formatDateTime(new Date()).split(" ")[0];
  for (const m of alvo) {
    const rastro = `↻ Especialista trocado de ${m.meeting_owner ?? "ninguém"} para ${input.closerNome} (por ${input.por ?? "alguém"} em ${hoje})`;
    const { data: linhas, error: erro } = await supabase
      .from("qs_meetings")
      .update({ closer_id: input.closerId, meeting_owner: input.closerNome, notes: m.notes ? `${rastro}\n${m.notes}` : rastro })
      .eq("id", m.id)
      .eq("scheduled_at", m.scheduled_at)
      .in("status", [...STATUS_QUE_ACOMPANHAM])
      .select();
    const nova = (linhas ?? [])[0] as Meeting | undefined;
    if (erro || !nova) {
      const voltou = await desfazer();
      const motivo = isConflict(erro)
        ? ocupado(m.scheduled_at)
        : erro?.message ?? "Você não pode trocar o especialista desta reunião, ou ela acabou de mudar. Atualize a página ou peça ao coordenador.";
      return { ok: false, error: voltou ? motivo : `${motivo} Atenção: confira a Agenda, uma reunião deste lead ficou com ${input.closerNome}.` };
    }
    trocadas.push({ antes: m, depois: nova });
  }
  return { ok: true, troca: { trocadas, desfazer } };
}

/** Depois que o lead passou: convite do Google, tarefas e Bitrix. Falha aqui vira aviso, não desfaz a troca. */
export async function efeitosDaTrocaDeEspecialista(
  trocadas: TrocaDeEspecialista["trocadas"],
  closerNome: string,
  bitrixId?: string | null,
): Promise<void> {
  for (const { antes, depois } of trocadas) {
    // Pedido ainda não aprovado não tem convite, tarefa nem Bitrix: nascem na aprovação, já com o novo.
    if (depois.status === "aguardando_aprovacao") continue;

    if (depois.calendar_event_id) {
      const r = await reagendarEvento({
        meetingId: depois.id,
        eventId: depois.calendar_event_id,
        inicio: depois.scheduled_at,
        fim: depois.ends_at ?? undefined,
        closerAnteriorId: antes.closer_id ?? depois.closer_id,
      });
      if (!r.ok && !r.desligado) {
        notifyError(`A reunião passou para ${closerNome}, mas o convite do Google não mudou (${r.aviso}) — mande o link da sala para ${closerNome}.`);
      }
    }

    // Só atualiza o texto da confirmação que já existe. Não usa ensureConfirmTask:
    // a tarefa do SDR é invisível pro closer e ela criaria uma segunda.
    const { error } = await supabase
      .from("qs_tasks")
      .update({ notes: confirmTaskNotes({ scheduled_at: depois.scheduled_at }, closerNome) })
      .contains("tags", [meetingTag(depois.id), "confirmar"])
      .in("status", ["pendente", "atrasada"]);
    if (error) console.warn("[meetings] texto da confirmação não atualizado:", error.message);

    await ensureOutcomeTask({
      meetingId: depois.id,
      leadId: depois.lead_id,
      closerId: depois.closer_id,
      ownerId: depois.owner_id,
      scheduledAt: depois.scheduled_at,
      endsAt: depois.ends_at,
      durationMin: depois.duration_min,
      leadName: depois.lead_name ?? antes.lead_name,
    });

    notifyBitrix("reuniao", {
      lead_id: depois.lead_id,
      meeting_id: depois.id,
      bitrix_id: bitrixId ?? antes.lead?.bitrix_id,
      full_name: depois.lead_name ?? antes.lead_name ?? null,
      title: depois.title,
      scheduled_at: depois.scheduled_at,
      duration_min: depois.duration_min,
      location: depois.location,
      meeting_link: depois.meeting_link,
      notes: depois.notes,
      scheduled_by: depois.scheduled_by,
      meeting_owner: depois.meeting_owner,
      client_email: depois.client_email,
      booking_date: depois.booking_date,
    });
  }
}

// ── Agendar ─────────────────────────────────────────────────────────────────

export interface CreateMeetingInput {
  lead_id: string;
  /**
   * PEDIDO DE APROVAÇÃO (0493, 04/12/2026): o motivo ("Sábado", "Fora do
   * horário…") quando o SDR marca fora da janela. A reunião nasce
   * 'aguardando_aprovacao' — segura o horário e mais nada. O resto (tarefas,
   * Bitrix, Meet, transferência) roda no aprovarAgendamento.
   */
  aguardandoAprovacao?: string | null;
  lead_name?: string | null;
  lead_bitrix_id?: string | null;
  lead_email?: string | null;
  cadence_id?: string | null;
  /** SDR que está agendando (dono da reunião e da tarefa de confirmação). */
  owner_id: string | null;
  owner_name?: string | null;
  closer_id: string | null;
  closer_name?: string | null;
  title?: string | null;
  scheduled_at: Date;
  /** null = usa o padrão do banco (a trigger da 0027 calcula ends_at com 30 min). */
  duration_min: number | null;
  location?: string | null;
  meeting_link?: string | null;
  notes?: string | null;
  /** Desfecho já conhecido (registro retroativo pela lista de Reuniões).
   *  Padrão "agendada" — e só nela nasce a atividade de confirmação. */
  status?: MeetingStatus;
  /** Dia em que o agendamento foi FEITO (o n8n leva pro Bitrix). Padrão: hoje. */
  booking_date?: string | null;
  /**
   * "retomada" = continuação da negociação (pacote costuma levar 3 calls).
   * Ocupa a agenda igual, mas não conta como reunião realizada e não pede SAL.
   * Padrão "primeira". Migration 0054.
   */
  tipo?: MeetingTipo;
  /**
   * Temperatura do SDR (quente/morno/frio) — migration 0311. Obrigatória pra
   * agendar a 1ª reunião; vai pra reunião (foto), pro lead e pro Bitrix.
   */
  temperatura_sdr?: string | null;
  /** Produto escolhido no desfecho do SDR (expedicao/pacote/outros) — 0321.
   *  Sem produto, o banco grava 'outros' marcado como inferido. */
  produto?: string | null;
  /** Expedição do Operacional, quando o produto é expedição (0321). */
  expedicao_id?: string | null;
  /** 'agendou' quando a reunião nasce do desfecho do SDR (0321). */
  desfecho_sdr?: "agendou" | "ganhou" | null;
  /**
   * RODÍZIO (0505): só quando o SDR agendou no automático. Fila, quem era a vez
   * e por que foi pra outro — é o que a tela Rodízio mostra pro closer conferir.
   */
  rodizio?: { fila: "expedicao" | "pacote"; daVezId: string | null; motivo: string } | null;
}

export type MeetingResult =
  | { ok: true; meeting: Meeting; pendente?: boolean }
  | { ok: false; error: string; conflict?: boolean; semBitrixId?: boolean };

// ── O ID DO NEGÓCIO NO BITRIX ───────────────────────────────────────────────
//
// POR QUE ISTO VIROU OBRIGATÓRIO (Bruno, 01/09).
//
// A reunião da Beatrice Bessa foi agendada num card sem `bitrix_id` e o card
// 41785 nunca saiu do lugar. Não houve erro: `bitrix_error` ficou NULO, porque
// não houve tentativa que falhasse — o servidor resolve o negócio a partir do
// lead, e o lead não apontava pra negócio nenhum. O comercial só descobre
// quando o cliente entra na call que ninguém sabia que existia.
//
// Não é caso isolado: 583 leads estão sem `bitrix_id` tendo um card irmão, do
// mesmo telefone, que TEM. Nasceram das cargas de lista (`?duplicar=1`), que de
// propósito criam card próprio e não abrem negócio.
//
// A trava fica AQUI, e não só na tela, porque são três telas que agendam
// (agenda, lista de Reuniões e o modal de Ganho). Regra que mora na tela é
// regra que vale em duas delas.

/**
 * Só os dígitos. O time cola o número do jeito que ele aparece no Bitrix —
 * "#41785", "nº 41785", "41785 " — e o `#` fazia o id não casar com nada.
 * Limpar é mais gentil que recusar: a intenção estava certa.
 */
export function somenteDigitos(v: string | null | undefined): string {
  return String(v ?? "").replace(/\D/g, "");
}

/**
 * O lead já aponta pra um negócio do Bitrix?
 *
 * Lê do BANCO, nunca do que a tela mandou: a Agenda do Dia carrega reuniões sem
 * o embed do lead, então `input.lead_bitrix_id` chega nulo em agendamento
 * perfeitamente válido. Confiar no campo da tela transformaria esta trava
 * justamente no tipo de falso "não pode" que faz o time contornar o sistema.
 */
async function bitrixIdDoLead(leadId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("qs_leads")
    .select("bitrix_id")
    .eq("id", leadId)
    .maybeSingle();
  // Não conseguiu ler? NÃO trava. Uma falha de rede não pode virar "você não
  // pode agendar" — o prejuízo de bloquear um agendamento real é maior que o
  // de deixar passar um sem id, que é o que já acontecia antes desta trava.
  if (error) {
    console.warn("[meetings] não consegui conferir o bitrix_id do lead:", error.message);
    return "__nao_verificado__";
  }
  const id = somenteDigitos((data as { bitrix_id?: string | null } | null)?.bitrix_id);
  return id || null;
}

/**
 * Gruda o ID do negócio no lead. É o que faz o agendamento chegar no card.
 *
 * O erro que importa é o 23505: existe índice único em `bitrix_id` (0006), então
 * um id que já é de OUTRO card significa card duplicado — exatamente o caso da
 * Beatrice. Em vez de um "duplicate key" cru, a mensagem diz de quem é, porque
 * quem está agendando é a única pessoa capaz de decidir qual card vale.
 */
export interface VinculoBitrix {
  /** O card onde a reuniao vai nascer. E SEMPRE o que o usuario abriu. */
  leadId: string;
  /** Preenchido quando o id foi TIRADO de outro card pra vir pra este. */
  moveuDe?: { id: string; nome: string | null } | null;
}

/**
 * Gruda o ID do negocio do Bitrix NESTE card. Se outro card estiver com o id,
 * o vinculo MUDA DE CARD — nao trava.
 *
 * -- POR QUE PASSA PELO SERVIDOR (Bruno, 01/09) ------------------------------
 *
 * Este arquivo errou tres vezes no mesmo dia, e as tres por nao ouvir o que o
 * gesto do usuario quer dizer:
 *
 *   1a: RECUSAVA quando outro card tinha o id, apostando que o conflito
 *       revelaria as duplicatas. Revelou e travou o time junto.
 *   2a: REDIRECIONAVA a reuniao pro card irmao. Destravou, mas decidia pelo
 *       usuario: ele cadastra o negocio AQUI e a reuniao nascia noutro lugar.
 *   3a: MOVIA o vinculo, so que pelo navegador — e ai a RLS derrubava
 *       exatamente o caso comum. O negocio 37639 estava no card da Yanca, e
 *       quem agendava era outra SDR: o update nao achava linha e a tela mandava
 *       "peca pra gestao". Verdade tecnica, resposta inutil.
 *
 * A leitura certa e a do Bruno: digitar o ID do negocio E a declaracao de qual
 * card representa aquele negocio. Quem esta com o cliente na linha sabe disso
 * melhor que o banco.
 *
 * Por isso a escrita mora em /api/lead-bitrix, com service_role: o SDR nao
 * precisa VER o card antigo pra dizer que o negocio agora e deste. A RLS
 * continua valendo pra tudo que ela existe pra proteger — ele nao le nome,
 * telefone nem conversa de la.
 */
export async function vincularCardAoBitrix(
  leadId: string,
  bitrixId: string
): Promise<{ ok: true; vinculo: VinculoBitrix } | { ok: false; error: string }> {
  const id = somenteDigitos(bitrixId);
  if (!id) return { ok: false, error: "O ID do Bitrix deve ter só números." };

  try {
    const res = await fetch("/api/lead-bitrix", {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ lead_id: leadId, bitrix_id: id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || "Não consegui vincular o negócio do Bitrix." };
    }
    const moveu = (data as { moveu_de?: { id: string; nome: string | null } | null })?.moveu_de ?? null;
    return { ok: true, vinculo: { leadId, moveuDe: moveu } };
  } catch {
    return { ok: false, error: "Sem conexão com o servidor — o ID do Bitrix não foi gravado." };
  }
}

/** Erro 23P01 = a trava anti-choque do banco (constraint EXCLUDE da 0027). */
function isConflict(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23P01" || /qs_meetings_closer_no_overlap|exclusion constraint/i.test(error?.message ?? "");
}

/**
 * A 0027 ainda não foi aplicada no banco? (coluna/tabela inexistente)
 *
 * O deploy do front e a migration não acontecem no mesmo segundo — o código sobe
 * pela Vercel no push, a migration é colada à mão no Supabase. Nesse intervalo,
 * gravar `closer_id`/`lead_name` daria erro e o SDR ficaria sem conseguir agendar.
 * Então detectamos e regravamos no formato antigo. É a mesma rede que o fluxo de
 * Ganho já usava para a 0006.
 */
function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
  const code = error?.code ?? "";
  if (code === "42703" || code === "42P01" || code === "PGRST204" || code === "PGRST200") return true;
  return /column .*(closer_id|lead_name)|qs_closer_/i.test(error?.message ?? "");
}

/**
 * Reunião marcada = prospecção encerrada.
 *
 * POR QUE EXISTE (Victor Hugo, 19/08). Havia DOIS jeitos de agendar e eles não
 * faziam a mesma coisa. O card "Ganho / Agendou" do painel marcava o lead como
 * ganho e encerrava a cadência; agendar pela agenda ou pela ficha do lead
 * apenas criava a reunião e passava o lead pro closer. Resultado medido:
 * **7 leads com reunião marcada seguiam rodando cadência de prospecção**, com
 * 37 atividades pendentes no colo dos closers — a Ina tinha 9 atividades de
 * "primeiro contato" abertas no dia da própria reunião.
 *
 * E, do lado do SDR, o agendamento não virava conquista nenhuma: o lead não
 * ficava "ganho", saía da fila dele e sumia da vista. Daí "agendei e não foi
 * marcado no QS".
 *
 * ATIVIDADE DA REUNIÃO NÃO É CADÊNCIA: tudo que carrega a marca `meeting:<id>`
 * (confirmar presença, registrar desfecho) sobrevive. Encerrar essas seria
 * apagar justamente o trabalho que a reunião cria.
 *
 * Roda ANTES da transferência pro closer, e isso é obrigatório: depois dela o
 * SDR perde a posse do lead e a RLS recusaria estas duas gravações em silêncio.
 *
 * Best-effort: a reunião já está gravada quando isto roda. Falhar aqui não
 * pode virar "não agendou" — vira aviso.
 */
async function encerrarProspeccao(leadId: string, motivo: string): Promise<void> {
  try {
    // Só mexe em lead ainda em andamento: um lead já ganho/perdido tem história
    // própria e não é para ser reescrito por um agendamento novo.
    await supabase
      .from("qs_leads")
      .update({ status: "ganho" })
      .eq("id", leadId)
      .not("status", "in", "(ganho,perdido)");

    const { data: pendentes } = await supabase
      .from("qs_tasks")
      .select("id, tags")
      .eq("lead_id", leadId)
      .eq("status", "pendente");

    const daCadencia = (pendentes ?? [])
      .filter((t) => !(t.tags ?? []).some((g: string) => String(g).startsWith("meeting:")))
      .map((t) => t.id);

    if (daCadencia.length) {
      await supabase
        .from("qs_tasks")
        .update({ status: "ignorada", skip_reason: motivo })
        .in("id", daCadencia);
    }
  } catch (e) {
    console.warn("[meetings] não consegui encerrar a prospecção do lead:", e);
    notifyError(
      "A reunião foi agendada, mas as atividades de prospecção deste lead continuam abertas — encerre pelo card do lead."
    );
  }
}

export async function createMeeting(input: CreateMeetingInput): Promise<MeetingResult> {
  // ── SEM ID DO BITRIX NÃO AGENDA (ver o bloco do topo) ─────────────────────
  // Antes da linha nascer, não depois: reunião gravada que não chega no card é
  // pior que agendamento recusado — ela existe no QS, some do comercial, e
  // ninguém fica sabendo porque não há erro pra ninguém ver.
  const idBitrix = await bitrixIdDoLead(input.lead_id);
  if (idBitrix === null) {
    return {
      ok: false,
      semBitrixId: true,
      error:
        "Este lead não tem o ID do negócio no Bitrix. Preencha o ID (só números) para agendar — " +
        "sem ele o card não sai do lugar e o especialista não fica sabendo da reunião.",
    };
  }

  // O id que vai pro n8n sai do BANCO, não da tela. A Agenda do Dia carrega
  // reuniões sem o embed do lead e mandava `null` daqui — o mesmo buraco que já
  // tinha sido tapado dentro do notifyBitrix, e que voltava por este caminho.
  // Só cai no valor da tela quando a leitura não pôde ser feita.
  const bitrixParaOSync =
    idBitrix === "__nao_verificado__" ? input.lead_bitrix_id ?? null : idBitrix;

  const pedido = String(input.aguardandoAprovacao ?? "").trim();
  const status: MeetingStatus = pedido ? "aguardando_aprovacao" : input.status ?? "agendada";
  // As exigências de quem agenda (e-mail, temperatura) valem igual pro pedido:
  // aprovado, ele vira reunião sem ninguém voltar pra completar nada.
  const marcando = status === "agendada" || status === "aguardando_aprovacao";

  // ── SEM E-MAIL NÃO AGENDA (Bruno, 04/11) ───────────────────────────────────
  // A coluna "Reunião de Vendas" do Bitrix exige "E-mail do cliente" e o
  // Dashboard conta o agendamento pelo card completo. Vale pra todas as portas
  // (Agenda, Reuniões, Ganho na atividade). Lançamento retroativo (realizada /
  // no-show) não passa por aqui: é registro do que já houve.
  const emailDoCliente = String(input.lead_email ?? "").trim();
  if (marcando && !emailDoCliente) {
    return {
      ok: false,
      error:
        "Preencha o e-mail do cliente para agendar. Sem ele o card não fica completo no Bitrix " +
        "e o agendamento não conta no Dashboard.",
    };
  }

  // ── TEMPERATURA DO SDR (Bruno, 05/11) ─────────────────────────────────────
  // A segunda temperatura do lead, dada por quem conversou. Obrigatória na 1ª
  // reunião agendada; retomada é conversa do closer, não passa pelo SDR.
  // ROTA DO PRODUTO (spec 06/11): produto de rota COTAÇÃO (aéreo) nunca vira
  // reunião, venha de onde vier. A regra mora na produto_rota.
  if (input.produto && ehProdutoTipo(input.produto)) {
    const rotas = await fetchRotas();
    if (rotas[input.produto] === "cotacao") {
      return {
        ok: false,
        error: `${rotuloDoProduto(input.produto)} não gera reunião: registre como cotação pelo "Ganho / Agendou" na fila de atividades.`,
      };
    }
  }

  const temperaturaSdr = normalizeTemperature(input.temperatura_sdr ?? null);
  const tipoDaReuniao = input.tipo ?? "primeira";
  if (marcando && tipoDaReuniao === "primeira" && !temperaturaSdr) {
    return {
      ok: false,
      error: "Escolha a temperatura do SDR (Quente, Morno ou Frio). É por ela que o closer sabe quem atender primeiro.",
    };
  }
  let row = {
    lead_id: input.lead_id,
    lead_name: input.lead_name ?? null,
    owner_id: input.owner_id,
    closer_id: input.closer_id,
    title: input.title?.trim() || null,
    scheduled_at: input.scheduled_at.toISOString(),
    duration_min: input.duration_min,
    location: input.location?.trim() || null,
    meeting_link: input.meeting_link?.trim() || null,
    notes: input.notes?.trim() || null,
    status,
    // Campos de texto do sync com o Bitrix (migration 0006) — o n8n lê daqui.
    scheduled_by: input.owner_name ?? null,
    meeting_owner: input.closer_name ?? null,
    client_email: input.lead_email ?? null,
    booking_date: input.booking_date ?? new Date().toISOString().slice(0, 10),
    tipo: input.tipo ?? "primeira",
    ...(temperaturaSdr ? { temperatura_sdr: temperaturaSdr } : {}),
    ...(input.produto ? { produto: input.produto } : {}),
    ...(input.expedicao_id ? { expedicao_id: input.expedicao_id } : {}),
    ...(input.desfecho_sdr ? { desfecho_sdr: input.desfecho_sdr, desfecho_em: new Date().toISOString() } : {}),
    ...(pedido ? { aprovacao: "pendente", aprovacao_motivo: pedido } : {}),
    ...(input.rodizio ? { rodizio_fila: input.rodizio.fila, rodizio_da_vez: input.rodizio.daVezId, rodizio_motivo: input.rodizio.motivo } : {}),
  };

  let { data, error } = await supabase.from("qs_meetings").insert(row).select().single();

  // A 0505 ainda não foi aplicada? Grava sem o registro do rodízio (a reunião
  // vale mais que a linha da fila).
  if (error && /rodizio_/i.test(error.message ?? "") && isMissingSchema(error)) {
    console.warn("[meetings] 0505 ainda não aplicada; gravando sem o rodízio:", error.message);
    const { rodizio_fila: _f, rodizio_da_vez: _v, rodizio_motivo: _m, ...semRodizio } =
      row as typeof row & { rodizio_fila?: string; rodizio_da_vez?: string | null; rodizio_motivo?: string };
    row = semRodizio as typeof row;
    ({ data, error } = await supabase.from("qs_meetings").insert(row).select().single());
  }

  // A 0321 ainda não foi colada? Grava sem o produto: a métrica perde esta
  // reunião, mas impedir o agendamento seria pior (o título ainda leva o produto).
  if (error && /produto|expedicao_id|desfecho_/i.test(error.message ?? "") && isMissingSchema(error)) {
    console.warn("[meetings] 0321 ainda não aplicada; gravando sem produto:", error.message);
    const { produto: _p, expedicao_id: _e, desfecho_sdr: _d, desfecho_em: _de, ...semProduto } =
      row as typeof row & { produto?: string; expedicao_id?: string; desfecho_sdr?: string; desfecho_em?: string };
    row = semProduto as typeof row;
    ({ data, error } = await supabase.from("qs_meetings").insert(row).select().single());
  }

  // A 0311 ainda não foi colada? Grava sem a temperatura do SDR: perder a foto
  // é ruim, mas impedir o agendamento é pior.
  if (error && /temperatura_sdr/i.test(error.message ?? "") && isMissingSchema(error)) {
    console.warn("[meetings] 0311 ainda não aplicada; gravando sem temperatura_sdr:", error.message);
    const { temperatura_sdr: _ts, ...semTemp } = row as typeof row & { temperatura_sdr?: string };
    ({ data, error } = await supabase.from("qs_meetings").insert(semTemp).select().single());
  }

  // A 0054 ainda não foi colada? Grava sem o tipo. Perder a marcação de retomada
  // é ruim (o indicador infla), mas impedir o agendamento é pior — e o deploy do
  // front não acontece no mesmo segundo que o paste da migration.
  if (error && /tipo/i.test(error.message ?? "") && isMissingSchema(error)) {
    console.warn("[meetings] 0054 ainda não aplicada; gravando sem `tipo`:", error.message);
    const { tipo: _tipo, ...semTipo } = row;
    ({ data, error } = await supabase.from("qs_meetings").insert(semTipo).select().single());
  }

  if (error && isMissingSchema(error)) {
    console.warn("[meetings] 0027 ainda não aplicada; gravando sem closer_id/lead_name:", error.message);
    const { closer_id: _closer, lead_name: _leadName, tipo: _t, ...legacy } = row;
    ({ data, error } = await supabase.from("qs_meetings").insert(legacy).select().single());
  }

  if (error) {
    if (isConflict(error)) {
      return {
        ok: false,
        conflict: true,
        error: "Esse horário acabou de ser preenchido na agenda do closer. Escolha outro.",
      };
    }
    return { ok: false, error: `Não foi possível agendar: ${error.message}` };
  }
  if (!data) {
    return { ok: false, error: "Você não tem permissão para agendar esta reunião." };
  }

  const meeting = data as Meeting;

  // A temperatura do SDR também fica no lead (a "atual", que a ficha mostra e
  // deixa mudar). Best-effort: a reunião já está gravada com a foto.
  if (temperaturaSdr) {
    const { error: tErr } = await supabase
      .from("qs_leads")
      .update({
        temperatura_sdr: temperaturaSdr,
        temperatura_sdr_em: new Date().toISOString(),
        temperatura_sdr_por: input.owner_id ?? null,
      })
      .eq("id", input.lead_id);
    if (tErr && !isMissingSchema(tErr)) console.warn("[meetings] temperatura do SDR não foi pro lead:", tErr.message);
  }

  // Pedido fora do horário: o horário está segurado; o resto espera o gestor.
  if (status === "aguardando_aprovacao") return { ok: true, meeting, pendente: true };

  await efeitosDoAgendamento(meeting, { cadenceId: input.cadence_id ?? null, bitrixId: bitrixParaOSync });
  return { ok: true, meeting };
}

/**
 * Tudo que um agendamento DISPARA depois de gravado: atividade de confirmação,
 * cobrança do desfecho, fim da prospecção e o aviso ao Bitrix. Sai do
 * createMeeting (agendamento direto) e do aprovarAgendamento (pedido aprovado
 * pelo gestor) — os dois caminhos fazem a mesma coisa, lendo da própria linha.
 */
async function efeitosDoAgendamento(
  meeting: Meeting,
  extra: { cadenceId: string | null; bitrixId: string | null }
): Promise<void> {
  const status = meeting.status;
  const m = meeting as unknown as Record<string, string | null | undefined>;
  const input = {
    lead_id: meeting.lead_id,
    lead_name: m.lead_name ?? null,
    owner_id: meeting.owner_id,
    closer_id: meeting.closer_id ?? null,
    closer_name: m.meeting_owner ?? null,
    cadence_id: extra.cadenceId,
    title: meeting.title,
  };
  const bitrixParaOSync = extra.bitrixId;
  const temperaturaSdr = normalizeTemperature(meeting.temperatura_sdr ?? null);
  const row = {
    title: meeting.title,
    scheduled_at: meeting.scheduled_at,
    duration_min: meeting.duration_min,
    location: meeting.location,
    meeting_link: meeting.meeting_link,
    notes: meeting.notes,
    scheduled_by: m.scheduled_by ?? null,
    meeting_owner: m.meeting_owner ?? null,
    client_email: m.client_email ?? null,
    booking_date: m.booking_date ?? null,
  };

  // Reunião registrada já com desfecho (retroativa) não gera cobrança de confirmação.
  if (status === "agendada") {
    await ensureConfirmTask({
      meetingId: meeting.id,
      leadId: input.lead_id,
      ownerId: input.owner_id,
      cadenceId: input.cadence_id,
      scheduledAt: meeting.scheduled_at,
      leadName: input.lead_name,
      closerName: input.closer_name,
    });
    // E a cobrança do DEPOIS, que nasce junto: quando a reunião terminar, o
    // closer tem uma atividade esperando por ele pedindo o desfecho.
    await ensureOutcomeTask({
      meetingId: meeting.id,
      leadId: input.lead_id,
      closerId: meeting.closer_id ?? input.closer_id ?? null,
      ownerId: input.owner_id,
      scheduledAt: meeting.scheduled_at,
      endsAt: meeting.ends_at,
      durationMin: meeting.duration_min,
      leadName: input.lead_name,
    });
  }

  // Reunião marcada encerra a prospecção — em QUALQUER caminho de agendamento,
  // não só no card de Ganho. Retroativa (já realizada/no-show) não entra: ali a
  // reunião é história, e o lead pode ter qualquer desfecho.
  if (status === "agendada") {
    await encerrarProspeccao(input.lead_id, "Reunião agendada — cadência de prospecção encerrada");
  }

  // O PRODUTO da reunião vai direto pro campo do card ("Produto (Descritivo da
  // Reunião)"), sem passar pelo n8n: é o que o especialista lê pra saber do que
  // se trata antes de entrar. Só quando o SDR escreveu algo — título automático
  // ("Reunião — Fulano") não descreve produto nenhum e sujaria o campo.
  const produto = input.title?.trim();
  // "Reunião — Fulano" é o título que o sistema monta sozinho quando ninguém
  // escreveu nada: não descreve produto nenhum e só sujaria o campo do Bitrix.
  const ehTituloAutomatico = !produto || /^reuni[ãa]o\s*[—–-]/i.test(produto);
  // Sem `&& input.lead_bitrix_id`: o servidor resolve o bitrix_id a partir do
  // lead_id e ignora o do cliente. Exigir o campo aqui era a MESMA armadilha já
  // corrigida dentro do notifyBitrix — a Agenda do Dia carrega reuniões sem o
  // embed do lead, então o "Produto (Descritivo da Reunião)" nunca chegava no
  // card quando o agendamento saía por ali.
  if (produto && !ehTituloAutomatico) {
    notifyBitrix("reuniao-campos", {
      lead_id: input.lead_id,
      bitrix_id: bitrixParaOSync,
      desfecho: "produto",
      produto,
    });
  }

  notifyBitrix("reuniao", {
    lead_id: input.lead_id,
    // O servidor grava o resultado de volta NESTA reunião (bitrix_synced / bitrix_error).
    // Sem o id ele teria que adivinhar a linha por lead + horário.
    meeting_id: meeting.id,
    bitrix_id: bitrixParaOSync,
    full_name: input.lead_name ?? null,
    title: row.title,
    scheduled_at: row.scheduled_at,
    duration_min: row.duration_min,
    location: row.location,
    meeting_link: row.meeting_link,
    notes: row.notes,
    scheduled_by: row.scheduled_by,
    meeting_owner: row.meeting_owner,
    client_email: row.client_email,
    booking_date: row.booking_date,
    // Campo "Temperatura SDR" do card (lista Quente/Morno/Frio). Opcional no
    // servidor: enquanto o alias não estiver cadastrado, só não é gravado.
    temperatura_sdr: temperaturaSdr ? chipDaTemperatura(temperaturaSdr).label : null,
  });
}

// ── APROVAÇÃO DO GESTOR (0493, 04/12/2026) ──────────────────────────────────
// Pedido = reunião 'aguardando_aprovacao' (fora da janela comercial ou fim de
// semana, marcada por SDR). O banco só deixa o gestor tirar desse status.

/** Pedidos esperando o gestor, do mais próximo pro mais longe. */
export async function fetchAguardandoAprovacao(): Promise<Meeting[]> {
  const { data, error } = await supabase
    .from("qs_meetings")
    .select("*, lead:qs_leads(id, full_name, phone, email, bitrix_id, cadence_id)")
    .eq("status", "aguardando_aprovacao")
    .order("scheduled_at", { ascending: true });
  if (error) {
    if (!isMissingSchema(error)) console.warn("[meetings] pedidos de aprovação:", error.message);
    return [];
  }
  return (data ?? []) as Meeting[];
}

/**
 * Gestor aprovou: a reunião vira 'agendada' e roda tudo que um agendamento
 * normal roda — atividade de confirmação e de desfecho, fim da prospecção,
 * Bitrix, sala do Meet e o lead passando pro especialista (por último: é o que
 * tira o lead do SDR). O cartão do closer nasce pelo gatilho do banco.
 */
export async function aprovarAgendamento(meeting: Meeting, gestorId: string | null): Promise<MeetingResult> {
  const { data, error } = await supabase
    .from("qs_meetings")
    .update({ status: "agendada", aprovacao: "aprovada", aprovacao_por: gestorId, aprovacao_em: new Date().toISOString() })
    .eq("id", meeting.id)
    .eq("status", "aguardando_aprovacao")
    .select()
    .maybeSingle();
  if (error) {
    if (isConflict(error)) return { ok: false, conflict: true, error: "O especialista já tem reunião nesse horário." };
    return { ok: false, error: "Não foi possível aprovar: " + error.message };
  }
  if (!data) return { ok: false, error: "Este pedido já foi respondido (ou você não é gestor do comercial)." };
  const aprovada = data as Meeting;
  const m = aprovada as unknown as Record<string, string | null | undefined>;

  const idBitrix = await bitrixIdDoLead(aprovada.lead_id);
  await efeitosDoAgendamento(aprovada, {
    cadenceId: meeting.lead?.cadence_id ?? null,
    bitrixId: idBitrix === "__nao_verificado__" ? meeting.lead?.bitrix_id ?? null : idBitrix,
  });
  const sala = await gerarSalaMeet(aprovada);
  if (sala.link) {
    avisarBitrixDaSala(aprovada, {
      bitrix_id: meeting.lead?.bitrix_id,
      lead_name: m.lead_name ?? meeting.lead?.full_name ?? null,
      link: sala.link,
    });
  }
  if (sala.aviso) notifyError(sala.aviso);
  await transferirLeadProCloser(aprovada.lead_id, aprovada.closer_id, m.meeting_owner ?? null);
  return { ok: true, meeting: sala.link ? { ...aprovada, meeting_link: sala.link } : aprovada };
}

/** Gestor recusou: libera o horário e o SDR recebe o aviso (gatilho 0493) pra remarcar. */
export async function recusarAgendamento(meeting: Meeting, gestorId: string | null, motivo: string): Promise<MeetingResult> {
  const texto = motivo.trim();
  if (texto.length < 3) return { ok: false, error: "Escreva o motivo da recusa — o SDR precisa saber o que fazer." };
  const { data, error } = await supabase
    .from("qs_meetings")
    .update({
      status: "cancelada",
      aprovacao: "recusada",
      aprovacao_recusa: texto,
      aprovacao_por: gestorId,
      aprovacao_em: new Date().toISOString(),
    })
    .eq("id", meeting.id)
    .eq("status", "aguardando_aprovacao")
    .select()
    .maybeSingle();
  if (error) return { ok: false, error: "Não foi possível recusar: " + error.message };
  if (!data) return { ok: false, error: "Este pedido já foi respondido." };
  return { ok: true, meeting: data as Meeting };
}

/**
 * Avisa o Bitrix DE NOVO, agora com o link da sala.
 *
 * Por que existe: a reunião é gravada antes de a sala do Meet ser criada — é
 * essa ordem que garante que o horário fica reservado mesmo se o Google falhar.
 * O efeito colateral é que o primeiro aviso ao Bitrix sai com o link vazio.
 *
 * O envio (api/_bitrixSaida.js) é um `crm.deal.update` com os mesmos campos, então
 * repetir é inofensivo: o segundo disparo apenas preenche o que faltava.
 */
export function avisarBitrixDaSala(
  meeting: Meeting,
  extras: { bitrix_id?: string | null; lead_name?: string | null; link: string }
): void {
  if (!extras.bitrix_id || !extras.link) return;
  notifyBitrix("reuniao", {
    lead_id: meeting.lead_id,
    meeting_id: meeting.id,
    bitrix_id: extras.bitrix_id,
    full_name: extras.lead_name ?? meeting.lead_name ?? null,
    title: meeting.title,
    scheduled_at: meeting.scheduled_at,
    duration_min: meeting.duration_min,
    location: "Google Meet",
    meeting_link: extras.link,
    notes: meeting.notes,
    scheduled_by: meeting.scheduled_by,
    meeting_owner: meeting.meeting_owner,
    client_email: meeting.client_email,
    booking_date: meeting.booking_date,
  });
}

// ── A sala do Google Meet ───────────────────────────────────────────────────
// Antes disto, SÓ o fluxo de Ganho criava o evento no Google. Quem agendava por
// Reuniões ou pela Agenda gravava a reunião e ficava sem sala — e descobria na
// hora da reunião. Agora os três caminhos passam por aqui.
//
// Nada nesta função pode derrubar quem chamou: a reunião JÁ está gravada quando
// ela roda. Google fora do ar vira aviso, nunca exceção.

export interface SalaMeetResult {
  /** Link da sala, quando o Google devolveu um. */
  link: string | null;
  /** Frase pronta pra mostrar ao usuário quando algo não saiu como esperado. */
  aviso: string | null;
}

export async function gerarSalaMeet(
  meeting: Meeting,
  opts?: { linkManual?: string | null }
): Promise<SalaMeetResult> {
  // Link colado à mão manda: a reunião pode ser por Zoom, Teams ou pela sala
  // fixa do especialista. Criar um Meet por cima trocaria o link que o SDR
  // escolheu — e o cliente receberia o endereço errado.
  const manual = String(opts?.linkManual ?? "").trim();
  if (manual) return { link: manual, aviso: null };

  // Reunião registrada já com desfecho (lançamento retroativo) não precisa de
  // sala: ela já aconteceu.
  if (meeting.status !== "agendada") {
    return { link: meeting.meeting_link ?? null, aviso: null };
  }

  const r = await criarEvento({ meetingId: meeting.id });

  if (!r.ok) {
    const motivo = r.desligado ? "a agenda do Google está desligada" : (r.aviso ?? "motivo desconhecido");
    // Rede de segurança: quando a falha acontece no NAVEGADOR (sessão, rede), a
    // rota nem chega a ser chamada, e sem isto a reunião ficaria sem explicação
    // nenhuma no banco — "não funcionou" em vez de "não funcionou por isto".
    void supabase
      .from("qs_meetings")
      .update({ calendar_error: `[app] ${motivo}`.slice(0, 300) })
      .eq("id", meeting.id);
    return {
      link: null,
      aviso: `A reunião foi agendada, mas ficou SEM link do Meet (${motivo}) — mande o link na mão.`,
    };
  }

  if (r.semMeet) {
    return {
      link: r.meetLink ?? null,
      aviso: "O evento foi criado no Google, mas sem sala do Meet — mande o link na mão.",
    };
  }

  if (r.convidadosDescartados?.length) {
    // E-mail malformado faria o Google recusar o evento inteiro, então o n8n
    // descarta e segue. Quem agendou precisa saber quem NÃO foi convidado —
    // senão o cliente simplesmente não recebe e ninguém percebe.
    return {
      link: r.meetLink ?? null,
      aviso: `Sala criada, mas este e-mail é inválido e não foi convidado: ${r.convidadosDescartados.join(", ")}.`,
    };
  }

  return { link: r.meetLink ?? null, aviso: null };
}

/**
 * Guarda no lead o e-mail digitado no agendamento.
 *
 * É o que faz o campo vir preenchido sozinho da próxima vez: o e-mail do
 * cliente quase nunca está no cadastro (o Bitrix manda telefone, raramente
 * e-mail), e sem ele o Google não tem pra quem mandar o convite.
 */
export async function salvarEmailDoLead(leadId: string, email: string | null | undefined): Promise<boolean> {
  const limpo = String(email ?? "").trim();
  if (!limpo) return false;
  const { error } = await supabase.from("qs_leads").update({ email: limpo }).eq("id", leadId);
  if (error) {
    console.warn("[meetings] e-mail do lead não atualizado:", error.message);
    return false;
  }
  return true;
}

// ── Remarcar ────────────────────────────────────────────────────────────────

export interface RescheduleInput {
  meeting: Meeting;
  scheduled_at: Date;
  duration_min?: number;
  closer_id?: string | null;
  closer_name?: string | null;
  /** Quem está remarcando — vai no rastro gravado em `notes`. */
  by?: string | null;
  lead_bitrix_id?: string | null;
}

export async function rescheduleMeeting(input: RescheduleInput): Promise<MeetingResult> {
  const { meeting } = input;
  const antes = meeting.scheduled_at;

  // Rastro no próprio campo de anotações (mesmo padrão que a MeetingsPage já
  // usava): a remarcação fica visível pra quem abrir a reunião depois.
  const hoje = formatDateTime(new Date()).split(" ")[0];
  const audit = `↻ Remarcada de ${formatDateTime(antes)} para ${formatDateTime(input.scheduled_at)} (por ${input.by ?? "alguém"} em ${hoje})`;
  const notes = meeting.notes ? `${audit}\n${meeting.notes}` : audit;

  const patch: Record<string, unknown> = {
    scheduled_at: input.scheduled_at.toISOString(),
    notes,
    status: "agendada",
    updated_at: new Date().toISOString(),
  };
  if (input.duration_min != null) patch.duration_min = input.duration_min;
  if (input.closer_id !== undefined) {
    patch.closer_id = input.closer_id;
    patch.meeting_owner = input.closer_name ?? null;
  }

  let { data, error } = await supabase.from("qs_meetings").update(patch).eq("id", meeting.id).select().single();

  if (error && isMissingSchema(error)) {
    console.warn("[meetings] 0027 ainda não aplicada; remarcando sem closer_id:", error.message);
    const { closer_id: _closer, ...legacy } = patch;
    ({ data, error } = await supabase.from("qs_meetings").update(legacy).eq("id", meeting.id).select().single());
  }

  if (error) {
    if (isConflict(error)) {
      return { ok: false, conflict: true, error: "O closer já tem reunião nesse horário. Escolha outro." };
    }
    return { ok: false, error: `Não foi possível remarcar: ${error.message}` };
  }
  if (!data) return { ok: false, error: "Você não tem permissão para remarcar esta reunião." };

  const updated = data as Meeting;

  await ensureConfirmTask({
    meetingId: updated.id,
    leadId: updated.lead_id,
    ownerId: updated.owner_id,
    scheduledAt: updated.scheduled_at,
    leadName: updated.lead_name ?? meeting.lead_name,
    closerName: input.closer_name ?? meeting.closer?.name,
  });

  notifyBitrix("nota", {
    lead_id: updated.lead_id,
    bitrix_id: input.lead_bitrix_id ?? meeting.lead?.bitrix_id,
    body: `Reunião remarcada de ${formatDateTime(antes)} para ${formatDateTime(updated.scheduled_at)} no QS.`,
  });

  // Mesmos campos do reagendamento novo — este é o caminho antigo (sem a 0033).
  notifyBitrix("reuniao-campos", {
    lead_id: updated.lead_id,
    bitrix_id: input.lead_bitrix_id ?? meeting.lead?.bitrix_id,
    desfecho: "remarcada",
    nova_data: String(updated.scheduled_at).slice(0, 10),
    nova_data_hora: new Date(updated.scheduled_at).toISOString(),
  });

  return { ok: true, meeting: updated };
}

// ── Desfecho ────────────────────────────────────────────────────────────────

const STATUS_PHRASE: Partial<Record<MeetingStatus, string>> = {
  confirmada: "foi CONFIRMADA pelo cliente",
  realizada: "foi REALIZADA",
  no_show: "teve NO-SHOW (cliente não compareceu)",
  reagendada: "foi REAGENDADA",
  cancelada: "foi CANCELADA",
  desistencia: "foi encerrada por DESISTÊNCIA do cliente",
};

/** Status que só existem depois da migration 0028 (o CHECK antigo os recusa). */
const STATUS_0028: MeetingStatus[] = ["confirmada", "reagendada"];

/** Idem, para a 0079 — o CHECK anterior a ela não conhece "desistencia". */
const STATUS_0079: MeetingStatus[] = ["desistencia"];

/** Erro 23514 = CHECK do banco recusou o valor (status/sal que a 0028 ainda não liberou). */
function isCheckViolation(error: { code?: string; message?: string } | null): boolean {
  return error?.code === "23514" || /violates check constraint/i.test(error?.message ?? "");
}

/** O que o closer informa ao fechar a reunião (vai pro card do Bitrix). */
/**
 * Tudo que o desfecho carrega: os dados da venda MAIS o SAL, que desde 19/08 é
 * perguntado no mesmo momento (ver SalEscolhido). Anda junto entre a tela e o
 * serviço pra não existir um caminho que grave o desfecho e esqueça o SAL.
 */
export interface DesfechoCompleto extends DadosDaVenda {
  sal?: { valor: MeetingSal; motivo: string | null } | null;
}

export interface DadosDaVenda {
  /** Valor do negócio — vira o "Total" do card. */
  valor?: number | null;
  /** Id da opção de "Tipo de venda" no Bitrix (ex.: "69" = Expedições). */
  tipoVenda?: string | null;
  /**
   * Obrigatório na DESISTÊNCIA (22/09): vai pro campo "motivo da desistência"
   * do card, que o Bitrix exige na coluna Cancelamento/Desistência.
   */
  motivoDesistencia?: string | null;
}

/**
 * O SAL escolhido no MESMO momento do desfecho (Bruno, 19/08).
 *
 * Antes o SAL era uma ação solta, num segundo clique, depois de fechar a
 * reunião — e por isso ficava em branco na maioria das vezes. Agora ele é mais
 * um campo do desfecho: sai junto ou não sai.
 */
export interface SalEscolhido {
  valor: MeetingSal;
  /** Obrigatório quando "recusado" (o banco recusa sem ele desde a 0032). */
  motivo?: string | null;
  /** Quem decidiu — vai pra `sal_by`. */
  by?: string | null;
}

/**
 * O lead não foi aceito pelo especialista: vira perdido na hora.
 *
 * Regra do Bruno (19/08): "quando colocar que não é SAL, deve ir direto
 * perdido". Sem isso o lead recusado ficava vivo na fila do SDR, que seguia
 * fazendo follow-up de alguém que o closer já descartou.
 *
 * Mesmos três passos do "Perdido" da fila, pra não existir um perdido de
 * segunda classe: grava MEDINDO (sob RLS a recusa volta 0 linhas sem erro),
 * avisa o Bitrix e encerra as atividades que sobraram.
 */
async function marcarLeadPerdidoPorSal(meeting: Meeting, motivo: string | null): Promise<void> {
  return marcarLeadPerdido(meeting, {
    motivoTarefa: `Lead recusado no SAL${motivo ? ` — ${motivo}` : ""}`,
    motivoPerda: "Não é SAL",
    avisoFalha: "O SAL foi gravado, mas o lead NÃO foi marcado como perdido — marque pelo perfil dele.",
  });
}

/**
 * O mesmo caminho, com o motivo de quem chamou.
 *
 * Nasceu genérico em 09/09 porque a DESISTÊNCIA precisa exatamente disto — lead
 * pra perdido, Bitrix avisado, atividades encerradas — e duplicar os três passos
 * é como o QS já criou "perdido de segunda classe" antes: um caminho encerrava
 * as tarefas, o outro esquecia, e o lead morto continuava cobrando follow-up.
 */
async function marcarLeadPerdido(
  meeting: Meeting,
  /**
   * `semBitrix`: a desistência leva o card pra coluna própria pelo envio do
   * desfecho — o "perdido" aqui só comentaria "a coluna não foi alterada",
   * contradizendo o que o card acabou de fazer.
   */
  opts: { motivoTarefa: string; avisoFalha: string; semBitrix?: boolean; motivoPerda: string }
): Promise<void> {
  // PELA REUNIÃO, NÃO PELO LEAD (0093, 25/09). O lead já é do closer; quando
  // quem lança é o SDR que agendou, o UPDATE direto voltava 0 linhas pela RLS
  // e o lead ficava "ganho" — 8 desistências e 6 "não é SAL" assim. A RPC
  // confere a permissão da reunião, grava o motivo e encerra as atividades de
  // qualquer dono.
  const rpc = await supabase.rpc("qs_perder_lead_da_reuniao", {
    p_meeting: meeting.id,
    p_motivo_perda: opts.motivoPerda,
    p_motivo_tarefa: opts.motivoTarefa,
  });
  const semRpc = rpc.error && (rpc.error.code === "PGRST202" || rpc.error.code === "42883");
  if (!semRpc) {
    if (rpc.error) { notifyError(opts.avisoFalha); return; }
    if (!opts.semBitrix) {
      notifyBitrix("perdido", {
        lead_id: meeting.lead_id,
        bitrix_id: meeting.lead?.bitrix_id,
        full_name: meeting.lead?.full_name ?? meeting.lead_name ?? undefined,
      });
    }
    return;
  }

  // Caminho antigo, só enquanto a 0093 não estiver no banco.
  const { data, error } = await supabase
    .from("qs_leads")
    .update({ status: "perdido" })
    .eq("id", meeting.lead_id)
    .select("id");

  if (error || !data || data.length === 0) {
    notifyError(opts.avisoFalha);
    return;
  }

  if (!opts.semBitrix) {
    notifyBitrix("perdido", {
      lead_id: meeting.lead_id,
      bitrix_id: meeting.lead?.bitrix_id,
      full_name: meeting.lead?.full_name ?? meeting.lead_name ?? undefined,
    });
  }

  // As atividades pendentes precisam sair da fila junto: lead perdido que segue
  // cobrando follow-up é a reclamação mais antiga do time.
  const { error: errTarefas } = await supabase
    .from("qs_tasks")
    .update({ status: "ignorada", skip_reason: opts.motivoTarefa })
    .eq("lead_id", meeting.lead_id)
    .eq("status", "pendente");
  if (errTarefas) {
    notifyError("O lead foi perdido, mas as atividades dele podem reaparecer na fila.");
  }
}

export async function setMeetingStatus(
  meeting: Meeting,
  status: MeetingStatus,
  leadBitrixId?: string | null,
  venda?: DadosDaVenda,
  sal?: SalEscolhido | null
): Promise<MeetingResult> {
  // Todo desfecho passa por aqui — é daqui que a agenda trancada do closer
  // (bloqueioDesfecho.ts) fica sabendo que pode destravar, seja qual for a tela.
  const r = await gravarStatusDaReuniao(meeting, status, leadBitrixId, venda, sal);
  recarregarBloqueio();
  return r;
}

/**
 * O DESFECHO DA OPORTUNIDADE FUTURA (Bruno, 29/09/2026).
 *
 * O closer registrava "oportunidade futura" e a reunião ficava "agendada": sem
 * desfecho, ela seguia trancando a agenda dele no dia seguinte
 * (bloqueioDesfecho.ts). Agora registrar a oportunidade fecha a reunião —
 * esta função diz COM QUAL status (null = já tem desfecho, não mexe):
 *   • já começou → REALIZADA (a conversa aconteceu; o cliente só pediu tempo);
 *   • ainda vai acontecer → CANCELADA (libera o horário e o evento do Google).
 * Sem SAL e sem valor: não há venda, e o SAL continua podendo ser marcado depois.
 * Gravar DEPOIS de registrar a oportunidade — o card já está em "Oportunidade
 * futura", e o bitrix-sync não puxa card dessa coluna pra trás.
 */
export function desfechoDaOportunidadeFutura(meeting: Pick<Meeting, "status" | "scheduled_at">): MeetingStatus | null {
  if (meeting.status !== "agendada" && meeting.status !== "confirmada") return null;
  return new Date(meeting.scheduled_at).getTime() <= Date.now() ? "realizada" : "cancelada";
}

async function gravarStatusDaReuniao(
  meeting: Meeting,
  status: MeetingStatus,
  leadBitrixId?: string | null,
  venda?: DadosDaVenda,
  sal?: SalEscolhido | null
): Promise<MeetingResult> {
  // `realizada_em` carimba QUANDO a reunião de fato aconteceu. Existe desde a
  // 0032 e nunca era preenchido por ninguém — é ele que ancora o SAL no mês da
  // REUNIÃO, e não no mês em que alguém lembrou de registrar. Sem isso, um
  // desfecho lançado com duas semanas de atraso contaminava o mês errado.
  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
  if (status === "realizada" && !meeting.realizada_em) {
    patch.realizada_em = meeting.scheduled_at;
  }

  // O DESFECHO FICA GRAVADO AQUI (0079). Antes, valor e tipo da venda só
  // trafegavam: iam pro Bitrix e nunca paravam no QS. Quando o envio falhava —
  // e em agosto falhou por dias — o número que o closer digitou morria na tela,
  // sem ninguém pra reenviar. Só grava o que veio preenchido: campo em branco
  // não pode APAGAR o que já está no card.
  const colunasNovas: string[] = [];
  if (venda?.valor != null) { patch.venda_valor = venda.valor; colunasNovas.push("venda_valor"); }
  if (venda?.tipoVenda) { patch.venda_tipo = venda.tipoVenda; colunasNovas.push("venda_tipo"); }

  // Desistência sem motivo não sai (22/09): o card do Bitrix exige o motivo na
  // coluna Cancelamento/Desistência, e é o único lugar onde ele fica escrito.
  const motivoDesistencia = String(venda?.motivoDesistencia ?? "").trim();
  if (status === "desistencia") {
    if (!motivoDesistencia) {
      return { ok: false, error: "Informe o motivo da desistência — ele vai pro card do Bitrix." };
    }
    patch.desistencia_motivo = motivoDesistencia;
    colunasNovas.push("desistencia_motivo");
  }

  // Desfecho novo = envio novo: o carimbo do envio anterior (de outro desfecho)
  // não pode continuar dizendo "chegou".
  if (temDesfecho({ status })) {
    patch.desfecho_enviado_em = null;
    patch.desfecho_erro = null;
    colunasNovas.push("desfecho_enviado_em", "desfecho_erro");
  }

  let { data, error } = await supabase
    .from("qs_meetings")
    .update(patch)
    .eq("id", meeting.id)
    .select()
    .single();

  // Banco sem a 0079/0085: grava o desfecho do mesmo jeito, sem as colunas
  // novas. O closer não pode perder o registro da reunião porque falta uma
  // migration — o envio pro Bitrix usa os valores da tela, não os do banco.
  if (error && colunasNovas.length > 0 && isMissingSchema(error)) {
    console.warn("[meetings] 0079/0085 ainda não aplicada; gravando sem as colunas novas:", error.message);
    for (const c of colunasNovas) delete patch[c];
    ({ data, error } = await supabase
      .from("qs_meetings").update(patch).eq("id", meeting.id).select().single());
  }

  if (error) {
    if (isCheckViolation(error) && STATUS_0028.includes(status)) {
      return {
        ok: false,
        error: `O banco ainda não aceita o status "${status}". Cole a migration 0030 no Supabase (supabase/migrations/0030_reuniao_confirmada_reagendada_sal.sql).`,
      };
    }
    if (isCheckViolation(error) && STATUS_0079.includes(status)) {
      return {
        ok: false,
        error: 'O banco ainda não aceita o desfecho "Desistência". Cole a migration 0079 no Supabase (supabase/migrations/0079_desistencia_e_desfecho_reenviavel.sql).',
      };
    }
    return { ok: false, error: `Não foi possível atualizar a reunião: ${error.message}` };
  }
  if (!data) return { ok: false, error: "Você não tem permissão para alterar esta reunião." };

  // "Confirmada" ainda vai acontecer: a atividade de confirmação já cumpriu o
  // papel dela (o SDR confirmou), então também encerra — mas SÓ ela (12/11):
  // a cobrança de desfecho é do depois da reunião e precisa sobreviver.
  if (status !== "agendada") {
    const comoFechou =
      status === "no_show" ? "com no-show"
      : status === "desistencia" ? "encerrada por desistência do cliente"
      : status;
    await closeConfirmTask(meeting.id, `Reunião ${comoFechou}`, { soConfirmacao: status === "confirmada" });
  }

  // Status que NÃO são desfecho (confirmada, cancelada…) seguem como sempre:
  // uma nota na timeline. O desfecho tem envio próprio, lá embaixo.
  const phrase = STATUS_PHRASE[status];
  if (phrase && !temDesfecho({ status })) {
    notifyBitrix("nota", {
      lead_id: meeting.lead_id,
      bitrix_id: leadBitrixId ?? meeting.lead?.bitrix_id,
      body: `Reunião de ${formatDateTime(meeting.scheduled_at)}${meeting.title ? ` (${meeting.title})` : ""} ${phrase} no QS.`,
    });
  }

  let final = data as Meeting;

  // ── SAL, no mesmo movimento do desfecho ──────────────────────────────────
  // Retomada NÃO pede SAL: a qualificação do lead se decide na primeira call, e
  // um "não é SAL" marcado na 2ª call de um pacote mandaria pra perdido um
  // cliente que está em negociação (decisão do Bruno, 19/08).
  const ehRetomada = (meeting.tipo ?? "primeira") === "retomada";
  if (sal && !ehRetomada && (status === "realizada" || status === "no_show")) {
    // semBitrix: o SAL viaja no MESMO envio do desfecho (lá embaixo). Mandar
    // separado era como o card ficava com a data e sem o SAL.
    const rSal = await setMeetingSal(
      final, sal.valor, sal.by ?? null,
      leadBitrixId ?? meeting.lead?.bitrix_id, sal.motivo ?? null, { semBitrix: true }
    );
    // O desfecho JÁ está gravado — falhar aqui não pode virar "não salvou nada",
    // senão o closer repete a ação e a reunião fecha duas vezes.
    if (!rSal.ok) notifyError(rSal.error);
    else {
      final = rSal.meeting ?? final;
      if (sal.valor === "recusado") await marcarLeadPerdidoPorSal(meeting, sal.motivo ?? null);
    }
  }

  // ── DESISTÊNCIA (0079) ───────────────────────────────────────────────────
  // O cliente saiu da negociação. Ela não pede SAL nem valor de venda — não há
  // o que qualificar nem o que vender —, mas leva o lead pra PERDIDO pelo mesmo
  // caminho do SAL recusado: senão o lead que desistiu continua na fila do SDR
  // recebendo follow-up, que é a reclamação mais antiga do time.
  if (status === "desistencia") {
    await marcarLeadPerdido(meeting, {
      motivoTarefa: `Cliente desistiu — ${motivoDesistencia}`,
      motivoPerda: "Desistência",
      avisoFalha: "A desistência foi registrada, mas o lead NÃO foi marcado como perdido — marque pelo perfil dele.",
      semBitrix: true,
    });
  }

  // ── O DESFECHO VAI PRO BITRIX, E FICA ESCRITO SE CHEGOU (22/09) ──────────
  // Antes eram 2-3 disparos soltos (nota, campos, SAL) sem retorno: quando o
  // servidor recusava — 27 desfechos de SDR desde 01/09 —, sobrava um toast que
  // sumia e ninguém sabia. Agora é UM envio, o mesmo do botão "Reenviar", que
  // carimba a reunião com `desfecho_enviado_em` ou `desfecho_erro`. Não trava a
  // tela: o closer segue, e a falha aparece na reunião e na lista de pendentes.
  if (temDesfecho({ status })) {
    const paraEnviar: Meeting = {
      ...final,
      // O banco pode não ter as colunas novas ainda: os valores da tela valem.
      venda_valor: final.venda_valor ?? venda?.valor ?? null,
      venda_tipo: final.venda_tipo ?? venda?.tipoVenda ?? null,
      desistencia_motivo: final.desistencia_motivo ?? (motivoDesistencia || null),
    };
    void enviarDesfecho(paraEnviar).then((r) => {
      if (!r.ok) {
        notifyError(`O desfecho foi salvo no QS, mas NÃO chegou no Bitrix: ${r.error ?? "motivo desconhecido"} Abra a reunião e use "Reenviar pro Bitrix".`);
      }
    });
  }

  // Reunião que não vai mais acontecer não pode continuar ocupando a agenda do
  // Google: o closer veria um compromisso fantasma e o cliente receberia o
  // lembrete de uma reunião cancelada. Fire-and-forget de propósito — o desfecho
  // no QS já está gravado, e o job de auditoria recolhe o que falhar aqui.
  if ((status === "cancelada" || status === "no_show" || status === "desistencia") && meeting.calendar_event_id) {
    void cancelarEvento({ meetingId: meeting.id, eventId: meeting.calendar_event_id });
  }

  return { ok: true, meeting: final };
}

// ── Reenviar o desfecho pro Bitrix ──────────────────────────────────────────

/** Desfechos que têm o que reenviar. Reunião ainda aberta não tem desfecho. */
export function temDesfecho(m: Pick<Meeting, "status">): boolean {
  return m.status === "realizada" || m.status === "no_show" || m.status === "desistencia";
}

/**
 * MANDA (de novo) O DESFECHO DESTA REUNIÃO PRO BITRIX — a pedido do closer.
 *
 * Por que um botão, se o desfecho já vai sozinho no momento em que é lançado:
 * porque o envio automático é fire-and-forget e o Bitrix cai. Quando caía, o
 * closer via um toast de erro e acabava ali — não existia segunda tentativa a
 * não ser reabrir a reunião e fechá-la outra vez, o que grava o desfecho duas
 * vezes. Aqui ele reenvia sem tocar no que já está registrado.
 *
 * Repete os MESMOS dois eventos do lançamento (a nota na timeline e os campos
 * do negócio), com os mesmos valores — inclusive valor e tipo da venda, que
 * desde a 0079 ficam gravados na própria reunião. Reenviar é inofensivo: o n8n
 * atualiza o card pelo `bitrix_id`, não empilha.
 */
export async function reenviarDesfechoAoBitrix(meeting: Meeting): Promise<MeetingResult> {
  if (!temDesfecho(meeting)) {
    return { ok: false, error: "Esta reunião ainda não tem desfecho registrado." };
  }
  return enviarDesfecho(meeting);
}

/**
 * O ENVIO DO DESFECHO — um só, usado no lançamento e no botão (22/09).
 *
 * Nota na timeline (com SAL e motivo escritos) + campos do negócio. Os campos:
 *   realizada/no-show → data, "Reunião realizada?", SAL, valor, tipo e etapa;
 *   desistência       → motivo + Perdidos (ou Cancelamento/Desistência se já comprou).
 * O servidor NUNCA puxa o card pra trás (ETAPAS_DA_REUNIAO em bitrix-sync.js):
 * se ele já passou da reunião, grava os fatos e comenta que a etapa ficou.
 *
 * E carimba a reunião: `desfecho_enviado_em` quando os dois chegaram,
 * `desfecho_erro` quando não. É esse carimbo que permite listar o que falta.
 */
async function enviarDesfecho(meeting: Meeting): Promise<MeetingResult> {
  if (!meeting.lead_id) {
    return { ok: false, error: "Esta reunião não está ligada a nenhum lead." };
  }
  const bitrixId = meeting.lead?.bitrix_id;
  const ehRetomada = (meeting.tipo ?? "primeira") === "retomada";
  const sal = !ehRetomada && (meeting.status === "realizada" || meeting.status === "no_show") ? meeting.sal ?? null : null;
  const motivo = meeting.status === "desistencia"
    ? (meeting.desistencia_motivo?.trim() || "não informado (desistência registrada no QS antes de 22/09)")
    : null;

  const falhou = async (erro: string): Promise<MeetingResult> => {
    await registrarEnvioDoDesfecho(meeting.id, erro);
    return { ok: false, error: erro };
  };

  const nota = await enviarAoBitrix("nota", {
    lead_id: meeting.lead_id,
    bitrix_id: bitrixId,
    body:
      `Reunião de ${formatDateTime(meeting.scheduled_at)}${meeting.title ? ` (${meeting.title})` : ""} ` +
      `${STATUS_PHRASE[meeting.status] ?? `está como ${meeting.status}`} no QS.` +
      (sal ? ` SAL: ${sal === "aceito" ? "ACEITO" : "RECUSADO"}${sal === "recusado" && meeting.sal_motivo ? ` (${meeting.sal_motivo})` : ""}.` : "") +
      (motivo ? ` Motivo: ${motivo}.` : ""),
  });
  // Integração desligada não é falha do desfecho: não carimba nada.
  if (nota.desligado) {
    return { ok: false, error: "A integração com o Bitrix está desligada no servidor." };
  }
  if (nota.semCard) {
    return falhou("Este lead não tem negócio no Bitrix — vincule ou crie o negócio pelo perfil do lead e reenvie.");
  }
  if (!nota.ok) return falhou(nota.error ?? "O Bitrix não aceitou o envio.");

  const campos = await enviarAoBitrix("reuniao-campos", {
    lead_id: meeting.lead_id,
    bitrix_id: bitrixId,
    desfecho: meeting.status,
    data: String(meeting.realizada_em ?? meeting.scheduled_at).slice(0, 10),
    valor: meeting.venda_valor ?? undefined,
    tipo_venda: meeting.venda_tipo || undefined,
    // 02/12: expedição realizada → "Em Negociação"; o resto → "Em cotação" (api/_etapaRealizada.js, 0448).
    // 0450: o tipo do desfecho manda (mesma regra de api/_etapaRealizada.js).
    expedicao: meeting.venda_tipo ? meeting.venda_tipo === "69" : meeting.produto === "expedicao" || !!meeting.expedicao_id,
    sal: sal ?? undefined,
    motivo: motivo ?? undefined,
  });
  if (!campos.ok) {
    return falhou(`A nota chegou, mas os campos do card não: ${campos.error ?? "o Bitrix recusou"}.`);
  }

  const atualizada = await registrarEnvioDoDesfecho(meeting.id, null);
  return { ok: true, meeting: atualizada ? { ...meeting, ...atualizada } : meeting };
}

/**
 * Carimba o resultado do envio na reunião. Best-effort: o envio já aconteceu
 * (ou não), e falhar aqui não pode mudar o que se diz pro closer.
 */
async function registrarEnvioDoDesfecho(meetingId: string, erro: string | null): Promise<Meeting | null> {
  const patch: Record<string, unknown> = erro
    ? { desfecho_erro: erro.slice(0, 300) }
    : { desfecho_enviado_em: new Date().toISOString(), desfecho_erro: null };
  let { data, error } = await supabase
    .from("qs_meetings").update(patch).eq("id", meetingId).select().maybeSingle();
  // Banco sem a 0085 (sem desfecho_erro): o sucesso ainda carimba o enviado_em.
  if (error && isMissingSchema(error) && !erro) {
    ({ data, error } = await supabase
      .from("qs_meetings").update({ desfecho_enviado_em: patch.desfecho_enviado_em })
      .eq("id", meetingId).select().maybeSingle());
  }
  if (error) console.warn("[meetings] não deu pra carimbar o envio do desfecho:", error.message);
  return (data as Meeting | null) ?? null;
}

/**
 * Desfechos que NÃO chegaram no Bitrix (falharam ou nunca foram enviados),
 * desde `desde`. É a lista que o gestor usa pra reenviar em lote.
 */
export async function desfechosNaoEnviados(desde: string): Promise<Meeting[]> {
  const { data, error } = await supabase
    .from("qs_meetings")
    .select("*, lead:qs_leads(id, full_name, bitrix_id)")
    .in("status", ["realizada", "no_show", "desistencia"])
    .is("desfecho_enviado_em", null)
    .gte("scheduled_at", desde)
    .order("scheduled_at", { ascending: true })
    .limit(500);
  if (error) {
    console.warn("[meetings] lista de desfechos não enviados:", error.message);
    return [];
  }
  return (data ?? []) as Meeting[];
}

// ── Reagendar ───────────────────────────────────────────────────────────────

/**
 * Reagenda pelo modelo do briefing: a reunião antiga vira `reagendada` e nasce
 * uma NOVA com `reagendado_de` apontando pra ela. É isso que separa
 * reagendamento (avisou antes) de no-show (sumiu) — e que permite contar quantas
 * vezes o mesmo lead remarcou.
 *
 * Os dois passos rodam numa transação só, dentro da função `qs_reagendar_reuniao`
 * (migration 0033): a linha antiga ocupa o próprio horário, então liberar e
 * inserir precisa valer junto — senão um conflito no meio deixaria a reunião sem
 * substituta.
 *
 * O evento do Google é MOVIDO, não recriado: o cliente que já tem o link
 * continua com o link certo e o Google reenvia o convite sozinho.
 */
export async function reagendarReuniao(input: {
  meeting: Meeting;
  scheduledAt: Date;
  durationMin?: number | null;
  closerId?: string | null;
  closerNome?: string | null;
  por?: string | null;
}): Promise<MeetingResult> {
  const { meeting } = input;
  // Reunião com desfecho não se reagenda (22/09; o banco também barra, 0085):
  // a linha antiga virava 'reagendada' e o desfecho — SAL, valor — sumia dos
  // números. 3 casos em setembro, entre eles uma reunião com R$ 44 mil lançados.
  if (temDesfecho(meeting)) {
    return {
      ok: false,
      error: "Esta reunião já tem desfecho — pra falar de novo com o cliente, marque uma reunião nova (de retomada).",
    };
  }
  const { data, error } = await supabase.rpc("qs_reagendar_reuniao", {
    p_meeting_id: meeting.id,
    p_scheduled_at: input.scheduledAt.toISOString(),
    p_duration_min: input.durationMin ?? meeting.duration_min ?? 60,
    p_closer_id: input.closerId ?? meeting.closer_id ?? null,
    p_closer_nome: input.closerNome ?? meeting.meeting_owner ?? null,
    p_por: input.por ?? null,
  });

  if (error) {
    if (isConflict(error)) {
      return { ok: false, conflict: true, error: "O especialista já tem reunião nesse horário — nada foi alterado." };
    }
    if (isMissingSchema(error) || /qs_reagendar_reuniao/i.test(error.message ?? "")) {
      // A 0033 ainda não foi colada. Em vez de deixar o SDR sem remarcar, cai no
      // jeito ANTIGO (move a própria linha) — que é exatamente o comportamento
      // de hoje, então nada regride — e avisa o que se perde: sem a migration a
      // remarcação não vira histórico e o número de reagendamentos não existe.
      notifyError("Reagendamento gravado do jeito antigo: cole a migration 0033 pra separar reagendamento de no-show na métrica.");
      return rescheduleMeeting({
        meeting,
        scheduled_at: input.scheduledAt,
        duration_min: input.durationMin ?? undefined,
        closer_id: input.closerId ?? undefined,
        closer_name: input.closerNome ?? undefined,
        by: input.por ?? null,
        lead_bitrix_id: meeting.lead?.bitrix_id,
      });
    }
    return { ok: false, error: `Não foi possível reagendar: ${error.message}` };
  }
  // A função devolve UMA linha; o PostgREST entrega objeto ou array de um.
  const nova = (Array.isArray(data) ? data[0] : data) as Meeting | null;
  if (!nova) return { ok: false, error: "Você não tem permissão para reagendar esta reunião." };

  // Move o evento no Google pro horário novo, agora em nome da linha NOVA.
  if (meeting.calendar_event_id) {
    const r = await reagendarEvento({
      meetingId: nova.id,
      eventId: meeting.calendar_event_id,
      inicio: nova.scheduled_at,
      fim: nova.ends_at ?? undefined,
    });
    if (!r.ok && !r.desligado) {
      notifyError(`Reunião remarcada, mas o convite do Google não mudou de horário (${r.aviso}) — avise o cliente.`);
    }
  }

  // A reunião velha leva as atividades dela junto (25/09). Sem isto, o SDR
  // ficava com "confirmar" e o closer com "desfecho" de uma reunião que já não
  // existe — 31 atividades fantasma assim no dia da auditoria.
  await closeConfirmTask(meeting.id, "Reunião reagendada");

  await ensureConfirmTask({
    meetingId: nova.id,
    leadId: nova.lead_id,
    ownerId: nova.owner_id,
    scheduledAt: nova.scheduled_at,
    leadName: nova.lead_name ?? meeting.lead_name,
  });
  await ensureOutcomeTask({
    meetingId: nova.id,
    leadId: nova.lead_id,
    closerId: nova.closer_id,
    ownerId: nova.owner_id,
    scheduledAt: nova.scheduled_at,
    endsAt: nova.ends_at,
    durationMin: nova.duration_min,
    leadName: nova.lead_name ?? meeting.lead_name,
  });

  notifyBitrix("nota", {
    lead_id: nova.lead_id,
    bitrix_id: meeting.lead?.bitrix_id,
    body: `Reunião REAGENDADA de ${formatDateTime(meeting.scheduled_at)} para ${formatDateTime(nova.scheduled_at)} no QS.`,
  });

  // Campos: "Reagendamento" (date) + "Data e hora do agendamento (Google Meet)".
  notifyBitrix("reuniao-campos", {
    lead_id: nova.lead_id,
    bitrix_id: meeting.lead?.bitrix_id,
    desfecho: "remarcada",
    nova_data: String(nova.scheduled_at).slice(0, 10),
    nova_data_hora: new Date(nova.scheduled_at).toISOString(),
  });

  // Mudou de especialista (arrasto entre colunas / remarcação com troca)?
  // O lead segue a reunião — a conversa vai junto pela RLS.
  if (input.closerId && input.closerId !== meeting.closer_id) {
    await transferirLeadProCloser(nova.lead_id, input.closerId, input.closerNome);
  }

  // O CARD PRECISA SABER QUE A REUNIÃO MUDOU DE HORÁRIO, não só que houve um
  // reagendamento. Faltava este aviso: o `reuniao-campos` acima grava a data do
  // reagendamento, mas quem preenche horário, link do Meet, e-mail do cliente e
  // responsável é o evento `reuniao` — e ele nunca era disparado por aqui. O
  // card ficava mostrando o horário e o link da reunião VELHA, e a linha nova
  // nunca era marcada como sincronizada (14 reuniões "reagendada" só em agosto).
  notifyBitrix("reuniao", {
    lead_id: nova.lead_id,
    meeting_id: nova.id,
    bitrix_id: meeting.lead?.bitrix_id,
    full_name: nova.lead_name ?? meeting.lead_name ?? null,
    title: nova.title,
    scheduled_at: nova.scheduled_at,
    duration_min: nova.duration_min,
    location: nova.location,
    meeting_link: nova.meeting_link,
    notes: nova.notes,
    scheduled_by: nova.scheduled_by,
    meeting_owner: nova.meeting_owner,
    client_email: nova.client_email,
    booking_date: nova.booking_date,
  });

  return { ok: true, meeting: nova };
}

/**
 * Esta reunião entra nos indicadores de reunião? (migration 0054)
 *
 * Retomada não entra. Expedição fecha em uma call; pacote leva 3 ou mais, e
 * contar cada uma como reunião realizada fazia o número do mês inflar sozinho —
 * o closer que vende pacote aparecia com o triplo de reuniões sem ter atendido
 * um cliente a mais.
 *
 * `tipo` ausente = banco ainda sem a 0054 = trata como "primeira", que é o que
 * toda reunião era antes de 19/08.
 */
export function contaNoIndicador(m: { tipo?: string | null }): boolean {
  return (m.tipo ?? "primeira") !== "retomada";
}

/**
 * A coluna `tipo` já existe no banco? (a 0054 foi colada?)
 *
 * O front sobe pela Vercel no push; a migration é colada à mão depois. Nesse
 * intervalo, pedir `tipo` num select derruba a consulta inteira com 42703 — e
 * quem paga é o dashboard, que fica em branco. Então perguntamos uma vez e
 * guardamos: sem a coluna, os contadores seguem como antes (tudo conta), que é
 * exatamente o comportamento anterior a 19/08.
 */
let tipoDisponivel: boolean | null = null;
export async function colunaTipoPronta(): Promise<boolean> {
  if (tipoDisponivel !== null) return tipoDisponivel;
  const { error } = await supabase.from("qs_meetings").select("tipo").limit(1);
  tipoDisponivel = !error;
  if (error) console.warn("[meetings] 0054 ainda não aplicada — retomada não será separada nos indicadores.");
  return tipoDisponivel;
}

// ── SAL (Sales Accepted Lead) ───────────────────────────────────────────────

/**
 * O especialista aceitou ou recusou o lead na reunião. É o dado que fecha o
 * funil: "realizada" sozinha não distingue lead bom de lead ruim.
 *
 * Passar `null` desmarca. Exige a migration 0028 (coluna `sal`) — sem ela a
 * gravação falha com uma mensagem que diz exatamente isso, em vez de um erro
 * de Postgres cru na cara do usuário.
 */
export async function setMeetingSal(
  meeting: Meeting,
  sal: MeetingSal | null,
  by?: string | null,
  leadBitrixId?: string | null,
  /** Obrigatório quando `sal` é "recusado" — o banco recusa sem ele (0032). */
  motivo?: string | null,
  /** `semBitrix`: chamado de dentro do desfecho, que já leva o SAL no envio dele. */
  opts?: { semBitrix?: boolean }
): Promise<MeetingResult> {
  // Barra antes de ir ao banco: a mensagem daqui explica o que fazer, a do
  // Postgres seria "violates check constraint qs_meetings_sal_motivo_check".
  if (sal === "recusado" && !String(motivo ?? "").trim()) {
    return { ok: false, error: "Escolha o motivo da recusa — sem motivo, o número de leads recusados não serve pra nada." };
  }

  const { data, error } = await supabase
    .from("qs_meetings")
    .update({
      sal,
      sal_motivo: sal === "recusado" ? String(motivo).trim() : null,
      sal_at: sal ? new Date().toISOString() : null,
      sal_by: sal ? (by ?? null) : null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", meeting.id)
    .select()
    .single();

  if (error) {
    if (isMissingSchema(error) || isCheckViolation(error) || /column .*sal/i.test(error.message ?? "")) {
      return {
        ok: false,
        error: "O campo SAL ainda não existe no banco. Cole as migrations 0030 e 0032 no Supabase.",
      };
    }
    return { ok: false, error: `Não foi possível salvar o SAL: ${error.message}` };
  }
  if (!data) return { ok: false, error: "Você não tem permissão para alterar esta reunião." };

  if (sal && !opts?.semBitrix) {
    notifyBitrix("nota", {
      lead_id: meeting.lead_id,
      bitrix_id: leadBitrixId ?? meeting.lead?.bitrix_id,
      body: `Reunião de ${formatDateTime(meeting.scheduled_at)}: lead ${sal.toUpperCase()} pelo especialista (SAL)${
        sal === "recusado" && motivo ? ` — motivo: ${motivo}` : ""
      }.`,
    });
    // Campo enum "SAL" do negócio (Aceito/Recusado).
    notifyBitrix("reuniao-campos", {
      lead_id: meeting.lead_id,
      bitrix_id: leadBitrixId ?? meeting.lead?.bitrix_id,
      desfecho: sal === "aceito" ? "sal_aceito" : "sal_recusado",
    });
  }

  return { ok: true, meeting: data as Meeting };
}

// ── Excluir ─────────────────────────────────────────────────────────────────

export async function deleteMeeting(id: string): Promise<{ ok: boolean; error?: string }> {
  const { data, error } = await supabase.from("qs_meetings").delete().eq("id", id).select();
  if (error) {
    // 08/12: a original de um reagendamento não pode ser apagada (a nova aponta pra ela).
    if (error.code === "23503" || /reagendado_de/.test(error.message)) return { ok: false, error: "Esta reunião foi reagendada e a nova depende dela. Exclua a reunião nova (ou só cancele esta) em vez de excluir." };
    return { ok: false, error: `Não foi possível excluir a reunião: ${error.message}` };
  }
  if (!data || data.length === 0) {
    return { ok: false, error: "Você não tem permissão para excluir esta reunião." };
  }
  await closeConfirmTask(id, "Reunião excluída");
  return { ok: true };
}
