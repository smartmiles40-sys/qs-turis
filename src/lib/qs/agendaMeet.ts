// src/lib/qs/agendaMeet.ts
// -----------------------------------------------------------------------------
// Ponte do QS com o Google Calendar (via /api/agenda-meet → Calendar API; sem n8n desde 03/11/2026).
//
// Três ações, um endpoint só: criar, reagendar e cancelar.
//
// A regra mais importante do contrato, e a mais fácil de errar: **o webhook
// SEMPRE responde HTTP 200**. Quem diz se deu certo é o campo `ok` do corpo.
// Tratar 200 como sucesso faria o QS gravar link vazio e dar reunião por
// marcada quando o Google recusou.
//
// E nada aqui derruba o fluxo de quem chamou: a reserva no Supabase já
// aconteceu antes. Google fora do ar vira aviso, nunca exceção — a reunião
// existe, só está sem sala, e o job de reconciliação recria depois.
// -----------------------------------------------------------------------------

import { supabase } from "@/lib/supabase";

export interface RespostaAgenda {
  ok: boolean;
  /** Link da sala do Meet, quando o Google devolveu um. */
  meetLink?: string | null;
  htmlLink?: string | null;
  eventId?: string | null;
  /** Motivo curto pra mostrar ao usuário (só quando ok = false). */
  aviso?: string;
  /** A integração nem está ligada — ausência, não falha. */
  desligado?: boolean;
  /** O evento sumiu do Google: quem chamou deve recriar com "criar". */
  precisaRecriar?: boolean;
  /** O evento já existia (clique duplo). Sucesso: o link devolvido é o mesmo. */
  duplicado?: boolean;
  /** Evento criado, mas o Google não devolveu sala. Mostrar reunião sem link. */
  semMeet?: boolean;
  /** E-mails malformados que o servidor descartou — vale avisar quem agendou. */
  convidadosDescartados?: string[];
}

type Acao = "criar" | "reagendar" | "cancelar";

interface Entrada {
  meetingId: string;
  eventId?: string | null;
  titulo?: string;
  descricao?: string;
  inicio?: string;
  fim?: string;
  convidados?: string[];
  /** Só no reagendar: troca o convite deste especialista pelo do atual da reunião. */
  closerAnteriorId?: string | null;
}

