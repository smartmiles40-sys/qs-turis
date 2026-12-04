// api/app-viajante.js
// -----------------------------------------------------------------------------
// API DO APP DO VIAJANTE (Fase 4, 01/12/2026). Uma função só, rotas por ?acao=
// (o projeto tem teto de funções da Vercel). Contrato completo: docs/app-viajante-api.md.
//
//   GET  ?acao=status            → { configurado } (sem dado de ninguém)
//   POST ?acao=entrar            → pede código de 6 dígitos ou link mágico (resposta sempre igual)
//   POST ?acao=confirmar         → código de 6 dígitos → sessão
//   POST ?acao=entrar-link       → token do link do app OU código /a/<codigo> do ExpedAmigo → sessão
//   POST ?acao=renovar           → token de renovação → par novo (rotação)
//   POST ?acao=sair              → encerra a sessão deste aparelho
//   GET  ?acao=minhas-viagens    → app_viagens_da_pessoa(cliente da sessão)
//   GET  ?acao=viagem&ref=       → app_viagem(ref)              (ref precisa ser da pessoa)
//   POST ?acao=ficha-salvar      → app_ficha_salvar(ref, dados)  (lista branca aqui E no banco)
//   GET  ?acao=eventos&ref=&desde= → app_viagem_eventos(ref, desde)
//   POST ?acao=marcar-lido       → app_viagem_eventos_marcar_lidos(ref, ids) (0442)
//   POST ?acao=upload-url        → URL assinada pra subir documento direto no Storage
//   POST ?acao=upload-confirmar  → confere que subiu e registra (arquivos / rel_documentos)
//   POST ?acao=equipe-link       → (EQUIPE do QS, 0487) link de convite do app pra copiar
//
// SEGURANÇA
//   - Só a service_role fala com o banco, e só daqui. O app nunca recebe chave do Supabase.
//   - Sessão = JWT HS256 (APP_VIAJANTE_SEGREDO) + linha em app_viajante_sessoes (revogável).
//   - Toda rota com ref confere que a ref está em app_viagens_da_pessoa(cliente da sessão).
//     Ref de outra pessoa → 404 (não revela que existe).
//   - CPF, passaporte, telefone, e-mail e código NUNCA vão pro log; erro do banco só com code/status.
//   - Enquanto as RPCs da 0440/0442 (ou as tabelas da 0443) não existirem → 503 { erro:'em-preparacao' }.
// -----------------------------------------------------------------------------
import { rest, insert } from './_supabaseAdmin.js';
import { comSentry } from './_sentry.js';
import * as A from './_appViajante.js';

// Lido na hora (não no import): process.env pode ser trocado inteiro (testes).
const env = new Proxy({}, { get: (_, k) => process.env[k], ownKeys: () => Reflect.ownKeys(process.env), getOwnPropertyDescriptor: (_, k) => Object.getOwnPropertyDescriptor(process.env, k) });
const segredo = () => String(env.APP_VIAJANTE_SEGREDO || '').trim();
const numEnv = (k, padrao, min, max) => {
  const n = Number(env[k]);
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao;
};
const duracaoAcesso = () => numEnv('APP_VIAJANTE_ACESSO_MIN', 60, 5, 24 * 60) * 60;
const duracaoRenovar = () => numEnv('APP_VIAJANTE_RENOVAR_DIAS', 30, 1, 90) * 86400;
const CODIGO_MIN = 10;
const LINK_MIN = 15;
const MENSAGEM_ENTRAR = 'Se encontrarmos seu cadastro, enviamos o acesso pelo WhatsApp ou e-mail cadastrado.';

class ErroApi extends Error {
  constructor(erro, mensagem, extra) { super(erro); this.erro = erro; this.mensagemApp = mensagem; this.extra = extra; }
}
const falhar = (erro, mensagem, extra) => { throw new ErroApi(erro, mensagem, extra); };

// ── Banco ───────────────────────────────────────────────────────────────────
/** rest() que troca "função/tabela ainda não existe" por 503 em-preparacao. */
async function db(path, opts) {
  try {
    return await rest(path, opts);
  } catch (e) {
    if (A.ehFaltaDeContrato(e)) {
      console.warn(`[app-viajante] contrato ausente em ${String(path).split('?')[0]} (${A.resumoSeguro(e)})`);
      falhar('em-preparacao');
    }
    throw e;
  }
}
const rpc = (nome, args) => db(`rpc/${nome}`, { method: 'POST', body: args });

