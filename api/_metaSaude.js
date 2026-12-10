// api/_metaSaude.js
// -----------------------------------------------------------------------------
// SAÚDE DOS NÚMEROS NA META (0519, 10/12/2026).
//
// Pedido do Bruno depois que Yanca e Hugo tomaram restrição de marketing:
// "temos que colocar algo para monitorar ou até mesmo notificar esses erros".
//
// A Meta JÁ avisava o QS pelo webhook (/api/wa-calls) e o QS jogava fora:
//   • account_update               — restrição, violação, conta desativada
//   • phone_number_quality_update  — qualidade caiu/subiu, limite diário mudou
//   • message_template_status_update — modelo pausado/desativado/recusado
//   • statuses[].errors            — cada mensagem que falhou, com o código
//
// O que este arquivo faz com isso:
//   1. GUARDA tudo em qs_meta_saude (a `chave` única impede aviso repetido).
//   2. AVISA: alto/médio → cartão urgente/alto no #ti (o gatilho do #ti já
//      avisa Master/Everton/Luiz) + sino do dono do número. Info só fica guardado.
//   3. ALERTA ANTES DA PUNIÇÃO: conta envios de modelo de marketing e falhas que
//      pesam (qs_meta_sinais) e avisa quando passa do razoável no dia.
//   4. TRAVA: número restringido não manda modelo de marketing (ou nenhum modelo,
//      se a restrição for de toda conversa iniciada pela empresa). A trava mora
//      em graph() (_meta.js) — TODO envio pra Meta passa por lá (SDR, Rel, MKT).
//   5. VIGIA (cron, a cada ~20 min): lê qualidade, limite e health_status de cada
//      número, atualiza o quadro da Config e solta travas vencidas.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';

const MIN = 60_000;
const HORA = 60 * MIN;

/** Falhas que contam como "o cliente/Meta está cansando deste número de marketing". */
export const CODIGOS_CANSACO = new Set([131049, 131050, 130472]);
/** Falhas graves: avisam na primeira. */
export const CODIGOS_GRAVES = { 131048: 'suspeita de spam', 131031: 'conta bloqueada', 368: 'bloqueio por violação de política' };
/** Todas as que guardamos pra contar. */
const CODIGOS_GUARDADOS = new Set([...CODIGOS_CANSACO, ...Object.keys(CODIGOS_GRAVES).map(Number), 131056, 132015, 132016]);

/** Limites do "alerta antes da punição" (por número, últimas 24 h). */
export const LIMITE_FALHAS_CANSACO = 10;
export const LIMITE_ENVIOS_MKT = 100;

const QUALIDADE_TXT = { GREEN: 'verde (boa)', YELLOW: 'amarela (atenção)', RED: 'vermelha (ruim)', UNKNOWN: 'sem nota ainda' };
const ORDEM_QUALIDADE = { GREEN: 3, UNKNOWN: 3, YELLOW: 2, RED: 1 };
const LIMITE_TXT = {
  TIER_50: '50', TIER_250: '250', TIER_1K: '1.000', TIER_2K: '2.000', TIER_10K: '10.000',
  TIER_100K: '100.000', TIER_UNLIMITED: 'sem limite',
};

const so = (s) => String(s || '').replace(/\D/g, '');
const iso = (ms) => new Date(ms).toISOString();
const dataBR = (ms) => new Date(ms - 3 * HORA).toISOString().slice(0, 10).split('-').reverse().join('/');
const diaChave = (ms) => new Date(ms - 3 * HORA).toISOString().slice(0, 10);

// ─── números ─────────────────────────────────────────────────────────────────

let cacheNumeros = { em: 0, v: [] };
export async function numerosDoQs(forcar = false) {
  if (!forcar && Date.now() - cacheNumeros.em < MIN) return cacheNumeros.v;
  const v = await rest('qs_wa_numeros_meta?select=phone_number_id,waba_id,numero,rotulo,user_id,setor,status,qualidade,limite_tier,pode_enviar,marketing_travado_ate,travado_tudo_ate,restricao_motivo,segredo_id,modo')
    .catch(() => cacheNumeros.v || []);
  cacheNumeros = { em: Date.now(), v: v || [] };
  return cacheNumeros.v;
}
function limparCacheNumeros() { cacheNumeros = { em: 0, v: cacheNumeros.v }; }

function nomeDoNumero(n) {
  if (!n) return 'número desconhecido';
  return `${n.rotulo || 'número'}${n.numero ? ` (${n.numero})` : ''}`;
}

async function numerosDaWaba(wabaId) {
  const todos = await numerosDoQs();
  return todos.filter((n) => String(n.waba_id || '') === String(wabaId || ''));
}

