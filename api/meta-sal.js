// api/meta-sal.js
// -----------------------------------------------------------------------------
// Rota serverless (Vercel): SAL → META (0512, 05/12/2026).
//
//   GET (Vercel Cron a cada 10 min, Authorization: Bearer CRON_SECRET)
//
// O QUE FAZ
//   Pega as reuniões em que o especialista ACEITOU o lead (sal = 'aceito') e que
//   ainda não foram avisadas, e manda o evento "SAL" pro servidor de tags
//   (Stape). De lá a tag "Meta CAPI - SAL" repassa pra Meta pela API de
//   Conversões, com e-mail/telefone/nome em hash (o hash é feito NA TAG — daqui
//   vai em texto, por HTTPS, só pro nosso próprio servidor).
//
// POR QUE CRON E NÃO NA HORA DO CLIQUE
//   O SAL é gravado pelo navegador direto no banco (setMeetingSal). Avisar dali
//   perderia o evento se a aba fechasse e não teria nova tentativa. O cron lê o
//   banco: se o Stape cair, tenta de novo na próxima rodada (até 5 vezes).
//
// REGRAS
//   • Só SAL aceito dos últimos 7 dias: a Meta recusa evento mais velho que isso.
//   • event_id = "sal-<id da reunião>": reenvio acidental não duplica na Meta.
//   • Desmarcar o SAL depois NÃO desfaz o evento (a Meta não tem "desfazer").
//   • Lead sem e-mail e sem telefone não vai: a Meta não teria como reconhecer.
// -----------------------------------------------------------------------------

import { rest, segredoConfere } from './_supabaseAdmin.js';
import { comSentry } from './_sentry.js';
import { comPulso } from './_rotinaPulso.js';

/** Endereço do Data Client no servidor de tags. Não é segredo; dá pra trocar por env. */
const URL_PADRAO = 'https://stape-japao.setuforeuvouviagens.com.br/data?event_name=SAL';
const JANELA_DIAS = 7;
const MAX_TENTATIVAS = 5;
const LOTE = 40;
const TIMEOUT_MS = 8_000;

export function urlDoSal() {
  return String(process.env.META_SAL_URL || URL_PADRAO).trim();
}

/** Só dígitos, com o 55 na frente quando veio no formato nacional (10 ou 11 dígitos). */
export function telefoneParaMeta(bruto) {
  const d = String(bruto ?? '').replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return d;
}

/**
 * Monta o corpo que o Data Client espera (formato combinado com a tag
 * "Meta CAPI - SAL" em 05/12/2026). Devolve `null` quando não há como a Meta
 * reconhecer a pessoa (sem e-mail e sem telefone).
 */
export function montarEvento(meeting) {
  const lead = meeting.lead || {};
  const email = String(lead.email || meeting.client_email || '').trim().toLowerCase();
  const phone = telefoneParaMeta(lead.phone);
  if (!email && !phone) return null;

  const quando = Date.parse(meeting.sal_at);
  const corpo = {
    event_name: 'SAL',
    event_id: `sal-${meeting.id}`,
    event_time: Math.floor((Number.isFinite(quando) ? quando : Date.now()) / 1000),
    external_id: String(meeting.lead_id || ''),
    value: 0,
    currency: 'BRL',
    produto: String(meeting.produto || ''),
  };
  if (email) corpo.email = email;
  if (phone) corpo.phone = phone;
  // qs_leads não tem `name`: usa first_name e, sem ele, a 1ª palavra do full_name.
  const primeiroNome = String(lead.first_name || lead.full_name || '').trim().split(/\s+/)[0];
  if (primeiroNome) corpo.first_name = primeiroNome;
  return corpo;
}

async function marcar(id, campos) {
  await rest(`qs_meetings?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH', prefer: 'return=minimal', body: campos,
  });
}

async function postar(corpo) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(urlDoSal(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpo),
      signal: ctrl.signal,
    });
    if (!res.ok) return `servidor de tags respondeu HTTP ${res.status}`;
    return null;
  } catch (e) {
    return e?.name === 'AbortError' ? `servidor de tags não respondeu em ${TIMEOUT_MS}ms` : String(e?.message || e);
  } finally {
    clearTimeout(timer);
  }
}

/** Uma rodada: envia os SAL aceitos pendentes. `agora` entra por parâmetro pro teste. */
export async function enviarPendentes(agora = Date.now()) {
  const desde = new Date(agora - JANELA_DIAS * 86_400_000).toISOString();
  const fila = await rest(
    'qs_meetings?select=id,lead_id,sal_at,client_email,produto,sal_meta_tentativas,lead:qs_leads(first_name,full_name,email,phone)' +
    `&sal=eq.aceito&sal_meta_enviado_em=is.null&sal_meta_tentativas=lt.${MAX_TENTATIVAS}` +
    `&sal_at=gte.${encodeURIComponent(desde)}&order=sal_at.asc&limit=${LOTE}`
  );

  const out = { fila: (fila || []).length, enviados: 0, pulados: 0, erros: 0 };
  for (const m of fila || []) {
    const tentativas = Number(m.sal_meta_tentativas || 0) + 1;
    const corpo = montarEvento(m);
    if (!corpo) {
      // Sem contato não adianta tentar de novo: fecha as tentativas de uma vez.
      await marcar(m.id, { sal_meta_tentativas: MAX_TENTATIVAS, sal_meta_erro: 'lead sem e-mail e sem telefone' });
      out.pulados++;
      continue;
    }
    const erro = await postar(corpo);
    if (erro) {
      await marcar(m.id, { sal_meta_tentativas: tentativas, sal_meta_erro: erro.slice(0, 300) });
      out.erros++;
      continue;
    }
    await marcar(m.id, { sal_meta_enviado_em: new Date(agora).toISOString(), sal_meta_tentativas: tentativas, sal_meta_erro: null });
    out.enviados++;
  }
  return out;
}

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Use GET' });
  }
  const segredo = String(process.env.CRON_SECRET || '').trim();
  const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'Não autorizado' });

  try {
    const r = await enviarPendentes();
    return res.status(200).json({ ok: true, ...r });
  } catch (e) {
    console.error('[meta-sal]', e?.message);
    if (/sal_meta_|PGRST204|42703/i.test(String(e?.message) + JSON.stringify(e?.details || ''))) {
      return res.status(503).json({ error: 'Falta aplicar a migration 0512 no banco.' });
    }
    return res.status(500).json({ error: e?.message });
  }
}

export default comSentry(comPulso('meta-sal', handler));
