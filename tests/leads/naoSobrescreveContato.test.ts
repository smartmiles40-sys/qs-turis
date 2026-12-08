// 08/12/2026 (caso Tereza Cristina): a volta do Bitrix só PREENCHE o contato do
// lead — não troca o nome/telefone/e-mail que o time digitou.
import { test } from "node:test";
import assert from "node:assert/strict";
import { completarContato, nomeProvisorio } from "../../api/_leads.js";

test("não troca nome, telefone nem e-mail já preenchidos", () => {
  const atual = { full_name: "Tereza Cristina", phone: "+55 85 9259-2222", email: null };
  const p = completarContato(atual, { nome: "Tainara", phone: "551151398418", email: "a@x.com, b@y.com" });
  assert.deepEqual(p, { email: "a@x.com, b@y.com" });
});

test("preenche o que está vazio", () => {
  const p = completarContato({ full_name: "", phone: null, email: "" }, { nome: "Ana", phone: "5511999990000", email: "ana@x.com" });
  assert.deepEqual(p, { full_name: "Ana", phone: "5511999990000", email: "ana@x.com" });
});

test("nome provisório é trocado pelo do Bitrix", () => {
  assert.equal(nomeProvisorio("WhatsApp 92592222"), true);
  assert.equal(nomeProvisorio("+55 85 9259-2222"), true);
  assert.equal(nomeProvisorio("Tereza Cristina"), false);
  assert.deepEqual(completarContato({ full_name: "WhatsApp 1234", phone: "1", email: "e" }, { nome: "Ana" }), { full_name: "Ana" });
});