// ── Rate limit: memória (rajada) + banco (qs_lp_rate_bump, por hora) ─────────
const memoria = Object.fromEntries(
  Object.entries(A.LIMITES).filter(([, l]) => l.minuto).map(([k, l]) => [k, A.criarLimitador({ max: l.minuto, janelaMs: 60_000 })]),
);
async function limitar(nome, chaveCrua) {
  const chave = A.hashSegredo(segredo(), 'rate', `${nome}:${chaveCrua}`).slice(0, 40); // nada de IP/CPF em claro no banco
  if (memoria[nome] && !memoria[nome].tentar(chave)) falhar('muitas-tentativas');
  const ok = await rpc('qs_lp_rate_bump', { p_chave: `app:${nome}:${chave}`, p_teto: A.LIMITES[nome].hora });
  if (ok === false) falhar('muitas-tentativas');
}
/** Igual a limitar(), mas devolve false em vez de 429 (pra não revelar que a ficha existe). */
async function cabe(nome, chaveCrua) {
  try { await limitar(nome, chaveCrua); return true; } catch (e) { if (e instanceof ErroApi && e.erro === 'muitas-tentativas') return false; throw e; }
}

// ── Ficha única ─────────────────────────────────────────────────────────────
const SEL_FICHA = 'select=id,nome,telefone,email';
const ATIVA = 'mesclado_em_id=is.null&arquivado_em=is.null';

/** Fichas ativas que batem com o identificador (CPF é único; e-mail/telefone podem repetir em família). */
async function fichasPorIdentificador(id) {
  if (id.tipo === 'cpf') return (await db(`rel_clientes?${SEL_FICHA}&cpf=eq.${id.valor}&${ATIVA}&limit=3`)) || [];
  if (id.tipo === 'email') {
    const padrao = encodeURIComponent(id.valor.replace(/[\\_%*]/g, (m) => `\\${m}`));
    const rows = (await db(`rel_clientes?${SEL_FICHA}&email=ilike.${padrao}&${ATIVA}&limit=5`)) || [];
    return rows.filter((r) => String(r.email || '').trim().toLowerCase() === id.valor);
  }
  const vars = A.variacoesTelefone(id.valor);
  if (!vars.length) return [];
  return (await db(`rel_clientes?${SEL_FICHA}&telefone=in.(${vars.join(',')})&${ATIVA}&limit=5`)) || [];
}

/** Segue mesclas (até 3 saltos) e devolve a ficha ativa final, ou null. */
async function fichaAtiva(clienteId) {
  let id = clienteId;
  for (let i = 0; i < 4 && A.ehUuid(id); i++) {
    const f = (await db(`rel_clientes?select=id,nome,mesclado_em_id,arquivado_em&id=eq.${id}&limit=1`))?.[0];
    if (!f) return null;
    if (f.mesclado_em_id) { id = f.mesclado_em_id; continue; }
    return f.arquivado_em ? null : f;
  }
  return null;
}

/**
 * Bloqueio feito pela equipe: app_cliente_acessos.bloqueado_em (0210) OU "Revogar" do
 * componente AcessoAppDoPassageiro (0487: acessos revogados pela equipe e nenhum ativo).
 * A tabela da 0487 é lida de forma TOLERANTE: sem ela (migration não aplicada) não bloqueia.
 */
async function bloqueado(clienteId) {
  const r = await db(`app_cliente_acessos?select=cliente_id&cliente_id=eq.${clienteId}&bloqueado_em=not.is.null&limit=1`);
  if (Array.isArray(r) && r.length > 0) return true;
  try {
    const ac = await rest(`app_viajante_acessos?select=revogado_em,revogado_motivo&cliente_id=eq.${clienteId}&limit=200`);
    return A.bloqueadoPelosAcessos(ac);
  } catch (e) {
    if (A.ehFaltaDeContrato(e)) return false;
    throw e;
  }
}

// ── Sessão ──────────────────────────────────────────────────────────────────
function par(clienteId, sid, geracao, papel) {
  return A.emitirPar({ clienteId, sid, geracao, papel, segredo: segredo(), duracaoAcesso: duracaoAcesso(), duracaoRenovar: duracaoRenovar() });
}

