// api/pix-agendado.js
// -----------------------------------------------------------------------------
// PIX AGENDADO (0528, 15/12/2026): o cliente recebe o Pix no dia do vencimento.
//
//   GET  ?t=<token>   (rewrite /pix/:token) → página do cliente, com "Copiar Pix"
//   GET  (Vercel Cron, Bearer CRON_SECRET)  → a rodada (envio, lembrete, quem pagou)
//   POST { acao: 'listar',   negocioId | vendaId }
//   POST { acao: 'agendar',  negocioId | vendaId, setor, parcelas: [{ valor, vencimento }] }
//   POST { acao: 'cancelar' | 'pausar' | 'retomar', id }
//   POST { acao: 'situacao' | 'modelos' | 'modo', modo? }  → só admin
//
// Nasce DESLIGADO: sem qs_settings 'pix_agendado' ninguém agenda e nada sai.
// Regras e motor: api/_pixAgendado.js.
// -----------------------------------------------------------------------------
import { rest, segredoConfere } from './_supabaseAdmin.js';
import { getSupabaseUserId } from './_wa.js';
import { coordenaSetor } from './_coordena.js';
import { criarModelo, listarModelos } from './_meta.js';
import { numeroDoRelacionamento, numeroConectado } from './_relWa.js';
import { pulso, comPulso } from './_rotinaPulso.js';
import { comSentry } from './_sentry.js';
import {
  CAMPOS_MODELO, CHAVE_CONFIG, EXEMPLOS, MODELOS, brl, contextoDaVenda, diaBrt, horaBrt, lerConfig, modeloServe,
  mudar, parcelasDaVenda, perto, pixQs, primeiroNome, rodar, segredoDoPix, situacaoDaPagina,
} from './_pixAgendado.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
class Recusa extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function quemChama(req) {
  const id = await getSupabaseUserId(req.headers['authorization']);
  if (!id || !UUID_RE.test(id)) return null;
  const u = (await rest(`qs_users?select=id,name,role,setores,coordena,is_active&id=eq.${id}&limit=1`))?.[0];
  return u?.is_active ? u : null;
}

/** A venda, sempre pelo mesmo dono (com cartão → o cartão), e só pra quem mexe nela. */
async function donoDaVenda(u, { negocioId, vendaId }) {
  let neg = negocioId || null;
  if (!neg) {
    if (!UUID_RE.test(String(vendaId || ''))) throw new Recusa(400, 'Venda inválida.');
    const v = (await rest(`qs_vendas?select=id,negocio_id&id=eq.${vendaId}&limit=1`))?.[0];
    if (!v) throw new Recusa(404, 'Venda não encontrada.');
    neg = v.negocio_id;
  } else if (!UUID_RE.test(String(neg))) throw new Recusa(400, 'Cartão inválido.');
  const dono = neg ? { negocio_id: neg, venda_id: null } : { negocio_id: null, venda_id: vendaId };
  const ctx = await contextoDaVenda(dono);
  if (!ctx.negocio && !ctx.venda) throw new Recusa(404, 'Venda não encontrada.');
  const s = Array.isArray(u.setores) ? u.setores : [];
  const pode = u.role === 'admin' || coordenaSetor(u, 'comercial')
    || (u.role === 'closer' && ctx.negocio?.closer_id === u.id)
    || (ctx.venda && (s.includes('relacionamento') || s.includes('operacional')));
  if (!pode) throw new Recusa(403, 'Sem permissão nesta venda.');
  return { dono, ctx };
}

const paraTela = (a) => ({
  id: a.id, valor: Number(a.valor), vencimento: a.vencimento, status: a.status, motivo: a.motivo,
  enviado_em: a.enviado_em, lembrete_em: a.lembrete_em, pago_em: a.pago_em,
  pode_retomar: a.status === 'pausado' || (a.status === 'falhou' && !a.pix_id),
});

