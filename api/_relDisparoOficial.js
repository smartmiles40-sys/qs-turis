// api/_relDisparoOficial.js
// -----------------------------------------------------------------------------
// DISPARO DO RELACIONAMENTO "IGUAL AO MANYCHAT" (0408, 19/11/2026).
//
// O motor OFICIAL do Marketing (0341, api/_mktDisparoOficial.js) adaptado ao
// número do Relacionamento — mesma fila (qs_disparo_campanhas/qs_disparo_envios,
// setor 'relacionamento'), mesmas regras puras de envio (api/_mktOficialRegras.js):
//
//   rodadaRel()          → cron /api/disparos?rel=1: manda o próximo lote no
//                          ritmo, no teto do dia e no limite do tier
//   sincronizarModelosRel() → GET /{waba}/message_templates do número do Rel
//   juntarModelosRel()   → os modelos da Meta entram na lista da tela
//   enviarTeste()        → manda UMA vez pra um número (botão "Mandar teste")
//   registrarClique()    → o link rastreado /l/<envio>/<variável>
//   acaoRelOficial()     → ações rel_* da rota (estado, sincronizar, KPIs,
//                          ritmo, teste, etiquetas, públicos salvos)
//
// TRAVAS (todas pro envio ser REAL): env REL_DISPARO_ENVIO=1 ·
// qs_settings.rel_disparo_simulacao=false · número do Rel conectado com token.
// Com simulação a fila anda e o funil aparece, mas nada sai (wamid "sim:…").
//
// A mensagem que sai vira bolha na conversa do Atendimento (origem 'automatica':
// não conta no prazo/SLA) — é ela que recebe os recibos ✓✓ e alimenta o funil
// (api/_disparo.js conciliar()). O "clicou no botão" é api/_relDisparoBotoes.js.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { credenciaisDaMeta, graph } from './_meta.js';
import { foneDestino, valoresDasVariaveis, preencher, enviarTemplate, naJanela } from './_disparo.js';
import { numeroDoRelacionamento, numeroConectado } from './_relWa.js';
import { gravarRel } from './_relEntrada.js';
import { saudeDoNumero } from './_mktDisparoOficial.js';
import { coordenaSetor } from './_coordena.js';
import {
  calcularFolga, pausaEntreEnvios, classificarErroMeta, modeloDaMeta, modeloParaTela,
  montarComponentes, pacoteDoEnvio, custoEstimado,
} from './_mktOficialRegras.js';
import {
  RITMO_REL, travasDoEnvioRel, paramsComLinks, lerClique, urlSegura, normalizarEtiqueta,
  listaDeEtiquetas, lerPlanilhaEtiquetas, telefoneDaPlanilha,
} from './_relDisparoRegras.js';

const TRAVA_MS = 5 * 60_000;
const BRT = 3 * 3600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
export const BASE_PUBLICA = () => String(process.env.QS_URL_PUBLICA || 'https://qs.setuforeuvouviagens.com.br').replace(/\/+$/, '');

const lerSetting = async (key) =>
  (await rest(`qs_settings?select=value&key=eq.${key}&limit=1`).catch(() => null))?.[0]?.value;

/** A trava da Vercel. Só "1" liga. */
export const envLigadoRel = () => String(process.env.REL_DISPARO_ENVIO || '').trim() === '1';

/** Interruptor, ritmo e preços do Rel. Leitura falhou = simulação. */
export async function lerConfigRel() {
  const [sim, ritmo, precos] = await Promise.all([
    lerSetting('rel_disparo_simulacao'), lerSetting('rel_disparo_ritmo'), lerSetting('mkt_disparo_precos'),
  ]);
  return {
    simulacao: sim !== false && sim !== 'false',
    envLigado: envLigadoRel(),
    ritmo: { ...RITMO_REL, ...(ritmo && typeof ritmo === 'object' ? ritmo : {}) },
    precos: precos && typeof precos === 'object' ? precos : { moeda: 'BRL' },
  };
}

/** { phone_number_id, numero, rotulo } do Rel, só se conectado com token guardado. */
export async function lerNumeroRel() {
  const n = await numeroDoRelacionamento();
  if (!numeroConectado(n)) return n ? { ...n, conectado: false } : null;
  return { phone_number_id: n.phone_number_id, numero: n.numero, rotulo: n.nome_verificado || 'Relacionamento', conectado: true };
}

/**
 * 0411 (23/11/2026): números que o disparo do Rel pode usar — o do Rel (padrão)
 * + os dos SDRs e do Marketing conectados com token. Pelos dos SDRs só sai
 * template (o disparo é só template; a resposta em texto do botão fica off).
 * [{ phone_number_id, numero, rotulo, tipo: 'relacionamento'|'sdr'|'marketing', conectado, waba_id }]
 */
export async function numerosDoDisparo() {
  const rel = await lerNumeroRel().catch(() => null);
  const linhas = (await rest('qs_wa_numeros_meta?select=phone_number_id,numero,rotulo,setor,status,segredo_id,waba_id&order=setor.asc,rotulo.asc').catch(() => [])) || [];
  const lista = [];
  if (rel?.phone_number_id) {
    const w = linhas.find((n) => String(n.phone_number_id) === String(rel.phone_number_id))?.waba_id || null;
    lista.push({ phone_number_id: String(rel.phone_number_id), numero: rel.numero || null, rotulo: `Relacionamento · ${rel.rotulo || 'número oficial'}`, tipo: 'relacionamento', conectado: Boolean(rel.conectado), waba_id: w });
  }
  for (const n of linhas) {
    const id = String(n.phone_number_id || '');
    if (!/^\d{6,30}$/.test(id) || id === String(rel?.phone_number_id || '')) continue;
    if (n.status !== 'conectado' || !n.segredo_id) continue;
    const tipo = n.setor === 'marketing' ? 'marketing' : n.setor === 'comercial' ? 'sdr' : null;
    if (!tipo) continue;
    lista.push({ phone_number_id: id, numero: n.numero || null, rotulo: `${tipo === 'sdr' ? 'SDR' : 'Marketing'} · ${n.rotulo || id.slice(-4)}`, tipo, conectado: true, waba_id: n.waba_id || null });
  }
  return lista;
}

/** O número de UMA campanha (phone_number_id null = o do Rel). null se não serve mais. */
export async function numeroDoDisparo(phoneId) {
  const lista = await numerosDoDisparo();
  if (!phoneId) return lista.find((n) => n.tipo === 'relacionamento') || null;
  return lista.find((n) => n.phone_number_id === String(phoneId)) || null;
}

