import { test } from "node:test";
import assert from "node:assert/strict";
import { gerarSenha, modulosDaPessoa, papelDosModulos } from "../../src/components/sdr/settings/acessosRegras.ts";
test("módulos viram papel e setores", () => {
  assert.deepEqual(papelDosModulos(["sdr"], false), { role: "sdr", setores: ["comercial"] });
  assert.deepEqual(papelDosModulos(["financeiro"], false), { role: "financeiro", setores: ["financeiro"] });
  assert.deepEqual(papelDosModulos(["closer", "relacionamento"], false), { role: "closer", setores: ["comercial", "relacionamento"] });
  assert.deepEqual(papelDosModulos(["relacionamento", "operacional"], true), { role: "gestor", setores: ["relacionamento", "operacional"] });
  assert.deepEqual(papelDosModulos(["marketing"], false), { role: "marketing", setores: ["comercial", "marketing"] });
});
test("combinações que o QS não suporta são recusadas", () => {
  for (const m of [[], ["sdr", "closer"], ["relacionamento", "financeiro"]] as const) assert.ok("erro" in papelDosModulos([...m], false));
});
test("ida e volta não muda o acesso de ninguém", () => {
  for (const u of [{ role: "sdr", setores: ["comercial"] }, { role: "closer", setores: ["comercial"] }, { role: "operacional", setores: ["operacional"] }, { role: "gestor", setores: ["financeiro"] },
    { role: "gestor", setores: ["comercial", "relacionamento", "marketing"] }, { role: "marketing", setores: ["comercial", "marketing"] }] as const) {
    const { mods, gestor } = modulosDaPessoa({ role: u.role, setores: [...u.setores] });
    assert.deepEqual(papelDosModulos(mods, gestor), { role: u.role, setores: [...u.setores] });
  }
});
test("senha gerada", () => { const s = gerarSenha(); assert.equal(s.length, 14); assert.notEqual(s, gerarSenha()); assert.doesNotMatch(s, /[0O1lI]/); });
