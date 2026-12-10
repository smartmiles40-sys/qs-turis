// api/_aberturaLead.js
// -----------------------------------------------------------------------------
// ABERTURA DO LEAD NOVO EM 1 MINUTO (Bruno, 10/12/2026).
//
// "Quando o lead chegar vamos ter 2 condições:
//   • se ele mandar mensagem em até 1 minuto, não mandamos template e a IA já
//     faz o primeiro atendimento;
//   • se não mandar, enviamos uma mensagem padrão pra forçar ele a responder e
//     começarmos o atendimento com a IA."
//
// Como funciona:
//   1. Vercel Cron chama /api/ia-atendimento?abertura=1 todo minuto.
//   2. `rodarAberturas` pega os leads que nasceram do formulário (source
//      'integracao') nos últimos 20 min, cujo dono é SDR com modelo escolhido.
//      Quem ainda não fez 1 minuto, ela espera dentro da própria rodada (até
//      ~50 s), então o envio sai perto de 1 minuto, não de 2.
//   3. Para cada um: o cliente já escreveu (neste card ou em outro com o mesmo
//      telefone)? → não manda nada (a IA responde pelo caminho normal). Alguém
//      do time já falou com ele? → não manda. Senão → manda o modelo escolhido
//      pelo número do SDR dono e grava a bolha "Automático (primeiro contato)".
//   4. Quando ele responder, a IA atende — inclusive no expediente: lead novo
//      (até 24 h) com quem nenhum SDR falou ainda fura o horário da IA
//      (`primeiroAtendimentoDaIa`, usado em _iaAtendVivo.js).
//
// Nunca lança: falha vira linha 'falhou' + tarefa pro SDR chamar o cliente.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { enviarTemplate } from './_meta.js';
import { resolverModeloMeta, registrarSaida } from './_waSaida.js';
import { pediuParaParar } from './_waOptout.js';
import { normalizarCelular } from './_primeiroContato.js';

const q = encodeURIComponent;
export const CHAVE = 'abertura_lead';
export const REMETENTE = 'Automático (primeiro contato)';
const JANELA_MIN = 20;          // lead mais velho que isso não é mais "chegando"
const ESPERA_MAX_NA_RODADA = 50_000;
const TETO_PADRAO = 150;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

export const CONFIG_PADRAO = { ativo: false, espera_s: 60, teto_dia: TETO_PADRAO, modelos: {} };

export async function lerConfigAbertura() {
  const r = await rest(`qs_settings?select=value&key=eq.${CHAVE}&limit=1`).catch(() => null);
  const v = r?.[0]?.value || {};
  return { ...CONFIG_PADRAO, ...v, modelos: v.modelos && typeof v.modelos === 'object' ? v.modelos : {} };
}

let cacheCfg = { em: 0, v: null };
async function configEmCache() {
  if (cacheCfg.v && Date.now() - cacheCfg.em < 60_000) return cacheCfg.v;
  cacheCfg = { em: Date.now(), v: await lerConfigAbertura() };
  return cacheCfg.v;
}

/** Mensagem de alguém do time (não IA, não automática). */
export const ehDoTime = (m) => m?.direction === 'out'
  && !String(m.sender_name || '').endsWith(' - IA')
  && !/^autom[áa]tico/i.test(String(m.sender_name || ''));

/**
 * A regra, sem banco (testada em tests/abertura-lead.test.ts).
 * @returns {{acao:'esperar'|'nada'|'enviar', estado?:string, motivo?:string, esperaMs?:number}}
 */
