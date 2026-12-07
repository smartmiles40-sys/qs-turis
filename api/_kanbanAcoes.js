// api/_kanbanAcoes.js
// -----------------------------------------------------------------------------
// KANBAN — o que os botões do quadro fazem (POST /api/kanban).
//
// Regra de ouro: o Bitrix é o banco até a troca. TODA escrita vai primeiro pro
// Bitrix; se ele recusar, o QS NÃO muda, o erro fica no cartão (bitrix_erro) e a
// pessoa recebe { ok:false, erro } com o motivo em português. Deu certo → o QS é
// atualizado e um evento entra na linha do tempo (origem 'qs', com quem fez).
//
// Permissão: a pessoa precisa VER o funil (admin, ou um setor dela está nos
// setores do funil — mesma regra do kb_ve_funil do banco). Mover entre funis
// exige ver os dois.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { bx, atualizarNegocioComFunil, responsavelNoBitrix, variantesDeTelefone } from './_bitrixLead.js';
import { cartaoDoNegocio, camposBitrixParaTela, numeroBitrix, veFunil, contatoResumo, camposUfDe, eventosDoHistorico } from './_kanbanMapa.js';
import { carregarContexto, gravarEventos, puxarComentarios } from './_kanbanSync.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Resposta padrão: { status, body }. */
const ok = (extra = {}) => ({ status: 200, body: { ok: true, ...extra } });
const falha = (status, erro) => ({ status, body: { ok: false, erro } });

/** Mensagem do Bitrix → frase pra pessoa. */
export function erroLegivel(e) {
  const m = String(e?.message || e || '').trim();
  if (e?.name === 'AbortError' || /abort/i.test(m)) return 'O Bitrix demorou demais pra responder. Tente de novo em instantes.';
  if (/insufficient_scope/i.test(m) || /privileges/i.test(m)) return 'O acesso do QS ao Bitrix não tem permissão pra isso.';
  if (/not found|não encontrado/i.test(m)) return 'O negócio não foi encontrado no Bitrix (pode ter sido apagado).';
  return m ? `O Bitrix recusou: ${m}` : 'O Bitrix recusou a alteração.';
}

// ── leitura ─────────────────────────────────────────────────────────────────
const COLS_CARTAO = 'id,bitrix_deal_id,funil_id,etapa_id,titulo,valor,responsavel_id,responsavel_bitrix_id,campos_qs,campos_bitrix,fechado';

async function carregarCartao(id) {
  if (!UUID_RE.test(String(id || ''))) return null;
  return (await rest(`kb_cartoes?select=${COLS_CARTAO}&id=eq.${id}&limit=1`))?.[0] || null;
}
// select=* de propósito: traz descontinuado/grupo/estrutura_setores (0503) quando
// existem, e não quebra se o código subir antes da migration.
export async function carregarFunil(id) {
  return (await rest(`kb_funis?select=*&id=eq.${encodeURIComponent(id)}&limit=1`))?.[0] || null;
}
async function carregarEtapa(id) {
  return (await rest(`kb_etapas?select=id,funil_id,nome,semantica,ativo&id=eq.${encodeURIComponent(id)}&limit=1`))?.[0] || null;
}

async function evento(cartaoId, u, tipo, { texto = null, dados = {}, bitrix_ref = null } = {}) {
  const linha = { cartao_id: cartaoId, tipo, quem_id: u.id, quem_nome: u.name || null, texto, dados, origem: 'qs' };
  if (bitrix_ref) linha.bitrix_ref = bitrix_ref;
  try {
    await rest('kb_eventos', { method: 'POST', body: linha, prefer: 'return=minimal' });
  } catch (e) {
    // bitrix_ref repetido (o cron chegou antes): grava sem a referência.
    if (bitrix_ref) { delete linha.bitrix_ref; await rest('kb_eventos', { method: 'POST', body: linha, prefer: 'return=minimal' }); }
    else throw e;
  }
}

async function marcarErro(cartaoId, msg) {
  await rest(`kb_cartoes?id=eq.${cartaoId}`, { method: 'PATCH', body: { bitrix_erro: msg }, prefer: 'return=minimal' }).catch(() => {});
}

/** Cartão + funil + permissão. Devolve { cartao, funil } ou { erro: resposta }. */
async function cartaoComPermissao(u, cartaoId) {
  const cartao = await carregarCartao(cartaoId);
  if (!cartao) return { erro: falha(404, 'Cartão não encontrado.') };
  const funil = await carregarFunil(cartao.funil_id);
  if (!veFunil(u, funil)) return { erro: falha(403, 'Você não tem acesso a este funil.') };
  if (!cartao.bitrix_deal_id) return { erro: falha(409, 'Este cartão não tem negócio no Bitrix.') };
  return { cartao, funil };
}