async function patchEnvio(id, body, filtro = '') {
  try {
    await rest(`qs_disparo_envios?id=eq.${id}${filtro}`, { method: 'PATCH', prefer: 'return=minimal', body });
    return true;
  } catch {
    // 0408/0341 não aplicadas: tenta sem as colunas novas (perder o "enviado" faria mandar DE NOVO).
    const novas = ['erro_codigo', 'cobranca_categoria', 'cobravel', 'clicou_em', 'botao'];
    const basico = Object.fromEntries(Object.entries(body).filter(([k]) => !novas.includes(k)));
    if (Object.keys(basico).length === Object.keys(body).length) return false;
    return rest(`qs_disparo_envios?id=eq.${id}${filtro}`, { method: 'PATCH', prefer: 'return=minimal', body: basico }).then(() => true, () => false);
  }
}

async function pausarCampanha(id, motivo) {
  await rest(`qs_disparo_campanhas?id=eq.${id}&status=eq.enviando`, {
    method: 'PATCH', prefer: 'return=minimal', body: { status: 'pausada', pausada_em: new Date().toISOString(), ultimo_erro: String(motivo).slice(0, 300) },
  }).catch(() => null);
}

/** A pessoa desligou marketing no WhatsApp (131050): vale como "pediu pra parar". */
async function marcarOptoutCliente(clienteId) {
  if (!clienteId) return;
  await rest(`rel_clientes?id=eq.${clienteId}&optout_em=is.null`, {
    method: 'PATCH', prefer: 'return=minimal', body: { optout_em: new Date().toISOString() },
  }).catch(() => null);
}

// ── Modelos (WABA do Relacionamento) ────────────────────────────────────────

