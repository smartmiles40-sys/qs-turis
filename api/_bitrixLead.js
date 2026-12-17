// api/_bitrixLead.js
// -----------------------------------------------------------------------------
// LEAD QUE NASCE NO QS TAMBÉM NASCE NO BITRIX.
//
// O buraco (medido em 18/08): desde que a caixa oficial passou a criar card
// sozinha, 20 leads existiam só no QS — inclusive a "Paula". Eles entravam pela
// mensagem de WhatsApp, ganhavam dono e cadência, e o comercial não via nada no
// Bitrix. O plano anterior era um workflow no n8n; isto aqui não depende dele:
// fala direto com o Bitrix, no mesmo momento da criação.
//
// Onde o negócio nasce: funil 25 ("Pré-Vendas - Comercial"), etapa
// C25:PREPAYMENT_INVOIC ("Novo Lead - Aguardando resposta") — lido do portal, é
// exatamente onde caem os leads que já vêm de fora hoje.
//
// BEST-EFFORT, SEMPRE: se o Bitrix estiver fora, o lead entra no QS do mesmo
// jeito e fica sem vínculo (o mesmo estado de antes). Perder o atendimento por
// causa do CRM seria trocar um problema por um pior.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { waKey } from './_wa.js';

const FUNIL_PRE_VENDAS = 25;
const ETAPA_NOVO_LEAD = 'C25:PREPAYMENT_INVOIC';   // "Novo Lead - Aguardando resposta"
const ETAPA_REUNIAO_AGENDADA = 'C25:WON';          // "Reunião Agendada" (automação leva pro funil 0)
const CAMPO_PRIMEIRO_CONTATO = 'UF_CRM_1767799598309';  // "Primeiro contato Lead" (date)

function base() {
  return (process.env.BITRIX_WEBHOOK_BASE || '').trim().replace(/\/+$/, '');
}

export function bitrixConfigurado() {
  return !!base();
}

export async function bx(metodo, params = {}, timeoutMs = 8_000) {
  const url = `${base()}/${metodo}.json`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: ctrl.signal,
    });
    const j = await r.json().catch(() => null);
    if (j?.error) {
      const err = new Error(j.error_description || j.error);
      err.bitrix = j.error;
      throw err;
    }
    return j?.result;
  } finally {
    clearTimeout(timer);
  }
}

// ── Responsável: o dono do lead no QS vira o responsável no Bitrix ───────────
// O casamento é por E-MAIL (conferido em 18/08: bate para todos os SDRs,
// closers e gestor). Sem correspondente, o negócio nasce sem responsável — o
// Bitrix atribui ao dono do webhook, que é o comportamento de hoje.

let cacheUsuarios = null;   // { porEmail: Map, em: number }

export async function usuariosDoBitrix() {
  if (cacheUsuarios && Date.now() - cacheUsuarios.em < 10 * 60_000) return cacheUsuarios.porEmail;
  const porEmail = new Map();
  try {
    let start = 0;
    for (let i = 0; i < 10; i++) {
      const lista = await bx('user.get', { start, FILTER: { ACTIVE: true } });
      for (const u of (lista || [])) {
        const e = String(u.EMAIL || '').toLowerCase().trim();
        if (e) porEmail.set(e, u.ID);
      }
      if (!lista || lista.length < 50) break;
      start += 50;
    }
  } catch (e) {
    console.warn('[bitrix-lead] não consegui listar usuários:', e?.message);
  }
  // 18/11: o webhook atual não tem o escopo "user" (user.get → insufficient_scope),
  // então a lista vinha vazia e TODO card criado pelo QS nascia no dono do
  // webhook (usuário 23), fora do SDR/closer. Reserva: o mapa e-mail → id em
  // qs_settings.bitrix_usuarios (só completa o que o user.get não trouxe).
  try {
    const rows = await rest('qs_settings?select=value&key=eq.bitrix_usuarios&limit=1');
    const mapa = rows?.[0]?.value || {};
    for (const [e, id] of Object.entries(mapa)) {
      const k = String(e).toLowerCase().trim();
      if (k && id && !porEmail.has(k)) porEmail.set(k, String(id));
    }
  } catch (e) {
    console.warn('[bitrix-lead] não consegui ler qs_settings.bitrix_usuarios:', e?.message);
  }
  cacheUsuarios = { porEmail, em: Date.now() };
  return porEmail;
}

