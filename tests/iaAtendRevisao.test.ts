// 10/12: revisão da resposta da IA antes de mandar — casos tirados das conversas reais de 08–10/12.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS do servidor
import { problemasDaResposta, corrigirResposta, perguntasJaRespondidas, limparBaloes } from "../api/_iaAtend.js";

const cli = (texto: string) => ({ papel: "cliente", texto });

test("Letícia: 'marquei' sem ter marcado é pego, e vira pedido de e-mail", () => {
  const baloes = ["Perfeito Le, marquei para segunda-feira (14/12) às 11:00 com o especialista Bruno, preciso só do seu e-mail para eu enviar o convite, por favor?"];
  const ctx: any = { estado: "aberta", ficha: {}, opcoes: ["x"] };
  assert.equal(problemasDaResposta(baloes, { ctx }).length, 1);
  const r = corrigirResposta(baloes, { ctx });
  assert.ok(!/marquei/i.test(r.baloes.join(" ")));
  assert.ok(/e-mail/i.test(r.baloes.join(" ")));
});

test("depois de agendar de verdade, 'marquei' pode", () => {
  const ctx: any = { estado: "agendou" };
  assert.deepEqual(problemasDaResposta(["Marquei pra segunda às 11h, te mandei o convite"], { ctx }), []);
});

test("'vou deixar marcado' (futuro) não conta como mentira", () => {
  assert.deepEqual(problemasDaResposta(["Pra eu deixar marcado, me passa seu e-mail?"], { ctx: { estado: "aberta" } }), []);
});

test("Gabriela: 'vou checar a possibilidade com o especialista' vira passagem pro SDR", () => {
  const baloes = ["Certo, entendi que preferem à noite, vou checar a possibilidade com o especialista, sem problema"];
  const ctx: any = { estado: "aberta" };
  assert.equal(problemasDaResposta(baloes, { ctx }).length, 1);
  corrigirResposta(baloes, { ctx });
  assert.equal(ctx.estado, "transferiu");
  assert.match(ctx.desfecho.resumo, /checar/);
});

test("'te retorno assim que' também é promessa", () => {
  assert.equal(problemasDaResposta(["Vou ver aqui e te retorno assim que tiver"], { ctx: { estado: "aberta" } }).length, 1);
});

test("Wellida: 'eu e meu marido' já responde 'vai sozinha?'", () => {
  const historico = [cli("Oiee\nEu e meu marido")];
  const baloes = ["Oii, você vai sozinha ou vem alguém com você?"];
  const achou = perguntasJaRespondidas(baloes, historico);
  assert.equal(achou.length, 1);
  assert.equal(achou[0].tema, "quem vai junto");
});

test("destino já dito não é perguntado de novo", () => {
  const historico = [cli("A que vai para Tailândia")];
  assert.equal(perguntasJaRespondidas(["E qual destino vocês têm interesse?"], historico).length, 1);
});

test("mensagem do formulário com '2027' não conta como 'quando'", () => {
  const historico = [cli("Olá! Sou Emilly e acabei de preencher o formulário da Expedição Tailândia 2027. Quero seguir os próximos passos.")];
  assert.deepEqual(perguntasJaRespondidas(["Para quando vocês pretendem viajar?"], historico), []);
});

test("pergunta nova, sobre algo que o cliente não disse, passa", () => {
  const historico = [cli("Eu e meu marido")];
  assert.deepEqual(problemasDaResposta(["Vocês já viram a página com o roteiro?"], { ctx: { estado: "aberta" }, historico }), []);
});

test("corrigir tira a pergunta repetida mas deixa o resto", () => {
  const historico = [cli("Eu e meu marido")];
  const r = corrigirResposta(["Que bom, a Tailândia é linda nessa época do festival. Vocês vão sozinhos ou com mais alguém?"], { ctx: { estado: "aberta" }, historico });
  assert.ok(!/sozinh/.test(r.baloes.join(" ")));
  assert.ok(/Tailândia/.test(r.baloes.join(" ")));
});

test("Gabriela: roteiro em 18 balões não perde o resto — junta no 3º", () => {
  const dias = Array.from({ length: 18 }, (_, i) => `Dia ${i + 1}: passeio número ${i + 1}`);
  const r = limparBaloes(dias);
  assert.equal(r.baloes.length, 3);
  assert.match(r.baloes[2], /Dia 18/);
});

test("texto gigante é cortado no fim de um parágrafo e avisa", () => {
  const dias = Array.from({ length: 60 }, (_, i) => `Dia ${i + 1}: um dia inteiro de passeios pela cidade e arredores`);
  const r = limparBaloes(["Segue o roteiro", dias.join("\n")]);
  assert.equal(r.cortouTexto, true);
  assert.ok(r.baloes.every((b: string) => b.length <= 1200));
  assert.match(r.baloes[1], /arredores$/);
});

test("emoji grudado entre palavras vira seta (GRU✈️Bangkok)", () => {
  assert.match(limparBaloes(["Voos GRU✈️Bangkok e domésticos"]).baloes[0], /GRU → Bangkok/);
});

test("'unknown' nunca chega no cliente", () => {
  const r = limparBaloes(["Recebi uma mensagem tipo unknown do seu WhatsApp", "Pode me mandar escrito?"]);
  assert.deepEqual(r.baloes, ["Pode me mandar escrito?"]);
});
