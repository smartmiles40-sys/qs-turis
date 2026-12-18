// api/_relVendaBitrix.js
// -----------------------------------------------------------------------------
// VENDA DO RELACIONAMENTO NO BITRIX (14/12/2026, Everton: "o relacionamento também
// sobe venda… precisa refletir também"). Venda subida pelo Rel SEM cartão do closer
// vai pro funil "Comercial 2 - Relacionamento" (CATEGORY_ID 3):
//   reservada   (Pix de entrada / vaga reservada) → C3:PREPAYMENT_INVOICE "Emissão"
//   consolidada (venda lançada)                    → C3:WON "Venda Realizada"
//   cancelada                                      → só um comentário no negócio (não mexe na etapa)
// Idempotente: o negócio leva ORIGINATOR_ID='qs' + ORIGIN_ID=<id da venda>; procura antes
// de criar. Se o cliente já tem negócio ABERTO no Comercial 2 (mesmo contato), usa esse.
// Nunca volta etapa (Venda Realizada não desce pra Emissão).
// 16/12 (Everton: "todas com o mesmo caminho e no Dashboard oficial"): venda do OPERACIONAL sem cartão vai do
// mesmo jeito pro funil "Operações" (CATEGORY_ID 41), que o Dashboard já conta:
//   reservada → C41:UC_KGKHUJ "Em Emissão" · consolidada → C41:WON "Negócio ganho".
// (Venda do Comercial segue pelo cartão do closer no Comercial 1.)
// -----------------------------------------------------------------------------

export const REL_CATEGORIA = 3;
export const ETAPA_REL = { reservada: 'C3:PREPAYMENT_INVOICE', consolidada: 'C3:WON' };
export const OPS_CATEGORIA = 41;
export const ETAPA_OPS = { reservada: 'C41:UC_KGKHUJ', consolidada: 'C41:WON' };
/** Funil de cada setor (venda sem cartão do closer). */
export const FUNIL_DO_SETOR = {
  rel: { categoria: REL_CATEGORIA, etapas: ETAPA_REL, nome: 'Relacionamento' },
  ops: { categoria: OPS_CATEGORIA, etapas: ETAPA_OPS, nome: 'Operacional' },
};
const ORDEM = { 'C3:PREPAYMENT_INVOICE': 1, 'C3:WON': 2, 'C41:UC_KGKHUJ': 1, 'C41:WON': 2 };

/** Pra onde o negócio vai (null = não mexe). Puro, testável. */
export function etapaAlvo(estadoVenda, etapaAtual, origem = 'rel') {
  const alvo = (FUNIL_DO_SETOR[origem] || FUNIL_DO_SETOR.rel).etapas[estadoVenda] || null;
  if (!alvo) return null;
  if (etapaAtual && (ORDEM[etapaAtual] || 0) >= ORDEM[alvo]) return null;
  return alvo;
}

const primeiro = (x) => (Array.isArray(x) ? x[0] : null);

// 16/12 (Everton: "cliquei em reenviar e não atualizou no Dashboard"): o Dashboard conta a venda pelos
// campos do card, não pela etapa. Os mesmos que o time preenche à mão no funil Operações:
export const CAMPO_TIPO_VENDA = 'UF_CRM_1743296167520';   // "Tipo de venda" (enum, id em string)
export const CAMPO_DATA_VENDA = 'UF_CRM_1767827179708';   // "Data da venda realizada"
export const CAMPO_VALOR_TOTAL = 'UF_CRM_1770124224965';  // "Valor total (para todas as pessoas)"
export const CAMPO_QUEM_VENDEU = 'UF_CRM_1767800716195';  // "Quem realizou a venda?" (enum por pessoa)
export const CAMPO_VENDEDOR_TXT = 'UF_CRM_1746633208073'; // "Vendedor" (texto)
/** Tipo do item → "Tipo de venda" do Bitrix (mesma tabela de src/propostas/lib.ts ID_TIPO_VENDA). */
export const ID_TIPO_VENDA = {
  aereo: '71', pacote: '67', expedicao: '69', hospedagem: '77', seguro: '73',
  passeio: '75', transfer: '75', trem: '75', carro: '75', concierge: '229', cruzeiro: '325', visto: '79', outro: '79',
};
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Opção do enum "Quem realizou a venda?" pelo nome (nome + sobrenome; senão só o primeiro nome se for único). */
export function opcaoQuemVendeu(nome, opcoes) {
  const n = semAcento(nome).split(' ');
  if (!n[0]) return null;
  const lista = (opcoes || []).map((o) => ({ id: String(o.ID), p: semAcento(o.VALUE).split(' ') }));
  const cheio = lista.find((o) => o.p[0] === n[0] && o.p.length > 1 && n.includes(o.p[o.p.length - 1]));
  if (cheio) return cheio.id;
  const soPrimeiro = lista.filter((o) => o.p[0] === n[0]);
  return soPrimeiro.length === 1 ? soPrimeiro[0].id : null;
}
/** Data (AAAA-MM-DD, horário de Brasília) de um timestamp. */
export const diaSp = (ts) => (ts ? new Date(new Date(ts).getTime() - 3 * 3600_000).toISOString().slice(0, 10) : null);
/** Campos que o Dashboard lê. Puro, testável. */
export function camposDaVenda({ venda, itens, nomeVendedor, opcoesVendedor }) {
  const principal = [...(itens || [])].sort((a, b) => (Number(b.valor) || 0) - (Number(a.valor) || 0))[0];
  const f = {};
  if (principal?.tipo) f[CAMPO_TIPO_VENDA] = ID_TIPO_VENDA[principal.tipo] || '79';
  // 0537 (17/12): a data que quem lançou confirmou; sem ela, o dia em que a venda foi reservada/lançada.
  const confirmada = /^\d{4}-\d{2}-\d{2}/.test(String(venda.data_venda_realizada || '')) ? String(venda.data_venda_realizada).slice(0, 10) : null;
  const dia = confirmada || diaSp(venda.reservada_em || venda.consolidada_em || venda.criado_em);
  if (dia) f[CAMPO_DATA_VENDA] = dia;
  if (Number(venda.valor_total) > 0) f[CAMPO_VALOR_TOTAL] = String(Number(venda.valor_total));
  if (nomeVendedor) {
    f[CAMPO_VENDEDOR_TXT] = nomeVendedor;
    const op = opcaoQuemVendeu(nomeVendedor, opcoesVendedor);
    if (op) f[CAMPO_QUEM_VENDEU] = op;
  }
  return f;
}

