// src/components/sdr/tasks/TasksPanel.tsx
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import type {
  Task,
  Lead,
  Cadence,
  ChannelType,
  PriorityLevel,
  LossReason,
} from "../types";
import { CHANNEL_LABELS } from "../types";
import { supabase } from "@/lib/supabase";
import { notifyBitrix } from "@/lib/qs/bitrixSync";
import { createMeeting, avisarBitrixDaSala, transferirLeadProCloser, vincularCardAoBitrix, somenteDigitos } from "@/lib/qs/meetings";
import CampoBitrixId from "@/components/sdr/agenda/CampoBitrixId";
import { criarCardNoBitrix } from "@/components/sdr/leads/cardBitrix";
import { fetchClosers, fetchCloserConfigs, configFor, escolherEspecialista, precisaAprovacao, motivoDeAprovacao, closerFixoLivre, filaDoProduto, type FilaRodizio } from "@/lib/qs/closerAgenda";
import { getSetting } from "@/lib/qsSettings";
import AgendaMiniatura from "@/components/sdr/agenda/AgendaMiniatura";
import RespostasDoFormulario from "@/components/sdr/leads/RespostasDoFormulario";
import FichaSpin from "@/components/sdr/leads/FichaSpin";
import { carregarRespostasDoFormulario } from "@/lib/qs/formulario";
import { confirmar } from "@/lib/qs/confirmar";
import { criarEvento } from "@/lib/qs/agendaMeet";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { completeTask, skipTask, fetchQsUsers, transferLead, fetchActivityCounts, fetchActivityCountOnDay, fetchActivityGoals, fetchMeetingCounts, fetchMeetingKpis, fetchContactBreakdownToday, createCadenceTasks, undoCompleteTask, updateOpenTask, deleteExtraTask, fetchCadenceScripts, fetchAvailableCadences, fetchQueueTasks, fetchLeadsDaFila, fetchNoteCountsByLead, fetchContactedLeadIds, fetchLossReasons, type CadenceScriptRow, type ContactBreakdownRow, type MeetingKpis, type DayActivityCount } from "@/lib/qs/queries";
import { useQsAuth, canSeeAllData, coordena } from "@/contexts/QsAuthContext";
import CampoIndicacao, { salvarIndicacaoNoLead, type Indicacao } from "@/components/sdr/agenda/CampoIndicacao";
import { useChatAppDock } from "@/contexts/ChatAppDockContext";
import { useWhatsAppApp } from "@/lib/qs/waApp";
import { caronaDasOportunidades } from "@/lib/qs/oportunidadeFutura";
import { getLeadScore, normalizeTemperature, type LeadTemperature } from "@/lib/leadScore";
import SeloIndicacao from "@/indicacao/SeloIndicacao";
import TemperaturaSdrPicker from "@/components/sdr/agenda/TemperaturaSdrPicker";
import { formatPhoneDisplay, fillTemplate, normalizePhoneBR } from "@/lib/whatsapp";
import { urlDoInstagram } from "@/lib/instagram";
import { fetchEnabledChannels } from "@/lib/qs/channels";
import { dialViaOficial, setOnCallEndedOficial } from "@/lib/qs/waCall";
import {
  carregarPermissoes, permissaoVale, sincronizarLote, validadeEmTexto,
  type Permissao,
} from "@/lib/qs/permissaoLigacao";
import { dialViaSip } from "@/lib/sip";
import { dialViaWebphone, isWebphoneConfigured, setOnCallEnded as setOnCallEndedWebphone } from "@/lib/webphone";
import { logCallEnded, type CallProvider } from "@/lib/qs/callLog";
import DiscadorPainel from "@/components/sdr/telefone/DiscadorPainel";
import { discadorLigado } from "@/lib/discador/controlador";
import type { ItemFila } from "@/lib/discador/motor";
import CotandoAereo from "@/components/sdr/aereo/CotandoAereo";
import { loadWorkHours, minutesLeftToday, minutesWorkedToday, DEFAULT_WORK_HOURS, nextExecutionDay, nextWorkMoment, clampToWorkWindow, scheduleWeekdays, isWithinHours, workdaysBetween, type WorkHours } from "@/lib/workHours";
import type { SdrUser } from "../types";
import IgPendentesFila from "@/components/sdr/instagram/IgPendentesFila";
import RelogioPrimeiroContato, { type LeadEsperando } from "./RelogioPrimeiroContato";
import ProdutoGanhoPicker from "@/components/sdr/produto/ProdutoGanhoPicker";
import {
  COTACAO_VAZIA, ESCOLHA_VAZIA, ROTA_PADRAO, problemaDaCotacao, problemaDaEscolha, rotaDoProduto, rotuloDoProduto, tituloDoProduto,
  type DadosCotacao, type EscolhaProduto, type ExpedicaoAVenda, type ProdutoTipo, type Rota,
} from "@/lib/qs/produtoGanho";
import { criarCotacao, fetchRotas } from "@/lib/qs/produtoGanhoDados";
import FormularioCotacao from "@/components/sdr/produto/FormularioCotacao";
import SlaFilaHoje from "@/components/sdr/sla/SlaFilaHoje";
import { celebrarNatal, fraseNatalDoDia } from "@/natal/natal";

// ── Props ────────────────────────────────────────────────────────────────────

