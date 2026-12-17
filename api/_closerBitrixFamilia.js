// api/_closerBitrixFamilia.js
// -----------------------------------------------------------------------------
// A FAMÍLIA DA VENDA NO BITRIX (0351, Bruno 09/11/2026)
//   "O card da família tem que ficar no Bitrix também! Assim fazemos
//    double-check de todas as pessoas que vão e não esquecemos ninguém."
//
// REGRA JÁ DECIDIDA (Dashboard, migration 20261001_id_pai_herda_fonte no outro
// Supabase): CADA CARD = 1 VENDA COM O PRÓPRIO VALOR; o card filho aponta pro
// pai em "Número do ID pai" (UF_CRM_1790891281841) e herda a origem/fonte dele.
// Por isso, com família:
//   • cada pessoa que não é o titular ganha um card FILHO (contato próprio,
//     mesma pipeline/coluna do pai, ID pai preenchido, OPPORTUNITY = valor dela,
//     título "Família Silva — Maria (filho(a))");
//   • o card PAI (o do lead) passa a levar SÓ o que não foi pros filhos
//     (total da venda − soma dos filhos) — senão o Dashboard conta em dobro.
//
// IDEMPOTENTE: o id do card filho fica em qs_venda_pessoas.bitrix_deal_id. Antes
// de criar, procura no Bitrix um filho que já aponte pro pai e case pela PESSOA
// (contato → CPF → nome normalizado; título só desempata — o time faz card à
// mão com qualquer título). Dois cards casando = erro pra conferir, não escolhe.
// Pessoa que SAIU da venda: o card NÃO é apagado — o QS escreve na timeline do
// filho e do pai e marca 'removida_avisada'. 30/11: na mesma hora o card filho
// dela vai a VALOR 0 e pra coluna de cancelamento ("Cancelamento/Desistência",
// a mesma do mapa venda_cancelada) — senão o Dashboard conta em dobro (o pai já
// voltou a levar o valor dela). Card em outro funil: só zera o valor.
//
// Duas camadas, como o _closerBitrixPlano.js:
//   • funções PURAS (montar payload, decidir o que fazer) — testadas sem rede;
//   • espelharFamilia(): a execução, com `bx`/`rest` injetáveis (o teste passa
//     um fetch de mentira).
// Quem chama: api/_closerEspelho.js (via api/closer.js → espelhar(), o mesmo caminho do botão e do cron;
// o cron só roda com CLOSER_CRON_BITRIX_LIGADO=1 — trava de lá, não daqui).
// -----------------------------------------------------------------------------

import { CAMPO_DATA_VENDA, CAMPO_TIPO_VENDA, ETAPAS_ENCERRADAS, colunaParaEtapa, etapaParaColuna } from './_closerBitrixPlano.js';

export const CAMPO_ID_PAI = 'UF_CRM_1790891281841';      // "Número do ID pai" (texto) — negócio
export const CAMPO_DEAL_CPF = 'UF_CRM_1762288761917';    // CPF — negócio (api/rel-viagens.js)
export const CAMPO_DEAL_NASC = 'UF_CRM_1756148121396';   // Data de nascimento — negócio
export const CAMPO_CONTATO_CPF = 'UF_CRM_1749757426655'; // CPF — contato

// 15/12 (time comercial: "o card criado dentro de outro não leva vendedor, SDR, expedição e data da
// venda"): o filho HERDA do pai. Só preenche o vazio — o que alguém pôs no card do filho fica.
// "Quem fez o agendamento" (SDR) e "Responsável pela reunião" (o closer, pro Dashboard e pra comissão)
// têm o id no catálogo do banco: chegam em `camposHerdados` (ALIAS_HERDADOS, api/closer.js).
// DE PROPÓSITO ficam de fora as datas de agendamento e de reunião: a reunião foi UMA só, e com elas
// no filho a R.R e o bônus do SDR contariam em dobro.
export const CAMPO_VENDEDOR = 'UF_CRM_1746633208073';
export const CAMPO_EXPEDICAO = 'UF_CRM_1768941254969';   // "Nome da expedição" (enum)
export { CAMPO_DATA_VENDA };
export const ALIAS_HERDADOS = ['sdr_agendou', 'resp_reuniao'];
const HERDADOS_FIXOS = [CAMPO_VENDEDOR, CAMPO_EXPEDICAO, CAMPO_DATA_VENDA];
const todosHerdados = (extras) => [...new Set([...HERDADOS_FIXOS, ...(extras || [])].filter((k) => /^UF_CRM_\w+$/.test(String(k || ''))))];
/** O valor de um campo do card ('' = vazio; o Bitrix devolve null, '', false, [] ou 0 no enum vazio). */
function valorHerdavel(card, k) {
  const v = card?.[k];
  const t = v === false || v === true ? '' : limpa(Array.isArray(v) ? v[0] : v);
  if (!t || t === '0') return '';
  return k === CAMPO_DATA_VENDA ? t.slice(0, 10) : t; // data sem fuso: não escorrega um dia
}

