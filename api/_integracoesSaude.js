// api/_integracoesSaude.js
// -----------------------------------------------------------------------------
// VIGIA DAS INTEGRAÇÕES (29/12/2026, Everton: "se isso não funcionar, posso perder
// venda, como gerar pix, não confirmar a venda"). A Conta Simples recusou a chave
// em 24/12 e ninguém soube por 5 dias: Pix pago não era reconhecido.
//
// Roda dentro do /api/avisos (a cada 5 min, 24 h — integração cai de madrugada também).
//   1. Pergunta ao Financeiro (função saude-integracoes, cabeçalho x-qs-servidor) se
//      Conta Simples, Asaas, Mercado Pago, Santander (extrato e Pix) e o gerador de Pix respondem
//      e se as rotinas que leem os bancos estão rodando (01/01/2027). Volta SÓ
//      ok/falhou + horário (nada de saldo, valor ou nome).
//   2. Confere o WhatsApp da Meta (qs_settings 'wa_meta_pulso').
//   3. Guarda o quadro em qs_settings 'integracoes_saude' (o Mapa vivo lê e pinta de vermelho).
//   4. 2 falhas seguidas (~10 min) → aviso no sino do admin + gestão do setor; repete a
//      cada 2 h enquanto durar; avisa de novo quando voltar.
// Regras puras (avaliar/quemRecebe) testadas em tests/integracoes-saude.test.ts.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';

const MIN = 60_000;
const HORA = 60 * MIN;
export const CHAVE = 'integracoes_saude';
export const FALHAS_PARA_AVISAR = 2;
export const REPETIR_AVISO_MS = 2 * HORA;
const URL_SAUDE = 'https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/saude-integracoes';

/** O que cada integração faz pela venda (é o texto do aviso e do Mapa vivo). */
export const INTEGRACOES = {
  contasimples: { nome: 'Conta Simples', setor: 'financeiro', impacto: 'O extrato da Conta Simples não entra no Financeiro (e os Pix antigos, gerados por ela, não são reconhecidos).' },
  santander: { nome: 'Santander (extrato)', setor: 'financeiro', impacto: 'O extrato do Santander não entra no Financeiro: nada é conciliado e o saldo fica desatualizado.' },
  santander_pix: { nome: 'Santander Pix', setor: 'financeiro', impacto: 'O Pix da venda passa a sair pela Conta Simples (reserva) e o pagamento não é confirmado na hora pelo Santander.' },
  pix: { nome: 'Gerador de Pix', setor: 'financeiro', impacto: 'O time não consegue gerar Pix na venda.' },
  asaas: { nome: 'Asaas', setor: 'financeiro', impacto: 'Pagamento de link e boleto do Asaas não dá baixa no Contas a receber.' },
  mercadopago: { nome: 'Mercado Pago', setor: 'financeiro', impacto: 'Link pago não marca o Card nem lança o pagamento.' },
  financeiro: { nome: 'Servidor do Financeiro', setor: 'financeiro', impacto: 'Pix, links e Contas a receber fora do ar.' },
  whatsapp: { nome: 'WhatsApp (Meta)', setor: 'comercial', impacto: 'Mensagens de lead e cliente não chegam ao Agente Pro.' },
};

const iso = (ms) => new Date(ms).toISOString();
const ehObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Hora de Brasília (UTC-3 fixo). */
const horaBRT = (ms) => { const d = new Date(ms - 3 * HORA); return d.getUTCHours() + d.getUTCMinutes() / 60; };

/**
 * WhatsApp: sem mensagem válida da Meta há > 45 min entre 8h30 e 21h = falhou.
 * Fora desse horário o silêncio é normal: só conta se estiver chegando (ok) — senão "sem leitura".
 */
