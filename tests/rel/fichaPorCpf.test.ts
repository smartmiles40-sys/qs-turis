import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS da API, sem tipos
import { cpfBate, podeSerAPessoa } from "../../api/_fichaPorCpf.js";

test("telefone igual não basta quando há CPF", () => {
  const maria = { nome: "Maria Souza", cpf: "11144477735" };
  assert.equal(podeSerAPessoa(maria, { nome: "João Souza", cpf: "52998224725" }), false);
  assert.equal(podeSerAPessoa({ nome: "Maria Souza", cpf: null }, { nome: "João Souza", cpf: "52998224725" }), false);
  assert.equal(podeSerAPessoa({ nome: "JOAO S.", cpf: null }, { nome: "João Souza", cpf: "52998224725" }), true);
  assert.equal(podeSerAPessoa({ nome: "Cliente 4396", cpf: null }, { nome: "João Souza", cpf: "52998224725" }), true);
  assert.equal(podeSerAPessoa(maria, { nome: "Maria", cpf: "11144477735" }), true);
});
test("sem CPF, segue reconhecendo pelo telefone", () => {
  assert.equal(podeSerAPessoa({ nome: "Maria", cpf: "11144477735" }, { nome: "João", cpf: null }), true);
  assert.equal(podeSerAPessoa(null, { nome: "João" }), false);
});
test("passaporte igual com CPF diferente é outra pessoa", () => {
  assert.equal(cpfBate({ cpf: "11144477735" }, { cpf: "52998224725" }), false);
  assert.equal(cpfBate({ cpf: null }, { cpf: "52998224725" }), true);
});
