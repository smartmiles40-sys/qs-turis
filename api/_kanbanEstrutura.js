// api/_kanbanEstrutura.js
// -----------------------------------------------------------------------------
// KANBAN — mexer na ESTRUTURA dos funis pelo QS (07/12/2026, migration 0503).
// Pedido do Bruno: "o Operacional poder criar expedições e novos pipelines de
// expedição". Ações (POST /api/kanban):
//   criar-funil   { nome, grupo:'expedicoes', colunas?: string[] }
//   criar-etapa   { funil_id, nome, cor?, depois_de?: etapa_id }
//   editar-etapa  { etapa_id, nome?, cor?, ordem?: 'esquerda'|'direita' }
//   apagar-etapa  { etapa_id }
//
// Mesma regra de ouro do resto do Kanban: o Bitrix é o banco até a troca.
//   1. confere a permissão (kb_pode_estruturar / kb_pode_criar_funil — aqui em JS);
//   2. escreve no Bitrix;
//   3. RELÊ do Bitrix e confere que mudou de verdade (lição antiga: o Bitrix às
//      vezes responde "true" e não faz nada);
//   4. só então grava no QS (kb_funis / kb_etapas) — com o que o Bitrix tem.
// Bitrix recusou → nada muda no QS e volta { ok:false, erro } legível.
//
// Colunas de ganho/perdido (semântica S/F do Bitrix) ficam SEMPRE no fim: dá pra
// renomear/recolorir, mas não mover, apagar nem mudar a semântica.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { bx } from './_bitrixLead.js';
import { entidadeDasEtapas, etapaDoStatus, funilIdDe, podeCriarFunil, podeEstruturar, semanticaDe } from './_kanbanMapa.js';
import { sincronizarEstrutura } from './_kanbanSync.js';
import { carregarFunil } from './_kanbanAcoes.js';

const ok = (extra = {}) => ({ status: 200, body: { ok: true, ...extra } });
const falha = (status, erro) => ({ status, body: { ok: false, erro } });

/** Erro do Bitrix → frase pra pessoa (versão "estrutura"). */
export function erroDeEstrutura(e) {
  const m = String(e?.message || e || '').trim();
  if (e?.name === 'AbortError' || /abort/i.test(m)) return 'O Bitrix demorou demais pra responder. Tente de novo em instantes.';
  if (/insufficient_scope|privileges|access denied|ACCESS_DENIED/i.test(m)) {
    return 'O acesso do QS ao Bitrix não tem permissão pra mexer em funis/colunas. Peça ao admin pra liberar o CRM completo no webhook do Bitrix.';
  }
  return m ? `O Bitrix recusou: ${m}` : 'O Bitrix recusou a alteração.';
}

const COR_RE = /^#[0-9a-f]{6}$/i;
// Cores das colunas novas quando ninguém escolhe (as mesmas do Bitrix).
const PALETA = ['#39a8ef', '#2fc6f6', '#55d0e0', '#47e4c2', '#ffa900', '#c5a3ff', '#ff8b8b', '#a5de00', '#e89b06', '#1eae43'];

// ── utilidades puras (testadas em tests/kanban/estrutura.test.ts) ───────────
const sortDe = (st) => Number(st.SORT) || 0;
const semDe = (st) => semanticaDe(st.SEMANTICS ?? st.EXTRA?.SEMANTICS);

/** Lista do crm.status.list → { abertas, finais } (cada uma por SORT). */
export function separarStatus(lista) {
  const ord = [...(lista || [])].sort((a, b) => sortDe(a) - sortDe(b) || Number(a.ID) - Number(b.ID));
  return { abertas: ord.filter((s) => semDe(s) === 'aberta'), finais: ord.filter((s) => semDe(s) !== 'aberta') };
}

/**
 * Onde entra uma coluna nova. `indice` = posição entre as abertas (0 = primeira).
 * Devolve { sort, renumerar: [{ID, SORT}] }: com espaço entre as vizinhas, a
 * nova fica no meio e ninguém muda; sem espaço, TODAS são renumeradas de 10 em
 * 10 (abertas na ordem nova, depois as finais na ordem delas).
 */