/** Acha o número pelo telefone exibido (8 últimos dígitos bastam). */
async function numeroPeloTelefone(fone, wabaId) {
  const d = so(fone);
  const lista = wabaId ? await numerosDaWaba(wabaId) : await numerosDoQs();
  if (d) {
    const achado = lista.find((n) => so(n.numero).endsWith(d.slice(-8)));
    if (achado) return achado;
  }
  return lista.length === 1 ? lista[0] : null;
}

// ─── registrar + avisar ──────────────────────────────────────────────────────

/**
 * Guarda um evento. Se a `chave` já existe, não faz nada (devolve null).
 * Se é novo e o nível é alto/médio, avisa.
 */
export async function registrarEvento(ev, { numero = null } = {}) {
  const linha = {
    phone_number_id: ev.phoneId || numero?.phone_number_id || null,
    waba_id: ev.wabaId || numero?.waba_id || null,
    tipo: ev.tipo,
    nivel: ev.nivel || 'info',
    titulo: String(ev.titulo || '').slice(0, 300),
    detalhe: ev.detalhe ? String(ev.detalhe).slice(0, 4000) : null,
    codigo: Number.isFinite(Number(ev.codigo)) && ev.codigo !== null ? Number(ev.codigo) : null,
    valido_ate: ev.validoAte || null,
    payload: ev.payload ?? null,
    chave: ev.chave || null,
  };
  let gravado = null;
  try {
    const r = await rest('qs_meta_saude?on_conflict=chave', {
      method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation', body: linha,
    });
    gravado = Array.isArray(r) ? r[0] || null : null;
  } catch (e) {
    console.warn('[meta-saude] não gravei o evento:', e?.message);
    return null;
  }
  if (!gravado) return null; // repetido
  console.log(`[meta-saude] ${linha.nivel} ${linha.tipo} ${linha.phone_number_id || linha.waba_id || ''}: ${linha.titulo}`);
  if (linha.nivel === 'alto' || linha.nivel === 'medio') {
    const n = numero || (linha.phone_number_id ? (await numerosDoQs()).find((x) => x.phone_number_id === linha.phone_number_id) : null);
    const quantos = await avisar(gravado, n).catch((e) => { console.warn('[meta-saude] aviso falhou:', e?.message); return 0; });
    if (quantos) {
      await rest(`qs_meta_saude?id=eq.${gravado.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { notificados: quantos } }).catch(() => {});
    }
  }
  return gravado;
}

/** Cartão no #ti (o gatilho avisa o TI) + sino do dono do número. */
async function avisar(ev, numero) {
  let n = 0;
  const titulo = `WhatsApp: ${ev.titulo}`.slice(0, 200);
  const obs = [
    ev.detalhe || null,
    numero ? `Número: ${nomeDoNumero(numero)}` : null,
    ev.valido_ate ? `Vale até: ${dataBR(new Date(ev.valido_ate).getTime())}` : null,
    'Aviso automático da Meta (Config → WhatsApp (Meta) mostra a situação de cada número).',
  ].filter(Boolean).join('\n\n').slice(0, 4000);
  try {
    await rest('qs_reportes_ti', {
      method: 'POST', prefer: 'return=minimal',
      body: {
        titulo, observacao: obs, area: 'WhatsApp (Meta)', tipo: 'erro',
        prioridade: ev.nivel === 'alto' ? 'urgente' : 'alta', criado_por: null,
      },
    });
    n++;
  } catch (e) {
    console.warn('[meta-saude] cartão do #ti não criado:', e?.message);
  }
  if (numero?.user_id) {
    try {
      await rest('rpc/qs_aviso_criar', {
        method: 'POST',
        body: {
          p_user: numero.user_id, p_tipo: 'alerta',
          p_area: ['comercial', 'relacionamento', 'marketing'].includes(numero.setor) ? numero.setor : 'comercial',
          p_titulo: `${ev.nivel === 'alto' ? 'Alerta' : 'Aviso'} do seu WhatsApp: ${ev.titulo}`.slice(0, 200),
          p_texto: (ev.detalhe || '').slice(0, 1000) || null,
          p_link: null, p_origem: 'meta_saude', p_origem_id: String(ev.id), p_chave: `meta_saude:${ev.id}`,
        },
      });
      n++;
    } catch (e) {
      console.warn('[meta-saude] sino do dono não criado:', e?.message);
    }
  }
  return n;
}

// ─── avisos do webhook ───────────────────────────────────────────────────────

/** Que tipo de trava uma restrição da Meta pede. */
export function travaDaRestricao(tipo) {
  const t = String(tipo || '').toUpperCase();
  if (t.includes('MARKETING')) return 'marketing';
  if (t.includes('BIZ_INITIATED') || t.includes('BUSINESS_INITIATED')) return 'tudo';
  return null;
}

const TXT_RESTRICAO = {
  RESTRICTED_BIZ_INITIATED_MESSAGING: 'não pode INICIAR conversa (nenhum modelo sai)',
  RESTRICTED_CUSTOMER_INITIATED_MESSAGING: 'não pode responder conversas iniciadas pelo cliente',
  RESTRICTED_ADD_PHONE_NUMBER_ACTION: 'não pode adicionar números novos na conta',
};
function textoDaRestricao(tipo) {
  const t = String(tipo || '').toUpperCase();
  if (TXT_RESTRICAO[t]) return TXT_RESTRICAO[t];
  if (t.includes('MARKETING')) return 'não pode mandar modelo de MARKETING (utilidade e conversa seguem)';
  return t.toLowerCase().replace(/_/g, ' ') || 'restrição';
}

/** account_update — entry.id = WABA. */
export async function tratarAccountUpdate(wabaId, value) {
  const ev = String(value?.event || '').toUpperCase();
  const numeros = await numerosDaWaba(wabaId);
  const numero = numeros.length === 1 ? numeros[0]
    : await numeroPeloTelefone(value?.phone_number || value?.waba_info?.phone_number, wabaId);
  const quem = numero ? nomeDoNumero(numero) : `conta ${wabaId}`;
  const agora = Date.now();

  if (ev === 'ACCOUNT_RESTRICTION' || Array.isArray(value?.restriction_info)) {
    const lista = Array.isArray(value?.restriction_info) ? value.restriction_info : [];
    for (const r of lista.length ? lista : [{ restriction_type: 'DESCONHECIDA' }]) {
      const tipo = String(r?.restriction_type || 'DESCONHECIDA');
      const expira = Number(r?.expiration) > 0 ? Number(r.expiration) * 1000 : null;
      const trava = travaDaRestricao(tipo);
      if (numero && trava) await aplicarTrava(numero, trava, expira, textoDaRestricao(tipo));
      await registrarEvento({
        wabaId, tipo: 'restricao', nivel: 'alto', codigo: null,
        titulo: `${quem} restringido: ${textoDaRestricao(tipo)}${expira ? ` até ${dataBR(expira)}` : ''}`,
        detalhe: `A Meta restringiu este número (${tipo}). ${trava === 'marketing'
          ? 'Enquanto durar, o QS não deixa sair modelo de MARKETING por ele. Conversa dentro de 24h e modelos de Utilidade continuam.'
          : trava === 'tudo' ? 'Enquanto durar, o QS não deixa sair NENHUM modelo por ele. Responder quem escreveu nas últimas 24h continua.'
          : 'Veja o detalhe no WhatsApp Manager.'} Motivo provável: bloqueios/denúncias de clientes ou volume alto de marketing. Dá pra pedir revisão no WhatsApp Manager.`,
        validoAte: expira ? iso(expira) : null, payload: value,
        chave: `restricao:${wabaId}:${tipo}:${expira || diaChave(agora)}`,
      }, { numero });
    }
    return true;
  }
  if (ev === 'ACCOUNT_VIOLATION' || value?.violation_info) {
    const tipo = String(value?.violation_info?.violation_type || 'não informada');
    await registrarEvento({
      wabaId, tipo: 'violacao', nivel: 'alto',
      titulo: `${quem}: a Meta apontou violação de política (${tipo.toLowerCase().replace(/_/g, ' ')})`,
      detalhe: 'Violação conta pontos contra a conta e pode virar restrição ou bloqueio. Revise os modelos e os disparos desse número.',
      payload: value, chave: `violacao:${wabaId}:${tipo}:${diaChave(agora)}`,
    }, { numero });
    return true;
  }
  if (ev === 'DISABLED_UPDATE' || value?.ban_info) {
    const estado = String(value?.ban_info?.waba_ban_state || value?.ban_info?.state || 'DISABLE').toUpperCase();
    const reativou = estado.includes('REINSTATE') || estado.includes('ENABLE');
    await registrarEvento({
      wabaId, tipo: 'bloqueio', nivel: reativou ? 'medio' : 'alto',
      titulo: reativou ? `${quem}: conta reativada pela Meta` : `${quem}: conta DESATIVADA pela Meta (nada sai)`,
      detalhe: reativou ? 'Pode precisar reconectar em Config → WhatsApp (Meta).'
        : 'Peça revisão no WhatsApp Manager. Depois de liberada, reconecte em Config → WhatsApp (Meta).',
      payload: value, chave: `bloqueio:${wabaId}:${estado}:${diaChave(agora)}`,
    }, { numero });
    return true;
  }
  if (ev === 'ACCOUNT_OFFBOARDED' || ev === 'PARTNER_REMOVED') {
    await registrarEvento({
      wabaId, tipo: 'conta', nivel: 'alto',
      titulo: `${quem} saiu do QS (${ev === 'PARTNER_REMOVED' ? 'integração removida' : 'desligado pelo celular/Meta'})`,
      detalhe: 'O número parou de enviar e receber pelo QS. Se não foi de propósito, reconecte em Config → WhatsApp (Meta). Se a conta foi bloqueada, aparece o erro 131031 nas mensagens.',
      payload: value, chave: `conta:${wabaId}:${ev}:${diaChave(agora)}:${Math.floor(agora / HORA)}`,
    }, { numero });
    return true;
  }
  if (ev) {
    await registrarEvento({
      wabaId, tipo: 'conta', nivel: 'info', titulo: `${quem}: ${ev.toLowerCase().replace(/_/g, ' ')}`,
      payload: value, chave: `conta:${wabaId}:${ev}:${diaChave(agora)}:${Math.floor(agora / HORA)}`,
    }, { numero });
  }
  return false;
}

/** phone_number_quality_update — entry.id = WABA. */
export async function tratarQualidade(wabaId, value) {
  const numero = await numeroPeloTelefone(value?.display_phone_number, wabaId);
  const quem = numero ? nomeDoNumero(numero) : (value?.display_phone_number || `conta ${wabaId}`);
  const ev = String(value?.event || '').toUpperCase();
  const limite = value?.current_limit || value?.messaging_limit_tier || null;
  const limiteTxt = limite ? (LIMITE_TXT[limite] || limite) : null;
  const agora = Date.now();
  if (numero) {
    const patch = { saude_em: iso(agora) };
    if (limite) patch.limite_tier = limite;
    if (ev === 'FLAGGED') patch.qualidade = 'RED';
    await rest(`qs_wa_numeros_meta?phone_number_id=eq.${encodeURIComponent(numero.phone_number_id)}`, { method: 'PATCH', prefer: 'return=minimal', body: patch }).catch(() => {});
    limparCacheNumeros();
  }
  const mapa = {
    FLAGGED: ['alto', `${quem}: qualidade em ALERTA na Meta`, 'Muitos bloqueios/denúncias recentes. Se não melhorar em 7 dias, o limite diário cai. Pare disparos de marketing por este número.'],
    DOWNGRADE: ['alto', `${quem}: limite diário CAIU${limiteTxt ? ` para ${limiteTxt} conversas novas/dia` : ''}`, 'A Meta reduziu quantas conversas novas o número pode abrir por dia, por qualidade baixa.'],
    UNFLAGGED: ['info', `${quem}: qualidade voltou ao normal`, null],
    UPGRADE: ['info', `${quem}: limite diário subiu${limiteTxt ? ` para ${limiteTxt}` : ''}`, null],
  };
  const [nivel, titulo, detalhe] = mapa[ev] || ['info', `${quem}: ${ev.toLowerCase() || 'qualidade/limite atualizado'}`, null];
  await registrarEvento({
    wabaId, tipo: ev === 'DOWNGRADE' || ev === 'UPGRADE' ? 'limite' : 'qualidade', nivel, titulo, detalhe,
    payload: value, chave: `qualidade:${wabaId}:${so(value?.display_phone_number)}:${ev}:${limite || ''}:${diaChave(agora)}`,
  }, { numero });
}

/** message_template_status_update — entry.id = WABA. */
export async function tratarModelo(wabaId, value) {
  const ev = String(value?.event || '').toUpperCase();
  const nome = value?.message_template_name || value?.message_template_id || 'modelo';
  const numeros = await numerosDaWaba(wabaId);
  const numero = numeros.length === 1 ? numeros[0] : null;
  const onde = numero ? ` (${numero.rotulo || numero.numero})` : '';
  const motivo = [value?.reason, value?.other_info?.title, value?.other_info?.description].filter((x) => x && x !== 'NONE').join(' — ');
  const mapa = {
    PAUSED: ['medio', `Modelo "${nome}"${onde} PAUSADO pela Meta`, `Clientes reclamaram/bloquearam. Fica pausado algumas horas; se repetir, é desativado. Revise o texto e o público.${motivo ? ` Motivo: ${motivo}` : ''}`],
    DISABLED: ['alto', `Modelo "${nome}"${onde} DESATIVADO pela Meta`, `Não dá mais pra usar. Crie outro, com texto diferente, e reveja pra quem estava indo.${motivo ? ` Motivo: ${motivo}` : ''}`],
    FLAGGED: ['medio', `Modelo "${nome}"${onde} com qualidade baixa`, `Se continuar, a Meta pausa. Reduza o envio dele.${motivo ? ` Motivo: ${motivo}` : ''}`],
    REJECTED: ['medio', `Modelo "${nome}"${onde} recusado na análise`, motivo || 'Veja o motivo na tela de Modelos.'],
  };
  const [nivel, titulo, detalhe] = mapa[ev] || ['info', `Modelo "${nome}"${onde}: ${ev.toLowerCase()}`, motivo || null];
  await registrarEvento({
    wabaId, tipo: 'modelo', nivel, titulo, detalhe, payload: value,
    chave: `modelo:${wabaId}:${value?.message_template_id || nome}:${ev}:${diaChave(Date.now())}`,
  }, { numero });
}

/** Um `change` do webhook que é assunto de saúde? Trata e devolve true. */
export async function tratarAvisoDaMeta(field, wabaId, value) {
  try {
    if (field === 'account_update') { await tratarAccountUpdate(wabaId, value); return true; }
    if (field === 'phone_number_quality_update') { await tratarQualidade(wabaId, value); return true; }
    if (field === 'message_template_status_update') { await tratarModelo(wabaId, value); return true; }
    if (field === 'template_category_update') {
      const nome = value?.message_template_name || value?.message_template_id || 'modelo';
      const nova = String(value?.new_category || '').toUpperCase();
      await registrarEvento({
        wabaId, tipo: 'modelo', nivel: nova === 'MARKETING' ? 'medio' : 'info',
        titulo: `Modelo "${nome}" mudou de categoria: ${String(value?.previous_category || '?').toLowerCase()} → ${nova.toLowerCase() || '?'}`,
        detalhe: nova === 'MARKETING' ? 'Agora ele conta como MARKETING: custa mais e não sai por número restringido pra marketing.' : null,
        payload: value, chave: `categoria:${wabaId}:${value?.message_template_id || nome}:${nova}`,
      });
      return true;
    }
  } catch (e) {
    console.warn(`[meta-saude] ${field} falhou:`, e?.message);
    return true;
  }
  return false;
}

// ─── falhas e envios (sinais) ────────────────────────────────────────────────

/** statuses "failed" do webhook (value.metadata.phone_number_id = de onde saiu). */
export async function registrarFalhas(falhas) {
  const linhas = [];
  for (const f of falhas || []) {
    const codigo = Number(f?.codigo);
    if (!f?.phoneId || !CODIGOS_GUARDADOS.has(codigo)) continue;
    linhas.push({ phone_number_id: String(f.phoneId), tipo: 'falha', codigo, wamid: f.wamid ? `falha:${f.wamid}` : null });
  }
  if (!linhas.length) return 0;
  await rest('qs_meta_sinais?on_conflict=wamid', {
    method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: linhas,
  }).catch((e) => console.warn('[meta-saude] sinais de falha não gravados:', e?.message));

  const agora = Date.now();
  const numeros = await numerosDoQs();
  for (const phoneId of new Set(linhas.map((l) => l.phone_number_id))) {
    const numero = numeros.find((n) => n.phone_number_id === phoneId) || null;
    const quem = nomeDoNumero(numero);
    // Graves: avisa na primeira do dia.
    for (const l of linhas.filter((x) => x.phone_number_id === phoneId && CODIGOS_GRAVES[x.codigo])) {
      await registrarEvento({
        phoneId, tipo: 'falhas', nivel: 'alto', codigo: l.codigo,
        titulo: `${quem}: a Meta recusou mensagem por ${CODIGOS_GRAVES[l.codigo]} [${l.codigo}]`,
        detalhe: l.codigo === 131048
          ? 'A Meta está limitando este número por suspeita de spam. Pare disparos de marketing por ele hoje.'
          : l.codigo === 131031 ? 'A conta está bloqueada: nada sai. Peça revisão no WhatsApp Manager e reconecte depois.'
          : 'A Meta bloqueou envios por violação de política. Veja o WhatsApp Manager.',
        chave: `falha-grave:${phoneId}:${l.codigo}:${diaChave(agora)}`,
      }, { numero });
    }
    // Cansaço: conta as do dia.
    if (linhas.some((x) => x.phone_number_id === phoneId && CODIGOS_CANSACO.has(x.codigo))) {
      await checarCansaco(phoneId, numero, agora);
    }
  }
  return linhas.length;
}

async function contarSinais(phoneId, tipo, desdeMs, codigos = null) {
  let url = `qs_meta_sinais?select=id&phone_number_id=eq.${encodeURIComponent(phoneId)}&tipo=eq.${tipo}&criado_em=gte.${iso(desdeMs)}`;
  if (codigos) url += `&codigo=in.(${[...codigos].join(',')})`;
  const r = await rest(`${url}&limit=1000`).catch(() => []);
  return Array.isArray(r) ? r.length : 0;
}

async function checarCansaco(phoneId, numero, agora) {
  const qtd = await contarSinais(phoneId, 'falha', agora - 24 * HORA, CODIGOS_CANSACO);
  if (qtd < LIMITE_FALHAS_CANSACO) return;
  await registrarEvento({
    phoneId, tipo: 'falhas', nivel: 'medio', codigo: 131049,
    titulo: `${nomeDoNumero(numero)}: ${qtd} mensagens de marketing seguradas/recusadas em 24 h`,
    detalhe: 'A Meta está segurando marketing deste número (131049 = cliente recebendo marketing demais; 131050 = cliente pediu pra parar). É o sinal que vem ANTES da restrição. Diminua os disparos de marketing por este número hoje.',
    chave: `cansaco:${phoneId}:${diaChave(agora)}`,
  }, { numero });
}

/** Cada modelo de MARKETING que saiu (chamado por graph() depois do envio). */
export async function registrarEnvioMkt(phoneId, modelo, wamid) {
  await rest('qs_meta_sinais?on_conflict=wamid', {
    method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
    body: { phone_number_id: String(phoneId), tipo: 'envio_mkt', modelo: String(modelo || '').slice(0, 200), wamid: wamid ? `envio:${wamid}` : null },
  }).catch(() => {});
}

async function checarVolume(numero, agora) {
  const qtd = await contarSinais(numero.phone_number_id, 'envio_mkt', agora - 24 * HORA);
  if (qtd < LIMITE_ENVIOS_MKT) return;
  await registrarEvento({
    phoneId: numero.phone_number_id, tipo: 'volume', nivel: 'medio',
    titulo: `${nomeDoNumero(numero)}: ${qtd} modelos de marketing em 24 h`,
    detalhe: `Volume alto de marketing por um número só. O Hugo foi bloqueado em 25/11 depois de 162 envios em 30 h. Espalhe os disparos ou use o número do Marketing.`,
    chave: `volume:${numero.phone_number_id}:${diaChave(agora)}`,
  }, { numero });
}

// ─── trava ───────────────────────────────────────────────────────────────────

async function aplicarTrava(numero, trava, expiraMs, motivo) {
  // Sem data da Meta: trava por 7 dias; o vigia solta antes se a Meta disser que liberou.
  const ate = iso(expiraMs || Date.now() + 7 * 24 * HORA);
  const patch = trava === 'tudo'
    ? { travado_tudo_ate: ate, restricao_motivo: motivo }
    : { marketing_travado_ate: ate, restricao_motivo: motivo };
  await rest(`qs_wa_numeros_meta?phone_number_id=eq.${encodeURIComponent(numero.phone_number_id)}`, {
    method: 'PATCH', prefer: 'return=minimal', body: { ...patch, saude_em: iso(Date.now()) },
  }).catch((e) => console.warn('[meta-saude] trava não gravada:', e?.message));
  limparCacheNumeros();
}

// Categoria de cada modelo, por número (30 min).
const cacheCategorias = new Map();
async function categoriaDoModelo(phoneId, nome, lerModelos) {
  const hit = cacheCategorias.get(phoneId);
  let mapa = hit && Date.now() - hit.em < 30 * MIN ? hit.mapa : null;
  if (!mapa) {
    mapa = new Map();
    try {
      const r = await lerModelos(phoneId);
      for (const m of r?.modelos || []) mapa.set(String(m.nome), String(m.categoria || '').toUpperCase());
    } catch { /* sem categoria: não trava nem conta */ }
    cacheCategorias.set(phoneId, { em: Date.now(), mapa });
  }
  return mapa.get(String(nome)) || null;
}

/** Regra pura da trava (testável). */
export function motivoDaTrava(numero, categoria, agoraMs = Date.now()) {
  if (!numero) return null;
  const tudo = numero.travado_tudo_ate ? new Date(numero.travado_tudo_ate).getTime() : 0;
  const mkt = numero.marketing_travado_ate ? new Date(numero.marketing_travado_ate).getTime() : 0;
  if (tudo > agoraMs) {
    return `Este número está restringido pela Meta até ${dataBR(tudo)}: nenhum modelo sai por ele. Responda quem escreveu nas últimas 24h ou use outro número.`;
  }
  if (mkt > agoraMs && categoria === 'MARKETING') {
    return `Este número está restringido pela Meta para MARKETING até ${dataBR(mkt)}. Use um modelo de Utilidade, responda dentro das 24h ou mande pelo número do Marketing.`;
  }
  return null;
}

/**
 * Chamado por graph() antes de um POST de modelo. Devolve { bloqueio, categoria }.
 * Nunca lança: na dúvida, deixa passar (a Meta recusa do mesmo jeito).
 */
export async function conferirEnvioDeModelo(phoneId, nomeModelo, lerModelos) {
  try {
    const numero = (await numerosDoQs()).find((n) => n.phone_number_id === String(phoneId)) || null;
    const categoria = await categoriaDoModelo(String(phoneId), nomeModelo, lerModelos);
    return { bloqueio: motivoDaTrava(numero, categoria), categoria };
  } catch {
    return { bloqueio: null, categoria: null };
  }
}

// ─── vigia (cron) ────────────────────────────────────────────────────────────

const CHAVE_VIGIA = 'meta_saude_vigia';
const INTERVALO_VIGIA_MS = 20 * MIN;

/** Lê a saúde de cada número na Meta. `forcar` ignora o intervalo de 20 min. */
export async function vigiarSaude({ forcar = false } = {}) {
  const agora = Date.now();
  if (!forcar) {
    const r = await rest(`qs_settings?select=value&key=eq.${CHAVE_VIGIA}&limit=1`).catch(() => []);
    const ultimo = r?.[0]?.value?.em ? new Date(r[0].value.em).getTime() : 0;
    if (agora - ultimo < INTERVALO_VIGIA_MS) return { pulado: true };
  }
  await rest('qs_settings', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: { key: CHAVE_VIGIA, value: { em: iso(agora) }, updated_at: iso(agora) },
  }).catch(() => {});

  const { credenciaisDaMeta, graph } = await import('./_meta.js');
  const numeros = (await numerosDoQs(true)).filter((n) => n.status === 'conectado');
  const saida = [];
  for (const n of numeros) {
    try {
      const cr = await credenciaisDaMeta(n.phone_number_id);
      if (!cr?.token) continue;
      const j = await graph(`/${n.phone_number_id}?fields=quality_rating,messaging_limit_tier,health_status,status`, { token: cr.token, timeoutMs: 10_000 });
      saida.push(await compararSaude(n, j, agora));
    } catch (e) {
      saida.push({ phoneId: n.phone_number_id, erro: e?.message });
    }
    try { await checarVolume(n, agora); } catch { /* segue */ }
  }
  // Limpeza: sinais com mais de 30 dias.
  await rest(`qs_meta_sinais?criado_em=lt.${iso(agora - 30 * 24 * HORA)}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => {});
  limparCacheNumeros();
  return { numeros: saida };
}

/** Erros do health_status, achatados: [{ codigo, texto, solucao, nivel }]. */
export function errosDaSaude(health) {
  const out = [];
  for (const ent of Array.isArray(health?.entities) ? health.entities : []) {
    for (const e of Array.isArray(ent?.errors) ? ent.errors : []) {
      out.push({
        onde: String(ent.entity_type || '').toLowerCase(),
        codigo: e.error_code ?? null,
        texto: e.error_description || null,
        solucao: e.possible_solution || null,
      });
    }
  }
  return out;
}

/**
 * Erro de LIGAÇÃO (SIP/calling, códigos 138xxx) não é problema de mensagem.
 * 10/12: na 1ª leitura os 4 números vieram LIMITED só por "SIP não configurado"
 * — virou 4 alarmes falsos no #ti.
 */
export function ehErroDeLigacao(e) {
  const c = Number(e?.codigo);
  return (c >= 138000 && c < 139000) || /\b(calling|SIP)\b/i.test(String(e?.texto || ''));
}

/** O "pode enviar" que vale pra MENSAGEM: LIMITED/BLOCKED só por ligação conta como liberado. */
export function podeEnviarMensagem(pode, erros) {
  if (!pode || pode === 'AVAILABLE') return pode;
  const deMensagem = (erros || []).filter((e) => !ehErroDeLigacao(e));
  return (erros || []).length && !deMensagem.length ? 'AVAILABLE' : pode;
}

async function compararSaude(n, j, agora) {
  const qualidade = j?.quality_rating ? String(j.quality_rating).toUpperCase() : null;
  const limite = j?.messaging_limit_tier || null;
  const todos = errosDaSaude(j?.health_status);
  const pode = podeEnviarMensagem(j?.health_status?.can_send_message ? String(j.health_status.can_send_message).toUpperCase() : null, todos);
  const erros = todos.filter((e) => !ehErroDeLigacao(e));
  const patch = { qualidade, limite_tier: limite, pode_enviar: pode, saude_erros: erros.length ? erros : null, saude_em: iso(agora) };

  // Travas vencidas saem (e avisa que acabou).
  for (const [col, txt] of [['marketing_travado_ate', 'marketing'], ['travado_tudo_ate', 'modelos']]) {
    if (n[col] && new Date(n[col]).getTime() <= agora) {
      patch[col] = null;
      await registrarEvento({
        phoneId: n.phone_number_id, tipo: 'restricao_fim', nivel: 'info',
        titulo: `${nomeDoNumero(n)}: trava de ${txt} terminou`, chave: `fim:${n.phone_number_id}:${col}:${n[col]}`,
      }, { numero: n });
    }
  }
  if (!patch.marketing_travado_ate && !patch.travado_tudo_ate && !n.marketing_travado_ate && !n.travado_tudo_ate) patch.restricao_motivo = null;
  // A Meta diz BLOCKED: nada sai — trava tudo por 1 h (renova a cada leitura).
  if (pode === 'BLOCKED') {
    patch.travado_tudo_ate = iso(agora + HORA);
    patch.restricao_motivo = 'Meta: número bloqueado para enviar';
  }
  await rest(`qs_wa_numeros_meta?phone_number_id=eq.${encodeURIComponent(n.phone_number_id)}`, {
    method: 'PATCH', prefer: 'return=minimal', body: patch,
  }).catch((e) => console.warn('[meta-saude] foto do número não gravada:', e?.message));

  const quem = nomeDoNumero(n);
  // Voltou ao normal: "fecha" os avisos de saúde anteriores, pra uma recaída avisar de novo.
  if (pode === 'AVAILABLE' && n.pode_enviar && n.pode_enviar !== 'AVAILABLE') {
    const velhos = await rest(`qs_meta_saude?select=id,chave&tipo=eq.saude&phone_number_id=eq.${encodeURIComponent(n.phone_number_id)}&chave=like.saude:*&limit=50`).catch(() => []);
    for (const v of velhos || []) {
      await rest(`qs_meta_saude?id=eq.${v.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { chave: `fechado:${agora}:${v.chave}`.slice(0, 500) } }).catch(() => {});
    }
    await registrarEvento({
      phoneId: n.phone_number_id, tipo: 'saude', nivel: 'info',
      titulo: `${quem}: Meta voltou a liberar o envio normal`, chave: `liberado:${n.phone_number_id}:${agora}`,
    }, { numero: n });
  }
  // Qualidade piorou.
  if (qualidade && n.qualidade && (ORDEM_QUALIDADE[qualidade] ?? 3) < (ORDEM_QUALIDADE[String(n.qualidade).toUpperCase()] ?? 3)) {
    await registrarEvento({
      phoneId: n.phone_number_id, tipo: 'qualidade', nivel: qualidade === 'RED' ? 'alto' : 'medio',
      titulo: `${quem}: qualidade caiu para ${QUALIDADE_TXT[qualidade] || qualidade}`,
      detalhe: 'A nota sobe e desce pelos bloqueios, denúncias e mensagens ignoradas dos últimos 7 dias. Pare disparos de marketing por este número até voltar ao verde.',
      chave: `qualidade:${n.phone_number_id}:${qualidade}:${diaChave(agora)}`,
    }, { numero: n });
  }
  // Limite caiu.
  const ordemLim = Object.keys(LIMITE_TXT);
  if (limite && n.limite_tier && ordemLim.indexOf(limite) >= 0 && ordemLim.indexOf(limite) < ordemLim.indexOf(n.limite_tier)) {
    await registrarEvento({
      phoneId: n.phone_number_id, tipo: 'limite', nivel: 'alto',
      titulo: `${quem}: limite diário caiu para ${LIMITE_TXT[limite]} conversas novas/dia`,
      chave: `limite:${n.phone_number_id}:${limite}:${diaChave(agora)}`,
    }, { numero: n });
  }
  // Meta diz que o número não pode enviar normalmente.
  if (pode && pode !== 'AVAILABLE') {
    const assinatura = erros.map((e) => e.codigo).sort().join(',') || 'sem-codigo';
    await registrarEvento({
      phoneId: n.phone_number_id, tipo: 'saude', nivel: pode === 'BLOCKED' ? 'alto' : 'medio',
      titulo: `${quem}: Meta diz que o envio está ${pode === 'BLOCKED' ? 'BLOQUEADO' : 'LIMITADO'}`,
      detalhe: erros.length
        ? erros.map((e) => `• ${e.texto || 'sem descrição'}${e.codigo ? ` [${e.codigo}]` : ''}${e.solucao ? `\n  O que fazer: ${e.solucao}` : ''}`).join('\n')
        : 'Sem detalhe da Meta. Veja o WhatsApp Manager.',
      payload: j?.health_status || null,
      chave: `saude:${n.phone_number_id}:${pode}:${assinatura}`,
    }, { numero: n });
  }
  return { phoneId: n.phone_number_id, qualidade, limite, pode, erros: erros.length };
}

/** Pra tela: últimos eventos (de todos os números). */
export async function ultimosEventos(limite = 30) {
  return rest(`qs_meta_saude?select=id,phone_number_id,waba_id,tipo,nivel,titulo,detalhe,valido_ate,criado_em&order=criado_em.desc&limit=${Math.min(100, Number(limite) || 30)}`)
    .catch(() => []);
}
