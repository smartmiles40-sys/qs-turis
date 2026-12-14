// api/_kanbanSync.js
// -----------------------------------------------------------------------------
// KANBAN — SINCRONIZAÇÃO Bitrix → QS (cron a cada 2 min, ~45 s por rodada).
//
// O que cada rodada faz, nesta ordem, até acabar o tempo:
//   1. ESTRUTURA (1x por hora): funis (crm.dealcategory.list + default.get) e
//      colunas (crm.status.list DEAL_STAGE / DEAL_STAGE_<n>, que traz cor e
//      semântica) → kb_funis / kb_etapas. Funil novo entra com setores '{}'
//      (ninguém vê até o admin escolher); setores/ordem existentes NUNCA mudam.
//   2. IMPORTAÇÃO INICIAL, retomável (estado em kb_sync_estado 'importacao'):
//        abertos → fechados → histórico de colunas → comentários dos abertos → pronta
//      Negócios vêm por batch "encadeado" (até 2.500 por chamada; ver
//      _kanbanMapa.js). Histórico é UMA passada global por ID (≈211 mil linhas
//      em ≈85 chamadas) — mais barato que pedir negócio a negócio.
//   3. INCREMENTAL (depois da importação): negócios com DATE_MODIFY >= último
//      ponto − 2 min, comentários desses negócios, histórico novo (> último ID).
//
//   4. FAXINA (1x por hora, 14/12/2026): cartão aberto cujo negócio foi APAGADO
//      no Bitrix sai do QS (apagar no Bitrix não muda DATE_MODIFY de ninguém, então
//      o incremental nunca via). Antes disso o QS mostrava 56 e o Bitrix 52.
// Comentário novo num negócio que não mudou DATE_MODIFY só chega quando alguém
// abre o cartão (acao 'puxar-historico') — limitação do crm.timeline.comment.list,
// que só filtra um negócio por vez.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { bx, usuariosDoBitrix } from './_bitrixLead.js';
import {
  cartaoDoNegocio, comandosEncadeados, entidadeDasEtapas, etapaDoStatus, eventoDoComentario,
  eventosDoHistorico, funilDaCategoria, funilIdDe, paginasEmOrdem, qs,
} from './_kanbanMapa.js';

const UMA_HORA = 60 * 60_000;
const PAGINAS_POR_BATCH = 50;          // 50 comandos × 50 itens = 2.500 por chamada
const FOLGA_MS = 12_000;               // não começa um passo pesado com menos que isso
const SELECT_NEGOCIO = ['*', 'UF_*'];