export async function sincronizarModelosRel(phoneId = null) {
  const numero = await numeroDoDisparo(phoneId);
  if (!numero?.phone_number_id) return { erro: phoneId ? 'Esse número não está conectado.' : 'O Relacionamento não tem número conectado.' };
  const cr = await credenciaisDaMeta(numero.phone_number_id).catch(() => null);
  if (!cr?.token) return { erro: `O QS não tem o token do número "${numero.rotulo}" (conecte pelo painel de WhatsApp).` };
  if (!cr.waba) return { erro: `Não achei a conta da Meta (WABA) do número "${numero.rotulo}".` };

  const inicio = new Date().toISOString();
  const base = `/${cr.waba}/message_templates?fields=id,name,language,status,category,parameter_format,components,rejected_reason&limit=100`;
  const itens = [];
  let depois = null;
  for (let pagina = 0; pagina < 20; pagina++) {
    const j = await graph(depois ? `${base}&after=${encodeURIComponent(depois)}` : base, { token: cr.token, timeoutMs: 20_000 });
    itens.push(...(j?.data || []));
    depois = j?.paging?.cursors?.after || null;
    if (!j?.paging?.next || !depois) break;
  }
  const linhas = itens.map((t) => ({ ...modeloDaMeta(t, cr.waba), sincronizado_em: inicio })).filter((m) => m.nome);
  for (let i = 0; i < linhas.length; i += 200) {
    await rest('rel_wa_modelos?on_conflict=waba_id,nome,idioma', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: linhas.slice(i, i + 200), timeoutMs: 20_000,
    });
  }
  await rest(`rel_wa_modelos?waba_id=eq.${encodeURIComponent(cr.waba)}&sincronizado_em=lt.${encodeURIComponent(inicio)}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => null);
  return { total: linhas.length, aprovados: linhas.filter((m) => m.status === 'APPROVED').length };
}

export async function lerModelosRel() {
  return (await rest('rel_wa_modelos?select=*&order=nome.asc').catch(() => [])) || [];
}

/** Modelo da Meta no formato da tela, marcado como do Relacionamento. */
export const modeloRelParaTela = (m) => ({ ...modeloParaTela(m), setor: 'relacionamento', waba: m.waba_id || null });

/** Lista da tela do Rel = os da WABA do Rel + os montados à mão do Rel sem par na Meta. */
export async function juntarModelosRel(modelosCfg) {
  const meta = (await lerModelosRel()).map(modeloRelParaTela);
  const k = (m) => `${m.waba || ''}|${m.nome}|${m.idioma || 'pt_BR'}`;
  const tem = new Set(meta.map(k));
  return [...meta, ...(modelosCfg || []).filter((m) => (!m.setor || m.setor === 'relacionamento') && !tem.has(k(m)))];
}

async function modeloDaCampanha(c, modo, waba = null) {
  const daWaba = waba ? `&waba_id=eq.${encodeURIComponent(waba)}` : '';
  const r = await rest(`rel_wa_modelos?select=*&nome=eq.${encodeURIComponent(c.modelo_nome)}&idioma=eq.${encodeURIComponent(c.modelo_idioma || 'pt_BR')}${daWaba}&limit=1`).catch(() => null);
  const meta = r?.[0] || null;
  if (meta) return meta.status === 'APPROVED' ? { modelo: meta } : { erro: `O modelo "${c.modelo_nome}" está ${meta.status || 'sem status'} na Meta — só APROVADO dispara.` };
  if (modo === 'real') return { erro: `O modelo "${c.modelo_nome}" não está aprovado na conta da Meta do número escolhido (clique em "Sincronizar modelos" desse número).` };
  // Simulação com modelo montado à mão: usa o corpo guardado na campanha.
  if (!c.modelo_corpo) return { erro: 'Modelo não encontrado.' };
  return { modelo: { nome: c.modelo_nome, idioma: c.modelo_idioma || 'pt_BR', categoria: 'MARKETING', corpo: c.modelo_corpo, formato_parametros: 'POSITIONAL', cabecalho_formato: null, botoes: [] } };
}

// ── Um envio ────────────────────────────────────────────────────────────────

async function destinoDaViagem(viagemId, cache) {
  if (!viagemId) return null;
  if (cache.has(viagemId)) return cache.get(viagemId);
  const v = (await rest(`rel_viagens?select=destino,titulo&id=eq.${viagemId}&limit=1`).catch(() => null))?.[0];
  const d = v?.destino || v?.titulo || null;
  cache.set(viagemId, d);
  return d;
}

/**
 * Monta e manda (ou simula) um modelo pra um destinatário. Não mexe na fila.
 * Devolve { wamid, simulado?, texto } ou { erro, codigo?, nivel? }.
 */
async function mandarModelo({ c, modelo, modo, cr, alvo, envioId }) {
  // Sem envio (o teste): o link vai direto, sem rastreio.
  const params = envioId
    ? paramsComLinks(c.params, BASE_PUBLICA(), envioId)
    : Object.fromEntries(Object.entries(c.params || {}).map(([k, x]) => [k, x?.fonte === 'link' ? { fonte: 'texto', valor: String(x.valor || '') } : x]));
  const ctx = { nomesSdr: new Map(), grupoLink: c.grupo_link || null };
  const valores = valoresDasVariaveis(params, alvo, ctx);
  const extra = c.envio_extra && typeof c.envio_extra === 'object' ? c.envio_extra : {};
  const topo = extra.topo ? valoresDasVariaveis({ t: extra.topo }, alvo, ctx).t : null;
  const botoes = Object.fromEntries(Object.entries(extra.botoes || {}).map(([i, cfg]) => [i, valoresDasVariaveis({ b: cfg }, alvo, ctx).b]));
  const comp = montarComponentes({ modelo, corpo: valores, topo, midia: extra.midia || null, botoes });
  if (comp.erro) return { erro: comp.erro, nivel: comp.nivel };
  const texto = preencher(modelo.corpo, valores).texto || '';

  if (modo === 'simulacao') {
    const r = await enviarTemplate({ phoneNumberId: cr?.phoneId || null, para: alvo.telefone, modelo: modelo.nome, idioma: modelo.idioma, params: valores, simulacao: true });
    return { ...r, texto };
  }
  try {
    const j = await graph(`/${cr.phoneId}/messages`, {
      method: 'POST', token: cr.token, timeoutMs: 20_000,
      body: pacoteDoEnvio({ para: alvo.telefone, modelo, components: comp.components, marca: envioId ? `rel:${envioId}` : 'rel:teste' }),
    });
    const wamid = j?.messages?.[0]?.id || null;
    return wamid ? { wamid, texto } : { erro: 'a Meta não devolveu o id da mensagem' };
  } catch (e) {
    return { erro: e?.message, codigo: e?.metaCode };
  }
}

/** A bolha na conversa do Atendimento (só envio real). */
async function bolhaNaConversa({ phoneId, telefone, wamid, texto, campanha }) {
  await gravarRel({
    phoneId, telefone, wamid, direcao: 'out', origem: 'automatica',
    texto: texto || `[modelo ${campanha?.modelo_nome || ''}]`, autorNome: `Disparo: ${String(campanha?.nome || '').slice(0, 60)}`, status: 'sent',
  }).catch((e) => console.warn('[rel-disparo] bolha não gravada:', e?.message));
}

/**
 * Confere de novo na hora e manda UM envio da fila. Devolve:
 *   { feito: true } | { acao: 'esperar', motivo } | { acao: 'parar', motivo }
 */
async function enviarUmRel({ envio, c, modelo, modo, cr, cache, ehRel = true }) {
  const pular = (motivo) => patchEnvio(envio.id, { status: 'pulado', motivo }).then(() => ({ feito: true }));
  const devolver = (r) => patchEnvio(envio.id, { pego_em: null }).then(() => r);
  try {
    const tel = foneDestino(envio.telefone);
    if (!tel) return pular('telefone inválido');
    if (envio.cliente_id) {
      const ro = await rest('rpc/rel_cliente_optout', { method: 'POST', body: { p_cliente: envio.cliente_id } });
      if (ro === true) return pular('pediu para não receber');
    }
    const alvo = { nome: envio.nome, sdr_id: null, destino: await destinoDaViagem(envio.viagem_id, cache), telefone: tel };
    const r = await mandarModelo({ c, modelo, modo, cr, alvo, envioId: envio.id });

    if (r.nivel === 'campanha') return devolver({ acao: 'parar', motivo: r.erro });
    if (r.nivel === 'destinatario') return pular(r.erro);
    if (!r.wamid) {
      const k = classificarErroMeta(r.codigo, r.erro);
      if (k.acao === 'esperar' || k.acao === 'parar') return devolver({ acao: k.acao, motivo: k.motivo });
      if (k.acao === 'optout') {
        await marcarOptoutCliente(envio.cliente_id);
        await patchEnvio(envio.id, { status: 'pulado', motivo: k.motivo, erro_codigo: k.codigo });
        return { feito: true };
      }
      await patchEnvio(envio.id, { status: 'erro', motivo: k.motivo.slice(0, 300), erro_codigo: k.codigo, tentativas: (envio.tentativas || 0) + 1 });
      return { feito: true };
    }

    await patchEnvio(envio.id, {
      status: 'enviado', wamid: r.wamid, simulado: Boolean(r.simulado), enviado_em: new Date().toISOString(),
      tentativas: (envio.tentativas || 0) + 1, motivo: r.simulado ? 'simulação' : null,
      cobranca_categoria: String(modelo.categoria || 'MARKETING').toLowerCase(),
    });
    // A conversa do Atendimento do Rel só existe pro número do Rel; pelo número do
    // SDR o celular dele já mostra a mensagem (coexistência).
    if (!r.simulado && ehRel) await bolhaNaConversa({ phoneId: cr.phoneId, telefone: tel, wamid: r.wamid, texto: r.texto, campanha: c });
    return { feito: true };
  } catch (e) {
    await patchEnvio(envio.id, { status: 'erro', motivo: String(e?.message || 'erro').slice(0, 300), tentativas: (envio.tentativas || 0) + 1 });
    return { feito: true };
  }
}

// ── A rodada ────────────────────────────────────────────────────────────────

export const inicioDoDiaBRT = (agora) => {
  const w = new Date(agora.getTime() - BRT); w.setUTCHours(0, 0, 0, 0);
  return new Date(w.getTime() + BRT);
};

export async function contar(phone, desde, simulado) {
  if (!phone) return 0;
  const n = await rest('rpc/mkt_disparo_contar', { method: 'POST', body: { p_phone: phone, p_desde: desde.toISOString(), p_simulado: simulado } }).catch(() => null);
  return typeof n === 'number' ? n : Infinity;
}

/** Decide o modo (real/simulação) e as credenciais. { modo, cr, numero, tier } ou { parado }. */
export async function prepararModo(cfg, numero0 = undefined) {
  const numero = numero0 === undefined ? await lerNumeroRel() : numero0;
  if (cfg.simulacao) return { modo: 'simulacao', cr: numero?.phone_number_id ? { phoneId: numero.phone_number_id } : null, numero, tier: cfg.ritmo.tier_padrao };
  const cr = numero?.phone_number_id ? await credenciaisDaMeta(numero.phone_number_id).catch(() => null) : null;
  const t = travasDoEnvioRel({ envLigado: cfg.envLigado, simulacao: cfg.simulacao, numero, temToken: Boolean(cr?.token) });
  if (!t.real) return { parado: `envio real travado: ${t.motivos.join('; ')}` };
  const saude = await saudeDoNumero(numero.phone_number_id, cr);
  if (String(saude?.qualidade || '').toUpperCase() === 'RED') return { parado: `a qualidade do número "${numero.rotulo || 'Relacionamento'}" está VERMELHA na Meta — nada sai até melhorar` };
  return { modo: 'real', cr: { ...cr, phoneId: cr.phoneId || numero.phone_number_id }, numero, tier: saude?.tier || cfg.ritmo.tier_padrao };
}

/** A rodada do Rel (cron /api/disparos?rel=1). Nunca lança. */
export async function rodadaRel({ limiteMs = 45_000, agora = new Date() } = {}) {
  const inicio = Date.now();
  const cfg = await lerConfigRel();
  if (!naJanela(cfg.ritmo, agora)) return { parado: 'fora da janela de envio do Relacionamento' };
  const campanhas = (await rest('qs_disparo_campanhas?select=*&setor=eq.relacionamento&status=eq.enviando&order=iniciada_em.asc').catch(() => [])) || [];
  if (!campanhas.length) return { ok: true, campanhas: [] };

  // 0411: cada número tem o próprio teto, tier e credencial → uma rodada por número.
  const lista = await numerosDoDisparo();
  const relPh = lista.find((n) => n.tipo === 'relacionamento')?.phone_number_id || '';
  const grupos = new Map();
  for (const c of campanhas) {
    const ph = String(c.phone_number_id || relPh);
    grupos.set(ph, [...(grupos.get(ph) || []), c]);
  }
  const porNumero = [];
  for (const [ph, cs] of grupos) {
    if (Date.now() - inicio > limiteMs) break;
    const numero = lista.find((n) => n.phone_number_id === ph) || null;
    if (!numero) {
      for (const c of cs) await pausarCampanha(c.id, 'o número escolhido pra este disparo não está mais conectado');
      porNumero.push({ numero: ph.slice(-4), parado: 'número desconectado' });
      continue;
    }
    porNumero.push({ numero: numero.rotulo, ...(await rodadaDoNumero({ cfg, numero, campanhas: cs, inicio, limiteMs, agora })) });
  }
  // Um número só (o caso de sempre): mesmo formato de antes ({ ok, modo, … } ou { parado }).
  if (porNumero.length === 1) return porNumero[0].parado ? { parado: porNumero[0].parado, numero: porNumero[0].numero } : porNumero[0];
  return { ok: true, numeros: porNumero };
}

async function rodadaDoNumero({ cfg, numero: numeroEscolhido, campanhas, inicio, limiteMs, agora }) {
  const m0 = await prepararModo(cfg, numeroEscolhido);
  if (m0.parado) return { parado: m0.parado };
  const { modo, cr, numero, tier } = m0;
  const ehRel = numeroEscolhido.tipo === 'relacionamento';
  const waba = numeroEscolhido.waba_id || cr?.waba || null;
  const ph = numero?.phone_number_id || null;
  const sim = modo === 'simulacao';
  const [n24, nHoje] = await Promise.all([contar(ph, new Date(agora.getTime() - 86_400_000), sim), contar(ph, inicioDoDiaBRT(agora), sim)]);
  let folga = calcularFolga({
    tier, margem: cfg.ritmo.margem_tier, porDia: cfg.ritmo.por_dia, enviados24h: n24, enviadosHoje: nHoje,
    porSegundo: cfg.ritmo.por_segundo, segundos: limiteMs / 1000,
  });
  const pausa = pausaEntreEnvios(cfg.ritmo.por_segundo);
  const velho = new Date(Date.now() - TRAVA_MS).toISOString();
  const cache = new Map();
  const resumo = [];
  let parouNumero = null;

  for (const c of campanhas) {
    if (folga <= 0 || parouNumero || Date.now() - inicio > limiteMs) break;
    const m = await modeloDaCampanha(c, modo, waba);
    if (m.erro) { await pausarCampanha(c.id, m.erro); resumo.push({ campanha: c.nome, pausada: m.erro }); continue; }

    const cands = (await rest(
      `qs_disparo_envios?select=id,pego_em&campanha_id=eq.${c.id}&status=eq.pendente` +
      `&or=(pego_em.is.null,pego_em.lt.${encodeURIComponent(velho)})&order=criado_em.asc&limit=${Math.min(folga, 500)}`
    ).catch(() => [])) || [];
    let feitos = 0;
    let pausou = null;
    for (const cand of cands) {
      if (folga <= 0 || Date.now() - inicio > limiteMs) break;
      const pegou = (await rest(
        `qs_disparo_envios?id=eq.${cand.id}&status=eq.pendente&or=(pego_em.is.null,pego_em.lt.${encodeURIComponent(velho)})`,
        { method: 'PATCH', prefer: 'return=representation', body: { pego_em: new Date().toISOString() } }
      ).catch(() => null))?.[0];
      if (!pegou) continue;
      if (cand.pego_em && modo === 'real') {
        await patchEnvio(pegou.id, { status: 'erro', motivo: 'envio interrompido no meio — pode ter saído; não reenviado pra não duplicar' });
        continue;
      }
      const r = await enviarUmRel({ envio: pegou, c, modelo: m.modelo, modo, cr, cache, ehRel });
      if (r.acao === 'esperar') { parouNumero = r.motivo; break; }
      if (r.acao === 'parar') { pausou = r.motivo; break; }
      feitos++;
      folga--;
      if (pausa) await dormir(pausa);
    }
    if (pausou) await pausarCampanha(c.id, pausou);
    if (parouNumero) await rest(`qs_disparo_campanhas?id=eq.${c.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { ultimo_erro: parouNumero.slice(0, 300) } }).catch(() => null);
    const resta = await rest(`qs_disparo_envios?select=id&campanha_id=eq.${c.id}&status=eq.pendente&limit=1`).catch(() => [1]);
    if (!pausou && Array.isArray(resta) && resta.length === 0) {
      await rest(`qs_disparo_campanhas?id=eq.${c.id}&status=eq.enviando`, { method: 'PATCH', prefer: 'return=minimal', body: { status: 'concluida', concluida_em: new Date().toISOString() } }).catch(() => null);
    }
    resumo.push({ campanha: c.nome, feitos, ...(pausou ? { pausada: pausou } : {}) });
  }
  return { ok: true, modo, tier, folgaRestante: folga, ...(parouNumero ? { esperando: parouNumero } : {}), campanhas: resumo };
}

