// api/_iaAtendVivo.js
// -----------------------------------------------------------------------------
// IA DE ATENDIMENTO NO NÚMERO DE VERDADE — Fase 5 (Bruno, 30/11/2026).
//
// Caminho: cliente escreve no número de um SDR → _metaEntrada grava a bolha →
// `avisarIaAtendimento` (barato, não espera) chama /api/ia-atendimento
// {acao:'vivo'} → `responderAoVivo` espera o cliente terminar de digitar,
// confere TODAS as travas de novo e só então responde.
//
// A IA só fala quando TUDO isto é verdade (na hora de responder, não na hora
// que a mensagem chegou):
//   1. chave geral ligada (ia_atend_config.ligada)
//   2. chave do SDR ligada (ia_atend_perfis.ligado_no_numero)
//   3. dentro do horário (ia_atend_config.horario, fuso de São Paulo)
//   4. o cliente não pediu pra parar (0087)
//   5. a conversa não foi assumida por gente (ia_atend_conversas.estado='humano')
//   6. conversa nova pra IA: o SDR não falou com o cliente nas últimas 2 horas
//      e não há reunião marcada pela frente (aí quem cuida é o time)
//   7. a mensagem que disparou ainda é a última do cliente (debounce)
//
// Cliente vê o nome do SDR em negrito (mesma assinatura do QS, só no 1º balão);
// a bolha no QS é gravada como "Mariana - IA".
// -----------------------------------------------------------------------------

import { waitUntil } from '@vercel/functions';
import { rest } from './_supabaseAdmin.js';
import { enviarTexto, marcarComoLida, mostrarDigitando } from './_meta.js';
import { clienteEncerrando, haQuanto, marcaDePausa, pausaAntesDoPrimeiro, pausaEntreBaloes, situacaoDaConversa } from './_iaRitmo.js';
import { registrarSaida } from './_waSaida.js';
import { pediuParaParar } from './_waOptout.js';
import { assinarTexto, signatureEnabled, signatureName, toE164BR } from './_wa.js';
import { lerConfig, lerSdr, lerPerfil, licoesAprovadas, rodarAgente, nomeDoSdr } from './_iaAtend.js';
import { dentroDoHorario } from './_iaHorario.js';

const q = encodeURIComponent;
const ESPERA_MS = 12_000;           // cliente costuma mandar 2–3 balões seguidos
const TRAVA_MS = 150_000;           // ninguém mais responde este lead enquanto isso
const SDR_RECENTE_MS = 2 * 3600_000;
export const SUFIXO_IA = ' - IA';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/** "Mariana - IA": o nome que o TIME vê na bolha (o cliente vê só *Mariana*). */
export const remetenteIa = (nomeSdr) => `${nomeDoSdr(nomeSdr)}${SUFIXO_IA}`;
export const ehDaIa = (sender) => String(sender || '').endsWith(SUFIXO_IA);

// ── Chamado pela entrada da Meta (tem que ser barato e nunca lançar) ─────────

let cacheLigada = { em: 0, v: false };
async function iaLigadaGeral() {
  if (Date.now() - cacheLigada.em < 30_000) return cacheLigada.v;
  let v = false;
  try { v = (await rest('ia_atend_config?select=ligada&id=eq.1&limit=1'))?.[0]?.ligada === true; } catch { /* calada */ }
  cacheLigada = { em: Date.now(), v };
  return v;
}

export async function avisarIaAtendimento({ leadId, sdrId, phoneId, wamid }) {
  try {
    if (!leadId || !sdrId || !wamid) return;
    if (!(await iaLigadaGeral())) return;
    const segredo = String(process.env.CRON_SECRET || '').trim();
    if (!segredo) { console.warn('[ia-vivo] sem CRON_SECRET: IA não é avisada'); return; }
    const base = process.env.VERCEL_PROJECT_PRODUCTION_URL || 'qs-turis.vercel.app';
    // Dispara e solta: a rota da IA tem 300 s e segue sozinha mesmo depois que
    // este pedido é abortado (é só o aviso).
    waitUntil(fetch(`https://${base}/api/ia-atendimento`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ia-segredo': segredo },
      body: JSON.stringify({ acao: 'vivo', lead_id: leadId, sdr_id: sdrId, phone_id: phoneId || null, wamid }),
      signal: AbortSignal.timeout(4_000),
    }).catch(() => null));
  } catch (e) {
    console.warn('[ia-vivo] aviso falhou:', e?.message);
  }
}

