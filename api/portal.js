// api/portal.js
// -----------------------------------------------------------------------------
// PORTAL DO VIAJANTE no QS (03/12/2026). Porte das server actions do app antigo
// (sistema-expedicoes: app/amigo, app/amigo/acesso, app/a/[codigo], app/lider,
// app/inscricao). UMA função só, rotas por ?acao= (teto de funções da Vercel).
// Lógica pura em api/_portal.js (testada em tests/portal/).
//
//   GET  ?a=<codigo>                 → link curto /a/<codigo> (rewrite) → 302 /amigo/acesso?t=…
//   POST ?acao=entrar-amigo          → CPF + senha → viagens do /amigo
//   POST ?acao=senha                 → troca a senha (confere a atual)            [/amigo e /lider]
//   POST ?acao=registrar             → log em expedamigo_acessos (CPF + senha)
//   POST ?acao=token-inscricao       → CPF + senha → token pro /inscricao?t=…
//   POST ?acao=acesso-carregar       → token de 1º acesso → nome/expedição/tem CPF/já tem senha
//   POST ?acao=acesso-definir        → token de 1º acesso → cria a senha (e grava CPF se faltar)
//   POST ?acao=entrar-lider          → CPF + senha → Área do Líder
//   POST ?acao=link-lider            → CPF + senha + arquivo → URL assinada (300 s)
//   GET  ?acao=inscricao-expedicoes  → expedições abertas do formulário
//   POST ?acao=inscricao-identificar → CPF + nascimento → valores pra pré-preencher
//   POST ?acao=inscricao-token       → token do portal → valores (pula o portão de nascimento)
//   POST ?acao=inscricao-upload      → URL assinada pra subir anexo direto no Storage
//   POST ?acao=inscricao-enviar      → grava em inscricoes_pendentes (área de espera)
//
// SEGURANÇA
//   - Nada sai sem CPF + senha conferidos (hash em acesso_senhas), exceto o formulário
//     público (CPF + nascimento, igual ao antigo) e o 1º acesso (token HMAC).
//   - Rate limit em memória (rajada) + no banco (qs_lp_rate_bump, por hora) em todo
//     ponto que aceita CPF/senha/nascimento.
//   - Modo espelho (EXP_ESPELHO_LIGADO=1): o banco do QS é cópia do antigo → escritas
//     (senha, inscrição, log) respondem 423 / são puladas.
//   - CPF, senha, telefone e e-mail NUNCA vão pro log.
// -----------------------------------------------------------------------------
import { createHash, randomUUID } from 'node:crypto';
import { rest, insert } from './_supabaseAdmin.js';
import { comSentry } from './_sentry.js';
import { espelhoLigado } from './_expAcesso.js';
import { criarLimitador, ipDoPedido } from './_appViajante.js';
import * as P from './_portal.js';

const BUCKET = 'arquivos-expedicoes';
const SEMANA_S = 7 * 86400;

// Token de 1º acesso: MESMO segredo do api/expedicoes.js (que gera os links hoje).
const segredoAcesso = () => String(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
// Tokens próprios do portal (inscrição, ticket de anexo).
const segredoPortal = () => String(process.env.APP_VIAJANTE_SEGREDO || process.env.SUPABASE_SERVICE_ROLE_KEY || '');
const hojeSP = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

class Erro extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}
const falhar = (status, msg) => { throw new Erro(status, msg); };
const enc = encodeURIComponent;

// ── Banco ───────────────────────────────────────────────────────────────────
/** Lista paginada (PostgREST corta em 1000 sem avisar). */
async function todas(path, { ordem = 'id', lote = 1000 } = {}) {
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
async function emLotes(ids, montar, tam = 120) {
  const lista = [...new Set(ids.filter(Boolean))];
  const pedacos = [];
  for (let i = 0; i < lista.length; i += tam) pedacos.push(lista.slice(i, i + tam).map((x) => `"${x}"`).join(','));
  const partes = await Promise.all(pedacos.map((p) => todas(montar(`in.(${p})`))));
  return partes.flat();
}
const inCpf = (cpf) => `in.(${enc(`"${cpf}","${P.fmtCpf(cpf)}"`)})`;

// ── Storage ─────────────────────────────────────────────────────────────────
function storage() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return { url, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } };
}
const caminhoUrl = (p) => String(p).split('/').map(encodeURIComponent).join('/');

