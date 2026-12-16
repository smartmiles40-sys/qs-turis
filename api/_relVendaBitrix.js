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

/**
 * deps: { rest, bx, usuariosDoBitrix }
 * Devolve { ok, dealId?, etapa?, mensagem? }.
 */
export async function espelharVendaRel(vendaId, deps) {
  const { rest, bx, usuariosDoBitrix } = deps;
  const v = primeiro(await rest(`qs_vendas?select=id,origem,estado,valor_total,cliente_id,negocio_id,vendedor_id,rel_responsavel_id,criado_por&id=eq.${vendaId}&limit=1`));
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
  let resp = null;
  const uid = v.vendedor_id || v.rel_responsavel_id || v.criado_por;
  if (uid) {
    const email = String(primeiro(await rest(`qs_users?select=email&id=eq.${uid}&limit=1`))?.email || '').toLowerCase().trim();
    if (email) resp = (await usuariosDoBitrix()).get(email) || null;
  }

  const comum = { OPPORTUNITY: Number(v.valor_total) || 0, CURRENCY_ID: 'BRL', ORIGINATOR_ID: 'qs', ORIGIN_ID: v.id };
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
