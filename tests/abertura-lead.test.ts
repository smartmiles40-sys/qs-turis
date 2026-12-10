// Abertura do lead novo em 1 minuto (0520, 10/12/2026) — a regra pura.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decidirAbertura, preencherParams, ehDoTime } from "../api/_aberturaLead.js";

const sdr = "11111111-1111-1111-1111-111111111111";
const criado = Date.parse("2026-12-10T15:00:00Z");
const lead = { id: "l1", owner_id: sdr, created_at: new Date(criado).toISOString(), first_name: "Ana", full_name: "Ana Souza", segment: "Peru - Tráfego" };
const cfg = { ativo: true, espera_s: 60, modelos: { [sdr]: { nome: "primeira_mensagem", idioma: "pt_BR", params: {} } } };

test("antes de 1 minuto, sem mensagem: espera", () => {
  const d = decidirAbertura({ lead, cfg, numero: "123", msgs: [], agora: criado + 20_000 });
  assert.equal(d.acao, "esperar");
  assert.equal(d.esperaMs, 40_000);
});

test("cliente escreveu em até 1 minuto: não manda modelo", () => {
  const d = decidirAbertura({ lead, cfg, numero: "123", msgs: [{ direction: "in" }], agora: criado + 30_000 });
  assert.equal(d.acao, "nada");
  assert.equal(d.estado, "cliente_escreveu");
});

test("passou 1 minuto sem mensagem: envia", () => {
  assert.equal(decidirAbertura({ lead, cfg, numero: "123", msgs: [], agora: criado + 61_000 }).acao, "enviar");
});

test("SDR já falou: não manda", () => {
  const d = decidirAbertura({ lead, cfg, numero: "123", msgs: [{ direction: "out", sender_name: "Mariana" }], agora: criado + 61_000 });
  assert.equal(d.estado, "pulado");
});

test("desligada, sem modelo ou sem número", () => {
  assert.equal(decidirAbertura({ lead, cfg: { ...cfg, ativo: false }, numero: "1", msgs: [], agora: criado + 61_000 }).motivo, "desligado");
  assert.equal(decidirAbertura({ lead, cfg: { ...cfg, modelos: {} }, numero: "1", msgs: [], agora: criado + 61_000 }).estado, "pulado");
  assert.equal(decidirAbertura({ lead, cfg, numero: null, msgs: [], agora: criado + 61_000 }).estado, "falhou");
});

test("variáveis do modelo", () => {
  const p = preencherParams({ 1: "{{primeiro_nome}}", 2: "{{sdr}}", 3: "{{expedicao}}", 4: "fixo" }, { lead, nomeSdr: "Hugo" });
  assert.deepEqual(p, { 1: "Ana", 2: "Hugo", 3: "Peru", 4: "fixo" });
});

test("bolha automática e da IA não contam como o time", () => {
  assert.equal(ehDoTime({ direction: "out", sender_name: "Automático (primeiro contato)" }), false);
  assert.equal(ehDoTime({ direction: "out", sender_name: "Mariana - IA" }), false);
  assert.equal(ehDoTime({ direction: "out", sender_name: "Mariana" }), true);
});
