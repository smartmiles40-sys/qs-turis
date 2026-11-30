// 30/11: "Cancelar venda" de qualquer área → os cartões do closer vão pro Bitrix na hora
// (api/_closerCancelamento.js). Sem rede: rest e espelhar de mentira.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cartoesDoCancelamento, espelharCancelamento } from "../../api/_closerCancelamento.js";

const CANC = "11111111-1111-4111-8111-111111111111";
const V1 = "22222222-2222-4222-8222-222222222222";
const V2 = "33333333-3333-4333-8333-333333333333";
const OPS = { id: "u-ops", role: "operacional" };

function mundo(o: { criado_por?: string; vendas?: { negocio_id: string | null; estado: string }[] } = {}) {
  const paths: string[] = [];
  const rest = async (path: string) => {
    paths.push(path);
    if (path.startsWith("qs_cancelamentos")) return [{ id: CANC, criado_por: o.criado_por ?? "u-ops", venda_ids: [V1, V2] }];
    if (path.startsWith("qs_vendas")) return o.vendas ?? [];
    return [];
  };
  const enviados: string[] = [];
  const espelhar = async (id: string, u: unknown) => { assert.equal(u, null); enviados.push(id); return { status: 200, body: { ok: true, status: "ok" } }; };
  return { paths, enviados, deps: { rest, ehGestao: (u: { role?: string }) => u?.role === "admin", espelhar } };
}

test("só os cartões de vendas CANCELADAS, sem repetir", async () => {
  const m = mundo({ vendas: [{ negocio_id: "n1", estado: "cancelada" }, { negocio_id: "n1", estado: "cancelada" }, { negocio_id: "n2", estado: "consolidada" }] });
  const r = await cartoesDoCancelamento(CANC, OPS, m.deps);
  assert.deepEqual(r.negocios, ["n1"]);
  assert.ok(m.paths.some((p) => p.includes(`id=in.(${V1},${V2})`)));
});

test("quem não cancelou (e não é gestão) não reenvia; id inválido é recusado", async () => {
  const m = mundo({ criado_por: "outra-pessoa", vendas: [{ negocio_id: "n1", estado: "cancelada" }] });
  assert.equal((await cartoesDoCancelamento(CANC, OPS, m.deps)).status, 403);
  assert.deepEqual((await cartoesDoCancelamento(CANC, { id: "x", role: "admin" }, m.deps)).negocios, ["n1"]);
  assert.equal((await cartoesDoCancelamento("abc", OPS, m.deps)).status, 400);
});

test("espelharCancelamento envia cada cartão como o cron (u = null)", async () => {
  const m = mundo({ vendas: [{ negocio_id: "n1", estado: "cancelada" }, { negocio_id: "n2", estado: "cancelada" }] });
  const r = await espelharCancelamento(CANC, OPS, m.deps);
  assert.equal(r.status, 200);
  assert.deepEqual(m.enviados, ["n1", "n2"]);
  assert.equal(r.body.cartoes, 2);
  assert.equal(r.body.ok, true);
});
