import { test } from "node:test"; import assert from "node:assert/strict";
import { cronograma } from "../../src/fin-stfv/cronogramaVenda.ts";
test("16/12: em aberto × em atraso pelas linhas de pagamento", () => {
  // link de 5000 para daqui a 30 dias: aberto, não atraso
  assert.deepEqual(cronograma([{ forma: "credito", valor: 5000, data: "2027-01-20", parcelas: 10 }], 0, "2026-12-16"), { atraso: 0, atrasoDesde: null, proximo: { data: "2027-01-20", valor: 5000 } });
  // entrada 1000 em 10/12 não paga + pix 3x 3000 a partir de 10/01
  const r = cronograma([{ forma: "pix_entrada", valor: 1000, data: "2026-12-10", parcelas: 1 }, { forma: "pix", valor: 3000, data: "2027-01-10", parcelas: 3 }], 0, "2026-12-16");
  assert.equal(r.atraso, 1000); assert.equal(r.atrasoDesde, "2026-12-10"); assert.deepEqual(r.proximo, { data: "2027-01-10", valor: 1000 });
  // entrada paga
  assert.equal(cronograma([{ forma: "pix_entrada", valor: 1000, data: "2026-12-10", parcelas: 1 }], 1000, "2026-12-16").atraso, 0);
  // transferência não conta
  assert.equal(cronograma([{ forma: "transferencia", valor: 1000, data: "2026-12-01", parcelas: 1 }], 0, "2026-12-16").atraso, 0);
});
