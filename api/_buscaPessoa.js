// api/_buscaPessoa.js
// -----------------------------------------------------------------------------
// BUSCA NA HORA (02/12, Bruno): no Subir venda / Quem vai, o vendedor digita
// nome, CPF ou telefone e vê quem já existe — primeiro no QS (rel_clientes),
// depois no Bitrix (contatos). Escolheu → a tela preenche nome, telefone,
// e-mail, CPF, nascimento, passaporte, RG e endereço (o que existir).
//
// Só LEITURA e só sob demanda (uma busca por digitação, com debounce na tela):
// não importa nem copia contatos em massa. Quem veio do Bitrix e ainda não tem
// ficha leva o `bitrix_contato_id` junto: quando a ficha nascer (venda_subir /
// venda_familia_salvar, 0445) ela já fica ligada a esse contato — o QS não cria
// outro contato no Bitrix.
//
// Quem chama: POST /api/closer { acao: 'buscar-pessoa', termo } (usuário logado).
//
// Campos do CONTATO no Bitrix (os mesmos que o resto do QS já usa):
//   CPF  UF_CRM_1749757426655 (api/_relPessoaBitrix.js) · CPF 2 UF_CRM_1752691408782 (api/_contrato.js)
//   RG   UF_CRM_1768940114697 (api/_contrato.js)
//   Passaporte UF_CRM_1752523114589 · validade UF_CRM_1752523126895 (api/rel-viagens.js)
//   Endereço: ADDRESS, ADDRESS_2, ADDRESS_CITY, ADDRESS_PROVINCE, ADDRESS_POSTAL_CODE
//   (os mesmos que api/_contrato.js lê pro contrato). Número e bairro o Bitrix não
//   separa — vão dentro da rua, como estão lá.
// -----------------------------------------------------------------------------

import { CAMPO_CONTATO_CPF } from './_relPessoaBitrix.js';
import { variantesDeTelefone } from './_bitrixLead.js';

const CAMPO_CONTATO_CPF2 = 'UF_CRM_1752691408782';
const CAMPO_CONTATO_RG = 'UF_CRM_1768940114697';
const CAMPO_CONTATO_PASSAPORTE = 'UF_CRM_1752523114589';
const CAMPO_CONTATO_PASSAPORTE_VAL = 'UF_CRM_1752523126895';

const MAX = 8;
const COLS_QS = 'id,nome,telefone,email,cpf,nascimento,rg,passaporte,passaporte_validade,bitrix_contato_id,' +
  'endereco_cep,endereco_rua,endereco_numero,endereco_complemento,endereco_bairro,endereco_cidade,endereco_estado';
const SELECT_BX = ['ID', 'NAME', 'SECOND_NAME', 'LAST_NAME', 'PHONE', 'EMAIL', 'BIRTHDATE',
  'ADDRESS', 'ADDRESS_2', 'ADDRESS_CITY', 'ADDRESS_PROVINCE', 'ADDRESS_POSTAL_CODE',
  CAMPO_CONTATO_CPF, CAMPO_CONTATO_CPF2, CAMPO_CONTATO_RG, CAMPO_CONTATO_PASSAPORTE, CAMPO_CONTATO_PASSAPORTE_VAL];

