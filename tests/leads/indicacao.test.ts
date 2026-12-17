import test from "node:test";
import assert from "node:assert/strict";
import { jaTemIndicacao, oQueFazer, podeNaFicha, podeRegistrar } from "../../api/_indicacaoRegras.js";

const l = (status: string, id = status) => ({ id, status });
test("indicação: telefone novo ou só perdido vira lead novo", () => {
  assert.equal(oQueFazer([]).acao, "criar");
  assert.equal(oQueFazer([l("perdido")]).acao, "criar");
});
test("indicação: lead aberto é aproveitado, mesmo com um ganho ou perdido mais novo", () => {
  const r = oQueFazer([l("perdido"), l("ganho"), l("em_prospeccao")]);
  assert.equal(r.acao, "aproveitar"); assert.equal(r.lead?.id, "em_prospeccao");
});
test("indicação: quem já está com o especialista só registra", () => {
  assert.equal(oQueFazer([l("perdido"), l("ganho")]).acao, "registrar");
});
test("indicação: quem já indicou primeiro não é trocado pelo cadastro", () => {
  assert.equal(jaTemIndicacao({ indicado_por_nome: "Ana" }), true);
  assert.equal(jaTemIndicacao({ indicado_por_nome: null }), false);
});
test("indicação: permissões", () => {
  assert.equal(podeRegistrar({ role: "sdr" }), true);
  assert.equal(podeRegistrar({ role: "sdr", is_active: false }), false);
  assert.equal(podeRegistrar({ role: "espectador", setores: [] }), false);
  assert.equal(podeNaFicha({ role: "sdr", setores: ["comercial"] }), false);
  assert.equal(podeNaFicha({ role: "espectador", setores: ["relacionamento"] }), true);
});
