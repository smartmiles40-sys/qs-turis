// 02/12 (Bruno, 0445): vínculo com QUALQUER pessoa da venda (não só o titular)
// + busca na hora (QS/Bitrix) — regras puras.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  limparVinculosDe, restaurarViajantes, rotuloVinculoDe, trocarPessoaNaLista, viajanteVazio, viajantesParaJson, vinculoDeValido,
  type Viajante,
} from "../../src/venda/vendaRegras.ts";
import { familiaParaPayload, juntarPessoas, tirarPessoas, type PessoaQuemVai } from "../../src/venda/vendaFinal.ts";
import { linhaCurta, rotuloVinculo, type PessoaFamilia } from "../../src/venda/familiaRegras.ts";
import { acompanhanteDaSugestao, camposDaSugestao, detalheDaSugestao, termoBuscavel, type SugestaoPessoa } from "../../src/venda/buscaPessoaRegras.ts";

const vj = (chave: string, nome: string, o: Partial<Viajante> = {}): Viajante => ({ ...viajanteVazio(false, nome, chave), ...o });

// Exemplo real: 3 casais — titular + Ana (cônjuge do titular), Pedro e Júlia (cônjuges entre si), Rui e Bia.
const casais = (): Viajante[] => [
  viajanteVazio(true, "", "comp"),
  vj("ana", "Ana Souza", { vinculo: "conjuge" }),
  vj("pedro", "Pedro Lima", { vinculo: "amigo" }),
  vj("julia", "Júlia Lima", { vinculo: "conjuge", vinculo_de: "pedro" }),
  vj("rui", "Rui Dias", { vinculo: "amigo" }),
  vj("bia", "Bia Dias", { vinculo: "conjuge", vinculo_de: "rui" }),
];

test("vinculoDeValido: outra pessoa vale; titular, ela mesma, quem saiu ou chave perdida = titular", () => {
  const l = casais();
  assert.equal(vinculoDeValido(l[3], l), "pedro");
  assert.equal(vinculoDeValido({ chave: "x", vinculo_de: "comp" }, l), "");
  assert.equal(vinculoDeValido({ chave: "x", vinculo_de: "x" }, [...l, { chave: "x" }]), "");
  assert.equal(vinculoDeValido({ chave: "x", vinculo_de: "sumiu" }, l), "");
  assert.equal(vinculoDeValido({ chave: "x", vinculo_de: "ana" }, [...l.filter((v) => v.chave !== "ana"), { chave: "ana", removida: true }]), "");
});

test("limparVinculosDe: tirou o Pedro → a Júlia volta pro titular; nada muda = mesma lista", () => {
  const l = casais();
  assert.equal(limparVinculosDe(l), l);
  const sem = limparVinculosDe(l.filter((v) => v.chave !== "pedro"));
  assert.equal(sem.find((v) => v.chave === "julia")!.vinculo_de, "");
  assert.equal(sem.find((v) => v.chave === "bia")!.vinculo_de, "rui");
});

test("tirarPessoas também limpa o 'de quem'", () => {
  const r = tirarPessoas(casais(), [vj("rui", "Rui Dias")]);
  assert.equal(r.find((v) => v.chave === "bia")!.vinculo_de, "");
});

test("viajantesParaJson ↔ restaurarViajantes guardam o vinculo_de", () => {
  const json = viajantesParaJson(casais(), "Carlos Souza");
  assert.equal(json.find((j) => j.chave === "julia")!.vinculo_de_chave, "pedro");
  assert.equal(json.find((j) => j.chave === "ana")!.vinculo_de_chave, null);
  const { viajantes } = restaurarViajantes({ item: { valor: null, passageiros: json }, nomeComprador: "Carlos Souza" });
  assert.equal(viajantes.find((v) => v.chave === "bia")!.vinculo_de, "rui");
  assert.equal(viajantes.find((v) => v.comprador)!.vinculo_de, "");
});

test("juntarPessoas traduz a chave de uma lista pra outra (mesma pessoa, chave diferente)", () => {
  const passo1 = casais();
  const exp = [viajanteVazio(true, "", "c2"), vj("p2", "Pedro Lima"), vj("j2", "Júlia Lima")];
  const r = juntarPessoas(passo1, exp, true);
  assert.equal(r.find((v) => v.chave === "j2")!.vinculo_de, "p2");
  assert.equal(r.find((v) => v.nome === "Bia Dias")!.vinculo_de, r.find((v) => v.nome === "Rui Dias")!.chave);
});

