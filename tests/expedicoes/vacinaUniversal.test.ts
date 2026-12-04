// Vacina universal da pessoa (porte do aac9741): herança × espelho, "Dispensado" intocável.
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/vacinaUniversal.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { camposVacinaAEspelhar, estadoCanonicoVacina, planoPropagacaoVacina, type ReqVacina } from "../../src/expedicoes/lib/prontidao/vacina-regra.ts";

const AGORA = "2026-12-03T12:00:00.000Z";
const reqs: ReqVacina[] = [
  { id: "egito", arquivo_id: "cert", status: "Aprovado", validade: "2030-01-01" },
  { id: "tailandia", arquivo_id: "cert", status: "Enviado", validade: null },
  { id: "peru", arquivo_id: null, status: "Pendente", validade: null },
  { id: "japao", arquivo_id: null, status: "Dispensado", validade: null },
];

test("espelho: aprovar numa expedição aprova nas outras, menos Dispensado e a própria", () => {
  const plano = planoPropagacaoVacina(reqs, { status: "Aprovado" }, { sobrescrever: true, exceto: "egito", agora: AGORA });
  assert.deepEqual(plano.map((p) => p.id), ["tailandia", "peru"]);
  assert.deepEqual(plano[0].upd, { status: "Aprovado", verificado_em: AGORA });
});

test("espelho: Dispensado nunca é propagado (é decisão por destino)", () => {
  const plano = planoPropagacaoVacina(reqs, { status: "Dispensado" }, { sobrescrever: true });
  assert.equal(plano.length, 0);
});

test("espelho: remover o arquivo limpa nas outras linhas", () => {
  const plano = planoPropagacaoVacina(reqs, { arquivo_id: null }, { sobrescrever: true, exceto: "egito" });
  assert.deepEqual(plano, [{ id: "tailandia", upd: { arquivo_id: null } }, { id: "peru", upd: { arquivo_id: null } }]);
});

test("herança: só preenche slot sem arquivo", () => {
  const plano = planoPropagacaoVacina(reqs, { arquivo_id: "cert", status: "Aprovado", validade: "2030-01-01" }, { sobrescrever: false, agora: AGORA });
  assert.deepEqual(plano, [{ id: "peru", upd: { arquivo_id: "cert", validade: "2030-01-01", status: "Aprovado", verificado_em: AGORA } }]);
});

test("estado canônico: validade mais recente e Aprovado se algum já foi", () => {
  assert.deepEqual(estadoCanonicoVacina(reqs), { validade: "2030-01-01", status: "Aprovado" });
  assert.deepEqual(estadoCanonicoVacina([{ id: "a", arquivo_id: "x", status: "Enviado", validade: null }]), { validade: null, status: "Enviado" });
});

test("campos a espelhar: só arquivo/status/validade e nunca status Dispensado", () => {
  assert.deepEqual(camposVacinaAEspelhar({ status: "Aprovado", observacoes: "x", validade: null }), ["status", "validade"]);
  assert.deepEqual(camposVacinaAEspelhar({ status: "Dispensado", numero: "1" }), []);
});
