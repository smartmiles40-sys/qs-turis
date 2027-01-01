import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS do servidor
import { avisosDosPedidos, linkDoPedido } from "../api/_cartaoAvisos.js";

const ids = new Map([["ana@x.com", "u1"]]);

test("liberado vira aviso para quem pediu, com link do Card no Comercial", () => {
  const a = avisosDosPedidos({ liberados: [{ id: "p1", qs_usuario: "Ana@x.com", qs_setor: "closer", qs_ref: "n1", qs_ref_nome: "Cód. AB12 · Maria", valor: 1500, fornecedor: "Hotel", final: "4821", liberado_em: "2026-12-29T20:00:00Z" }] }, ids);
  assert.equal(a.length, 1);
  assert.equal(a[0].p_user, "u1");
  assert.equal(a[0].p_link, "#closer/pipeline/n1");
  assert.match(a[0].p_titulo, /Cartão liberado/);
  assert.match(a[0].p_texto, /4821/);
  assert.equal(a[0].p_chave, "cartao:p1:liberado:2026-12-29T20:00:00Z");
});

test("recusado leva o motivo; quem não está no Agente Pro é ignorado", () => {
  const a = avisosDosPedidos({ recusados: [
    { id: "p2", qs_usuario: "ana@x.com", qs_setor: "ops", qs_ref: "v1", qs_ref_nome: null, valor: 10, fornecedor: "Cia", motivo: "pagar por Pix" },
    { id: "p3", qs_usuario: "fora@x.com", qs_setor: "rel", qs_ref: "v2", valor: 10, fornecedor: "Cia" },
  ] }, ids);
  assert.equal(a.length, 1);
  assert.match(a[0].p_texto, /pagar por Pix/);
  assert.equal(a[0].p_link, "#ops");
  assert.equal(linkDoPedido({ qs_setor: "rel" }), "#rel");
});
