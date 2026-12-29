import { test } from "node:test";
import assert from "node:assert/strict";
import { ROBOS, canalDoLead, situacao, type Robo } from "../../src/gestao/mapaVivoRegras";

const MIN = 60_000;
const agora = Date.parse("2026-12-24T15:00:00Z");
const iso = (msAtras: number) => new Date(agora - msAtras).toISOString();
const robo = (id: string) => ROBOS.find((r) => r.id === id) as Robo;
const vazio = { batidas: {}, pulsos: {}, eventos: {} };

test("batida recente = funcionando; atrasada = atenção; muito velha = parado; sem batida = aguardando", () => {
  const r = robo("kanban-sync"); // a cada 2 min
  assert.equal(situacao(r, { ...vazio, batidas: { "kanban-sync": { em: iso(1 * MIN), status: "ok" } } }, agora).estado, "ok");
  assert.equal(situacao(r, { ...vazio, batidas: { "kanban-sync": { em: iso(15 * MIN), status: "ok" } } }, agora).estado, "atencao");
  assert.equal(situacao(r, { ...vazio, batidas: { "kanban-sync": { em: iso(120 * MIN), status: "ok" } } }, agora).estado, "parado");
  assert.equal(situacao(r, vazio, agora).estado, "aguardando");
  assert.equal(situacao(r, { ...vazio, batidas: { "kanban-sync": { em: iso(MIN), status: "erro" } } }, agora).rotulo, "Com erro");
});

test("pulso fino mais novo vence a batida (e 'pulado' vira atenção)", () => {
  const r = robo("pix-agendado");
  const l = { ...vazio, batidas: { "pix-agendado": { em: iso(20 * MIN), status: "ok" } }, pulsos: { "pix-agendado": { em: iso(MIN), status: "pulado" } } };
  const s = situacao(r, l, agora);
  assert.equal(s.estado, "atencao");
  assert.equal(s.rotulo, "Pulando");
});

test("evento: dentro da janela = funcionando, fora = sem movimento", () => {
  const r = robo("entrada-wa"); // janela 30 min
  assert.equal(situacao(r, { ...vazio, eventos: { wa: iso(5 * MIN) } }, agora).estado, "ok");
  assert.equal(situacao(r, { ...vazio, eventos: { wa: iso(90 * MIN) } }, agora).estado, "quieto");
});

test("canal do lead", () => {
  const l = (segment: string | null, utm_source: string | null = null, indicado: string | null = null) => ({ segment, utm_source, utm_medium: null, indicado_por_lead_id: indicado });
  assert.equal(canalDoLead(l("Japão - Tráfego")), "trafego");
  assert.equal(canalDoLead(l("WhatsApp (API oficial)")), "whatsapp");
  assert.equal(canalDoLead(l("Indicação")), "indicacao");
  assert.equal(canalDoLead(l(null, null, "x")), "indicacao");
  assert.equal(canalDoLead(l("China - Orgânico")), "site");
  assert.equal(canalDoLead(l("Tailândia - Live")), "instagram");
  assert.equal(canalDoLead(l(null, "google")), "google");
  assert.equal(canalDoLead(l("Resgate")), "sistemas");
});

test("ids de robô únicos", () => {
  assert.equal(new Set(ROBOS.map((r) => r.id)).size, ROBOS.length);
});

test("integração: ok = funcionando; 2 falhas = parado (e entra na faixa vermelha); vigia atrasado = atenção", async () => {
  const { integracoesFora } = await import("../../src/gestao/mapaVivoRegras");
  const r = robo("conciliacao");
  const em = iso(2 * MIN);
  assert.equal(situacao(r, { ...vazio, integracoes: { contasimples: { ok: true, visto_em: em } }, integracoesEm: em }, agora).estado, "ok");
  const caiu = { ...vazio, integracoes: { contasimples: { ok: false, falhas: 2, nome: "Conta Simples", impacto: "x", desde: iso(60 * MIN) } }, integracoesEm: em };
  assert.equal(situacao(r, caiu, agora).estado, "parado");
  assert.deepEqual(integracoesFora(caiu).map((x) => x.id), ["contasimples"]);
  assert.equal(situacao(r, { ...vazio, integracoes: { contasimples: { ok: false, falhas: 1 } }, integracoesEm: em }, agora).estado, "atencao");
  assert.equal(situacao(r, { ...vazio, integracoes: { contasimples: { ok: true } }, integracoesEm: iso(30 * MIN) }, agora).estado, "atencao");
  assert.equal(situacao(r, vazio, agora).estado, "aguardando");
});