const limpa = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const data10 = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : '');
/** 0465: minúsculas e sem acento — igual à coluna rel_clientes.nome_busca ("José" → "jose"). */
export const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const cpfFormatado = (c) => `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;

/**
 * O que o termo é (puro, testável): CPF (11 dígitos), telefone (8+ dígitos) ou nome (3+ letras).
 * null = curto demais / nada pra procurar.
 */
export function tipoDoTermo(termo) {
  const t = limpa(termo);
  const d = soDigitos(t);
  if (/^[\d\s().+-]+$/.test(t)) {
    // 11 dígitos pode ser CPF ou celular com DDD: procura dos dois jeitos.
    if (d.length === 11) return { tipo: 'cpf_ou_telefone', valor: d };
    if (d.length >= 8) return { tipo: 'telefone', valor: d };
    return null;
  }
  // Nome: só letras (com acento), espaço, apóstrofo e hífen — o resto sai (vai num filtro do PostgREST).
  const nome = t.replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (nome.replace(/\s/g, '').length < 3) return null;
  return { tipo: 'nome', valor: nome };
}

/** Linha do QS → sugestão. */
export function sugestaoDoQs(c) {
  return {
    origem: 'qs', cliente_id: c.id, bitrix_contato_id: limpa(c.bitrix_contato_id) || null,
    nome: limpa(c.nome), telefone: limpa(c.telefone), email: limpa(c.email), cpf: soDigitos(c.cpf),
    nascimento: data10(c.nascimento), rg: limpa(c.rg), passaporte: limpa(c.passaporte), passaporte_validade: data10(c.passaporte_validade),
    endereco: {
      cep: limpa(c.endereco_cep), rua: limpa(c.endereco_rua), numero: limpa(c.endereco_numero), complemento: limpa(c.endereco_complemento),
      bairro: limpa(c.endereco_bairro), cidade: limpa(c.endereco_cidade), estado: limpa(c.endereco_estado),
    },
  };
}

const valorUf = (v) => {
  if (Array.isArray(v)) return limpa(v.find((x) => limpa(x)) ?? '');
  if (v && typeof v === 'object') return limpa(v.VALUE ?? '');
  return limpa(v);
};

/** Contato do Bitrix → sugestão (puro). */
export function sugestaoDoBitrix(c) {
  const fone = Array.isArray(c?.PHONE) ? limpa(c.PHONE.find((x) => limpa(x?.VALUE))?.VALUE) : '';
  const email = Array.isArray(c?.EMAIL) ? limpa(c.EMAIL.find((x) => limpa(x?.VALUE))?.VALUE) : '';
  const cpf = soDigitos(valorUf(c?.[CAMPO_CONTATO_CPF]) || valorUf(c?.[CAMPO_CONTATO_CPF2]));
  return {
    origem: 'bitrix', cliente_id: null, bitrix_contato_id: String(c?.ID ?? ''),
    nome: limpa([c?.NAME, c?.SECOND_NAME, c?.LAST_NAME].filter((x) => limpa(x)).join(' ')),
    telefone: soDigitos(fone), email: email.toLowerCase(), cpf: cpf.length === 11 ? cpf : '',
    nascimento: data10(c?.BIRTHDATE), rg: valorUf(c?.[CAMPO_CONTATO_RG]),
    passaporte: valorUf(c?.[CAMPO_CONTATO_PASSAPORTE]), passaporte_validade: data10(valorUf(c?.[CAMPO_CONTATO_PASSAPORTE_VAL])),
    endereco: {
      cep: limpa(c?.ADDRESS_POSTAL_CODE), rua: limpa(c?.ADDRESS), numero: '', complemento: limpa(c?.ADDRESS_2),
      bairro: '', cidade: limpa(c?.ADDRESS_CITY), estado: limpa(c?.ADDRESS_PROVINCE),
    },
  };
}

async function buscarNoQs(t, { rest }) {
  const base = `rel_clientes?select=${COLS_QS}&mesclado_em_id=is.null&arquivado_em=is.null&limit=${MAX}`;
  if (t.tipo === 'nome') {
    const palavras = semAcento(t.valor).split(' ').filter((p) => p.length >= 2).slice(0, 4);
    const filtro = palavras.map((p) => `nome_busca.ilike.*${encodeURIComponent(p)}*`).join(',');
    return rest(`${base}&and=(${filtro})&order=nome.asc`);
  }
  const ors = [];
  if (t.tipo === 'cpf' || t.tipo === 'cpf_ou_telefone') ors.push(`cpf.eq.${t.valor}`);
  if (t.tipo === 'telefone' || t.tipo === 'cpf_ou_telefone') ors.push(`telefone.like.*${t.valor.slice(-8)}`);
  return rest(`${base}&or=(${ors.join(',')})&order=nome.asc`);
}

async function buscarNoBitrix(t, { bx }) {
  const lista = async (filter) => (await bx('crm.contact.list', { filter, select: SELECT_BX, order: { ID: 'DESC' } }, 8_000)) || [];
  const achados = [];
  if (t.tipo === 'nome') {
    const p = t.valor.split(' ');
    achados.push(...await lista({ '%NAME': t.valor }));
    if (p.length > 1) achados.push(...await lista({ '%NAME': p[0], '%LAST_NAME': p[p.length - 1] }));
  }
  if (t.tipo === 'cpf' || t.tipo === 'cpf_ou_telefone') {
    achados.push(...await lista({ [CAMPO_CONTATO_CPF]: [t.valor, cpfFormatado(t.valor)] }));
    achados.push(...await lista({ [CAMPO_CONTATO_CPF2]: [t.valor, cpfFormatado(t.valor)] }));
  }
  if (t.tipo === 'telefone' || t.tipo === 'cpf_ou_telefone') {
    const dup = await bx('crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'PHONE', values: variantesDeTelefone(t.valor) }, 8_000);
    const ids = Array.isArray(dup?.CONTACT) ? dup.CONTACT.map(String).slice(0, 20) : [];
    if (ids.length) achados.push(...await lista({ ID: ids }));
  }
  const vistos = new Set();
  return achados.filter((c) => c?.ID && !vistos.has(String(c.ID)) && vistos.add(String(c.ID))).slice(0, MAX * 2);
}

/**
 * { qs: Sugestao[], bitrix: Sugestao[], bitrixErro?: string }.
 * O Bitrix fora do ar não derruba a busca do QS (vem bitrixErro).
 * Contato do Bitrix que JÁ é de uma ficha do QS aparece como QS (não duplica).
 */
export async function buscarPessoa(termo, { rest, bx = null }) {
  const t = tipoDoTermo(termo);
  if (!t) return { qs: [], bitrix: [] };
  const qsLinhas = (await buscarNoQs(t, { rest }).catch((e) => { console.error('[buscar-pessoa] qs', e?.message); return []; })) || [];
  const qs = qsLinhas.map(sugestaoDoQs);
  if (!bx) return { qs, bitrix: [], bitrixErro: 'Bitrix não ligado no servidor.' };
  let contatos = [];
  try { contatos = await buscarNoBitrix(t, { bx }); }
  catch (e) { return { qs, bitrix: [], bitrixErro: `O Bitrix não respondeu (${String(e?.message || 'erro').slice(0, 120)}).` }; }
  const jaNoQs = new Set(qs.map((s) => s.bitrix_contato_id).filter(Boolean));
  let resto = contatos.filter((c) => !jaNoQs.has(String(c.ID)));
  // Fichas do QS ligadas a esses contatos (que a busca do QS não pegou, ex.: nome escrito diferente).
  const ids = resto.map((c) => String(c.ID)).filter((x) => /^\d+$/.test(x));
  if (ids.length) {
    const ligadas = (await rest(`rel_clientes?select=${COLS_QS}&mesclado_em_id=is.null&arquivado_em=is.null&bitrix_contato_id=in.(${ids.join(',')})`).catch(() => [])) || [];
    for (const l of ligadas) if (qs.length < MAX * 2) qs.push(sugestaoDoQs(l));
    const ligados = new Set(ligadas.map((l) => limpa(l.bitrix_contato_id)));
    resto = resto.filter((c) => !ligados.has(String(c.ID)));
  }
  return { qs, bitrix: resto.slice(0, MAX).map(sugestaoDoBitrix) };
}
