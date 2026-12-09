// api/_iaHorario.js — horário de atendimento da IA (30/11/2026). Puro: testado
// em tests/ia/horario.test.ts e espelhado na tela (src/components/sdr/iaAtendimento/horario.ts).
//
// horario = { dias: [0..6] (0 = domingo), inicio: "HH:MM", fim: "HH:MM" }
// inicio > fim = atravessa a meia-noite (ex.: 19:00 → 08:00): o "dia" é o do começo.
// dias_inteiros (opcional, 09/12) = dias em que ela atende 24 h, além da janela (ex.: sáb e dom).

const min = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Dia da semana (0–6) e minuto do dia em São Paulo. */
export function agoraEmSP(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const dia = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { dia, minuto: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

export function dentroDoHorario(horario, d = new Date()) {
  const dias = Array.isArray(horario?.dias) ? horario.dias.map(Number) : [];
  const ini = min(horario?.inicio);
  const fim = min(horario?.fim);
  if (!dias.length && !(horario?.dias_inteiros || []).length) return false;
  if (ini == null || fim == null) return false;
  const { dia, minuto } = agoraEmSP(d);
  const inteiros = Array.isArray(horario?.dias_inteiros) ? horario.dias_inteiros.map(Number) : [];
  if (inteiros.includes(dia)) return true;
  if (ini === fim) return dias.includes(dia); // dia inteiro
  if (ini < fim) return dias.includes(dia) && minuto >= ini && minuto < fim;
  const ontem = (dia + 6) % 7;
  return (dias.includes(dia) && minuto >= ini) || (dias.includes(ontem) && minuto < fim);
}
