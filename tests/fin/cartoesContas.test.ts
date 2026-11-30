// Cartões da empresa (06/11): fatura pelo dia de fechamento, parcelas com
// centavos, limite disponível, câmbio e CSV. As mesmas regras estão no banco (0331).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  calcularLimite, disponivelDoFilho, dividirParcelas, estouraLimite, faixaDoUso, faturaDaCompra, finalValido,
  lerNumero, mesesEntre, montarCsv, numeroBr, paraReais, parcelasDaCompra,
} from "../../src/fin/cartoes/contas";

test("compra antes do fechamento cai na fatura deste mês; no dia ou depois, na do mês seguinte", () => {
  // fecha dia 10, vence dia 17
  assert.deepEqual(faturaDaCompra("2026-11-09", 10, 17), { competencia: "2026-11-01", fechamento: "2026-11-10", vencimento: "2026-11-17" });
  assert.equal(faturaDaCompra("2026-11-10", 10, 17).competencia, "2026-12-01");
  assert.equal(faturaDaCompra("2026-11-25", 10, 17).competencia, "2026-12-01");
});

test("vencimento antes do fechamento vence no mês seguinte ao fechamento", () => {
  // fecha dia 28, vence dia 5
  const f = faturaDaCompra("2026-11-20", 28, 5);
  assert.deepEqual(f, { competencia: "2026-11-01", fechamento: "2026-11-28", vencimento: "2026-12-05" });
  // virada de ano
  assert.deepEqual(faturaDaCompra("2026-12-29", 28, 5), { competencia: "2027-01-01", fechamento: "2027-01-28", vencimento: "2027-02-05" });
});

test("fechamento no dia 31 em mês curto vira o último dia do mês", () => {
  const f = faturaDaCompra("2027-02-27", 31, 8);
  assert.deepEqual(f, { competencia: "2027-02-01", fechamento: "2027-02-28", vencimento: "2027-03-08" });
  // no último dia de fevereiro (= fechamento) já vai pra março
  assert.equal(faturaDaCompra("2027-02-28", 31, 8).competencia, "2027-03-01");
  assert.equal(faturaDaCompra("2027-03-31", 31, 8).fechamento, "2027-04-30");
});

test("divide em parcelas com centavos exatos; a sobra vai na 1ª", () => {
  assert.deepEqual(dividirParcelas(100, 3), [33.34, 33.33, 33.33]);
  assert.deepEqual(dividirParcelas(1000, 1), [1000]);
  assert.deepEqual(dividirParcelas(0.05, 2), [0.03, 0.02]);
  const p = dividirParcelas(1234.57, 7);
  assert.equal(Math.round(p.reduce((a, b) => a + b, 0) * 100), 123457);
  assert.equal(p.length, 7);
});

test("parcelas caem uma em cada fatura, a partir da fatura da compra", () => {
  const p = parcelasDaCompra("2026-11-15", 300, 3, 10, 17);
  assert.deepEqual(p.map((x) => [x.numero, x.competencia, x.vencimento, x.valor]), [
    [1, "2026-12-01", "2026-12-17", 100],
    [2, "2027-01-01", "2027-01-17", 100],
    [3, "2027-02-01", "2027-02-17", 100],
  ]);
});

test("câmbio com IOF em reais e centavos", () => {
  assert.equal(paraReais(100, 5.4321, 3.5), 562.22);
  assert.equal(paraReais(250, 1, 0), 250);
  assert.ok(Number.isNaN(paraReais(NaN, 5, 0)));
});

test("limite: usado = realizado + provisionado de fatura não paga", () => {
  const l = calcularLimite(10000, [
    { valor: 3000, status: "realizado", faturaPaga: false },
    { valor: 2000, status: "provisionado", faturaPaga: false },
    { valor: 1500, status: "conciliado", faturaPaga: false },
    { valor: 999, status: "realizado", faturaPaga: true }, // fatura paga: liberou
    { valor: 700, status: "cancelado", faturaPaga: false }, // cancelado não ocupa
  ]);
  assert.equal(l.realizado, 4500);
  assert.equal(l.provisionado, 2000);
  assert.equal(l.usado, 6500);
  assert.equal(l.disponivel, 3500);
  assert.equal(l.pct, 65);
  assert.equal(l.faixa, "ok");
});

test("faixas: 80% atenção, 100% estouro; sem limite não alerta", () => {
  assert.equal(faixaDoUso(79.9), "ok");
  assert.equal(faixaDoUso(80), "atencao");
  assert.equal(faixaDoUso(100), "estourado");
  assert.equal(calcularLimite(null, [{ valor: 10, status: "realizado", faturaPaga: false }]).faixa, "sem_limite");
  assert.equal(calcularLimite(1000, [{ valor: 1200, status: "realizado", faturaPaga: false }]).disponivel, -200);
});

test("estouro do disponível e cartão virtual que divide o limite", () => {
  assert.equal(estouraLimite(500, 500), false);
  assert.equal(estouraLimite(500, 500.01), true);
  assert.equal(estouraLimite(null, 1e9), false);
  assert.equal(disponivelDoFilho(800, 300), 300);
  assert.equal(disponivelDoFilho(null, 300), 300);
  assert.equal(disponivelDoFilho(200, null), 200);
});

test("números e CSV no formato brasileiro", () => {
  assert.equal(lerNumero("1.234,56"), 1234.56);
  assert.equal(lerNumero("1234.56"), 1234.56);
  assert.equal(lerNumero("R$ 10,5"), 10.5);
  assert.ok(Number.isNaN(lerNumero("abc")));
  assert.equal(numeroBr(1234567.891), "1.234.567,89");
  assert.equal(numeroBr(-5), "-5,00");
  assert.equal(montarCsv(["a", "b"], [["x;y", 1.5], ['diz "oi"', null]]), 'a;b\r\n"x;y";1,50\r\n"diz ""oi""";');
});

test("meses entre duas datas e final do cartão", () => {
  assert.deepEqual(mesesEntre("2026-11", "2027-02"), ["2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01"]);
  assert.deepEqual(mesesEntre("2027-02", "2026-11"), []);
  assert.equal(finalValido("1234"), true);
  assert.equal(finalValido("12345"), false);
  assert.equal(finalValido("12a4"), false);
});