// ── Teste: UMA mensagem pra um número ───────────────────────────────────────

/**
 * Manda o modelo da campanha (ou o rascunho da tela) pra um número só, AGORA.
 * Precisa da env REL_DISPARO_ENVIO=1 e do token (a simulação geral não vale
 * aqui: quem clica em "Mandar teste" quer ver a mensagem no celular).
 */
export async function enviarTeste({ telefone, campanha, nomeTeste }) {
  const tel = foneDestino(telefone);
  if (!tel) return { erro: 'Telefone inválido. Use DDD + número.' };
  if (!envLigadoRel()) return { erro: 'O envio real está travado na Vercel (REL_DISPARO_ENVIO=1). Sem ele nem o teste sai.' };
  const numero = await numeroDoDisparo(campanha.phone_number_id || null);
  if (!numero?.conectado) return { erro: campanha.phone_number_id ? 'O número escolhido não está conectado.' : 'O número do Relacionamento não está conectado.' };
  const cr = await credenciaisDaMeta(numero.phone_number_id).catch(() => null);
  if (!cr?.token) return { erro: `O QS não tem o token do número "${numero.rotulo}".` };
  const m = await modeloDaCampanha(campanha, 'real', numero.waba_id || cr.waba || null);
  if (m.erro) return { erro: m.erro };
  const r = await mandarModelo({
    c: campanha, modelo: m.modelo, modo: 'real', cr: { ...cr, phoneId: cr.phoneId || numero.phone_number_id },
    alvo: { nome: nomeTeste || 'Teste', telefone: tel, destino: campanha._destinoTeste || 'Japão', sdr_id: null },
    envioId: null,
  });
  if (!r.wamid) return { erro: r.erro ? classificarErroMeta(r.codigo, r.erro).motivo : 'A Meta recusou.' };
  r.phone_number_id = numero.phone_number_id;
  if (numero.tipo === 'relacionamento') await bolhaNaConversa({ phoneId: cr.phoneId || numero.phone_number_id, telefone: tel, wamid: r.wamid, texto: r.texto, campanha: { ...campanha, nome: `TESTE ${campanha.nome || ''}` } });
  return { ok: true, wamid: r.wamid };
}

