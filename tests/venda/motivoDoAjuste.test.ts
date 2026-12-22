// 22/12: desconto na expedição. Quem ajusta o valor fora da tabela é só o
// Operacional/gestor (mesma regra do gatilho zz_pax_preco_da_tabela, 0444), e
// agora tem de escrever o motivo — vai pro passageiros.condicao_obs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { faltaMotivoDoAjuste, viajanteVazio, viajantesParaJson, type PrecosExpedicao, type Viajante } from "../../src/venda/vendaRegras.ts";

const PRECOS: PrecosExpedicao = {
  preco_venda_brl: 37990,
  preco_call_brl: 35990,
  preco_sem_aereo_brl: 30990,
  preco_sem_aereo_call_brl: 29990,
};

const pax = (o: Partial<Viajante> = {}): Viajante => ({
  ...viajanteVazio(o.comprador ?? true, o.nome ?? "Wanessa de Andrade Orlando", o.chave ?? "k1"),
  valor_contratado: "35990", aereo_incluso: true, condicao: "especial",
  quarto_desejado: "Compartilhado com outro viajante",
  ...o,
});

test("valor na tabela não pede motivo", () => {
  assert.equal(faltaMotivoDoAjuste([pax()], PRECOS, "Wanessa"), null);
});

test("valor abaixo da tabela sem motivo trava, com o nome de quem é", () => {
  const erro = faltaMotivoDoAjuste([pax({ valor_contratado: "33000" })], PRECOS, "Wanessa");
  assert.ok(erro, "devia reclamar");
  assert.match(erro!, /Wanessa/);
  assert.match(erro!, /saiu da tabela/);
});

test("motivo escrito libera", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "desconto de indicação" })];
  assert.equal(faltaMotivoDoAjuste(vs, PRECOS, "Wanessa"), null);
});

test("motivo só com espaços não vale", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "   " })];
  assert.ok(faltaMotivoDoAjuste(vs, PRECOS, "Wanessa"));
});

test("acompanhante também é conferido, e aparece pelo nome dele", () => {
  const vs = [pax(), pax({ chave: "k2", comprador: false, nome: "Carla Dias", valor_contratado: "30000" })];
  const erro = faltaMotivoDoAjuste(vs, PRECOS, "Wanessa");
  assert.match(erro!, /Carla Dias/);
});

test("cada condição é comparada com o preço dela", () => {
  // 29.990 é a tabela de "sem aéreo + call": não é ajuste.
  const vs = [pax({ condicao: "sem_aereo_call", valor_contratado: "29990" })];
  assert.equal(faltaMotivoDoAjuste(vs, PRECOS, "Wanessa"), null);
  // o mesmo valor na condição padrão é ajuste.
  assert.ok(faltaMotivoDoAjuste([pax({ condicao: "padrao", valor_contratado: "29990" })], PRECOS, "Wanessa"));
});

test("sem preço cadastrado não trava a venda por causa do motivo", () => {
  const vazio: PrecosExpedicao = { preco_venda_brl: null };
  assert.equal(faltaMotivoDoAjuste([pax({ valor_contratado: "33000" })], vazio, "Wanessa"), null);
});

test("o motivo vai pro json que o venda_subir grava em condicao_obs", () => {
  const vs = [pax({ valor_contratado: "33000", condicao_obs: "desconto de indicação" })];
  const json = viajantesParaJson(vs, "Wanessa de Andrade Orlando");
  assert.equal(json[0].condicao_obs, "desconto de indicação");
});
