// api/_leads.js
// -----------------------------------------------------------------------------
// Lógica server-side de leads: criação/dedupe e geração das tarefas da cadência.
// Usada pelo webhook /api/lead-inbound. A DISTRIBUIÇÃO (quem fica com o lead) é
// do gatilho do banco — rodízio circular, migration 0028.
// Fala com o Supabase via PostgREST puro (ver _supabaseAdmin.js).
// -----------------------------------------------------------------------------
import { rest, insert } from './_supabaseAdmin.js';
import { findLeadByPhone, waKey } from './_wa.js';
import { vincularLeadAoBitrix } from './_bitrixLead.js';
import { marcarFalha } from './_leadCardBitrix.js';

// ─── HORÁRIO DE TRABALHO (verdade absoluta do agendamento) ───────────────────
// Espelho do src/lib/workHours.ts — o mesmo runtime não deixa importar TS aqui.
// O QS NUNCA traz um lead pra fora do expediente: lead das 19:31 ou de sábado só
// nasce no próximo dia útil, no horário de início (nada "atrasado"). Todo o
// cálculo abaixo é feito no RELÓGIO DE BRASÍLIA (UTC-3): representamos o "wall
// clock" BRT num ms cujos campos UTC (getUTCDay/Hours/Minutes) já são os de BRT,
// e só no fim somamos +3h pra gravar o instante real em UTC.
const BRT_OFFSET_H = 3;
const DEFAULT_WORK_HOURS = {
  0: { enabled: false, start: '09:00', end: '18:00' },
  1: { enabled: true, start: '09:30', end: '19:30' },
  2: { enabled: true, start: '09:30', end: '19:30' },
  3: { enabled: true, start: '09:30', end: '19:30' },
  4: { enabled: true, start: '09:30', end: '19:30' },
  5: { enabled: true, start: '10:00', end: '19:00' },
  6: { enabled: false, start: '09:00', end: '13:00' },
};

async function loadWorkHours() {
  try {
    const rows = await rest('qs_settings?select=value&key=eq.work_hours&limit=1');
    const v = rows && rows[0] && rows[0].value;
    if (v && typeof v === 'object') return { ...DEFAULT_WORK_HOURS, ...v };
  } catch (e) {
    console.warn('[leads] work_hours indisponível, usando default:', e?.message);
  }
  return DEFAULT_WORK_HOURS;
}

