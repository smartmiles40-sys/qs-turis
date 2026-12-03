// Vouchers com nome de exibição editável (porte do 51c110e).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/nomeExibicaoVoucher.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { nomeExibicao, normalizarNomeExibicao, temNomeExibicao } from "../../src/expedicoes/drive/nomeExibicao.ts";

test("só voucher do passageiro tem nome de exibição", () => {
  assert.equal(temNomeExibicao({ categoria: "Vouchers", passageiro_id: "p1" }), true);
  assert.equal(temNomeExibicao({ categoria: "Vouchers", passageiro_id: null }), false); // marcador do portal da expedição
  assert.equal(temNomeExibicao({ categoria: "Documentos", passageiro_id: "p1" }), false);
  assert.equal(temNomeExibicao({ categoria: "Bilhetes", passageiro_id: "p1" }), false);
});

test("portal mostra a descrição ou, vazia, o nome do arquivo", () => {
  assert.equal(nomeExibicao({ nome: "v.pdf", descricao: "  Transfer Cusco " }), "Transfer Cusco");
  assert.equal(nomeExibicao({ nome: "v.pdf", descricao: "   " }), "v.pdf");
  assert.equal(nomeExibicao({ nome: "v.pdf", descricao: null }), "v.pdf");
});

test("normaliza: corta em 200 e vazio vira null", () => {
  assert.equal(normalizarNomeExibicao("  "), null);
  assert.equal(normalizarNomeExibicao(undefined), null);
  assert.equal(normalizarNomeExibicao(" Hotel "), "Hotel");
  assert.equal(normalizarNomeExibicao("x".repeat(300))?.length, 200);
});