export function decidirAbertura({ lead, cfg, numero, msgs = [], agora = Date.now() }) {
  if (!cfg?.ativo) return { acao: 'nada', estado: 'pulado', motivo: 'desligado' };
  const espera = Math.max(10, Number(cfg.espera_s) || 60) * 1000;
  const idade = agora - new Date(lead.created_at).getTime();
  if (msgs.some((m) => m.direction === 'in')) return { acao: 'nada', estado: 'cliente_escreveu', motivo: 'o cliente escreveu primeiro: a IA atende' };
  if (msgs.some(ehDoTime)) return { acao: 'nada', estado: 'pulado', motivo: 'alguém do time já falou com o cliente' };
  if (msgs.some((m) => m.direction === 'out')) return { acao: 'nada', estado: 'pulado', motivo: 'o cliente já recebeu mensagem automática' };
  if (idade < espera) return { acao: 'esperar', esperaMs: espera - idade };
  const modelo = cfg.modelos?.[lead.owner_id];
  if (!modelo?.nome) return { acao: 'nada', estado: 'pulado', motivo: 'o SDR não tem modelo escolhido' };
  if (!numero) return { acao: 'nada', estado: 'falhou', motivo: 'o SDR não tem número conectado na Meta' };
  return { acao: 'enviar' };
}

/** Troca {{primeiro_nome}}, {{sdr}}, {{expedicao}} pelos dados do lead. */
export function preencherParams(params, { lead, nomeSdr }) {
  const nome = String(lead?.full_name || lead?.first_name || '').trim();
  const primeiro = (String(lead?.first_name || '').trim() || nome.split(/\s+/)[0] || '').trim();
  const apelidos = {
    primeiro_nome: primeiro, nome: nome || primeiro, sdr: nomeSdr || '',
    expedicao: String(lead?.segment || '').replace(/\s*-\s*(tr[aá]fego|org[aâ]nico|live)\s*$/i, '').trim(),
  };
  const out = {};
  for (const [k, v] of Object.entries(params || {})) {
    const ref = String(v ?? '').match(/^\s*\{\{\s*([a-z_]+)\s*\}\}\s*$/i);
    out[k] = ref ? String(apelidos[ref[1].toLowerCase()] ?? '').trim() : String(v ?? '');
  }
  return out;
}

/** Mensagens do lead E de outro card com o mesmo celular (cliente que escreveu antes do card nascer). */
async function mensagensDoCliente(lead) {
  const ids = new Set([lead.id]);
  const fim = String(lead.phone || '').replace(/\D/g, '').slice(-8);
  if (fim.length === 8) {
    const gemeos = await rest(`qs_leads?select=id&phone=like.*${fim}&limit=5`).catch(() => []);
    for (const g of gemeos || []) ids.add(g.id);
  }
  const desde = new Date(new Date(lead.created_at).getTime() - 30 * 60_000).toISOString();
  return (await rest(
    `qs_wa_messages?select=direction,sender_name,sent_at&lead_id=in.(${[...ids].join(',')})&deleted_at=is.null&sent_at=gte.${q(desde)}&limit=50`,
  ).catch(() => null)) ?? null;
}

async function fechar(leadId, patch) {
  await rest(`qs_lead_abertura?lead_id=eq.${q(leadId)}`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { ...patch, motivo: patch.motivo ? String(patch.motivo).slice(0, 500) : null, atualizado_em: new Date().toISOString() },
  }).catch((e) => console.warn('[abertura] não fechei a linha:', e?.message));
}

async function tarefaProSdr(lead, motivo) {
  if (!lead.owner_id) return;
  await rest('qs_tasks', {
    method: 'POST', prefer: 'return=minimal',
    body: {
      lead_id: lead.id, owner_id: lead.owner_id, channel_type: 'whatsapp', priority: 'alta',
      scheduled_at: new Date().toISOString(), status: 'pendente', is_extra: true,
      notes: `A mensagem automática de primeiro contato não saiu (${String(motivo).slice(0, 200)}). Chame o cliente no WhatsApp.`,
      tags: ['abertura_lead', 'responder'],
    },
  }).catch((e) => console.warn('[abertura] tarefa não criada:', e?.message));
}

