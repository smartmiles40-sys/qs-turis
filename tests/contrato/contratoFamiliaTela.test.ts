// 02/12 (Bruno): "Enviar contrato para todos (N)" — regras puras da tela (src/closer/contratoFamiliaTela.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { comFaltaDeDado, copiarDadosDaViagem, quemRecebeAgora, resumoDoEnvio, rotuloEnviarTodos } from "../../src/closer/contratoFamiliaTela.ts";

const P = (id: string, o: Partial<{ nome: string; comprador: boolean; bloqueios: string[]; ativo: unknown }> = {}) => ({
  venda_pessoa_id: id, nome: o.nome ?? id, comprador: o.comprador ?? false, bloqueios: o.bloqueios ?? [], ativo: o.ativo ?? null,
});

test("quem recebe agora: marcados, sem falta e sem contrato vivo (comprador sempre)", () => {
  const ps = [
    P("c", { comprador: true }), P("a"), P("b", { bloqueios: ["Sem CPF."] }), P("d", { ativo: { id: "k" } }), P("e"),
  ];
  assert.deepEqual(quemRecebeAgora(ps, new Set()).map((p) => p.venda_pessoa_id), ["c", "a", "e"]);
  assert.deepEqual(quemRecebeAgora(ps, new Set(["e", "c"])).map((p) => p.venda_pessoa_id), ["c", "a"], "comprador não desmarca");
  assert.deepEqual(comFaltaDeDado(ps).map((p) => p.venda_pessoa_id), ["b"]);
  // Corrigiu o dado de "b" e os outros já receberam: o próximo clique só manda pra quem falta.
  const depois = [P("c", { comprador: true, ativo: {} }), P("a", { ativo: {} }), P("b"), P("d", { ativo: {} }), P("e", { ativo: {} })];
  assert.deepEqual(quemRecebeAgora(depois, new Set()).map((p) => p.venda_pessoa_id), ["b"]);
});

test("resumo do envio: por pessoa, numa frase", () => {
  const tudo = resumoDoEnvio([{ nome: "Ana Souza", resultado: "enviado" }, { nome: "Pedro", resultado: "enviado" }]);
  assert.equal(tudo.tom, "ok");
  assert.match(tudo.texto, /2 contratos enviados .*Ana, Pedro/);
  const parte = resumoDoEnvio([{ nome: "Ana", resultado: "enviado" }, { nome: "Bia Lima", resultado: "bloqueado" }]);
  assert.equal(parte.tom, "aviso");
  assert.match(parte.texto, /1 pessoa ficou de fora por falta de dado \(Bia\)/);
  assert.match(parte.texto, /Quem já recebeu não recebe de novo/);
  assert.equal(resumoDoEnvio([{ nome: "Ana", resultado: "erro" }]).tom, "erro");
  assert.match(resumoDoEnvio([{ nome: "Ana", resultado: "pulado" }]).texto, /já tinham contrato/);
  assert.match(resumoDoEnvio([{ nome: "Ana", resultado: "adiado" }]).texto, /clique de novo/);
});

test("rótulo do botão", () => {
  assert.equal(rotuloEnviarTodos(3, false), "Enviar contrato para todos (3)");
  assert.equal(rotuloEnviarTodos(0, false), "Ninguém a enviar agora");
  assert.match(rotuloEnviarTodos(3, true), /Gerando/);
});

// 15/12: copiar o contrato de uma pessoa pra outra.
test("copiar dados da viagem: nunca leva dado pessoal nem valor; vazio não apaga; respeita o que é pra manter", () => {
  const todos = ["tipo", "nome", "cpf", "rg", "nascimento", "endereco", "email", "telefone", "viajante", "expedicao", "destino", "tipo_pacote",
    "inclusos", "nao_inclusos", "ida", "volta", "passagem", "seguro", "valor_total", "forma_pagamento", "vendedor", "data_venda", "roteiro"];
  const ana = Object.fromEntries(todos.map((k) => [k, `ana-${k}`])) as Record<string, string>;
  const bene = Object.fromEntries(todos.map((k) => [k, `bene-${k}`])) as Record<string, string>;
  ana.seguro = " ";
  const antes = { ...bene };
  const r = copiarDadosDaViagem(ana, bene, ["passagem"]);
  for (const k of ["nome", "cpf", "rg", "nascimento", "endereco", "email", "telefone", "viajante", "valor_total", "seguro", "passagem"]) assert.equal(r.campos[k], `bene-${k}`, k);
  for (const k of ["tipo", "expedicao", "destino", "tipo_pacote", "inclusos", "nao_inclusos", "ida", "volta", "forma_pagamento", "vendedor", "data_venda", "roteiro"]) assert.equal(r.campos[k], `ana-${k}`, k);
  assert.equal(r.mudou.length, 12);
  assert.deepEqual(bene, antes, "não mexe no original (pra dar pra desfazer)");
  assert.deepEqual(copiarDadosDaViagem(r.campos, r.campos).mudou, []);
});
