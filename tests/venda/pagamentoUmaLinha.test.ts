// 23/12 — venda de UMA pessoa: as linhas de pagamento mandam no contrato.
//
// Caso que apareceu em produção: venda de uma pessoa com UMA linha de pagamento,
// só a entrada. O contrato saía "À vista" pelo valor CHEIO da venda — o total
// inteiro, de uma vez, e sem a data. Dois defeitos somados:
//   1. pagamentoLegadoDasLinhas: uma linha só de entrada virava condicao "avista"
//      e jogava fora valor e data da entrada;
//   2. api/_contrato.js: as linhas só valiam se estivessem marcadas com
//      "Pessoa: …", e essa marca só é escrita em venda de 2+ pessoas. Com uma
//      pessoa, o contrato descartava as linhas e usava o resumo qs_vendas.pagamento.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../src/venda/vendaFinal.ts";
import { montarPreviaDaPessoa, textoDoPagamentoDaVenda } from "../../api/_contrato.js";

const L = (o: Partial<F.LinhaPagamento> = {}): F.LinhaPagamento => ({ ...F.linhaVazia(), ...o });

test("uma linha só de entrada continua sendo entrada, não 'à vista'", () => {
  const p = F.pagamentoLegadoDasLinhas([L({ forma: "pix_entrada", valor: "2.000,00", data: "2026-03-18", parcelas: "1" })]);
  assert.equal(p.condicao, "entrada");
  assert.equal(p.entrada, "2.000,00");
  assert.equal(p.entrada_data, "2026-03-18");
  // E o texto do contrato para de inventar que o total sai de uma vez.
  const txt = textoDoPagamentoDaVenda(p, 12000, {});
  assert.match(txt, /^Entrada de R\$\s?2\.000,00 em 18\/03\/2026, via Pix\.$/);
  assert.doesNotMatch(txt, /vista/i);
  assert.doesNotMatch(txt, /12\.000/);
});

test("uma linha que não é entrada segue como antes (à vista / parcelado)", () => {
  const avista = F.pagamentoLegadoDasLinhas([L({ forma: "pix", valor: "1.163,00", data: "2026-12-23", parcelas: "1" })]);
  assert.equal(avista.condicao, "avista");
  assert.equal(avista.entrada, "");
  const parcelado = F.pagamentoLegadoDasLinhas([L({ forma: "credito", valor: "12.000,00", data: "2027-01-05", parcelas: "12" })]);
  assert.equal(parcelado.condicao, "parcelado");
  assert.equal(parcelado.parcelas, "12");
  assert.match(textoDoPagamentoDaVenda(parcelado, 12000, {}),
    /^12 parcelas de R\$\s?1.000,00 \(a 1ª em 05\/01\/2027\), via link de pagamento \(cartão de crédito\)\.$/);
});

test("duas ou mais linhas: entrada + resto, como já era", () => {
  const p = F.pagamentoLegadoDasLinhas([
    L({ forma: "pix_entrada", valor: "2.000,00", data: "2026-12-22", parcelas: "1" }),
    L({ forma: "credito", valor: "32.990,00", data: "2027-01-07", parcelas: "12" }),
  ]);
  assert.equal(p.condicao, "entrada");
  assert.equal(p.entrada, "2.000,00");
  assert.equal(p.parcelas, "12");
  assert.equal(p.primeira_parcela, "2027-01-07");
});

test("contrato de venda com UMA pessoa usa as linhas, mesmo sem marca de pessoa", () => {
  // O resumo velho diz "à vista"; as linhas dizem a verdade. Vence quem está certo.
  const base = { campos: { forma_pagamento: "À vista (R$ 12.000,00), via Pix.", data_venda: "23/12/2026" }, origem: {} };
  const pagamentos = [{ ordem: 1, forma: "credito", valor: 12000, data: "2027-01-05", parcelas: 12, obs: null }];
  const r = montarPreviaDaPessoa(base, { nome: "Marina Alves Ribeiro", valor: 12000, nascimento: "1990-01-01" },
    { totalDaVenda: 12000, nViajantes: 1, pagamentos });
  assert.match(r.campos.forma_pagamento, /^12 parcelas de R\$\s?1.000,00 \(a 1ª em 05\/01\/2027\), via link de pagamento \(cartão de crédito\)\./);
  assert.match(r.campos.forma_pagamento, /Total de R\$\s?12\.000,00\.$/);
  assert.equal(r.origem.forma_pagamento, "pagamento da venda");
  assert.doesNotMatch(r.campos.forma_pagamento, /vista/i);
  // Uma pessoa só não leva o aviso de "marque de quem é cada pagamento".
  assert.ok(!r.avisos.some((a: string) => /marque de quem é cada pagamento/.test(a)));
});

test("venda de 2+ pessoas sem marca: usa as linhas da venda e mantém o aviso", () => {
  const base = { campos: { forma_pagamento: "resumo velho", data_venda: "15/12/2026" }, origem: {} };
  const pagamentos = [
    { ordem: 1, forma: "pix_entrada", valor: 4000, data: "2026-12-15", parcelas: 1, obs: null },
    { ordem: 2, forma: "credito", valor: 71980, data: "2027-01-05", parcelas: 15, obs: null },
  ];
  const r = montarPreviaDaPessoa(base, { nome: "Bia Lima", valor: 37990, nascimento: "1990-01-01" },
    { totalDaVenda: 75980, nViajantes: 2, pagamentos });
  assert.match(r.campos.forma_pagamento, /^Entrada de R\$\s?4\.000,00 em 15\/12\/2026, via Pix;/);
  assert.match(r.campos.forma_pagamento, /Condições da venda total de R\$\s?75\.980,00 \(2 viajantes\)\.$/);
  assert.ok(r.avisos.some((a: string) => /marque de quem é cada pagamento/.test(a)));
});