test("familiaParaPayload: vinculo_de_chave só pra quem fica", () => {
  const ps: PessoaQuemVai[] = [
    { chave: "a", pessoa_id: "a", nome: "Pedro Lima", vinculo: "amigo", cpf: "", nascimento: "", email: "", telefone: "", removida: true },
    { chave: "b", nome: "Júlia Lima", vinculo: "conjuge", vinculo_de: "a", cpf: "", nascimento: "", email: "", telefone: "" },
    { chave: "c", nome: "Rui Dias", vinculo: "amigo", cpf: "", nascimento: "", email: "", telefone: "" },
    { chave: "d", nome: "Bia Dias", vinculo: "conjuge", vinculo_de: "c", cpf: "", nascimento: "", email: "", telefone: "",
      extras: { bitrix_contato_id: "123", rg: " " } },
  ];
  const pay = familiaParaPayload("neg", ps).pessoas;
  assert.equal(pay.find((p) => p.chave === "b")!.vinculo_de_chave, null);
  const bia = pay.find((p) => p.chave === "d")! as Record<string, unknown>;
  assert.equal(bia.vinculo_de_chave, "c");
  assert.equal(bia.bitrix_contato_id, "123");
  assert.equal("rg" in bia, false);
});

test("rotuloVinculo / linhaCurta: 'Cônjuge de Ana' quando não é do titular", () => {
  const base = { id: "j", cliente_id: "c", comprador: false, vinculo: "conjuge", nome: "Júlia Lima", cpf: null, nascimento: null, telefone: null,
    email: null, idade: 30, menor: false, responsavel_nome: null, valor: null, aereo_incluso: null, bitrix_deal_id: null, bitrix_status: "ok",
    contrato_status: null, removida_em: null } as PessoaFamilia;
  assert.equal(rotuloVinculo(base), "Cônjuge");
  assert.equal(rotuloVinculo({ ...base, vinculo_de: "p", vinculo_de_nome: "Pedro Lima" }), "Cônjuge de Pedro");
  assert.equal(rotuloVinculo({ ...base, vinculo_de: "p" }, [{ id: "p", nome: "Pedro Lima" }]), "Cônjuge de Pedro");
  assert.equal(linhaCurta({ ...base, vinculo_de: "p", vinculo_de_nome: "Pedro Lima" }), "Júlia Lima (cônjuge de Pedro, 30 anos)");
  assert.equal(rotuloVinculoDe("xx", "Ana"), "Acompanhante de Ana");
});

const sug = (o: Partial<SugestaoPessoa> = {}): SugestaoPessoa => ({
  origem: "bitrix", cliente_id: null, bitrix_contato_id: "77", nome: "Maria Souza", telefone: "5511999991234", email: "maria@x.com",
  cpf: "12345678909", nascimento: "1985-03-12", rg: "12.345.678-9", passaporte: "", passaporte_validade: "",
  endereco: { cep: "01000-000", rua: "Rua A, 10", numero: "", complemento: "", bairro: "", cidade: "São Paulo", estado: "SP" }, ...o,
});

test("busca: termo mínimo, campos e extras da sugestão", () => {
  assert.equal(termoBuscavel("ma"), false);
  assert.equal(termoBuscavel("mar"), true);
  assert.equal(termoBuscavel("1199"), false);
  assert.equal(termoBuscavel("(11) 9999-1234"), true);
  const c = camposDaSugestao(sug());
  assert.equal(c.nome, "Maria Souza");
  assert.equal("passaporte" in c, false);
  const a = acompanhanteDaSugestao(sug());
  assert.equal(a.cliente_id, null);
  assert.equal(a.extras.bitrix_contato_id, "77");
  assert.equal(a.extras.endereco_cidade, "São Paulo");
  const q = acompanhanteDaSugestao(sug({ origem: "qs", cliente_id: "f1" }));
  assert.equal(q.cliente_id, "f1");
  assert.equal(q.extras.bitrix_contato_id, null);
  assert.match(detalheDaSugestao(sug()), /nasc\. 12\/03\/1985 · CPF \*\*\*\.456\.789-\*\* · final 1234/);
});

test("trocarPessoaNaLista: cartão vazio só preenche; outra pessoa ganha chave nova e quem apontava acompanha", () => {
  const l = [viajanteVazio(true, "", "comp"), vj("a", ""), vj("b", "Bia", { vinculo: "conjuge", vinculo_de: "c" }), vj("c", "Rui", { cliente_id: "f9", cpf: "111", passageiro_id: "px" })];
  const r1 = trocarPessoaNaLista(l, "a", acompanhanteDaSugestao(sug()));
  assert.equal(r1.find((v) => v.chave === "a")!.nome, "Maria Souza");
  const r2 = trocarPessoaNaLista(l, "c", acompanhanteDaSugestao(sug({ cpf: "" })));
  const novo = r2.find((v) => v.nome === "Maria Souza")!;
  assert.notEqual(novo.chave, "c");
  assert.equal(novo.cpf, "");
  assert.equal(novo.passageiro_id, null);
  assert.equal(r2.find((v) => v.chave === "b")!.vinculo_de, novo.chave);
});