// ── mover ───────────────────────────────────────────────────────────────────
// Ideia anotada (07/12): campo `obrigatorio` de kb_campos ainda NÃO bloqueia o
// mover. Quando ligar, conferir aqui antes de chamar o Bitrix.
export async function mover(u, body) {
  const base = await cartaoComPermissao(u, body.cartao_id);
  if (base.erro) return base.erro;
  const { cartao } = base;
  const destino = await carregarEtapa(String(body.etapa_id || ''));
  if (!destino || !destino.ativo) return falha(400, 'Coluna de destino não existe.');
  if (destino.id === cartao.etapa_id) return ok({ cartao_id: cartao.id, etapa_id: destino.id, sem_mudanca: true });
  const funilDestino = destino.funil_id === cartao.funil_id ? base.funil : await carregarFunil(destino.funil_id);
  if (!veFunil(u, funilDestino)) return falha(403, 'Você não tem acesso ao funil de destino.');
  if (funilDestino?.descontinuado) return falha(400, 'Esse funil foi descontinuado no QS.');

  // Bitrix primeiro (crm.item.update com categoryId+stageId, relê e confere).
  try {
    await atualizarNegocioComFunil(cartao.bitrix_deal_id, { CATEGORY_ID: funilDestino.bitrix_category_id, STAGE_ID: destino.id }, 10_000);
  } catch (e) {
    const msg = erroLegivel(e);
    await marcarErro(cartao.id, msg);
    return falha(422, msg);
  }
  const agora = new Date().toISOString();
  await rest(`kb_cartoes?id=eq.${cartao.id}`, {
    method: 'PATCH',
    body: { funil_id: destino.funil_id, etapa_id: destino.id, etapa_desde: agora, fechado: destino.semantica !== 'aberta', bitrix_erro: null, modificado_em_bitrix: agora },
    prefer: 'return=minimal',
  });
  // O Bitrix também registra essa mudança no histórico dele; guardamos o ID de lá
  // no nosso evento pra a importação não duplicar a linha (best-effort).
  let ref = null;
  try {
    const h = await bx('crm.stagehistory.list', { entityTypeId: 2, filter: { OWNER_ID: cartao.bitrix_deal_id }, order: { ID: 'DESC' }, start: 0 }, 5_000);
    const ultimo = h?.items?.[0];
    if (ultimo && String(ultimo.STAGE_ID) === destino.id) ref = `hist:${ultimo.ID}`;
  } catch { /* sem ref: no pior caso a linha do tempo mostra a mudança 2x */ }
  await evento(cartao.id, u, 'etapa', {
    dados: { de: cartao.etapa_id, para: destino.id, funil: destino.funil_id, ...(destino.funil_id !== cartao.funil_id ? { trocou_funil: true, de_funil: cartao.funil_id } : {}) },
    bitrix_ref: ref,
  });
  return ok({ cartao_id: cartao.id, funil_id: destino.funil_id, etapa_id: destino.id });
}

// ── comentar ────────────────────────────────────────────────────────────────
export async function comentar(u, body) {
  const texto = String(body.texto || '').trim();
  if (!texto) return falha(400, 'Escreva o comentário.');
  if (texto.length > 10_000) return falha(400, 'Comentário grande demais.');
  const base = await cartaoComPermissao(u, body.cartao_id);
  if (base.erro) return base.erro;
  const { cartao } = base;
  let idBx;
  try {
    // Assina com o nome de quem escreveu (no Bitrix o autor é o dono do webhook).
    idBx = await bx('crm.timeline.comment.add', {
      fields: { ENTITY_ID: Number(cartao.bitrix_deal_id), ENTITY_TYPE: 'deal', COMMENT: `${texto}\n\n— ${u.name || 'QS'} (QS)` },
    }, 10_000);
    if (!idBx) throw new Error('sem ID do comentário');
  } catch (e) {
    const msg = erroLegivel(e);
    await marcarErro(cartao.id, msg);
    return falha(422, msg);
  }
  await evento(cartao.id, u, 'comentario', { texto, bitrix_ref: `com:${idBx}` });
  await rest(`kb_cartoes?id=eq.${cartao.id}`, { method: 'PATCH', body: { bitrix_erro: null }, prefer: 'return=minimal' }).catch(() => {});
  return ok({ cartao_id: cartao.id, comentario_bitrix_id: String(idBx) });
}

