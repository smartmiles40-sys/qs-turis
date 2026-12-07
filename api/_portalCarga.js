// api/_portalCarga.js
// -----------------------------------------------------------------------------
// Leitura do banco que monta as viagens do ExpedAmigo (/amigo). Saiu de dentro do
// api/portal.js (07/12) pra ser usada também pela PRÉVIA INTERNA do QS
// (api/expedicoes.js ?acao=amigo-previa — tela da expedição, só gente logada).
// A montagem em si continua pura em api/_portal.js (montarViagensAmigo).
// Só lê: nada aqui grava (nem log de acesso).
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';
import * as P from './_portal.js';

export const BUCKET = 'arquivos-expedicoes';
const enc = encodeURIComponent;

/** Lista paginada (PostgREST corta em 1000 sem avisar). */
export async function todas(path, { ordem = 'id', lote = 1000 } = {}) {
  const out = [];
  for (let off = 0; off < 100_000; off += lote) {
    const sep = path.includes('?') ? '&' : '?';
    const r = (await rest(`${path}${sep}order=${ordem}&limit=${lote}&offset=${off}`)) || [];
    out.push(...r);
    if (r.length < lote) break;
  }
  return out;
}

/** Filtro "in" em pedaços (URL não pode crescer sem fim). */
export async function emLotes(ids, montar, tam = 120) {
  const lista = [...new Set(ids.filter(Boolean))];
  const pedacos = [];
  for (let i = 0; i < lista.length; i += tam) pedacos.push(lista.slice(i, i + tam).map((x) => `"${x}"`).join(','));
  const partes = await Promise.all(pedacos.map((p) => todas(montar(`in.(${p})`))));
  return partes.flat();
}

export function storage() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}

/** URLs assinadas em lote: Map arquivo_id → URL. */
export async function assinarIds(ids, segundos) {
  const url = new Map();
  const arqs = await emLotes([...ids], (f) => `arquivos?select=id,storage_path&id=${f}`);
  const idPorPath = new Map(arqs.filter((a) => a.storage_path).map((a) => [a.storage_path, a.id]));
  const paths = [...idPorPath.keys()];
  const st = storage();
  const lotes = [];
  for (let i = 0; i < paths.length; i += 200) lotes.push(paths.slice(i, i + 200));
  const respostas = await Promise.all(lotes.map((lote) => fetch(`${st.url}/storage/v1/object/sign/${BUCKET}`, {
    method: 'POST', headers: st.headers, body: JSON.stringify({ expiresIn: segundos, paths: lote }),
  }).then((x) => (x.ok ? x.json() : [])).catch(() => [])));
  for (const r of respostas) {
    for (const it of Array.isArray(r) ? r : []) {
      const id = idPorPath.get(it?.path);
      if (id && it.signedURL) url.set(id, `${st.url}/storage/v1${it.signedURL}`);
    }
  }
  return url;
}

/**
 * Fase 2 do /amigo com o banco: lê o conteúdo das viagens das `unidades`
 * ([{ exp, row|null }], saída de P.unidadesAmigo) e devolve as viagens montadas.
 * @param exps       expedições (com hospedagem_voucher_arquivo_id) — só as das unidades bastam
 * @param segundos   validade das URLs assinadas
 */
export async function carregarViagensAmigo({ unidades, exps, hoje, segundos }) {
  const expIdsArr = unidades.map((u) => u.exp.id);
  const expIds = new Set(expIdsArr);
  const rowIds = unidades.map((u) => u.row?.id).filter(Boolean);
  const porExp = (tabela, sel = '*') => emLotes(expIdsArr, (f) => `${tabela}?select=${sel}&expedicao_id=${f}`);
  const porRow = (tabela, sel = '*', extra = '') => (rowIds.length ? emLotes(rowIds, (f) => `${tabela}?select=${sel}&passageiro_id=${f}${extra}`) : []);

  const [links, quartos, roteiro, voos, passeios, infos, avisos, fotos, opcionais, extensoes, alocacoes, compras, contratacoes, arquivosPax] = await Promise.all([
    porExp('links_expedicao'), porExp('quartos'), porExp('roteiro_dias'), porExp('expedicao_voos'), porExp('expedicao_passeios'),
    porExp('expedicao_info'), porExp('expedicao_avisos'), porExp('roteiro_dia_fotos'), porExp('passeios_opcionais'), porExp('extensoes'),
    porRow('passageiro_quarto', 'passageiro_id,quarto_id'),
    porRow('passeio_opcional_compras', 'passageiro_id,passeio_opcional_id'),
    porRow('passageiro_extensao', 'passageiro_id,extensao_id'),
    porRow('arquivos', 'id,nome,passageiro_id,descricao,categoria', `&categoria=in.(${enc('"Bilhetes","Seguros","Vouchers","Cartão de embarque"')})`),
  ]);
  const c = { links, quartos, alocacoes, roteiro, voos, passeios, infos, avisos, fotos, opcionais, compras, extensoes, contratacoes };
  const url = await assinarIds(P.idsArquivosAmigo({ expIds, exps, c, arquivosPax }), segundos);
  return P.montarViagensAmigo({ unidades, c, arquivosPax, url, hoje });
}
