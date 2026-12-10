// api/ia-atendimento.js
// -----------------------------------------------------------------------------
// Rota da aba "IA de Atendimento" (Bruno, 30/11/2026). Só gestor do comercial.
// Núcleo em _iaAtend.js. Leitura/edição simples (simulações, lições, perfis,
// regras, fichas) a tela faz direto no banco pela RLS da 0432; aqui fica só o
// que precisa da OpenAI ou da service_role.
//
//   POST { acao: 'responder', simulacao_id, texto?, regenerar? }
//        → o cliente (você) fala, a IA responde. `regenerar` apaga a última
//          resposta da IA e pede outra (sem texto novo).
//   POST { acao: 'prompt', sdr_id, simulacao_id? }  → o prompt inteiro que ela lê
//   POST { acao: 'recalcular_perfil', sdr_id, forcar_estilo? }
//   POST { acao: 'propor_licao', msg_id, correcao, comentario? }
//   POST { acao: 'revisor', sdr_id, dias? }
//   POST { acao: 'atualizar_site', slug?, forcar? } → relê as páginas do site agora
//   POST { acao: 'pausar', simulacao_id, pausada } → "SDR assume" no simulador
//   POST { acao: 'mensagem_sdr', simulacao_id, texto } → o SDR (você) escreve
//   POST { acao: 'sdr_painel' | 'sdr_corrigir' | 'sdr_salvar_licao' | 'sdr_decidir', sdr_id? }
//        → "Minha IA" (10/12): o próprio SDR corrige a IA do número dele
//          (qualquer SDR logado; gestor pode passar sdr_id). Ver _iaAtendSdr.js.
//   GET  ?cron=1  (Bearer CRON_SECRET) → todo dia: relê o site, revisor de
//        cada SDR e recálculo da voz de quem tem mais de 7 dias.
//
// NADA aqui escreve pra cliente nem marca reunião de verdade (Fases 1–4).
// -----------------------------------------------------------------------------

import { comSentry } from './_sentry.js';
import { rest, segredoConfere } from './_supabaseAdmin.js';
import { getSupabaseUserId } from './_wa.js';
import {
  lerConfig, lerSdr, lerPerfil, licoesAprovadas, rodarAgente, montarPrompt,
  recalcularPerfil, proporLicao, rodarRevisor, nomeDoSdr,
} from './_iaAtend.js';
import { sincronizarSite } from './_iaSite.js';
import { responderAoVivo } from './_iaAtendVivo.js';
import { clienteEncerrando } from './_iaRitmo.js';
import { sdrAlvo, painel as painelSdr, proporCorrecao, salvarLicao, decidirLicao } from './_iaAtendSdr.js';
import { rodarAberturas, lerConfigAbertura, ultimasAberturas, CHAVE as CHAVE_ABERTURA } from './_aberturaLead.js';
import { modelosAprovados } from './_meta.js';

const q = encodeURIComponent;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function ehGestor(token) {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const anon = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const r = await fetch(`${url}/rest/v1/rpc/qs_is_manager`, {
    method: 'POST',
    headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(6_000),
  }).catch(() => null);
  if (!r?.ok) return false;
  return (await r.json().catch(() => false)) === true;
}

/** Junta mensagens seguidas do mesmo lado (cliente manda 3 balões → 1 vez). */
function historicoDe(msgs) {
  const out = [];
  for (const m of msgs) {
    if (m.papel === 'sistema') continue;
    const corrigida = m.papel === 'ia' && m.correcao?.trim();
    const texto = corrigida ? m.correcao.trim() : m.conteudo;
    const baloes = corrigida ? m.correcao.trim().split(/\n{2,}/) : m.meta?.baloes;
    const ult = out[out.length - 1];
    if (ult && ult.papel === m.papel && m.papel === 'cliente') ult.texto += `\n${texto}`;
    else out.push({ papel: m.papel, texto, baloes });
  }
  return out;
}