// ── campo ───────────────────────────────────────────────────────────────────
const SISTEMA_EDITAVEL = { valor: 'OPPORTUNITY', titulo: 'TITLE', responsavel: 'ASSIGNED_BY_ID' };

async function definicaoDoCampo(funilId, chave) {
  const r = await rest(`kb_campos?select=chave,rotulo,tipo,origem,editavel,ativo,funil_id&chave=eq.${encodeURIComponent(chave)}&or=(funil_id.is.null,funil_id.eq.${encodeURIComponent(funilId)})`);
  // O do funil vale mais que o geral.
  return (r || []).sort((a, b) => (a.funil_id ? 0 : 1) - (b.funil_id ? 0 : 1))[0] || null;
}

/** Valor que a tela manda → valor que o Bitrix entende, por tipo. */
export function valorParaBitrix(tipo, valor) {
  if (valor === null || valor === undefined) return '';
  if (tipo === 'sim_nao') return valor === true || valor === 'Y' || valor === 'sim' || valor === 1 || valor === '1' ? 'Y' : 'N';
  if (tipo === 'numero' || tipo === 'dinheiro') return valor === '' ? '' : numeroBitrix(valor);
  if (tipo === 'multipla') return Array.isArray(valor) ? valor : [valor];
  return valor;
}

export async function campo(u, body) {
  const chave = String(body.chave || '').trim();
  if (!chave) return falha(400, 'Campo inválido.');
  const base = await cartaoComPermissao(u, body.cartao_id);
  if (base.erro) return base.erro;
  const { cartao } = base;
  const def = await definicaoDoCampo(cartao.funil_id, chave);
  const origem = def?.origem || (SISTEMA_EDITAVEL[chave] ? 'sistema' : chave.startsWith('UF_CRM_') ? 'bitrix' : null);
  if (!origem) return falha(400, 'Campo não configurado neste funil.');
  if (def && (def.editavel === false || def.ativo === false)) return falha(403, 'Este campo não pode ser editado.');
  const rotulo = def?.rotulo || chave;
  const valor = body.valor;

  // Só no QS.
  if (origem === 'qs') {
    const de = cartao.campos_qs?.[chave] ?? null;
    await rest(`kb_cartoes?id=eq.${cartao.id}`, { method: 'PATCH', body: { campos_qs: { ...(cartao.campos_qs || {}), [chave]: valor } }, prefer: 'return=minimal' });
    await evento(cartao.id, u, 'campo', { dados: { chave, rotulo, de, para: valor } });
    return ok({ cartao_id: cartao.id, chave, valor });
  }

  // Sistema / Bitrix: escreve no Bitrix primeiro.
  let fields; let patch; let tipoEvento = 'campo'; let dados;
  if (origem === 'sistema') {
    const campoBx = SISTEMA_EDITAVEL[chave];
    if (!campoBx) return falha(403, 'Este campo é calculado e não pode ser editado.');
    if (chave === 'valor') {
      const v = numeroBitrix(valor);
      fields = { OPPORTUNITY: v }; patch = { valor: v }; dados = { chave, rotulo, de: Number(cartao.valor), para: v };
    } else if (chave === 'titulo') {
      const t = String(valor || '').trim();
      if (!t) return falha(400, 'O título não pode ficar vazio.');
      fields = { TITLE: t }; patch = { titulo: t }; dados = { chave, rotulo: 'Título', de: cartao.titulo, para: t };
    } else {
      const novo = String(valor || '');
      if (!UUID_RE.test(novo)) return falha(400, 'Escolha uma pessoa.');
      const bxId = await responsavelNoBitrix(novo);
      if (!bxId) return falha(422, 'Essa pessoa não tem usuário no Bitrix (o e-mail não bate). Peça ao admin pra completar o mapa.');
      fields = { ASSIGNED_BY_ID: Number(bxId) };
      patch = { responsavel_id: novo, responsavel_bitrix_id: Number(bxId) };
      tipoEvento = 'responsavel';
      const nomes = await rest(`qs_users?select=id,name&id=in.(${[novo, cartao.responsavel_id].filter(Boolean).join(',')})`).catch(() => []);
      const nome = (id) => (nomes || []).find((x) => x.id === id)?.name || null;
      dados = { de: cartao.responsavel_id, para: novo, de_nome: nome(cartao.responsavel_id), para_nome: nome(novo) };
    }
  } else {
    if (!/^UF_CRM_[A-Z0-9_]+$/i.test(chave)) return falha(400, 'Campo do Bitrix inválido.');
    const v = valorParaBitrix(def?.tipo, valor);
    fields = { [chave]: v };
    dados = { chave, rotulo, de: cartao.campos_bitrix?.[chave] ?? null, para: v };
  }
  try {
    await bx('crm.deal.update', { id: Number(cartao.bitrix_deal_id), fields, params: { REGISTER_SONET_EVENT: 'Y' } }, 10_000);
    if (origem === 'bitrix') {
      // Relê pra guardar exatamente o que o Bitrix gravou (lista vira ID etc.).
      const d = await bx('crm.deal.get', { id: Number(cartao.bitrix_deal_id) }, 8_000);
      patch = { campos_bitrix: camposUfDe(d) };
      dados.para = d?.[chave] ?? dados.para;
    }
  } catch (e) {
    const msg = erroLegivel(e);
    await marcarErro(cartao.id, msg);
    return falha(422, msg);
  }
  await rest(`kb_cartoes?id=eq.${cartao.id}`, { method: 'PATCH', body: { ...patch, bitrix_erro: null, modificado_em_bitrix: new Date().toISOString() }, prefer: 'return=minimal' });
  await evento(cartao.id, u, tipoEvento, { dados });
  return ok({ cartao_id: cartao.id, chave, valor: dados.para });
}