/**
 * 0412: guarda cada teste (deu certo ou o MOTIVO), pra aba Acompanhar. Nunca lança
 * (sem a 0412 aplicada só não guarda).
 */
export async function registrarTeste({ u, origem = 'disparo', telefone, phoneId = null, modelo = null, r }) {
  await rest('rel_disparo_testes', {
    method: 'POST', prefer: 'return=minimal',
    body: {
      user_id: u?.id || null, user_nome: u?.name || null, origem,
      telefone: String(telefone || '').replace(/\D/g, '').slice(0, 20) || null,
      phone_number_id: r?.phone_number_id || phoneId || null, modelo_nome: modelo ? String(modelo).slice(0, 120) : null,
      ok: !r?.erro, erro: r?.erro ? String(r.erro).slice(0, 400) : null, wamid: r?.wamid || null, status: r?.wamid ? 'sent' : null,
    },
  }).catch((e) => console.warn('[rel-disparo] teste não registrado (0412?):', e?.message));
}

const mascarar = (t) => (t ? `…${String(t).replace(/\D/g, '').slice(-4)}` : null);

/** 0412: tudo da aba Acompanhar numa chamada. */
export async function acompanharRel() {
  const agora = new Date();
  const funil = (desde) => rest('rpc/rel_disparo_acompanhar', { method: 'POST', body: { p_desde: desde.toISOString() } }).catch(() => null);
  const [semana, hoje, testes, campanhas, numeros] = await Promise.all([
    funil(new Date(agora.getTime() - 7 * 86_400_000)),
    funil(inicioDoDiaBRT(agora)),
    rest('rel_disparo_testes?select=*&order=criado_em.desc&limit=20').catch(() => null),
    rest('qs_disparo_campanhas?select=id,nome,status,phone_number_id,modelo_nome,ultimo_erro,iniciada_em,agendada_para,concluida_em,criado_em&setor=eq.relacionamento&order=criado_em.desc&limit=40').catch(() => []),
    numerosDoDisparo(),
  ]);
  // Recibo dos testes pelo número do Rel: vem da bolha na conversa (rel_wa_mensagens).
  const semRecibo = (testes || []).filter((t) => t.wamid && !['read', 'failed'].includes(t.status));
  if (semRecibo.length) {
    const rs = (await rest(`rel_wa_mensagens?select=wamid,status,erro&wamid=in.(${semRecibo.map((t) => `"${t.wamid}"`).join(',')})`).catch(() => [])) || [];
    const porW = new Map(rs.map((x) => [x.wamid, x]));
    for (const t of testes) { const x = porW.get(t.wamid); if (x?.status) { t.status = x.status; if (x.erro && !t.erro) t.erro = x.erro; } }
  }
  const ids = (campanhas || []).map((c) => c.id);
  const envios = ids.length ? ((await rest(
    `qs_disparo_envios?select=nome,telefone,status,motivo,erro_codigo,simulado,enviado_em,entregue_em,lido_em,clicou_em,botao,phone_number_id,campanha_id` +
    `&campanha_id=in.(${ids.join(',')})&enviado_em=not.is.null&order=enviado_em.desc&limit=40`
  ).catch(() => [])) || []) : [];
  const ativas = (campanhas || []).filter((c) => ['enviando', 'agendada', 'pausada'].includes(c.status));
  const pend = await Promise.all(ativas.map((c) => rest(`qs_disparo_envios?select=id&campanha_id=eq.${c.id}&status=eq.pendente&limit=5000`).then((l) => (l || []).length, () => null)));
  return {
    semTabela: testes === null,
    numeros, semana: semana || [], hoje: hoje || [],
    testes: (testes || []).map((t) => ({ ...t, telefone: mascarar(t.telefone) })),
    ativas: ativas.map((c, i) => ({ ...c, pendentes: pend[i] })),
    envios: envios.map((e) => ({ ...e, telefone: mascarar(e.telefone), campanha: (campanhas || []).find((c) => c.id === e.campanha_id)?.nome || '' })),
  };
}

// ── Clique no link rastreado ────────────────────────────────────────────────