async function abrirSessao(req, ficha, origem) {
  if (await bloqueado(ficha.id)) falhar('proibido', 'Acesso bloqueado. Fale com a agência.');
  const aparelho = String(req.headers['user-agent'] || '').slice(0, 200) || null;
  const [s] = await db('app_viajante_sessoes', {
    method: 'POST', body: [{ cliente_id: ficha.id, origem, aparelho }], prefer: 'return=representation',
  });
  console.log(`[app-viajante] sessão aberta: origem=${origem} sid=${String(s.id).slice(0, 8)}`);
  return { ok: true, ...par(ficha.id, s.id, s.geracao ?? 1, s.papel || 'viajante'), pessoa: { cliente_id: ficha.id, primeiro_nome: A.primeiroNome(ficha.nome) } };
}

/** Sessão do Bearer de acesso → { clienteId, sid, papel }. */
async function autenticar(req) {
  const t = A.bearer(req.headers);
  if (!t) falhar('nao-autenticado');
  const v = A.verificarToken(t, segredo(), { typ: 'acesso' });
  if (!v.ok) falhar(v.erro);
  const s = (await db(`app_viajante_sessoes?select=id,cliente_id,papel,revogada_em&id=eq.${v.payload.sid}&limit=1`))?.[0];
  if (!s || s.revogada_em || s.cliente_id !== v.payload.sub || s.papel !== v.payload.papel) falhar('sessao-encerrada');
  return { clienteId: s.cliente_id, sid: s.id, papel: s.papel };
}

// ── Dono da ref ─────────────────────────────────────────────────────────────
/**
 * Viagens + refs que a sessão pode ver.
 * GANCHO (fase seguinte): papel 'responsavel' (titular vê dependentes: rel_clientes.titular_id)
 * e 'master' (líder vê o grupo: exp_masters_portal) entram aqui, somando refs — nunca em outro lugar.
 */
async function viagensDaSessao(sessao) {
  if (sessao.papel !== 'viajante') falhar('em-preparacao', 'Acesso de responsável/líder de grupo ainda em preparação.');
  const viagens = await rpc('app_viagens_da_pessoa', { p_cliente_id: sessao.clienteId });
  return { viagens, refs: A.refsDaResposta(viagens) };
}

async function exigirRef(sessao, refCrua) {
  const r = A.validarRef(refCrua);
  if (!r) falhar('dados-invalidos', 'ref inválida.');
  const { refs } = await viagensDaSessao(sessao);
  if (!refs.has(r.ref)) falhar('nao-encontrado', 'Viagem não encontrada.');
  return r;
}

// ── Envio do código / link (SÓ DESENHO — desligado) ─────────────────────────
// Quando o Bruno der ok e APP_VIAJANTE_ENVIO_LIGADO=1:
//   - WhatsApp: modelo OFICIAL da Meta de categoria AUTHENTICATION (ex. "codigo_acesso_app",
//     botão "copiar código"), pelo número do Relacionamento (_relWa.js/_wa.js) — texto livre
//     não serve (janela de 24h). O código é o único parâmetro do modelo.
//   - E-mail: Resend (_mktEmailResend.js), remetente do Relacionamento, assunto
//     "Seu código de acesso" / "Seu link de acesso", sem nenhum outro dado da viagem.
// Hoje: não manda NADA. Só registra que haveria envio (sem destino, sem código).
async function enviarAcesso({ canal, modo }) {
  const ligado = String(env.APP_VIAJANTE_ENVIO_LIGADO || '').trim() === '1';
  console.log(`[app-viajante] envio ${ligado ? 'ainda não implementado' : 'desligado'}: canal=${canal} modo=${modo}`);
  return { enviado: false };
}

/**
 * Código/link na resposta: SÓ rodando local (vercel dev / sem VERCEL_ENV) e com
 * APP_VIAJANTE_CODIGO_NA_RESPOSTA=1. Preview NÃO: o preview usa o banco de produção,
 * e devolver o código lá = qualquer um entra na conta de qualquer CPF.
 */
const devolverParaTeste = () => (!env.VERCEL_ENV || env.VERCEL_ENV === 'development') && String(env.APP_VIAJANTE_CODIGO_NA_RESPOSTA || '').trim() === '1';

function escolherCanal(ficha, pedido) {
  const temWa = String(ficha.telefone || '').replace(/\D/g, '').length >= 10;
  const temEmail = /@/.test(String(ficha.email || ''));
  if (pedido === 'email' && temEmail) return 'email';
  if (pedido === 'whatsapp' && temWa) return 'whatsapp';
  return temWa ? 'whatsapp' : temEmail ? 'email' : null;
}