/** URLs assinadas em lote: Map arquivo_id → URL. */
async function assinarIds(ids, segundos = SEMANA_S) {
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

async function assinarUm(path, segundos, nomeDownload) {
  const st = storage();
  const r = await fetch(`${st.url}/storage/v1/object/sign/${BUCKET}/${caminhoUrl(path)}`, {
    method: 'POST', headers: st.headers, body: JSON.stringify({ expiresIn: segundos }),
  }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!r?.signedURL) return null;
  const u = `${st.url}/storage/v1${r.signedURL}`;
  return nomeDownload ? `${u}&download=${enc(nomeDownload)}` : u;
}

// ── Rate limit ──────────────────────────────────────────────────────────────
const LIMITES = {
  login_ip: { minuto: 20, hora: 200 },
  login_cpf: { minuto: 8, hora: 40 },
  ident_ip: { minuto: 15, hora: 120 },
  token_ip: { minuto: 20, hora: 200 },
  upload_ip: { minuto: 20, hora: 120 },
  enviar_ip: { minuto: 6, hora: 40 },
};
const memoria = Object.fromEntries(Object.entries(LIMITES).map(([k, l]) => [k, criarLimitador({ max: l.minuto, janelaMs: 60_000 })]));
async function limitar(nome, chaveCrua) {
  const chave = createHash('sha256').update(`${segredoPortal()}:portal:${nome}:${chaveCrua}`).digest('hex').slice(0, 40);
  if (!memoria[nome].tentar(chave)) falhar(429, 'Muitas tentativas. Espere um minuto e tente de novo.');
  try {
    const ok = await rest('rpc/qs_lp_rate_bump', { method: 'POST', body: { p_chave: `portal:${nome}:${chave}`, p_teto: LIMITES[nome].hora } });
    if (ok === false) falhar(429, 'Muitas tentativas. Tente de novo mais tarde.');
  } catch (e) {
    if (e instanceof Erro) throw e; // banco fora: fica só a trava em memória
  }
}

// ── Credenciais ─────────────────────────────────────────────────────────────
let cacheMasters = null;
async function masters() {
  if (cacheMasters && Date.now() - cacheMasters.em < 5 * 60_000) return cacheMasters.mapa;
  let mapa;
  try {
    const rows = await rest('exp_acesso_masters?select=cpf,nome,portal,lider&ativo=eq.true');
    mapa = Object.fromEntries((rows || []).map((r) => [P.soDig(r.cpf), { nome: r.nome, portal: r.portal !== false, lider: r.lider === true }]));
    if (!Object.keys(mapa).length) mapa = { ...P.MASTERS_RESERVA };
  } catch {
    mapa = { ...P.MASTERS_RESERVA };
  }
  cacheMasters = { em: Date.now(), mapa };
  return mapa;
}

async function credencial(cpf) {
  return (await rest(`acesso_senhas?select=senha_hash,senha_provisoria&cpf=eq.${cpf}&limit=1`))?.[0] || null;
}

function lerCpfSenha(body) {
  const cpf = P.soDig(body.cpf);
  const senha = String(body.senha ?? '');
  if (cpf.length !== 11) falhar(400, 'Digite um CPF válido (11 dígitos).');
  if (!senha.trim()) falhar(400, 'Informe sua senha.');
  return { cpf, senha };
}

/** CPF + senha conferidos (com rate limit). Devolve { precisaTrocar }. */
async function exigirSenha(req, cpf, senha, { ehMaster = false } = {}) {
  await limitar('login_ip', ipDoPedido(req.headers));
  await limitar('login_cpf', cpf);
  const cred = await credencial(cpf);
  if (!cred?.senha_hash && !cred?.senha_provisoria && ehMaster) falhar(401, 'Acesso admin ainda não configurado.');
  const c = P.conferirCredencial(cred, cpf, senha);
  if (!c.ok) falhar(401, c.erro);
  return c;
}

async function registrar(cpf, evento, expedicaoId) {
  if (espelhoLigado() || !P.EVENTOS_AMIGO.has(evento)) return;
  try {
    await insert('expedamigo_acessos', [{ cpf, evento, expedicao_id: P.ehUuid(expedicaoId) ? expedicaoId : null }], { returning: false });
  } catch { /* best-effort */ }
}

async function gravarSenha(cpf, novaSenha) {
  if (espelhoLigado()) falhar(423, 'O portal está em manutenção. Use o endereço de sempre por enquanto.');
  await rest('acesso_senhas?on_conflict=cpf', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: [{ cpf, senha_hash: P.hashSenhaAcesso(cpf, novaSenha), senha_provisoria: null }],
  });
}

// ── /amigo ──────────────────────────────────────────────────────────────────
const SEL_EXP = 'id,codigo,nome,destino,data_embarque,data_retorno,status,tipo,hospedagem_voucher_arquivo_id,viagem_grupo,grupo_rotulo';

