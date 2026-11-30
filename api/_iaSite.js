// api/_iaSite.js
// -----------------------------------------------------------------------------
// IA DE ATENDIMENTO — o conhecimento das expedições vem do SITE, sozinho
// (Bruno, 30/11/2026: "ela não pode ter informações desatualizadas, sempre tem
// que acompanhar os roteiros atualizados, faixa de investimento também").
//
// Fonte única = setuforeuvouviagens.com.br/<slug> (o que o marketing mantém).
// As LPs são React sem pré-render, então o conteúdo mora no JS publicado:
//   1. baixa o HTML da página e acha o bundle (/<slug>/assets/index-XXXX.js);
//      se o nome do bundle não mudou desde a última leitura, nada mudou → pula;
//   2. no bundle, avalia (vm isolado, sem acesso a nada) o objeto da expedição
//      — o que tem `faixaInvestimento` — e todas as listas de conteúdo
//      (roteiro dia a dia, incluso, não incluso, FAQ, depoimentos, gastos);
//   3. escreve as seções em texto corrido (sem IA no meio: o preço que a IA de
//      atendimento lê é o número exato da página, nunca uma paráfrase).
// -----------------------------------------------------------------------------

import vm from 'node:vm';
import { rest } from './_supabaseAdmin.js';

export const SITE = 'https://setuforeuvouviagens.com.br';
const q = encodeURIComponent;

// ── Leitura do bundle ────────────────────────────────────────────────────────

function fimDoBloco(src, s) {
  let d = 0, str = null;
  const tpl = [];
  for (let j = s; j < src.length; j++) {
    const c = src[j];
    if (str) {
      if (c === '\\') { j++; continue; }
      if (str === '`' && c === '$' && src[j + 1] === '{') { tpl.push(d); d++; j++; str = null; continue; }
      if (c === str) str = null;
      continue;
    }
    if (c === '`' || c === '"' || c === "'") { str = c; continue; }
    if (c === '{' || c === '[' || c === '(') d++;
    else if (c === '}' || c === ']' || c === ')') {
      d--;
      if (c === '}' && tpl.length && tpl[tpl.length - 1] === d) { tpl.pop(); str = '`'; continue; }
      if (d === 0) return j + 1;
    }
  }
  return -1;
}

/** Avalia um literal num contexto vazio. Identificador solto (ex.: `Z.nome` num template) vira o objeto da expedição. */
function avaliar(txt, base) {
  const ctx = vm.createContext({});
  for (let t = 0; t < 6; t++) {
    try { return vm.runInContext('(' + txt + ')', ctx, { timeout: 200 }); }
    catch (e) {
      const m = /^([\w$]+) is not defined/.exec(String(e?.message || ''));
      if (!m) return undefined;
      // vira o objeto da expedição E uma função que devolve '' (ex.: img(`hero.jpg`))
      ctx[m[1]] = Object.assign(() => '', base);
    }
  }
  return undefined;
}

const soDados = (v) => {
  try { return JSON.parse(JSON.stringify(v)); } catch { return undefined; }
};

/** Título da seção onde a lista aparece na página (o texto do cabeçalho antes do `.map`). */
function tituloPerto(src, nome) {
  if (!nome) return '';
  const i = src.indexOf(`${nome}.map(`);
  if (i < 0) return '';
  const antes = src.slice(Math.max(0, i - 1800), i);
  const achados = [...antes.matchAll(/children:`([^`$]{4,90})`/g)].map((m) => m[1].trim());
  return achados.length ? achados[achados.length - 1] : '';
}

export function extrairDoBundle(src) {
  const ia = src.indexOf('faixaInvestimento:');
  const ancora = ia >= 0 ? ia : src.indexOf('nomeUpper:');
  let principal = null;
  if (ancora >= 0) {
    for (let s = src.lastIndexOf('={', ancora); s > 0 && ancora - s < 300_000; s = src.lastIndexOf('={', s - 1)) {
      const f = fimDoBloco(src, s + 1);
      if (f > ancora) { principal = soDados(avaliar(src.slice(s + 1, f), {})); break; }
    }
  }
  const listas = [];
  const re = /([\w$]+)=([[{])/g;
  let m;
  while ((m = re.exec(src))) {
    const s = m.index + m[1].length + 1;
    if (m[2] === '{' && !/^\{"?(min|max|inclui|titulo|itens|prefixo|moeda)\b/.test(src.slice(s, s + 12))) continue;
    if (m[2] === '[' && !/^\[(\{|`)/.test(src.slice(s, s + 3))) continue;
    const f = fimDoBloco(src, s);
    if (f < 0 || f - s > 150_000) continue;
    const v = soDados(avaliar(src.slice(s, f), principal || {}));
    if (v == null) continue;
    const json = JSON.stringify(v);
    if (json.length < 40 || /className|"d":"M|viewBox|"__/.test(json)) continue;
    const palavras = (json.replace(/"[^"]*\.(jpe?g|png|webp|avif|mp4|svg|mp3)[^"]*"/g, '').match(/[a-záéíóúâêôãõç]{4,}/gi) || []).length;
    if (palavras < 8) continue;
    if (principal && (json === JSON.stringify(principal) || (Array.isArray(v) && v[0]?.nomeUpper))) continue;
    // lista de palavras soltas = código (nomes de eventos, tags SVG), não conteúdo
    if (Array.isArray(v) && typeof v[0] === 'string' && v.filter((x) => / /.test(String(x))).length < v.length / 2) continue;
    listas.push({ nome: m[1], titulo: tituloPerto(src, m[1]), v });
  }
  // pacotes guardam roteiro/incluso DENTRO do objeto principal
  for (const [k, val] of Object.entries(principal || {})) {
    if (Array.isArray(val) && val.length && typeof val[0] === 'object' && val[0]) listas.push({ nome: k, titulo: k, v: val });
  }
  return { principal, listas };
}

