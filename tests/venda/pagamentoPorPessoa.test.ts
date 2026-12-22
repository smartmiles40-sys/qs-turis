// 22/12 (Everton): venda com 2+ pessoas — cada linha de pagamento diz de quem é e o
// contrato de cada pessoa sai só com o pagamento dela (src/venda/vendaFinal.ts + api/_contrato.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../src/venda/vendaFinal.ts";
import { montarPreviaDaPessoa, pessoaDaLinhaDePagamento, textoDasLinhasDePagamento } from "../../api/_contrato.js";

const L = (o: Partial<F.LinhaPagamento> = {}): F.LinhaPagamento => ({ ...F.linhaVazia(), ...o });
const ana = { nome: "Ana Souza", valor: 37990 };
const bia = { nome: "Bia Lima", valor: 37990 };

test("pessoa vai e volta pelo obs, sem perder o detalhe", () => {
  const [p] = F.linhasParaPayload([L({ forma: "credito", valor: "35.990,00", data: "2027-01-05", parcelas: "15", obs: "Link QS abc", pessoa: "Ana Souza" })]);
  assert.equal(p.obs, "Pessoa: Ana Souza · Link QS abc");
  const [volta] = F.linhasDoBanco([{ ordem: 1, ...p }]);
  assert.equal(volta.pessoa, "Ana Souza");
  assert.equal(volta.obs, "Link QS abc");
  const [todos] = F.linhasParaPayload([L({ forma: "pix", valor: "10,00", data: "2027-01-05", pessoa: F.PAGA_TODOS })]);
  assert.equal(F.linhasDoBanco([{ ordem: 1, ...todos }])[0].pessoa, F.PAGA_TODOS);
  assert.equal(F.linhasDoBanco([{ ordem: 1, forma: "pix", valor: 1, obs: "sinal" }])[0].pessoa, "");
});

test("2+ pessoas: cada linha precisa dizer de quem é e a soma de cada uma bate com o valor dela", () => {
  const semDono = [L({ forma: "pix_entrada", valor: "2.000,00", data: "2026-12-15" })];
  assert.match(F.problemasDePessoas(semDono, [ana, bia])[0], /diga de quem é/);
  assert.deepEqual(F.problemasDePessoas(semDono, [ana]), []); // 1 pessoa: não pede
  const certo = [
    L({ forma: "pix_entrada", valor: "2.000,00", data: "2026-12-15", pessoa: "Ana Souza" }),
    L({ forma: "credito", valor: "35.990,00", data: "2027-01-05", parcelas: "15", pessoa: "Ana Souza" }),
    L({ forma: "pix_entrada", valor: "2.000,00", data: "2026-12-15", pessoa: "Bia Lima" }),
    L({ forma: "credito", valor: "35.990,00", data: "2027-01-05", parcelas: "15", pessoa: "Bia Lima" }),
  ];
  assert.deepEqual(F.problemasDePessoas(certo, [ana, bia]), []);
  const torto = certo.slice(0, 3);
  assert.match(F.problemasDePessoas(torto, [ana, bia])[0], /Pagamento de Bia Lima: soma/);
  // "Um paga por todos" dispensa a soma por pessoa.
  assert.deepEqual(F.problemasDePessoas([L({ forma: "pix", valor: "75.980,00", data: "2026-12-15", pessoa: F.PAGA_TODOS })], [ana, bia]), []);
});

test("contrato: cada pessoa sai com o pagamento dela, sem somar o da outra", () => {
  const pagamentos = [
    { ordem: 1, forma: "pix_entrada", valor: 2000, data: "2026-12-15", parcelas: 1, obs: "Pessoa: Ana Souza" },
    { ordem: 2, forma: "credito", valor: 35990, data: "2027-01-05", parcelas: 15, obs: "Pessoa: Ana Souza · Link QS x" },
    { ordem: 3, forma: "pix_entrada", valor: 2000, data: "2026-12-15", parcelas: 1, obs: "Pessoa: Bia Lima" },
    { ordem: 4, forma: "credito", valor: 35990, data: "2027-01-05", parcelas: 15, obs: "Pessoa: Bia Lima" },
  ];
  assert.equal(pessoaDaLinhaDePagamento("Pessoa: todos (um paga por todos)"), "*");
  const base = { campos: { forma_pagamento: "Entrada de R$ 4.000,00 e 30 parcelas, via pix_entrada.", data_venda: "15/12/2026" }, origem: {} };
  const r = montarPreviaDaPessoa(base, { nome: "Bia Lima", valor: 37990, nascimento: "1990-01-01" }, { totalDaVenda: 75980, nViajantes: 2, pagamentos });
  assert.match(r.campos.forma_pagamento, /^Entrada de R\$\s?2\.000,00 em 15\/12\/2026, via Pix; 15 parcelas de R\$\s?2\.399,33 \(a 1ª em 05\/01\/2027\), via link de pagamento/);
  assert.match(r.campos.forma_pagamento, /Total de R\$\s?37\.990,00\.$/);
  assert.doesNotMatch(r.campos.forma_pagamento, /venda total/);
  // Linhas sem dono: fica o texto da venda toda + aviso pro closer.
  const semDono = montarPreviaDaPessoa(base, { nome: "Bia Lima", valor: 37990, nascimento: "1990-01-01" }, { totalDaVenda: 75980, nViajantes: 2, pagamentos: pagamentos.map((p) => ({ ...p, obs: null })) });
  assert.match(semDono.campos.forma_pagamento, /Condições da venda total/);
  assert.ok(semDono.avisos.some((a: string) => /marque de quem é cada pagamento/.test(a)));
  assert.equal(textoDasLinhasDePagamento([]), "");
});
