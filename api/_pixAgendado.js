// api/_pixAgendado.js
// -----------------------------------------------------------------------------
// PIX AGENDADO (0528, 15/12/2026) — regras puras + o motor do envio no vencimento.
//
// No dia do vencimento (das 9h às 18h de Brasília) o cron pega cada cobrança marcada,
// confere se ainda vale, gera o Pix na função `pix-qs` do Financeiro - STFV e manda o
// modelo aprovado pelo número do Relacionamento. No dia seguinte, quem não pagou recebe
// UM lembrete. Na dúvida, NÃO manda: avisa quem agendou e o Financeiro.
//
// O que garante que ninguém é cobrado duas vezes:
//   • a linha vira 'enviando' ANTES de falar com a Meta, num PATCH que só pega quem ainda
//     está 'agendado' — dois crons juntos não pegam a mesma;
//   • linha parada em 'enviando' nunca é reenviada: vira 'falhou' e uma pessoa confere;
//   • o lembrete grava `lembrete_em` antes de sair, com a mesma trava;
//   • cobrança de dia que já passou não sai atrasada (ligar o envio não solta as antigas).
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';
import { enviarTemplate, modelosAprovados } from './_meta.js';
import { gravarRel } from './_relEntrada.js';
import { numeroDoRelacionamento, numeroConectado } from './_relWa.js';

export const CHAVE_CONFIG = 'pix_agendado';
const URL_PIX = 'https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/pix-qs';
const BASE = () => String(process.env.QS_URL_PUBLICA || 'https://qs.setuforeuvouviagens.com.br').replace(/\/+$/, '');
const MAX_TENTATIVAS = 5;
const PARADO_MS = 10 * 60_000;

// Os dois modelos da Meta. {{4}} é o link da página com o botão "Copiar Pix": no WhatsApp,
// copiar a mensagem leva o texto todo e o banco não aceita.
export const MODELOS = {
  vencimento: {
    nome: 'fin_pix_vencimento', categoria: 'UTILITY', idioma: 'pt_BR',
    corpo: 'Olá, {{1}}! Hoje vence o pagamento de {{2}} referente a {{3}}.\n\nPara pagar com Pix, abra o link e toque em "Copiar Pix": {{4}}\n\nQualquer dúvida, é só responder esta mensagem.',
  },
  lembrete: {
    nome: 'fin_pix_lembrete', categoria: 'UTILITY', idioma: 'pt_BR',
    corpo: 'Olá, {{1}}! O pagamento de {{2}} referente a {{3}} venceu ontem e ainda não o identificamos.\n\nPara pagar com Pix, abra o link e toque em "Copiar Pix": {{4}}\n\nSe você já pagou, pode desconsiderar esta mensagem.',
  },
};
export const EXEMPLOS = ['Maria', 'R$ 2.500,00', 'Japão', 'https://qs.setuforeuvouviagens.com.br/pix/exemplo'];
export const CAMPOS_MODELO = { 1: 'Primeiro nome do cliente', 2: 'Valor da parcela', 3: 'Viagem', 4: 'Link da página do Pix' };

// ── Datas (Brasília, sem horário de verão) ──────────────────────────────────
export const diaBrt = (ms = Date.now()) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10);
export const horaBrt = (ms = Date.now()) => new Date(ms - 3 * 3600_000).getUTCHours();
export const somarDias = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/ /g, ' ');
export const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'cliente';
export const perto = (a, b) => Math.abs(Number(a) - Number(b)) < 0.005;

/**
 * A cobrança ainda vale? Olha a venda, o plano do Financeiro e os Pix já recebidos.
 * → { acao: 'mandar' } | { acao: 'pago'|'cancelar'|'pausar', motivo }
 */
