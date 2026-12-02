// api/bitrix-sync.js
// -----------------------------------------------------------------------------
// Rota serverless (Vercel): POST /api/bitrix-sync
// Sync QS → Bitrix, autenticado, DIRETO no Bitrix (sem n8n desde 03/11/2026).
//
// Por que existe: antes o navegador chamava o n8n DIRETO (VITE_N8N_SYNC_BASE no
// bundle + webhooks sem auth) — qualquer visitante podia extrair a URL e mover
// negócios no Bitrix. Depois virou um proxy pro n8n; desde o corte do n8n, todos
// os eventos falam com o Bitrix daqui mesmo (env BITRIX_WEBHOOK_BASE).
//
// Body (JSON): { "event": "perdido"|"ganho"|"reuniao"|"nota"|"primeiro-contato"|"reuniao-campos", "lead_id": uuid, ...payload }
//   O `bitrix_id` é resolvido AQUI a partir do lead_id (qs_leads via service
//   role) — o valor enviado pelo cliente é ignorado. Lead sem bitrix_id →
//   { success: false, code: "skipped_no_bitrix_id", pendente: true } (12/11:
//   antes era success:true — um "deu certo" falso pra uma atualização que não
//   chegou a lugar nenhum). O lead fica marcado como pendência de card.
//   Evento 'criar-card': cria/vincula o card do lead (api/_leadCardBitrix.js).
//   `ganho` e `reuniao` (o que o n8n fazia) moram em api/_bitrixSaida.js.
//
// Segurança (igual ao chatapp-send, fail-closed):
//   1. Servidor-a-servidor: header x-internal-secret = INTERNAL_API_SECRET.
//   2. Usuário logado no QS: Authorization: Bearer <access_token Supabase>.
//
// Env (Vercel): BITRIX_WEBHOOK_BASE (ex.: https://xxx.bitrix24.com.br/rest/23/token).
// Sem ela → responde { code: "not_configured" } e o front ignora.
// -----------------------------------------------------------------------------

import { rest, insert, segredoConfere } from './_supabaseAdmin.js';
import { TIPO_VENDA_EXPEDICAO } from './_etapaRealizada.js';
import { bx, comentarNoNegocio, bitrixConfigurado, moverNegocioParaReuniao, moverNovoLeadParaFollowUp } from './_bitrixLead.js';
import { gravarGanhoNoBitrix, enviarReuniaoDireto } from './_bitrixSaida.js';
import { deveLevarParaReuniao } from './_bitrixSaidaRegras.js';
import { garantirCardDoLead, marcarFalha } from './_leadCardBitrix.js';
import { coordenaSetor } from './_coordena.js';
import { comSentry } from './_sentry.js';

// 'primeiro-contato' (2026-07-28): o SDR conclui a 1ª atividade no QS e o negócio
// anda sozinho de "Novo lead" para "Follow-up 1" no Bitrix. Quem decide se move é
// o n8n (só move o que ainda está em Novo lead) — aqui é só o repasse.
// 'reuniao-campos' (2026-08-14): desfecho da reunião preenche os CAMPOS do
// negócio direto no Bitrix (datas, flags, SAL) — sem passar pelo n8n.
// 'criar-card' (12/11/2026): cria/vincula o negócio de um lead que ainda não
// tem card (botão "Tentar agora" da ficha e o cadastro manual). Mesma regra da
// rotina de nova tentativa — api/_leadCardBitrix.js.
const EVENTS = new Set(['perdido', 'ganho', 'reuniao', 'nota', 'primeiro-contato', 'reuniao-campos', 'criar-card']);

// ─── Desfecho da reunião → campos do negócio ─────────────────────────────────
// Mapeamento confirmado com o Bruno em 14/08, campo a campo, lido do portal via
// crm.deal.fields (o rótulo mora no formLabel — o userfield.list vem sem rótulo).
// Se um campo for RECRIADO no Bitrix, o UF_CRM_* muda: atualizar AQUI.
//
// Vai DIRETO ao Bitrix (env BITRIX_WEBHOOK_BASE, ex.:
// https://xxx.bitrix24.com.br/rest/23/token) em vez de pelo n8n: atualizar
// campo é um crm.deal.update de uma chamada — sem workflow pra importar, sem
// header de credencial pra divergir (a lição das 4 quebras de 07/08).
const CAMPO = {
  realizada_data:  'UF_CRM_1767825384035', // date  "Data da reunião realizada/Proposta enviada"
  realizada_flag:  'UF_CRM_1762283634897', // enum  "Reunião realizada?"
  no_show_data:    'UF_CRM_1767828211464', // date  "Data de No Show"
  no_show_texto:   'UF_CRM_1761758153832', // string "No Show?"
  reagendamento:   'UF_CRM_1785277621436', // date  "Reagendamento"
  meet_datahora:   'UF_CRM_1773943863374', // datetime "Data e hora do agendamento (Google Meet)"
  sal:             'UF_CRM_1785533874395', // enum  "SAL"
  tipo_venda:      'UF_CRM_1743296167520', // enum  "Tipo de venda" (2119 negócios usam)
  valor:           'OPPORTUNITY',          // double — o "Total" do card, campo nativo
  produto:         'UF_CRM_1773954690276', // string "Produto (Descritivo da Reunião)" (443 usam)
  desist_motivo:   'UF_CRM_1789683835018', // string "motivo da desistência" (obrigatório na coluna)
};

