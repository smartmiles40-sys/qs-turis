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

// ── 09/12 (Bruno): emoji em tudo, pergunta repetida, cara de IA ──
// @ts-expect-error módulo JS do servidor
import { semEmoji, semNomeRepetido, semAberturaRepetida, perguntaRepetida } from "../api/_iaAtend.js";
// @ts-expect-error módulo JS do servidor
import { podeVoltarPraIa } from "../api/_iaAtendVivo.js";

test("emojis saem das mensagens", () => {
  assert.equal(semEmoji("Olá Ana Laura! Tudo bem? ☺️\n\nAqui é a Mariana, da Se Tu For, Eu Vou Viagens ✈️"),
    "Olá Ana Laura! Tudo bem?\n\nAqui é a Mariana, da Se Tu For, Eu Vou Viagens");
  assert.equal(semEmoji("Perfeito! ✈️💚 Qual o teto? 👍🏽"), "Perfeito! Qual o teto?");
  const r = limparBaloes(["Maravilha 😊\n\nE qual destino você tem interesse?"], { anteriores: ["Oi! Tudo bem?"], ultimoCliente: "Sim" });
  assert.ok(!/\p{Extended_Pictographic}/u.test(r.baloes.join("")));
});

test("no máximo 1 emoji, e só se o cliente usou e a gente não usou há tempo", () => {
  const r = limparBaloes(["Que delícia 😍 vai ser incrível ✈️"], { anteriores: ["Oi", "Qual destino?"], ultimoCliente: "Japão!! 😍" });
  assert.equal(r.baloes[0], "Que delícia 😍 vai ser incrível");
  const r2 = limparBaloes(["Que delícia 😍"], { anteriores: ["Oi 😊"], ultimoCliente: "Japão!! 😍" });
  assert.equal(r2.baloes[0], "Que delícia");
});

test("nome do cliente não vai em toda mensagem", () => {
  const ant = ["Olá Ana Laura! Tudo bem?"];
  assert.equal(semNomeRepetido("Certo Ana Laura, que maravilha a Tailândia", "Ana Laura", ant), "Certo, que maravilha a Tailândia");
  assert.equal(semNomeRepetido("Maravilha Ana Laura", "Ana Laura", ant), "Maravilha");
  assert.equal(semNomeRepetido("Perfeito Joana, te mando o link", "Joana Silva", ["Oi Joana!"]), "Perfeito, te mando o link");
  assert.equal(semNomeRepetido("Oi Ana Laura! Tudo bem?", "Ana Laura", ["Qual destino?"]), "Oi Ana Laura! Tudo bem?");
});

test("não abre toda mensagem com Certo/Maravilha", () => {
  assert.equal(semAberturaRepetida("Certo, que maravilha a Tailândia ano que vem\n\nVocê vai só ou com mais alguém?", ["Maravilha\n\nE qual destino?"]),
    "Que maravilha a Tailândia ano que vem\n\nVocê vai só ou com mais alguém?");
  assert.equal(semAberturaRepetida("Maravilha\n\nE qual destino?", ["Olá! Podemos sim"]), "Maravilha\n\nE qual destino?");
  assert.equal(semAberturaRepetida("Que bom que deu certo", ["Certo, te mando"]), "Que bom que deu certo");
});

test("pergunta já feita não sai de novo (simulador 08/12)", () => {
  assert.ok(perguntaRepetida("Você pretende ir sozinho(a) ou com mais alguém?", ["Você pretende ir sozinho(a) ou com mais alguém?"]));
  assert.ok(perguntaRepetida("Essa data faz sentido pra você?", ["Essa turma de 29/05 a 12/06 faz sentido pra você?"]));
  assert.ok(!perguntaRepetida("Faz sentido pra você essa faixa de investimento?", ["Essa data faz sentido?"]));
  const r = limparBaloes(["Entendi, que pena. Posso registrar seu interesse. Você pretende ir sozinho ou com mais alguém?"],
    { jaFalou: true, anteriores: ["As turmas de março fecharam. Você pretende ir sozinho ou com mais alguém?"], ultimoCliente: "Vocês avisam se abrir vaga?" });
  assert.equal(r.baloes[0], "Entendi, que pena. Posso registrar seu interesse.");
  const so = limparBaloes(["Você pretende ir sozinho ou com mais alguém?"], { jaFalou: true, anteriores: ["Você pretende ir sozinho ou com mais alguém?"] });
  assert.equal(so.baloes.length, 1);
});

test("conversa com gente volta pra IA, menos quando assumiram de propósito", () => {
  assert.equal(podeVoltarPraIa({ motivo: "respondeu pelo celular" }), true);
  assert.equal(podeVoltarPraIa({ motivo: "SDR respondeu pelo QS" }), true);
  assert.equal(podeVoltarPraIa({ motivo: "o cliente escreveu fora do horário da IA" }), true);
  assert.equal(podeVoltarPraIa({ motivo: "botão Assumir" }), false);
  assert.equal(podeVoltarPraIa({ motivo: "IA passou pro SDR" }), false);
  assert.equal(podeVoltarPraIa({ motivo: "a conversa passou de 40 mensagens da IA sem fechar" }), false);
});
