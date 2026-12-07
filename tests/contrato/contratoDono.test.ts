// 07/12: o contrato pertence ao CARTÃO do closer (como sempre) ou à VENDA de Ops/Rel
// (sem cartão, 0500). Os filtros do servidor: o caminho do closer tem que dar EXATAMENTE
// a mesma consulta de antes; a venda sem cartão só enxerga os contratos dela.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://sb.exemplo";
process.env.SUPABASE_SERVICE_ROLE_KEY = "chave";

import { filtroDaVendaDoDono, filtroDosContratosDoDono } from "../../api/_contrato.js";

test("cartão do closer: as mesmas consultas de antes", () => {
  const n = { id: "neg-1", venda_id: null };
  assert.equal(filtroDosContratosDoDono(n), "negocio_id=eq.neg-1");
  assert.equal(filtroDaVendaDoDono(n), "negocio_id=eq.neg-1");
});

test("venda ligada a um cartão: contratos do cartão, venda pelo id", () => {
  const n = { id: "neg-1", venda_id: "ven-9" };
  assert.equal(filtroDosContratosDoDono(n), "negocio_id=eq.neg-1");
  assert.equal(filtroDaVendaDoDono(n), "id=eq.ven-9");
});

test("venda de Ops/Rel sem cartão: só os contratos da venda (sem cartão)", () => {
  const n = { id: null, venda_id: "ven-9" };
  assert.equal(filtroDosContratosDoDono(n), "venda_id=eq.ven-9&negocio_id=is.null");
  assert.equal(filtroDaVendaDoDono(n), "id=eq.ven-9");
});
