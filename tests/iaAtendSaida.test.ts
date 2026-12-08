// 08/12: guarda de saída da IA de atendimento — o que os testes no simulador mostraram vazando.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS do servidor
import { limparBaloes } from "../api/_iaAtend.js";

test("marcação dos exemplos ([nome], [valor]) nunca chega no cliente", () => {
  assert.deepEqual(limparBaloes(["Entendi, [nome], as turmas de março já estão com o grupo fechado."]).baloes,
    ["Entendi, as turmas de março já estão com o grupo fechado."]);
  assert.deepEqual(limparBaloes(["Oi [nome]! Tudo bem?"]).baloes, ["Oi! Tudo bem?"]);
});

test("gênero com parênteses some", () => {
  assert.deepEqual(limparBaloes(["Você pretende ir sozinho(a) ou com mais alguém?"]).baloes, ["Você pretende ir só ou com mais alguém?"]);
});

test("balão que repete o anterior é tirado", () => {
  const r = limparBaloes(["Certo, sem problemas. Já já respondo com calma por aqui.", "Já já te respondo com calma por aqui 💚"]);
  assert.equal(r.baloes.length, 1);
});

test("texto normal passa igual", () => {
  assert.deepEqual(limparBaloes(["Fica R$ 40.000 a R$ 46.000 por pessoa.", "Bem-vinda à Islândia!"]).baloes,
    ["Fica R$ 40.000 a R$ 46.000 por pessoa.", "Bem-vinda à Islândia!"]);
});
