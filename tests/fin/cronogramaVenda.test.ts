import { test } from "node:test"; import assert from "node:assert/strict";
import { cronograma, cronogramaCompleto } from "../../src/fin-stfv/cronogramaVenda.ts";
test("16/12: em aberto × em atraso pelas linhas de pagamento", () => {
  // link de 5000 para daqui a 30 dias: aberto, não atraso
  assert.deepEqual(cronograma([{ forma: "credito", valor: 5000, data: "2027-01-20", parcelas: 10 }], 0, "2026-12-16"), { atraso: 0, atrasoDesde: null, proximo: { data: "2027-01-20", valor: 5000 }, datasEstranhas: 0 });
  // data digitada com o ano errado (antes da venda): não é atraso, é aviso
  const e = cronograma([{ forma: "credito", valor: 5000, data: "2025-12-15", parcelas: 1 }], 0, "2026-12-16", { inicioVenda: "2026-12-15" });
  assert.equal(e.atraso, 0); assert.equal(e.datasEstranhas, 1);
  // linha ligada a link com "paga até": vale a data do link
  const id = "11111111-2222-3333-4444-555555555555";
  const k = cronograma([{ forma: "credito", valor: 5000, data: "2026-12-10", parcelas: 1, obs: `Link QS ${id}` }], 0, "2026-12-16", { vencLink: new Map([[id, "2027-01-20"]]) });
  assert.equal(k.atraso, 0); assert.deepEqual(k.proximo, { data: "2027-01-20", valor: 5000 });
  // entrada 1000 em 10/12 não paga + pix 3x 3000 a partir de 10/01
  const r = cronograma([{ forma: "pix_entrada", valor: 1000, data: "2026-12-10", parcelas: 1 }, { forma: "pix", valor: 3000, data: "2027-01-10", parcelas: 3 }], 0, "2026-12-16");
  assert.equal(r.atraso, 1000); assert.equal(r.atrasoDesde, "2026-12-10"); assert.deepEqual(r.proximo, { data: "2027-01-10", valor: 1000 });
  // entrada paga
  assert.equal(cronograma([{ forma: "pix_entrada", valor: 1000, data: "2026-12-10", parcelas: 1 }], 1000, "2026-12-16").atraso, 0);
  // transferência não conta
  assert.equal(cronograma([{ forma: "transferencia", valor: 1000, data: "2026-12-01", parcelas: 1 }], 0, "2026-12-16").atraso, 0);
});

test("24/12: primeiro pagamento (entrada / 1ª parcela) decide a etapa", () => {
  const a = cronogramaCompleto([
    { forma: "pix_entrada", valor: 2000, data: "2026-12-10", parcelas: 1 },
    { forma: "credito_recorrente", valor: 10000, data: "2027-01-10", parcelas: 10 },
  ], 2000, "2026-12-24").inicial;
  assert.equal(a.total, 3000); assert.equal(a.atraso, 0); assert.equal(a.falta, 1000);
  assert.deepEqual(a.proximo, { data: "2027-01-10", valor: 1000 });
  const b = cronogramaCompleto([{ forma: "pix_entrada", valor: 2000, data: "2026-12-20", parcelas: 1 }], 0, "2026-12-24").inicial;
  assert.equal(b.atraso, 2000); assert.equal(b.atrasoDesde, "2026-12-20");
  const c = cronogramaCompleto([{ forma: "credito_recorrente", valor: 3000, data: "2026-10-01", parcelas: 3 }], 1000, "2026-12-24");
  assert.equal(c.inicial.falta, 0); assert.equal(c.atraso, 2000);
});
