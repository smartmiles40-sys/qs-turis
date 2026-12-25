// api/rel-email-reservas.js
// -----------------------------------------------------------------------------
// ALTERAÇÕES DE VOO PELO E-MAIL reservas@ (0433, 30/11/2026).
//
// Bruno: "reservas@agenciasetuforeuvou.com é onde recebemos todas as alterações
// de voos — quero uma IA dentro do QS notificando qualquer alteração no voo de
// qualquer pessoa, sem ter que ficar acessando o e-mail".
//
//   GET  (Vercel Cron, Bearer CRON_SECRET, a cada 5 min) → lê a caixa e processa
//   POST { acao: 'verificar' }                → o mesmo, pelo botão da tela
//   POST { acao: 'vincular', email_id, viagem_id } → e-mail sem viagem achada:
//        o time diz qual é a viagem e a IA casa os voos com os trechos dela
//   POST { acao: 'reler', email_id }          → processa de novo (descarta as pendentes dele)
//
// Como funciona:
//   1. IMAP (imap.gmail.com, senha de app) com a caixa em SÓ LEITURA — nada é
//      marcado como lido, movido ou apagado no Gmail. Guarda onde parou (UID).
//      1ª vez: só os e-mails dos últimos 3 dias.
//   2. Filtro barato: e-mail sem cara de voo não vai pra IA.
//   3. A IA lê (JSON de esquema fixo): é alteração? qual tipo, localizador(es),
//      passageiros, e cada voo ANTES → DEPOIS.
//   4. O SERVIDOR acha a viagem (a IA não decide): pelo LOCALIZADOR nos trechos;
//      sem ele, pelo nome do passageiro + voo no mesmo dia. Grupo com o mesmo
//      localizador = várias viagens → uma alteração pra cada.
//   5. Pra cada voo, acha o trecho (mesmo nº no mesmo dia, ou mesma rota ±1 dia)
//      e monta os `campos` que o "Aplicar" grava. Se o trecho já está igual,
//      não vira alteração (alguém já corrigiu).
//   6. Sino pra quem é do Relacionamento (rel_alteracoes_avisar).
//
// Envs: RESERVAS_IMAP_USER, RESERVAS_IMAP_SENHA (senha de app de 16 letras),
// RESERVAS_IMAP_HOST (padrão imap.gmail.com), RESERVAS_IMAP_PASTA (padrão INBOX),
// OPENAI_API_KEY (já existe). NUNCA loga a senha.
// -----------------------------------------------------------------------------

import { ImapFlow } from 'imapflow';
import { caixaEmail } from './_caixaEmail.js';
import { simpleParser } from 'mailparser';
import { rest } from './_supabaseAdmin.js';
import { quemChama } from './_relWa.js';
import { comSentry } from './_sentry.js';
import { comPulso } from './_rotinaPulso.js';

const ORCAMENTO_MS = 50_000;          // maxDuration 60s
const MAX_NOVOS_POR_RODADA = 25;      // e-mails baixados por vez
const MAX_IA_POR_RODADA = 6;          // e-mails lidos pela IA por vez
const MAX_TENTATIVAS = 3;
const MAX_CORPO = 30_000;
const PRIMEIRA_VEZ_DIAS = 3;

const limpo = (v) => String(v || '').trim();
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const nomeNorm = (s) => semAcento(s).toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();
const alnum = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const PARTICULAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'MR', 'MRS', 'MS', 'MISS', 'MSTR', 'CHD', 'INF']);
function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

// ── Regras puras (testadas em tests/viagens/emailReservas.test.ts) ───────────

/** Tem cara de e-mail de voo? (o resto nem vai pra IA) */
const CARA_DE_VOO = /\b(voo|v[ôo]os|flight|itiner|hor[áa]rio|schedule|cancel|altera|change|localizador|pnr|record locator|reserva|booking|embarque|e-?ticket|bilhete|conex|reacomoda|remarca|rebook|aeroporto|airport|departure|partida)/i;
export function temCaraDeVoo(assunto, texto) {
  return CARA_DE_VOO.test(`${assunto || ''}\n${String(texto || '').slice(0, 8000)}`);
}

