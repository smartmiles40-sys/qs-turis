// Subir venda — ajustes de 30/11/2026 (src/venda/vendaFinal.ts): vagas com quem já
// está na expedição, viagem internacional + passaporte, tipo da venda (0424),
// mínimo pra salvar e o rascunho por venda.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../../src/venda/vendaFinal.ts";
import { completarPessoa, pessoaVazia, viajanteVazio, viajantesParaJson, restaurarViajantes } from "../../src/venda/vendaRegras.ts";

const V = (o: Partial<ReturnType<typeof viajanteVazio>> = {}) => ({ ...viajanteVazio(false, "Fulano"), ...o });

test("vagas: quem já é passageiro ativo (mesma ficha) não ocupa vaga nova", () => {
  const vs = [V({ comprador: true, nome: "" }), V({ cliente_id: "c2" }), V({ cliente_id: "c3" })];
  const ativos = [
    { cliente_id: "c1", venda_id: null },        // comprador, veio do Bitrix
    { cliente_id: "c2", venda_id: "outra" },     // acompanhante de outra venda
    { cliente_id: "c9", venda_id: null },
  ];
  assert.equal(F.pessoasQueOcupamVaga(vs, ativos, "c1", "v1"), 1, "só c3 precisa de vaga");
  // quem já é DESTA venda continua contando (volta somado em vagasParaEstaVenda)
  assert.equal(F.pessoasQueOcupamVaga(vs, [{ cliente_id: "c2", venda_id: "v1" }], null, "v1"), 3);
  assert.equal(F.pessoasQueOcupamVaga(vs, [], "c1", null), 3);
});

test("vagas: lotada não trava se alguém da venda já está nela", () => {
  assert.equal(F.alguemJaNaExpedicao(["c1", null, "c2"], [{ cliente_id: "c2" }]), true);
  assert.equal(F.alguemJaNaExpedicao(["c1"], [{ cliente_id: null }, { cliente_id: "c7" }]), false);
});

test("internacional: expedição fora do Brasil ou aéreo com aeroporto de fora", () => {
  assert.equal(F.vendaInternacional({ destinosExpedicao: ["Amazônia"], aeroportos: ["GRU", "MAO"] }), false);
  assert.equal(F.vendaInternacional({ destinosExpedicao: ["Japão"], aeroportos: [] }), true);
  assert.equal(F.vendaInternacional({ destinosExpedicao: [], aeroportos: ["GRU", "LIS"] }), true);
  assert.equal(F.vendaInternacional({ destinosExpedicao: [null, ""], aeroportos: ["", "XYZ"] }), false, "aeroporto desconhecido não decide");
});

test("passaporte das pessoas da tela: falta, validade e vencido (só em internacional)", () => {
  const ps = [
    { nome: "Ana", passaporte: "", passaporte_validade: "" },
    { nome: "Bia", passaporte: "FX123456", passaporte_validade: "" },
    { nome: "Caio", passaporte: "FX999999", passaporte_validade: "2020-01-01" },
    { nome: "Duda", passaporte: "FX111111", passaporte_validade: "2031-01-01" },
  ];
  assert.deepEqual(F.faltasDePassaporteNaTela(ps, false), []);
  const f = F.faltasDePassaporteNaTela(ps, true, "2026-11-30");
  assert.equal(f.length, 3);
  assert.match(f[0], /Ana: falta o passaporte/);
  assert.match(f[1], /Bia: falta a validade/);
  assert.match(f[2], /Caio: passaporte vencido/);
  // todas levam ao passo 1 (onde agora tem o campo)
  for (const x of f) assert.equal(F.passoDaFalta(x), F.PASSO.quem);
});

test("tipo da venda (0424): expedição > pacote > aéreo + hotel/passeio = pacote > o mais caro", () => {
  assert.equal(F.tipoDaVenda([{ tipo: "aereo", valor: 8000 }, { tipo: "expedicao", valor: 100 }]), "expedicao");
  assert.equal(F.tipoDaVenda([{ tipo: "aereo", valor: 8000 }, { tipo: "pacote", valor: 1 }]), "pacote");
  assert.equal(F.tipoDaVenda([{ tipo: "aereo", valor: 8000 }, { tipo: "hospedagem", valor: 5000 }]), "pacote");
  assert.equal(F.tipoDaVenda([{ tipo: "aereo", valor: 8000 }, { tipo: "seguro", valor: 300 }]), "aereo", "seguro não vira pacote");
  assert.equal(F.tipoDaVenda([{ tipo: "seguro", valor: 300 }, { tipo: "hospedagem", valor: 900 }]), "hospedagem");
  assert.equal(F.tipoDaVenda([]), null);
});

test("salvar confere só o mínimo do banco", () => {
  const base = {
    nomeComprador: "Maria Silva", acompanhantes: [], total: 1000, linhas: [F.linhaVazia()],
    itens: [{ tipo: "aereo", rotulo: "Aéreo", data_inicio: "", data_fim: "" }],
  };
  assert.equal(F.problemaParaSalvar(base), null, "sem CPF, sem pagamento: salva");
  assert.match(F.problemaParaSalvar({ ...base, nomeComprador: "Ma" }) ?? "", /nome completo/);
  assert.match(F.problemaParaSalvar({ ...base, total: 0 }) ?? "", /zerado/);
  assert.match(F.problemaParaSalvar({ ...base, itens: [{ tipo: "expedicao", rotulo: "Expedição", expedicaoEscolhida: false }] }) ?? "", /qual expedição/);
  assert.match(F.problemaParaSalvar({ ...base, acompanhantes: [{ nome: "" }] }) ?? "", /Quem vai junto/);
  assert.match(F.problemaParaSalvar({ ...base, linhas: [{ ...F.linhaVazia(), forma: "pix", valor: "" }] }) ?? "", /Pagamento 1/);
  assert.match(F.problemaParaSalvar({ ...base, itens: [{ tipo: "hospedagem", rotulo: "Hospedagem", data_inicio: "2027-01-10", data_fim: "2027-01-05" }] }) ?? "", /antes da primeira/);
});

test("rascunho: um por venda aberta pelo id", () => {
  assert.equal(F.chaveRascunho({ origem: "rel", vendaId: "v1" }), "qs:subir-venda:venda:v1");
  assert.equal(F.chaveRascunho({ origem: "closer", negocioId: "n1", vendaId: "v1" }), "qs:subir-venda:neg:n1");
});

test("passaporte viaja: pessoa ↔ ficha, viajante ↔ json, juntar pessoas", () => {
  const p = completarPessoa(pessoaVazia(), { passaporte: "FX1", passaporte_validade: "2030-05-01T00:00:00" });
  assert.equal(p.passaporte, "FX1");
  assert.equal(p.passaporte_validade, "2030-05-01");
  const v = V({ passaporte: "AB123", passaporte_validade: "2029-01-01" });
  const j = viajantesParaJson([viajanteVazio(true), v], "Comp");
  assert.equal(j[1].passaporte, "AB123");
  const r = restaurarViajantes({ item: { valor: null, passageiros: j } });
  assert.equal(r.viajantes.find((x) => !x.comprador)?.passaporte_validade, "2029-01-01");
  const juntos = F.juntarPessoas([V({ chave: "k", nome: "Fulano", passaporte: "ZZ9" })], [V({ chave: "k", nome: "Fulano" })], false);
  assert.equal(juntos[0].passaporte, "ZZ9");
});