// ── Do dado pro texto ────────────────────────────────────────────────────────

const R$ = (n) => `R$ ${Number(n).toLocaleString('pt-BR')}`;
const limpa = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const IGNORAR = /^(slug|fonte|sourceId|nomeUpper|bandeira|hero.*|musicUrl|mapaUrl|mapaIframe.*|iconeExpedicao|instagram|timestamp|.*Headline.*|.*Alt|imagem|avatar|src|href|icon|emoji|veiculos|rating|dataInicio|duracaoNumero|dataResumoCurto|.*Curta|.*Image|.*Url|.*Video|.*Foto|tipo|.*Italico)$/i;

function classificar(l) {
  const v = l.v;
  const t = semAcento(l.titulo);
  if (!Array.isArray(v)) {
    if (v && (v.min != null || v.max != null) && Array.isArray(v.inclui)) return 'gastos';
    if (v && v.valor != null && (v.moeda || v.prefixo)) return 'preco';
    return null;
  }
  const k = typeof v[0] === 'object' && v[0] ? Object.keys(v[0]) : [];
  if (k.includes('dia') || k.includes('atividades')) return 'roteiro';
  if ((k.includes('q') && k.includes('a')) || k.includes('pergunta')) return 'faq';
  if (k.includes('opcoes') || (k.includes('label') && k.includes('href')) || (k.length <= 2 && k.includes('src'))) return null;
  if (k.includes('texto') && (k.includes('rating') || k.includes('avatar') || k.includes('tempo'))) return 'depoimentos';
  if (/nao inclu|fora do pacote|nao esta incluso|naoinclu/.test(t.replace(/[\s_-]/g, ''))) return 'nao-incluso';
  if (/inclu|ja esta|tudo resolvido|no valor|principal/.test(t)) return 'incluso';
  // sem cabeçalho: lista que fala de voo/hotel/guia é o "incluso"
  const corpo = semAcento(JSON.stringify(v));
  if (/(voo|aereo|hospedage|hote|guia|transfer|cafe da manha|ingresso|seguro)/.test(corpo) && !/nao inclu/.test(corpo)) return 'incluso';
  return 'outros';
}

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function item(x) {
  if (typeof x === 'string') return `• ${limpa(x)}`;
  if (!x || typeof x !== 'object') return '';
  const partes = Object.entries(x).filter(([k, val]) => !IGNORAR.test(k) && val != null && val !== '' && typeof val !== 'object').map(([, val]) => limpa(val));
  const listas = Object.entries(x).filter(([k, val]) => !IGNORAR.test(k) && Array.isArray(val)).map(([, val]) => val.map((y) => (typeof y === 'string' ? limpa(y) : item(y).replace(/^• /, ''))).join('; '));
  return `• ${[...partes, ...listas].filter(Boolean).join(' — ')}`;
}

function textoRoteiro(v) {
  return v.map((d) => {
    const cab = [d.dia != null ? `Dia ${String(d.dia).replace(/^dia\s*/i, '')}` : '', d.data, d.cidade].filter(Boolean).map(limpa).join(' · ');
    const corpo = [
      d.titulo && limpa(d.titulo),
      Array.isArray(d.atividades) ? d.atividades.map((a) => (typeof a === 'string' ? limpa(a) : item(a).replace(/^• /, ''))).join('; ') : limpa(d.atividades),
      d.logistica && `Logística: ${limpa(Array.isArray(d.logistica) ? d.logistica.join('; ') : d.logistica)}`,
      d.destaque && `Destaque: ${limpa(d.destaque)}`,
    ].filter(Boolean).join('. ');
    return `${cab}: ${corpo}`;
  }).join('\n');
}

