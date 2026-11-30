// api/ia-ajustes.js
// -----------------------------------------------------------------------------
// ASSISTENTE DE AJUSTES DA IA DE ATENDIMENTO (Bruno, 30/11/2026)
// "colocar a API da minha conta da Claude, para conseguir fazer essas
// alterações que eu te peço, assim quando eu não estiver presente, o pessoal
// consegue fazer todas as alterações".
//
// A supervisora escreve o pedido em português ("ela não pode falar de desconto",
// "no Egito criança só a partir de 12 anos"). O Claude lê o que a IA segue hoje
// (Regras, Método, Observações de cada destino, Lições) e PROPÕE as mudanças:
// trechos exatos a trocar ou acrescentar. Esta rota só propõe — quem aplica é a
// tela, com a sessão da própria supervisora, pra cair no histórico com o nome
// dela e poder Desfazer.
//
// Só mexe no comportamento da IA de atendimento. Código do QS, nunca.
// Chave: ANTHROPIC_API_KEY nas variáveis da Vercel (o Bruno coloca).
// -----------------------------------------------------------------------------

import Anthropic from '@anthropic-ai/sdk';
import { comSentry } from './_sentry.js';
import { rest } from './_supabaseAdmin.js';
import { getSupabaseUserId } from './_wa.js';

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

const SISTEMA = `Você ajuda a coordenação comercial da agência de viagens "Se Tu For, Eu Vou" a ajustar a IA que atende clientes no WhatsApp no lugar dos SDRs.

Quem fala com você é uma supervisora, sem conhecimento técnico. Ela descreve em português o que quer mudar no comportamento da IA. Você propõe as mudanças nos textos que a IA segue. Nada é aplicado sem ela aprovar.

ONDE CADA COISA MORA
- regras: regras gerais (o que nunca fazer, como escrever). Vale pra todos os SDRs e destinos.
- metodo: o roteiro de conversa (SPIN, BANT, quando agendar).
- observacoes: anotação do time sobre UM destino (use o slug). Use para fatos de um destino que não estão no site: idade mínima, quarto individual, faixa etária, detalhes de hotel.
- licao: uma regra curta e pontual, de uma frase, que vale pra todos.
Preço, roteiro, datas e o que está incluso vêm sozinhos do site e do cadastro de Expedições: não dá pra mudar por aqui. Se ela pedir isso, explique que precisa mudar no site ou no cadastro.

COMO PROPOR
- Mude o mínimo possível. Para regras, metodo e observacoes: "trocar" é um trecho EXATO copiado do texto atual (de uma linha inteira, de preferência) e "por" é como ele fica. Para acrescentar sem trocar nada, deixe "trocar" vazio e o "por" entra no fim (em regras e metodo, comece com "- " pra seguir o padrão).
- Para licao: "trocar" vazio e "por" é o texto da lição.
- slug só para observacoes (um dos slugs da lista); vazio nos outros.
- "resumo": uma frase simples do que muda, pra supervisora entender.
- Se o pedido contradiz uma regra que existe, troque a regra antiga em vez de acrescentar outra que brigue com ela.
- Nunca proponha que a IA diga número de vagas, use urgência, feche preço, dê desconto ou finja não ser assistente quando perguntarem: isso é decisão do dono. Se pedirem, explique na resposta e não proponha.
- Se o pedido estiver vago ou faltar um fato (ex.: "quanto dura a reunião?"), não invente: pergunte na resposta e não proponha nada.

"resposta": fale com ela em português simples, curto, sem termos técnicos e sem travessão.`;

const ESQUEMA = {
  type: 'object',
  properties: {
    resposta: { type: 'string' },
    mudancas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          alvo: { type: 'string', enum: ['regras', 'metodo', 'observacoes', 'licao'] },
          slug: { type: 'string' },
          trocar: { type: 'string' },
          por: { type: 'string' },
          resumo: { type: 'string' },
        },
        required: ['alvo', 'slug', 'trocar', 'por', 'resumo'],
        additionalProperties: false,
      },
    },
  },
  required: ['resposta', 'mudancas'],
  additionalProperties: false,
};

const conta = (texto, trecho) => (trecho ? texto.split(trecho).length - 1 : 0);