async function entrarAmigo(req, body) {
  const { cpf, senha } = lerCpfSenha(body);
  const ms = await masters();
  const ehMaster = P.ehMasterDe(ms, cpf, 'portal');
  const minhasRows = P.linhasDaPessoa(await rest(`passageiros?select=*&cpf=${inCpf(cpf)}`), cpf);
  if (!ehMaster && minhasRows.length === 0) {
    await limitar('login_ip', ipDoPedido(req.headers)); // conta também quem chuta CPF
    falhar(404, 'Não encontramos seu cadastro com este CPF. Fale com a agência.');
  }
  const { precisaTrocar } = await exigirSenha(req, cpf, senha, { ehMaster });

  const exps = await rest(`expedicoes?select=${SEL_EXP}`);
  const hoje = hojeSP();
  const unidades = P.unidadesAmigo({ minhasRows, exps, ehMaster, hoje });
  if (!unidades.length) falhar(404, 'Você ainda não tem uma viagem futura por aqui. Fale com a agência.');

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
  const url = await assinarIds(P.idsArquivosAmigo({ expIds, exps, c, arquivosPax }));
  const expedicoes = P.montarViagensAmigo({ unidades, c, arquivosPax, url, hoje });

  const ordenadas = [...minhasRows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const nome = ehMaster ? ms[cpf].nome : (ordenadas[0]?.nome_completo ?? 'Viajante');
  if (body.registrar !== false) await registrar(cpf, 'login', null);
  return { ok: true, dados: { nome, primeiro_nome: String(nome).split(' ')[0], expedicoes }, precisaTrocar };
}

async function trocarSenha(req, body) {
  const cpf = P.soDig(body.cpf);
  if (cpf.length !== 11) falhar(400, 'CPF inválido.');
  const erro = P.senhaNovaValida(body.novaSenha);
  if (erro) falhar(400, erro);
  await limitar('login_ip', ipDoPedido(req.headers));
  await limitar('login_cpf', cpf);
  const c = P.conferirCredencial(await credencial(cpf), cpf, String(body.senhaAtual ?? ''));
  if (!c.ok) falhar(401, c.erro === 'Senha incorreta.' ? 'Senha atual incorreta.' : c.erro);
  await gravarSenha(cpf, String(body.novaSenha));
  return { ok: true };
}

async function registrarEvento(req, body) {
  const { cpf, senha } = lerCpfSenha(body);
  const evento = String(body.evento || '');
  if (!P.EVENTOS_AMIGO.has(evento) || evento === 'login' || evento === 'primeiro_acesso' || evento === 'formulario_preenchido') falhar(400, 'Evento inválido.');
  // Confere a senha sem rate limit de login (é clique de quem já entrou) — mas com o de IP.
  await limitar('token_ip', ipDoPedido(req.headers));
  if (!P.conferirCredencial(await credencial(cpf), cpf, senha).ok) falhar(401, 'Sessão expirada. Entre no portal de novo.');
  await registrar(cpf, evento, body.expedicao_id);
  return { ok: true };
}

async function tokenInscricao(req, body) {
  const { cpf, senha } = lerCpfSenha(body);
  if (!P.ehUuid(body.expedicao_id)) falhar(400, 'Expedição inválida.');
  await limitar('token_ip', ipDoPedido(req.headers));
  if (!P.conferirCredencial(await credencial(cpf), cpf, senha).ok) falhar(401, 'Sessão expirada. Entre no portal de novo.');
  return { ok: true, token: P.assinarTokenInscricao(segredoPortal(), cpf, body.expedicao_id) };
}

// ── 1º acesso por link ──────────────────────────────────────────────────────
const LINK_INVALIDO = 'Link inválido ou expirado. Peça um novo à agência.';

async function acessoCarregar(req, body) {
  await limitar('token_ip', ipDoPedido(req.headers));
  const v = P.verificarTokenAcesso(segredoAcesso(), body.t);
  if (!v) falhar(400, LINK_INVALIDO);
  const p = (await rest(`passageiros?select=nome_completo,cpf,expedicao_id&id=eq.${v.passageiroId}&limit=1`))?.[0];
  if (!p) falhar(404, 'Cadastro não encontrado. Fale com a agência.');
  let expedicaoNome = null;
  if (p.expedicao_id) expedicaoNome = (await rest(`expedicoes?select=nome&id=eq.${p.expedicao_id}&limit=1`))?.[0]?.nome ?? null;
  const cpf = P.soDig(p.cpf);
  const jaTemSenha = cpf.length === 11 ? !!(await credencial(cpf))?.senha_hash : false;
  return { ok: true, nome: p.nome_completo, expedicaoNome, temCpf: cpf.length === 11, jaTemSenha };
}

async function acessoDefinir(req, body) {
  await limitar('token_ip', ipDoPedido(req.headers));
  const v = P.verificarTokenAcesso(segredoAcesso(), body.t);
  if (!v) falhar(400, LINK_INVALIDO);
  const erro = P.senhaNovaValida(body.senha);
  if (erro) falhar(400, erro);
  if (espelhoLigado()) falhar(423, 'O portal está em manutenção. Use o endereço de sempre por enquanto.');
  const p = (await rest(`passageiros?select=id,cpf,expedicao_id&id=eq.${v.passageiroId}&limit=1`))?.[0];
  if (!p) falhar(404, 'Cadastro não encontrado. Fale com a agência.');
  let cpf = P.soDig(p.cpf);
  if (cpf.length !== 11) {
    cpf = P.soDig(body.cpf);
    if (!P.cpfValido(cpf)) falhar(400, 'Informe um CPF válido (11 dígitos) para criar seu acesso.');
    await rest(`passageiros?id=eq.${p.id}`, { method: 'PATCH', body: { cpf }, prefer: 'return=minimal' });
  }
  await gravarSenha(cpf, String(body.senha));
  await rest(`passageiros?id=eq.${p.id}`, { method: 'PATCH', body: { liberado_expedamigo: true }, prefer: 'return=minimal' });
  await registrar(cpf, 'primeiro_acesso', p.expedicao_id);
  return { ok: true, cpf };
}

/** /a/<codigo> → token → /amigo/acesso?t=… (igual ao app/a/[codigo]/route.ts do antigo). */
async function linkCurto(req, res) {
  const codigo = String(req.query?.a || '').trim();
  let destino = '/amigo?e=link';
  if (/^[A-Za-z0-9]{4,32}$/.test(codigo)) {
    try {
      const l = (await rest(`acesso_links?select=passageiro_id,expira_em&codigo=eq.${enc(codigo)}&limit=1`))?.[0];
      if (l?.passageiro_id && (!l.expira_em || new Date(l.expira_em).getTime() > Date.now())) {
        destino = `/amigo/acesso?t=${enc(P.assinarTokenAcesso(segredoAcesso(), l.passageiro_id))}`;
      }
    } catch { /* cai no aviso de link */ }
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Location', destino);
  return res.status(302).end();
}

// ── /lider ──────────────────────────────────────────────────────────────────
const SEL_PAX_LIDER = 'id,expedicao_id,nome_completo,tipo,status_reserva,cpf,passaporte,validade_passaporte,passaporte_arquivo_id,contrato_assinado,data_nascimento,email,telefone,endereco_cidade,contato_emergencia_nome,contato_emergencia_fone,restricoes_alimentares,condicoes_medicas,saude,foto_arquivo_id,grupo_id,acompanhante_nome,pendente_aprovacao';

async function entrarLider(req, body) {
  const { cpf, senha } = lerCpfSenha(body);
  const ms = await masters();
  const ehMaster = P.ehMasterDe(ms, cpf, 'lider');
  const minhasRows = P.linhasDaPessoa(await rest(`passageiros?select=id,expedicao_id,tipo,cpf,nome_completo,pendente_aprovacao&cpf=${inCpf(cpf)}`), cpf);
  if (!ehMaster && !minhasRows.some((p) => p.tipo === 'Líder')) {
    await limitar('login_ip', ipDoPedido(req.headers));
    falhar(404, 'Não encontramos expedições para este CPF. Confira com a equipe.');
  }
  const { precisaTrocar } = await exigirSenha(req, cpf, senha);

  const exps = await rest(`expedicoes?select=${SEL_EXP}`);
  const expIds = P.expedicoesDoLider({ minhasRows, exps, ehMaster });
  const nome = ehMaster ? ms[cpf].nome : (minhasRows.find((p) => p.tipo === 'Líder') ?? minhasRows[0]).nome_completo;
  if (!expIds.length) return { ok: true, dados: { nome, master: ehMaster, expedicoes: [] }, precisaTrocar };

  // Roteiro do líder dos grupos irmãos também (Mapa de Líderes).
  const grupos = new Set(exps.filter((e) => expIds.includes(e.id) && e.viagem_grupo).map((e) => e.viagem_grupo));
  const expRl = [...new Set([...expIds, ...exps.filter((e) => e.viagem_grupo && grupos.has(e.viagem_grupo)).map((e) => e.id)])];
  const porExp = (tabela, sel, ids = expIds) => emLotes(ids, (f) => `${tabela}?select=${sel}&expedicao_id=${f}`);

  const [pax, grps, quartos, roteiroLider, arqsExp] = await Promise.all([
    porExp('passageiros', SEL_PAX_LIDER),
    porExp('grupos_expedicao', 'id,expedicao_id,nome'),
    porExp('quartos', 'id,numero,tipo,hotel_cidade,check_in'),
    porExp('roteiro_lider_dias', '*', expRl).catch(() => []),
    porExp('arquivos', 'id,nome,mime,passageiro_id,expedicao_id,categoria,descricao,tamanho_bytes'),
  ]);
  const paxVivos = pax.filter((p) => p.status_reserva !== 'Cancelado');
  const paxIds = paxVivos.map((p) => p.id);
  const [reqs, alocacoes] = await Promise.all([
    emLotes(paxIds, (f) => `passageiro_requisitos?select=id,passageiro_id,tipo,descricao,status,obrigatoriedade,bloqueia_embarque,validade,arquivo_id&passageiro_id=${f}`),
    emLotes(paxIds, (f) => `passageiro_quarto?select=passageiro_id,quarto_id&passageiro_id=${f}`),
  ]);
  // Arquivos citados por id e fichados em OUTRA expedição (passaporte por pessoa, evidência).
  const temArq = new Set(arqsExp.map((a) => a.id));
  const faltam = [...paxVivos.map((p) => p.passaporte_arquivo_id), ...reqs.map((r) => r.arquivo_id)].filter((id) => id && !temArq.has(id));
  const arqsRef = faltam.length ? await emLotes(faltam, (f) => `arquivos?select=id,nome,mime,categoria,tamanho_bytes&id=${f}`) : [];
  const fotoUrl = await assinarIds(new Set(paxVivos.map((p) => p.foto_arquivo_id).filter(Boolean)));

  const expedicoes = P.montarLider({
    expIds, exps, pax: paxVivos, reqs, arqs: [...arqsExp, ...arqsRef.map((a) => ({ ...a, passageiro_id: null, expedicao_id: null }))],
    grupos: grps, quartos, alocacoes, roteiroLider, fotoUrl, hoje: hojeSP(),
  });
  // A prontidão roda no navegador (regras.ts); a expedição leva o que a regra lê.
  const expLite = new Map(exps.map((e) => [e.id, { data_embarque: e.data_embarque, data_retorno: e.data_retorno, status: e.status }]));
  for (const e of expedicoes) e.regra = expLite.get(e.id);
  return { ok: true, dados: { nome, master: ehMaster, expedicoes }, precisaTrocar };
}

async function linkLider(req, body) {
  const { cpf, senha } = lerCpfSenha(body);
  const arquivoId = String(body.arquivo_id || '');
  if (!P.ehUuid(arquivoId)) falhar(400, 'Arquivo não encontrado');
  await limitar('token_ip', ipDoPedido(req.headers));
  const [cred, a] = await Promise.all([
    credencial(cpf),
    rest(`arquivos?select=storage_path,nome,expedicao_id&id=eq.${arquivoId}&limit=1`).then((r) => r?.[0] || null),
  ]);
  const c = P.conferirCredencial(cred, cpf, senha);
  if (!c.ok) falhar(401, c.erro);
  if (!a) falhar(404, 'Arquivo não encontrado');

  const liderDe = async (expIds) => {
    if (!expIds.length) return false;
    const rows = await emLotes(expIds, (f) => `passageiros?select=cpf,pendente_aprovacao&tipo=eq.${enc('Líder')}&expedicao_id=${f}`);
    return rows.some((r) => P.soDig(r.cpf) === cpf && !r.pendente_aprovacao);
  };
  let autorizado = P.ehMasterDe(await masters(), cpf, 'lider');
  if (!autorizado && a.expedicao_id) autorizado = await liderDe([a.expedicao_id]);
  if (!autorizado) {
    const [pass, reqArq] = await Promise.all([
      rest(`passageiros?select=expedicao_id&passaporte_arquivo_id=eq.${arquivoId}`),
      rest(`passageiro_requisitos?select=passageiros!inner(expedicao_id)&arquivo_id=eq.${arquivoId}`).catch(() => []),
    ]);
    const ids = new Set((pass || []).map((r) => r.expedicao_id).filter(Boolean));
    for (const r of reqArq || []) for (const x of [].concat(r.passageiros || [])) if (x?.expedicao_id) ids.add(x.expedicao_id);
    autorizado = await liderDe([...ids]);
  }
  if (!autorizado) falhar(403, 'Sem acesso a este documento');
  const url = await assinarUm(a.storage_path, 300, body.download ? a.nome : null);
  if (!url) falhar(502, 'Falha ao gerar o link');
  return { ok: true, url };
}

// ── /inscricao ──────────────────────────────────────────────────────────────
async function inscricaoExpedicoes() {
  const hoje = hojeSP();
  const exps = await rest(`expedicoes?select=id,nome,destino,data_embarque,tipo,status&data_embarque=gte.${hoje}&status=neq.Cancelada`);
  return {
    ok: true,
    expedicoes: (exps || []).filter((e) => (e.tipo ?? 'expedicao') === 'expedicao')
      .sort((a, b) => String(a.data_embarque).localeCompare(String(b.data_embarque)))
      .map((e) => ({ id: e.id, nome: e.nome, destino: e.destino, data_embarque: e.data_embarque })),
  };
}

const linhasPorCpf = async (cpf) => (await rest(`passageiros?select=*&cpf=${inCpf(cpf)}`)) || [];

async function fotoDaPessoa(linhas) {
  const id = linhas.find((l) => l.foto_arquivo_id)?.foto_arquivo_id;
  if (!id) return null;
  return (await assinarIds(new Set([id]), 3600)).get(id) ?? null;
}

function baseDaPessoa(linhas, expedicaoId) {
  const existente = linhas.find((l) => l.expedicao_id === expedicaoId) ?? null;
  const agregado = P.agregarPerfil(linhas);
  return { existente, agregado, base: existente ?? agregado };
}

async function inscricaoIdentificar(req, body) {
  await limitar('ident_ip', ipDoPedido(req.headers));
  const cpf = P.soDig(body.cpf);
  const nascimento = String(body.nascimento || '').slice(0, 10);
  if (!P.ehUuid(body.expedicao_id)) falhar(400, 'Selecione a expedição desejada.');
  if (!P.cpfValido(cpf)) falhar(400, 'CPF inválido.');
  if (nascimento.length < 8) falhar(400, 'Informe sua data de nascimento.');
  const linhas = await linhasPorCpf(cpf);
  const { existente, agregado, base } = baseDaPessoa(linhas, body.expedicao_id);
  if (!base) return { ok: true, existe: false };
  if (base.data_nascimento && String(base.data_nascimento).slice(0, 10) !== nascimento) return { ok: true, existe: true, conflito: true };
  return {
    ok: true, existe: true, conflito: false,
    temos: P.CAMPOS_CHECAR.filter((c) => P.temValor(base[c])),
    temPassaporteAnexo: P.temValor(base.passaporte_arquivo_id),
    valores: P.montarValores(base, existente, agregado?.perfil_viajante ?? null),
    fotoUrl: await fotoDaPessoa(linhas),
  };
}

async function inscricaoToken(req, body) {
  await limitar('token_ip', ipDoPedido(req.headers));
  const v = P.verificarTokenInscricao(segredoPortal(), body.t);
  if (!v) falhar(400, 'Link expirado ou inválido. Use o formulário normalmente.');
  const linhas = await linhasPorCpf(v.cpf);
  const { existente, agregado, base } = baseDaPessoa(linhas, v.expedicaoId);
  if (!base) return { ok: true, cpf: v.cpf, expedicaoId: v.expedicaoId, existe: false, temos: [], temPassaporteAnexo: false, valores: null, dataNascimento: null, fotoUrl: null };
  return {
    ok: true, cpf: v.cpf, expedicaoId: v.expedicaoId, existe: true,
    temos: P.CAMPOS_CHECAR.filter((c) => P.temValor(base[c])),
    temPassaporteAnexo: P.temValor(base.passaporte_arquivo_id),
    valores: P.montarValores(base, existente, agregado?.perfil_viajante ?? null),
    dataNascimento: base.data_nascimento ? String(base.data_nascimento).slice(0, 10) : null,
    fotoUrl: await fotoDaPessoa(linhas),
  };
}

async function inscricaoUpload(req, body) {
  await limitar('upload_ip', ipDoPedido(req.headers));
  if (espelhoLigado()) falhar(423, 'O formulário está em manutenção. Tente de novo em alguns minutos.');
  if (!P.ehUuid(body.expedicao_id)) falhar(400, 'Selecione a expedição desejada.');
  const v = P.validarAnexo(body);
  if (!v.ok) falhar(400, v.erro);
  const path = P.caminhoAnexo(body.expedicao_id, v.tipo, v.nome, randomUUID(), randomUUID());
  const st = storage();
  const r = await fetch(`${st.url}/storage/v1/object/upload/sign/${BUCKET}/${caminhoUrl(path)}`, { method: 'POST', headers: st.headers, body: '{}' });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.url) { console.error(`[portal] upload assinado falhou: http=${r.status}`); falhar(502, 'Não deu pra preparar o envio do arquivo. Tente de novo.'); }
  return { ok: true, path, url: `${st.url}/storage/v1${j.url}`, ticket: P.assinarTicketUpload(segredoPortal(), path), cabecalhos: { 'Content-Type': v.mime, 'x-upsert': 'false' } };
}

/** Confere que o anexo subiu (ticket + objeto no bucket) e cria a linha em arquivos (staging). */
async function registrarAnexo(expedicaoId, tipo, anexo) {
  if (!anexo) return null;
  const path = String(anexo.path || '');
  if (!path.startsWith(`${expedicaoId}/inscricoes/`) || !P.verificarTicketUpload(segredoPortal(), anexo.ticket, path)) falhar(400, 'Anexo inválido. Envie o arquivo de novo.');
  const v = P.validarAnexo({ tipo, mime: anexo.mime, tamanho: anexo.tamanho, nome: anexo.nome });
  if (!v.ok) falhar(400, v.erro);
  const ja = (await rest(`arquivos?select=id&storage_path=eq.${enc(path)}&limit=1`))?.[0];
  if (ja) return ja.id;
  const corte = path.lastIndexOf('/');
  const st = storage();
  const lista = await fetch(`${st.url}/storage/v1/object/list/${BUCKET}`, {
    method: 'POST', headers: st.headers, body: JSON.stringify({ prefix: path.slice(0, corte + 1), search: path.slice(corte + 1), limit: 5 }),
  }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  const obj = Array.isArray(lista) ? lista.find((o) => o?.name === path.slice(corte + 1)) : null;
  if (!obj) falhar(400, 'O arquivo não chegou. Envie de novo.');
  const tamanho = Number(obj?.metadata?.size || v.tamanho);
  if (tamanho > P.UPLOAD_MAX_BYTES) falhar(400, 'Arquivo maior que 15 MB.');
  const mimeReal = String(obj?.metadata?.mimetype || '').toLowerCase().split(';')[0].trim();
  if (mimeReal && mimeReal !== v.mime) falhar(400, 'Tipo do arquivo não confere.');
  const t = P.TIPOS_ANEXO[tipo];
  const [a] = await insert('arquivos', [{
    expedicao_id: expedicaoId, passageiro_id: null, categoria: t.categoria, nome: String(anexo.nome || v.nome).slice(0, 160),
    descricao: t.descricao, mime: v.mime, tamanho_bytes: tamanho, storage_path: path, uploaded_by: null,
  }]);
  return a.id;
}

async function removerStaging(arqId) {
  try {
    const a = (await rest(`arquivos?select=storage_path,passageiro_id&id=eq.${arqId}&limit=1`))?.[0];
    if (!a || a.passageiro_id) return; // já virou documento de alguém: não mexe
    const st = storage();
    if (a.storage_path) await fetch(`${st.url}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: st.headers, body: JSON.stringify({ prefixes: [a.storage_path] }) }).catch(() => {});
    await rest(`arquivos?id=eq.${arqId}`, { method: 'DELETE', prefer: 'return=minimal' });
  } catch { /* best-effort */ }
}

async function inscricaoEnviar(req, body) {
  await limitar('enviar_ip', ipDoPedido(req.headers));
  if (espelhoLigado()) falhar(423, 'O formulário está em manutenção. Tente de novo em alguns minutos.');
  const parsed = P.validarDadosInscricao(body.dados);
  if (!parsed.ok) falhar(400, parsed.erro);
  const d = parsed.d;
  const cpf = d.cpf;
  if (!P.cpfValido(cpf)) falhar(400, 'CPF inválido.');
  const tok = body.t ? P.verificarTokenInscricao(segredoPortal(), body.t) : null;
  const viaPortal = !!tok && tok.cpf === cpf && tok.expedicaoId === d.expedicao_id;

  const exp = (await rest(`expedicoes?select=id,status&id=eq.${d.expedicao_id}&limit=1`))?.[0];
  if (!exp || exp.status === 'Cancelada') falhar(400, 'Selecione a expedição desejada.');

  const linhas = await linhasPorCpf(cpf);
  const { existente, agregado } = baseDaPessoa(linhas, d.expedicao_id);
  const nascConhecido = existente?.data_nascimento ?? agregado?.data_nascimento ?? null;
  if (nascConhecido && String(nascConhecido).slice(0, 10) !== d.data_nascimento) falhar(400, 'Os dados não conferem com a nossa base. Confira ou fale com a agência.');

  const pend = (await rest(`inscricoes_pendentes?select=*&expedicao_id=eq.${d.expedicao_id}&cpf=eq.${cpf}&limit=1`))?.[0] || null;
  const anexos = body.anexos && typeof body.anexos === 'object' ? body.anexos : {};
  const anexoConhecido = existente?.passaporte_arquivo_id ?? agregado?.passaporte_arquivo_id ?? pend?.passaporte_arquivo_id ?? null;
  if (!anexoConhecido && d.possui_passaporte !== false && !anexos.passaporte) falhar(400, 'Anexe a foto ou PDF do seu passaporte.');

  const faltam = P.essenciaisFaltando(d);
  if (faltam.length) falhar(400, `Faltam dados obrigatórios: ${faltam.join(', ')}`);
  if (!d.confirmou_veracidade) falhar(400, 'Confirme que revisou as informações antes de enviar.');

  // Novo anexo substitui o antigo do staging; sem novo, mantém o que havia.
  const trocar = async (tipo, atual) => {
    const novo = await registrarAnexo(d.expedicao_id, tipo, anexos[tipo]);
    if (novo && atual && novo !== atual) await removerStaging(atual);
    return novo || atual || null;
  };
  const passaporteArqId = await trocar('passaporte', pend?.passaporte_arquivo_id ?? null);
  const fotoArqId = await trocar('foto', pend?.foto_arquivo_id ?? null);
  const certArqId = await trocar('certificado', pend?.dados?.saude?.vacina_febre_amarela_arquivo_id ?? null);
  if (certArqId) d.saude.vacina_febre_amarela_arquivo_id = certArqId;
  else delete d.saude.vacina_febre_amarela_arquivo_id;

  await rest('inscricoes_pendentes?on_conflict=expedicao_id,cpf', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: [{
      expedicao_id: d.expedicao_id, cpf, data_nascimento: d.data_nascimento, nome_completo: d.nome_completo || null,
      dados: d, passaporte_arquivo_id: passaporteArqId, foto_arquivo_id: fotoArqId,
      origem: viaPortal ? 'Portal do Viajante' : 'Formulário público',
      status: 'pendente', recusada_em: null, motivo_recusa: null, recusa_arquivo_id: null,
    }],
  });

  // Cinto de segurança: perfil na base global já no envio (best-effort, só preenche vazio).
  try {
    if (linhas.length) {
      for (const l of linhas) {
        const patch = P.patchPerfilVazios(l, d, cpf, passaporteArqId, fotoArqId);
        if (Object.keys(patch).length) await rest(`passageiros?id=eq.${l.id}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
      }
    } else {
      await insert('passageiros', [{
        ...P.novosCampos(d, cpf), expedicao_id: null, grupo_id: null, conexao_viagem_id: null, quarto_id: null,
        passaporte_arquivo_id: passaporteArqId, foto_arquivo_id: fotoArqId, status_reserva: 'Lead', pendente_aprovacao: true,
      }], { returning: false });
    }
  } catch (e) {
    console.warn(`[portal] perfil global da inscrição não gravou (${e?.status || e?.code || 'erro'})`);
  }
  if (viaPortal) await registrar(cpf, 'formulario_preenchido', d.expedicao_id);
  return { ok: true, completou: !!(existente || agregado) };
}

// ── Roteador ────────────────────────────────────────────────────────────────
const ROTAS = {
  'entrar-amigo': ['POST', entrarAmigo],
  senha: ['POST', trocarSenha],
  registrar: ['POST', registrarEvento],
  'token-inscricao': ['POST', tokenInscricao],
  'acesso-carregar': ['POST', acessoCarregar],
  'acesso-definir': ['POST', acessoDefinir],
  'entrar-lider': ['POST', entrarLider],
  'link-lider': ['POST', linkLider],
  'inscricao-expedicoes': ['GET', inscricaoExpedicoes],
  'inscricao-identificar': ['POST', inscricaoIdentificar],
  'inscricao-token': ['POST', inscricaoToken],
  'inscricao-upload': ['POST', inscricaoUpload],
  'inscricao-enviar': ['POST', inscricaoEnviar],
};

export async function handler(req, res) {
  // 07/12 (Bruno): o portal NÃO mora no QS — só em sistema-expedicoes.vercel.app, que fala
  // com o QS pela API /api/qs-sync. Religar aqui só com PORTAL_NO_QS=1.
  if (process.env.PORTAL_NO_QS !== '1') return res.status(410).json({ ok: false, error: 'O portal do viajante fica em sistema-expedicoes.vercel.app.' });
  if (req.query?.a !== undefined && !req.query?.acao) return linkCurto(req, res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const rota = ROTAS[String(req.query?.acao || '')];
  if (!rota) return res.status(404).json({ ok: false, error: 'Rota não encontrada.' });
  if (req.method !== rota[0]) { res.setHeader('Allow', rota[0]); return res.status(405).json({ ok: false, error: 'Método não permitido.' }); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  try {
    return res.status(200).json(await rota[1](req, body && typeof body === 'object' ? body : {}));
  } catch (e) {
    if (e instanceof Erro) return res.status(e.status).json({ ok: false, error: e.message });
    console.error(`[portal] ${req.query?.acao} falhou: ${e?.status || e?.code || ''} ${String(e?.message || '').slice(0, 120)}`);
    return res.status(500).json({ ok: false, error: 'Não foi possível concluir agora. Tente de novo em instantes.' });
  }
}

export default comSentry(handler);
