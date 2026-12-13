// 13/12: os Pix que caíram entram sozinhos nas linhas de pagamento da venda, sem repetir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { juntarPixNasLinhas } from "../../src/venda/juntarPix.ts";

const pix = (txid: string, valor: number, quando = "2026-12-13T18:42:00Z") =>
  ({ id: txid, txid, valor, status: "recebido" as const, identificado_por: "valor_horario", recebido_em: quando, pagador_nome: null, criado_em: quando, copia_e_cola: "", cliente_nome: null, qs_ref: "c1" });
const linha = (o: Record<string, string> = {}) => ({ chave: Math.random().toString(36), forma: "" as const, valor: "", data: "", parcelas: "1", obs: "", ...o });

test("venda vazia: o 1º Pix vira 'Pix entrada' com valor, data (Brasília) e marca", () => {
  const l = juntarPixNasLinhas([linha()], [pix("STFVAAA", 1500)]);
  assert.equal(l.length, 1);
  assert.equal(l[0].forma, "pix_entrada"); assert.equal(l[0].valor, "1500"); assert.equal(l[0].data, "2026-12-13"); assert.match(l[0].obs, /STFVAAA/);
});
test("não repete o mesmo Pix", () => {
  const uma = juntarPixNasLinhas([linha()], [pix("STFVAAA", 1500)]);
  assert.deepEqual(juntarPixNasLinhas(uma, [pix("STFVAAA", 1500)]), uma);
});
test("2º Pix vira linha 'Pix'", () => {
  const l = juntarPixNasLinhas([linha()], [pix("A1", 1500), pix("B2", 500.5)]);
  assert.deepEqual(l.map((x) => [x.forma, x.valor]), [["pix_entrada", "1500"], ["pix", "500,5"]]);
});
test("entrada digitada à mão com o mesmo valor: só ganha a marca (não duplica)", () => {
  const l = juntarPixNasLinhas([linha({ forma: "pix_entrada", valor: "1.500,00", data: "2026-12-12" })], [pix("A1", 1500)]);
  assert.equal(l.length, 1); assert.equal(l[0].data, "2026-12-12"); assert.match(l[0].obs, /A1/);
});
test("linha do resto (total pré-preenchido, sem forma) desconta o que caiu", () => {
  const l = juntarPixNasLinhas([linha({ valor: "10000" })], [pix("A1", 1500)]);
  assert.deepEqual(l.map((x) => [x.forma, x.valor]), [["pix_entrada", "1500"], ["", "8500"]]);
});
