// api/closer.js
// -----------------------------------------------------------------------------
// ÁREA DO CLOSER (0174–0176, 22/10/2026) — o que precisa de servidor.
//
//   POST { acao: 'espelhar', negocioId }
//        → a ETAPA do cartão (qualquer uma, 0205) e o valor vão pro Bitrix:
//          crm.deal.update do negócio do lead (qs_leads.bitrix_id), na coluna
//          de MESMO NOME do funil em que o card está. "Tudo vai ser feito
//          dentro do QS e depois vai pro Bitrix" (Bruno, 26/10).
//   GET  ?acao=cron-bitrix (Vercel Cron, Bearer CRON_SECRET, a cada 10 min)
//        + 1x/hora relê no ZapSign os contratos enviado/visualizado (&contratos=1 força e só faz isso)
//        → reenvia os cartões com bitrix_status = 'pendente' (a reunião move
//          o cartão no banco; é o cron que leva isso pro Bitrix) e, 1x por
//          hora cada, os que ficaram em 'erro'. Nunca tira uma venda do Bitrix.
//   GET  ?acao=conferir-bitrix[&escopo=todos][&pular=N] (Bearer CRON_SECRET) ou
//   POST { acao: 'conferir-bitrix', escopo?, pular? } (gestão do Comercial)
//        (12/11: paginado — a resposta traz `proximo`; repita com pular=proximo até null)
//        → MODO CONFERIR (03/11): lista o que o cron mandaria (de → pra onde,
//          ou por que não mexe), SEM escrever nada no Bitrix nem no QS.
//          Script: scripts/closer-bitrix-conferir.mjs. Regras e mapeamento
//          etapa → coluna: api/_closerBitrixPlano.js.
//   POST { acao: 'config' } → { contrato, bitrix }: só sim/não, pra tela
//        esconder o que não está ligado na Vercel.
//   POST { acao: 'importar', dealId, closerId? }
//        → traz pro quadro um cliente que já tinha card no Bitrix.
//   POST { acao: 'pre-venda', negocioId }  (0207; "Reservar vaga" — 11/11)
//        → depois da RPC closer_pre_venda / venda_subir({acao:'reservar'}): em
//          pré-venda ou venda RESERVADA, o negócio vai pra coluna de venda ("Em
//          emissão") com "Tipo de venda" e valor — é o que o Dashboard conta;
//          desfeita/cancelada, sai da coluna de venda. Venda já CONSOLIDADA →
//          { ok:true, jaConsolidada:true } sem mexer (não é erro).
//   POST { acao: 'espelhar-cancelamento', cancelamentoId }  (30/11)
//        → depois do "Cancelar venda" de qualquer área: os cartões das vendas
//          CANCELADAS desse cancelamento vão pro Bitrix agora (quem cancelou ou
//          a gestão; trava em api/_closerCancelamento.js).
//   POST { acao: 'buscar-pessoa', termo }  (02/12, Bruno)
//        → busca na hora por nome, CPF ou telefone: { qs: [...], bitrix: [...] } —
//          fichas do QS (rel_clientes) e contatos do Bitrix que ainda não têm ficha.
//          Só leitura, sob demanda (api/_buscaPessoa.js). Qualquer usuário ativo do QS.
//   POST { acao: 'espelhar-venda-ligada', vendaId }  (30/11)
//        → venda do Rel/Ops ligada a um cartão do closer: o cartão vai pro
//          Bitrix na hora (quem subiu/vendeu ou a gestão).
//
// FAMÍLIA (0351, 09/11; sprint final 11/11): venda com mais de uma pessoa
// (qs_venda_pessoas) → cada pessoa que não é o titular ganha um card FILHO já
// em NEGOCIAÇÃO (mesma coluna do pai, "Número do ID pai" = negócio do lead,
// OPPORTUNITY = valor dela). Toda mudança de etapa do pai leva TODOS os filhos
// junto. Ordem: FILHOS → PAI (o pai só desconta os filhos que existem no
// Bitrix); erro ao ler a família = erro do cartão, nada enviado. A tela chama
// 'espelhar' também depois de venda_familia_salvar. Execução:
// api/_closerEspelho.js; regras e payloads: api/_closerBitrixFamilia.js.
//
// IDEMPOTENTE: lê o card antes; se valor e etapa já batem, não regrava nada.
// O resumo da ficha vai pra timeline uma vez, quando o cartão entra na venda.
// Mover o card no Bitrix dispara os robôs daquela coluna, como se fosse à mão.
//
// FALHOU? O erro fica no cartão (qs_closer_negocios.bitrix_status = 'erro' +
// bitrix_erro) e a tela mostra o botão "Reenviar ao Bitrix". A venda no QS já
// está gravada — o Bitrix é só o espelho.
//
// Env: BITRIX_WEBHOOK_BASE (a mesma do resto do QS), SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY.
//
// CONTRATO (0180, 22/10 — "tudo via código, sem n8n"; 27/10 — sem Google: o
// modelo mora em api/_contratoModelo.js; ver docs/CONTRATO.md):
//   POST { acao: 'contrato-config' }               → o que está pronto / o que falta
//   POST { acao: 'contrato-config-salvar', valor } → (gestão) assinante da agência
//   POST { acao: 'zapsign-testar' }                → (gestão) confere o ZAPSIGN_API_TOKEN
//   POST { acao: 'contrato-previa', negocioId }    → campos sugeridos + de onde vieram
//   POST { acao: 'contrato-pdf-teste', campos, negocioId?, previa? } → o PDF como vai sair (base64), sem enviar
//   POST { acao: 'contrato-enviar', negocioId, campos, substituir?, previa? }
//        (com o cartão, o que o closer corrigiu da pessoa volta pro rel_clientes — gravarNoCadastro)
//        → gera o PDF no QS, guarda no Storage, cria no ZapSign, grava o envio
//   POST { acao: 'contrato-pdf-link', contratoId, qual } → link de 10 min do PDF (gerado|assinado)
//   CONTRATO POR PESSOA (0352, 09/11 — família; regras puras em api/_contratoFamilia.js):
//   POST { acao: 'contrato-familia', negocioId } → { familia, pessoas[], resumo } (quem recebe,
//        valor, quem assina, bloqueios, contrato de cada um). familia=false = venda de 1 pessoa (fluxo antigo)
//   'contrato-previa' / 'contrato-pdf-teste' / 'contrato-enviar' aceitam vendaPessoaId (o contrato
//        DAQUELA pessoa: valor dela; menor → o responsável assina e o menor sai como viajante)
//   POST { acao: 'contrato-enviar', negocioId, vendaPessoaIds: [...] } → um contrato por pessoa
//        (o comprador sempre vai junto); idempotente (quem já tem contrato ativo é pulado);
//        erro numa pessoa não derruba as outras → { ok, resultados[] }
//   RASCUNHO (0526, 15/12): 'contrato-previa' devolve também rascunhoLigado e rascunho
//        ({ campos, conflitos, salvoEm, salvoPor } ou null) — api/_contratoRascunho.js
//   POST { acao: 'contrato-rascunho-salvar', negocioId, campos, previa, vendaPessoaId? } → guarda o que
//        foi digitado (pode estar incompleto). NÃO envia, NÃO muda etapa, NÃO mexe no cadastro
//   POST { acao: 'contrato-rascunho-descartar', negocioId, vendaPessoaId? } → apaga o rascunho
//   POST { acao: 'contrato-para-cadastro', negocioId } (02/12) → depois de salvar a venda, os dados
//        da pessoa de cada contrato vivo completam a ficha (rel_clientes) — só o vazio
//   POST { acao: 'contrato-atualizar', contratoId }→ relê o documento no ZapSign
//   POST { acao: 'contrato-cancelar', contratoId, motivo } → apaga no ZapSign + cancela
//   07/12 (Bruno: "o mesmo processo que for feito por um seja para todos"): TODAS as ações
//   de contrato aceitam `vendaId` no lugar de `negocioId` — a venda subida por Operacional/
//   Relacionamento (qs_vendas). Sem cartão, o contrato fica na venda (qs_contratos.venda_id,
//   0502); venda ligada a um cartão usa os contratos do cartão. Quem pode: Rel/Ops/gestão
//   (podeMexerVenda) — mesma regra do venda_subir sem cartão.
//   POST ?acao=zapsign-webhook                     → o ZapSign avisa (header X-QS-Secret ou &s=)
// Envs: ZAPSIGN_API_TOKEN, ZAPSIGN_WEBHOOK_SECRET; opcionais QS_URL_PUBLICA e
// ZAPSIGN_API_URL (sandbox).
// -----------------------------------------------------------------------------

import { rest, segredoConfere } from './_supabaseAdmin.js';
import { bx, bitrixConfigurado, comentarNoNegocio, atualizarNegocioComFunil, responsavelNoBitrix, usuariosDoBitrix } from './_bitrixLead.js';
import { getSupabaseUserId } from './_wa.js';
import { NOME_ETAPA, emPreVenda, etapaParaColuna } from './_closerBitrixPlano.js';
import { brl, espelharCartao } from './_closerEspelho.js';
import { coordenaSetor } from './_coordena.js';
import { espelharCancelamento, espelharVendaLigada } from './_closerCancelamento.js';
import { espelharVendaRel } from './_relVendaBitrix.js';
import {
  apagarNoZapsign, arquivarAssinado, criarNoZapsign, gerarPdf, gravarNoCadastro, guardarPdf, hashDoCorpo, lerConfig, lerNoZapsign,
  linkDoPdf, montarPrevia, nomesDoArquivo, normalizarCampos, oQueFalta, statusDoDocumento, testarZapsign, urlDoApp,
  validarCampos, fichasPorIds, hojeBr, montarPreviaDaPessoa, filtroDaVendaDoDono, filtroDosContratosDoDono,
} from './_contrato.js';
import {
  ativasDaVenda, decidirEnvio, linhaParaTela, planoDaFamilia, responsavelDaLinha, resumoDosContratos, statusDasLinhas, viajanteDaLinha,
} from './_contratoFamilia.js';
import { aplicarRascunho, apagarRascunho, lerRascunhos, rascunhoParaTela, salvarRascunho } from './_contratoRascunho.js';
import { comSentry } from './_sentry.js';
import { buscarPessoa } from './_buscaPessoa.js';
import { carregarCatalogo } from './_bitrixSaida.js';
import { ALIAS_HERDADOS } from './_closerBitrixFamilia.js';
import { acharOpcao } from './_bitrixSaidaRegras.js';
import { comPulso } from './_rotinaPulso.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function quemChama(req) {
  const id = await getSupabaseUserId(req.headers['authorization']);
  if (!id || !UUID_RE.test(id)) return null;
  const u = (await rest(`qs_users?select=id,name,role,setores,coordena,is_active&id=eq.${id}&limit=1`).catch(() => null))?.[0];
  return u?.is_active ? u : null;
}

