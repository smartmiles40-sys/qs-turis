// "Quem divide com quem — e de onde vem" (08/12/2026).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/roomingOrigem.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularPedidos, fraseDaFonte, type PaxOrigem } from "../../src/expedicoes/rooming/origem.ts";

const pax = (id: string, nome: string, extra: Partial<PaxOrigem> = {}): PaxOrigem => ({
  id, nome_completo: nome, status_reserva: "Confirmado", ...extra,
});

test("conexão do Ops vira um pedido com fonte 'ops' e quem/quando", () => {
  const reg = { conexao_viagem_id: { por: "u1", em: "2026-12-08T15:00:00Z" } };
  const { pedidos } = calcularPedidos([
    pax("a", "Ana Souza", { conexao_viagem_id: "c1", rooming_origem: reg }),
    pax("b", "Bia Lima", { conexao_viagem_id: "c1" }),
  ]);
  assert.equal(pedidos.length, 1);
  assert.equal(pedidos[0].fontes[0].tipo, "ops");
  assert.equal(pedidos[0].fontes[0].por, "u1");
  assert.match(fraseDaFonte(pedidos[0].fontes[0], () => "Antônio"), /por Antônio em/);
});

test("inscrição dos dois lados soma no MESMO pedido, com o texto exato", () => {
  const { pedidos } = calcularPedidos([
    pax("a", "Lucy Medeiros Silva", { acompanhante_nome: "Silvana Sales", acompanhante_divide_quarto: "Dividir só o quarto" }),
    pax("b", "Silvana Helena Azevedo de Oliveira Sales", { acompanhante_dividir_com: "Lucy Medeiros" }),
  ]);
  assert.equal(pedidos.length, 1);
  const tipos = pedidos[0].fontes.map((f) => f.tipo).sort();
  assert.deepEqual(tipos, ["dividir_com", "inscricao"]);
  const insc = pedidos[0].fontes.find((f) => f.tipo === "inscricao")!;
  assert.equal(insc.texto, "Silvana Sales");
  assert.equal(insc.detalhe, "Dividir só o quarto");
  assert.match(fraseDaFonte(insc, () => null), /antes do registro/);
});

test("inscrição que aponta pra quem já está na conexão entra como fonte extra", () => {
  const { pedidos } = calcularPedidos([
    pax("a", "Ricardo Mont Alverne", { conexao_viagem_id: "c1", acompanhante_nome: "Ana Lysia Mont Alverne" }),
    pax("b", "Ana Lysia Dias Mont Alverne", { conexao_viagem_id: "c1" }),
  ]);
  assert.equal(pedidos.length, 1);
  assert.deepEqual(pedidos[0].fontes.map((f) => f.tipo), ["ops", "inscricao"]);
});

test("'Não' e nome que ninguém tem não viram pedido", () => {
  const { pedidos, semPar } = calcularPedidos([
    pax("a", "Ana Lysia", { acompanhante_dividir_com: "Nao" }),
    pax("b", "Elias Gomes", { acompanhante_nome: "Fulano de Tal" }),
  ]);
  assert.equal(pedidos.length, 0);
  assert.equal(semPar.length, 1);
  assert.equal(semPar[0].motivo, "nao_achado");
});

test("cancelado não entra; registro do sistema diz 'pelo sistema/viajante'", () => {
  const { pedidos } = calcularPedidos([
    pax("a", "Ana Souza", { acompanhante_dividir_com: "Bia Lima", rooming_origem: { acompanhante_dividir_com: { por: null, em: "2026-12-07T10:00:00Z" } } }),
    pax("b", "Bia Lima"),
    pax("c", "Bia Lima", { status_reserva: "Cancelado" }),
  ]);
  assert.equal(pedidos.length, 1);
  assert.match(fraseDaFonte(pedidos[0].fontes[0], () => null), /pelo sistema\/viajante/);
});
