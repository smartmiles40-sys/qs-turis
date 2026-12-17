import { test } from "node:test";
import assert from "node:assert/strict";
import { ehHashDoFinStfv } from "../../src/fin-stfv/acesso.ts";
const em = (hash: string) => { (globalThis as { window?: unknown }).window = { location: { hash } }; return ehHashDoFinStfv(); };
test("telas do financeiro e o Kanban aberto por ele ficam na casca do financeiro", () => {
  for (const h of ["#financeiro-stfv", "#financeiro-stfv/conversas/abc", "#kanban?de=stfv", "#kanban/bx-39?de=stfv", "#kanban/bx-39?de=stfv&cartao=1", "#kanban/bx-39?cartao=1&de=stfv"]) assert.equal(em(h), true, h);
});
test("Kanban de outra área não cai no financeiro", () => {
  for (const h of ["#kanban", "#kanban/bx-39?de=fin", "#kanban?de=rel", "#fin/conversas", "#kanban?de=stfvx", ""]) assert.equal(em(h), false, h);
});