export function planejarSortNovo(abertas, finais, indice) {
  const anterior = indice > 0 ? sortDe(abertas[indice - 1]) : 0;
  const prox = indice < abertas.length ? abertas[indice] : finais[0];
  const proximo = prox ? sortDe(prox) : anterior + 20;
  if (proximo - anterior >= 2) return { sort: anterior + Math.floor((proximo - anterior) / 2), renumerar: [] };
  const ordem = [...abertas.slice(0, indice), null, ...abertas.slice(indice), ...finais];
  let sort = 0;
  const renumerar = [];
  ordem.forEach((st, i) => {
    const alvo = (i + 1) * 10;
    if (st === null) sort = alvo;
    else if (sortDe(st) !== alvo) renumerar.push({ ID: st.ID, SORT: alvo });
  });
  return { sort, renumerar };
}

/** Renumera tudo de 10 em 10 na ordem dada (abertas, depois finais). Só o que muda. */
export function renumerarTudo(abertas, finais) {
  return [...abertas, ...finais]
    .map((st, i) => ({ ID: st.ID, SORT: (i + 1) * 10, antes: sortDe(st) }))
    .filter((x) => x.SORT !== x.antes)
    .map(({ ID, SORT }) => ({ ID, SORT }));
}

/** STATUS_ID novo no formato do Bitrix: "C29:UC_A1B2C3" (máx. 20 caracteres). */
export function novoStatusId(categoria, existentes, sorteio = Math.random) {
  const pre = Number(categoria) ? `C${Number(categoria)}:` : '';
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  for (let t = 0; t < 50; t++) {
    let s = '';
    for (let i = 0; i < 6; i++) s += letras[Math.floor(sorteio() * letras.length) % letras.length];
    const id = `${pre}UC_${s}`;
    if (!existentes.has(id)) return id;
  }
  throw new Error('não consegui gerar um código de coluna livre');
}

/** Texto do nome: sem espaços sobrando, 1–60 caracteres. */
function nomeLimpo(v, max = 60) {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return t && t.length <= max ? t : null;
}

// ── Bitrix ──────────────────────────────────────────────────────────────────
async function statusDoFunil(categoria) {
  const r = await bx('crm.status.list', { filter: { ENTITY_ID: entidadeDasEtapas(categoria) }, order: { SORT: 'ASC' } }, 10_000);
  return Array.isArray(r) ? r : [];
}

async function atualizarSorts(lista) {
  for (const x of lista) await bx('crm.status.update', { id: Number(x.ID), fields: { SORT: x.SORT } }, 8_000);
}

// ── QS ──────────────────────────────────────────────────────────────────────
/** Grava em kb_etapas o que o Bitrix tem agora; coluna que sumiu fica inativa. */
async function regravarEtapas(funil, lista) {
  const linhas = lista.map((st) => etapaDoStatus(st, funil.bitrix_category_id)).map((e) => ({ ...e, funil_id: funil.id }));
  if (linhas.length) await rest('kb_etapas?on_conflict=id', { method: 'POST', body: linhas, prefer: 'resolution=merge-duplicates,return=minimal' });
  const ids = new Set(linhas.map((e) => e.id));
  const antes = await rest(`kb_etapas?select=id&funil_id=eq.${encodeURIComponent(funil.id)}&ativo=eq.true`);
  for (const e of antes || []) {
    if (!ids.has(e.id)) await rest(`kb_etapas?id=eq.${encodeURIComponent(e.id)}`, { method: 'PATCH', body: { ativo: false }, prefer: 'return=minimal' });
  }
  return linhas.length;
}

async function carregarEtapa(id) {
  return (await rest(`kb_etapas?select=*&id=eq.${encodeURIComponent(id)}&limit=1`))?.[0] || null;
}

/** Funil + permissão de estruturar. Devolve { funil } ou { erro }. */
async function funilParaEstruturar(u, funilId) {
  const funil = await carregarFunil(String(funilId || ''));
  if (!funil || funil.ativo === false) return { erro: falha(404, 'Funil não encontrado.') };
  if (funil.descontinuado) return { erro: falha(400, 'Esse funil foi descontinuado no QS.') };
  if (!podeEstruturar(u, funil)) return { erro: falha(403, 'Seu setor não pode mudar as colunas deste funil.') };
  return { funil };
}

const quem = (u) => `${u.name || '?'} (${u.id})`;