/** Monta as seções que a IA lê (mesmos nomes de antes: resumo, roteiro, incluso...). */
export function montarSecoes({ principal, listas }, { nome = '' } = {}) {
  const p = principal || {};
  const titulo = p.nome || nome;
  const s = {};
  const resumo = [];
  for (const [k, val] of Object.entries(p)) {
    if (IGNORAR.test(k) || val == null || val === '' || k === 'faixaInvestimento') continue;
    if (typeof val === 'object' && !Array.isArray(val)) continue;
    resumo.push(`${k}: ${Array.isArray(val) ? val.map(limpa).join(', ') : limpa(val)}`);
  }
  s.resumo = `Expedição ${titulo} — resumo (da página oficial)\n${resumo.join('\n')}`;

  const inv = [];
  const fx = p.faixaInvestimento;
  if (fx && (fx.min || fx.max)) {
    inv.push(fx.min && fx.max && fx.min !== fx.max
      ? `Faixa de investimento por pessoa: de ${R$(fx.min)} a ${R$(fx.max)}.`
      : `Investimento por pessoa: ${R$(fx.min || fx.max)}.`);
  } else if (typeof fx === 'number') inv.push(`Investimento por pessoa: ${R$(fx)}.`);
  const grupos = { roteiro: [], incluso: [], 'nao-incluso': [], faq: [], depoimentos: [], outros: [] };
  for (const l of listas) {
    const tipo = classificar(l);
    if (!tipo) continue;
    if (tipo === 'preco') {
      const x = l.v;
      inv.push(`Preço publicado na página: ${[x.prefixo, x.parcelas, `${x.moeda || 'R$'} ${x.valor}`, x.sufixo, x.unidade].filter(Boolean).map(limpa).join(' ')}.${x.nota ? ` ${limpa(x.nota)}` : ''}`);
      continue;
    }
    if (tipo === 'gastos') {
      inv.push(`Gastos pessoais estimados durante a viagem (fora do pacote): de ${R$(l.v.min)} a ${R$(l.v.max)} por pessoa. Cobrem: ${l.v.inclui.map(limpa).join('; ')}.`);
      continue;
    }
    grupos[tipo].push(l);
  }
  if (inv.length) s.investimento = `Expedição ${titulo} — investimento (da página oficial)\n${inv.join('\n')}\nO valor exato depende da data da reserva e das condições do momento: quem fecha o valor é o especialista na reunião.`;
  if (grupos.roteiro.length) s.roteiro = `Expedição ${titulo} — roteiro dia a dia\n${textoRoteiro(grupos.roteiro[0].v)}`;
  const bloco = (ls) => ls.map((l) => `${l.titulo ? l.titulo + ':\n' : ''}${(Array.isArray(l.v) ? l.v : [l.v]).map(item).join('\n')}`).join('\n\n');
  if (grupos.incluso.length) s.incluso = `Expedição ${titulo} — o que está incluso\n${bloco(grupos.incluso)}`;
  if (grupos['nao-incluso'].length) s['nao-incluso'] = `Expedição ${titulo} — o que NÃO está incluso\n${bloco(grupos['nao-incluso'])}`;
  if (grupos.faq.length) s.faq = `Expedição ${titulo} — perguntas frequentes (respostas oficiais)\n${grupos.faq.flatMap((l) => l.v).map((x) => `P: ${limpa(x.q || x.pergunta)}\nR: ${limpa(x.a || x.resposta)}`).join('\n\n')}`;
  const porque = [...grupos.outros, ...grupos.depoimentos.map((l) => ({ ...l, titulo: l.titulo || 'O que dizem os viajantes', v: l.v.slice(0, 4) }))];
  if (porque.length) s['por-que-com-a-agencia'] = `Expedição ${titulo} — diferenciais e depoimentos\n${bloco(porque)}`;
  return s;
}

// ── Busca na página ──────────────────────────────────────────────────────────

