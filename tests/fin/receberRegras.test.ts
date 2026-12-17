import { test } from "node:test";
import assert from "node:assert/strict";
import { filtrar, porMes, resumir } from "../../src/fin-stfv/receberRegras.ts";
const I = [
  { vencimento: "2026-12-10", saldo: 100, valor: 100, descricao: "Parcela Japão", cliente: "Ana Exemplo" },
  { vencimento: "2026-12-17", saldo: 50.1, valor: 80, descricao: "Entrada", cliente: "Bia Exemplo" },
  { vencimento: "2027-01-05", saldo: 200.2, valor: 200.2, descricao: "Parcela China", cliente: "Ána Teste" },
];
const H = "2026-12-17";
test("cartões somam o total; vence hoje não é atraso", () => {
  assert.deepEqual(resumir(I, H), { atrasado: 100, esteMes: 50.1, depois: 200.2, total: 350.3 });
});
test("filtros por aba, mês e busca sem acento", () => {
  assert.equal(filtrar(I, { aba: "atrasadas", mes: "", busca: "" }, H).length, 1);
  assert.equal(filtrar(I, { aba: "a_vencer", mes: "", busca: "" }, H).length, 2);
  assert.equal(filtrar(I, { aba: "aberto", mes: "2027-01", busca: "" }, H).length, 1);
  assert.equal(filtrar(I, { aba: "aberto", mes: "", busca: "ana parcela" }, H).length, 2);
});
test("total por mês", () => {
  assert.deepEqual(porMes(I), [{ mes: "2026-12", total: 150.1, n: 2 }, { mes: "2027-01", total: 200.2, n: 1 }]);
});