// ── Rotas: login ────────────────────────────────────────────────────────────
async function entrar(req, body) {
  await limitar('entrar_ip', A.ipDoPedido(req.headers));
  const id = A.normalizarIdentificador(body);
  if (!id) falhar('dados-invalidos', 'Informe um CPF, e-mail ou telefone válido (um só).');
  await limitar('entrar_id', `${id.tipo}:${id.valor}`);
  const modo = body.modo === 'link' ? 'link' : 'codigo';
  const resposta = { ok: true, mensagem: MENSAGEM_ENTRAR, modo, expira_em_segundos: (modo === 'link' ? LINK_MIN : CODIGO_MIN) * 60 };

  const fichas = await fichasPorIdentificador(id);
  if (fichas.length !== 1) { console.log(`[app-viajante] entrar: fichas=${fichas.length > 1 ? 'varias' : '0'} tipo=${id.tipo}`); return resposta; }
  const ficha = fichas[0];
  if (!(await cabe('entrar_cliente', ficha.id))) return resposta;
  if (await bloqueado(ficha.id)) return resposta;
  const canal = escolherCanal(ficha, body.canal);
  if (!canal) { console.log('[app-viajante] entrar: ficha sem WhatsApp nem e-mail'); return resposta; }

  // Pedido novo derruba os anteriores (não dá pra juntar tentativas de vários códigos).
  await db(`app_viajante_codigos?cliente_id=eq.${ficha.id}&usado_em=is.null`, {
    method: 'PATCH', body: { usado_em: new Date().toISOString() }, prefer: 'return=minimal',
  });
  const seg = segredo();
  let codigo = null, link = null;
  if (modo === 'codigo') {
    codigo = A.gerarCodigo6();
    await db('app_viajante_codigos', {
      method: 'POST', prefer: 'return=minimal',
      body: [{ cliente_id: ficha.id, tipo: 'codigo', canal, hash: A.hashSegredo(seg, `codigo:${ficha.id}`, codigo), expira_em: new Date(Date.now() + CODIGO_MIN * 60_000).toISOString() }],
    });
  } else {
    const token = A.gerarTokenLink();
    await db('app_viajante_codigos', {
      method: 'POST', prefer: 'return=minimal',
      body: [{ cliente_id: ficha.id, tipo: 'link', canal, hash: A.hashSegredo(seg, 'link', token), expira_em: new Date(Date.now() + LINK_MIN * 60_000).toISOString() }],
    });
    const base = String(env.APP_VIAJANTE_URL || '').trim().replace(/\/+$/, '');
    link = base ? `${base}/entrar?t=${token}` : null;
  }
  await enviarAcesso({ canal, modo });
  if (devolverParaTeste()) resposta.teste = { codigo, link };
  return resposta;
}

async function confirmar(req, body) {
  await limitar('confirmar_ip', A.ipDoPedido(req.headers));
  const id = A.normalizarIdentificador(body);
  if (!id || !A.codigoValido(body.codigo)) falhar('codigo-invalido');
  const fichas = await fichasPorIdentificador(id);
  if (fichas.length !== 1) falhar('codigo-invalido');
  const ficha = fichas[0];
  const ok = await rpc('app_viajante_conferir_codigo', { p_cliente_id: ficha.id, p_hash: A.hashSegredo(segredo(), `codigo:${ficha.id}`, String(body.codigo)) });
  if (ok !== true) falhar('codigo-invalido');
  return abrirSessao(req, ficha, 'codigo');
}

async function entrarLink(req, body) {
  await limitar('link_ip', A.ipDoPedido(req.headers));
  let clienteId = null, origem;
  if (body.t != null) {
    if (!A.tokenLinkValido(body.t)) falhar('codigo-invalido', 'Link inválido ou expirado.');
    clienteId = await rpc('app_viajante_usar_link', { p_hash: A.hashSegredo(segredo(), 'link', String(body.t)) });
    origem = 'link';
  } else if (body.codigo != null) {
    // Link mágico que o QS já gera pro ExpedAmigo (acesso_links, /a/<codigo>, 30 dias).
    const c = String(body.codigo).trim().toLowerCase();
    if (!A.codigoAcessoLinkValido(c)) falhar('codigo-invalido', 'Link inválido ou expirado.');
    const al = (await db(`acesso_links?select=passageiro_id&codigo=eq.${c}&expira_em=gt.${encodeURIComponent(new Date().toISOString())}&limit=1`))?.[0];
    if (al?.passageiro_id) {
      const pax = (await db(`passageiros?select=cliente_id,cpf&id=eq.${al.passageiro_id}&limit=1`))?.[0];
      clienteId = pax?.cliente_id || null;
      if (!clienteId) {
        const cpf = String(pax?.cpf || '').replace(/\D/g, '');
        if (cpf.length === 11) clienteId = (await db(`rel_clientes?select=id&cpf=eq.${cpf}&${ATIVA}&limit=1`))?.[0]?.id || null;
      }
    }
    origem = 'acesso_link';
  } else {
    falhar('dados-invalidos', 'Envie t (link do app) ou codigo (link /a/ do ExpedAmigo).');
  }
  const ficha = A.ehUuid(clienteId) ? await fichaAtiva(clienteId) : null;
  if (!ficha) falhar('codigo-invalido', 'Link inválido ou expirado.');
  return abrirSessao(req, ficha, origem);
}

