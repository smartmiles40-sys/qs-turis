// api/_iaAtend.js
// -----------------------------------------------------------------------------
// IA DE ATENDIMENTO POR SDR (Bruno, 30/11/2026) — o núcleo.
//
// Fases 1–4 rodam SÓ no simulador (aba "IA de Atendimento"). O núcleo já é
// escrito pra Fase 5 (número real) reaproveitar: quem muda é o CONTEXTO das
// ferramentas (`ctx.modo`), não o cérebro.
//
// O que entra no prompt, nesta ordem:
//   1. regras gerais (ia_atend_config.regras_base, editável na aba)
//   2. método SPIN/BANT (ia_atend_config.metodo, editável)
//   3. a voz do SDR: guia de estilo + números medidos + conversas que agendaram
//   4. lições APROVADAS (do SDR e as de todos)
//   5. a ficha SPIN/BANT do cliente até aqui + data/hora de São Paulo
//
// Dado de viagem NUNCA vem de memória: listar_turmas (cadastro de Expedições ao
// vivo — a vaga vira "com vaga"/"grupo fechado", sem número) e ver_expedicao
// (fichas das LPs em gloria_fontes, editáveis na aba). Quando a ficha e o
// cadastro discordam de data, vale o cadastro.
//
// Agendamento: as mesmas duas ferramentas da Glória (ver_horarios devolve ids,
// agendar_reuniao só aceita um id oferecido). No simulador NADA é marcado.
// -----------------------------------------------------------------------------

import { rest } from './_supabaseAdmin.js';
import { duasOpcoes, lerOpcao, emailValido, porExtenso, marcarReuniao, ehFeriado, instanteEmSP } from './_agenda.js';

/** 'AAAA-MM-DD' em que não existe reunião (fim de semana/feriado) → "no sábado"; senão null. */
export function diaSemReuniao(dia) {
  const [a, m, d] = String(dia).split('-').map(Number);
  const dow = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  if (dow === 6) return 'no sábado';
  if (dow === 0) return 'no domingo';
  if (ehFeriado(instanteEmSP(a, m, d, 12, 0))) return 'em feriado';
  return null;
}

/** Quem marcou, quando a IA marca de verdade (Fase 5, 30/11): vai pro qs_meetings.origem e pra nota. */
export const ORIGEM_IA_ATEND = {
  rotulo: 'IA de atendimento',
  frase: 'Agendada pela IA de atendimento no WhatsApp do SDR',
  quemAgendou: 'A IA de atendimento agendou esta reunião',
  tag: 'ia_atendimento',
};
import { sincronizarSite } from './_iaSite.js';

export const CAMPOS_FICHA = {
  destino_interesse: 'Destino/expedição de interesse',
  produto: 'Tipo de viagem: "expedicao" (viagem em grupo, com data marcada) ou "pacote" (personalizado, data do cliente)',
  situacao: 'S — Situação (quem viaja, experiência, o que despertou)',
  problema: 'P — Problema (o que trava ou preocupa)',
  implicacao: 'I — Implicação (o que perde se adiar/for sozinho)',
  necessidade_solucao: 'N — Necessidade (como seria a viagem ideal)',
  orcamento: 'B — Orçamento (faixa faz sentido?)',
  decisor: 'A — Quem decide / quem vai junto',
  necessidade: 'N — O que espera da viagem',
  momento: 'T — Quando quer viajar / data serve?',
  pessoas: 'Quantas pessoas',
  email: 'E-mail',
  temperatura: 'Temperatura (fria / morna / quente)',
  observacoes: 'Observações',
};

// ── Qualificação mínima antes de agendar (Bruno, 02/12/2026) ──────────────────
// "ela não pode fazer um agendamento direto com a pessoa caso ela não tenha
//  minimamente qualificado ... coletar algumas informações para os closer
//  minimamente conseguirem fazer a reunião".
// Sem isso a IA não recebe horário (ver_horarios) nem marca (agendar_reuniao).
export const MINIMO_PARA_AGENDAR = [
  ['destino_interesse', 'qual destino ou expedição interessa'],
  ['produto', 'se é expedição em grupo (com data) ou pacote personalizado'],
  ['pessoas', 'quantas pessoas vão e quem são (casal, família, sozinho, amigos)'],
  ['momento', 'quando quer viajar (mês, época ou a turma)'],
  ['orcamento', 'se a faixa de investimento faz sentido pra ele (já falou do valor?)'],
];

/** O que ainda falta saber pro especialista conseguir fazer a reunião. */
export function faltaParaAgendar(ficha) {
  const f = ficha || {};
  return MINIMO_PARA_AGENDAR.filter(([k]) => !String(f[k] || '').trim()).map(([, o]) => o);
}

/** "expedicao" | "pacote" | null, do que a IA anotou. */
export function produtoDaFicha(ficha) {
  const t = semAcentoBasico(ficha?.produto);
  if (/pacote|personaliz/.test(t)) return 'pacote';
  if (/expedi|grupo|turma/.test(t)) return 'expedicao';
  return null;
}
/** Fila do rodízio (= filaDoProduto do front): expedição tem fila própria; pacote e "outros" dividem a outra. */
export function filaDaFicha(ficha) { return produtoDaFicha(ficha) === 'expedicao' ? 'expedicao' : 'pacote'; }
function semAcentoBasico(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }

/** Resumo que vai no card do especialista: tudo que a IA descobriu, em linhas. */
export function resumoParaCloser(ficha) {
  const f = ficha || {};
  const linhas = Object.entries(CAMPOS_FICHA)
    .filter(([k]) => k !== 'email' && String(f[k] || '').trim())
    .map(([k, rot]) => `${rot.split(' (')[0].replace(/^[A-Z] — /, '')}: ${String(f[k]).trim()}`);
  return linhas.length ? 'Qualificação feita pela IA no WhatsApp' + '\n' + linhas.join('\n') : null;
}

const SECOES = ['resumo', 'roteiro', 'incluso', 'nao-incluso', 'investimento', 'faq', 'contexto-do-destino', 'por-que-com-a-agencia'];
const MAX_RODADAS = 6;

// ── Utilidades ───────────────────────────────────────────────────────────────

const hojeSP = () => new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date());
const BR = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : null);
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'o SDR';
const q = encodeURIComponent;

/** Nome que a IA usa: "Victor Hugo" fica inteiro; "Yanca Manuella Ruivo" vira "Yanca". */
export function nomeDoSdr(nome) {
  const partes = String(nome || '').trim().split(/\s+/);
  return partes.length === 2 && partes[1].length <= 5 ? partes.join(' ') : partes[0] || 'o SDR';
}

// ── OpenAI ───────────────────────────────────────────────────────────────────

/** gpt-5*, o1/o3/o4: modelos de raciocínio — sem temperature, tokens de saída incluem o raciocínio. */
const ehRaciocinio = (m) => /^(gpt-5|o\d)/i.test(String(m || ''));

export async function chamarOpenAI({ modelo, messages, tools = null, json = false, maxTokens = 900, prazoMs = 45_000 }) {
  const chave = String(process.env.OPENAI_API_KEY || '').trim();
  if (!chave) { const e = new Error('Falta OPENAI_API_KEY na Vercel.'); e.status = 503; e.publico = true; throw e; }
  const corpo = {
    model: modelo,
    messages,
    ...(ehRaciocinio(modelo)
      ? { reasoning_effort: 'low', max_completion_tokens: maxTokens + 3000 }
      : { temperature: 0.6, max_tokens: maxTokens }),
    ...(tools ? { tools, tool_choice: 'auto' } : {}),
    ...(json ? { response_format: { type: 'json_object' } } : {}),
  };
  const t0 = Date.now();
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(Math.max(5_000, prazoMs)),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) {
    const e = new Error(r.status === 401 ? 'A chave da OpenAI foi recusada.' : `OpenAI ${r.status}: ${String(j?.error?.message || '').slice(0, 160)}`);
    e.status = r.status;
    throw e;
  }
  return { msg: j?.choices?.[0]?.message || null, uso: j?.usage || null, ms: Date.now() - t0 };
}

function lerJson(txt) {
  const s = String(txt || '').trim();
  try { return JSON.parse(s); } catch { /* tenta achar o objeto no meio */ }
  const a = s.indexOf('{'); const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* nada */ } }
  return null;
}

// ── Leituras ─────────────────────────────────────────────────────────────────

export async function lerConfig() {
  const rows = await rest('ia_atend_config?select=*&id=eq.1&limit=1');
  const c = rows?.[0];
  if (!c) throw Object.assign(new Error('Falta aplicar a migration 0432 (ia_atend_config vazia).'), { status: 503, publico: true });
  return c;
}

export async function lerSdr(sdrId) {
  const rows = await rest(`qs_users?select=id,name,role,is_active&id=eq.${q(sdrId)}&limit=1`);
  return rows?.[0] || null;
}

export async function lerPerfil(sdrId) {
  const rows = await rest(`ia_atend_perfis?select=*&sdr_id=eq.${q(sdrId)}&limit=1`);
  return rows?.[0] || null;
}

export async function licoesAprovadas(sdrId) {
  return (await rest(`ia_atend_licoes?select=id,texto,sdr_id&status=eq.aprovada&or=(sdr_id.is.null,sdr_id.eq.${q(sdrId)})&order=criada_em.asc&limit=60`)) || [];
}

async function turmas() {
  return (await rest('rpc/ia_atend_turmas', { method: 'POST', body: {} })) || [];
}

// ── Prompt ───────────────────────────────────────────────────────────────────

