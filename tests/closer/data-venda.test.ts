// 17/12/2026 (0533): data da venda realizada — tela, card do titular e cards da família.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dataVendaSugerida, diaSp, problemaDataVenda } from "../../src/closer/dataVenda.ts";
// @ts-expect-error módulo JS da API
import * as P from "../../api/_closerBitrixPlano.js";
// @ts-expect-error módulo JS da API
import { diffDealFilho } from "../../api/_closerBitrixFamilia.js";

const D = P.CAMPO_DATA_VENDA;
const LISTA = [{ STATUS_ID: "UC_YGG9JY", NAME: "Em Negociação" }, { STATUS_ID: "UC_70BW8E", NAME: "Em Emissão / Pix Expedição" }, { STATUS_ID: "WON", NAME: "Venda realizada" }, { STATUS_ID: "UC_NV92A7", NAME: "Cancelamento/Desistência" }];
const plano = (n: object, deal: object = {}) => P.planejarEspelho({ n: { valor_previsto: 100, ...n }, deal: { CATEGORY_ID: "0", STAGE_ID: "WON", OPPORTUNITY: "100", ...deal }, lista: LISTA, porPessoa: true }).fields[D];
const LANCADA = "2026-12-01T01:30:00Z"; // 30/11, 22h30 em Brasília

test("tela: sugere o dia do lançamento em Brasília; a gravada manda", () => {
  assert.equal(dataVendaSugerida({ consolidada_em: LANCADA }), "2026-11-30");
  assert.equal(dataVendaSugerida({ consolidada_em: LANCADA, data_venda_realizada: "2026-11-28" }), "2026-11-28");
  assert.equal(dataVendaSugerida({}), "");
  assert.equal(diaSp(LANCADA), "2026-11-30");
});
test("tela: vazia e futura não passam; hoje passa", () => {
  assert.ok(problemaDataVenda("", "2026-12-17"));
  assert.ok(problemaDataVenda("0002-12-17", "2026-12-17"));
  assert.ok(problemaDataVenda("2026-12-18", "2026-12-17"));
  assert.equal(problemaDataVenda("2026-12-17", "2026-12-17"), null);
});
test("Bitrix: a confirmada corrige o card; igual não regrava", () => {
  const n = { etapa: "venda_realizada", consolidada_em: LANCADA, data_venda_realizada: "2026-11-28" };
  assert.equal(plano(n), "2026-11-28");
  assert.equal(plano(n, { [D]: "2026-12-05T03:00:00+03:00" }), "2026-11-28");
  assert.equal(plano(n, { [D]: "2026-11-28T03:00:00+03:00" }), undefined);
});
test("Bitrix: sem confirmar, só preenche o vazio; fora de venda não mexe", () => {
  const n = { etapa: "venda_realizada", consolidada_em: LANCADA };
  assert.equal(plano(n), "2026-11-30");
  assert.equal(plano(n, { [D]: "2026-12-05" }), undefined);
  assert.equal(plano({ ...n, etapa: "venda_cancelada", data_venda_realizada: "2026-11-28" }), undefined);
  assert.equal(plano({ etapa: "em_negociacao", consolidada_em: null }, { STAGE_ID: "UC_YGG9JY" }), undefined);
  assert.equal(plano({ etapa: "em_negociacao", consolidada_em: null, pre_venda_em: new Date(0).toISOString() }), undefined);
});
test("família: só a data confirmada troca a que já está no card", () => {
  const atual = { TITLE: "a", OPPORTUNITY: 1, CATEGORY_ID: "0", STAGE_ID: "WON", [P.CAMPO_DATA_VENDA]: "2026-12-05", UF_CRM_1790891281841: "9" };
  const desejado = { ...atual, [D]: "2026-11-28" };
  assert.equal(diffDealFilho({ atual, desejado, lista: LISTA })[D], undefined);
  assert.equal(diffDealFilho({ atual, desejado, lista: LISTA, dataVenda: "2026-11-28" })[D], "2026-11-28");
  assert.equal(diffDealFilho({ atual, desejado, lista: LISTA, dataVenda: "2026-12-05" })[D], undefined);
});
