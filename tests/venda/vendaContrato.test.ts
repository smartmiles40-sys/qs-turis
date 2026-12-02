// 02/12 (Bruno): o que foi digitado/corrigido no CONTRATO aparece no Subir venda (src/venda/vendaFinal.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../src/venda/vendaFinal.ts";
import { pessoaVazia } from "../../src/venda/vendaRegras.ts";

const campos = {
  tipo: "pacote", nome: "Maria  da Silva", cpf: "529.982.247-25", rg: "12.345.678-9", nascimento: "10/03/1980",
  endereco: "Rua X, 160, São Paulo/SP", email: "Maria@Exemplo.com", telefone: "(11) 99999-0000",
  viajante: "Ana da Silva, nascido(a) em 05/06/2015, menor de idade, representado(a) pelo(a) CONTRATANTE",
  destino: "Itália: Roma e Toscana", inclusos: "Hospedagem: 7 noites\nTraslados", ida: "10/04/2027", volta: "20/04/2027",
  valor_total: "26.990,00", forma_pagamento: "Entrada de R$ 2.000,00 via Pix e 10x no cartão", expedicao: "",
};

test("datas e menor do contrato", () => {
  assert.equal(F.dataIsoDoContrato("10/03/1980"), "1980-03-10");
  assert.equal(F.dataIsoDoContrato("31/02/2020"), "", "data que não existe");
  assert.equal(F.dataIsoDoContrato("2027-04-10T00:00"), "2027-04-10");
  assert.deepEqual(F.menorDoContrato(campos.viajante), { nome: "Ana da Silva", nascimento: "2015-06-05" });
  assert.deepEqual(F.menorDoContrato("Pedro Souza"), { nome: "Pedro Souza", nascimento: "" });
  assert.equal(F.menorDoContrato(""), null);
});

test("qual contrato vale pro titular e no formato da venda", () => {
  const ks: F.ContratoDoCartao[] = [
    { id: "k3", status: "enviado", criado_em: "2026-12-02T10:00:00Z", venda_pessoa_id: "vp-filho", campos: { ...campos, nome: "Outra" } },
    { id: "k2", status: "cancelado", criado_em: "2026-12-02T09:00:00Z", venda_pessoa_id: null, campos: { ...campos, nome: "Cancelado" } },
    { id: "k1", status: "enviado", criado_em: "2026-12-01T09:00:00Z", venda_pessoa_id: null, campos },
  ];
  const d = F.dadosDoContrato(ks, "vp-comprador")!;
  assert.equal(d.contratoId, "k1", "o de outra pessoa e o cancelado não contam");
  assert.deepEqual(d.pessoa, { nome: "Maria da Silva", cpf: "52998224725", nascimento: "1980-03-10", email: "maria@exemplo.com", telefone: "(11) 99999-0000" });
  assert.equal(d.rg, "12.345.678-9");
  assert.equal(d.endereco, "Rua X, 160, São Paulo/SP");
  assert.equal(d.valor, 26990);
  assert.equal(d.ida, "2027-04-10");
  assert.equal(d.tipo, "pacote");
  assert.equal(d.menor?.nome, "Ana da Silva");
  // Contrato do comprador da família também vale; o assinado ganha do mais novo.
  const comp = F.dadosDoContrato([
    { id: "a", status: "enviado", criado_em: "2026-12-03T00:00:00Z", venda_pessoa_id: "vp-comprador", campos },
    { id: "b", status: "assinado", criado_em: "2026-12-01T00:00:00Z", venda_pessoa_id: null, campos },
  ], "vp-comprador")!;
  assert.equal(comp.contratoId, "b");
  assert.equal(F.dadosDoContrato([], null), null);
});

test("pessoa com contrato: nunca troca por vazio; sobrescreve só se o contrato é mais novo", () => {
  const atual = { ...pessoaVazia(), nome: "maria (lead)", email: "velho@x.com", telefone: "11999990000", cpf: "" };
  const doK = { nome: "Maria da Silva", email: "novo@x.com", telefone: "(11) 99999-0000", cpf: "52998224725", nascimento: "" };
  const so = F.pessoaComContrato(atual, doK, false);
  assert.equal(so.pessoa.nome, "maria (lead)", "contrato mais velho: não troca o que existe");
  assert.equal(so.pessoa.cpf, "52998224725", "mas completa o vazio");
  assert.deepEqual(so.mudou, ["cpf"]);
  const tudo = F.pessoaComContrato(atual, doK, true);
  assert.equal(tudo.pessoa.nome, "Maria da Silva");
  assert.equal(tudo.pessoa.email, "novo@x.com");
  assert.equal(tudo.pessoa.telefone, "11999990000", "mesmo número formatado diferente não conta como mudança");
  assert.ok(!tudo.mudou.includes("telefone"));
  assert.equal(tudo.pessoa.nascimento, "", "vazio do contrato nunca apaga");
  assert.equal(F.contratoMaisNovo("2026-12-02T10:00:00Z", "2026-12-01T10:00:00Z"), true);
  assert.equal(F.contratoMaisNovo("2026-12-01T10:00:00Z", "2026-12-02T10:00:00Z"), false);
  assert.equal(F.contratoMaisNovo("2026-12-01T10:00:00Z", null), true, "sem venda gravada: o contrato vale");
});

test("item que nasce do contrato", () => {
  const d = F.dadosDoContrato([{ id: "k", status: "enviado", criado_em: "x", campos }], null)!;
  assert.deepEqual(F.itemPeloContrato(d, "pacote"), {
    data_inicio: "2027-04-10", data_fim: "2027-04-20", dados: { destino: "Itália: Roma e Toscana", inclui: "Hospedagem: 7 noites\nTraslados" },
  });
  assert.deepEqual(F.itemPeloContrato(d, "expedicao"), { data_inicio: "", data_fim: "", dados: {} }, "expedição: datas da própria expedição");
});

test("venda_do_contrato: contrato de PACOTE marca o item (antes virava null)", () => {
  assert.equal(F.lerVendaDoContrato({ tipo: "pacote", servico: "pacote", pessoas: [{ nome: "Ana" }] })!.tipo, "pacote");
  assert.equal(F.lerVendaDoContrato({ tipo: "pacote", servico: "aereo", pessoas: [{ nome: "Ana" }] })!.tipo, "aereo");
  assert.equal(F.lerVendaDoContrato({ tipo: "expedicao", pessoas: [] })!.tipo, "expedicao");
  const r = F.lerVendaDoContrato({ pessoas: [{ nome: "Ana", comprador: true, valor: 100 }, { nome: "Bia", valor: "1500.5" }, { nome: "Caio", valor: null }] })!;
  assert.deepEqual(r.pessoas.map((p) => p.valor), [100, 1500.5, null]);
});