export const ROTULO_VINCULO = {
  conjuge: 'cônjuge', filho: 'filho(a)', pai_mae: 'pai/mãe', irmao: 'irmão(ã)', amigo: 'amigo(a)', outro: 'acompanhante',
};
const CAMPOS_ORIGEM = ['SOURCE_ID', 'SOURCE_DESCRIPTION', 'UTM_SOURCE', 'UTM_MEDIUM', 'UTM_CAMPAIGN', 'UTM_CONTENT', 'UTM_TERM'];
const PARTICULAS = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'jr', 'jr.', 'junior', 'júnior', 'filho', 'neto', 'sobrinho']);

const centavos = (v) => Math.round(Number(v || 0) * 100) / 100;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const limpa = (v) => String(v ?? '').trim();
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** "Ana Maria da Silva Filho" → "Silva" (o sobrenome de família, sem partícula/sufixo). */
export function sobrenome(nome) {
  const partes = limpa(nome).split(/\s+/).filter(Boolean);
  for (let i = partes.length - 1; i > 0; i--) {
    if (!PARTICULAS.has(partes[i].toLowerCase())) return partes[i];
  }
  return partes[0] || '';
}
export const primeiroNome = (nome) => limpa(nome).split(/\s+/)[0] || '';

/** "Família Silva — Maria (filho(a))" */
export function tituloFilho(titularNome, pessoa) {
  const fam = sobrenome(titularNome);
  const rot = ROTULO_VINCULO[pessoa?.vinculo] || 'acompanhante';
  return `${fam ? `Família ${fam}` : 'Família'} — ${primeiroNome(pessoa?.nome) || 'Acompanhante'} (${rot})`;
}

/**
 * 30/11: o que mudar no card filho de quem SAIU da venda: valor 0 e a coluna de
 * cancelamento do funil (colunaParaEtapa 'venda_cancelada'). Só move de coluna
 * quando o card está no MESMO funil da lista (outro funil = só zera o valor) e
 * quando o card foi lido (sem o card, não arrisca a coluna).
 */
export function encerrarRemovida({ achado, para, lista }) {
  const f = {};
  if (!achado || Number(achado.OPPORTUNITY || 0) !== 0) { f.OPPORTUNITY = 0; f.CURRENCY_ID = 'BRL'; }
  if (!achado) return f;
  const col = colunaParaEtapa(lista, 'venda_cancelada');
  const mesmoFunil = String(achado.CATEGORY_ID ?? '0') === String(para?.funil ?? '0');
  if (col && mesmoFunil && String(achado.STAGE_ID) !== col) f.STAGE_ID = col;
  return f;
}

export const filhosAtivos = (pessoas) => (pessoas || []).filter((p) => !p.comprador && !p.removida_em);

/** Soma do que foi pros cards filhos (só quem está na venda e tem valor). */
export function somaDosFilhos(pessoas) {
  return centavos(filhosAtivos(pessoas).reduce((s, p) => s + (Number(p.valor) > 0 ? Number(p.valor) : 0), 0));
}

/**
 * O valor do card PAI: o total da venda menos o que foi pros filhos.
 * Sem filho com valor → null (o pai segue com o total, regra de antes).
 */
export function valorDoPai(totalVenda, pessoas) {
  const filhos = somaDosFilhos(pessoas);
  if (!(filhos > 0)) return null;
  return Math.max(centavos(Number(totalVenda || 0) - filhos), 0);
}

/** Contato do Bitrix pra pessoa (a ficha única é a fonte; o Bitrix só recebe). */
export function montarContato(pessoa, titularNome) {
  const p = pessoa?.cliente || pessoa || {};
  const fone = soDigitos(p.telefone);
  const cpf = soDigitos(p.cpf);
  const nasc = /^\d{4}-\d{2}-\d{2}/.test(String(p.nascimento || '')) ? String(p.nascimento).slice(0, 10) : null;
  return {
    NAME: limpa(p.nome) || 'Acompanhante',
    OPENED: 'Y',
    ...(fone ? { PHONE: [{ VALUE: fone, VALUE_TYPE: 'MOBILE' }] } : {}),
    ...(limpa(p.email) ? { EMAIL: [{ VALUE: limpa(p.email), VALUE_TYPE: 'HOME' }] } : {}),
    ...(nasc ? { BIRTHDATE: nasc } : {}),
    ...(cpf.length === 11 ? { [CAMPO_CONTATO_CPF]: cpf } : {}),
    COMMENTS: `Viaja com ${limpa(titularNome) || 'o titular'} (família da venda no QS).`,
  };
}