function blocoVoz(sdrNome, perfil) {
  if (!perfil) return `VOZ DE ${sdrNome.toUpperCase()}\n(Perfil ainda não calculado: escreva curto, simpático e informal, como no WhatsApp.)`;
  const m = perfil.metricas || {};
  const linhas = [`VOZ DE ${sdrNome.toUpperCase()} (medida em ${m.mensagens ?? '?'} mensagens reais dele(a))`];
  if (perfil.estilo) linhas.push(perfil.estilo.trim());
  const num = [];
  if (m.tamanho_mediano) num.push(`balão típico de ~${Math.round(m.tamanho_mediano)} caracteres (raramente passa de ${Math.round(m.tamanho_p90 || 240)})`);
  // 09/12 (Bruno): "respondendo tudo com emojis, fica com cara de IA". A taxa de
  // emoji do SDR não vai mais pro prompt: emoji é quase nunca (e o código corta).
  num.push('emoji: quase nunca (veja a regra de emoji lá embaixo, ela vale mais que o estilo)');
  if (m.pct_quebra_linha != null) num.push(`${m.pct_quebra_linha}% dos balões têm quebra de linha dentro`);
  if (m.pct_espaco_antes_interrogacao >= 15) num.push('costuma escrever com espaço antes do "?" ( ?)');
  if (m.curtas?.length) num.push(`respostas curtas que usa: ${m.curtas.slice(0, 10).map((c) => `"${c.t}"`).join(', ')}`);
  const h = m.habitos;
  if (h?.turnos) {
    num.push(`por resposta manda 1 balão em ${h.baloes_1}% das vezes, 2 em ${h.baloes_2}%, 3 ou mais em ${h.baloes_3mais}% (siga essa proporção)`);
    if (h.pct_ponto_final != null) num.push(h.pct_ponto_final <= 10 ? 'quase nunca põe ponto final no fim do balão' : `põe ponto final em ${h.pct_ponto_final}% dos balões`);
    if (h.pct_exclamacao != null) num.push(`usa "!" em ${h.pct_exclamacao}% dos balões`);
    if (h.pct_pra != null) num.push(h.pct_pra >= 50 ? 'escreve "pra/pro" (não "para")' : h.pct_pra <= 10 ? 'escreve "para" (quase nunca "pra")' : `mistura "pra" e "para" (${h.pct_pra}% "pra")`);
    if (h.pct_vc != null) num.push(h.pct_vc >= 50 ? 'escreve "vc"' : 'escreve "você" por extenso (nunca "vc")');
    if (h.abreviacoes?.length) num.push(`abreviações que usa: ${h.abreviacoes.join(', ')}`);
  }
  if (num.length) linhas.push('Números: ' + num.join('; ') + '.');
  if (perfil.instrucoes?.trim()) linhas.push('Observações do gestor sobre esse SDR: ' + perfil.instrucoes.trim());
  const ex = (perfil.exemplos || []).slice(0, 3);
  if (ex.length) {
    linhas.push('\nCONVERSAS REAIS DELE(A) QUE VIRARAM REUNIÃO (referência de tom e de condução, NUNCA de dados: preços, datas e turmas daqui estão velhos — dado só das ferramentas). Cada linha é um balão; \\n é quebra de linha dentro do balão:');
    ex.forEach((c, i) => {
      linhas.push(`--- exemplo ${i + 1} ---`);
      for (const msg of (c.msgs || []).slice(-18)) linhas.push(`${msg.de === 'cliente' ? 'Cliente' : sdrNome}: ${JSON.stringify(String(msg.t || ''))}`);
    });
  }
  return linhas.join('\n');
}

/**
 * Respostas REAIS do SDR pra mensagens parecidas com a de agora (ia_atend_pares,
 * 0451). É o que mais aproxima o jeito: a IA vê como ele(a) reagiu de verdade.
 */
export function blocoParecidos(sdrNome, pares) {
  const l = (Array.isArray(pares) ? pares : []).filter((p) => p?.cliente && Array.isArray(p.resposta) && p.resposta.length);
  if (!l.length) return '';
  const linhas = [
    `COMO ${sdrNome.toUpperCase()} RESPONDEU DE VERDADE A MENSAGENS PARECIDAS COM ESTA`,
    `Copie o JEITO (tamanho, quantos balões, palavras, se pergunta ou afirma), como se fosse ${sdrNome} escrevendo. Os emojis dos exemplos NÃO: ignore. O CONTEÚDO também não: preço, data, turma e especialista vêm só das ferramentas. [nome], [valor], [data], [hora] marcam dado que foi tirado. Cada item da lista é um balão separado.`,
  ];
  l.slice(0, 6).forEach((p, i) => {
    const tag = p.abertura ? ' (1ª resposta da conversa)' : p.retomada ? ' (cliente voltando depois de um tempo)' : '';
    linhas.push(`--- ${i + 1}${tag} ---`);
    linhas.push(`Cliente: ${JSON.stringify(String(p.cliente).slice(0, 300))}`);
    linhas.push(`${sdrNome}: ${JSON.stringify(p.resposta.map((b) => String(b).slice(0, 300)))}`);
  });
  return linhas.join('\n');
}

function blocoFicha(ficha) {
  const preenchidos = Object.entries(CAMPOS_FICHA).filter(([k]) => ficha?.[k]);
  const vazios = Object.entries(CAMPOS_FICHA).filter(([k]) => !ficha?.[k] && k !== 'observacoes');
  return [
    'FICHA DO CLIENTE ATÉ AQUI',
    preenchidos.length ? preenchidos.map(([k, rot]) => `- ${rot}: ${ficha[k]}`).join('\n') : '- (nada ainda)',
    vazios.length ? `Ainda não sabemos: ${vazios.map(([, rot]) => rot.split(' (')[0]).join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}

/** 09/12: perguntas que já saíram de nós (IA ou SDR) nesta conversa, pra ela não repetir. */
export function perguntasJaFeitas(historico, max = 10) {
  const out = [];
  for (const h of (historico || [])) {
    if (h?.papel === 'cliente') continue;
    for (const p of perguntasDe(h.texto)) if (!out.includes(p)) out.push(p);
  }
  return out.slice(-max);
}

function blocoJaPerguntou(perguntas) {
  if (!perguntas?.length) return '';
  return 'PERGUNTAS QUE JÁ FORAM FEITAS NESTA CONVERSA (não repita nenhuma, nem com outras palavras; se o cliente já respondeu, use a resposta; se não respondeu, responda o que ele disse e só volte nisso bem mais tarde, de outro jeito)\n' +
    perguntas.map((p) => `- ${p}`).join('\n');
}

export function montarPrompt({ config, sdr, perfil, licoes, ficha, cenario = '', parecidos = [], jaPerguntou = [] }) {
  const nome = nomeDoSdr(sdr?.name);
  const troca = (t) => String(t || '').replaceAll('{SDR}', nome);
  return [
    troca(config.regras_base),
    '\n# MÉTODO\n' + troca(config.metodo),
    '\n# ' + blocoVoz(nome, perfil),
    licoes?.length ? '\n# LIÇÕES APRENDIDAS (aprovadas pelo gestor — siga sempre)\n' + licoes.map((l) => `- ${l.texto}`).join('\n') : '',
    '\n# ' + blocoFicha(ficha),
    parecidos?.length ? '\n# ' + blocoParecidos(nome, parecidos) : '',
    '\n# ANTES DE OFERECER HORÁRIO\n' + (faltaParaAgendar(ficha).length
      ? 'O especialista entra na reunião só com o que você descobrir. Ainda falta saber: ' + faltaParaAgendar(ficha).join('; ') + '. Descubra conversando, uma pergunta por vez, no seu jeito (nada de questionário), e salve com salvar_ficha. Só ofereça horário depois disso, mesmo que o cliente peça pra marcar logo: aí diga que já já marca e faça a pergunta que falta. Se o orçamento claramente não cabe, não agende (encerrar).'
      : 'O mínimo pro especialista já está na ficha: pode oferecer horário (ver_horarios). Na hora de marcar, peça o e-mail pro convite.'),
    cenario ? `\n# CONTEXTO DO LEAD\n${cenario}` : '',
    jaPerguntou?.length ? '\n# ' + blocoJaPerguntou(jaPerguntou) : '',
    `\nAgora é ${hojeSP()} (horário de São Paulo).`,
    '\n# RITMO DA CONVERSA (siga sempre)\n' +
      'Quantos balões: ESPELHE o cliente. Mensagem curta ou simples do cliente ("ok", "quanto custa?", "pode ser terça") pede 1 balão curto. Use 2 balões só quando são duas coisas de verdade (responder E perguntar algo à parte); 3 só muito raramente. Na maioria das vezes é 1. Nunca quebre uma frase só pra parecer que mandou mais mensagens.\n' +
      'Tamanho: acompanhe o cliente. Se ele escreve pouco, você escreve pouco.\n' +
      'UMA pergunta por resposta, no máximo. Nunca junte duas ou três perguntas ("faz sentido? quem vai? qual o e-mail?"): escolha a mais importante agora e guarde o resto pra depois.\n' +
      'NUNCA REPITA PERGUNTA (é o que mais entrega que é robô). Antes de perguntar, leia o histórico e a ficha: se o cliente já respondeu, mesmo de outro jeito ("eu e meu marido" já diz quem vai; mandou o e-mail = topou o horário que você ofereceu), não pergunte de novo, siga em frente. Se ele não respondeu a sua última pergunta, não mande a mesma pergunta de novo: responda o que ele disse.\n' +
      'EMOJI: quase nunca. No máximo 1 a cada 4 ou 5 mensagens suas, e só se combinar com o que o cliente escreveu. Nada de ✈️ 💚 😊 ☺️ de enfeite no fim das frases. Esta regra vale mais que o estilo do SDR.\n' +
      'Não comece toda mensagem com "Certo", "Maravilha", "Perfeito", "Entendi" nem com o nome do cliente. Use o nome dele no máximo de vez em quando (não em mensagens seguidas). Vá direto ao assunto, como gente no WhatsApp.\n' +
      'Responda PRIMEIRO o que o cliente perguntou (vaga, preço, data, parcelamento, como funciona). Perguntou se tem vaga: chame listar_turmas e responda antes de qualquer outra coisa. Perguntou de parcelamento, desconto ou forma de pagamento: diga que as formas de pagamento o especialista mostra na reunião (sem prometer nenhuma condição). Nunca ignore a pergunta dele.\n' +
      'Nunca escreva gênero com parênteses ("sozinho(a)", "bem-vindo(a)", "interessado(a)"): reescreva a frase sem gênero ("vai só você ou com mais alguém?"). Nunca escreva [nome], [valor], [data], [hora], [email]: são marcações dos exemplos, não texto.\n' +
      'NADA DE PROMESSA PRA DEPOIS: você só fala quando o cliente escreve, então nunca diga "vou checar", "vou confirmar com o especialista", "te retorno", "te aviso". Responda agora com o que as ferramentas trazem. Se o cliente pede algo que você não resolve (condição especial, assunto fora de viagem), chame passar_para_sdr com o pedido dele no resumo.\n' +
      'HORÁRIO DE REUNIÃO: só de segunda a sexta, das 11h às 17h (Brasília). Nunca proponha, aceite ou prometa sábado, domingo, feriado, manhã cedo ou noite, nem invente horário: só os que ver_horarios devolveu. Antes de dizer "amanhã", confira o dia da semana (sexta + 1 = sábado, não tem). Se o cliente pedir fora disso, explique numa frase que as reuniões são em dia útil das 11h às 17h e ofereça as opções de ver_horarios. Só passe pro SDR se ele recusar todas as opções úteis.\n' +
      'Reunião: só diga "marquei", "agendei" ou "está marcado" depois que agendar_reuniao devolveu marcado. Antes disso, se falta o e-mail, só peça o e-mail ("pra eu deixar marcado, me passa seu e-mail?").\n' +
      'Texto longo: nunca cole o roteiro dia a dia nem listas grandes. Resuma em 2 ou 3 linhas (as cidades e quantos dias) e mande o link da página oficial, que tem o dia a dia completo.\n' +
      'Se a mensagem do cliente aparecer como [mandou uma mensagem que não abre por aqui], diga com naturalidade que não conseguiu ver essa mensagem e peça pra ele mandar escrito. Nunca use palavra técnica (tipo, formato, sistema, unknown).\n' +
      'Saber parar: quando o cliente está só encerrando (agradeceu, "ok", "blz", "valeu", tchau, emoji, figurinha) e não ficou nada pendente do seu lado, NÃO responda: devolva {"baloes": [], "silencio": true}. Responder despedida com outra despedida, ou "de nada" pra um "obrigado", é coisa de robô. Se ele disse "vou pensar" ou "te aviso", no máximo 1 balão curto deixando a porta aberta (sem pressionar), e depois silêncio.\n',
    '\n# FORMATO DA RESPOSTA\nResponda SEMPRE só com JSON: {"baloes": ["balão 1"]} (ou {"baloes": ["balão 1", "balão 2"]} quando precisar de dois; {"baloes": [], "silencio": true} pra não responder), texto exatamente como vai no WhatsApp (pode ter quebra de linha dentro do balão). Nunca use travessão (—), hífen separando frases nem lista com marcador: escreva como gente no WhatsApp, com vírgula, ponto e quebra de linha. Se a conversa acabou do seu lado (passou pro SDR ou encerrou), mande a despedida nos balões.',
  ].filter(Boolean).join('\n');
}