// ── A resposta ───────────────────────────────────────────────────────────────

async function trancar(leadId, sdrId) {
  const agora = new Date();
  const ate = new Date(agora.getTime() + TRAVA_MS).toISOString();
  const r = await rest(
    `ia_atend_conversas?lead_id=eq.${q(leadId)}&estado=eq.ia&or=(processando_ate.is.null,processando_ate.lt.${q(agora.toISOString())})`,
    { method: 'PATCH', body: { processando_ate: ate, sdr_id: sdrId }, prefer: 'return=representation' },
  ).catch(() => []);
  return r?.[0] || null;
}

async function soltar(leadId, extra = {}) {
  await rest(`ia_atend_conversas?lead_id=eq.${q(leadId)}`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { processando_ate: null, atualizada_em: new Date().toISOString(), ...extra },
  }).catch((e) => console.warn('[ia-vivo] não soltei a trava:', e?.message));
}

/** Tira a assinatura "*Nome*" da 1ª linha (pro histórico que a IA lê). */
const semAssinatura = (t) => String(t || '').replace(/^\*[^*\n]{1,40}\*\n/, '');

function historicoDoWhatsApp(msgs) {
  const out = [];
  let anteriorEm = null;
  for (const m of msgs) {
    let texto = m.direction === 'in'
      ? (m.transcricao || m.content || (m.attachments?.length ? '[mandou um arquivo/foto]' : ''))
      : semAssinatura(m.content);
    if (!String(texto).trim()) continue;
    // 02/12: pausa grande antes de uma fala do cliente vira marca de tempo, pra
    // ela saber que ele está RETOMANDO (e não continuando o assunto de agora).
    const gap = anteriorEm && m.sent_at ? new Date(m.sent_at) - new Date(anteriorEm) : 0;
    if (m.sent_at) anteriorEm = m.sent_at;
    if (m.direction === 'in') texto = marcaDePausa(gap) + texto;
    const papel = m.direction === 'in' ? 'cliente' : 'ia';
    const ult = out[out.length - 1];
    if (ult && ult.papel === papel) ult.texto += papel === 'cliente' ? `\n${texto}` : `\n\n${texto}`;
    else out.push({ papel, texto: String(texto) });
  }
  return out;
}

const STATUS_REUNIAO = { agendada: 'marcada', confirmada: 'confirmada', realizada: 'realizada', no_show: 'o cliente não apareceu', cancelada: 'cancelada', reagendada: 'remarcada', desistencia: 'o cliente desistiu' };
const dataBr = (iso) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

/**
 * 02/12: o que ela precisa saber ANTES de ler as mensagens — é conversa nova,
 * em andamento ou o cliente voltando depois de dias? Já teve reunião?
 */
export function contextoDoLead({ nomeLead, nomeSdr, msgs, reunioes = [], criadoEm = null, agora = Date.now() }) {
  const s = situacaoDaConversa(msgs);
  const linhas = [];
  if (nomeLead) linhas.push(`O cliente se chama ${nomeLead}. Conversa real no WhatsApp do ${nomeSdr}.`);
  else linhas.push(`Conversa real no WhatsApp do ${nomeSdr}.`);
  if (s.tipo === 'nova') {
    linhas.push('SITUAÇÃO: conversa NOVA, é o primeiro contato dele por aqui. Apresente-se uma vez, de forma curta.');
  } else if (s.tipo === 'retomando') {
    linhas.push(`SITUAÇÃO: o cliente está RETOMANDO uma conversa que estava parada ${haQuanto(s.pausaMs)} (última mensagem em ${dataBr(s.ultimaEm)}).` +
      ' Leia o histórico e continue de onde vocês pararam: não se reapresente, não repita o que já foi explicado e não pergunte de novo o que ele já respondeu.' +
      ' Se ajudar, lembre em meia frase o ponto em que pararam ("da Islândia que você tinha perguntado…"). Se ele mudou de assunto, siga o assunto novo.' +
      (s.semResposta ? ' Atenção: as mensagens antigas dele ficaram SEM resposta nossa; reconheça isso com leveza (sem se justificar demais).' : ''));
  } else {
    linhas.push('SITUAÇÃO: conversa em andamento, vocês estão falando agora. Siga o fio, sem cumprimentar de novo.');
  }
  if (msgs?.length >= 40) linhas.push('Você está vendo só as 40 últimas mensagens; pode haver conversa mais antiga.');
  const passadas = (reunioes || []).filter((r) => r?.scheduled_at);
  if (passadas.length) {
    linhas.push('Reuniões com o especialista: ' + passadas.map((r) => `${dataBr(r.scheduled_at)} (${STATUS_REUNIAO[r.status] || r.status})`).join('; ') + '.' +
      ' Se ele já teve reunião realizada, ele já conversou com o especialista: não ofereça reunião como se fosse a primeira vez; se faltou ou cancelou, ofereça remarcar.');
  }
  if (criadoEm && agora - new Date(criadoEm).getTime() > 30 * 24 * 3600_000) linhas.push(`Ele é nosso contato desde ${new Date(criadoEm).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`);
  return linhas.join('\n');
}

