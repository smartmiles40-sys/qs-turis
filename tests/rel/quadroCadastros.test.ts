import test from "node:test";
import assert from "node:assert/strict";
import { lerQuando, textoEmbarque, urgente } from "../../src/rel/clientes/quadroCadastros.ts";

const H = "2026-12-17";
test("quadro de cadastros: texto do embarque", () => {
  const t = (embarque: string | null, quando: "frente" | "sem_data" | "passada" = "frente") => textoEmbarque({ embarque, quando }, H);
  assert.equal(t("2026-12-17"), "embarca hoje");
  assert.equal(t("2026-12-18"), "embarca amanhã");
  assert.equal(t("2027-01-01"), "embarca em 15 dias");
  assert.equal(t("2026-12-10"), "em viagem");
  assert.equal(t("2025-03-10", "passada"), "viajou em 03/2025");
  assert.equal(t(null, "sem_data"), "sem data de embarque");
});
test("quadro de cadastros: urgente só com dado faltando e embarque em até 30 dias", () => {
  const u = (embarque: string, faltando: string[]) => urgente({ embarque, faltando, quando: "frente" }, H);
  assert.equal(u("2027-01-16", ["cpf"]), true);
  assert.equal(u("2027-01-17", ["cpf"]), false);
  assert.equal(u("2026-12-20", []), false);
});
test("quadro de cadastros: filtro desconhecido no endereço cai em viagem pela frente", () => {
  assert.equal(lerQuando("xyz"), "frente"); assert.equal(lerQuando("todos"), "todos");
});
