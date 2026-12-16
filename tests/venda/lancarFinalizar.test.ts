// 14/12/2026: lançar com tudo GERADO × finalizar com contrato ASSINADO + 1º pagamento (src/venda/vendaFinal.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { faltasDoGeradoParaLancar as G, faltasParaFinalizar as F } from "../../src/venda/vendaFinal.ts";

test("lançar: contrato enviado + Pix gerado basta (sem assinar nem pagar)", () => {
  assert.deepEqual(G({ linhas: [{ forma: "pix", valor: "1000" }], statusContrato: "enviado", temPixGerado: true, temLinkOuPedido: false }), []);
});
test("lançar: sem contrato enviado e sem Pix gerado → 2 faltas", () => {
  assert.equal(G({ linhas: [{ forma: "pix_entrada", valor: "1000" }], statusContrato: null, temPixGerado: false, temLinkOuPedido: false }).length, 2);
});
test("lançar: comprovante anexado vale no lugar do Pix gerado, e só para o Pix", () => {
  const base = { statusContrato: "enviado", temPixGerado: false, temLinkOuPedido: false };
  assert.deepEqual(G({ ...base, linhas: [{ forma: "pix_entrada", valor: "1000" }], temComprovante: true }), []);
  assert.equal(G({ ...base, linhas: [{ forma: "pix_entrada", valor: "1000" }], temComprovante: false }).length, 1);
  assert.equal(G({ ...base, linhas: [{ forma: "pix_entrada", valor: "1000" }, { forma: "credito", valor: "5000" }], temComprovante: true }).length, 1);
});
test("lançar: crédito recorrente pede link (ou pedido ao Financeiro)", () => {
  assert.equal(G({ linhas: [{ forma: "credito_recorrente", valor: "5000" }], statusContrato: "visualizado", temPixGerado: false, temLinkOuPedido: false }).length, 1);
  assert.deepEqual(G({ linhas: [{ forma: "credito_recorrente", valor: "5000" }], statusContrato: "visualizado", temPixGerado: false, temLinkOuPedido: true }), []);
});
test("lançar: transferência não pede nada gerado", () => {
  assert.deepEqual(G({ linhas: [{ forma: "transferencia", valor: "5000" }], statusContrato: "assinado", temPixGerado: false, temLinkOuPedido: false }), []);
});
test("finalizar: contrato só enviado e nada pago → 2 faltas", () => {
  assert.equal(F({ consolidada: true, statusContrato: "enviado", pagoNoQs: 0, parcelasPagasNoFinanceiro: 0, marcadoPago: false }).length, 2);
});
test("finalizar: assinado + Pix caiu → pode", () => {
  assert.deepEqual(F({ consolidada: true, statusContrato: "assinado", pagoNoQs: 500, parcelasPagasNoFinanceiro: 0, marcadoPago: false }), []);
});
test("finalizar: família 2 de 3 assinados → falta", () => {
  const f = F({ consolidada: true, statusContrato: "assinado", contratosFamilia: { assinados: 2, total: 3 }, pagoNoQs: 0, parcelasPagasNoFinanceiro: 1, marcadoPago: false });
  assert.deepEqual(f, ["Contrato assinado: 2 de 3."]);
});