// ⚠️ ENUM DO BITRIX É STRING (medido 17/08 nos 671 negócios que já têm o campo:
// vêm como "761"/"763"/"803"). Mandando número, o crm.deal.update aceita a
// chamada e IGNORA o campo em silêncio — era por isso que a data gravava e
// "Reunião realizada?" ficava vazio em todo desfecho lançado pelo QS.
const OPCAO = {
  realizada_sim: '761',   // "Reunião realizada?" → Sim
  realizada_nao: '763',   // "Reunião realizada?" → Não
  sal_aceito:    '1427',  // "SAL" → Aceito
  sal_recusado:  '1429',  // "SAL" → Recusado
};

// Etapas do funil do CLOSER (categoria 0 — "Negociação #NNNNN"), lidas do portal
// em 17/08. O lead do QS aponta pra ESTE negócio (bitrix_id), não pro do funil 25
// de pré-vendas. Se uma etapa for recriada no Bitrix, o código muda: atualizar aqui.
const ETAPA = {
  negociacao:    'UC_YGG9JY',  // "Em Negociação"  — reunião de EXPEDIÇÃO realizada (02/12)
  cotacao:       'UC_3I8BDW',  // "Em cotação"     — reunião realizada de pacote/outros (02/12)
  no_show:       'UC_3Y96XD',  // "No-Show"
  reagendamento: 'UC_ANBZSL',  // "Reagendamento"  — separado do no-show a pedido do Bruno
  desistencia:   'UC_NV92A7',  // "Cancelamento/Desistência" (o Dashboard conta por ela)
};

// ─── O DESFECHO NUNCA PUXA O CARD PRA TRÁS (22/09) ───────────────────────────
// Antes o STAGE_ID ia sem olhar onde o card estava. Na noite de 21/09 os closers
// lançaram desfechos atrasados (a agenda trancada cobrava) e o QS tirou 12 cards
// de Perdidos / Em Emissão / Desistência e jogou em Em Negociação ou No-Show.
//
// A reunião só move o card enquanto ele está na parte do funil que É sobre
// reunião. Daqui pra frente (Oportunidade futura, Em Emissão, pagamento,
// contrato, venda, perdido, desistência) quem manda é o closer no Bitrix: o
// desfecho grava os fatos (data, "Reunião realizada?", SAL) e deixa a etapa.
// Ordem do funil 0 lida do portal em 22/09 (crm.status.list, SORT 10…130).
const ETAPAS_DA_REUNIAO = new Set([
  'NEW',                 // Leads - Qualificação
  'PREPAYMENT_INVOICE',  // SQL - Orçamentos e Propostas
  'EXECUTING',           // Reunião de Vendas
  ETAPA.negociacao,
  ETAPA.cotacao,
  ETAPA.reagendamento,
  ETAPA.no_show,
]);

// ─── PERDIDOS × CANCELAMENTO/DESISTÊNCIA (Bruno, 25/09) ──────────────────────
// "Cancelamento/Desistência" é SÓ de quem JÁ COMPROU e desistiu/cancelou.
// Negociação que não fechou — perdido do SDR, "não é SAL", ou desistência antes
// da compra — vai pra PERDIDOS. Até 25/09 toda desistência ia pra Cancelamento,
// e a coluna misturava venda cancelada com negociação perdida.
//
//   não comprou (reunião, negociação, oportunidade futura) → Perdidos (LOSE)
//   já comprou (Em emissão, Gerar pagamento, Envio de contrato) → Cancelamento
//   Venda realizada / Perdidos / Cancelamento → não mexe, só comenta
const ETAPA_PERDIDOS_CLOSER = 'LOSE';
const ETAPAS_NAO_COMPROU = new Set([
  ...ETAPAS_DA_REUNIAO,
  'UC_PV9OAM',  // Oportunidade futura
]);
const ETAPAS_JA_COMPROU = new Set([
  'UC_70BW8E',  // Em Emissão / Pix Expedição (conta como venda no Dashboard)
  'UC_IHT3PF',  // Gerar Pagamento
  'UC_FYJCD5',  // Envio de contrato
]);

/** Nome das etapas pro comentário no card (o time não lê "UC_70BW8E"). */
const NOME_ETAPA = {
  NEW: 'Leads - Qualificação', PREPAYMENT_INVOICE: 'SQL - Orçamentos e Propostas',
  EXECUTING: 'Reunião de Vendas', UC_YGG9JY: 'Em Negociação', UC_ANBZSL: 'Reagendamento',
  UC_3Y96XD: 'No-Show', UC_PV9OAM: 'Oportunidade futura', UC_70BW8E: 'Em Emissão / Pix Expedição',
  UC_IHT3PF: 'Gerar Pagamento', UC_FYJCD5: 'Envio de contrato', WON: 'Venda realizada',
  LOSE: 'Perdidos', UC_NV92A7: 'Cancelamento/Desistência',
};

