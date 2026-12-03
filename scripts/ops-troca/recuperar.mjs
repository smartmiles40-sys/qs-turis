// scripts/ops-troca/recuperar.mjs (03/12/2026) — recuperação antigo → QS SEM depender da Vercel.
// Roda a MESMA rodada única da API (api/_expEspelho.js → rodarEspelho({ rodadaUnica: true })),
// com os porteiros da 0439/0453: o que o QS mexeu depois do corte NÃO é sobrescrito
// (vai pra exp_recuperar_conflitos). Só LÊ o antigo (GET); nunca escreve nele.
//
// Uso (na raiz do repo, com EXPEDICOES_SECRET_KEY, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY
// no ambiente ou no .env):
//   node scripts/ops-troca/recuperar.mjs --seco          → só conta o que leria (não grava nada)
//   node scripts/ops-troca/recuperar.mjs --sem-apagar    → traz novos/alterados, NÃO apaga nada no QS
//   node scripts/ops-troca/recuperar.mjs                 → rodada completa (traz + apaga o que sumiu do antigo) = dia D
// Repete sozinho até completo: true (máx. 20 voltas). Imprime o resumo de cada volta.
import fs from 'node:fs';

const { rodarEspelho } = await import(new URL('../../api/_expEspelho.js', import.meta.url).href);
const doArquivo = fs.existsSync('.env') ? Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/)
  .filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, '').trim()]; })) : {};
const env = { ...doArquivo, ...process.env };
for (const k of ['EXPEDICOES_SECRET_KEY', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']) if (!env[k]) { console.error(`Falta ${k}`); process.exit(1); }

const seco = process.argv.includes('--seco');
const semApagar = process.argv.includes('--sem-apagar');
console.log(`Recuperação antigo → QS · ${seco ? 'SECO (não grava)' : semApagar ? 'só traz (sem apagar)' : 'COMPLETA (traz + apaga)'}`);

for (let volta = 1; volta <= 20; volta++) {
  const r = await rodarEspelho({ rodadaUnica: true, seco, semApagar, env, prazoMs: 240_000 });
  if (!r.ok) { console.error('ERRO:', r.error); process.exit(1); }
  const linhas = Object.entries(r.tabelas || {})
    .filter(([, t]) => t.lidas || t.aplicadas || t.apagar || t.erro || t.erro_limpeza)
    .map(([n, t]) => `  ${n.padEnd(26)} lidas ${String(t.lidas).padStart(5)} · gravadas ${String(t.aplicadas ?? 0).padStart(5)}`
      + (t.apagar ? ` · a apagar ${t.apagar}${t.apagadas != null ? ` (apagadas ${t.apagadas})` : ''}` : '')
      + (t.erro ? ` · ERRO ${t.erro}` : '') + (t.erro_limpeza ? ` · ERRO limpeza ${t.erro_limpeza}` : ''));
  console.log(`\nVolta ${volta}: completo=${r.completo} conflitos=${r.conflitos} convergentes=${r.convergentes} limpeza=${r.limpeza ?? '-'} arquivos=${JSON.stringify(r.arquivos ?? {})} ${r.ms} ms`);
  console.log(linhas.join('\n') || '  (nada novo)');
  if (r.avisos?.length) console.log('Avisos:\n  ' + r.avisos.join('\n  '));
  if (seco || (r.completo && !(r.arquivos?.pendentes_lidos >= 30))) break;
}