/** Mesma regra do banco (closer_pode_mexer): gestor do Comercial/admin, ou o closer dono. */
function podeMexer(u, negocio) {
  if (u.role === 'admin') return true;
  if (coordenaSetor(u, 'comercial')) return true;
  return u.role === 'closer' && negocio.closer_id === u.id;
}

// ── Pipeline v2 (0205, 26/10): toda etapa do QS vai pro Bitrix ─────────────
// O QS manda. A DECISÃO (qual coluna, quando não mexer) mora em
// ./_closerBitrixPlano.js (03/11), com o mapeamento etapa → coluna conferido
// no portal. Os ids das colunas vêm do próprio funil (crm.status.list), 10 min.
const cacheFunis = new Map();
async function colunasDoFunil(categoria) {
  const cat = String(categoria ?? '0');
  const c = cacheFunis.get(cat);
  if (c && Date.now() - c.em < 600_000) return c.lista;
  const lista = (await bx('crm.status.list', { filter: { ENTITY_ID: cat === '0' ? 'DEAL_STAGE' : `DEAL_STAGE_${cat}` } }, 8_000)) || [];
  cacheFunis.set(cat, { em: Date.now(), lista });
  return lista;
}

// ── Pré-venda (0207, 27/10): "clicar na venda e já subir no Dashboard" ──────
// O cartão fica na etapa dele no QS; o BITRIX vai pra coluna de venda do funil
// (no Comercial 1 é "Em Emissão / Pix Expedição", UC_70BW8E — a coluna que o
// Dashboard conta como venda). Desfeita, o Bitrix volta pra etapa do cartão.

/**
 * Manda a etapa (e o valor) do cartão pro Bitrix — pai e cards filhos da família.
 * `u` = quem pediu; null = o cron. A execução mora em ./_closerEspelho.js.
 */
function espelhar(negocioId, u, extra = {}) {
  return espelharCartao(negocioId, u, extra, { rest, bx, atualizarNegocioComFunil, comentarNoNegocio, colunasDoFunil, podeMexer, responsavelNoBitrix,
    // 15/12: "Quem fez o agendamento" e "Responsável pela reunião" vão do card do titular pros da família.
    camposHerdados: async () => { const { mapa = {} } = await carregarCatalogo(); return ALIAS_HERDADOS.map((a) => mapa[a]).filter(Boolean); },
  });
}

/**
 * Cron: leva pro Bitrix os cartões que mudaram de etapa (inclusive os que a
 * reunião moveu). 27/10: também tenta de novo os que deram ERRO — no máximo
 * uma vez por hora cada (o espelhar regrava o cartão, e o atualizado_em anda),
 * pra ninguém precisar clicar em "Reenviar". Para antes de 45 s pra não
 * estourar a função; o que sobrar vai na rodada seguinte (10 min).
 *
 * 09/11: também os 'sem_card' cujo lead JÁ TEM bitrix_id. O espelhar marca
 * sem_card quando o lead ainda não tinha negócio; o card chega depois (adoção
 * pelo lead-inbound, vínculo manual) e ninguém tentava de novo. Não vira laço:
 * com o bitrix_id presente o espelhar sai em 'ok' ou 'erro', nunca em sem_card.
 */
const CRON_LOTE = 25;
export async function cronBitrix() {
  const umaHora = new Date(Date.now() - 60 * 60_000).toISOString();
  const pend = (await rest(`qs_closer_negocios?select=id&bitrix_status=eq.pendente&arquivado_em=is.null&order=atualizado_em.asc&limit=${CRON_LOTE}`)) || [];
  const erros = pend.length >= CRON_LOTE ? [] : (await rest(`qs_closer_negocios?select=id&bitrix_status=eq.erro&arquivado_em=is.null&atualizado_em=lt.${umaHora}&order=atualizado_em.asc&limit=${CRON_LOTE - pend.length}`).catch(() => null)) || [];
  const resta = CRON_LOTE - pend.length - erros.length;
  const semCard = resta <= 0 ? [] : ((await rest(
    'qs_closer_negocios?select=id,lead:qs_leads!inner(bitrix_id)&bitrix_status=eq.sem_card&arquivado_em=is.null' +
    `&lead.bitrix_id=not.is.null&order=atualizado_em.asc&limit=${resta}`
  ).catch(() => null)) || []).filter((c) => String(c.lead?.bitrix_id || '').replace(/\D/g, ''));
  const inicio = Date.now();
  let ok = 0, falhou = 0, sobrou = 0;
  for (const p of [...pend, ...erros, ...semCard]) {
    if (Date.now() - inicio > 45_000) { sobrou++; continue; }
    const r = await espelhar(p.id, null).catch(() => null);
    if (r?.body?.ok) ok++; else falhou++;
  }
  return { pendentes: pend.length, erros: erros.length, sem_card_com_bitrix: semCard.length, ok, falhou, sobrou };
}

/**
 * CONFERIR (03/11): o que o cron mandaria pro Bitrix, SEM mandar. Lê cada card
 * (crm.deal.get) e devolve de onde → pra onde, ou por que não mexeria.
 * escopo 'fila' (padrão) = pendentes + erro + sem_card; 'todos' = todo cartão aberto.
 * 12/11: PAGINADO. Cada leitura no Bitrix leva ~0,5 s e a função tem 45 s; antes
 * a 2ª chamada reconferia os MESMOS primeiros (o modo seco não muda nada) e o resto
 * da fila nunca era visto. Agora: `pular` = quantos já foram conferidos; a resposta
 * traz `proximo` (passe como pular na próxima chamada) até vir null.
 * Ordem estável (criado_em, id) — o atualizado_em anda com outros gatilhos.
 */
const CONFERIR_LOTE = 60;
async function conferirBitrix(escopo = 'fila', pular = 0) {
  const filtro = escopo === 'todos' ? 'bitrix_status=in.(pendente,erro,ok,sem_card)' : 'bitrix_status=in.(pendente,erro,sem_card)';
  const de = Math.max(0, Math.floor(Number(pular) || 0));
  const base = `qs_closer_negocios?${filtro}&arquivado_em=is.null`;
  const [cartoes, contagem] = await Promise.all([
    rest(`${base}&select=id,etapa,bitrix_status,lead:qs_leads(full_name,bitrix_id),closer:qs_users!qs_closer_negocios_closer_id_fkey(name)&order=criado_em.asc,id.asc&limit=${CONFERIR_LOTE}&offset=${de}`).then((r) => r || []),
    rest(`${base}&select=id&limit=2000`).then((r) => (Array.isArray(r) ? r.length : null)).catch(() => null),
  ]);
  const inicio = Date.now();
  const itens = [];
  let naoConferidos = 0;
  for (const c of cartoes) {
    if (Date.now() - inicio > 45_000) { naoConferidos++; continue; }
    const r = await espelhar(c.id, null, { seco: true }).catch((e) => ({ body: { ok: false, motivo: e?.message || 'falhou ao ler o Bitrix' } }));
    const b = r?.body || {};
    itens.push({
      negocioId: c.id, cliente: c.lead?.full_name || null, closer: c.closer?.name || null, dealId: b.dealId || c.lead?.bitrix_id || null,
      etapaQs: c.etapa, statusQs: c.bitrix_status, envia: Boolean(b.ok && Object.keys(b.fields || {}).length),
      ok: Boolean(b.ok), motivo: b.motivo || b.mensagem || null, de: b.de || null, para: b.para || null, campos: b.fields || {},
    });
  }
  const proximo = naoConferidos || cartoes.length === CONFERIR_LOTE ? de + itens.length : null;
  const resumo = {
    total: contagem, pulados: de, proximo,
    conferidos: itens.length, naoConferidos,
    enviaria: itens.filter((i) => i.envia).length,
    jaIgual: itens.filter((i) => i.ok && !i.envia).length,
    bloqueados: itens.filter((i) => !i.ok).length,
  };
  return { seco: true, escopo, proximo, resumo, itens };
}

/** O que está ligado no servidor (só sim/não, nunca os valores) — a tela esconde o resto. */
async function configDaArea() {
  const bitrix = bitrixConfigurado();
  let contrato = false;
  try { contrato = (await situacaoDaConfig()).falta.length === 0; } catch { contrato = false; }
  // 12/11: a tela só promete "tenta de novo sozinho" se o reenvio automático estiver ligado.
  return { contrato, bitrix, reenvioAutomatico: env('CLOSER_CRON_BITRIX_LIGADO') === '1' };
}

/**
 * Traz pro quadro um cliente que JÁ EXISTE no Bitrix, pelo ID do negócio.
 * Já há lead do QS com esse bitrix_id → reaproveita (e o cartão do arquivo, se houver).
 * Não há → cria o lead já com o closer como dono: assim não entra na distribuição
 * dos SDRs nem conta como lead novo no Monitor. A etapa segue a coluna do Bitrix.
 */