async function listar(u, body) {
  const { modo } = await lerConfig();
  const { dono, ctx } = await donoDaVenda(u, body);
  const itens = (await rest(`qs_pix_agendados?select=*&${dono.negocio_id ? `negocio_id=eq.${dono.negocio_id}` : `venda_id=eq.${dono.venda_id}`}&status=neq.cancelado&order=vencimento.asc`)) || [];
  const liberado = modo === 'ligado' || (modo === 'teste' && u.role === 'admin');
  const livres = !liberado || ctx.cancelada ? [] : (await parcelasDaVenda(ctx))
    .filter((p) => p.forma === 'pix' && p.status === 'a_receber' && aindaDa(p.vencimento)
      && !itens.some((a) => a.vencimento === p.vencimento && perto(a.valor, p.valor)))
    .map((p) => ({ valor: Number(p.valor), vencimento: p.vencimento }))
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  return { liberado, teste: modo === 'teste', itens: itens.map(paraTela), livres, dono, telefone: ctx.telefone };
}
/** De amanhã em diante; hoje só até as 17h (a última rodada com folga). */
const aindaDa = (dia) => dia > diaBrt() || (dia === diaBrt() && horaBrt() < 17);

async function agendar(u, body) {
  const l = await listar(u, body);
  if (!l.liberado) throw new Recusa(409, 'O envio no vencimento ainda está desligado.');
  if (l.telefone.replace(/\D/g, '').length < 10) throw new Recusa(400, 'O cliente está sem WhatsApp no cadastro. Preencha antes de agendar.');
  const pedidas = Array.isArray(body.parcelas) ? body.parcelas.slice(0, 60) : [];
  if (!pedidas.length) throw new Recusa(400, 'Escolha a parcela.');
  // Vale o que está no Financeiro, não o que a tela mandou.
  const certas = pedidas.map((p) => l.livres.find((x) => x.vencimento === p?.vencimento && perto(x.valor, p?.valor)));
  if (certas.some((x) => !x)) throw new Recusa(409, 'Uma das parcelas mudou ou já foi agendada. Atualize a tela.');
  const linhas = certas.filter((x, i) => certas.indexOf(x) === i)
    .map((x) => ({ ...l.dono, setor: ['closer', 'rel', 'ops'].includes(body.setor) ? body.setor : 'closer', valor: x.valor, vencimento: x.vencimento, criado_por: u.id }));
  try { await rest('qs_pix_agendados', { method: 'POST', prefer: 'return=minimal', body: linhas }); }
  catch (e) {
    if (/23505|duplicate|409/.test(String(e?.message))) throw new Recusa(409, 'Esta parcela já foi agendada. Atualize a tela.');
    throw e;
  }
}

async function mexer(u, body) {
  if (!UUID_RE.test(String(body.id || ''))) throw new Recusa(400, 'Cobrança inválida.');
  const a = (await rest(`qs_pix_agendados?select=*&id=eq.${body.id}&limit=1`))?.[0];
  if (!a) throw new Recusa(404, 'Cobrança não encontrada.');
  await donoDaVenda(u, { negocioId: a.negocio_id, vendaId: a.venda_id });
  let r = null;
  if (body.acao === 'pausar') r = await mudar(a.id, 'agendado', { status: 'pausado', motivo: `Pausado por ${u.name}.` });
  if (body.acao === 'cancelar') r = await mudar(a.id, ['agendado', 'pausado', 'falhou', 'enviado'], { status: 'cancelado', motivo: `Cancelado por ${u.name}.` });
  if (body.acao === 'retomar') {
    if (!aindaDa(a.vencimento)) throw new Recusa(409, 'O dia do vencimento já passou. Gere o Pix pelo card.');
    if (paraTela(a).pode_retomar) r = await mudar(a.id, a.status, { status: 'agendado', conferido: true, tentativas: 0, motivo: null });
  }
  if (!r) throw new Recusa(409, 'A cobrança mudou nesse meio-tempo. Atualize a tela.');
  return a;
}