/** /l/<envio>/<variável> → registra o 1º clique e devolve pra onde ir (ou null). */
export async function registrarClique(envioId, variavel) {
  const ok = lerClique(envioId, variavel);
  if (!ok) return null;
  const e = (await rest(`qs_disparo_envios?select=id,campanha_id,clicou_em&id=eq.${ok.envioId}&limit=1`).catch(() => null))?.[0];
  if (!e) return null;
  const c = (await rest(`qs_disparo_campanhas?select=params&id=eq.${e.campanha_id}&limit=1`).catch(() => null))?.[0];
  const cfg = c?.params?.[ok.variavel];
  const destino = cfg?.fonte === 'link' ? String(cfg.valor || '').trim() : '';
  if (!urlSegura(destino)) return null;
  if (!e.clicou_em) await patchEnvio(e.id, { clicou_em: new Date().toISOString(), botao: `link {{${ok.variavel}}}` }, '&clicou_em=is.null');
  return destino;
}

// ── KPIs ────────────────────────────────────────────────────────────────────

async function kpis(campanhaId, precos) {
  const k = await rest('rpc/mkt_disparo_kpis', { method: 'POST', body: { p_campanha: campanhaId } }).catch(() => null);
  if (!k) return null;
  return { ...k, clicaram: k.clicaram ?? 0, botoes: k.botoes ?? {}, custo: custoEstimado(k.cobraveis || {}, precos) };
}

// ── Etiquetas ───────────────────────────────────────────────────────────────

/** Acha os clientes (ids) de cada linha da planilha: telefone (55+DDD+8 finais), CPF ou e-mail. */
async function clientesDaPlanilha(linhas) {
  const ativos = '&mesclado_em_id=is.null&arquivado_em=is.null';
  const porTel = new Map(); const porCpf = new Map(); const porMail = new Map();
  const tels = [...new Set(linhas.map((l) => l.telefone).filter(Boolean))];
  const cpfs = [...new Set(linhas.map((l) => l.cpf).filter(Boolean))];
  const mails = [...new Set(linhas.map((l) => l.email).filter(Boolean))];
  // Telefone: a ficha guarda com máscara variada → compara pelos 8 finais e confere o DDD.
  for (let i = 0; i < tels.length; i += 60) {
    const bloco = tels.slice(i, i + 60);
    const ors = bloco.map((t) => `telefone.ilike.*${t.slice(-4)}`).join(',');
    const achados = (await rest(`rel_clientes?select=id,telefone&or=(${ors})${ativos}&limit=2000`).catch(() => [])) || [];
    for (const a of achados) {
      const d = telefoneDaPlanilha(a.telefone);
      if (!d) continue;
      for (const t of bloco) if (t.slice(2, 4) === d.slice(2, 4) && t.slice(-8) === d.slice(-8)) porTel.set(t, [...(porTel.get(t) || []), a.id]);
    }
  }
  for (let i = 0; i < cpfs.length; i += 100) {
    const achados = (await rest(`rel_clientes?select=id,cpf&cpf=not.is.null${ativos}&or=(${cpfs.slice(i, i + 100).map((c) => `cpf.ilike.*${c.slice(-6)}`).join(',')})&limit=2000`).catch(() => [])) || [];
    for (const a of achados) { const d = String(a.cpf || '').replace(/\D/g, ''); if (cpfs.includes(d)) porCpf.set(d, [...(porCpf.get(d) || []), a.id]); }
  }
  for (let i = 0; i < mails.length; i += 100) {
    const achados = (await rest(`rel_clientes?select=id,email&email=in.(${mails.slice(i, i + 100).map((m) => `"${m}"`).join(',')})${ativos}&limit=2000`).catch(() => [])) || [];
    for (const a of achados) { const d = String(a.email || '').toLowerCase(); porMail.set(d, [...(porMail.get(d) || []), a.id]); }
  }
  return linhas.map((l) => ({ ...l, ids: [...new Set([...(porTel.get(l.telefone) || []), ...(porCpf.get(l.cpf) || []), ...(porMail.get(l.email) || [])])] }));
}

/**
 * Cria a ficha (rel_clientes) de quem veio na lista sem ficha no QS e tem
 * telefone. Mexe em `achados` (preenche ids) e devolve quantos criou.
 * Mesmo telefone em várias linhas = 1 contato só. Sem nome → "Contato da lista".
 */
async function criarContatosDaLista(achados, userId) {
  const porTel = new Map();
  for (const a of achados) if (!a.ids.length && a.telefone) {
    if (!porTel.has(a.telefone)) porTel.set(a.telefone, { linhas: [], nome: null, email: null, cpf: null });
    const g = porTel.get(a.telefone);
    g.linhas.push(a);
    g.nome = g.nome || a.nome; g.email = g.email || a.email; g.cpf = g.cpf || a.cpf;
  }
  const novos = [...porTel.entries()].map(([telefone, g]) => ({
    telefone, nome: g.nome || 'Contato da lista', email: g.email, cpf: g.cpf,
    observacoes: 'Entrou por lista importada no Disparos do Relacionamento.', criado_por: userId,
  }));
  let criados = 0;
  const gravar = async (lote) => (await rest('rel_clientes?select=id,telefone', { method: 'POST', prefer: 'return=representation', body: lote })) || [];
  for (let i = 0; i < novos.length; i += 200) {
    const lote = novos.slice(i, i + 200);
    let feitos = [];
    try { feitos = await gravar(lote); } catch {
      // Um CPF repetido derruba o lote inteiro → vai um a um (sem o CPF se ele for o problema).
      for (const n of lote) {
        try { feitos.push(...(await gravar([n]))); } catch {
          try { feitos.push(...(await gravar([{ ...n, cpf: null }]))); } catch { /* fica "sem ficha" */ }
        }
      }
    }
    for (const f of feitos) {
      const t = telefoneDaPlanilha(f.telefone);
      const g = porTel.get(t) || [...porTel.entries()].find(([k]) => k.slice(-8) === String(t || '').slice(-8))?.[1];
      if (!g) continue;
      for (const a of g.linhas) a.ids = [f.id];
      criados++;
    }
  }
  return criados;
}

/** Põe (ou tira) etiquetas em vários clientes. Idempotente. */
export async function etiquetar({ ids, etiquetas, tirar = false, origem = 'manual', userId = null }) {
  const lista = listaDeEtiquetas(etiquetas);
  const alvos = [...new Set((ids || []).filter((x) => UUID.test(String(x))))];
  if (!lista.length || !alvos.length) return { mudou: 0 };
  if (tirar) {
    for (let i = 0; i < alvos.length; i += 150) {
      await rest(`rel_cliente_etiquetas?cliente_id=in.(${alvos.slice(i, i + 150).join(',')})&etiqueta=in.(${lista.map((t) => `"${t.replace(/"/g, '')}"`).join(',')})`, { method: 'DELETE', prefer: 'return=minimal' });
    }
    return { mudou: alvos.length };
  }
  const linhas = alvos.flatMap((id) => lista.map((etiqueta) => ({ cliente_id: id, etiqueta, origem, criado_por: userId })));
  for (let i = 0; i < linhas.length; i += 500) {
    await rest('rel_cliente_etiquetas?on_conflict=cliente_id,etiqueta', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: linhas.slice(i, i + 500) });
  }
  return { mudou: alvos.length };
}