// ── criar ───────────────────────────────────────────────────────────────────
async function acharOuCriarContato({ nome, telefone, email }) {
  const fone = String(telefone || '').replace(/\D/g, '');
  if (fone) {
    const dup = await bx('crm.duplicate.findbycomm', { entity_type: 'CONTACT', type: 'PHONE', values: variantesDeTelefone(telefone) }, 8_000).catch(() => null);
    const achado = Array.isArray(dup?.CONTACT) ? dup.CONTACT[0] : null;
    if (achado) return Number(achado);
  }
  if (!nome && !fone && !email) return null;
  const id = await bx('crm.contact.add', {
    fields: {
      NAME: nome || (fone ? `WhatsApp ${fone.slice(-8)}` : 'Contato'),
      ...(fone ? { PHONE: [{ VALUE: fone, VALUE_TYPE: 'WORK' }] } : {}),
      ...(email ? { EMAIL: [{ VALUE: email, VALUE_TYPE: 'WORK' }] } : {}),
      OPENED: 'Y',
    },
    params: { REGISTER_SONET_EVENT: 'N' },
  }, 8_000);
  return id ? Number(id) : null;
}

export async function criar(u, body) {
  const funil = await carregarFunil(String(body.funil_id || ''));
  if (!funil || !funil.ativo) return falha(400, 'Funil não encontrado.');
  if (!veFunil(u, funil)) return falha(403, 'Você não tem acesso a este funil.');
  if (funil.descontinuado) return falha(400, 'Esse funil foi descontinuado no QS.');
  const etapa = await carregarEtapa(String(body.etapa_id || ''));
  if (!etapa || etapa.funil_id !== funil.id) return falha(400, 'A coluna não é deste funil.');
  const titulo = String(body.titulo || '').trim();
  if (!titulo) return falha(400, 'Dê um título ao negócio.');
  let resp = null;
  if (body.responsavel_id) {
    if (!UUID_RE.test(String(body.responsavel_id))) return falha(400, 'Responsável inválido.');
    resp = await responsavelNoBitrix(body.responsavel_id);
    if (!resp) return falha(422, 'O responsável escolhido não tem usuário no Bitrix.');
  }

  let dealId;
  try {
    const contato = await acharOuCriarContato({ nome: String(body.contato_nome || '').trim(), telefone: body.telefone, email: String(body.email || '').trim() });
    dealId = await bx('crm.deal.add', {
      fields: {
        TITLE: titulo, CATEGORY_ID: Number(funil.bitrix_category_id), STAGE_ID: etapa.id,
        OPPORTUNITY: numeroBitrix(body.valor), CURRENCY_ID: 'BRL', OPENED: 'Y',
        ...(resp ? { ASSIGNED_BY_ID: Number(resp) } : {}),
        ...(contato ? { CONTACT_ID: contato } : {}),
      },
      params: { REGISTER_SONET_EVENT: 'Y' },
    }, 10_000);
    if (!dealId) throw new Error('o Bitrix não devolveu o ID do negócio');
  } catch (e) {
    return falha(422, erroLegivel(e));
  }

  // Relê o negócio criado e monta o cartão do jeito que o cron montaria.
  let linha;
  try {
    const d = await bx('crm.deal.get', { id: Number(dealId) }, 8_000);
    const ctx = await carregarContexto();
    let contatos = new Map();
    if (d?.CONTACT_ID) {
      const c = await bx('crm.contact.get', { id: Number(d.CONTACT_ID) }, 6_000).catch(() => null);
      if (c) contatos = new Map([[String(d.CONTACT_ID), c]]);
    }
    linha = cartaoDoNegocio(d, { contatos, fontes: ctx.fontes, usuarios: ctx.usuarios, leads: new Map() });
    if (String(d?.CATEGORY_ID) !== String(funil.bitrix_category_id) || linha.etapa_id !== etapa.id) {
      // O Bitrix às vezes joga pra outra coluna (robô/automação): respeita o Bitrix.
      const real = await carregarEtapa(linha.etapa_id);
      if (!real) { linha.funil_id = funil.id; linha.etapa_id = etapa.id; }
    }
  } catch {
    const c = contatoResumo(null);
    linha = {
      bitrix_deal_id: Number(dealId), funil_id: funil.id, etapa_id: etapa.id, titulo, valor: numeroBitrix(body.valor),
      responsavel_bitrix_id: resp ? Number(resp) : null, responsavel_id: resp ? body.responsavel_id : null,
      contato_nome: String(body.contato_nome || '').trim() || c.nome, telefone: body.telefone || null, email: body.email || null,
      criado_em_bitrix: new Date().toISOString(), etapa_desde: new Date().toISOString(),
    };
  }
  const criado = await rest('kb_cartoes?on_conflict=bitrix_deal_id', {
    method: 'POST', body: [linha], prefer: 'resolution=merge-duplicates,return=representation',
  });
  const cartaoId = criado?.[0]?.id;
  if (cartaoId) await evento(cartaoId, u, 'criado', { dados: { para: linha.etapa_id, funil: linha.funil_id } });
  return ok({ cartao_id: cartaoId, bitrix_deal_id: Number(dealId) });
}