async function importarDoBitrix(u, body) {
  const dealId = String(body.dealId || '').replace(/\D/g, '');
  if (!dealId) return { status: 400, body: { error: 'Informe o ID do negócio no Bitrix (só os números).' } };
  const closerId = u.role === 'closer' ? u.id : (UUID_RE.test(String(body.closerId || '')) ? String(body.closerId) : u.id);

  const deal = await bx('crm.deal.get', { id: Number(dealId) }, 8_000).catch(() => null);
  if (!deal) return { status: 404, body: { error: `Não achei o negócio ${dealId} no Bitrix.` } };

  let lead = (await rest(`qs_leads?select=id,full_name&bitrix_id=eq.${dealId}&limit=1`))?.[0];
  if (!lead) {
    const c = deal.CONTACT_ID ? await bx('crm.contact.get', { id: Number(deal.CONTACT_ID) }, 8_000).catch(() => null) : null;
    const nome = [c?.NAME, c?.SECOND_NAME, c?.LAST_NAME].filter(Boolean).join(' ').trim() || String(deal.TITLE || `Negócio ${dealId}`);
    const criado = await rest('qs_leads', {
      method: 'POST', prefer: 'return=representation',
      body: {
        full_name: nome,
        phone: c?.PHONE?.[0]?.VALUE || null,
        email: c?.EMAIL?.[0]?.VALUE || null,
        bitrix_id: dealId,
        owner_id: closerId,
        segment: 'Bitrix (trazido pelo closer)',
      },
    });
    lead = Array.isArray(criado) ? criado[0] : criado;
    if (!lead?.id) return { status: 500, body: { error: 'Não consegui criar o cliente no QS.' } };
    // Não é lead novo de marketing: sai do Monitor de distribuição.
    await rest(`qs_lead_entradas?lead_id=eq.${lead.id}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => null);
  }

  const nid = await rest('rpc/closer_negocio_trazer', {
    method: 'POST',
    body: { p_lead: lead.id, p_closer: closerId, p_texto: `Trazido do Bitrix (negócio ${dealId}).`, p_valor: Number(deal.OPPORTUNITY || 0) || null },
  });
  const negocioId = Array.isArray(nid) ? nid[0] : nid;
  if (!UUID_RE.test(String(negocioId || ''))) return { status: 500, body: { error: 'Não consegui abrir o cartão.' } };

  // Coluna de venda/cancelamento no Bitrix exige a ficha de fechamento no QS,
  // então nesses casos o cartão entra em Em negociação.
  const lista = await colunasDoFunil(deal.CATEGORY_ID).catch(() => []);
  const { etapa, nome: coluna } = etapaParaColuna(lista, deal.STAGE_ID);
  const PERMITIDAS = ['aguardando_reuniao', 'reagendamento', 'em_cotacao', 'em_negociacao', 'no_show', 'oportunidade_futura'];
  const destino = PERMITIDAS.includes(etapa) ? etapa : 'em_negociacao';
  // bitrix_etapa = destino: o gatilho não marca "pendente" e nada volta pro Bitrix.
  await rest(`qs_closer_negocios?id=eq.${negocioId}`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { etapa: destino, bitrix_etapa: destino, bitrix_status: 'ok', bitrix_erro: null },
  });
  await rest('qs_closer_negocio_eventos', {
    method: 'POST', prefer: 'return=minimal',
    body: {
      negocio_id: negocioId, tipo: 'bitrix', autor_id: u.id,
      texto: `No Bitrix o negócio estava em "${coluna}".${PERMITIDAS.includes(etapa) ? '' : ' Entrou em Em negociação: pra fechar a venda, preencha a ficha de fechamento.'}`,
    },
  }).catch(() => null);
  // 0334: se o cliente já estava com OUTRO closer ativo, o cartão continua com ele — a tela avisa.
  const dono = (await rest(`qs_closer_negocios?select=closer_id,closer:qs_users!qs_closer_negocios_closer_id_fkey(name)&id=eq.${negocioId}&limit=1`).catch(() => []))?.[0];
  const comOutro = Boolean(dono?.closer_id && dono.closer_id !== closerId);
  return { status: 200, body: { ok: true, negocioId, leadId: lead.id, etapa: destino, cliente: lead.full_name, com: dono?.closer?.name || null, comOutro } };
}

/**
 * NEGÓCIO RÁPIDO (14/12/2026, Everton: "igual ao Kanban"): o closer cria o cartão
 * direto numa coluna do Pipeline com nome, telefone, valor e tipo de venda.
 * Cliente: reaproveita o lead do QS com o MESMO telefone (só se houver exatamente 1);
 * senão cria um lead já com o closer como dono — não entra na distribuição dos SDRs
 * nem conta como lead novo no Monitor (igual ao "Trazer do Bitrix").
 */
const ETAPAS_RAPIDO = ['aguardando_reuniao', 'reagendamento', 'em_cotacao', 'em_negociacao', 'no_show', 'oportunidade_futura'];
async function negocioRapido(u, body) {
  const nome = String(body.nome || '').trim().replace(/\s+/g, ' ').slice(0, 160);
  const tel = String(body.telefone || '').replace(/\D/g, '');
  const etapa = String(body.etapa || '');
  const valor = Number(body.valor) > 0 ? Math.round(Number(body.valor) * 100) / 100 : null;
  const tipo = body.tipoVenda ? String(body.tipoVenda).replace(/\D/g, '').slice(0, 6) : null;
  if (nome.length < 2) return { status: 400, body: { error: 'Informe o nome do cliente.' } };
  if (tel.length < 10) return { status: 400, body: { error: 'Informe o telefone com DDD.' } };
  if (!ETAPAS_RAPIDO.includes(etapa)) return { status: 400, body: { error: 'Essa coluna não aceita negócio rápido.' } };
  if ((etapa === 'em_cotacao' || etapa === 'em_negociacao') && (!valor || !tipo)) {
    return { status: 400, body: { error: 'Em cotação e Em negociação pedem tipo de venda e valor (forecast).' } };
  }
  const closerId = u.role === 'closer' ? u.id : (UUID_RE.test(String(body.closerId || '')) ? String(body.closerId) : u.id);

  // Mesmo telefone (últimos 10 dígitos, sem o 55) → mesmo cliente, se for um só.
  const fim = tel.slice(-10);
  // telefone gravado com ou sem máscara: busca pelos 4 últimos e confere os dígitos aqui
  const achados = (await rest(`qs_leads?select=id,full_name,phone&phone=ilike.*${fim.slice(-4)}*&limit=1000`).catch(() => [])) || [];
  const iguais = achados.filter((l) => String(l.phone || '').replace(/\D/g, '').endsWith(fim));
  let lead = iguais.length === 1 ? iguais[0] : null;
  let novo = false;
  if (!lead) {
    const partes = nome.split(' ');
    const criado = await rest('qs_leads', {
      method: 'POST', prefer: 'return=representation',
      body: {
        full_name: nome, first_name: partes[0], last_name: partes.slice(1).join(' ') || null,
        phone: tel.length <= 11 ? `55${tel}` : tel, owner_id: closerId, segment: 'Negócio rápido (Pipeline do closer)',
      },
    });
    lead = Array.isArray(criado) ? criado[0] : criado;
    if (!lead?.id) return { status: 500, body: { error: 'Não consegui criar o cliente no QS.' } };
    novo = true;
    await rest(`qs_lead_entradas?lead_id=eq.${lead.id}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => null);
  }

  const nid = await rest('rpc/closer_negocio_trazer', {
    method: 'POST',
    body: { p_lead: lead.id, p_closer: closerId, p_texto: `Negócio rápido criado no Pipeline por ${u.name || 'closer'}.`, p_valor: valor },
  });
  const negocioId = Array.isArray(nid) ? nid[0] : nid;
  if (!UUID_RE.test(String(negocioId || ''))) return { status: 500, body: { error: 'Não consegui abrir o cartão.' } };
  const dono = (await rest(`qs_closer_negocios?select=closer_id,etapa,closer:qs_users!qs_closer_negocios_closer_id_fkey(name)&id=eq.${negocioId}&limit=1`).catch(() => []))?.[0];
  const comOutro = Boolean(dono?.closer_id && dono.closer_id !== closerId);
  // Cartão de outro closer: não mexe na coluna dele, só avisa.
  if (!comOutro) {
    await rest(`qs_closer_negocios?id=eq.${negocioId}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { etapa, ...(valor ? { valor_previsto: valor } : {}), ...(tipo ? { tipo_venda: tipo } : {}) },
    });
  }
  return { status: 200, body: { ok: true, negocioId, leadId: lead.id, clienteNovo: novo, cliente: lead.full_name, etapa: comOutro ? dono?.etapa : etapa, com: dono?.closer?.name || null, comOutro } };
}

/**
 * 0515: grava o SDR do cartão no campo "Quem fez o agendamento" (alias sdr_agendou)
 * do negócio no Bitrix — é de lá que a comissão lê hoje. Sem SDR → "Não se aplica".
 */
async function sdrNoBitrix(u, negocioId) {
  if (!UUID_RE.test(negocioId)) return { status: 400, body: { error: 'Cartão inválido.' } };
  const n = (await rest(`qs_closer_negocios?select=id,closer_id,sdr_id,lead:qs_leads(bitrix_id)&id=eq.${negocioId}&limit=1`))?.[0];
  if (!n) return { status: 404, body: { error: 'Cartão não encontrado.' } };
  if (!podeMexer(u, n)) return { status: 403, body: { error: 'Só o closer do cartão ou a gestão do Comercial.' } };
  const lead = Array.isArray(n.lead) ? n.lead[0] : n.lead;
  const dealId = String(lead?.bitrix_id || '').replace(/\D/g, '');
  if (!dealId) return { status: 200, body: { ok: true, semCard: true } };
  const sdr = n.sdr_id ? (await rest(`qs_users?select=name&id=eq.${n.sdr_id}&limit=1`))?.[0]?.name || null : null;
  const { mapa = {}, opcoes = {} } = await carregarCatalogo();
  const campo = mapa.sdr_agendou;
  if (!campo) return { status: 200, body: { ok: false, aviso: 'O campo "Quem fez o agendamento" não está no de-para do Bitrix.' } };
  const nomeNoBitrix = sdr || 'Não se aplica';
  const opcao = acharOpcao(opcoes.sdr_agendou, nomeNoBitrix);
  if (!opcao) return { status: 200, body: { ok: false, aviso: `"${nomeNoBitrix}" não existe na lista "Quem fez o agendamento" do Bitrix.` } };
  await bx('crm.deal.update', { id: Number(dealId), fields: { [campo]: opcao } }, 8_000);
  await comentarNoNegocio(dealId, `SDR do negócio trocado no QS por ${u.name || 'closer'}: ${sdr || 'sem SDR (Não se aplica)'}.`).catch(() => null);
  return { status: 200, body: { ok: true, sdr: nomeNoBitrix } };
}

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }

// ═════════════════════════════════════════════════════════════════════════════
// CONTRATO
// ═════════════════════════════════════════════════════════════════════════════
const ehGestao = (u) => coordenaSetor(u, 'comercial');
const env = (k) => String(process.env[k] || '').trim();

async function carregarNegocio(id) {
  return (await rest(`qs_closer_negocios?select=id,lead_id,closer_id,etapa,ficha,valor_previsto,viagem_id,status_contrato&id=eq.${id}&limit=1`))?.[0] || null;
}

/** 07/12: Rel/Ops/gestão mexem no contrato da VENDA — a regra do venda_subir sem cartão
 *  (rel_tem_acesso() OR ops_tem_acesso() OR qs_is_manager()). */
export function podeMexerVenda(u) {
  if (!u || u.is_active === false) return false;
  if (u.role === 'admin') return true;
  const s = Array.isArray(u.setores) ? u.setores : [];
  return s.includes('relacionamento') || s.includes('operacional') || coordenaSetor(u, 'comercial');
}

/** O lead mais novo do titular (pro Bitrix e pro e-mail/telefone do lead). Cliente da casa pode não ter. */
async function leadDoCliente(clienteId) {
  if (!UUID_RE.test(String(clienteId || ''))) return null;
  return (await rest(`qs_leads?select=id&cliente_id=eq.${clienteId}&order=created_at.desc&limit=1`).catch(() => null))?.[0]?.id || null;
}

/**
 * 07/12: o "cartão" que o resto do contrato usa, a partir de uma venda de Ops/Rel SEM cartão.
 * id nulo = o dono é a venda (filtroDosContratosDoDono / colunasDoDono olham venda_id).
 */
export function cartaoDaVenda(v, leadId = null) {
  return {
    id: null, venda_id: v.id, lead_id: leadId, closer_id: null,
    vendedor_id: v.vendedor_id || v.criado_por || null,
    // Venda cancelada não manda contrato (mesma trava do cartão "perdido").
    etapa: v.estado === 'cancelada' ? 'perdido' : null,
    ficha: null, valor_previsto: v.valor_total, viagem_id: v.viagem_id || null, cliente_id: v.cliente_id || null,
    status_contrato: null,
  };
}
/** O que vai no insert de qs_contratos: o cartão (como sempre) ou a venda (0502). */
export const colunasDoDono = (n) => (n.id ? { negocio_id: n.id } : { venda_id: n.venda_id });
/** Pasta no Storage / id externo no ZapSign. */
export const idDoDono = (n) => n.id || `venda-${n.venda_id}`;

/**
 * De quem é o contrato: body.vendaId → a venda (Rel/Ops/gestão); senão body.negocioId → o
 * cartão (closer dono ou gestão, como sempre). → { n } ou { erro: {status, body} }.
 */
async function carregarDono(u, body) {
  const vendaId = String(body?.vendaId || '');
  if (vendaId) {
    if (!UUID_RE.test(vendaId)) return { erro: { status: 400, body: { error: 'Venda inválida.' } } };
    const v = (await rest(`qs_vendas?select=id,origem,estado,negocio_id,cliente_id,viagem_id,valor_total,vendedor_id,criado_por&id=eq.${vendaId}&limit=1`))?.[0];
    if (!v) return { erro: { status: 404, body: { error: 'Venda não encontrada.' } } };
    if (v.negocio_id) {
      // Venda ligada a um cartão: os contratos são os do cartão (todo mundo vê os mesmos).
      const n = await carregarNegocio(v.negocio_id);
      if (!n) return { erro: { status: 404, body: { error: 'O cartão ligado a esta venda não foi encontrado.' } } };
      if (!(podeMexer(u, n) || podeMexerVenda(u))) return { erro: { status: 403, body: { error: 'Sem permissão nesta venda.' } } };
      return { n: { ...n, venda_id: v.id } };
    }
    if (!podeMexerVenda(u)) return { erro: { status: 403, body: { error: 'Só Operacional, Relacionamento e gestão mexem no contrato desta venda.' } } };
    return { n: cartaoDaVenda(v, await leadDoCliente(v.cliente_id)) };
  }
  const id = String(body?.negocioId || '');
  if (!UUID_RE.test(id)) return { erro: { status: 400, body: { error: 'Cartão inválido.' } } };
  const n = await carregarNegocio(id);
  if (!n) return { erro: { status: 404, body: { error: 'Cartão não encontrado.' } } };
  if (!podeMexer(u, n)) return { erro: { status: 403, body: { error: 'Sem permissão neste cartão.' } } };
  return { n };
}

/** Pode mexer num contrato já existente (PDF, atualizar, cancelar)? Cartão → regra do cartão;
 *  venda (0502) → Rel/Ops/gestão. Cartão ligado a uma venda de Rel/Ops → também Rel/Ops. */
async function podeMexerNoContrato(u, c) {
  if (c.negocio_id) {
    const n = await carregarNegocio(c.negocio_id);
    if (!n) return false;
    if (podeMexer(u, n)) return true;
    if (!podeMexerVenda(u)) return false;
    const v = (await rest(`qs_vendas?select=id&negocio_id=eq.${n.id}&origem=in.(rel,ops)&limit=1`).catch(() => null))?.[0];
    return Boolean(v);
  }
  return podeMexerVenda(u);
}

/** O ÚNICO caminho que muda status (só pra frente, idempotente) — 0180. */
async function registrarStatus(contratoId, status, extra = {}, autorId = null) {
  return rest('rpc/contrato_registrar_status', {
    method: 'POST',
    body: { p_contrato: contratoId, p_status: status, p_extra: extra, p_autor: autorId },
  });
}

async function situacaoDaConfig() {
  const cfg = await lerConfig();
  return { cfg, falta: oQueFalta(cfg) };
}

/**
 * 19/12: rede de segurança do webhook — relê no ZapSign os contratos que estão
 * "enviado"/"visualizado" (do mais antigo pro mais novo) e aplica o status.
 * Roda no cron-bitrix, uma vez por hora. Só lê o ZapSign; o status passa pela
 * mesma RPC do webhook (só anda pra frente).
 */
async function conferirContratosAbertos({ limite = 60, orcamentoMs = 45_000 } = {}) {
  if (!env('ZAPSIGN_API_TOKEN')) return { pulado: 'sem ZAPSIGN_API_TOKEN' };
  const lista = (await rest(`qs_contratos?select=${COLS_CONTRATO}&status=in.(enviado,visualizado)&zapsign_token=not.is.null&order=criado_em.asc&limit=${limite}`)) || [];
  const inicio = Date.now();
  const r = { lidos: 0, mudaram: 0, erros: 0, adiados: 0 };
  for (const c of lista) {
    if (Date.now() - inicio > orcamentoMs) { r.adiados++; continue; }
    try {
      const st = await conferirNoZapsign(c, null);
      r.lidos++;
      if (st && st !== c.status) r.mudaram++;
    } catch (e) {
      r.erros++;
      console.warn('[closer] conferir contrato', c.id, e?.message);
    }
  }
  return r;
}

async function configParaTela(req, u) {
  const { cfg, falta } = await situacaoDaConfig();
  return {
    podeConfigurar: ehGestao(u),
    modo: falta.length ? 'manual' : 'automatico',
    falta,
    config: cfg,
    zapsign: {
      token: Boolean(env('ZAPSIGN_API_TOKEN')),
      webhookSecret: Boolean(env('ZAPSIGN_WEBHOOK_SECRET')),
      sandbox: /sandbox/i.test(env('ZAPSIGN_API_URL')),
    },
    // O segredo vai na própria URL (&s=…): o painel do ZapSign não deixa pôr header.
    webhookUrl: `${urlDoApp(req)}/api/closer?acao=zapsign-webhook&s=<ZAPSIGN_WEBHOOK_SECRET>`,
  };
}

async function contratoAtivo(n, linha = null) {
  const dono = filtroDosContratosDoDono(n);
  if (!linha) return (await rest(`qs_contratos?select=id,status,modo,zapsign_token&${dono}&status=in.(enviado,visualizado,assinado)&order=criado_em.desc&limit=1`).catch(() => null))?.[0] || null;
  // 0352: um ativo por (cartão, pessoa). O contrato "do cartão" (sem pessoa) conta como o do comprador.
  // Sem .catch: se a leitura falhar, NÃO pode seguir e duplicar o contrato.
  const id = linha.venda_pessoa_id;
  const filtro = linha.comprador ? `or=(venda_pessoa_id.eq.${id},venda_pessoa_id.is.null)` : `venda_pessoa_id=eq.${id}`;
  return (await rest(`qs_contratos?select=id,status,modo,zapsign_token&${dono}&status=in.(enviado,visualizado,assinado)&${filtro}&order=criado_em.desc&limit=1`))?.[0] || null;
}

// ── 0352: a família do cartão, pessoa por pessoa ────────────────────────────
const COLS_PESSOAS = 'id,cliente_id,comprador,vinculo,menor,responsavel_cliente_id,valor,aereo_incluso,removida_em,bitrix_deal_id';
const COLS_PLANO = 'id,status,modo,erro,link_assinatura,zapsign_token,drive_pdf_url,pdf_assinado_url,criado_em,enviado_em,assinado_em';

/** Venda + pessoas + fichas + contratos → o plano (uma linha por pessoa). null = sem venda/sem 0351. */
async function planoDoCartao(n) {
  const venda = (await rest(`qs_vendas?select=id,valor_total,cliente_id&${filtroDaVendaDoDono(n)}&limit=1`).catch(() => null))?.[0];
  if (!venda) return null;
  let pessoas;
  try {
    // 0445: + vinculo_de ("Cônjuge de Ana"); banco ainda sem a 0445 → lê sem ela.
    pessoas = (await rest(`qs_venda_pessoas?select=${COLS_PESSOAS},vinculo_de&venda_id=eq.${venda.id}&order=criado_em.asc`)
      .catch((e) => (/vinculo_de/.test(String(e?.message || '')) ? rest(`qs_venda_pessoas?select=${COLS_PESSOAS}&venda_id=eq.${venda.id}&order=criado_em.asc`) : Promise.reject(e)))) || [];
  } catch (e) {
    if (/qs_venda_pessoas/.test(String(e?.message || ''))) return null; // banco sem a 0351
    throw e;
  }
  const ativas = ativasDaVenda(pessoas);
  if (!ativas.length) return null;
  const fichas = await fichasPorIds([...ativas.map((p) => p.cliente_id), ...ativas.map((p) => p.responsavel_cliente_id)]);
  let contratos;
  try {
    contratos = (await rest(`qs_contratos?select=${COLS_PLANO},venda_pessoa_id&${filtroDosContratosDoDono(n)}&order=criado_em.desc&limit=200`)) || [];
  } catch (e) {
    if (!/venda_pessoa_id/.test(String(e?.message || ''))) throw e;
    // Banco sem a 0352: tudo é contrato do cartão (= do comprador).
    contratos = ((await rest(`qs_contratos?select=${COLS_PLANO}&${filtroDosContratosDoDono(n)}&order=criado_em.desc&limit=200`)) || []).map((k) => ({ ...k, venda_pessoa_id: null }));
  }
  // 02/12: venda ainda em negociação (nasceu do "Quem vai") costuma estar sem total — vale o valor
  // previsto do cartão (o mesmo que a prévia do contrato único usa por último). Sem isso o
  // titular ficava "sem valor" e o "Enviar contrato para todos" travava nele.
  const valorTotal = Number(venda.valor_total) > 0 ? venda.valor_total : (Number(n.valor_previsto) > 0 ? n.valor_previsto : venda.valor_total);
  const linhas = planoDaFamilia({ pessoas, fichas, contratos, valorTotal, hoje: hojeBr() });
  // 22/12: as linhas de pagamento (cada uma pode dizer de quem é) — o contrato de cada pessoa sai com o dela.
  const pagamentos = (await rest(`qs_venda_pagamentos?select=ordem,forma,valor,data,parcelas,obs&venda_id=eq.${venda.id}&order=ordem.asc`).catch(() => null)) || [];
  return { venda, valorTotal, linhas, pagamentos, familia: ativas.length > 1, compradorVpId: ativas.find((p) => p.comprador)?.id || null };
}

/** Os campos do contrato DAQUELA pessoa a partir da prévia da venda toda. */
const previaDaLinha = (base, linha, plano) => montarPreviaDaPessoa(base, viajanteDaLinha(linha), {
  responsavel: responsavelDaLinha(linha), totalDaVenda: plano.valorTotal ?? plano.venda.valor_total, nViajantes: plano.linhas.length, menor: linha.menor,
  pagamentos: plano.pagamentos,
});

/** body.vendaPessoaId → { plano, linha } (ou { erro }). Sem vendaPessoaId → tudo nulo (contrato do cartão). */
async function linhaDoCorpo(n, body) {
  const vp = String(body?.vendaPessoaId || '');
  if (!vp) return { plano: null, linha: null };
  if (!UUID_RE.test(vp)) return { erro: { status: 400, body: { error: 'Pessoa inválida.' } } };
  const plano = await planoDoCartao(n);
  const linha = plano?.linhas.find((l) => l.venda_pessoa_id === vp) || null;
  if (!linha) return { erro: { status: 404, body: { error: 'Esta pessoa não está (mais) na venda.' } } };
  return { plano, linha };
}

/** A prévia que a tela recebeu ({campos, origem}): diz o que o closer EDITOU (write-back). */
function previaDoCorpo(body) {
  const p = body?.previa;
  if (!p || typeof p !== 'object' || !p.campos || typeof p.campos !== 'object') return null;
  return { campos: p.campos, origem: p.origem && typeof p.origem === 'object' ? p.origem : {} };
}

async function enviarContrato(u, body) {
  const dono = await carregarDono(u, body);
  if (dono.erro) return dono.erro;
  const { n } = dono;
  if (n.etapa === 'perdido') return { status: 409, body: { error: n.id ? 'O cartão está como perdido.' : 'A venda está cancelada.' } };

  const { cfg, falta } = await situacaoDaConfig();
  if (falta.length) return { status: 409, body: { error: 'O envio automático ainda não está configurado.', falta } };

  // 0352: lista de pessoas → um contrato por pessoa.
  if (Array.isArray(body.vendaPessoaIds)) return enviarParaFamilia(u, n, cfg, body);

  const { linha, erro } = await linhaDoCorpo(n, body);
  if (erro) return erro;
  if (linha?.bloqueios.length) return { status: 400, body: { error: linha.bloqueios.join(' '), bloqueios: linha.bloqueios } };

  const c = normalizarCampos(body.campos);
  const { erros } = validarCampos(c);
  if (erros.length) return { status: 400, body: { error: `Falta preencher: ${erros.join(' ')}`, erros } };
  return enviarUm({ u, n, cfg, c, linha, previa: previaDoCorpo(body), substituir: Boolean(body.substituir) });
}

/** Gera, guarda e manda pro ZapSign UM contrato (do cartão, ou de uma pessoa com `linha`). */
async function enviarUm({ u, n, cfg, c, linha = null, previa = null, substituir = false, gravarCadastro = true }) {
  const ativo = await contratoAtivo(n, linha);
  // Por pessoa, contrato ASSINADO não é substituído (cancelar não desfaz assinatura).
  const travaAssinado = Boolean(linha) && ativo?.status === 'assinado';
  if (ativo && (!substituir || travaAssinado)) {
    const quem = linha?.nome ? linha.nome.split(' ')[0] : 'Este cliente';
    return { status: 409, body: { error: ativo.status === 'assinado' ? `${quem} já assinou um contrato.` : 'Já tem um contrato enviado aguardando assinatura.', precisaConfirmar: !travaAssinado, statusAtual: ativo.status } };
  }

  // "gerando" esquecido (função que estourou o tempo) vira erro e libera o cartão.
  const tresMin = new Date(Date.now() - 3 * 60_000).toISOString();
  await rest(`qs_contratos?${filtroDosContratosDoDono(n)}&status=eq.gerando&criado_em=lt.${tresMin}`, {
    method: 'PATCH', prefer: 'return=minimal', body: { status: 'erro', erro: 'Tempo esgotado ao gerar.' },
  }).catch(() => null);

  // O que o closer corrigiu (CPF, nascimento, RG, endereço, e-mail) volta pro
  // cadastro único — antes de gerar, pra valer mesmo se o ZapSign falhar.
  // 0352: no contrato por pessoa, a ficha é a de QUEM ASSINA (o próprio ou o responsável).
  const cadastro = gravarCadastro
    ? await gravarNoCadastro({ negocio: n, campos: c, previa, userId: u.id, clienteId: linha?.assina?.cliente_id || null })
    : null;

  const lead = n.lead_id ? (await rest(`qs_leads?select=bitrix_id&id=eq.${n.lead_id}&limit=1`))?.[0] : null;
  const dealLead = String(lead?.bitrix_id || '').replace(/\D/g, '') || null;
  // A pessoa com card FILHO no Bitrix recebe o recado no card dela; o comprador, no do lead.
  const dealId = String(linha?.bitrix_deal_id || '').replace(/\D/g, '') || dealLead;
  // Colunas da 0352 só no contrato por pessoa (o contrato do cartão grava igual a antes).
  const daPessoa = linha
    ? { venda_pessoa_id: linha.venda_pessoa_id, cliente_id: linha.cliente_id, assinante_cliente_id: linha.assina?.cliente_id || null }
    : {};
  let reg;
  try {
    reg = (await rest('qs_contratos', {
      method: 'POST', prefer: 'return=representation',
      body: { ...colunasDoDono(n), lead_id: n.lead_id, tipo: c.tipo, modo: 'automatico', status: 'gerando', campos: c, bitrix_deal_id: dealId, enviado_por: u.id, ...daPessoa },
    }))?.[0];
  } catch (e) {
    if (e.status === 409) {
      return { status: 409, body: { error: linha ? `Já tem um contrato de ${linha.nome || 'esta pessoa'} sendo gerado. Espere um pouco.` : `Já tem um contrato sendo gerado pra ${n.id ? 'este cartão' : 'esta venda'}. Espere um pouco.` } };
    }
    if (!n.id && /venda_id|negocio_id/.test(String(e?.message || ''))) {
      return { status: 409, body: { error: 'O contrato da venda ainda não está ligado no banco (falta aplicar a 0502).' } };
    }
    throw e;
  }

  // O arquivo leva o nome de quem VIAJA (no menor, quem assina — c.nome — é o responsável).
  const nomes = nomesDoArquivo(linha?.nome ? { ...c, nome: linha.nome } : c, dealId, idDoDono(n));
  let guardado = null;
  try {
    const pdf = await gerarPdf(c);
    // Cópia do que foi enviado no Storage. Se o Storage falhar, segue: o ZapSign guarda o original.
    try {
      guardado = await guardarPdf(`${idDoDono(n)}/${reg.id}.pdf`, pdf);
      await rest(`qs_contratos?id=eq.${reg.id}`, { method: 'PATCH', prefer: 'return=minimal', body: { drive_pdf_id: guardado, drive_pdf_url: guardado } });
    } catch (e) {
      console.warn('[closer] PDF não guardado no Storage', reg.id, e?.message);
    }
    const zs = await criarNoZapsign({ c, cfg, nomes, pdf, negocioId: idDoDono(n) });
    if (!zs.token) throw new Error('O ZapSign não devolveu o documento.');
    await rest(`qs_contratos?id=eq.${reg.id}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { zapsign_token: zs.token, zapsign_open_id: zs.openId, link_assinatura: zs.link },
    });
    await registrarStatus(reg.id, 'enviado', {}, u.id);
  } catch (e) {
    const msg = String(e?.message || 'Falhou.').slice(0, 900);
    console.error('[closer] contrato', idDoDono(n), msg);
    await registrarStatus(reg.id, 'erro', { erro: msg }, u.id).catch(() => null);
    return { status: 200, body: { ok: false, erro: msg, cadastro } };
  }

  // O envio anterior (se o closer confirmou substituir) é cancelado — lá no ZapSign também.
  if (ativo) {
    if (ativo.zapsign_token && ativo.status !== 'assinado') await apagarNoZapsign(ativo.zapsign_token).catch(() => null);
    await registrarStatus(ativo.id, 'cancelado', { motivo: 'Substituído por um contrato novo.' }, u.id).catch(() => null);
  }
  // 0526: enviado = o rascunho cumpriu o papel (falhar aqui não desfaz o envio).
  await apagarRascunho(n, linha?.venda_pessoa_id || null).catch((e) => console.warn('[closer] rascunho não apagado', idDoDono(n), e?.message));
  const deQuem = linha ? ` — contrato de ${linha.nome || 'viajante'}${linha.menor ? ` (menor de idade; assina o responsável ${c.nome})` : ''}` : '';
  if (dealId) await comentarNoNegocio(dealId, `📄 Contrato de ${c.tipo === 'expedicao' ? 'expedição' : 'pacote'} enviado pelo QS (ZapSign) para ${c.email}${deQuem}.`).catch(() => null);
  const final = (await rest(`qs_contratos?select=id,link_assinatura&id=eq.${reg.id}&limit=1`))?.[0];
  return { status: 200, body: { ok: true, contratoId: reg.id, link: final?.link_assinatura || null, cadastro, vendaPessoaId: linha?.venda_pessoa_id || null } };
}

