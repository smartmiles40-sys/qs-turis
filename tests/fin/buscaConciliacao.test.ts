import { test } from "node:test";
import assert from "node:assert/strict";
import { buscarAbertos } from "../../src/fin-stfv/buscaConciliacao.ts";

const L = [
  { id: "a", descricao: "Recebimento via pagarme", saldo: 1739.66, vencimento: "2026-12-17", conta_id: "itau", nome: "Anna Araújo de Aguiar" },
  { id: "b", descricao: "Recebimento via pagarme", saldo: 1739.66, vencimento: "2027-01-17", conta_id: "itau", nome: "Anna Araújo de Aguiar" },
  { id: "c", descricao: "Pix", saldo: 500, vencimento: "2026-12-16", conta_id: "santander", nome: "Bruno Lima" },
  { id: "d", descricao: "Sem conta", saldo: 4333.38, vencimento: "2026-12-10", conta_id: null, nome: "" },
];
const busca = (texto: string) => buscarAbertos(L, { texto, contaId: "santander", data: "2026-12-17", nomeDe: (p) => p.nome }).map((p) => p.id);

test("nome do cliente acha a parcela prevista em OUTRA conta, a mais perto da data primeiro", () => {
  assert.deepEqual(busca("anna"), ["a", "b"]);
  assert.deepEqual(busca("  Anna   Aguiar "), ["a", "b"]);
  assert.deepEqual(busca("anna lima"), []);
});
test("valor acha em qualquer conta, com ou sem ponto", () => {
  assert.deepEqual(busca("1739,66"), ["a", "b"]);
  assert.deepEqual(busca("4.333,38"), ["d"]);
});
test("sem texto: só a conta do extrato (ou sem conta)", () => assert.deepEqual(busca(""), ["c", "d"]));