// ── campos do Bitrix (tela de configuração, admin) ──────────────────────────
// Os UF_CRM_* do Bitrix valem pra todos os funis (o Bitrix não separa campo por
// funil); o `funil_id` do pedido é ignorado.
export async function camposBitrix() {
  try {
    const fields = await bx('crm.deal.fields', {}, 15_000);
    return ok({ campos: camposBitrixParaTela(fields) });
  } catch (e) {
    return falha(422, erroLegivel(e));
  }
}

// ── puxar histórico de um cartão (sob demanda, ao abrir a ficha) ────────────
export async function puxarHistorico(u, body) {
  const base = await cartaoComPermissao(u, body.cartao_id);
  if (base.erro) return base.erro;
  const { cartao } = base;
  const dealId = Number(cartao.bitrix_deal_id);
  const prazo = Date.now() + 25_000;
  try {
    const itens = [];
    let start = 0;
    while (Date.now() < prazo) {
      const h = await bx('crm.stagehistory.list', { entityTypeId: 2, filter: { OWNER_ID: dealId }, order: { ID: 'ASC' }, start }, 10_000);
      const lote = h?.items || [];
      itens.push(...lote);
      if (lote.length < 50) break;
      start += 50;
    }
    const mapa = new Map([[dealId, cartao.id]]);
    const hist = await gravarEventos(eventosDoHistorico(itens), mapa);
    const ctx = await carregarContexto();
    const comentarios = await puxarComentarios([dealId], ctx, prazo);
    // Aproveita e atualiza o próprio negócio.
    const d = await bx('crm.deal.get', { id: dealId }, 8_000).catch(() => null);
    if (d && ctx.etapas.has(String(d.STAGE_ID))) {
      let contatos = new Map();
      if (d.CONTACT_ID) {
        const c = await bx('crm.contact.get', { id: Number(d.CONTACT_ID) }, 6_000).catch(() => null);
        if (c) contatos = new Map([[String(d.CONTACT_ID), c]]);
      }
      const linha = cartaoDoNegocio(d, { contatos, fontes: ctx.fontes, usuarios: ctx.usuarios, leads: new Map() });
      delete linha.lead_id; // não apaga o vínculo com o lead
      await rest(`kb_cartoes?id=eq.${cartao.id}`, { method: 'PATCH', body: linha, prefer: 'return=minimal' });
    }
    return ok({ cartao_id: cartao.id, etapas: hist.gravados, comentarios });
  } catch (e) {
    return falha(422, erroLegivel(e));
  }
}