// ── criar-funil ─────────────────────────────────────────────────────────────
export async function criarFunil(u, body) {
  const nome = nomeLimpo(body.nome, 100);
  if (!nome) return falha(400, 'Dê um nome ao funil (até 100 letras).');
  const grupo = String(body.grupo || 'expedicoes').trim();
  if (!/^[a-z0-9_]{2,40}$/.test(grupo)) return falha(400, 'Grupo inválido.');
  let colunas = Array.isArray(body.colunas) ? body.colunas.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean) : [];
  if (colunas.some((c) => c.length > 60)) return falha(400, 'Cada coluna pode ter até 60 letras.');
  if (colunas.length > 40) return falha(400, 'No máximo 40 colunas de uma vez.');
  if (!colunas.length) colunas = ['Expedições'];

  const doGrupo = (await rest(`kb_funis?select=*&grupo=eq.${encodeURIComponent(grupo)}`)) || [];
  if (!podeCriarFunil(u, doGrupo)) return falha(403, 'Seu setor não pode criar funis deste tipo.');
  const vivos = doGrupo.filter((f) => f.ativo !== false && !f.descontinuado).sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));
  const modelo = vivos[vivos.length - 1] || null;

  // 1. Categoria no Bitrix.
  let catId;
  try {
    const r = await bx('crm.category.add', { entityTypeId: 2, fields: { name: nome, sort: 500 } }, 10_000);
    catId = Number(r?.category?.id ?? r?.id ?? r);
    if (!Number.isInteger(catId) || catId <= 0) throw new Error('o Bitrix não devolveu o número do funil');
  } catch (e) {
    return falha(422, erroDeEstrutura(e));
  }

  // 2. Colunas: renomeia as padrão do Bitrix, cria/apaga o que faltar/sobrar.
  //    Qualquer falha daqui pra frente: tenta apagar o funil recém-criado no Bitrix.
  let final;
  try {
    const cat = await bx('crm.category.get', { entityTypeId: 2, id: catId }, 8_000);
    if (cat?.category && String(cat.category.name ?? '') !== nome) throw new Error('o funil foi criado com outro nome');
    const lista = await statusDoFunil(catId);
    const { abertas, finais } = separarStatus(lista);
    const ganho = finais.find((s) => semDe(s) === 'ganho');
    const perdidos = finais.filter((s) => semDe(s) === 'perdido');
    if (!ganho || !perdidos.length) throw new Error('o funil novo veio sem coluna de ganho/perdido');

    // Renomeia ganho/perdido e apaga perdidos extras ("Analisar falha").
    if (ganho.NAME !== 'Negócio ganho') await bx('crm.status.update', { id: Number(ganho.ID), fields: { NAME: 'Negócio ganho' } }, 8_000);
    if (perdidos[0].NAME !== 'Negócio perdido') await bx('crm.status.update', { id: Number(perdidos[0].ID), fields: { NAME: 'Negócio perdido' } }, 8_000);
    for (const p of perdidos.slice(1)) if (p.SYSTEM !== 'Y') await bx('crm.status.delete', { id: Number(p.ID) }, 8_000);

    // Abertas: as primeiras viram as colunas pedidas; as que sobram são apagadas.
    const mantidas = [];
    for (let i = 0; i < abertas.length; i++) {
      const st = abertas[i];
      if (i < colunas.length) {
        if (st.NAME !== colunas[i]) await bx('crm.status.update', { id: Number(st.ID), fields: { NAME: colunas[i] } }, 8_000);
        mantidas.push(st);
      } else if (st.SYSTEM !== 'Y') {
        await bx('crm.status.delete', { id: Number(st.ID) }, 8_000);
      } else {
        throw new Error(`a coluna "${st.NAME}" do Bitrix não pode ser apagada`);
      }
    }
    // Faltam colunas: cria depois das mantidas e renumera tudo de 10 em 10.
    const existentes = new Set(lista.map((s) => String(s.STATUS_ID)));
    const finaisVivos = [ganho, perdidos[0]].sort((a, b) => sortDe(a) - sortDe(b));
    if (colunas.length > mantidas.length) {
      // Primeiro empurra ganho/perdido pro fim (abre espaço), depois cria.
      await atualizarSorts(finaisVivos.map((st, i) => ({ ID: st.ID, SORT: (colunas.length + i + 1) * 10 })).filter((x, i) => sortDe(finaisVivos[i]) !== x.SORT));
      await atualizarSorts(mantidas.map((st, i) => ({ ID: st.ID, SORT: (i + 1) * 10 })).filter((x, i) => sortDe(mantidas[i]) !== x.SORT));
      for (let i = mantidas.length; i < colunas.length; i++) {
        const statusId = novoStatusId(catId, existentes);
        existentes.add(statusId);
        await bx('crm.status.add', {
          fields: { ENTITY_ID: entidadeDasEtapas(catId), STATUS_ID: statusId, NAME: colunas[i], SORT: (i + 1) * 10, COLOR: PALETA[i % PALETA.length] },
        }, 8_000);
      }
    }

    // 3. Relê e confere: as abertas têm exatamente os nomes pedidos, na ordem.
    final = await statusDoFunil(catId);
    const conf = separarStatus(final);
    const nomes = conf.abertas.map((s) => s.NAME);
    if (nomes.join('\u0001') !== colunas.join('\u0001')) {
      throw new Error(`as colunas não ficaram como pedido (ficou: ${nomes.join(', ') || 'nenhuma'})`);
    }
    if (!conf.finais.some((s) => semDe(s) === 'ganho') || !conf.finais.some((s) => semDe(s) === 'perdido')) {
      throw new Error('o funil ficou sem coluna de ganho/perdido');
    }
  } catch (e) {
    // Desfaz no Bitrix (funil novo, sem negócios). Se nem isso der, avisa.
    let desfeito = false;
    try { await bx('crm.category.delete', { entityTypeId: 2, id: catId }, 8_000); desfeito = true; } catch { /* avisa abaixo */ }
    console.warn('[kanban] criar-funil falhou', catId, e?.message, 'desfeito:', desfeito);
    const msg = erroDeEstrutura(e);
    return falha(422, desfeito ? msg : `${msg} Atenção: o funil ${catId} ficou criado no Bitrix — peça ao admin pra apagar ou ajustar lá.`);
  }

  // 4. QS: funil herda setores/quem estrutura do último funil do grupo e entra logo depois dele.
  const ordem = (modelo?.ordem ?? Math.max(0, ...doGrupo.map((f) => f.ordem ?? 0))) + 1;
  const depois = (await rest(`kb_funis?select=id,ordem&ordem=gt.${ordem - 1}`)) || [];
  for (const f of depois) {
    await rest(`kb_funis?id=eq.${encodeURIComponent(f.id)}`, { method: 'PATCH', body: { ordem: (f.ordem ?? 0) + 1 }, prefer: 'return=minimal' });
  }
  const funil = {
    id: funilIdDe(catId), bitrix_category_id: catId, nome, ativo: true, descontinuado: false, grupo, ordem,
    setores: modelo?.setores || [], estrutura_setores: modelo?.estrutura_setores || [],
    sincronizado_em: new Date().toISOString(),
  };
  // upsert: se o cron chegou antes e criou o funil "sem setor", este vale.
  await rest('kb_funis?on_conflict=id', { method: 'POST', body: [funil], prefer: 'resolution=merge-duplicates,return=minimal' });
  const etapas = await regravarEtapas(funil, final);
  // Sincronização completa da estrutura (melhor esforço: as colunas já estão gravadas).
  try { await sincronizarEstrutura({ forcar: true }); } catch (e) { console.warn('[kanban] criar-funil: sync da estrutura', e?.message); }
  console.info('[kanban] criar-funil', funil.id, JSON.stringify(nome), 'colunas:', colunas.length, 'por', quem(u));
  return ok({ funil_id: funil.id, bitrix_category_id: catId, etapas });
}

