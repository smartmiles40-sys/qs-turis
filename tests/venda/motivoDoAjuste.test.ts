// 22/12: desconto na expedição. Quem ajusta o valor fora da tabela é só o
// Operacional/gestor (mesma regra do gatilho zz_pax_preco_da_tabela, 0444), e
// agora tem de escrever o motivo — vai pro passageiros.condicao_obs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { faltaMotivoDoAjuste, viajanteVazio, viajantesParaJson, viajantesParaPayload, type PrecosExpedicao, type Viajante } from "../../src/venda/vendaRegras.ts";

const PRECOS: PrecosExpedicao = {
  preco_venda_brl: 37990,
  preco_call_brl: 35990,
  preco_sem_aereo_brl: 30990,
  preco_sem_aereo_call_brl: 29990,
};

const pax = (o: Partial<Viajante> = {}): Viajante => ({
  ...viajanteVazio(o.comprador ?? true, o.nome ?? "Marina Alves Ribeiro", o.chave ?? "k1"),
  valor_contratado: "35990", aereo_incluso: true, condicao: "especial",
  quarto_desejado: "Compartilhado com outro viajante",
  ...o,
});

test("valor na tabela não pede motivo", () => {
  assert.equal(faltaMotivoDoAjuste([pax()], PRECOS, "Marina"), null);
});

test("valor abaixo da tabela sem motivo trava, com o nome de quem é", () => {
  const erro = faltaMotivoDoAjuste([pax({ valor_contratado: "33000" })], PRECOS, "Marina");
  assert.ok(erro, "devia reclamar");
  assert.match(erro!, /Marina/);
  assert.match(erro!, /saiu da tabela/);
});

test("motivo escrito libera", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "desconto de indicação" })];
  assert.equal(faltaMotivoDoAjuste(vs, PRECOS, "Marina"), null);
});

test("motivo só com espaços não vale", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "   " })];
  assert.ok(faltaMotivoDoAjuste(vs, PRECOS, "Marina"));
});

test("acompanhante também é conferido, e aparece pelo nome dele", () => {
  const vs = [pax(), pax({ chave: "k2", comprador: false, nome: "Carla Dias", valor_contratado: "30000" })];
  const erro = faltaMotivoDoAjuste(vs, PRECOS, "Marina");
  assert.match(erro!, /Carla Dias/);
});

test("cada condição é comparada com o preço dela", () => {
  // 29.990 é a tabela de "sem aéreo + call": não é ajuste.
  const vs = [pax({ condicao: "sem_aereo_call", valor_contratado: "29990" })];
  assert.equal(faltaMotivoDoAjuste(vs, PRECOS, "Marina"), null);
  // o mesmo valor na condição padrão é ajuste.
  assert.ok(faltaMotivoDoAjuste([pax({ condicao: "padrao", valor_contratado: "29990" })], PRECOS, "Marina"));
});

test("sem preço cadastrado não trava a venda por causa do motivo", () => {
  const vazio: PrecosExpedicao = { preco_venda_brl: null };
  assert.equal(faltaMotivoDoAjuste([pax({ valor_contratado: "33000" })], vazio, "Marina"), null);
});

test("o motivo fica guardado no json do item (reabrir o rascunho não perde)", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "desconto de indicação" })];
  const json = viajantesParaJson(vs, "Marina Alves Ribeiro");
  assert.equal(json[0].condicao_obs, "desconto de indicação");
});

// 23/12 (0545): o json do item acima NÃO é o que vira a ficha da pessoa. Quem faz isso
// é o array `viajantes` que vai pra venda_subir — e era exatamente ele que não levava o
// motivo, então a ficha ficava só com o rótulo fixo "Fechamento em call".
const ITEM_EXP = [{ k: "i1", tipo: "expedicao" }];

test("o motivo vai no payload da venda_subir (é ele que grava condicao_obs na ficha)", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "  desconto de indicação  " })];
  const [j] = viajantesParaPayload(ITEM_EXP, { i1: vs }, "Marina Alves Ribeiro");
  assert.equal(j.condicao_obs, "desconto de indicação");   // sem os espaços
  assert.equal(j.condicao, "especial");
  assert.equal(j.nome, "Marina Alves Ribeiro");            // comprador leva o nome do cliente
});

test("sem motivo escrito, o payload manda null (o banco decide o texto da condição)", () => {
  for (const obs of [undefined, "", "   "]) {
    const [j] = viajantesParaPayload(ITEM_EXP, { i1: [pax({ condicao_obs: obs })] }, "Marina Alves Ribeiro");
    assert.equal(j.condicao_obs, null, `obs=${JSON.stringify(obs)}`);
  }
});

test("cada pessoa leva o motivo dela", () => {
  const vs = [
    pax({ valor_contratado: "33000", condicao_obs: "cortesia acordada" }),
    pax({ chave: "k2", comprador: false, nome: "Carla Dias", valor_contratado: "30000", condicao_obs: "desconto de indicação" }),
  ];
  const js = viajantesParaPayload(ITEM_EXP, { i1: vs }, "Marina Alves Ribeiro");
  assert.deepEqual(js.map((j) => j.condicao_obs), ["cortesia acordada", "desconto de indicação"]);
});

test("item que não é expedição não manda condição nem motivo (não vira passageiro)", () => {
  const vs = [pax({ condicao_obs: "desconto de indicação" })];
  const [j] = viajantesParaPayload([{ k: "i1", tipo: "pacote" }], { i1: vs }, "Marina Alves Ribeiro");
  assert.equal(j.condicao_obs, null);
  assert.equal(j.condicao, null);
});