// ── Ações da tela (vêm por api/disparos.js, já com permissão conferida) ─────

const num = (v, min, max, d) => Math.min(max, Math.max(min, Number.isFinite(Number(v)) ? Number(v) : d));
const hhmm = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : d);
const gestorOuAdmin = (u) => coordenaSetor(u, 'relacionamento');

/**
 * NÚMEROS DE TESTE (19/11): lista fixa (até 10) que o time configura uma vez em
 * "Número e ritmo". O "Mandar teste" do disparo e o "Testar" do fluxo mandam pra
 * todos eles de uma vez. qs_settings.rel_disparo_numeros_teste = [{nome, telefone}].
 */
export function limparNumerosTeste(lista) {
  const vistos = new Set();
  const out = [];
  for (const x of Array.isArray(lista) ? lista : []) {
    const tel = String(x?.telefone ?? '').replace(/\D/g, '');
    if (tel.length < 10 || tel.length > 13 || vistos.has(tel)) continue;
    vistos.add(tel);
    out.push({ nome: String(x?.nome ?? '').trim().slice(0, 40) || 'Teste', telefone: tel });
    if (out.length >= 10) break;
  }
  return out;
}
export async function numerosTesteRel() {
  return limparNumerosTeste(await lerSetting('rel_disparo_numeros_teste').catch(() => []));
}

export async function estadoRel({ conferir = false } = {}) {
  const cfg = await lerConfigRel();
  const numero = await lerNumeroRel();
  const cr = numero?.conectado ? await credenciaisDaMeta(numero.phone_number_id).catch(() => null) : null;
  const travas = travasDoEnvioRel({ envLigado: cfg.envLigado, simulacao: cfg.simulacao, numero: numero?.conectado ? numero : null, temToken: Boolean(cr?.token) });
  const modelos = await lerModelosRel();
  const saude = conferir && cr ? await saudeDoNumero(numero.phone_number_id, cr) : null;
  const numerosTeste = await numerosTesteRel();
  const numeros = await numerosDoDisparo();
  return {
    numerosTeste, numeros,
    simulacao: cfg.simulacao, envLigado: cfg.envLigado, real: travas.real, faltam: travas.motivos,
    temToken: Boolean(cr?.token), numero, ritmo: cfg.ritmo, precos: cfg.precos, saude,
    modelos: { total: modelos.length, aprovados: modelos.filter((m) => m.status === 'APPROVED').length, sincronizadoEm: modelos[0]?.sincronizado_em || null },
  };
}

