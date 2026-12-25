// api/kanban.js
// -----------------------------------------------------------------------------
// KANBAN IGUAL AO BITRIX (07/12/2026) — a função de servidor do quadro.
// Contrato completo em docs/KANBAN.md. Uma função só, roteada por `acao`.
//
// POST (Authorization: Bearer <jwt do Supabase>), corpo JSON { acao, ... }:
//   mover            { cartao_id, etapa_id }       → Bitrix (crm.item.update) e QS
//   comentar         { cartao_id, texto }          → crm.timeline.comment.add e QS
//   campo            { cartao_id, chave, valor }   → sistema/bitrix: Bitrix e QS; qs: só QS
//   criar            { funil_id, etapa_id, titulo, valor?, responsavel_id?, contato_nome?, telefone?, email? }
//   puxar-historico  { cartao_id }                 → traz colunas + comentários do Bitrix desse cartão
//   campos-bitrix    { funil_id? }   (admin)       → UF_CRM_* do Bitrix pra tela de config
//   sincronizar      { funil_id? }   (admin)       → roda a sincronização agora
//   (0503 — estrutura; quem pode: kb_pode_estruturar / kb_pode_criar_funil)
//   criar-funil      { nome, grupo:'expedicoes', colunas?: string[] } → crm.category.add + colunas
//   criar-etapa      { funil_id, nome, cor?, depois_de? }             → crm.status.add
//   editar-etapa     { etapa_id, nome?, cor?, ordem?: 'esquerda'|'direita' } → crm.status.update
//   apagar-etapa     { etapa_id }  (só coluna vazia no QS E no Bitrix) → crm.status.delete
// GET:
//   ?acao=cron   (Vercel Cron, Bearer CRON_SECRET, a cada 2 min) → api/_kanbanSync.js
//   ?acao=status (Bearer jwt de admin)                          → progresso da importação
//
// Respostas: { ok: true, ... } ou { ok: false, erro: "texto pra pessoa" }.
// Env: BITRIX_WEBHOOK_BASE, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET.
// -----------------------------------------------------------------------------

import { rest, segredoConfere } from './_supabaseAdmin.js';
import { bitrixConfigurado } from './_bitrixLead.js';
import { getSupabaseUserId } from './_wa.js';
import { comSentry } from './_sentry.js';
import { rodarSync, statusSync } from './_kanbanSync.js';
import { UUID_RE, mover, comentar, campo, criar, camposBitrix, puxarHistorico } from './_kanbanAcoes.js';
import { criarFunil, criarEtapa, editarEtapa, apagarEtapa } from './_kanbanEstrutura.js';
import { comPulso } from './_rotinaPulso.js';

const PRAZO_CRON_MS = 45_000;   // maxDuration 60 no vercel.json; sobra folga pra gravar o estado

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }

/** Usuário do QS por trás do JWT (ativo), ou null. */
export async function quemChama(req) {
  const id = await getSupabaseUserId(req.headers['authorization']);
  if (!id || !UUID_RE.test(id)) return null;
  const u = (await rest(`qs_users?select=id,name,role,setores,is_active&id=eq.${id}&limit=1`).catch(() => null))?.[0];
  return u?.is_active ? u : null;
}

/** Roteia uma ação POST já autenticada. Devolve { status, body }. */
export async function rotear(acao, u, body) {
  const ehAdmin = u.role === 'admin';
  switch (acao) {
    case 'mover': return mover(u, body);
    case 'comentar': return comentar(u, body);
    case 'campo': return campo(u, body);
    case 'criar': return criar(u, body);
    case 'puxar-historico': return puxarHistorico(u, body);
    case 'criar-funil': return criarFunil(u, body);
    case 'criar-etapa': return criarEtapa(u, body);
    case 'editar-etapa': return editarEtapa(u, body);
    case 'apagar-etapa': return apagarEtapa(u, body);
    case 'campos-bitrix':
      if (!ehAdmin) return { status: 403, body: { ok: false, erro: 'Só o admin configura os campos.' } };
      return camposBitrix();
    case 'sincronizar': {
      if (!ehAdmin) return { status: 403, body: { ok: false, erro: 'Só o admin pode forçar a sincronização.' } };
      const funilId = body.funil_id ? String(body.funil_id) : null;
      const r = await rodarSync({ prazoMs: 40_000, forcarEstrutura: true, funilId, quem: u.name || u.id });
      return { status: 200, body: r };
    }
    default:
      return { status: 400, body: { ok: false, erro: 'Ação inválida.' } };
  }
}

async function handler(req, res) {
  // req.query vem da Vercel; a ponte do `vite dev` não preenche — lê da URL também.
  const acaoQ = String(req.query?.acao || new URL(req.url || '', 'http://x').searchParams.get('acao') || '');

  if (req.method === 'GET') {
    if (acaoQ === 'cron') {
      const segredo = String(process.env.CRON_SECRET || '').trim();
      const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
      if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ ok: false, erro: 'Sem autorização.' });
      if (!bitrixConfigurado()) return res.status(503).json({ ok: false, erro: 'Falta BITRIX_WEBHOOK_BASE.' });
      try { return res.status(200).json(await rodarSync({ prazoMs: PRAZO_CRON_MS })); }
      catch (e) { console.error('[kanban] cron', e?.message); return res.status(500).json({ ok: false, erro: e?.message || 'Falhou.' }); }
    }
    if (acaoQ === 'status') {
      const u = await quemChama(req);
      if (!u) return res.status(401).json({ ok: false, erro: 'Entre de novo no QS.' });
      if (u.role !== 'admin') return res.status(403).json({ ok: false, erro: 'Só o admin vê a sincronização.' });
      try { return res.status(200).json(await statusSync()); }
      catch (e) { console.error('[kanban] status', e?.message); return res.status(500).json({ ok: false, erro: 'Não consegui ler o status.' }); }
    }
    return res.status(400).json({ ok: false, erro: 'Ação inválida.' });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, erro: 'Use POST.' });
  }
  const u = await quemChama(req);
  if (!u) return res.status(401).json({ ok: false, erro: 'Entre de novo no QS.' });
  if (!bitrixConfigurado()) return res.status(503).json({ ok: false, erro: 'Falta BITRIX_WEBHOOK_BASE na Vercel.' });
  const body = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  const acao = String(body.acao || acaoQ || '');
  try {
    const r = await rotear(acao, u, body);
    return res.status(r.status).json(r.body);
  } catch (e) {
    console.error('[kanban]', acao, e?.message);
    return res.status(500).json({ ok: false, erro: 'Algo deu errado no servidor. Tente de novo.' });
  }
}

export default comSentry(comPulso((req) => (req.query?.acao === 'cron' ? 'kanban-sync' : null), handler));
