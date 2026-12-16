// api/_closerCancelamento.js
// -----------------------------------------------------------------------------
// 30/11 (Subir venda, frente C): depois do "Cancelar venda" (venda_cancelamento,
// 0433) feito por QUALQUER área, o card do closer sai do Dashboard NA HORA — sem
// esperar o cron (que está desligado: CLOSER_CRON_BITRIX_LIGADO).
//
// O botão do Rel/Ops/Fin não é dono do cartão, então o 'espelhar' normal (que
// exige closer dono ou gestão) recusaria. Aqui a trava é outra: o cancelamento
// TEM de existir em qs_cancelamentos, ter sido feito por quem chama (ou a gestão
// do Comercial pede) e cada cartão só é enviado se a venda dele estiver mesmo
// CANCELADA no banco. O envio em si é o mesmo espelharCartao (u = null, igual ao
// cron): leva o estado do QS pro Bitrix, nada além disso.
// -----------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Os cartões do closer a reenviar por causa de um cancelamento.
 *   deps = { rest, ehGestao(u) }
 * Devolve { status, body } em caso de recusa, ou { negocios: string[] }.
 */
export async function cartoesDoCancelamento(cancelamentoId, u, deps) {
  const { rest, ehGestao } = deps;
  if (!UUID_RE.test(String(cancelamentoId || ''))) return { status: 400, body: { error: 'Cancelamento inválido.' } };
  const c = (await rest(`qs_cancelamentos?select=id,criado_por,venda_ids&id=eq.${cancelamentoId}&limit=1`))?.[0];
  if (!c) return { status: 404, body: { error: 'Cancelamento não encontrado.' } };
  if (!(c.criado_por === u?.id || ehGestao(u))) return { status: 403, body: { error: 'Só quem cancelou (ou a gestão) reenvia ao Bitrix.' } };
  const vendas = (Array.isArray(c.venda_ids) ? c.venda_ids : []).filter((x) => UUID_RE.test(String(x)));
  if (!vendas.length) return { negocios: [] };
  const linhas = await rest(`qs_vendas?select=negocio_id,estado&id=in.(${vendas.join(',')})&negocio_id=not.is.null`);
  const negocios = [...new Set((linhas || []).filter((v) => v.estado === 'cancelada' && v.negocio_id).map((v) => v.negocio_id))];
  return { negocios };
}

/** Envia cada cartão (best-effort: erro num não derruba os outros). */
export async function espelharCancelamento(cancelamentoId, u, deps) {
  const r = await cartoesDoCancelamento(cancelamentoId, u, deps);
  if (!r.negocios) return r;
  const resultados = [];
  for (const id of r.negocios) {
    try {
      const x = await deps.espelhar(id, null);
      resultados.push({ negocioId: id, ok: !!x?.body?.ok, status: x?.body?.status ?? null, mensagem: x?.body?.mensagem ?? x?.body?.error ?? null });
    } catch (e) {
      resultados.push({ negocioId: id, ok: false, status: 'erro', mensagem: e?.message || 'falhou' });
    }
  }
  return { status: 200, body: { ok: resultados.every((x) => x.ok), cartoes: resultados.length, resultados } };
}

/**
 * 30/11: venda subida pelo Rel/Ops LIGADA a um cartão do closer → o cartão vai
 * pro Bitrix na hora (o 'espelhar' normal recusa quem não é o closer dono).
 * Trava: a venda tem de ter cartão, ser de origem rel/ops e quem chama ter
 * subido/vendido a venda (ou ser gestão).
 */
export async function espelharVendaLigada(vendaId, u, deps) {
  const { rest, ehGestao } = deps;
  if (!UUID_RE.test(String(vendaId || ''))) return { status: 400, body: { error: 'Venda inválida.' } };
  const v = (await rest(`qs_vendas?select=id,origem,negocio_id,criado_por,vendedor_id,rel_responsavel_id,estado&id=eq.${vendaId}&limit=1`))?.[0];
  if (!v) return { status: 404, body: { error: 'Venda não encontrada.' } };
  if (!v.negocio_id) {
    // 14/12: venda do Rel sem cartão → funil Comercial 2 (api/_relVendaBitrix.js).
    // 16/12: e a do Operacional sem cartão → funil Operações (41).
    if (!['rel', 'ops'].includes(v.origem) || !deps.espelharRel) return { status: 200, body: { ok: true, cartoes: 0 } };
    if (!(v.criado_por === u?.id || v.vendedor_id === u?.id || v.rel_responsavel_id === u?.id || ehGestao(u) || deps.podeMexerVenda?.(u))) {
      return { status: 403, body: { error: 'Só o Relacionamento/Operacional (ou a gestão) envia a venda ao Bitrix.' } };
    }
    try {
      const x = await deps.espelharRel(v.id);
      return { status: 200, body: { ok: !!x?.ok, cartoes: 0, rel: true, dealId: x?.dealId ?? null, mensagem: x?.mensagem ?? null } };
    } catch (e) {
      return { status: 200, body: { ok: false, cartoes: 0, rel: true, mensagem: e?.message || 'falhou' } };
    }
  }
  if (!['rel', 'ops'].includes(v.origem)) return { status: 403, body: { error: 'Venda do closer vai pelo botão do cartão.' } };
  if (!(v.criado_por === u?.id || v.vendedor_id === u?.id || ehGestao(u))) return { status: 403, body: { error: 'Só quem subiu a venda (ou a gestão) reenvia ao Bitrix.' } };
  try {
    const x = await deps.espelhar(v.negocio_id, null);
    return { status: 200, body: { ok: !!x?.body?.ok, cartoes: 1, mensagem: x?.body?.mensagem ?? x?.body?.error ?? null } };
  } catch (e) {
    return { status: 200, body: { ok: false, cartoes: 1, mensagem: e?.message || 'falhou' } };
  }
}
