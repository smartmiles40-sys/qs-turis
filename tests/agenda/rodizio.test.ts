// Rodízio 1 pra 1 (0505): alterna, pula quem tem reunião no horário e devolve a vez.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { escolherNoHorario, ordemDaFila, type AgendamentoDaFila, type DadosDoTime } from "@/lib/qs/closerAgenda";
import type { Meeting, SdrUser } from "@/components/sdr/types";

const bruno = { id: "b", name: "Bruno Matheus" } as SdrUser;
const talita = { id: "t", name: "Talita Carvalho" } as SdrUser;

function linha(closer: string, fila: "expedicao" | "pacote", min: number): AgendamentoDaFila {
  return {
    id: `${closer}-${min}`, criado_em: new Date(2026, 11, 8, 9, min).toISOString(), fila, closer_id: closer,
    closer_nome: closer, da_vez_id: closer, da_vez_nome: closer, motivo: "Era a vez", agendado_por: "SDR",
    lead_nome: "x", reuniao_em: null, status: "agendada", anterior: false,
  };
}

const amanha15 = (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(15, 0, 0, 0); return d; })();

function dados(meetings: Partial<Meeting>[] = []): DadosDoTime {
  const availability = [bruno, talita].flatMap((c) =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ closer_id: c.id, weekday, start_time: "07:00:00", end_time: "23:00:00" }))
  );
  return {
    closers: [bruno, talita], configs: [], availability: availability as DadosDoTime["availability"],
    blocks: [], meetings: meetings as Meeting[], reserva: new Set(),
  };
}

describe("rodízio 1 pra 1", () => {
  it("alterna: quem recebeu o último vai pro fim", () => {
    const o = ordemDaFila([bruno, talita], [linha("b", "expedicao", 1)], "expedicao");
    expect(o.map((p) => p.id)).toEqual(["t", "b"]);
  });

  it("filas separadas: pacote não mexe na de expedição", () => {
    const linhas = [linha("b", "expedicao", 1), linha("t", "pacote", 2), linha("t", "pacote", 3)];
    expect(ordemDaFila([bruno, talita], linhas, "expedicao")[0].id).toBe("t");
    expect(ordemDaFila([bruno, talita], linhas, "pacote")[0].id).toBe("b");
  });

  it("da vez ocupado no horário → vai pro outro, e o da vez segue primeiro", () => {
    const ordem = ordemDaFila([bruno, talita], [linha("b", "expedicao", 1)], "expedicao").map((p) => p.id);
    const ocupada = { id: "m1", closer_id: "t", status: "agendada" as const, scheduled_at: amanha15.toISOString(), duration_min: 60 };
    const v = escolherNoHorario(dados([ocupada]), amanha15, 60, { ordem });
    expect(v?.id).toBe("b");
    expect(v?.daVezId).toBe("t");
    expect(v?.motivo).toMatch(/Talita.*reunião/);
    // Bruno recebeu 2, Talita 0 → Talita é a próxima (compensa).
    const depois = ordemDaFila([bruno, talita], [linha("b", "expedicao", 1), linha("b", "expedicao", 2)], "expedicao");
    expect(depois[0].id).toBe("t");
  });

  it("livre → vai pra quem é a vez", () => {
    const v = escolherNoHorario(dados(), amanha15, 60, { ordem: ["t", "b"] });
    expect(v).toMatchObject({ id: "t", motivo: "Era a vez" });
  });
});