// 0352: o envio da família roda em sequência dentro dos 60 s da função (vercel.json);
// passou do orçamento, o resto fica "adiado" (clicar de novo continua — é idempotente).
const ORCAMENTO_FAMILIA_MS = 40_000;
const MOTIVO_PULO = {
  'pular-assinado': 'Já assinou.', 'pular-gerando': 'O contrato já está sendo gerado.', 'pular-ativo': 'Já tem contrato aguardando assinatura.',
};

/** Um contrato por pessoa marcada (o comprador sempre). Erro numa pessoa não derruba as outras. */
async function enviarParaFamilia(u, n, cfg, body) {
  const plano = await planoDoCartao(n);
  if (!plano) return { status: 409, body: { error: 'Esta venda ainda não tem a lista de quem vai. Registre a venda primeiro.' } };
  const pedidos = new Set(body.vendaPessoaIds.map(String).filter((x) => UUID_RE.test(x)));
  if (plano.compradorVpId) pedidos.add(plano.compradorVpId);
  const resultados = [];
  for (const id of pedidos) {
    if (!plano.linhas.some((l) => l.venda_pessoa_id === id)) resultados.push({ vendaPessoaId: id, nome: null, resultado: 'erro', motivo: 'Esta pessoa não está (mais) na venda.' });
  }
  const [base, rascunhos] = await Promise.all([montarPrevia(n), lerRascunhos(n)]);
  const inicio = Date.now();
  for (const l of plano.linhas) {
    if (!pedidos.has(l.venda_pessoa_id)) continue;
    const r0 = { vendaPessoaId: l.venda_pessoa_id, nome: l.nome };
    try {
      if (l.bloqueios.length) { resultados.push({ ...r0, resultado: 'bloqueado', motivo: l.bloqueios.join(' ') }); continue; }
      const d = decidirEnvio(l.ativo);
      if (d !== 'enviar') { resultados.push({ ...r0, resultado: 'pulado', motivo: MOTIVO_PULO[d], contratoId: l.ativo?.id || null }); continue; }
      if (Date.now() - inicio > ORCAMENTO_FAMILIA_MS) { resultados.push({ ...r0, resultado: 'adiado', motivo: 'Faltou tempo — clique em enviar de novo para os que faltam.' }); continue; }
      // 0526: quem tem rascunho salvo vai com ele — e, como no envio de um só, a correção volta pra ficha.
      const p = previaDaLinha(base, l, plano);
      const salvo = rascunhos.de(l.venda_pessoa_id);
      const r1 = salvo ? aplicarRascunho(p.campos, salvo) : null;
      if (r1?.conflitos.length) { resultados.push({ ...r0, resultado: 'erro', motivo: 'A venda ou o cadastro mudou depois do rascunho salvo. Abra o contrato desta pessoa, confira e salve (ou envie) por lá.' }); continue; }
      const c = normalizarCampos(r1 ? r1.campos : p.campos);
      const { erros } = validarCampos(c);
      if (erros.length) { resultados.push({ ...r0, resultado: 'erro', motivo: `Falta preencher: ${erros.join(' ')}` }); continue; }
      const r = await enviarUm({ u, n, cfg, c, linha: l, substituir: false, previa: r1 ? { campos: p.campos, origem: p.origem } : null, gravarCadastro: Boolean(r1) });
      if (r.status === 200 && r.body.ok) resultados.push({ ...r0, resultado: 'enviado', contratoId: r.body.contratoId, link: r.body.link });
      else if (r.status === 409 && r.body.statusAtual) resultados.push({ ...r0, resultado: 'pulado', motivo: r.body.error });
      else resultados.push({ ...r0, resultado: 'erro', motivo: r.body.erro || r.body.error || 'Falhou.' });
    } catch (e) {
      console.error('[closer] contrato família', idDoDono(n), l.venda_pessoa_id, e?.message);
      resultados.push({ ...r0, resultado: 'erro', motivo: String(e?.message || 'Falhou.').slice(0, 300) });
    }
  }
  const ok = resultados.every((r) => r.resultado === 'enviado' || r.resultado === 'pulado');
  return { status: 200, body: { ok, resultados } };
}