/** "LA 8084", "LA8084", "la 08084" → "LA8084" (zeros à esquerda do número não contam) */
export function numeroVoo(s) {
  // código da cia: 2-3 letras (LA, AZU) ou letra+dígito (G3, 2Z)
  const m = alnum(s).match(/^([A-Z]{2,3}|[A-Z]\d|\d[A-Z])(\d{1,5})([A-Z]?)$/);
  if (!m) return alnum(s);
  return `${m[1]}${String(Number(m[2]))}${m[3]}`;
}

/** Passagem vem SOBRENOME/NOME MR: a mesma pessoa? (1º nome + algum sobrenome) */
export function mesmaPessoa(a, b) {
  const tok = (s) => nomeNorm(String(s || '').replace('/', ' ')).split(' ').filter((t) => t.length > 1 && !PARTICULAS.has(t));
  const ta = tok(a), tb = tok(b);
  if (!ta.length || !tb.length) return false;
  const comuns = ta.filter((t) => tb.includes(t)).length;
  return comuns >= Math.min(2, Math.min(ta.length, tb.length));
}

/** data/hora local + fuso → ISO. Sem fuso usa o reserva (ex.: o do trecho atual no mesmo aeroporto). */
export function comFuso(local, fuso, fusoReserva) {
  const m = String(local || '').match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) return null;
  const ok = (f) => (/^[+-]\d{2}:\d{2}$/.test(String(f || '')) ? f : null);
  const f = ok(fuso) || ok(fusoReserva) || '-03:00';
  return { iso: `${m[1]}T${m[2] || '12'}:${m[3] || '00'}:00${f}`, fuso: f };
}

/** Dia LOCAL (YYYY-MM-DD) de um instante, no fuso dado. */
export function diaLocal(iso, fuso) {
  if (!iso) return null;
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(String(fuso || '-03:00'));
  const min = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -180;
  return new Date(new Date(iso).getTime() + min * 60_000).toISOString().slice(0, 10);
}
const difDias = (a, b) => Math.abs((new Date(`${a}T12:00:00Z`) - new Date(`${b}T12:00:00Z`)) / 864e5);
const ehVoo = (t) => t.tipo === 'voo_internacional' || t.tipo === 'voo_interno';

/**
 * Acha, entre os voos da viagem, o trecho de que o segmento fala.
 * Ordem: mesmo nº de voo no mesmo dia (±1) do ANTES → mesma rota ±1 dia do ANTES →
 * (sem ANTES) mesmo nº ±3 dias do DEPOIS → mesma rota ±3 dias do DEPOIS.
 */
export function acharTrecho(seg, trechos) {
  const voos = trechos.filter((t) => ehVoo(t) && t.status_manual !== 'cancelado');
  const ref = seg.antes || seg.depois;
  if (!ref) return null;
  const dia = String(ref.partida_local || '').slice(0, 10);
  const janela = seg.antes ? 1 : 3;
  const perto = (t) => !dia || difDias(diaLocal(t.partida_em, t.partida_fuso), dia) <= janela;
  const num = ref.numero ? numeroVoo(ref.numero) : null;
  const rota = (t) => ref.origem_codigo && ref.destino_codigo
    && alnum(t.origem_codigo) === alnum(ref.origem_codigo) && alnum(t.destino_codigo) === alnum(ref.destino_codigo);
  const porDistancia = (a, b) => difDias(diaLocal(a.partida_em, a.partida_fuso), dia || '2000-01-01') - difDias(diaLocal(b.partida_em, b.partida_fuso), dia || '2000-01-01');
  const porNum = num ? voos.filter((t) => t.numero && numeroVoo(t.numero) === num && perto(t)).sort(porDistancia) : [];
  if (porNum.length) return porNum[0];
  const porRota = voos.filter((t) => rota(t) && perto(t)).sort(porDistancia);
  return porRota[0] || null;
}