/**
 * O CAMINHO DE VOLTA (05/11): o responsável de um negócio do Bitrix → o
 * usuário do QS (mesmo casamento por e-mail). Só devolve SDR ou closer ATIVO —
 * gestor, admin, robô ou gente que saiu não recebe lead; aí quem chama cai no
 * rodízio. É o que faz "quem já foi atendido volta pra quem atendeu" valer
 * também para o cliente que o QS ainda não conhecia.
 */
export async function donoNoQsDoResponsavel(assignedById) {
  if (!assignedById) return null;
  try {
    let email = null;
    for (const [e, id] of await usuariosDoBitrix()) {
      if (String(id) === String(assignedById)) { email = e; break; }
    }
    if (!email) return null;
    const rows = await rest(
      `qs_users?select=id,name,role&email=ilike.${encodeURIComponent(email)}` +
      '&is_active=eq.true&role=in.(sdr,closer)&limit=1'
    );
    return rows?.[0] || null;
  } catch (e) {
    console.warn('[bitrix-lead] responsável do Bitrix sem par no QS:', e?.message);
    return null;
  }
}

/** Usuário do QS → id do usuário no Bitrix (casado por e-mail). null = sem par. */
export async function responsavelNoBitrix(ownerId) {
  if (!ownerId) return null;
  try {
    const rows = await rest(`qs_users?select=email&id=eq.${encodeURIComponent(ownerId)}&limit=1`);
    const email = String(rows?.[0]?.email || '').toLowerCase().trim();
    if (!email) return null;
    return (await usuariosDoBitrix()).get(email) ?? null;
  } catch {
    return null;
  }
}

// ── Contato ─────────────────────────────────────────────────────────────────

/**
 * Acha o contato pelo telefone; cria se não existir. Devolve o ID ou null.
 *
 * `contatoConhecido` é o atalho: quem já perguntou ao Bitrix (o wa-webhook,
 * pelo `procurarNegocioPorTelefone`) passa o id que achou e NÃO paga a busca de
 * novo. Antes esse id era descartado e a busca recomeçava aqui — com UM formato
 * de telefone só, enquanto a de lá tentava oito. Quando o Bitrix guardava o
 * número em outro formato (o caso listado em 18/08), o contato "não existia" e
 * nascia um DUPLICADO ao lado do original.
 */
async function acharOuCriarContato({ nome, telefone, email, contatoConhecido }) {
  if (contatoConhecido) return String(contatoConhecido);

  const fone = String(telefone || '').replace(/\D/g, '');
  if (fone) {
    try {
      // Mesma busca que o Bitrix usa pra apontar duplicado no painel — e com as
      // MESMAS variantes do procurarNegocioPorTelefone (com 55, sem 55, com e
      // sem o 9 do celular). O findbycomm aceita a lista inteira de uma vez.
      const dup = await bx('crm.duplicate.findbycomm', {
        entity_type: 'CONTACT', type: 'PHONE', values: variantesDeTelefone(telefone),
      });
      const achado = Array.isArray(dup?.CONTACT) ? dup.CONTACT[0] : null;
      if (achado) return achado;
    } catch (e) {
      console.warn('[bitrix-lead] busca de duplicado falhou (segue criando):', e?.message);
    }
  }
  try {
    return await bx('crm.contact.add', {
      fields: {
        NAME: nome || `WhatsApp ${fone.slice(-8)}`,
        ...(fone ? { PHONE: [{ VALUE: fone, VALUE_TYPE: 'WORK' }] } : {}),
        ...(email ? { EMAIL: [{ VALUE: email, VALUE_TYPE: 'WORK' }] } : {}),
        OPENED: 'Y',
      },
      params: { REGISTER_SONET_EVENT: 'N' },
    });
  } catch (e) {
    console.error('[bitrix-lead] criar contato:', e?.message);
    return null;
  }
}

// ── PERGUNTAR AO BITRIX ANTES DE CRIAR (Bruno, 20/08) ───────────────────────
//
// Quando um número desconhecido escreve na linha oficial, a pergunta certa não é
// "crio ou descarto?" — é "essa pessoa já existe lá?".
//
// A medição de 13/08 (docs/WHATSAPP-SEM-LEAD.md, 50 números reais) explica por
// quê: 13 deles JÁ ESTAVAM no Bitrix (cliente antigo do Comercial, pós-venda) e
// só 5 eram gente nova. Criar card pros 13 foi exatamente o que sujou o funil em
// 18/08. Achando o negócio que já existe, o lead nasce no QS AMARRADO nele:
// ninguém duplica e o cliente para de ficar invisível.
//
// O telefone é procurado em VÁRIOS formatos de propósito. "Cliente já cadastrado
// com telefone em outro formato" foi uma das causas listadas em 18/08 — o Bitrix
// guarda ora com 55, ora sem, ora com o 9 do celular, ora sem.