// ── utilidades de banco ─────────────────────────────────────────────────────
export async function lerEstado(chave) {
  const r = await rest(`kb_sync_estado?select=valor&chave=eq.${encodeURIComponent(chave)}&limit=1`);
  return r?.[0]?.valor || null;
}
export async function gravarEstado(chave, valor) {
  await rest('kb_sync_estado?on_conflict=chave', {
    method: 'POST',
    body: [{ chave, valor, atualizado_em: new Date().toISOString() }],
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}

/** Trava simples pra duas rodadas não andarem juntas (cron + botão "sincronizar"). */
export async function pegarTrava(quem, validadeMs = 70_000) {
  await rest('kb_sync_estado?on_conflict=chave', {
    method: 'POST',
    body: [{ chave: 'trava', valor: {}, atualizado_em: '1970-01-01T00:00:00Z' }],
    prefer: 'resolution=ignore-duplicates,return=minimal',
  });
  const limite = new Date(Date.now() - validadeMs).toISOString();
  const r = await rest(`kb_sync_estado?chave=eq.trava&atualizado_em=lt.${encodeURIComponent(limite)}`, {
    method: 'PATCH',
    body: { atualizado_em: new Date().toISOString(), valor: { por: quem } },
    prefer: 'return=representation',
  });
  return Array.isArray(r) && r.length === 1;
}
export async function soltarTrava() {
  await rest('kb_sync_estado?chave=eq.trava', {
    method: 'PATCH', body: { atualizado_em: '1970-01-01T00:00:00Z' }, prefer: 'return=minimal',
  }).catch(() => {});
}

function emLotes(lista, n) {
  const out = [];
  for (let i = 0; i < lista.length; i += n) out.push(lista.slice(i, i + n));
  return out;
}

/** batch do Bitrix: { result, result_error, result_next }. */
export async function bxBatch(cmd, timeoutMs = 25_000, { avisar = true } = {}) {
  let r;
  try {
    r = await bx('batch', { halt: 0, cmd }, timeoutMs);
  } catch (e) {
    // Falha de rede (conexão caiu no meio de uma resposta grande): tenta 1x de novo.
    // Erro do próprio Bitrix (e.bitrix) não adianta repetir.
    if (e?.bitrix) throw e;
    await new Promise((ok) => setTimeout(ok, 1_000));
    r = await bx('batch', { halt: 0, cmd }, timeoutMs);
  }
  const erros = r?.result_error && !Array.isArray(r.result_error) ? r.result_error : {};
  // Batch encadeado sempre termina com comandos inválidos depois da última página
  // (é esperado) — por isso quem lê encadeado passa avisar:false.
  if (avisar && Object.keys(erros).length) console.warn('[kanban] batch com erro:', JSON.stringify(erros).slice(0, 300));
  return { result: r?.result || {}, erros, next: r?.result_next || {} };
}

// ── contexto (carregado 1x por rodada) ──────────────────────────────────────
/**
 * usuarios: id Bitrix → uuid qs_users; nomes: id Bitrix → nome (pra autor de
 * comentário); fontes: SOURCE_ID → nome; etapas: Set de STATUS_ID conhecidos.
 * O casamento de pessoas é por e-mail (user.get, e na falta dele o mapa
 * qs_settings.bitrix_usuarios — o webhook atual não tem escopo "user").
 */
export async function carregarContexto() {
  const usuarios = new Map();
  const nomes = new Map();
  try {
    const porEmail = await usuariosDoBitrix();
    const qsUsers = await rest('qs_users?select=id,name,email');
    const porEmailQs = new Map((qsUsers || []).map((u) => [String(u.email || '').toLowerCase().trim(), u]));
    // Mapa próprio do Kanban (0500): TODOS os usuários do Bitrix com nome e e-mail,
    // lido pela sessão do Bruno (o webhook não tem escopo "user"). Dá nome a quem não
    // tem usuário no QS (gente que saiu, parceiros) e casa por e-mail quem tem.
    // Fica em kb_sync_estado — não mexe no qs_settings.bitrix_usuarios dos outros fluxos.
    const proprio = (await lerEstado('usuarios_bitrix').catch(() => null))?.mapa || {};
    for (const [bxId, p] of Object.entries(proprio)) {
      if (p?.nome) nomes.set(String(bxId), p.nome);
      const u = p?.email ? porEmailQs.get(String(p.email).toLowerCase().trim()) : null;
      if (u) usuarios.set(String(bxId), u.id);
    }
    for (const [email, bxId] of porEmail) {
      const u = porEmailQs.get(email);
      if (u) { usuarios.set(String(bxId), u.id); if (!nomes.has(String(bxId))) nomes.set(String(bxId), u.name); }
    }
  } catch (e) {
    console.warn('[kanban] mapa de usuários:', e?.message);
  }
  const fontesEstado = (await lerEstado('fontes').catch(() => null)) || {};
  const fontes = new Map(Object.entries(fontesEstado.mapa || {}));
  const etapas = await carregarEtapas();
  return { usuarios, nomes, fontes, etapas, estruturaRefeita: false };
}
async function carregarEtapas() {
  const r = await rest('kb_etapas?select=id');
  return new Set((r || []).map((e) => e.id));
}

// ── 1. Estrutura ────────────────────────────────────────────────────────────
export async function sincronizarEstrutura({ forcar = false } = {}) {
  const est = await lerEstado('estrutura');
  if (!forcar && est?.em && Date.now() - new Date(est.em).getTime() < UMA_HORA) return { pulado: true };

  const cats = (await bx('crm.dealcategory.list', { order: { SORT: 'ASC' } })) || [];
  let padrao = null;
  try { padrao = await bx('crm.dealcategory.default.get', {}); } catch { /* sem nome: mantém o do QS */ }
  const categorias = [{ ID: 0, NAME: padrao?.NAME || null }, ...cats];

  const cmd = { fontes: `crm.status.list?${qs({ filter: { ENTITY_ID: 'SOURCE' } })}` };
  for (const c of categorias) cmd[`e${c.ID}`] = `crm.status.list?${qs({ filter: { ENTITY_ID: entidadeDasEtapas(c.ID) }, order: { SORT: 'ASC' } })}`;
  const { result } = await bxBatch(cmd);

  const agora = new Date().toISOString();
  const existentes = await rest('kb_funis?select=id,bitrix_category_id,nome');
  const porId = new Map((existentes || []).map((f) => [f.id, f]));
  const novos = [];
  const atualizar = [];
  categorias.forEach((c, i) => {
    const f = funilDaCategoria(c);
    const atual = porId.get(f.id);
    if (!c.NAME) f.nome = atual?.nome || 'Comercial 1';
    if (atual) atualizar.push({ ...f, sincronizado_em: agora });
    else novos.push({ ...f, setores: [], ordem: 100 + i, sincronizado_em: agora });
  });
  if (novos.length) await rest('kb_funis', { method: 'POST', body: novos, prefer: 'return=minimal' });
  if (atualizar.length) {
    await rest('kb_funis?on_conflict=id', { method: 'POST', body: atualizar, prefer: 'resolution=merge-duplicates,return=minimal' });
  }
  // Funil que sumiu do Bitrix: fica inativo (os cartões antigos continuam lá).
  const vivos = new Set(categorias.map((c) => funilIdDe(c.ID)));
  for (const f of existentes || []) {
    if (!vivos.has(f.id)) await rest(`kb_funis?id=eq.${encodeURIComponent(f.id)}`, { method: 'PATCH', body: { ativo: false }, prefer: 'return=minimal' });
  }

  const etapas = [];
  for (const c of categorias) {
    for (const st of result[`e${c.ID}`] || []) etapas.push(etapaDoStatus(st, c.ID));
  }
  if (etapas.length) {
    await rest('kb_etapas?on_conflict=id', { method: 'POST', body: etapas, prefer: 'resolution=merge-duplicates,return=minimal' });
    const ids = new Set(etapas.map((e) => e.id));
    const antigas = await rest('kb_etapas?select=id&ativo=eq.true');
    for (const e of antigas || []) {
      if (!ids.has(e.id)) await rest(`kb_etapas?id=eq.${encodeURIComponent(e.id)}`, { method: 'PATCH', body: { ativo: false }, prefer: 'return=minimal' });
    }
  }
  const mapaFontes = {};
  for (const s of result.fontes || []) mapaFontes[String(s.STATUS_ID)] = String(s.NAME || s.STATUS_ID);
  await gravarEstado('fontes', { mapa: mapaFontes });
  await gravarEstado('estrutura', { em: agora, funis: categorias.length, etapas: etapas.length });
  return { funis: categorias.length, etapas: etapas.length, novos: novos.length };
}

// ── 2. Negócios → kb_cartoes ────────────────────────────────────────────────
async function contatosDe(deals) {
  const ids = [...new Set(deals.map((d) => d.CONTACT_ID).filter(Boolean).map(String))];
  const mapa = new Map();
  for (const grupo of emLotes(emLotes(ids, 50), 50)) {
    const cmd = {};
    grupo.forEach((lote, i) => {
      cmd[`k${i}`] = `crm.contact.list?${qs({ filter: { ID: lote }, select: ['ID', 'NAME', 'SECOND_NAME', 'LAST_NAME', 'PHONE', 'EMAIL'] })}`;
    });
    const { result } = await bxBatch(cmd);
    for (const lista of Object.values(result)) for (const c of lista || []) mapa.set(String(c.ID), c);
  }
  return mapa;
}

async function leadsDe(dealIds) {
  const mapa = new Map();
  for (const lote of emLotes(dealIds.map(String), 300)) {
    const r = await rest(`qs_leads?select=id,bitrix_id&bitrix_id=in.(${lote.map((x) => `"${x}"`).join(',')})`);
    for (const l of r || []) mapa.set(String(l.bitrix_id), l.id);
  }
  return mapa;
}

/** Grava (upsert por bitrix_deal_id) uma leva de negócios. Devolve contagens. */
export async function gravarNegocios(deals, ctx) {
  if (!deals.length) return { gravados: 0, sem_coluna: 0 };
  // Coluna que o QS ainda não conhece (criaram agora no Bitrix) → refaz a estrutura 1x.
  if (!ctx.estruturaRefeita && deals.some((d) => !ctx.etapas.has(String(d.STAGE_ID)))) {
    await sincronizarEstrutura({ forcar: true });
    ctx.etapas = await carregarEtapas();
    ctx.estruturaRefeita = true;
  }
  const validos = deals.filter((d) => ctx.etapas.has(String(d.STAGE_ID)));
  const [contatos, leads] = await Promise.all([contatosDe(validos), leadsDe(validos.map((d) => d.ID))]);
  const agora = new Date().toISOString();
  const linhas = validos.map((d) => cartaoDoNegocio(d, { contatos, leads, fontes: ctx.fontes, usuarios: ctx.usuarios, agora }));
  for (const lote of emLotes(linhas, 250)) {
    await rest('kb_cartoes?on_conflict=bitrix_deal_id', {
      method: 'POST', body: lote, prefer: 'resolution=merge-duplicates,return=minimal', timeoutMs: 25_000,
    });
  }
  return { gravados: linhas.length, sem_coluna: deals.length - validos.length };
}

/** Lê negócios em batch encadeado a partir de `cursor` (ID) com o filtro dado. */
async function lerNegocios(filtro, cursor) {
  const cmd = comandosEncadeados('crm.deal.list', qs({ filter: filtro, select: SELECT_NEGOCIO }), cursor, PAGINAS_POR_BATCH);
  const { result } = await bxBatch(cmd, 30_000, { avisar: false });
  return paginasEmOrdem(result, PAGINAS_POR_BATCH, { aPartirDoId: cursor });
}

// ── 3. Eventos (histórico + comentários) → kb_eventos ───────────────────────
async function cartoesPorNegocio(dealIds) {
  const mapa = new Map();
  for (const lote of emLotes([...new Set(dealIds.map(Number))], 300)) {
    const r = await rest(`kb_cartoes?select=id,bitrix_deal_id&bitrix_deal_id=in.(${lote.join(',')})`);
    for (const c of r || []) mapa.set(Number(c.bitrix_deal_id), c.id);
  }
  return mapa;
}

/** Grava eventos do Bitrix (dedupe por bitrix_ref). Devolve quantos e quais negócios não tinham cartão. */
export async function gravarEventos(eventos, mapa = null) {
  if (!eventos.length) return { gravados: 0, sem_cartao: [] };
  const cartoes = mapa || await cartoesPorNegocio(eventos.map((e) => e._deal));
  const linhas = [];
  const semCartao = new Set();
  for (const e of eventos) {
    const cartao = cartoes.get(Number(e._deal));
    if (!cartao) { semCartao.add(Number(e._deal)); continue; }
    const { _deal, ...resto } = e;
    linhas.push({ ...resto, cartao_id: cartao });
  }
  for (const lote of emLotes(linhas, 500)) {
    await rest('kb_eventos?on_conflict=bitrix_ref', {
      method: 'POST', body: lote, prefer: 'resolution=ignore-duplicates,return=minimal', timeoutMs: 25_000,
    });
  }
  return { gravados: linhas.length, sem_cartao: [...semCartao] };
}

/**
 * Uma leva do histórico global (crm.stagehistory.list, por ID). Devolve o novo
 * cursor. Item cujo negócio ainda não tem cartão e é RECENTE (<10 min) segura o
 * cursor (o negócio pode estar entrando agora); antigo sem cartão = negócio
 * apagado → segue em frente.
 */
export async function lerHistorico(cursor) {
  const cmd = comandosEncadeados('crm.stagehistory.list', qs({ entityTypeId: 2 }), cursor, PAGINAS_POR_BATCH, { lista: 'items' });
  const { result } = await bxBatch(cmd, 25_000, { avisar: false });
  const pag = paginasEmOrdem(result, PAGINAS_POR_BATCH, { lista: 'items', aPartirDoId: cursor });
  const eventos = eventosDoHistorico(pag.itens);
  const r = await gravarEventos(eventos);
  let novoCursor = pag.ultimoId;
  if (r.sem_cartao.length) {
    const faltam = new Set(r.sem_cartao);
    const recente = Date.now() - 10 * 60_000;
    const travado = pag.itens.find((it) => faltam.has(Number(it.OWNER_ID)) && new Date(it.CREATED_TIME).getTime() > recente);
    if (travado) novoCursor = Math.max(Number(cursor) || 0, Number(travado.ID) - 1);
  }
  return { cursor: novoCursor, fim: pag.fim, lidos: pag.itens.length, gravados: r.gravados };
}

/** Comentários de vários negócios (1 comando por negócio; páginas extras uma a uma). */
export async function puxarComentarios(dealIds, ctx, prazo = Infinity) {
  let gravados = 0;
  for (const lote of emLotes(dealIds.map(Number), 50)) {
    if (Date.now() > prazo) break;
    const cmd = {};
    for (const id of lote) cmd[`d${id}`] = `crm.timeline.comment.list?${qs({ filter: { ENTITY_TYPE: 'deal', ENTITY_ID: id }, order: { ID: 'ASC' } })}`;
    const { result, next } = await bxBatch(cmd);
    const comentarios = [];
    for (const lista of Object.values(result)) comentarios.push(...(lista || []));
    // Negócio com mais de 50 comentários: busca o resto (raro).
    for (const [chave, start] of Object.entries(next || {})) {
      let s = Number(start);
      const id = Number(chave.slice(1));
      while (s && Date.now() < prazo) {
        const mais = await bx('crm.timeline.comment.list', { filter: { ENTITY_TYPE: 'deal', ENTITY_ID: id }, order: { ID: 'ASC' }, start: s }, 15_000);
        comentarios.push(...(mais || []));
        s = Array.isArray(mais) && mais.length === 50 ? s + 50 : 0;
      }
    }
    const eventos = comentarios.map((c) => eventoDoComentario(c, ctx.nomes?.get(String(c.AUTHOR_ID))));
    gravados += (await gravarEventos(eventos)).gravados;
  }
  return gravados;
}

// ── A rodada ────────────────────────────────────────────────────────────────
const FASES = ['abertos', 'fechados', 'historico', 'comentarios', 'pronta'];

function estadoInicial() {
  const agora = new Date().toISOString();
  return {
    fase: 'abertos',
    cursores: { abertos: 0, fechados: 0, comentarios: 0 },
    contagem: { abertos: 0, fechados: 0, historico: 0, comentarios: 0, sem_coluna: 0 },
    iniciada_em: agora,
    terminada_em: null,
  };
}

/**
 * Roda o que couber em `prazoMs`. Retomável: tudo que andou fica salvo em
 * kb_sync_estado a cada passo (se a função morrer no meio, a próxima continua).
 */
export async function rodarSync({ prazoMs = 45_000, forcarEstrutura = false, funilId = null, quem = 'cron' } = {}) {
  const inicio = Date.now();
  const prazo = inicio + prazoMs;
  const temTempo = () => Date.now() + FOLGA_MS < prazo;
  if (!(await pegarTrava(quem))) return { ok: true, pulado: 'Outra sincronização está rodando agora.' };
  const resumo = { ok: true };
  try {
    resumo.estrutura = await sincronizarEstrutura({ forcar: forcarEstrutura });
    const ctx = await carregarContexto();
    const imp = (await lerEstado('importacao')) || estadoInicial();
    const hist = (await lerEstado('historico')) || { ultimo_id: 0 };

    // Botão "sincronizar" de um funil: relê os abertos daquele funil agora.
    if (funilId && temTempo()) {
      const cat = Number(String(funilId).replace(/^bx-/, ''));
      if (Number.isInteger(cat)) {
        let cursor = 0; let n = 0;
        while (temTempo()) {
          const pag = await lerNegocios({ CATEGORY_ID: cat, CLOSED: 'N' }, cursor);
          n += (await gravarNegocios(pag.itens, ctx)).gravados;
          cursor = pag.ultimoId;
          if (pag.fim) break;
        }
        resumo.funil = { funil: funilId, relidos: n };
      }
    }

    // Importação inicial. Erro num passo não perde o que já andou: o estado
    // fica salvo e a próxima rodada tenta de novo do mesmo ponto.
    try {
    while (imp.fase !== 'pronta' && temTempo()) {
      if (imp.fase === 'abertos' || imp.fase === 'fechados') {
        const pag = await lerNegocios({ CLOSED: imp.fase === 'abertos' ? 'N' : 'Y' }, imp.cursores[imp.fase]);
        const g = await gravarNegocios(pag.itens, ctx);
        imp.cursores[imp.fase] = pag.ultimoId;
        imp.contagem[imp.fase] += g.gravados;
        imp.contagem.sem_coluna += g.sem_coluna;
        if (pag.fim) imp.fase = FASES[FASES.indexOf(imp.fase) + 1];
      } else if (imp.fase === 'historico') {
        const r = await lerHistorico(hist.ultimo_id);
        hist.ultimo_id = r.cursor;
        imp.contagem.historico += r.gravados;
        await gravarEstado('historico', hist);
        if (r.fim) imp.fase = 'comentarios';
      } else if (imp.fase === 'comentarios') {
        const abertos = await rest(`kb_cartoes?select=bitrix_deal_id&fechado=eq.false&bitrix_deal_id=gt.${Number(imp.cursores.comentarios) || 0}&order=bitrix_deal_id.asc&limit=200`);
        const ids = (abertos || []).map((c) => Number(c.bitrix_deal_id));
        if (!ids.length) {
          imp.fase = 'pronta';
          imp.terminada_em = new Date().toISOString();
        } else {
          imp.contagem.comentarios += await puxarComentarios(ids, ctx);
          imp.cursores.comentarios = ids[ids.length - 1];
        }
      }
      await gravarEstado('importacao', imp);
    }
    } catch (e) {
      imp.ultimo_erro = { em: new Date().toISOString(), fase: imp.fase, msg: String(e?.message || e).slice(0, 300) };
      await gravarEstado('importacao', imp).catch(() => {});
      throw e;
    }
    resumo.importacao = { fase: imp.fase, contagem: imp.contagem };

    // Incremental (só depois da importação).
    if (imp.fase === 'pronta') {
      const inc = (await lerEstado('incremental')) || { desde: imp.iniciada_em, cursor: 0, alvo: null };
      const desde = new Date(new Date(inc.desde).getTime() - 2 * 60_000).toISOString();
      if (!inc.alvo) inc.alvo = new Date().toISOString();
      const mexidos = [];
      let fimNegocios = false;
      while (temTempo()) {
        const pag = await lerNegocios({ '>=DATE_MODIFY': desde }, inc.cursor || 0);
        await gravarNegocios(pag.itens, ctx);
        mexidos.push(...pag.itens.map((d) => Number(d.ID)));
        inc.cursor = pag.ultimoId;
        if (pag.fim) { fimNegocios = true; break; }
      }
      if (fimNegocios) { inc.desde = inc.alvo; inc.alvo = null; inc.cursor = 0; }
      await gravarEstado('incremental', { ...inc, ultimo_em: new Date().toISOString(), mexidos: mexidos.length });
      // Comentários dos negócios mexidos (no máximo 150 por rodada).
      let comentarios = 0;
      if (mexidos.length && temTempo()) comentarios = await puxarComentarios(mexidos.slice(0, 150), ctx, prazo - FOLGA_MS);
      // Histórico novo.
      let historico = 0;
      while (temTempo()) {
        const r = await lerHistorico(hist.ultimo_id);
        hist.ultimo_id = r.cursor;
        historico += r.gravados;
        await gravarEstado('historico', hist);
        if (r.fim) break;
      }
      resumo.incremental = { negocios: mexidos.length, comentarios, historico };

      // Faxina dos apagados (1x por hora; com o botão "sincronizar", na hora).
      const fax = (await lerEstado('faxina')) || { em: null };
      const venceu = !fax.em || Date.now() - new Date(fax.em).getTime() > UMA_HORA;
      if ((venceu || forcarEstrutura) && temTempo()) {
        const r = await faxinaApagados(temTempo);
        if (r.completa) await gravarEstado('faxina', { em: new Date().toISOString(), ...r });
        resumo.faxina = r;
      }
    }
  } catch (e) {
    // A rodada para aqui; o que andou já está salvo. A próxima (2 min) continua.
    console.warn('[kanban] rodada interrompida:', e?.message);
    resumo.ok = false;
    resumo.erro = `A sincronização parou no meio: ${String(e?.message || e).slice(0, 200)}. A próxima rodada continua de onde parou.`;
  } finally {
    await soltarTrava();
  }
  resumo.ms = Date.now() - inicio;
  return resumo;
}

// ── 4. Faxina: negócios apagados no Bitrix ─────────────────────────────────
/**
 * Confere os cartões ABERTOS do QS contra o Bitrix, 2.500 ids por chamada
 * (50 comandos × 50 ids). Só apaga o que o Bitrix respondeu que não existe:
 * comando que deu erro não conta como "apagado".
 */
async function faxinaApagados(temTempo) {
  const ids = [];
  for (let desde = 0; ; ) {
    const r = await rest(`kb_cartoes?select=bitrix_deal_id&fechado=eq.false&bitrix_deal_id=gt.${desde}&order=bitrix_deal_id.asc&limit=1000`);
    const lote = (r || []).map((c) => Number(c.bitrix_deal_id)).filter(Number.isFinite);
    ids.push(...lote);
    if (lote.length < 1000) break;
    desde = lote[lote.length - 1];
  }
  const sumidos = [];
  let conferidos = 0;
  for (const bloco of emLotes(ids, 50 * 50)) {
    if (!temTempo()) return { completa: false, conferidos, apagados: 0 };
    const pedacos = emLotes(bloco, 50);
    const cmd = {};
    pedacos.forEach((p, i) => { cmd[`c${i}`] = `crm.deal.list?${p.map((id) => `filter[ID][]=${id}`).join('&')}&select[]=ID`; });
    const { result } = await bxBatch(cmd, 30_000);
    pedacos.forEach((p, i) => {
      const lista = result[`c${i}`];
      if (!Array.isArray(lista)) return; // erro nesse pedaço: não decide nada
      conferidos += p.length;
      const existe = new Set(lista.map((d) => Number(d.ID)));
      for (const id of p) if (!existe.has(id)) sumidos.push(id);
    });
  }
  // Trava de segurança: se "sumiu" mais de 5% de uma vez, algo está errado (permissão, filtro) — não apaga.
  if (sumidos.length > Math.max(20, ids.length * 0.05)) {
    console.warn('[kanban] faxina: muitos sumidos, não apaguei', sumidos.length);
    return { completa: true, conferidos, apagados: 0, suspeito: sumidos.length };
  }
  for (const lote of emLotes(sumidos, 200)) {
    await rest(`kb_cartoes?bitrix_deal_id=in.(${lote.join(',')})&fechado=eq.false`, { method: 'DELETE', prefer: 'return=minimal' });
  }
  return { completa: true, conferidos, apagados: sumidos.length, ids: sumidos.slice(0, 50) };
}

/** Progresso pra tela de status (admin). */
export async function statusSync() {
  const linhas = await rest('kb_sync_estado?select=chave,valor,atualizado_em');
  const por = Object.fromEntries((linhas || []).map((l) => [l.chave, { ...l.valor, atualizado_em: l.atualizado_em }]));
  delete por.trava;
  delete por.fontes;
  return { ok: true, ...por };
}
