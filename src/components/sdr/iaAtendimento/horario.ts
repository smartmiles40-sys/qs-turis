// src/components/sdr/iaAtendimento/horario.ts — espelho de api/_iaHorario.js (mesma regra, pra tela dizer "agora: atendendo").
export interface Horario { dias: number[]; inicio: string; fim: string; dias_inteiros?: number[] }

export const DIAS_CURTOS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const min = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function agoraEmSP(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { dia, minuto: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

export function dentroDoHorario(h: Horario | null | undefined, d = new Date()): boolean {
  const dias = Array.isArray(h?.dias) ? h!.dias.map(Number) : [];
  const ini = min(h?.inicio ?? "");
  const fim = min(h?.fim ?? "");
  if (!dias.length && !(h?.dias_inteiros ?? []).length) return false;
  if (ini == null || fim == null) return false;
  const { dia, minuto } = agoraEmSP(d);
  if (ini === fim) return dias.includes(dia);
  if (ini < fim) return dias.includes(dia) && minuto >= ini && minuto < fim;
  const ontem = (dia + 6) % 7;
  return (dias.includes(dia) && minuto >= ini) || (dias.includes(ontem) && minuto < fim);
}

export function horarioPorExtenso(h: Horario | null | undefined): string {
  const inteiros = [1, 2, 3, 4, 5, 6, 0].filter((d) => (h?.dias_inteiros ?? []).includes(d));
  const extraInteiros = inteiros.length ? ` + ${inteiros.map((d) => DIAS_CURTOS[d]).join(" e ")} o dia inteiro` : "";
  if (!h?.dias?.length) return inteiros.length ? `${inteiros.map((d) => DIAS_CURTOS[d]).join(" e ")} o dia inteiro` : "nenhum dia escolhido";
  const ord = [1, 2, 3, 4, 5, 6, 0].filter((d) => h.dias.includes(d));
  const dias = ord.length === 7 ? "todos os dias" : ord.join(",") === "1,2,3,4,5" ? "segunda a sexta" : ord.map((d) => DIAS_CURTOS[d]).join(", ");
  if (h.inicio === h.fim) return `${dias}, o dia inteiro`;
  return `${dias}, das ${h.inicio} às ${h.fim}${(min(h.inicio) ?? 0) > (min(h.fim) ?? 0) ? " (vira a noite)" : ""}${extraInteiros}`;
}