/** 55+DDD+9+8, 55+DDD+8, DDD+9+8 e DDD+8 — todas as formas plausíveis do mesmo número. */
export function variantesDeTelefone(raw) {
  const chave = waKey(raw);                    // DDD + 8 dígitos (ou "i:…" se for de fora)
  const cru = String(raw || '').replace(/\D/g, '');
  const fora = new Set();
  if (cru) fora.add(cru);
  if (chave && !chave.startsWith('i:')) {
    const ddd = chave.slice(0, 2);
    const oito = chave.slice(2);
    fora.add(`55${ddd}9${oito}`);
    fora.add(`55${ddd}${oito}`);
    fora.add(`${ddd}9${oito}`);
    fora.add(`${ddd}${oito}`);
  }
  return [...fora].slice(0, 8);   // o findbycomm aceita lista; 8 cobre tudo sem abusar
}

/**
 * Procura, pelo telefone, um contato e o negócio mais recente dele no Bitrix.
 *
 * Devolve SEMPRE um objeto, e a distinção importa mais do que parece:
 *
 *   { achou: true,  dealId, contatoId, deal }  → é cliente conhecido
 *   { achou: false }                           → perguntei, e não existe lá
 *   { indisponivel: true, motivo }             → NÃO CONSEGUI PERGUNTAR
 *
 * "Não existe" e "não consegui perguntar" nunca podem virar a mesma coisa. Se
 * o Bitrix cair e os dois se confundirem, o QS volta a criar card às cegas pra
 * todo mundo que escreve — exatamente a sujeira de 18/08, só que disfarçada de
 * indisponibilidade. Quem chama trata `indisponivel` como "não decide agora".
 *
 * Timeout curto de propósito: isto roda no caminho do webhook, que tem 10s no
 * total na Vercel. Bitrix lento não pode atrasar a entrada da mensagem.
 */
export async function procurarNegocioPorTelefone(phone, timeoutMs = 4_000) {
  if (!bitrixConfigurado()) return { indisponivel: true, motivo: 'sem BITRIX_WEBHOOK_BASE' };
  const valores = variantesDeTelefone(phone);
  if (!valores.length) return { achou: false };

  try {
    const dup = await bx('crm.duplicate.findbycomm', {
      entity_type: 'CONTACT', type: 'PHONE', values: valores,
    }, timeoutMs);
    const contatoId = Array.isArray(dup?.CONTACT) ? dup.CONTACT[0] : null;
    if (!contatoId) return { achou: false };

    // O negócio mais recente desse contato. Pode não ter nenhum (contato solto
    // no Bitrix): nesse caso devolvemos o contato mesmo assim, pra reaproveitar
    // no crm.deal.add em vez de criar um contato duplicado.
    let deal = null;
    try {
      const deals = await bx('crm.deal.list', {
        filter: { CONTACT_ID: contatoId },
        select: ['ID', 'TITLE', 'CATEGORY_ID', 'STAGE_ID', 'ASSIGNED_BY_ID', 'DATE_CREATE'],
        order: { DATE_CREATE: 'DESC' },
      }, timeoutMs);
      deal = (Array.isArray(deals) && deals[0]) || null;
    } catch (e) {
      console.warn('[bitrix-lead] negócios do contato:', e?.message);
    }

    return {
      achou: true,
      contatoId: String(contatoId),
      dealId: deal?.ID ? String(deal.ID) : null,
      deal,
    };
  } catch (e) {
    console.warn('[bitrix-lead] busca por telefone falhou:', e?.message);
    return { indisponivel: true, motivo: e?.message || 'erro no Bitrix' };
  }
}

// ── O negócio ───────────────────────────────────────────────────────────────

const UTM_BITRIX = { utm_source: 'UTM_SOURCE', utm_medium: 'UTM_MEDIUM', utm_campaign: 'UTM_CAMPAIGN', utm_content: 'UTM_CONTENT', utm_term: 'UTM_TERM' };

/** utm_* do lead → { UTM_SOURCE: … } (só os preenchidos). Puro. */
export function camposUtmBitrix(obj) {
  const out = {};
  for (const [k, campo] of Object.entries(UTM_BITRIX)) {
    const v = obj?.[k] == null ? '' : String(obj[k]).trim().slice(0, 255);
    if (v) out[campo] = v;
  }
  return out;
}