// ── Ferramentas ──────────────────────────────────────────────────────────────

export const FERRAMENTAS = [
  {
    type: 'function',
    function: {
      name: 'listar_turmas',
      description: 'Turmas de expedição à venda agora, com datas e situação ("com vaga" ou "grupo fechado"), e os pacotes sem data fixa. Use antes de falar de qualquer data ou destino.',
      parameters: { type: 'object', properties: { destino: { type: 'string', description: 'Filtro opcional: destino ou região, ex.: "Japão", "Europa". Na dúvida, chame sem filtro.' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ver_expedicao',
      description: 'Detalhes de uma expedição (ficha da página oficial): resumo, roteiro dia a dia, o que está incluso, faixa de investimento, perguntas frequentes. Use o campo "ficha" que veio em listar_turmas.',
      parameters: {
        type: 'object',
        properties: {
          ficha: { type: 'string', description: 'Identificador da ficha, ex.: "islandia", "japao-china".' },
          secoes: { type: 'array', items: { type: 'string', enum: SECOES }, description: 'Quais partes trazer. Padrão: resumo, incluso, investimento.' },
        },
        required: ['ficha'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'salvar_ficha',
      description: 'Registra o que você descobriu do cliente (SPIN/BANT). Mande só os campos novos ou que mudaram, em frases curtas.',
      parameters: {
        type: 'object',
        properties: Object.fromEntries(Object.entries(CAMPOS_FICHA).map(([k, d]) => [k, { type: 'string', description: d }])),
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ver_horarios',
      description: 'Dois horários livres reais pra reunião por vídeo com um especialista. Ofereça exatamente as duas opções devolvidas. Reunião só existe de segunda a sexta, das 11h às 17h (Brasília): nunca peça nem ofereça sábado, domingo, feriado, antes das 11h ou depois das 17h. Se o cliente pedir um dia assim (ex.: "amanhã" numa sexta = sábado), chame mesmo assim com o dia e ela devolve os próximos dias úteis. Só funciona depois que a ficha tem o mínimo pro especialista (destino, tipo de viagem, pessoas, quando, orçamento): salve com salvar_ficha antes. Se faltar algo, ela devolve o que falta.',
      parameters: {
        type: 'object',
        properties: {
          periodo: { type: 'string', enum: ['manha', 'tarde'], description: 'Se o cliente disse que prefere.' },
          dia: { type: 'string', description: 'AAAA-MM-DD, se o cliente pediu um dia.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agendar_reuniao',
      description: 'Marca a reunião no horário que o cliente escolheu. Só aceita um id devolvido por ver_horarios, e precisa do e-mail do cliente (vai o convite).',
      parameters: {
        type: 'object',
        properties: { opcao_id: { type: 'string' }, email: { type: 'string', description: 'E-mail do cliente pro convite.' } },
        required: ['opcao_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'passar_para_sdr',
      description: 'Devolve a conversa pro SDR humano (pedido de pessoa, irritação, pós-venda, assunto fora de viagem, pergunta que você não pode responder).',
      parameters: { type: 'object', properties: { motivo: { type: 'string' }, resumo: { type: 'string', description: 'Resumo pro SDR em 1–2 frases.' } }, required: ['motivo'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'encerrar',
      description: 'Encerra sem agendar: cliente não qualificado (valor não cabe, nenhuma data serve, só daqui a anos) ou pediu pra parar.',
      parameters: { type: 'object', properties: { motivo: { type: 'string' }, resumo: { type: 'string' } }, required: ['motivo'] },
    },
  },
];

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Regi\u00e3o de cada destino \u2014 teste de 30/11: "tem viagem pra Europa?" e ela
// respondeu que n\u00e3o, com It\u00e1lia e Turquia/Gr\u00e9cia \u00e0 venda.
const REGIOES = [
  [/italia|amalfi|turquia|grecia|islandia|portugal|espanha|franca|suica|europa/, 'Europa'],
  [/japao|china|tailandia|vietna|india|asia|bali/, '\u00c1sia'],
  [/egito|marrocos|africa|jordania|dubai/, '\u00c1frica e Oriente M\u00e9dio'],
  [/peru|amazonia|atacama|patagonia|chile|argentina|bolivia|brasil|lencois/, 'Am\u00e9rica do Sul'],
  [/cancun|xcaret|mexico|caribe|cuba/, 'M\u00e9xico e Caribe'],
];
const regiaoDe = (txt) => (REGIOES.find(([re]) => re.test(semAcento(txt))) || [])[1] || null;

/**
 * Executa uma ferramenta. `ctx` = { modo: 'simulacao', estado, ficha, opcoes }
 * — o contexto é MUTADO aqui (ficha, estado, opções oferecidas) e quem chamou
 * decide o que gravar no fim.
 */
export async function executarFerramenta(nome, args, ctx) {
  switch (nome) {
    case 'listar_turmas': {
      const [lista, pacotes] = await Promise.all([
        turmas(),
        rest('ia_atend_site?select=slug,nome,principal->>local,principal->>slogan&ativo=eq.true&tipo=eq.pacote').catch(() => []),
      ]);
      const filtro = semAcento(args?.destino);
      return {
        pacotes_sem_data_fixa: (pacotes || [])
          .filter((p) => !filtro || semAcento(`${p.nome} ${p.local || ''} ${p.slug} ${regiaoDe(`${p.nome} ${p.slug}`) || ''}`).includes(filtro))
          .map((p) => ({ pacote: p.nome, onde: p.local || null, regiao: regiaoDe(`${p.nome} ${p.slug}`), ficha: p.slug, como_funciona: 'Pacote com data escolhida pelo cliente (não é turma em grupo). Preço publicado na ficha.' })),
        turmas: lista
          .filter((t) => !filtro || semAcento(`${t.destino} ${t.nome} ${regiaoDe(`${t.destino} ${t.nome} ${t.slug || ''}`) || ''}`).includes(filtro))
          .map((t) => ({
            turma: t.nome,
            destino: t.destino,
            regiao: regiaoDe(`${t.destino} ${t.nome} ${t.slug || ''}`),
            embarque: BR(t.data_embarque),
            retorno: BR(t.data_retorno),
            situacao: t.vagas > 0 ? 'com vaga' : 'grupo fechado',
            // 08/12: com poucos lugares, "com vaga" pra um casal/família podia virar promessa que não cabe.
            ...(t.vagas > 0 && t.vagas <= 3 ? { atencao: 'Poucos lugares. Se forem 2 ou mais pessoas, NÃO confirme que cabem todos: diga que tem vaga e que o especialista confirma o lugar do grupo na reunião. Nunca diga quantos lugares.' } : {}),
            ficha: t.slug || null,
          })),
        lembrete: 'Nunca diga números de vagas. Datas: valem estas (cadastro), mesmo que a ficha diga outra.',
      };
    }
    case 'ver_expedicao': {
      const slug = String(args?.ficha || '').trim().toLowerCase();
      if (!slug) return { erro: 'Informe a ficha.' };
      const secoes = (Array.isArray(args?.secoes) && args.secoes.length ? args.secoes : ['resumo', 'incluso', 'investimento'])
        .filter((s) => SECOES.includes(s));
      // A página oficial é a fonte. Se faz mais de 30 min que ninguém conferiu,
      // confere agora (barato: só baixa o JS se o nome dele mudou).
      await sincronizarSite({ slugs: [slug] }).catch(() => null);
      const site = (await rest(`ia_atend_site?select=secoes,notas_time,lido_em,nome,url&slug=eq.${q(slug)}&limit=1`))?.[0];
      const partes = [];
      const faltando = [];
      for (const s of secoes) {
        if (site?.secoes?.[s]) partes.push(site.secoes[s]);
        else faltando.push(s);
      }
      // O que a página não mostra (expedição esgotada mostra só o básico) cai
      // na ficha antiga de agosto — marcada como antiga pra IA não cravar detalhe.
      let antigas = [];
      if (faltando.length) {
        const velho = slug === 'japao-outubro' ? 'japao' : slug === 'japao-marco' ? 'japao-china' : slug;
        antigas = (await rest(`gloria_fontes?select=secao,conteudo&ativo=eq.true&slug=eq.${q(velho)}&secao=in.(${faltando.map(q).join(',')})`)) || [];
      }
      if (!partes.length && !antigas.length) return { erro: `Não achei "${slug}" no site nem nas fichas. Use o campo "ficha" de listar_turmas.` };
      const datas = (await turmas()).filter((t) => t.slug === slug)
        .map((t) => `${t.nome}: ${BR(t.data_embarque)} a ${BR(t.data_retorno)} (${t.vagas > 0 ? 'com vaga' : 'grupo fechado'})`);
      return {
        ficha: slug,
        ...(site?.url ? { pagina_oficial: site.url, sobre_o_link: 'Pode mandar este link quando o cliente pedir material, PDF ou "tudo por escrito" (é a página com roteiro e incluso).' } : {}),
        fonte: site?.lido_em ? `página oficial, conferida em ${new Date(site.lido_em).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : 'ficha antiga',
        turmas_atuais: datas,
        aviso: 'Se a página trouxer data diferente de turmas_atuais, vale turmas_atuais. Preço: use exatamente os números daqui.',
        conteudo: partes.join('\n\n').slice(0, 7000),
        ...(antigas.length ? { texto_antigo: { aviso: 'Ficha de AGOSTO (a página atual não mostra esta parte): use só pra dar uma ideia geral e diga que o especialista confirma os detalhes.', conteudo: antigas.map((r) => r.conteudo).join('\n\n').slice(0, 3000) } } : {}),
        ...(site?.notas_time?.trim() ? { observacoes_do_time: site.notas_time.trim() } : {}),
      };
    }
    case 'salvar_ficha': {
      const novo = {};
      for (const k of Object.keys(CAMPOS_FICHA)) {
        const v = typeof args?.[k] === 'string' ? args[k].trim() : '';
        if (v) novo[k] = v.slice(0, 400);
      }
      ctx.ficha = { ...(ctx.ficha || {}), ...novo };
      return { ok: true, salvos: Object.keys(novo) };
    }
    case 'ver_horarios': {
      const falta = faltaParaAgendar(ctx.ficha);
      if (falta.length) {
        return { ok: false, falta, recado: 'Ainda não dá pra oferecer horário: o especialista precisa saber disso antes da reunião. Descubra conversando, uma coisa por vez e sem cara de formulário, salve com salvar_ficha e só depois chame ver_horarios de novo. Não diga ao cliente que existe essa trava.' };
      }
      // 08/12: mesma fila do agendamento do SDR (expedição ou pacote), só closer que aceita agendamento, no expediente dele.
      // 11/12 (Bruno): ela pediu horário pra sábado e pra domingo ("amanhã" numa
      // sexta) e, sem nada nesses dias, largava o cliente pro SDR. Agora dia fora
      // do expediente nem é consultado, e dia/período sem vaga cai nos próximos
      // horários livres — ela oferece o que existe em vez de desistir.
      const fila = filaDaFicha(ctx.ficha);
      const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(args?.dia || '')) ? String(args.dia) : null;
      const periodo = args?.periodo || null;
      const foraDoExpediente = dia ? diaSemReuniao(dia) : null;
      let r = foraDoExpediente ? { ok: false, motivo: 'sem_horario' } : await duasOpcoes({ periodo, dia, fila });
      let recado = null;
      if (!r.ok && r.motivo !== 'sem_closer' && (dia || periodo)) {
        r = await duasOpcoes({ periodo: null, dia: null, fila });
        recado = foraDoExpediente
          ? `Não existe reunião ${foraDoExpediente}: só de segunda a sexta, das 11h às 17h (Brasília). Diga isso numa frase curta e ofereça exatamente estas opções.`
          : 'Nesse dia/período não tem horário livre. Diga isso numa frase curta e ofereça exatamente estas opções, que são as próximas livres.';
      }
      if (!r.ok) return { ok: false, motivo: r.motivo === 'sem_closer' ? 'Nenhum especialista com agenda.' : 'Sem horário livre nos próximos dias. Passe para o SDR.' };
      ctx.opcoes = r.opcoes.map((o) => o.id);
      return {
        ok: true, especialista: r.closer?.nome, opcoes: r.opcoes.map((o) => ({ id: o.id, quando: o.quando })),
        ...(recado ? { recado } : {}),
        regra: 'Ofereça só estas opções. Nunca sugira sábado, domingo, feriado, antes das 11h ou depois das 17h.',
      };
    }
    case 'agendar_reuniao': {
      const id = String(args?.opcao_id || '');
      if (!(ctx.opcoes || []).includes(id)) return { ok: false, erro: 'Esse id não foi oferecido. Chame ver_horarios e use um dos ids devolvidos.' };
      const op = lerOpcao(id);
      const email = String(args?.email || ctx.ficha?.email || '').trim();
      const falta = faltaParaAgendar(ctx.ficha);
      if (falta.length) return { ok: false, falta, erro: 'Falta qualificar antes de marcar. Descubra isso, salve com salvar_ficha e chame ver_horarios de novo.' };
      if (!email) return { ok: false, erro: 'Peça o e-mail do cliente pra mandar o convite da reunião e chame agendar_reuniao de novo com ele.' };
      if (email && !emailValido(email)) return { ok: false, erro: 'E-mail parece inválido; confirme com o cliente.' };
      if (email) ctx.ficha = { ...(ctx.ficha || {}), email };
      // Fase 5: no número de verdade, marca na agenda dos closers (a mesma função do autoagendamento).
      if (ctx.modo === 'real') {
        if (!op || !ctx.lead) return { ok: false, erro: 'Opção inválida. Chame ver_horarios de novo.' };
        const f = ctx.ficha || {};
        const produto = produtoDaFicha(f);
        const temp = semAcentoBasico(f.temperatura).match(/quente|morn|fri/)?.[0];
        const m = await marcarReuniao({
          lead: ctx.lead, opcao: op, email: email || null,
          titulo: f.destino_interesse ? `${produto === 'pacote' ? 'Pacote' : 'Expedição'} ${String(f.destino_interesse).slice(0, 60)}` : null,
          resumo: resumoParaCloser(f), origem: ORIGEM_IA_ATEND,
          produto, temperatura: temp ? { quente: 'quente', morn: 'morno', fri: 'frio' }[temp] : null,
          fila: filaDaFicha(f),
        });
        if (!m.ok) {
          ctx.opcoes = [];
          const recado = {
            horario_ocupado: 'Esse horário acabou de ser preenchido. Chame ver_horarios de novo e ofereça as novas opções.',
            cedo_demais: 'Esse horário ficou perto demais. Chame ver_horarios de novo.',
          }[m.motivo] || 'Não consegui marcar agora. Passe para o SDR (passar_para_sdr) dizendo que ele confirma o horário.';
          return { ok: false, motivo: m.motivo, recado };
        }
        ctx.reuniao = { id: m.meeting_id || m.meeting?.id || null, link: m.link || null, avisos: m.avisos || [] };
      }
      ctx.estado = 'agendou';
      ctx.desfecho = { tipo: 'agendou', quando: op ? porExtenso(op.quando) : null, quando_iso: op?.quando?.toISOString?.() || null, email: email || null, simulado: ctx.modo === 'simulacao' };
      // 08/12 (Bruno): o link do Meet vai na confirmação do WhatsApp, não só no convite por e-mail.
      const link = ctx.reuniao?.link || null;
      return {
        ok: true, marcado: true, quando: ctx.desfecho.quando, sem_email: !email,
        ...(link ? { link_da_reuniao: link, recado: 'Confirme o dia e a hora e mande este link do Google Meet na mensagem (copie exatamente). Diga que o convite também foi pro e-mail.' } : {}),
        observacao: ctx.modo === 'simulacao' ? 'Simulação: nada foi gravado na agenda real (no WhatsApp de verdade o link do Meet vai junto).' : undefined,
      };
    }
    case 'passar_para_sdr':
      ctx.estado = 'transferiu';
      ctx.desfecho = { tipo: 'transferiu', motivo: String(args?.motivo || '').slice(0, 300), resumo: String(args?.resumo || '').slice(0, 600) };
      return { ok: true, proximo: 'Último balão: diga com naturalidade que já já responde com calma por aqui (você mesmo, sem dizer que é outra pessoa). Não faça mais perguntas e não diga que vai continuar agora.' };
    case 'encerrar':
      ctx.estado = 'encerrada';
      ctx.desfecho = { tipo: 'encerrada', motivo: String(args?.motivo || '').slice(0, 300), resumo: String(args?.resumo || '').slice(0, 600) };
      return { ok: true, proximo: 'Despeça-se com carinho e deixe a porta aberta.' };
    default:
      return { erro: 'Ferramenta desconhecida.' };
  }
}

// ── Guarda de saída ──────────────────────────────────────────────────────────

const VAZAMENTO = /\b(listar_turmas|ver_expedicao|salvar_ficha|ver_horarios|agendar_reuniao|passar_para_sdr|encerrar\(|tool_call|unknown|system prompt|as instruções|minhas instruções|we need to|the user|json)\b/i;
const NUMERO_DE_VAGA = /\b(\d+|uma|duas|três|tres|poucas|últimas|ultimas)\s+(vagas?|lugares?)\b|\bvagas?\s+(restantes|sobrando)\b|\b(restam|sobraram|faltam)\s+\d+/i;

const SAUDACAO = /^(ol[aá]|oi+e?|oie|opa|boa (tarde|noite)|bom dia)(?=[\s!,.?😊☺️]|$)[^\n]{0,30}$/iu;
const APRESENTACAO = /^[^\n]{0,25}\b(sou|aqui [eé]) (o|a) [^\n]{1,30}\bse tu for\b[^\n]{0,40}$/i;

/** Depois da 1ª resposta, tira "Oi, tudo bem? / Sou a X, da Se Tu For…" do começo
 *  (teste de 30/11: ela se reapresentava em toda mensagem). */
export function semReapresentar(baloes, avisos) {
  const saida = [];
  let cortou = false;
  for (const [i, b] of baloes.entries()) {
    if (i > 1) { saida.push(b); continue; }
    const linhas = String(b).split('\n');
    while (linhas.length && (SAUDACAO.test(linhas[0].trim()) || APRESENTACAO.test(linhas[0].trim()) || (cortou && !linhas[0].trim()))) { linhas.shift(); cortou = true; }
    const t = linhas.join('\n').trim();
    if (t) saida.push(t);
  }
  if (cortou) avisos.push('Tirei a reapresentação ("Oi, sou…"): ela só se apresenta na primeira mensagem.');
  return saida.length ? saida : baloes;
}

/** Bruno, 30/11: "está indo nas mensagens com '-' e isso deixa muito na cara que
 *  é IA". Tira travessão/hífen solto e marcador de lista; não mexe em palavra
 *  com hífen (bem-vinda) nem em horário/data. Faixa "R$ 40.000 - R$ 46.000" vira "a". */
export function semTravessao(t) {
  return String(t)
    .replace(/^[ \t]*[-–—•·*][ \t]+/gm, '')
    .replace(/(\d)(?:[ \t]*[–—][ \t]*|[ \t]+-[ \t]+)(?=(R\$[ \t]?)?\d)/g, '$1 a ')
    .replace(/[ \t]*[–—][ \t]*/g, ', ')
    .replace(/[ \t]+-[ \t]+/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/^,\s*/gm, '');
}

/** 08/12: os exemplos reais da SDR vêm com [nome]/[valor]… no lugar do dado. O modelo às vezes
 *  copiava a marcação ("Entendi, [nome], as turmas…"). Tira a marcação e a vírgula que sobra. */
const MARCACAO = /\[(?:nome|valor|data|hora|e-?mail|n[úu]mero|telefone|link|cidade|destino)\]/gi;
export function semMarcacao(t) {
  return String(t)
    .replace(new RegExp(',?[ \\t]*' + MARCACAO.source + '[ \\t]*(?=[,!?.])', 'gi'), '')
    .replace(new RegExp('[ \\t]*' + MARCACAO.source, 'gi'), '')
    .replace(/,\s*,/g, ',')
    .replace(/ +([,!?.])/g, '$1');
}
/** "sozinho(a)" e afins: tira o "(a)" de gênero, que entrega que é robô. */
export function semGeneroParenteses(t) {
  return String(t)
    .replace(/\bsozinh[oa]\s*\((?:a|o)\)/gi, 'só')
    .replace(/\b([A-Za-zÀ-ÿ-]+?)o\s*\(a\)/g, '$1o')
    .replace(/\b([A-Za-zÀ-ÿ-]+?)\(a\)/g, '$1');
}
function palavras(t) {
  return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 1);
}
/** Balão que repete quase tudo de um balão anterior ("Já já respondo…" duas vezes). */
function repete(anteriores, b) {
  const pb = palavras(b);
  if (pb.length < 3) return false;
  return anteriores.some((a) => {
    const pa = new Set(palavras(a));
    return pb.filter((w) => pa.has(w)).length / pb.length >= 0.8;
  });
}

// ── 09/12 (Bruno): "emoji em tudo", "repetiu a mesma pergunta", cara de IA ──

const EMOJI_SRC = '(?:\\p{Regional_Indicator}{2}|\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier}|\\u200D\\p{Extended_Pictographic})*\\uFE0F?)';
const TEM_EMOJI = new RegExp(EMOJI_SRC, 'u');
export const temEmoji = (t) => TEM_EMOJI.test(String(t || ''));

/** Tira os emojis. `manterUm`: deixa só o primeiro (o resto some). */
export function semEmoji(t, { manterUm = false } = {}) {
  let ficou = !manterUm;
  return String(t)
    .replace(new RegExp(`[ \\t]*${EMOJI_SRC}`, 'gu'), (m, pos, tudo) => {
      if (!ficou) { ficou = true; return m; }
      // 10/12: "GRU✈️Bangkok" virava "GRUBangkok". Emoji grudado entre duas palavras vira seta.
      const antes = tudo[pos - 1] || '';
      const depois = tudo.slice(pos + m.length).replace(/^️/, '').charAt(0);
      if (!/^[ \t]/.test(m) && /[\p{L}\p{N}]/u.test(antes) && /[\p{L}\p{N}]/u.test(depois)) return ' → ';
      return '';
    })
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// semAcento já existe lá em cima (mesma coisa).

/** Nome do cliente como vocativo ("Certo Ana Laura, …", "Perfeito Joana") quando
 *  ele já apareceu nas nossas últimas mensagens: some. A 1ª vez pode. */
export function semNomeRepetido(t, nome, anteriores = []) {
  const cheio = String(nome || '').trim().replace(/\s+/g, ' ');
  if (cheio.length < 3) return String(t);
  const nomes = [...new Set([cheio, cheio.split(' ')[0]])].filter((n) => n.length >= 3).sort((a, b) => b.length - a.length);
  const recentes = anteriores.slice(-3).map(semAcento);
  if (!recentes.some((a) => nomes.some((n) => a.includes(semAcento(n))))) return String(t);
  let s = String(t);
  for (const n of nomes) {
    s = s.replace(new RegExp(`[ \\t]*,?[ \\t]*(?<![\\p{L}])${escRe(n)}(?![\\p{L}])(?=[ \\t]*(?:[,!?.…]|\\n|$))`, 'giu'), '');
  }
  return s.replace(/^[ \t]*,[ \t]*/gm, '').replace(/,[ \t]*([,!?.])/g, '$1').replace(/[ \t]+$/gm, '');
}

const ABERTURA = /^(?:ah,?\s+)?(?:certo|certinho|maravilha|perfeito|entendi|combinado|[óo]timo|show|legal|beleza|ok|que bom|que legal|que bacana|que [óo]timo)(?:[ \t]*[,!.…]+[ \t]*|[ \t]*\n+[ \t]*|[ \t]*$)/i;
const COMECA_COM_ABERTURA = /^(?:ah,?\s+)?(?:certo|certinho|maravilha|perfeito|entendi|combinado|[óo]timo|show|legal|beleza|ok|que bom|que legal|que bacana|que [óo]timo)\b/i;
const maiuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Certo…", "Maravilha…" no começo de toda mensagem: se a nossa anterior já
 *  abriu assim, esta vai direto ao assunto. */
export function semAberturaRepetida(t, anteriores = []) {
  const ultimas = anteriores.slice(-2).map((a) => String(a || '').trim());
  if (!ultimas.some((a) => COMECA_COM_ABERTURA.test(a))) return String(t);
  const s = String(t).trim();
  const sem = s.replace(ABERTURA, '').trim();
  return sem ? maiuscula(sem) : s;
}

const PARADAS = new Set('que voce voces vc pra para pro com uma uns umas um de do da dos das essa esse esses essas isso esta este ja mais tem ter por ou eu me te seu sua seus suas os as no na nos nas em se ai aqui entao bem mesmo tudo vai vou quer posso pode gostaria ne ate como qual quais'.split(' '));
function chave(t) {
  return palavras(semEmoji(t)).filter((w) => w.length > 2 && !PARADAS.has(w));
}
/** Frases que terminam em "?" (cada uma separada). */
export function perguntasDe(texto) {
  return String(texto || '').split('\n')
    .flatMap((l) => l.match(/[^.!?…]+[.!?…]*/g) || [])
    .map((f) => f.trim())
    .filter((f) => f.endsWith('?') && f.length > 3);
}
/** A pergunta nova é quase a mesma de uma que já fizemos? */
export function perguntaRepetida(nova, feitas = []) {
  const n = chave(nova);
  if (n.length < 2) return false;
  return feitas.some((f) => {
    const s = new Set(chave(f));
    return s.size >= 2 && n.filter((w) => s.has(w)).length / n.length >= 0.6;
  });
}
/** Tira do balão as perguntas que já fizemos nesta conversa. */
function semPerguntaRepetida(b, feitas, avisos) {
  if (!feitas.length) return b;
  const linhas = String(b).split('\n').map((l) => {
    const frases = l.match(/[^.!?…]+[.!?…]*\s*/g) || [l];
    return frases.filter((f) => {
      const ff = f.trim();
      if (!ff.endsWith('?') || !perguntaRepetida(ff, feitas)) return true;
      avisos.push(`Pergunta repetida tirada: "${ff.slice(0, 120)}"`);
      return false;
    }).join('').trimEnd();
  });
  return linhas.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * anteriores: textos NOSSOS desta conversa (IA ou SDR), do mais antigo pro mais novo.
 * ultimoCliente: o que o cliente acabou de mandar. nomeCliente: pra não repetir o nome.
 */
export function limparBaloes(baloes, { jaFalou = false, anteriores = [], ultimoCliente = '', nomeCliente = '' } = {}) {
  // Emoji: no máximo 1, e só se as nossas 4 últimas não tinham nenhum E o cliente usou.
  const podeUmEmoji = !anteriores.slice(-4).some(temEmoji) && temEmoji(ultimoCliente);
  let jaUsouEmoji = false;
  const antes = baloes.map((b) => String(b || ''));
  baloes = antes.map((b) => {
    let t = semGeneroParenteses(semMarcacao(semTravessao(b)));
    const manterUm = podeUmEmoji && !jaUsouEmoji && temEmoji(t);
    t = semEmoji(t, { manterUm });
    if (manterUm) jaUsouEmoji = true;
    return semNomeRepetido(t, nomeCliente, anteriores);
  });
  const avisos = [];
  if (antes.some(temEmoji) && baloes.join('') !== antes.join('')) {
    const tirados = antes.join('').match(new RegExp(EMOJI_SRC, 'gu'))?.length || 0;
    if (tirados > (jaUsouEmoji ? 1 : 0)) avisos.push(`Tirei ${tirados - (jaUsouEmoji ? 1 : 0)} emoji(s): no máximo 1 de vez em quando.`);
  }
  const saida = [];
  if (jaFalou) baloes = semReapresentar(baloes.map((b) => String(b || '').trim()).filter(Boolean), avisos);
  // Abertura repetida ("Certo…", "Maravilha…") e pergunta que já fizemos.
  if (jaFalou && baloes.length) {
    const b0 = semAberturaRepetida(baloes[0], anteriores);
    if (b0 !== String(baloes[0]).trim()) avisos.push('Tirei o "Certo/Maravilha" do começo: a mensagem anterior já abria assim.');
    baloes[0] = b0;
  }
  const feitas = perguntasJaFeitas(anteriores.map((texto) => ({ papel: 'ia', texto })), 12);
  if (feitas.length) {
    const avisosRep = [];
    const semRep = baloes.map((b) => semPerguntaRepetida(b, feitas, avisosRep));
    // Se tirar a pergunta esvazia tudo, manda como estava (calar seria pior).
    if (semRep.some((b) => b.trim())) { baloes = semRep; avisos.push(...avisosRep); }
    else if (semRep.length) avisos.push('A resposta era só uma pergunta repetida; mandei assim mesmo.');
  }
  for (const b of baloes) {
    const t = String(b || '').trim();
    if (!t) continue;
    if (VAZAMENTO.test(t)) { avisos.push(`Balão barrado (vazava instrução): "${t.slice(0, 120)}"`); continue; }
    if (NUMERO_DE_VAGA.test(t)) { avisos.push(`Balão barrado (citava quantidade de vagas): "${t.slice(0, 120)}"`); continue; }
    if (repete(saida, t)) { avisos.push(`Balão repetido tirado: "${t.slice(0, 120)}"`); continue; }
    saida.push(t);
  }
  // 10/12 (Gabriela, roteiro dia a dia): cortar o 4º balão em diante perdia o
  // conteúdo e o cliente ficava com "Dia 1, Dia 2" e mais nada. Agora o que passa
  // de 3 vai junto no 3º; se ficar grande demais, corta no fim de um parágrafo e
  // avisa (`cortouTexto`) pra quem chamou pôr o link da página no lugar do resto.
  let cortouTexto = false;
  if (saida.length > 3) {
    avisos.push(`Juntei ${saida.length - 2} balões no último: no máximo 3 por resposta.`);
    saida.splice(2, saida.length - 2, saida.slice(2).join('\n\n'));
  }
  const final = saida.map((t) => {
    if (t.length <= TETO_BALAO) return t;
    cortouTexto = true;
    const corte = t.slice(0, TETO_BALAO);
    const fim = Math.max(corte.lastIndexOf('\n\n'), corte.lastIndexOf('\n'));
    return (fim > TETO_BALAO * 0.4 ? corte.slice(0, fim) : corte.replace(/[^.!?\n]*$/, '')).trim() || corte.trim();
  });
  if (cortouTexto) avisos.push('Texto longo demais pro WhatsApp: cortei no fim de um parágrafo.');
  return { baloes: final, avisos, cortouTexto };
}

const TETO_BALAO = 1200;

// ── 10/12: revisão da resposta antes de mandar (conversas reais de 08–10/12) ──

/** "marquei", "está marcado", "reunião confirmada"… sem a reunião ter sido marcada. */
const FINGIU_MARCAR = /\b(marquei|agendei|reservei|deixei (?:marcad|agendad|reservad)\w*|(?:j[áa] )?(?:est[áa]|ficou|foi) (?:marcad|agendad|confirmad)\w*)/i;
/** 11/12: oferecer/aceitar reunião em fim de semana ou fora das 11h–17h. Frase com "não" ("não temos no sábado") passa. */
const DIA_SEM_REUNIAO = /\b(s[áa]bado|domingo|feriado)\b/i;
const HORA_CITADA = /(?<!\p{L})(?:[àa]s?|das|pras?)\s+(\d{1,2})\s*(?:h(?!\p{L})|:\d{2}|horas?(?!\p{L}))/giu;
export function foraDoHorarioDeReuniao(texto) {
  for (const f of String(texto || '').split(/(?<=[.!?\n])/)) {
    if (!/reuni|hor[áa]rio|marc|agend|especialista|chamada|call|conversa|amanh/i.test(f)) continue;
    if (/\bn[ãa]o\b|\bs[óo] de segunda|\bdias? [úu]te?is\b/i.test(f)) continue;
    if (DIA_SEM_REUNIAO.test(f)) return f.trim();
    for (const m of f.matchAll(HORA_CITADA)) { const h = Number(m[1]); if (h < 11 || h > 17) return f.trim(); }
  }
  return null;
}

/** "vou checar com o especialista", "te retorno assim que…": promessa que ninguém cumpre. */
const PROMESSA = /\b(?:vou|irei|deixa eu|preciso|vamos)\s+(?:s[óo]\s+)?(?:checar|verificar|confirmar|consultar|perguntar|conferir|ver)\b[^.!?\n]{0,60}?\b(?:especialista|time|equipe|agenda|possibilidade|disponibilidade|retorno|te (?:aviso|falo|retorno|confirmo))|\bte (?:retorno|dou (?:um )?retorno|aviso|confirmo)\b[^.!?\n]{0,30}?\b(?:j[áa]|em breve|logo|depois|assim que|mais tarde)/i;

const DESTINOS_RE = new RegExp('\\b(' + [
  'tail[âa]ndia', 'jap[ãa]o', 'china', 'isl[âa]ndia', 'peru', 'egito', 'turquia', 'gr[ée]cia', 'it[áa]lia', 'amalfi',
  'amaz[ôo]nia', 'marrocos', '[íi]ndia', 'vietn[ãa]', 'bali', 'portugal', 'espanha', 'fran[çc]a', 'su[íi][çc]a', 'europa',
  '[áa]sia', 'atacama', 'patag[ôo]nia', 'chile', 'argentina', 'bol[íi]via', 'len[çc][óo]is', 'canc[úu]n', 'xcaret', 'm[ée]xico',
  'caribe', 'cuba', 'dubai', 'jord[âa]nia', '[áa]frica',
].join('|') + ')', 'i');

/** Assuntos que a IA pergunta e o cliente costuma responder sem ser perguntado. */
const TEMAS_RESPONDIDOS = [
  {
    tema: 'quem vai junto',
    pergunta: /sozinh|com (?:mais )?algu[ée]m|quantas pessoas|quem (?:vai|viaja)|acompanhad|vai com quem|mais algu[ée]m|vem algu[ée]m/i,
    resposta: /\b(?:eu e|com (?:o |a )?(?:meu|minha)|marido|esposa|esposo|namorad|noiv|amig|filh|m[ãa]e|pai\b|irm[ãa]|fam[íi]lia|casal|sozinh|s[óo] eu|somos \d|\d+ (?:pessoas|adultos)|adultos|crian[çc]a)/i,
  },
  {
    tema: 'destino',
    pergunta: /qual (?:o )?(?:destino|expedi)|destino ou expedi|pra onde|que destino|(?:destino|expedi[çc][ãa]o) (?:voc[êe]s? )?tem interesse/i,
    resposta: DESTINOS_RE,
  },
  {
    tema: 'quando quer viajar',
    pergunta: /quando (?:voc|pretend|gostari|quer|vai|v[ãa]o)|m[êe]s ou [ée]poca|previs[ãa]o de quando|qual [ée]poca|que m[êe]s/i,
    resposta: /\b(?:janeiro|fevereiro|mar[çc]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|ano que vem|pr[óo]ximo ano|f[ée]rias|carnaval|natal|r[ée]veillon|\d{1,2}\/\d{1,2})\b/i,
  },
];
/** A mensagem automática do formulário ("acabei de preencher o formulário da Expedição X 2027") não responde "quando". */
const MSG_DO_FORMULARIO = /acabei de preencher o formul[áa]rio/i;

/** Perguntas da resposta sobre algo que o cliente JÁ disse. Devolve [{ tema, pergunta, disse }]. */
export function perguntasJaRespondidas(baloes, historico = []) {
  const doCliente = (historico || []).filter((h) => h?.papel === 'cliente').map((h) => String(h.texto || ''));
  const achados = [];
  for (const p of perguntasDe((baloes || []).join('\n'))) {
    for (const t of TEMAS_RESPONDIDOS) {
      if (!t.pergunta.test(p)) continue;
      const fala = doCliente.flatMap((c) => c.split('\n')).find((l) => t.resposta.test(l) && !(t.tema === 'quando quer viajar' && MSG_DO_FORMULARIO.test(l)));
      if (fala) { achados.push({ tema: t.tema, pergunta: p, disse: fala.trim().slice(0, 120) }); break; }
    }
  }
  return achados;
}

/**
 * O que está errado na resposta, em recados pro modelo refazer (1 vez).
 * baloes: o que ela quer mandar; ctx: estado depois das ferramentas; historico: a conversa.
 */
export function problemasDaResposta(baloes, { ctx = {}, historico = [] } = {}) {
  const texto = (baloes || []).map((b) => String(b || '')).join('\n');
  const probs = [];
  if (!texto.trim()) return probs;
  if (ctx.estado !== 'agendou' && FINGIU_MARCAR.test(texto)) {
    probs.push('Você escreveu que a reunião está marcada, mas ela NÃO foi marcada (agendar_reuniao não rodou com sucesso). Se o cliente já escolheu o horário e você tem o e-mail, chame agendar_reuniao agora. Se falta o e-mail, só peça o e-mail ("pra eu deixar marcado"), sem dizer que marcou.');
  }
  if (ctx.estado !== 'transferiu' && PROMESSA.test(texto)) {
    probs.push('Você prometeu checar, confirmar ou dar retorno depois, mas ninguém vai fazer isso por você (você só responde quando o cliente escreve). Ou responda agora com o que as ferramentas trazem, ou, se o pedido foge do que você pode resolver (condição especial, assunto fora de viagem), chame passar_para_sdr com o pedido do cliente no resumo. Horário de reunião: só os de ver_horarios (dia útil, 11h às 17h).');
  }
  const fora = ctx.estado !== 'agendou' ? foraDoHorarioDeReuniao(texto) : null;
  if (fora) {
    probs.push(`Você ofereceu ou aceitou reunião fora do horário ("${fora.slice(0, 120)}"). Reunião só de segunda a sexta, das 11h às 17h (Brasília), e só nos horários que ver_horarios devolveu. Chame ver_horarios e ofereça as opções dela; se o cliente pediu fim de semana ou noite, explique numa frase que as reuniões são em dia útil das 11h às 17h.`);
  }
  for (const a of perguntasJaRespondidas(baloes, historico)) {
    probs.push(`O cliente já respondeu sobre ${a.tema} ("${a.disse}"). Não pergunte "${a.pergunta}": use a resposta dele (salve com salvar_ficha) e siga para o próximo assunto.`);
  }
  if ((baloes || []).length > 3 || texto.length > TETO_BALAO * 1.5) {
    probs.push('Ficou longo demais pro WhatsApp. Não cole roteiro dia a dia nem listas grandes: resuma em 2 ou 3 linhas e mande o link da página oficial (pagina_oficial de ver_expedicao), que tem tudo. No máximo 3 balões.');
  }
  return probs;
}

/** Corta as frases que batem com `re` (ex.: "marquei para segunda…"). */
function semFrases(baloes, re) {
  return baloes.map((b) => String(b).split('\n').map((l) => (l.match(/[^.!?…]+[.!?…]*\s*/g) || [l]).filter((f) => !re.test(f)).join('').trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim()).filter(Boolean);
}

/**
 * Última barreira, se mesmo refeita a resposta ainda tem o problema. MUTA ctx
 * (promessa vira passagem pro SDR, pra promessa virar tarefa de alguém).
 */
export function corrigirResposta(baloes, { ctx = {}, historico = [] } = {}) {
  const avisos = [];
  let out = [...baloes];
  if (ctx.estado !== 'agendou' && FINGIU_MARCAR.test(out.join('\n'))) {
    out = semFrases(out, FINGIU_MARCAR);
    const temEmail = !!String(ctx.ficha?.email || '').trim();
    if (!temEmail && (ctx.opcoes || []).length && !/e-?mail/i.test(out.join('\n'))) out.push('Me passa seu e-mail? É pra onde vai o convite da reunião');
    avisos.push('Tirei "marquei/está marcado": a reunião não tinha sido marcada.');
  }
  if (ctx.estado !== 'transferiu' && ctx.estado !== 'agendou' && PROMESSA.test(out.join('\n'))) {
    const frase = (out.join('\n').match(new RegExp(`[^.!?\\n]*(?:${PROMESSA.source})[^.!?\\n]*`, 'i')) || [''])[0].trim();
    ctx.estado = 'transferiu';
    ctx.desfecho = { tipo: 'transferiu', motivo: 'a IA disse ao cliente que ia checar algo: confira e responda', resumo: frase.slice(0, 300) };
    avisos.push(`Ela prometeu checar algo ("${frase.slice(0, 100)}"): passei pro SDR, que recebe a tarefa.`);
  }
  const rep = perguntasJaRespondidas(out, historico);
  if (rep.length) {
    const cortado = semFrases(out, new RegExp(rep.map((a) => escRe(a.pergunta)).join('|')));
    if (cortado.join('').replace(/[^\p{L}]/gu, '').length >= 12) {
      out = cortado;
      avisos.push(...rep.map((a) => `Tirei a pergunta sobre ${a.tema}: o cliente já tinha dito "${a.disse.slice(0, 60)}".`));
    }
  }
  return { baloes: out, avisos };
}

// ── O agente ─────────────────────────────────────────────────────────────────

/** Respostas reais do SDR pra mensagens parecidas (falhou = segue sem). */
export async function paresParecidos({ sdrId, historico, situacao }) {
  if (!sdrId || !Array.isArray(historico) || !historico.length) return [];
  const ultima = historico[historico.length - 1];
  if (ultima?.papel !== 'cliente') return [];
  const texto = String(ultima.texto || '').split('\n').filter((l) => !/^\(mensagem mandada .* depois da anterior\)$/.test(l.trim())).join('\n').slice(0, 500);
  const sit = situacao || (historico.some((h) => h.papel !== 'cliente') ? 'andamento' : 'nova');
  try {
    const r = await rest('rpc/ia_atend_pares_parecidos', { method: 'POST', body: { p_sdr: sdrId, p_texto: texto, p_situacao: sit, p_n: 6 }, timeoutMs: 6000 });
    return Array.isArray(r) ? r : [];
  } catch (e) {
    console.warn('[ia-atend] pares parecidos falhou', String(e?.message || e).slice(0, 160));
    return [];
  }
}

/**
 * historico: [{ papel: 'cliente'|'ia', texto }] em ordem (a última é do cliente).
 * Devolve { baloes, ctx, chamadas: [{ nome, args, resultado }], avisos, uso, ms }.
 */
export async function rodarAgente({ config, sdr, perfil, licoes, historico, ctx, cenario = '', situacao = null, prazoMs = 50_000 }) {
  const t0 = Date.now();
  const prazo = t0 + prazoMs;
  const parecidos = await paresParecidos({ sdrId: sdr?.id, historico, situacao });
  const jaPerguntou = perguntasJaFeitas(historico, 10);
  const sistema = montarPrompt({ config, sdr, perfil, licoes, ficha: ctx.ficha || {}, cenario, parecidos, jaPerguntou });
  const messages = [{ role: 'system', content: sistema }];
  for (const h of historico.slice(-40)) {
    // Cliente pode mandar vários balões seguidos: viram uma mensagem só, um por linha.
    if (h.papel === 'cliente') messages.push({ role: 'user', content: String(h.texto) });
    else messages.push({ role: 'assistant', content: JSON.stringify({ baloes: Array.isArray(h.baloes) && h.baloes.length ? h.baloes : String(h.texto).split(/\n{2,}/) }) });
  }
  const chamadas = [];
  const uso = { entrada: 0, saida: 0 };
  let final = null;
  // 10/12: a resposta pronta passa por uma revisão (fingiu marcar, prometeu checar,
  // perguntou o que o cliente já disse, texto enorme). Achou problema: refaz 1 vez.
  let refez = 0;
  const avisosRevisao = [];

  for (let rodada = 0; rodada <= MAX_RODADAS + refez; rodada++) {
    const restante = prazo - Date.now();
    const podeFerramenta = rodada < MAX_RODADAS + refez && restante > 15_000;
    const { msg, uso: u } = await chamarOpenAI({
      modelo: config.modelo,
      messages,
      tools: podeFerramenta ? FERRAMENTAS : null,
      json: !podeFerramenta,
      maxTokens: 900,
      prazoMs: Math.max(8_000, restante - 2_000),
    });
    uso.entrada += u?.prompt_tokens || 0;
    uso.saida += u?.completion_tokens || 0;
    if (!msg) break;
    const tcs = podeFerramenta && Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!tcs.length) {
      final = msg.content;
      if (!refez && prazo - Date.now() > 12_000) {
        const jj = lerJson(final);
        const rascunho = Array.isArray(jj?.baloes) ? jj.baloes : String(final || '').split(/\n{2,}/);
        const probs = problemasDaResposta(rascunho, { ctx, historico });
        if (probs.length) {
          refez = 1;
          avisosRevisao.push(`Refeita antes de enviar: ${probs.map((p) => p.split('.')[0]).join(' / ').slice(0, 300)}`);
          messages.push({ role: 'assistant', content: final || '' });
          messages.push({ role: 'system', content: 'REVISE ANTES DE MANDAR (o cliente ainda NÃO viu a resposta acima):\n' + probs.map((p) => `- ${p}`).join('\n') + '\nEscreva a resposta de novo, no mesmo formato JSON. Pode chamar ferramenta se precisar.' });
          continue;
        }
      }
      break;
    }
    messages.push({ role: 'assistant', content: msg.content || null, tool_calls: tcs });
    for (const c of tcs) {
      let args = {};
      try { args = JSON.parse(c.function?.arguments || '{}'); } catch { /* vazio */ }
      let resultado;
      try { resultado = await executarFerramenta(c.function?.name, args, ctx); }
      catch (e) { resultado = { erro: `Falhou: ${String(e?.message || e).slice(0, 120)}` }; }
      chamadas.push({ nome: c.function?.name, args, resultado });
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(resultado).slice(0, 8000) });
    }
  }

  const j = lerJson(final);
  let brutos = Array.isArray(j?.baloes) ? j.baloes : String(final || '').split(/\n{2,}/);
  if (!j && /^\s*\{/.test(String(final || ''))) brutos = [];
  // 02/12: ela pode decidir NÃO responder (cliente só encerrando).
  const silencio = j?.silencio === true && !brutos.some((b) => String(b || '').trim());
  if (silencio) return { baloes: [], silencio: true, ctx, chamadas, avisos: ['Ficou em silêncio: o cliente estava só encerrando a conversa.'], uso, ms: Date.now() - t0, prompt: sistema };
  const anteriores = historico.filter((h) => h.papel !== 'cliente').map((h) => String(h.texto || ''));
  const limpo = limparBaloes(brutos, {
    jaFalou: anteriores.length > 0,
    anteriores,
    ultimoCliente: String(historico[historico.length - 1]?.texto || ''),
    nomeCliente: ctx.lead?.first_name || ctx.lead?.full_name || ctx.nomeCliente || '',
  });
  const avisos = [...avisosRevisao, ...limpo.avisos];
  // Última barreira: o que a revisão não resolveu, o código resolve.
  const corr = corrigirResposta(limpo.baloes, { ctx, historico });
  const baloes = corr.baloes;
  avisos.push(...corr.avisos);
  // Texto cortado por tamanho: o resto está na página oficial — vai o link.
  if (limpo.cortouTexto && baloes.length) {
    const link = chamadas.map((c) => c.resultado?.pagina_oficial).find(Boolean);
    if (link && !baloes.some((b) => b.includes(link))) {
      baloes[baloes.length - 1] += `\n\nO resto está aqui, dia a dia: ${link}`;
      avisos.push('Coloquei o link da página no lugar do texto cortado.');
    }
  }
  // Passou pro SDR: o último recado não pode puxar assunto nem dizer "vou seguir
  // aqui com você" (teste de 30/11, cliente bravo). Corta frases com pergunta ou
  // promessa de continuar; se não sobrar nada, recado padrão.
  if (ctx.estado === 'transferiu' && baloes.length) {
    const frases = baloes.join('\n\n').split(/(?<=[.!?…])\s+/);
    const fica = frases.filter((f) => !/\?|continuar|seguir|me conta|posso te ajudar/i.test(f)).join(' ').trim();
    // 08/12: se ela já disse "já já", não emenda o recado padrão (saía repetido).
    const novo = /j[áa] j[áa]/i.test(fica) ? fica : `${fica ? fica + '\n\n' : ''}Já já te respondo com calma por aqui`;
    if (novo !== baloes.join('\n\n')) { avisos.push('Ajustei o recado de passagem pro SDR (sem pergunta nem "vou continuar").'); baloes.splice(0, baloes.length, ...novo.split(/\n{2,}/)); }
  }
  // Marcou e o link do Meet não saiu (o modelo esqueceu ou mexeu nele): vai no fim do último balão.
  const linkMeet = ctx.estado === 'agendou' ? ctx.reuniao?.link : null;
  if (linkMeet && !baloes.some((b) => b.includes(linkMeet))) {
    if (baloes.length) baloes[baloes.length - 1] += `\n\nLink da reunião (Google Meet): ${linkMeet}`;
    else baloes.push(`Link da reunião (Google Meet): ${linkMeet}`);
    avisos.push('Coloquei o link do Meet na confirmação.');
  }
  if (!baloes.length) avisos.push('A IA não produziu resposta utilizável nesta vez.');
  return { baloes, ctx, chamadas, avisos, uso, ms: Date.now() - t0, prompt: sistema };
}

// ── Fase 1: a voz do SDR ─────────────────────────────────────────────────────

export async function recalcularPerfil(sdrId, { forcarEstilo = false } = {}) {
  const [config, sdr, atual] = await Promise.all([lerConfig(), lerSdr(sdrId), lerPerfil(sdrId)]);
  if (!sdr) throw Object.assign(new Error('SDR não encontrado.'), { status: 404, publico: true });
  const amostra = await rest('rpc/ia_atend_amostra_sdr', { method: 'POST', body: { p_sdr: sdrId, p_dias: 90 }, timeoutMs: 25_000 });
  const { amostra: msgs = [], exemplos = [], ...metricas } = amostra || {};
  // 0451: banco de "cliente disse → SDR respondeu" + hábitos finos de escrita.
  let pares = [];
  try {
    await rest('rpc/ia_atend_montar_pares', { method: 'POST', body: { p_sdr: sdrId, p_dias: 120 }, timeoutMs: 60_000 });
    metricas.habitos = await rest('rpc/ia_atend_habitos', { method: 'POST', body: { p_sdr: sdrId }, timeoutMs: 15_000 });
    pares = (await rest(`ia_atend_pares?select=cliente,resposta&sdr_id=eq.${encodeURIComponent(sdrId)}&order=em.desc&limit=80`)) || [];
  } catch (e) {
    console.warn('[ia-atend] pares/hábitos falharam', String(e?.message || e).slice(0, 160));
  }
  const nome = nomeDoSdr(sdr.name);

  let estilo = atual?.estilo || '';
  const manterEstilo = atual?.estilo_travado && !forcarEstilo;
  if (!manterEstilo && msgs.length >= 30) {
    const { msg } = await chamarOpenAI({
      modelo: config.modelo_revisor,
      json: true,
      maxTokens: 1400,
      messages: [
        { role: 'system', content: 'Você é um analista de atendimento comercial por WhatsApp. Escreve guias de estilo objetivos, em português do Brasil.' },
        {
          role: 'user',
          content: [
            `Abaixo estão mensagens reais que ${nome} (SDR de uma agência de viagens em grupo) mandou para clientes no WhatsApp, com números medidos e conversas que terminaram em reunião agendada.`,
            'Escreva um GUIA DE ESTILO para uma IA escrever exatamente como essa pessoa: 10 a 16 tópicos curtos e concretos.',
            'Cubra: como cumprimenta, como reage ao que o cliente diz, tamanho e ritmo dos balões, emojis (quais e quando), expressões e gírias típicas, como faz perguntas, como apresenta preço/valor, como conduz pro agendamento, como lida com objeção, o que ela NÃO faz.',
            'Cite expressões literais entre aspas. Não invente nada que não esteja nos dados. Não inclua dados de clientes (nomes, telefones).',
            'PROIBIDO no guia: preços, valores, datas, nomes de turmas, nomes de especialistas ou horários concretos (estão velhos e a IA pega esses dados de outra fonte). Descreva o JEITO, não o conteúdo — ex.: "ancora o que está incluso antes de dizer a faixa", sem o número.',
            'Cada mensagem abaixo está entre aspas como string JSON: \\n é quebra de linha dentro do mesmo balão (descreva isso como quebra de linha, não como barra).',
            'Responda em JSON: {"estilo": "- tópico 1\\n- tópico 2 ..."}',
            '\nNÚMEROS:\n' + JSON.stringify(metricas),
            '\nMENSAGENS (amostra aleatória):\n' + msgs.slice(0, 160).map((m) => `• ${JSON.stringify(String(m).slice(0, 260))}`).join('\n'),
            pares.length ? '\nCLIENTE DISSE → ' + nome.toUpperCase() + ' RESPONDEU (cada item da lista é um balão; repare em como REAGE ao que o cliente diz):\n' + pares.slice(0, 60).map((p) => `• Cliente: ${JSON.stringify(String(p.cliente).slice(0, 200))}\n  ${nome}: ${JSON.stringify(p.resposta)}`).join('\n') : '',
            '\nCONVERSAS QUE VIRARAM REUNIÃO:\n' + exemplos.slice(0, 3).map((c, i) => `--- ${i + 1} ---\n` + (c.msgs || []).map((x) => `${x.de === 'cliente' ? 'Cliente' : nome}: ${JSON.stringify(String(x.t))}`).join('\n')).join('\n'),
          ].join('\n'),
        },
      ],
    });
    const j = lerJson(msg?.content);
    if (j?.estilo) estilo = String(j.estilo).trim().slice(0, 4000);
  }

  const linha = {
    sdr_id: sdrId,
    metricas,
    exemplos: exemplos.slice(0, 6),
    mensagens_base: metricas.mensagens || 0,
    estilo,
    calculado_em: new Date().toISOString(),
    atualizado_em: new Date().toISOString(),
  };
  await rest('ia_atend_perfis?on_conflict=sdr_id', { method: 'POST', body: linha, prefer: 'resolution=merge-duplicates,return=minimal' });
  await rest('ia_atend_revisoes', { method: 'POST', body: { sdr_id: sdrId, tipo: 'perfil', resumo: { mensagens: metricas.mensagens, exemplos: exemplos.length, estilo_mantido: !!manterEstilo } }, prefer: 'return=minimal' });
  return { ...linha, estilo_mantido: !!manterEstilo };
}

// ── Fase 4: aprendizado ──────────────────────────────────────────────────────

/** Da correção humana no simulador → texto de lição (o gestor revisa antes de salvar). */
export async function proporLicao({ sdrNome, contexto, respostaIa, correcao, comentario = '' }) {
  const config = await lerConfig();
  const { msg } = await chamarOpenAI({
    modelo: config.modelo_revisor,
    json: true,
    maxTokens: 500,
    messages: [
      { role: 'system', content: 'Você transforma correções de um gestor comercial em regras curtas e gerais para uma IA de atendimento por WhatsApp. Português do Brasil.' },
      {
        role: 'user',
        content: [
          `A IA (escrevendo como ${sdrNome}) respondeu de um jeito e o gestor corrigiu.`,
          'Escreva UMA lição: uma regra curta (até 2 frases), no imperativo, que valha para situações parecidas (não só para este cliente), explicando o que fazer em vez do erro.',
          'Responda em JSON: {"licao": "..."}',
          `\nCONVERSA ANTES:\n${contexto}`,
          `\nRESPOSTA DA IA:\n${respostaIa}`,
          `\nCOMO O GESTOR DISSE QUE DEVERIA SER:\n${correcao}`,
          comentario ? `\nCOMENTÁRIO DO GESTOR:\n${comentario}` : '',
        ].join('\n'),
      },
    ],
  });
  const j = lerJson(msg?.content);
  return String(j?.licao || '').trim().slice(0, 500);
}

/**
 * O REVISOR: olha as conversas reais recentes do SDR (as que agendaram × as
 * que esfriaram/perderam) e propõe lições novas. Elas nascem PENDENTES — só
 * entram no prompt quando alguém aprova na aba.
 */
export async function rodarRevisor(sdrId, { dias = 7 } = {}) {
  const [config, sdr, perfil] = await Promise.all([lerConfig(), lerSdr(sdrId), lerPerfil(sdrId)]);
  if (!sdr) throw Object.assign(new Error('SDR não encontrado.'), { status: 404, publico: true });
  const nome = nomeDoSdr(sdr.name);
  const conversas = (await rest('rpc/ia_atend_conversas_revisor', { method: 'POST', body: { p_sdr: sdrId, p_dias: dias, p_limite: 16 }, timeoutMs: 25_000 })) || [];
  const existentes = (await rest(`ia_atend_licoes?select=texto,status&or=(sdr_id.is.null,sdr_id.eq.${q(sdrId)})&status=in.(pendente,aprovada,rejeitada)&order=criada_em.desc&limit=80`)) || [];

  const agendou = conversas.filter((c) => c.desfecho === 'agendou').length;
  if (conversas.length < 4) {
    const resumo = { conversas: conversas.length, agendou, licoes: 0, motivo: 'poucas conversas no período' };
    await rest('ia_atend_revisoes', { method: 'POST', body: { sdr_id: sdrId, tipo: 'revisor', resumo }, prefer: 'return=minimal' });
    return resumo;
  }

  const texto = conversas.map((c, i) => [
    `=== Conversa ${i + 1} — desfecho: ${c.desfecho}${c.motivo_perda ? ` (motivo: ${c.motivo_perda})` : ''} ===`,
    ...(c.msgs || []).map((x) => `${x.de === 'cliente' ? 'Cliente' : nome}: ${JSON.stringify(String(x.t))}`),
  ].join('\n')).join('\n\n');

  const { msg } = await chamarOpenAI({
    modelo: config.modelo_revisor,
    json: true,
    maxTokens: 1500,
    prazoMs: 80_000,
    messages: [
      { role: 'system', content: 'Você é um coach de vendas consultivas (SPIN e BANT) que treina uma IA de atendimento por WhatsApp de uma agência de viagens em grupo. Português do Brasil.' },
      {
        role: 'user',
        content: [
          `Abaixo, conversas reais recentes de ${nome}: as que viraram reunião ("agendou") e as que esfriaram ou foram perdidas.`,
          'Compare: o que nas conversas que agendaram fez a diferença, e o que nas que esfriaram/perderam poderia ter sido feito diferente?',
          'Proponha de 0 a 4 LIÇÕES para a IA que escreve como esse SDR. Cada lição: regra curta no imperativo (até 2 frases), geral (vale para outros clientes), acionável, baseada em evidência das conversas.',
          'NÃO repita nem reformule lições que já existem (lista abaixo). NÃO proponha nada que contrarie as regras fixas: nunca citar número de vagas nem criar urgência; nunca dar preço fechado, desconto ou parcelamento.',
          'Se não houver nada novo e sólido, devolva lista vazia.',
          'JSON: {"licoes": [{"texto": "...", "porque": "evidência em 1 frase", "conversa": <número da conversa>}]}',
          `\nLIÇÕES QUE JÁ EXISTEM:\n${existentes.map((l) => `- [${l.status}] ${l.texto}`).join('\n') || '(nenhuma)'}`,
          perfil?.estilo ? `\nESTILO ATUAL DO SDR:\n${perfil.estilo}` : '',
          `\nCONVERSAS:\n${texto.slice(0, 60_000)}`,
        ].join('\n'),
      },
    ],
  });
  const j = lerJson(msg?.content);
  const novas = (Array.isArray(j?.licoes) ? j.licoes : [])
    .map((l) => ({ texto: String(l?.texto || '').trim().slice(0, 500), porque: String(l?.porque || '').slice(0, 400), conversa: Number(l?.conversa) || null }))
    .filter((l) => l.texto.length >= 15)
    .slice(0, 4);

  if (novas.length) {
    await rest('ia_atend_licoes', {
      method: 'POST',
      prefer: 'return=minimal',
      body: novas.map((l) => ({
        sdr_id: sdrId,
        texto: l.texto,
        origem: 'revisor',
        status: 'pendente',
        evidencia: {
          porque: l.porque,
          lead_id: l.conversa ? conversas[l.conversa - 1]?.lead_id ?? null : null,
          desfecho: l.conversa ? conversas[l.conversa - 1]?.desfecho ?? null : null,
          dias,
        },
      })),
    });
  }
  const resumo = { conversas: conversas.length, agendou, licoes: novas.length };
  await rest('ia_atend_revisoes', { method: 'POST', body: { sdr_id: sdrId, tipo: 'revisor', resumo }, prefer: 'return=minimal' });
  return resumo;
}

export { primeiroNome };