async function renovar(req, body) {
  await limitar('renovar_ip', A.ipDoPedido(req.headers));
  const v = A.verificarToken(body.renovar, segredo(), { typ: 'renovar' });
  if (!v.ok) falhar(v.erro === 'sessao-expirada' ? 'sessao-expirada' : 'token-invalido');
  if (!Number.isInteger(v.payload.gen) || v.payload.gen < 1) falhar('token-invalido');
  const nova = await rpc('app_viajante_renovar', { p_sid: v.payload.sid, p_geracao: v.payload.gen });
  if (!Number.isInteger(nova)) falhar('sessao-encerrada');
  const ficha = await fichaAtiva(v.payload.sub);
  if (!ficha || ficha.id !== v.payload.sub || (await bloqueado(ficha.id))) {
    await db(`app_viajante_sessoes?id=eq.${v.payload.sid}`, { method: 'PATCH', body: { revogada_em: new Date().toISOString(), revogada_motivo: 'bloqueado' }, prefer: 'return=minimal' });
    falhar('sessao-encerrada');
  }
  return { ok: true, ...par(ficha.id, v.payload.sid, nova, v.payload.papel), pessoa: { cliente_id: ficha.id, primeiro_nome: A.primeiroNome(ficha.nome) } };
}

// ── Rotas: com sessão ───────────────────────────────────────────────────────
async function sair(_req, _body, sessao) {
  await db(`app_viajante_sessoes?id=eq.${sessao.sid}&revogada_em=is.null`, {
    method: 'PATCH', body: { revogada_em: new Date().toISOString(), revogada_motivo: 'saiu' }, prefer: 'return=minimal',
  });
  return { ok: true };
}

async function minhasViagens(_req, _body, sessao) {
  const { viagens } = await viagensDaSessao(sessao);
  return { ok: true, viagens };
}

async function viagem(req, _body, sessao) {
  const r = await exigirRef(sessao, req.query?.ref);
  return { ok: true, ref: r.ref, viagem: await rpc('app_viagem', { p_ref: r.ref }) };
}

async function fichaSalvar(_req, body, sessao) {
  await limitar('ficha_cliente', sessao.clienteId);
  const r = await exigirRef(sessao, body.ref);
  const limpo = A.limparFicha(body.dados);
  if (!limpo.ok) falhar(limpo.erro, undefined, { campos: limpo.campos });
  const resultado = await rpc('app_ficha_salvar', { p_ref: r.ref, p_dados: limpo.dados });
  console.log(`[app-viajante] ficha-salvar: ${r.tipo} campos=${Object.keys(limpo.dados).length}`);
  return { ok: true, ref: r.ref, resultado };
}

function dataIso(v) {
  if (v == null || v === '') return null;
  const s = String(v);
  if (s.length > 40) falhar('dados-invalidos', 'Data inválida.');
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) falhar('dados-invalidos', 'Data inválida.');
  return d.toISOString();
}

async function eventos(req, _body, sessao) {
  const r = await exigirRef(sessao, req.query?.ref);
  const desde = dataIso(req.query?.desde);
  return { ok: true, ref: r.ref, eventos: await rpc('app_viagem_eventos', { p_ref: r.ref, p_desde: desde }) };
}