export function decidir({ cobranca, vendaCancelada, parcelas = [], pixRecebidos = [], pixDeOutras = [] }) {
  if (vendaCancelada) return { acao: 'cancelar', motivo: 'A venda foi cancelada.' };
  const iguais = parcelas.filter((p) => p.vencimento === cobranca.vencimento && perto(p.valor, cobranca.valor));
  if (!iguais.some((p) => p.status === 'a_receber')) {
    if (iguais.some((p) => p.status === 'pago')) return { acao: 'pago', motivo: 'O Financeiro já deu baixa nesta parcela.' };
    if (iguais.length) return { acao: 'cancelar', motivo: 'A parcela foi cancelada no Financeiro.' };
    // Relançaram a venda com outro valor/data depois de agendar.
    return { acao: 'pausar', motivo: 'O pagamento da venda mudou: não há parcela com este valor e esta data no Financeiro. Cancele e agende de novo.' };
  }
  if (cobranca.conferido) return { acao: 'mandar' };   // uma pessoa olhou o Pix parecido e mandou seguir
  // Pix do mesmo valor, recebido há pouco e que não é de outra cobrança agendada: pode ser esta, paga adiantada.
  const desde = Date.parse(`${somarDias(cobranca.vencimento, -10)}T03:00:00Z`);
  const adiantado = pixRecebidos.some((p) => perto(p.pago_valor ?? p.valor, cobranca.valor) && Date.parse(p.recebido_em) >= desde && !pixDeOutras.includes(p.id));
  if (adiantado) return { acao: 'pausar', motivo: 'Já entrou um Pix deste valor nos últimos dias. Se não for esta parcela, clique em Retomar.' };
  return { acao: 'mandar' };
}

/** Texto final do modelo (o que aparece na conversa). */
export const preencher = (corpo, params) => corpo.replace(/{{\s*(\d+)\s*}}/g, (_, k) => params[k] ?? '');

/** O modelo da Meta serve? Mesmo nome e idioma, com {{1}} a {{4}} e sem arquivo no topo. */
export const modeloServe = (x, m) => x.nome === m.nome && x.idioma === m.idioma && !x.precisaMidia
  && [...new Set(String(x.corpo).match(/{{\s*\d+\s*}}/g) || [])].map((v) => v.replace(/\D/g, '')).sort().join() === '1,2,3,4';

/** O que a página pública mostra. */
export function situacaoDaPagina(a, agora = Date.now()) {
  if (!a) return 'nao-achei';
  if (a.status === 'pago') return 'pago';
  if (a.status === 'enviando' || a.status === 'enviado') {
    if (!a.copia_e_cola) return 'indisponivel';
    return agora - Date.parse(a.pix_gerado_em) < 48 * 3600_000 ? 'pagar' : 'vencido';
  }
  if (a.status === 'vencido') return 'vencido';
  return 'indisponivel';
}

// ── Configuração ────────────────────────────────────────────────────────────
export const segredoDoPix = () => String(process.env.FIN_PIX_QS_SECRET || '').trim();
/** modo: 'desligado' (padrão) | 'teste' (só admin agenda) | 'ligado'. */
export async function lerConfig() {
  const v = (await rest(`qs_settings?select=value&key=eq.${CHAVE_CONFIG}&limit=1`))?.[0]?.value;
  const c = typeof v === 'string' ? JSON.parse(v) : v;
  return { modo: ['teste', 'ligado'].includes(c?.modo) ? c.modo : 'desligado' };
}

// ── Financeiro - STFV ───────────────────────────────────────────────────────
/** Chama a pix-qs como SERVIDOR (sem pessoa logada). Lança erro com a mensagem de lá. */
export async function pixQs(corpo) {
  const segredo = segredoDoPix();
  if (!segredo) throw new Error('Falta a chave FIN_PIX_QS_SECRET na Vercel.');
  const r = await fetch(URL_PIX, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-qs-servidor': segredo },
    body: JSON.stringify(corpo), signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j?.erro) throw new Error(String(j?.erro || `Financeiro respondeu ${r.status}`).slice(0, 200));
  return j;
}

// ── Contexto da venda ───────────────────────────────────────────────────────
const um = async (caminho) => (await rest(caminho))?.[0] || null;

