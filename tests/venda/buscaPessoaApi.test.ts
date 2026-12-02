// 02/12 (Bruno): a busca na hora do servidor (api/_buscaPessoa.js) — partes puras e o fluxo com rede falsa.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error — módulo JS do servidor, sem tipos
import { buscarPessoa, sugestaoDoBitrix, tipoDoTermo } from "../../api/_buscaPessoa.js";

test("tipoDoTermo: nome, CPF/celular, telefone, curto demais", () => {
  assert.deepEqual(tipoDoTermo("Maria"), { tipo: "nome", valor: "Maria" });
  assert.deepEqual(tipoDoTermo("123.456.789-09"), { tipo: "cpf_ou_telefone", valor: "12345678909" });
  assert.deepEqual(tipoDoTermo("(11) 9999-1234"), { tipo: "telefone", valor: "1199991234" });
  assert.equal(tipoDoTermo("ma"), null);
  assert.equal(tipoDoTermo("1234"), null);
});

test("sugestaoDoBitrix lê CPF, RG, nascimento e endereço do contato", () => {
  const s = sugestaoDoBitrix({
    ID: "55", NAME: "Ana", LAST_NAME: "Souza", PHONE: [{ VALUE: "+55 (11) 99999-0000" }], EMAIL: [{ VALUE: "Ana@X.com" }],
    BIRTHDATE: "1990-05-10T03:00:00+03:00", UF_CRM_1749757426655: "123.456.789-09", UF_CRM_1768940114697: "MG-1",
    ADDRESS: "Rua B, 5", ADDRESS_CITY: "BH", ADDRESS_PROVINCE: "MG", ADDRESS_POSTAL_CODE: "30000-000",
  });
  assert.equal(s.nome, "Ana Souza");
  assert.equal(s.cpf, "12345678909");
  assert.equal(s.nascimento, "1990-05-10");
  assert.equal(s.email, "ana@x.com");
  assert.equal(s.rg, "MG-1");
  assert.equal(s.endereco.cidade, "BH");
  assert.equal(s.bitrix_contato_id, "55");
});

test("buscarPessoa: contato do Bitrix que já tem ficha aparece como QS (não duplica)", async () => {
  const rest = async (path: string) => (path.includes("bitrix_contato_id=in.") ? [{ id: "f2", nome: "Ana Souza", bitrix_contato_id: "55" }] : []);
  const bx = async (metodo: string) => (metodo === "crm.contact.list" ? [{ ID: "55", NAME: "Ana Souza" }, { ID: "56", NAME: "Ana Souza" }] : null);
  const r = await buscarPessoa("Ana Souza", { rest, bx });
  assert.deepEqual(r.qs.map((s: { cliente_id: string }) => s.cliente_id), ["f2"]);
  assert.deepEqual(r.bitrix.map((s: { bitrix_contato_id: string }) => s.bitrix_contato_id), ["56"]);
  const fora = await buscarPessoa("Ana Souza", { rest, bx: async () => { throw new Error("timeout"); } });
  assert.match(fora.bitrixErro, /não respondeu/);
});