/**
 * Card que JÁ existia (lead que voltou): grava as UTMs só nos campos VAZIOS do
 * negócio — o primeiro toque não é sobrescrito. Best-effort, nunca levanta.
 */
export async function completarUtmNoNegocio(dealId, utm) {
  const campos = camposUtmBitrix(utm);
  if (!bitrixConfigurado() || !dealId || !Object.keys(campos).length) return false;
  try {
    const deal = await bx('crm.deal.get', { id: Number(dealId) });
    const vazios = Object.fromEntries(Object.entries(campos).filter(([c]) => !String(deal?.[c] || '').trim()));
    if (!Object.keys(vazios).length) return false;
    await bx('crm.deal.update', { id: Number(dealId), fields: vazios, params: { REGISTER_SONET_EVENT: 'N' } });
    return true;
  } catch (e) {
    console.warn(`[bitrix-lead] UTM no negócio ${dealId}:`, e?.message);
    return false;
  }
}

/**
 * Cria contato + negócio no Bitrix para um lead do QS e devolve o id do negócio.
 * Devolve null quando não deu — e isso NUNCA é motivo pra falhar a criação do
 * lead: quem chama trata como enfeite, não como requisito.
 */
export async function criarNegocioParaLead(lead) {
  if (!bitrixConfigurado() || !lead?.id) return null;

  const nome = lead.full_name || [lead.first_name, lead.last_name].filter(Boolean).join(' ') || null;
  const contatoId = await acharOuCriarContato({
    nome, telefone: lead.phone, email: lead.email, contatoConhecido: lead.bitrix_contato_id,
  });
  const assignedTo = await responsavelNoBitrix(lead.owner_id);

  const campos = {
    // 17/12: indicação aparece já no título do card (Bitrix e Kanban).
    TITLE: nome ? `${nome}${lead.indicado_por_nome ? ` · Indicação de ${lead.indicado_por_nome}` : ''}` : `WhatsApp ${String(lead.phone || '').slice(-8)}`,
    CATEGORY_ID: FUNIL_PRE_VENDAS,
    // Lead que já é GANHO no QS (reunião marcada) não pode nascer em "Novo Lead":
    // 18/11 a retentativa abriu 3 clientes de closer lá (56511/13/15). Ganho vai
    // pra "Reunião Agendada" — a automação do Bitrix leva pro funil dos closers.
    STAGE_ID: lead.status === 'ganho' ? ETAPA_REUNIAO_AGENDADA : ETAPA_NOVO_LEAD,
    TYPE_ID: 'SALE',
    CURRENCY_ID: 'BRL',
    OPENED: 'Y',
    ...(contatoId ? { CONTACT_ID: contatoId } : {}),
    ...(assignedTo ? { ASSIGNED_BY_ID: assignedTo } : {}),
    // Quando o cliente falou com a gente pela primeira vez — o QS sabe disso e o
    // Bitrix usa esse campo pra medir tempo de resposta.
    [CAMPO_PRIMEIRO_CONTATO]: String(lead.arrived_at || lead.created_at || new Date().toISOString()).slice(0, 10),
    // De onde veio, em texto: o comercial precisa saber que este card nasceu de
    // uma mensagem no WhatsApp e não de um formulário.
    COMMENTS: `Criado pelo QS a partir de ${lead.segment || 'contato no WhatsApp'}.` +
      (lead.phone ? ` Telefone: ${lead.phone}.` : ''),
    // UTMs (0354, links de agendamento do Marketing): campos PADRÃO do negócio,
    // os mesmos que o Dashboard lê. Só vai o que veio.
    ...camposUtmBitrix(lead),
  };

  try {
    const dealId = await bx('crm.deal.add', { fields: campos, params: { REGISTER_SONET_EVENT: 'N' } });
    return dealId ? String(dealId) : null;
  } catch (e) {
    console.error('[bitrix-lead] criar negócio:', e?.message);
    return null;
  }
}

/**
 * Escreve um comentário na timeline de um negócio.
 *
 * É o que leva a conversa de WhatsApp pro card (ver api/wa-bitrix-digest.js).
 * Devolve o id do comentário, ou null — nunca estoura: o resumo é enfeite pro
 * Comercial, e falhar aqui não pode derrubar o job nem o atendimento.
 */