// ── criar-etapa ─────────────────────────────────────────────────────────────
export async function criarEtapa(u, body) {
  const nome = nomeLimpo(body.nome);
  if (!nome) return falha(400, 'Dê um nome à coluna (até 60 letras).');
  const cor = body.cor ? String(body.cor) : null;
  if (cor && !COR_RE.test(cor)) return falha(400, 'Cor inválida (use #RRGGBB).');
  const base = await funilParaEstruturar(u, body.funil_id);
  if (base.erro) return base.erro;
  const { funil } = base;
  const cat = funil.bitrix_category_id;

  let lista;
  let novo;
  let renumerou = false;
  try {
    lista = await statusDoFunil(cat);
    const { abertas, finais } = separarStatus(lista);
    let indice = abertas.length;            // padrão: no fim das abertas
    if (body.depois_de) {
      const i = abertas.findIndex((s) => String(s.STATUS_ID) === String(body.depois_de));
      if (i < 0) return falha(400, 'A coluna de referência não é uma coluna aberta deste funil.');
      indice = i + 1;
    }
    const plano = planejarSortNovo(abertas, finais, indice);
    if (plano.renumerar.length) { renumerou = true; await atualizarSorts(plano.renumerar); }
    const statusId = novoStatusId(cat, new Set(lista.map((s) => String(s.STATUS_ID))));
    await bx('crm.status.add', {
      fields: { ENTITY_ID: entidadeDasEtapas(cat), STATUS_ID: statusId, NAME: nome, SORT: plano.sort, COLOR: cor || PALETA[abertas.length % PALETA.length] },
    }, 8_000);
    // Relê: a coluna nova é a que não existia antes (o Bitrix pode mexer no código).
    const antes = new Set(lista.map((s) => String(s.ID)));
    lista = await statusDoFunil(cat);
    novo = lista.find((s) => !antes.has(String(s.ID)));
    if (!novo || novo.NAME !== nome) throw new Error('o Bitrix respondeu ok, mas a coluna nova não apareceu');
    if (semDe(novo) !== 'aberta') throw new Error('a coluna nova ficou como ganho/perdido');
  } catch (e) {
    // Se renumerou e parou no meio, o QS espelha o que ficou no Bitrix.
    if (renumerou) { try { await regravarEtapas(funil, await statusDoFunil(cat)); } catch { /* fica pro cron */ } }
    return falha(422, erroDeEstrutura(e));
  }
  await regravarEtapas(funil, lista);
  console.info('[kanban] criar-etapa', funil.id, novo.STATUS_ID, JSON.stringify(nome), 'por', quem(u));
  return ok({ funil_id: funil.id, etapa_id: String(novo.STATUS_ID) });
}