/** Campos que só fazem sentido enquanto o card anda por causa da reunião. */
const CAMPOS_DE_ETAPA = new Set(['STAGE_ID', CAMPO.valor, CAMPO.tipo_venda]);

/**
 * Os campos que cada desfecho escreve. `d` = dados que o front mandou.
 *
 * Fluxo confirmado com o Bruno em 17/08, campo a campo contra o portal:
 *   realizada → data da reunião + valor + tipo da venda → etapa "Em Negociação"
 *   no_show   → data de no-show + valor + tipo da venda → etapa "No-Show"
 *   remarcada → data de reagendamento                    → etapa "Reagendamento"
 *   cancelada → NADA no Bitrix (só Google Agenda e QS)
 *
 * Valor e tipo só entram quando o closer preencheu — o filtro de vazios lá
 * embaixo tira o resto, pra nunca APAGAR um valor que já esteja no card.
 */
const CAMPOS_POR_DESFECHO = {
  // `sal` vai junto desde 22/09: antes o SAL era um segundo envio solto, e
  // quando um dos dois falhava o card ficava com a data e sem o SAL.
  realizada: (d) => ({
    [CAMPO.realizada_data]: d.data,
    [CAMPO.realizada_flag]: OPCAO.realizada_sim,
    [CAMPO.sal]: d.sal === 'aceito' ? OPCAO.sal_aceito : d.sal === 'recusado' ? OPCAO.sal_recusado : undefined,
    [CAMPO.valor]: d.valor,
    [CAMPO.tipo_venda]: d.tipo_venda,
    // 02/12: expedição → Em Negociação; pacote/outros → Em cotação (igual ao cartão do closer, 0448).
    STAGE_ID: (d.expedicao === true || String(d.tipo_venda ?? '') === TIPO_VENDA_EXPEDICAO) ? ETAPA.negociacao : ETAPA.cotacao,
  }),
  no_show: (d) => ({
    [CAMPO.no_show_data]: d.data,
    [CAMPO.no_show_texto]: 'Sim',
    [CAMPO.realizada_flag]: OPCAO.realizada_nao,
    [CAMPO.sal]: d.sal === 'aceito' ? OPCAO.sal_aceito : d.sal === 'recusado' ? OPCAO.sal_recusado : undefined,
    [CAMPO.valor]: d.valor,
    [CAMPO.tipo_venda]: d.tipo_venda,
    STAGE_ID: ETAPA.no_show,
  }),
  // Desistência (22/09): vai pra coluna própria com o motivo — antes virava só
  // um comentário de "perdido" e o card ficava onde estava (12 de 12).
  desistencia: (d) => ({
    [CAMPO.desist_motivo]: d.motivo,
    STAGE_ID: ETAPA.desistencia,
  }),
  remarcada: (d) => ({
    [CAMPO.reagendamento]: d.nova_data,
    [CAMPO.meet_datahora]: d.nova_data_hora,
    STAGE_ID: ETAPA.reagendamento,
  }),
  sal_aceito:   () => ({ [CAMPO.sal]: OPCAO.sal_aceito }),
  sal_recusado: () => ({ [CAMPO.sal]: OPCAO.sal_recusado }),
  // O QUE É A REUNIÃO ("Expedição Itália", "Pacote Japão/China/Coreia"). Sai no
  // AGENDAMENTO, não no desfecho: é a informação que o especialista precisa
  // ANTES de entrar na reunião. Não muda etapa nenhuma — só descreve o negócio.
  produto:      (d) => ({ [CAMPO.produto]: d.produto }),
};

/**
 * crm.deal.update direto no Bitrix. Timeout de 7s pela mesma regra do n8n
 * (fetch < maxDuration, senão a Vercel mata a função antes do abort).
 */
async function atualizarCamposBitrix(bitrixId, fields) {
  const base = (process.env.BITRIX_WEBHOOK_BASE || '').trim().replace(/\/+$/, '');
  if (!base) return { ok: false, code: 'not_configured' };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7_000);
  try {
    const r = await fetch(`${base}/crm.deal.update.json`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: bitrixId, fields }),
      signal: ctrl.signal,
    });
    const json = await r.json().catch(() => null);
    if (!r.ok || json?.error) {
      console.error('[bitrix-sync] crm.deal.update recusou:', r.status, json?.error_description || json?.error || '');
      return { ok: false, code: 'bitrix-recusou' };
    }
    return { ok: true };
  } catch (err) {
    console.error('[bitrix-sync] crm.deal.update:', err?.name === 'AbortError' ? 'timeout 7s' : err?.message);
    return { ok: false, code: 'bitrix-inacessivel' };
  } finally {
    clearTimeout(timer);
  }
}