interface TasksPanelProps {
  onOpenLead: (leadId: string) => void;
  /** SDR em foco, compartilhado com a Visão Geral do Desempenho (SdrLayout). */
  ownerFilter?: string | null;
  onOwnerFilter?: (id: string | null) => void;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

type StatusFilter = "extras" | "para_hoje" | "atrasadas";
type PeriodFilter = "manha" | "tarde";

function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

// ── SVG Icons (inline, no external deps) ────────────────────────────────────

function IconSearch({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function IconResearch({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
      <path d="M11 8v6" />
      <path d="M8 11h6" />
    </svg>
  );
}

function IconEmail({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
    </svg>
  );
}

function IconWhatsApp({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z" />
      <path d="M12 2C6.477 2 2 6.477 2 12c0 1.89.525 3.66 1.438 5.168L2 22l4.832-1.438A9.955 9.955 0 0 0 12 22c5.523 0 10-4.477 10-10S17.523 2 12 2zm0 18a8 8 0 0 1-4.243-1.214l-.294-.18-3.072.806.82-2.994-.196-.312A8 8 0 1 1 12 20z" />
    </svg>
  );
}

function IconPhone({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

function IconLinkedIn({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
    </svg>
  );
}

function IconSkip() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 4 10 8-10 8V4z" />
      <line x1="19" y1="5" x2="19" y2="19" />
    </svg>
  );
}

function IconFilter() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

function IconInstagram({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="17.5" cy="6.5" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconTikTok({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-2.88 2.5 2.89 2.89 0 0 1-2.89-2.89 2.89 2.89 0 0 1 2.89-2.89c.28 0 .54.04.79.1v-3.5a6.37 6.37 0 0 0-.79-.05A6.34 6.34 0 0 0 3.15 15a6.34 6.34 0 0 0 6.34 6.34 6.34 6.34 0 0 0 6.34-6.34V8.75a8.18 8.18 0 0 0 4.76 1.52V6.84a4.84 4.84 0 0 1-1-.15z" />
    </svg>
  );
}

function IconYouTube({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.546 12 3.546 12 3.546s-7.505 0-9.377.504A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.504 9.376.504 9.376.504s7.505 0 9.377-.504a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
    </svg>
  );
}

function IconPhoneCall({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
      <path d="M14.05 2a9 9 0 0 1 8 7.94" />
      <path d="M14.05 6A5 5 0 0 1 18 10" />
    </svg>
  );
}

// Ligação via WhatsApp: bolha do zap com um handset dentro (separa da ligação normal)
function IconWhatsAppCall({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z" />
      <path d="M14.7 13.4c-.25-.13-1.02-.5-1.18-.56-.16-.06-.27-.09-.39.09-.11.17-.44.55-.54.66-.1.12-.2.13-.37.05-.17-.09-.72-.27-1.37-.85-.5-.45-.85-1.01-.95-1.18-.1-.17-.01-.26.08-.35.08-.08.17-.2.26-.3.09-.11.11-.18.17-.3.06-.11.03-.21-.01-.3-.05-.09-.39-.93-.53-1.28-.14-.33-.28-.29-.39-.29h-.33c-.11 0-.3.04-.45.21-.16.17-.6.58-.6 1.42s.61 1.65.7 1.76c.09.12 1.2 1.84 2.92 2.58.41.18.72.28.97.36.41.13.78.11 1.07.07.33-.05 1.02-.42 1.16-.82.14-.4.14-.74.1-.82-.04-.07-.15-.11-.32-.19z" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ChannelIcon({ type, size = 22 }: { type: ChannelType; size?: number }) {
  switch (type) {
    case "pesquisa":         return <IconResearch size={size} />;
    case "email":            return <IconEmail size={size} />;
    case "whatsapp":         return <IconWhatsApp size={size} />;
    case "ligacao":          return <IconPhone size={size} />;
    case "ligacao_whatsapp": return <IconWhatsAppCall size={size} />;
    case "linkedin":         return <IconLinkedIn size={size} />;
    case "instagram":        return <IconInstagram size={size} />;
    case "tiktok":           return <IconTikTok size={size} />;
    case "youtube":          return <IconYouTube size={size} />;
  }
}

// ── Mapa canal → classe do ícone redondo (design Execução) ──────────────────
const CHANNEL_IC_CLASS: Record<ChannelType, string> = {
  ligacao: "ic-call",
  ligacao_whatsapp: "ic-whats",
  whatsapp: "ic-whats",
  email: "ic-mail",
  pesquisa: "ic-pesquisa",
  linkedin: "ic-linkedin",
  instagram: "ic-social",
  tiktok: "ic-social",
  youtube: "ic-social",
};

const PRIORITY_LABELS: Record<PriorityLevel, string> = {
  alta: "Alta",
  media: "Média",
  baixa: "Baixa",
};

// ── SLA Alert helper ────────────────────────────────────────────────────────

function getSlaAlert(
  lead: Lead | undefined,
  task: Task,
  cadence: Cadence | undefined,
  alreadyContacted: boolean,
): { label: string; bg: string; text: string; pulse: boolean } | null {
  // Primeiro contato já feito → o lead não é mais "sem contato" (as atividades
  // seguintes da cadência não voltam a marcar SEM CONTATO).
  if (alreadyContacted) return null;
  if (!lead?.arrived_at || task.completed_at || task.status === "concluida") return null;
  const now = Date.now();
  const arrivedMs = new Date(lead.arrived_at).getTime();
  const diffMin = Math.floor((now - arrivedMs) / 60000);
  if (diffMin < 0) return null;

  const isLevantada = cadence?.acquisition_channel === "levantada_de_mao";
  const t1 = isLevantada ? 3 : 5;
  const t2 = 15;
  const t3 = 30;

  if (diffMin < t1) {
    return { label: `Recém-chegado · ${diffMin}min`, bg: "#D1FAE5", text: "#059669", pulse: false };
  } else if (diffMin < t2) {
    return { label: `⚠ ${diffMin}min sem contato`, bg: "#FEF3C7", text: "#D97706", pulse: false };
  } else if (diffMin < t3) {
    return { label: `⚠ ${diffMin}min sem contato`, bg: "#FFEDD5", text: "#EA580C", pulse: false };
  } else {
    return { label: `🔴 ${diffMin}min SEM CONTATO`, bg: "#FEE2E2", text: "#DC2626", pulse: true };
  }
}

// ── Constants ───────────────────────────────────────────────────────────────

const MAX_CONTACT_ATTEMPTS = 5;
const DAILY_GOAL = 350; // Will come from qs_goals later
const MONTHLY_GOAL = 7350;

// "AAAA-MM-DD" no fuso local (o toISOString cairia no dia seguinte depois das 21h).
function toYmdLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Canais que são LIGAÇÃO (recebem o bloco de classificação ao concluir).
const CALL_CHANNELS: ChannelType[] = ["ligacao", "ligacao_whatsapp"];

// Teto de pílulas RENDERIZADAS por período (Manhã/Tarde). Não afeta a CONTAGEM
// ("N em FUP" vem de counterBase, sempre real) — só evita despejar milhares de
// linhas no DOM na visão do admin (fila do time inteiro). Cada SDR fica muito
// abaixo disso; só a visão agregada do gestor chega a cortar.
const LIST_RENDER_CAP = 150;

// Atrasada há mais de 14 dias (corridos) sai da fila de hoje e vai pro bloco
// recolhido "Atrasadas antigas" (Bruno, 27/10). Só muda ONDE aparece.
const DIAS_ATRASADA_ANTIGA = 14;
function atrasadaAntiga(t: { scheduled_at: string }): boolean {
  return Date.now() - new Date(t.scheduled_at).getTime() > DIAS_ATRASADA_ANTIGA * 86_400_000;
}

// Classificação da ligação (Growth Station): motivo/resultado da chamada, seleção
// única. `positive` = o SDR falou com a persona e avançou; `reached` = falou com
// alguém (conta como contato feito). O enum salvo vai em qs_tasks.contact_result.
const CALL_CLASSIFICATIONS: {
  key: string; label: string; desc: string; positive?: boolean; reached?: boolean;
}[] = [
  { key: "com_avanco", label: "Com avanço significativo", positive: true, reached: true,
    desc: "A conversa resultou em progresso tangível rumo ao objetivo — como agendar uma reunião ou demonstração." },
  { key: "sem_avanco", label: "Sem avanço significativo", reached: true,
    desc: "A conversa não avançou de forma significativa — não identificou as necessidades do lead ou não gerou interesse." },
  { key: "gatekeeper", label: "Parado no Gatekeeper",
    desc: "A conversa foi interrompida por um gatekeeper (assistente/secretária), impedindo o acesso à pessoa de interesse." },
  { key: "persona_indisponivel", label: "Persona indisponível",
    desc: "A pessoa com quem o SDR precisa falar não estava disponível durante a ligação." },
  { key: "telefone_incorreto", label: "Telefone incorreto",
    desc: "O número fornecido não corresponde ao telefone de contato da pessoa desejada." },
  { key: "sem_conexao", label: "Sem conexão",
    desc: "Não foi possível falar com ninguém — caixa postal, ocupado, chamando sem atender ou fora de serviço." },
];

// Agendamento da reunião (ao dar "Ganho") — as listas vêm de Configurações →
// Equipe da reunião (qs_settings), com estes defaults como fallback.

// ── Activity type labels ─────────────────────────────────────────────────────

function getActivityLabel(channel: ChannelType, _cadenceName?: string): string {
  const channelNames: Record<ChannelType, string> = {
    pesquisa: "Atividade de Pesquisa",
    email: "Enviar E-mail",
    ligacao: "Fazer Ligação",
    ligacao_whatsapp: "Ligar no WhatsApp",
    whatsapp: "Enviar WhatsApp",
    linkedin: "Contato pelo LinkedIn",
    instagram: "Contato pelo Instagram",
    tiktok: "Contato pelo TikTok",
    youtube: "Contato pelo YouTube",
  };
  return channelNames[channel];
}

// A contagem de observações e o conjunto de "já contatados" agora vêm prontos e
// PAGINADOS de lib/qs/queries.ts (fetchNoteCountsByLead / fetchContactedLeadIds).
// Os construtores locais foram removidos junto com as consultas sem paginação
// que os alimentavam — elas viam 1.000 de 6.269 linhas e o selo "sem contato"
// voltava a piscar em lead já trabalhado.

// ── Tentativas de contato ────────────────────────────────────────────────────
// A coluna qs_tasks NÃO tem `contact_attempts`. Cada tarefa de follow-up carrega a
// tag `tentativa:N`; a primeira tarefa da cadência (sem tag) conta como tentativa 1.
function getAttemptCount(task: Task): number {
  const tags = (task as unknown as { tags?: string[] | null }).tags;
  if (Array.isArray(tags)) {
    for (const tag of tags) {
      const m = /^tentativa:(\d+)$/.exec(tag);
      if (m) return Number(m[1]);
    }
  }
  return 1;
}

// ── Component ────────────────────────────────────────────────────────────────

/** Date → valor de <input type="datetime-local">, no fuso LOCAL.
 *  toISOString() aqui jogaria o horário 3h pra trás (ele converte pra UTC). */
/** O que a tela de sucesso do agendamento precisa saber. */
interface MeetingDone {
  leadId: string;
  leadName: string;
  /** Copiados no momento do ganho: a fila muda depois, e depender dela pra achar
   *  o lead deixaria o botão "Abrir conversa" sem fazer nada, em silêncio. */
  leadPhone: string | null;
  leadOwnerId: string | null;
  quando: Date;
  closerNome: string;
  emailCliente: string;
  /** null quando o Google não devolveu sala (integração desligada ou falha). */
  meetLink: string | null;
  aviso: string | null;
}

// Mesma regra do n8n (`Validar entrada`): e-mail torto faz o Google recusar o
// evento INTEIRO, então é melhor barrar aqui do que perder a reunião lá.
function emailValido(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((v || "").trim());
}

function paraInputLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * A tarefa aparece na fila? Uma regra só, pra lista E pros contadores.
 * Lead encerrado (ganho/perdido) não aparece — exceto as tarefas que nascem
 * justamente depois do encerramento: re_contato (perdido de propósito) e as
 * cobranças de reunião confirmar/desfecho (ganho no QS = reunião agendada).
 */
function tarefaVisivelNaFila(t: Task, statusDoLead: string | undefined): boolean {
  if (t.tags?.some((tag) => tag === "re_contato" || tag === "confirmar" || tag === "desfecho")) return true;
  return statusDoLead !== "ganho" && statusDoLead !== "perdido";
}

export default function TasksPanel({ onOpenLead, ownerFilter: ownerFilterProp, onOwnerFilter }: TasksPanelProps) {
  const { currentUser } = useQsAuth();
  const chatDock = useChatAppDock();
  // MODO APARELHO (SDR, desde 03/09): as atividades de WhatsApp levam o SDR pra
  // conversa no celular dele, com o roteiro já escrito. Ver src/lib/qs/waApp.ts.
  const { modoApp, abrirNoApp } = useWhatsAppApp();
  // Oportunidades futuras que venceram hoje voltam pra fila de quem retoma.
  // O cron da Vercel faz isso de hora em hora; abrir a fila também acorda —
  // pra atividade estar lá quando o SDR chega, sem depender só do agendador.
  useEffect(() => { caronaDasOportunidades(); }, []);

  // Abre o dock focando um lead (copia o telefone pra colar na busca).
  const openWhatsApp = useCallback((lead: Lead | undefined | null, draft?: string | null) => {
    if (!lead) return;
    chatDock.openForLead({
      leadId: lead.id,
      name: lead.full_name ?? lead.first_name ?? null,
      phone: lead.phone ?? null,
      ownerId: lead.owner_id ?? null,
      draft: draft ?? null,
    });
  }, [chatDock]);

  // ── Supabase data ──────────────────────────────────────────────────
  const [leads, setLeads] = useState<Lead[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [cadences, setCadences] = useState<Cadence[]>([]);
  // Só cadências DISPONÍVEIS — pro dropdown do Cadastrar Lead (item 12; congeladas/
  // rascunho não podem receber lead novo). `cadences` segue completo pro
  // cadencesMap, que precisa das congeladas pras tarefas antigas.
  const [availableCadences, setAvailableCadences] = useState<Cadence[]>([]);
  const [qsUsers, setQsUsers] = useState<SdrUser[]>([]);
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  // Quantas observações (notas) cada lead tem — pra mostrar a mini-notificação (item 6).
  const [noteCounts, setNoteCounts] = useState<Map<string, number>>(new Map());
  // Roteiros por atividade da cadência (script_text) — o gestor escreve e o SDR
  // agora VÊ no card (antes era gravado e nunca lido — auditoria 2026-07-14).
  const [cadenceScripts, setCadenceScripts] = useState<CadenceScriptRow[]>([]);
  // ── PERMISSÃO DE LIGAÇÃO, POR TELEFONE ────────────────────────────────────
  // A fila é ONDE O TIME TRABALHA — o modal do lead é a exceção, não a regra.
  // Sem isto o SDR descobria que não podia ligar depois de clicar, liberar o
  // microfone e esperar a Meta recusar com 138006.
  //
  // Uma consulta serve a fila inteira (a chave é o telefone, e o webhook mantém
  // a tabela em dia sozinho). Não custa nada à Meta: a ida à Graph API acontece
  // só no clique, dentro do /api/wa-config.
  const [permissoes, setPermissoes] = useState<Map<string, Permissao>>(new Map());
  // `false` = a consulta não respondeu (migration/RLS/rede). NÃO é "sem
  // permissão": não saber tem que deixar passar, senão uma falha de leitura
  // trava o telefone da operação inteira.
  const [seiDasPermissoes, setSeiDasPermissoes] = useState(false);

  // Leads que JÁ tiveram o primeiro contato (≥1 atividade concluída) — some o "SEM CONTATO".
  const [contactedLeadIds, setContactedLeadIds] = useState<Set<string>>(new Set());
  const markContacted = useCallback((leadId: string) => {
    setContactedLeadIds((prev) => { const s = new Set(prev); s.add(leadId); return s; });
  }, []);

  // Item ③ — atividades que o PRÓPRIO SDR concluiu HOJE (placar pessoal do dia).
  // Sempre escopado a currentUser.id (o gestor também vê só o dele aqui). Busca
  // leve (head count); fetchActivityCounts já trata erro em silêncio (console.warn).
  const [doneTodayMine, setDoneTodayMine] = useState(0);
  const refreshDoneTodayMine = useCallback(() => {
    if (!currentUser) return;
    fetchActivityCounts(currentUser.id).then((c) => setDoneTodayMine(c.doneToday));
  }, [currentUser]);

  // Falha no carregamento NÃO pode virar "Tudo limpo!" — guarda o erro pra
  // mostrar um estado próprio com "Tentar de novo".
  const [loadError, setLoadError] = useState(false);
  const loadData = useCallback(async () => {
    setLoading(true);
    // Escopo da fila: SDR/closer vê só as tarefas dele; admin/gestor, as do time.
    const queueOwnerId = currentUser && !canSeeAllData(currentUser) ? currentUser.id : null;
    // Mas o MAPA DE LEADS não pode usar o mesmo recorte para o closer: as
    // cobranças dele ("registre o desfecho") apontam para leads que ainda são
    // do SDR que agendou. Filtrando por dono, o mapa vinha vazio e o card
    // renderizava "Lead desconhecido" — o mesmo sintoma que a 0052 matou no
    // WhatsApp, só que aqui quem escondia era o front, não o banco.
    // (04/11: o mapa de leads agora vem dos lead_id das próprias tarefas — resolve o closer sem recorte por dono.)
    try {
      // O selo "📝 N obs." conta só os leads que vieram pra tela (0195).
      // 04/11: só os leads que têm atividade na fila (antes: a base inteira pro
      // admin/closer). Notas e "sem contato" perguntam só por esses mesmos ids.
      const tasksP = fetchQueueTasks(queueOwnerId);
      const leadsP = tasksP.then(fetchLeadsDaFila);
      const idsP = tasksP.then((ts) => [...new Set(ts.map((t) => t.lead_id))]);
      const [queueTasks, queueLeads, cadencesRes, usersData, productsRes, notesRes, contactedRes, scriptsData, availableData] = await Promise.all([
        tasksP,   // paginado — nunca corta em 1000 (número real)
        leadsP,
        supabase.from("qs_cadences").select("*"),
        fetchQsUsers(),
        supabase.from("qs_products").select("*").eq("is_active", true).order("name"),
        // Paginadas e filtradas por dono (revisão 28/07): sem isso o painel via
        // 1.000 de 6.269 concluídas e o selo "sem contato" reaparecia em lead já
        // trabalhado. Ver fetchNoteCountsByLead/fetchContactedLeadIds.
        idsP.then((ids) => fetchNoteCountsByLead(queueOwnerId, ids)),
        idsP.then((ids) => fetchContactedLeadIds(queueOwnerId, ids)),
        fetchCadenceScripts(), // roteiros por atividade da cadência (item 6 — script_text)
        fetchAvailableCadences(), // só disponíveis — dropdown do Cadastrar Lead (item 12)
      ]);
      // fetchQueue* já relança em erro (cai no catch abaixo); chegou aqui = ok.
      setLoadError(false);
      setTasks(queueTasks);
      setLeads(queueLeads);
      setCadences((cadencesRes.data || []) as Cadence[]);
      setQsUsers(usersData);
      setProducts((productsRes.data || []) as { id: string; name: string }[]);
      setNoteCounts(notesRes);
      setContactedLeadIds(contactedRes);
      setCadenceScripts(scriptsData);
      setAvailableCadences(availableData);
    } catch (err) {
      console.warn("[TasksPanel] falha ao carregar dados:", err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [currentUser]);
  useEffect(() => { loadData(); }, [loadData]);

  // Horário de funcionamento (Configurações) — alimenta as métricas de tempo.
  const [workHours, setWorkHours] = useState<WorkHours>(DEFAULT_WORK_HOURS);
  useEffect(() => { loadWorkHours().then(setWorkHours); }, []);

  // Canais habilitados (Configurações → Canais de Contato). Gate dos seletores de
  // canal ao CRIAR/editar atividade extra — canal desligado deixa de ser opção
  // (o já escolhido continua visível). null enquanto carrega = mostra todos.
  const [enabledChannels, setEnabledChannels] = useState<Set<ChannelType> | null>(null);
  useEffect(() => { fetchEnabledChannels().then(setEnabledChannels); }, []);
  const channelOptions = (keep?: ChannelType) =>
    (["pesquisa", "email", "ligacao", "ligacao_whatsapp", "whatsapp", "linkedin", "instagram", "tiktok", "youtube"] as ChannelType[])
      .filter((ch) => !enabledChannels || enabledChannels.has(ch) || ch === keep);

  // ── Responsáveis pela reunião ────────────────────────────────────────────────
  // Antes esta lista era TEXTO ("Equipe da Reunião", nas Configurações), e o
  // desencontro com o cadastro real era invisível: em 05/08 ela oferecia "Victor
  // Maldonado" (que não existe no QS → a reunião nascia sem closer, sem trava de
  // conflito e sem convidar ninguém no Google) e "John Italo" (admin sem janela
  // de atendimento → a agenda abria vazia e não havia horário pra clicar).
  // Agora vem de quem é closer de verdade: ativo, com agenda e aceitando reunião.
  const [closers, setClosers] = useState<SdrUser[]>([]);
  useEffect(() => {
    void Promise.all([fetchClosers(), fetchCloserConfigs()]).then(([lista, configs]) => {
      setClosers(lista.filter((c) => configFor(c.id, configs).is_bookable));
    });
  }, []);

  // ── Fila em TEMPO REAL + fallback de polling ───────────────────────
  // Realtime: mudança em qs_tasks/qs_leads → refetch (debounced 1,2s). O poll de
  // 60s vira rede de segurança (pega o que o realtime perder). Nada atualiza com
  // modal aberto/desfecho pendente (pollBusyRef) nem com a aba oculta.
  const pollBusyRef = useRef(false);
  const refreshQueue = useCallback(async () => {
    if (document.hidden || pollBusyRef.current) return;
    const queueOwnerId = currentUser && !canSeeAllData(currentUser) ? currentUser.id : null;
    try {
      const tasksP = fetchQueueTasks(queueOwnerId);   // paginado (número real, sem teto de 1000)
      const leadsP = tasksP.then(fetchLeadsDaFila);   // só os leads da fila (ver loadData)
      const idsP = tasksP.then((ts) => [...new Set(ts.map((t) => t.lead_id))]);
      const [queueTasks, queueLeads, notesRes, contactedRes] = await Promise.all([
        tasksP,
        leadsP,
        idsP.then((ids) => fetchNoteCountsByLead(queueOwnerId, ids)),
        idsP.then((ids) => fetchContactedLeadIds(queueOwnerId, ids)),
      ]);
      setTasks(queueTasks);
      setLeads(queueLeads);
      setNoteCounts(notesRes);
      setContactedLeadIds(contactedRes);
      refreshDoneTodayMine(); // placar "feitas hoje" acompanha o refresh de 60s
    } catch { /* silencioso — próxima rodada tenta de novo */ }
  }, [refreshDoneTodayMine, currentUser]);

  useEffect(() => {
    const id = setInterval(refreshQueue, 60_000); // fallback
    // Realtime (precisa das tabelas na publication — migration 0009)
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(refreshQueue, 3_000);
    };
    // 22/10: o SDR escuta SÓ os leads/tarefas DELE. Antes, qualquer mudança na
    // base (de outro SDR, do sync do Bitrix, do WhatsApp) fazia TODOS os Painéis
    // recarregarem tudo — era o que mais pesava no banco. Gestor/closer seguem
    // vendo o time (o closer cobra desfecho em lead de SDR).
    const soMeus = currentUser && !canSeeAllData(currentUser) && currentUser.role !== "closer" ? currentUser.id : null;
    const filtro = soMeus ? { filter: `owner_id=eq.${soMeus}` } : {};
    const channel = supabase
      .channel("qs_fila_changes")
      .on("postgres_changes", { event: "*", schema: "public", table: "qs_tasks", ...filtro }, onChange)
      .on("postgres_changes", { event: "*", schema: "public", table: "qs_leads", ...filtro }, onChange)
      .subscribe();
    return () => {
      clearInterval(id);
      if (debounce) clearTimeout(debounce);
      supabase.removeChannel(channel);
    };
  }, [refreshQueue]);

  // ── Presença: "em atendimento por Fulano" ──────────────────────────
  // Cada SDR anuncia em qual lead está (card ativo). Se OUTRO usuário estiver no
  // mesmo lead, o card mostra o aviso — fim da ligação duplicada.
  const [othersOnLead, setOthersOnLead] = useState<Map<string, string>>(new Map());
  const presenceRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  useEffect(() => {
    if (!currentUser) return;
    const ch = supabase.channel("qs_painel_presence", { config: { presence: { key: currentUser.id } } });
    presenceRef.current = ch;
    const rebuild = () => {
      const state = ch.presenceState<{ name: string; leadId: string | null }>();
      const m = new Map<string, string>();
      Object.entries(state).forEach(([userId, metas]) => {
        if (userId === currentUser.id) return;
        const meta = metas[metas.length - 1];
        if (meta?.leadId) m.set(meta.leadId, meta.name);
      });
      setOthersOnLead(m);
    };
    ch.on("presence", { event: "sync" }, rebuild)
      .on("presence", { event: "join" }, rebuild)
      .on("presence", { event: "leave" }, rebuild)
      .subscribe();
    return () => { supabase.removeChannel(ch); presenceRef.current = null; };
  }, [currentUser]);


  // Filtro "Responsável" — declarado aqui em cima porque o PLACAR também o usa.
  const [ownerFilterLocal, setOwnerFilterLocal] = useState<string | null>(null);
  const ownerFilter = ownerFilterProp !== undefined ? ownerFilterProp : ownerFilterLocal;
  const setOwnerFilter = (id: string | null) => { if (onOwnerFilter) onOwnerFilter(id); else setOwnerFilterLocal(id); };

  // Placar REAL: atividades concluídas (hoje/mês) + metas de qs_goals.
  // ESCOPO: SDR vê sempre o próprio placar; admin/gestor vê o da UNIDADE
  // selecionada no filtro "Responsável". SEM unidade selecionada, o admin vê a
  // SOMA dos SDRs (meta e realizado) — decisão do Bruno 2026-07-22.
  const [doneCounts, setDoneCounts] = useState({ doneToday: 0, doneMonth: 0 });
  const [goalTargets, setGoalTargets] = useState<{ daily: number | null; monthly: number | null }>({ daily: null, monthly: null });
  // Reuniões (hoje/mês) e ligações+mensagens por usuário — visibilidade no topo
  // do Painel. Mesmo escopo do placar (SDR=próprio, admin=time ou unidade).
  const [meetingCounts, setMeetingCounts] = useState<{ today: number; month: number }>({ today: 0, month: 0 });
  const [contactBreakdown, setContactBreakdown] = useState<ContactBreakdownRow[]>([]);
  const [meetingKpis, setMeetingKpis] = useState<MeetingKpis>({ agendadas: 0, realizadas: 0, agendadasHoje: 0, realizadasHoje: 0, metaAgendadas: null, metaRealizadas: null });
  const countsScope = currentUser && !canSeeAllData(currentUser) ? currentUser.id : (ownerFilter || null);
  const refreshCounts = useCallback(() => {
    fetchActivityCounts(countsScope).then(setDoneCounts);
    fetchMeetingCounts(countsScope).then(setMeetingCounts);
    fetchMeetingKpis(countsScope).then(setMeetingKpis);
    fetchContactBreakdownToday(countsScope).then(setContactBreakdown);
    refreshDoneTodayMine(); // placar pessoal "feitas hoje" acompanha os desfechos
  }, [countsScope, refreshDoneTodayMine]);
  useEffect(() => {
    refreshCounts();
    fetchActivityGoals(countsScope).then(setGoalTargets);
  }, [countsScope, refreshCounts]);

  // "Feitas em…": quantas atividades o SDR concluiu num dia passado. Abre no
  // dia anterior (pula domingo); o seletor deixa conferir qualquer outro dia.
  const [pastDay, setPastDay] = useState<string>(() => {
    const d = new Date(); d.setDate(d.getDate() - 1);
    if (d.getDay() === 0) d.setDate(d.getDate() - 1);
    return toYmdLocal(d);
  });
  const [pastDayCount, setPastDayCount] = useState<DayActivityCount | null>(null);
  useEffect(() => {
    let alive = true;
    setPastDayCount(null);
    fetchActivityCountOnDay(pastDay, countsScope).then((c) => { if (alive) setPastDayCount(c); });
    return () => { alive = false; };
  }, [pastDay, countsScope]);

  // ── Lookup maps ────────────────────────────────────────────────────
  const leadsMap = useMemo(() => new Map(leads.map(l => [l.id, l])), [leads]);
  const cadencesMap = useMemo(() => new Map(cadences.map(c => [c.id, c])), [cadences]);

  function getLeadForTask(task: Task): Lead | undefined {
    return leadsMap.get(task.lead_id);
  }
  function getCadenceForTask(task: Task): Cadence | undefined {
    return task.cadence_id ? cadencesMap.get(task.cadence_id) : undefined;
  }

  // Classifica a tarefa pro controle FUP / Atrasada (pedido do Bruno). A categoria
  // "Novo" foi EXTINTA: todo lead sem 1º contato entra como FUP 1 (fupDay mínimo 1).
  //  • fupDay = o DIA DO PLANO da cadência (FUP 1 = Dia 1, FUP 2 = Dia 2…). Desde
  //             2026-07-24 createCadenceTasks carimba "dia:N" nos tags — a antiga
  //             derivação por dias corridos inflava o rótulo quando o plano
  //             atravessava fim de semana (lead de sexta virava "FUP 4" no Dia 1).
  //             Tasks antigas sem carimbo seguem no fallback por data.
  //  • overdue= venceu em dia ÚTIL anterior (workdaysBetween) — a tarefa de sexta
  //             NÃO amanhece "atrasada falsa" no sábado/domingo (mesma régua do
  //             CadenceHealthPanel; "atrasada" continua derivada, nunca gravada).
  function classifyTask(task: Task): { fupDay: number; overdue: boolean } {
    const tagged = task.tags?.find((t) => t.startsWith("dia:"));
    const taggedDay = tagged ? parseInt(tagged.slice(4), 10) : NaN;
    let fupDay = Number.isFinite(taggedDay) && taggedDay >= 1 ? taggedDay : 0;
    if (!fupDay) {
      const lead = getLeadForTask(task);
      const base = lead?.arrived_at || lead?.created_at || task.created_at;
      fupDay = 1;
      if (base) {
        const d0 = new Date(base); d0.setHours(0, 0, 0, 0);
        const d1 = new Date(task.scheduled_at); d1.setHours(0, 0, 0, 0);
        fupDay = Math.max(1, Math.round((d1.getTime() - d0.getTime()) / 86400000) + 1);
      }
    }
    const overdue = workdaysBetween(workHours, new Date(task.scheduled_at), new Date()) >= 1;
    return { fupDay, overdue };
  }

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter | null>(null);
  const [channelFilter, setChannelFilter] = useState<ChannelType | null>(null);
  const [priorityFilter, setPriorityFilter] = useState<PriorityLevel | null>(null);
  // Temperatura do lead (Lead Score que vem do Bitrix). "sem" = lead que o
  // Bitrix nunca classificou — é uma resposta legítima, não um estado de erro,
  // e sem essa opção esses leads ficariam inalcançáveis pelo filtro.
  const [scoreFilter, setScoreFilter] = useState<LeadTemperature | "sem" | null>(null);
  const [periodFilter, setPeriodFilter] = useState<PeriodFilter | null>(null);
  // (ownerFilter é declarado lá em cima, junto do placar, que também depende dele)

  // Confirmação do desfecho no card da "Próxima atividade"
  const [pendingResult, setPendingResult] = useState<{ taskId: string; result: string } | null>(null);
  // Motivo da perda: obrigatório para fechar como "Perdido". Medido em 28/07:
  // 156 dos 159 perdidos não tinham motivo, porque este caminho — o que o SDR
  // realmente usa — nunca perguntou. O gráfico "Motivos de Perda" do gestor
  // estava desenhado sobre 1,9% da amostra e não avisava.
  const [lossReasons, setLossReasons] = useState<LossReason[]>([]);
  const [pendingLossReason, setPendingLossReason] = useState("");
  useEffect(() => { fetchLossReasons().then(setLossReasons); }, []);
  // Timer de auto-conclusão pós-ligação NÃO ATENDIDA (item sprint): 10s pra o SDR
  // agir; senão conclui como "Não atendeu" e libera o próximo card.
  const [autoFinish, setAutoFinish] = useState<{ taskId: string; secs: number } | null>(null);
  // Item 7 — o SDR pode escolher qual lead atender (vira o card ativo). Sem seleção, o topo da fila.
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  // Itens 1 e 4 — observações da atividade (viram resumo no Bitrix via qs_notes)
  const [obsText, setObsText] = useState("");
  const [savingObs, setSavingObs] = useState(false);
  // Feedback do "copiar telefone" no card hero
  const [phoneCopied, setPhoneCopied] = useState(false);
  // Anti duplo-clique: trava os desfechos enquanto um finaliza
  const [finalizing, setFinalizing] = useState(false);
  // "Pular" abre um mini-menu de motivos (vai pro skip_reason)
  const [skipMenuOpen, setSkipMenuOpen] = useState(false);
  // Item 5 — transferir 1 lead pra outro SDR
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTo, setTransferTo] = useState("");
  // "Ganho" → formulário de agendamento da reunião
  const [meetingFor, setMeetingFor] = useState<{ taskId: string; leadId: string; leadName: string } | null>(null);
  // INDICAÇÃO no Ganho (04/12/2026, 0493): vai pro especialista de quem indicou.
  const [indicacaoGanho, setIndicacaoGanho] = useState<Indicacao | null>(null);
  // O que a tela de sucesso mostra depois que a reunião foi criada.
  const [meetingDone, setMeetingDone] = useState<MeetingDone | null>(null);
  const [linkCopiado, setLinkCopiado] = useState(false);

  // `agendadoPor` saiu do formulário: quem agendou é SEMPRE quem está logado.
  // Perguntar era pedir pro SDR digitar o que o sistema já sabe — e a lista fixa
  // nem tinha todo mundo (a Yanca não estava lá, e sem escolher não dava pra
  // confirmar o ganho).
  const [meeting, setMeeting] = useState({ emailCliente: "", dataAgendamento: "", responsavel: "", responsavelId: "", dataHora: "", duracaoMin: 60, produto: "", bitrixId: "", temperaturaSdr: "" as LeadTemperature | "" });
  // PRODUTO DO GANHO (Bruno, 06/11): Aéreo · Pacote · Expedição · Outros. É ele
  // que monta o título da reunião e alimenta a métrica de demanda por produto.
  const [produtoEsc, setProdutoEsc] = useState<EscolhaProduto>(ESCOLHA_VAZIA);
  const [expedicoesAVenda, setExpedicoesAVenda] = useState<ExpedicaoAVenda[]>([]);
  // Rota do produto (tabela produto_rota) e o pedido de cotação (rota COTACAO).
  const [rotasProduto, setRotasProduto] = useState<Record<ProdutoTipo, Rota>>(ROTA_PADRAO);
  const [cotacaoDados, setCotacaoDados] = useState<DadosCotacao>(COTACAO_VAZIA);
  useEffect(() => { void fetchRotas().then(setRotasProduto); }, []);
  const ehCotacao = rotaDoProduto(produtoEsc.tipo, rotasProduto) === "cotacao";
  const [savingMeeting, setSavingMeeting] = useState(false);

  // New Lead Modal
  const [showNewLeadModal, setShowNewLeadModal] = useState(false);
  const [showExtraTaskModal, setShowExtraTaskModal] = useState(false);
  const [extraTask, setExtraTask] = useState({ lead_id: "", channel_type: "ligacao" as ChannelType, date: "", time: "09:00", notes: "", _searchText: "" });
  const [savingExtra, setSavingExtra] = useState(false);
  // Quando a extra vem de "Pediu retorno", guarda a tarefa original pra concluí-la no salvar.
  const [extraFromTaskId, setExtraFromTaskId] = useState<string | null>(null);
  const [showDialer, setShowDialer] = useState(false);
  const [dialNumber, setDialNumber] = useState("");
  const [newLead, setNewLead] = useState({ full_name: "", phone: "", email: "", company_name: "", owner_id: currentUser?.id ?? "", cadence_id: "", notes: "" });
  const [savingLead, setSavingLead] = useState(false);
  const [newLeadError, setNewLeadError] = useState<string | null>(null);

  // Classificação da ligação: ao concluir uma atividade de LIGAÇÃO, o SDR escolhe
  // o motivo do resultado da chamada (radio único). Guarda o contexto pro título.
  const [classifyFor, setClassifyFor] = useState<{ taskId: string; leadName: string; phone: string | null; atLabel: string } | null>(null);

  // ── Seleção múltipla (ações em massa) ─────────────────────────────────────
  // O SDR dispara 20 WhatsApps num intervalo e depois precisa fechar 20
  // atividades. Uma por uma são 20 cliques no card + 20 confirmações. Aqui ele
  // marca as que já tratou e resolve todas de uma vez.
  const [modoSelecao, setModoSelecao] = useState(false);
  // Celular (04/11): as 7 metas e os 6 filtros ocupavam quase DUAS telas antes
  // do cartão "o que fazer agora". Lá eles nascem recolhidos atrás de um botão;
  // no computador estes dois estados não mudam nada (a regra é só ≤767px).
  const [metasNoCelular, setMetasNoCelular] = useState(false);
  const [filtrosNoCelular, setFiltrosNoCelular] = useState(false);
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set());
  const [massaRodando, setMassaRodando] = useState<{ feitas: number; total: number } | null>(null);

  // Discador: só aparece com o liga/desliga do admin LIGADO e o ramal do
  // webfone provisionado pra este SDR.
  const [discadorDisponivel, setDiscadorDisponivel] = useState(false);
  const [discadorAberto, setDiscadorAberto] = useState(false);
  useEffect(() => {
    let vivo = true;
    void (async () => {
      const ligado = await discadorLigado();
      const ok = ligado && (await isWebphoneConfigured());
      if (vivo) setDiscadorDisponivel(ok);
    })();
    return () => { vivo = false; };
  }, []);
  const [classifySel, setClassifySel] = useState<string | null>(null);

  // Menu (⋯) do card: adiar/reagendar/editar/excluir extra (Sprint 4 — item 1/3).
  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  // Edição inline da tarefa (data/horário/canal/notas) — aberta pelo menu (⋯).
  const [editFor, setEditFor] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ date: "", time: "09:00", channel: "ligacao" as ChannelType, notes: "" });
  const [savingEdit, setSavingEdit] = useState(false);
  // Roteiro da atividade (script_text) — colapsável no hero (Sprint 4 — item 6).
  const [scriptOpen, setScriptOpen] = useState(true);

  // O polling pausa enquanto o SDR está no meio de algo (atualizado a cada render).
  pollBusyRef.current = Boolean(
    meetingFor || transferOpen || pendingResult || obsText.trim() || savingObs ||
    showNewLeadModal || showExtraTaskModal || showDialer || skipMenuOpen || finalizing || classifyFor ||
    taskMenuOpen || editFor
  );

  // Celebration (shown once per session when daily goal hit)
  const [celebrationShown, setCelebrationShown] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);

  // Toast notification — com ação opcional (ex.: "Desfazer" na conclusão).
  const [toast, setToast] = useState<{ message: string; visible: boolean; action?: { label: string; run: () => void } } | null>(null);
  const toastTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  function showToast(message: string, action?: { label: string; run: () => void }) {
    // Cancela os timers do toast anterior — senão o timer velho apaga o toast novo no meio.
    toastTimersRef.current.forEach(clearTimeout);
    setToast({ message, visible: true, action });
    // Toast com ação (Desfazer) fica ~10s na tela; o informativo, 3s.
    const ttl = action ? 10_000 : 3_000;
    toastTimersRef.current = [
      setTimeout(() => setToast(prev => prev ? { ...prev, visible: false } : null), ttl),
      setTimeout(() => setToast(null), ttl + 500),
    ];
  }

  // Persiste o PRÓXIMO PASSO do lead conforme o desfecho do contato.
  // Cria uma nova tarefa 'pendente' em qs_tasks (mesmo canal, data futura) e a devolve
  // para o estado local. Assim NENHUM lead fica sem próxima tarefa.
  async function insertFollowUp(task: Task, result: string): Promise<Task | null> {
    // ANTI-DUPLICAÇÃO: a cadência cria as tarefas de TODOS os dias na entrada do
    // lead. Se o lead JÁ tem outra atividade aberta (ex.: o dia 2 do plano), NÃO
    // criamos follow-up dinâmico — senão a fila duplica (2+ cards do mesmo lead
    // no mesmo dia), o SDR liga 2x pro mesmo lead e o FUP/placar inflam. O
    // follow-up dinâmico é a REDE DE SEGURANÇA pra quando o plano acabou.
    const { data: nextOpen } = await supabase
      .from("qs_tasks")
      .select("id")
      .eq("lead_id", task.lead_id)
      .in("status", ["pendente", "atrasada"])
      .neq("id", task.id)
      .limit(1);
    if (nextOpen && nextOpen.length > 0) return null;

    // Próximo dia ÚTIL (Horário de Trabalho = verdade absoluta ∩ execution_weekdays),
    // no horário de INÍCIO do expediente daquele dia — nunca fim de semana / fora
    // do expediente (senão o follow-up amanhece atrasado). Antes era "amanhã 09:00" fixo.
    const cadDays = getCadenceForTask(task)?.execution_weekdays;
    const allowed = scheduleWeekdays(workHours, cadDays);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const next = nextWorkMoment(workHours, nextExecutionDay(tomorrow, allowed));

    const attempt = getAttemptCount(task) + 1;

    // "Número errado" → o canal atual está furado; o próximo passo é repesquisar o contato.
    const isBadNumber = result === "numero_errado";
    const channel: ChannelType = isBadNumber ? "pesquisa" : task.channel_type;

    const resultNote: Record<string, string> = {
      atendeu: "Lead pediu retorno — retomar contato",
      nao_atendeu: "Não atendeu na tentativa anterior",
      caixa_postal: "Caiu na caixa postal na tentativa anterior",
      desligou: "Ligação caiu / desligou na tentativa anterior",
      numero_errado: "Número/contato inválido — pesquisar dado correto",
      com_avanco: "Reunião ficou de ser agendada — retomar o agendamento",
    };

    const tags = isBadNumber
      ? ["follow-up", "dado-invalido", `tentativa:${attempt}`]
      : ["follow-up", `tentativa:${attempt}`];

    const { data, error } = await supabase
      .from("qs_tasks")
      .insert({
        lead_id: task.lead_id,
        cadence_id: task.cadence_id,
        owner_id: task.owner_id,
        channel_type: channel,
        priority: task.priority,
        scheduled_at: next.toISOString(),
        status: "pendente",
        is_extra: false,
        notes: `Follow-up (tentativa ${attempt}): ${resultNote[result] ?? "Retomar contato"}`,
        tags,
      })
      .select()
      .single();

    if (error) {
      console.error("[QS] Falha ao criar follow-up:", error);
      notifyError("Não foi possível criar o follow-up — o lead pode ficar sem próxima atividade!");
      return null;
    }
    // Teto de tentativas (decisão do Bruno: AVISAR, não perder automático).
    // O follow-up é criado mesmo assim, mas o SDR fica sabendo que estourou.
    if (attempt > MAX_CONTACT_ATTEMPTS) {
      const leadName = getLeadForTask(task)?.full_name || "o lead";
      notifyError(`${leadName} passou de ${MAX_CONTACT_ATTEMPTS} tentativas sem contato (esta é a ${attempt}ª) — avalie dar Perdido, transferir ou mudar o canal.`);
    }
    return (data as Task) ?? null;
  }

  // Encerra (ignora) as demais tarefas pendentes do lead — usado quando o lead é
  // ganho/perdido. MEDIDO (item 7 da Sprint 4): retorna false se o banco recusar —
  // senão as tarefas "ressuscitavam" no refresh de 60s sem ninguém saber por quê.
  async function closeRemainingLeadTasks(leadId: string, exceptTaskId: string, reason: string): Promise<boolean> {
    const others = tasks.filter(t => t.lead_id === leadId && t.id !== exceptTaskId);
    if (others.length === 0) return true;
    const { error } = await supabase
      .from("qs_tasks")
      .update({ status: "ignorada", skip_reason: reason })
      .in("id", others.map(t => t.id));
    if (error) {
      console.warn("[QS] closeRemainingLeadTasks falhou:", error);
      return false;
    }
    return true;
  }

  // Guarda anti-reentrada dos desfechos: protege Enter+clique e tecla repetida
  // independente de quem seta `finalizing` (o botão "Finalizar" seta antes de chamar).
  const outcomeBusyRef = useRef(false);

  async function handleContactResult(taskId: string, result: string, lossReasonId?: string) {
    if (outcomeBusyRef.current) return;
    const currentTask = tasks.find(t => t.id === taskId);
    if (!currentTask) return;
    outcomeBusyRef.current = true;
    try {
      // 1. Conclui a tentativa atual (marca 'concluida' + registra contact_result).
      // Se a gravação FALHAR (ou a tarefa já tiver sido concluída), aborta aqui:
      // nada de toast verde, nada de sumir da fila, nada de Bitrix — antes o erro
      // e o "sucesso" apareciam juntos e o QS divergia do Bitrix em silêncio.
      const completed = await completeTask(taskId, result);
      if (!completed) return;
      markContacted(currentTask.lead_id); // lead trabalhado → some o "sem contato" nas próximas

      const leadName = getLeadForTask(currentTask)?.full_name || "Lead";

      // 1b. Resumo da atividade → nota do lead (vai pro Bitrix via n8n). Itens 1 e 4.
      const outcomeLabels: Record<string, string> = {
        ganho: "Ganho / Agendou", sem_interesse: "Perdido", atendeu: "Pediu retorno",
        nao_atendeu: "Não atendeu", caixa_postal: "Caixa postal", numero_errado: "Nº errado", desligou: "Desligou",
      };
      const resumo = `${CHANNEL_LABELS[currentTask.channel_type]} — ${outcomeLabels[result] ?? result}${obsText.trim() ? `: ${obsText.trim()}` : ""}`;
      await persistObservation(currentTask.lead_id, resumo, ["bitrix", "desfecho", result]);
      setObsText("");
      setActiveTaskId(null);

      // 2. Desfecho: ganho/perdido encerram o lead; qualquer outro gera o próximo passo.
      const desfechoLead = getLeadForTask(currentTask);
      if (result === "ganho") {
        // MEDIDO com .select(), igual ao "perdido" logo abaixo: sob RLS a recusa
        // volta 0 linhas SEM erro (lead que trocou de dono com a aba aberta, lead
        // órfão). Sem medir, o QS avisava o Bitrix "ganho", encerrava as
        // atividades e cantava vitória com o lead ainda aberto no banco.
        const { data: ganhoRows, error: updErr } = await supabase
          .from("qs_leads")
          .update({ status: "ganho" })
          .eq("id", currentTask.lead_id)
          .select("id");
        if (updErr || !ganhoRows || ganhoRows.length === 0) {
          notifyError("A atividade foi concluída, mas o lead NÃO foi marcado como ganho — marque pelo perfil do lead.");
          setTasks(prev => prev.filter(t => t.id !== taskId));
          return;
        }
        notifyBitrix("ganho", { lead_id: currentTask.lead_id, bitrix_id: desfechoLead?.bitrix_id, full_name: desfechoLead?.full_name });
        const okCloseG = await closeRemainingLeadTasks(currentTask.lead_id, taskId, "Lead ganho");
        if (!okCloseG) notifyError("O lead foi ganho, mas as demais atividades dele não foram encerradas — podem reaparecer na fila.");
        setLeads(prev => prev.map((l): Lead => l.id === currentTask.lead_id ? { ...l, status: "ganho" } : l));
        setTasks(prev => prev.filter(t => t.lead_id !== currentTask.lead_id));
        showToast(`Ganho! ${leadName}`);
      } else if (result === "sem_interesse") {
        // O motivo vai junto (é obrigatório na barra de confirmação) e o update é
        // MEDIDO com .select(): sob RLS a recusa volta 0 linhas sem erro, e antes
        // o código seguia avisando o Bitrix de uma perda que não foi gravada.
        const { data: perdidoRows, error: updErr } = await supabase
          .from("qs_leads")
          .update({ status: "perdido", loss_reason_id: lossReasonId || null })
          .eq("id", currentTask.lead_id)
          .select("id");
        if (updErr || !perdidoRows || perdidoRows.length === 0) {
          notifyError("A atividade foi concluída, mas o lead NÃO foi marcado como perdido — marque pelo perfil do lead.");
          setTasks(prev => prev.filter(t => t.id !== taskId));
          return;
        }
        notifyBitrix("perdido", { lead_id: currentTask.lead_id, bitrix_id: desfechoLead?.bitrix_id, full_name: desfechoLead?.full_name });
        const okCloseP = await closeRemainingLeadTasks(currentTask.lead_id, taskId, "Lead perdido — sem interesse");
        if (!okCloseP) notifyError("O lead foi marcado perdido, mas as demais atividades dele não foram encerradas — podem reaparecer na fila.");
        setLeads(prev => prev.map((l): Lead => l.id === currentTask.lead_id ? { ...l, status: "perdido" } : l));
        setTasks(prev => prev.filter(t => t.lead_id !== currentTask.lead_id));
        showToast(`Lead perdido — ${leadName}`);
      } else {
        // atendeu (pediu retorno), nao_atendeu, caixa_postal, desligou, numero_errado
        // → SEMPRE cria a próxima tarefa. Nenhum lead fica órfão.
        //
        // 1º CONTATO → o negócio anda de "Novo lead" para "Follow-up 1" no Bitrix.
        // Só aqui: ganho/perdido acima JÁ movem a coluna (pra Reunião/Perdido), e
        // disparar os dois ao mesmo tempo poderia puxar o negócio de volta.
        notifyBitrix("primeiro-contato", {
          lead_id: currentTask.lead_id,
          bitrix_id: desfechoLead?.bitrix_id,
          full_name: desfechoLead?.full_name,
          canal: CHANNEL_LABELS[currentTask.channel_type],
          desfecho: outcomeLabels[result] ?? result,
          alcancou: result === "atendeu" || result === "desligou",
          sdr: currentUser?.name ?? null,
        });
        const followUp = await insertFollowUp(currentTask, result);
        setTasks(prev => {
          const rest = prev.filter(t => t.id !== taskId);
          return followUp ? [...rest, followUp] : rest;
        });
        // Desfazer (~10s): volta a tarefa pra pendente e remove o follow-up criado junto.
        showToast(`Atividade registrada — ${leadName}`, {
          label: "Desfazer",
          run: () => undoCompletion(currentTask, followUp?.id ?? null),
        });
      }
      refreshCounts(); // placar de metas atualiza na hora
    } finally {
      outcomeBusyRef.current = false;
    }
  }

  // Marca a atividade como CONCLUÍDA (conta no placar do dia), some da fila e
  // libera a próxima. A observação (se houver) fica salva no perfil do lead.
  //
  // LIGAÇÃO: em vez de concluir direto, abre o bloco de CLASSIFICAÇÃO — o SDR
  // escolhe o motivo do resultado da chamada (só um clique pra registrar o que
  // aconteceu, mesmo quando o cliente não atende).
  async function handleConcludeActivity(task: Task) {
    if (CALL_CHANNELS.includes(task.channel_type)) {
      const lead = getLeadForTask(task);
      const now = new Date();
      const data = now.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
      const hora = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
      setClassifySel(null);
      setClassifyFor({
        taskId: task.id,
        leadName: lead?.full_name || "o lead",
        phone: lead?.phone ? formatPhoneDisplay(lead.phone) : null,
        atLabel: `${data} às ${hora}`,
      });
      return;
    }
    if (outcomeBusyRef.current) return; // anti duplo clique / tecla "C" repetida
    outcomeBusyRef.current = true;
    try {
      const obs = obsText.trim();
      // Conclui PRIMEIRO; a observação só é gravada se a conclusão pegou — senão
      // a nota ia pro Bitrix sem a atividade existir concluída no QS.
      const completed = await completeTask(task.id, "concluida", obs || undefined, obs ? ["observacao"] : undefined);
      if (!completed) return; // falhou (ou já concluída): mantém o card e a observação digitada
      if (obs) {
        await persistObservation(task.lead_id, `${CHANNEL_LABELS[task.channel_type]} — Concluída: ${obs}`, ["bitrix", "observacao"]);
      }
      markContacted(task.lead_id); // primeiro contato feito → não é mais "sem contato"
      // …e o mesmo "contato feito" move o negócio de Novo lead pra Follow-up 1 no
      // Bitrix (o n8n ignora quem já saiu dessa coluna — repetir não estraga nada).
      const concludedLead = getLeadForTask(task);
      notifyBitrix("primeiro-contato", {
        lead_id: task.lead_id,
        bitrix_id: concludedLead?.bitrix_id,
        full_name: concludedLead?.full_name,
        canal: CHANNEL_LABELS[task.channel_type],
        desfecho: "Concluída",
        alcancou: true,
        sdr: currentUser?.name ?? null,
      });
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      setActiveTaskId(null);
      setObsText("");
      refreshCounts();
      // Desfazer (~10s): a tecla "C" concluía na hora sem NENHUM caminho de volta.
      showToast("Atividade concluída", { label: "Desfazer", run: () => undoCompletion(task, null) });
    } finally {
      outcomeBusyRef.current = false;
    }
  }

  // DESFAZ uma conclusão recém-feita (botão "Desfazer" do toast — Sprint 4, item 2):
  // volta a tarefa pra 'pendente' no banco (medido em undoCompleteTask) e apaga o
  // follow-up criado junto, se houver. A nota/observação já enviada permanece —
  // ela reflete um contato que de fato aconteceu.
  const undoBusyRef = useRef(false);
  async function undoCompletion(original: Task, followUpId: string | null) {
    if (undoBusyRef.current) return;
    undoBusyRef.current = true;
    // some o toast já — evita segundo clique no "Desfazer"
    toastTimersRef.current.forEach(clearTimeout);
    setToast(null);
    try {
      const ok = await undoCompleteTask(original.id);
      if (!ok) return; // undoCompleteTask já avisou o motivo
      if (followUpId) {
        const { data: del, error: delErr } = await supabase
          .from("qs_tasks")
          .delete()
          .eq("id", followUpId)
          .in("status", ["pendente", "atrasada"])
          .select("id");
        if (delErr || !del || del.length === 0) {
          console.warn("[QS] undoCompletion: follow-up não removido:", delErr);
          notifyError("A conclusão foi desfeita, mas o follow-up criado junto não foi removido — ele continua na fila.");
        }
      }
      setTasks((prev) => {
        const rest = prev.filter((t) => t.id !== original.id && t.id !== followUpId);
        return [...rest, { ...original, status: "pendente" as const, completed_at: null }];
      });
      refreshCounts(); // o placar devolve o ponto
      showToast("Conclusão desfeita — a atividade voltou pra fila");
    } finally {
      undoBusyRef.current = false;
    }
  }

  // Finaliza a ligação com a classificação escolhida (radio único). Salva o enum
  // em contact_result, registra a nota (vai pro Bitrix) e gera o próximo passo —
  // nenhum lead fica órfão. "com_avanco" leva ao agendamento da reunião.
  async function handleClassifyCall() {
    if (!classifyFor || !classifySel) return;
    const task = tasks.find((t) => t.id === classifyFor.taskId);
    if (!task) { setClassifyFor(null); return; }
    const meta = CALL_CLASSIFICATIONS.find((c) => c.key === classifySel);
    if (finalizing) return;
    setFinalizing(true);
    try {
      const obs = obsText.trim();
      const leadName = getLeadForTask(task)?.full_name || "Lead";

      // 1) Conclui a tarefa gravando a classificação como resultado do contato.
      // Falhou? mantém o modal aberto pro SDR tentar de novo (nada foi gravado).
      const completed = await completeTask(task.id, classifySel, obs || undefined, ["classificacao", classifySel]);
      if (!completed) return;

      // 2) Falou com alguém? então marca contato feito (some "sem contato").
      if (meta?.reached) markContacted(task.lead_id);

      // 3) Resumo pro perfil do lead / Bitrix.
      const resumo = `Ligação — ${meta?.label ?? classifySel}${obs ? `: ${obs}` : ""}`;
      await persistObservation(task.lead_id, resumo, ["bitrix", "ligacao", "classificacao", classifySel]);
      setObsText("");

      // 4) "Com avanço" (agendou reunião/demo) → vai pro agendamento.
      if (meta?.positive) {
        setClassifyFor(null);
        setClassifySel(null);
        openMeetingGanho(task);
        return;
      }

      // 5) Demais casos → cria o próximo passo da cadência (lead segue trabalhado).
      // A ligação classificada é o 1º contato: o negócio sai de "Novo lead" e vai
      // pra "Follow-up 1" no Bitrix. O caminho "com avanço" saiu no passo 4 — lá o
      // negócio vai pra Reunião Agendada, coluna à frente desta.
      const classifiedLead = getLeadForTask(task);
      notifyBitrix("primeiro-contato", {
        lead_id: task.lead_id,
        bitrix_id: classifiedLead?.bitrix_id,
        full_name: classifiedLead?.full_name,
        canal: CHANNEL_LABELS[task.channel_type],
        desfecho: meta?.label ?? classifySel,
        alcancou: meta?.reached === true,
        sdr: currentUser?.name ?? null,
      });
      const followUp = await insertFollowUp(task, classifySel);
      setTasks((prev) => {
        const rest = prev.filter((t) => t.id !== task.id);
        return followUp ? [...rest, followUp] : rest;
      });
      setActiveTaskId(null);
      setClassifyFor(null);
      setClassifySel(null);
      refreshCounts();
      showToast(`Ligação classificada — ${leadName}`, {
        label: "Desfazer",
        run: () => undoCompletion(task, followUp?.id ?? null),
      });
    } finally {
      setFinalizing(false);
    }
  }

  // Salva a observação como nota do lead (n8n empurra pro Bitrix — itens 1 e 4).
  async function persistObservation(leadId: string, body: string, tags: string[] = ["bitrix"]) {
    const text = body.trim();
    if (!text) return;
    try {
      // Grava PRIMEIRO — o contador e o espelho no Bitrix só acontecem se a nota
      // existir de verdade (supabase-js não lança: o erro vem no retorno).
      const { error } = await supabase.from("qs_notes").insert({
        lead_id: leadId,
        author_id: currentUser?.id ?? null,
        body: text,
        tags,
      });
      if (error) {
        console.warn("[QS] não foi possível salvar a observação:", error);
        notifyError("Não foi possível salvar a observação — tente novamente.");
        return;
      }
      // Mini-notificação (item 6): incrementa o contador de observações do lead.
      setNoteCounts((prev) => { const m = new Map(prev); m.set(leadId, (m.get(leadId) || 0) + 1); return m; });
      // Espelha como comentário na timeline do negócio no Bitrix.
      notifyBitrix("nota", {
        lead_id: leadId,
        bitrix_id: leads.find((l) => l.id === leadId)?.bitrix_id,
        body: text,
      });
    } catch (e) {
      console.warn("[QS] não foi possível salvar a observação:", e);
      notifyError("Não foi possível salvar a observação — tente novamente.");
    }
  }

  // "Salvar no Bitrix" avulso (sem finalizar a atividade) — item 4.
  async function handleSaveObs(leadId: string) {
    if (!obsText.trim()) return;
    setSavingObs(true);
    await persistObservation(leadId, obsText, ["bitrix", "observacao"]);
    setSavingObs(false);
    setObsText("");
    showToast("Observação salva e enviada ao Bitrix");
  }

  // Transfere 1 lead pra outro SDR (item 5).
  async function handleTransfer(task: Task) {
    if (!transferTo) return;
    const ok = await transferLead(task.lead_id, currentUser?.id ?? null, transferTo, "Lead transferido pelo SDR");
    if (ok) {
      setTasks(prev => prev.filter(t => t.lead_id !== task.lead_id));
      const to = qsUsers.find(u => u.id === transferTo);
      showToast(`Lead transferido para ${to?.name ?? "outro SDR"}`);
    } else {
      showToast("Não foi possível transferir o lead");
    }
    setTransferOpen(false);
    setTransferTo("");
    setActiveTaskId(null);
  }

  // "Ganho" abre o formulário de agendamento da reunião (prefill do e-mail + data de hoje).
  function openMeetingGanho(task: Task) {
    const lead = getLeadForTask(task);
    const hoje = new Date();
    const yyyy = hoje.getFullYear();
    const mm = String(hoje.getMonth() + 1).padStart(2, "0");
    const dd = String(hoje.getDate()).padStart(2, "0");
    setMeeting({ emailCliente: lead?.email ?? "", dataAgendamento: `${yyyy}-${mm}-${dd}`, responsavel: "", responsavelId: "", dataHora: "", duracaoMin: 60 , produto: "", bitrixId: "", temperaturaSdr: normalizeTemperature(lead?.temperatura_sdr) ?? "" });
    setProdutoEsc(ESCOLHA_VAZIA);
    setCotacaoDados(COTACAO_VAZIA);
    setPendingResult(null);
    setMeetingFor({ taskId: task.id, leadId: task.lead_id, leadName: lead?.full_name ?? "Lead" });
    setIndicacaoGanho(null);
  }

  // Cancela o modal de agendamento COM rede de segurança. No caminho "com avanço"
  // a tarefa já foi CONCLUÍDA antes de abrir o agendamento — cancelar aqui deixava
  // o lead sem nenhuma atividade aberta (zumbi invisível pra fila de todo mundo).
  // Se o lead ficou sem tarefa aberta, criamos um follow-up de "retomar o
  // agendamento". No caminho "Ganho/Agendou" a tarefa segue pendente e nada muda.
  async function cancelMeetingModal() {
    const ctx = meetingFor;
    setMeetingFor(null);
    if (!ctx) return;
    const { data: open } = await supabase
      .from("qs_tasks")
      .select("id")
      .eq("lead_id", ctx.leadId)
      .in("status", ["pendente", "atrasada"])
      .limit(1);
    if (open && open.length > 0) return; // ainda tem próxima atividade — ok
    const src = tasksRef.current.find((t) => t.id === ctx.taskId);
    if (!src) return;
    const followUp = await insertFollowUp(src, "com_avanco");
    setTasks((prev) => {
      const rest = prev.filter((t) => t.id !== ctx.taskId); // a origem já está concluída no banco
      return followUp ? [...rest, followUp] : rest;
    });
    if (followUp) showToast("Agendamento cancelado — criei um follow-up pra retomar com o lead.");
  }

  // Confirma o "Ganho": cria a reunião (qs_meetings), marca o lead ganho e encerra as tarefas.
  /**
   * Ganho SEM agendar nova reunião (pedido dos SDRs, 14/08): cliente que já
   * foi agendado antes voltava pro funil e não tinha como fechar — o botão
   * "Ganho / Agendou" OBRIGAVA a marcar outra reunião. Este caminho faz tudo
   * que o ganho normal faz, menos criar reunião: conclui a tarefa, marca o
   * lead, encerra as demais atividades, registra a nota e move o card no
   * Bitrix (evento "ganho" → coluna Reunião Agendada).
   */
  async function handleGanhoSemReuniao() {
    if (!meetingFor || savingMeeting) return;
    const { taskId, leadId, leadName } = meetingFor;
    const ok = await confirmar({
      titulo: `Finalizar ${leadName} sem criar reunião?`,
      mensagem:
        "NENHUMA reunião será criada: nada entra na agenda do especialista e nenhum " +
        "convite do Google é enviado. Use só quando a reunião JÁ EXISTE no QS. " +
        "Se você acabou de combinar o horário com o cliente, feche pelo botão " +
        "\"Ganho / Agendou\" — é ele que registra o agendamento.",
      confirmarLabel: "Finalizar como ganho",
    });
    if (!ok) return;
    setSavingMeeting(true);
    const obs = obsText.trim();
    const failures: string[] = [];
    try {
      // Se a atividade não fechou (outro SDR, duplo clique, banco recusou), não
      // segue marcando ganho por cima — era um ganho sem rastro de quem fez.
      const fechou = await completeTask(taskId, "ganho");
      if (!fechou) {
        setSavingMeeting(false);
        return;
      }
      const { data: wonRows, error: wonErr } = await supabase
        .from("qs_leads").update({ status: "ganho" }).eq("id", leadId).select("id");
      if (wonErr || !wonRows || wonRows.length === 0) {
        console.warn("[QS] lead não marcado como ganho:", wonErr);
        failures.push("o lead NÃO foi marcado como ganho — marque pelo perfil do lead");
      }
      const okClose = await closeRemainingLeadTasks(leadId, taskId, "Lead ganho — finalizado sem nova reunião");
      if (!okClose) failures.push("as demais atividades do lead não foram encerradas");
      await persistObservation(
        leadId,
        `Ganho — finalizado SEM nova reunião (cliente já agendado)${obs ? `. Observações: ${obs}` : ""}`,
        ["bitrix", "ganho"]
      );
      // Move o card no Bitrix (C25:WON). No fluxo normal isto sai do
      // createMeeting; aqui não há reunião, então o evento vai direto.
      const bx = leads.find((l) => l.id === leadId)?.bitrix_id;
      notifyBitrix("ganho", { lead_id: leadId, bitrix_id: bx });
    } catch (e) {
      console.warn("[QS] ganho sem reunião falhou:", e);
      notifyError("Não foi possível finalizar o ganho — tente de novo.");
      setSavingMeeting(false);
      return;
    }
    if (failures.length > 0) notifyError(`Ganho registrado com pendências: ${failures.join("; ")}.`);
    else notifySuccess(`${leadName} finalizado como ganho.`);
    setLeads((prev) => prev.map((l): Lead => (l.id === leadId ? { ...l, status: "ganho" } : l)));
    setTasks((prev) => prev.filter((t) => t.lead_id !== leadId));
    setActiveTaskId(null);
    setObsText("");
    setSavingMeeting(false);
    setMeetingFor(null);
    refreshCounts();
  }

  /**
   * ROTA COTAÇÃO (spec 06/11): aéreo (ou o produto que a produto_rota mandar)
   * NUNCA gera reunião — gera uma COTAÇÃO. O SDR cota (padrão) ou repassa a um
   * closer; a cotação vai pro quadro de Cotações. A tarefa fecha como ganho, o
   * lead fica com o SDR (sem transferência: quem cota pode ser ele) e as demais
   * atividades são encerradas — o acompanhamento passa a ser a cotação (com FUP
   * automático se a validade vencer sem resposta). O card do Bitrix não muda de
   * coluna (o evento "ganho" leva pra Reunião agendada); vai a nota na timeline.
   */
  async function handleGanhoCotacao() {
    if (!meetingFor || savingMeeting) return;
    if (!produtoEsc.tipo) { notifyError("Escolha o produto."); return; }
    const problema = problemaDaCotacao(cotacaoDados);
    if (problema) { notifyError(problema); return; }
    if (!currentUser?.id) { notifyError("Sessão expirada — entre de novo pra registrar a cotação."); return; }
    const { taskId, leadId, leadName } = meetingFor;
    const lead = leads.find((l) => l.id === leadId);
    setSavingMeeting(true);
    const obs = obsText.trim();
    const failures: string[] = [];
    // A cotação PRIMEIRO: é o fato central. Se ela não gravou, nada muda.
    const cot = await criarCotacao({
      leadId,
      bitrixId: somenteDigitos(lead?.bitrix_id) || null,
      produto: produtoEsc.tipo,
      sdrId: currentUser.id,
      dados: { ...cotacaoDados, observacoes: [cotacaoDados.observacoes, obs].filter((x) => x.trim()).join("\n") },
    });
    if (!cot.ok) {
      setSavingMeeting(false);
      notifyError(`A cotação não foi registrada (${cot.error}). Nada foi alterado — tente de novo.`);
      return;
    }
    const resp = cotacaoDados.responsavelId ? closers.find((c) => c.id === cotacaoDados.responsavelId) : null;
    try {
      await completeTask(taskId, "ganho");
      const { data: wonRows, error: wonErr } = await supabase
        .from("qs_leads").update({ status: "ganho" }).eq("id", leadId).select("id");
      if (wonErr || !wonRows || wonRows.length === 0) {
        console.warn("[QS] lead não marcado como ganho:", wonErr);
        failures.push("o lead NÃO foi marcado como ganho — marque pelo perfil do lead");
      }
      const okClose = await closeRemainingLeadTasks(leadId, taskId, "Lead ganho — virou cotação");
      if (!okClose) failures.push("as demais atividades do lead não foram encerradas");
      const d = cotacaoDados;
      const pax = [d.adultos && `${d.adultos} adulto(s)`, d.criancas && `${d.criancas} criança(s)`, d.bebes && `${d.bebes} bebê(s)`].filter(Boolean).join(", ");
      await persistObservation(
        leadId,
        `Ganho — cotação de ${rotuloDoProduto(produtoEsc.tipo).toLowerCase()}: ${d.origem} → ${d.destino}, ida ${d.dataIda}${d.dataVolta ? `, volta ${d.dataVolta}` : " (só ida)"}, ${pax}. ` +
          (resp ? `Repassada para ${resp.name}.` : `Cotada por ${currentUser.name ?? "SDR"}.`) +
          (obs ? ` Observações: ${obs}` : ""),
        ["bitrix", "ganho", "cotacao"]
      );
    } catch (e) {
      console.warn("[QS] pós-cotação falhou:", e);
      failures.push("a cotação foi criada, mas a atividade/lead não foram atualizados — confira a fila");
    }
    if (failures.length > 0) notifyError(`Cotação registrada com pendências: ${failures.join("; ")}.`);
    else notifySuccess(resp ? `Cotação de ${leadName} repassada para ${resp.name}.` : `Cotação de ${leadName} registrada — está no quadro de Cotações.`);
    setLeads((prev) => prev.map((l): Lead => (l.id === leadId ? { ...l, status: "ganho" } : l)));
    setTasks((prev) => prev.filter((t) => t.lead_id !== leadId));
    setActiveTaskId(null);
    setObsText("");
    setSavingMeeting(false);
    setMeetingFor(null);
    refreshCounts();
  }

  async function handleConfirmMeeting() {
    if (!meetingFor) return;
    if (!meeting.dataHora) return;
    // Produto (Bruno, 06/11): obrigatório — é a métrica de demanda SDR → closer.
    const problemaProduto = problemaDaEscolha(produtoEsc);
    if (problemaProduto) {
      notifyError(problemaProduto);
      return;
    }
    // O e-mail passou a ser obrigatório: sem ele o convite do Google não chega no
    // cliente, e o link do Meet fica só com o closer. Em 05/08 eram 6 das 17
    // reuniões da base sem e-mail nenhum.
    if (!emailValido(meeting.emailCliente)) {
      notifyError("Informe o e-mail do cliente — é por ele que o convite do Google Meet é enviado.");
      return;
    }
    // Temperatura do SDR (Bruno, 05/11): obrigatória — é por ela que o closer
    // sabe quem atender primeiro.
    if (!meeting.temperaturaSdr) {
      notifyError("Escolha a temperatura do SDR (Quente, Morno ou Frio).");
      return;
    }
    // O ID DO BITRIX (Bruno, 01/09). Sem vínculo com o negócio a reunião nasce
    // órfã: fica no QS e o card nunca se mexe — foi o caso da Beatrice Bessa,
    // que não deu erro nenhum porque não houve tentativa. O `createMeeting`
    // recusa de qualquer jeito; aqui a gente diz antes, com o campo do lado.
    const leadDaVez = leads.find((l) => l.id === meetingFor.leadId);
    // Digitar o ID é declarar que ESTE card é o do negócio: a reunião nasce
    // aqui, e o vínculo vem pra cá se estava em outro card.
    if (!somenteDigitos(leadDaVez?.bitrix_id)) {
      const idLimpo = somenteDigitos(meeting.bitrixId);
      if (!idLimpo) {
        notifyError("Preencha o ID do negócio no Bitrix — só os números, sem o #.");
        return;
      }
      const r = await vincularCardAoBitrix(meetingFor.leadId, idLimpo);
      if (!r.ok) {
        notifyError(r.error);
        return;
      }
      if (r.vinculo.moveuDe) {
        notifySuccess(
          `O negócio ${idLimpo} estava em outro card` +
          (r.vinculo.moveuDe.nome ? ` ("${r.vinculo.moveuDe.nome}")` : "") +
          " e passou para este."
        );
      }
    }
    // O horário é conferido contra a agenda do closer ANTES de gravar (janela de
    // atendimento, bloqueio, antecedência, choque). O banco só barra o choque.
    const inicio = new Date(meeting.dataHora);
    // Confere a duração ESCOLHIDA: com 60 fixo, uma reunião de 1h30 passava na
    // validação e só batia no choque do banco (ou pior, entrava por cima da
    // reunião seguinte quando o intervalo entre elas era maior que uma hora).
    // QUEM ATENDE é decidido aqui, com a agenda buscada de novo (02/12/2026).
    // Substitui a conferência do closer escolhido no select: escolherEspecialista
    // só devolve alguém que está livre nesse horário.
    // FORA DO HORÁRIO (04/12/2026, 0493): SDR marcando 1h+ fora da janela
    // comercial ou no fim de semana vira PEDIDO pro gestor aprovar.
    const pedeAprovacao = !coordena(currentUser, "comercial") && currentUser?.role !== "closer";
    const pedido = pedeAprovacao ? await precisaAprovacao(inicio) : null;
    let especialista: { id: string; name: string };
    // RODÍZIO (0505): só o SDR entra na fila; o que closer/gestor marcam não conta.
    let rodizio: { fila: FilaRodizio; daVezId: string | null; motivo: string } | null = null;
    if (indicacaoGanho?.closerId) {
      const livre = await closerFixoLivre(indicacaoGanho.closerId, inicio, meeting.duracaoMin);
      if (!livre.ok) {
        notifyError(livre.error);
        return;
      }
      especialista = { id: indicacaoGanho.closerId, name: indicacaoGanho.closerNome ?? "Especialista" };
    } else {
      const escolha = await escolherEspecialista(inicio, meeting.duracaoMin, { fila: pedeAprovacao ? filaDoProduto(produtoEsc.tipo) : undefined });
      if (!escolha.ok) {
        notifyError(`${escolha.error} (A reunião ocupa ${meeting.duracaoMin} min.)`);
        return;
      }
      especialista = escolha.especialista;
      rodizio = escolha.rodizio;
    }
    setSavingMeeting(true);
    const { taskId, leadId, leadName } = meetingFor;
    const currentTask = tasks.find((t) => t.id === taskId);
    const obs = obsText.trim();
    const agendadoPor = currentUser?.name ?? null;
    const resumo = [
      agendadoPor && `Agendado por: ${agendadoPor}`,
      `Responsável: ${especialista.name} (definido pelo sistema)`,
      meeting.emailCliente && `E-mail: ${meeting.emailCliente}`,
      meeting.dataAgendamento && `Data do agendamento: ${meeting.dataAgendamento}`,
      obs && `Observações: ${obs}`,
    ].filter(Boolean).join(" · ");
    // Item 7 (Sprint 4): cada passo secundário é MEDIDO — falha não some mais em
    // silêncio (as tarefas "ressuscitavam" no refresh de 60s sem explicação).
    const failures: string[] = [];
    let linkDoMeet: string | null = null;
    let avisoAgenda: string | null = null;
    try {
      // O closer_id vem direto do select (a lista é montada a partir dos closers
      // reais), então não há mais tradução por nome — nem homônimo, nem "não
      // casou o nome e a reunião nasceu sem closer".
      const closerId = especialista.id;
      // A reunião do Ganho nasce pelo serviço central: é ele que cria a atividade
      // de confirmação e avisa o Bitrix (o aviso separado que existia aqui saiu,
      // senão o negócio receberia o evento "reuniao" duas vezes).
      const res = await createMeeting({
        lead_id: meetingFor.leadId,
        lead_name: leadName,
        lead_bitrix_id: leads.find((l) => l.id === leadId)?.bitrix_id ?? null,
        lead_email: meeting.emailCliente || null,
        cadence_id: leads.find((l) => l.id === leadId)?.cadence_id ?? null,
        owner_id: currentUser?.id ?? null,
        owner_name: agendadoPor,
        closer_id: closerId,
        closer_name: especialista.name,
        // O produto vira o titulo: e ele que vai pro card do Bitrix e pro
        // convite do Google. Sem produto, cai no nome generico de antes.
        title: tituloDoProduto(produtoEsc, expedicoesAVenda) || `Reunião — ${leadName}`,
        produto: produtoEsc.tipo,
        desfecho_sdr: "agendou",
        expedicao_id: produtoEsc.tipo === "expedicao" ? produtoEsc.expedicaoId : null,
        scheduled_at: new Date(meeting.dataHora),
        duration_min: meeting.duracaoMin,
        location: "Google Meet",
        notes: resumo,
        booking_date: meeting.dataAgendamento || null,
        temperatura_sdr: meeting.temperaturaSdr || null,
        aguardandoAprovacao: pedido,
        rodizio,
      });
      // A REUNIÃO É O FATO CENTRAL DO GANHO — se ela não gravou, nada mais pode
      // acontecer. Antes o erro só entrava numa lista de avisos e o fluxo seguia:
      // concluía a tarefa, marcava o lead como ganho e encerrava as demais
      // atividades. Sobrava um lead "ganho" sem reunião nenhuma, fora da fila de
      // todo mundo — o cliente aparecia e não tinha ninguém do outro lado.
      // Agora aborta e devolve o modal, com os dados preservados.
      if (!res.ok) {
        console.warn("[QS] insert da reunião do ganho falhou:", res.error);
        setSavingMeeting(false);
        notifyError(
          res.conflict
            ? "Esse horário acabou de ser ocupado. Escolha outro horário — nada foi alterado."
            : `A reunião não pôde ser registrada (${res.error}). Nada foi alterado — tente de novo.`
        );
        return;
      }
      void salvarIndicacaoNoLead(leadId, indicacaoGanho);
      // PEDIDO fora do horário: horário segurado, e só. A atividade continua
      // na fila e o lead continua do SDR até o gestor responder — aprovado,
      // a reunião segue o caminho normal (Bitrix, Meet, lead pro especialista);
      // recusado, o SDR recebe o aviso e remarca daqui mesmo.
      if (res.pendente) {
        if (meeting.emailCliente) {
          await supabase.from("qs_leads").update({ email: meeting.emailCliente }).eq("id", leadId);
        }
        await persistObservation(leadId, `Pedido de agendamento (${pedido}) enviado ao gestor — ${meeting.dataHora}. ${resumo}`, ["reuniao"]);
        notifySuccess(`${pedido}: pedido enviado ao gestor. O horário fica segurado e você recebe um aviso quando ele responder.`);
        setSavingMeeting(false);
        setMeetingFor(null);
        setIndicacaoGanho(null);
        return;
      }
      // ── Google Meet automático ────────────────────────────────────────────
      // A reunião JÁ está gravada aqui; o evento no Google é o passo seguinte,
      // não uma condição. Por isso nada abaixo pode abortar o Ganho: integração
      // desligada não diz nada, e falha vira aviso — a reunião continua de pé e
      // o SDR pode mandar o link na mão.
      if (res.meeting?.id) {
        const meet = await criarEvento({ meetingId: res.meeting.id });
        // Guardado pra tela de sucesso: é este link que o SDR manda no WhatsApp.
        // Antes ele existia por meio segundo (só pra escrever o texto do toast) e
        // era jogado fora — o SDR tinha que ir em Reuniões buscar de novo.
        linkDoMeet = meet.meetLink ?? null;
        // O MOTIVO, sempre — não só quando a integração está desligada. Antes a
        // tela mostrava "o evento não foi criado" sem dizer por quê, e o banco
        // ficava vazio quando a falha acontecia AQUI no navegador (sessão, rede),
        // porque nesse caso a rota nem chega a ser chamada pra gravar o erro.
        if (!meet.ok) {
          avisoAgenda = meet.desligado
            ? "A agenda do Google está desligada — esta reunião ficou sem sala."
            : `O Google recusou: ${meet.aviso ?? "motivo desconhecido"}.`;
          // Rede de segurança: grava o motivo na reunião mesmo quando a falha foi
          // no navegador. É o que transforma "não funcionou" em "não funcionou
          // por isto" sem depender de alguém estar com o DevTools aberto.
          void supabase
            .from("qs_meetings")
            .update({ calendar_error: `[app] ${meet.aviso ?? "falha ao chamar /api/agenda-meet"}`.slice(0, 300) })
            .eq("id", res.meeting.id);
        }
        if (meet.ok && meet.meetLink) {
          // O aviso de reunião ao Bitrix saiu dentro do createMeeting, antes de
          // a sala existir. Este segundo disparo completa o card com o link.
          avisarBitrixDaSala(res.meeting, {
            bitrix_id: leads.find((l) => l.id === leadId)?.bitrix_id,
            lead_name: leadName,
            link: meet.meetLink,
          });
          if (meet.convidadosDescartados?.length) {
            // E-mail malformado faria o Google recusar o evento inteiro, então o
            // n8n descarta e segue. Quem agendou precisa saber quem NÃO foi
            // convidado — senão o cliente simplesmente não recebe e ninguém nota.
            failures.push(`e-mail inválido não convidado: ${meet.convidadosDescartados.join(", ")}`);
          }
        } else if (meet.ok && meet.semMeet) {
          // Evento criado, mas o Google não devolveu sala: a reunião vale, só não
          // tem link. Avisar é melhor do que o SDR descobrir na hora da reunião.
          failures.push("o evento foi criado no Google, mas SEM sala do Meet — mande o link na mão");
        } else if (!meet.ok) {
          // `desligado` (501) também entra aqui agora. Antes era o único caso
          // silencioso — e foi exatamente por onde três reuniões reais passaram
          // sem sala, sem aviso na tela e sem erro gravado no banco.
          failures.push(`o convite do Google não foi criado (${meet.aviso}) — mande o link da reunião na mão`);
        }
      }

      if (meeting.emailCliente) {
        const { error: mailErr } = await supabase.from("qs_leads").update({ email: meeting.emailCliente }).eq("id", leadId);
        if (mailErr) {
          console.warn("[QS] e-mail do lead não atualizado:", mailErr);
          failures.push("o e-mail do lead não foi atualizado");
        }
      }
      // completeTask é no-op se a tarefa já foi concluída (caminho "com avanço");
      // erro REAL de gravação ele mesmo notifica lá dentro.
      await completeTask(taskId, "ganho");
      // Ganho do lead MEDIDO (.select): sob RLS a recusa é silenciosa (0 linhas).
      // `closed_value` NÃO é preenchido aqui: neste ponto o SDR está agendando uma
      // reunião, não fechando venda — o valor ainda não existe. A coluna continua
      // no banco e deve ser preenchida no desfecho da reunião, pelo closer.
      const { data: wonRows, error: wonErr } = await supabase
        .from("qs_leads").update({ status: "ganho" }).eq("id", leadId).select("id");
      if (wonErr || !wonRows || wonRows.length === 0) {
        console.warn("[QS] lead não marcado como ganho:", wonErr);
        failures.push("o lead NÃO foi marcado como ganho — marque pelo perfil do lead");
      }
      if (currentTask) {
        const okClose = await closeRemainingLeadTasks(leadId, taskId, "Lead ganho — reunião agendada");
        if (!okClose) failures.push("as demais atividades do lead não foram encerradas (podem reaparecer na fila)");
      }
      await persistObservation(leadId, `Ganho — reunião agendada para ${meeting.dataHora}. ${resumo}`, ["bitrix", "ganho", "reuniao"]);
      // O evento "reuniao" pro Bitrix (que move o negócio pra "Reunião agendada")
      // sai do createMeeting acima — não se repete aqui.
    } catch (e) {
      console.warn("[QS] falha ao registrar a reunião do ganho:", e);
      notifyError("Não foi possível registrar a reunião — confira em Reuniões antes de seguir.");
    }
    // Um aviso só, listando exatamente o que falhou (em vez de silêncio).
    if (failures.length > 0) {
      notifyError(`Ganho registrado com pendências: ${failures.join("; ")}.`);
    }
    // O lead (e a conversa de WhatsApp) passa pro especialista — POR ÚLTIMO,
    // depois de TODAS as gravações do SDR: transferido, a RLS recusaria o
    // update de status/notas dele (ele deixa de ser o dono).
    await transferirLeadProCloser(leadId, especialista.id, especialista.name);

    setLeads((prev) => prev.map((l): Lead => l.id === leadId ? { ...l, status: "ganho" } : l));
    setTasks((prev) => prev.filter((t) => t.lead_id !== leadId));
    setActiveTaskId(null);
    setObsText("");
    setSavingMeeting(false);
    setMeetingFor(null);
    setIndicacaoGanho(null);
    refreshCounts();
    // A tela de sucesso substitui o toast: o link do Meet fica À VISTA, com
    // "Copiar" e "Abrir conversa". Fechar com um toast obrigava o SDR a ir em
    // Reuniões buscar o link — 5 passos, com o cliente já desligado.
    const leadDoGanho = leads.find((l) => l.id === leadId);
    setMeetingDone({
      leadId,
      leadName,
      leadPhone: leadDoGanho?.phone ?? null,
      leadOwnerId: leadDoGanho?.owner_id ?? null,
      quando: new Date(meeting.dataHora),
      closerNome: especialista.name,
      emailCliente: meeting.emailCliente,
      meetLink: linkDoMeet,
      aviso: avisoAgenda,
    });
  }

  /**
   * Mensagem pronta pro WhatsApp — o SDR ajusta se quiser antes de mandar.
   *
   * O texto pode ser trocado SEM deploy: chave `wa_convite_template` em
   * qs_settings (mesmo padrão de sal_motivos), com {nome}, {data}, {hora} e
   * {link}. Sem a chave, vale o texto padrão daqui.
   */
  async function textoDoConvite(d: MeetingDone): Promise<string> {
    const primeiro = (d.leadName || "").trim().split(/\s+/)[0] || "tudo bem";
    const data = d.quando.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" });
    const hora = `${String(d.quando.getHours()).padStart(2, "0")}:${String(d.quando.getMinutes()).padStart(2, "0")}`;
    let tpl: string | null = null;
    try {
      tpl = await getSetting<string>("wa_convite_template");
    } catch { /* sem setting: usa o padrão */ }
    if (tpl && tpl.trim()) {
      return tpl
        .replace(/\{nome\}/gi, primeiro)
        .replace(/\{data\}/gi, data)
        .replace(/\{hora\}/gi, hora)
        .replace(/\{link\}/gi, d.meetLink ?? "");
    }
    return [
      `Oi ${primeiro}! Confirmando nossa conversa: sua reunião ficou para ${data}, às ${hora}.`,
      d.meetLink ? `\nÉ por aqui: ${d.meetLink}` : "",
      `\nQualquer coisa é só me chamar por aqui. Até lá!`,
    ].join("");
  }

  async function copiarLink(d: MeetingDone) {
    if (!d.meetLink) return;
    try {
      await navigator.clipboard.writeText(d.meetLink);
      setLinkCopiado(true);
      setTimeout(() => setLinkCopiado(false), 2200);
    } catch {
      notifyError("Não consegui copiar — selecione o link e copie na mão.");
    }
  }

  /** Fecha o sucesso e abre a conversa do lead com a mensagem já escrita. */
  async function abrirConversaComConvite(d: MeetingDone) {
    const texto = await textoDoConvite(d);
    // Copia junto: se o dock não conseguir pré-preencher (provider antigo por
    // iframe), o SDR só dá Ctrl+V em vez de digitar tudo de novo.
    try { await navigator.clipboard.writeText(texto); } catch { /* sem clipboard: segue */ }
    // MODO APARELHO: o convite vai pro WhatsApp do celular, já escrito.
    // (O clipboard acima continua valendo como rede de segurança — se o app
    // ignorar o ?text= por algum motivo, o texto está a um "colar" de distância.)
    if (modoApp) {
      abrirNoApp({
        leadId: d.leadId,
        name: d.leadName,
        phone: d.leadPhone,
        ownerId: d.leadOwnerId,
        texto,
      });
      setMeetingDone(null);
      return;
    }
    chatDock.openForLead({
      leadId: d.leadId,
      name: d.leadName,
      phone: d.leadPhone,
      ownerId: d.leadOwnerId,
      draft: texto,
    });
    setMeetingDone(null);
  }

  // Cria a atividade extra e aplica a REGRA: encerra todas as outras tarefas
  // pendentes do lead — ele fica só com a extra (destacada em azul).
  async function handleSaveExtra() {
    if (!extraTask.lead_id || !extraTask.date) return;
    setSavingExtra(true);
    const [h, m] = extraTask.time.split(":").map(Number);
    // Monta a data no FUSO LOCAL: `new Date("YYYY-MM-DD")` interpreta como meia-noite
    // UTC (= 21h do dia ANTERIOR no Brasil) e o retorno "de amanhã" nascia hoje, atrasado.
    const [yy, mo, dd] = extraTask.date.split("-").map(Number);
    const scheduled = new Date(yy, (mo || 1) - 1, dd || 1, h || 9, m || 0, 0, 0);
    const lead = leads.find((l) => l.id === extraTask.lead_id);
    // "Pediu retorno" é MAIS UMA atividade do FUP (decisão do Bruno): herda a
    // contagem de tentativas da tarefa de origem — antes nascia sem tag e o
    // contador voltava pra 1, apagando o histórico do FUP.
    const originTask = extraFromTaskId ? tasks.find((t) => t.id === extraFromTaskId) : null;
    const extraTags = originTask ? ["follow-up", "retorno", `tentativa:${getAttemptCount(originTask) + 1}`] : [];
    const { data, error: extraError } = await supabase.from("qs_tasks").insert({
      lead_id: extraTask.lead_id,
      cadence_id: lead?.cadence_id || null,
      owner_id: currentUser?.id || null,
      channel_type: extraTask.channel_type,
      priority: "alta",
      scheduled_at: scheduled.toISOString(),
      status: "pendente",
      is_extra: true,
      notes: extraTask.notes || null,
      tags: extraTags,
    }).select().single();
    const extra = (data as Task | null) ?? null;

    // A extra NÃO foi criada? Aborta TUDO aqui — antes o código seguia e ignorava
    // as outras tarefas do lead, deixando-o órfão de atividades sem nenhum aviso.
    if (extraError || !extra) {
      console.warn("[QS] falha ao criar atividade extra:", extraError);
      notifyError("Não foi possível criar a atividade extra — nada foi alterado. Tente novamente.");
      setSavingExtra(false);
      return;
    }

    // REGRA: encerra as demais tarefas pendentes/atrasadas do lead (menos a extra e a de origem).
    // MEDIDO (item 7 da Sprint 4): se o banco recusar, as tarefas "ressuscitavam" no
    // refresh de 60s sem aviso nenhum — agora o SDR fica sabendo na hora.
    // EXCEÇÃO (26/10): a ligação que o CLIENTE marcou (tag `ligacao-agendada`) fica.
    // É um horário combinado com ele — a regra fechava a ligação e soltava a reserva
    // na agenda do SDR (8 do Victor Hugo e 6 da Yanca sumiram assim). Filtro em JS,
    // não `.not("tags","cs",...)`: com tags null o NOT daria null e a tarefa escaparia.
    const exclude = new Set([extra.id, extraFromTaskId].filter(Boolean) as string[]);
    let closeErr: unknown = null;
    const { data: abertas, error: listErr } = await supabase.from("qs_tasks")
      .select("id, tags").eq("lead_id", extraTask.lead_id).in("status", ["pendente", "atrasada"]);
    if (listErr) closeErr = listErr;
    const fechar = ((abertas as { id: string; tags: string[] | null }[] | null) ?? [])
      .filter((t) => !exclude.has(t.id) && !(t.tags ?? []).includes("ligacao-agendada"))
      .map((t) => t.id);
    if (!closeErr && fechar.length) {
      const { error } = await supabase.from("qs_tasks")
        .update({ status: "ignorada", skip_reason: "Substituída por atividade extra" })
        .in("id", fechar).in("status", ["pendente", "atrasada"]);
      closeErr = error;
    }
    if (closeErr) {
      console.warn("[QS] falha ao encerrar as demais tarefas do lead:", closeErr);
      notifyError("A atividade extra foi criada, mas as OUTRAS atividades do lead não foram encerradas — elas podem continuar na fila.");
    }

    // Se veio de "Pediu retorno", conclui a tarefa original + registra pro Bitrix.
    // completeTask devolve null quando NÃO gravou (erro real ele mesmo notifica;
    // null também cobre o no-op de "já concluída") — avisamos pro SDR conferir.
    const fromRetorno = extraFromTaskId;
    if (fromRetorno) {
      const done = await completeTask(fromRetorno, "atendeu");
      if (!done) {
        console.warn("[QS] retorno agendado, mas a atividade de origem não foi concluída agora:", fromRetorno);
        notifyError("O retorno foi agendado, mas a atividade de origem não foi concluída agora (pode já ter sido finalizada) — confira a fila.");
      }
      await persistObservation(extraTask.lead_id, `Pediu retorno — atividade extra agendada para ${extraTask.date} ${extraTask.time}.${obsText.trim() ? " " + obsText.trim() : ""}`, ["bitrix", "retorno"]);
      // "Pediu retorno" é contato feito: o negócio sai de Novo lead no Bitrix.
      notifyBitrix("primeiro-contato", {
        lead_id: extraTask.lead_id,
        bitrix_id: lead?.bitrix_id,
        full_name: lead?.full_name,
        canal: CHANNEL_LABELS[extraTask.channel_type],
        desfecho: "Pediu retorno",
        alcancou: true,
        sdr: currentUser?.name ?? null,
      });
    }

    setSavingExtra(false);
    if (extra) {
      // Estado local: o lead fica só com a extra
      setTasks((prev) => [...prev.filter((t) => t.lead_id !== extraTask.lead_id), extra]);
      setShowExtraTaskModal(false);
      setExtraFromTaskId(null);
      setActiveTaskId(null);
      setObsText("");
      setExtraTask({ lead_id: "", channel_type: "ligacao", date: "", time: "09:00", notes: "", _searchText: "" });
      if (fromRetorno) refreshCounts();
      showToast(fromRetorno ? "Retorno agendado — atividade extra criada" : "Atividade extra criada");
    }
  }

  // "Pediu retorno" abre o modal de atividade extra já preenchido pro lead.
  function openExtraFromRetorno(task: Task) {
    const lead = getLeadForTask(task);
    // Próximo dia ÚTIL (Horário de Trabalho = verdade absoluta ∩ execution_weekdays)
    // no horário de início do expediente — o "amanhã 09:00" fixo caía no fim de
    // semana e o retorno amanhecia atrasado (mesma regra do insertFollowUp). O SDR
    // ainda pode trocar data/hora no modal (inclusive marcar fim de semana à mão).
    const allowed = scheduleWeekdays(workHours, getCadenceForTask(task)?.execution_weekdays);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    const d = nextWorkMoment(workHours, nextExecutionDay(tomorrow, allowed));
    const yyyy = d.getFullYear(), mm = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0"), mi = String(d.getMinutes()).padStart(2, "0");
    setExtraTask({
      lead_id: task.lead_id,
      channel_type: task.channel_type,
      date: `${yyyy}-${mm}-${dd}`,
      time: `${hh}:${mi}`,
      notes: obsText.trim() || "Retorno solicitado pelo lead",
      _searchText: (lead?.full_name ?? "Lead") + (lead?.company_name ? ` · ${lead.company_name}` : ""),
    });
    setExtraFromTaskId(task.id);
    setPendingResult(null);
    setShowExtraTaskModal(true);
  }

  // ── Sprint 4 — itens 1/3/5/6: adiar, editar, excluir extra, roteiro ────────

  // ADIA a tarefa mantendo o horário: "amanhã" ou "próximo dia útil" (calendário
  // central nextExecutionDay — respeita os execution_weekdays da cadência).
  // Gravação MEDIDA em updateOpenTask; `reasonNote` registra o motivo nas notas
  // (usado pelos motivos de pulo que REAGENDAM em vez de matar — item 5).
  async function postponeTask(task: Task, mode: "amanha" | "dia_util", reasonNote?: string) {
    setTaskMenuOpen(false);
    const base = new Date(task.scheduled_at);
    const target = new Date();
    target.setDate(target.getDate() + 1);
    target.setHours(base.getHours(), base.getMinutes(), 0, 0);
    // Horário de Trabalho = verdade absoluta: nem "amanhã" nem "próximo dia útil"
    // podem cair no fim de semana / fora do expediente. "amanhã" mantém o horário
    // (clampado à janela); "dia útil" respeita o expediente ∩ execution_weekdays.
    const next = mode === "dia_util"
      ? clampToWorkWindow(workHours, nextExecutionDay(target, scheduleWeekdays(workHours, getCadenceForTask(task)?.execution_weekdays)))
      : nextWorkMoment(workHours, target);
    const patch: Partial<Pick<Task, "scheduled_at" | "notes">> = { scheduled_at: next.toISOString() };
    if (reasonNote) patch.notes = task.notes ? `${task.notes} · ${reasonNote}` : reasonNote;
    const updated = await updateOpenTask(task.id, patch);
    if (!updated) return; // updateOpenTask já avisou
    setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
    setActiveTaskId(null);
    const when = next.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    showToast(reasonNote ? `Atividade reagendada para ${when} — ${reasonNote}` : `Atividade adiada para ${when}`);
  }

  // Abre a edição inline (data/horário/canal/notas) pré-preenchida com a tarefa.
  function openEditTask(task: Task) {
    const d = new Date(task.scheduled_at);
    setEditDraft({
      date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
      channel: task.channel_type,
      notes: task.notes ?? "",
    });
    setEditFor(task.id);
    setTaskMenuOpen(false);
  }

  async function handleSaveEdit(task: Task) {
    if (!editDraft.date || savingEdit) return;
    setSavingEdit(true);
    try {
      // Data no FUSO LOCAL (mesma regra do modal de extra — new Date("YYYY-MM-DD")
      // seria meia-noite UTC = dia anterior no Brasil).
      const [yy, mo, dd] = editDraft.date.split("-").map(Number);
      const [h, m] = editDraft.time.split(":").map(Number);
      const scheduled = new Date(yy, (mo || 1) - 1, dd || 1, h || 9, m || 0, 0, 0);
      const updated = await updateOpenTask(task.id, {
        scheduled_at: scheduled.toISOString(),
        channel_type: editDraft.channel,
        notes: editDraft.notes.trim() || null,
      });
      if (!updated) return; // updateOpenTask já avisou
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
      setEditFor(null);
      showToast("Atividade atualizada");
    } finally {
      setSavingEdit(false);
    }
  }

  // Exclui uma atividade EXTRA criada errada (item 3) — só is_extra, com confirmação.
  async function handleDeleteExtra(task: Task) {
    setTaskMenuOpen(false);
    if (!task.is_extra) return;
    const leadName = getLeadForTask(task)?.full_name || "o lead";
    if (!window.confirm(`Excluir a atividade extra de ${leadName}? Essa ação não tem volta.`)) return;
    const ok = await deleteExtraTask(task.id);
    if (!ok) return; // deleteExtraTask já avisou
    setTasks((prev) => prev.filter((t) => t.id !== task.id));
    setActiveTaskId(null);
    showToast("Atividade extra excluída");
  }

  // Roteiro (script_text) da atividade da cadência que casa com a tarefa (item 6).
  // Match: cadência + canal; desempate por horário (HH:MM) e depois pelo dia do plano.
  function getScriptForTask(task: Task): string | null {
    if (!task.cadence_id) return null;
    let cands = cadenceScripts.filter(
      (s) => s.cadence_id === task.cadence_id && s.channel_type === task.channel_type
    );
    if (cands.length === 0) return null;
    if (cands.length > 1) {
      const d = new Date(task.scheduled_at);
      const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      const byTime = cands.filter((s) => (s.scheduled_time || "").slice(0, 5) === hhmm);
      if (byTime.length > 0) cands = byTime;
      if (cands.length > 1) {
        const day = classifyTask(task).fupDay;
        const byDay = cands.filter((s) => s.day_number === day);
        if (byDay.length > 0) cands = byDay;
      }
    }
    return cands[0]?.script_text ?? null;
  }

  // WhatsApp da tarefa: abre a conversa com o roteiro (se houver) já escrito.
  function openWhatsAppForTask(task: Task, lead: Lead | undefined | null) {
    if (!lead) return;
    const script = task.channel_type === "whatsapp" ? getScriptForTask(task) : null;
    const texto = script ? fillTemplate(script, { name: lead.full_name, segment: lead.segment, sdr: lead.owner?.name ?? currentUser?.name }) : null;

    // MODO APARELHO: um clique só, e ele termina dentro da conversa do lead no
    // WhatsApp do celular — com o roteiro já digitado. Não passa por modal: o
    // caminho antigo (dock com o texto pronto) também era um clique, e trocar
    // um clique por dois seria cobrar do SDR o preço da API ter caído.
    if (modoApp) {
      abrirNoApp({
        leadId: lead.id,
        name: lead.full_name ?? lead.first_name ?? null,
        phone: lead.phone ?? null,
        ownerId: lead.owner_id ?? null,
        texto,
      });
      return;
    }

    // Abre a conversa do lead aqui dentro, já com o roteiro no campo de
    // mensagem. Zero tempo procurando o contato no WhatsApp.
    openWhatsApp(lead, texto);
  }

  // Filter logic
  /**
   * A REGRA DE "ESSA ATIVIDADE PODE APARECER?", EM UM LUGAR SÓ.
   *
   * Ela nasceu duplicada e a duplicata custou caro: a FILA escondia a atividade
   * de "Ligar no WhatsApp" de quem não autorizou, mas os CONTADORES eram
   * calculados direto de `tasks` e continuavam somando as mesmas atividades. O
   * time via "Atrasadas: 515", clicava, e encontrava uma lista curta — cobrado
   * por trabalho que não aparece e que a Meta não deixa fazer.
   *
   * Contador e lista têm que responder à MESMA pergunta. Por isso a regra é uma
   * função só, usada nos dois, e não uma linha repetida em dois `filter`.
   */
  const atividadeVisivel = useCallback((t: Task, lead: Lead | undefined) => {
    if (t.channel_type !== "ligacao_whatsapp") return true;
    // MODO APARELHO: a ligação sai do celular do SDR, não da Cloud API — a
    // autorização que a Meta exige simplesmente não se aplica. Continuar
    // escondendo essas atividades seria sumir com trabalho executável por causa
    // de uma regra de um canal que não está mais em uso.
    if (modoApp) return true;
    // `normalizePhoneBR` e não os dígitos crus: as chaves da tabela têm DDI, e
    // comparar "11992221156" com "5511992221156" dava sempre "não conheço" —
    // o lead voltava pra fila por engano.
    const p = permissoes.get(normalizePhoneBR(lead?.phone));
    if (!p) return true;                 // não sei = deixa passar
    return permissaoVale(p);
  }, [permissoes, modoApp]);

  const filteredTodas = useMemo(() => {
    let filtered = [...tasks];

    // Guard: tarefas de leads já encerrados (ganho/perdido) não aparecem na fila.
    // Exceções — tarefas que nascem JUSTAMENTE depois do encerramento:
    //   re_contato  → lead perdido de propósito, a tarefa aparece quando a data chega;
    //   confirmar / desfecho → cobranças de reunião (ganho no QS = reunião agendada,
    //     então TODA cobrança de confirmação/desfecho vive num lead "ganho").
    //     Medido em 13/08: 48 'desfecho' + 31 'confirmar' abertas e invisíveis —
    //     a causa-código das reuniões vencidas sem desfecho.
    filtered = filtered.filter((t) => tarefaVisivelNaFila(t, getLeadForTask(t)?.status));

    // ── LIGAÇÃO DE WHATSAPP SÓ APARECE PRA QUEM AUTORIZOU (Bruno, 01/09) ────
    //
    // A Meta exige autorização do cliente pra ligar. Uma atividade "Ligar no
    // WhatsApp" num lead que não autorizou é trabalho que não pode ser feito: o
    // SDR clica, libera o microfone, espera, e leva 138006 na cara.
    //
    // ESCONDE SÓ QUANDO SABE QUE NÃO PODE. Não saber deixa passar — a mesma
    // regra do botão, e aqui ela é ainda mais importante: esconder por engano é
    // sumir com trabalho legítimo da fila de alguém.
    //
    // O que fica escondido é CONTADO e mostrado acima da fila. Tarefa pendente
    // que some sem deixar rastro é como nasceram as 48 'desfecho' e 31
    // 'confirmar' invisíveis de 13/08 — o defeito não pode ser reintroduzido
    // pela porta da frente.
    filtered = filtered.filter((t) => atividadeVisivel(t, getLeadForTask(t)));

    // Role-based filtering: SDR only sees their own tasks
    if (currentUser && !canSeeAllData(currentUser)) {
      filtered = filtered.filter((t) => t.owner_id === currentUser.id);
    }

    // Só o que é pra HOJE (ou atrasado). As atividades de dias FUTUROS da cadência
    // ficam guardadas e só entram na fila quando o dia chega — não poluem o hoje.
    const endOfToday = new Date(); endOfToday.setHours(23, 59, 59, 999);
    const endMs = endOfToday.getTime();
    filtered = filtered.filter((t) => new Date(t.scheduled_at).getTime() <= endMs);

    // "Atrasada" é DERIVADA da data (venceu em dia ÚTIL anterior) — o status
    // 'atrasada' nunca é gravado pelo sistema. Régua por dia útil (2026-07-24):
    // a tarefa de sexta não vira "atrasada falsa" no sábado/domingo.
    const isOverdue = (t: Task) => workdaysBetween(workHours, new Date(t.scheduled_at), new Date()) >= 1;
    if (statusFilter === "extras") {
      filtered = filtered.filter((t) => t.is_extra);
    } else if (statusFilter === "para_hoje") {
      filtered = filtered.filter((t) => !isOverdue(t));
    } else if (statusFilter === "atrasadas") {
      filtered = filtered.filter(isOverdue);
    }

    // (Filtro "Tipo" removido: a categoria "Novo" foi extinta — todo lead é FUP.)

    if (channelFilter) {
      filtered = filtered.filter((t) => t.channel_type === channelFilter);
    }

    if (priorityFilter) {
      filtered = filtered.filter((t) => t.priority === priorityFilter);
    }

    // ── TEMPERATURA DO LEAD ────────────────────────────────────────────────
    // Mesma fonte do chip do card (getLeadScore → rótulo do Bitrix), pra não
    // existir um lead "Quente" na etiqueta e "Morno" no filtro.
    if (scoreFilter) {
      filtered = filtered.filter((t) => {
        const nivel = getLeadScore(getLeadForTask(t))?.level ?? null;
        return scoreFilter === "sem" ? nivel === null : nivel === scoreFilter;
      });
    }

    if (ownerFilter) {
      filtered = filtered.filter((t) => t.owner_id === ownerFilter);
    }

    if (periodFilter) {
      filtered = filtered.filter((t) => {
        const h = new Date(t.scheduled_at).getHours();
        return periodFilter === "manha" ? h < 12 : h >= 12;
      });
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      const qDigits = q.replace(/\D/g, ""); // telefone busca só por dígitos
      filtered = filtered.filter((t) => {
        const lead = getLeadForTask(t);
        if (!lead) return false;
        return (
          (lead.full_name?.toLowerCase().includes(q)) ||
          (lead.company_name?.toLowerCase().includes(q)) ||
          (lead.email?.toLowerCase().includes(q)) ||
          (qDigits.length >= 4 && (lead.phone ?? "").replace(/\D/g, "").includes(qDigits)) ||
          (lead.bitrix_id?.toLowerCase().includes(q))
        );
      });
    }

    // ── Ordem da fila: MAIS NOVOS PRIMEIRO (item 7) ─────────────────
    // O topo é sempre o lead que chegou mais recentemente. O SDR pode clicar
    // em qualquer lead pra atendê-lo antes (vira o card ativo), mas o padrão
    // prioriza sempre os mais novos.
    const recencyTs = (t: Task): number => {
      const lead = getLeadForTask(t);
      const iso = lead?.arrived_at || lead?.created_at || t.scheduled_at;
      return new Date(iso).getTime();
    };
    const prioRank: Record<PriorityLevel, number> = { alta: 0, media: 1, baixa: 2 };
    filtered.sort((a, b) => {
      const ra = recencyTs(a), rb = recencyTs(b);
      if (ra !== rb) return rb - ra; // desc → mais novo primeiro
      const pa = prioRank[a.priority], pb = prioRank[b.priority];
      if (pa !== pb) return pa - pb; // desempate por prioridade
      return new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime();
    });

    return filtered;
  }, [tasks, leads, cadences, search, statusFilter, channelFilter, priorityFilter, scoreFilter, periodFilter, ownerFilter, currentUser, workHours, atividadeVisivel]);

  // ── ATRASADAS ANTIGAS (Bruno, 27/10) ──────────────────────────────────────
  // Atividade vencida há mais de 14 dias não entra misturada na fila de hoje:
  // vai pra um bloco recolhido no fim. NADA é apagado nem alterado no banco —
  // é só onde ela aparece. A contagem "atrasadas" do topo continua contando
  // todas (com a parte antiga dita ao lado), pra não mudar de significado.
  const filteredTasks = useMemo(() => filteredTodas.filter((t) => !atrasadaAntiga(t)), [filteredTodas]);
  const antigasTasks = useMemo(() => filteredTodas.filter((t) => atrasadaAntiga(t)), [filteredTodas]);
  const [antigasAbertas, setAntigasAbertas] = useState(false);

  // Card "hero" atual (o que o SDR está atendendo) — usado no render E nos atalhos.
  // Uma atividade do bloco de antigas também pode ser atendida (clique nela).
  const heroTaskMemo = useMemo(() => {
    const normais = filteredTasks.filter((t) => !t.is_extra);
    const activeInList = activeTaskId
      ? filteredTasks.find((t) => t.id === activeTaskId) ?? antigasTasks.find((t) => t.id === activeTaskId)
      : undefined;
    return activeInList ?? normais[0];
  }, [filteredTasks, antigasTasks, activeTaskId]);

  // ADIANTA AS RESPOSTAS DOS PRÓXIMOS DA FILA.
  //
  // O bloco de respostas do formulário fica ACIMA do botão de ligar. Se ele
  // chegasse depois da primeira pintura, apareceria empurrando o botão pra
  // baixo no instante em que o SDR vai clicar — o tipo de salto que faz errar o
  // clique. Buscando os próximos enquanto ele atende o atual, o bloco já nasce
  // pronto quando o card troca.
  //
  // Em série e de poucos: cada um é uma pergunta ao Bitrix na primeira vez (o
  // servidor guarda depois), e o portal tem limite de chamadas.
  useEffect(() => {
    const proximos = filteredTasks.slice(0, 4).map((t) => t.lead_id).filter(Boolean);
    if (!proximos.length) return;
    let vivo = true;
    void (async () => {
      for (const leadId of proximos) {
        if (!vivo) return;
        await carregarRespostasDoFormulario(leadId).catch(() => {});
      }
    })();
    return () => { vivo = false; };
  }, [filteredTasks]);

  // ── Atalhos de teclado (item 2 da Sprint Velocidade) ──────────────────────
  // 1 Ganho/Agendou · 2 Pediu retorno · 3 Perdido · 4-7 sem contato ·
  // C concluir · Enter confirma desfecho pendente · N próxima da fila.
  // Só agem com um card na tela e NENHUM campo de texto focado (e sem modal aberto).
  //
  // TUDO que o listener lê vem de REFS atualizadas a cada render (Sprint 4, item
  // 8): o efeito só re-rodava quando filteredTasks mudava, então os handlers
  // capturados viam obsText/tasks VELHOS — a tecla "C" concluía com a observação
  // vazia. Com as refs, o listener sempre chama a versão mais recente.
  const shortcutCtx = useRef<{ hero?: Task; pending: typeof pendingResult; busy: boolean; lossReason: string }>({ hero: undefined, pending: null, busy: false, lossReason: "" });
  shortcutCtx.current = {
    hero: heroTaskMemo,
    pending: pendingResult,
    // classifyFor/editFor/menu também PAUSAM os atalhos (item 10): com a
    // classificação de ligação aberta, "C"/números agiam por baixo do bloco.
    // meetingDone idem: com o modal de sucesso aberto o hero já é o PRÓXIMO
    // lead — um "c" perdido concluía a atividade dele por baixo do modal.
    busy: !!(meetingFor || transferOpen || skipMenuOpen || showExtraTaskModal || showDialer || showNewLeadModal || finalizing || classifyFor || editFor || taskMenuOpen || meetingDone),
    // O Enter precisa do motivo de perda FRESCO (não o do render em que o
    // listener nasceu) pra poder espelhar a regra do botão Finalizar.
    lossReason: pendingLossReason,
  };
  const shortcutFnsRef = useRef({
    conclude: handleConcludeActivity,
    contact: handleContactResult,
    ganho: openMeetingGanho,
    retorno: openExtraFromRetorno,
    select: selectActive,
    filtered: [] as Task[],
  });
  shortcutFnsRef.current = {
    conclude: handleConcludeActivity,
    contact: handleContactResult,
    ganho: openMeetingGanho,
    retorno: openExtraFromRetorno,
    select: selectActive,
    filtered: filteredTasks,
  };
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const { hero, pending, busy, lossReason } = shortcutCtx.current;
      const fns = shortcutFnsRef.current;
      if (!hero || busy || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;

      const k = e.key.toLowerCase();
      const noContact = ["nao_atendeu", "caixa_postal", "numero_errado", "desligou"];
      if (k === "1") { e.preventDefault(); fns.ganho(hero); }
      else if (k === "2") { e.preventDefault(); fns.retorno(hero); }
      else if (k === "3") { e.preventDefault(); setPendingResult({ taskId: hero.id, result: "sem_interesse" }); }
      else if (["4", "5", "6", "7"].includes(k)) { e.preventDefault(); setPendingResult({ taskId: hero.id, result: noContact[Number(k) - 4] }); }
      else if (k === "c") { e.preventDefault(); fns.conclude(hero); }
      else if (k === "enter" && pending && pending.taskId === hero.id) {
        e.preventDefault();
        // Perdido exige MOTIVO — mesma regra do botão Finalizar. Sem esta
        // trava, "3 + Enter" gravava loss_reason_id NULL por baixo do select
        // (medido: 153/465 perdidos sem causa; parte veio deste atalho) e o
        // relatório de motivos de perda ficava cego.
        if (pending.result === "sem_interesse" && !lossReason) {
          notifyError("Escolha o motivo da perda antes de finalizar (Enter).");
          return;
        }
        shortcutCtx.current.busy = true; // anti repetição até o próximo render
        fns.contact(hero.id, pending.result, lossReason || undefined).finally(() => setPendingResult(null));
      }
      else if (k === "n" || k === "arrowright") {
        e.preventDefault();
        // próxima da fila (depois do hero)
        const normais = fns.filtered.filter((t) => !t.is_extra && t.id !== hero.id);
        if (normais[0]) fns.select(normais[0].id);
      }
      else if (k === "escape" && pending) { setPendingResult(null); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Monta UMA vez — o estado fresco chega pelas refs acima (nada de stale closure).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Anuncia o lead do card ativo (hero) sempre que ele muda — presença.
  const heroLeadIdForPresence = heroTaskMemo?.lead_id ?? null;
  useEffect(() => {
    const ch = presenceRef.current;
    if (!ch || !currentUser) return;
    ch.track({ name: currentUser.name, leadId: heroLeadIdForPresence }).catch(() => { /* offline */ });
  }, [heroLeadIdForPresence, currentUser]);

  // ── Desfecho automático pós-ligação (webfone) ─────────────────────────────
  // A chamada terminou → seleciona o card do lead e abre o desfecho. Se não foi
  // atendida, já pré-seleciona "Não atendeu" (o SDR só confirma com Enter).
  // ── Carrega a permissão de todo mundo que está na fila ────────────────────
  // Depende da lista de TELEFONES, não do array de leads: o `leads` muda de
  // identidade a cada refresh do realtime, e refazer a consulta a cada piscada
  // seria varrer a fila inteira sem nada ter mudado.
  const telefonesDaFila = useMemo(
    () => [...new Set(leads.map((l) => normalizePhoneBR(l.phone)).filter((t) => t.length >= 12))].sort().join(","),
    [leads],
  );
  // Telefones que TÊM atividade de "Ligar no WhatsApp" em aberto. Só sobre eles
  // vale gastar uma pergunta à Meta: é a fila desse canal que precisa da
  // resposta, e perguntar pela fila inteira seria pagar caro por informação que
  // ninguém vai usar.
  const telefonesComLigacaoWa = useMemo(() => {
    const ids = new Set(
      tasks
        .filter((t) => t.channel_type === "ligacao_whatsapp" && (t.status === "pendente" || t.status === "atrasada"))
        .map((t) => t.lead_id),
    );
    return [...new Set(
      leads.filter((l) => ids.has(l.id)).map((l) => normalizePhoneBR(l.phone)).filter(Boolean),
    )].sort().join(",");
  }, [tasks, leads]);

  useEffect(() => {
    if (!telefonesDaFila) { setSeiDasPermissoes(true); return; }
    let vivo = true;
    void (async () => {
      const { mapa, leu } = await carregarPermissoes(telefonesDaFila.split(","));
      if (!vivo) return;
      setPermissoes(mapa);
      setSeiDasPermissoes(leu);

      // ── COMPLETA O QUE FALTA, PERGUNTANDO À META ──────────────────────────
      // A tabela nasceu em 01/09: quem autorizou antes disso não tem linha, e
      // sem isto a fila esconderia a atividade de gente que PODE receber
      // ligação — o pior erro possível aqui. Só os desconhecidos, só quem tem
      // atividade desse canal, teto de 25 por vez, e o resultado fica gravado:
      // cada telefone é perguntado uma vez na vida, não a cada carregamento.
      const faltando = telefonesComLigacaoWa
        ? telefonesComLigacaoWa.split(",").filter((t) => !mapa.has(t))
        : [];
      if (!faltando.length || !leu) return;
      const extra = await sincronizarLote(faltando);
      if (!vivo || !extra.size) return;
      setPermissoes((prev) => {
        const m = new Map(prev);
        for (const [wa, v] of extra) {
          m.set(wa, {
            waId: wa, status: v.status, expiraEm: v.expiraEm,
            pedidoEm: null, respondidoEm: null, fonte: "api", confirmado: true,
          });
        }
        return m;
      });
    })();
    return () => { vivo = false; };
  }, [telefonesDaFila, telefonesComLigacaoWa]);

  /**
   * "Posso ligar pra esse AGORA?" — a pergunta do botão.
   *
   * OTIMISTA POR PROJETO: enquanto não sei (consulta não respondeu, ou o
   * telefone nunca apareceu na tabela), devolve `true`. O custo de um falso
   * "pode" é um erro tratado no clique; o de um falso "não pode" é o SDR sem
   * telefone. E a tabela é sempre uma FOTO — a pessoa pode revogar a permissão
   * nas configurações do WhatsApp sem ninguém ser avisado, então a conferência
   * de verdade é a do servidor, na hora de discar.
   */
  const permissaoDoLead = useCallback((phone?: string | null) => {
    const wa = String(phone || "").replace(/\D/g, "");
    const p = permissoes.get(wa) ?? null;
    const sei = seiDasPermissoes && !!p;
    return {
      p,
      sei,
      liberado: sei ? permissaoVale(p) : true,
      validade: validadeEmTexto(p),
      // A Meta só aceita 1 pedido por 24h por pessoa: insistir queima o limite
      // sem chegar a lugar nenhum.
      pedidoRecente: !!p?.pedidoEm && Date.now() - new Date(p.pedidoEm).getTime() < 24 * 3_600_000,
    };
  }, [permissoes, seiDasPermissoes]);

  /** Marca na hora, sem esperar o webhook — o botão tem que reagir ao clique. */
  const anotarPermissao = useCallback((phone: string | null | undefined, patch: Partial<Permissao>) => {
    const wa = String(phone || "").replace(/\D/g, "");
    if (!wa) return;
    setPermissoes((prev) => {
      const m = new Map(prev);
      const atual = m.get(wa);
      m.set(wa, {
        waId: wa, status: "no_permission", expiraEm: null, pedidoEm: null,
        respondidoEm: null, fonte: null, confirmado: false,
        ...(atual ?? {}), ...patch,
      });
      return m;
    });
    setSeiDasPermissoes(true);
  }, []);

  const tasksRef = useRef<Task[]>(tasks);
  tasksRef.current = tasks;
  useEffect(() => {
    // Mesmo desfecho automático pros DOIS caminhos de voz que sobraram:
    // WhatsApp oficial (Cloud API Calling) e o webfone WebRTC da telefonia
    // (VoxFree). O Wavoip saiu em 01/09 — era um BSP paralelo, com o WhatsApp
    // pareado por QR num aparelho deles, e agora a ligação de WhatsApp sai pelo
    // mesmo número oficial que manda a mensagem. Os dois emitem o mesmo
    // CallEndedInfo, e é isso que deixa esta tela não saber por onde a ligação
    // saiu.
    const handleCallEnded = (
      info: { leadId: string | null; phone: string | null; answered: boolean; durationSec: number },
      // POR ONDE a ligação saiu. A tela continua sem saber (o desfecho é o mesmo
      // pros dois caminhos), mas o LOG precisa saber: sem isto todo registro
      // nascia com `provider: null` e a análise de telefonia não conseguia
      // separar a ligação de WhatsApp da ligação comum.
      provider: CallProvider,
    ) => {
      // Loga TODA chamada encerrada (atendida ou não, com ou sem lead) — telemetria
      // fire-and-forget pras análises de telefonia. Vai ANTES do guard de leadId.
      void logCallEnded(info, provider);
      if (!info.leadId) return;
      const task = tasksRef.current.find((t) => t.lead_id === info.leadId && (t.status === "pendente" || t.status === "atrasada"));
      if (!task) return;
      setActiveTaskId(task.id);
      if (!info.answered) {
        setPendingResult({ taskId: task.id, result: "nao_atendeu" });
        setAutoFinish({ taskId: task.id, secs: 10 });
        showToast("Ligação não atendida — concluindo em 10s (ou registre outro desfecho)");
      } else {
        showToast(`Ligação encerrada (${Math.round(info.durationSec / 60)}min) — registre o desfecho`);
      }
      // traz o card pra vista
      scrollHeroIntoView();
    };
    setOnCallEndedWebphone((info) => handleCallEnded(info, "webrtc"));
    setOnCallEndedOficial((info) => handleCallEnded(info, "oficial"));   // WhatsApp oficial (31/08)
    return () => { setOnCallEndedWebphone(null); setOnCallEndedOficial(null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Auto-conclusão da ligação NÃO atendida ────────────────────────────────
  // 10s de contagem; se o SDR não agir, conclui como "Não atendeu" e libera o
  // próximo card. Usa um ref pra sempre chamar o handleContactResult mais atual.
  const finishRef = useRef<(taskId: string) => void>(() => {});
  finishRef.current = async (taskId: string) => {
    if (finalizing) return;
    setFinalizing(true);
    try { await handleContactResult(taskId, "nao_atendeu"); setPendingResult(null); }
    finally { setFinalizing(false); }
  };
  const autoFinishRef = useRef(autoFinish);
  autoFinishRef.current = autoFinish;
  useEffect(() => {
    if (!autoFinish) return;
    if (autoFinish.secs <= 0) {
      const tid = autoFinish.taskId;
      setAutoFinish(null);
      finishRef.current(tid);
      return;
    }
    const id = setTimeout(
      () => setAutoFinish((a) => (a && a.taskId === autoFinish.taskId ? { ...a, secs: a.secs - 1 } : a)),
      1000,
    );
    return () => clearTimeout(id);
  }, [autoFinish]);
  // Qualquer interação para o timer: mudar o desfecho, digitar observação, trocar
  // de card ou cancelar. (Lê autoFinish por ref pra não reiniciar a cada segundo.)
  useEffect(() => {
    const af = autoFinishRef.current;
    if (!af) return;
    const keep = pendingResult && pendingResult.taskId === af.taskId && pendingResult.result === "nao_atendeu" && !obsText.trim();
    if (!keep) setAutoFinish(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingResult, obsText]);

  // Contadores na MESMA base da fila exibida: só as tarefas do próprio SDR
  // (quando não é gestor/admin), de leads ainda ativos, até hoje. Antes contavam
  // a fila inteira do time + dias futuros e o número da saudação não batia.
  const endTodayMs = (() => { const d = new Date(); d.setHours(23, 59, 59, 999); return d.getTime(); })();
  const counterBase = useMemo(() => {
    // A MESMA regra da lista (25/09): aqui só passava re_contato, e o closer via
    // 32 cobranças vencidas na lista com o contador de atrasadas marcando 0.
    let base = tasks.filter((t) => tarefaVisivelNaFila(t, leadsMap.get(t.lead_id)?.status));
    if (currentUser && !canSeeAllData(currentUser)) {
      base = base.filter((t) => t.owner_id === currentUser.id);
    } else if (ownerFilter) {
      // Gestor filtrou uma SDR (Bruno, 27/11): TODOS os números da página passam
      // a ser só dela — atrasadas, em FUP, canais, temperatura, 1º contato.
      base = base.filter((t) => t.owner_id === ownerFilter);
    }
    base = base.filter((t) => new Date(t.scheduled_at).getTime() <= endTodayMs);
    // A MESMA regra da fila. Sem esta linha o contador cobra o que a lista não
    // mostra — foi a reclamação do time em 02/09 sobre as "atrasadas do
    // WhatsApp".
    return base.filter((t) => atividadeVisivel(t, leadsMap.get(t.lead_id)));
  }, [tasks, leadsMap, currentUser, endTodayMs, atividadeVisivel, ownerFilter]);
  // Partição por dia ÚTIL (2026-07-24): "atrasada" só quando venceu em dia útil
  // anterior — no fim de semana a fila de sexta continua contando como "de hoje".
  const overdueTasks = counterBase.filter((t) => workdaysBetween(workHours, new Date(t.scheduled_at), new Date()) >= 1);
  // Parte das atrasadas que fica no bloco recolhido (não muda o total acima).
  const overdueAntigasCount = overdueTasks.filter(atrasadaAntiga).length;
  const todayTasks = counterBase.filter((t) => workdaysBetween(workHours, new Date(t.scheduled_at), new Date()) < 1);
  const extraTasks = counterBase.filter((t) => t.is_extra);
  // Controle FUP / Atrasada (métrica que o Bruno pediu — sempre à vista). A
  // categoria "Novo" foi extinta: todo lead sem 1º contato é FUP 1, então TODA a
  // fila de hoje conta como "em FUP" (ninguém some da conta).
  const fupTasks = counterBase;

  // Relógio do 1º contato (0095): leads que chegaram nas últimas 24h e ainda
  // não tiveram nenhuma atividade concluída — o mais antigo primeiro.
  const esperandoPrimeiroContato = useMemo<LeadEsperando[]>(() => {
    const limite = Date.now() - 24 * 3_600_000;
    const porLead = new Map<string, LeadEsperando>();
    for (const t of counterBase) {
      const lead = leadsMap.get(t.lead_id);
      if (!lead?.arrived_at || contactedLeadIds.has(lead.id) || porLead.has(lead.id)) continue;
      if (new Date(lead.arrived_at).getTime() < limite) continue;
      porLead.set(lead.id, { taskId: t.id, nome: lead.full_name || lead.first_name || "Lead", chegouEm: lead.arrived_at });
    }
    return [...porLead.values()].sort((a, b) => a.chegouEm.localeCompare(b.chegouEm));
  }, [counterBase, leadsMap, contactedLeadIds]);

  // Quantas atividades tem por CANAL na fila de hoje (WhatsApp: 200, Ligação: 200…).
  // Vem de counterBase (número real, já escopado por papel), então bate com o
  // "N em FUP". Ordem fixa; só entram canais com pelo menos 1 pendente.
  const CHANNEL_ORDER: ChannelType[] = ["ligacao", "ligacao_whatsapp", "whatsapp", "email", "pesquisa", "linkedin", "instagram", "tiktok", "youtube"];
  const channelCounts = useMemo(() => {
    const m = new Map<ChannelType, number>();
    for (const t of counterBase) m.set(t.channel_type, (m.get(t.channel_type) ?? 0) + 1);
    return m;
  }, [counterBase]);
  const channelBreakdown = CHANNEL_ORDER
    .map((ch) => ({ ch, n: channelCounts.get(ch) ?? 0 }))
    .filter((x) => x.n > 0);

  // Quantas atividades por TEMPERATURA do lead. Sai do mesmo counterBase dos
  // outros contadores — número que o SDR vê no filtro tem que ser o mesmo que
  // ele encontra ao filtrar, senão vira a discussão de 13/08 outra vez.
  const scoreCounts = useMemo(() => {
    const m = new Map<LeadTemperature | "sem", number>();
    for (const t of counterBase) {
      const k = getLeadScore(leadsMap.get(t.lead_id))?.level ?? "sem";
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [counterBase, leadsMap]);


  // Placar real: concluídas hoje/mês vs metas (qs_goals, com fallback nos padrões)
  const DAILY_DONE = doneCounts.doneToday;
  const TOTAL_SCHEDULED = counterBase.length; // fila de hoje do PRÓPRIO SDR, não do time inteiro
  const MONTHLY_DONE = doneCounts.doneMonth;
  const dailyGoal = goalTargets.daily ?? DAILY_GOAL;
  const monthlyGoal = goalTargets.monthly ?? MONTHLY_GOAL;
  // Métricas de tempo dentro do horário de funcionamento (Configurações → Horário de Trabalho)
  const now = new Date();
  const totalMinLeft = minutesLeftToday(workHours, now);

  // Ritmo das metas (Bruno, 26/10): a barra compara o FEITO com o ESPERADO até
  // agora. Verde = à frente do ritmo; amarelo = perto (80% do esperado ou
  // mais); vermelho = longe. O dia anda pelo horário de trabalho; o mês, pelos
  // dias úteis (seg–sex) já passados + a fração de hoje.
  const dayFrac = (() => {
    const w = minutesWorkedToday(workHours, now);
    const t = w + totalMinLeft;
    return t > 0 ? Math.min(1, w / t) : 1;
  })();
  const monthFrac = (() => {
    const y = now.getFullYear(), m = now.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    let total = 0, passados = 0;
    for (let d = 1; d <= last; d++) {
      const wd = new Date(y, m, d).getDay();
      if (wd === 0 || wd === 6) continue;
      total++;
      if (d < now.getDate()) passados++;
      else if (d === now.getDate()) passados += dayFrac;
    }
    return total > 0 ? Math.min(1, passados / total) : 1;
  })();
  function ritmoDaMeta(feito: number, meta: number | null, frac: number) {
    if (!meta || meta <= 0) return null;
    const ideal = meta * frac;
    const tone: "ok" | "warn" | "danger" = feito >= ideal || ideal < 1 ? "ok" : feito >= ideal * 0.8 ? "warn" : "danger";
    return { pct: Math.min(100, (feito / meta) * 100), idealPct: Math.min(100, frac * 100), ideal: Math.round(ideal), tone };
  }
  const ritmoHoje = ritmoDaMeta(DAILY_DONE, dailyGoal, dayFrac);
  const ritmoMes = ritmoDaMeta(MONTHLY_DONE, monthlyGoal, monthFrac);
  // Reuniões (Bruno, 26/10): "quantos agendamentos e quantas realizadas eles
  // têm que fazer por dia pra atingir a métrica". Necessário HOJE = o que falta
  // da meta do mês (sem contar hoje) dividido pelos dias úteis que sobram,
  // contando hoje. A barra é o de hoje contra esse número, no ritmo do dia.
  const diasUteisRestantes = (() => {
    const y = now.getFullYear(), m = now.getMonth();
    const last = new Date(y, m + 1, 0).getDate();
    let n = 0;
    for (let d = now.getDate(); d <= last; d++) { const wd = new Date(y, m, d).getDay(); if (wd !== 0 && wd !== 6) n++; }
    return Math.max(1, n);
  })();
  const necessarioHoje = (meta: number | null, noMes: number, hoje: number) =>
    meta && meta > 0 ? Math.ceil(Math.max(0, meta - (noMes - hoje)) / diasUteisRestantes) : null;
  const precisaAgendarHoje = necessarioHoje(meetingKpis.metaAgendadas, meetingKpis.agendadas, meetingKpis.agendadasHoje);
  const precisaRealizarHoje = necessarioHoje(meetingKpis.metaRealizadas, meetingKpis.realizadas, meetingKpis.realizadasHoje);
  const ritmoAgendadas = precisaAgendarHoje ? ritmoDaMeta(meetingKpis.agendadasHoje, precisaAgendarHoje, dayFrac) : null;
  const ritmoRealizadas = precisaRealizarHoje ? ritmoDaMeta(meetingKpis.realizadasHoje, precisaRealizarHoje, dayFrac) : null;
  const ROTULO_RITMO = { ok: "à frente do ritmo", warn: "perto do ritmo", danger: "atrás do ritmo" } as const;
  /** Barra da meta: preenchimento na cor do ritmo + um risco onde "deveria estar agora". */
  function barraDaMeta(r: ReturnType<typeof ritmoDaMeta>) {
    if (!r) return <div className="qsx-bar" />;
    return (
      <>
        <div className="qsx-bar qsx-bar--ritmo" role="img" aria-label={`${Math.round(r.pct)}% da meta, ${ROTULO_RITMO[r.tone]}`}>
          <i style={{ width: `${r.pct}%`, background: `var(--${r.tone})` }} />
          <b style={{ left: `${r.idealPct}%` }} title={`Onde deveria estar agora: ${r.ideal}`} />
        </div>
        <span className="qsx-msub" style={{ color: `var(--${r.tone})` }}>{Math.round(r.pct)}% · {ROTULO_RITMO[r.tone]} (ideal agora: {r.ideal})</span>
      </>
    );
  }

  // Ligações e mensagens por usuário (hoje). Admin sem unidade selecionada vê a
  // linha de cada SDR ativo (mesmo com 0); SDR (ou admin filtrado numa unidade)
  // vê só a própria linha.
  const isTeamView = !!currentUser && canSeeAllData(currentUser) && !ownerFilter;
  const contactRows = (() => {
    const byOwner = new Map(contactBreakdown.map((r) => [r.ownerId ?? "—", r]));
    const nameOf = (id: string): string =>
      qsUsers.find((u) => u.id === id)?.name ?? (id === currentUser?.id ? currentUser?.name : undefined) ?? "Qualificador";
    if (isTeamView) {
      const sdrs = qsUsers.filter((u) => u.role === "sdr" && u.is_active !== false);
      const base = sdrs.length > 0
        ? sdrs.map((u) => ({ id: u.id, name: u.name }))
        : [...byOwner.keys()].filter((k) => k !== "—").map((id) => ({ id, name: nameOf(id) }));
      return base.map(({ id, name }) => {
        const r = byOwner.get(id);
        return { id, name, ligacoes: r?.ligacoes ?? 0, mensagens: r?.mensagens ?? 0 };
      });
    }
    const scopeId = countsScope ?? currentUser?.id ?? "—";
    const r = byOwner.get(scopeId);
    return [{ id: scopeId, name: nameOf(scopeId), ligacoes: r?.ligacoes ?? 0, mensagens: r?.mensagens ?? 0 }];
  })();

  // Saudação (design Execução)
  const greetHour = now.getHours();
  const greetWord = greetHour < 12 ? "Bom dia" : greetHour < 18 ? "Boa tarde" : "Boa noite";
  const firstName = currentUser?.name?.split(" ")[0] ?? "";
  // Filtro por SDR no topo (gestor/admin, 27/11). Lista: SDRs ativos primeiro,
  // depois quem mais tiver atividade na fila (closer cobrando desfecho etc.).
  const podeFiltrarSdr = !!currentUser && canSeeAllData(currentUser);
  const ownerFiltrado = ownerFilter ? qsUsers.find((u) => u.id === ownerFilter) ?? null : null;
  const nomeFiltrado = ownerFiltrado?.name?.split(" ")[0] ?? (ownerFilter ? "responsável" : "");
  const opcoesDono = (() => {
    const comFila = new Set(tasks.map((t) => t.owner_id).filter(Boolean) as string[]);
    const ativos = qsUsers.filter((u) => u.is_active !== false);
    const sdrs = ativos.filter((u) => u.role === "sdr");
    const outros = ativos.filter((u) => u.role !== "sdr" && (comFila.has(u.id) || u.id === ownerFilter));
    return { sdrs, outros };
  })();
  const todayLabel = now.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "short" });

  // Celebration effect when daily goal is hit
  useEffect(() => {
    if (DAILY_DONE >= dailyGoal && !celebrationShown) {
      setCelebrationShown(true);
      setShowCelebration(true);
      celebrarNatal(); // Clima de Natal: chuva de estrelinhas (no-op fora de dezembro)
      setTimeout(() => setShowCelebration(false), 3000);
    }
  }, [DAILY_DONE, dailyGoal, celebrationShown]);

  // ── Renderizadores do design "Execução" (hero + pílulas) ───────────────────

  const periodOf = (task: Task): PeriodFilter =>
    new Date(task.scheduled_at).getHours() < 12 ? "manha" : "tarde";

  // Rola o card ativo (hero) pro topo da vista. Espera o re-render trocar o hero
  // (setTimeout) e respeita quem prefere menos movimento.
  function scrollHeroIntoView() {
    const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    setTimeout(() => {
      document.querySelector(".qsx-hero")?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
    }, 90);
  }

  // Item 7 — escolher qual lead atender (vira o card ativo); reseta os campos.
  // Também limpa a classificação de ligação (item 10 — antes ela ficava "presa"
  // ao trocar de card e pausava a fila), o menu (⋯) e a edição inline.
  function selectActive(taskId: string) {
    setActiveTaskId(taskId);
    setObsText("");
    setPendingResult(null);
    setTransferOpen(false);
    setTransferTo("");
    setSkipMenuOpen(false);
    setClassifyFor(null);
    setClassifySel(null);
    setTaskMenuOpen(false);
    setEditFor(null);
    setScriptOpen(true); // roteiro volta aberto no card novo
    // Sobe pro card de ação (hero) sozinho: clicar numa atividade lá embaixo já
    // traz a tela pro topo, sem o SDR ter que rolar de volta (pedido do Bruno —
    // economiza tempo em toda atividade das últimas posições da fila).
    scrollHeroIntoView();
  }

  // Card compacto da coluna de Atividades extras (retornos), destacado em azul.
  function renderExtraPill(task: Task) {
    const lead = getLeadForTask(task);
    const isActive = activeTaskId === task.id;
    const d = new Date(task.scheduled_at);
    const when = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) + " · " + formatTime(task.scheduled_at);
    // Atrasada derivada da data (item 9) — a data fica vermelha com o selo.
    const overdue = classifyTask(task).overdue;
    return (
      <div key={task.id} onClick={() => selectActive(task.id)} className={`qsx-extra-card${isActive ? " on" : ""}`} title="Clique para atender">
        <div className="flex items-center gap-2">
          <span className={`qsx-chan-ic ${CHANNEL_IC_CLASS[task.channel_type]}`} style={{ width: 30, height: 30, borderRadius: 9 }}>
            <ChannelIcon type={task.channel_type} size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold truncate" style={{ color: "var(--ink)" }}>{lead?.full_name || "Lead"}</div>
            <div className="text-[11.5px] font-semibold" style={{ color: overdue ? "var(--danger)" : "var(--subtle)" }} title={overdue ? "Atividade atrasada (venceu antes de hoje)" : undefined}>
              {overdue ? "⚠ " : ""}{when}{overdue ? " · atrasada" : ""}
            </div>
          </div>
        </div>
        <div className="text-[12px] mt-1.5 line-clamp-2" style={{ color: "var(--ink2)" }}>{task.notes || getActivityLabel(task.channel_type)}</div>
      </div>
    );
  }

  // ── Ações em massa ─────────────────────────────────────────────────────────

  /** Só os desfechos que fazem sentido em lote. "Ganho" e "Perdido" ficam de
   *  fora de propósito: os dois exigem decisão caso a caso (reunião, motivo). */
  const ROTULO_MASSA: Record<string, string> = {
    concluida: "concluída",
    nao_atendeu: "não atendeu",
    caixa_postal: "caixa postal",
  };

  /**
   * Efeitos de um desfecho dado SEM abrir o card — ações em massa e discador.
   * Uma regra só pros dois (o discador não pode ter cadência própria):
   * follow-up anti-órfão, "contatado" e o 1º contato no Bitrix.
   */
  async function efeitosDoDesfechoEmLote(tarefa: Task, resultado: string, rotulo: string) {
    if (resultado !== "concluida") {
      // `null` aqui NÃO é sempre problema: quando o lead já tem outra
      // atividade aberta (a cadência cria os dias todos de uma vez), o
      // helper devolve null de propósito pra não duplicar a fila. Só conta
      // como órfão quem ficou REALMENTE sem nada pendente — e essa
      // pergunta quem responde é o banco, depois do recarregamento.
      await insertFollowUp(tarefa, resultado);
    }
    markContacted(tarefa.lead_id);
    const leadDaTarefa = getLeadForTask(tarefa);
    notifyBitrix("primeiro-contato", {
      lead_id: tarefa.lead_id,
      bitrix_id: leadDaTarefa?.bitrix_id,
      full_name: leadDaTarefa?.full_name,
      canal: CHANNEL_LABELS[tarefa.channel_type],
      desfecho: rotulo,
      alcancou: false,
      sdr: currentUser?.name ?? null,
    });
  }

  // ── Discador (liga N de uma vez; src/lib/discador) ─────────────────────────

  /** Fila do discador: ligações DELE, vencidas, na ordem da Fila de hoje,
   *  com telefone discável e sem repetir lead. */
  function montarFilaDoDiscador(): ItemFila[] {
    const agora = Date.now();
    const vistos = new Set<string>();
    const fila: ItemFila[] = [];
    for (const t of filteredTasks) {
      if (t.owner_id !== currentUser?.id) continue;
      if (!CALL_CHANNELS.includes(t.channel_type)) continue;
      if (t.status !== "pendente" && t.status !== "atrasada") continue;
      if (new Date(t.scheduled_at).getTime() > agora) continue; // retorno marcado pra mais tarde
      if (vistos.has(t.lead_id)) continue;
      const lead = getLeadForTask(t);
      const tel = normalizePhoneBR(lead?.phone);
      if (!tel || tel.length < 11) continue;
      vistos.add(t.lead_id);
      fila.push({ tarefaId: t.id, leadId: t.lead_id, telefone: tel, nome: lead?.full_name ?? null });
    }
    return fila;
  }

  /** "Não atendeu"/"Nº errado" dado pelo discador — mesmo caminho do lote. */
  async function desfechoDoDiscador(item: ItemFila, resultado: "nao_atendeu" | "numero_errado", detalhe: string) {
    const tarefa = tasksRef.current.find((t) => t.id === item.tarefaId);
    const r = await completeTask(item.tarefaId, resultado, undefined, ["discador"]);
    if (!r || !tarefa) return; // já concluída por outro caminho / banco recusou
    await efeitosDoDesfechoEmLote(tarefa, resultado, `${ROTULO_MASSA[resultado] ?? resultado} (discador: ${detalhe})`);
  }

  /** Atendeu e foi derrubado (outro lead atendeu junto): retorno urgente. */
  async function retornoUrgenteDoDiscador(item: ItemFila) {
    const origem = tasksRef.current.find((t) => t.id === item.tarefaId);
    const { data, error } = await supabase.from("qs_tasks").insert({
      lead_id: item.leadId,
      cadence_id: origem?.cadence_id ?? null,
      owner_id: origem?.owner_id ?? currentUser?.id ?? null,
      channel_type: origem?.channel_type ?? "ligacao",
      priority: "alta",
      scheduled_at: new Date().toISOString(),
      status: "pendente",
      is_extra: true,
      notes: "URGENTE — atendeu o discador, mas outro lead atendeu junto e a ligação caiu. Ligue de volta agora.",
      tags: ["discador-abandonada", "retorno", `tentativa:${(origem ? getAttemptCount(origem) : 1) + 1}`],
    }).select().single();
    const extra = (data as Task | null) ?? null;
    if (error || !extra) {
      notifyError(`${item.nome || "Um lead"} atendeu e caiu no discador, mas o retorno urgente não foi criado — ligue pra ele pela fila.`);
      return;
    }
    // Mesma REGRA da extra manual: o lead fica só com ela.
    const { error: closeErr } = await supabase.from("qs_tasks")
      .update({ status: "ignorada", skip_reason: "Substituída por retorno urgente (discador)" })
      .eq("lead_id", item.leadId).in("status", ["pendente", "atrasada"]).neq("id", extra.id);
    if (closeErr) notifyError("O retorno urgente foi criado, mas as outras atividades do lead não foram encerradas.");
    showToast(`${item.nome || "Lead"} atendeu junto com outro e caiu — retorno urgente criado.`);
  }

  function alternarSelecao(taskId: string) {
    setSelecionadas((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function sairDaSelecao() {
    setModoSelecao(false);
    setSelecionadas(new Set());
  }

  /**
   * Fecha várias atividades de uma vez.
   *
   * Uma por vez, de propósito — não em paralelo. Cada conclusão dispara nota,
   * aviso ao Bitrix e possível follow-up; vinte disparos simultâneos viram
   * corrida no banco e estouro de rate limit, e o SDR não teria como saber o que
   * falhou. Sequencial é mais lento em milissegundos e honesto no resultado: o
   * contador mostra o progresso e o fim diz quantas foram.
   */
  async function concluirEmMassa(resultado: string) {
    const ids = [...selecionadas];
    if (!ids.length) return;

    // LIGAÇÃO NÃO SE "CONCLUI" EM LOTE (25/09). Uma a uma, ligação exige a
    // classificação; o lote era a porta lateral — 1.438 ligações de setembro
    // fechadas como "concluída", sem resultado e sem próximo passo (o lead
    // saía de todas as filas). Em lote, ligação só como "não atendeu"/"caixa
    // postal", que geram o follow-up.
    if (resultado === "concluida") {
      const ligacoes = ids.filter((id) => {
        const t = tasks.find((x) => x.id === id);
        return !!t && CALL_CHANNELS.includes(t.channel_type);
      }).length;
      if (ligacoes > 0) {
        notifyError(
          `${ligacoes} das selecionadas são ligações — ligação precisa de resultado. ` +
          `Use "Não atendeu"/"Caixa postal" no lote, ou classifique uma a uma.`
        );
        return;
      }
    }

    const rotulo = ROTULO_MASSA[resultado] ?? resultado;
    const ok = await confirmar({
      titulo: `Marcar ${ids.length} atividade${ids.length > 1 ? "s" : ""} como "${rotulo}"?`,
      mensagem:
        "Cada uma vira histórico do lead e vai pro Bitrix. Isso não pode ser desfeito de uma vez — " +
        "só uma a uma, pelo histórico.",
      confirmarLabel: `Sim, marcar ${ids.length}`,
      recusarLabel: "Cancelar",
    });
    if (!ok) return;

    setMassaRodando({ feitas: 0, total: ids.length });
    let sucesso = 0;
    const leadsTocados = new Set<string>();
    for (const id of ids) {
      const tarefa = tasks.find((t) => t.id === id);
      const r = await completeTask(id, resultado);
      if (r) {
        sucesso += 1;

        // O MESMO efeito colateral do caminho de um-a-um. Sem isto o lote seria
        // uma porta lateral que fura três regras da casa:
        //
        // 1. INVARIANTE ANTI-LEAD-ÓRFÃO — desfecho sem contato ("não atendeu",
        //    "caixa postal") PRECISA deixar uma próxima atividade. Sem ela o
        //    lead some de todas as filas e ninguém nunca mais fala com ele.
        //    insertFollowUp já protege contra duplicar quando a cadência ainda
        //    tem dia aberto.
        // 2. O lead deixa de ser "sem contato" na tela de Cobertura.
        // 3. O Bitrix move o card de Novo lead para Follow-up 1 no primeiro
        //    contato (o n8n ignora quem já saiu de lá — repetir não estraga).
        if (tarefa) {
          leadsTocados.add(tarefa.lead_id);
          await efeitosDoDesfechoEmLote(tarefa, resultado, rotulo);
        }
      }
      setMassaRodando((m) => (m ? { ...m, feitas: m.feitas + 1 } : m));
    }
    setMassaRodando(null);

    // Quem manda no que fica na fila é o BANCO, não a tela: recarrega em vez de
    // adivinhar. Assim, atividade que o banco recusou continua visível — some da
    // fila só o que realmente foi concluído.
    await refreshQueue();
    refreshCounts();
    sairDaSelecao();

    if (sucesso === ids.length) showToast(`${sucesso} atividade${sucesso > 1 ? "s" : ""} concluída${sucesso > 1 ? "s" : ""}.`);
    else notifyError(`${sucesso} de ${ids.length} concluídas — as demais continuam na fila (o banco recusou).`);

    // ── A conferência que fecha a invariante ──────────────────────────────────
    // Lead sem NENHUMA atividade pendente some de todas as filas — ninguém nunca
    // mais fala com ele. Em vez de deduzir isso pelo retorno do helper (que
    // devolve null também no caso legítimo de "já tem tarefa aberta"), pergunta
    // ao banco: destes leads, quais ficaram sem nada em aberto?
    if (leadsTocados.size > 0) {
      try {
        const { data: aindaAbertas } = await supabase
          .from("qs_tasks")
          .select("lead_id")
          .in("lead_id", [...leadsTocados])
          .in("status", ["pendente", "atrasada"]);
        const comTarefa = new Set((aindaAbertas ?? []).map((t) => t.lead_id));
        const orfaos = [...leadsTocados].filter((id) => !comTarefa.has(id));
        if (orfaos.length > 0) {
          notifyError(
            `${orfaos.length} lead(s) ficaram SEM próxima atividade e sumiriam da fila — ` +
            `abra o perfil de cada um e agende o retorno.`
          );
        }
      } catch {
        /* a conferência é bônus; não pode derrubar o lote que já foi gravado */
      }
    }
  }

  function renderPill(task: Task) {
    const lead = getLeadForTask(task);
    const cadence = getCadenceForTask(task);
    const slaAlert = getSlaAlert(lead, task, cadence, contactedLeadIds.has(lead?.id ?? ""));
    const prio = task.priority as PriorityLevel;
    const temp = getLeadScore(lead);
    const isActive = activeTaskId === task.id;
    // Atrasada é DERIVADA da data (nunca gravada) — item 9: sem o selo, a tarefa
    // atrasada era indistinguível da de hoje (o horário sozinho engana).
    const overdue = classifyTask(task).overdue;
    return (
      <div
        key={task.id}
        onClick={() => (modoSelecao ? alternarSelecao(task.id) : selectActive(task.id))}
        className={`qsx-pill${isActive && !modoSelecao ? " sel" : ""}${modoSelecao && selecionadas.has(task.id) ? " marcada" : ""}`}
        title={modoSelecao ? "Clique para marcar/desmarcar" : "Clique para atender este lead"}
      >
        {modoSelecao && (
          <input
            type="checkbox"
            checked={selecionadas.has(task.id)}
            onChange={() => alternarSelecao(task.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Selecionar a atividade de ${lead?.full_name ?? "lead"}`}
            style={{ width: 16, height: 16, accentColor: "var(--text)", cursor: "pointer", flexShrink: 0 }}
          />
        )}
        <div className="qsx-time">{formatTime(task.scheduled_at)}</div>
        <span className={`qsx-chan-ic ${CHANNEL_IC_CLASS[task.channel_type]}`} style={{ width: 44, height: 44, borderRadius: 13 }}>
          <ChannelIcon type={task.channel_type} size={19} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            {lead ? (
              <button onClick={(e) => { e.stopPropagation(); onOpenLead(lead.id); }} className="qsx-name-btn qsx-lname truncate min-w-0 max-w-full" title="Ver informações do lead">
                {lead.full_name || "Lead"}
              </button>
            ) : (
              <span className="qsx-lname truncate min-w-0 max-w-full">Lead desconhecido</span>
            )}
            <SeloIndicacao por={lead?.indicado_por_nome} />
            {temp && <span className="qsx-chip" style={{ background: temp.bg, color: temp.color }} title={`Temperatura vinda do Bitrix`}>{temp.label}</span>}
            <span className={`qsx-chip prio-${prio}`}><span className={`qsx-dot dot-${prio}`} />{PRIORITY_LABELS[prio]}</span>
            {slaAlert && (
              <span className="qsx-chip" style={{ background: slaAlert.bg, color: slaAlert.text, animation: slaAlert.pulse ? "pulseRed 1.5s ease-in-out infinite" : undefined }}>
                {slaAlert.label}
              </span>
            )}
            {task.is_extra && (
              task.tags?.includes("ligacao-agendada")
                // O cliente escolheu ESTE horário no formulário pós-live: ligar
                // antes ou depois é furar um combinado, não adiantar a fila.
                ? <span className="qsx-chip" style={{ background: "var(--info-bg)", color: "var(--info)", borderColor: "transparent" }} title="O cliente marcou este horário pelo formulário pós-live">📞 Marcou às {formatTime(task.scheduled_at)}</span>
                : <span className="qsx-chip prio-baixa">Extra</span>
            )}
            {overdue && (
              <span className="qsx-chip" style={{ background: "var(--danger-bg)", color: "var(--danger)", borderColor: "transparent" }} title="Atividade atrasada (venceu antes de hoje)">
                ⚠ Atrasada · era {new Date(task.scheduled_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
              </span>
            )}
          </div>
          <div className="qsx-pco mt-1">
            {lead?.company_name && <b>{lead.company_name}</b>}
            {lead?.company_name ? " · " : ""}
            {lead?.segment ? <>Fonte/Produto: <b>{lead.segment}</b> · </> : ""}
            {getActivityLabel(task.channel_type)}
            {cadence ? ` · ${cadence.name}` : ""}
          </div>
        </div>
        <div className="hidden lg:block shrink-0" style={{ fontSize: 12, fontWeight: 500, color: "var(--subtle)", marginRight: 2 }}>
          {CHANNEL_LABELS[task.channel_type]}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {task.channel_type === "whatsapp" && lead?.phone && (
            <button onClick={(e) => { e.stopPropagation(); openWhatsAppForTask(task, lead); }} className="qsx-pa qsx-pa-wa" title={getScriptForTask(task) ? "Abrir WhatsApp com o roteiro da atividade preenchido" : "Abrir o atendimento e copiar o número"}>
              <IconWhatsApp size={18} />
            </button>
          )}
          {(task.channel_type === "ligacao_whatsapp" || task.channel_type === "ligacao") && lead?.phone && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                pinTaskForCall(task);
                if (task.channel_type === "ligacao") callViaSip(lead.phone);
                // MODO APARELHO: não existe discagem pela Cloud API. Abrimos a
                // conversa no celular do SDR — o botão de ligar do WhatsApp
                // fica a um toque, que é exatamente o que este canal sempre
                // significou ("Ligação de voz pelo WhatsApp").
                else if (modoApp) abrirNoApp({ leadId: lead.id, name: lead.full_name, phone: lead.phone, ownerId: lead.owner_id });
                else callViaWebfone(lead.phone, { leadName: lead.full_name, leadId: lead.id });
              }}
              className="qsx-pa qsx-pa-wa"
              title={task.channel_type === "ligacao"
                ? "Ligar (BravoTech)"
                : modoApp
                  ? "Abrir a conversa no seu WhatsApp e ligar por lá"
                  : `Ligar pelo WhatsApp oficial${permissaoDoLead(lead.phone).validade ? ` — permissão vale ${permissaoDoLead(lead.phone).validade}` : ""}`}>
              <ChannelIcon type="ligacao" size={17} />
            </button>
          )}
          {lead && (
            <button onClick={(e) => { e.stopPropagation(); onOpenLead(lead.id); }} className="qsx-pa" title="Ver informações do lead">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10" /><path d="M12 16v-4M12 8h.01" /></svg>
            </button>
          )}
        </div>
      </div>
    );
  }

  // Pina o card do lead ANTES de discar: a fila é "mais novo primeiro" e o
  // realtime pode trocar o hero no meio da ligação — sem o pin, o SDR
  // registraria o desfecho no lead errado.
  function pinTaskForCall(task: Task) {
    if (heroTaskMemo?.id === task.id) { setActiveTaskId(task.id); return; } // já é o hero — não apaga a observação digitada
    selectActive(task.id);
  }

  /**
   * Pergunta antes de discar. A ligação toca no telefone de um cliente de
   * verdade: na fila os botões ficam a um toque de distância um do outro, e um
   * clique errado (ou o dedo no celular) não pode virar uma chamada.
   * Recusar simplesmente não faz nada.
   */
  async function confirmarLigacao(phone?: string | null, leadName?: string | null): Promise<boolean> {
    return confirmar({
      titulo: "Você confirma querer ligar via WhatsApp?",
      mensagem: `A chamada vai tocar agora${leadName ? ` para ${leadName}` : ""}${
        phone ? ` (${formatPhoneDisplay(phone)})` : ""
      }.`,
      confirmarLabel: "Confirmar e ligar",
      recusarLabel: "Recusar",
    });
  }

  // Liga pelo WHATSAPP OFICIAL (Cloud API Calling) — 31/08.
  //
  // Era Wavoip: um BSP paralelo, com o WhatsApp pareado por QR num dispositivo
  // deles. Agora sai pelo MESMO número oficial que manda as mensagens, o que
  // muda três coisas que importam pro comercial: o cliente vê a empresa (não um
  // número desconhecido), a Meta registra a ligação na conta certa, e não tem
  // mais um QR pra cair no meio do turno.
  //
  // O áudio é deste navegador — quem gera o SDP é ele. Estado, mudo e desligar
  // vivem no LigacaoOficialWidget; aqui só disparamos.
  async function callViaWebfone(
    phone?: string | null,
    opts?: { leadName?: string | null; leadId?: string | null },
  ) {
    if (!(await confirmarLigacao(phone, opts?.leadName))) return;
    const r = await dialViaOficial(phone, {
      displayName: opts?.leadName ?? undefined,
      leadName: opts?.leadName ?? undefined,
      leadId: opts?.leadId ?? null,
      ownerId: currentUser?.id ?? null,
    });
    if (!r.ok) {
      console.warn("[QS] ligação oficial indisponível:", r.error);
      // 138006 = a Meta confirmou que não há permissão. Anotar aqui é o que faz
      // o botão virar "Pedir permissão" na hora, em vez de continuar verde
      // convidando pra um segundo clique que vai ser recusado igual.
      if (r.codigo === 138006) anotarPermissao(phone, { status: "no_permission", expiraEm: null, fonte: "api", confirmado: true });
      notifyError(r.error || "Não consegui ligar pelo WhatsApp oficial.");
    }
  }

  // Liga pelo canal "Ligação". Prefere o WEBFONE WebRTC (VoxFree): registra o
  // ramal e fala DENTRO do navegador, com desfecho automático ao encerrar. Se o
  // ramal do SDR ainda não estiver provisionado, cai no click-to-dial do
  // softphone (BravoTech/SIP) instalado no PC — a ligação acontece fora do
  // navegador e o SDR registra o desfecho na mão.
  async function callViaSip(phone?: string | null, opts?: { leadName?: string | null; leadId?: string | null }) {
    // Mesma trava do WhatsApp: o canal muda, mas o telefone do cliente toca igual.
    const ok = await confirmar({
      titulo: "Você confirma querer ligar por telefone?",
      mensagem: `A chamada vai tocar agora${opts?.leadName ? ` para ${opts.leadName}` : ""}${
        phone ? ` (${formatPhoneDisplay(phone)})` : ""
      }.`,
      confirmarLabel: "Confirmar e ligar",
      recusarLabel: "Recusar",
    });
    if (!ok) return;
    if (await isWebphoneConfigured()) {
      showToast("Ligando pelo webfone…");
      const r = await dialViaWebphone(phone, {
        leadName: opts?.leadName ?? null,
        leadId: opts?.leadId ?? null,
        ownerId: currentUser?.id ?? null,
      });
      if (!r.ok) notifyError(r.error || "Webfone WebRTC indisponível.");
      return;
    }
    const r = await dialViaSip(phone);
    if (r.ok) showToast("Discando no softphone (BravoTech)… registre o desfecho ao terminar");
    else notifyError(r.error || "Não foi possível abrir o softphone (BravoTech).");
  }

  // Botão do canal da tarefa. "Ligação" = softphone BravoTech (SIP); "Ligação
  // WhatsApp" = número oficial pela Cloud API.
  function renderChannelAction(task: Task, lead: Lead | undefined) {
    switch (task.channel_type) {
      case "ligacao":
        // O "Ligar" (VoIP) agora vive na barra de contato fixa do card (sempre
        // visível), então aqui não repetimos o botão.
        return null;
      case "ligacao_whatsapp":
        if (!lead?.phone) return null;
        {
          // MODO APARELHO: o botão deixa de discar e passa a ABRIR a conversa
          // no celular. Nada de selo de permissão — ela era da Meta, e a
          // ligação não passa mais por lá.
          if (modoApp) {
            return (
              <button
                onClick={() => { pinTaskForCall(task); abrirNoApp({ leadId: lead.id, name: lead.full_name, phone: lead.phone, ownerId: lead.owner_id }); }}
                className="qsx-btn qsx-btn-green"
                title="Abre a conversa deste lead no WhatsApp do seu celular — o botão de ligar fica a um toque"
              >
                <IconWhatsAppCall size={16} />Abrir no WhatsApp pra ligar
              </button>
            );
          }
          const perm = permissaoDoLead(lead.phone);
          // Sem botão de "pedir permissão" aqui: a solicitação passou a ser por
          // TEMPLATE, dentro da conversa (decisão do Bruno, 01/09). A fila só
          // liga — e a atividade só chega até aqui se o cliente autorizou, ou se
          // ainda não sabemos.
          return (
            <button
              onClick={() => { pinTaskForCall(task); callViaWebfone(lead.phone, { leadName: lead.full_name, leadId: lead.id }); }}
              className="qsx-btn qsx-btn-green"
              title={perm.validade ? `Permissão do cliente vale ${perm.validade}` : undefined}
            >
              <IconWhatsAppCall size={16} />Ligar no WhatsApp
              {perm.validade && <span className="qsx-validade">{perm.validade}</span>}
            </button>
          );
        }
      case "whatsapp":
        // "WhatsApp" (abrir conversa) já está na barra de contato fixa do card.
        return null;
      case "email": {
        if (!lead?.email) return null;
        // Fase 1 do e-mail integrado: abre o e-mail JÁ ESCRITO (script da atividade
        // ou template padrão) e registra a ação no histórico do lead.
        const firstName = (lead.full_name || "").split(/\s+/)[0] || "";
        const emailBody = (task.notes && task.notes.trim().length > 10 ? task.notes : null)
          ?? `Olá ${firstName},\n\nTudo bem? Sou da Se Tu For, Eu Vou! Viagens.\n\nVi seu interesse em viajar com a gente e queria te ajudar a dar o próximo passo. Podemos conversar?\n\nAbraço!`;
        const subject = `Sua viagem com a Se Tu For, Eu Vou!${lead.segment ? ` — ${lead.segment.replace(/[[\]]/g, "")}` : ""}`;
        const href = `mailto:${lead.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(emailBody)}`;
        return (
          <a
            href={href}
            onClick={() => persistObservation(lead.id, `E-mail — mensagem enviada para ${lead.email}`, ["bitrix", "email"])}
            className="qsx-btn qsx-btn-green"
          >
            <ChannelIcon type="email" size={16} />Escrever e-mail
          </a>
        );
      }
      case "linkedin":
        return (
          <a href={lead?.linkedin_url ? (lead.linkedin_url.startsWith("http") ? lead.linkedin_url : `https://${lead.linkedin_url}`) : `https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(lead?.full_name || "")}`} target="_blank" rel="noopener noreferrer" className="qsx-btn qsx-btn-green">
            <ChannelIcon type="linkedin" size={16} />Abrir LinkedIn
          </a>
        );
      case "instagram": {
        // Copia a mensagem da cadência e abre o perfil (qs_leads.instagram, 0418);
        // lead sem @ → busca do Instagram pelo nome. O SDR cola na DM e registra o desfecho.
        const roteiro = getScriptForTask(task) || task.notes || "";
        const msg = roteiro.trim() ? fillTemplate(roteiro, { name: lead?.full_name, segment: lead?.segment, sdr: lead?.owner?.name ?? currentUser?.name }) : "";
        return (
          <a
            href={lead?.instagram ? urlDoInstagram(lead.instagram) : `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(lead?.full_name || "")}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => { if (msg) void navigator.clipboard?.writeText(msg).catch(() => null); }}
            className="qsx-btn qsx-btn-green"
            title={`${msg ? "Copia a mensagem da cadência e abre " : "Abre "}${lead?.instagram ? `o perfil @${lead.instagram}` : "a busca do Instagram pelo nome (lead sem @ — preencha em Editar dados)"}`}
          >
            <ChannelIcon type="instagram" size={16} />Abrir Instagram{msg ? " (mensagem copiada)" : ""}
          </a>
        );
      }
      default:
        return lead ? <button onClick={() => onOpenLead(lead.id)} className="qsx-btn qsx-btn-green">Ver informações</button> : null;
    }
  }

  function renderHero(task: Task, upNext: Task[]) {
    const lead = getLeadForTask(task);
    const cadence = getCadenceForTask(task);
    const slaAlert = getSlaAlert(lead, task, cadence, contactedLeadIds.has(lead?.id ?? ""));
    const prio = task.priority as PriorityLevel;
    const temp = getLeadScore(lead);
    const isActiveCard = activeTaskId === task.id;
    const otherSdrs = qsUsers.filter((u) => u.id !== currentUser?.id);
    const outcomes: { key: string; label: string; tone: "win" | "lose" | "neutral" }[] = [
      { key: "ganho", label: "Ganho / Agendou", tone: "win" },
      { key: "sem_interesse", label: "Perdido", tone: "lose" },
      { key: "atendeu", label: "Pediu retorno", tone: "neutral" },
      { key: "nao_atendeu", label: "Não atendeu", tone: "neutral" },
      { key: "caixa_postal", label: "Caixa postal", tone: "neutral" },
      { key: "numero_errado", label: "Nº errado", tone: "lose" },
      { key: "desligou", label: "Desligou", tone: "neutral" },
    ];
    const pending = pendingResult && pendingResult.taskId === task.id ? pendingResult.result : null;

    return (
      <div className="qsx-hero mb-2">
        <div className={`qsx-hero-accent acc-${prio}`} style={task.is_extra ? { background: "var(--info)" } : undefined} />
        <div className="qsx-hero-main">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="qsx-eyebrow" style={task.is_extra ? { color: "var(--info)" } : undefined}>
              {task.is_extra
                ? (task.tags?.includes("ligacao-agendada") ? "Ligação marcada pelo cliente" : "Atividade extra")
                : isActiveCard ? "Atendendo agora" : "Próxima atividade"}
            </span>
            <SeloIndicacao por={lead?.indicado_por_nome} />
            {temp && <span className="qsx-chip" style={{ background: temp.bg, color: temp.color }} title="Temperatura vinda do Bitrix">{temp.label}</span>}
            {othersOnLead.has(task.lead_id) && (
              <span className="qsx-chip" style={{ background: "var(--danger-bg)", color: "var(--danger)", borderColor: "transparent", animation: "pulseRed 1.6s ease-in-out infinite" }} title="Outro usuário está com este lead aberto agora">
                👤 em atendimento por {othersOnLead.get(task.lead_id)}
              </span>
            )}
            {slaAlert && (
              <span className="qsx-chip" style={{ background: slaAlert.bg, color: slaAlert.text, animation: slaAlert.pulse ? "pulseRed 1.5s ease-in-out infinite" : undefined }}>
                {slaAlert.label}
              </span>
            )}
            <div className="ml-auto flex items-center gap-2.5">
              {/* Cotação de aéreo: tempo fora da fila, não meta (0206, Bruno 27/10) */}
              <CotandoAereo leadId={task.lead_id} />
              <span style={{ fontSize: 15, fontWeight: 800, color: "var(--ink2)", fontVariantNumeric: "tabular-nums" }}>
                {formatTime(task.scheduled_at)}
              </span>
              {lead && (
                <button onClick={() => setTransferOpen((o) => !o)} className={`qsx-icon-sm${transferOpen ? " on" : ""}`} title="Transferir lead para outro SDR" aria-label="Transferir lead">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M16 3h5v5" /><path d="M21 3l-7 7" /><path d="M8 21H3v-5" /><path d="M3 21l7-7" /></svg>
                </button>
              )}
              {/* Menu (⋯): adiar/reagendar/editar/excluir extra — Sprint 4, itens 1 e 3 */}
              <div className="relative">
                <button
                  onClick={() => { setTaskMenuOpen((o) => !o); setEditFor(null); }}
                  className={`qsx-icon-sm${taskMenuOpen ? " on" : ""}`}
                  title="Mais opções (adiar, editar, excluir)"
                  aria-label="Mais opções da atividade"
                  aria-haspopup="menu"
                  aria-expanded={taskMenuOpen}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                </button>
                {taskMenuOpen && (
                  <div className="absolute right-0 top-full mt-1 z-30 rounded-xl overflow-hidden" style={{ background: "var(--card)", border: "1px solid var(--line)", boxShadow: "0 12px 28px -14px rgba(16,24,40,.35)", minWidth: 230 }} role="menu">
                    <button className="qsx-menu-item" role="menuitem" onClick={() => postponeTask(task, "amanha")}>
                      Adiar para amanhã
                    </button>
                    <button className="qsx-menu-item" role="menuitem" onClick={() => postponeTask(task, "dia_util")}>
                      Adiar para o próximo dia útil
                    </button>
                    <button className="qsx-menu-item" role="menuitem" onClick={() => openEditTask(task)}>
                      Escolher data / editar…
                    </button>
                    {task.is_extra && (
                      <button className="qsx-menu-item danger" role="menuitem" onClick={() => handleDeleteExtra(task)}>
                        Excluir atividade extra…
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Celular (04/11): os selos (FUP, tentativa, canal) desciam por cima dos
              dados do lead e o telefone quebrava em 3 linhas. No celular e com o
              WhatsApp aberto do lado (qs-app-narrow) eles vão pra uma linha
              própria — regras .qsx-hero-linha/-info/-selos no <style> abaixo. */}
          <div className="qsx-hero-linha flex items-center gap-4">
            <span className={`qsx-chan-ic ${CHANNEL_IC_CLASS[task.channel_type]}`} style={{ width: 46, height: 46, borderRadius: 14 }}>
              <ChannelIcon type={task.channel_type} size={20} />
            </span>
            <div className="qsx-hero-info min-w-0">
              {lead ? (
                <button onClick={() => onOpenLead(lead.id)} className="qsx-name-btn" title="Ver informações do lead">
                  <h2 className="qsx-hln truncate">{lead.full_name || "Lead"}</h2>
                </button>
              ) : (
                <h2 className="qsx-hln truncate">Lead</h2>
              )}
              <div className="qsx-hco truncate">
                {lead?.company_name || "—"}{lead?.job_title ? ` · ${lead.job_title}` : ""}
              </div>
              {/* Fonte do lead (campo Fonte do Bitrix) — sempre embaixo do nome pra
                  o SDR saber na hora de onde veio quem ele está atendendo. */}
              {lead?.segment && (
                <div className="qsx-hero-fonte flex items-center gap-1.5 mt-1" title="Fonte do lead (Bitrix) ou produto de interesse (cadastro manual)">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--ink3)" }}>
                    <path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2z" /><path d="M2 12h20" /><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                  </svg>
                  <span className="text-[12.5px] font-semibold" style={{ color: "var(--ink3)" }}>Fonte/Produto:</span>
                  <span className="text-[12.5px] font-bold" style={{ color: "var(--ink2)" }}>{lead.segment}</span>
                </div>
              )}
              {(lead?.bitrix_id || (lead && (noteCounts.get(lead.id) || 0) > 0)) && (
                <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                  {lead?.bitrix_id && (
                    <span className="qsx-chip prio-baixa" style={{ fontVariantNumeric: "tabular-nums" }} title="ID do cliente (Bitrix)">ID {lead.bitrix_id}</span>
                  )}
                  {lead && (noteCounts.get(lead.id) || 0) > 0 && (
                    <span className="qsx-chip" style={{ background: "var(--info-bg)", color: "var(--info)", borderColor: "transparent" }} title="Este lead tem observações no perfil">
                      📝 {noteCounts.get(lead.id)} obs.
                    </span>
                  )}
                </div>
              )}
              {lead?.phone && (
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(formatPhoneDisplay(lead.phone));
                      setPhoneCopied(true);
                      setTimeout(() => setPhoneCopied(false), 2000);
                    } catch { /* clipboard bloqueado */ }
                  }}
                  className="flex items-center gap-1.5 mt-1 text-[13px] font-bold hover:underline"
                  style={{ color: phoneCopied ? "var(--ok)" : "var(--ink2)", fontVariantNumeric: "tabular-nums" }}
                  title="Copiar telefone"
                >
                  {formatPhoneDisplay(lead.phone)}
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
                  {phoneCopied && <span className="text-[11px] font-semibold">copiado!</span>}
                </button>
              )}
            </div>
            <div className="qsx-hero-selos ml-auto flex items-center gap-2 shrink-0 flex-wrap justify-end">
              {(() => {
                const c = classifyTask(task);
                const attempt = getAttemptCount(task);
                return (
                  <>
                    {/* "Novo" foi extinto: todo lead sem 1º contato é FUP 1. As DUAS
                        visões, com nomes distintos (decisão do Bruno): o DIA do
                        plano da cadência e a TENTATIVA real de contato. */}
                    <span className="qsx-chip" style={{ background: "var(--warn-bg)", color: "var(--warn)", borderColor: "transparent" }} title={`Dia ${c.fupDay} do plano da cadência (pela data)`}>FUP dia {c.fupDay}</span>
                    <span className="qsx-chip" style={{}} title={`${attempt}ª tentativa real de contato (independe de atraso)`}>{attempt}ª tentativa</span>
                    {c.overdue && (
                      <span className="qsx-chip" style={{ background: "var(--danger-bg)", color: "var(--danger)", borderColor: "transparent" }} title="Atividade atrasada (venceu antes de hoje — o status é derivado da data, nunca gravado)">
                        ⚠ Atrasada · era {new Date(task.scheduled_at).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
                      </span>
                    )}
                  </>
                );
              })()}
              <span className="qsx-chip prio-baixa">{getActivityLabel(task.channel_type)}</span>
            </div>
          </div>

          {/* O QUE O CLIENTE JÁ RESPONDEU no formulário da LP — ACIMA do botão
              de ligar, que é onde o Bruno pediu (14/09) e onde o olho passa
              antes de discar. As respostas vivem no card do Bitrix; quem lê é o
              /api/lead-formulario. Lead sem resposta não ocupa linha nenhuma. */}
          {lead && <RespostasDoFormulario leadId={lead.id} />}
          {/* Ficha SPIN/BANT (30/11): fechada numa linha; abre pra anotar o que descobriu. */}
          {lead && <FichaSpin leadId={lead.id} />}

          {/* Ação de contato do card: UMA por atividade, conforme o canal da tarefa.
            Atividade de "Ligação" mostra só "Ligar"; atividade de "WhatsApp" mostra só
            "WhatsApp" — nunca as duas juntas (evita 2 execuções na mesma atividade).
            Os demais canais (e-mail, LinkedIn, Ligação-WhatsApp) usam o botão do
            renderChannelAction logo abaixo. */}
        {lead?.phone && task.channel_type === "ligacao" && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => { pinTaskForCall(task); callViaSip(lead.phone, { leadName: lead.full_name, leadId: lead.id }); }}
              className="qsx-btn qsx-btn-green"
              title="Ligar pelo webfone (VoIP)"
            >
              <ChannelIcon type="ligacao" size={16} />Ligar
            </button>
            {/* ── NADA DE WHATSAPP NA ATIVIDADE DE PABX ────────────────────────
                Esta é uma atividade de "Ligação" — telefone comum, pelo tronco
                da BravoTech. O botão de ligar pelo WhatsApp morava aqui do lado
                e misturava dois canais na mesma atividade: o SDR executava a
                tarefa de PABX por um caminho que a Meta cobra, registra na conta
                do WhatsApp e exige permissão do cliente. E quando a permissão
                faltava (o caso de 273 dos 275 conferidos), esta tarefa de
                telefone ainda oferecia um "Pedir permissão" que não tem nada a
                ver com ela.
                A ligação pelo WhatsApp tem canal PRÓPRIO — `ligacao_whatsapp` —
                e é lá que ela vive, com a fila já filtrada por quem autorizou. */}
          </div>
        )}
        {lead?.phone && task.channel_type === "whatsapp" && (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => openWhatsAppForTask(task, lead)}
              className="qsx-btn qsx-btn-green"
              title={getScriptForTask(task) ? "Abrir WhatsApp com o roteiro da atividade preenchido" : "Abrir conversa no WhatsApp"}
            >
              <IconWhatsApp size={16} />WhatsApp
            </button>
          </div>
        )}

        {task.notes && <div className="qsx-hbox">{task.notes}</div>}

        {/* Roteiro da atividade (script_text da cadência) — Sprint 4, item 6: o
            gestor escrevia e o SDR nunca via. Colapsável; no WhatsApp ele também
            vira a mensagem pré-preenchida do modal. */}
        {(() => {
          const script = getScriptForTask(task);
          if (!script) return null;
          const filled = fillTemplate(script, { name: lead?.full_name, segment: lead?.segment, sdr: lead?.owner?.name ?? currentUser?.name });
          return (
            <div className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--border)", background: "var(--surface-2)", borderRadius: 8 }}>
              <button
                onClick={() => setScriptOpen((o) => !o)}
                className="w-full flex items-center gap-2 px-3.5 py-2.5 text-left"
                style={{ background: "transparent", border: 0, cursor: "pointer", fontFamily: "inherit" }}
                aria-expanded={scriptOpen}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--muted)" }}>
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                </svg>
                <span className="text-[12px] font-medium" style={{ color: "var(--subtle)" }}>Roteiro desta atividade</span>
                <svg
                  width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
                  style={{ color: "var(--ink3)", marginLeft: "auto", transform: scriptOpen ? "rotate(180deg)" : "none", transition: "transform .15s" }}
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              {scriptOpen && (
                <div className="px-3.5 pb-3">
                  <p className="text-[13px] leading-relaxed m-0" style={{ color: "var(--ink2)", whiteSpace: "pre-wrap" }}>{filled}</p>
                  <button
                    onClick={async () => {
                      try { await navigator.clipboard.writeText(filled); showToast("Roteiro copiado"); }
                      catch { notifyError("Não foi possível copiar o roteiro."); }
                    }}
                    className="mt-2 text-[12px] font-medium hover:underline"
                    style={{ color: "var(--text)", background: "none", border: 0, cursor: "pointer", padding: 0, fontFamily: "inherit" }}
                  >
                    Copiar roteiro
                  </button>
                </div>
              )}
            </div>
          );
        })()}

          {/* Ações: botão do canal + concluir atividade + pular */}
          <div className="flex items-center gap-2.5 flex-wrap">
            {renderChannelAction(task, lead)}
            <button onClick={() => handleConcludeActivity(task)} className="qsx-btn qsx-btn-primary" title="Marcar como concluída — atalho: C">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
              Concluir atividade <span className="qsx-kbd" style={{ borderColor: "currentColor", color: "inherit", opacity: .6 }}>C</span>
            </button>
            <button
              onClick={() => setSkipMenuOpen((o) => !o)}
              className="qsx-btn qsx-btn-ghost"
              style={{ marginLeft: "auto" }}
            >
              <IconSkip />
              Pular
            </button>
          </div>

          {/* Classificação da ligação (abre ao Concluir uma atividade de ligação) */}
          {classifyFor?.taskId === task.id && (
            <div className="mt-1 rounded-2xl overflow-hidden" style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
              <div className="px-4 pt-3.5 pb-3" style={{ borderBottom: "1px solid var(--line2)" }}>
                <div className="flex items-center gap-2">
                  <span className="flex items-center justify-center w-7 h-7 rounded-lg shrink-0" style={{ background: "var(--surface-2)", color: "var(--muted)" }}>
                    <ChannelIcon type="ligacao" size={15} />
                  </span>
                  <h3 className="text-[15px] font-extrabold leading-tight" style={{ color: "var(--ink)" }}>
                    Classifique a sua ligação com {classifyFor.leadName}
                  </h3>
                </div>
                <p className="text-[12.5px] mt-1.5 ml-9" style={{ color: "var(--ink3)" }}>
                  {classifyFor.phone ? `Ligação para ${classifyFor.phone}, ` : "Ligação "}realizada em {classifyFor.atLabel}
                </p>
              </div>

              <div className="p-3 grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(230px, 1fr))" }} role="radiogroup" aria-label="Classificação da ligação">
                {CALL_CLASSIFICATIONS.map((opt) => {
                  const on = classifySel === opt.key;
                  return (
                    <button
                      key={opt.key}
                      role="radio"
                      aria-checked={on}
                      onClick={() => setClassifySel(opt.key)}
                      className="text-left rounded-xl p-3 transition-all"
                      style={{
                        border: on ? "1px solid var(--text)" : "1px solid var(--border)",
                        background: on ? "var(--surface-2)" : "var(--surface)",
                        boxShadow: "none",
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className="mt-0.5 flex items-center justify-center rounded-full shrink-0"
                          style={{ width: 16, height: 16, border: on ? "5px solid var(--text)" : "2px solid var(--border)" }}
                        />
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-bold leading-tight" style={{ color: "var(--text)" }}>{opt.label}</div>
                          <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--ink3)" }}>{opt.desc}</div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 px-3 pb-3">
                <button
                  onClick={handleClassifyCall}
                  disabled={!classifySel || finalizing}
                  className="qsx-btn qsx-btn-green"
                  style={{ opacity: !classifySel || finalizing ? 0.5 : 1 }}
                >
                  {finalizing ? "Registrando…" : "Concluir ligação"}
                </button>
                <button
                  onClick={() => { setClassifyFor(null); setClassifySel(null); }}
                  className="qsx-btn qsx-btn-ghost"
                >
                  Cancelar
                </button>
                {classifySel === "com_avanco" && (
                  <span className="text-[11.5px] ml-1" style={{ color: "var(--ink3)" }}>→ abre o agendamento da reunião</span>
                )}
              </div>
            </div>
          )}

          {/* Motivo do pulo (vai pro skip_reason). A ÚLTIMA atividade do lead é
              INTOCÁVEL (decisão do Bruno): pular deixaria o lead sem próximo
              passo — fora da fila de todo mundo. O SDR conclui com desfecho. */}
          {skipMenuOpen && (() => {
            const isLastOfLead = !tasks.some(
              (t) => t.lead_id === task.lead_id && t.id !== task.id && (t.status === "pendente" || t.status === "atrasada"),
            );
            if (isLastOfLead) {
              return (
                <div className="flex items-center gap-2 p-2.5 rounded-xl flex-wrap" style={{ background: "var(--danger-bg)", border: "1px solid transparent" }}>
                  <span className="text-[13px] font-semibold" style={{ color: "var(--danger)" }}>
                    🚫 Esta é a ÚLTIMA atividade deste lead — não dá pra pular. Conclua com um desfecho
                    (Ganho, Pediu retorno, Perdido, Não atendeu…) ou reagende:
                  </span>
                  {/* Reagendar NÃO mata a tarefa — seguro mesmo sendo a última (item 5). */}
                  {["Aguardando retorno", "Horário inadequado"].map((reason) => (
                    <button
                      key={reason}
                      onClick={async () => { setSkipMenuOpen(false); await postponeTask(task, "dia_util", reason); }}
                      className="qsx-out"
                      title="Reagenda a atividade pro próximo dia útil (não a encerra)"
                    >
                      {reason}
                    </button>
                  ))}
                  <button onClick={() => setSkipMenuOpen(false)} className="text-[13px] font-semibold hover:underline" style={{ color: "var(--ink3)", marginLeft: "auto" }}>
                    Entendi
                  </button>
                </div>
              );
            }
            return (
              <div className="flex items-center gap-2 p-2.5 rounded-xl flex-wrap" style={{ background: "var(--line2)" }}>
                <span className="text-[13px] font-semibold" style={{ color: "var(--ink2)" }}>Por que está pulando?</span>
                {["Aguardando retorno", "Horário inadequado", "Priorizar outro", "Outro"].map((reason) => (
                  <button
                    key={reason}
                    onClick={async () => {
                      // "Aguardando retorno" e "Horário inadequado" REAGENDAM em vez
                      // de matar (Sprint 4, item 5): a tarefa segue viva no próximo
                      // dia útil da cadência — antes esses motivos encerravam a
                      // atividade sem criar próximo passo nenhum.
                      if (reason === "Aguardando retorno" || reason === "Horário inadequado") {
                        setSkipMenuOpen(false);
                        await postponeTask(task, "dia_util", reason);
                        return;
                      }
                      // Guarda extra no banco: se ESTA virou a última atividade aberta
                      // no meio do caminho (corrida), o pulo é barrado do mesmo jeito.
                      const { data: others } = await supabase
                        .from("qs_tasks")
                        .select("id")
                        .eq("lead_id", task.lead_id)
                        .in("status", ["pendente", "atrasada"])
                        .neq("id", task.id)
                        .limit(1);
                      if (!others || others.length === 0) {
                        notifyError("Esta virou a última atividade do lead — pular não é permitido. Conclua com um desfecho.");
                        setSkipMenuOpen(false);
                        return;
                      }
                      // Só some da fila se o pulo realmente gravou (senão o card
                      // sumia e voltava no refresh de 60s, parecendo bug).
                      const skipped = await skipTask(task.id, reason);
                      if (!skipped) return;
                      setTasks((prev) => prev.filter((t) => t.id !== task.id));
                      setActiveTaskId(null);
                      setSkipMenuOpen(false);
                    }}
                    className="qsx-out"
                    title={reason === "Aguardando retorno" || reason === "Horário inadequado"
                      ? "Reagenda a atividade pro próximo dia útil (não a encerra)"
                      : undefined}
                  >
                    {reason}
                  </button>
                ))}
                <button onClick={() => setSkipMenuOpen(false)} className="text-[13px] font-semibold hover:underline" style={{ color: "var(--ink3)", marginLeft: "auto" }}>
                  Cancelar
                </button>
              </div>
            );
          })()}

          {/* Transferir 1 lead pra outro SDR (item 5) */}
          {transferOpen && lead && (
            <div className="flex items-center gap-2 p-2.5 rounded-xl flex-wrap" style={{ background: "var(--line2)" }}>
              <span className="text-[13px] font-semibold" style={{ color: "var(--ink2)" }}>Transferir este lead para:</span>
              <select value={transferTo} onChange={(e) => setTransferTo(e.target.value)} className="qsx-fchip" style={{ height: 38 }}>
                <option value="">Escolha um SDR…</option>
                {otherSdrs.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <button onClick={() => handleTransfer(task)} disabled={!transferTo} className="qsx-btn qsx-btn-blue" style={{ height: 38, opacity: transferTo ? 1 : 0.5 }}>Enviar lead</button>
              <button onClick={() => { setTransferOpen(false); setTransferTo(""); }} className="qsx-btn qsx-btn-ghost" style={{ height: 38 }}>Cancelar</button>
            </div>
          )}

          {/* Editar/reagendar a atividade (Sprint 4, item 1) — data, horário, canal e notas */}
          {editFor === task.id && (
            <div className="flex items-end gap-2 p-2.5 rounded-xl flex-wrap" style={{ background: "var(--line2)" }}>
              <div>
                <label className="block text-[11px] font-bold mb-1" style={{ color: "var(--ink3)" }}>Nova data</label>
                <input
                  type="date"
                  value={editDraft.date}
                  onChange={(e) => setEditDraft((p) => ({ ...p, date: e.target.value }))}
                  className="qsx-fchip"
                  style={{ height: 38, borderRadius: 10 }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1" style={{ color: "var(--ink3)" }}>Horário</label>
                <input
                  type="time"
                  value={editDraft.time}
                  onChange={(e) => setEditDraft((p) => ({ ...p, time: e.target.value }))}
                  className="qsx-fchip"
                  style={{ height: 38, borderRadius: 10 }}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1" style={{ color: "var(--ink3)" }}>Canal</label>
                <select
                  value={editDraft.channel}
                  onChange={(e) => setEditDraft((p) => ({ ...p, channel: e.target.value as ChannelType }))}
                  className="qsx-fchip"
                  style={{ height: 38, borderRadius: 10 }}
                >
                  {(["ligacao", "ligacao_whatsapp", "whatsapp", "email", "linkedin", "instagram", "pesquisa"] as ChannelType[])
                    .filter((ch) => channelOptions(editDraft.channel).includes(ch))
                    .map((ch) => (
                    <option key={ch} value={ch}>{CHANNEL_LABELS[ch]}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-w-[180px]">
                <label className="block text-[11px] font-bold mb-1" style={{ color: "var(--ink3)" }}>Notas da atividade</label>
                <input
                  type="text"
                  value={editDraft.notes}
                  onChange={(e) => setEditDraft((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Ex.: ligar depois das 14h"
                  className="w-full px-3 text-[13px] rounded-[10px]"
                  style={{ height: 38, border: "1px solid var(--line)", background: "var(--card)", outline: "none", fontFamily: "inherit", color: "var(--ink)" }}
                />
              </div>
              <button
                onClick={() => handleSaveEdit(task)}
                disabled={!editDraft.date || savingEdit}
                className="qsx-btn qsx-btn-blue"
                style={{ height: 38, opacity: !editDraft.date || savingEdit ? 0.5 : 1 }}
              >
                {savingEdit ? "Salvando…" : "Salvar"}
              </button>
              <button onClick={() => setEditFor(null)} className="qsx-btn qsx-btn-ghost" style={{ height: 38 }}>Cancelar</button>
            </div>
          )}

          {/* Observações + desfecho (itens 1 e 4) */}
          <div style={{ borderTop: "1px solid var(--line2)", paddingTop: 14 }}>
            <div className="flex items-center justify-between mb-2">
              <div className="qsx-side-lab" style={{ margin: 0 }}>Observações da atividade</div>
              <button onClick={() => handleSaveObs(task.lead_id)} disabled={!obsText.trim() || savingObs} className="text-[12px] font-bold" style={{ color: obsText.trim() ? "var(--text)" : "var(--ink3)" }}>
                {savingObs ? "Salvando…" : "Salvar no Bitrix"}
              </button>
            </div>
            <textarea
              value={obsText}
              onChange={(e) => setObsText(e.target.value)}
              rows={2}
              placeholder="Anote o que rolou no contato… (vai como resumo para o Bitrix)"
              className="w-full px-3 py-2 text-sm rounded-xl resize-none"
              style={{ border: "1px solid var(--line)", background: "var(--card)", outline: "none", fontFamily: "inherit", color: "var(--ink)" }}
            />

            <div className="qsx-side-lab" style={{ margin: "12px 0 9px" }}>
              {/* Número REAL da tentativa, sem clampar em 5 — o clamp escondia a 6ª, 7ª… */}
              Como foi o contato? · Tentativa {getAttemptCount(task)}/{MAX_CONTACT_ATTEMPTS}
              {getAttemptCount(task) >= MAX_CONTACT_ATTEMPTS && (
                <span className="ml-2 text-[11px] font-bold" style={{ color: getAttemptCount(task) > MAX_CONTACT_ATTEMPTS ? "var(--danger)" : "var(--warn)" }} title="Limite de tentativas sem contato atingido — considere dar Perdido, transferir ou mudar o canal">
                  {getAttemptCount(task) > MAX_CONTACT_ATTEMPTS ? "⚠ acima do limite de tentativas" : "⚠ última tentativa"}
                </span>
              )}
            </div>
            {/* Caminho principal: positivo em destaque, retorno/perdido médios */}
            <div className="flex items-center gap-2 flex-wrap">
              <button onClick={() => openMeetingGanho(task)} className="qsx-out-primary">
                Ganho / Agendou <span className="qsx-kbd">1</span>
              </button>
              <button onClick={() => openExtraFromRetorno(task)} className="qsx-out" data-tone="neutral">
                Pediu retorno <span className="qsx-kbd">2</span>
              </button>
              <button
                onClick={() => setPendingResult({ taskId: task.id, result: "sem_interesse" })}
                className="qsx-out"
                data-tone="lose"
                data-on={pending === "sem_interesse" ? "1" : undefined}
              >
                Perdido <span className="qsx-kbd">3</span>
              </button>
            </div>
            {/* Desfechos "sem contato" — recuados, o SDR só olha quando precisa */}
            <div className="flex items-center gap-2 flex-wrap mt-2.5">
              <span className="text-[12px] font-semibold" style={{ color: "var(--ink3)" }}>Sem contato:</span>
              {["nao_atendeu", "caixa_postal", "numero_errado", "desligou"].map((key, idx) => (
                <button
                  key={key}
                  onClick={() => setPendingResult({ taskId: task.id, result: key })}
                  className="qsx-out-mini"
                  data-on={pending === key ? "1" : undefined}
                >
                  {outcomes.find((o) => o.key === key)?.label} <span className="qsx-kbd">{idx + 4}</span>
                </button>
              ))}
            </div>
            {pending && (
              <div className="mt-3 flex items-center gap-2 p-2.5 rounded-xl flex-wrap" style={{ background: "var(--warn-bg)", border: "1px solid var(--warn-line)" }}>
                <span className="text-[13px]" style={{ color: "var(--ink2)" }}>
                  Confirmar: <b style={{ color: "var(--ink)" }}>{outcomes.find((o) => o.key === pending)?.label}</b>?
                  {autoFinish?.taskId === task.id && <b style={{ color: "var(--warn)" }}> · concluindo em {autoFinish.secs}s</b>}
                  {obsText.trim() && <span style={{ color: "var(--ink3)" }}> (a observação vai junto no resumo)</span>}
                </span>
                {/* Perder um lead sem dizer por quê custa o aprendizado inteiro:
                    era assim que 156 dos 159 perdidos ficaram sem causa. */}
                {pending === "sem_interesse" && (
                  <select
                    value={pendingLossReason}
                    onChange={(e) => setPendingLossReason(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg text-[13px]"
                    style={{ border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)" }}
                    aria-label="Motivo da perda"
                  >
                    <option value="">Por que perdeu? *</option>
                    {lossReasons.map((r) => (
                      <option key={r.id} value={r.id}>{r.label}</option>
                    ))}
                  </select>
                )}
                <button
                  onClick={async () => {
                    if (finalizing) return; // anti duplo-clique
                    setAutoFinish(null);
                    setFinalizing(true);
                    try {
                      await handleContactResult(task.id, pending, pendingLossReason || undefined);
                      setPendingResult(null);
                      setPendingLossReason("");
                    } finally {
                      setFinalizing(false);
                    }
                  }}
                  disabled={finalizing || (pending === "sem_interesse" && !pendingLossReason)}
                  title={pending === "sem_interesse" && !pendingLossReason ? "Escolha o motivo da perda antes de finalizar" : undefined}
                  className="qsx-btn qsx-btn-orange"
                  style={{ height: 38, marginLeft: "auto", opacity: finalizing || (pending === "sem_interesse" && !pendingLossReason) ? 0.6 : 1 }}
                >
                  {finalizing ? "Finalizando…" : "Finalizar"}
                </button>
                {autoFinish?.taskId === task.id && (
                  <button onClick={() => setAutoFinish(null)} disabled={finalizing} className="qsx-btn qsx-btn-ghost" style={{ height: 38 }} title="Parar o auto-concluir e decidir com calma">
                    Manter aberto
                  </button>
                )}
                <button onClick={() => { setAutoFinish(null); setPendingResult(null); setPendingLossReason(""); }} disabled={finalizing} className="qsx-btn qsx-btn-ghost" style={{ height: 38 }}>
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>

        {/* "A seguir" SEMPRE aparece. Antes ele sumia quando o WhatsApp abria —
            e o SDR ficava sem enxergar a própria fila justamente enquanto
            atendia. Agora, com o QS estreito, ele desce pra baixo do card
            (regra .qs-app-narrow no CSS) em vez de desaparecer. */}
        {upNext.length > 0 && (
          <div className="qsx-hero-side">
            <div className="qsx-side-lab">A seguir · clique para atender</div>
            {upNext.map((t) => {
              const l = getLeadForTask(t);
              const p = t.priority as PriorityLevel;
              return (
                <div key={t.id} className="qsx-mini" onClick={() => selectActive(t.id)} title="Atender este lead">
                  <span className="qsx-mini-time">{formatTime(t.scheduled_at)}</span>
                  <span className={`qsx-chan-ic ${CHANNEL_IC_CLASS[t.channel_type]}`} style={{ width: 34, height: 34, borderRadius: 10 }}>
                    <ChannelIcon type={t.channel_type} size={15} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="qsx-mini-n">{l?.full_name || "Lead"}</div>
                    <div className="qsx-mini-c">{l?.company_name || "—"}</div>
                  </div>
                  <span className={`qsx-dot dot-${p}`} />
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ── RENDER ─────────────────────────────────────────────────────────────────

  if (loading) {
    // Skeleton no formato da tela real (saudação + hero + pílulas)
    const sk = (w: string | number, h: number, r = 12) => (
      <div style={{ width: w, height: h, borderRadius: r, background: "var(--line2, #EEF1F5)", animation: "skPulse 1.4s ease-in-out infinite" }} />
    );
    return (
      <div className="flex flex-col h-full overflow-hidden">
        <style>{`@keyframes skPulse { 0%,100% { opacity: 1 } 50% { opacity: .55 } }`}</style>
        <div className="px-4 md:px-6 pt-5 pb-4" style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
          <div className="flex flex-col gap-4" style={{ maxWidth: "none" }}>
            <div className="flex flex-wrap items-center gap-3">{sk(180, 24)}{sk(300, 16)}</div>
            <div className="flex flex-wrap items-center gap-3">{sk("40%", 48, 14)}{sk(150, 48, 14)}{sk(140, 48, 14)}{sk(140, 48, 14)}</div>
            <div className="flex flex-wrap items-center gap-8">{sk(180, 30)}{sk(180, 30)}</div>
          </div>
        </div>
        <div className="px-4 md:px-6 pt-4">
          <div className="flex flex-col gap-3" style={{ maxWidth: "none" }}>
            {sk("100%", 260, 22)}
            {sk("100%", 76, 20)}
            {sk("100%", 76, 20)}
            {sk("100%", 76, 20)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col min-h-full">
      {/* CSS Keyframes */}
      <style>{`
        @keyframes pulseRed { 0%,100% { opacity:1 } 50% { opacity:0.5 } }
        @keyframes pulseBorderRed { 0%,100% { border-left-color: #EF4444; } 50% { border-left-color: #FCA5A5; } }
        @keyframes flashGreen { 0% { background: #D1FAE5; } 100% { background: transparent; } }
        @keyframes flashGray { 0% { background: #F3F4F6; } 100% { background: transparent; } }
        @keyframes pulseBanner { 0%,100% { opacity:1 } 50% { opacity:0.85 } }
        @keyframes confettiFall {
          0% { transform: translateY(-10px) rotate(0deg); opacity: 1; }
          100% { transform: translateY(calc(100vh/var(--qs-zoom,1))) rotate(720deg); opacity: 0; }
        }
        @keyframes toastIn { 0% { opacity: 0; transform: translateY(20px); } 100% { opacity: 1; transform: translateY(0); } }
        @keyframes toastOut { 0% { opacity: 1; transform: translateY(0); } 100% { opacity: 0; transform: translateY(20px); } }

        /* ── Fila de hoje — redesign (out/2026, Comercial-Fila.dc.html) ──
           Só tokens: superfícies neutras, cor apenas pra status, controles de
           36px, raio 8/12, sem sombra colorida. Um único botão primário (preto). */
        .qsx-page { max-width: var(--content-max-wide, 1320px); margin: 0 auto; }
        .qsx-greet-line { font-size: 13px; color: var(--muted); }
        .qsx-h1 { margin: 2px 0 0; font-size: 24px; font-weight: 600; letter-spacing: -.02em; color: var(--text); }
        .qsx-hl { color: var(--text); font-weight: 600; }

        .qsx-search { flex: 1 1 320px; min-width: 0; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; color: var(--subtle); }
        .qsx-search input { border: 0; outline: 0; background: transparent; flex: 1; min-width: 0; font-size: 14px; color: var(--text); font-family: inherit; }
        .qsx-search input::placeholder { color: var(--subtle); }
        .qsx-search:focus-within { border-color: var(--text); }

        .qsx-btn { height: 36px; padding: 0 14px; border-radius: 8px; font-weight: 500; font-size: 13px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; white-space: nowrap; font-family: inherit; text-decoration: none; transition: background .12s, opacity .12s; }
        .qsx-btn:hover { background: var(--surface-2); }
        /* Primário: o único preto da tela (Cadastrar lead / Concluir). */
        .qsx-btn-orange, .qsx-btn-primary { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
        .qsx-btn-orange:hover, .qsx-btn-primary:hover { background: var(--primary); opacity: .9; }
        /* Ações de canal (Ligar, WhatsApp, E-mail…): secundário com o ícone em verde. */
        .qsx-btn-green, .qsx-btn-blue, .qsx-btn-ghost, .qsx-btn-soft { background: var(--surface); color: var(--text); border-color: var(--border); }
        .qsx-btn-green svg { color: var(--ok); }
        .qsx-btn-green:hover, .qsx-btn-blue:hover, .qsx-btn-ghost:hover, .qsx-btn-soft:hover { background: var(--surface-2); }
        /* Quanto tempo a permissão ainda vale, colado no botão de ligar. A
           permissão temporária dura 7 dias: quem não ligar dentro dela precisa
           pedir de novo, e o pedido tem limite de 1 por 24h. */
        .qsx-validade { margin-left: 2px; font-size: 11px; font-weight: 500; padding: 1px 6px; border-radius: 999px; background: var(--ok-bg); color: var(--ok); }

        /* Faixa das metas — um card, colunas separadas por linha fina */
        .qsx-metas { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
        .qsx-meta { padding: 14px 16px; display: flex; flex-direction: column; gap: 6px; min-width: 0; border-right: 1px solid var(--border); }
        .qsx-meta:last-child { border-right: 0; }
        .qsx-mlab { font-size: 12px; font-weight: 500; color: var(--subtle); display: flex; align-items: center; gap: 6px; }
        .qsx-mval { font-size: 22px; font-weight: 600; letter-spacing: -.02em; color: var(--text); font-variant-numeric: tabular-nums; line-height: 1.15; }
        .qsx-mval small { font-size: 13px; font-weight: 400; color: var(--subtle); letter-spacing: 0; margin-left: 4px; }
        .qsx-msub { font-size: 12px; color: var(--subtle); font-variant-numeric: tabular-nums; }
        .qsx-bar { height: 6px; border-radius: 99px; background: var(--surface-2); overflow: hidden; }
        .qsx-bar i { display: block; height: 100%; border-radius: 99px; background: var(--text); }
        /* Barra com ritmo: o risco marca onde a meta deveria estar agora */
        .qsx-bar--ritmo { position: relative; height: 8px; overflow: visible; }
        .qsx-bar--ritmo i { border-radius: 99px; transition: width .4s; }
        .qsx-bar--ritmo b { position: absolute; top: -3px; width: 2px; height: 14px; margin-left: -1px; border-radius: 1px; background: var(--text); opacity: .55; }
        .qsx-dayinput { font: inherit; font-size: 12px; font-weight: 500; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 6px; padding: 1px 6px; height: 24px; }
        html.dark .qsx-dayinput { color-scheme: dark; }

        /* Ligações e mensagens por usuário (Time hoje) */
        .qsx-cm { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap; }
        .qsx-cm-title { font-size: 12px; font-weight: 500; color: var(--subtle); }
        .qsx-cm-list { display: flex; flex-wrap: wrap; gap: 6px 8px; }
        .qsx-cm-item { display: inline-flex; align-items: center; gap: 10px; height: 28px; padding: 0 10px; background: var(--surface); border: 1px solid var(--border); border-radius: 999px; }
        .qsx-cm-name { font-size: 12px; font-weight: 600; color: var(--text); max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .qsx-cm-stat { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
        .qsx-cm-stat b { color: var(--text); font-weight: 600; }
        .qsx-cm-stat svg { opacity: 1; }

        /* Card da atividade em foco (hero) */
        .qsx-hero { display: flex; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
        .qsx-hero-accent { width: 3px; flex: none; }
        .acc-alta { background: var(--danger); } .acc-media { background: var(--warn); } .acc-baixa { background: var(--border); }
        .qsx-hero-main { flex: 1; padding: 18px 20px; display: flex; flex-direction: column; gap: 12px; min-width: 0; }
        .qsx-eyebrow { font-size: 12px; font-weight: 500; color: var(--subtle); }
        .qsx-hln { font-size: 20px; font-weight: 600; letter-spacing: -.02em; margin: 0; color: var(--text); }
        .qsx-hco { font-size: 13px; color: var(--muted); margin-top: 2px; }
        .qsx-hbox { background: var(--surface-2); border: 0; border-radius: 8px; padding: 10px 12px; font-size: 13px; color: var(--muted); line-height: 1.5; }
        .qsx-hbox b { color: var(--text); font-weight: 600; }
        .qsx-hero-side { width: 280px; flex: none; border-left: 1px solid var(--border); padding: 16px; background: var(--surface); display: flex; flex-direction: column; gap: 2px; }
        .qsx-side-lab { font-size: 12px; font-weight: 500; color: var(--subtle); margin-bottom: 6px; }
        .qsx-mini { display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px; cursor: pointer; }
        .qsx-mini:hover { background: var(--surface-2); }
        .qsx-mini-time { font-size: 13px; font-weight: 500; color: var(--muted); width: 42px; font-variant-numeric: tabular-nums; }
        .qsx-mini-n { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
        .qsx-mini-c { font-size: 12px; color: var(--subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

        /* Ícone de canal — colorido (pedido do Bruno, 26/10): bate o olho e sabe o canal */
        .qsx-chan-ic { display: flex; align-items: center; justify-content: center; flex: none; }
        .ic-call { background: rgba(21,128,61,.12); color: #15803D; }
        .ic-whats { background: rgba(37,211,102,.14); color: #16A34A; }
        .ic-mail { background: var(--info-bg); color: var(--info); }
        .ic-pesquisa { background: rgba(79,70,229,.12); color: #4F46E5; }
        .ic-linkedin { background: rgba(10,102,194,.12); color: #0A66C2; }
        .ic-social { background: rgba(219,39,119,.11); color: #DB2777; }
        html.dark .ic-call { color: #4ADE80; } html.dark .ic-whats { color: #4ADE80; }
        html.dark .ic-pesquisa { color: #A5B4FC; } html.dark .ic-linkedin { color: #60A5FA; } html.dark .ic-social { color: #F472B6; }

        /* Resumo por canal — controle segmentado (Todos · Ligação · WhatsApp…) */
        .qsx-chan-row { display: inline-flex; flex-wrap: wrap; gap: 2px; padding: 3px; border-radius: 10px; background: var(--surface-2); }
        .qsx-chan-chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 7px; background: transparent; border: 0; cursor: pointer; font-family: inherit; color: var(--muted); }
        .qsx-chan-chip:hover { color: var(--text); }
        .qsx-chan-chip.on { background: var(--surface); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
        .qsx-chan-lab { font-size: 13px; font-weight: 500; }
        .qsx-chan-n { font-size: 12px; color: var(--subtle); font-variant-numeric: tabular-nums; }
        .qsx-chan-chip.on .qsx-chan-n { color: var(--muted); }

        /* Selos (badge) */
        .qsx-chip { height: 22px; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; border: 1px solid var(--border); color: var(--muted); background: transparent; }
        .prio-alta { color: var(--danger); background: var(--danger-bg); border-color: transparent; }
        .prio-media { color: var(--warn); background: var(--warn-bg); border-color: transparent; }
        .prio-baixa { color: var(--muted); background: transparent; }
        .qsx-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
        .dot-alta { background: var(--danger); } .dot-media { background: var(--warn); } .dot-baixa { background: var(--subtle); }

        /* Rótulo de grupo (Manhã / Tarde) */
        .qsx-glabel { font-size: 12px; font-weight: 500; color: var(--subtle); margin: 20px 2px 8px; }

        /* Linha da fila — lista contínua num card só */
        .qsx-list { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
        .qsx-pill { display: flex; align-items: center; gap: 12px; min-height: 60px; padding: 10px 16px; background: var(--surface); border: 0; border-bottom: 1px solid var(--border); cursor: pointer; transition: background .12s; }
        .qsx-pill:last-child { border-bottom: 0; }
        .qsx-pill:hover { background: var(--surface-2); }
        .qsx-pill.sel { background: var(--surface-2); box-shadow: inset 3px 0 0 var(--text); }
        .qsx-pill.marcada { background: var(--ok-bg); box-shadow: inset 3px 0 0 var(--ok); }
        .qsx-pill .qsx-chan-ic { width: 32px !important; height: 32px !important; border-radius: 50% !important; }
        .qsx-time { font-variant-numeric: tabular-nums; font-weight: 500; color: var(--text); font-size: 13px; width: 44px; flex: none; }
        .qsx-lname { font-weight: 600; font-size: 14px; color: var(--text); }
        .qsx-pco { font-size: 12px; color: var(--subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .qsx-pco b { color: var(--muted); font-weight: 500; }
        .qsx-pa { width: 32px; height: 32px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); display: flex; align-items: center; justify-content: center; cursor: pointer; flex: none; transition: background .12s; }
        .qsx-pa:hover { background: var(--surface-2); color: var(--text); }
        .qsx-pa-wa { color: var(--ok); }
        .qsx-pa-wa:hover { background: var(--ok-bg); color: var(--ok); }
        .qsx-pa-go { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
        .qsx-pa-go:hover { background: var(--primary); opacity: .9; }

        /* Filtro (select) — controle de 36px */
        .qsx-fchip { height: 36px; padding: 0 12px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); font-size: 13px; font-weight: 500; color: var(--muted); cursor: pointer; font-family: inherit; outline: 0; }
        .qsx-fchip:hover { background: var(--surface-2); }
        .qsx-fchip.on { color: var(--text); border-color: var(--text); }

        /* Nome do lead clicável (abre as informações) */
        .qsx-name-btn { background: none; border: 0; padding: 0; font: inherit; color: inherit; cursor: pointer; text-align: left; min-width: 0; max-width: 100%; }
        .qsx-name-btn.qsx-lname:hover, .qsx-name-btn:hover .qsx-hln { text-decoration: underline; text-underline-offset: 3px; }

        /* Desfecho do contato */
        .qsx-out { height: 32px; padding: 0 12px; border-radius: 8px; font-size: 13px; font-weight: 500; border: 1px solid var(--border); background: var(--surface); color: var(--muted); cursor: pointer; white-space: nowrap; font-family: inherit; transition: background .12s; }
        .qsx-out:hover { background: var(--surface-2); color: var(--text); }
        .qsx-out[data-tone="win"] { color: var(--ok); }
        .qsx-out[data-tone="lose"] { color: var(--danger); }
        .qsx-out[data-on="1"] { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }

        /* Botão pequeno de ícone (ex.: Transferir) */
        .qsx-icon-sm { width: 30px; height: 30px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--subtle); display: flex; align-items: center; justify-content: center; cursor: pointer; flex: none; }
        .qsx-icon-sm:hover { background: var(--surface-2); color: var(--text); }
        .qsx-icon-sm.on { background: var(--surface-2); color: var(--text); border-color: var(--text); }

        /* Menu (⋯) do card — adiar/editar/excluir */
        .qsx-menu-item { display: flex; width: 100%; align-items: center; gap: 8px; padding: 8px 12px; font-size: 13px; font-weight: 500; color: var(--text); background: var(--surface); border: 0; cursor: pointer; text-align: left; font-family: inherit; white-space: nowrap; border-radius: 6px; }
        .qsx-menu-item:hover { background: var(--surface-2); }
        .qsx-menu-item.danger { color: var(--danger); }

        /* Atividades extras (retornos) — coluna à esquerda */
        .qsx-extras-head { font-size: 12px; font-weight: 500; color: var(--subtle); margin: 0 2px 8px; display: flex; align-items: center; gap: 6px; }
        .qsx-extras-head svg { color: var(--info); }
        .qsx-extra-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px; cursor: pointer; transition: background .12s; }
        .qsx-extra-card:hover { background: var(--surface-2); }
        .qsx-extra-card.on { border-color: var(--text); }

        /* Fila: extras à esquerda + coluna principal */
        .qsx-fila-row { display: flex; gap: 20px; align-items: flex-start; }
        .qsx-fila-extras { width: 260px; flex: none; }
        .qsx-fila-main { flex: 1 1 auto; min-width: 0; }
        @media (max-width: 1100px) { .qsx-fila-extras { width: 230px; } }

        /* ── QS ESTREITO: o painel de WhatsApp está aberto ao lado ──────────
           As media queries olham a JANELA, que continua larga quando o dock
           abre — só a COLUNA do QS encolhe. A classe qs-app-narrow é posta no
           elemento raiz pelo QsWaDock; aplicamos o empilhamento do celular. */
        html.qs-app-narrow .qsx-hero { flex-direction: column; }
        html.qs-app-narrow .qsx-hero-accent { width: 100%; height: 3px; }
        html.qs-app-narrow .qsx-hero-main { padding: 16px; }
        html.qs-app-narrow .qsx-hero-side { width: 100%; border-left: 0; border-top: 1px solid var(--border); }
        html.qs-app-narrow .qsx-fila-row { flex-direction: column; align-items: stretch; gap: 14px; }
        html.qs-app-narrow .qsx-fila-extras, html.qs-app-narrow .qsx-fila-main { width: 100%; }
        html.qs-app-narrow .qsx-hero-linha { flex-wrap: wrap; }
        html.qs-app-narrow .qsx-hero-info { flex: 1 1 0; }
        html.qs-app-narrow .qsx-hero-fonte { flex-wrap: wrap; }
        html.qs-app-narrow .qsx-hero-selos { width: 100%; margin-left: 0; justify-content: flex-start; }

        /* Fora do celular estes dois botões não existem. */
        .qsx-metas-resumo, .qsx-filtros-btn { display: none; }

        /* ── Celular (≤767px) ── */
        @media (max-width: 767px) {
          .qsx-hero { flex-direction: column; }
          .qsx-hero-accent { width: 100%; height: 3px; }
          .qsx-hero-main { padding: 16px; }
          .qsx-hero-side { width: 100%; border-left: 0; border-top: 1px solid var(--border); }
          .qsx-fila-row { flex-direction: column; align-items: stretch; gap: 14px; }
          .qsx-fila-extras, .qsx-fila-main { width: 100%; }
          /* o que fazer AGORA vem antes dos retornos (era: 7 extras pra rolar até o cartão) */
          .qsx-fila-main { order: -1; }
          .qsx-hero-linha { flex-wrap: wrap; }
          .qsx-hero-info { flex: 1 1 0; }
          .qsx-hero-fonte { flex-wrap: wrap; }
          .qsx-hero-selos { width: 100%; margin-left: 0; justify-content: flex-start; }
          .qsx-meta { border-right: 0; border-bottom: 1px solid var(--border); }
          .qsx-meta:last-child { border-bottom: 0; }

          /* Metas e filtros recolhidos (04/11): no celular eles empurravam o
             cartão da próxima atividade pra quase duas telas abaixo. */
          .qsx-metas-resumo { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; min-height: 44px; padding: 8px 14px; border-radius: 12px; border: 1px solid var(--border); background: var(--surface); color: var(--muted); font: inherit; font-size: 13px; text-align: left; cursor: pointer; }
          .qsx-metas-resumo b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
          .qsx-metas-resumo-acao { flex: none; font-weight: 600; color: var(--text); }
          .qsx-metas:not(.aberta) { display: none; }
          .qsx-mlab { flex-wrap: wrap; }
          .qsx-filtros-btn { display: inline-flex; align-items: center; }
          .qsx-filtros:not(.aberta) > select, .qsx-filtros:not(.aberta) > .qsx-limpar { display: none; }
          .qsx-search { flex-basis: 100%; height: 40px; }

          /* Alvo de toque: 32–36 px é pouco pro dedo (Apple pede 44). */
          .qsx-btn { min-height: 40px; }
          .qsx-fchip { height: 40px; }
          .qsx-out, .qsx-out-primary { height: 40px; }
          .qsx-out-mini { height: 36px; }
          .qsx-pa { width: 40px; height: 40px; }
          .qsx-icon-sm { width: 36px; height: 36px; }
          .qsx-chan-chip { height: 36px; }
        }

        /* Desfecho — caminho positivo é o primário */
        .qsx-out-primary { height: 36px; padding: 0 16px; border-radius: 8px; font-size: 13px; font-weight: 500; border: 1px solid var(--primary); background: var(--primary); color: var(--on-primary); cursor: pointer; white-space: nowrap; font-family: inherit; display: inline-flex; align-items: center; gap: 6px; }
        .qsx-out-primary:hover { opacity: .9; }
        .qsx-kbd { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; height: 16px; padding: 0 4px; margin-left: 4px; border-radius: 4px; border: 1px solid var(--border); color: var(--subtle); font-size: 11px; font-weight: 500; }
        .qsx-out-primary .qsx-kbd { border-color: currentColor; color: inherit; opacity: .6; }
        .qsx-out-mini { height: 28px; padding: 0 10px; border-radius: 8px; font-size: 12px; font-weight: 500; border: 1px solid var(--border); background: var(--surface); color: var(--subtle); cursor: pointer; white-space: nowrap; font-family: inherit; }
        .qsx-out-mini:hover { background: var(--surface-2); color: var(--text); }
        .qsx-out-mini[data-on="1"] { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }

        /* Foco visível — quem navega por teclado o dia todo */
        .qsx-btn:focus-visible, .qsx-out:focus-visible, .qsx-out-primary:focus-visible, .qsx-out-mini:focus-visible,
        .qsx-fchip:focus-visible, .qsx-pill:focus-visible, .qsx-icon-sm:focus-visible, .qsx-name-btn:focus-visible,
        .qsx-extra-card:focus-visible, .qsx-mini:focus-visible, .qsx-chan-chip:focus-visible, .qsx-menu-item:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }

        /* Respeita quem prefere menos movimento (uso o dia inteiro) */
        @media (prefers-reduced-motion: reduce) {
          *, *::before, *::after { animation-duration: .001ms !important; animation-iteration-count: 1 !important; transition-duration: .001ms !important; scroll-behavior: auto !important; }
        }
      `}</style>

      {/* ══════════════════════════════════════════════════════════════════════
          CELEBRATION CONFETTI (Change 5)
          ══════════════════════════════════════════════════════════════════════ */}
      {showCelebration && (
        <div className="fixed inset-0 pointer-events-none z-[100]">
          {Array.from({ length: 40 }).map((_, i) => (
            <div
              key={i}
              className="absolute rounded-full"
              style={{
                width: 8 + Math.random() * 8,
                height: 8 + Math.random() * 8,
                left: `${Math.random() * 100}%`,
                top: -10,
                background: ["#0147FF", "#3B82F6", "#10B981", "#EAB308", "#8B5CF6", "#EC4899"][i % 6],
                animation: `confettiFall ${1.5 + Math.random() * 2}s ease-out forwards`,
                animationDelay: `${Math.random() * 0.5}s`,
              }}
            />
          ))}
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          TOAST NOTIFICATION (Change 7)
          ──────────────────────────────────────────────────────────────────────
          Este toast (escuro, com "Desfazer") e o global de erro (vermelho,
          GlobalToasts) dividiam o mesmo canto com 4px de diferença — e este
          tinha z-index MAIOR. Resultado: nos casos que mais importam ("não foi
          possível criar o follow-up", "as atividades não foram encerradas") o
          aviso vermelho nascia ESCONDIDO atrás do verde de sucesso, que aparecia
          logo depois. A tela mentia justamente na hora errada.

          Conserto: este sobe (bottom-24, acima da faixa do global) e cede a
          camada — o erro fica sempre visível e por cima.
          ══════════════════════════════════════════════════════════════════════ */}
      {/* ══════════════════════════════════════════════════════════════════════
          BARRA DE AÇÃO EM MASSA
          Fica FIXA no rodapé, e não no topo da fila, porque o SDR marca as
          pílulas rolando pra baixo — uma barra no topo sumiria justamente quando
          ele terminasse de escolher.
          ══════════════════════════════════════════════════════════════════════ */}
      {modoSelecao && (
        <div
          className="fixed bottom-4 left-1/2 z-[79] -translate-x-1/2 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2.5 shadow-xl"
          style={{ background: "var(--card)", border: "1px solid var(--line)", maxWidth: "calc(calc(100vw/var(--qs-zoom,1)) - 2rem)" }}
        >
          <span className="px-1 text-[13px] font-bold" style={{ color: "var(--ink)" }}>
            {selecionadas.size === 0
              ? "Marque as atividades que você já tratou"
              : `${selecionadas.size} selecionada${selecionadas.size > 1 ? "s" : ""}`}
          </span>

          {selecionadas.size > 0 && !massaRodando && (
            <>
              <button onClick={() => void concluirEmMassa("concluida")} className="qsx-btn qsx-btn-green" style={{ height: 34 }}>
                Concluir
              </button>
              <button onClick={() => void concluirEmMassa("nao_atendeu")} className="qsx-btn qsx-btn-ghost" style={{ height: 34 }}>
                Não atendeu
              </button>
              <button onClick={() => void concluirEmMassa("caixa_postal")} className="qsx-btn qsx-btn-ghost" style={{ height: 34 }}>
                Caixa postal
              </button>
            </>
          )}

          {massaRodando && (
            <span className="px-1 text-[13px] font-bold" style={{ color: "var(--blue)" }}>
              Gravando {massaRodando.feitas}/{massaRodando.total}…
            </span>
          )}

          {/* Marcar tudo respeita o FILTRO da tela: se o SDR filtrou por
              WhatsApp, "todas" são as de WhatsApp — não a fila inteira. */}
          {!massaRodando && (
            <button
              onClick={() =>
                setSelecionadas((prev) =>
                  prev.size === filteredTasks.length ? new Set() : new Set(filteredTasks.map((t) => t.id))
                )
              }
              className="qsx-btn qsx-btn-ghost"
              style={{ height: 34 }}
            >
              {selecionadas.size === filteredTasks.length && filteredTasks.length > 0 ? "Desmarcar todas" : `Marcar todas (${filteredTasks.length})`}
            </button>
          )}

          {!massaRodando && (
            <button onClick={sairDaSelecao} className="qsx-btn qsx-btn-ghost" style={{ height: 34 }}>
              Sair
            </button>
          )}
        </div>
      )}

      {toast && (
        <div
          className="fixed bottom-24 right-4 z-[80] bg-gray-900 text-white px-4 py-3 rounded-lg shadow-xl text-sm font-medium flex items-center gap-3"
          style={{
            animation: toast.visible ? "toastIn 0.3s ease-out" : "toastOut 0.3s ease-out forwards",
            marginBottom: "env(safe-area-inset-bottom)",
          }}
        >
          <span>{toast.message}</span>
          {toast.action && (
            <button
              onClick={() => toast.action?.run()}
              className="shrink-0 font-bold underline underline-offset-2"
              style={{ color: "#7DD3FC", background: "none", border: 0, cursor: "pointer", fontFamily: "inherit", fontSize: 13 }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}

      {/* Faixa "Lead quente chegou!" REMOVIDA do cabeçalho (poluía o Painel).
          Leads quentes seguem no sino de notificações, sem faixa fixa no topo. */}

      {/* ══════════════════════════════════════════════════════════════════════
          DAILY BRIEFING (Change 3)
          ══════════════════════════════════════════════════════════════════════ */}

      {/* ══════════════════════════════════════════════════════════════════════
          HEADER SECTION
          ══════════════════════════════════════════════════════════════════════ */}
      <div className="shrink-0 px-4 md:px-6 lg:px-8 pt-6 lg:pt-7 pb-3">
        <div className="qsx-page flex flex-col gap-4">
          {/* Cabeçalho: saudação pequena + título + ações (um primário só) */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="qsx-greet-line">
                {greetWord}{firstName ? `, ${firstName}` : ""} · <span className="capitalize">{todayLabel}</span>
                {" · "}<span className="qsx-hl">{TOTAL_SCHEDULED} atividade{TOTAL_SCHEDULED !== 1 ? "s" : ""}</span> na fila
              </div>
              <h1 className="qsx-h1">{ownerFilter ? `Fila de hoje · ${nomeFiltrado}` : "Fila de hoje"}</h1>
            </div>
            {podeFiltrarSdr && (
              <div className="flex items-center gap-2">
                <label htmlFor="qsx-ver-sdr" className="text-[13px] font-semibold" style={{ color: "var(--muted)" }}>Ver</label>
                <select
                  id="qsx-ver-sdr"
                  value={ownerFilter || ""}
                  onChange={(e) => { setOwnerFilter(e.target.value || null); setActiveTaskId(null); }}
                  className={`qsx-fchip${ownerFilter ? " on" : ""}`}
                  title="Escolha um SDR: a fila, as metas, as atrasadas e todos os contadores passam a ser só dele"
                >
                  <option value="">Time todo</option>
                  {opcoesDono.sdrs.length > 0 && (
                    <optgroup label="SDRs">
                      {opcoesDono.sdrs.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </optgroup>
                  )}
                  {opcoesDono.outros.length > 0 && (
                    <optgroup label="Outros com atividade na fila">
                      {opcoesDono.outros.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </optgroup>
                  )}
                </select>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button onClick={() => setShowDialer(true)} className="qsx-btn">
                <span className="flex" style={{ color: "var(--ok)" }}><IconPhoneCall size={15} /></span>
                Ligação manual
              </button>
              <button onClick={() => setShowExtraTaskModal(true)} className="qsx-btn">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                Atividade extra
              </button>
              <button onClick={() => setShowNewLeadModal(true)} className="qsx-btn qsx-btn-primary">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                Cadastrar lead
              </button>
            </div>
          </div>

          {/* Celular: resumo de uma linha no lugar das metas (abre o quadro). */}
          <button
            type="button"
            className="qsx-metas-resumo"
            onClick={() => setMetasNoCelular((v) => !v)}
            aria-expanded={metasNoCelular}
          >
            <span><b>{DAILY_DONE}</b> de {dailyGoal} hoje · <b>{meetingKpis.agendadasHoje}</b> {meetingKpis.agendadasHoje === 1 ? "reunião" : "reuniões"}</span>
            <span className="qsx-metas-resumo-acao">{metasNoCelular ? "Esconder metas" : "Ver metas"}</span>
          </button>

          {/* Faixa das metas */}
          <div className={`qsx-metas${metasNoCelular ? " aberta" : ""}`}>
            <div className="qsx-meta">
              <span className="qsx-mlab"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--warn)" }} aria-hidden><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></svg>Meta de hoje</span>
              <span className="qsx-mval">{DAILY_DONE}<small>de {dailyGoal}</small></span>
              {barraDaMeta(ritmoHoje)}
            </div>
            <div className="qsx-meta">
              <span className="qsx-mlab"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--warn)" }} aria-hidden><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></svg>Meta do mês</span>
              <span className="qsx-mval">{MONTHLY_DONE.toLocaleString("pt-BR")}<small>de {monthlyGoal.toLocaleString("pt-BR")}</small></span>
              {barraDaMeta(ritmoMes)}
            </div>
            {/* Reuniões: o de HOJE contra o necessário por dia pra bater a meta do mês */}
            <div className="qsx-meta">
              <span className="qsx-mlab"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--info)" }} aria-hidden><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>Reuniões agendadas</span>
              <span className="qsx-mval">{meetingKpis.agendadasHoje}{precisaAgendarHoje ? <small>de {precisaAgendarHoje} hoje</small> : <small>hoje</small>}</span>
              {precisaAgendarHoje ? barraDaMeta(ritmoAgendadas) : <div className="qsx-bar qsx-bar--ritmo" />}
              <span className="qsx-msub">mês: {meetingKpis.agendadas}{meetingKpis.metaAgendadas ? ` de ${meetingKpis.metaAgendadas}` : " · sem meta cadastrada"} · {meetingCounts.today} na agenda hoje</span>
            </div>
            <div className="qsx-meta">
              <span className="qsx-mlab"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: "var(--ok)" }} aria-hidden><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" /></svg>Reuniões realizadas</span>
              <span className="qsx-mval">{meetingKpis.realizadasHoje}{precisaRealizarHoje ? <small>de {precisaRealizarHoje} hoje</small> : <small>hoje</small>}</span>
              {precisaRealizarHoje ? barraDaMeta(ritmoRealizadas) : <div className="qsx-bar qsx-bar--ritmo" />}
              <span className="qsx-msub">mês: {meetingKpis.realizadas}{meetingKpis.metaRealizadas ? ` de ${meetingKpis.metaRealizadas}` : " · sem meta cadastrada"}</span>
            </div>
            {/* SLA do 1º atendimento (0400, Bruno 17/11): quadradinho; o clique abre o
                tempo de resposta de cada lead. Substitui o "Aéreo hoje". */}
            <SlaFilaHoje onOpenLead={onOpenLead} sdrId={podeFiltrarSdr ? ownerFilter : null} />
            {/* Atividades feitas num dia passado (padrão: ontem) */}
            <div
              className="qsx-meta"
              title={pastDayCount ? `${pastDayCount.ligacoes} ligações · ${pastDayCount.mensagens} mensagens · ${pastDayCount.leads} leads trabalhados` : undefined}
            >
              <span className="qsx-mlab">
                Feitas em
                <input
                  type="date"
                  className="qsx-dayinput"
                  value={pastDay}
                  max={toYmdLocal(new Date())}
                  onChange={(e) => { if (e.target.value) setPastDay(e.target.value); }}
                  aria-label="Dia para conferir as atividades feitas"
                />
              </span>
              <span className="qsx-mval">{pastDayCount ? pastDayCount.total : "…"}</span>
              {pastDayCount && pastDayCount.total > 0 && (
                <span className="qsx-msub">{pastDayCount.ligacoes} lig. · {pastDayCount.mensagens} msg. · {pastDayCount.leads} leads</span>
              )}
            </div>
          </div>

          {/* Ligações e mensagens por usuário (hoje) — evita depender do Bitrix/telefonia
              pra saber a produção do dia. Ligação = ligacao/ligacao_whatsapp; Mensagem =
              WhatsApp. Admin vê os SDRs; SDR vê o próprio. */}
          <div className="qsx-cm">
            <span className="qsx-cm-title">
              {isTeamView ? "Time hoje" : ownerFilter && podeFiltrarSdr ? `${nomeFiltrado} hoje` : "Você hoje"}
            </span>
            <div className="qsx-cm-list">
              {contactRows.map((r) => (
                <div key={r.id} className="qsx-cm-item">
                  {isTeamView && <span className="qsx-cm-name">{r.name.split(" ")[0]}</span>}
                  <span className="qsx-cm-stat" title="Ligações concluídas hoje">
                    <span className="flex" style={{ color: "var(--ok)" }}><IconPhoneCall size={13} /></span><b>{r.ligacoes}</b> lig.
                  </span>
                  <span className="qsx-cm-stat" title="Mensagens (WhatsApp) enviadas hoje">
                    <svg style={{ color: "#16A34A" }} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg><b>{r.mensagens}</b> msg.
                  </span>
                </div>
              ))}
            </div>
          </div>

          <RelogioPrimeiroContato esperando={esperandoPrimeiroContato} onAtender={selectActive} />
          <IgPendentesFila sdrId={podeFiltrarSdr ? ownerFilter : null} onOpenLead={onOpenLead} />

          {/* Canais (segmentado) à esquerda; contagens + filtros à direita */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            {/* Quantas atividades por CANAL na fila. Clicar filtra (Todos limpa). */}
            <div className="qsx-chan-row" role="group" aria-label="Filtrar por canal">
              <button type="button" onClick={() => setChannelFilter(null)} className={`qsx-chan-chip${!channelFilter ? " on" : ""}`} aria-pressed={!channelFilter}>
                <span className="qsx-chan-lab">Todos</span>
              </button>
              {channelBreakdown.map(({ ch, n }) => {
                const active = channelFilter === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChannelFilter(active ? null : ch)}
                    className={`qsx-chan-chip${active ? " on" : ""}`}
                    title={`${n} ${n === 1 ? "atividade" : "atividades"} de ${CHANNEL_LABELS[ch]} na fila de hoje`}
                    aria-pressed={active}
                  >
                    <span className={`qsx-chan-ic ${CHANNEL_IC_CLASS[ch]}`} style={{ width: 20, height: 20, borderRadius: 6 }}>
                      <ChannelIcon type={ch} size={12} />
                    </span>
                    <span className="qsx-chan-lab">{CHANNEL_LABELS[ch]}</span>
                    <span className="qsx-chan-n">{n}</span>
                  </button>
                );
              })}
            </div>
            {/* Controle FUP / Atrasada + feitas hoje sempre à vista (pedido do
                Bruno). "Novo" foi extinto — todo lead sem 1º contato é FUP 1. */}
            <div className="flex items-center gap-2 flex-wrap" style={{ fontVariantNumeric: "tabular-nums" }}>
              <span
                className="qsx-chip prio-alta"
                title={overdueAntigasCount > 0 ? `Inclui ${overdueAntigasCount} atrasadas há mais de ${DIAS_ATRASADA_ANTIGA} dias, que ficam no bloco "Atrasadas antigas" no fim da fila` : undefined}
              >
                <span className="qsx-dot dot-alta" />{overdueTasks.length} atrasadas
                {overdueAntigasCount > 0 && <span style={{ fontWeight: 400 }}>&nbsp;({overdueAntigasCount} antigas)</span>}
              </span>
              <span className="qsx-chip">{fupTasks.length} em FUP</span>
              {ownerFilter && podeFiltrarSdr ? (
                <span className="qsx-chip" style={{ color: "var(--ok)" }} title={`Atividades que ${nomeFiltrado} concluiu hoje`}>{DAILY_DONE} feitas hoje</span>
              ) : (
                <span className="qsx-chip" style={{ color: "var(--ok)" }} title="Atividades que você concluiu hoje">{doneTodayMine} feitas hoje</span>
              )}
            </div>
          </div>

          <div className={`qsx-filtros flex items-center gap-2 flex-wrap${filtrosNoCelular ? " aberta" : ""}`}>
            <div className="qsx-search">
              <IconSearch size={15} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pesquisar por ID, lead, empresa, e-mail ou telefone…"
                aria-label="Pesquisar leads na fila"
              />
            </div>
            {/* Ações em massa: o SDR dispara 20 WhatsApps e depois precisa fechar
                20 atividades. Uma a uma são 40 cliques. */}
            <button
              onClick={() => (modoSelecao ? sairDaSelecao() : setModoSelecao(true))}
              className={`qsx-fchip${modoSelecao ? " on" : ""}`}
              title="Marcar várias atividades e concluir de uma vez"
            >
              {modoSelecao ? "Sair da seleção" : "Selecionar várias"}
            </button>
            {/* Só no celular: os selects abaixo ficam atrás deste botão. */}
            <button
              type="button"
              onClick={() => setFiltrosNoCelular((v) => !v)}
              className={`qsx-fchip qsx-filtros-btn${(statusFilter || channelFilter || priorityFilter || scoreFilter || periodFilter) ? " on" : ""}`}
              aria-expanded={filtrosNoCelular}
            >
              {filtrosNoCelular ? "Fechar filtros" : "Filtros"}
              {(statusFilter || channelFilter || priorityFilter || scoreFilter || periodFilter) ? " · ativos" : ""}
            </button>
            {/* Discador: liga pra N leads de uma vez (liga/desliga em Configurações). */}
            {discadorDisponivel && !discadorAberto && (
              <button
                onClick={() => setDiscadorAberto(true)}
                className="qsx-fchip"
                title="Liga pra vários leads ao mesmo tempo; o primeiro que atender vem pra você"
              >
                Iniciar discagem
              </button>
            )}
            <select
              value={statusFilter || ""}
              onChange={(e) => setStatusFilter(e.target.value as any || null)}
              className={`qsx-fchip${statusFilter ? " on" : ""}`}
              aria-label="Filtrar por status"
            >
              <option value="">Status</option>
              <option value="extras">Extras ({extraTasks.length})</option>
              <option value="para_hoje">Para hoje ({todayTasks.length})</option>
              <option value="atrasadas">Atrasadas ({overdueTasks.length})</option>
            </select>

            <select
              value={channelFilter || ""}
              onChange={(e) => setChannelFilter(e.target.value as any || null)}
              className={`qsx-fchip${channelFilter ? " on" : ""}`}
              aria-label="Filtrar por canal"
            >
              <option value="">Canal</option>
              {/* 16/11 (Bruno, limpeza): só os 4 canais que já tiveram atividade — e-mail, LinkedIn, Instagram, TikTok e YouTube: 0 na história */}
              {(["pesquisa", "ligacao", "ligacao_whatsapp", "whatsapp"] as ChannelType[]).map((ch) => {
                const n = channelCounts.get(ch) ?? 0;
                return <option key={ch} value={ch}>{CHANNEL_LABELS[ch]}{n > 0 ? ` (${n})` : ""}</option>;
              })}
            </select>

            <select
              value={priorityFilter || ""}
              onChange={(e) => setPriorityFilter(e.target.value as any || null)}
              className={`qsx-fchip${priorityFilter ? " on" : ""}`}
              aria-label="Filtrar por prioridade"
            >
              <option value="">Prioridade</option>
              <option value="alta">Alta</option>
              <option value="media">Média</option>
              <option value="baixa">Baixa</option>
            </select>

            {/* Lead Score (temperatura que vem do Bitrix). Numa fila de centenas
                de atividades, é o filtro que responde "por quem eu começo". */}
            <select
              value={scoreFilter || ""}
              onChange={(e) => setScoreFilter((e.target.value as LeadTemperature | "sem") || null)}
              className={`qsx-fchip${scoreFilter ? " on" : ""}`}
              aria-label="Filtrar por Lead Score (temperatura do lead)"
            >
              <option value="">Lead Score</option>
              {([
                ["quente", "🔥 Quente"],
                ["morno", "🌤️ Morno"],
                ["frio", "❄️ Frio"],
                ["sem", "Sem score"],
              ] as const).map(([k, label]) => {
                const n = scoreCounts.get(k) ?? 0;
                return <option key={k} value={k}>{label}{n > 0 ? ` (${n})` : ""}</option>;
              })}
            </select>

            <select
              value={periodFilter || ""}
              onChange={(e) => setPeriodFilter(e.target.value as any || null)}
              className={`qsx-fchip${periodFilter ? " on" : ""}`}
              aria-label="Filtrar por período"
            >
              <option value="">Período</option>
              <option value="manha">Manhã</option>
              <option value="tarde">Tarde</option>
            </select>

            {(statusFilter || channelFilter || priorityFilter || scoreFilter || periodFilter) && (
              <button
                onClick={() => { setStatusFilter(null); setChannelFilter(null); setPriorityFilter(null); setScoreFilter(null); setPeriodFilter(null); }}
                className="qsx-limpar text-[13px] font-semibold hover:underline"
                style={{ color: "var(--muted)" }}
              >
                Limpar
              </button>
            )}
          </div>
        </div>

      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          MAIN CONTENT — TASK LIST + EXECUTION VIEW
          ══════════════════════════════════════════════════════════════════════ */}
      <div className="flex-1">
        <div className="px-4 md:px-6 lg:px-8 pt-3 pb-24">
        <div className="qsx-page">
          {discadorAberto && currentUser?.id && (
            <DiscadorPainel
              ownerId={currentUser.id}
              onFechar={() => setDiscadorAberto(false)}
              deps={{
                montarFila: montarFilaDoDiscador,
                aplicarDesfecho: desfechoDoDiscador,
                retornoUrgente: retornoUrgenteDoDiscador,
                abrirAtendida: (item) => selectActive(item.tarefaId),
                dentroDoHorario: () => isWithinHours(workHours, new Date()),
                aposLote: () => refreshQueue(),
              }}
            />
          )}
          {filteredTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              {loadError ? (
                <>
                  <span className="text-3xl mb-2">⚠️</span>
                  <p className="mt-2 text-sm font-bold" style={{ color: "var(--ink)" }}>Não consegui carregar a fila.</p>
                  <p className="text-xs mt-1" style={{ color: "var(--ink3)" }}>Confira sua conexão — suas atividades continuam salvas.</p>
                  <button onClick={() => loadData()} className="mt-4 qsx-btn qsx-btn-orange">
                    Tentar de novo
                  </button>
                </>
              ) : (statusFilter || channelFilter || priorityFilter || scoreFilter || periodFilter || ownerFilter || search.trim()) ? (
                <>
                  <span style={{ color: "var(--ink3)" }}><IconFilter /></span>
                  <p className="mt-4 text-sm font-medium" style={{ color: "var(--ink2)" }}>Nenhuma atividade com esses filtros.</p>
                  <button
                    onClick={() => { setStatusFilter(null); setChannelFilter(null); setPriorityFilter(null); setPeriodFilter(null); setOwnerFilter(null); setSearch(""); }}
                    className="mt-4 qsx-btn qsx-btn-orange"
                  >
                    Limpar filtros
                  </button>
                </>
              ) : (
                <>
                  <span className="text-3xl mb-2">{fraseNatalDoDia() ? "🎄" : "🎯"}</span>
                  <p className="mt-2 text-sm font-bold" style={{ color: "var(--ink)" }}>Tudo limpo!</p>
                  {fraseNatalDoDia() && <p className="text-xs mt-1 font-semibold" style={{ color: "var(--ink2)" }}>{fraseNatalDoDia()}</p>}
                  <p className="text-xs mt-1" style={{ color: "var(--ink3)" }}>{antigasTasks.length > 0 ? "Nenhuma atividade para hoje." : "Nenhuma atividade pendente. Cadastre um novo lead para começar."}</p>
                  <button onClick={() => setShowNewLeadModal(true)} className="mt-4 qsx-btn qsx-btn-orange">
                    + Cadastrar Lead
                  </button>
                </>
              )}
            </div>
          ) : (() => {
            const extras = filteredTasks.filter((t) => t.is_extra);
            const normais = filteredTasks.filter((t) => !t.is_extra);
            const heroTask = heroTaskMemo;
            const restNormais = normais.filter((t) => t.id !== heroTask?.id);
            const extrasCol = extras.filter((t) => t.id !== heroTask?.id);
            const manha = restNormais.filter((t) => periodOf(t) === "manha");
            const tarde = restNormais.filter((t) => periodOf(t) === "tarde");

            const extrasInner = extrasCol.length > 0 ? (
              <>
                <div className="qsx-extras-head">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 3 14h7l-1 8 10-12h-7z" /></svg>
                  Atividades extras · {extrasCol.length}
                </div>
                <div className="flex flex-col gap-2.5">{extrasCol.map(renderExtraPill)}</div>
              </>
            ) : null;

            const mainInner = (
              <>
                {heroTask ? renderHero(heroTask, restNormais.slice(0, 3)) : (
                  <div className="text-center py-16 text-sm" style={{ color: "var(--ink3)" }}>
                    Nenhum lead novo na fila agora.{extrasCol.length > 0 ? " ⚡ Foque nas atividades extras à esquerda." : ""}
                  </div>
                )}
                {manha.length > 0 && (
                  <>
                    <div className="qsx-glabel">Manhã · {manha.length} {manha.length === 1 ? "atividade" : "atividades"}</div>
                    <div className="qsx-list">{manha.slice(0, LIST_RENDER_CAP).map(renderPill)}</div>
                    {manha.length > LIST_RENDER_CAP && (
                      <div className="text-center text-[12px] font-medium mt-2" style={{ color: "var(--ink3)" }}>
                        + {manha.length - LIST_RENDER_CAP} atividades — use os filtros acima para focar
                      </div>
                    )}
                  </>
                )}
                {tarde.length > 0 && (
                  <>
                    <div className="qsx-glabel">Tarde · {tarde.length} {tarde.length === 1 ? "atividade" : "atividades"}</div>
                    <div className="qsx-list">{tarde.slice(0, LIST_RENDER_CAP).map(renderPill)}</div>
                    {tarde.length > LIST_RENDER_CAP && (
                      <div className="text-center text-[12px] font-medium mt-2" style={{ color: "var(--ink3)" }}>
                        + {tarde.length - LIST_RENDER_CAP} atividades — use os filtros acima para focar
                      </div>
                    )}
                  </>
                )}
              </>
            );

            // Extras à esquerda (na linha do cabeçalho) + card largo ocupando o resto.
            return (
              <div className="qsx-fila-row">
                {extrasInner && <div className="qsx-fila-extras">{extrasInner}</div>}
                <div className="qsx-fila-main">{mainInner}</div>
              </div>
            );
          })()}
          {/* Atrasadas antigas (27/10): fora da fila de hoje, recolhidas. */}
          {antigasTasks.length > 0 && (
            <div className="mt-6 rounded-xl" style={{ border: "1px dashed var(--line, #e5e7eb)", background: "var(--card2, #fafafa)" }}>
              <button
                type="button"
                onClick={() => setAntigasAbertas((v) => !v)}
                aria-expanded={antigasAbertas}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
              >
                <span>
                  <span className="text-sm font-semibold" style={{ color: "var(--ink2)" }}>
                    Atrasadas antigas ({antigasTasks.length})
                  </span>
                  <span className="block text-xs mt-0.5" style={{ color: "var(--ink3)" }}>
                    Venceram há mais de {DIAS_ATRASADA_ANTIGA} dias. Ficam aqui pra não atrapalhar a fila de hoje; a gestão vai limpar.
                  </span>
                </span>
                <span className="text-xs font-medium shrink-0" style={{ color: "var(--ink3)" }}>
                  {antigasAbertas ? "Recolher" : "Ver"}
                </span>
              </button>
              {antigasAbertas && (
                <div className="px-4 pb-4">
                  <div className="qsx-list">{antigasTasks.slice(0, LIST_RENDER_CAP).map(renderPill)}</div>
                  {antigasTasks.length > LIST_RENDER_CAP && (
                    <div className="text-center text-[12px] font-medium mt-2" style={{ color: "var(--ink3)" }}>
                      + {antigasTasks.length - LIST_RENDER_CAP} atividades
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      </div>
      {/* ══ MODAL AGENDAMENTO (ao dar Ganho) ════════════════════════════════ */}
      {meetingFor && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !savingMeeting && cancelMeetingModal()} />
          {/* max-h + coluna: o corpo rola e o rodapé fica SEMPRE visível.
              Antes era só `overflow-hidden` sem altura máxima — quando a agenda do
              responsável aparecia (~200px), o modal passava da altura da tela e o
              rodapé era cortado sem rolagem nenhuma: o SDR escolhia o responsável
              e ficava sem conseguir preencher o resto nem confirmar o ganho. */}
          <div className="relative bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex shrink-0 items-center justify-between px-5 py-4" style={{ background: "var(--green)" }}>
              <div className="text-white">
                <p className="text-sm font-bold leading-tight">
                  {ehCotacao ? `Ganho — cotação de ${rotuloDoProduto(produtoEsc.tipo).toLowerCase()}` : "Agendar reunião — Ganho"}
                </p>
                <p className="text-[11px] opacity-90 leading-tight">{meetingFor.leadName}</p>
              </div>
              <button onClick={() => cancelMeetingModal()} className="text-white/90 hover:text-white" aria-label="Fechar">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {/* Quem agendou é quem está logado — o sistema já sabe, não pergunta. */}
              <div className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: "var(--card2)" }}>
                <span className="text-xs text-gray-500">Agendado por</span>
                <span className="text-xs font-semibold" style={{ color: "var(--ink)" }}>
                  {currentUser?.name ?? "—"}
                </span>
              </div>
              {/* PRODUTO primeiro (Bruno, 06/11): decide o resto do formulário —
                  aéreo que o próprio SDR emite não agenda nada. */}
              <ProdutoGanhoPicker
                value={produtoEsc}
                onChange={setProdutoEsc}
                onExpedicoes={setExpedicoesAVenda}
                rotas={rotasProduto}
                disabled={savingMeeting}
                cor="var(--green)"
                inputClassName="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400"
              />
              {ehCotacao && (
                <FormularioCotacao
                  value={cotacaoDados}
                  onChange={setCotacaoDados}
                  closers={closers}
                  euId={currentUser?.id ?? null}
                  disabled={savingMeeting}
                  inputClassName="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400"
                />
              )}
              {!ehCotacao && (<>
              {/* Sem o negócio do Bitrix a reunião nasce órfã: fica no QS e o
                  card nunca se mexe. Só aparece quando o lead não tem vínculo. */}
              <CampoBitrixId
                value={meeting.bitrixId}
                onChange={(v) => setMeeting((m) => ({ ...m, bitrixId: v }))}
                jaVinculado={!!somenteDigitos(leads.find((l) => l.id === meetingFor?.leadId)?.bitrix_id)}
                disabled={savingMeeting}
                className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400"
                labelClassName="text-xs font-medium text-gray-500 block mb-1"
              />
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">E-mail do cliente *</label>
                <input
                  type="email" required value={meeting.emailCliente}
                  onChange={(e) => setMeeting((m) => ({ ...m, emailCliente: e.target.value }))}
                  placeholder="email@cliente.com"
                  className="w-full px-3 py-2 text-sm border rounded-lg bg-gray-50 focus:outline-none focus:border-green-400"
                  style={{ borderColor: meeting.emailCliente && !emailValido(meeting.emailCliente) ? "#DC2626" : "#e5e7eb" }}
                />
                <p className="mt-1 text-[10.5px] text-gray-400">
                  É por ele que o convite do Google Meet chega no cliente.
                </p>
              </div>
              <TemperaturaSdrPicker
                value={meeting.temperaturaSdr}
                onChange={(v) => setMeeting((m) => ({ ...m, temperaturaSdr: v }))}
                disabled={savingMeeting}
              />
              {/* O "Produto — o que é a reunião" em texto livre saiu (06/11): o
                  título agora vem do seletor de produto lá em cima (mesmo texto
                  que vai pro card do Bitrix e pro convite do Google). */}
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Data do agendamento</label>
                <input type="date" value={meeting.dataAgendamento} onChange={(e) => setMeeting((m) => ({ ...m, dataAgendamento: e.target.value }))} className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400" />
              </div>
              {/* SEM "Responsável pela reunião" (Bruno, 02/12/2026): o SDR não
                  escolhe nem vê de quem é a reunião. Ele escolhe o HORÁRIO na
                  agenda do time; quem atende o sistema decide ao confirmar
                  (escolherEspecialista: livre no horário + rodízio 1 pra 1 da fila,
                  expedição ou pacote — 0505; a reserva só entra quando os titulares estão cheios). */}
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Horário da reunião *</label>
                <p className="text-[10.5px] text-gray-400">
                  Esta é a agenda do time de especialistas. O sistema define quem atende.
                </p>
              </div>
              <CampoIndicacao value={indicacaoGanho} onChange={setIndicacaoGanho} leadAtualId={meetingFor?.leadId ?? null} />
              {indicacaoGanho?.closerId && (
                <p className="text-[10.5px] text-green-700">
                  Indicação: o horário é conferido na agenda do especialista de quem indicou.
                </p>
              )}
              {meeting.dataHora && !coordena(currentUser, "comercial") && currentUser?.role !== "closer" &&
                motivoDeAprovacao(new Date(meeting.dataHora)) && (
                <div className="rounded-lg border border-yellow-300 bg-yellow-50 px-3 py-2 text-xs text-yellow-900">
                  <strong>{motivoDeAprovacao(new Date(meeting.dataHora))}.</strong> Esse agendamento vai pro gestor aprovar —
                  o horário fica segurado e você recebe um aviso com a resposta.
                </div>
              )}
              <AgendaMiniatura
                dia={meeting.dataHora ? new Date(meeting.dataHora) : null}
                selecionado={meeting.dataHora ? new Date(meeting.dataHora) : null}
                onEscolher={(inicio) => setMeeting((m) => ({ ...m, dataHora: paraInputLocal(inicio) }))}
              />

              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Data e hora da reunião (Google Meet) *</label>
                <input
                  type="datetime-local"
                  // `min` = agora. Não substitui a conferência do confirmar (o
                  // navegador só sugere), mas evita o erro bobo de marcar no passado.
                  min={paraInputLocal(new Date())}
                  value={meeting.dataHora}
                  onChange={(e) => setMeeting((m) => ({ ...m, dataHora: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400"
                />
                <p className="mt-1 text-[10.5px] text-gray-400">
                  O horário é conferido contra a agenda do time antes de gravar.
                </p>
              </div>
              </>)}

              {/* Duração fixa de 1h (Bruno, 17/08): escolher o tempo era mais uma
                  decisão no meio do agendamento, e reunião de 30 ou 90 min
                  bagunçava a grade de todo mundo. Some da tela, vale sempre. */}
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Observações da atividade</label>
                <textarea value={obsText} onChange={(e) => setObsText(e.target.value)} rows={2} placeholder="Anotações do contato — vão junto para o Bitrix" className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-green-400 resize-none" />
              </div>
            </div>
            <div className="shrink-0 border-t px-5 py-4" style={{ borderColor: "var(--line)" }}>
              {ehCotacao ? (
                <div className="flex gap-2">
                  <button onClick={() => cancelMeetingModal()} disabled={savingMeeting} className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-gray-600 border border-gray-200 hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
                  <button onClick={() => void handleGanhoCotacao()} disabled={savingMeeting} className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: "var(--green)" }}>
                    {savingMeeting ? "Salvando..." : "Registrar cotação"}
                  </button>
                </div>
              ) : (
              <div className="flex gap-2">
                <button onClick={() => cancelMeetingModal()} disabled={savingMeeting} className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-gray-600 border border-gray-200 hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
                <button onClick={handleConfirmMeeting} disabled={savingMeeting || !produtoEsc.tipo || !meeting.dataHora || !emailValido(meeting.emailCliente) || !meeting.temperaturaSdr} className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: "var(--green)" }}>
                  {savingMeeting ? "Salvando..." : "Confirmar ganho"}
                </button>
              </div>
              )}
              {/* Cliente que JÁ tem reunião marcada não precisa de outra: este
                  caminho fecha o ganho sem agendar nada (pedido dos SDRs, 14/08).
                  O rótulo diz "NÃO cria reunião" desde 19/08: três leads do
                  Victor Hugo (14 e 17/08) foram fechados por aqui achando que o
                  agendamento estava sendo registrado, e ficaram sem reunião
                  nenhuma no QS. "Já tem reunião marcada" era lido como "acabei
                  de marcar com o cliente". */}
              {!ehCotacao && <button
                onClick={() => void handleGanhoSemReuniao()}
                disabled={savingMeeting}
                className="mt-2 w-full py-2 rounded-lg text-[13px] font-semibold border disabled:opacity-50"
                style={{ borderColor: "var(--green)", color: "var(--green)", background: "transparent" }}
              >
                Finalizar SEM criar reunião no QS
              </button>}
            </div>
          </div>
        </div>
      )}

      {/* ══ REUNIÃO AGENDADA — o link fica À VISTA ═══════════════════════════ */}
      {/* Substitui o toast que fechava tudo. O SDR sai daqui com o link copiado
          ou já na conversa do lead, sem passar por Reuniões. */}
      {meetingDone && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => setMeetingDone(null)} />
          <div className="relative flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
            <div className="flex shrink-0 items-center gap-3 px-5 py-4" style={{ background: "var(--green)" }}>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/20 text-white">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg>
              </span>
              <div className="text-white">
                <p className="text-sm font-bold leading-tight">Reunião agendada</p>
                <p className="text-[11px] opacity-90 leading-tight">{meetingDone.leadName}</p>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              <div className="rounded-xl border p-3" style={{ borderColor: "var(--line)", background: "var(--card2)" }}>
                <p className="text-sm font-bold" style={{ color: "var(--ink)" }}>
                  {meetingDone.quando.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit" })}
                  {" · "}
                  {`${String(meetingDone.quando.getHours()).padStart(2, "0")}:${String(meetingDone.quando.getMinutes()).padStart(2, "0")}`}
                </p>
                <p className="mt-0.5 text-xs text-gray-500">Com um especialista do time</p>
                <p className="mt-1.5 text-[11px] text-gray-500">
                  ✓ Convite enviado para <b>{meetingDone.emailCliente}</b>
                </p>
              </div>

              {meetingDone.meetLink ? (
                <div>
                  <p className="mb-1 text-xs font-medium text-gray-500">Link do Meet</p>
                  <div className="rounded-lg border px-3 py-2" style={{ borderColor: "var(--line)", background: "var(--card2)" }}>
                    <p className="break-all text-xs font-semibold" style={{ color: "var(--blue)" }}>
                      {meetingDone.meetLink}
                    </p>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      onClick={() => copiarLink(meetingDone)}
                      className="flex-1 rounded-lg border py-2 text-xs font-semibold transition hover:bg-gray-50"
                      style={{ borderColor: "var(--line)", color: linkCopiado ? "var(--green)" : "var(--ink2)" }}
                    >
                      {linkCopiado ? "Copiado ✓" : "Copiar link"}
                    </button>
                    <button
                      onClick={() => void abrirConversaComConvite(meetingDone)}
                      className="flex-1 rounded-lg py-2 text-xs font-semibold text-white transition hover:brightness-95"
                      style={{ background: "#25D366" }}
                    >
                      Abrir conversa
                    </button>
                  </div>
                  <p className="mt-1.5 text-[10.5px] text-gray-400">
                    "Abrir conversa" leva o SDR pro WhatsApp do lead com a mensagem já escrita.
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border px-3 py-2.5" style={{ borderColor: "#FDE68A", background: "#FFFBEB" }}>
                  <p className="text-xs font-semibold" style={{ color: "#92400E" }}>Sem link do Meet</p>
                  <p className="mt-0.5 text-[11px]" style={{ color: "#92400E" }}>
                    {meetingDone.aviso ?? "O evento no Google não foi criado."} A reunião está
                    registrada — combine o link com o closer e mande pro cliente.
                  </p>
                </div>
              )}
            </div>

            <div className="shrink-0 border-t px-5 py-4" style={{ borderColor: "var(--line)" }}>
              <button
                onClick={() => setMeetingDone(null)}
                className="w-full rounded-lg py-2.5 text-sm font-semibold text-white"
                style={{ background: "var(--ink2)" }}
              >
                Concluir
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL LIGAÇÃO MANUAL ═════════════════════════════════════════════ */}
      {showDialer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(16,24,40,0.55)", backdropFilter: "blur(2px)" }}>
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-[340px] overflow-hidden" onClick={(e) => e.stopPropagation()}>
            {/* Cabeçalho */}
            <div className="flex items-center justify-between px-5 pt-4 pb-1">
              <div className="flex items-center gap-2">
                <span className="flex items-center justify-center w-7 h-7 rounded-lg" style={{ background: "rgba(18,161,138,.12)", color: "var(--green)" }}>
                  <ChannelIcon type="ligacao" size={15} />
                </span>
                <span className="text-[13px] font-bold" style={{ color: "var(--ink)" }}>Telefone</span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded" style={{ background: "var(--line2)", color: "var(--ink3)" }}>BravoTech</span>
              </div>
              <button onClick={() => { setShowDialer(false); setDialNumber(""); }} className="text-gray-400 hover:text-gray-600" aria-label="Fechar">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>
            </div>

            {/* Display do número */}
            <input
              type="tel"
              value={dialNumber}
              onChange={(e) => setDialNumber(e.target.value.replace(/[^\d+() -]/g, ""))}
              placeholder="Digite o número"
              className="w-full px-6 pt-3 pb-2 text-[26px] text-center font-extrabold tracking-wide bg-transparent outline-none"
              style={{ color: "var(--ink)", fontVariantNumeric: "tabular-nums" }}
              autoFocus
            />
            <p className="text-center text-[11px] -mt-1 mb-2 h-4" style={{ color: "var(--ink3)" }}>
              {dialNumber.trim() ? formatPhoneDisplay(dialNumber) : "a chamada abre no softphone BravoTech do seu PC"}
            </p>

            {/* Teclado */}
            <div className="grid grid-cols-3 gap-2 px-6 pb-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "0", "⌫"].map((k) => (
                <button
                  key={k}
                  onClick={() => setDialNumber((n) => (k === "⌫" ? n.slice(0, -1) : n + k))}
                  className="h-[52px] rounded-2xl text-[19px] font-bold transition-colors select-none"
                  style={{ background: "var(--line2)", color: k === "⌫" ? "var(--ink3)" : "var(--ink)" }}
                  onMouseDown={(e) => e.preventDefault()}
                  aria-label={k === "⌫" ? "Apagar" : k}
                >
                  {k}
                </button>
              ))}
            </div>

            {/* Botão de chamada */}
            <div className="flex justify-center pb-5 pt-2">
              <button
                onClick={() => { if (dialNumber.trim()) { callViaSip(dialNumber); setShowDialer(false); setDialNumber(""); } }}
                disabled={!dialNumber.trim()}
                className="flex items-center justify-center w-16 h-16 rounded-full text-white transition-transform hover:scale-105 disabled:opacity-40 disabled:hover:scale-100"
                style={{ background: "var(--green)", boxShadow: "0 12px 26px -10px rgba(18,161,138,.75)" }}
                title="Ligar (BravoTech)"
                aria-label="Ligar"
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL ATIVIDADE EXTRA ═════════════════════════════════════════════ */}
      {showExtraTaskModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.4)" }}>
          {/* Celular: com margem e rolagem própria — em tela baixa (iPhone SE)
              ou com o teclado aberto o botão de salvar ficava fora do alcance. */}
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-4 md:p-6 max-md:mx-3 max-md:max-h-[88dvh] max-md:overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-bold text-gray-900">{extraFromTaskId ? "Agendar retorno" : "Atividade Extra"}</h2>
              <button onClick={() => { setShowExtraTaskModal(false); setExtraFromTaskId(null); }} className="text-gray-400 hover:text-gray-600">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>
            </div>
            <div className="space-y-3">
              <div className="relative">
                <label className="text-xs font-medium text-gray-500 block mb-1">Lead *</label>
                <input
                  type="text"
                  value={extraTask._searchText}
                  onChange={(e) => {
                    const val = e.target.value;
                    setExtraTask(p => ({ ...p, _searchText: val, lead_id: "" }));
                  }}
                  placeholder="Digite o nome do lead..."
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400"
                />
                {extraTask._searchText && !extraTask.lead_id && (() => {
                  // Lead ganho/perdido fica FORA da busca (Sprint 4, item 4): a tarefa
                  // criada pra ele não passa no filtro da fila — nascia invisível.
                  const q = extraTask._searchText.toLowerCase();
                  const matches = leads.filter(l =>
                    l.status !== "ganho" && l.status !== "perdido" &&
                    (l.full_name?.toLowerCase().includes(q) || l.email?.toLowerCase().includes(q) || l.phone?.includes(q) || l.id.includes(q))
                  );
                  return (
                    <div className="absolute z-10 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                      {matches.slice(0, 10).map(l => (
                        <button
                          key={l.id}
                          onClick={() => setExtraTask(p => ({ ...p, lead_id: l.id, _searchText: (l.full_name ?? "") + (l.company_name ? ` · ${l.company_name}` : "") }))}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-50 last:border-0"
                        >
                          <span className="font-medium text-gray-900">{l.full_name}</span>
                          {l.company_name && <span className="text-gray-400"> · {l.company_name}</span>}
                          {l.phone && <span className="text-gray-300 text-xs ml-2">{l.phone}</span>}
                        </button>
                      ))}
                      {matches.length === 0 && (
                        <p className="px-3 py-2 text-xs text-gray-400">Nenhum lead ativo encontrado (leads ganhos/perdidos ficam fora)</p>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Canal *</label>
                <select
                  value={extraTask.channel_type}
                  onChange={(e) => setExtraTask(p => ({ ...p, channel_type: e.target.value as ChannelType }))}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400"
                >
                  {(([
                    ["ligacao", "Fazer Ligação"],
                    ["ligacao_whatsapp", "Ligar no WhatsApp"],
                    ["whatsapp", "Enviar WhatsApp"],
                    ["email", "Enviar E-mail"],
                    ["linkedin", "Contato pelo LinkedIn"],
                    ["instagram", "Contato pelo Instagram"],
                    ["pesquisa", "Atividade de Pesquisa"],
                  ] as [ChannelType, string][])
                    .filter(([ch]) => channelOptions(extraTask.channel_type).includes(ch))
                    .map(([ch, label]) => <option key={ch} value={ch}>{label}</option>))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-gray-500 block mb-1">Data *</label>
                  <input
                    type="date"
                    value={extraTask.date}
                    onChange={(e) => setExtraTask(p => ({ ...p, date: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-gray-500 block mb-1">Horário *</label>
                  <input
                    type="time"
                    value={extraTask.time}
                    onChange={(e) => setExtraTask(p => ({ ...p, time: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Observação</label>
                <input
                  type="text"
                  value={extraTask.notes}
                  onChange={(e) => setExtraTask(p => ({ ...p, notes: e.target.value }))}
                  placeholder="Ex: Cliente pediu retorno às 14h"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400"
                />
              </div>
            </div>
            <div className="flex items-center gap-3 mt-5">
              <button
                onClick={handleSaveExtra}
                disabled={savingExtra || !extraTask.lead_id || !extraTask.date}
                className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: "#2563EB" }}
              >
                {savingExtra ? "Salvando..." : "Agendar Atividade"}
              </button>
              <button
                onClick={() => { setShowExtraTaskModal(false); setExtraFromTaskId(null); }}
                className="qs-tam px-4 py-2.5 rounded-lg text-sm font-medium text-gray-600 border border-gray-200 hover:bg-gray-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL CADASTRAR LEAD ══════════════════════════════════════════════ */}
      {showNewLeadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: "rgba(0,0,0,0.4)" }}>
          {/* Celular: com margem e rolagem própria — em tela baixa (iPhone SE)
              ou com o teclado aberto o botão de salvar ficava fora do alcance. */}
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-4 md:p-6 max-md:mx-3 max-md:max-h-[88dvh] max-md:overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-base font-bold text-gray-900">Cadastrar Lead</h2>
              <button onClick={() => setShowNewLeadModal(false)} className="text-gray-400 hover:text-gray-600">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Nome completo *</label>
                <input
                  type="text"
                  value={newLead.full_name}
                  onChange={(e) => setNewLead(p => ({ ...p, full_name: e.target.value }))}
                  placeholder="Ex: João da Silva"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                  autoFocus
                />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Telefone *</label>
                <input
                  type="tel"
                  value={newLead.phone}
                  onChange={(e) => setNewLead(p => ({ ...p, phone: e.target.value }))}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">E-mail</label>
                <input
                  type="email"
                  value={newLead.email}
                  onChange={(e) => setNewLead(p => ({ ...p, email: e.target.value }))}
                  placeholder="email@empresa.com"
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Produto de interesse</label>
                <select
                  value={newLead.company_name}
                  onChange={(e) => setNewLead(p => ({ ...p, company_name: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Selecione o produto</option>
                  {products.map(p => (
                    <option key={p.id} value={p.name}>{p.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Responsável (SDR)</label>
                <select
                  value={newLead.owner_id}
                  onChange={(e) => setNewLead(p => ({ ...p, owner_id: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Selecione o responsável</option>
                  {qsUsers.filter(u => u.role === "sdr" || u.role === "admin" || u.role === "gestor").map(u => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Cadência</label>
                <select
                  value={newLead.cadence_id}
                  onChange={(e) => setNewLead(p => ({ ...p, cadence_id: e.target.value }))}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                >
                  <option value="">Selecione a cadência</option>
                  {/* Só cadências DISPONÍVEIS (item 12) — congelada/rascunho não
                      recebe lead novo (fetchAvailableCadences, criada pelo A3). */}
                  {availableCadences.map(c => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-gray-500 block mb-1">Observação</label>
                <textarea
                  value={newLead.notes}
                  onChange={(e) => setNewLead(p => ({ ...p, notes: e.target.value }))}
                  placeholder="Informações adicionais sobre o lead..."
                  rows={2}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100 resize-none"
                />
              </div>
            </div>
            {newLeadError && (
              <div className="mt-4 px-3 py-2 rounded-lg text-[13px] font-medium" style={{ background: "var(--err-bg)", color: "#B91C1C", border: "1px solid #FECACA" }}>
                {newLeadError}
              </div>
            )}
            <div className="flex items-center gap-3 mt-5">
              <button
                onClick={async () => {
                  if (!newLead.full_name || !newLead.phone) return;
                  setSavingLead(true);
                  setNewLeadError(null);
                  const names = newLead.full_name.trim().split(" ");
                  const hasCadence = !!newLead.cadence_id;
                  const { data: inserted, error } = await supabase.from("qs_leads").insert({
                    full_name: newLead.full_name.trim(),
                    first_name: names[0],
                    last_name: names.slice(1).join(" ") || null,
                    phone: newLead.phone.trim(),
                    email: newLead.email.trim() || null,
                    segment: newLead.company_name.trim() || null,
                    owner_id: newLead.owner_id || null,
                    cadence_id: newLead.cadence_id || null,
                    source: "manual",
                    status: hasCadence ? "em_prospeccao" : "nao_iniciado",
                    arrived_at: new Date().toISOString(),
                    cadence_started_at: hasCadence ? new Date().toISOString() : null,
                  }).select().single();
                  if (error || !inserted) {
                    // Antes o erro era 100% silencioso: o botão voltava a "Cadastrar"
                    // e parecia que o clique não tinha funcionado.
                    console.warn("[QS] falha ao cadastrar lead:", error);
                    setNewLeadError("Não foi possível cadastrar o lead. Confira os dados e tente novamente.");
                    setSavingLead(false);
                    return;
                  }
                  // Salvar observação
                  if (newLead.notes?.trim()) {
                    await supabase.from("qs_notes").insert({
                      lead_id: inserted.id,
                      author_id: currentUser?.id ?? null,
                      body: newLead.notes.trim(),
                      tags: [],
                    });
                  }
                  // Tarefas da cadência pela função única (mesma regra do CSV e do Reativar).
                  // Dono = o que o BANCO gravou no lead (o trigger 0008 faz round-robin
                  // quando o form vem sem responsável) — antes usava o valor do form e
                  // tarefa nascia com owner NULL = invisível pra todo SDR (RLS).
                  if (hasCadence) {
                    const createdTasks = await createCadenceTasks(inserted.id, newLead.cadence_id, inserted.owner_id ?? newLead.owner_id ?? null);
                    if (createdTasks && createdTasks.length > 0) {
                      setTasks(prev => [...prev, ...createdTasks]);
                    }
                  }
                  // Card no Bitrix (12/11/2026): todo lead do QS nasce no Bitrix.
                  // Falhou → o lead fica PENDENTE (selo na ficha + nova tentativa).
                  const card = await criarCardNoBitrix(inserted.id);
                  setSavingLead(false);
                  setShowNewLeadModal(false);
                  setNewLead({ full_name: "", phone: "", email: "", company_name: "", owner_id: currentUser?.id ?? "", cadence_id: "", notes: "" });
                  if (card.ok) {
                    showToast(`Lead cadastrado e com card no Bitrix — ${inserted.full_name ?? ""}`);
                  } else {
                    notifyError(`Lead ${inserted.full_name ?? ""} cadastrado, mas o card no Bitrix NÃO foi criado: ${card.error ?? "erro desconhecido"} Ficou pendente — dá pra clicar em "Tentar agora" na ficha.`);
                  }
                  // refreshQueue: paginado e escopado por papel. O select('*')
                  // seco que ficava aqui cortava em 1.000 (base tem 1.398) e
                  // REGREDIA o leadsMap carregado pelo fetchQueueLeads — pílula
                  // virava "Lead desconhecido" e desfecho disparava notifyBitrix
                  // sem bitrix_id até o próximo refresh de 60s.
                  await refreshQueue();
                }}
                disabled={savingLead || !newLead.full_name || !newLead.phone}
                className="flex-1 py-2.5 rounded-lg text-sm font-semibold text-white transition-all hover:opacity-90 disabled:opacity-50"
                style={{ background: "rgb(var(--marca-rgb))" }}
              >
                {savingLead ? "Salvando..." : "Cadastrar"}
              </button>
              <button
                onClick={() => setShowNewLeadModal(false)}
                className="qs-tam px-4 py-2.5 rounded-lg text-sm font-medium text-gray-600 border border-gray-200 hover:bg-gray-50"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
