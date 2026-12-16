import { test } from "node:test";
import assert from "node:assert/strict";
import { camposDoPagador, cnpjValido, pagadorDosLinks, problemaPj } from "../../src/venda/Pagador";

test("CNPJ: confere os dígitos", () => {
  assert.equal(cnpjValido("11222333000181"), true);
  assert.equal(cnpjValido("11222333000182"), false);
  assert.equal(cnpjValido("11111111111111"), false);
  assert.equal(cnpjValido("1122233300018"), false);
});

test("PJ pede CNPJ válido e razão social", () => {
  assert.equal(problemaPj({ tipo: "PF" }), null);
  assert.match(problemaPj({ tipo: "PJ", cnpj: "123", razao: "X" }) ?? "", /CNPJ/);
  assert.match(problemaPj({ tipo: "PJ", cnpj: "11.222.333/0001-81", razao: " " }) ?? "", /razão social/);
  assert.equal(problemaPj({ tipo: "PJ", cnpj: "11.222.333/0001-81", razao: "Empresa X" }), null);
  assert.deepEqual(camposDoPagador({ tipo: "PJ", cnpj: "11.222.333/0001-81", razao: " Empresa X " }), { tipo: "PJ", cnpj: "11222333000181", razao: "Empresa X" });
});

test("próximo link vem com a empresa do último link PJ (não cancelado)", () => {
  assert.deepEqual(pagadorDosLinks([]), { tipo: "PF" });
  assert.deepEqual(pagadorDosLinks([{ pagador_tipo: "PJ", pagador_cnpj: "11222333000181", cliente_nome: "Empresa X", status: "cancelado" }]), { tipo: "PF" });
  assert.deepEqual(pagadorDosLinks([{ pagador_tipo: "PJ", pagador_cnpj: "11222333000181", cliente_nome: "Empresa X", status: "aberto" }]), { tipo: "PJ", cnpj: "11222333000181", razao: "Empresa X" });
});