function comentarioDoFilho(pessoa, titularNome, dealPaiId) {
  const linhas = [
    `Card FILHO criado pelo QS: ${limpa(pessoa?.cliente?.nome) || 'acompanhante'} (${ROTULO_VINCULO[pessoa?.vinculo] || 'acompanhante'} de ${limpa(titularNome) || 'titular'}).`,
    `Negócio pai: ${dealPaiId}. Este card leva só o valor desta pessoa (${brl(pessoa?.valor)}).`,
  ];
  if (pessoa?.menor) linhas.push(`MENOR DE IDADE na viagem — responsável: ${limpa(pessoa?.responsavel_nome) || limpa(titularNome) || 'o titular'} (assina o contrato).`);
  linhas.push('A fonte dos dados é o QS (cartão do closer › Família / Quem vai).');
  return linhas.join('\n');
}

/**
 * O card filho como deve nascer.
 *   pessoa  = linha de qs_venda_pessoas com `cliente` (rel_clientes) e `responsavel_nome`
 *   dealPai = crm.deal.get do pai
 *   para    = { funil, coluna } (o mesmo destino do pai — planejarEspelho)
 */
export function montarDealFilho({ pessoa, titularNome, dealPai, para, contatoId, camposHerdados = [] }) {
  const c = pessoa?.cliente || {};
  const cpf = soDigitos(c.cpf);
  const nasc = /^\d{4}-\d{2}-\d{2}/.test(String(c.nascimento || '')) ? String(c.nascimento).slice(0, 10) : null;
  const fields = {
    TITLE: tituloFilho(titularNome, { ...pessoa, nome: c.nome }),
    CATEGORY_ID: Number(para.funil),
    STAGE_ID: String(para.coluna),
    TYPE_ID: dealPai?.TYPE_ID || 'SALE',
    OPPORTUNITY: centavos(pessoa?.valor),
    CURRENCY_ID: 'BRL',
    OPENED: 'Y',
    [CAMPO_ID_PAI]: String(dealPai?.ID ?? ''),
    COMMENTS: comentarioDoFilho(pessoa, titularNome, dealPai?.ID),
  };
  if (contatoId) fields.CONTACT_ID = String(contatoId);
  if (dealPai?.ASSIGNED_BY_ID) fields.ASSIGNED_BY_ID = dealPai.ASSIGNED_BY_ID;
  // Origem/fonte: o filho herda do pai (é a regra do Dashboard; aqui só deixa o card coerente).
  for (const k of CAMPOS_ORIGEM) if (limpa(dealPai?.[k])) fields[k] = dealPai[k];
  for (const k of todosHerdados(camposHerdados)) { const v = valorHerdavel(dealPai, k); if (v) fields[k] = v; }
  const tipo = dealPai?.[CAMPO_TIPO_VENDA];
  const tipoTxt = String(Array.isArray(tipo) ? tipo[0] ?? '' : tipo ?? '');
  if (tipoTxt) fields[CAMPO_TIPO_VENDA] = tipoTxt;
  if (cpf.length === 11) fields[CAMPO_DEAL_CPF] = cpf;
  if (nasc) fields[CAMPO_DEAL_NASC] = nasc;
  return fields;
}

/**
 * O que mudar num card filho que já existe (só o necessário — idempotente).
 * Etapa — TODOS JUNTOS (Bruno, 11/11): o filho vai pra MESMA coluna do pai em
 * toda mudança (negociação, pré-venda, ganho, perdido, cancelada). Duas exceções:
 *   • o cron (porPessoa=false) não reabre um filho que alguém ENCERROU à mão
 *     (Perdidos/Cancelamento) enquanto o pai segue aberto/em venda — quem saiu da
 *     viagem sai pelo QS (remover a pessoa), não pelo Bitrix;
 *   • filho levado à mão pra OUTRO funil: só a pessoa (botão) traz de volta —
 *     aí vai CATEGORY_ID + STAGE_ID (a execução usa crm.item.update).
 */
