// 22/12: venda com dois pagadores — o link de cartão sai no nome e no CPF de QUEM
// paga a linha (src/venda/vendaFinal.ts + PagamentoLinhas). Antes ia sempre no do
// comprador, mesmo com outra pessoa escolhida em "De quem é este pagamento?".
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGA_TODOS, linhaVazia, pagadorDaLinha, type LinhaPagamento, type PessoaDoPagamento } from "../../src/venda/vendaFinal.ts";

const L = (pessoa: string): Pick<LinhaPagamento, "pessoa"> => ({ ...linhaVazia(), pessoa });

const laise: PessoaDoPagamento = { nome: "Laise Ellen Silva Macedo", valor: 31992, cpf: "11111111111" };
const thaize: PessoaDoPagamento = { nome: "Thaize Soares Guimarães", valor: 31992, cpf: "22222222222" };
const PESSOAS = [laise, thaize];

test("a linha da Thaize gera o link no nome e no CPF dela", () => {
  const p = pagadorDaLinha(L("Thaize Soares Guimarães"), PESSOAS, laise);
  assert.equal(p.nome, "Thaize Soares Guimarães");
  assert.equal(p.cpf, "22222222222");
});

test("a linha do comprador continua no comprador", () => {
  assert.equal(pagadorDaLinha(L("Laise Ellen Silva Macedo"), PESSOAS, laise).cpf, "11111111111");
});

test("um paga por todos cai no comprador", () => {
  assert.equal(pagadorDaLinha(L(PAGA_TODOS), PESSOAS, laise).nome, laise.nome);
});

test("linha sem pessoa marcada cai no comprador (venda de uma pessoa só)", () => {
  assert.equal(pagadorDaLinha(L(""), PESSOAS, laise).nome, laise.nome);
  assert.equal(pagadorDaLinha(L("   "), [], laise).nome, laise.nome);
});

test("nome que não está na venda cai no comprador, em vez de gerar link sem CPF", () => {
  const p = pagadorDaLinha(L("Fulano que saiu da venda"), PESSOAS, laise);
  assert.equal(p.nome, laise.nome);
  assert.equal(p.cpf, "11111111111");
});

test("acha a pessoa mesmo com acento e caixa diferentes", () => {
  assert.equal(pagadorDaLinha(L("thaize soares guimaraes"), PESSOAS, laise).cpf, "22222222222");
});

test("pessoa sem CPF devolve a pessoa certa, e quem barra é a validação da tela", () => {
  const semCpf: PessoaDoPagamento = { nome: "Thaize Soares Guimarães", valor: 31992, cpf: "" };
  const p = pagadorDaLinha(L("Thaize Soares Guimarães"), [laise, semCpf], laise);
  assert.equal(p.nome, "Thaize Soares Guimarães");
  assert.equal(String(p.cpf ?? "").replace(/\D/g, "").length, 0);
});