// ─── 1º CONTATO, NOTA e PERDIDO: direto no Bitrix, sem passar pelo n8n ───────
//
// POR QUE SAÍRAM DO n8n (medição de produção em 24/08). Em 17 dias, os logs da
// Vercel acumularam 227 × "n8n respondeu 403 para primeiro-contato" e 257 ×
// "403 para nota" — enquanto `reuniao`, que sai do MESMO código com os MESMOS
// headers, passava (71 reuniões sincronizadas no período). Header igual com
// resultado diferente só tem uma explicação: quem atendia esses endereços não
// era o workflow que a gente editava, e sim uma cópia antiga registrada no
// mesmo path, com outra credencial.
//
// Foi o TERCEIRO modo de falha do mesmo elo em três semanas — credencial
// trocada (07/08), endereço disputado por dois workflows (24/08), e o nó
// `Config Nota` que descartava o corpo do webhook e quebrava o comentário
// mesmo quando a chamada entrava.
//
// Mover o card é um `crm.deal.get` + um `crm.deal.update`. Comentar é uma
// chamada. Nada disso precisa de workflow — e sem workflow não existe header
// pra divergir nem path pra disputar. É a mesma decisão (e o mesmo caminho) que
// o `reuniao-campos` já usava desde 14/08.
//
// `ganho` e `reuniao` ficaram no n8n até 03/11, quando o n8n foi cortado: o
// ganho segue sem mudar de coluna (STAGE_GANHO continua vazio, agora em
// api/_bitrixSaidaRegras.js) e a reunião lê o catálogo de campos (0042), que
// passou a ser alimentado pelo /api/bitrix-catalogo (cron).
const PRE_VENDAS = {
  novo_lead:  'C25:PREPAYMENT_INVOIC',  // "Novo Lead - Aguardando resposta"
  follow_up1: 'C25:UC_271QUB',          // "Follow-up 1"
  perdido:    'C25:LOSE',               // "Leads perdidos"
  categoria:  '25',                     // funil "Pré-Vendas - Comercial"
};

/** Lê o negócio no Bitrix. `null` = recusou ou não existe (nunca estoura). */
async function lerNegocio(bitrixId) {
  try {
    return (await bx('crm.deal.get', { id: Number(bitrixId) }, 6_000)) || null;
  } catch (err) {
    console.error('[bitrix-sync] crm.deal.get', bitrixId, ':', err?.message);
    return null;
  }
}

/**
 * O 1º contato move o card de "Novo Lead" para "Follow-up 1".
 *
 * A regra é a MESMA do n8n, copiada intacta: só anda quem AINDA está na
 * primeira coluna. Não existe contador nem flag — da 2ª atividade em diante o
 * evento chega, olha e não faz nada. É isso que torna o disparo idempotente e
 * impede o robô de puxar PRA TRÁS um negócio que já avançou (Reunião, Ganho,
 * Perdido). A regra mora em `_bitrixLead.js` desde 23/11 (a ligação marcada
 * pelo cliente também move).
 */
function moverPrimeiroContato(bitrixId) {
  return moverNovoLeadParaFollowUp(bitrixId);
}

/**
 * Perdido: manda o card pra "Leads perdidos" e diz por quê.
 *
 * A GUARDA DE FUNIL importa. `C25:LOSE` só existe dentro do funil 25. Mandar
 * essa etapa pra um negócio de OUTRO funil (o do closer, por exemplo) arrasta o
 * card pra fora do lugar onde o time trabalha — some do kanban de quem estava
 * cuidando dele. Fora do 25, a perda vira só um comentário na timeline, que é
 * informação sem estrago.
 */
// Exportada porque a Glória também marca lead como perdido (api/_gloria.js) e
// duplicar o mapa de etapas do funil 25 é como os dois lados divergem.
export async function moverParaPerdido(bitrixId, motivo) {
  const deal = await lerNegocio(bitrixId);
  if (!deal) return { ok: false, code: 'bitrix-inacessivel' };

  const noFunil25 = String(deal.CATEGORY_ID ?? '') === PRE_VENDAS.categoria;
  // Funil do closer (25/09): negociação que não chegou à compra também vai pra
  // Perdidos. Card que já comprou não é "perdido" — fica e ganha comentário.
  const etapaAtual = String(deal.STAGE_ID || '');
  const noCloserSemCompra = String(deal.CATEGORY_ID ?? '') === '0' && ETAPAS_NAO_COMPROU.has(etapaAtual);
  const destino = noFunil25 ? PRE_VENDAS.perdido : noCloserSemCompra ? ETAPA_PERDIDOS_CLOSER : null;
  if (destino && etapaAtual !== destino) {
    try {
      await bx('crm.deal.update', {
        id: Number(bitrixId),
        fields: { STAGE_ID: destino },
        params: { REGISTER_SONET_EVENT: 'Y' },
      }, 6_000);
    } catch (err) {
      console.error('[bitrix-sync] mover pra Perdido:', err?.message);
      return { ok: false, code: 'bitrix-recusou' };
    }
  }

  await comentarNoNegocio(bitrixId,
    `❌ Lead marcado como PERDIDO no QS.\nMotivo: ${motivo || 'não informado'}` +
    (destino ? '' : `\n(a coluna não foi alterada: o card está em "${NOME_ETAPA[etapaAtual] || etapaAtual}")`),
    6_000);
  return { ok: true, code: destino ? 'movido' : 'so_comentario' };
}

