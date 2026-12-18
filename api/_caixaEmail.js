// api/_caixaEmail.js (servida por /api/rel-email-reservas?caixa=1: teto de funções da Vercel)
// -----------------------------------------------------------------------------
// CAIXA DE E-MAIL DO QS (18/12/2026): cada pessoa lê e envia pelo próprio e-mail
// da TurboCloud (IMAP/SMTP). A tela (src/email/) lê a lista direto da tabela
// qs_email_mensagens (RLS: só os seus); aqui fica o que fala com o servidor.
//   GET  (Vercel Cron, Bearer CRON_SECRET, a cada 2 min) → copia os e-mails novos de todos
//   POST { acao:'conta' | 'conectar' | 'desconectar' | 'sincronizar' | 'enviar'
//          | 'marcar' | 'apagar' | 'anexo' }, com a sessão do usuário
// A senha fica no Vault (qs_email_guardar_senha, 0541) e NUNCA vai para log.
// Envs opcionais: EMAIL_IMAP_HOST, EMAIL_SMTP_HOST (padrão mail.agenciasetuforeuvou.com).
// -----------------------------------------------------------------------------
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import nodemailer from 'nodemailer';
import { rest } from './_supabaseAdmin.js';
import { getSupabaseUserId } from './_wa.js';
import {
  HOST_PADRAO, LIMITE_ANEXOS_BYTES, UUID, limpo, emailValido, enderecos, acharPastas,
  uidsNovos, recorteInicial, pessoa, pessoas, trecho, erroAmigavel, ehErroDeSenha,
} from './_emailRegras.js';

const TAM_MAX_MENSAGEM = 8 * 1024 * 1024;   // acima disso guarda só o cabeçalho
const imapHost = () => limpo(process.env.EMAIL_IMAP_HOST) || HOST_PADRAO;
const smtpHost = () => limpo(process.env.EMAIL_SMTP_HOST) || HOST_PADRAO;
const um = async (caminho) => (await rest(`${caminho}&limit=1`))?.[0] ?? null;

function abrirImap(email, senha) {
  return new ImapFlow({
    host: imapHost(), port: 993, secure: true, auth: { user: email, pass: senha },
    logger: false, socketTimeout: 30_000, greetingTimeout: 15_000, connectionTimeout: 15_000,
  });
}

async function senhaDe(userId) {
  const r = await rest('rpc/qs_email_senha', { method: 'POST', body: { p_user: userId } });
  return typeof r === 'string' ? r : null;
}

async function contaDe(userId) {
  return um(`qs_email_contas?select=user_id,email,imap_host,smtp_host,pastas,status,erro,ultimo_sync&user_id=eq.${userId}`);
}

const contaPublica = (c) => (c ? { email: c.email, status: c.status, erro: c.erro ?? undefined, ultimo_sync: c.ultimo_sync ?? undefined } : null);

async function salvarConta(userId, patch) {
  await rest(`qs_email_contas?user_id=eq.${userId}`, { method: 'PATCH', body: patch, prefer: 'return=minimal' });
}

