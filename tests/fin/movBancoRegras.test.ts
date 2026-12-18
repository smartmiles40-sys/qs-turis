import { test } from "node:test";
import assert from "node:assert/strict";
import { montarDias, diaTemPendencia, type MovSis, type LinhaExt } from "../../src/fin-stfv/movBancoRegras.ts";

const mov = (id: string, data: string, valor: number, origem: MovSis["origem"] = "baixa"): MovSis =>
  ({ id, origem, data, valor, descricao: id, categoria_id: null, pessoa_id: null, lancamento_id: null });
const ext = (id: string, data: string, valor: number, status: LinhaExt["status"], baixa_id: string | null = null, extra: Partial<LinhaExt> = {}): LinhaExt =>
  ({ id, data, valor, descricao: id, status, baixa_id, transferencia_id: null, auto: null, ...extra });

test("dia sem extrato, conciliado simples, multi-baixa, pendente e só no sistema", () => {
  const dias = montarDias({
    de: "2026-12-01", ate: "2026-12-31", saldoAntes: 1000, extratoDe: { b3: "e3", b4: "e3" },
    movs: [mov("b1", "2026-12-01", 100), mov("b2", "2026-12-02", -50), mov("b3", "2026-12-02", 30), mov("b4", "2026-12-02", 20), mov("b5", "2026-12-02", 7)],
    exts: [ext("e2", "2026-12-02", -50, "conciliado", "b2", { auto: "baixa" }), ext("e3", "2026-12-02", 50, "conciliado"), ext("e9", "2026-12-02", 99, "pendente")],
  });
  assert.equal(dias.length, 2);
  const [d1, d2] = dias;
  assert.deepEqual(d1.motivos, ["Extrato não importado"]);
  assert.equal(d1.pares[0].situacao, "sem_extrato");
  assert.equal(d1.saldoSis, 1100);
  assert.equal(d2.totalSis, 7);
  assert.equal(d2.totalBanco, 99);
  assert.equal(d2.saldoSis, 1107);
  const sit = Object.fromEntries(d2.pares.map((p) => [p.chave, p]));
  assert.equal(sit["e:e2"].situacao, "conciliado");
  assert.equal(sit["e:e2"].automatico, true);
  assert.deepEqual(sit["e:e3"].sis.map((m) => m.id), ["b3", "b4"]);
  assert.equal(sit["e:e9"].situacao, "pendente");
  assert.equal(sit["m:b5"].situacao, "so_sistema");
  assert.deepEqual(d2.motivos, ["1 do banco sem conciliar", "1 só no sistema"]);
});

test("dia todo conciliado não tem pendência; extrato arquivado não soma no banco", () => {
  const [d] = montarDias({
    de: "2026-12-01", ate: "2026-12-31", saldoAntes: 0, extratoDe: {},
    movs: [mov("b1", "2026-12-05", 10)],
    exts: [ext("e1", "2026-12-05", 10, "conciliado", "b1"), ext("e2", "2026-12-05", -3, "arquivado")],
  });
  assert.equal(diaTemPendencia(d), false);
  assert.equal(d.totalBanco, 10);
});

test("par em outro dia: fica no dia do extrato e fora do período some", () => {
  const dias = montarDias({
    de: "2026-12-01", ate: "2026-12-31", saldoAntes: 0, extratoDe: {},
    movs: [mov("b1", "2026-11-30", 10), mov("b2", "2026-12-31", 5)],
    exts: [ext("e1", "2026-12-01", 10, "conciliado", "b1"), ext("e2", "2027-01-02", 5, "conciliado", "b2")],
  });
  assert.deepEqual(dias.map((d) => [d.data, d.pares.length]), [["2026-12-01", 1], ["2026-12-31", 0]]);
  assert.equal(dias[1].totalSis, 5);
});