/**
 * Carimba no lead o último evento de funil já espelhado no Bitrix.
 *
 * Reaproveita `qs_leads.bitrix_status_synced`, criada pela 0006 pro modelo
 * antigo de polling e sem uso desde que o sync virou por evento. Serve a duas
 * coisas: (1) o 1º contato de um lead já espelhado nem consulta o Bitrix, o que
 * mata a rajada da conclusão em lote — que dispara um evento POR TAREFA num
 * CRM que aceita ~2 req/s; (2) dá pra CONTAR quantos leads o robô moveu, que
 * era exatamente o que faltava: o caminho antigo não escrevia nada de volta, e
 * por isso ninguém percebeu 17 dias de 403.
 */
async function marcarFunilSincronizado(leadId, valor) {
  try {
    await rest(`qs_leads?id=eq.${encodeURIComponent(leadId)}`, {
      method: 'PATCH', body: { bitrix_status_synced: valor }, prefer: 'return=minimal',
    });
  } catch (err) {
    console.warn('[bitrix-sync] não deu pra marcar o lead', leadId, ':', err?.message);
  }
}

/** Deixa no histórico do lead o rastro de que o card andou (best-effort). */
async function anotarNoLead(leadId, corpo, tags) {
  try {
    await insert('qs_notes', { lead_id: leadId, author_id: null, body: corpo, tags }, { returning: false });
  } catch (err) {
    console.warn('[bitrix-sync] nota do movimento falhou (segue):', err?.message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Devolve o ID do usuário autenticado (ou null). Antes esta função devolvia um
 * BOOLEANO e a identidade era jogada fora — então qualquer pessoa logada movia
 * o negócio de QUALQUER lead no Bitrix, inclusive marcando como ganho/perdido o
 * lead de outro SDR. Precisamos do id para checar a posse mais abaixo.
 */
async function getSupabaseUserId(authHeader) {
  const jwt = String(authHeader || '').replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return null;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5_000);
  try {
    const r = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${jwt}` },
      signal: ctrl.signal,
    });
    if (!r.ok) return null;
    const user = await r.json();
    return (user && user.id) || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Este usuário pode mexer neste lead? Mesma regra da RLS (0007/0022).
 *
 * Recebe o lead JÁ LIDO. Antes esta função buscava `qs_leads` por conta própria
 * e o handler buscava a MESMA linha logo depois pro `bitrix_id` — duas idas ao
 * PostgREST pro mesmo lead, numa rota que tinha 10s no total. O
 * "Task timed out after 10 seconds" apareceu 360 vezes em agosto, com esta rota
 * na lista.
 */
async function podeMexerNoLead(userId, lead, leadId) {
  const users = await rest(`qs_users?select=role,setores,coordena,is_active&id=eq.${encodeURIComponent(userId)}&limit=1`);
  const user = (Array.isArray(users) && users[0]) || null;
  if (!user || user.is_active === false) return { ok: false, reason: 'usuario-invalido' };
  if (!lead) return { ok: false, reason: 'lead-inexistente' };
  if (user.role === 'admin' || user.role === 'gestor' || user.role === 'closer' || coordenaSetor(user, 'comercial')) return { ok: true };
  if (lead.owner_id === userId || lead.owner_id == null) return { ok: true };

  // A SDR QUE ACOMPANHOU O LEAD (22/09). Marcar reunião TRANSFERE o lead pro
  // closer — e daí em diante toda ação dela no Bitrix era recusada aqui. Só que
  // é ela quem confirma a reunião e, muitas vezes, lança o desfecho: desde 01/09
  // foram 27 desfechos lançados por SDR, os 27 recusados, e o card ficou sem
  // "Reunião realizada?" nem SAL. Passa quem já foi dona (handover) ou marcou
  // uma reunião deste lead — as duas regras cobriam os 27. SDR estranha ao lead
  // continua barrada, que é o motivo de esta checagem existir.
  const id = encodeURIComponent(leadId);
  const u = encodeURIComponent(userId);
  const [foiDona, marcou] = await Promise.all([
    rest(`qs_handovers?select=id&lead_id=eq.${id}&from_user_id=eq.${u}&limit=1`).catch(() => []),
    rest(`qs_meetings?select=id&lead_id=eq.${id}&owner_id=eq.${u}&limit=1`).catch(() => []),
  ]);
  if ((Array.isArray(foiDona) && foiDona.length) || (Array.isArray(marcou) && marcou.length)) return { ok: true };
  return { ok: false, reason: 'lead-de-outro-sdr' };
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, error: 'Use POST' });
  }

  // Autorização SEMPRE exigida (fail-closed).
  const secret = process.env.INTERNAL_API_SECRET;
  const bySecret = segredoConfere(req.headers['x-internal-secret'], secret);
  const userId = bySecret ? null : await getSupabaseUserId(req.headers['authorization']);
  if (!bySecret && !userId) {
    return res.status(401).json({ success: false, error: 'Não autorizado' });
  }

  const body = typeof req.body === 'string' ? safeJson(req.body) : req.body || {};
  const { event, ...payload } = body;
  if (!EVENTS.has(event)) {
    return res.status(400).json({ success: false, error: 'event inválido (perdido|ganho|reuniao|nota|primeiro-contato|reuniao-campos|criar-card)' });
  }

  // bitrix_id NUNCA vem do cliente (auditoria 2026-07-14): qualquer usuário
  // logado podia apontar o evento pra um deal ARBITRÁRIO do Bitrix. Agora o
  // servidor resolve o bitrix_id a partir do lead_id, na fonte da verdade
  // (qs_leads, via service_role), e ignora o que veio no payload.
  const leadId = String(payload.lead_id || '').trim();
  if (!UUID_RE.test(leadId)) {
    return res.status(400).json({ success: false, error: 'lead_id inválido (esperado UUID)' });
  }

  // A correção de 14/07 fechou o bitrix_id (o servidor resolve), mas o lead_id
  // continuava livre: um SDR podia marcar como ganho/perdido no Bitrix o negócio
  // de um lead que não é dele — e forjar closed_value junto. Agora a posse é
  // conferida no banco, com a mesma regra da RLS. O caminho do segredo interno
  // (n8n) segue sem essa checagem, de propósito: lá não existe "usuário".
  // UMA leitura do lead atende os três usos: a posse, o bitrix_id e a marca do
  // funil. Eram duas antes, pro mesmo lead, na mesma requisição.
  let lead = null;
  try {
    const rows = await rest(
      `qs_leads?select=*&id=eq.${encodeURIComponent(leadId)}&limit=1`
    );
    lead = (rows && rows[0]) || null;
  } catch (err) {
    console.error('[bitrix-sync] falha ao ler o lead', leadId, ':', err?.message);
    return res.status(502).json({ success: false, error: 'Falha ao consultar o lead' });
  }

  if (userId) {
    let posse;
    try {
      posse = await podeMexerNoLead(userId, lead, leadId);
    } catch (err) {
      console.error('[bitrix-sync] falha ao checar posse do lead', leadId, ':', err?.message);
      return res.status(502).json({ success: false, error: 'Falha ao validar o lead' });
    }
    if (!posse.ok) {
      console.warn('[bitrix-sync] recusado:', userId, '→', leadId, `(${posse.reason})`);
      const status = posse.reason === 'lead-inexistente' ? 404 : 403;
      return res.status(status).json({ success: false, error: 'Sem acesso a este lead', motivo: posse.reason });
    }
  }

  // ── Criar/vincular o card do lead (12/11/2026) ────────────────────────────
  // "Tentar agora" na ficha e o cadastro manual. A posse já foi conferida acima.
  if (event === 'criar-card') {
    if (lead?.bitrix_id) {
      return res.status(200).json({ success: true, code: 'ja_tinha', bitrix_id: String(lead.bitrix_id) });
    }
    const r = await garantirCardDoLead(leadId, { origem: userId ? 'manual' : 'servidor' })
      .catch((e) => ({ resultado: 'falhou', motivo: e?.message || 'erro' }));
    if (r.resultado === 'criado' || r.resultado === 'vinculado' || r.resultado === 'ja_tinha') {
      return res.status(200).json({ success: true, code: r.resultado, bitrix_id: r.bitrixId || null, motivo: r.motivo || null });
    }
    if (r.resultado === 'so_qs') return res.status(200).json({ success: false, code: 'so_qs', error: 'Lead de resgate: fica só no QS e não é enviado ao Bitrix.' });
    if (r.resultado === 'desligado') return res.status(200).json({ success: false, code: 'not_configured', error: r.motivo });
    if (r.resultado === 'ocupado') return res.status(409).json({ success: false, code: 'ocupado', error: 'Já estou criando o card deste lead — confira em alguns segundos.' });
    if (r.resultado === 'inexistente') return res.status(404).json({ success: false, error: 'Esse lead não existe mais no QS.' });
    return res.status(502).json({ success: false, code: 'falhou', error: r.motivo || 'O Bitrix não criou o negócio.' });
  }

  const serverBitrixId = (lead && lead.bitrix_id) || null;
  if (!serverBitrixId) {
    // SUCESSO FALSO, CORRIGIDO (12/11/2026). Antes respondia success:true e
    // quem disparou achava que o Bitrix tinha recebido. Lead sem card é uma
    // PENDÊNCIA: devolve erro claro (o code continua o mesmo — a tela e o
    // agenda-reparo já sabem ler) e garante a marca no lead, pra rotina de
    // nova tentativa criar o card. O evento em si NÃO fica guardado: depois
    // que o card nascer, quem disparou precisa reenviar (o desfecho da reunião
    // tem botão de reenvio; perdido/ganho o espelho da etapa resolve).
    if (lead && lead.bitrix_card_status === 'so_qs') {
      // Resgate: vive só no QS por decisão (12/11). Não é pendência.
      return res.status(200).json({
        success: false, code: 'skipped_no_bitrix_id', soQs: true,
        error: 'Lead de resgate: fica só no QS e não é enviado ao Bitrix.',
      });
    }
    if (lead && !lead.bitrix_card_status) {
      await marcarFalha(leadId, `uma atualização (${event}) não foi pro Bitrix porque o lead não tem card`, 0);
    }
    return res.status(200).json({
      success: false,
      code: 'skipped_no_bitrix_id',
      pendente: true,
      error: 'Este lead ainda não tem card no Bitrix — a atualização não foi enviada. O QS vai criar o card; depois reenvie.',
    });
  }
  payload.bitrix_id = serverBitrixId; // sobrescreve qualquer valor do cliente

  // ── Desfecho de reunião → campos do negócio (caminho direto, sem n8n) ──────
  if (event === 'reuniao-campos') {
    const monta = CAMPOS_POR_DESFECHO[String(payload.desfecho || '')];
    if (!monta) {
      return res.status(400).json({ success: false, error: 'desfecho inválido (realizada|no_show|remarcada|desistencia|sal_aceito|sal_recusado)' });
    }
    // Só entra no update o que veio preenchido — mandar undefined pro Bitrix
    // apagaria o valor que está lá.
    const fields = Object.fromEntries(
      Object.entries(monta(payload)).filter(([, v]) => v !== undefined && v !== null && v !== '')
    );
    if (payload.desfecho === 'desistencia' && !fields[CAMPO.desist_motivo]) {
      return res.status(400).json({ success: false, error: 'desistência sem motivo' });
    }

    // Quem mexe em ETAPA olha antes onde o card está (ver ETAPAS_DA_REUNIAO).
    let etapaMantida = null;
    if ('STAGE_ID' in fields) {
      const deal = await lerNegocio(serverBitrixId);
      if (!deal) return res.status(502).json({ success: false, error: 'bitrix-inacessivel' });
      const atual = String(deal.STAGE_ID || '');
      const noCloser = String(deal.CATEGORY_ID ?? '') === '0';
      if (payload.desfecho === 'desistencia' && noCloser) {
        // O destino depende de ter havido compra (ver ETAPAS_JA_COMPROU).
        fields.STAGE_ID = ETAPAS_JA_COMPROU.has(atual) ? ETAPA.desistencia : ETAPA_PERDIDOS_CLOSER;
      }
      const podeMover = noCloser && (
        payload.desfecho === 'desistencia'
          ? ETAPAS_NAO_COMPROU.has(atual) || ETAPAS_JA_COMPROU.has(atual)
          : ETAPAS_DA_REUNIAO.has(atual)
      );
      if (!podeMover) {
        etapaMantida = atual || '(sem etapa)';
        for (const c of CAMPOS_DE_ETAPA) delete fields[c];
      } else if (atual === fields.STAGE_ID) {
        delete fields.STAGE_ID;
      }
      // Valor e tipo da venda: o QS só PREENCHE, nunca corrige o card. Em 7
      // cards de setembro o closer já tinha acertado o total no Bitrix (34.990
      // no card × 35.000 no QS) — um reenvio desfaria a correção dele.
      if (Number(deal.OPPORTUNITY) > 0) delete fields[CAMPO.valor];
      if (deal[CAMPO.tipo_venda]) delete fields[CAMPO.tipo_venda];
    }

    if (Object.keys(fields).length) {
      const r = await atualizarCamposBitrix(serverBitrixId, fields);
      if (!r.ok && r.code === 'not_configured') {
        return res.status(200).json({ success: false, code: 'not_configured' });
      }
      if (!r.ok) return res.status(502).json({ success: false, error: r.code });
    } else if (!etapaMantida) {
      return res.status(400).json({ success: false, error: 'nenhum campo a atualizar' });
    }

    // Etapa preservada: fica escrito no card o porquê, pra ninguém achar que o
    // desfecho não chegou. Best-effort — o que importava (os fatos) já foi.
    if (etapaMantida) {
      await comentarNoNegocio(serverBitrixId,
        `ℹ️ QS Turis: desfecho "${({ realizada: 'Realizada', no_show: 'No-show', remarcada: 'Reagendamento', desistencia: 'Desistência' })[payload.desfecho] || payload.desfecho}" registrado, mas a etapa NÃO foi alterada — ` +
        `o card já estava em "${NOME_ETAPA[etapaMantida] || etapaMantida}"` +
        (payload.desfecho === 'desistencia' && payload.motivo ? `.\nMotivo da desistência: ${payload.motivo}` : '.'),
        6_000);
    }
    return res.status(200).json({ success: true, code: etapaMantida ? 'etapa_mantida' : 'atualizado' });
  }

  // ── Tudo direto no Bitrix (o n8n foi cortado em 03/11) ────────────────────
  // Sem BITRIX_WEBHOOK_BASE é integração desligada: no-op declarado, o front
  // não mostra erro (o mesmo contrato do antigo "sem N8N_SYNC_BASE").
  if (!bitrixConfigurado()) {
    return res.status(200).json({ success: false, code: 'not_configured' });
  }

  if (event === 'nota') {
    const corpo = String(payload.body || '').trim();
    if (!corpo) return res.status(400).json({ success: false, error: 'nota sem corpo' });
    const id = await comentarNoNegocio(serverBitrixId, `📝 QS Turis: ${corpo}`, 6_000);
    return id
      ? res.status(200).json({ success: true, code: 'comentado' })
      : res.status(502).json({ success: false, error: 'bitrix-recusou' });
  }

  if (event === 'primeiro-contato') {
    // Lead já espelhado nem consulta o Bitrix: é o que segura a rajada da
    // conclusão em lote (um evento por tarefa) num CRM de ~2 req/s.
    if (lead.bitrix_status_synced) {
      return res.status(200).json({ success: true, code: 'ja_espelhado' });
    }
    const r = await moverPrimeiroContato(serverBitrixId);
    if (!r.ok) return res.status(502).json({ success: false, error: r.code });

    if (r.code === 'movido') {
      await comentarNoNegocio(serverBitrixId,
        '🤖 1º CONTATO FEITO (QS Turis) — negócio movido de "Novo Lead" para "Follow-up 1".' +
        `\nCanal: ${payload.canal || '-'}` +
        `\nDesfecho: ${payload.desfecho || '-'}` +
        `\nSDR: ${payload.sdr || '-'}`,
        6_000);
      await anotarNoLead(leadId,
        '🤖 Bitrix: card movido de "Novo Lead" para "Follow-up 1" (1º contato).',
        ['bitrix', 'primeiro-contato']);
    }
    // Carimba inclusive quando o card já tinha saído da coluna: a resposta do
    // Bitrix não muda, e perguntar de novo a cada atividade é desperdício.
    await marcarFunilSincronizado(leadId, 'primeiro-contato');
    return res.status(200).json({ success: true, code: r.code });
  }

  if (event === 'perdido') {
    const r = await moverParaPerdido(serverBitrixId, payload.loss_reason);
    if (!r.ok) return res.status(502).json({ success: false, error: r.code });
    await marcarFunilSincronizado(leadId, 'perdido');
    return res.status(200).json({ success: true, code: r.code });
  }

  if (event === 'ganho') {
    // Valor e nome saem do BANCO, não do navegador: o front grava status e
    // closed_value no lead ANTES de disparar o evento (LeadDetailPage), e o
    // valor vindo do cliente era justamente o que dava pra forjar.
    const r = await gravarGanhoNoBitrix({
      bitrixId: serverBitrixId,
      closedValue: lead.closed_value ?? payload.closed_value,
      fullName: lead.full_name || payload.full_name,
    }, { timeoutMs: 7_000 });
    if (!r.ok) return res.status(502).json({ success: false, error: r.code });
    await marcarFunilSincronizado(leadId, 'ganho');
    return res.status(200).json({ success: true, code: r.code });
  }

  // reuniao
  const r = await enviarReuniaoDireto({ ...payload, lead_id: leadId }, { timeoutMs: 7_000 });
  if (!r.ok) return res.status(r.status || 502).json({ success: false, error: r.erro || 'bitrix-recusou' });
  // Campos gravados → o card sai da Pré-Vendas (o que o n8n fazia até 03/11).
  // Best-effort: os campos já estão no card; falhar aqui não vira erro da reunião.
  const mv = await levarParaReuniao(serverBitrixId);
  return res.status(200).json({
    success: true, code: 'gravado',
    nao_preenchidos: r.resposta?.nao_preenchidos || [],
    funil: mv.movido ? `movido para ${mv.etapa} (funil ${mv.categoria})` : `não mudou (${mv.motivo})`,
  });
}

/** Pré-Vendas → coluna de reunião configurada. Ver deveLevarParaReuniao. */
async function levarParaReuniao(bitrixId) {
  try {
    const rows = await rest('qs_settings?select=value&key=eq.bitrix_reuniao&limit=1');
    const destino = rows?.[0]?.value ?? null;
    const decisao = deveLevarParaReuniao(await lerNegocio(bitrixId), destino);
    if (!decisao.mover) return { movido: false, motivo: decisao.motivo };
    const mv = await moverNegocioParaReuniao(bitrixId, destino);
    if (mv.movido) console.log(`[bitrix-sync] reunião: negócio ${bitrixId} → ${mv.etapa} (funil ${mv.categoria})`);
    else console.warn(`[bitrix-sync] reunião: negócio ${bitrixId} não mudou de funil:`, mv.motivo);
    return mv;
  } catch (err) {
    console.warn('[bitrix-sync] reunião: não deu pra mover o negócio', bitrixId, ':', err?.message);
    return { movido: false, motivo: err?.message || 'falhou' };
  }
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return {}; }
}

export default comSentry(handler);