/** Copia para o banco uma mensagem já baixada. */
function linhaDaMensagem(userId, pasta, validade, uid, flags, parsed, envelope) {
  const de = parsed ? pessoa(parsed.from?.value?.[0]) : pessoa(envelope?.from?.[0]);
  const html = parsed?.html ? String(parsed.html).slice(0, 2_000_000) : null;
  const texto = parsed?.text ? String(parsed.text).slice(0, 500_000) : null;
  const anexos = (parsed?.attachments ?? [])
    .filter((a) => a.contentDisposition !== 'inline' || !a.cid)
    .map((a) => ({ nome: a.filename || 'anexo', tipo: a.contentType || 'application/octet-stream', tamanho: a.size || 0 }));
  return {
    user_id: userId, pasta, validade, uid,
    message_id: limpo(parsed?.messageId || envelope?.messageId) || null,
    em_resposta_a: limpo(parsed?.inReplyTo || envelope?.inReplyTo) || null,
    de_nome: de.nome || null, de_email: de.email || null,
    para: parsed ? pessoas(parsed.to) : (envelope?.to ?? []).map(pessoa),
    cc: parsed ? pessoas(parsed.cc) : (envelope?.cc ?? []).map(pessoa),
    assunto: limpo(parsed?.subject ?? envelope?.subject).slice(0, 500) || null,
    data: (parsed?.date || envelope?.date || new Date()).toISOString(),
    trecho: trecho(texto || (html ? html.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ') : '')) || null,
    corpo_html: html, corpo_texto: texto,
    lido: flags?.has?.('\\Seen') ?? false,
    tem_anexo: anexos.length > 0,
    anexos,
  };
}

/** Lê os e-mails novos de uma pasta. Devolve quantos entraram. Para no prazo. */
async function sincronizarPasta(client, userId, conta, pasta, prazo) {
  const info = conta.pastas?.[pasta];
  if (!info?.caminho) return 0;
  let novos = 0;
  const lock = await client.getMailboxLock(info.caminho, { readOnly: true });
  try {
    const validade = Number(client.mailbox.uidValidity);
    let ultimo = Number(info.validade) === validade ? Number(info.ultimo_uid || 0) : 0;
    if (Number(info.validade) && Number(info.validade) !== validade) {
      // o servidor renumerou a pasta: as cópias antigas viram repetidas
      await rest(`qs_email_mensagens?user_id=eq.${userId}&pasta=eq.${pasta}&validade=neq.${validade}`, { method: 'DELETE', prefer: 'return=minimal' });
    }
    if (!client.mailbox.exists) { conta.pastas[pasta] = { ...info, validade, ultimo_uid: ultimo }; return 0; }
    const todos = await client.search(ultimo > 0 ? { uid: `${ultimo + 1}:*` } : { all: true }, { uid: true });
    const fila = recorteInicial(uidsNovos(todos || [], ultimo), ultimo);
    for (const uid of fila) {
      if (Date.now() > prazo) break;
      const cab = await client.fetchOne(String(uid), { uid: true, flags: true, envelope: true, size: true }, { uid: true });
      if (!cab) { ultimo = uid; continue; }
      let parsed = null;
      if ((cab.size || 0) <= TAM_MAX_MENSAGEM) {
        const cheio = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
        if (cheio?.source) parsed = await simpleParser(cheio.source, { skipImageLinks: true });
      }
      const linha = linhaDaMensagem(userId, pasta, validade, uid, cab.flags, parsed, cab.envelope);
      await rest('qs_email_mensagens?on_conflict=user_id,pasta,validade,uid', {
        method: 'POST', body: [linha], prefer: 'resolution=ignore-duplicates,return=minimal',
      });
      ultimo = uid;
      novos += 1;
    }
    conta.pastas[pasta] = { ...info, validade, ultimo_uid: ultimo };
  } finally {
    lock.release();
  }
  return novos;
}

/** Sincroniza a conta toda (Entrada, Enviados, Lixeira) dentro do prazo. */
async function sincronizarConta(conta, prazo) {
  const senha = await senhaDe(conta.user_id);
  if (!senha) {
    await salvarConta(conta.user_id, { status: 'erro', erro: 'Senha não encontrada. Conecte o e-mail de novo.' });
    return { novos: 0, erro: 'sem senha' };
  }
  const client = abrirImap(conta.email, senha);
  let novos = 0;
  try {
    await client.connect();
    conta.pastas = { ...(conta.pastas || {}) };
    for (const pasta of ['entrada', 'enviados', 'lixeira']) {
      if (Date.now() > prazo) break;
      novos += await sincronizarPasta(client, conta.user_id, conta, pasta, prazo);
    }
    await salvarConta(conta.user_id, { pastas: conta.pastas, status: 'ok', erro: null, ultimo_sync: new Date().toISOString() });
    return { novos };
  } catch (e) {
    // salva o que já andou, para não reler
    if (conta.pastas) await salvarConta(conta.user_id, { pastas: conta.pastas }).catch(() => null);
    if (ehErroDeSenha(e)) await salvarConta(conta.user_id, { status: 'erro', erro: erroAmigavel(e) });
    return { novos, erro: erroAmigavel(e) };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

async function comImap(conta, fn) {
  const senha = await senhaDe(conta.user_id);
  if (!senha) throw Object.assign(new Error('Conecte o e-mail de novo (senha não encontrada).'), { status: 409 });
  const client = abrirImap(conta.email, senha);
  await client.connect();
  try { return await fn(client, senha); } finally { await client.logout().catch(() => client.close()); }
}

/** Mensagens do usuário, por id, agrupadas pela pasta. */
async function mensagensDoUsuario(userId, ids) {
  const validos = (Array.isArray(ids) ? ids : []).filter((x) => UUID.test(String(x))).slice(0, 200);
  if (!validos.length) return [];
  return (await rest(`qs_email_mensagens?select=id,pasta,validade,uid,message_id,assunto,de_email&user_id=eq.${userId}&id=in.(${validos.join(',')})`)) ?? [];
}

function porPasta(linhas, conta) {
  const grupos = new Map();
  for (const m of linhas) {
    const info = conta.pastas?.[m.pasta];
    if (!info?.caminho || Number(info.validade) !== Number(m.validade)) continue;
    if (!grupos.has(m.pasta)) grupos.set(m.pasta, { caminho: info.caminho, uids: [], ids: [] });
    grupos.get(m.pasta).uids.push(m.uid);
    grupos.get(m.pasta).ids.push(m.id);
  }
  return grupos;
}

// ── ações ───────────────────────────────────────────────────────────────────

async function conectar(userId, b) {
  const email = limpo(b.email).toLowerCase();
  const senha = String(b.senha ?? '');
  if (!emailValido(email)) return [400, { error: 'Digite um e-mail válido.' }];
  if (!senha) return [400, { error: 'Digite a senha do e-mail.' }];
  const client = abrirImap(email, senha);
  let pastas;
  try {
    await client.connect();
    const achadas = acharPastas(await client.list());
    pastas = Object.fromEntries(Object.entries(achadas).filter(([, c]) => c).map(([k, c]) => [k, { caminho: c, validade: 0, ultimo_uid: 0 }]));
  } catch (e) {
    return [400, { error: erroAmigavel(e) }];
  } finally {
    await client.logout().catch(() => client.close());
  }
  await rest('rpc/qs_email_guardar_senha', { method: 'POST', body: { p_user: userId, p_senha: senha } });
  const antiga = await contaDe(userId);
  if (antiga && antiga.email !== email) {
    await rest(`qs_email_mensagens?user_id=eq.${userId}`, { method: 'DELETE', prefer: 'return=minimal' });
  }
  await rest('qs_email_contas?on_conflict=user_id', {
    method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
    body: [{ user_id: userId, email, imap_host: imapHost(), smtp_host: smtpHost(), pastas, status: 'ok', erro: null }],
  });
  const conta = await contaDe(userId);
  await sincronizarConta(conta, Date.now() + 35_000);
  return [200, { conta: contaPublica(await contaDe(userId)) }];
}

async function enviar(userId, conta, b) {
  const para = enderecos(b.para);
  const cc = enderecos(b.cc);
  if (!para.length) return [400, { error: 'Coloque pelo menos um destinatário válido em "Para".' }];
  const anexos = (Array.isArray(b.anexos) ? b.anexos : []).slice(0, 20).map((a) => ({
    filename: limpo(a?.nome).slice(0, 200) || 'anexo',
    contentType: limpo(a?.tipo) || 'application/octet-stream',
    content: Buffer.from(String(a?.base64 ?? '').replace(/^data:[^,]*,/, ''), 'base64'),
  }));
  if (anexos.reduce((s, a) => s + a.content.length, 0) > LIMITE_ANEXOS_BYTES) return [400, { error: 'Os anexos passam de 3 MB.' }];

  let inReplyTo; let references;
  if (UUID.test(String(b.responder_a ?? ''))) {
    const orig = await um(`qs_email_mensagens?select=message_id,em_resposta_a&user_id=eq.${userId}&id=eq.${b.responder_a}`);
    if (orig?.message_id) { inReplyTo = orig.message_id; references = [orig.em_resposta_a, orig.message_id].filter(Boolean).join(' '); }
  }
  const usuario = await um(`qs_users?select=name&id=eq.${userId}`);
  const mail = {
    from: usuario?.name ? { name: usuario.name, address: conta.email } : conta.email,
    to: para, cc: cc.length ? cc : undefined,
    subject: limpo(b.assunto).slice(0, 500) || '(sem assunto)',
    text: String(b.texto ?? ''),
    html: b.html ? String(b.html) : undefined,
    attachments: anexos, inReplyTo, references,
  };
  const bruto = (await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' }).sendMail(mail)).message;
  const senha = await senhaDe(userId);
  if (!senha) return [409, { error: 'Conecte o e-mail de novo (senha não encontrada).' }];
  const smtp = nodemailer.createTransport({ host: smtpHost(), port: 465, secure: true, auth: { user: conta.email, pass: senha } });
  try {
    await smtp.sendMail({ envelope: { from: conta.email, to: [...para, ...cc] }, raw: bruto });
  } catch (e) {
    return [502, { error: erroAmigavel(e) }];
  }
  // cópia na pasta Enviados do servidor (assim aparece também no webmail)
  const enviados = conta.pastas?.enviados?.caminho;
  if (enviados) {
    await comImap(conta, async (c) => { await c.append(enviados, bruto, ['\\Seen']); }).catch((e) => console.warn('[email] cópia em Enviados:', e?.message));
    await sincronizarConta(await contaDe(userId), Date.now() + 15_000).catch(() => null);
  }
  return [200, { ok: true }];
}

async function marcar(userId, conta, b) {
  const lido = Boolean(b.lido);
  const linhas = await mensagensDoUsuario(userId, b.ids);
  if (!linhas.length) return [200, { ok: true }];
  await comImap(conta, async (c) => {
    for (const g of porPasta(linhas, conta).values()) {
      const lock = await c.getMailboxLock(g.caminho);
      try {
        if (lido) await c.messageFlagsAdd(g.uids.join(','), ['\\Seen'], { uid: true });
        else await c.messageFlagsRemove(g.uids.join(','), ['\\Seen'], { uid: true });
      } finally { lock.release(); }
    }
  }).catch((e) => console.warn('[email] marcar no servidor:', e?.message));
  await rest(`qs_email_mensagens?user_id=eq.${userId}&id=in.(${linhas.map((m) => m.id).join(',')})`, { method: 'PATCH', body: { lido }, prefer: 'return=minimal' });
  return [200, { ok: true }];
}

async function apagar(userId, conta, b) {
  const linhas = await mensagensDoUsuario(userId, b.ids);
  if (!linhas.length) return [200, { ok: true }];
  const lixeira = conta.pastas?.lixeira?.caminho;
  await comImap(conta, async (c) => {
    for (const [pasta, g] of porPasta(linhas, conta)) {
      const lock = await c.getMailboxLock(g.caminho);
      try {
        if (pasta === 'lixeira' || !lixeira) await c.messageDelete(g.uids.join(','), { uid: true });
        else await c.messageMove(g.uids.join(','), lixeira, { uid: true });
      } finally { lock.release(); }
    }
  });
  await rest(`qs_email_mensagens?user_id=eq.${userId}&id=in.(${linhas.map((m) => m.id).join(',')})`, { method: 'DELETE', prefer: 'return=minimal' });
  if (lixeira) await sincronizarConta(await contaDe(userId), Date.now() + 15_000).catch(() => null);
  return [200, { ok: true }];
}

async function anexo(userId, conta, b) {
  const [m] = await mensagensDoUsuario(userId, [b.id]);
  const indice = Number(b.indice);
  if (!m || !Number.isInteger(indice) || indice < 0) return [404, { error: 'Anexo não encontrado.' }];
  const g = porPasta([m], conta).get(m.pasta);
  if (!g) return [404, { error: 'Esse e-mail não está mais no servidor.' }];
  const a = await comImap(conta, async (c) => {
    const lock = await c.getMailboxLock(g.caminho, { readOnly: true });
    try {
      const msg = await c.fetchOne(String(m.uid), { uid: true, source: true }, { uid: true });
      if (!msg?.source) return null;
      const parsed = await simpleParser(msg.source);
      const lista = (parsed.attachments ?? []).filter((x) => x.contentDisposition !== 'inline' || !x.cid);
      return lista[indice] ?? null;
    } finally { lock.release(); }
  });
  if (!a) return [404, { error: 'Anexo não encontrado.' }];
  if (a.size > 4 * 1024 * 1024) return [413, { error: 'Anexo grande demais para baixar pelo QS (mais de 4 MB). Abra pelo webmail da TurboCloud.' }];
  return [200, { nome: a.filename || 'anexo', tipo: a.contentType || 'application/octet-stream', base64: a.content.toString('base64') }];
}

// ── cron ────────────────────────────────────────────────────────────────────

async function rodadaCron() {
  const prazo = Date.now() + 50_000;
  const contas = (await rest('qs_email_contas?select=user_id,email,pastas,status,ultimo_sync&status=eq.ok&order=ultimo_sync.asc.nullsfirst&limit=40')) ?? [];
  const saida = { contas: contas.length, novos: 0, erros: 0 };
  for (const conta of contas) {
    if (Date.now() > prazo) break;
    const r = await sincronizarConta(conta, Math.min(prazo, Date.now() + 20_000));
    saida.novos += r.novos;
    if (r.erro) saida.erros += 1;
  }
  return saida;
}

export async function caixaEmail(req, res) {
  if (req.method === 'GET') {
    const segredo = limpo(process.env.CRON_SECRET);
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || veio !== segredo) return res.status(401).json({ error: 'Não autorizado' });
    const r = await rodadaCron();
    console.log(`[email] ${JSON.stringify(r)}`);
    return res.status(200).json(r);
  }
  if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'Use POST' }); }

  const userId = await getSupabaseUserId(req.headers.authorization);
  if (!userId) return res.status(401).json({ error: 'Sua sessão venceu. Entre de novo no QS.' });
  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }

  try {
    try { await rest('qs_email_contas?select=user_id&limit=1'); } catch {
      return res.status(503).json({ error: 'Falta rodar o SQL 0541 (caixa de e-mail) no Supabase do QS.' });
    }
    if (b.acao === 'conectar') { const [s, j] = await conectar(userId, b); return res.status(s).json(j); }

    const conta = await contaDe(userId);
    if (b.acao === 'conta') return res.status(200).json({ conta: contaPublica(conta) });
    if (b.acao === 'desconectar') {
      await rest('rpc/qs_email_apagar_senha', { method: 'POST', body: { p_user: userId } });
      await rest(`qs_email_contas?user_id=eq.${userId}`, { method: 'DELETE', prefer: 'return=minimal' });
      await rest(`qs_email_mensagens?user_id=eq.${userId}`, { method: 'DELETE', prefer: 'return=minimal' });
      return res.status(200).json({ ok: true });
    }
    if (!conta) return res.status(409).json({ error: 'Conecte seu e-mail primeiro.' });

    let r;
    switch (b.acao) {
      case 'sincronizar': {
        const s = await sincronizarConta(conta, Date.now() + 40_000);
        r = s.erro && !s.novos ? [502, { error: s.erro }] : [200, { novos: s.novos }];
        break;
      }
      case 'enviar': r = await enviar(userId, conta, b); break;
      case 'marcar': r = await marcar(userId, conta, b); break;
      case 'apagar': r = await apagar(userId, conta, b); break;
      case 'anexo': r = await anexo(userId, conta, b); break;
      default: r = [400, { error: 'Ação desconhecida.' }];
    }
    return res.status(r[0]).json(r[1]);
  } catch (e) {
    console.error('[email]', e?.message);
    const s = e?.status || 500;
    return res.status(s).json({ error: s === 500 ? erroAmigavel(e) : e.message });
  }
}