/**
 * Põe o negócio no nome de um usuário do QS (casado pelo e-mail, como na
 * criação). Usada quando o card chega do Bitrix DEPOIS de o cliente já ter
 * marcado a ligação com um SDR: o card tem que estar com quem vai ligar.
 * Devolve { passado, motivo } e nunca levanta exceção.
 */
export async function passarNegocioPara(dealId, ownerId) {
  if (!bitrixConfigurado() || !dealId) return { passado: false, motivo: 'sem-bitrix' };
  const usuario = await responsavelNoBitrix(ownerId);
  if (!usuario) return { passado: false, motivo: 'usuario-sem-correspondente-no-bitrix' };
  try {
    await bx('crm.deal.update', { id: Number(dealId), fields: { ASSIGNED_BY_ID: usuario } });
    return { passado: true, usuario };
  } catch (e) {
    return { passado: false, motivo: e?.message || 'falha no crm.deal.update' };
  }
}

export async function comentarNoNegocio(dealId, texto, timeoutMs = 8_000) {
  if (!bitrixConfigurado() || !dealId || !texto) return null;
  try {
    const id = await bx('crm.timeline.comment.add', {
      fields: { ENTITY_ID: Number(dealId), ENTITY_TYPE: 'deal', COMMENT: texto },
    }, timeoutMs);
    return id ? String(id) : null;
  } catch (e) {
    console.warn(`[bitrix-lead] comentário no negócio ${dealId}:`, e?.message);
    return null;
  }
}

/**
 * "Novo Lead - Aguardando resposta" -> "Follow-up 1" (o 1º contato).
 *
 * Só anda quem AINDA está na primeira coluna: da 2ª vez em diante olha e não
 * faz nada, e nunca puxa pra trás um card que já avançou (Reunião, Ganho,
 * Perdido). Mora aqui (23/11) porque agora são dois a chamar: a atividade
 * concluída no QS (`/api/bitrix-sync`, evento primeiro-contato) e a ligação
 * marcada pelo cliente (`_ligacaoSdr.js`). Nunca lança.
 */
export const ETAPA_FOLLOW_UP_1 = 'C25:UC_271QUB';
export async function moverNovoLeadParaFollowUp(dealId, timeoutMs = 6_000) {
  if (!bitrixConfigurado() || !dealId) return { ok: false, code: 'not_configured' };
  let deal = null;
  try {
    deal = await bx('crm.deal.get', { id: Number(dealId) }, timeoutMs);
  } catch (e) {
    console.error('[bitrix-lead] crm.deal.get', dealId, ':', e?.message);
  }
  if (!deal) return { ok: false, code: 'bitrix-inacessivel' };
  if (String(deal.STAGE_ID || '') !== ETAPA_NOVO_LEAD) return { ok: true, code: 'ja_saiu_de_novo_lead' };
  try {
    await bx('crm.deal.update', {
      id: Number(dealId),
      fields: { STAGE_ID: ETAPA_FOLLOW_UP_1 },
      params: { REGISTER_SONET_EVENT: 'Y' },
    }, timeoutMs);
  } catch (e) {
    console.error('[bitrix-lead] mover pra Follow-up 1:', e?.message);
    return { ok: false, code: 'bitrix-recusou' };
  }
  return { ok: true, code: 'movido' };
}

/**
 * Cria o negócio e já grava o vínculo no lead. Usada logo depois que o QS cria
 * um lead sem `bitrix_id`. Devolve o id, ou null se não rolou.
 */
export async function vincularLeadAoBitrix(lead) {
  try {
    const dealId = await criarNegocioParaLead(lead);
    if (!dealId) return null;
    await rest(`qs_leads?id=eq.${encodeURIComponent(lead.id)}`, {
      method: 'PATCH',
      body: { bitrix_id: dealId },
      prefer: 'return=minimal',
    });
    console.log(`[bitrix-lead] lead ${lead.id} agora é o negócio ${dealId} no Bitrix`);
    return dealId;
  } catch (e) {
    console.warn('[bitrix-lead] vínculo falhou:', e?.message);
    return null;
  }
}