// ── editar-etapa ────────────────────────────────────────────────────────────
export async function editarEtapa(u, body) {
  const etapa = await carregarEtapa(String(body.etapa_id || ''));
  if (!etapa || etapa.ativo === false) return falha(404, 'Coluna não encontrada.');
  const base = await funilParaEstruturar(u, etapa.funil_id);
  if (base.erro) return base.erro;
  const { funil } = base;
  const nome = body.nome !== undefined ? nomeLimpo(body.nome) : undefined;
  if (body.nome !== undefined && !nome) return falha(400, 'Dê um nome à coluna (até 60 letras).');
  const cor = body.cor !== undefined ? String(body.cor || '') : undefined;
  if (cor !== undefined && !COR_RE.test(cor)) return falha(400, 'Cor inválida (use #RRGGBB).');
  const ordem = body.ordem;
  if (ordem !== undefined && ordem !== 'esquerda' && ordem !== 'direita') return falha(400, 'Ordem inválida.');
  if (nome === undefined && cor === undefined && ordem === undefined) return falha(400, 'Nada pra mudar.');

  const cat = funil.bitrix_category_id;
  let lista;
  try {
    lista = await statusDoFunil(cat);
    const st = lista.find((s) => String(s.STATUS_ID) === etapa.id);
    if (!st) return falha(409, 'Essa coluna não existe mais no Bitrix. Atualize o quadro.');
    const { abertas, finais } = separarStatus(lista);

    let trocas = [];
    if (ordem) {
      if (semDe(st) !== 'aberta') return falha(400, 'Colunas de ganho/perdido ficam sempre no fim e não mudam de lugar.');
      const i = abertas.findIndex((s) => s.ID === st.ID);
      const j = ordem === 'esquerda' ? i - 1 : i + 1;
      if (j < 0) return falha(400, 'Essa já é a primeira coluna.');
      if (j >= abertas.length) return falha(400, 'Essa já é a última coluna antes de ganho/perdido.');
      const vizinha = abertas[j];
      if (sortDe(st) !== sortDe(vizinha)) {
        trocas = [{ ID: st.ID, SORT: sortDe(vizinha) }, { ID: vizinha.ID, SORT: sortDe(st) }];
      } else {
        const nova = [...abertas];
        [nova[i], nova[j]] = [nova[j], nova[i]];
        trocas = renumerarTudo(nova, finais);
      }
    }
    const fields = {};
    if (nome !== undefined && nome !== st.NAME) fields.NAME = nome;
    if (cor !== undefined && cor.toLowerCase() !== String(st.COLOR || '').toLowerCase()) fields.COLOR = cor;
    const minhaTroca = trocas.find((t) => t.ID === st.ID);
    if (minhaTroca) fields.SORT = minhaTroca.SORT;
    // Nunca manda SEMANTICS: a semântica (aberta/ganho/perdido) não muda pelo QS.
    if (Object.keys(fields).length) await bx('crm.status.update', { id: Number(st.ID), fields }, 8_000);
    await atualizarSorts(trocas.filter((t) => t.ID !== st.ID));

    // Relê e confere.
    lista = await statusDoFunil(cat);
    const depois = lista.find((s) => String(s.STATUS_ID) === etapa.id);
    if (!depois) throw new Error('a coluna sumiu do Bitrix');
    if (fields.NAME && depois.NAME !== fields.NAME) throw new Error('o Bitrix respondeu ok, mas o nome não mudou');
    if (fields.COLOR && String(depois.COLOR || '').toLowerCase() !== fields.COLOR.toLowerCase()) throw new Error('o Bitrix respondeu ok, mas a cor não mudou');
    if (semDe(depois) !== semDe(st)) throw new Error('a semântica da coluna mudou no Bitrix');
    if (ordem) {
      const novas = separarStatus(lista).abertas.map((s) => String(s.STATUS_ID));
      const esperado = abertas.map((s) => String(s.STATUS_ID));
      const i = esperado.indexOf(etapa.id);
      const j = ordem === 'esquerda' ? i - 1 : i + 1;
      [esperado[i], esperado[j]] = [esperado[j], esperado[i]];
      if (novas.join() !== esperado.join()) throw new Error('o Bitrix respondeu ok, mas a ordem não mudou');
    }
  } catch (e) {
    try { await regravarEtapas(funil, await statusDoFunil(cat)); } catch { /* fica pro cron */ }
    return falha(422, erroDeEstrutura(e));
  }
  await regravarEtapas(funil, lista);
  console.info('[kanban] editar-etapa', funil.id, etapa.id, JSON.stringify({ nome, cor, ordem }), 'por', quem(u));
  return ok({ funil_id: funil.id, etapa_id: etapa.id });
}

