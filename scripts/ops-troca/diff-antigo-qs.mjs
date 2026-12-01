// scripts/ops-troca/diff-antigo-qs.mjs (01/12/2026) — Fase 0 da troca do Operacional.
// Diferença sistema ANTIGO de Expedições × QS, SÓ LEITURA (GET; a única POST é a RPC
// STABLE exp_espelho_mapa_usuarios, que só lê). Classifica o que o espelho ainda não leu:
//   novos / seguros (a) · conflitos (b: o QS mexeu depois do corte e difere) ·
//   apagados_no_antigo (c) · so_qs (d) · apagados_no_qs (o QS apagou o que veio do antigo).
// Uso (na raiz do repo, com EXPEDICOES_SECRET_KEY, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
// no ambiente ou no .env):
//   node scripts/ops-troca/diff-antigo-qs.mjs                 → todas as tabelas
//   node scripts/ops-troca/diff-antigo-qs.mjs passageiros,quartos saida.json
// Resumo por tabela no terminal; detalhe campo a campo no JSON (padrão diff-antigo-qs.json).
import fs from 'node:fs';
const { TABELAS, caminhoPagina, remaparUsuarios, semGeradas, pedacos } = await import(new URL('../../api/_expEspelho.js', import.meta.url).href);
const doArquivo = fs.existsSync('.env') ? Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '').trim()]; })) : {};
const env = { ...doArquivo, ...process.env };
for (const k of ['EXPEDICOES_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!env[k]) { console.error(`Falta ${k}`); process.exit(1); }
const OLD = { url: 'https://bnbpsuenlokhljrkvlke.supabase.co', k: env.EXPEDICOES_SECRET_KEY };
const QS = { url: env.SUPABASE_URL.replace(/\/$/, ''), k: env.SUPABASE_SERVICE_ROLE_KEY };
const H = (k) => ({ apikey: k, ...(k.startsWith('sb_') ? {} : { Authorization: `Bearer ${k}` }) });
async function get(a, path) {
  const r = await fetch(a.url + '/rest/v1/' + path, { headers: H(a.k) });
  if (!r.ok) throw new Error(`${path.slice(0, 100)} → ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
const enc = encodeURIComponent;
const aspas = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
async function porIds(a, t, pk, ids, sel = '*') {
  const out = [];
  for (const p of pedacos(ids, 80)) out.push(...await get(a, `${t}?select=${sel}&${pk}=in.${enc(`(${p.map(aspas).join(',')})`)}`));
  return out;
}
async function todos(a, path, col) {
  const out = []; let depois = null;
  for (;;) {
    const f = depois == null ? '' : `&${col}=gt.${enc(depois)}`;
    const r = await get(a, `${path}${path.includes('?') ? '&' : '?'}select=${col}&order=${col}.asc&limit=1000${f}`);
    out.push(...r.map((l) => String(l[col])));
    if (r.length < 1000) return out;
    depois = r[r.length - 1][col];
  }
}
const CORTE_QS = Date.parse(env.CORTE || '2026-11-27T14:10:25.843Z'); // = ops_config exp_recuperar.corte (última rodada do espelho)
const norm = (v) => {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    const m = v.match(/^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d(?::?\d\d)?)?$/);
    if (m) { const t = Date.parse(m[1].replace(' ', 'T') + (m[3] ? (m[3].length === 3 ? m[3] + ':00' : m[3]) : 'Z')); if (!Number.isNaN(t)) return 'T' + t + ((m[2] || '.').slice(1).padEnd(6, '0')); }
  }
  if (typeof v === 'object') return JSON.stringify(v, Object.keys(v).sort());
  return String(v);
};
const igual = (a, b) => norm(a) === norm(b) || JSON.stringify(a) === JSON.stringify(b);

const estado = Object.fromEntries((await get(QS, 'exp_espelho_estado?select=*')).map((e) => [e.tabela, e]));
const usAnt = await get(OLD, 'usuarios?select=id,email&limit=1000');
const r = await fetch(QS.url + '/rest/v1/rpc/exp_espelho_mapa_usuarios', { method: 'POST', headers: { ...H(QS.k), 'Content-Type': 'application/json' }, body: JSON.stringify({ p_emails: usAnt.map((u) => String(u.email || '').toLowerCase()).filter(Boolean) }) });
const pares = await r.json();
const porEmail = new Map(pares.filter((p) => p.id).map((p) => [p.email, p.id]));
const mapa = new Map(); for (const u of usAnt) { const q = porEmail.get(String(u.email || '').toLowerCase()); if (q) mapa.set(u.id, q); }

const so = process.argv[2] ? process.argv[2].split(',') : null;
const saida = {};
for (const cfg of TABELAS) {
  if (so && !so.includes(cfg.nome)) continue;
  const res = { novos: [], seguros: [], conflitos: [], iguais: 0, apagados_no_qs: [], apagados_no_antigo: [], so_qs: 0, qs_mexidos_depois: 0 };
  try {
    // 1. linhas do antigo que o espelho ainda não leu
    let linhas = [];
    if (cfg.modo === 'inteira') {
      let cur = null;
      for (;;) { const p = await get(OLD, caminhoPagina(cfg, cur)); linhas.push(...p); if (p.length < cfg.lote) break; cur = { id: String(p[p.length - 1][cfg.pk]) }; }
    } else {
      const e = estado[cfg.nome];
      let cur = e?.cursor_ts ? { ts: e.cursor_ts, id: e.cursor_id } : null;
      for (;;) { const p = await get(OLD, caminhoPagina(cfg, cur)); linhas.push(...p); if (p.length < cfg.lote) break; const u = p[p.length - 1]; cur = { ts: u[cfg.modo], id: String(u[cfg.pk]) }; }
    }
    res.lidas = linhas.length;
    const prep = remaparUsuarios(semGeradas(linhas, cfg.geradas), cfg.usuarios, mapa);
    const ids = prep.map((l) => String(l[cfg.pk]));
    const noQs = new Map((ids.length ? await porIds(QS, cfg.nome, cfg.pk, ids) : []).map((l) => [String(l[cfg.pk]), l]));
    const vistos = new Set(ids.length ? (await porIds(QS, 'exp_espelho_ids', 'id', ids, 'id,tabela')).filter((x) => x.tabela === cfg.nome).map((x) => x.id) : []);
    for (const o of prep) {
      const id = String(o[cfg.pk]);
      const q = noQs.get(id);
      if (!q) { (vistos.has(id) ? res.apagados_no_qs : res.novos).push({ id, ...resumo(cfg.nome, o) }); continue; }
      const dif = Object.keys(o).filter((c) => c !== 'updated_at' && c in q && !igual(o[c], q[c]));
      const faltaNoQs = Object.keys(o).filter((c) => !(c in q));
      if (!dif.length) { res.iguais++; continue; }
      const qsMexido = q.updated_at && Date.parse(q.updated_at) > CORTE_QS;
      const item = { id, ...resumo(cfg.nome, q), qs_updated_at: q.updated_at, antigo_updated_at: o.updated_at,
        campos: Object.fromEntries(dif.map((c) => [c, { antigo: o[c], qs: q[c] }])), ...(faltaNoQs.length ? { colunas_sem_par_no_qs: faltaNoQs } : {}) };
      (qsMexido ? res.conflitos : res.seguros).push(item);
    }
    // 2. apagados no antigo (vindos do antigo que sumiram)
    if (cfg.apagar) {
      const idsAnt = new Set(await todos(OLD, cfg.nome, cfg.pk));
      const vistosTodos = await todos(QS, `exp_espelho_ids?tabela=eq.${cfg.nome}`, 'id');
      const sumiram = vistosTodos.filter((id) => !idsAnt.has(id));
      if (sumiram.length) {
        const ainda = new Map((await porIds(QS, cfg.nome, cfg.pk, sumiram)).map((l) => [String(l[cfg.pk]), l]));
        res.apagados_no_antigo = sumiram.filter((id) => ainda.has(id)).map((id) => ({ id, ...resumo(cfg.nome, ainda.get(id)), qs_updated_at: ainda.get(id).updated_at }));
        res.vistos_sem_linha_no_qs = sumiram.filter((id) => !ainda.has(id)).length;
      }
      // 3. só no QS (nunca veio do antigo)
      const idsQs = await todos(QS, cfg.nome, cfg.pk);
      const vt = new Set(vistosTodos);
      const soQs = idsQs.filter((id) => !vt.has(id) && !idsAnt.has(id));
      res.so_qs = soQs.length;
      res.so_qs_ids = soQs.slice(0, 50);
      res.no_qs_e_no_antigo_sem_marca = idsQs.filter((id) => !vt.has(id) && idsAnt.has(id)).length;
      res.total_antigo = idsAnt.size; res.total_qs = idsQs.length;
    }
    // mexidos no QS depois do corte (qualquer linha)
    try {
      const m = await get(QS, `${cfg.nome}?select=${cfg.pk}&updated_at=gt.${new Date(CORTE_QS).toISOString()}&limit=1000`);
      res.qs_mexidos_depois = m.length; res.qs_mexidos_ids = m.map((x) => String(x[cfg.pk])).slice(0, 50);
    } catch { res.qs_mexidos_depois = 'sem updated_at'; }
  } catch (e) { res.erro = e.message; }
  saida[cfg.nome] = res;
  console.error(cfg.nome, JSON.stringify({ lidas: res.lidas, novos: res.novos.length, seguros: res.seguros.length, conflitos: res.conflitos.length, iguais: res.iguais, apag_qs: res.apagados_no_qs.length, apag_antigo: res.apagados_no_antigo.length, so_qs: res.so_qs, qs_mex: res.qs_mexidos_depois, erro: res.erro }));
}
fs.writeFileSync(process.argv[3] || 'diff-antigo-qs.json', JSON.stringify(saida, null, 1));

function resumo(t, l) {
  if (t === 'passageiros') return { nome: l.nome_completo, expedicao_id: l.expedicao_id };
  if (t === 'passageiro_requisitos') return { passageiro_id: l.passageiro_id, tipo: l.tipo ?? l.requisito ?? l.nome, status: l.status };
  if (t === 'expedicoes') return { nome: l.nome ?? l.titulo };
  return {};
}