// ── Administração ───────────────────────────────────────────────────────────
async function situacao() {
  const { modo } = await lerConfig();
  const numero = await numeroDoRelacionamento();
  const ligado = numeroConectado(numero);
  const r = ligado ? await listarModelos(numero.phone_number_id).catch((e) => ({ erro: e?.message })) : { erro: 'sem-numero' };
  const modelos = Object.values(MODELOS).map((m) => {
    const x = (r.modelos || []).find((k) => k.nome === m.nome && k.idioma === m.idioma);
    return { nome: m.nome, corpo: m.corpo, status: r.erro ? null : x ? String(x.status) : 'FALTA', motivo: x?.motivo || null, serve: !!x && modeloServe(x, m) };
  });
  // Pergunta de verdade ao Financeiro: a chave existe dos dois lados e é aceita?
  let financeiro = null;
  if (!segredoDoPix()) financeiro = 'Falta a chave FIN_PIX_QS_SECRET na Vercel do QS.';
  else await pixQs({ acao: 'status', ids: ['00000000-0000-4000-8000-000000000000'] }).catch((e) => { financeiro = e.message; });
  const prontos = modelos.every((m) => m.serve && String(m.status).toUpperCase() === 'APPROVED');
  return { modo, numero: ligado, modelos, financeiro, pode_ligar: ligado && prontos && !financeiro, phone: numero?.phone_number_id };
}

async function administrar(u, body) {
  if (u.role !== 'admin') throw new Recusa(403, 'Só o administrador liga a cobrança no vencimento.');
  const s = await situacao();
  if (body.acao === 'modelos') {
    if (!s.numero) throw new Recusa(409, 'O número do Relacionamento não está conectado.');
    if (s.modelos.some((m) => m.status === null)) throw new Recusa(503, 'Não consegui ler os modelos na Meta. Tente de novo.');
    for (const m of Object.values(MODELOS)) {
      if (s.modelos.find((x) => x.nome === m.nome).status !== 'FALTA') continue;   // já foi enviado
      const r = await criarModelo({ ...m, exemplos: EXEMPLOS, phoneId: s.phone });
      if (r.erro) throw new Recusa(400, `A Meta recusou ${m.nome}: ${r.mensagem || r.erro}`);
      await rest('qs_wa_modelo_campos?on_conflict=nome', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { nome: m.nome, campos: CAMPOS_MODELO } })
        .catch((e) => console.warn('[pix-agendado] campos:', e?.message));
    }
  } else if (body.acao === 'modo') {
    if (!['desligado', 'teste', 'ligado'].includes(body.modo)) throw new Recusa(400, 'Modo inválido.');
    if (body.modo !== 'desligado' && !s.pode_ligar) throw new Recusa(409, 'Ainda falta liberação do Financeiro ou da Meta.');
    await rest('qs_settings?on_conflict=key', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { key: CHAVE_CONFIG, value: { modo: body.modo, por: u.id, em: new Date().toISOString() }, updated_at: new Date().toISOString() },
    });
  }
  const { phone: _p, ...tela } = body.acao === 'situacao' ? s : await situacao();
  return tela;
}