/** Tudo da venda que o envio precisa. Erro de leitura sobe: sem certeza, não manda. */
export async function contextoDaVenda(a) {
  const negocio = a.negocio_id ? await um(`qs_closer_negocios?select=id,lead_id,closer_id,etapa&id=eq.${a.negocio_id}&limit=1`) : null;
  const venda = await um(`qs_vendas?select=id,estado,negocio_id,cliente_id&${a.negocio_id ? `negocio_id=eq.${a.negocio_id}` : `id=eq.${a.venda_id}`}&limit=1`);
  const lead = negocio?.lead_id ? await um(`qs_leads?select=full_name,phone,cliente_id&id=eq.${negocio.lead_id}&limit=1`) : null;
  const clienteId = venda?.cliente_id || lead?.cliente_id || null;
  const cliente = clienteId ? await um(`rel_clientes?select=id,nome,telefone&id=eq.${clienteId}&limit=1`) : null;
  const item = venda ? await um(`qs_venda_itens?select=nome,dados&venda_id=eq.${venda.id}&order=ordem.asc&limit=1`) : null;
  return {
    negocio, venda, clienteId,
    nome: cliente?.nome || lead?.full_name || '',
    telefone: cliente?.telefone || lead?.phone || '',
    viagem: String(item?.dados?.destino || item?.nome || 'sua viagem').replace(/\s+/g, ' ').trim().slice(0, 80) || 'sua viagem',
    cancelada: venda?.estado === 'cancelada' || ['perdido', 'venda_cancelada'].includes(negocio?.etapa) || (!venda && !negocio),
  };
}

export async function parcelasDaVenda(ctx) {
  const ou = [(ctx.negocio?.id || ctx.venda?.negocio_id) && `negocio_id.eq.${ctx.negocio?.id || ctx.venda.negocio_id}`, ctx.venda && `venda_id.eq.${ctx.venda.id}`].filter(Boolean).join(',');
  if (!ou) return [];
  const planos = await rest(`fin_planos?select=fin_parcelas(valor,vencimento,status,forma)&or=(${ou})`);
  return (planos || []).flatMap((p) => p.fin_parcelas || []);
}

// ── Escrita ─────────────────────────────────────────────────────────────────
const agoraIso = () => new Date().toISOString();
/** PATCH com trava: só muda se a linha ainda estiver em `de`. Devolve a linha, ou null se outro já mexeu. */
export async function mudar(id, de, campos, extra = '') {
  return (await rest(`qs_pix_agendados?id=eq.${id}&status=in.(${[].concat(de).join(',')})${extra}`, {
    method: 'PATCH', prefer: 'return=representation', body: { ...campos, atualizado_em: agoraIso() },
  }))?.[0] || null;
}

/** Sino: quem agendou, o closer do cartão e o Financeiro. Aviso nunca derruba o envio. */
async function avisar(a, ctx, titulo, texto, tipo) {
  try {
    const fin = (await rest('qs_users?select=id&is_active=eq.true&setores=cs.{financeiro}').catch(() => [])) || [];
    const ids = [...new Set([a.criado_por, ctx?.negocio?.closer_id, ...fin.map((x) => x.id)].filter(Boolean))];
    if (!ids.length) return;
    await rest('qs_avisos?on_conflict=user_id,chave', {
      method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
      body: ids.map((user_id) => ({
        user_id, tipo: 'pix_agendado', titulo: titulo.slice(0, 200), texto: texto.slice(0, 400),
        origem: 'pix_agendado', origem_id: a.id, chave: `pix-agendado:${a.id}:${tipo}:${a.vencimento}`,
      })),
    });
  } catch (e) { console.warn('[pix-agendado] aviso:', e?.message); }
}

