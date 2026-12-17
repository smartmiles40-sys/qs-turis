// Kanban — filtro por mês da "Data da venda realizada" (17/12/2026).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/kanban/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anosDoFiltro, diaDoBitrix, ehFunilPorMesDeVenda, formatarCampo, intervaloDoMes, mesAtual, rotuloDoMes, valorParaInput,
} from "../../src/kanban/logica.ts";

test("data do Bitrix vale o dia escrito, sem escorregar pelo fuso", () => {
  assert.equal(diaDoBitrix("2026-12-09T03:00:00+03:00"), "2026-12-09");
  assert.equal(diaDoBitrix("2026-11-30"), "2026-11-30");
  assert.equal(diaDoBitrix(""), null);
  assert.equal(diaDoBitrix(null), null);
  assert.equal(formatarCampo({ tipo: "data", opcoes: [], origem: "bitrix" }, "2026-12-09T03:00:00+03:00"), "09/12/2026");
  assert.equal(valorParaInput("data", "2026-12-01T03:00:00+03:00", undefined, "bitrix"), "2026-12-01");
});

test("intervalo do mês vira o ano em dezembro", () => {
  assert.deepEqual(intervaloDoMes("2026-11"), ["2026-11-01", "2026-12-01"]);
  assert.deepEqual(intervaloDoMes("2026-12"), ["2026-12-01", "2027-01-01"]);
  assert.equal(intervaloDoMes("2026-13"), null);
  assert.equal(intervaloDoMes("sem"), null);
  // texto do Bitrix do dia 30/11 cai em novembro, o do dia 1º/12 em dezembro
  const [ini, fim] = intervaloDoMes("2026-11")!;
  assert.ok("2026-11-30T03:00:00+03:00" >= ini && "2026-11-30T03:00:00+03:00" < fim);
  assert.ok(!("2026-12-01T03:00:00+03:00" < fim));
});

test("mês atual no horário de Brasília (00h30 UTC do dia 1º ainda é o mês anterior)", () => {
  assert.equal(mesAtual(new Date("2027-01-01T02:30:00Z")), "2026-12");
  assert.equal(mesAtual(new Date("2026-12-17T15:00:00Z")), "2026-12");
});

test("rótulos, anos e funil", () => {
  assert.equal(rotuloDoMes("2026-03"), "Março de 2026");
  assert.deepEqual(anosDoFiltro(new Date("2026-12-17T12:00:00Z")), [2027, 2026, 2025]);
  assert.equal(ehFunilPorMesDeVenda("bx-39"), true);
  assert.equal(ehFunilPorMesDeVenda("bx-25"), false);
  assert.equal(ehFunilPorMesDeVenda(null), false);
});