/** Chegou mensagem nova do cliente depois de `desde` (ISO)? */
async function clienteEscreveuDepois(leadId, desde) {
  if (!desde) return false;
  const r = await rest(
    `qs_wa_messages?select=id&lead_id=eq.${q(leadId)}&direction=eq.in&deleted_at=is.null&sent_at=gt.${q(desde)}&limit=1`,
  ).catch(() => []);
  return !!r?.length;
}

async function registrarTurno(linha) {
  await rest('ia_atend_turnos', { method: 'POST', prefer: 'return=minimal', body: linha })
    .catch((e) => console.warn('[ia-vivo] turno não registrado:', e?.message));
}

/**
 * Devolve { respondeu, motivo } — motivo diz por que ficou calada (vai pro log).
 */
export async function responderAoVivo({ leadId, sdrId, phoneId, wamid, esperaMs = ESPERA_MS }) {
  if (esperaMs) await dormir(esperaMs);

  // 1–3: chaves e horário
  const config = await lerConfig();
  if (!config.ligada) return { respondeu: false, motivo: 'desligada' };
  const perfil = await lerPerfil(sdrId);
  if (!perfil?.ligado_no_numero) return { respondeu: false, motivo: 'sdr-desligado' };
  if (!dentroDoHorario(config.horario)) return { respondeu: false, motivo: 'fora-do-horario' };

  // 4: pediu pra parar
  if (await pediuParaParar(leadId)) return { respondeu: false, motivo: 'optout' };

  // 7: a última mensagem do cliente ainda é a que disparou?
  const msgs = ((await rest(
    `qs_wa_messages?select=direction,content,transcricao,attachments,sender_name,sent_at,source_id&lead_id=eq.${q(leadId)}&deleted_at=is.null&order=sent_at.desc&limit=40`,
  )) || []).reverse();
  const ultima = msgs[msgs.length - 1];
  if (!ultima || ultima.direction !== 'in') return { respondeu: false, motivo: 'ja-respondida' };
  const ultimaIn = [...msgs].reverse().find((m) => m.direction === 'in');
  if (wamid && ultimaIn?.source_id && ultimaIn.source_id !== wamid && ultimaIn.source_id !== `WAID:${wamid}`) {
    return { respondeu: false, motivo: 'chegou-outra-depois' };
  }

  // 5–6: quem está com a conversa
  let conversa = (await rest(`ia_atend_conversas?select=*&lead_id=eq.${q(leadId)}&limit=1`))?.[0] || null;
  if (conversa?.estado === 'humano') return { respondeu: false, motivo: 'assumida' };
  if (!conversa) {
    const desde = Date.now() - SDR_RECENTE_MS;
    const sdrFalou = msgs.some((m) => m.direction === 'out' && !String(m.sender_name || '').endsWith(SUFIXO_IA) && new Date(m.sent_at).getTime() > desde);
    if (sdrFalou) return { respondeu: false, motivo: 'sdr-falou-recente' };
    const reuniao = await rest(
      `qs_meetings?select=id&lead_id=eq.${q(leadId)}&status=in.(agendada,confirmada)&scheduled_at=gte.${q(new Date().toISOString())}&limit=1`,
    ).catch(() => []);
    if (reuniao?.length) return { respondeu: false, motivo: 'tem-reuniao' };
    const criada = await rest('ia_atend_conversas', {
      method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation',
      body: { lead_id: leadId, estado: 'ia', sdr_id: sdrId, motivo: 'IA entrou na conversa' },
    }).catch(() => []);
    conversa = criada?.[0] || null;
  }

  const trava = await trancar(leadId, sdrId);
  if (!trava) return { respondeu: false, motivo: 'outra-resposta-em-andamento' };

  const t0 = Date.now();
  let enviados = 0;
  try {
    const [lead, sdr, licoes, fichaRow] = await Promise.all([
      rest(`qs_leads?select=*&id=eq.${q(leadId)}&limit=1`).then((r) => r?.[0] || null),
      lerSdr(sdrId),
      licoesAprovadas(sdrId),
      rest(`ia_atend_ficha_lead?select=ficha&lead_id=eq.${q(leadId)}&limit=1`).then((r) => r?.[0] || null).catch(() => null),
    ]);
    if (!lead?.phone) { await soltar(leadId); return { respondeu: false, motivo: 'sem-telefone' }; }

    const historico = historicoDoWhatsApp(msgs);
    if (!historico.length || historico[historico.length - 1].papel !== 'cliente') { await soltar(leadId); return { respondeu: false, motivo: 'sem-texto' }; }

    // 02/12: cliente só encerrando ("obrigado", "ok", emoji) e nada pendente do
    // nosso lado → não responde (nem gasta o modelo). Só o visto azul.
    if (clienteEncerrando(historico)) {
      if (wamid) await marcarComoLida({ wamid, phoneId }).catch(() => null);
      await registrarTurno({ lead_id: leadId, sdr_id: sdrId, cliente: historico[historico.length - 1].texto.slice(0, 2000), baloes: [], enviados: 0, avisos: ['Ficou em silêncio: o cliente só estava encerrando a conversa.'], ms: Date.now() - t0, estado: 'silencio' });
      await soltar(leadId);
      return { respondeu: false, motivo: 'cliente-encerrando' };
    }

    // Visto azul + "digitando…" enquanto ela pensa (some sozinho em até 25 s).
    if (wamid) await mostrarDigitando({ wamid, phoneId }).catch(() => null);

    const ctx = { modo: 'real', lead, ficha: fichaRow?.ficha || {}, estado: 'aberta', desfecho: null, opcoes: trava.opcoes || [] };
    const nomeLead = lead.first_name || lead.full_name || '';
    const reunioes = await rest(
      `qs_meetings?select=status,scheduled_at&lead_id=eq.${q(leadId)}&order=scheduled_at.desc&limit=5`,
    ).catch(() => []);
    const r = await rodarAgente({
      config, sdr, perfil, licoes, historico, ctx,
      situacao: situacaoDaConversa(msgs).tipo,
      cenario: contextoDoLead({ nomeLead, nomeSdr: nomeDoSdr(sdr?.name), msgs, reunioes, criadoEm: lead.created_at }),
    });

    // Bem na hora de mandar: alguém assumiu enquanto ela pensava?
    const agora = (await rest(`ia_atend_conversas?select=estado&lead_id=eq.${q(leadId)}&limit=1`))?.[0];
    if (agora?.estado !== 'ia') {
      await registrarTurno({ lead_id: leadId, sdr_id: sdrId, cliente: historico[historico.length - 1].texto.slice(0, 2000), baloes: r.baloes, enviados: 0, avisos: [...r.avisos, 'SDR assumiu enquanto a IA pensava: nada foi enviado.'], uso: r.uso, ms: r.ms, estado: 'assumida' });
      await soltar(leadId);
      return { respondeu: false, motivo: 'assumida-no-meio' };
    }

    // O modelo decidiu ficar calado (cliente encerrando de um jeito que a regra não pegou).
    if (r.silencio) {
      await registrarTurno({ lead_id: leadId, sdr_id: sdrId, cliente: historico[historico.length - 1].texto.slice(0, 2000), baloes: [], enviados: 0, avisos: r.avisos, uso: r.uso, ms: Date.now() - t0, estado: 'silencio' });
      await soltar(leadId);
      return { respondeu: false, motivo: 'silencio' };
    }

    const assina = await signatureEnabled().catch(() => true);
    const nomeAssinatura = assina ? await signatureName(sdr).catch(() => nomeDoSdr(sdr?.name)) : '';
    const para = String(toE164BR(lead.phone) || '').replace(/\D/g, '');
    const remetente = remetenteIa(sdr?.name);
    // 02/12: ritmo de gente. Antes do 1º balão, o tempo de digitar (menos o que
    // ela já passou pensando); entre um balão e outro, o tempo de digitar o
    // próximo, com "digitando…" na tela. Se o cliente escrever no meio, para:
    // a mensagem nova dispara outra resposta, que já vê o que foi enviado.
    await dormir(pausaAntesDoPrimeiro(r.baloes[0], Date.now() - t0));
    for (const [i, balao] of r.baloes.entries()) {
      if (i > 0) {
        if (wamid) await mostrarDigitando({ wamid, phoneId }).catch(() => null);
        await dormir(pausaEntreBaloes(balao));
        if (await clienteEscreveuDepois(leadId, ultimaIn?.sent_at)) {
          r.avisos.push(`O cliente escreveu enquanto ela digitava: ${r.baloes.length - i} balão(ões) não foram enviados.`);
          break;
        }
      }
      const texto = i === 0 && nomeAssinatura ? assinarTexto(balao, nomeAssinatura) : balao;
      const env = await enviarTexto({ para, texto, phoneId });
      if (env?.erro) { r.avisos.push(`A Meta recusou o balão ${i + 1}: ${env.detalhe || env.erro}`); break; }
      enviados++;
      await registrarSaida({ leadId, wamid: env.wamid, texto, remetente, phoneId });
    }

    // Ficha SPIN/BANT que ela preencheu
    if (Object.keys(ctx.ficha || {}).length) {
      await rest('ia_atend_ficha_lead', {
        method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
        body: { lead_id: leadId, ficha: ctx.ficha, atualizada_em: new Date().toISOString() },
      }).catch((e) => console.warn('[ia-vivo] ficha:', e?.message));
    }

    const saiu = ['agendou', 'transferiu', 'encerrada'].includes(ctx.estado);
    const MOTIVO = { agendou: 'IA agendou a reunião', transferiu: 'IA passou pro SDR', encerrada: 'IA encerrou a conversa' };
    await soltar(leadId, {
      msgs_ia: (trava.msgs_ia || 0) + enviados,
      ultima_ia_em: enviados ? new Date().toISOString() : (trava.ultima_ia_em || null),
      opcoes: ctx.opcoes || [],
      ...(ctx.desfecho ? { desfecho: { ...ctx.desfecho, ...(ctx.reuniao ? { reuniao: ctx.reuniao } : {}), em: new Date().toISOString() } } : {}),
      ...(saiu ? { estado: 'humano', motivo: MOTIVO[ctx.estado], assumida_em: new Date().toISOString() } : {}),
    });
    await registrarTurno({
      lead_id: leadId, sdr_id: sdrId, cliente: historico[historico.length - 1].texto.slice(0, 2000),
      baloes: r.baloes, enviados,
      chamadas: r.chamadas.map((c) => ({ nome: c.nome, args: c.args, resultado: JSON.stringify(c.resultado).slice(0, 800) })),
      avisos: r.avisos, uso: r.uso, ms: Date.now() - t0, estado: ctx.estado,
    });
    return { respondeu: enviados > 0, enviados, estado: ctx.estado };
  } catch (e) {
    const erro = String(e?.message || e).slice(0, 500);
    console.error('[ia-vivo] falhou', leadId, erro);
    await registrarTurno({ lead_id: leadId, sdr_id: sdrId, enviados, erro, ms: Date.now() - t0 });
    await soltar(leadId);
    return { respondeu: enviados > 0, motivo: 'erro', erro };
  }
}

/** Eco do celular (o SDR respondeu pelo app): se a IA estava na conversa, ele assume. */
export async function sdrRespondeuPeloCelular(leadId) {
  if (!leadId) return;
  await rest(`ia_atend_conversas?lead_id=eq.${q(leadId)}&estado=eq.ia`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { estado: 'humano', motivo: 'respondeu pelo celular', assumida_em: new Date().toISOString(), atualizada_em: new Date().toISOString() },
  }).catch(() => {});
}
