import { test } from "node:test";
import assert from "node:assert/strict";
import { repartirVenda, receitaPorProduto, dreCompetencia, dreCaixa, type VendaDre } from "../../src/fin-stfv/dreModelo.ts";

const V = (data: string, total: number | null, itens: [string, number | null][]): VendaDre =>
  ({ id: data + total, data, valor_total: total, itens: itens.map(([tipo, valor]) => ({ tipo, valor })) });

test("reparte a venda entre produtos na proporção dos itens", () => {
  assert.deepEqual(repartirVenda(V("2027-01-10", 1000, [["expedicao", 600], ["aereo", 200]])),
    [{ produto: "expedicao", valor: 750 }, { produto: "aereo", valor: 250 }]);
  assert.deepEqual(repartirVenda(V("2027-01-10", 500, [])), [{ produto: "sem_produto", valor: 500 }]);
  assert.deepEqual(repartirVenda(V("2027-01-10", null, [["pacote", 300]])), [{ produto: "pacote", valor: 300 }]);
  assert.deepEqual(repartirVenda(V("2027-01-10", 0, [])), []);
});

test("receita cai no mês da venda", () => {
  const r = receitaPorProduto([V("2027-01-31", 100, [["pacote", 100]]), V("2027-02-01", 50, [["pacote", 50]]), V("2026-12-31", 9, [])], ["2027-01", "2027-02"]);
  assert.deepEqual(r, { pacote: [100, 50] });
});

test("competência: imposto e custo pela premissa, despesas pelas linhas 04 a 07", () => {
  const d = dreCompetencia({
    meses: ["2027-01"],
    receita: { expedicao: [1000], aereo: [100] },
    premissas: [{ produto: "expedicao", margem: 0.3, imposto: 0.1 }],
    despesas: { linhas: { "04": { a: [-100] }, "05": { b: [-10] }, "07": { c: [-5] } } },
    nomeCategoria: (id) => id,
  });
  const v = (id: string) => d.linhas.find((l) => l.id === id)!.valores[0];
  assert.equal(v("rb"), 1100);
  assert.equal(v("imp"), -100);
  assert.equal(v("rl"), 1000);
  assert.equal(v("csv"), -700);
  assert.equal(v("lb"), 300);
  assert.equal(v("ro"), 200);
  assert.equal(v("ll"), 190);
  assert.equal(v("fim"), 185);
  assert.deepEqual(d.semPremissa, ["aereo"]);
  assert.deepEqual(d.receitaSemPremissa, [100]);
});

test("caixa: soma as linhas do plano de contas", () => {
  const l = dreCaixa({ meses: ["2027-01"], linhas: { "01": { x: [500] }, "03": { y: [-300] }, "04": { z: [-100] } }, nomeCategoria: (id) => id });
  const v = (id: string) => l.find((x) => x.id === id)!.valores[0];
  assert.equal(v("lb"), 200);
  assert.equal(v("ll"), 100);
  assert.ok(Math.abs(v("ml") - 0.2) < 1e-9);
});
