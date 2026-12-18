// Remarcar pode ANTECIPAR (18/12/2026): a régua de dias abre em hoje.
import { test } from "node:test";
import assert from "node:assert/strict";
import { diaInicial, inicioDaRegua, voltarSemana } from "../src/components/sdr/agenda/reguaDeDias.ts";

const agora = new Date(2026, 11, 18, 10, 30); // 18/12, 10h30
const dia = (d: number, m = 11) => new Date(2026, m, d);

test("reunião de amanhã: régua abre em hoje, dia de amanhã marcado", () => {
  const sel = diaInicial(new Date(2026, 11, 19, 15, 0), agora);
  assert.equal(sel.getTime(), dia(19).getTime());
  assert.equal(inicioDaRegua(sel, 14, agora).getTime(), dia(18).getTime());
});

test("reunião no último dia que cabe na régua ainda abre em hoje", () => {
  assert.equal(inicioDaRegua(dia(31), 14, agora).getTime(), dia(18).getTime());
});

test("reunião além da régua: começa no dia dela", () => {
  assert.equal(inicioDaRegua(dia(1, 12 /* jan/2027 */), 14, agora).getTime(), new Date(2027, 0, 1).getTime());
});

test("reunião atrasada (dia que já passou): abre em hoje", () => {
  assert.equal(diaInicial(dia(15), agora).getTime(), dia(18).getTime());
});

test("sem dia pedido: hoje", () => {
  assert.equal(diaInicial(null, agora).getTime(), dia(18).getTime());
});

test("‹ semana para em hoje", () => {
  assert.equal(voltarSemana(dia(22), agora).getTime(), dia(18).getTime());
  assert.equal(voltarSemana(new Date(2027, 0, 5), agora).getTime(), dia(29).getTime());
});