const pegar = async (url, ms = 15_000) => {
  const r = await fetch(url, { headers: { 'User-Agent': 'QS-IA-Atendimento/1.0' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${r.status} em ${url}`);
  return { texto: await r.text(), final: r.url };
};

/**
 * Lê a página de um slug. Se `assetAnterior` for igual ao bundle atual, devolve
 * { mudou: false } sem baixar o JS.
 */
export async function lerPagina(slug, { assetAnterior = null } = {}) {
  const url = `${SITE}/${slug}`;
  const { texto: html, final } = await pegar(url);
  const caminho = new URL(final).pathname.replace(/\/+$/, '');
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+\.js)"/g)].map((m) => m[1]);
  const asset = scripts.find((s) => s.startsWith(`${caminho}/assets/`)) || scripts.find((s) => /\/assets\/index-/.test(s));
  if (!asset) throw new Error('Não achei o JS da página (a LP mudou de formato?).');
  if (assetAnterior && asset === assetAnterior) return { mudou: false, asset, url: final };
  const { texto: js } = await pegar(new URL(asset, final).href, 25_000);
  const dados = extrairDoBundle(js);
  if (!dados.principal) throw new Error('Não achei os dados da expedição no JS da página.');
  const secoes = montarSecoes(dados, { nome: slug });
  return { mudou: true, asset, url: final, principal: dados.principal, secoes };
}

// ── Sincronizar com o banco (ia_atend_site) ──────────────────────────────────

const RELER_DEPOIS_MS = 30 * 60_000;

function oQueMudou(antes = {}, depois = {}, pAntes = {}, pDepois = {}) {
  const fora = [];
  const fa = pAntes?.faixaInvestimento; const fd = pDepois?.faixaInvestimento;
  if (JSON.stringify(fa || null) !== JSON.stringify(fd || null) && (fa || fd)) {
    const t = (f) => (f ? `${R$(f.min)} a ${R$(f.max)}` : 'sem faixa');
    fora.push(`faixa de investimento: ${t(fa)} → ${t(fd)}`);
  }
  if ((pAntes?.dataRange || '') !== (pDepois?.dataRange || '') && pDepois?.dataRange) fora.push(`datas: ${pAntes?.dataRange || '—'} → ${pDepois.dataRange}`);
  for (const k of new Set([...Object.keys(antes || {}), ...Object.keys(depois || {})])) {
    if (k === 'investimento' || k === 'resumo') continue;
    if ((antes || {})[k] !== (depois || {})[k]) fora.push(`${k.replace(/-/g, ' ')} ${!antes?.[k] ? 'apareceu' : !depois?.[k] ? 'sumiu' : 'mudou'}`);
  }
  return fora;
}

/**
 * Relê as páginas (todas as ativas, ou só `slugs`). Sem `forcar`, página lida
 * há menos de 30 min é pulada, e bundle com o mesmo nome não é rebaixado.
 * Devolve [{ slug, status: 'igual'|'mudou'|'novo'|'erro'|'pulou', mudancas?, erro? }].
 */
export async function sincronizarSite({ slugs = null, forcar = false } = {}) {
  const filtro = slugs?.length ? `&slug=in.(${slugs.map(q).join(',')})` : '&ativo=eq.true';
  const linhas = (await rest(`ia_atend_site?select=slug,asset,secoes,principal,lido_em,mudancas${filtro}`)) || [];
  const agora = new Date();
  return Promise.all(linhas.map(async (l) => {
    if (!forcar && l.lido_em && agora - new Date(l.lido_em) < RELER_DEPOIS_MS) return { slug: l.slug, status: 'pulou' };
    try {
      const r = await lerPagina(l.slug, { assetAnterior: forcar ? null : l.asset });
      if (!r.mudou) {
        await rest(`ia_atend_site?slug=eq.${q(l.slug)}`, { method: 'PATCH', body: { lido_em: agora.toISOString(), erro: null }, prefer: 'return=minimal' });
        return { slug: l.slug, status: 'igual' };
      }
      const mud = l.lido_em ? oQueMudou(l.secoes, r.secoes, l.principal, r.principal) : [];
      const historico = [...(mud.length ? [{ em: agora.toISOString(), o_que: mud }] : []), ...(Array.isArray(l.mudancas) ? l.mudancas : [])].slice(0, 15);
      const tipo = /pacote|roteiro|experi/i.test(String(r.principal?.tipo || '')) ? 'pacote' : undefined;
      await rest(`ia_atend_site?slug=eq.${q(l.slug)}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: {
          url: r.url, asset: r.asset, principal: r.principal, secoes: r.secoes, nome: r.principal?.nome || null,
          lido_em: agora.toISOString(), erro: null, mudancas: historico,
          ...(tipo ? { tipo } : {}),
          ...(mud.length || !l.lido_em ? { mudou_em: agora.toISOString() } : {}),
        },
      });
      return { slug: l.slug, status: l.lido_em ? (mud.length ? 'mudou' : 'igual') : 'novo', mudancas: mud };
    } catch (e) {
      const erro = String(e?.message || e).slice(0, 300);
      // a leitura falhou: o que já estava guardado continua valendo (não apaga)
      await rest(`ia_atend_site?slug=eq.${q(l.slug)}`, { method: 'PATCH', body: { erro, lido_em: agora.toISOString() }, prefer: 'return=minimal' }).catch(() => {});
      return { slug: l.slug, status: 'erro', erro };
    }
  }));
}