export async function acaoRelOficial({ acao, body, u }) {
  if (acao === 'rel_oficial_estado') return { status: 200, json: await estadoRel({ conferir: body.conferir === true }) };
  if (acao === 'rel_acompanhar') return { status: 200, json: await acompanharRel() };

  if (acao === 'rel_sincronizar_modelos') {
    try {
      const r = await sincronizarModelosRel(/^\d{6,30}$/.test(String(body.phoneId || '')) ? String(body.phoneId) : null);
      return r.erro ? { status: 400, json: { error: r.erro } } : { status: 200, json: { ok: true, ...r } };
    } catch (e) {
      return { status: 502, json: { error: `A Meta respondeu: ${e?.message || 'falhou'}` } };
    }
  }

  if (acao === 'rel_kpis') {
    if (!UUID.test(String(body.campanhaId || ''))) return { status: 400, json: { error: 'campanha inválida' } };
    const c = (await rest(`qs_disparo_campanhas?select=id,setor,status,ultimo_erro&id=eq.${body.campanhaId}&limit=1`).catch(() => null))?.[0];
    if (!c || c.setor !== 'relacionamento') return { status: 404, json: { error: 'Campanha do Relacionamento não encontrada.' } };
    const cfg = await lerConfigRel();
    const [k, falhas, interagiram] = await Promise.all([
      kpis(c.id, cfg.precos),
      rest(`qs_disparo_envios?select=nome,telefone,motivo,erro_codigo,status&campanha_id=eq.${c.id}&status=in.(erro,pulado)&order=criado_em.desc&limit=30`).catch(() => []),
      rest(`qs_disparo_envios?select=nome,cliente_id,botao,clicou_em,respondeu_em,status&campanha_id=eq.${c.id}&or=(clicou_em.not.is.null,respondeu_em.not.is.null)&order=respondeu_em.desc.nullslast&limit=50`).catch(() => []),
    ]);
    return {
      status: 200,
      json: {
        status: c.status, ultimo_erro: c.ultimo_erro, kpis: k,
        falhas: (falhas || []).map((f) => ({ ...f, telefone: `…${String(f.telefone || '').slice(-4)}` })),
        interagiram: interagiram || [],
      },
    };
  }

  if (acao === 'rel_salvar_ritmo') {
    if (u.role !== 'admin') return { status: 403, json: { error: 'Só admin muda o ritmo.' } };
    const r = body.ritmo || {};
    const ritmo = {
      por_segundo: num(r.por_segundo, 0.2, 20, 3), por_dia: Math.round(num(r.por_dia, 1, 20000, 400)),
      margem_tier: num(r.margem_tier, 0.1, 1, 0.6), inicio: hhmm(r.inicio, '09:00'), fim: hhmm(r.fim, '19:00'),
      dias: Array.isArray(r.dias) ? [...new Set(r.dias.map(Number).filter((d) => d >= 0 && d <= 6))].sort() : RITMO_REL.dias,
      tier_padrao: /^TIER_[0-9A-Z]+$/.test(String(r.tier_padrao || '')) ? r.tier_padrao : 'TIER_250',
      intervalo_dias: Math.round(num(r.intervalo_dias, 0, 90, 7)),
    };
    await rest('qs_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'rel_disparo_ritmo', value: ritmo } });
    return { status: 200, json: { ok: true, ritmo } };
  }

  if (acao === 'rel_salvar_numeros_teste') {
    if (!gestorOuAdmin(u)) return { status: 403, json: { error: 'Só gestor ou admin muda os números de teste.' } };
    const lista = limparNumerosTeste(body.numeros);
    await rest('qs_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: 'rel_disparo_numeros_teste', value: lista } });
    return { status: 200, json: { ok: true, numeros: lista } };
  }

  if (acao === 'rel_teste') {
    const c = UUID.test(String(body.campanhaId || ''))
      ? (await rest(`qs_disparo_campanhas?select=*&id=eq.${body.campanhaId}&limit=1`).catch(() => null))?.[0]
      : body.rascunho && typeof body.rascunho === 'object'
        ? { nome: String(body.rascunho.nome || 'rascunho'), phone_number_id: /^\d{6,30}$/.test(String(body.rascunho.phone_number_id || '')) ? String(body.rascunho.phone_number_id) : null, modelo_nome: body.rascunho.modelo_nome, modelo_idioma: body.rascunho.modelo_idioma || 'pt_BR', params: body.rascunho.params || {}, envio_extra: body.rascunho.envio_extra || {}, grupo_link: body.rascunho.grupo_link || null }
        : null;
    if (!c || (c.setor && c.setor !== 'relacionamento')) return { status: 400, json: { error: 'Escolha o modelo antes de testar.' } };
    // paraTeste: manda pra TODOS os números de teste configurados, cada um com o próprio nome.
    if (body.paraTeste === true) {
      const lista = await numerosTesteRel();
      if (!lista.length) return { status: 400, json: { error: 'Nenhum número de teste configurado (aba Número e ritmo).' } };
      const enviados = [], erros = [];
      for (const n of lista) {
        const r = await enviarTeste({ telefone: n.telefone, campanha: c, nomeTeste: n.nome.split(/\s+/)[0] });
        await registrarTeste({ u, telefone: n.telefone, phoneId: c.phone_number_id, modelo: c.modelo_nome, r });
        if (r.erro) erros.push({ nome: n.nome, erro: r.erro }); else enviados.push(n.nome);
        if (r.erro && /travado|conectado|token/i.test(r.erro)) break; // trava geral: nem tenta os outros
      }
      if (!enviados.length) return { status: 400, json: { error: erros[0]?.erro || 'Não enviou.', erros } };
      return { status: 200, json: { ok: true, enviados, erros } };
    }
    const r = await enviarTeste({ telefone: body.telefone, campanha: c, nomeTeste: String(u.name || '').split(/\s+/)[0] });
    await registrarTeste({ u, telefone: body.telefone, phoneId: c.phone_number_id, modelo: c.modelo_nome, r });
    return r.erro ? { status: 400, json: { error: r.erro } } : { status: 200, json: r };
  }

  if (acao === 'rel_etiquetar') {
    const lista = listaDeEtiquetas(body.etiquetas);
    // Com planilha, a etiqueta pode vir na própria linha (coluna "etiquetas").
    const temPlanilha = typeof body.planilha === 'string' && body.planilha.trim();
    if (!lista.length && !temPlanilha) return { status: 400, json: { error: 'Diga qual etiqueta.' } };
    const tirar = body.tirar === true;
    let ids = Array.isArray(body.clientes) ? body.clientes : [];
    let semFicha = 0;
    let invalidas = 0;
    if (typeof body.planilha === 'string' && body.planilha.trim()) {
      // Planilha: cada linha traz as próprias etiquetas (+ as do campo da tela).
      const p = lerPlanilhaEtiquetas(body.planilha, lista);
      invalidas = p.invalidas;
      const achados = await clientesDaPlanilha(p.linhas);
      // Quem não tem ficha e veio com telefone vira contato novo (a lista
      // "aparece no QS" e entra no disparo). Só ao PÔR etiqueta, nunca ao tirar.
      let criados = 0;
      if (!tirar && body.criar_contatos === true) criados = await criarContatosDaLista(achados, u.id);
      semFicha = achados.filter((a) => !a.ids.length).length;
      let mudou = 0;
      const porEtiquetas = new Map();
      for (const a of achados) for (const id of a.ids) {
        const k = a.etiquetas.join('|');
        porEtiquetas.set(k, [...(porEtiquetas.get(k) || []), id]);
      }
      for (const [k, grupo] of porEtiquetas) mudou += (await etiquetar({ ids: grupo, etiquetas: k.split('|'), tirar, origem: 'importacao', userId: u.id })).mudou;
      return { status: 200, json: { ok: true, clientes: mudou, criados, sem_ficha: semFicha, linhas_invalidas: invalidas } };
    }
    if (body.publico && typeof body.publico === 'object') {
      // Todo mundo de um filtro (ex.: "quem foi pro Japão" → etiqueta "japão").
      const linhas = await rest('rpc/qs_disparo_publico_rel', { method: 'POST', body: { p_publico: body.publico }, timeoutMs: 25_000 });
      ids = (linhas || []).map((l) => l.cliente_id);
    }
    if (!ids.length) return { status: 400, json: { error: 'Ninguém pra etiquetar.' } };
    const r = await etiquetar({ ids, etiquetas: lista, tirar, origem: 'manual', userId: u.id });
    return { status: 200, json: { ok: true, clientes: r.mudou } };
  }

  if (acao === 'rel_etiqueta_renomear') {
    if (!gestorOuAdmin(u)) return { status: 403, json: { error: 'Só gestor ou admin renomeia etiqueta.' } };
    const de = normalizarEtiqueta(body.de);
    const para = normalizarEtiqueta(body.para);
    if (!de || !para || de === para) return { status: 400, json: { error: 'Nome inválido.' } };
    const donos = (await rest(`rel_cliente_etiquetas?select=cliente_id&etiqueta=eq.${encodeURIComponent(de)}&limit=10000`).catch(() => [])) || [];
    await etiquetar({ ids: donos.map((d) => d.cliente_id), etiquetas: [para], origem: 'manual', userId: u.id });
    await rest(`rel_cliente_etiquetas?etiqueta=eq.${encodeURIComponent(de)}`, { method: 'DELETE', prefer: 'return=minimal' });
    return { status: 200, json: { ok: true, clientes: donos.length } };
  }

  if (acao === 'rel_etiqueta_apagar') {
    if (!gestorOuAdmin(u)) return { status: 403, json: { error: 'Só gestor ou admin apaga etiqueta.' } };
    const de = normalizarEtiqueta(body.etiqueta);
    if (!de) return { status: 400, json: { error: 'Etiqueta inválida.' } };
    await rest(`rel_cliente_etiquetas?etiqueta=eq.${encodeURIComponent(de)}`, { method: 'DELETE', prefer: 'return=minimal' });
    return { status: 200, json: { ok: true } };
  }

  return null;
}