/**
 * 02/12 (Bruno: "o que tem no contrato tem que aparecer no registrar venda"): depois do
 * venda_subir, os dados da PESSOA de cada contrato vivo (CPF, RG, nascimento, endereço,
 * e-mail) completam a ficha de quem assinou — o contrato do cartão vai pra ficha de quem
 * comprou (qs_vendas.cliente_id); o de uma pessoa da família, pra ficha de quem assinou.
 * SÓ completa o vazio (gravarNoCadastro sem prévia = nunca sobrescreve). Serve pro caso
 * comum de o lead não ter ficha na hora do contrato (o RG e o endereço ficavam só no contrato).
 */
async function contratoParaCadastro(u, body) {
  const dono = await carregarDono(u, body);
  if (dono.erro) return dono.erro;
  const { n } = dono;
  const venda = (await rest(`qs_vendas?select=id,cliente_id&${filtroDaVendaDoDono(n)}&limit=1`).catch(() => null))?.[0];
  if (!venda?.cliente_id) return { status: 200, body: { ok: true, cadastros: [] } };
  const filtro = `${filtroDosContratosDoDono(n)}&status=in.(enviado,visualizado,assinado)&order=criado_em.desc&limit=50`;
  let contratos;
  try {
    contratos = (await rest(`qs_contratos?select=id,status,criado_em,campos,venda_pessoa_id,assinante_cliente_id&${filtro}`)) || [];
  } catch (e) {
    if (!/venda_pessoa_id|assinante_cliente_id/.test(String(e?.message || ''))) throw e;
    contratos = ((await rest(`qs_contratos?select=id,status,criado_em,campos&${filtro}`)) || []).map((k) => ({ ...k, venda_pessoa_id: null, assinante_cliente_id: null }));
  }
  // Um contrato por ficha: o assinado ganha, senão o mais novo (a lista já vem do mais novo pro mais velho).
  const porFicha = new Map();
  for (const k of contratos) {
    const alvo = k.venda_pessoa_id ? k.assinante_cliente_id : venda.cliente_id;
    if (!alvo || !UUID_RE.test(String(alvo)) || !k.campos) continue;
    const ja = porFicha.get(alvo);
    if (!ja || (k.status === 'assinado' && ja.status !== 'assinado')) porFicha.set(alvo, k);
  }
  const cadastros = [];
  for (const [clienteId, k] of porFicha) {
    cadastros.push(await gravarNoCadastro({ negocio: n, campos: normalizarCampos(k.campos), previa: null, userId: u.id, clienteId }));
  }
  return { status: 200, body: { ok: true, cadastros } };
}