/** Confere cada proposta contra o texto ATUAL e devolve o texto inteiro novo. */
function validar(mudancas, atual) {
  const ok = [];
  const recusadas = [];
  const novos = { regras: atual.regras, metodo: atual.metodo };
  const notas = Object.fromEntries(atual.sites.map((s) => [s.slug, s.notas_time || '']));
  for (const m of mudancas || []) {
    const por = String(m.por || '').trim();
    const trocar = String(m.trocar || '');
    if (!por && !trocar) continue;
    if (m.alvo === 'licao') {
      if (por.length < 8) { recusadas.push({ ...m, motivo: 'lição vazia' }); continue; }
      ok.push({ alvo: 'licao', slug: '', antes: '', depois: por, trocar: '', por, resumo: m.resumo });
      continue;
    }
    let base;
    if (m.alvo === 'observacoes') {
      if (!(m.slug in notas)) { recusadas.push({ ...m, motivo: `destino "${m.slug}" não existe` }); continue; }
      base = notas[m.slug];
    } else base = novos[m.alvo];
    let depois;
    if (!trocar.trim()) depois = `${base.trimEnd()}${base.trim() ? '\n' : ''}${por}`;
    else {
      const n = conta(base, trocar);
      if (n !== 1) { recusadas.push({ ...m, motivo: n ? 'o trecho aparece mais de uma vez' : 'o trecho não está no texto atual' }); continue; }
      depois = base.replace(trocar, por);
    }
    if (m.alvo === 'observacoes') notas[m.slug] = depois; else novos[m.alvo] = depois;
    ok.push({ alvo: m.alvo, slug: m.alvo === 'observacoes' ? m.slug : '', trocar, por, resumo: m.resumo });
  }
  // Texto final por alvo (várias mudanças no mesmo texto já vêm somadas).
  const finais = {};
  for (const m of ok) {
    if (m.alvo === 'regras' || m.alvo === 'metodo') finais[m.alvo] = novos[m.alvo];
    if (m.alvo === 'observacoes') finais[`observacoes:${m.slug}`] = notas[m.slug];
  }
  return { mudancas: ok, recusadas, finais };
}

async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const userId = token ? await getSupabaseUserId(req.headers.authorization) : null;
  if (!userId) return res.status(401).json({ error: 'Sua sessão expirou. Entre de novo.' });
  if (!(await ehGestor(token))) return res.status(403).json({ error: 'Só a coordenação do comercial mexe na IA de atendimento.' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'O assistente ainda não foi ligado: falta colocar a chave do Claude (ANTHROPIC_API_KEY) na Vercel.' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const pedido = String(body?.pedido || '').trim().slice(0, 2000);
  if (pedido.length < 4) return res.status(400).json({ error: 'Escreva o que você quer mudar.' });
  const conversa = (Array.isArray(body?.conversa) ? body.conversa : []).slice(-8)
    .map((c) => ({ role: c.de === 'assistente' ? 'assistant' : 'user', content: String(c.texto || '').slice(0, 2000) }))
    .filter((c) => c.content);

  const [cfg, sites, licoes] = await Promise.all([
    rest('ia_atend_config?select=regras_base,metodo&id=eq.1&limit=1').then((r) => r?.[0] || {}),
    rest('ia_atend_site?select=slug,nome,tipo,notas_time&ativo=eq.true&order=slug.asc').then((r) => r || []),
    rest('ia_atend_licoes?select=texto&status=eq.aprovada&sdr_id=is.null&order=criada_em.asc&limit=80').then((r) => r || []),
  ]);
  const atual = { regras: cfg.regras_base || '', metodo: cfg.metodo || '', sites };

  const contexto = [
    '# REGRAS (texto atual)', atual.regras,
    '\n# METODO (texto atual)', atual.metodo,
    '\n# DESTINOS (slug · nome · observações atuais)',
    sites.map((s) => `- ${s.slug} · ${s.nome || ''} · ${s.notas_time?.trim() ? JSON.stringify(s.notas_time.trim()) : '(sem observações)'}`).join('\n'),
    '\n# LIÇÕES JÁ APROVADAS (valem pra todos)',
    licoes.length ? licoes.map((l) => `- ${l.texto}`).join('\n') : '(nenhuma)',
  ].join('\n');

  const client = new Anthropic();
  let resp;
  try {
    resp = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: ESQUEMA } },
      system: [
        { type: 'text', text: SISTEMA },
        { type: 'text', text: contexto },
      ],
      messages: [...conversa, { role: 'user', content: pedido }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return res.status(503).json({ error: 'A chave do Claude na Vercel não foi aceita. Confira a ANTHROPIC_API_KEY.' });
    if (e instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'Muitos pedidos agora. Tente de novo em um minuto.' });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: `O Claude não respondeu (${e.status}). Tente de novo.` });
    throw e;
  }
  if (resp.stop_reason === 'refusal') return res.status(200).json({ resposta: 'Não consegui ajudar com esse pedido. Tente escrever de outro jeito.', mudancas: [], recusadas: [], finais: {} });
  const texto = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let saida;
  try { saida = JSON.parse(texto); } catch { return res.status(502).json({ error: 'A resposta veio incompleta. Tente de novo.' }); }

  const v = validar(saida.mudancas, atual);
  return res.status(200).json({
    resposta: String(saida.resposta || ''),
    ...v,
    uso: { entrada: resp.usage?.input_tokens || 0, saida: resp.usage?.output_tokens || 0 },
  });
}

export default comSentry(handler);