// ── O envio ─────────────────────────────────────────────────────────────────
async function mandarModelo(a, ctx, modelo, numero) {
  const params = { 1: primeiroNome(ctx.nome), 2: brl(a.valor), 3: ctx.viagem, 4: `${BASE()}/pix/${a.token}` };
  const env = await enviarTemplate({ para: ctx.telefone.replace(/\D/g, '').replace(/^(\d{10,11})$/, '55$1'), nome: modelo.nome, idioma: modelo.idioma, params, phoneId: numero.phone_number_id });
  if (!env?.wamid) return { erro: String(env?.detalhe || env?.erro || 'a Meta recusou').slice(0, 300) };
  await gravarRel({
    phoneId: numero.phone_number_id, telefone: ctx.telefone, wamid: env.wamid, direcao: 'out', origem: 'automatica',
    texto: preencher(modelo.corpo, params), autorNome: 'Cobrança no vencimento', status: 'sent',
  }).catch((e) => console.warn('[pix-agendado] bolha:', e?.message));
  return { wamid: env.wamid };
}

async function mandarUma(linha, numero, modelo) {
  const rotulo = (c) => `${brl(linha.valor)}${c?.nome ? ` de ${c.nome}` : ''}`;
  const a = await mudar(linha.id, 'agendado', { status: 'enviando', motivo: null });
  if (!a) return 'outro-pegou';
  let ctx = null;
  const parar = async (status, motivo, tipo = status) => {
    await mudar(a.id, 'enviando', { status, motivo, ...(status === 'pago' ? { pago_em: agoraIso() } : {}) });
    if (status !== 'pago') await avisar(a, ctx, `Pix não enviado: ${rotulo(ctx)}`, motivo, tipo);
    return status;
  };
  let pix;
  try {
    ctx = await contextoDaVenda(a);
    if (!ctx.cancelada) {
      if (ctx.telefone.replace(/\D/g, '').length < 10) return await parar('falhou', 'O cliente está sem WhatsApp no cadastro.');
      if (ctx.clienteId && (await rest('rpc/rel_cliente_optout', { method: 'POST', body: { p_cliente: ctx.clienteId } })) === true) {
        return await parar('falhou', 'O cliente pediu para não receber mensagens automáticas.');
      }
    }
    const dono = a.negocio_id || a.venda_id;
    // O Pix manual do Card usa o cartão; o do Rel/Ops, a venda ou a ficha. Olha todos.
    const refs = [...new Set([ctx.negocio?.id, ctx.venda?.negocio_id, ctx.venda?.id, ctx.clienteId].filter(Boolean))];
    const [parcelas, recebidos, outras] = ctx.cancelada ? [[], [], []] : await Promise.all([
      parcelasDaVenda(ctx),
      Promise.all(refs.map((ref) => pixQs({ acao: 'status', ref }))).then((rs) => rs.flatMap((r) => {
        if (!Array.isArray(r.pix)) throw new Error('O Financeiro não respondeu os Pix desta venda.');
        return r.pix.filter((p) => p.status === 'recebido' && p.recebido_em);
      })),
      rest(`qs_pix_agendados?select=pix_id&${a.negocio_id ? 'negocio_id' : 'venda_id'}=eq.${dono}&pix_id=not.is.null`),
    ]);
    const d = decidir({ cobranca: a, vendaCancelada: ctx.cancelada, parcelas, pixRecebidos: recebidos, pixDeOutras: (outras || []).map((x) => x.pix_id) });
    if (d.acao !== 'mandar') return await parar({ pago: 'pago', cancelar: 'cancelado', pausar: 'pausado' }[d.acao], d.motivo);

    // `chave`: se a resposta se perder e tentarmos de novo, o Financeiro devolve o MESMO Pix.
    const r = await pixQs({ acao: 'gerar', chave: `agendado:${a.id}:${a.vencimento}`, valor: Number(a.valor), ref: a.setor === 'closer' ? dono : ctx.venda?.id || dono, setor: a.setor, cliente: ctx.nome, pessoas: [ctx.nome].filter(Boolean), descricao: 'Pagamento agendado' });
    pix = r.pix;
    if (!pix?.id || !pix.copia_e_cola || !perto(pix.valor, a.valor)) throw new Error('O Financeiro não devolveu o Pix com o valor certo.');
    if (!(await mudar(a.id, 'enviando', { pix_id: String(pix.id), copia_e_cola: pix.copia_e_cola, pix_gerado_em: agoraIso() }))) throw new Error('Não gravei o Pix.');
  } catch (e) {
    // Nada saiu pro cliente ainda: tenta de novo na próxima rodada, até o limite.
    const n = (a.tentativas || 0) + 1;
    const motivo = String(e?.message || 'erro').slice(0, 300);
    if (n >= MAX_TENTATIVAS) return parar('falhou', `Não consegui preparar o Pix: ${motivo}`);
    await mudar(a.id, 'enviando', { status: 'agendado', tentativas: n, motivo });
    return 'tentar-de-novo';
  }
  // Daqui pra frente não há nova tentativa: um erro pode significar "saiu, mas a resposta se perdeu".
  const env = await mandarModelo(a, ctx, modelo, numero).catch((e) => ({ erro: String(e?.message || 'erro').slice(0, 300) }));
  if (env.erro) return parar('falhou', `O WhatsApp não confirmou o envio (${env.erro}). Confira a conversa antes de cobrar de novo.`);
  await mudar(a.id, 'enviando', { status: 'enviado', enviado_em: agoraIso(), wamid: env.wamid, motivo: null });
  return 'enviado';
}

