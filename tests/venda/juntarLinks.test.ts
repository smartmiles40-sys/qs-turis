// 15/12: os links de cartão gerados no Card entram sozinhos nas linhas do Lançar venda.
import { test } from "node:test";
import assert from "node:assert/strict";
import { juntarLinksNasLinhas } from "../../src/venda/juntarLinks.ts";

const lk = (o: Record<string, unknown> = {}) => ({ id: "L1", gateway: "pagarme" as const, modo: "parcelado" as const, valor: 12000, parcelas: 12, status: "aberto", pago_em: null, criado_em: "2026-12-15T13:00:00Z", ...o });
const linha = (o: Record<string, string> = {}) => ({ chave: Math.random().toString(36), forma: "" as const, valor: "", data: "", parcelas: "1", obs: "", ...o });

test("Pagar.me vira Crédito com valor total e nº de parcelas", () => {
  const l = juntarLinksNasLinhas([linha()], [lk()]);
  assert.deepEqual(l.map((x) => [x.forma, x.valor, x.parcelas, x.data]), [["credito", "12000", "12", "2026-12-15"]]);
  assert.match(l[0].obs, /Link QS L1/);
});
test("Asaas recorrente vira Crédito recorrente: mês × meses", () => {
  const l = juntarLinksNasLinhas([linha()], [lk({ id: "A1", gateway: "asaas", modo: "recorrente", valor: 1000, parcelas: 10 })]);
  assert.deepEqual(l.map((x) => [x.forma, x.valor, x.parcelas]), [["credito_recorrente", "10000", "10"]]);
});
test("excluído não entra; não repete", () => {
  assert.equal(juntarLinksNasLinhas([linha()], [lk({ status: "cancelado" })])[0].forma, "");
  const uma = juntarLinksNasLinhas([linha()], [lk()]);
  assert.deepEqual(juntarLinksNasLinhas(uma, [lk()]), uma);
});
test("linha à mão com mesma forma e valor só ganha a marca", () => {
  const l = juntarLinksNasLinhas([linha({ forma: "credito", valor: "12.000,00", parcelas: "10" })], [lk()]);
  assert.equal(l.length, 1); assert.equal(l[0].parcelas, "10"); assert.match(l[0].obs, /Link QS L1/);
});
test("linha do resto desconta o link", () => {
  const l = juntarLinksNasLinhas([linha({ forma: "pix_entrada", valor: "3000", obs: "Pix QS X" }), linha({ valor: "15000" })], [lk()]);
  assert.deepEqual(l.map((x) => [x.forma, x.valor]), [["pix_entrada", "3000"], ["", "3000"], ["credito", "12000"]]);
});