/** Lê o documento no ZapSign e aplica o status (webhook e botão "Atualizar"). */
async function conferirNoZapsign(contrato, autorId) {
  let doc;
  try {
    doc = await lerNoZapsign(contrato.zapsign_token);
  } catch (e) {
    // Documento apagado no ZapSign (doc_deleted, ou o "Cancelar" do próprio QS):
    // a leitura dá 404. Sem isto o webhook respondia 500 e o ZapSign reenviava
    // pra sempre (03/11). Cancelado só vale se ainda não foi assinado (a RPC barra).
    if (e?.status === 404) return registrarStatus(contrato.id, 'cancelado', { motivo: 'Documento apagado no ZapSign.' }, autorId);
    throw e;
  }
  const st = statusDoDocumento(doc, contrato.campos?.email);
  if (!st) return contrato.status;
  const extra = { ...(st.extra || {}) };
  // Arquiva a cópia assinada quando o cliente assina e DE NOVO quando o documento
  // fecha (a agência assinou): senão o QS guardava o PDF sem a 2ª assinatura.
  if (st.status === 'assinado' && st.arquivo && (!contrato.pdf_assinado_url || st.concluido)) {
    // Cópia assinada no Storage (o link do ZapSign expira em minutos).
    try {
      // 07/12: contrato da venda (sem cartão, 0502) vai pra pasta "vendas".
      extra.pdf_assinado_url = await arquivarAssinado(st.arquivo, `${contrato.negocio_id || 'vendas'}/${contrato.id}-assinado.pdf`);
    } catch (e) {
      console.warn('[closer] PDF assinado não arquivado', contrato.id, e?.message);
    }
  }
  const antes = contrato.status;
  const depois = await registrarStatus(contrato.id, st.status, extra, autorId);
  if (st.status === 'assinado' && antes !== 'assinado' && contrato.bitrix_deal_id) {
    await comentarNoNegocio(contrato.bitrix_deal_id, `✅ Contrato ASSINADO pelo cliente (ZapSign).${extra.pdf_assinado_url ? ' O PDF assinado está guardado no QS (cartão do closer).' : ''}`).catch(() => null);
  }
  return depois;
}

