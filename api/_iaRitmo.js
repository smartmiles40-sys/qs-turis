// api/_iaRitmo.js
// -----------------------------------------------------------------------------
// O RITMO da IA de atendimento no WhatsApp (Bruno, 02/12/2026):
//   "entender quando o lead está encerrando a conversa para ela não responder
//    mais, responder com pausas de tempo para parecer mais real também entre as
//    mensagens próprias de 1 e 2".
//
// Funções puras (testadas em tests/iaRitmo.test.ts). Quem usa: _iaAtendVivo.js.
// -----------------------------------------------------------------------------

// Só agradecimento / ok / despedida / emoji — nada que peça resposta.
// FORA de propósito: "bom dia"/"boa tarde" (no dia seguinte é RECOMEÇO) e
// "vou pensar"/"te aviso" (aí vale uma resposta curta, quem decide é o modelo).
const PALAVRAS_DE_FIM = [
  'ok', 'okay', 'okk+', 'blz', 'beleza', 'certo', 'certinho', 'combinado', 'fechado', 'show', 'top', 'perfeito',
  'otimo', 'ótimo', 'massa', 'legal', 'entendi', 'entendido', 'ta', 'tá', 'tá bom', 'ta bom', 'tabom', 'ta certo', 'tá certo',
  'sim', 'ss', 'aham', 'uhum', 'isso', 'pode ser', 'tranquilo', 'de boa', 'tudo certo', 'ah ta', 'ah tá', 'joia', 'jóia',
  'obrigad[oa]', 'obg', 'brigad[oa]', 'muito obrigad[oa]', 'valeu', 'vlw', 'agradeço', 'grat[oa]', 'gratidão',
  'tchau', 'até mais', 'ate mais', 'até logo', 'ate logo', 'até', 'abraço', 'abraços', 'bjs', 'beijos',
  'tenha um bom dia', 'uma boa noite', 'um abraço', 'disponha', 'de nada', 'por nada', 'amém', 'amem', 'deus abençoe',
  'pela atenção', 'pela atencao', 'pelas informações', 'pelas informacoes', 'pela ajuda', 'por tudo', 'viu', 'mesmo', 'demais', 'muito', 'tbm', 'também', 'tambem', 'pra você', 'pra vc', 'pra ti',
];
const FIM_RE = new RegExp(`^(?:(?:${PALAVRAS_DE_FIM.join('|')})(?:\\s+(?:${PALAVRAS_DE_FIM.join('|')}))*)$`, 'i');