export function diffDealFilho({ atual, desejado, lista, porPessoa = false, camposHerdados = [], dataVenda = null }) {
  const f = {};
  if (!atual) return f;
  if (limpa(atual.TITLE) !== limpa(desejado.TITLE)) f.TITLE = desejado.TITLE;
  if (Math.abs(Number(atual.OPPORTUNITY || 0) - Number(desejado.OPPORTUNITY || 0)) > 0.009) {
    f.OPPORTUNITY = desejado.OPPORTUNITY;
    f.CURRENCY_ID = 'BRL';
  }
  if (String(atual[CAMPO_ID_PAI] ?? '') !== String(desejado[CAMPO_ID_PAI])) f[CAMPO_ID_PAI] = desejado[CAMPO_ID_PAI];
  // CPF/nascimento: só preenche o vazio (quem corrigiu à mão no Bitrix não perde).
  for (const k of [CAMPO_DEAL_CPF, CAMPO_DEAL_NASC]) {
    if (desejado[k] && !limpa(Array.isArray(atual[k]) ? atual[k][0] : atual[k])) f[k] = desejado[k];
  }
  // Herdados do pai: idem, só o vazio.
  for (const k of todosHerdados(camposHerdados)) if (desejado[k] && !valorHerdavel(atual, k)) f[k] = desejado[k];
  // 17/12: a data da venda CONFIRMADA no cartão vale pra família toda (senão cada card cai num mês).
  if (dataVenda && valorHerdavel(atual, CAMPO_DATA_VENDA) !== dataVenda) f[CAMPO_DATA_VENDA] = dataVenda;
  const mesmoFunil = String(atual.CATEGORY_ID ?? '0') === String(desejado.CATEGORY_ID);
  if (!mesmoFunil) {
    if (porPessoa) { f.CATEGORY_ID = desejado.CATEGORY_ID; f.STAGE_ID = desejado.STAGE_ID; }
    return f;
  }
  if (String(atual.STAGE_ID) !== String(desejado.STAGE_ID)) {
    const noBitrix = etapaParaColuna(lista, atual.STAGE_ID).etapa;
    const alvo = etapaParaColuna(lista, desejado.STAGE_ID).etapa;
    const encerradoAMao = ETAPAS_ENCERRADAS.includes(noBitrix) && !ETAPAS_ENCERRADAS.includes(alvo);
    if (porPessoa || !encerradoAMao) f.STAGE_ID = desejado.STAGE_ID;
  }
  return f;
}

