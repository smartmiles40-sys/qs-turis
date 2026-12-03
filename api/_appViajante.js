// api/_appViajante.js
// -----------------------------------------------------------------------------
// APP DO VIAJANTE (Fase 4, 01/12/2026) — LÓGICA PURA da API do app.
//
// Aqui fica só o que dá pra testar sem rede nem banco:
//   - validação da ref ('exp:<passageiro_id>' | 'rel:<rel_viagem_id>');
//   - token de sessão (JWT HS256 assinado com APP_VIAJANTE_SEGREDO);
//   - código de 6 dígitos e o hash dele (o banco nunca vê o código em claro);
//   - identificador de login (CPF com dígito verificador, e-mail, telefone);
//   - lista branca da ficha (o servidor recusa campo fora da lista);
//   - limitador de tentativas em memória (1ª camada; a 2ª é o banco);
//   - caminho de upload (o servidor monta e confere, o app não escolhe pasta);
//   - erro padronizado e detecção de "contrato ainda não aplicado" (→ 503).
//
// Quem usa: api/app-viajante.js (a função da Vercel). Arquivo com "_" não vira
// função. Testes: tests/app-viajante/appViajante.test.ts.
//
// REGRA DE OURO: nada aqui loga CPF, passaporte, telefone, e-mail ou código.
// -----------------------------------------------------------------------------
import { createHmac, randomBytes, randomInt, timingSafeEqual, randomUUID } from 'node:crypto';

// ── Ref ─────────────────────────────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const ehUuid = (v) => UUID_RE.test(String(v ?? '').toLowerCase());

/**
 * 'exp:<passageiro_id>' | 'rel:<rel_viagem_id>' | 'rel:<rel_viagem_id>:<cliente_id>' (0440: no
 * personalizado cada viajante tem a sua ref) → { tipo, id, sub, ref, base } ou null (minúsculas).
 * base = 'tipo:id' = a viagem.
 */
export function validarRef(ref) {
  const s = String(ref ?? '').trim().toLowerCase();
  if (s.length > 80) return null;
  const m = /^(exp|rel):([0-9a-f-]{36})(?::([0-9a-f-]{36}))?$/.exec(s);
  if (!m || !UUID_RE.test(m[2])) return null;
  if (m[3] && (m[1] !== 'rel' || !UUID_RE.test(m[3]))) return null;
  const base = `${m[1]}:${m[2]}`;
  return { tipo: m[1], id: m[2], sub: m[3] || null, ref: m[3] ? `${base}:${m[3]}` : base, base };
}

/**
 * Refs que a resposta de app_viagens_da_pessoa traz (contrato 0440).
 * O formato exato do jsonb é da outra frente; aqui só se confia no campo "ref"
 * de qualquer objeto (lista, { viagens: [...] }, agrupado por tipo...).
 * Só entra o que passa em validarRef. Profundidade limitada.
 */
export function refsDaResposta(json) {
  const refs = new Set();
  const andar = (v, prof) => {
    if (prof > 6 || v == null) return;
    if (Array.isArray(v)) { for (const x of v) andar(x, prof + 1); return; }
    if (typeof v !== 'object') return;
    if (typeof v.ref === 'string') {
      const r = validarRef(v.ref);
      if (r) refs.add(r.ref);
    }
    for (const [k, x] of Object.entries(v)) if (k !== 'ref' && x && typeof x === 'object') andar(x, prof + 1);
  };
  andar(json, 0);
  return refs;
}

// ── Token (JWT HS256) ───────────────────────────────────────────────────────
export const EMISSOR = 'qs-app-viajante';
export const AUDIENCIA = 'app-viajante';
export const PAPEIS = new Set(['viajante', 'responsavel', 'master']); // responsavel/master = fase seguinte

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const deB64url = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** O segredo precisa existir e ter pelo menos 32 caracteres. */
export const segredoValido = (s) => typeof s === 'string' && s.trim().length >= 32;

export function assinarToken(payload, segredo) {
  if (!segredoValido(segredo)) throw new Error('segredo inválido');
  const cab = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const corpo = b64url(JSON.stringify(payload));
  const ass = b64url(createHmac('sha256', segredo).update(`${cab}.${corpo}`).digest());
  return `${cab}.${corpo}.${ass}`;
}