export function leituraWhatsApp(valor, agoraMs) {
  const em = valor?.ultimo_valido_em ?? valor?.ultimo_em ?? null;
  const t = em ? Date.parse(em) : NaN;
  const fresco = Number.isFinite(t) && agoraMs - t <= 45 * MIN;
  if (fresco) return { ok: true, ultimo_ok: em };
  const h = horaBRT(agoraMs);
  if (h >= 8.5 && h < 21) return { ok: false, erro: Number.isFinite(t) ? 'nenhuma mensagem da Meta há mais de 45 min' : 'sem sinal da Meta', ultimo_ok: em };
  return { ok: null, ultimo_ok: em };
}

/**
 * Estado novo + avisos a mandar (puro). `leituras`: { [id]: { ok: true|false|null, erro?, ultimo_ok? } }.
 * ok null = sem leitura agora (não muda nada). Item que não veio nas leituras fica como estava.
 */
export function avaliar(anterior, leituras, agoraMs) {
  const antes = ehObj(anterior?.itens) ? anterior.itens : {};
  const itens = { ...antes };
  const avisos = [];
  for (const [id, l] of Object.entries(leituras || {})) {
    const cat = INTEGRACOES[id];
    if (!cat || !l) continue;
    const a = ehObj(antes[id]) ? antes[id] : {};
    const base = { nome: cat.nome, setor: cat.setor, impacto: cat.impacto, ultimo_ok: l.ultimo_ok ?? a.ultimo_ok ?? null };
    if (l.ok === true) {
      if (a.alertado) avisos.push({ id, tipo: 'voltou', nivel: 'baixo', titulo: `${cat.nome} voltou a funcionar`, texto: `A integração com ${cat.nome} voltou às ${horaTexto(agoraMs)}. Ficou fora desde ${horaTexto(Date.parse(a.desde))}.` });
      itens[id] = { ...base, ok: true, erro: null, falhas: 0, desde: null, aviso_em: null, alertado: false, ultimo_ok: l.ultimo_ok ?? iso(agoraMs), visto_em: iso(agoraMs) };
      continue;
    }
    if (l.ok === false) {
      const falhas = (Number(a.falhas) || 0) + 1;
      const desde = a.desde ?? iso(agoraMs);
      const avisadoHa = a.aviso_em ? agoraMs - Date.parse(a.aviso_em) : Infinity;
      let aviso_em = a.aviso_em ?? null;
      let alertado = !!a.alertado;
      if (falhas >= FALHAS_PARA_AVISAR && avisadoHa >= REPETIR_AVISO_MS) {
        avisos.push({
          id, tipo: 'falhou', nivel: 'alto', titulo: `${cat.nome} parou`,
          texto: `${cat.impacto} Falhando desde ${horaTexto(Date.parse(desde))}${l.erro ? ` (${String(l.erro).slice(0, 120)})` : ''}. Veja o Mapa vivo na Gestão.`,
        });
        aviso_em = iso(agoraMs);
        alertado = true;
      }
      itens[id] = { ...base, ok: false, erro: l.erro ? String(l.erro).slice(0, 200) : null, falhas, desde, aviso_em, alertado, visto_em: iso(agoraMs) };
      continue;
    }
    itens[id] = { ...base, ...a, nome: cat.nome, setor: cat.setor, impacto: cat.impacto, ok: a.ok ?? null, visto_em: iso(agoraMs) };
  }
  return { estado: { em: iso(agoraMs), itens }, avisos };
}