/** O que o "Aplicar" grava no trecho (só o que mudou). null = nada muda. */
export function camposDaMudanca(depois, trecho) {
  if (!depois) return null;
  const mesmoAeroportoP = trecho && depois.origem_codigo && alnum(depois.origem_codigo) === alnum(trecho.origem_codigo);
  const mesmoAeroportoC = trecho && depois.destino_codigo && alnum(depois.destino_codigo) === alnum(trecho.destino_codigo);
  const p = comFuso(depois.partida_local, depois.partida_fuso, mesmoAeroportoP ? trecho.partida_fuso : null);
  if (!p) return null;
  const c = comFuso(depois.chegada_local, depois.chegada_fuso, mesmoAeroportoC ? trecho.chegada_fuso : null);
  const novo = {
    partida_em: p.iso, partida_fuso: p.fuso,
    ...(c ? { chegada_em: c.iso, chegada_fuso: c.fuso } : {}),
    ...(depois.numero ? { numero: String(depois.numero).toUpperCase().replace(/\s+/g, ' ').trim() } : {}),
    ...(depois.companhia ? { companhia: depois.companhia } : {}),
    ...(depois.origem_codigo ? { origem_codigo: alnum(depois.origem_codigo) } : {}),
    ...(depois.destino_codigo ? { destino_codigo: alnum(depois.destino_codigo) } : {}),
  };
  if (!trecho) return novo;
  const mesmoInstante = (a, b) => a && b && Math.abs(new Date(a) - new Date(b)) < 60_000;
  const saida = {};
  for (const [k, v] of Object.entries(novo)) {
    const atual = trecho[k];
    if (k === 'partida_em' || k === 'chegada_em') { if (!mesmoInstante(v, atual)) saida[k] = v; }
    else if (k === 'numero') { if (!atual || numeroVoo(atual) !== numeroVoo(v)) saida[k] = v; }
    else if (k === 'companhia') { if (!atual) saida[k] = v; }   // nome da cia varia ("LATAM" × "LA"): só preenche vazio
    else if (alnum(atual) !== alnum(v)) saida[k] = v;
  }
  // fuso só importa junto com a hora
  if (!saida.partida_em) delete saida.partida_fuso; else saida.partida_fuso = novo.partida_fuso;
  if (!saida.chegada_em) delete saida.chegada_fuso; else if (novo.chegada_fuso) saida.chegada_fuso = novo.chegada_fuso;
  return Object.keys(saida).length ? saida : null;
}

const RETRATO = ['partida_em', 'chegada_em', 'partida_fuso', 'chegada_fuso', 'origem', 'destino', 'origem_codigo', 'destino_codigo', 'companhia', 'numero', 'localizador', 'tipo'];
const retrato = (t) => Object.fromEntries(RETRATO.map((k) => [k, t[k] ?? null]));

/**
 * Monta as alterações de UMA viagem a partir da leitura da IA.
 * Devolve [{ trecho_id, tipo, antes, campos, resumo }].
 */
export function alteracoesDaViagem(lido, trechos, localizadorPadrao) {
  const saida = [];
  const usados = new Set();
  for (const seg of lido.segmentos || []) {
    if (seg.situacao === 'mantido') continue;
    const t = acharTrecho(seg, trechos.filter((x) => !usados.has(x.id)));
    const rotulo = (s) => [s?.numero, s?.origem_codigo && s?.destino_codigo ? `${s.origem_codigo}→${s.destino_codigo}` : null].filter(Boolean).join(' ');
    if (seg.situacao === 'cancelado' && !seg.depois) {
      if (!t || t.status_manual === 'cancelado') continue;
      usados.add(t.id);
      saida.push({ trecho_id: t.id, tipo: 'cancelamento', antes: retrato(t), campos: null, resumo: `Voo ${rotulo(seg.antes) || t.numero || ''} cancelado`.trim() });
      continue;
    }
    if (!seg.depois) continue;
    if (t) {
      usados.add(t.id);
      const campos = camposDaMudanca(seg.depois, t);
      if (!campos) continue;   // o trecho já está assim
      const tipo = campos.numero || campos.origem_codigo || campos.destino_codigo ? 'troca_voo' : 'horario';
      saida.push({ trecho_id: t.id, tipo, antes: retrato(t), campos, resumo: null });
    } else {
      // voo que não existe na viagem: novo (troca de voo, conexão nova)
      const campos = camposDaMudanca(seg.depois, null);
      if (!campos) continue;
      const loc = (lido.localizadores || [])[0] || localizadorPadrao || null;
      saida.push({
        trecho_id: null, tipo: 'novo_voo', antes: null,
        campos: { ...campos, ...(seg.depois.origem ? { origem: seg.depois.origem } : {}), ...(seg.depois.destino ? { destino: seg.depois.destino } : {}), ...(loc ? { localizador: alnum(loc) } : {}),
                  tipo: seg.depois.internacional === false ? 'voo_interno' : 'voo_internacional' },
        resumo: null,
      });
    }
  }
  return saida;
}