/**
 * Confere assinatura, alg (só HS256), emissor, audiência, tipo e validade.
 * → { ok: true, payload } | { ok: false, erro: 'token-invalido' | 'sessao-expirada' }
 */
export function verificarToken(token, segredo, { typ, agora = Date.now() } = {}) {
  const ruim = { ok: false, erro: 'token-invalido' };
  if (!segredoValido(segredo)) return ruim;
  const s = String(token ?? '');
  if (s.length > 2048) return ruim;
  const partes = s.split('.');
  if (partes.length !== 3 || partes.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) return ruim;
  const [cab, corpo, ass] = partes;
  let header, payload;
  try {
    header = JSON.parse(deB64url(cab).toString('utf8'));
    payload = JSON.parse(deB64url(corpo).toString('utf8'));
  } catch { return ruim; }
  if (!header || header.alg !== 'HS256' || (header.typ && header.typ !== 'JWT')) return ruim;
  const esperado = createHmac('sha256', segredo).update(`${cab}.${corpo}`).digest();
  const recebido = deB64url(ass);
  if (recebido.length !== esperado.length || !timingSafeEqual(recebido, esperado)) return ruim;
  if (!payload || typeof payload !== 'object') return ruim;
  if (payload.iss !== EMISSOR || payload.aud !== AUDIENCIA) return ruim;
  if (typ && payload.typ !== typ) return ruim;
  if (!ehUuid(payload.sub) || !ehUuid(payload.sid)) return ruim;
  if (!PAPEIS.has(payload.papel)) return ruim;
  if (typeof payload.exp !== 'number') return ruim;
  if (Math.floor(agora / 1000) >= payload.exp) return { ok: false, erro: 'sessao-expirada' };
  return { ok: true, payload };
}

/** Par acesso (curto) + renovar (longo). Durações em segundos. */
export function emitirPar({ clienteId, sid, geracao, papel = 'viajante', segredo, agora = Date.now(), duracaoAcesso = 3600, duracaoRenovar = 30 * 86400 }) {
  const iat = Math.floor(agora / 1000);
  const base = { iss: EMISSOR, aud: AUDIENCIA, sub: clienteId, sid, papel, iat };
  const acesso = assinarToken({ ...base, typ: 'acesso', exp: iat + duracaoAcesso }, segredo);
  const renovar = assinarToken({ ...base, typ: 'renovar', gen: geracao, exp: iat + duracaoRenovar }, segredo);
  return {
    acesso: { token: acesso, expira_em: new Date((iat + duracaoAcesso) * 1000).toISOString() },
    renovar: { token: renovar, expira_em: new Date((iat + duracaoRenovar) * 1000).toISOString() },
  };
}

// ── Código de 6 dígitos / link ──────────────────────────────────────────────
export const gerarCodigo6 = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const codigoValido = (c) => /^\d{6}$/.test(String(c ?? ''));
/** Token do link mágico do app (32 bytes, base64url = 43 caracteres). */
export const gerarTokenLink = () => b64url(randomBytes(32));
export const tokenLinkValido = (t) => /^[A-Za-z0-9_-]{43}$/.test(String(t ?? ''));
/** Código curto do ExpedAmigo (acesso_links, /a/<codigo>): 10 letras do alfabeto sem ambíguas. */
export const codigoAcessoLinkValido = (c) => /^[a-hjkmnp-z2-9]{10}$/.test(String(c ?? ''));

/** HMAC(segredo, contexto:valor) em hex. O banco guarda só isso. */
export const hashSegredo = (segredo, contexto, valor) =>
  createHmac('sha256', segredo).update(`${contexto}:${valor}`).digest('hex');

// ── Identificador de login ──────────────────────────────────────────────────
const soDig = (v) => String(v ?? '').replace(/\D/g, '');