const COLS_CONTRATO = 'id,negocio_id,status,modo,campos,zapsign_token,pdf_assinado_url,bitrix_deal_id';

async function webhookZapsign(req, res) {
  const segredo = env('ZAPSIGN_WEBHOOK_SECRET');
  if (!segredo) return res.status(503).json({ error: 'ZAPSIGN_WEBHOOK_SECRET não configurado.' });
  // O painel do ZapSign nem sempre deixa pôr header: aceita o segredo também na URL (&s=...).
  // Seguro o bastante porque o status nunca vem do corpo — é reconsultado no ZapSign.
  // Também aceita "Authorization: Bearer <segredo>" — é o header que a API de
  // webhooks do ZapSign sugere (POST /api/v1/user/company/webhook/ com `headers`).
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const candidatos = [req.headers['x-qs-secret'], bearer, new URL(req.url || '', 'http://x').searchParams.get('s')].filter(Boolean);
  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  if (!candidatos.some((c) => segredoConfere(String(c), segredo))) {
    // 19/12: registra a recusa (sem o segredo) — antes não ficava rastro e parecia que o ZapSign nunca chamava.
    const tokenR = String(body?.token || body?.doc_token || body?.document?.token || '').trim().slice(0, 80) || null;
    const eventoR = String(body?.event_type || body?.event || '').slice(0, 60) || null;
    if (tokenR || eventoR) {
      const como = candidatos.length ? 'segredo diferente do ZAPSIGN_WEBHOOK_SECRET' : 'chegou sem segredo (falta &s= no fim da URL)';
      await rest('qs_contrato_webhooks?on_conflict=chave', {
        method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
        body: { chave: `recusado:${hashDoCorpo(body)}`, zapsign_token: tokenR, evento: eventoR, payload: null, resultado: `recusado: ${como}` },
      }).catch(() => null);
    }
    return res.status(401).json({ error: 'Segredo inválido.' });
  }
  const token = String(body.token || body.doc_token || body.document?.token || '').trim();
  const evento = String(body.event_type || body.event || '').slice(0, 60) || null;
  const chave = hashDoCorpo(body);

  // Idempotência: o mesmo corpo duas vezes = processa uma vez só.
  const nova = await rest('qs_contrato_webhooks?on_conflict=chave', {
    method: 'POST', prefer: 'resolution=ignore-duplicates,return=representation',
    body: { chave, zapsign_token: token || null, evento, payload: body },
  }).catch((e) => { console.error('[closer] webhook log', e?.message); return null; });
  if (Array.isArray(nova) && nova.length === 0) return res.status(200).json({ ok: true, repetido: true });
  const marcar = (resultado) => rest(`qs_contrato_webhooks?chave=eq.${chave}`, { method: 'PATCH', prefer: 'return=minimal', body: { resultado } }).catch(() => null);

  if (!/^[0-9a-f-]{20,60}$/i.test(token)) { await marcar('sem token'); return res.status(200).json({ ok: true, ignorado: 'sem token' }); }
  // O contrato é achado pelo TOKEN DO DOCUMENTO (único por contrato — índice qs_contratos_zapsign_token),
  // nunca pelo e-mail: com contrato por pessoa (0352) a família pode dividir o e-mail e dois menores
  // têm o mesmo responsável assinando — cada contrato é um documento próprio no ZapSign.
  const contrato = (await rest(`qs_contratos?select=${COLS_CONTRATO}&zapsign_token=eq.${token}&limit=1`))?.[0];
  if (!contrato) { await marcar('documento não é do QS'); return res.status(200).json({ ok: true, ignorado: 'documento desconhecido' }); }

  try {
    let status;
    if (env('ZAPSIGN_API_TOKEN')) {
      // Nunca confia no corpo: relê o documento no ZapSign.
      status = await conferirNoZapsign(contrato, null);
    } else {
      // Sem token pra conferir (só acontece se tiraram o token depois): usa o corpo, já validado pelo segredo.
      const st = statusDoDocumento(body, contrato.campos?.email);
      status = st ? await registrarStatus(contrato.id, st.status, st.extra || {}, null) : contrato.status;
    }
    await marcar(`status: ${status}`);
    return res.status(200).json({ ok: true, status });
  } catch (e) {
    await marcar(`erro: ${String(e?.message || '').slice(0, 300)}`);
    // 500 faz o ZapSign tentar de novo depois — e o próximo corpo igual NÃO é
    // barrado pela idempotência porque apagamos a marca.
    await rest(`qs_contrato_webhooks?chave=eq.${chave}`, { method: 'DELETE', prefer: 'return=minimal' }).catch(() => null);
    return res.status(500).json({ error: 'Falhou ao conferir no ZapSign.' });
  }
}

