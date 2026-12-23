// 23/12: qual card do Bitrix vale na coluna PASSAGEM quando a pessoa tem VÁRIAS
// viagens do Rel na janela da expedição. Antes valia a primeira que o banco
// devolvesse — sem ordem — e um card solto dizendo "Não inclusa" apagava o certo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { passagemDaPessoa, type ViagemCandidata } from "../../src/expedicoes/lib/cockpit/passagem.ts";

const EXP = "exp-1";
const ALVO = { expedicaoId: EXP, dataEmbarque: "2027-01-04", dealDoPax: null };

const v = (o: Partial<ViagemCandidata> & { id: string }): ViagemCandidata => ({
  bitrix_deal_id: null, data_embarque: "2027-01-04", expedicoes_id: null, passagem: null, ...o,
});

test("sem candidata nenhuma, ninguém diz nada", () => {
  assert.equal(passagemDaPessoa([], ALVO), null);
});

test("uma só: vale o que ela diz", () => {
  assert.equal(passagemDaPessoa([v({ id: "a", passagem: "Inclusa" })], ALVO), "Inclusa");
});

test("o card ligado a ESTA expedição ganha dos outros", () => {
  const lista = [
    v({ id: "a", passagem: "Não inclusa" }),
    v({ id: "b", passagem: "Inclusa", expedicoes_id: EXP }),
  ];
  assert.equal(passagemDaPessoa(lista, ALVO), "Inclusa");
  // e a ordem em que chegam não muda nada
  assert.equal(passagemDaPessoa([...lista].reverse(), ALVO), "Inclusa");
});

test("depois dele, o card do próprio negócio do passageiro", () => {
  const lista = [
    v({ id: "a", passagem: "Não inclusa", bitrix_deal_id: "2002" }),
    v({ id: "b", passagem: "Inclusa", bitrix_deal_id: "1001" }),
  ];
  assert.equal(passagemDaPessoa(lista, { ...ALVO, dealDoPax: "1001" }), "Inclusa");
});

test("o caso real: card solto um dia antes perde pro card do pacote", () => {
  // Negócio avulso, sem título, embarque 03/01 — e o pacote de verdade em 04/01.
  const lista = [
    v({ id: "solto", data_embarque: "2027-01-03", passagem: "Não inclusa" }),
    v({ id: "pacote", data_embarque: "2027-01-04", passagem: "Inclusa" }),
  ];
  assert.equal(passagemDaPessoa(lista, ALVO), "Inclusa");
  assert.equal(passagemDaPessoa([...lista].reverse(), ALVO), "Inclusa");
});

test("card mudo não apaga o que o seguinte sabe", () => {
  const lista = [
    v({ id: "a", expedicoes_id: EXP, passagem: "   " }),   // o melhor, mas não diz nada
    v({ id: "b", passagem: "Inclusa" }),
  ];
  assert.equal(passagemDaPessoa(lista, ALVO), "Inclusa");
});

test("espaços em volta saem do texto", () => {
  assert.equal(passagemDaPessoa([v({ id: "a", passagem: "  Não inclusa  " })], ALVO), "Não inclusa");
});

test("sem data de embarque na expedição, ainda escolhe sempre a mesma", () => {
  const lista = [v({ id: "b", passagem: "Inclusa" }), v({ id: "a", passagem: "Não inclusa" })];
  const semData = { expedicaoId: EXP, dataEmbarque: null, dealDoPax: null };
  assert.equal(passagemDaPessoa(lista, semData), "Não inclusa");          // desempata pelo id
  assert.equal(passagemDaPessoa([...lista].reverse(), semData), "Não inclusa");
});

test("candidata sem data não atropela a que bate com a expedição", () => {
  const lista = [
    v({ id: "a", data_embarque: null, passagem: "Não inclusa" }),
    v({ id: "b", data_embarque: "2027-01-04", passagem: "Inclusa" }),
  ];
  assert.equal(passagemDaPessoa(lista, ALVO), "Inclusa");
});

test("data com hora junto não quebra a comparação", () => {
  const lista = [
    v({ id: "a", data_embarque: "2027-01-10T00:00:00Z", passagem: "Não inclusa" }),
    v({ id: "b", data_embarque: "2027-01-04T12:00:00Z", passagem: "Inclusa" }),
  ];
  assert.equal(passagemDaPessoa(lista, ALVO), "Inclusa");
});
