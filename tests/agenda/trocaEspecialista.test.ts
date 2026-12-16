// Handover leva a reunião junto, no mesmo horário (16/12/2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { achaChoque, reunioesQueAcompanham } from "../../src/lib/qs/trocaEspecialista.ts";
import { executarAcaoAgenda, trocarConvidado } from "../../api/_googleAgenda.js";

const AGORA = new Date("2026-12-16T15:00:00Z").getTime();
const r = (id: string, status: string, ini: string, closer_id: string | null = "a", fim?: string) =>
  ({ id, status, scheduled_at: ini, ends_at: fim ?? null, duration_min: 60, closer_id });

test("vão só as que ainda vão acontecer e estão com outro especialista", () => {
  const ids = reunioesQueAcompanham([
    r("sabado", "aguardando_aprovacao", "2026-12-19T13:00:00Z"),
    r("marcada", "agendada", "2026-12-17T13:00:00Z"),
    r("confirmada", "confirmada", "2026-12-18T13:00:00Z", null),
    r("ja-e-do-novo", "agendada", "2026-12-18T15:00:00Z", "b"),
    r("ja-passou", "agendada", "2026-12-15T13:00:00Z"),
    r("realizada", "realizada", "2026-12-17T18:00:00Z"),
    r("cancelada", "cancelada", "2026-12-17T18:00:00Z"),
  ], "b", AGORA).map((m) => m.id);
  assert.deepEqual(ids, ["marcada", "confirmada", "sabado"]);
  assert.deepEqual(reunioesQueAcompanham([r("x", "agendada", "2026-12-17T13:00:00Z")], "", AGORA), []);
});

test("choque: sobrepõe bate; encostada não bate; ela mesma não bate", () => {
  const alvo = r("x", "agendada", "2026-12-19T13:00:00Z");
  assert.equal(achaChoque(alvo, [r("y", "agendada", "2026-12-19T13:30:00Z", "b")])?.id, "y");
  assert.equal(achaChoque(alvo, [r("y", "agendada", "2026-12-19T14:00:00Z", "b"), r("z", "agendada", "2026-12-19T12:00:00Z", "b")]), null);
  assert.equal(achaChoque(alvo, [alvo]), null);
});

test("convite: sai o antigo, entra o novo, cliente fica com a resposta dele", () => {
  const cliente = { email: "cliente@x.com", responseStatus: "accepted" };
  assert.deepEqual(trocarConvidado([{ email: "Ana@x.com" }, cliente], { sai: "ana@x.com", entra: "beto@x.com" }), [cliente, { email: "beto@x.com" }]);
  assert.deepEqual(trocarConvidado([cliente, { email: "beto@x.com" }], { sai: null, entra: "BETO@x.com" }), [cliente, { email: "beto@x.com" }]);
  assert.deepEqual(trocarConvidado(undefined, { sai: "ana@x.com", entra: "torto" }), []);
});

test("Google: lê os convidados antes de trocar; reagendar comum não mexe neles", async () => {
  const antes = { fetch: globalThis.fetch, env: { ...process.env } };
  Object.assign(process.env, { GOOGLE_CLIENT_ID: "i", GOOGLE_CLIENT_SECRET: "s", GOOGLE_REFRESH_TOKEN: "r" });
  const idas: { metodo: string; corpo: any }[] = [];
  globalThis.fetch = (async (url: string, init: any = {}) => {
    if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }));
    idas.push({ metodo: init.method, corpo: init.body ? JSON.parse(init.body) : null });
    return new Response(JSON.stringify({ id: "e", attendees: [{ email: "ana@x.com" }, { email: "cliente@x.com" }] }));
  }) as any;
  try {
    const base = { acao: "reagendar", meeting_id: "m", event_id: "e", inicio: "2026-12-19T13:00:00Z", fim: "2026-12-19T14:00:00Z" };
    assert.equal((await executarAcaoAgenda({ ...base, trocar_convidado: { sai: "ana@x.com", entra: "beto@x.com" } })).ok, true);
    assert.deepEqual(idas.map((i) => i.metodo), ["GET", "PATCH"]);
    assert.deepEqual(idas[1].corpo.attendees, [{ email: "cliente@x.com" }, { email: "beto@x.com" }]);
    idas.length = 0;
    await executarAcaoAgenda(base);
    assert.deepEqual(idas.map((i) => i.metodo), ["PATCH"]);
    assert.equal("attendees" in idas[0].corpo, false);
  } finally {
    globalThis.fetch = antes.fetch;
    process.env = antes.env;
  }
});