function horaTexto(ms) {
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms - 3 * HORA);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)} ${p(d.getUTCHours())}h${p(d.getUTCMinutes())}`;
}

/** Quem recebe: todo admin + gestão/coordenação do setor da integração. */
export function quemRecebe(setor, pessoas) {
  return (pessoas || []).filter((p) => p?.role === 'admin'
    || (p?.role === 'gestor' && Array.isArray(p.setores) && p.setores.includes(setor))
    || (Array.isArray(p?.coordena) && p.coordena.includes(setor)));
}

/** Resposta do Financeiro → leituras. 404 = função ainda não instalada (sem leitura, sem alarme). */
export function leiturasDoFinanceiro(status, corpo) {
  if (status === 404) return { financeiro: { ok: null } };
  if (status === 0) return { financeiro: { ok: false, erro: 'sem resposta do Financeiro' } };
  if (status === 401 || status === 403) return { financeiro: { ok: false, erro: 'Financeiro recusou o Agente Pro (chave do servidor)' } };
  if (status >= 500 || !ehObj(corpo) || !ehObj(corpo.itens)) return { financeiro: { ok: false, erro: `Financeiro respondeu ${status}` } };
  const saida = { financeiro: { ok: true } };
  for (const id of ['contasimples', 'pix', 'asaas', 'mercadopago', 'santander', 'santander_pix']) {
    const x = corpo.itens[id];
    if (!ehObj(x)) continue;
    saida[id] = { ok: x.ok === true ? true : x.ok === false ? false : null, erro: x.erro ?? null, ultimo_ok: x.ultimo_ok ?? null };
  }
  return saida;
}

async function perguntarAoFinanceiro() {
  const segredo = String(process.env.FIN_PIX_QS_SECRET || '').trim();
  if (!segredo) return { financeiro: { ok: false, erro: 'falta FIN_PIX_QS_SECRET na Vercel' } };
  try {
    const r = await fetch(URL_SAUDE, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-qs-servidor': segredo },
      body: '{}', signal: AbortSignal.timeout(20_000),
    });
    const j = await r.json().catch(() => null);
    return leiturasDoFinanceiro(r.status, j);
  } catch {
    return leiturasDoFinanceiro(0, null);
  }
}

async function avisar(avisos, agoraMs) {
  if (!avisos.length) return 0;
  const pessoas = await rest('qs_users?select=id,role,setores,coordena&is_active=eq.true&or=(role.in.(admin,gestor),coordena.neq.{})').catch(() => []);
  let n = 0;
  for (const a of avisos) {
    const cat = INTEGRACOES[a.id];
    for (const p of quemRecebe(cat.setor, Array.isArray(pessoas) ? pessoas : [])) {
      try {
        await rest('rpc/qs_aviso_criar', {
          method: 'POST',
          body: {
            p_user: p.id, p_tipo: 'alerta', p_area: cat.setor,
            p_titulo: a.nivel === 'alto' ? `Alerta: ${a.titulo}` : a.titulo, p_texto: a.texto, p_link: '/gestao',
            p_origem: 'integracoes', p_origem_id: `${a.id}:${a.tipo}`, p_chave: `integracao:${a.id}:${a.tipo}:${iso(agoraMs).slice(0, 16)}`,
          },
        });
        n++;
      } catch (e) {
        console.warn(`[integracoes] aviso ${a.id} → ${p.id} falhou:`, String(e?.message || '').slice(0, 200));
      }
    }
  }
  return n;
}

/** Uma rodada do vigia (chamada pelo /api/avisos). Nunca lança. */
export async function vigiarIntegracoes() {
  const agora = Date.now();
  const [rowEstado, rowWa, doFin] = await Promise.all([
    rest(`qs_settings?select=value&key=eq.${CHAVE}&limit=1`).catch(() => null),
    rest('qs_settings?select=value&key=eq.wa_meta_pulso&limit=1').catch(() => null),
    perguntarAoFinanceiro(),
  ]);
  const leituras = { ...doFin };
  if (Array.isArray(rowWa)) leituras.whatsapp = leituraWhatsApp(rowWa[0]?.value, agora);
  const { estado, avisos } = avaliar(Array.isArray(rowEstado) ? rowEstado[0]?.value : null, leituras, agora);
  const enviados = await avisar(avisos, agora).catch(() => 0);
  await rest('qs_settings?on_conflict=key', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { key: CHAVE, value: estado, updated_at: iso(agora) },
  }).catch((e) => console.warn('[integracoes] gravar falhou:', String(e?.message || '').slice(0, 200)));
  const fora = Object.entries(estado.itens).filter(([, x]) => x.ok === false).map(([id]) => id);
  return { fora, avisos: avisos.map((a) => `${a.id}:${a.tipo}`), enviados };
}