async function enviadosHoje() {
  const emSP = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
  const meiaNoite = new Date(emSP); meiaNoite.setHours(0, 0, 0, 0);
  const desde = new Date(Date.now() - (emSP - meiaNoite)).toISOString();
  const r = await rest(`qs_lead_abertura?select=lead_id&estado=eq.enviado&criado_em=gte.${q(desde)}&limit=2000`).catch(() => null);
  return Array.isArray(r) ? r.length : Number.MAX_SAFE_INTEGER;
}

/** Um lead: espera o minuto, confere e manda (ou não). Nunca lança. */
async function processar(lead, cfg, numerosPorSdr, nomes) {
  try {
    // Espera o minuto (se faltar mais que o fôlego da rodada, a próxima pega).
    let msgs = await mensagensDoCliente(lead);
    if (msgs == null) return { lead: lead.id, r: 'nao-li-mensagens' };
    let d = decidirAbertura({ lead, cfg, numero: numerosPorSdr[lead.owner_id], msgs });
    if (d.acao === 'esperar') {
      if (d.esperaMs > ESPERA_MAX_NA_RODADA) return { lead: lead.id, r: 'proxima-rodada' };
      await dormir(d.esperaMs + 500);
      msgs = await mensagensDoCliente(lead);
      if (msgs == null) return { lead: lead.id, r: 'nao-li-mensagens' };
      d = decidirAbertura({ lead, cfg, numero: numerosPorSdr[lead.owner_id], msgs });
      if (d.acao === 'esperar') return { lead: lead.id, r: 'proxima-rodada' };
    }

    // Reserva: o mesmo lead nunca passa duas vezes (lead_id é a chave).
    const res = await rest('qs_lead_abertura', {
      method: 'POST', prefer: 'return=representation,resolution=ignore-duplicates',
      body: { lead_id: lead.id, sdr_id: lead.owner_id, phone_number_id: numerosPorSdr[lead.owner_id] || null, lead_criado_em: lead.created_at },
    }).catch(() => null);
    if (!res?.length) return { lead: lead.id, r: 'ja-processado' };

    if (d.acao === 'nada') {
      await fechar(lead.id, { estado: d.estado, motivo: d.motivo });
      if (d.estado === 'falhou') await tarefaProSdr(lead, d.motivo);
      return { lead: lead.id, r: d.estado };
    }

    const falhar = async (motivo) => {
      await fechar(lead.id, { estado: 'falhou', motivo });
      await tarefaProSdr(lead, motivo);
      return { lead: lead.id, r: 'falhou', motivo };
    };
    const fone = normalizarCelular(lead.phone);
    if (!fone) return falhar('telefone não é celular válido');
    if (await pediuParaParar(lead.id).catch(() => false)) { await fechar(lead.id, { estado: 'pulado', motivo: 'o cliente pediu pra não receber mensagens' }); return { lead: lead.id, r: 'optout' }; }
    const teto = Number(cfg.teto_dia ?? TETO_PADRAO);
    if (teto > 0 && (await enviadosHoje()) >= teto) return falhar(`teto do dia (${teto}) atingido`);

    const phoneId = numerosPorSdr[lead.owner_id];
    const escolhido = cfg.modelos[lead.owner_id];
    const m = await resolverModeloMeta({
      nome: escolhido.nome, idioma: escolhido.idioma,
      params: preencherParams(escolhido.params, { lead, nomeSdr: nomes[lead.owner_id] }),
    }, phoneId);
    if (m.error) {
      const humano = {
        'modelo-nao-encontrado': `o modelo "${escolhido.nome}" não está aprovado no número do SDR`,
        'modelo-variavel-vazia': `faltou preencher a variável {{${m.variavel}}} (o lead não tem esse dado)`,
        'modelo-precisa-de-midia': 'o modelo tem foto/vídeo no topo; escolha um só de texto',
      }[m.error] || m.error;
      return falhar(humano);
    }
    const r = await enviarTemplate({ para: fone, nome: m.nome, idioma: m.idioma, params: m.params, phoneId });
    if (r.erro) return falhar(`a Meta recusou: ${r.detalhe || r.erro}`);
    await registrarSaida({ leadId: lead.id, wamid: r.wamid, texto: m.texto, remetente: REMETENTE, phoneId });
    await fechar(lead.id, { estado: 'enviado', motivo: null, modelo: m.nome, wamid: r.wamid || null });
    return { lead: lead.id, r: 'enviado' };
  } catch (e) {
    console.error('[abertura] erro', lead?.id, e?.message);
    return { lead: lead?.id, r: 'erro', erro: String(e?.message || e).slice(0, 200) };
  }
}

