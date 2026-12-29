// api/avisos.js
// -----------------------------------------------------------------------------
// AVISOS NA TELA (0196, 22/10/2026) — a parte que depende do RELÓGIO.
//
// Cron da Vercel a cada 5 min (GET com Bearer CRON_SECRET, igual aos outros):
//   1. qs_avisos_tempo()  → prazo de solicitação vencendo (faltam 30 min) ou
//      estourado, reunião começando em ~10 min, etapas da Esteira que vencem
//      hoje (1 aviso por pessoa por dia) e o resumo das tarefas atrasadas do
//      SDR às 9h. Tudo idempotente: a chave do aviso impede repetir.
//   1b. qs_avisos_vagas() → expedição acima do limite de vagas (0490), pro Ops.
//   1c. vigiarSaude()     → saúde dos números na Meta (0519, a cada ~20 min).
//   1d. vigiarIntegracoes() → integração parada vira vermelho no Mapa vivo + sino (29/12).
//   1e. avisarCartoesLiberados() → cartão virtual liberado/recusado pelo Financeiro → sino de quem pediu (29/12).
//   2. qs_avisos_limpar() → apaga avisos lidos há mais de 30 dias.
//
// Os avisos "de ação" (pedido novo, passou pra você, concluída, comentário…)
// nascem na hora pelos gatilhos do banco — não passam por aqui.
// -----------------------------------------------------------------------------

import { rest, segredoConfere } from './_supabaseAdmin.js';
import { comSentry } from './_sentry.js';
import { vigiarSaude } from './_metaSaude.js';
import { comPulso } from './_rotinaPulso.js';
import { vigiarIntegracoes } from './_integracoesSaude.js';
import { avisarCartoesLiberados } from './_cartaoAvisos.js';

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'Use GET' });
  const segredo = String(process.env.CRON_SECRET || '').trim();
  const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'Não autorizado' });

  const saida = {};
  try {
    saida.tempo = await rest('rpc/qs_avisos_tempo', { method: 'POST', body: {} });
  } catch (e) {
    console.error('[avisos] tempo falhou:', String(e?.message || '').slice(0, 200));
    saida.erroTempo = String(e?.message || 'falhou').slice(0, 200);
  }
  // 0315: pedido "Nova" há 2h úteis sem dono → aviso pro gestor do setor (1 vez por pedido).
  // Antes da 0315 aplicada a função não existe: só registra e segue.
  try {
    saida.semDono = await rest('rpc/qs_avisos_sol_sem_dono', { method: 'POST', body: {} });
  } catch (e) {
    console.warn('[avisos] sem dono falhou:', String(e?.message || '').slice(0, 200));
  }
  // 0490: expedição com mais gente que vagas → aviso pro setor operacional.
  try {
    saida.vagas = await rest('rpc/qs_avisos_vagas', { method: 'POST', body: {} });
  } catch (e) {
    console.warn('[avisos] vagas falhou:', String(e?.message || '').slice(0, 200));
  }
  // 0519: saúde dos números na Meta (qualidade, limite, restrição) — a cada ~20 min.
  try {
    saida.metaSaude = await vigiarSaude();
  } catch (e) {
    console.warn('[avisos] saúde da Meta falhou:', String(e?.message || '').slice(0, 200));
  }
  // 29/12: integração parada (Conta Simples, Asaas, Mercado Pago, Pix, WhatsApp) → Mapa vivo vermelho + sino.
  try {
    saida.integracoes = await vigiarIntegracoes();
  } catch (e) {
    console.warn('[avisos] integrações falhou:', String(e?.message || '').slice(0, 200));
  }
  // 29/12: cartão virtual liberado (ou recusado) pelo Financeiro → sino de quem pediu.
  try {
    saida.cartao = await avisarCartoesLiberados();
  } catch (e) {
    console.warn('[avisos] cartão virtual falhou:', String(e?.message || '').slice(0, 200));
  }
  try {
    saida.apagados = await rest('rpc/qs_avisos_limpar', { method: 'POST', body: {} });
  } catch (e) {
    console.warn('[avisos] limpeza falhou:', String(e?.message || '').slice(0, 200));
    saida.erroLimpeza = String(e?.message || 'falhou').slice(0, 200);
  }
  console.log(`[avisos] ${JSON.stringify(saida)}`);
  return res.status(saida.erroTempo ? 500 : 200).json(saida);
}

export default comSentry(comPulso('avisos', handler));
