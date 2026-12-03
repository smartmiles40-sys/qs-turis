// 03/12 (Bruno): "Informações da venda" do cartão do closer (previa, 0451) → card do Bitrix
// pelo mesmo caminho do forecast (pendente → cron → planejarEspelho). Sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as P from "../../api/_closerBitrixPlano.js";

const C1 = JSON.parse(readFileSync(new URL("./funis-03-11.json", import.meta.url), "utf8"))["0"];

test("pax (soma), destino e datas viram os campos do deal", () => {
  const f = P.camposDaPrevia({ adultos: 2, criancas: 1, bebes: 1, destino: "  Tailândia ", ida: "2027-11-02", volta: "2027-11-17", obs: "x" }, {});
  assert.deepEqual(f, {
    [P.CAMPO_QTD_PAX]: "4", [P.CAMPO_DESTINO]: "Tailândia",
    [P.CAMPO_DATA_IDA]: "2027-11-02", [P.CAMPO_DATA_VOLTA]: "2027-11-17",
  });
});

test("igual ao Bitrix não reenvia; vazio no QS não apaga o Bitrix", () => {
  const deal = { [P.CAMPO_QTD_PAX]: "2", [P.CAMPO_DESTINO]: "Japão", [P.CAMPO_DATA_IDA]: "2027-10-09T03:00:00+03:00", [P.CAMPO_DATA_VOLTA]: "" };
  assert.deepEqual(P.camposDaPrevia({ adultos: 2, destino: "Japão", ida: "2027-10-09" }, deal), {});
  assert.deepEqual(P.camposDaPrevia({}, deal), {});
  assert.deepEqual(P.camposDaPrevia(null, deal), {});
  assert.deepEqual(P.camposDaPrevia({ volta: "2027-10-26" }, deal), { [P.CAMPO_DATA_VOLTA]: "2027-10-26" });
});

test("planejarEspelho leva a previa junto com etapa/valor", () => {
  const n = { etapa: "em_negociacao", ficha: null, valor_previsto: 1000, previa: { adultos: 3, destino: "Peru" } };
  const plano = P.planejarEspelho({ n, deal: { STAGE_ID: "UC_YGG9JY", CATEGORY_ID: "0", OPPORTUNITY: "1000" }, lista: C1 });
  assert.equal(plano.ok, true);
  assert.deepEqual(plano.fields, { [P.CAMPO_QTD_PAX]: "3", [P.CAMPO_DESTINO]: "Peru" });
});
