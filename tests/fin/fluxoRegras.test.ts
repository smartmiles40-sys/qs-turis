import { test } from "node:test";
import assert from "node:assert/strict";
import { filtroDeCategoria, fimDoMes } from "../../src/fin-stfv/fluxoRegras.ts";
test("fim do mês", () => { assert.deepEqual(["2026-02", "2028-02", "2026-12", "2026-11"].map(fimDoMes), ["2026-02-28", "2028-02-29", "2026-12-31", "2026-11-30"]); });
test("filtro de categoria inclui o 'sem categoria', que é nulo no banco", () => {
  assert.deepEqual(filtroDeCategoria(null), { tipo: "todas" });
  assert.deepEqual(filtroDeCategoria(["a", "b"]), { tipo: "in", ids: ["a", "b"] });
  assert.deepEqual(filtroDeCategoria(["_sem"]), { tipo: "nulo" });
  assert.deepEqual(filtroDeCategoria(["a", "_sem"]), { tipo: "or", expr: "categoria_id.is.null,categoria_id.in.(a)" });
});