// ── IA ──────────────────────────────────────────────────────────────────────

const VOO = {
  type: ['object', 'null'], additionalProperties: false,
  required: ['numero', 'companhia', 'origem', 'origem_codigo', 'destino', 'destino_codigo', 'partida_local', 'partida_fuso', 'chegada_local', 'chegada_fuso', 'internacional'],
  properties: {
    numero: { type: ['string', 'null'], description: 'nº do voo com o código da cia, ex.: LA 8084' },
    companhia: { type: ['string', 'null'] },
    origem: { type: ['string', 'null'], description: 'cidade' },
    origem_codigo: { type: ['string', 'null'], description: 'IATA do aeroporto, 3 letras' },
    destino: { type: ['string', 'null'] },
    destino_codigo: { type: ['string', 'null'] },
    partida_local: { type: ['string', 'null'], description: 'YYYY-MM-DDTHH:MM no horário LOCAL do aeroporto' },
    partida_fuso: { type: ['string', 'null'], description: 'fuso do aeroporto na data, ex.: -03:00, +09:00; null se não souber' },
    chegada_local: { type: ['string', 'null'] },
    chegada_fuso: { type: ['string', 'null'] },
    internacional: { type: ['boolean', 'null'], description: 'origem e destino em países diferentes' },
  },
};
const ESQUEMA = {
  type: 'object', additionalProperties: false,
  required: ['eh_alteracao_voo', 'tipo', 'motivo_se_nao', 'companhia', 'localizadores', 'passageiros', 'resumo', 'segmentos'],
  properties: {
    eh_alteracao_voo: { type: 'boolean' },
    tipo: { type: 'string', enum: ['horario', 'cancelamento', 'troca_voo', 'outro', 'nao_e_alteracao'] },
    motivo_se_nao: { type: ['string', 'null'] },
    companhia: { type: ['string', 'null'] },
    localizadores: { type: 'array', items: { type: 'string' }, description: 'códigos de reserva (PNR) de 5-8 caracteres' },
    passageiros: { type: 'array', items: { type: 'string' } },
    resumo: { type: 'string', description: 'pt-BR, 1 frase pro time, ex.: "LATAM adiantou o voo LA 8084 GRU→MXP de 14/12 de 23:55 para 21:40"' },
    segmentos: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['situacao', 'antes', 'depois'],
        properties: {
          situacao: { type: 'string', enum: ['alterado', 'cancelado', 'novo', 'mantido'] },
          antes: VOO,
          depois: VOO,
        },
      },
    },
  },
};

const INSTRUCOES = `Você lê e-mails da caixa de reservas de uma agência de viagens brasileira (companhias aéreas, consolidadoras, GDS).
Diga se o e-mail AVISA UMA MUDANÇA num voo já reservado: mudança de horário, voo cancelado, troca do número do voo, reacomodação, nova conexão, mudança de aeroporto.
NÃO é alteração: confirmação de compra/emissão nova, check-in disponível, cartão de embarque, fatura, propaganda, newsletter, pesquisa, e-mail interno sem voo.
Para cada voo citado, preencha "antes" (como era) e "depois" (como ficou). Voo cancelado sem substituto: depois = null. Voo novo: antes = null. Voo citado e que não mudou: situacao "mantido".
Datas: YYYY-MM-DDTHH:MM no horário LOCAL do aeroporto. Se o e-mail não traz o ano (ex.: "12DEC"), use o ano mais provável a partir da data em que o e-mail chegou (voo é sempre no futuro).
Fuso: o do aeroporto na data do voo (ex.: GRU -03:00); null se não tiver certeza.
Nunca invente voo, horário ou localizador que não esteja no e-mail.`;