// ── apagar-etapa ────────────────────────────────────────────────────────────
export async function apagarEtapa(u, body) {
  const etapa = await carregarEtapa(String(body.etapa_id || ''));
  if (!etapa || etapa.ativo === false) return falha(404, 'Coluna não encontrada.');
  const base = await funilParaEstruturar(u, etapa.funil_id);
  if (base.erro) return base.erro;
  const { funil } = base;
  if (etapa.semantica && etapa.semantica !== 'aberta') return falha(400, 'Colunas de ganho/perdido não podem ser apagadas.');

  // 1. No QS: nenhum cartão (aberto OU fechado) nesta coluna.
  const noQs = await rest(`kb_cartoes?select=id&etapa_id=eq.${encodeURIComponent(etapa.id)}&limit=1`);
  if (noQs?.length) return falha(409, 'Ainda tem negócio nesta coluna (aberto ou fechado). Mova todos antes de apagar.');

  const cat = funil.bitrix_category_id;
  let lista;
  try {
    lista = await statusDoFunil(cat);
    const st = lista.find((s) => String(s.STATUS_ID) === etapa.id);
    if (!st) { await regravarEtapas(funil, lista); return ok({ funil_id: funil.id, etapa_id: etapa.id, ja_nao_existia: true }); }
    if (semDe(st) !== 'aberta') return falha(400, 'Colunas de ganho/perdido não podem ser apagadas.');
    if (separarStatus(lista).abertas.length <= 1) return falha(400, 'O funil precisa de pelo menos uma coluna aberta.');
    if (st.SYSTEM === 'Y') return falha(400, 'Essa é uma coluna fixa do Bitrix e não pode ser apagada. Dá pra renomear.');
    // 2. No Bitrix: zero negócios nela (o QS pode estar atrasado).
    const deals = await bx('crm.deal.list', { filter: { STAGE_ID: etapa.id }, select: ['ID'], start: 0 }, 10_000);
    if (Array.isArray(deals) && deals.length) return falha(409, 'O Bitrix ainda tem negócio nesta coluna. Mova todos antes de apagar.');
    if (!Array.isArray(deals)) throw new Error('não consegui conferir os negócios da coluna');
    await bx('crm.status.delete', { id: Number(st.ID) }, 8_000);
    lista = await statusDoFunil(cat);
    if (lista.some((s) => String(s.STATUS_ID) === etapa.id)) throw new Error('o Bitrix respondeu ok, mas a coluna continua lá');
  } catch (e) {
    return falha(422, erroDeEstrutura(e));
  }
  await regravarEtapas(funil, lista);
  console.info('[kanban] apagar-etapa', funil.id, etapa.id, JSON.stringify(etapa.nome), 'por', quem(u));
  return ok({ funil_id: funil.id, etapa_id: etapa.id });
}