function hmToMin(hm) {
  const [h, m] = String(hm || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}
function brtMidnight(ms) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
// Dias habilitados no expediente ∩ dias de execução da cadência (nunca vazio).
function scheduleWeekdays(wh, cadenceWeekdays) {
  const enabled = [];
  for (let d = 0; d < 7; d++) if (wh[d] && wh[d].enabled) enabled.push(d);
  if (!enabled.length) return [1, 2, 3, 4, 5];
  if (Array.isArray(cadenceWeekdays) && cadenceWeekdays.length) {
    const inter = cadenceWeekdays.filter((d) => enabled.includes(d));
    return inter.length ? inter : enabled;
  }
  return enabled;
}
// Próximo MOMENTO de trabalho ≥ brtWallMs (campos UTC = relógio BRT).
function nextWorkMomentBrt(wh, brtWallMs) {
  let ms = brtWallMs;
  for (let i = 0; i < 15; i++) {
    const dt = new Date(ms);
    const cfg = wh[dt.getUTCDay()];
    if (cfg && cfg.enabled) {
      const cur = dt.getUTCHours() * 60 + dt.getUTCMinutes();
      const startMin = hmToMin(cfg.start);
      const endMin = hmToMin(cfg.end);
      const mid = brtMidnight(ms);
      if (cur < startMin) return mid + startMin * 60_000;
      if (cur <= endMin) return ms;
    }
    ms = brtMidnight(ms) + 86_400_000; // próximo dia 00:00 BRT
  }
  return ms;
}
// Mantém o DIA e encaixa só a HORA na janela do expediente (dia já é útil).
function clampWindowBrt(wh, brtWallMs) {
  const dt = new Date(brtWallMs);
  const cfg = wh[dt.getUTCDay()];
  if (!cfg || !cfg.enabled) return brtWallMs;
  const cur = dt.getUTCHours() * 60 + dt.getUTCMinutes();
  const startMin = hmToMin(cfg.start);
  const endMin = hmToMin(cfg.end);
  const mid = brtMidnight(brtWallMs);
  if (cur < startMin) return mid + startMin * 60_000;
  if (cur > endMin) return mid + endMin * 60_000;
  return brtWallMs;
}

// A ESCOLHA DO SDR NÃO MORA MAIS AQUI. Existia um pickNextSdr() por "menor carga
// em aberto" — código morto (ninguém chamava) e, pior, a regra ERRADA: ela dava
// todos os leads pra quem acabava de marcar perdido/ganho. Hoje quem distribui é
// o gatilho trg_qs_assign_owner no banco (migration 0028), em RODÍZIO CIRCULAR.
// Um algoritmo só, no mesmo lugar, valendo pro n8n e pro app.

/** Escolhe uma cadência disponível (a mais antiga) quando nenhuma é indicada. */
export async function pickDefaultCadence() {
  const data = await rest('qs_cadences?select=id,priority&status=eq.disponivel&order=created_at.asc&limit=1');
  return data && data[0] ? data[0] : null;
}

/**
 * Gera as tarefas de uma cadência para um lead recém-atribuído.
 * Cada atividade vira uma qs_tasks agendada em (base + (day_number-1) dias),
 * no horário scheduled_time da atividade quando houver.
 */
export async function generateCadenceTasks({ leadId, cadenceId, ownerId, priority = 'media', baseDate }) {
  const days = await rest(
    `qs_cadence_days?select=id,day_number,qs_cadence_activities(channel_type,scheduled_time,order_index)&cadence_id=eq.${encodeURIComponent(cadenceId)}&order=day_number.asc`
  );
  if (!days || days.length === 0) return 0;

  // DIAS DE EXECUÇÃO: o "Dia N" não pode cair em dia sem execução (lead que
  // entra na sexta ganhava o "Dia 2" no sábado). Espelha a regra do front
  // (planCadenceDates em src/lib/workHours.ts — mesmo runtime não dá pra
  // importar TS aqui): cada dia pula pro próximo permitido; dias distintos não
  // colapsam. offday_policy "iniciar_imediato" perde o efeito na PRÁTICA quando
  // a chegada é fora do expediente — o Horário de Trabalho é a verdade absoluta.
  let execWeekdays = null;
  try {
    const cad = await rest(
      `qs_cadences?select=execution_weekdays&id=eq.${encodeURIComponent(cadenceId)}&limit=1`
    );
    if (cad && cad[0]) {
      if (Array.isArray(cad[0].execution_weekdays) && cad[0].execution_weekdays.length > 0) {
        execWeekdays = cad[0].execution_weekdays;
      }
    }
  } catch (e) {
    console.warn('[leads] execution_weekdays indisponível, usando seg–sex:', e?.message);
  }

  // HORÁRIO DE TRABALHO = verdade absoluta: dias permitidos = expediente ∩ cadência.
  const wh = await loadWorkHours();
  const allowedWeekdays = scheduleWeekdays(wh, execWeekdays);

  const DAY_MS = 86_400_000;
  // Avança `d` (meia-noite UTC = dia no calendário BRT) até um dia permitido (máx. 14).
  const nextAllowed = (d) => {
    let out = d;
    for (let i = 0; i < 14 && !allowedWeekdays.includes(out.getUTCDay()); i++) out = new Date(out.getTime() + DAY_MS);
    return out;
  };

  // FUSO: este código roda na Vercel (relógio UTC). Os horários da cadência
  // ("09:00") são de BRASÍLIA (UTC-3, sem horário de verão desde 2019). Fazemos
  // toda a conta no relógio BRT (campos UTC de um ms deslocado) e gravamos o
  // instante real somando +3h no fim.
  const baseMs = baseDate ? new Date(baseDate).getTime() : Date.now();
  // O plano parte do PRÓXIMO MOMENTO DE TRABALHO, não de "agora" (25/09). Lead
  // das 21h ganhava o Dia 1 empurrado pra amanhã e o Dia 2 também amanhã —
  // 252 de 1.781 leads com dois dias da cadência no mesmo dia (toque em dobro).
  const brtBase = new Date(nextWorkMomentBrt(wh, baseMs - BRT_OFFSET_H * 3600_000));
  const brtNowMs = Date.now() - BRT_OFFSET_H * 3600_000;      // "agora" BRT em wall-clock ms
  const rows = [];
  let prevDayUtc = null; // meia-noite UTC do último dia agendado (guarda anti-colapso)
  for (const day of days) {
    // Dia-base do "Dia N" (meia-noite UTC representando o dia no calendário BRT).
    let dayUtc = new Date(Date.UTC(
      brtBase.getUTCFullYear(),
      brtBase.getUTCMonth(),
      brtBase.getUTCDate() + Math.max(0, (day.day_number ?? 1) - 1)
    ));
    const isFirst = prevDayUtc === null;
    dayUtc = nextAllowed(dayUtc);
    if (prevDayUtc && dayUtc.getTime() <= prevDayUtc.getTime()) {
      dayUtc = nextAllowed(new Date(prevDayUtc.getTime() + DAY_MS));
    }
    prevDayUtc = dayUtc;

    const acts = (day.qs_cadence_activities || []).slice().sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    for (const act of acts) {
      let h = 9, m = 0;
      if (act.scheduled_time && /^\d{1,2}:\d{2}/.test(act.scheduled_time)) {
        const [hh, mm] = act.scheduled_time.split(':');
        h = Number(hh) || 9; m = Number(mm) || 0;
      }
      // Horário PLANEJADO em wall-clock BRT (campos UTC = BRT).
      const plannedBrt = dayUtc.getTime() + h * 3600_000 + m * 60_000;
      // NADA nasce fora do expediente. 1º dia: parte do maior entre o planejado e
      // AGORA (lead da tarde não ganha atividade no passado) e cai no próximo
      // MOMENTO de trabalho — lead das 19:31 ou de sábado só aparece no próximo
      // dia útil, no início. Dias futuros: mantém o dia (já é útil) e encaixa a
      // hora na janela. A PRIORIDADE abaixo NÃO muda — segue do scheduled_time.
      const brtWhen = isFirst
        ? nextWorkMomentBrt(wh, Math.max(plannedBrt, brtNowMs))
        : clampWindowBrt(wh, plannedBrt);
      const when = new Date(brtWhen + BRT_OFFSET_H * 3600_000); // volta pro instante real (UTC)
      rows.push({
        lead_id: leadId,
        cadence_id: cadenceId,
        owner_id: ownerId,
        channel_type: act.channel_type,
        // Prioridade vem do PERÍODO da atividade: manhã = alta, tarde (>= 12:30) =
        // média, "dia todo" (sem horário) = baixa. Mesma regra do createCadenceTasks
        // (front) — assim o lead do Bitrix/serverless também respeita a prioridade.
        priority: (!act.scheduled_time ? 'baixa' : act.scheduled_time >= '12:30' ? 'media' : 'alta'),
        scheduled_at: when.toISOString(),
        status: 'pendente',
        is_extra: false,
        // Carimbo do DIA DO PLANO — mesma regra do createCadenceTasks (front):
        // o rótulo "FUP N" do Painel lê daqui em vez de derivar por data.
        tags: [`dia:${day.day_number ?? 1}`],
      });
    }
  }
  if (rows.length === 0) return 0;
  await insert('qs_tasks', rows, { returning: false });
  return rows.length;
}

function buildFullName(input) {
  if (input.full_name && String(input.full_name).trim()) return String(input.full_name).trim();
  const parts = [input.first_name, input.last_name].filter(Boolean);
  return parts.join(' ').trim() || null;
}

// ─── Normalização de contato (dedupe à prova de retry) ───────────────────────
// O dedupe secundário compara email em lowercase e telefone "cru", mas antes a
// GRAVAÇÃO ia sem normalizar — um retry do n8n com "João@X.com" / "+55 (11) 9..."
// não batia com o card gravado como "joao@x.com" / "5511 9..." e DUPLICAVA.
// Regra: normalizar UMA vez, na entrada, e comparar/gravar sempre normalizado.
// (qs_leads não tem coluna separada de "telefone exibível" — o app já exibe e
// disca por dígitos, então gravar só dígitos não perde nada.)
function normEmail(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return s || null;
}
/**
 * Telefone normalizado — e aqui mora um bug que custou caro.
 *
 * O Bitrix manda telefone como LISTA, e o campo chega assim:
 *   " 5519993152056,  551993152056"   (o mesmo número com e sem o 9º dígito)
 *
 * O `replace(/\D/g,'')` direto GRUDAVA os dois num número de 25 dígitos. O lead
 * era gravado com esse monstro, e a partir daí toda mensagem de WhatsApp dele
 * era descartada em silêncio: a chave do telefone dava null e o webhook não
 * achava o lead. Medido em produção: 57 leads nessa situação.
 *
 * Agora pega o PRIMEIRO número plausível. Separador explícito quando existe;
 * quando os números vêm colados, corta nos tamanhos que fazem sentido no Brasil
 * (55+DDD+9, 55+DDD+8, DDD+9, DDD+8).
 */
export function normPhone(v) {
  const bruto = String(v ?? '');
  if (!bruto.trim()) return null;

  const pedacos = bruto.split(/[,;/|\n\r]+/).map((p) => p.replace(/\D/g, '')).filter(Boolean);
  for (const d of pedacos) {
    if (d.length >= 10 && d.length <= 15) return d;   // já é um número sozinho
    if (d.length > 15) {
      for (const n of [13, 12, 11, 10]) {
        const corte = d.slice(0, n);
        if (corte.length === n) return corte;
      }
    }
  }
  // Nada plausível: devolve os dígitos como vieram, pra não perder o dado.
  const cru = bruto.replace(/\D/g, '');
  return cru || null;
}

/**
 * Valor pronto pra entrar num filtro do PostgREST.
 *
 * `encodeURIComponent` não basta: o PostgREST DECODIFICA a querystring antes de
 * parsear o `or=(…)`, então um `%2C` volta a ser vírgula e vira separador de
 * condição. Reproduzido contra o banco: `or=(email.eq.joao,silva@x.com)` responde
 * 400 "failed to parse logic tree" — o dedupe cai no catch e o lead entra
 * DUPLICADO, calado. Aspas duplas delimitam o valor; dentro delas só `"` e `\`
 * precisam de escape.
 */
function pgValor(v) {
  return encodeURIComponent(`"${String(v).replace(/["\\]/g, '\\$&')}"`);
}

// @ do Instagram (0418): aceita instagram | instagram_url | ig, com ou sem @/link.
// Espelho de src/lib/instagram.ts (normalizarInstagram) — manter iguais.
export function instagramDoLead(payload) {
  let s = String(payload?.instagram ?? payload?.instagram_url ?? payload?.ig ?? '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '').replace(/^(www\.|m\.)?instagram\.com\//i, '').replace(/^@+/, '');
  s = s.split(/[/?#]/)[0].toLowerCase(); // com espaço = nome digitado, não @ → recusa
  return /^[a-z0-9._]{3,30}$/.test(s) && !IG_LIXO.test(s) ? s : null;
}
const IG_LIXO = /^(teste|testes?[0-9]*|teste_[a-z0-9_]+|littleteste|n[aã]o|naotenho|notenho|naotem|n[aã]otenhoinsta(gram)?|seminsta(gram)?|nenhum|nada|x{3,}|[._0]+)$/;

// Vocabulário fechado de temperatura (PT + EN). Usado pra achar o score PELO
// VALOR, sem depender do nome do campo que o Bitrix mandou.
const TEMP_WORD = /^(quente|morno|frio|hot|warm|cold)$/i;

// Nomes de campo que NUNCA são o score (evita falso-positivo no scan por valor).
const NON_SCORE_KEYS = new Set([
  'source', 'segment', 'full_name', 'first_name', 'last_name', 'email', 'phone',
  'company', 'company_name', 'city', 'state', 'website', 'linkedin_url', 'instagram',
  'job_title', 'bitrix_id', 'id', 'cadence_id', 'owner_id', 'location',
]);

/**
 * Temperatura do lead vinda do Bitrix (rótulo). Estratégia à prova de nome de
 * campo, porque o Bitrix pode mandar sob qualquer rótulo:
 *   1) campos com nome conhecido (lead_score/temperatura/score/pontuacao/…);
 *   2) fallback: varre TODO o payload (inclui _raw) atrás de um VALOR que seja
 *      uma temperatura (Quente/Morno/Frio) — assim funciona mesmo que o campo
 *      no Bitrix se chame "Grau", "Classificação" ou um código UF_CRM_*.
 * Guarda o rótulo cru; a app normaliza pra quente/morno/frio ao exibir.
 * Sem valor → null (card sem chip; nada de "Quente" inventado).
 */
function pickLeadScore(input) {
  // 1) por nome de campo conhecido
  const named = input.lead_score ?? input.temperatura ?? input.Temperatura ?? input.leadScore ??
    input.temperature ?? input.score ?? input.pontuacao ?? input.Pontuacao ?? input.classificacao ?? null;
  const s = named == null ? '' : String(named).trim();
  if (s) return s;

  // 2) fallback: procura um valor de temperatura em qualquer campo (menos os que
  //    sabemos que não são score). Inclui um objeto _raw, se o n8n repassar.
  const seen = new Set();
  const scan = (obj, depth) => {
    if (!obj || typeof obj !== 'object' || depth > 3 || seen.has(obj)) return null;
    seen.add(obj);
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object') { const hit = scan(v, depth + 1); if (hit) return hit; continue; }
      if (NON_SCORE_KEYS.has(String(k).toLowerCase())) continue;
      const val = v == null ? '' : String(v).trim();
      if (TEMP_WORD.test(val)) return val;
    }
    return null;
  };
  return scan(input, 0) || null;
}

/**
 * CLASSIFICAÇÃO AUTOMÁTICA POR FONTE (sprint 2026-07-24) — roda só quando o
 * Bitrix NÃO mandou temperatura (o rótulo do Bitrix sempre vence). Regras
 * configuráveis pelo gestor em qs_settings, key `auto_classify_rules`:
 *   [ { "match": "indicac|resgate", "temperatura": "Quente" },
 *     { "match": "whatsapp|organico|orgânico", "temperatura": "Morno" } ]
 * `match` = regex case-insensitive aplicada à Fonte (coluna segment). Sem regra
 * que case → null (nada de temperatura inventada — regra da casa).
 */
async function autoClassifyBySource(segment) {
  const s = String(segment ?? '').trim();
  if (!s) return null;
  try {
    const rows = await rest('qs_settings?select=value&key=eq.auto_classify_rules&limit=1');
    const v = rows && rows[0] && rows[0].value;
    const list = Array.isArray(v) ? v : v && Array.isArray(v.rules) ? v.rules : [];
    for (const r of list) {
      if (!r || !r.match || !r.temperatura) continue;
      let re;
      try { re = new RegExp(String(r.match), 'i'); } catch { continue; }
      if (re.test(s)) return String(r.temperatura);
    }
  } catch (e) {
    console.warn('[leads] auto_classify_rules indisponível (segue sem):', e?.message);
  }
  return null;
}

/**
 * Cria um lead a partir de um payload externo, aplicando distribuição automática
 * e gerando as tarefas da cadência. Retorna { lead, ownerId, cadenceId, tasks }.
 *
 * Dedupe por Bitrix: se vier payload.bitrix_id e JÁ existir um lead com esse id,
 * NÃO cria de novo — atualiza os dados de contato e devolve o existente (sem
 * regenerar tarefas). Assim o webhook do Bitrix pode disparar mais de uma vez
 * pro mesmo negócio sem duplicar card no QS.
 */
// A coluna qs_leads.source tem CHECK no banco: só aceita
// 'manual'|'api'|'integracao'|'importacao'. Se o caller (ex.: n8n mandando o
// CANAL cru "WhatsApp - ..." em source) enviar outro valor, o INSERT estoura
// 23514 e — com o nó do n8n em continueRegularOutput — o lead SUMIA em silêncio.
// Sanitiza: valor fora da lista cai em 'integracao'. O canal/fonte real continua
// preservado em `segment` e na nota de origem.
const ALLOWED_SOURCE = new Set(['manual', 'api', 'integracao', 'importacao']);
function normSource(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return ALLOWED_SOURCE.has(s) ? s : 'integracao';
}

/** Formato geral de UUID — só pra conferir o que a RPC da carteira devolveu. */
const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── UTM DO PRIMEIRO TOQUE (0265, 03/11/2026) ────────────────────────────────
// Tráfego › Meta Ads casa o lead com a campanha da Meta pelo utm_campaign. A
// entrada aceita utm_* (ou UTM_* do Bitrix) no payload. Grava DEPOIS do insert,
// num PATCH à parte que nunca derruba a criação do lead (se a 0265 não estiver
// aplicada, a coluna não existe e o PATCH só falha calado no log). Só preenche
// o que está vazio: o primeiro toque não é sobrescrito por um retorno.
const CAMPOS_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
export function utmDoPayload(payload) {
  const out = {};
  for (const k of CAMPOS_UTM) {
    const v = payload?.[k] ?? payload?.[k.toUpperCase()];
    const t = v == null ? '' : String(v).trim().slice(0, 300);
    if (t) out[k] = t;
  }
  return out;
}
export async function gravarUtm(leadId, payload) {
  const utm = utmDoPayload(payload);
  if (!leadId || !Object.keys(utm).length) return false;
  try {
    // utm_campaign vazio = ainda sem primeiro toque.
    await rest(`qs_leads?id=eq.${encodeURIComponent(leadId)}&utm_campaign=is.null`, { method: 'PATCH', body: utm, prefer: 'return=minimal' });
    return true;
  } catch (e) {
    console.warn('[leads] utm não gravada (0265 aplicada?):', e?.message);
    return false;
  }
}

/**
 * NÃO SOBRESCREVER O QUE O TIME DIGITOU (08/12/2026, caso Tereza Cristina).
 * O lead nasce no QS → o QS abre o negócio no Bitrix → o Bitrix devolve o
 * negócio por aqui. Antes a volta trocava nome, telefone e e-mail do lead pelo
 * que veio do contato do Bitrix — e quando o contato era um cadastro sujo
 * (telefone da agência, 8 e-mails), o lead "virava Tainara". Agora o Bitrix só
 * PREENCHE o que está vazio; o nome também troca quando é provisório
 * ("WhatsApp 1234", só número). Puro.
 */
export function nomeProvisorio(nome) {
  const s = String(nome || '').trim();
  if (!s) return true;
  if (/^whatsapp( |$)/i.test(s)) return true;
  return !/[a-zà-ú]/i.test(s); // só número/símbolo
}
export function completarContato(atual, { email, phone, nome }) {
  const patch = {};
  if (email && !String(atual?.email || '').trim()) patch.email = email;
  if (phone && !String(atual?.phone || '').trim()) patch.phone = phone;
  if (nome && nomeProvisorio(atual?.full_name)) patch.full_name = nome;
  return patch;
}

export async function createInboundLead(payload, opts = {}) {
  // Contato normalizado UMA vez — usado no dedupe, no patch e na gravação.
  const email = normEmail(payload.email);
  const phone = normPhone(payload.phone);

  // CARD PRÓPRIO NA LISTA (opts.cardProprio, ligado pelo &duplicar=1).
  //
  // Decisão do Bruno em 18/08: "todo mundo que for para uma nova cadência pode
  // sim criar duplicado e sem estar atrelado a um novo contato". Faz sentido:
  // a lista de resgate é uma FRENTE DE TRABALHO separada, não uma correção do
  // cadastro antigo. Com card próprio, o lead original nem é tocado — ele
  // continua perdido, na cadência dele, com o histórico intacto — e some o
  // risco de atropelar quem está sendo trabalhado, porque nada é sobrescrito.
  //
  // Duas consequências que o modo assume de propósito:
  //   • o mesmo telefone passa a existir em dois cards (o antigo e o de
  //     resgate). É o preço de separar as frentes, e foi escolhido.
  //   • nada é criado no Bitrix. Exceção EXPLÍCITA à diretriz "todo card do QS
  //     nasce no Bitrix" (Bruno, 12/11/2026: "o resgate só deve reiniciar no QS
  //     e não no Bitrix"): o card nasce com bitrix_card_status='so_qs' (0362),
  //     fica fora da rotina de nova tentativa e do alerta de lead sem card.
  const cardProprio = !!opts.cardProprio;

  // 0) Dedupe por bitrix_id (defensivo: se a coluna ainda não existir no banco,
  //    o filtro falha e seguimos pro fluxo normal de criação).
  const bitrixId = payload.bitrix_id ? String(payload.bitrix_id).trim() : null;
  if (bitrixId && !cardProprio) {
    try {
      const existing = await rest(`qs_leads?select=*&bitrix_id=eq.${encodeURIComponent(bitrixId)}&limit=1`);
      if (existing && existing[0]) {
        const patch = completarContato(existing[0], { email, phone, nome: buildFullName(payload) });
        if (payload.segment) patch.segment = payload.segment; // Fonte do Bitrix
        { const ls = pickLeadScore(payload); if (ls) patch.lead_score = ls; } // temperatura do Bitrix
        if (Object.keys(patch).length > 0) {
          await rest(`qs_leads?id=eq.${existing[0].id}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
        }
        await gravarUtm(existing[0].id, payload);
        return { lead: existing[0], ownerId: existing[0].owner_id, cadenceId: existing[0].cadence_id, tasks: 0, deduped: true };
      }
    } catch (e) {
      console.warn('[leads] dedupe por bitrix_id indisponível (coluna existe?):', e?.message);
    }

    // 0a) Bitrix mandou um id NOVO, mas o telefone pode já ser um card do QS —
    //     o caso típico é o card que a API oficial criou quando o cliente
    //     escreveu ANTES de o negócio existir no Bitrix (wa-webhook). Sem isto,
    //     o mesmo cliente vira DOIS cards: o do WhatsApp (sem bitrix_id) e o do
    //     Bitrix. Aqui a gente ADOTA o card existente: gruda o bitrix_id nele e
    //     atualiza o contato. Só adota card que ainda não pertence a NENHUM
    //     negócio do Bitrix — card já vinculado a outro id é outro negócio.
    //     O casamento de telefone é o mesmo do webhook (waKey: ignora +55 e o
    //     9º dígito), não igualdade de string — senão o formato diferente entre
    //     Chatwoot e Bitrix recriaria o duplicado que estamos evitando.
    if (phone) {
      try {
        const achado = await findLeadByPhone(phone);
        // findLeadByPhone devolve poucas colunas — rebusca a linha inteira,
        // porque a decisão de adotar depende do bitrix_id atual do card.
        const cheio = achado
          ? await rest(`qs_leads?select=*&id=eq.${encodeURIComponent(achado.id)}&limit=1`)
          : null;
        const mesmo = cheio?.[0] ?? null;
        if (mesmo && !mesmo.bitrix_id) {
          const patch = { bitrix_id: bitrixId, ...completarContato(mesmo, { email, nome: buildFullName(payload) }) };
          if (payload.segment) patch.segment = payload.segment;
          { const ls = pickLeadScore(payload); if (ls) patch.lead_score = ls; }
          await rest(`qs_leads?id=eq.${mesmo.id}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
          console.log(`[leads] bitrix ${bitrixId} adotou o card existente ${mesmo.id} (mesmo telefone)`);
          await gravarUtm(mesmo.id, payload);
          // `adotado`: o card ganhou o bitrix_id AGORA. Quem chamou pode ter
          // coisa a acertar no Bitrix (ex.: a reunião que a pessoa marcou antes
          // de o negócio existir — ver alcancarCardAdotado em _agenda.js).
          return { lead: { ...mesmo, ...patch }, ownerId: mesmo.owner_id, cadenceId: mesmo.cadence_id, tasks: 0, deduped: true, adotado: true };
        }
      } catch (e) {
        console.warn('[leads] adoção por telefone falhou (segue criando):', e?.message);
      }
    }
  }

  // 0c) CARGA DE LISTA (&mover=1): procura o mesmo telefone em QUALQUER ÉPOCA.
  //
  //     O dedupe 0b abaixo só olha as últimas 24h — janela feita pra retry do
  //     n8n, não pra reprocessar a base. Numa carga de resgate isso é fatal: as
  //     pessoas estão no QS há MESES, então todas passariam batido e virariam
  //     card duplicado. Pior: cada duplicado dispara vincularLeadAoBitrix e
  //     abre um negócio novo no Bitrix. Descoberto na marra em 18/08, com um
  //     lead de 05/08 que duplicou num teste e criou o negócio 41747.
  //
  //     Vale também quando o Bitrix manda um ID de negócio NOVO pra alguém que
  //     já está na base: o 0a só adota card sem bitrix_id, e aqui a intenção
  //     declarada é justamente reencontrar quem já existe.
  if (opts.buscarEmQualquerEpoca && !cardProprio && phone) {
    try {
      const achado = await findLeadByPhone(phone);
      if (achado?.id) {
        const cheio = await rest(`qs_leads?select=*&id=eq.${encodeURIComponent(achado.id)}&limit=1`);
        if (cheio?.[0]) {
          return { lead: cheio[0], ownerId: cheio[0].owner_id, cadenceId: cheio[0].cadence_id, tasks: 0, deduped: true };
        }
      }
    } catch (e) {
      // Falha de leitura NÃO pode virar "então cria": criar seria duplicar.
      console.warn('[leads] busca ampla por telefone falhou:', e?.message);
      throw new Error('Não consegui conferir se este lead já existe — nada foi criado.');
    }
  }

  // 0b) Dedupe secundário SEM bitrix_id (form de LP, retry do n8n): mesmo e-mail
  //     ou telefone nas últimas 24h → devolve o existente em vez de duplicar
  //     card + tarefas da cadência.
  if (!bitrixId && !cardProprio && (email || phone)) {
    try {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      // Telefone pela CHAVE canônica (waKey: ignora +55 e o 9º dígito), não por
      // igualdade de texto. Achado em 16/11: o Bitrix manda "5511945329139" e o
      // formulário "11945329139" — o `phone.eq` não casava e a mesma pessoa
      // virava dois cards (um com o negócio do Bitrix, outro sem), um minuto um
      // do outro. Busca ampla pelos 8 finais e confirma pela chave.
      const ors = [];
      if (email) ors.push(`email.eq.${pgValor(email)}`);
      const chave = phone ? waKey(phone) : null;
      if (chave) ors.push(`phone.ilike.${encodeURIComponent(`*${chave.slice(-8)}*`)}`);
      else if (phone) ors.push(`phone.eq.${pgValor(phone)}`);
      const candidatos = await rest(
        `qs_leads?select=*&or=(${ors.join(',')})&created_at=gte.${encodeURIComponent(since)}` +
        '&order=created_at.desc&limit=20'
      );
      const lista = Array.isArray(candidatos) ? candidatos : [];
      const dup = lista.find((l) =>
        (email && l.email && String(l.email).toLowerCase() === email) ||
        (chave ? waKey(l.phone) === chave : (phone && l.phone === phone)));
      if (dup) {
        // Quem chegou depois pode trazer o e-mail que faltava no card.
        if (email && !dup.email) {
          await rest(`qs_leads?id=eq.${dup.id}`, { method: 'PATCH', body: { email }, prefer: 'return=minimal' })
            .catch((e) => console.warn('[leads] e-mail do duplicado não gravado:', e?.message));
        }
        return { lead: dup, ownerId: dup.owner_id, cadenceId: dup.cadence_id, tasks: 0, deduped: true };
      }
    } catch (e) {
      console.warn('[leads] dedupe por email/telefone falhou (segue criando):', e?.message);
    }
  }

  // 1) Responsável: a CARTEIRA vem ANTES do rodízio (0073).
  //
  //    Quem já é de alguém continua sendo. Sem isto, a mesma pessoa voltando ao
  //    QS — e ela volta muito: 583 cards sem `bitrix_id` têm card irmão do
  //    mesmo telefone — cai com outro SDR, que começa do zero uma conversa que
  //    já tinha história. É o que impede alguém de responder pela qualidade do
  //    relacionamento: ninguém é dono de ninguém.
  //
  //    Sem carteira, o GATILHO do banco decide (rodízio circular, 0028). Não
  //    escolhemos aqui pra ter UM algoritmo só e não divergir do que entra
  //    direto pelo n8n.
  //
  //    Falha de leitura NÃO trava: cai no rodízio, que é o comportamento de
  //    sempre. Lead pago parado é pior que lead com o dono errado.
  let ownerId = payload.owner_id || null;
  if (!ownerId && phone) {
    try {
      const dono = await rest('rpc/qs_carteira_do_telefone', {
        method: 'POST', body: { p_telefone: phone },
      });
      const id = typeof dono === 'string' ? dono : (Array.isArray(dono) ? dono[0] : null);
      if (id && UUID_LIKE.test(String(id))) {
        ownerId = String(id);
        console.log(`[leads] carteira: telefone já é de ${ownerId} — sem rodízio`);
      }
    } catch (e) {
      console.warn('[leads] não consegui ler a carteira (segue no rodízio):', e?.message);
    }
  }

  // 2) Cadência: usa a informada ou uma disponível padrão.
  let cadenceId = payload.cadence_id || null;
  let priority = 'media';
  if (!cadenceId && opts.semCadencia) {
    // SEM CADÊNCIA DE PROPÓSITO (opts.semCadencia, usado pelo wa-webhook).
    //
    // Quem já tem negócio no Bitrix e escreveu no WhatsApp não é prospect novo:
    // é cliente do Comercial, pós-venda ou alguém em negociação. Entra no QS
    // pra conversa ter onde morar — mas jogar essa pessoa numa cadência de
    // prospecção geraria tarefa pro SDR e sujaria métrica e rodízio, que foi
    // exatamente a reclamação de 18/08. Fica `nao_iniciado`: visível, sem fila.
  } else if (!cadenceId) {
    const c = await pickDefaultCadence();
    if (c) { cadenceId = c.id; priority = c.priority || 'media'; }
  } else {
    const c = await rest(`qs_cadences?select=priority&id=eq.${encodeURIComponent(cadenceId)}&limit=1`);
    if (c && c[0]) priority = c[0].priority || 'media';
  }

  // Temperatura: rótulo do Bitrix vence; sem rótulo, tenta a classificação
  // automática por Fonte (regras do gestor em qs_settings.auto_classify_rules).
  let leadScore = pickLeadScore(payload);
  const bitrixScore = leadScore; // rótulo cru que veio do Bitrix (usado na nota de origem)
  let autoClassified = false;
  if (!leadScore) {
    leadScore = await autoClassifyBySource(payload.segment);
    autoClassified = !!leadScore;
  }

  const nowIso = new Date().toISOString();
  const leadRow = {
    first_name: payload.first_name || null,
    last_name: payload.last_name || null,
    full_name: buildFullName(payload),
    job_title: payload.job_title || null,
    company_name: payload.company_name || payload.company || null,
    segment: payload.segment || null,
    city: payload.city || null,
    state: payload.state || null,
    website: payload.website || null,
    phone,
    email,
    linkedin_url: payload.linkedin_url || null,
    ...(instagramDoLead(payload) ? { instagram: instagramDoLead(payload) } : {}),
    source: normSource(payload.source),
    // Lead que JÁ entra vinculado a uma cadência (com tarefas geradas logo
    // abaixo) nasce "em_prospeccao" — mesma regra do front ao vincular cadência
    // (LeadsPage/TasksPanel). Antes nascia "nao_iniciado" pra sempre e nada o
    // promovia: métricas e filtros ignoravam o canal principal de entrada.
    status: cadenceId ? 'em_prospeccao' : 'nao_iniciado',
    location: payload.location || null,
    owner_id: ownerId,
    cadence_id: cadenceId,
    estimated_value: payload.estimated_value ?? null,
    lead_score: leadScore,
    // 17/12 (api/indicacao.js): quem indicou nasce JUNTO com o lead.
    ...(opts.indicacao || {}),
    cadence_started_at: cadenceId ? nowIso : null,
    arrived_at: nowIso,
  };

  // bitrix_id entra defensivamente, mas o catch agora DIFERENCIA o erro:
  //  • coluna inexistente (42703/PGRST204) → repete sem bitrix_id (migration 0006 pendente);
  //  • violação do índice único (23505) → outro webhook criou o lead no meio do
  //    caminho (corrida do check-then-insert) → busca e devolve o EXISTENTE.
  //    Antes esse caso caía no retry sem bitrix_id = card DUPLICADO e sem vínculo.
  let created;
  try {
    // No modo cardProprio o bitrix_id NÃO vai junto — e não é só a decisão do
    // Bruno ("sem estar atrelado a um novo contato"): existe índice único em
    // bitrix_id (0006), então o segundo card com o mesmo id seria recusado com
    // 23505 e a carga inteira morreria no primeiro lead repetido. O card de
    // resgate é uma frente de trabalho nova; o vínculo com o negócio do Bitrix
    // continua no card original.
    const gravarBitrix = bitrixId && !cardProprio;
    const linha = cardProprio ? { ...leadRow, bitrix_card_status: 'so_qs' } : leadRow;
    created = await insert('qs_leads', gravarBitrix ? { ...linha, bitrix_id: bitrixId } : linha);
  } catch (e) {
    const code = e?.details?.code || e?.code || '';
    if (bitrixId && code === '23505') {
      const existing = await rest(`qs_leads?select=*&bitrix_id=eq.${encodeURIComponent(bitrixId)}&limit=1`);
      if (existing && existing[0]) {
        return { lead: existing[0], ownerId: existing[0].owner_id, cadenceId: existing[0].cadence_id, tasks: 0, deduped: true };
      }
      throw e;
    }
    if (bitrixId && (code === '42703' || code === 'PGRST204')) {
      console.warn('[leads] coluna bitrix_id não existe; inserindo sem (aplicar migration 0006):', e?.message);
      created = await insert('qs_leads', leadRow);
    } else {
      throw e;
    }
  }
  const lead = Array.isArray(created) ? created[0] : created;
  if (lead?.id) await gravarUtm(lead.id, payload);

  // O dono FINAL é o que o gatilho gravou (round-robin por cadência) — as tarefas
  // têm que ficar com o MESMO SDR do lead, senão o card não aparece pra ele.
  const finalOwner = (lead && lead.owner_id) || ownerId;

  let tasks = 0;
  // `opts.semTarefas` (16/09, ligação com SDR): o lead entra NA cadência, mas a
  // primeira atividade dele é a ligação que o próprio cliente marcou — quem
  // chama cria essa atividade. Gerar a cadência aqui só pra ignorá-la no mesmo
  // segundo deixava 13 atividades "ignoradas" por lead nas métricas.
  if (cadenceId && lead && !opts.semTarefas) {
    tasks = await generateCadenceTasks({ leadId: lead.id, cadenceId, ownerId: finalOwner, priority, baseDate: nowIso });
  }

  // ── O LEAD TAMBÉM NASCE NO BITRIX (Bruno, 18/08) ──────────────────────────
  // Quem chega pelo WhatsApp não traz bitrix_id — e desde que a caixa oficial
  // passou a criar card sozinha, 20 leads (a "Paula" entre eles) existiam só no
  // QS: com dono e cadência aqui, invisíveis pro comercial lá. Agora o negócio
  // é criado no mesmo instante, no funil de Pré-Vendas, com o dono do QS como
  // responsável. Best-effort: Bitrix fora não impede o lead de entrar.
  // cardProprio (resgate &duplicar=1) não abre negócio nunca: reinicia só no
  // QS (so_qs) — ver o comentário do cardProprio lá em cima.
  // `opts.semBitrix` (08/09): o negócio JÁ existe e foi criado por outra ponta.
  // É o caso do autoagendamento embutido nos formulários de live: o
  // /api/save-lead do STFV Forms cria contato + negócio no Bitrix ANTES de a
  // pessoa ver a agenda, e criar de novo aqui daria dois cards da mesma pessoa
  // no funil de Pré-Vendas. O vínculo é remendado depois, pelo caminho de
  // sempre: quando o webhook Bitrix→QS chega com o id do negócio, o passo (0a)
  // acima ADOTA este card pelo telefone e grava o bitrix_id nele.
  //
  // Por que isto é uma flag e não o `bitrix_id` de verdade: o id viria do
  // NAVEGADOR, e id de negócio é inteiro sequencial — quem chutasse um id
  // existente sobrescreveria nome e telefone do lead alheio. Mentir na flag só
  // deixa a própria pessoa sem card, o que não é ataque. (12/11: o lead
  // semBitrix nasce PENDENTE pelo gatilho da 0362; se o webhook não adotar, a
  // rotina de nova tentativa ACHA o negócio pelo telefone e vincula.)
  //
  // FALHA = PENDÊNCIA VISÍVEL (12/11/2026). Antes o erro ia só pro log e o lead
  // ficava sem card pra sempre. Agora a falha fica gravada no lead (selo na
  // ficha, alerta da gestão) e a rotina tenta de novo com recuo.
  if (lead && !bitrixId && !cardProprio && !opts.semBitrix) {
    try {
      // `bitrixContatoId`: quem já perguntou ao Bitrix (o wa-webhook) achou o
      // CONTATO mas não achou negócio nenhum. Passar o id evita que a criação
      // do negócio procure o contato de novo — e crie um duplicado quando o
      // telefone está lá em outro formato.
      // utm_* do payload (0354): o negócio novo nasce com as UTMs do link.
      const novoId = await vincularLeadAoBitrix({
        ...lead, ...utmDoPayload(payload), owner_id: finalOwner, bitrix_contato_id: opts.bitrixContatoId || null,
      });
      if (novoId) {
        lead.bitrix_id = novoId;
      } else {
        console.warn(`[leads] lead ${lead.id} entrou sem card no Bitrix — ficou pendente pra nova tentativa`);
        await marcarFalha(lead.id, 'o Bitrix não criou o negócio na entrada do lead (fora do ar, recusou ou integração desligada)', 0);
      }
    } catch (e) {
      console.warn('[leads] criação no Bitrix falhou (o lead entrou mesmo assim):', e?.message);
      await marcarFalha(lead.id, `erro ao criar no Bitrix na entrada do lead: ${e?.message || e}`, 0);
    }
  }

  // A CARTEIRA APRENDE SOZINHA (0073). O lead nasceu pelo rodízio e este
  // telefone ainda não tinha dono — então o dono sorteado vira o titular, e a
  // próxima vez que esta pessoa aparecer já cai com ele. É isto que dispensa
  // carga manual: a carteira se preenche com o uso.
  //
  // `on_conflict=chave_telefone` com `ignore-duplicates`: quem JÁ tem carteira
  // não é sobrescrito. Um lead novo nunca pode roubar cliente de outro SDR.
  if (lead && phone && finalOwner) {
    try {
      // A chave sai do BANCO (qs_wa_key), nunca do `waKey` daqui: as duas
      // implementações não são idênticas — a de JS trata número internacional e
      // a de SQL não. Gravar com uma e consultar com a outra seria divergência
      // silenciosa, do tipo que só aparece quando um cliente estrangeiro volta
      // pro SDR errado.
      await rest('rpc/qs_carteira_registrar', {
        method: 'POST',
        prefer: 'return=minimal',
        body: { p_telefone: phone, p_sdr: finalOwner, p_motivo: 'primeiro-contato' },
      });
    } catch (e) {
      console.warn('[leads] carteira não gravada (o lead entrou mesmo assim):', e?.message);
    }
  }

  // Nota de origem Bitrix (best-effort). Antes quem criava era o n8n, DEPOIS da
  // resposta — e todo reenvio do Bitrix empilhava mais uma cópia (135 leads com
  // nota repetida em produção). Aqui ela só roda quando o lead acabou de NASCER:
  // reenvio cai no dedupe lá em cima e nunca chega neste ponto.
  if (bitrixId && lead) {
    try {
      await insert('qs_notes', {
        lead_id: lead.id,
        author_id: null,
        body: `📥 Origem Bitrix\nFonte: ${payload.segment || '-'}\nTemperatura: ${bitrixScore || '-'}`,
        tags: ['bitrix', 'origem'],
      }, { returning: false });
    } catch (e) {
      console.warn('[leads] nota de origem falhou (segue):', e?.message);
    }
  }

  // Rastro da classificação automática (best-effort): o SDR vê no histórico que
  // a temperatura foi sugerida pela FONTE, não escolhida por alguém — e pode
  // ajustar no badge do card quando discordar.
  if (autoClassified && lead) {
    try {
      await insert('qs_notes', {
        lead_id: lead.id,
        author_id: null,
        body: `🤖 Temperatura "${leadScore}" sugerida automaticamente pela fonte (${payload.segment}). Ajuste no badge do lead se discordar.`,
        tags: ['cadencia', 'auto-classificacao'],
      }, { returning: false });
    } catch (e) {
      console.warn('[leads] nota de auto-classificação falhou (segue):', e?.message);
    }
  }

  // (Até 22/09 aqui havia o "resgate da conversa perdida", que buscava no
  // Chatwoot a mensagem que chegou antes do lead existir. Pela Meta isso não
  // acontece: mensagem de telefone sem lead já faz o lead nascer na hora —
  // ver nascerDoWhatsApp em _metaEntrada.js.)

  return { lead, ownerId: finalOwner, cadenceId, tasks };
}

/**
 * Move um lead que JÁ EXISTE para outra cadência (usado pelo `&mover=1` das
 * listas do webhook).
 *
 * POR QUE PRECISOU EXISTIR: a lista de resgate do Bruno vem do Bitrix, e a
 * maioria dessas pessoas já está no QS há meses — perdidas, sem atividade
 * nenhuma em aberto. O webhook, que deduplica por telefone/e-mail/bitrix_id,
 * respondia "já existia" e não fazia nada: o lead continuava parado na cadência
 * de trabalho e nunca aparecia na fila de resgate.
 *
 * AS TRAVAS SÃO O CORAÇÃO DISTO. O pedido original foi "que não dê nenhum
 * problema com os leads que realmente estão sendo trabalhados", então mover é a
 * exceção, não a regra: qualquer sinal de vida no lead cancela a mudança e
 * devolve o motivo. Nada é sobrescrito em silêncio.
 */
export async function moverLeadParaCadencia(lead, cadenceId) {
  if (!lead?.id || !cadenceId) return { movido: false, motivo: 'dados insuficientes' };
  if (lead.cadence_id === cadenceId) return { movido: false, motivo: 'ja-estava-nesta-cadencia' };

  // 1) Cliente fechado não volta pra fila de prospecção.
  if (lead.status === 'ganho') return { movido: false, motivo: 'lead-ganho' };

  // 2) Tem reunião marcada pra frente? Então está VIVO, com especialista
  //    esperando. Mover reiniciaria a cadência por baixo de uma reunião real.
  try {
    const agora = new Date().toISOString();
    const reunioes = await rest(
      `qs_meetings?lead_id=eq.${encodeURIComponent(lead.id)}&status=in.(agendada,confirmada)` +
      `&scheduled_at=gte.${encodeURIComponent(agora)}&select=id&limit=1`
    );
    if (Array.isArray(reunioes) && reunioes.length) {
      return { movido: false, motivo: 'tem-reuniao-marcada' };
    }
  } catch (e) {
    // Na dúvida, NÃO mexe: falha de leitura não pode virar autorização.
    console.warn('[leads] mover: não consegui conferir reuniões:', e?.message);
    return { movido: false, motivo: 'nao-consegui-conferir-reuniao' };
  }

  // 3) Tem atividade em aberto = alguém está trabalhando este lead AGORA.
  //    Esta é a trava que o Bruno pediu com todas as letras.
  let abertas = [];
  try {
    abertas = await rest(
      `qs_tasks?lead_id=eq.${encodeURIComponent(lead.id)}&status=in.(pendente,atrasada)&select=id,is_extra`
    );
  } catch (e) {
    console.warn('[leads] mover: não consegui conferir atividades:', e?.message);
    return { movido: false, motivo: 'nao-consegui-conferir-atividades' };
  }
  const daCadencia = (Array.isArray(abertas) ? abertas : []).filter((t) => !t.is_extra);
  if (daCadencia.length > 0) {
    return { movido: false, motivo: 'esta-sendo-trabalhado', atividades_abertas: daCadencia.length };
  }

  // 4) Liberado. A ORDEM importa: primeiro encerra o que sobrou (avulsos que o
  //    SDR criou à mão), depois troca a cadência, depois gera o plano novo. Se
  //    a geração falhar, o lead fica sem atividade — por isso ela vem por
  //    último e o resultado é devolvido pra quem chamou.
  const avulsas = (Array.isArray(abertas) ? abertas : []).filter((t) => t.is_extra);
  for (const t of avulsas) {
    try {
      await rest(`qs_tasks?id=eq.${encodeURIComponent(t.id)}`, {
        method: 'PATCH',
        body: { status: 'ignorada', skip_reason: 'Lead movido para outra cadência (resgate)' },
        prefer: 'return=minimal',
      });
    } catch { /* atividade avulsa que não fechou não impede o resgate */ }
  }

  const agoraIso = new Date().toISOString();
  await rest(`qs_leads?id=eq.${encodeURIComponent(lead.id)}`, {
    method: 'PATCH',
    body: { cadence_id: cadenceId, cadence_started_at: agoraIso, status: 'em_prospeccao', updated_at: agoraIso },
    prefer: 'return=minimal',
  });

  let tarefas = 0;
  try {
    tarefas = await generateCadenceTasks({ leadId: lead.id, cadenceId, ownerId: lead.owner_id ?? null });
  } catch (e) {
    console.error('[leads] mover: cadência trocada mas as atividades falharam:', e?.message);
  }

  return { movido: true, tarefas };
}