async function lembrarUma(a, numero, modelo) {
  const ctx = await contextoDaVenda(a);
  if (ctx.cancelada) {
    await mudar(a.id, 'enviado', { status: 'cancelado', motivo: 'A venda foi cancelada.' });
    return 'cancelado';
  }
  const parcela = (await parcelasDaVenda(ctx)).filter((p) => p.vencimento === a.vencimento && perto(p.valor, a.valor));
  if (parcela.length && !parcela.some((p) => p.status === 'a_receber')) {
    const pago = parcela.some((p) => p.status === 'pago');
    await mudar(a.id, 'enviado', pago ? { status: 'pago', pago_em: agoraIso() } : { status: 'cancelado', motivo: 'A parcela foi cancelada no Financeiro.' });
    return pago ? 'pago' : 'cancelado';
  }
  if (!(await mudar(a.id, 'enviado', { lembrete_em: agoraIso() }, '&lembrete_em=is.null'))) return 'outro-pegou';
  const env = await mandarModelo(a, ctx, modelo, numero).catch((e) => ({ erro: String(e?.message || 'erro') }));
  if (env.erro) { await avisar(a, ctx, `Lembrete do Pix não saiu: ${brl(a.valor)}`, env.erro, 'lembrete'); return 'lembrete-falhou'; }
  return 'lembrado';
}