/**
 * deps: { rest, bx, usuariosDoBitrix }
 * Devolve { ok, dealId?, etapa?, mensagem? }.
 */
export async function espelharVendaRel(vendaId, deps) {
  const { rest, bx, usuariosDoBitrix } = deps;
  const v = primeiro(await rest(`qs_vendas?select=*&id=eq.${vendaId}&limit=1`));
  if (!v) return { ok: false, mensagem: 'Venda não encontrada.' };
  const funil = FUNIL_DO_SETOR[v.origem];
  if (v.negocio_id || !funil) return { ok: true, mensagem: 'Não é venda do Rel/Operacional sem cartão.' };
  const CAT = funil.categoria, ETAPAS = funil.etapas, setor = funil.nome;

  const cli = v.cliente_id ? primeiro(await rest(`rel_clientes?select=nome,bitrix_contato_id&id=eq.${v.cliente_id}&limit=1`)) : null;
  const contato = cli?.bitrix_contato_id ? String(cli.bitrix_contato_id) : null;

  let deal = primeiro(await bx('crm.deal.list', { filter: { ORIGINATOR_ID: 'qs', ORIGIN_ID: v.id }, select: ['ID', 'STAGE_ID', 'CATEGORY_ID'] }));
  if (!deal && contato) {
    deal = primeiro(await bx('crm.deal.list', {
      filter: { CATEGORY_ID: CAT, CONTACT_ID: contato, CLOSED: 'N' },
      order: { DATE_MODIFY: 'DESC' }, select: ['ID', 'STAGE_ID', 'CATEGORY_ID'],
    }));
  }

  if (v.estado === 'cancelada') {
    if (deal) await bx('crm.timeline.comment.add', { fields: { ENTITY_ID: Number(deal.ID), ENTITY_TYPE: 'deal', COMMENT: `Venda CANCELADA no QS (${setor}). Conferir e mover a etapa aqui se for o caso.` } }).catch(() => null);
    return { ok: true, dealId: deal?.ID ?? null, mensagem: deal ? 'Cancelamento anotado no Bitrix.' : 'Sem negócio no Bitrix.' };
  }

  const alvo = etapaAlvo(v.estado, deal && String(deal.CATEGORY_ID) === String(CAT) ? deal.STAGE_ID : null, v.origem);
  if (!ETAPAS[v.estado]) return { ok: true, mensagem: 'Venda em negociação: o Bitrix ainda não muda.' };

  // Responsável: quem vendeu → quem cuida no Rel → quem subiu (por e-mail).
  let resp = null, nomeVendedor = null;
  const uid = v.vendedor_id || v.rel_responsavel_id || v.criado_por;
  if (uid) {
    const u = primeiro(await rest(`qs_users?select=email,name&id=eq.${uid}&limit=1`));
    const email = String(u?.email || '').toLowerCase().trim();
    nomeVendedor = String(u?.name || '').trim() || null;
    if (email) resp = (await usuariosDoBitrix()).get(email) || null;
  }
  // Campos que o Dashboard lê (tipo, data da venda, valor total, quem vendeu).
  const itens = await rest(`qs_venda_itens?select=tipo,valor&venda_id=eq.${v.id}`).catch(() => []);
  let opcoesVendedor = [];
  try { opcoesVendedor = (await bx('crm.deal.fields', {}))?.[CAMPO_QUEM_VENDEU]?.items || []; } catch { /* sem a lista: vai só o texto */ }
  const dash = camposDaVenda({ venda: v, itens: Array.isArray(itens) ? itens : [], nomeVendedor, opcoesVendedor });

  const comum = { OPPORTUNITY: Number(v.valor_total) || 0, CURRENCY_ID: 'BRL', ORIGINATOR_ID: 'qs', ORIGIN_ID: v.id, ...dash };
  if (deal) {
    const mesmoFunil = String(deal.CATEGORY_ID) === String(CAT);
    const fields = { ...comum, ...(alvo ? { STAGE_ID: alvo } : {}) };
    if (!mesmoFunil) delete fields.STAGE_ID; // negócio de outro funil achado pelo ORIGIN_ID: só atualiza valor
    await bx('crm.deal.update', { id: deal.ID, fields });
    return { ok: true, dealId: deal.ID, etapa: alvo ?? deal.STAGE_ID };
  }
  const fields = {
    ...comum,
    TITLE: `Venda ${setor} · ${cli?.nome || 'Cliente'}`.slice(0, 250),
    CATEGORY_ID: CAT, STAGE_ID: ETAPAS[v.estado],
    ...(contato ? { CONTACT_ID: contato } : {}),
    ...(resp ? { ASSIGNED_BY_ID: resp } : {}),
    COMMENTS: `Criado pelo QS: venda subida pelo ${setor}.`,
  };
  const id = await bx('crm.deal.add', { fields });
  return { ok: true, dealId: id, etapa: ETAPAS[v.estado], criado: true };
}