/** "José  da SILVA" → "jose da silva" (sem acento, sem caixa, espaço simples). */
export const normalizaNome = (v) => limpa(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ');
const primeiroValor = (v) => (Array.isArray(v) ? v[0] : v);
const listaIds = (ids) => (ids.length <= 2 ? ids.join(' e ') : `${ids.slice(0, -1).join(', ')} e ${ids[ids.length - 1]}`);
export const msgAmbiguo = (nome, ids) => `dois cards filhos parecem ser de ${limpa(nome) || 'acompanhante'} (IDs ${listaIds(ids)}) — confira no Bitrix`;

/**
 * Acha, entre os filhos que já apontam pro pai no Bitrix (ID pai = pai), o card
 * desta pessoa. O time NÃO segue o padrão de título — o card pode ter sido feito
 * à mão. Ordem: id que o QS já gravou → CONTATO do deal = contato da pessoa
 * (bitrix_contato_id / telefone / e-mail, resolvido antes em `contatoId`) →
 * CPF do deal → nome normalizado (do contato do deal ou o título inteiro = nome).
 * Título só desempata dentro de um nível. Sobrou mais de um → não escolhe.
 *   opts = { contatoId, nomesContato: {contactId: nome}, ocupados: Set(dealIds de outras pessoas) }
 * Devolve { deal } | { ambiguos: [ids] } | null.
 */
export function acharFilhoExistente(existentes, pessoa, titulo, opts = {}) {
  const todos = existentes || [];
  const porId = pessoa?.bitrix_deal_id && todos.find((d) => String(d.ID) === String(pessoa.bitrix_deal_id));
  if (porId) return { deal: porId };
  const ocupados = opts.ocupados || new Set();
  const lista = todos.filter((d) => !ocupados.has(String(d.ID)));
  const c = pessoa?.cliente || {};
  const nome = normalizaNome(c.nome);
  const desempata = (cands) => {
    if (cands.length <= 1) return cands[0] ? { deal: cands[0] } : null;
    const t = normalizaNome(titulo);
    let pelos = cands.filter((d) => normalizaNome(d.TITLE) === t);
    if (pelos.length !== 1 && nome) pelos = cands.filter((d) => normalizaNome(d.TITLE).includes(nome));
    return pelos.length === 1 ? { deal: pelos[0] } : { ambiguos: cands.map((d) => String(d.ID)) };
  };
  const contato = opts.contatoId || pessoa?.bitrix_contato_id || c.bitrix_contato_id;
  if (contato) {
    const r = desempata(lista.filter((d) => String(d.CONTACT_ID ?? '') === String(contato)));
    if (r) return r;
  }
  const cpf = soDigitos(c.cpf);
  if (cpf.length === 11) {
    const r = desempata(lista.filter((d) => soDigitos(primeiroValor(d[CAMPO_DEAL_CPF])) === cpf));
    if (r) return r;
  }
  if (nome) {
    const nomes = opts.nomesContato || {};
    const r = desempata(lista.filter((d) =>
      (d.CONTACT_ID && normalizaNome(nomes[String(d.CONTACT_ID)]) === nome) || normalizaNome(d.TITLE) === nome));
    if (r) return r;
  }
  return null;
}

/**
 * O PLANO da família (sem rede): uma ação por pessoa.
 *   { tipo: 'criar' | 'atualizar' | 'igual' | 'avisar_removida' | 'nada' | 'erro', pessoa, dealId?, fields?, motivo? }
 *   contatos     = { [pessoa.id]: contactId } achados antes (telefone/e-mail), sem criar
 *   nomesContato = { [contactId]: "Nome Completo" } dos contatos dos filhos existentes
 */
export function planejarFamilia({ pessoas, titularNome, dealPai, para, lista, existentes = [], porPessoa = false, contatos = {}, nomesContato = {}, camposHerdados = [], dataVenda = null }) {
  const acoes = [];
  // Card que já é de alguém (id gravado) não serve pra outra pessoa.
  const ocupados = new Set((pessoas || []).map((p) => p.bitrix_deal_id).filter(Boolean).map(String));
  for (const p of pessoas || []) {
    if (p.comprador) continue;
    const titulo = tituloFilho(titularNome, { ...p, nome: p?.cliente?.nome });
    const outros = new Set([...ocupados].filter((id) => id !== String(p.bitrix_deal_id ?? '')));
    const r = acharFilhoExistente(existentes, p, titulo, { contatoId: contatos[p.id], nomesContato, ocupados: outros });
    if (r?.ambiguos) {
      acoes.push({ tipo: 'erro', pessoa: p, motivo: msgAmbiguo(p?.cliente?.nome, r.ambiguos) });
      continue;
    }
    const achado = r?.deal || null;
    if (achado) ocupados.add(String(achado.ID));
    if (p.removida_em) {
      const dealId = p.bitrix_deal_id || achado?.ID || null;
      if (dealId && p.bitrix_status !== 'removida_avisada') {
        const card = achado || (existentes || []).find((d) => String(d.ID) === String(dealId)) || null;
        acoes.push({ tipo: 'avisar_removida', pessoa: p, dealId: String(dealId), fields: encerrarRemovida({ achado: card, para, lista }) });
      }
      else acoes.push({ tipo: 'nada', pessoa: p, motivo: dealId ? 'já avisado' : 'saiu antes de ter card' });
      continue;
    }
    const desejado = montarDealFilho({ pessoa: p, titularNome, dealPai, para, contatoId: achado?.CONTACT_ID || null, camposHerdados });
    if (!achado) { acoes.push({ tipo: 'criar', pessoa: p, fields: desejado }); continue; }
    const fields = diffDealFilho({ atual: achado, desejado, lista, porPessoa, camposHerdados, dataVenda });
    acoes.push({ tipo: Object.keys(fields).length ? 'atualizar' : 'igual', pessoa: p, dealId: String(achado.ID), fields });
  }
  return acoes;
}

// ═════════════════════════════════════════════════════════════════════════════
// Execução (rede). `bx(metodo, params)` e `rest(path, opts)` injetáveis.
// ═════════════════════════════════════════════════════════════════════════════

const SELECT_PESSOAS = 'id,venda_id,cliente_id,comprador,vinculo,menor,valor,aereo_incluso,removida_em,' +
  'bitrix_deal_id,bitrix_contato_id,bitrix_status,' +
  'cliente:rel_clientes!qs_venda_pessoas_cliente_id_fkey(id,nome,telefone,email,cpf,nascimento,bitrix_contato_id),' +
  'responsavel:rel_clientes!qs_venda_pessoas_responsavel_cliente_id_fkey(nome)';

const COLS_VENDA = 'id,valor_total,cliente_id';
const COLS_VENDA_ESTADO = `${COLS_VENDA},estado,reservada_em,consolidada_em,cancelada_em,cancelada_motivo`;

/**
 * A venda do cartão (com o `estado` da 0356 quando existir). null = o cartão não tem venda.
 * Erro de leitura LANÇA (nunca vira null calado): sem a família o pai iria com o valor cheio.
 */
export async function carregarVenda(negocioId, { rest }) {
  try {
    return (await rest(`qs_vendas?select=${COLS_VENDA_ESTADO}&negocio_id=eq.${negocioId}&limit=1`))?.[0] || null;
  } catch (e) {
    // Banco ainda sem a 0356 (colunas de estado): lê do jeito de antes.
    if (!/estado|reservada_em|cancelada_em|cancelada_motivo|consolidada_em/.test(String(e?.message || ''))) throw e;
    return (await rest(`qs_vendas?select=${COLS_VENDA}&negocio_id=eq.${negocioId}&limit=1`))?.[0] || null;
  }
}

/**
 * A venda do cartão + as pessoas (service_role). null = sem venda ou banco sem a 0351.
 * Qualquer outro erro LANÇA — quem chama (o espelho) trata como erro do cartão.
 */
export async function carregarFamilia(negocioId, { rest }) {
  const venda = await carregarVenda(negocioId, { rest });
  if (!venda) return null;
  let pessoas;
  try {
    pessoas = (await rest(`qs_venda_pessoas?select=${SELECT_PESSOAS}&venda_id=eq.${venda.id}&order=criado_em.asc`)) || [];
  } catch (e) {
    if (/qs_venda_pessoas/.test(String(e?.message || ''))) return null; // banco sem a 0351
    throw e;
  }
  for (const p of pessoas) p.responsavel_nome = p.responsavel?.nome || null;
  return { venda, pessoas };
}

/** O contato da pessoa no Bitrix SEM criar: id guardado → telefone → e-mail. null = não achou. */
async function acharContato(pessoa, { bx }) {
  const c = pessoa.cliente || {};
  const conhecido = pessoa.bitrix_contato_id || c.bitrix_contato_id;
  if (conhecido) return String(conhecido);
  const fone = soDigitos(c.telefone);
  if (fone.length >= 10) {
    const dup = await bx('crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'PHONE', values: [fone, fone.replace(/^55/, '')] }).catch(() => null);
    if (Array.isArray(dup?.CONTACT) && dup.CONTACT[0]) return String(dup.CONTACT[0]);
  }
  if (limpa(c.email)) {
    const dup = await bx('crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'EMAIL', values: [limpa(c.email)] }).catch(() => null);
    if (Array.isArray(dup?.CONTACT) && dup.CONTACT[0]) return String(dup.CONTACT[0]);
  }
  return null;
}

async function acharOuCriarContato(pessoa, titularNome, { bx }, jaAchado) {
  const achado = jaAchado || await acharContato(pessoa, { bx });
  if (achado) return String(achado);
  const id = await bx('crm.contact.add', { fields: montarContato(pessoa, titularNome), params: { REGISTER_SONET_EVENT: 'N' } });
  return id ? String(id) : null;
}

/** Recado de VENDA CANCELADA (mesmo padrão da "pessoa que saiu": o card não é apagado). */
export function textoVendaCancelada({ papel, nome, quando, motivo }) {
  const d = quando ? String(quando).slice(0, 10).split('-').reverse().join('/') : 'hoje';
  const pq = limpa(motivo) ? ` Motivo: ${limpa(motivo)}.` : '';
  return papel === 'filho'
    ? `⛔ VENDA CANCELADA no QS em ${d} (família — ${limpa(nome) || 'acompanhante'}).${pq} A pré-venda/reserva foi desfeita e a vaga voltou. Este card NÃO foi apagado: confira com o closer.`
    : `⛔ VENDA CANCELADA no QS em ${d}.${pq} A pré-venda/reserva foi desfeita, a vaga voltou e o card saiu da coluna de venda. Os cards filhos da família receberam o mesmo aviso e a mesma coluna.`;
}

/** Soma do valor dos filhos ATIVOS que existem no Bitrix (o que o pai pode descontar). */
export const somaNoBitrix = (noBitrix) => centavos((noBitrix || []).reduce((s, x) => s + (Number(x.valor) > 0 ? Number(x.valor) : 0), 0));

/** crm.deal.update; com CATEGORY_ID (filho em outro funil) usa o crm.item.update. */
async function atualizarFilho(dealId, fields, { bx }) {
  const { CATEGORY_ID, STAGE_ID, ...resto } = fields;
  if (CATEGORY_ID === undefined) {
    await bx('crm.deal.update', { id: Number(dealId), fields, params: { REGISTER_SONET_EVENT: 'Y' } });
    return;
  }
  await bx('crm.item.update', { entityTypeId: 2, id: Number(dealId), fields: { categoryId: Number(CATEGORY_ID), ...(STAGE_ID ? { stageId: String(STAGE_ID) } : {}) } });
  if (Object.keys(resto).length) await bx('crm.deal.update', { id: Number(dealId), fields: resto, params: { REGISTER_SONET_EVENT: 'Y' } });
}

/**
 * Cria/atualiza os cards filhos do pai `dealPai`. Roda ANTES de o pai ser
 * reduzido (api/_closerEspelho.js): o pai só desconta `valorNoBitrix`, a soma dos
 * filhos que de fato EXISTEM no Bitrix depois desta rodada.
 *   cancelada = { quando, motivo } → cada filho ativo ganha o recado de venda cancelada.
 * Devolve { criados, atualizados, iguais, avisados, canceladasAvisadas, erros: [{nome, msg}],
 *           noBitrix: [{pessoaId, dealId, valor}], valorNoBitrix }.
 * Nunca lança: erro de uma pessoa fica na linha dela (bitrix_status='erro').
 */
export async function espelharFamilia({ familia, titularNome, dealPai, para, lista, porPessoa = false, cancelada = null, camposHerdados = [], dataVenda = null }, { bx, rest, agora = () => new Date().toISOString() }) {
  const out = { criados: [], atualizados: 0, iguais: 0, avisados: 0, canceladasAvisadas: 0, erros: [], noBitrix: [], valorNoBitrix: 0 };
  const pessoas = familia?.pessoas || [];
  if (!pessoas.some((p) => !p.comprador)) return out;
  // Card que já existe (id gravado) conta mesmo se esta rodada falhar nele.
  const existe = new Map(filhosAtivos(pessoas).filter((p) => p.bitrix_deal_id).map((p) => [p.id, String(p.bitrix_deal_id)]));
  const fechar = () => {
    out.noBitrix = filhosAtivos(pessoas).filter((p) => existe.has(p.id)).map((p) => ({ pessoaId: p.id, dealId: existe.get(p.id), valor: Number(p.valor || 0) }));
    out.valorNoBitrix = somaNoBitrix(out.noBitrix);
    return out;
  };

  // Filhos que já apontam pro pai (idempotência mesmo se o QS perdeu o id).
  let existentes = [];
  try {
    existentes = (await bx('crm.deal.list', {
      filter: { [CAMPO_ID_PAI]: String(dealPai.ID) },
      select: ['ID', 'TITLE', 'CONTACT_ID', 'CATEGORY_ID', 'STAGE_ID', 'OPPORTUNITY', CAMPO_ID_PAI, CAMPO_DEAL_CPF, CAMPO_DEAL_NASC,
        ...todosHerdados(camposHerdados)], // sem eles no select, o preenchido pareceria vazio
    })) || [];
  } catch (e) {
    out.erros.push({ nome: 'família', msg: `não consegui listar os cards filhos (${e?.message || 'erro'})` });
    return fechar();
  }
  // Card filho que o QS conhece mas não veio na lista (alguém mudou o ID pai): lê direto.
  for (const p of pessoas) {
    if (p.bitrix_deal_id && !existentes.some((d) => String(d.ID) === String(p.bitrix_deal_id))) {
      const d = await bx('crm.deal.get', { id: Number(p.bitrix_deal_id) }).catch(() => null);
      if (d) existentes.push(d);
    }
  }

  // Card feito à mão (sem o título do QS): casa pela pessoa. Só busca contato/nome
  // de quem ainda não tem o card reconhecido pelo id (o cron não gasta chamada à toa).
  const contatos = {};
  const nomesContato = {};
  const semCard = pessoas.filter((p) => !p.comprador
    && !(p.bitrix_deal_id && existentes.some((d) => String(d.ID) === String(p.bitrix_deal_id))));
  if (semCard.length && existentes.length) {
    for (const p of semCard) {
      const id = await acharContato(p, { bx }).catch(() => null);
      if (id) contatos[p.id] = id;
    }
    const ids = [...new Set(existentes.map((d) => d.CONTACT_ID).filter((v) => v && String(v) !== '0').map(String))];
    if (ids.length) {
      const cs = await bx('crm.contact.list', { filter: { '@ID': ids }, select: ['ID', 'NAME', 'SECOND_NAME', 'LAST_NAME'] }).catch(() => []);
      for (const c of cs || []) nomesContato[String(c.ID)] = [c.NAME, c.SECOND_NAME, c.LAST_NAME].map(limpa).filter(Boolean).join(' ');
    }
  }

  const acoes = planejarFamilia({ pessoas, titularNome, dealPai, para, lista, existentes, porPessoa, contatos, nomesContato, camposHerdados, dataVenda });
  const marcar = (p, campos) => rest(`qs_venda_pessoas?id=eq.${p.id}`, {
    method: 'PATCH', prefer: 'return=minimal', body: { ...campos, bitrix_em: agora(), atualizado_em: agora() },
  }).catch((e) => console.warn('[closer-familia] marcar', p.id, e?.message));

  for (const a of acoes) {
    const p = a.pessoa;
    const nome = p.cliente?.nome || 'acompanhante';
    try {
      if (a.tipo === 'nada') continue;
      if (a.tipo === 'erro') throw new Error(a.motivo); // ambíguo: não cria nem escolhe
      if (a.tipo === 'avisar_removida') {
        const quando = String(p.removida_em || agora()).slice(0, 10).split('-').reverse().join('/');
        // 30/11: primeiro zera/encerra o card (se falhar, nada foi comentado e a próxima rodada tenta de novo).
        const f = a.fields || {};
        if (Object.keys(f).length) await atualizarFilho(a.dealId, f, { bx });
        const feito = f.STAGE_ID ? 'O valor foi zerado e o card foi para Cancelamento/Desistência' : 'O valor deste card foi zerado';
        await bx('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(a.dealId), ENTITY_TYPE: 'deal',
          COMMENT: `⚠️ ${nome} SAIU da venda no QS em ${quando}. ${feito} (o card não foi apagado), para o Dashboard não contar em dobro.` } });
        await bx('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(dealPai.ID), ENTITY_TYPE: 'deal',
          COMMENT: `⚠️ Família: ${nome} saiu da venda no QS em ${quando}. O card filho ${a.dealId} ficou com valor 0${f.STAGE_ID ? ' em Cancelamento/Desistência' : ''}.` } });
        await marcar(p, { bitrix_status: 'removida_avisada', bitrix_deal_id: a.dealId, bitrix_erro: null });
        out.avisados++;
        continue;
      }
      let dealId = a.dealId || null;
      let contatoId = null;
      if (a.tipo === 'criar') {
        contatoId = await acharOuCriarContato(p, titularNome, { bx }, contatos[p.id]);
        const fields = contatoId ? { ...a.fields, CONTACT_ID: contatoId } : a.fields;
        dealId = String(await bx('crm.deal.add', { fields, params: { REGISTER_SONET_EVENT: 'N' } }) || '');
        if (!dealId) throw new Error('o Bitrix não devolveu o id do card');
        out.criados.push({ nome, dealId, valor: Number(p.valor || 0), vinculo: p.vinculo });
        // A ficha guarda o contato (o próximo card desta pessoa reaproveita).
        if (contatoId && p.cliente?.id && !p.cliente?.bitrix_contato_id) {
          await rest(`rel_clientes?id=eq.${p.cliente.id}&bitrix_contato_id=is.null`, {
            method: 'PATCH', prefer: 'return=minimal', body: { bitrix_contato_id: contatoId },
          }).catch(() => null);
        }
      } else if (a.tipo === 'atualizar') {
        await atualizarFilho(dealId, a.fields, { bx });
        out.atualizados++;
      } else {
        out.iguais++;
      }
      existe.set(p.id, String(dealId));
      if (cancelada) {
        const ok = await bx('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(dealId), ENTITY_TYPE: 'deal',
          COMMENT: textoVendaCancelada({ papel: 'filho', nome, quando: cancelada.quando, motivo: cancelada.motivo }) } }).catch(() => null);
        if (ok) out.canceladasAvisadas++;
      }
      const existente = (existentes || []).find((d) => String(d.ID) === String(dealId));
      await marcar(p, {
        bitrix_status: 'ok', bitrix_erro: null, bitrix_deal_id: dealId,
        bitrix_contato_id: contatoId || existente?.CONTACT_ID || p.bitrix_contato_id || null,
      });
    } catch (e) {
      const msg = String(e?.message || 'falhou').slice(0, 300);
      out.erros.push({ nome, msg });
      if (a.dealId && !p.removida_em) existe.set(p.id, String(a.dealId));
      await marcar(p, { bitrix_status: 'erro', bitrix_erro: msg, ...(a.dealId ? { bitrix_deal_id: a.dealId } : {}) });
    }
  }

  // O pai ganha um recado com a família quando nasce card filho novo.
  if (out.criados.length) {
    const linhas = out.criados.map((c) => `• ${c.nome} (${ROTULO_VINCULO[c.vinculo] || 'acompanhante'}) — card ${c.dealId} — ${brl(c.valor)}`);
    await bx('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(dealPai.ID), ENTITY_TYPE: 'deal',
      COMMENT: `👨‍👩‍👧 Família no QS: ${filhosAtivos(pessoas).length + 1} pessoas nesta venda. Cards filhos criados agora:\n${linhas.join('\n')}\nEste card (pai) passa a levar só o valor do titular.` } }).catch(() => null);
  }
  return fechar();
}

/** Uma linha pro histórico do cartão / bitrix_erro. */
export function resumoDaFamilia(r) {
  if (!r) return '';
  const partes = [];
  if (r.criados?.length) partes.push(`${r.criados.length} card(s) filho(s) criado(s)`);
  if (r.atualizados) partes.push(`${r.atualizados} atualizado(s)`);
  if (r.avisados) partes.push(`${r.avisados} saída(s) avisada(s)`);
  if (r.canceladasAvisadas) partes.push(`venda cancelada avisada em ${r.canceladasAvisadas} card(s) filho(s)`);
  if (r.erros?.length) partes.push(`falhou: ${r.erros.map((e) => `${e.nome} (${e.msg})`).join('; ')}`);
  return partes.length ? `Família: ${partes.join(', ')}.` : '';
}