async function responder(body, userId) {
  const simId = String(body?.simulacao_id || '');
  if (!UUID.test(simId)) return [400, { error: 'Simulação inválida.' }];
  const sim = (await rest(`ia_atend_simulacoes?select=*&id=eq.${q(simId)}&limit=1`))?.[0];
  if (!sim) return [404, { error: 'Simulação não encontrada.' }];
  if (sim.estado !== 'aberta') return [409, { error: 'A IA já saiu dessa conversa (agendou, passou pro SDR ou encerrou). Reabra ou comece outra.' }];

  let msgs = (await rest(`ia_atend_sim_msgs?select=*&simulacao_id=eq.${q(simId)}&order=id.asc&limit=400`)) || [];
  const texto = String(body?.texto || '').trim().slice(0, 2000);

  if (body?.regenerar) {
    const ultima = msgs[msgs.length - 1];
    if (!ultima || ultima.papel !== 'ia') return [400, { error: 'Não há resposta da IA pra refazer.' }];
    await rest(`ia_atend_sim_msgs?id=eq.${ultima.id}`, { method: 'DELETE', prefer: 'return=minimal' });
    msgs = msgs.slice(0, -1);
  } else {
    if (!texto) return [400, { error: 'Escreva a mensagem do cliente.' }];
    const nova = await rest('ia_atend_sim_msgs', { method: 'POST', body: { simulacao_id: simId, papel: 'cliente', conteudo: texto }, prefer: 'return=representation' });
    msgs.push(nova[0]);
  }
  if (!msgs.length || msgs[msgs.length - 1].papel !== 'cliente') return [400, { error: 'A última mensagem precisa ser do cliente.' }];
  // SDR assumiu: a mensagem do cliente entra, a IA fica quieta.
  if (sim.ia_pausada) {
    await rest(`ia_atend_simulacoes?id=eq.${q(simId)}`, { method: 'PATCH', body: { atualizada_em: new Date().toISOString() }, prefer: 'return=minimal' });
    return [200, { mensagem: null, simulacao: sim, pausada: true }];
  }

  const [config, sdr, perfil, licoes] = await Promise.all([lerConfig(), lerSdr(sim.sdr_id), lerPerfil(sim.sdr_id), licoesAprovadas(sim.sdr_id)]);
  const ultimaIa = [...msgs].reverse().find((m) => m.papel === 'ia');
  const ctx = { modo: 'simulacao', ficha: sim.ficha || {}, estado: 'aberta', desfecho: null, opcoes: ultimaIa?.meta?.opcoes || [] };

  // 02/12: igual ao número de verdade — cliente só encerrando → ela fica calada.
  const historico = historicoDe(msgs);
  const calada = clienteEncerrando(historico)
    ? { silencio: true, avisos: ['Ficou em silêncio: o cliente só estava encerrando a conversa (regra, sem chamar o modelo).'] }
    : null;
  const r = calada || await rodarAgente({ config, sdr, perfil, licoes, historico, ctx, cenario: sim.cenario });
  if (r.silencio) {
    const aviso = (await rest('ia_atend_sim_msgs', {
      method: 'POST', prefer: 'return=representation',
      body: { simulacao_id: simId, papel: 'sistema', conteudo: '🤫 A IA ficou em silêncio: o cliente estava só encerrando. No WhatsApp ele só vê o visto azul.', meta: { avisos: r.avisos, uso: r.uso, ms: r.ms } },
    }))?.[0];
    await rest(`ia_atend_simulacoes?id=eq.${q(simId)}`, { method: 'PATCH', body: { atualizada_em: new Date().toISOString() }, prefer: 'return=minimal' });
    return [200, { mensagem: aviso, simulacao: sim, silencio: true }];
  }

  const linhaIa = (await rest('ia_atend_sim_msgs', {
    method: 'POST',
    prefer: 'return=representation',
    body: {
      simulacao_id: simId,
      papel: 'ia',
      conteudo: r.baloes.join('\n\n'),
      meta: {
        baloes: r.baloes,
        chamadas: r.chamadas.map((c) => ({ nome: c.nome, args: c.args, resultado: JSON.stringify(c.resultado).slice(0, 1500) })),
        avisos: r.avisos,
        uso: r.uso,
        ms: r.ms,
        modelo: config.modelo,
        licoes: licoes.length,
        opcoes: ctx.opcoes,
      },
    },
  }))[0];

  const titulo = sim.titulo === 'Conversa de treino' && !msgs.some((m) => m.papel === 'ia') && texto ? texto.slice(0, 60) : sim.titulo;
  const simAtual = (await rest(`ia_atend_simulacoes?id=eq.${q(simId)}`, {
    method: 'PATCH',
    prefer: 'return=representation',
    body: {
      ficha: ctx.ficha,
      estado: ctx.estado,
      ...(ctx.desfecho ? { desfecho: ctx.desfecho } : {}),
      titulo,
      atualizada_em: new Date().toISOString(),
    },
  }))[0];

  return [200, { mensagem: linhaIa, simulacao: simAtual, por: userId }];
}

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  // ── Rotina diária (Vercel Cron) ──────────────────────────────────────────
  if (req.method === 'GET') {
    const segredo = String(process.env.CRON_SECRET || '').trim();
    const veio = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    if (!segredo || !segredoConfere(veio, segredo)) return res.status(401).json({ error: 'não autorizado' });
    // 10/12: todo minuto — abertura do lead novo (ver _aberturaLead.js).
    if (req.query?.abertura) {
      const r = await rodarAberturas().catch((e) => ({ erro: String(e?.message || e).slice(0, 300) }));
      if (r?.leads || r?.erro) console.log('[abertura]', JSON.stringify(r).slice(0, 1500));
      return res.status(200).json(r);
    }
    const site = await sincronizarSite({ forcar: false }).catch((e) => [{ status: 'erro', erro: String(e?.message || e) }]);
    const config = await lerConfig();
    const sdrs = (await rest(`qs_users?select=id,name&is_active=eq.true&role=eq.sdr`)) || [];
    const perfis = (await rest('ia_atend_perfis?select=sdr_id,calculado_em')) || [];
    const umaSemana = Date.now() - 7 * 86_400_000;
    const resultado = await Promise.all(sdrs.map(async (s) => {
      const r = { sdr: s.name };
      try {
        const p = perfis.find((x) => x.sdr_id === s.id);
        if (!p?.calculado_em || new Date(p.calculado_em).getTime() < umaSemana) {
          const pf = await recalcularPerfil(s.id);
          r.perfil = { mensagens: pf.mensagens_base, estilo_mantido: pf.estilo_mantido };
        }
        if (config.revisor_ligado) r.revisor = await rodarRevisor(s.id, { dias: 3 });
      } catch (e) {
        r.erro = String(e?.message || e).slice(0, 200);
        console.error('[ia-atendimento] rotina falhou', s.name, r.erro);
        await rest('ia_atend_revisoes', { method: 'POST', body: { sdr_id: s.id, tipo: 'revisor', erro: r.erro }, prefer: 'return=minimal' }).catch(() => {});
      }
      return r;
    }));
    return res.status(200).json({ ok: true, site, resultado });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });

  // ── Fase 5: cliente escreveu no número de um SDR (aviso da _metaEntrada) ──
  const segredoIa = String(req.headers['x-ia-segredo'] || '').trim();
  if (segredoIa) {
    const esperado = String(process.env.CRON_SECRET || '').trim();
    if (!esperado || !segredoConfere(segredoIa, esperado)) return res.status(401).json({ error: 'não autorizado' });
    let b = req.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
    if (b?.acao !== 'vivo' || !UUID.test(String(b?.lead_id || '')) || !UUID.test(String(b?.sdr_id || ''))) return res.status(400).json({ error: 'pedido inválido' });
    const r = await responderAoVivo({ leadId: b.lead_id, sdrId: b.sdr_id, phoneId: b.phone_id || null, wamid: String(b.wamid || '') || null })
      .catch((e) => ({ respondeu: false, motivo: 'erro', erro: String(e?.message || e).slice(0, 300) }));
    if (r.motivo && r.motivo !== 'desligada') console.log(`[ia-vivo] lead ${b.lead_id}: ${r.respondeu ? `respondeu (${r.enviados})` : `calada (${r.motivo})`}`);
    return res.status(200).json(r);
  }

  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const userId = token ? await getSupabaseUserId(req.headers.authorization) : null;
  if (!userId) return res.status(401).json({ error: 'Sua sessão expirou. Entre de novo.' });

  // ── "Minha IA" (10/12): o SDR corrige a IA do PRÓPRIO número ───────────────
  // Antes da trava de gestor: qualquer SDR logado, mas só nas coisas dele
  // (as checagens ficam em _iaAtendSdr.js).
  {
    let b = req.body;
    if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }
    const a = String(b?.acao || '');
    if (a.startsWith('sdr_')) {
      try {
        const sdrId = await sdrAlvo(b, userId, () => ehGestor(token));
        if (a === 'sdr_painel') return res.status(200).json(await painelSdr(sdrId));
        if (a === 'sdr_corrigir') return res.status(200).json(await proporCorrecao(b, sdrId));
        if (a === 'sdr_salvar_licao') return res.status(200).json(await salvarLicao(b, sdrId, userId));
        if (a === 'sdr_decidir') return res.status(200).json(await decidirLicao(b, sdrId, userId));
        return res.status(400).json({ error: 'Ação desconhecida.' });
      } catch (e) {
        console.error('[ia-atendimento] minha IA falhou:', a, String(e?.message || e).slice(0, 300));
        if (e?.publico) return res.status(e.status || 500).json({ error: e.message });
        const txt = e?.status === 429 ? 'A OpenAI está limitando agora. Tente em um minuto.'
          : e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'A IA demorou demais. Tente de novo.'
          : `Não deu certo: ${String(e?.message || 'erro').slice(0, 160)}`;
        return res.status(502).json({ error: txt });
      }
    }
  }

  if (!(await ehGestor(token))) return res.status(403).json({ error: 'Só a coordenação do comercial mexe na IA de atendimento.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const acao = String(body?.acao || '');

  try {
    if (acao === 'responder') {
      const [st, j] = await responder(body, userId);
      return res.status(st).json(j);
    }

    // 10/12: abertura do lead novo — config, modelos aprovados de cada SDR e últimas.
    if (acao === 'abertura_ler') {
      const cfg = await lerConfigAbertura();
      const nums = (await rest('qs_wa_numeros_meta?select=user_id,phone_number_id,status,setor&user_id=not.is.null&status=eq.conectado')) || [];
      const sdrs = nums.filter((n) => (n.setor || 'comercial') === 'comercial');
      const modelos = await Promise.all(sdrs.map(async (n) => ({
        sdr_id: n.user_id,
        modelos: (await modelosAprovados(n.phone_number_id).catch(() => []))
          .filter((m) => !m.precisaMidia)
          .map((m) => ({ nome: m.nome, idioma: m.idioma, categoria: m.categoria, corpo: m.corpo, variaveis: m.variaveis })),
      })));
      return res.status(200).json({ config: cfg, numeros: modelos, ultimas: await ultimasAberturas(40) });
    }
    if (acao === 'abertura_salvar') {
      const c = body?.config || {};
      const modelos = {};
      for (const [sdr, m] of Object.entries(c.modelos || {})) {
        if (!UUID.test(sdr) || !m?.nome) continue;
        const params = {};
        for (const [k, v] of Object.entries(m.params || {})) if (/^\w{1,30}$/.test(k)) params[k] = String(v ?? '').slice(0, 200);
        modelos[sdr] = { nome: String(m.nome).slice(0, 120), idioma: String(m.idioma || 'pt_BR').slice(0, 10), params };
      }
      const value = {
        ativo: c.ativo === true,
        espera_s: Math.min(600, Math.max(30, Number(c.espera_s) || 60)),
        teto_dia: Math.min(2000, Math.max(0, Number(c.teto_dia ?? 150) || 0)),
        modelos, atualizado_por: userId, atualizado_em: new Date().toISOString(),
      };
      await rest('qs_settings?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', body: { key: CHAVE_ABERTURA, value } });
      return res.status(200).json({ config: value });
    }

    // Tela de Início (0436): quais SDRs têm número próprio conectado na Meta.
    if (acao === 'numeros_sdr') {
      const rows = (await rest('qs_wa_numeros_meta?select=user_id,status,numero,setor&user_id=not.is.null')) || [];
      return res.status(200).json({ numeros: rows.filter((r) => (r.setor || 'comercial') === 'comercial').map((r) => ({ sdr_id: r.user_id, conectado: r.status === 'conectado', numero: r.numero || null })) });
    }

    if (acao === 'prompt') {
      const sdrId = String(body?.sdr_id || '');
      if (!UUID.test(sdrId)) return res.status(400).json({ error: 'SDR inválido.' });
      const sim = UUID.test(String(body?.simulacao_id || ''))
        ? (await rest(`ia_atend_simulacoes?select=ficha,cenario&id=eq.${q(body.simulacao_id)}&limit=1`))?.[0]
        : null;
      const [config, sdr, perfil, licoes] = await Promise.all([lerConfig(), lerSdr(sdrId), lerPerfil(sdrId), licoesAprovadas(sdrId)]);
      return res.status(200).json({ prompt: montarPrompt({ config, sdr, perfil, licoes, ficha: sim?.ficha || {}, cenario: sim?.cenario || '' }) });
    }

    if (acao === 'recalcular_perfil') {
      const sdrId = String(body?.sdr_id || '');
      if (!UUID.test(sdrId)) return res.status(400).json({ error: 'SDR inválido.' });
      const r = await recalcularPerfil(sdrId, { forcarEstilo: !!body?.forcar_estilo });
      return res.status(200).json({ perfil: r });
    }

    if (acao === 'propor_licao') {
      const msgId = Number(body?.msg_id);
      const correcao = String(body?.correcao || '').trim().slice(0, 2000);
      if (!msgId || !correcao) return res.status(400).json({ error: 'Escreva como a resposta deveria ser.' });
      const msg = (await rest(`ia_atend_sim_msgs?select=*&id=eq.${msgId}&limit=1`))?.[0];
      if (!msg || msg.papel !== 'ia') return res.status(404).json({ error: 'Resposta da IA não encontrada.' });
      const sim = (await rest(`ia_atend_simulacoes?select=sdr_id&id=eq.${q(msg.simulacao_id)}&limit=1`))?.[0];
      const sdr = await lerSdr(sim?.sdr_id);
      const nome = nomeDoSdr(sdr?.name);
      const antes = (await rest(`ia_atend_sim_msgs?select=papel,conteudo&simulacao_id=eq.${q(msg.simulacao_id)}&id=lt.${msgId}&order=id.desc&limit=10`)) || [];
      const contexto = antes.reverse().map((m) => `${m.papel === 'cliente' ? 'Cliente' : nome}: ${m.conteudo}`).join('\n');
      // a correção fica gravada na própria mensagem: a conversa segue com ela
      await rest(`ia_atend_sim_msgs?id=eq.${msgId}`, {
        method: 'PATCH',
        prefer: 'return=minimal',
        body: { correcao, nota: -1, corrigida_por: userId, corrigida_em: new Date().toISOString() },
      });
      const licao = await proporLicao({ sdrNome: nome, contexto, respostaIa: msg.conteudo, correcao, comentario: String(body?.comentario || '').slice(0, 600) });
      return res.status(200).json({ licao, sdr_id: sim?.sdr_id || null });
    }

    if (acao === 'revisor') {
      const sdrId = String(body?.sdr_id || '');
      if (!UUID.test(sdrId)) return res.status(400).json({ error: 'SDR inválido.' });
      const dias = Math.min(30, Math.max(1, Number(body?.dias) || 7));
      return res.status(200).json(await rodarRevisor(sdrId, { dias }));
    }

    if (acao === 'atualizar_site') {
      const slug = String(body?.slug || '').trim().toLowerCase();
      if (slug && !/^[a-z0-9-]{2,60}$/.test(slug)) return res.status(400).json({ error: 'Endereço inválido.' });
      if (slug) await rest('ia_atend_site', { method: 'POST', body: { slug }, prefer: 'resolution=ignore-duplicates,return=minimal' });
      const r = await sincronizarSite({ slugs: slug ? [slug] : null, forcar: body?.forcar !== false });
      return res.status(200).json({ resultado: r });
    }

    if (acao === 'pausar' || acao === 'mensagem_sdr') {
      const simId = String(body?.simulacao_id || '');
      if (!UUID.test(simId)) return res.status(400).json({ error: 'Simulação inválida.' });
      if (acao === 'pausar') {
        const pausada = !!body?.pausada;
        await rest('ia_atend_sim_msgs', { method: 'POST', body: { simulacao_id: simId, papel: 'sistema', conteudo: pausada ? 'O SDR assumiu a conversa (a IA parou de responder).' : 'O SDR devolveu a conversa pra IA.' }, prefer: 'return=minimal' });
        const sim = (await rest(`ia_atend_simulacoes?id=eq.${q(simId)}`, { method: 'PATCH', prefer: 'return=representation', body: { ia_pausada: pausada, ...(pausada ? {} : { estado: 'aberta' }), atualizada_em: new Date().toISOString() } }))?.[0];
        return res.status(200).json({ simulacao: sim });
      }
      const texto = String(body?.texto || '').trim().slice(0, 2000);
      if (!texto) return res.status(400).json({ error: 'Escreva a mensagem.' });
      const m = (await rest('ia_atend_sim_msgs', { method: 'POST', body: { simulacao_id: simId, papel: 'sdr', conteudo: texto, meta: { baloes: texto.split(/\n{2,}/) } }, prefer: 'return=representation' }))?.[0];
      return res.status(200).json({ mensagem: m });
    }

    return res.status(400).json({ error: 'Ação desconhecida.' });
  } catch (e) {
    console.error('[ia-atendimento] falhou:', acao, String(e?.message || e).slice(0, 300));
    if (e?.publico) return res.status(e.status || 500).json({ error: e.message });
    const txt = e?.status === 429 ? 'A OpenAI está limitando agora (muitas chamadas ou sem crédito). Tente em um minuto.'
      : e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'A IA demorou demais pra responder. Tente de novo.'
      : `Não deu certo: ${String(e?.message || 'erro').slice(0, 160)}`;
    return res.status(502).json({ error: txt });
  }
}

export default comSentry(handler);
