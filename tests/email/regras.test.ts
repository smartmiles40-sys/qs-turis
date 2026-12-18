// Caixa de e-mail (18/12/2026): regras puras de api/_emailRegras.js.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS do servidor
import { enderecos, acharPastas, uidsNovos, recorteInicial, assuntoResposta, trecho, ehErroDeSenha, LIMITE_PRIMEIRA_LEITURA } from "../../api/_emailRegras.js";

test("enderecos: separa por vírgula/ponto e vírgula, tira inválidos e repetidos", () => {
  assert.deepEqual(enderecos(["A@x.com, b@y.com.br; lixo", "a@x.com"]), ["a@x.com", "b@y.com.br"]);
  assert.deepEqual(enderecos(undefined), []);
});

test("acharPastas: usa a marca do servidor e cai no nome", () => {
  assert.deepEqual(acharPastas([{ path: "INBOX" }, { path: "INBOX.Sent", specialUse: "\\Sent" }, { path: "INBOX.Trash" }]),
    { entrada: "INBOX", enviados: "INBOX.Sent", lixeira: "INBOX.Trash" });
  assert.deepEqual(acharPastas([]), { entrada: "INBOX", enviados: null, lixeira: null });
});

test("uidsNovos: ignora o último já lido que o IMAP devolve em N:*", () => {
  assert.deepEqual(uidsNovos([10], 10), []);
  assert.deepEqual(uidsNovos([12, 11, 11, 9], 10), [11, 12]);
});

test("recorteInicial: 1ª leitura fica só com os mais recentes", () => {
  const muitos = Array.from({ length: 400 }, (_, i) => i + 1);
  assert.equal(recorteInicial(muitos, 0).length, LIMITE_PRIMEIRA_LEITURA);
  assert.equal(recorteInicial(muitos, 0).at(-1), 400);
  assert.equal(recorteInicial(muitos, 5).length, 400);
});

test("assuntoResposta não repete o Re:/Enc:", () => {
  assert.equal(assuntoResposta("Orçamento"), "Re: Orçamento");
  assert.equal(assuntoResposta("RE: Orçamento"), "RE: Orçamento");
  assert.equal(assuntoResposta("Orçamento", "Enc:"), "Enc: Orçamento");
});

test("trecho: até 200 caracteres, sem quebras", () => {
  assert.equal(trecho("a\n\n b"), "a b");
  assert.equal(trecho("x".repeat(500)).length, 200);
});

test("ehErroDeSenha reconhece a recusa do servidor", () => {
  assert.equal(ehErroDeSenha({ responseText: "[AUTHENTICATIONFAILED] Authentication failed." }), true);
  assert.equal(ehErroDeSenha(new Error("ETIMEDOUT")), false);
});