/** A mensagem do cliente é SÓ encerramento (agradeceu, ok, tchau, emoji…)? */
export function soEncerramento(texto) {
  const t = String(texto || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|‍|️/gu, ' ')
    .replace(/\b(k{2,}|ha(ha)+|rs+|kk)\b/g, ' ')
    .replace(/[!.,;:…~*_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return true; // só emoji / figurinha / reação
  if (t.includes('?')) return false;
  if (t.length > 60) return false;
  return FIM_RE.test(t);
}

/**
 * O cliente está encerrando e não ficou nada pendente do nosso lado?
 * `historico` = [{ papel: 'cliente'|'ia', texto }] (último = cliente).
 * Só fica calada se a NOSSA última mensagem não fez pergunta: "ok" depois de
 * "posso te mandar o roteiro?" é resposta, não despedida — aí o modelo decide.
 */
export function clienteEncerrando(historico) {
  const h = Array.isArray(historico) ? historico : [];
  const ultima = h[h.length - 1];
  if (!ultima || ultima.papel !== 'cliente') return false;
  const nossa = [...h].reverse().find((x) => x.papel !== 'cliente');
  if (!nossa) return false; // a conversa nem começou: "oi" sozinho é começo, não fim
  // A marca de tempo "(mensagem mandada 3 dias depois…)" não conta como fala.
  const linhas = String(ultima.texto || '').split('\n').filter((l) => !/^\(mensagem mandada .* depois da anterior\)$/.test(l.trim()));
  if (!linhas.every((l) => soEncerramento(l))) return false;
  const fimDaNossa = String(nossa.texto || '').trim().split('\n').filter(Boolean).slice(-2).join(' ');
  return !fimDaNossa.includes('?');
}

const limitar = (n, min, max) => Math.max(min, Math.min(max, n));

/**
 * Quanto tempo uma pessoa leva pra digitar `texto` no celular (~5 letras por
 * segundo, com um pouco de variação). `sorte` 0..1 (teste passa fixo).
 */
export function tempoDeDigitar(texto, sorte = Math.random()) {
  const n = String(texto || '').length;
  return Math.round(limitar(900 + n * 190 * (0.85 + sorte * 0.3), 2500, 14_000));
}

/** Pausa ANTES do 1º balão, descontando o tempo que ela já passou pensando. */
export function pausaAntesDoPrimeiro(texto, jaPassouMs, sorte = Math.random()) {
  return Math.max(0, tempoDeDigitar(texto, sorte) - Math.max(0, jaPassouMs || 0));
}

/** Pausa entre um balão e o próximo: o tempo de digitar o próximo + um respiro. */
export function pausaEntreBaloes(proximo, sorte = Math.random()) {
  return tempoDeDigitar(proximo, sorte) + Math.round(600 + sorte * 1200);
}

// ── Contexto: conversa nova, em andamento ou RETOMADA (02/12) ───────────────
// "Ela consegue ter um contexto das mensagens que já foram trocadas? ... e
//  entender se a pessoa está retomando as conversas ou é uma conversa nova"

const HORA = 3600_000;
export const PAUSA_RETOMADA_MS = 12 * HORA;   // parada há 12 h ou mais = retomando

/** "há 3 dias", "há 5 horas", "há 2 semanas", "há 1 mês". */
export function haQuanto(ms) {
  const h = Math.round(ms / HORA);
  if (h < 24) return `há ${Math.max(1, h)} hora${h > 1 ? 's' : ''}`;
  const d = Math.round(ms / (24 * HORA));
  if (d < 14) return `há ${d} dia${d > 1 ? 's' : ''}`;
  if (d < 60) return `há ${Math.round(d / 7)} semanas`;
  const m = Math.round(d / 30);
  return `há ${m} ${m > 1 ? 'meses' : 'mês'}`;
}

/**
 * `msgs` = linhas de qs_wa_messages em ordem (mais antiga → mais nova), com
 * direction e sent_at. A "rajada" atual = as mensagens do cliente no fim.
 * Devolve { tipo: 'nova'|'andamento'|'retomando', pausaMs, ultimaEm, anteriores }.
 */
export function situacaoDaConversa(msgs) {
  const l = (Array.isArray(msgs) ? msgs : []).filter((m) => m?.sent_at);
  let i = l.length - 1;
  while (i >= 0 && l[i].direction === 'in') i--;
  // Começo da rajada atual = primeira 'in' depois da última 'out'.
  const inicioRajada = l[i + 1];
  const antes = l.slice(0, i + 1);
  if (!antes.length) {
    // Só mensagens do cliente: nova, a não ser que ele já tivesse falado há muito tempo.
    const ins = l.filter((m) => m.direction === 'in');
    if (ins.length >= 2) {
      // procura uma pausa grande dentro das mensagens dele
      for (let k = ins.length - 1; k > 0; k--) {
        const gap = new Date(ins[k].sent_at) - new Date(ins[k - 1].sent_at);
        if (gap >= PAUSA_RETOMADA_MS) return { tipo: 'retomando', pausaMs: gap, ultimaEm: ins[k - 1].sent_at, anteriores: k, semResposta: true };
      }
    }
    return { tipo: 'nova', pausaMs: 0, ultimaEm: null, anteriores: 0 };
  }
  const ultima = antes[antes.length - 1];
  const pausaMs = Math.max(0, new Date(inicioRajada?.sent_at || Date.now()) - new Date(ultima.sent_at));
  return {
    tipo: pausaMs >= PAUSA_RETOMADA_MS ? 'retomando' : 'andamento',
    pausaMs,
    ultimaEm: ultima.sent_at,
    anteriores: antes.length,
  };
}

/** Marca de tempo que vai no começo de uma fala do cliente depois de uma pausa grande. */
export function marcaDePausa(gapMs) {
  return gapMs >= PAUSA_RETOMADA_MS ? `(mensagem mandada ${haQuanto(gapMs).replace('há ', '')} depois da anterior)\n` : '';
}
