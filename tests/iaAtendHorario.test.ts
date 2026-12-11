// 11/12: IA não marca reunião fora do horário (casos reais: pediu sábado 12/12 e domingo 13/12).
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS do servidor
import { problemasDaResposta, foraDoHorarioDeReuniao, diaSemReuniao } from "../api/_iaAtend.js";

const ctx = { estado: "aberta" };

test("sábado, domingo e feriado não têm reunião; dia útil tem", () => {
  assert.equal(diaSemReuniao("2026-12-12"), "no sábado");
  assert.equal(diaSemReuniao("2026-12-13"), "no domingo");
  assert.equal(diaSemReuniao("2026-12-25"), "em feriado");
  assert.equal(diaSemReuniao("2026-12-14"), null);
  assert.equal(diaSemReuniao("2026-12-11"), null);
});

test("oferecer reunião no domingo ou no sábado é pego", () => {
  assert.ok(foraDoHorarioDeReuniao("Consigo marcar a reunião no domingo às 11h, pode ser?"));
  assert.ok(foraDoHorarioDeReuniao("Posso agendar pra sábado de manhã com o especialista"));
  assert.equal(problemasDaResposta(["Tenho horário amanhã, sábado, às 12:00 com a Talita"], { ctx }).length, 1);
});

test("horário fora das 11h–17h é pego", () => {
  assert.ok(foraDoHorarioDeReuniao("Posso marcar a reunião às 19h?"));
  assert.ok(foraDoHorarioDeReuniao("Tenho horário às 9:00 com o especialista"));
  assert.ok(foraDoHorarioDeReuniao("A reunião pode ser às 20 horas"));
});

test("horários certos e frases com 'não' passam", () => {
  assert.equal(foraDoHorarioDeReuniao("Tenho duas opções: amanhã (sexta, 11/12) às 12:00 ou às 13:00"), null);
  assert.equal(foraDoHorarioDeReuniao("Segunda (14/12) às 11:00 ou às 17h, qual prefere?"), null);
  assert.equal(foraDoHorarioDeReuniao("No sábado não temos reunião, mas na segunda tenho às 11:00"), null);
  assert.equal(foraDoHorarioDeReuniao("As reuniões são só de segunda a sexta, das 11h às 17h"), null);
  assert.equal(foraDoHorarioDeReuniao("O voo sai sábado às 22h de Guarulhos"), null);
});

test("depois de agendada, não revisa horário", () => {
  assert.deepEqual(problemasDaResposta(["Marquei sábado às 9h"], { ctx: { estado: "agendou" } }), []);
});
