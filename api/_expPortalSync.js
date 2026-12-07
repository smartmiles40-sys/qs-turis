// api/_expPortalSync.js
// -----------------------------------------------------------------------------
// QS ⇄ PORTAL DO VIAJANTE (sistema-expedicoes.vercel.app) — SÓ POR API (07/12/2026).
// Bruno: "Tudo tem ir e voltar via API, os dois sistemas só devem levar e voltar as
// informações". O QS NÃO usa chave do banco do portal: fala só com a rota
// /api/qs-sync de lá, com o segredo no header x-qs-sync (lá só existe o hash).
//
//   LEVAR  (QS → portal): fila exp_portal_fila (0504, gatilho em cada tabela das
//          Expedições) → lê a linha atual aqui → acao 'aplicar' lá. Arquivo novo: sobe
//          o blob pelo URL assinado que o portal devolve ('url-upload').
//   VOLTAR (portal → QS): acao 'puxar' (fila portal_saida de lá: senha, 1º acesso,
//          inscrição, log, anexos) → aplica aqui por exp_espelho_aplicar (liga
//          exp.espelho → não volta pra fila) → acao 'confirmar'.
//
// Ids de usuário diferem nos dois bancos: troca pelo e-mail (sem par → vazio).
// Envs: PORTAL_SYNC_SEGREDO (obrigatória), PORTAL_SYNC_URL (padrão abaixo),
//       SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';
import { TABELAS, TABELA, BUCKET, codCaminho, pedacos } from './_expEspelho.js';

const URL_PADRAO = 'https://sistema-expedicoes.vercel.app/api/qs-sync';
const FORA = new Set(['usuarios', 'audit_log']);
const ORDEM = new Map(TABELAS.map((t, i) => [t.nome, i]));
const MAX_TENTATIVAS = 10;
const enc = encodeURIComponent;
const aspas = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// ── Funções puras (tests/expedicoes/portalSync.test.ts) ─────────────────────

/** Agrupa a fila: por tabela (na ordem pais→filhos), pk → nasceu nesta leva? */
export function agruparFila(fila) {
  const porTabela = new Map();
  for (const f of fila) {
    if (FORA.has(f.tabela) || !TABELA[f.tabela]) continue;
    if (!porTabela.has(f.tabela)) porTabela.set(f.tabela, new Map());
    const m = porTabela.get(f.tabela);
    m.set(f.pk, m.get(f.pk) === true || f.op === 'INSERT');
  }
  return [...porTabela.entries()].sort((a, b) => ORDEM.get(a[0]) - ORDEM.get(b[0]));
}

/** Tira colunas geradas e troca ids de usuário pelo mapa (sem par → null). */
export function prepararLinha(cfg, linha, mapaUsuarios) {
  const out = { ...linha };
  for (const g of cfg.geradas || []) delete out[g];
  for (const c of cfg.usuarios || []) {
    if (c === cfg.pk || !(c in out) || out[c] == null) continue;
    out[c] = mapaUsuarios.get(String(out[c])) ?? null;
  }
  return out;
}

/** Mapa id→id pelo e-mail (minúsculo). */
export function mapaPorEmail(origem, destino) {
  const porEmail = new Map(destino.filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u.id]));
  const m = new Map();
  for (const u of origem) {
    const alvo = porEmail.get(String(u.email || '').toLowerCase());
    if (alvo) m.set(String(u.id), alvo);
  }
  return m;
}

// ── Rede ────────────────────────────────────────────────────────────────────

function conf(env = process.env) {
  return {
    url: String(env.PORTAL_SYNC_URL || URL_PADRAO).trim(),
    segredo: String(env.PORTAL_SYNC_SEGREDO || '').trim(),
    sbUrl: String(env.SUPABASE_URL || '').replace(/\/$/, ''),
    sbKey: String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  };
}