// ─── MOVER O NEGÓCIO QUANDO A REUNIÃO É MARCADA ──────────────────────────────
//
// Reunião marcada tira o negócio da PRÉ-VENDAS e joga no funil comercial: é lá
// que o closer trabalha. Sem isso o card fica parado no funil de prospecção,
// numa coluna de follow-up que ninguém mais vai tocar, e o comercial descobre a
// reunião pelo Google Calendar — ou não descobre.
//
// ONDE ELE VAI PARAR é configuração, não código (`qs_settings.bitrix_reuniao`):
//
//   { "categoria": 0, "etapa": "EXECUTING" }
//
// Os ids do Bitrix são opacos e não têm onde consultar sem entrar no portal —
// `GET /api/bitrix-etapas` (com o x-lead-secret) lista funil e coluna com nome
// e id. Medido em 08/09: o funil 0 se chama "Comercial 1 - Se tu for eu vou" e
// a coluna EXECUTING é "Reunião de Vendas".
//
// ⚠️ SEM CONFIGURAÇÃO, NÃO MOVE NADA. É de propósito: escrever a coluna errada
// aqui não dá erro nenhum — o negócio só vai parar num lugar que ninguém olha,
// que é exatamente o defeito que o `C25:NEW` já causou aqui (naquele funil ele
// se chama "Ajuste"). Melhor não mover do que mover pro lugar errado em massa.
//
// CATEGORY_ID e STAGE_ID vão SEMPRE juntos: mudar de funil sem mudar a coluna
// deixa o negócio num estado que o Bitrix aceita e a interface não sabe mostrar.
/**
 * crm.deal.update que também sabe TROCAR DE FUNIL.
 *
 * 04/11: o crm.deal.update IGNORA o CATEGORY_ID, calado: responde `true` e o
 * negócio fica onde estava. Foi assim que a reunião "movida" pro Comercial 1
 * continuou em Pré-Vendas › Novo Lead. Trocar de funil é pelo crm.item.update
 * (entityTypeId 2 = negócio), com categoryId e stageId juntos.
 *
 * Quando há troca de funil, relê o negócio e só devolve sucesso se ele estiver
 * mesmo no funil pedido — "o Bitrix respondeu ok" não basta mais.
 */
export async function atualizarNegocioComFunil(dealId, fields, timeoutMs = 8_000) {
  const id = Number(dealId);
  const { CATEGORY_ID, STAGE_ID, ...resto } = fields || {};
  if (CATEGORY_ID === undefined || CATEGORY_ID === null || CATEGORY_ID === '') {
    await bx('crm.deal.update', { id, fields, params: { REGISTER_SONET_EVENT: 'Y' } }, timeoutMs);
    return null;
  }
  const item = { categoryId: Number(CATEGORY_ID) };
  if (STAGE_ID) item.stageId = String(STAGE_ID);
  await bx('crm.item.update', { entityTypeId: 2, id, fields: item }, timeoutMs);
  if (Object.keys(resto).length) {
    await bx('crm.deal.update', { id, fields: resto, params: { REGISTER_SONET_EVENT: 'Y' } }, timeoutMs);
  }
  const d = await bx('crm.deal.get', { id }, 6_000);
  if (String(d?.CATEGORY_ID ?? '') !== String(CATEGORY_ID) || (STAGE_ID && String(d?.STAGE_ID) !== String(STAGE_ID))) {
    throw new Error(`o Bitrix aceitou, mas o negócio continua no funil ${d?.CATEGORY_ID ?? '?'} (coluna ${d?.STAGE_ID ?? '?'})`);
  }
  return d;
}

export async function moverNegocioParaReuniao(dealId, destino) {
  if (!bitrixConfigurado() || !dealId) return { movido: false, motivo: 'sem-bitrix' };
  if (!destino || destino.categoria == null || !destino.etapa) {
    return { movido: false, motivo: 'sem-destino-configurado' };
  }

  const categoria = Number(destino.categoria);
  const etapa = String(destino.etapa).trim();
  if (!Number.isInteger(categoria) || categoria < 0 || !etapa) {
    return { movido: false, motivo: 'destino-invalido' };
  }

  // A coluna tem que ser DO funil de destino. O Bitrix aceita a combinação
  // errada calada, e o negócio some da visão de todo mundo.
  const prefixo = categoria === 0 ? '' : `C${categoria}:`;
  if (prefixo && !etapa.startsWith(prefixo)) {
    return { movido: false, motivo: `etapa ${etapa} nao pertence ao funil ${categoria}` };
  }
  if (!prefixo && etapa.includes(':')) {
    return { movido: false, motivo: `etapa ${etapa} nao pertence ao funil padrao (0)` };
  }

  try {
    await atualizarNegocioComFunil(dealId, { CATEGORY_ID: categoria, STAGE_ID: etapa });
    return { movido: true, categoria, etapa };
  } catch (e) {
    return { movido: false, motivo: e?.message || 'falha no crm.deal.update' };
  }
}