export function cpfValido(v) {
  const c = soDig(v);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

const EMAIL_RE = /^[a-z0-9.!#$&'+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/**
 * Corpo do pedido → { tipo: 'cpf'|'email'|'telefone', valor } ou null.
 * O app manda EXATAMENTE UM dos campos { cpf } | { email } | { telefone }
 * (11 dígitos tanto podem ser CPF quanto celular — por isso o campo é explícito).
 * CPF exige dígito verificador. Telefone: 10–13 dígitos (com ou sem 55).
 */
export function normalizarIdentificador(corpo) {
  const b = corpo && typeof corpo === 'object' ? corpo : {};
  const presentes = ['cpf', 'email', 'telefone'].filter((k) => b[k] != null && String(b[k]).trim() !== '');
  if (presentes.length !== 1) return null;
  const tipo = presentes[0];
  const s = String(b[tipo]).trim();
  if (s.length > 120) return null;
  if (tipo === 'email') {
    const e = s.toLowerCase();
    return EMAIL_RE.test(e) ? { tipo, valor: e } : null;
  }
  if (/[^\d\s().+-]/.test(s)) return null;
  const d = soDig(s);
  if (tipo === 'cpf') return cpfValido(d) ? { tipo, valor: d } : null;
  return d.length >= 10 && d.length <= 13 ? { tipo, valor: d } : null;
}

/** Variações de telefone pra procurar na ficha (com e sem 55, com e sem o 9). */
export function variacoesTelefone(d) {
  const t = soDig(d);
  const semPais = t.startsWith('55') && t.length >= 12 ? t.slice(2) : t;
  const v = new Set([semPais, `55${semPais}`]);
  if (semPais.length === 11 && semPais[2] === '9') { const s9 = semPais.slice(0, 2) + semPais.slice(3); v.add(s9); v.add(`55${s9}`); }
  if (semPais.length === 10) { const c9 = `${semPais.slice(0, 2)}9${semPais.slice(2)}`; v.add(c9); v.add(`55${c9}`); }
  return [...v].filter((x) => /^\d{10,13}$/.test(x));
}

// ── Lista branca da ficha ───────────────────────────────────────────────────
// Só o que o VIAJANTE pode preencher pelo app. CPF e nome NÃO entram (são a
// identidade da ficha; troca é com a equipe). A RPC app_ficha_salvar (0440)
// confere de novo no banco — aqui é a primeira barreira.
const txt = (max) => (v) => (v === null || v === '' ? { ok: true, v: null } : typeof v === 'string' && v.trim().length <= max ? { ok: true, v: v.trim() } : { ok: false });
const data = (v) => {
  if (v === null || v === '') return { ok: true, v: null };
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false };
  const d = new Date(`${v}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? { ok: false } : { ok: true, v };
};
const bool = (v) => (v === null ? { ok: true, v: null } : typeof v === 'boolean' ? { ok: true, v } : { ok: false });
const fone = (v) => {
  if (v === null || v === '') return { ok: true, v: null };
  const d = soDig(v);
  return typeof v === 'string' && d.length >= 10 && d.length <= 15 ? { ok: true, v: d } : { ok: false };
};
const email = (v) => (v === null || v === '' ? { ok: true, v: null } : typeof v === 'string' && EMAIL_RE.test(v.trim().toLowerCase()) ? { ok: true, v: v.trim().toLowerCase() } : { ok: false });
const uf = (v) => (v === null || v === '' ? { ok: true, v: null } : typeof v === 'string' && /^[A-Za-z]{2}$/.test(v.trim()) ? { ok: true, v: v.trim().toUpperCase() } : { ok: false });
const cep = (v) => (v === null || v === '' ? { ok: true, v: null } : typeof v === 'string' && soDig(v).length === 8 ? { ok: true, v: soDig(v) } : { ok: false });
const passaporte = (v) => (v === null || v === '' ? { ok: true, v: null } : typeof v === 'string' && /^[A-Za-z0-9]{5,12}$/.test(v.trim()) ? { ok: true, v: v.trim().toUpperCase() } : { ok: false });
// 01/12 (junção): nomes IGUAIS aos da app_ficha_salvar (0440). O banco decide
// pessoa × perfil × viagem e valida de novo; aqui é só a 1ª barreira de tipo/tamanho.
const objPlano = (maxChaves, maxTxt) => (v) => {
  if (v === null) return { ok: true, v: null };
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false };
  const ks = Object.keys(v);
  if (ks.length > maxChaves || ks.some((k) => !/^[a-z0-9_]{1,40}$/.test(k))) return { ok: false };
  const okVal = (x) => x === null || typeof x === 'boolean' || typeof x === 'number' || (typeof x === 'string' && x.length <= maxTxt);
  return ks.every((k) => okVal(v[k])) ? { ok: true, v } : { ok: false };
};
const listaObj = (maxItens, maxChaves, maxTxt) => (v) => {
  if (v === null) return { ok: true, v: null };
  if (!Array.isArray(v) || v.length > maxItens) return { ok: false };
  const o = objPlano(maxChaves, maxTxt);
  return v.every((x) => x !== null && o(x).ok) ? { ok: true, v } : { ok: false };
};

export const FICHA_CAMPOS = Object.freeze({
  // PESSOA (ficha única; CPF e nome ficam de fora de propósito — são a identidade)
  email,
  telefone: fone,
  nascimento: data,
  rg: txt(30),
  passaporte,
  passaporte_validade: data,
  endereco_cep: cep,
  endereco_rua: txt(160),
  endereco_numero: txt(20),
  endereco_complemento: txt(80),
  endereco_bairro: txt(80),
  endereco_cidade: txt(80),
  endereco_estado: uf,
  // PERFIL
  nome_passaporte: txt(120),
  sexo: txt(20),
  nacionalidade: txt(60),
  contato_emergencia_nome: txt(120),
  contato_emergencia_fone: fone,
  contato_emergencia_vinculo: txt(40),
  restricoes_alimentares: txt(500),
  camiseta: txt(10),
  profissao: txt(80),
  instagram: txt(60),
  pref_marcar_assento: bool,
  pref_upgrade_classe: txt(40),
  ja_viajou_internacional: bool,
  paises_visitados: txt(500), // texto no banco (lista viraria "apagar")
  milhas: listaObj(20, 4, 80),
  saude: objPlano(40, 1000),
  // VIAGEM (vale só pra esta viagem)
  quarto_desejado: txt(40),
  dividir_quarto_com: txt(120),
  condicoes_medicas: txt(1000),
});

/**
 * → { ok: true, dados } | { ok: false, erro: 'campo-nao-permitido'|'dados-invalidos', campos: [...] }
 * Devolve só os NOMES dos campos com problema, nunca o valor.
 */
export function limparFicha(entrada) {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) return { ok: false, erro: 'dados-invalidos', campos: [] };
  const chaves = Object.keys(entrada);
  if (!chaves.length || chaves.length > 40) return { ok: false, erro: 'dados-invalidos', campos: [] };
  const fora = chaves.filter((k) => !Object.prototype.hasOwnProperty.call(FICHA_CAMPOS, k));
  if (fora.length) return { ok: false, erro: 'campo-nao-permitido', campos: fora.slice(0, 20).map((k) => String(k).slice(0, 40)) };
  const dados = {};
  const ruins = [];
  for (const k of chaves) {
    const r = FICHA_CAMPOS[k](entrada[k]);
    if (r.ok) dados[k] = r.v; else ruins.push(k);
  }
  if (ruins.length) return { ok: false, erro: 'dados-invalidos', campos: ruins };
  return { ok: true, dados };
}

// ── Limitador em memória (1ª camada) ────────────────────────────────────────
// Cada instância da Vercel tem a sua memória, então isto só segura rajada no
// mesmo processo. A trava de verdade é a do banco (qs_lp_rate_bump, por hora).
export function criarLimitador({ max, janelaMs, maxChaves = 5000 }) {
  const mapa = new Map();
  return {
    tentar(chave, agora = Date.now()) {
      let e = mapa.get(chave);
      if (!e || agora - e.inicio >= janelaMs) {
        if (mapa.size >= maxChaves) for (const [k, x] of mapa) if (agora - x.inicio >= janelaMs) mapa.delete(k);
        if (mapa.size >= maxChaves) mapa.delete(mapa.keys().next().value);
        e = { inicio: agora, n: 0 };
        mapa.set(chave, e);
      }
      e.n += 1;
      return e.n <= max;
    },
    tamanho: () => mapa.size,
  };
}

/** Tetos por hora (banco) e por minuto (memória). */
export const LIMITES = Object.freeze({
  entrar_ip: { hora: 20, minuto: 5 },
  entrar_id: { hora: 5 },
  entrar_cliente: { hora: 5 },
  confirmar_ip: { hora: 30, minuto: 10 },
  link_ip: { hora: 30, minuto: 10 },
  renovar_ip: { hora: 120, minuto: 30 },
  upload_cliente: { hora: 40 },
  ficha_cliente: { hora: 120 },
  equipe_link: { hora: 200, minuto: 20 }, // 0487: equipe copiando link de convite
});

// ── Upload de documento ─────────────────────────────────────────────────────
export const DOC_TIPOS = Object.freeze(['passaporte', 'rg_cnh', 'visto', 'vacina', 'seguro', 'comprovante', 'foto', 'outro']);
export const DOC_MIME = Object.freeze({
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf',
});
export const DOC_MAX_BYTES = 15 * 1024 * 1024;
export const BUCKET_EXP = 'arquivos-expedicoes';
export const BUCKET_REL = 'rel-documentos';

/** Categoria (enum categoria_arquivo) + pasta no bucket das expedições. */
export function categoriaExp(tipo) {
  if (tipo === 'visto') return { categoria: 'Vistos', pasta: 'Vistos' };
  if (tipo === 'seguro') return { categoria: 'Seguros', pasta: 'Seguros' };
  if (tipo === 'outro') return { categoria: 'Outros', pasta: 'Outros' };
  return { categoria: 'Documentos pessoais', pasta: 'Documentos_pessoais' };
}

export const nomeSeguro = (s) =>
  String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^[._]+/, '').slice(0, 100) || 'arquivo';

/**
 * Valida o pedido de upload → { ok, tipo, mime, ext, tamanho, nome } | { ok:false, erro, mensagem }.
 */
export function validarPedidoUpload({ tipo, mime, tamanho, nome }) {
  if (!DOC_TIPOS.includes(String(tipo))) return { ok: false, erro: 'dados-invalidos', mensagem: 'Tipo de documento inválido.' };
  const m = String(mime ?? '').toLowerCase().split(';')[0].trim();
  const ext = DOC_MIME[m];
  if (!ext) return { ok: false, erro: 'dados-invalidos', mensagem: 'Envie foto (JPG, PNG, WEBP, HEIC) ou PDF.' };
  const t = Number(tamanho);
  if (!Number.isFinite(t) || t <= 0) return { ok: false, erro: 'dados-invalidos', mensagem: 'Tamanho do arquivo inválido.' };
  if (t > DOC_MAX_BYTES) return { ok: false, erro: 'arquivo-grande', mensagem: 'Arquivo maior que 15 MB.' };
  return { ok: true, tipo: String(tipo), mime: m, ext, tamanho: t, nome: String(nome ?? '').slice(0, 160) || `${tipo}.${ext}` };
}

/**
 * Caminho montado PELO SERVIDOR (o app nunca escolhe a pasta):
 *   exp → arquivos-expedicoes: <expedicao_id>/passageiros/<passageiro_id>/<Pasta>/<uuid>-<nome>.<ext>
 *         (mesmo formato do QS/app antigo, src/expedicoes/paginas/_globais/pessoaAcoes.ts)
 *   rel → rel-documentos: <cliente_id>/<ms>-<tipo>-app-<sorteio>.<ext>  (igual ao api/rel-docs.js)
 */
export function montarCaminhoUpload({ ref, clienteId, expedicaoId, tipo, ext, nome, agora = Date.now(), uuid = randomUUID() }) {
  const r = validarRef(ref);
  if (!r) throw new Error('ref inválida');
  if (r.tipo === 'exp') {
    if (!ehUuid(expedicaoId)) throw new Error('expedição inválida');
    const base = nomeSeguro(nome).replace(/\.[A-Za-z0-9]{1,5}$/, '');
    return { bucket: BUCKET_EXP, prefixo: `${expedicaoId}/passageiros/${r.id}/${categoriaExp(tipo).pasta}/`, path: `${expedicaoId}/passageiros/${r.id}/${categoriaExp(tipo).pasta}/${uuid}-${base}.${ext}` };
  }
  if (!ehUuid(clienteId)) throw new Error('cliente inválido');
  const sorteio = randomBytes(5).toString('hex');
  return { bucket: BUCKET_REL, prefixo: `${clienteId}/`, path: `${clienteId}/${agora}-${tipo}-app-${sorteio}.${ext}` };
}

/** Confere, na confirmação, que o caminho é um que este servidor montaria pra esta ref. */
export function caminhoUploadValido({ ref, clienteId, expedicaoId, tipo, path }) {
  const r = validarRef(ref);
  const p = String(path ?? '');
  if (!r || !p || p.length > 400 || p.includes('..') || p.includes('//') || p.includes('\\')) return false;
  if (r.tipo === 'exp') {
    if (!ehUuid(expedicaoId)) return false;
    const pasta = categoriaExp(tipo).pasta;
    const prefixo = `${expedicaoId}/passageiros/${r.id}/${pasta}/`;
    if (!p.startsWith(prefixo)) return false;
    return /^[0-9a-f-]{36}-[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}\.(jpg|png|webp|heic|heif|pdf)$/.test(p.slice(prefixo.length));
  }
  if (!ehUuid(clienteId) || !p.startsWith(`${clienteId}/`)) return false;
  const resto = p.slice(clienteId.length + 1);
  const m = /^\d{13}-([a-z_]+)-app-[0-9a-f]{10}\.(jpg|png|webp|heic|heif|pdf)$/.exec(resto);
  return !!m && m[1] === tipo;
}

// ── Erros / respostas ───────────────────────────────────────────────────────
export const ERROS = Object.freeze({
  'dados-invalidos': 400,
  'campo-nao-permitido': 400,
  'codigo-invalido': 400,
  'arquivo-grande': 413,
  'nao-autenticado': 401,
  'token-invalido': 401,
  'sessao-expirada': 401,
  'sessao-encerrada': 401,
  'proibido': 403,
  'nao-encontrado': 404,
  'acao-desconhecida': 404,
  'metodo-nao-permitido': 405,
  'arquivo-nao-chegou': 409,
  'muitas-tentativas': 429,
  'erro-interno': 500,
  'falha-storage': 502,
  'em-preparacao': 503,
  'nao-configurado': 503,
});

const MENSAGENS = {
  'dados-invalidos': 'Confira os dados enviados.',
  'campo-nao-permitido': 'Há campos que não podem ser alterados pelo app.',
  'codigo-invalido': 'Código inválido ou expirado.',
  'arquivo-grande': 'Arquivo grande demais.',
  'nao-autenticado': 'Entre de novo no app.',
  'token-invalido': 'Entre de novo no app.',
  'sessao-expirada': 'Sessão expirada: renove ou entre de novo.',
  'sessao-encerrada': 'Esta sessão foi encerrada. Entre de novo.',
  'proibido': 'Sem acesso a isso.',
  'nao-encontrado': 'Não encontrado.',
  'acao-desconhecida': 'Ação desconhecida.',
  'metodo-nao-permitido': 'Método não permitido.',
  'arquivo-nao-chegou': 'O arquivo não chegou. Envie de novo.',
  'muitas-tentativas': 'Muitas tentativas. Espere um pouco e tente de novo.',
  'erro-interno': 'Algo deu errado. Tente de novo em instantes.',
  'falha-storage': 'Não consegui preparar o envio do arquivo. Tente de novo.',
  'em-preparacao': 'Esta parte do app ainda está em preparação.',
  'nao-configurado': 'O app ainda não foi configurado no servidor.',
};

/** Corpo de erro padronizado: { ok:false, erro, mensagem, ...extra }. */
export function corpoErro(erro, mensagem, extra = {}) {
  return { ok: false, erro, mensagem: mensagem || MENSAGENS[erro] || 'Erro.', ...extra };
}
export const statusDoErro = (erro) => ERROS[erro] || 500;

/**
 * O erro do PostgREST é de "função/tabela/coluna ainda não existe"?
 * (= migration 0440/0442/0443 não aplicada → 503 em-preparacao, não 500)
 */
export function ehFaltaDeContrato(err) {
  if (!err) return false;
  const code = String(err?.details?.code || err?.code || '');
  if (['PGRST202', 'PGRST205', 'PGRST204', '42883', '42P01', '42703'].includes(code)) return true;
  const msg = String(err?.details?.message || err?.message || '');
  return /could not find the function|could not find the table|schema cache/i.test(msg);
}

/** Resumo do erro SEM dados (a mensagem do Postgres pode ecoar a linha: "Failing row contains (...)"). */
export function resumoSeguro(err) {
  const code = String(err?.details?.code || err?.code || '');
  const status = err?.status ? String(err.status) : '';
  return [status && `http=${status}`, code && `code=${code}`].filter(Boolean).join(' ') || 'sem-codigo';
}

// ── HTTP: CORS e IP ─────────────────────────────────────────────────────────
/** Origens do app: env APP_VIAJANTE_ORIGENS (vírgula) + as do app nativo (Capacitor/Ionic). */
export function origensPermitidas(env = {}) {
  const lista = String(env.APP_VIAJANTE_ORIGENS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const nativas = ['capacitor://localhost', 'ionic://localhost', 'https://localhost'];
  const dev = env.VERCEL_ENV === 'production' ? [] : ['http://localhost:5173', 'http://localhost:8100', 'http://localhost:3000', 'http://localhost'];
  return new Set([...lista, ...nativas, ...dev]);
}

export function origemPermitida(origin, permitidas) {
  const o = String(origin ?? '').trim().replace(/\/+$/, '');
  return !!o && o !== 'null' && permitidas.has(o);
}

/** IP do cliente atrás da Vercel (cabeçalho dela primeiro). */
export function ipDoPedido(headers = {}) {
  const h = (k) => String(headers[k] ?? '').split(',')[0].trim();
  return h('x-vercel-forwarded-for') || h('x-real-ip') || h('x-forwarded-for') || 'sem-ip';
}

/** Bearer do cabeçalho Authorization. */
export function bearer(headers = {}) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(headers.authorization ?? '').trim());
  return m ? m[1] : '';
}

/** "Maria da Silva" → "Maria" (o app recebe só o primeiro nome no login). */
export const primeiroNome = (n) => String(n ?? '').trim().split(/\s+/)[0] || null;

// ── Convite / acesso automático da venda consolidada (0487, 03/12/2026) ─────
/** Validade do link de convite (o mesmo link mágico do app, uso único): env APP_VIAJANTE_CONVITE_DIAS (1–90), padrão 30. */
export function diasConvite(env = {}) {
  const n = Number(env.APP_VIAJANTE_CONVITE_DIAS);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : 30;
}

/** Link que o viajante abre: <APP_VIAJANTE_URL>/entrar?t=<token> (null sem a env). */
export function montarLinkConvite(base, token) {
  const b = String(base ?? '').trim().replace(/\/+$/, '');
  if (!b || !/^https?:\/\//i.test(b) || !tokenLinkValido(token)) return null;
  return `${b}/entrar?t=${token}`;
}

/** Corpo do equipe-link: { cliente_id } ou { passageiro_id } (um dos dois, uuid). */
export function alvoDoConvite(corpo = {}) {
  const c = String(corpo?.cliente_id ?? '').trim().toLowerCase();
  const p = String(corpo?.passageiro_id ?? '').trim().toLowerCase();
  if (c && ehUuid(c)) return { tipo: 'cliente', id: c };
  if (!c && p && ehUuid(p)) return { tipo: 'passageiro', id: p };
  return null;
}

/**
 * Bloqueio vindo dos acessos (0487): a equipe revogou (motivo 'equipe') e não sobrou
 * nenhum acesso ativo. Uma venda nova consolidada cria acesso ativo e destrava.
 * Sem linha nenhuma (cliente antigo, sem venda pelo QS) NÃO bloqueia.
 */
export function bloqueadoPelosAcessos(linhas) {
  if (!Array.isArray(linhas) || linhas.length === 0) return false;
  if (linhas.some((l) => l && l.revogado_em == null)) return false;
  return linhas.some((l) => l && l.revogado_motivo === 'equipe');
}

/**
 * Chamada da EQUIPE vinda do próprio QS (mesma origem): o navegador manda Origin no POST
 * mesmo sem ser cross-origin. Confere host do Origin = host do pedido (Vercel: x-forwarded-host).
 */
export function mesmaOrigem(origin, headers = {}) {
  let host;
  try { host = new URL(String(origin ?? '')).host.toLowerCase(); } catch { return false; }
  const h = (k) => String(headers[k] ?? '').split(',')[0].trim().toLowerCase();
  const alvos = [h('x-forwarded-host'), h('host')].filter(Boolean);
  return !!host && alvos.includes(host);
}