async function lerComIa(email, prazo) {
  const chave = limpo(process.env.OPENAI_API_KEY);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(5_000, Math.min(35_000, prazo - Date.now() - 3_000)));
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        temperature: 0,
        response_format: { type: 'json_schema', json_schema: { name: 'alteracao_voo', strict: true, schema: ESQUEMA } },
        messages: [
          { role: 'system', content: INSTRUCOES },
          { role: 'user', content: `Chegou em: ${email.recebido_em || '?'}\nDe: ${email.de || '?'}\nAssunto: ${email.assunto || ''}\n\n${String(email.corpo_texto || '').slice(0, 14_000)}` },
        ],
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j?.error?.message || `OpenAI HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    const lido = safeParse(j?.choices?.[0]?.message?.content);
    if (!lido) throw new Error('A IA devolveu um JSON inválido.');
    return lido;
  } finally {
    clearTimeout(timer);
  }
}

// ── Banco ───────────────────────────────────────────────────────────────────

async function estado() {
  return (await rest('rel_email_reservas_estado?id=eq.1&select=*'))?.[0] || {};
}
async function gravarEstado(patch) {
  await rest('rel_email_reservas_estado?id=eq.1', { method: 'PATCH', body: patch, prefer: 'return=minimal' });
}

/** Viagens candidatas pelo localizador (ativas, não mescladas). */
async function viagensPorLocalizador(locs) {
  const limpos = [...new Set((locs || []).map(alnum).filter((l) => l.length >= 5 && l.length <= 8))];
  if (!limpos.length) return [];
  const filtro = limpos.map((l) => `localizador.ilike.*${l}*`).join(',');
  const ts = await rest(`rel_viagem_trechos?select=viagem_id,localizador&or=(${filtro})&limit=500`);
  const ids = [...new Set((ts || []).filter((t) => limpos.some((l) => alnum(t.localizador).includes(l))).map((t) => t.viagem_id))];
  return ativas(ids);
}

/** Sem localizador: voo no mesmo dia (±1) com passageiro de mesmo nome. */
async function viagensPorPassageiro(lido) {
  const nomes = (lido.passageiros || []).filter(Boolean);
  const dias = (lido.segmentos || []).flatMap((s) => [s.antes?.partida_local, s.depois?.partida_local]).filter(Boolean).map((d) => String(d).slice(0, 10));
  if (!nomes.length || !dias.length) return [];
  const ini = [...dias].sort()[0], fim = [...dias].sort().at(-1);
  const de = new Date(`${ini}T00:00:00Z`); de.setUTCDate(de.getUTCDate() - 2);
  const ate = new Date(`${fim}T00:00:00Z`); ate.setUTCDate(ate.getUTCDate() + 2);
  const ts = await rest(`rel_viagem_trechos?select=viagem_id,passageiros&tipo=in.(voo_internacional,voo_interno)&partida_em=gte.${de.toISOString()}&partida_em=lte.${ate.toISOString()}&limit=2000`);
  const ids = [...new Set((ts || []).map((t) => t.viagem_id))];
  if (!ids.length) return [];
  const vs = await ativas(ids);
  const porNoTrecho = new Set((ts || []).filter((t) => (t.passageiros || []).some((p) => nomes.some((n) => mesmaPessoa(p, n)))).map((t) => t.viagem_id));
  return vs.filter((v) => porNoTrecho.has(v.id) || nomes.some((n) => mesmaPessoa(v.cliente_nome, n)));
}

async function ativas(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const l = ids.slice(i, i + 100);
    // mesclada_em_id mora na tabela; o nome do cliente, na view
    const base = (await rest(`rel_viagens?select=id&id=in.(${l.join(',')})&status=eq.ativa&mesclada_em_id=is.null`)) || [];
    if (!base.length) continue;
    const vs = await rest(`rel_viagens_v?select=id,titulo,cliente_nome,data_embarque,data_retorno&id=in.(${base.map((v) => v.id).join(',')})`);
    out.push(...(vs || []));
  }
  return out;
}

async function trechosDa(viagemId) {
  return (await rest(`rel_viagem_trechos?select=*&viagem_id=eq.${viagemId}&order=partida_em`)) || [];
}

/** Grava as alterações de uma viagem. Devolve quantas. */
async function gravarAlteracoes(email, lido, viagemId) {
  const trechos = await trechosDa(viagemId);
  const alts = alteracoesDaViagem(lido, trechos);
  if (!alts.length) return 0;
  const linhas = alts.map((a) => ({
    email_id: email.id, viagem_id: viagemId, trecho_id: a.trecho_id, tipo: a.tipo,
    resumo: a.resumo || lido.resumo || null, antes: a.antes, campos: a.campos,
  }));
  await rest('rel_alteracoes_voo', { method: 'POST', body: linhas, prefer: 'return=minimal' });
  return linhas.length;
}

/** Processa UM e-mail já guardado. */
async function processar(email, prazo) {
  const patchEmail = (p) => rest(`rel_email_reservas?id=eq.${email.id}`, { method: 'PATCH', body: { processado_em: new Date().toISOString(), ...p }, prefer: 'return=minimal' });

  if (!temCaraDeVoo(email.assunto, email.corpo_texto)) {
    await patchEmail({ status: 'ignorado', motivo: 'sem cara de e-mail de voo' });
    return 'ignorado';
  }
  let lido;
  try {
    lido = await lerComIa(email, prazo);
  } catch (e) {
    if (e?.status === 401 || e?.status === 429) throw e;   // para a rodada
    const tent = (email.tentativas || 0) + 1;
    await patchEmail({ tentativas: tent, status: tent >= MAX_TENTATIVAS ? 'erro' : 'novo', motivo: String(e?.message || 'falhou').slice(0, 300) });
    return 'erro';
  }
  if (!lido.eh_alteracao_voo || lido.tipo === 'nao_e_alteracao') {
    await patchEmail({ status: 'ignorado', motivo: lido.motivo_se_nao || 'não é alteração de voo', ia_leitura: lido });
    return 'ignorado';
  }

  let viagens = await viagensPorLocalizador(lido.localizadores);
  if (!viagens.length) viagens = await viagensPorPassageiro(lido);
  let n = 0;
  for (const v of viagens) n += await gravarAlteracoes(email, lido, v.id);

  // Achou a viagem mas os voos já estão iguais = alguém já corrigiu: ignora.
  const status = n ? 'alteracao' : viagens.length ? 'ignorado' : 'nao_identificado';
  await patchEmail({ status, ia_leitura: lido, motivo: status === 'ignorado' ? 'os voos da viagem já estão assim' : null });
  if (status !== 'ignorado') await rest('rpc/rel_alteracoes_avisar', { method: 'POST', body: { p_email: email.id } }).catch((e) => console.warn('[reservas] aviso falhou:', String(e?.message || '').slice(0, 120)));
  return status;
}

// ── IMAP ────────────────────────────────────────────────────────────────────

function textoDoEmail(p) {
  const t = limpo(p.text) || limpo(String(p.html || '').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '));
  return t.slice(0, MAX_CORPO);
}

/** Baixa os e-mails novos e guarda (status 'novo'). Devolve quantos guardou. */
async function baixarNovos(prazo) {
  const user = limpo(process.env.RESERVAS_IMAP_USER);
  const pass = limpo(process.env.RESERVAS_IMAP_SENHA).replace(/\s+/g, '');   // a senha de app vem "abcd efgh ijkl mnop"
  if (!user || !pass) {
    const err = new Error('Falta configurar RESERVAS_IMAP_USER e RESERVAS_IMAP_SENHA na Vercel.');
    err.config = true;
    throw err;
  }
  const est = await estado();
  const client = new ImapFlow({
    host: limpo(process.env.RESERVAS_IMAP_HOST) || 'imap.gmail.com', port: 993, secure: true,
    auth: { user, pass }, logger: false, socketTimeout: 25_000, connectionTimeout: 12_000,
  });
  let guardados = 0;
  await client.connect();
  try {
    const lock = await client.getMailboxLock(limpo(process.env.RESERVAS_IMAP_PASTA) || 'INBOX', { readOnly: true });
    try {
      const validade = String(client.mailbox.uidValidity);
      const continua = est.uidvalidity === validade && Number(est.ultimo_uid) > 0;
      let uids = continua
        ? await client.search({ uid: `${Number(est.ultimo_uid) + 1}:*` }, { uid: true })
        : await client.search({ since: new Date(Date.now() - PRIMEIRA_VEZ_DIAS * 864e5) }, { uid: true });
      uids = (uids || []).filter((u) => !continua || u > Number(est.ultimo_uid)).sort((a, b) => a - b).slice(0, MAX_NOVOS_POR_RODADA);
      let ultimo = continua ? Number(est.ultimo_uid) : 0;
      if (uids.length) {
        // um por vez (fetchOne): dá pra parar no meio sem deixar comando aberto no IMAP
        for (const uid of uids) {
          if (Date.now() > prazo - 25_000) break;
          const msg = await client.fetchOne(String(uid), { uid: true, source: true, internalDate: true }, { uid: true });
          let linha;
          try {
            if (!msg?.source) throw new Error('veio vazio');
            const p = await simpleParser(msg.source, { skipImageLinks: true, skipTextToHtml: true });
            linha = {
              message_id: limpo(p.messageId) || `uid:${validade}:${uid}`, imap_uid: uid,
              de: limpo(p.from?.text).slice(0, 300) || null, assunto: limpo(p.subject).slice(0, 500) || null,
              recebido_em: (p.date || msg.internalDate || new Date()).toISOString(), corpo_texto: textoDoEmail(p),
            };
          } catch (e) {
            // e-mail que não abre não pode travar a fila: guarda como erro e segue
            linha = { message_id: `uid:${validade}:${uid}`, imap_uid: uid, recebido_em: new Date().toISOString(), status: 'erro', motivo: `não deu pra abrir: ${String(e?.message || '').slice(0, 150)}` };
          }
          await rest('rel_email_reservas?on_conflict=message_id', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: [linha] });
          guardados++;
          ultimo = Math.max(ultimo, uid);
        }
      } else if (!continua) {
        // caixa sem nada nos últimos dias: começa do fim
        ultimo = Math.max(0, Number(client.mailbox.uidNext || 1) - 1);
      }
      await gravarEstado({ uidvalidity: validade, ultimo_uid: ultimo || est.ultimo_uid || null, ultima_leitura: new Date().toISOString(), ultimo_erro: null });
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
  return guardados;
}

async function rodada() {
  const prazo = Date.now() + ORCAMENTO_MS;
  const saida = { baixados: 0, processados: {} };
  try {
    saida.baixados = await baixarNovos(prazo);
  } catch (e) {
    const msg = e?.config ? e.message
      : /auth|credential|invalid|LOGIN/i.test(String(e?.responseText || e?.message || '')) ? 'O Gmail recusou o login (senha de app errada/revogada, ou IMAP desligado na conta).'
      : String(e?.message || 'falhou').slice(0, 200);
    await gravarEstado({ ultimo_erro: msg, ultimo_erro_em: new Date().toISOString() }).catch(() => {});
    saida.erroImap = msg;
    if (e?.config) return saida;
  }
  if (!limpo(process.env.OPENAI_API_KEY)) { saida.pulado = 'Falta OPENAI_API_KEY'; return saida; }
  const fila = (await rest(`rel_email_reservas?select=*&status=eq.novo&tentativas=lt.${MAX_TENTATIVAS}&order=recebido_em.asc&limit=${MAX_IA_POR_RODADA}`)) || [];
  for (const email of fila) {
    if (prazo - Date.now() < 15_000) break;
    try {
      const s = await processar(email, prazo);
      saida.processados[s] = (saida.processados[s] || 0) + 1;
    } catch (e) {
      saida.parouIa = String(e?.message || '').slice(0, 160);
      break;
    }
  }
  return saida;
}

// ── Rota ────────────────────────────────────────────────────────────────────

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // Caixa de e-mail do QS (18/12): mora aqui por causa do teto de funções da Vercel.
  if (String(req.query?.caixa ?? '') === '1') return caixaEmail(req, res);

  if (req.method === 'GET') {
    const segredo = limpo(process.env.CRON_SECRET);
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || veio !== segredo) return res.status(401).json({ error: 'Não autorizado' });
    try {
      const r = await rodada();
      console.log(`[reservas] ${JSON.stringify(r)}`);
      return res.status(200).json(r);
    } catch (e) {
      console.error('[reservas] falhou:', String(e?.message || '').slice(0, 200));
      return res.status(500).json({ error: e?.message || 'Falhou' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Use POST' });
  }
  const u = await quemChama(req);
  if (!u) return res.status(401).json({ error: 'Sem acesso ao Relacionamento.' });
  const body = typeof req.body === 'string' ? (safeParse(req.body) || {}) : (req.body || {});
  const uuid = (s) => /^[0-9a-f-]{36}$/i.test(String(s || ''));

  try {
    if (body.acao === 'verificar') return res.status(200).json(await rodada());

    if (body.acao === 'vincular' || body.acao === 'reler') {
      if (!uuid(body.email_id)) return res.status(400).json({ error: 'E-mail inválido.' });
      const email = (await rest(`rel_email_reservas?select=*&id=eq.${body.email_id}`))?.[0];
      if (!email) return res.status(404).json({ error: 'E-mail não encontrado.' });
      await rest(`rel_alteracoes_voo?email_id=eq.${email.id}&status=eq.pendente`, { method: 'DELETE', prefer: 'return=minimal' });

      if (body.acao === 'reler') {
        await rest(`rel_email_reservas?id=eq.${email.id}`, { method: 'PATCH', body: { status: 'novo', tentativas: 0, motivo: null }, prefer: 'return=minimal' });
        const s = await processar({ ...email, tentativas: 0 }, Date.now() + ORCAMENTO_MS);
        return res.status(200).json({ status: s });
      }

      if (!uuid(body.viagem_id)) return res.status(400).json({ error: 'Escolha a viagem.' });
      const lido = email.ia_leitura || (limpo(process.env.OPENAI_API_KEY) ? await lerComIa(email, Date.now() + 40_000) : null);
      if (!lido) return res.status(503).json({ error: 'A IA ainda não leu esse e-mail.' });
      const n = await gravarAlteracoes(email, lido, body.viagem_id);
      await rest(`rel_email_reservas?id=eq.${email.id}`, {
        method: 'PATCH', prefer: 'return=minimal',
        body: n ? { status: 'alteracao', ia_leitura: lido } : { ia_leitura: lido },
      });
      if (!n) return res.status(200).json({ alteracoes: 0, aviso: 'Os voos dessa viagem já estão como o e-mail diz (ou o e-mail não cita voo que dê pra achar nela).' });
      return res.status(200).json({ alteracoes: n });
    }

    return res.status(400).json({ error: 'Ação desconhecida.' });
  } catch (e) {
    return res.status(e?.status === 429 ? 429 : 500).json({
      error: e?.status === 429 ? 'A OpenAI pediu pra esperar (limite ou crédito). Tente em alguns minutos.' : (e?.message || 'Falhou.'),
    });
  }
}

export const _regras = { temCaraDeVoo, numeroVoo, mesmaPessoa, comFuso, diaLocal, acharTrecho, camposDaMudanca, alteracoesDaViagem };

export default comSentry(comPulso((req) => (req.query?.caixa ? 'email-caixas' : 'email-reservas'), handler));