async function portal(c, acao, extra = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const r = await fetch(c.url, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-qs-sync': c.segredo },
      body: JSON.stringify({ acao, ...extra }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(`portal ${acao} → ${r.status} ${String(j.error || '').slice(0, 200)}`);
    return j;
  } finally { clearTimeout(t); }
}

const storageQs = (c, caminho, init = {}) => fetch(`${c.sbUrl}/storage/v1/object/${BUCKET}/${codCaminho(caminho)}`, {
  ...init, headers: { apikey: c.sbKey, Authorization: `Bearer ${c.sbKey}`, ...(init.headers || {}) },
});

async function usuariosQs() {
  return (await rest('usuarios?select=id,email&limit=1000')) || [];
}

async function lerPorPks(tabela, pk, pks) {
  const out = [];
  for (const p of pedacos(pks, 100)) {
    out.push(...((await rest(`${tabela}?select=*&${pk}=in.${enc(`(${p.map(aspas).join(',')})`)}`)) || []));
  }
  return out;
}

// ── LEVAR: QS → portal ──────────────────────────────────────────────────────

async function levar(c, ctx) {
  const fila = (await rest(`exp_portal_fila?select=id,tabela,pk,op,tentativas&tentativas=lt.${MAX_TENTATIVAS}&order=id.asc&limit=800`)) || [];
  const res = { lidas: fila.length, enviadas: 0, arquivos: 0, falhas: [] };
  if (!fila.length) return res;
  ctx.mapaParaPortal ||= mapaPorEmail(await usuariosQs(), (await portal(c, 'usuarios')).usuarios || []);

  const itens = [];
  const blobs = [];
  for (const [tabela, m] of agruparFila(fila)) {
    const cfg = TABELA[tabela];
    const linhas = await lerPorPks(tabela, cfg.pk, [...m.keys()]);
    const porPk = new Map(linhas.map((l) => [String(l[cfg.pk]), l]));
    for (const [pk, nasceu] of m) {
      const l = porPk.get(pk);
      if (!l) { itens.push({ t: tabela, op: 'del', pk }); continue; }
      itens.push({ t: tabela, op: 'up', pk, linha: prepararLinha(cfg, l, ctx.mapaParaPortal) });
      if (tabela === 'arquivos' && nasceu && l.storage_path) blobs.push({ pk, caminho: l.storage_path });
    }
  }

  // Arquivos novos: o blob vai antes da linha (o portal já acha o arquivo ao listar).
  const blobFalhou = new Set();
  for (const p of pedacos(blobs, 40)) {
    if (ctx.semTempo()) { p.forEach((b) => blobFalhou.add(`arquivos:${b.pk}`)); continue; }
    const { urls } = await portal(c, 'url-upload', { caminhos: p.map((b) => b.caminho) });
    await Promise.all(p.map(async (b) => {
      try {
        const r = await storageQs(c, b.caminho);
        if (r.status === 404) return; // sem blob aqui: nada a copiar
        if (!r.ok) throw new Error(`baixar ${r.status}`);
        const tipo = r.headers.get('content-type') || 'application/octet-stream';
        const corpo = Buffer.from(await r.arrayBuffer());
        if (!urls?.[b.caminho]) throw new Error('sem URL de upload');
        const up = await fetch(urls[b.caminho], { method: 'PUT', headers: { 'Content-Type': tipo, 'x-upsert': 'true' }, body: corpo });
        if (!up.ok) throw new Error(`subir ${up.status}`);
        res.arquivos++;
      } catch (e) {
        blobFalhou.add(`arquivos:${b.pk}`);
        res.falhas.push({ t: 'arquivos', pk: b.pk, erro: `blob: ${e.message}` });
      }
    }));
  }

  const ruins = new Map(); // "t:pk" → erro
  for (const k of blobFalhou) ruins.set(k, 'blob');
  const paraEnviar = itens.filter((i) => !ruins.has(`${i.t}:${i.pk}`));
  for (const p of pedacos(paraEnviar, 200)) {
    const r = await portal(c, 'aplicar', { itens: p });
    res.enviadas += Number(r.ok_count ?? r.ok ?? 0) || 0;
    for (const f of r.falhas || []) { ruins.set(`${f.t}:${f.pk}`, f.erro); res.falhas.push(f); }
    for (const f of r.parciais || []) ruins.set(`${f.t}:${f.pk}`, 'parcial (referência ainda não existia)');
  }

  // Confirma: apaga da fila o que foi; o que falhou fica com +1 tentativa.
  const feitas = [], falhas = [];
  for (const f of fila) (ruins.has(`${f.tabela}:${f.pk}`) ? falhas : feitas).push(f);
  for (const p of pedacos(feitas.map((f) => f.id), 200)) {
    await rest(`exp_portal_fila?id=in.(${p.join(',')})`, { method: 'DELETE', prefer: 'return=minimal' });
  }
  for (const f of falhas) {
    await rest(`exp_portal_fila?id=eq.${f.id}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { tentativas: Number(f.tentativas || 0) + 1, erro: String(ruins.get(`${f.tabela}:${f.pk}`) || '').slice(0, 500) },
    });
  }
  return res;
}

// ── VOLTAR: portal → QS ─────────────────────────────────────────────────────

async function voltar(c, ctx) {
  const { ate, itens = [] } = await portal(c, 'puxar', { limite: 300 });
  const res = { lidas: itens.length, aplicadas: 0, arquivos: 0 };
  if (!itens.length) return res;
  ctx.mapaParaQs ||= mapaPorEmail((await portal(c, 'usuarios')).usuarios || [], await usuariosQs());

  const porTabela = new Map();
  for (const i of itens) {
    if (!TABELA[i.t] || FORA.has(i.t)) continue;
    if (!porTabela.has(i.t)) porTabela.set(i.t, []);
    porTabela.get(i.t).push(i);
  }
  const ordem = [...porTabela.keys()].sort((a, b) => ORDEM.get(a) - ORDEM.get(b));

  // Anexos que o portal subiu (inscrição): copia o blob pro Storage do QS antes da linha.
  const novos = itens.filter((i) => i.t === 'arquivos' && i.op === 'up' && i.nasceu && i.linha?.storage_path);
  for (const p of pedacos(novos, 40)) {
    const { urls } = await portal(c, 'url-download', { caminhos: p.map((i) => i.linha.storage_path) });
    for (const i of p) {
      const u = urls?.[i.linha.storage_path];
      if (!u) continue;
      const r = await fetch(u);
      if (!r.ok) throw new Error(`baixar anexo do portal → ${r.status}`);
      const up = await storageQs(c, i.linha.storage_path, {
        method: 'POST', body: Buffer.from(await r.arrayBuffer()),
        headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'x-upsert': 'true' },
      });
      if (!up.ok) throw new Error(`subir anexo no QS → ${up.status}`);
      res.arquivos++;
    }
  }

  // 1º passo sem as colunas adiadas (referências que podem vir depois), 2º com elas.
  for (const passo of [1, 2]) {
    for (const t of ordem) {
      const cfg = TABELA[t];
      const adiadas = Object.keys(cfg.adiar || {});
      if (passo === 2 && !adiadas.length) continue;
      const ups = porTabela.get(t).filter((i) => i.op === 'up').map((i) => prepararLinha(cfg, i.linha, ctx.mapaParaQs));
      if (!ups.length) continue;
      const linhas = passo === 1
        ? ups.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !adiadas.includes(k))))
        : ups.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => k === cfg.pk || adiadas.includes(k))));
      const colunas = [...new Set(linhas.flatMap((l) => Object.keys(l)))];
      const r = await rest('rpc/exp_espelho_aplicar', { method: 'POST', body: { p_tabela: t, p_linhas: linhas, p_colunas: colunas } });
      if (passo === 1) res.aplicadas += Number(r?.aplicadas || 0);
    }
  }
  for (const t of ordem) {
    const dels = porTabela.get(t).filter((i) => i.op === 'del').map((i) => i.pk);
    if (dels.length) await rest('rpc/exp_espelho_apagar', { method: 'POST', body: { p_tabela: t, p_ids: dels } });
  }
  await portal(c, 'confirmar', { ate });
  return res;
}

// ── Rodada ──────────────────────────────────────────────────────────────────

export async function rodarPortalSync({ prazoMs = 45_000, env = process.env } = {}) {
  const c = conf(env);
  if (!c.segredo) return { ok: false, desligado: true, error: 'Falta PORTAL_SYNC_SEGREDO.' };
  const inicio = Date.now();
  const ctx = { semTempo: () => Date.now() - inicio > prazoMs };
  const out = { ok: true, voltar: [], levar: [], erros: [] };
  // Primeiro o que o viajante fez (senha, inscrição), depois o que o time mudou no QS.
  for (const [nome, fn] of [['voltar', voltar], ['levar', levar]]) {
    while (!ctx.semTempo()) {
      try {
        const r = await fn(c, ctx);
        out[nome].push(r);
        if (r.lidas === 0 || (nome === 'levar' && r.enviadas === 0 && r.falhas.length)) break;
      } catch (e) {
        out.ok = false;
        out.erros.push(`${nome}: ${String(e.message).slice(0, 300)}`);
        break;
      }
    }
  }
  out.ms = Date.now() - inicio;
  return out;
}