async function marcarLido(_req, body, sessao) {
  // 01/12 (junção): marca por evento, pela RPC da 0442 (viagem_eventos_lidos(ref, evento_id)).
  // body: { ref, ids: [uuid…] } ou { ref, todos: true } (tudo que o app está vendo agora).
  const r = await exigirRef(sessao, body.ref);
  let ids;
  if (body.todos === true) {
    const ev = await rpc('app_viagem_eventos', { p_ref: r.ref, p_desde: null });
    ids = Array.isArray(ev?.eventos) ? ev.eventos.map((x) => String(x?.id ?? '').toLowerCase()).filter((x) => A.ehUuid(x)) : [];
  } else {
    if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 200) falhar('dados-invalidos', 'Envie ids (até 200) ou todos: true.');
    ids = body.ids.map((x) => String(x ?? '').toLowerCase());
    if (!ids.every((x) => A.ehUuid(x))) falhar('dados-invalidos', 'id inválido.');
  }
  const marcados = ids.length ? await rpc('app_viagem_eventos_marcar_lidos', { p_ref: r.ref, p_ids: ids }) : 0;
  return { ok: true, ref: r.ref, marcados: Number(marcados) || 0 };
}

// ── Upload de documento ─────────────────────────────────────────────────────
function storage() {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}

async function expedicaoDoPassageiro(passageiroId) {
  const p = (await db(`passageiros?select=expedicao_id&id=eq.${passageiroId}&limit=1`))?.[0];
  if (!p?.expedicao_id) falhar('nao-encontrado', 'Viagem não encontrada.');
  return p.expedicao_id;
}