async function chamar(acao: Acao, dados: Entrada): Promise<RespostaAgenda> {
  try {
    const { data: sessao, error: erroSessao } = await supabase.auth.getSession();
    const token = sessao?.session?.access_token;
    if (!token) {
      // Distingue os dois casos: "não há sessão" e "não consegui LER a sessão".
      // Dizer só "sessão expirada" mandava o SDR relogar à toa quando o problema
      // era outro — e escondia a causa de quem fosse investigar depois.
      return { ok: false, aviso: erroSessao ? `sessão ilegível (${erroSessao.message})` : "sem sessão ativa no navegador" };
    }

    // ── A TRADUÇÃO QUE FALTAVA ────────────────────────────────────────────────
    // Este arquivo fala camelCase (`meetingId`, `eventId`); a rota lê snake_case
    // (`meeting_id`, `event_id`). O `...dados` espalhava os nomes do TypeScript
    // direto no corpo, então `body.meeting_id` chegava SEMPRE undefined e a rota
    // respondia 400 "meeting_id inválido" — em toda reunião, desde sempre.
    //
    // Como o 400 acontece antes de a rota conhecer a reunião, não havia onde
    // gravar o erro: o SDR via "sem link do Meet" e o banco não dizia nada. Foi
    // por isso que NENHUMA das 20 reuniões criadas pelo app teve evento no
    // Google, enquanto a mesma chamada feita na mão funcionava.
    //
    // Montado campo a campo de propósito: `...dados` de novo faria o próximo
    // campo novo repetir o mesmo erro em silêncio.
    const corpo: Record<string, unknown> = { access_token: token, acao, meeting_id: dados.meetingId };
    if (dados.eventId != null) corpo.event_id = dados.eventId;
    if (dados.titulo != null) corpo.titulo = dados.titulo;
    if (dados.descricao != null) corpo.descricao = dados.descricao;
    if (dados.inicio != null) corpo.inicio = dados.inicio;
    if (dados.fim != null) corpo.fim = dados.fim;
    if (dados.convidados != null) corpo.convidados = dados.convidados;
    if (dados.closerAnteriorId) corpo.closer_anterior_id = dados.closerAnteriorId;

    const r = await fetch("/api/agenda-meet", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
    });

    // 501 = GOOGLE_CLIENT_ID/SECRET/REFRESH_TOKEN não configurados. Já foi silêncio TOTAL, e custou
    // caro: em 05/08 três reuniões reais nasceram sem sala e sem ninguém saber,
    // porque o front engolia este caso e a rota não gravava nada. Continua sem
    // estragar o agendamento (a reunião vale), mas agora avisa.
    if (r.status === 501) return { ok: false, desligado: true, aviso: "a agenda do Google está desligada" };

    const bruto = await r.text();
    // Formato do corpo do /api/agenda-meet (mesmo formato que o webhook do n8n devolvia).
    interface CorpoAgenda {
      ok?: boolean; erro?: string; error?: string; codigo?: string | number;
      event_id?: string | null; meet_link?: string | null; html_link?: string | null;
      duplicado?: boolean; sem_meet?: boolean; convidados_descartados?: string[];
    }
    let json: CorpoAgenda | null = null;
    try { json = bruto ? (JSON.parse(bruto) as CorpoAgenda) : null; } catch { json = null; }
    if (!json) {
      // Corpo não-JSON quase sempre significa que a chamada nem chegou na função:
      // a Vercel devolveu o HTML do app (rota errada) ou uma página de erro. Os
      // primeiros caracteres identificam qual dos dois em dois segundos.
      const amostra = bruto.trim().slice(0, 60).replace(/\s+/g, " ");
      return { ok: false, aviso: `resposta ilegível (HTTP ${r.status}${amostra ? `: ${amostra}` : ""})` };
    }

    if (!json.ok) {
      return {
        ok: false,
        aviso: json.erro || json.error || `falha ${json.codigo ?? r.status}`,
        // "nao_encontrado" no reagendar = evento apagado no Google por fora.
        precisaRecriar: json.codigo === "nao_encontrado",
      };
    }

    return {
      ok: true,
      eventId: json.event_id ?? null,
      meetLink: json.meet_link ?? null,
      htmlLink: json.html_link ?? null,
      duplicado: json.duplicado === true,
      semMeet: json.sem_meet === true,
      convidadosDescartados: Array.isArray(json.convidados_descartados) ? json.convidados_descartados : [],
    };
  } catch (e) {
    return { ok: false, aviso: e instanceof Error ? e.message : "falha de rede" };
  }
}

/** Cria o evento com sala do Meet. Idempotente pelo meeting_id (409 → mesma sala). */
export function criarEvento(dados: Entrada): Promise<RespostaAgenda> {
  return chamar("criar", dados);
}

/**
 * Move o evento de horário mantendo a MESMA sala — o cliente que já tem o link
 * continua com o link certo, e o Google reenvia o convite sozinho.
 * Se o evento tiver sumido do Google, recria automaticamente.
 */
export async function reagendarEvento(dados: Entrada): Promise<RespostaAgenda> {
  const r = await chamar("reagendar", dados);
  if (r.precisaRecriar) {
    // Contrato da agenda (herdado do n8n): "nao_encontrado" → o QS deve chamar criar com o mesmo
    // meeting_id e gravar o event_id novo. Fazer isso aqui evita que cada tela
    // tenha que lembrar dessa regra.
    return criarEvento({ ...dados, eventId: null });
  }
  return r;
}

/** Apaga o evento. Idempotente: evento inexistente também é sucesso. */
export function cancelarEvento(dados: Entrada): Promise<RespostaAgenda> {
  return chamar("cancelar", dados);
}
