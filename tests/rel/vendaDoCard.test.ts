import test from "node:test";
import assert from "node:assert/strict";
import { vendaDeCadaCard } from "../../src/rel/lib/vendaDoCard.ts";

const card = (m = {}) => ({ id: "c1", cliente_id: "p1", criado_em: "2026-12-10T10:00:00Z", origem_chave: null, ...m });
const venda = (m = {}) => ({ id: "v1", cliente_id: "p1", estado: "negociacao", criado_em: "2026-12-11T10:00:00Z", ...m });

test("Card nascido da venda usa aquela venda, mesmo cancelada ou fora da lista", () => {
  assert.equal(vendaDeCadaCard([card({ origem_chave: "venda:v9" })], [venda()]).get("c1"), "v9");
});
test("Card manual pega a última venda do cliente criada depois dele", () => {
  const vs = [venda(), venda({ id: "v2", criado_em: "2026-12-12T10:00:00+00:00" })];
  assert.equal(vendaDeCadaCard([card()], vs).get("c1"), "v2");
});
test("venda cancelada, de outro cliente ou anterior ao Card não conta", () => {
  const vs = [venda({ estado: "cancelada" }), venda({ cliente_id: "p2" }), venda({ criado_em: "2026-12-01T10:00:00Z" })];
  assert.equal(vendaDeCadaCard([card()], vs).size, 0);
});
