// api/_cartaoAvisos.js
// -----------------------------------------------------------------------------
// SINO DO CARTÃO VIRTUAL (Everton, 29/12/2026): "põe aviso no sino quando o
// financeiro liberar o cartão". A cada 5 min (dentro do /api/avisos) pergunta ao
// Financeiro (função cartao-virtual, cabeçalho x-qs-servidor) quais pedidos foram
// liberados ou recusados nas últimas 24 h e avisa quem pediu. A chave do aviso
// (cartao:<id>:<situação>) impede repetir. Nenhum dado do cartão passa por aqui.
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';

const URL_CARTAO = 'https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/cartao-virtual';

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Onde o aviso abre: Comercial vai direto no Card; Operacional e Relacionamento na área. */
export function linkDoPedido(p) {
  if (p.qs_setor === 'closer') return `#closer/pipeline/${encodeURIComponent(p.qs_ref)}`;
  if (p.qs_setor === 'ops') return '#ops';
  if (p.qs_setor === 'rel') return '#rel';
  return null;
}
const AREA = { closer: 'comercial', ops: 'operacional', rel: 'relacionamento' };

/** Pedidos do Financeiro → avisos (puro, testável). */
export function avisosDosPedidos({ liberados = [], recusados = [] } = {}, idPorEmail) {
  const out = [];
  for (const p of liberados) {
    const user = idPorEmail.get(String(p.qs_usuario || '').toLowerCase());
    if (!user) continue;
    out.push({
      p_user: user, p_tipo: 'alerta', p_area: AREA[p.qs_setor] ?? null,
      p_titulo: `Cartão liberado: ${brl(p.valor)} · ${p.fornecedor}`.slice(0, 200),
      p_texto: `O Financeiro liberou o cartão virtual${p.final ? ` •••• ${p.final}` : ''} para ${p.qs_ref_nome || 'a venda'}. Abra o Card da venda e copie os dados.`,
      p_link: linkDoPedido(p), p_origem: 'cartao_virtual', p_origem_id: p.id, p_chave: `cartao:${p.id}:liberado:${p.liberado_em}`,
    });
  }
  for (const p of recusados) {
    const user = idPorEmail.get(String(p.qs_usuario || '').toLowerCase());
    if (!user) continue;
    out.push({
      p_user: user, p_tipo: 'alerta', p_area: AREA[p.qs_setor] ?? null,
      p_titulo: `Cartão recusado: ${brl(p.valor)} · ${p.fornecedor}`.slice(0, 200),
      p_texto: `O Financeiro recusou o pedido de cartão para ${p.qs_ref_nome || 'a venda'}${p.motivo ? `: ${p.motivo}` : '.'}`,
      p_link: linkDoPedido(p), p_origem: 'cartao_virtual', p_origem_id: p.id, p_chave: `cartao:${p.id}:recusado`,
    });
  }
  return out;
}

export async function avisarCartoesLiberados() {
  const segredo = String(process.env.FIN_PIX_QS_SECRET || '').trim();
  if (!segredo) return { erro: 'falta FIN_PIX_QS_SECRET' };
  const r = await fetch(URL_CARTAO, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-qs-servidor': segredo },
    body: JSON.stringify({ acao: 'avisos' }), signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.erro) return { erro: `financeiro ${r.status}` };
  const emails = [...new Set([...(j.liberados || []), ...(j.recusados || [])].map((p) => String(p.qs_usuario || '').toLowerCase()).filter(Boolean))];
  if (!emails.length) return { avisos: 0 };
  const users = await rest(`qs_users?select=id,email&is_active=eq.true&email=in.(${emails.map((e) => `"${e.replace(/"/g, '')}"`).join(',')})`).catch(() => []);
  const idPorEmail = new Map((users || []).map((u) => [String(u.email || '').toLowerCase(), u.id]));
  let n = 0;
  for (const a of avisosDosPedidos(j, idPorEmail)) {
    try { await rest('rpc/qs_aviso_criar', { method: 'POST', body: a }); n++; } catch { /* segue os outros */ }
  }
  return { avisos: n };
}