// ── Página do cliente ───────────────────────────────────────────────────────
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export function paginaDoPix({ situacao: st, nome, valor, viagem, codigo }) {
  const corpo = st === 'pagar' ? `
<p>Olá, ${esc(nome)}! Pagamento referente a <b>${esc(viagem)}</b>.</p>
<p class="v">${esc(brl(valor))}</p>
<button id="b" type="button">Copiar Pix</button>
<p id="ok" role="status"></p>
<ol><li>Toque em <b>Copiar Pix</b>.</li><li>Abra o app do seu banco e escolha <b>Pix › Copia e cola</b>.</li><li>Cole, confira o valor e pague.</li></ol>
<textarea id="c" readonly rows="4" aria-label="Código do Pix">${esc(codigo)}</textarea>
<script>document.getElementById('b').onclick=function(){var c=document.getElementById('c'),o=document.getElementById('ok');function f(){o.textContent='Copiado! Agora cole no app do banco.'}function m(){c.focus();c.select();c.setSelectionRange(0,99999);try{if(document.execCommand('copy')){f();return}}catch(e){}o.textContent='Segure o código abaixo e toque em Copiar.'}if(navigator.clipboard)navigator.clipboard.writeText(c.value).then(f,m);else m()}</script>`
    : `<p class="t">${st === 'pago' ? 'Pagamento recebido. Obrigado!' : st === 'vencido' ? 'Este Pix passou do prazo.' : st === 'nao-achei' ? 'Link não encontrado.' : 'Este pagamento não está disponível.'}</p>
<p>${st === 'pago' ? 'Não é preciso fazer mais nada.' : 'Fale com a gente pela conversa do WhatsApp que enviamos o que você precisa.'}</p>`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Pagamento por Pix</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f4f5f7;color:#1c2430;font:17px/1.5 system-ui,sans-serif;padding:24px 16px}main{max-width:440px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 1px 4px #0002}h1{font-size:15px;font-weight:600;color:#5a6472;margin:0 0 16px}.v{font-size:34px;font-weight:700;margin:8px 0 16px}.t{font-size:22px;font-weight:700;margin:0}button{width:100%;padding:16px;border:0;border-radius:12px;background:#15803d;color:#fff;font:700 18px system-ui,sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #1c2430;outline-offset:2px}#ok{min-height:26px;margin:10px 0;color:#15803d;font-weight:600}ol{padding-left:22px}textarea{width:100%;font:13px/1.4 monospace;padding:10px;border:1px solid #d5dae1;border-radius:10px;resize:none;color:#5a6472}</style></head>
<body><main><h1>Se Tu For, Eu Vou! Viagens</h1>${corpo}</main></body></html>`;
}

async function pagina(req, res) {
  const token = String(req.query?.t || '');
  let a = null, ctx = null, st;
  try {
    a = UUID_RE.test(token) ? (await rest(`qs_pix_agendados?select=*&token=eq.${token}&limit=1`))?.[0] || null : null;
    st = situacaoDaPagina(a);
    if (st === 'pagar') {
      ctx = await contextoDaVenda(a);
      if (ctx.cancelada) st = 'indisponivel';
      else {
        // Já caiu e o cron ainda não passou? Não oferece pagar de novo. Financeiro fora do ar: mostra o código.
        const p = (await pixQs({ acao: 'status', ids: [a.pix_id] }).catch(() => null))?.pix?.[0];
        if (p?.status === 'recebido' || p?.status === 'conferir') st = 'pago';
        else if (p?.status === 'expirado') st = 'vencido';
        else if (p?.status === 'cancelado') st = 'indisponivel';
      }
    }
  } catch (e) {
    console.warn('[pix-agendado] página:', e?.message);
    st = 'indisponivel';
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  return res.status(st === 'nao-achei' ? 404 : 200).send(paginaDoPix({ situacao: st, nome: primeiroNome(ctx?.nome), valor: a?.valor, viagem: ctx?.viagem, codigo: a?.copia_e_cola }));
}

async function handler(req, res) {
  if (req.method === 'GET') {
    if (req.query?.t !== undefined) return pagina(req, res);
    const segredo = String(process.env.CRON_SECRET || '').trim();
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'Não autorizado' });
    const r = await rodar().catch((e) => ({ erro: String(e?.message || e).slice(0, 300) }));
    // Desligado é o normal dele: conta como ok, pra não virar alerta de "automação pulando".
    await pulso('pix-agendado', { status: r.erro ? 'erro' : 'ok', motivo: r.erro || null }, { minIntervaloMs: r.desligado ? 50 * 60_000 : 0 });
    if (!r.desligado) console.log('[pix-agendado] cron:', JSON.stringify(r));
    return res.status(r.erro ? 503 : 200).json(r);
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Método não permitido' }); }
  const body = (typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body) || {};
  try {
    const u = await quemChama(req);
    if (!u) return res.status(401).json({ error: 'Entre no QS de novo.' });
    if (['situacao', 'modelos', 'modo'].includes(body.acao)) return res.status(200).json(await administrar(u, body));
    let alvo = body;
    if (body.acao === 'agendar') await agendar(u, body);
    else if (['cancelar', 'pausar', 'retomar'].includes(body.acao)) { const a = await mexer(u, body); alvo = { negocioId: a.negocio_id, vendaId: a.venda_id }; }
    else if (body.acao !== 'listar') return res.status(400).json({ error: 'Ação desconhecida.' });
    const { liberado, teste, itens, livres } = await listar(u, alvo);
    return res.status(200).json({ liberado, teste, itens, livres });
  } catch (e) {
    if (e instanceof Recusa) return res.status(e.status).json({ error: e.message });
    // 0528 ainda não rodada: a tela simplesmente não mostra o bloco.
    if (/qs_pix_agendados/.test(String(e?.message)) && /PGRST205|42P01|schema cache/.test(String(e?.message))) return res.status(200).json({ liberado: false, itens: [], livres: [] });
    throw e;
  }
}
export default comSentry(comPulso('pix-agendado', handler));
