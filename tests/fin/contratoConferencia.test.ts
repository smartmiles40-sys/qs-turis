import { test } from "node:test";
import assert from "node:assert/strict";
import { situacaoDoContrato, type ContratoQs, type PessoaVenda } from "../../src/fin-stfv/contratoConferencia.ts";

const venda = { id: "v1", negocio_id: "n1", cliente_id: "c1" };
const pes = (id: string, cliente: string, comprador = false): PessoaVenda => ({ id, venda_id: "v1", cliente_id: cliente, comprador, removida_em: null });
const ct = (status: string, venda_pessoa_id: string | null, extra: Partial<ContratoQs> = {}): ContratoQs => ({ venda_id: null, negocio_id: "n1", venda_pessoa_id, status, criado_em: "2026-12-01", ...extra });

test("2 passageiros: cada um precisa do seu contrato assinado", () => {
  const ps = [pes("p1", "c1", true), pes("p2", "c2")];
  const s1 = situacaoDoContrato(venda, ps, [ct("assinado", "p1"), ct("enviado", "p2")]);
  assert.deepEqual([s1.assinados, s1.total, s1.pendente], [1, 2, true]);
  const s2 = situacaoDoContrato(venda, ps, [ct("assinado", "p1"), ct("cancelado", "p2"), ct("assinado", "p2", { venda_id: "v1", negocio_id: null })]);
  assert.equal(s2.pendente, false);
});

test("contrato antigo do cartão vale só para o titular", () => {
  const s = situacaoDoContrato(venda, [pes("p1", "c1", true), pes("p2", "c2")], [ct("assinado", null)]);
  assert.deepEqual(s.pessoas.map((p) => p.status), ["assinado", "sem_contrato"]);
});

test("venda sem lista de quem vai: o cliente é quem assina", () => {
  const s = situacaoDoContrato(venda, [], []);
  assert.deepEqual([s.total, s.pendente, s.pessoas[0].status], [1, true, "sem_contrato"]);
});