/** Uma rodada do cron. Devolve a contagem do que aconteceu. */
export async function rodar({ agora = Date.now(), limiteMs = 45_000 } = {}) {
  const inicio = Date.now();
  const conta = {};
  const soma = (k) => { conta[k] = (conta[k] || 0) + 1; };
  const temTempo = () => Date.now() - inicio < limiteMs;
  if ((await lerConfig()).modo === 'desligado') return { desligado: true };
  const hoje = diaBrt(agora), ontem = somarDias(hoje, -1);

  // 1. Parada no meio: pode ter saído. Nunca reenvia.
  const velho = encodeURIComponent(new Date(agora - PARADO_MS).toISOString());
  for (const a of (await rest(`qs_pix_agendados?select=*&status=eq.enviando&atualizado_em=lt.${velho}&limit=50`)) || []) {
    if (await mudar(a.id, 'enviando', { status: 'falhou', motivo: 'O envio parou no meio. Confira a conversa antes de cobrar de novo.' })) {
      await avisar(a, null, `Pix para conferir: ${brl(a.valor)}`, 'O envio parou no meio. Confira a conversa do cliente antes de cobrar de novo.', 'parado');
      soma('parado');
    }
  }
  // 2. O dia passou sem sair (envio desligado, Financeiro fora do ar): não manda atrasado.
  for (const a of (await rest(`qs_pix_agendados?select=*&status=eq.agendado&vencimento=lt.${hoje}&limit=50`)) || []) {
    if (await mudar(a.id, 'agendado', { status: 'falhou', motivo: `Não saiu no dia.${a.motivo ? ` ${a.motivo}` : ''}`.slice(0, 300) })) {
      await avisar(a, null, `Pix não enviado no dia: ${brl(a.valor)}`, 'O dia do vencimento passou sem o envio. Gere o Pix pelo card ou escolha outra data.', 'passou');
      soma('passou');
    }
  }
  // 3. Quem já recebeu a cobrança: pagou? (antes do lembrete, pra não lembrar quem pagou)
  const abertas = (await rest('qs_pix_agendados?select=*&status=eq.enviado&order=vencimento.asc&limit=200')) || [];
  const porPix = new Map();
  for (let i = 0; i < abertas.length; i += 50) {
    const ids = abertas.slice(i, i + 50).map((a) => a.pix_id).filter(Boolean);
    if (!ids.length) continue;
    const r = await pixQs({ acao: 'status', ids }).catch((e) => { console.warn('[pix-agendado] status:', e?.message); return null; });
    for (const p of Array.isArray(r?.pix) ? r.pix : []) porPix.set(String(p.id), p);
  }
  const lembrar = [];
  for (const a of abertas) {
    const p = porPix.get(String(a.pix_id));
    if (!p) continue;                                  // sem resposta do Financeiro: não decide nada
    if (p.status === 'recebido') { await mudar(a.id, 'enviado', { status: 'pago', pago_em: p.recebido_em || agoraIso(), motivo: null }); soma('pago'); }
    else if (p.status === 'cancelado') { await mudar(a.id, 'enviado', { status: 'cancelado', motivo: 'O Pix foi cancelado no Financeiro.' }); soma('cancelado'); }
    else if (p.status === 'conferir') continue;        // o Financeiro está olhando: não cobra
    else if (p.status === 'pendente' && a.vencimento === ontem && !a.lembrete_em) lembrar.push(a);
    else if (p.status === 'expirado' || a.vencimento < somarDias(hoje, -2)) {
      if (await mudar(a.id, 'enviado', { status: 'vencido', motivo: 'O cliente não pagou em 48 horas.' })) {
        await avisar(a, await contextoDaVenda(a).catch(() => null), `Pix não pago: ${brl(a.valor)}`, 'O cliente recebeu a cobrança e o lembrete, e o Pix não caiu em 48 horas.', 'vencido');
        soma('vencido');
      }
    }
  }

  // 4. Envios: só das 9h às 18h, com número e modelos prontos.
  const h = horaBrt(agora);
  if (h < 9 || h >= 18) return { ...conta, foraDoHorario: true };
  const fila = (await rest(`qs_pix_agendados?select=*&status=eq.agendado&vencimento=eq.${hoje}&order=criado_em.asc&limit=100`)) || [];
  if (!fila.length && !lembrar.length) return conta;
  const numero = await numeroDoRelacionamento();
  if (!numeroConectado(numero)) return { ...conta, erro: 'O número do Relacionamento não está conectado.' };
  const aprovados = await modelosAprovados(numero.phone_number_id);
  const pronto = (m) => aprovados.find((x) => modeloServe(x, m));
  const mVenc = pronto(MODELOS.vencimento), mLemb = pronto(MODELOS.lembrete);
  if (!mVenc || !mLemb) return { ...conta, erro: 'Os modelos não estão aprovados na Meta.' };
  for (const a of fila) { if (!temTempo()) break; soma(await mandarUma(a, numero, mVenc)); }
  for (const a of lembrar) { if (!temTempo()) break; soma(await lembrarUma(a, numero, mLemb).catch((e) => { console.warn('[pix-agendado] lembrete:', e?.message); return 'lembrete-erro'; })); }
  return conta;
}