/** A rodada do cron (todo minuto). */
export async function rodarAberturas() {
  const cfg = await lerConfigAbertura();
  if (!cfg.ativo) return { ativo: false };
  const sdrs = Object.keys(cfg.modelos || {}).filter((k) => cfg.modelos[k]?.nome);
  if (!sdrs.length) return { ativo: true, sdrs: 0 };

  const desde = new Date(Date.now() - JANELA_MIN * 60_000).toISOString();
  const leads = (await rest(
    `qs_leads?select=id,owner_id,phone,full_name,first_name,segment,status,created_at` +
    `&source=eq.integracao&created_at=gte.${q(desde)}&owner_id=in.(${sdrs.join(',')})&order=created_at.asc&limit=60`,
  ).catch(() => [])) || [];
  if (!leads.length) return { ativo: true, leads: 0 };

  const feitos = new Set(((await rest(
    `qs_lead_abertura?select=lead_id&lead_id=in.(${leads.map((l) => l.id).join(',')})`,
  ).catch(() => null)) || []).map((x) => x.lead_id));
  const pendentes = leads.filter((l) => !feitos.has(l.id) && l.status !== 'ganho' && l.status !== 'perdido');
  if (!pendentes.length) return { ativo: true, leads: 0 };

  const nums = (await rest(`qs_wa_numeros_meta?select=user_id,phone_number_id,rotulo&status=eq.conectado&user_id=in.(${sdrs.join(',')})`).catch(() => [])) || [];
  const numerosPorSdr = Object.fromEntries(nums.map((n) => [n.user_id, n.phone_number_id]));
  const users = (await rest(`qs_users?select=id,name&id=in.(${sdrs.join(',')})`).catch(() => [])) || [];
  const nomes = Object.fromEntries(users.map((u) => {
    const rot = nums.find((n) => n.user_id === u.id)?.rotulo;
    return [u.id, rot && !/oficial/i.test(rot) ? String(rot).trim() : String(u.name || '').trim().split(/\s+/)[0]];
  }));

  const resultados = await Promise.all(pendentes.map((l) => processar(l, cfg, numerosPorSdr, nomes)));
  return { ativo: true, leads: pendentes.length, resultados };
}

/**
 * A IA pode furar o horário dela? Sim no PRIMEIRO atendimento: abertura
 * ligada, lead nascido há menos de 24 h e nenhum SDR falou com ele ainda.
 */
export async function primeiroAtendimentoDaIa(leadId) {
  try {
    const cfg = await configEmCache();
    if (!cfg.ativo) return false;
    const lead = (await rest(`qs_leads?select=created_at&id=eq.${q(leadId)}&limit=1`))?.[0];
    if (!lead?.created_at || Date.now() - new Date(lead.created_at).getTime() > 24 * 3600_000) return false;
    const outs = await rest(`qs_wa_messages?select=direction,sender_name&lead_id=eq.${q(leadId)}&direction=eq.out&deleted_at=is.null&limit=50`);
    return !(outs || []).some(ehDoTime);
  } catch {
    return false;
  }
}

/** Para a tela: as últimas aberturas com o nome do lead. */
export async function ultimasAberturas(limite = 30) {
  return (await rest(
    `qs_lead_abertura?select=lead_id,sdr_id,estado,motivo,modelo,criado_em,lead:qs_leads(full_name,first_name)&order=criado_em.desc&limit=${limite}`,
  ).catch(() => [])) || [];
}