async function uploadUrl(_req, body, sessao) {
  await limitar('upload_cliente', sessao.clienteId);
  const r = await exigirRef(sessao, body.ref);
  const v = A.validarPedidoUpload(body);
  if (!v.ok) falhar(v.erro, v.mensagem);
  const expedicaoId = r.tipo === 'exp' ? await expedicaoDoPassageiro(r.id) : null;
  const { bucket, path } = A.montarCaminhoUpload({ ref: r.ref, clienteId: sessao.clienteId, expedicaoId, tipo: v.tipo, ext: v.ext, nome: v.nome });
  const st = storage();
  const resp = await fetch(`${st.url}/storage/v1/object/upload/sign/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: st.headers, body: '{}' });
  const j = await resp.json().catch(() => null);
  if (!resp.ok || !j?.url) { console.error(`[app-viajante] upload assinado falhou: http=${resp.status}`); falhar('falha-storage'); }
  return { ok: true, ref: r.ref, tipo: v.tipo, path, url: `${st.url}/storage/v1${j.url}`, metodo: 'PUT', cabecalhos: { 'Content-Type': v.mime, 'x-upsert': 'false' }, expira_em_segundos: 7200 };
}

async function uploadConfirmar(_req, body, sessao) {
  const r = await exigirRef(sessao, body.ref);
  const v = A.validarPedidoUpload(body);
  if (!v.ok) falhar(v.erro, v.mensagem);
  const expedicaoId = r.tipo === 'exp' ? await expedicaoDoPassageiro(r.id) : null;
  const path = String(body.path || '');
  if (!A.caminhoUploadValido({ ref: r.ref, clienteId: sessao.clienteId, expedicaoId, tipo: v.tipo, path })) falhar('dados-invalidos', 'Arquivo inválido.');
  if (!path.endsWith(`.${v.ext}`)) falhar('dados-invalidos', 'Arquivo inválido.');

  const bucket = r.tipo === 'exp' ? A.BUCKET_EXP : A.BUCKET_REL;
  const corte = path.lastIndexOf('/');
  const pasta = path.slice(0, corte + 1);
  const nomeNoBucket = path.slice(corte + 1);
  const st = storage();
  const lista = await fetch(`${st.url}/storage/v1/object/list/${bucket}`, {
    method: 'POST', headers: st.headers, body: JSON.stringify({ prefix: pasta, search: nomeNoBucket, limit: 5 }),
  }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  const obj = Array.isArray(lista) ? lista.find((o) => o?.name === nomeNoBucket) : null;
  if (!obj) falhar('arquivo-nao-chegou');
  const tamanhoReal = Number(obj?.metadata?.size || v.tamanho);
  if (tamanhoReal > A.DOC_MAX_BYTES) falhar('arquivo-grande', 'Arquivo maior que 15 MB.');
  // O Storage guarda o Content-Type que o app mandou no PUT: tem que ser o mesmo tipo
  // declarado (sem isso dava pra subir HTML com nome .jpg e a equipe abrir).
  const mimeReal = String(obj?.metadata?.mimetype || '').toLowerCase().split(';')[0].trim();
  if (mimeReal && mimeReal !== v.mime) falhar('dados-invalidos', 'Tipo do arquivo não confere.');
  const nome = v.nome.replace(/[\u0000-\u001f]/g, '').slice(0, 160);

  if (r.tipo === 'exp') {
    const ja = (await db(`arquivos?select=id&storage_path=eq.${encodeURIComponent(path)}&limit=1`))?.[0];
    if (ja) return { ok: true, ref: r.ref, arquivo_id: ja.id, repetido: true };
    const { categoria } = A.categoriaExp(v.tipo);
    const [a] = await insert('arquivos', [{
      expedicao_id: expedicaoId, passageiro_id: r.id, categoria, nome, descricao: `Enviado pelo viajante no app (${v.tipo})`,
      mime: v.mime, tamanho_bytes: tamanhoReal, storage_path: path, uploaded_by: null,
    }]);
    console.log(`[app-viajante] upload exp registrado: tipo=${v.tipo}`);
    return { ok: true, ref: r.ref, arquivo_id: a.id };
  }

  const ja = (await db(`rel_documentos?select=id&arquivo_path=eq.${encodeURIComponent(path)}&limit=1`))?.[0];
  if (ja) return { ok: true, ref: r.ref, arquivo_id: ja.id, repetido: true };
  const validade = /^\d{4}-\d{2}-\d{2}$/.test(String(body.validade || '')) ? body.validade : null;
  const [d] = await insert('rel_documentos', [{
    cliente_id: sessao.clienteId, viagem_id: r.id, tipo: v.tipo, descricao: 'Enviado pelo viajante no app',
    arquivo_path: path, arquivo_nome: nome, mime: v.mime, tamanho: tamanhoReal, validade, enviado_por: 'cliente',
  }]);
  console.log(`[app-viajante] upload rel registrado: tipo=${v.tipo}`);
  return { ok: true, ref: r.ref, arquivo_id: d.id };
}

// ── Equipe (QS): link de convite do app (0487) ──────────────────────────────
/**
 * Quem chama é a EQUIPE logada no QS (token do Supabase Auth, não sessão do app).
 * A permissão é do BANCO: app_acesso_pode_gerenciar() roda com o token da pessoa
 * e devolve o id dela só se tiver Ops/Rel/gestão.
 */
async function autenticarEquipe(req) {
  const t = A.bearer(req.headers);
  if (!t) falhar('nao-autenticado', 'Entre no QS de novo.');
  const base = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const chave = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  let r;
  try {
    r = await fetch(`${base}/rest/v1/rpc/app_acesso_pode_gerenciar`, {
      method: 'POST', headers: { apikey: chave, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: '{}',
    });
  } catch { falhar('erro-interno'); }
  const j = await r.json().catch(() => null);
  if (r.status === 401) falhar('nao-autenticado', 'Entre no QS de novo.');
  if (!r.ok) {
    if (A.ehFaltaDeContrato({ status: r.status, code: j?.code, message: j?.message })) falhar('em-preparacao');
    falhar('proibido', 'Sem permissão para o acesso ao app.');
  }
  if (!A.ehUuid(j)) falhar('proibido', 'Sem permissão para o acesso ao app.');
  return { usuarioId: j };
}

/**
 * POST ?acao=equipe-link  { cliente_id } | { passageiro_id }
 * Gera o link mágico de CONVITE (uso único, APP_VIAJANTE_CONVITE_DIAS, padrão 30 dias).
 * O token em claro só existe nesta resposta; o banco guarda o HMAC (0443) amarrado ao
 * acesso (app_acesso_registrar_link, 0487). Gerar de novo invalida o convite anterior.
 * Sem acesso ativo, a RPC cria um acesso 'manual' (é a equipe liberando).
 */
async function equipeLink(_req, body, equipe) {
  await limitar('equipe_link', equipe.usuarioId);
  const alvo = A.alvoDoConvite(body);
  if (!alvo) falhar('dados-invalidos', 'Informe cliente_id ou passageiro_id.');
  let clienteId = alvo.id;
  if (alvo.tipo === 'passageiro') {
    const pax = (await db(`passageiros?select=cliente_id&id=eq.${alvo.id}&limit=1`))?.[0];
    if (!pax) falhar('nao-encontrado', 'Passageiro não encontrado.');
    if (!pax.cliente_id) falhar('dados-invalidos', 'Este passageiro ainda não tem ficha (cadastro único). Ligue a ficha antes.');
    clienteId = pax.cliente_id;
  }
  const ficha = await fichaAtiva(clienteId);
  if (!ficha) falhar('nao-encontrado', 'Ficha não encontrada.');
  const token = A.gerarTokenLink();
  const link = A.montarLinkConvite(env.APP_VIAJANTE_URL, token);
  if (!link) falhar('nao-configurado', 'Falta APP_VIAJANTE_URL no servidor (endereço do app).');
  const dias = A.diasConvite(env);
  const expira = new Date(Date.now() + dias * 86_400_000).toISOString();
  const acessoId = await rpc('app_acesso_registrar_link', {
    p_cliente_id: ficha.id, p_hash: A.hashSegredo(segredo(), 'link', token), p_expira_em: expira, p_por: equipe.usuarioId,
  });
  console.log(`[app-viajante] equipe-link: acesso=${String(acessoId).slice(0, 8)} dias=${dias}`);
  return { ok: true, link, expira_em: expira, dias, cliente_id: ficha.id, primeiro_nome: A.primeiroNome(ficha.nome) };
}

// ── Roteador ────────────────────────────────────────────────────────────────
const ROTAS = {
  'status': { metodo: 'GET', publica: true, fn: async () => ({ ok: true, configurado: A.segredoValido(segredo()), envio_ligado: String(env.APP_VIAJANTE_ENVIO_LIGADO || '') === '1' }) },
  'entrar': { metodo: 'POST', publica: true, fn: entrar },
  'confirmar': { metodo: 'POST', publica: true, fn: confirmar },
  'entrar-link': { metodo: 'POST', publica: true, fn: entrarLink },
  'renovar': { metodo: 'POST', publica: true, fn: renovar },
  'sair': { metodo: 'POST', fn: sair },
  'minhas-viagens': { metodo: 'GET', fn: minhasViagens },
  'viagem': { metodo: 'GET', fn: viagem },
  'ficha-salvar': { metodo: 'POST', fn: fichaSalvar },
  'eventos': { metodo: 'GET', fn: eventos },
  'marcar-lido': { metodo: 'POST', fn: marcarLido },
  'upload-url': { metodo: 'POST', fn: uploadUrl },
  'upload-confirmar': { metodo: 'POST', fn: uploadConfirmar },
  // 0487 — só EQUIPE do QS (token do Supabase Auth + permissão no banco), chamada da mesma origem.
  'equipe-link': { metodo: 'POST', equipe: true, fn: equipeLink },
};

function corpoDe(req) {
  if (req.method !== 'POST') return {};
  const b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) return b;
  if (typeof b === 'string' && b.length <= 100_000) { try { const j = JSON.parse(b); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
  return {};
}

function enviarErro(res, erro, mensagem, extra) {
  return res.status(A.statusDoErro(erro)).json(A.corpoErro(erro, mensagem, extra));
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const origin = req.headers.origin;
  const acaoPedida = String(req.query?.acao || '');
  const rotaPedida = Object.prototype.hasOwnProperty.call(ROTAS, acaoPedida) ? ROTAS[acaoPedida] : null;
  // Rota da equipe vinda do próprio QS (mesma origem): sem CORS (o navegador não pede).
  if (origin && !(rotaPedida?.equipe && A.mesmaOrigem(origin, req.headers))) {
    if (!A.origemPermitida(origin, A.origensPermitidas(env))) return enviarErro(res, 'proibido', 'Origem não permitida.');
    res.setHeader('Access-Control-Allow-Origin', String(origin).replace(/\/+$/, ''));
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();

  const acao = String(req.query?.acao || '');
  const rota = Object.prototype.hasOwnProperty.call(ROTAS, acao) ? ROTAS[acao] : null;
  if (!rota) return enviarErro(res, 'acao-desconhecida');
  if (req.method !== rota.metodo) { res.setHeader('Allow', `${rota.metodo}, OPTIONS`); return enviarErro(res, 'metodo-nao-permitido'); }
  if (acao !== 'status' && !A.segredoValido(segredo())) return enviarErro(res, 'nao-configurado');

  try {
    const body = corpoDe(req);
    const sessao = rota.publica ? null : rota.equipe ? await autenticarEquipe(req) : await autenticar(req);
    const corpo = await rota.fn(req, body, sessao);
    return res.status(200).json(corpo);
  } catch (e) {
    if (e instanceof ErroApi) return enviarErro(res, e.erro, e.mensagemApp, e.extra);
    if (A.ehFaltaDeContrato(e)) return enviarErro(res, 'em-preparacao');
    // Só código/status: a mensagem do Postgres pode trazer a linha inteira (CPF, passaporte...).
    console.error(`[app-viajante] ${acao} falhou: ${A.resumoSeguro(e)}`);
    return enviarErro(res, 'erro-interno');
  }
}

export default comSentry(handler);
