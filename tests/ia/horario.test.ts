// Horário da IA de atendimento (0436): api/_iaHorario.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dentroDoHorario } from "../../api/_iaHorario.js";

const SP = (s: string) => new Date(`${s}-03:00`);
const comercial = { dias: [1, 2, 3, 4, 5], inicio: "08:00", fim: "20:00" };

test("dentro e fora do horário comercial (segunda 30/11/2026)", () => {
  assert.equal(dentroDoHorario(comercial, SP("2026-11-30T08:00:00")), true);
  assert.equal(dentroDoHorario(comercial, SP("2026-11-30T19:59:00")), true);
  assert.equal(dentroDoHorario(comercial, SP("2026-11-30T20:00:00")), false);
  assert.equal(dentroDoHorario(comercial, SP("2026-11-30T07:59:00")), false);
  assert.equal(dentroDoHorario(comercial, SP("2026-11-29T12:00:00")), false); // domingo
});

test("atravessa a meia-noite: o dia é o do começo", () => {
  const noite = { dias: [1], inicio: "19:00", fim: "08:00" };
  assert.equal(dentroDoHorario(noite, SP("2026-11-30T22:00:00")), true);  // seg à noite
  assert.equal(dentroDoHorario(noite, SP("2026-12-01T07:30:00")), true);  // ter de madrugada (começou seg)
  assert.equal(dentroDoHorario(noite, SP("2026-12-01T22:00:00")), false); // ter à noite: terça não marcada
});

test("início igual ao fim = dia inteiro; sem dia = nunca", () => {
  assert.equal(dentroDoHorario({ dias: [0], inicio: "00:00", fim: "00:00" }, SP("2026-11-29T03:00:00")), true);
  assert.equal(dentroDoHorario({ dias: [], inicio: "08:00", fim: "20:00" }, SP("2026-11-30T12:00:00")), false);
  assert.equal(dentroDoHorario(null, SP("2026-11-30T12:00:00")), false);
});

test("09/12: noite nos dias úteis + fim de semana inteiro", () => {
  const h = { dias: [0, 1, 2, 3, 4, 5, 6], inicio: "20:00", fim: "08:00", dias_inteiros: [0, 6] };
  assert.equal(dentroDoHorario(h, SP("2026-12-09T14:00:00")), false); // qua à tarde: time na agência
  assert.equal(dentroDoHorario(h, SP("2026-12-09T20:30:00")), true);  // qua à noite
  assert.equal(dentroDoHorario(h, SP("2026-12-10T07:59:00")), true);  // qui de madrugada
  assert.equal(dentroDoHorario(h, SP("2026-12-10T08:00:00")), false); // qui 8h: volta pro SDR
  assert.equal(dentroDoHorario(h, SP("2026-12-12T14:00:00")), true);  // sábado à tarde
  assert.equal(dentroDoHorario(h, SP("2026-12-13T14:00:00")), true);  // domingo à tarde
  assert.equal(dentroDoHorario(h, SP("2026-12-14T07:00:00")), true);  // seg de madrugada
  assert.equal(dentroDoHorario(h, SP("2026-12-14T10:00:00")), false); // seg 10h
});