async function acaoDeContrato(acao, req, u, body) {
  if (acao === 'contrato-config') return { status: 200, body: await configParaTela(req, u) };

  if (acao === 'contrato-config-salvar') {
    if (!ehGestao(u)) return { status: 403, body: { error: 'Só a gestão do Comercial muda a configuração.' } };
    // Grava pela RPC (confere a permissão de novo no banco) — com o token do usuário.
    const r = await fetch(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/rpc/contrato_config_salvar`, {
      method: 'POST',
      headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: req.headers['authorization'], 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_valor: body.valor || {} }),
    });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      return { status: 400, body: { error: /id-google-invalido/.test(j.message) ? 'ID do Google inválido (copie só o pedaço entre /d/ e /edit).' : /email-invalido/.test(j.message) ? 'E-mail do assinante inválido.' : (j.message || 'Não salvou.') } };
    }
    return { status: 200, body: await configParaTela(req, u) };
  }

  if (acao === 'zapsign-testar') {
    if (!ehGestao(u)) return { status: 403, body: { error: 'Só a gestão do Comercial.' } };
    try { await testarZapsign(); return { status: 200, body: { ok: true } }; }
    catch (e) { return { status: 200, body: { ok: false, erro: e.message } }; }
  }

  if (acao === 'contrato-previa') {
    const dono = await carregarDono(u, body);
    if (dono.erro) return dono.erro;
    const { n } = dono;
    const [previa, sit, rascunhos] = await Promise.all([montarPrevia(n), situacaoDaConfig(), lerRascunhos(n)]);
    const modo = { modo: sit.falta.length ? 'manual' : 'automatico', falta: sit.falta };
    // 0352: a prévia de UMA pessoa (valor dela; menor → dados do responsável + menor como viajante).
    const { plano, linha, erro } = await linhaDoCorpo(n, body);
    if (erro) return erro;
    if (linha) {
      const p = previaDaLinha(previa, linha, plano);
      return { status: 200, body: { ...previa, campos: p.campos, origem: p.origem, avisos: p.avisos, bloqueios: linha.bloqueios, pessoa: linhaParaTela(linha), ...modo, rascunhoLigado: rascunhos.ligado, rascunho: await rascunhoParaTela(rascunhos.de(linha.venda_pessoa_id), p.campos) } };
    }
    return { status: 200, body: { ...previa, ...modo, rascunhoLigado: rascunhos.ligado, rascunho: await rascunhoParaTela(rascunhos.de(null), previa.campos) } };
  }

  // 0526: guarda / joga fora o que foi digitado. Não envia, não muda etapa, não mexe no cadastro.
  if (acao === 'contrato-rascunho-salvar' || acao === 'contrato-rascunho-descartar') {
    const dono = await carregarDono(u, body);
    if (dono.erro) return dono.erro;
    const { linha, erro } = await linhaDoCorpo(dono.n, body);
    if (erro) return erro;
    const vendaPessoaId = linha?.venda_pessoa_id || null;
    if (acao === 'contrato-rascunho-descartar') {
      await apagarRascunho(dono.n, vendaPessoaId);
      return { status: 200, body: { ok: true } };
    }
    const previa = previaDoCorpo(body);
    if (!body.campos || typeof body.campos !== 'object' || !previa) return { status: 400, body: { error: 'Rascunho sem os campos do contrato.' } };
    return salvarRascunho({ n: dono.n, vendaPessoaId, campos: body.campos, sugestao: previa.campos, userId: u.id });
  }

  // 0352: quem recebe contrato na família (uma linha por pessoa) + o resumo.
  if (acao === 'contrato-familia') {
    const dono = await carregarDono(u, body);
    if (dono.erro) return dono.erro;
    const { n } = dono;
    const [plano, sit, rascunhos] = await Promise.all([planoDoCartao(n), situacaoDaConfig(), lerRascunhos(n)]);
    if (!plano?.familia) return { status: 200, body: { familia: false } };
    return {
      status: 200,
      body: {
        familia: true, modo: sit.falta.length ? 'manual' : 'automatico',
        pessoas: plano.linhas.map((l) => ({ ...linhaParaTela(l), rascunho_em: rascunhos.de(l.venda_pessoa_id)?.salvo_em || null })), resumo: resumoDosContratos(statusDasLinhas(plano.linhas)),
      },
    };
  }

  if (acao === 'contrato-enviar') return enviarContrato(u, body);

  // 02/12 (Bruno): venda salva → os dados da pessoa no contrato vão pra ficha (só o vazio).
  if (acao === 'contrato-para-cadastro') return contratoParaCadastro(u, body);

  // O PDF exatamente como vai sair, com os campos da prévia — sem enviar nada.
  if (acao === 'contrato-pdf-teste') {
    const c = normalizarCampos(body.campos);
    const pdf = await gerarPdf(c);
    // Gerado a partir do cartão (no modo manual é ESTE o contrato que vai pro
    // cliente): o que o closer corrigiu volta pro cadastro, se ele pode mexer no cartão.
    let cadastro = null;
    if (UUID_RE.test(String(body.negocioId || '')) || UUID_RE.test(String(body.vendaId || ''))) {
      const n = (await carregarDono(u, body)).n;
      if (n) {
        // 0352: PDF de uma pessoa → a correção vai pra ficha de quem ASSINA (o próprio ou o responsável).
        const { linha } = await linhaDoCorpo(n, body);
        cadastro = await gravarNoCadastro({ negocio: n, campos: c, previa: previaDoCorpo(body), userId: u.id, clienteId: linha?.assina?.cliente_id || null });
      }
    }
    return { status: 200, body: { ok: true, base64: pdf.toString('base64'), campos: c, cadastro, ...validarCampos(c) } };
  }

  if (acao === 'contrato-pdf-link') {
    const id = String(body.contratoId || '');
    if (!UUID_RE.test(id)) return { status: 400, body: { error: 'Contrato inválido.' } };
    const c = (await rest(`qs_contratos?select=negocio_id,drive_pdf_url,pdf_assinado_url&id=eq.${id}&limit=1`))?.[0];
    if (!c) return { status: 404, body: { error: 'Contrato não encontrado.' } };
    if (!(await podeMexerNoContrato(u, c))) return { status: 403, body: { error: 'Sem permissão neste contrato.' } };
    const guardado = body.qual === 'assinado' ? c.pdf_assinado_url : c.drive_pdf_url;
    if (!guardado) return { status: 404, body: { error: 'Este contrato não tem esse PDF guardado.' } };
    return { status: 200, body: { url: await linkDoPdf(guardado) } };
  }

  if (acao === 'contrato-atualizar' || acao === 'contrato-cancelar') {
    const id = String(body.contratoId || '');
    if (!UUID_RE.test(id)) return { status: 400, body: { error: 'Contrato inválido.' } };
    const c = (await rest(`qs_contratos?select=${COLS_CONTRATO}&id=eq.${id}&limit=1`))?.[0];
    if (!c) return { status: 404, body: { error: 'Contrato não encontrado.' } };
    if (!(await podeMexerNoContrato(u, c))) return { status: 403, body: { error: 'Sem permissão neste contrato.' } };
    if (acao === 'contrato-atualizar') {
      if (!c.zapsign_token) return { status: 409, body: { error: 'Este contrato foi enviado por fora do ZapSign do QS.' } };
      if (!env('ZAPSIGN_API_TOKEN')) return { status: 503, body: { error: 'Falta ZAPSIGN_API_TOKEN na Vercel.' } };
      const status = await conferirNoZapsign(c, u.id);
      return { status: 200, body: { ok: true, status } };
    }
    if (c.status === 'assinado') return { status: 409, body: { error: 'Contrato assinado não se cancela.' } };
    if (c.zapsign_token && env('ZAPSIGN_API_TOKEN')) await apagarNoZapsign(c.zapsign_token).catch((e) => console.warn('[closer] apagar no ZapSign', e?.message));
    const status = await registrarStatus(c.id, 'cancelado', { motivo: String(body.motivo || '').slice(0, 300) }, u.id);
    return { status: 200, body: { ok: true, status } };
  }
  return null;
}

async function handler(req, res) {
  // req.query vem da Vercel; a ponte do `vite dev` não preenche — lê da URL também.
  const acaoQ = String(req.query?.acao || new URL(req.url || '', 'http://x').searchParams.get('acao') || '');
  // Entradas SEM usuário logado (cada uma com a própria trava).
  if (acaoQ === 'zapsign-webhook' && req.method === 'POST') {
    try { return await webhookZapsign(req, res); }
    catch (e) { console.error('[closer] webhook', e?.message); return res.status(500).json({ error: 'Falhou.' }); }
  }

  // Vercel Cron (Bearer CRON_SECRET): cartões com etapa pendente → Bitrix.
  if (acaoQ === 'cron-bitrix' && req.method === 'GET') {
    const segredo = env('CRON_SECRET');
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'Sem autorização.' });
    // 19/12: uma vez por hora (primeira rodada da hora), relê os contratos em aberto no ZapSign.
    // Fica antes das travas do Bitrix: vale mesmo com o reenvio ao Bitrix desligado.
    const forcar = new URL(req.url || '', 'http://x').searchParams.get('contratos') === '1';
    if (forcar || new Date().getUTCMinutes() < 10) {
      const contratos = await conferirContratosAbertos().catch((e) => ({ erro: String(e?.message || e).slice(0, 200) }));
      console.log('[closer] contratos no ZapSign', JSON.stringify(contratos));
      if (forcar) return res.status(200).json({ contratos });
    }
    if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE.' });
    // 03/11 (Bruno, opção b): o reenvio dos pendentes fica DESLIGADO no deploy até
    // conferirmos a lista (70 cartões parados desde 26/10). Liga com a env
    // CLOSER_CRON_BITRIX_LIGADO=1 na Vercel + redeploy.
    if (env('CLOSER_CRON_BITRIX_LIGADO') !== '1') return res.status(200).json({ pulado: 'Reenvio desligado (CLOSER_CRON_BITRIX_LIGADO).' });
    try { return res.status(200).json(await cronBitrix()); }
    catch (e) { console.error('[closer] cron-bitrix', e?.message); return res.status(500).json({ error: 'Falhou.' }); }
  }
  // Conferir (dry-run) com o mesmo segredo do cron: só lê o Bitrix.
  if (acaoQ === 'conferir-bitrix' && req.method === 'GET') {
    const segredo = env('CRON_SECRET');
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'Sem autorização.' });
    if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE.' });
    const sp = new URL(req.url || '', 'http://x').searchParams;
    const escopo = sp.get('escopo') === 'todos' ? 'todos' : 'fila';
    try { return res.status(200).json(await conferirBitrix(escopo, sp.get('pular'))); }
    catch (e) { console.error('[closer] conferir-bitrix', e?.message); return res.status(500).json({ error: 'Falhou.' }); }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Use POST' });
  }
  const u = await quemChama(req);
  if (!u) return res.status(401).json({ error: 'Entre de novo no QS.' });
  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  const acao = String(req.query?.acao || body.acao || '');

  try {
    if (acao === 'config') return res.status(200).json(await configDaArea());
    // 02/12: busca na hora (Subir venda / Quem vai) — QS primeiro, depois Bitrix. Só leitura.
    if (acao === 'buscar-pessoa') {
      return res.status(200).json(await buscarPessoa(body.termo, { rest, bx: bitrixConfigurado() ? bx : null }));
    }
    if (acao === 'importar') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      if (!(u.role === 'closer' || ehGestao(u))) return res.status(403).json({ error: 'Só closer e gestão do Comercial.' });
      const r = await importarDoBitrix(u, body);
      return res.status(r.status).json(r.body);
    }
    if (acao === 'negocio-rapido') {
      if (!(u.role === 'closer' || ehGestao(u))) return res.status(403).json({ error: 'Só closer e gestão do Comercial.' });
      const r = await negocioRapido(u, body);
      return res.status(r.status).json(r.body);
    }
    // 0207: pré-venda marcada/desfeita no banco (RPC closer_pre_venda) → Bitrix agora.
    if (acao === 'pre-venda') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      const id = String(body.negocioId || '');
      if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Cartão inválido.' });
      // Venda já consolidada → ok "já consolidada" (sem tocar no Bitrix) — ver _closerEspelho.js.
      const r = await espelhar(id, u, {
        preVenda: true,
        comentario: (n, valor) => (emPreVenda(n)
          ? `⚡ VAGA RESERVADA (pré-venda) no QS por ${u.name || 'closer'}: ${brl(valor)}. O cliente fechou; a consolidação (pagamento) vem depois e não conta a venda de novo.`
          : `↩️ Reserva/pré-venda DESFEITA no QS por ${u.name || 'closer'}. O negócio voltou pra "${NOME_ETAPA[n.etapa] || n.etapa}".`),
      });
      return res.status(r.status).json(r.body);
    }
    // Conferir pela tela (gestão): a mesma lista do GET, sem enviar nada.
    if (acao === 'conferir-bitrix') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      if (!ehGestao(u)) return res.status(403).json({ error: 'Só a gestão do Comercial.' });
      return res.status(200).json(await conferirBitrix(body.escopo === 'todos' ? 'todos' : 'fila', body.pular));
    }
    if (acao === 'espelhar') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      const id = String(body.negocioId || '');
      if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Cartão inválido.' });
      const r = await espelhar(id, u);
      return res.status(r.status).json(r.body);
    }
    // 30/11: depois do "Cancelar venda" de qualquer área (Rel/Ops/Fin), o card do
    // closer vai pro Bitrix agora (trava em api/_closerCancelamento.js).
    // 09/12 (0515): o closer trocou o SDR do cartão → "Quem fez o agendamento" no Bitrix.
    if (acao === 'sdr-bitrix') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      const r = await sdrNoBitrix(u, String(body.negocioId || ''));
      return res.status(r.status).json(r.body);
    }
    if (acao === 'espelhar-cancelamento') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      const r = await espelharCancelamento(String(body.cancelamentoId || ''), u, { rest, ehGestao, espelhar });
      return res.status(r.status).json(r.body);
    }
    if (acao === 'espelhar-venda-ligada') {
      if (!bitrixConfigurado()) return res.status(503).json({ error: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
      const r = await espelharVendaLigada(String(body.vendaId || ''), u, { rest, ehGestao, espelhar, podeMexerVenda,
        espelharRel: (id) => espelharVendaRel(id, { rest, bx, usuariosDoBitrix }) });
      return res.status(r.status).json(r.body);
    }
    if (acao.startsWith('contrato-') || acao === 'zapsign-testar') {
      // 07/12: Rel/Ops também (contrato da venda deles); cada ação confere o dono (carregarDono).
      if (!(u.role === 'closer' || ehGestao(u) || podeMexerVenda(u))) return res.status(403).json({ error: 'Só closer, Operacional, Relacionamento e gestão.' });
      const r = await acaoDeContrato(acao, req, u, body);
      if (r) return res.status(r.status).json(r.body);
    }
    return res.status(400).json({ error: 'Ação inválida.' });
  } catch (e) {
    console.error('[closer]', e?.message);
    return res.status(500).json({ error: e?.message || 'Falhou.' });
  }
}

export default comSentry(comPulso((req) => (req.query?.acao === 'cron-bitrix' ? 'closer-bitrix' : null), handler));
