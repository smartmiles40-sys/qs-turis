// Roteiro do líder: vouchers/documentos por dia (porte do 4013f7f).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/vouchersDiaLider.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { alternarArquivoDia, arquivoIdsParaGravar, arquivosDoDia } from "../../src/expedicoes/roteiro-lider/vouchersDia.ts";

test("marcar/desmarcar não duplica e mantém a ordem", () => {
  assert.deepEqual(alternarArquivoDia([], "a", true), ["a"]);
  assert.deepEqual(alternarArquivoDia(["a"], "a", true), ["a"]);
  assert.deepEqual(alternarArquivoDia(["a", "b"], "c", true), ["a", "b", "c"]);
  assert.deepEqual(alternarArquivoDia(["a", "b"], "a", false), ["b"]);
});

test("documentos do dia ignoram ids de arquivos apagados", () => {
  const docs = [{ id: "a", nome: "Voucher trem" }, { id: "b", nome: "Manual" }];
  assert.deepEqual(arquivosDoDia(["b", "x", "a"], docs).map((d) => d.nome), ["Manual", "Voucher trem"]);
  assert.deepEqual(arquivosDoDia(null, docs), []);
});

test("lista vazia grava null", () => {
  assert.equal(arquivoIdsParaGravar([]), null);
  assert.deepEqual(arquivoIdsParaGravar(["a"]), ["a"]);
});
