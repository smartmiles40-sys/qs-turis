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
  if (!String(ultima.texto || '').split('\n').every((l) => soEncerramento(l))) return false;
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
