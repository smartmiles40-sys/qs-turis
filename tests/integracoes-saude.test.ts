// Vigia das integrações (api/_integracoesSaude.js): quando avisa, quando repete, quando diz que voltou.
import { test } from "node:test";
import assert from "node:assert/strict";
import { avaliar, leituraWhatsApp, leiturasDoFinanceiro, quemRecebe, REPETIR_AVISO_MS } from "../api/_integracoesSaude.js";

const MIN = 60_000;
const t0 = Date.parse("2026-12-29T15:00:00Z"); // 12h em Brasília

test("1 falha não avisa; 2 seguidas avisam; repete só depois de 2 h; volta avisa", () => {
  const r1 = avaliar(null, { contasimples: { ok: false, erro: "Conta Simples recusou a chave (401)" } }, t0);
  assert.equal(r1.avisos.length, 0);
  assert.equal(r1.estado.itens.contasimples.falhas, 1);
  const r2 = avaliar(r1.estado, { contasimples: { ok: false } }, t0 + 5 * MIN);
  assert.equal(r2.avisos.length, 1);
  assert.equal(r2.avisos[0].tipo, "falhou");
  assert.match(r2.avisos[0].texto, /extrato da Conta Simples não entra/);
  assert.equal(r2.estado.itens.contasimples.desde, new Date(t0).toISOString());
  const r3 = avaliar(r2.estado, { contasimples: { ok: false } }, t0 + 10 * MIN);
  assert.equal(r3.avisos.length, 0);
  const r4 = avaliar(r3.estado, { contasimples: { ok: false } }, t0 + 5 * MIN + REPETIR_AVISO_MS);
  assert.equal(r4.avisos.length, 1);
  const r5 = avaliar(r4.estado, { contasimples: { ok: true } }, t0 + 3 * 60 * MIN);
  assert.equal(r5.avisos.length, 1);
  assert.equal(r5.avisos[0].tipo, "voltou");
  assert.equal(r5.estado.itens.contasimples.falhas, 0);
  assert.equal(r5.estado.itens.contasimples.desde, null);
});

test("voltar sem ter avisado não manda nada; sem leitura (null) não mexe", () => {
  const r1 = avaliar(null, { asaas: { ok: false } }, t0);
  const r2 = avaliar(r1.estado, { asaas: { ok: true } }, t0 + 5 * MIN);
  assert.equal(r2.avisos.length, 0);
  const r3 = avaliar(r1.estado, { asaas: { ok: null } }, t0 + 5 * MIN);
  assert.equal(r3.estado.itens.asaas.falhas, 1);
  assert.equal(r3.avisos.length, 0);
});

test("Financeiro: 404 = função não instalada (sem alarme); 401 e sem resposta = falha", () => {
  assert.deepEqual(leiturasDoFinanceiro(404, null), { financeiro: { ok: null } });
  assert.equal(leiturasDoFinanceiro(401, null).financeiro.ok, false);
  assert.equal(leiturasDoFinanceiro(0, null).financeiro.ok, false);
  const l = leiturasDoFinanceiro(200, { itens: { contasimples: { ok: false, erro: "x" }, pix: { ok: true }, lixo: { ok: true } } });
  assert.equal(l.financeiro.ok, true);
  assert.equal(l.contasimples.ok, false);
  assert.equal(l.pix.ok, true);
  assert.equal("lixo" in l, false);
});

test("WhatsApp: silêncio de madrugada não é falha; de dia é", () => {
  const velho = { ultimo_valido_em: new Date(t0 - 90 * MIN).toISOString() };
  assert.equal(leituraWhatsApp(velho, t0).ok, false);
  const madrugada = Date.parse("2026-12-29T06:00:00Z"); // 3h em Brasília
  assert.equal(leituraWhatsApp({ ultimo_valido_em: new Date(madrugada - 90 * MIN).toISOString() }, madrugada).ok, null);
  assert.equal(leituraWhatsApp({ ultimo_valido_em: new Date(t0 - 5 * MIN).toISOString() }, t0).ok, true);
});

test("quem recebe: admin + gestão do setor", () => {
  const p = [
    { id: "a", role: "admin" }, { id: "b", role: "gestor", setores: ["financeiro"] },
    { id: "c", role: "gestor", setores: ["comercial"] }, { id: "d", role: "sdr", coordena: ["financeiro"] },
  ];
  assert.deepEqual(quemRecebe("financeiro", p).map((x) => x.id), ["a", "b", "d"]);
});

test("Santander (extrato e Pix) entram no quadro; rotina parada vira falha com o motivo", () => {
  const l = leiturasDoFinanceiro(200, { itens: { santander: { ok: false, erro: "Santander: rotina parada desde 14h12" }, santander_pix: { ok: true } } });
  assert.equal(l.santander.ok, false);
  assert.equal(l.santander_pix.ok, true);
  const r1 = avaliar(null, { santander: l.santander }, t0);
  const r2 = avaliar(r1.estado, { santander: l.santander }, t0 + 5 * MIN);
  assert.equal(r2.avisos.length, 1);
  assert.match(r2.avisos[0].titulo, /Santander/);
  assert.match(r2.avisos[0].texto, /Santander: rotina parada/);
});
