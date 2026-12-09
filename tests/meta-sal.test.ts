// SAL → Meta (api/meta-sal.js), com PostgREST e servidor de tags de mentira:
// o que vai no corpo, quem é pulado e o que fica marcado no banco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarEvento, telefoneParaMeta, enviarPendentes } from "../api/meta-sal.js";

const AGORA = Date.parse("2026-12-05T12:00:00Z");

test("telefone: nacional ganha 55, o que já tem DDI fica como está", () => {
  assert.equal(telefoneParaMeta("(11) 99999-8888"), "5511999998888");
  assert.equal(telefoneParaMeta("1133334444"), "551133334444");
  assert.equal(telefoneParaMeta("+55 11 99999-8888"), "5511999998888");
  assert.equal(telefoneParaMeta(""), "");
  assert.equal(telefoneParaMeta(null), "");
});

test("evento: id único da reunião, hora do aceite e contato do lead", () => {
  const e = montarEvento({
    id: "m1", lead_id: "l1", sal_at: "2026-12-04T15:00:00Z", produto: "expedicao",
    client_email: "outro@x.com", lead: { full_name: "Maria da Silva", email: " Maria@X.com ", phone: "11999998888" },
  });
  assert.deepEqual(e, {
    event_name: "SAL", event_id: "sal-m1", event_time: Date.parse("2026-12-04T15:00:00Z") / 1000,
    external_id: "l1", value: 0, currency: "BRL", produto: "expedicao",
    email: "maria@x.com", phone: "5511999998888", first_name: "Maria",
  });
});

test("evento: sem e-mail no lead usa o da reunião; sem contato nenhum não vai", () => {
  const e = montarEvento({ id: "m2", lead_id: "l2", sal_at: "2026-12-04T15:00:00Z", client_email: "c@x.com", lead: { full_name: "", email: null, phone: null } });
  assert.equal(e?.email, "c@x.com");
  assert.equal(e?.phone, undefined);
  assert.equal(e?.first_name, undefined);
  assert.equal(montarEvento({ id: "m3", lead_id: "l3", sal_at: "2026-12-04T15:00:00Z", lead: {} }), null);
});

test("rodada: envia, pula quem não tem contato e guarda o erro de quem falhou", async () => {
  process.env.SUPABASE_URL = "http://supabase.teste";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "chave";
  process.env.META_SAL_URL = "http://tags.teste/data?event_name=SAL";
  const fila = [
    { id: "ok", lead_id: "l1", sal_at: "2026-12-04T15:00:00Z", produto: "expedicao", sal_meta_tentativas: 0, lead: { full_name: "Ana", email: "ana@x.com", phone: "11999990000" } },
    { id: "semcontato", lead_id: "l2", sal_at: "2026-12-04T16:00:00Z", sal_meta_tentativas: 0, lead: { full_name: "Zé", email: null, phone: null } },
    { id: "falha", lead_id: "l3", sal_at: "2026-12-04T17:00:00Z", sal_meta_tentativas: 2, lead: { full_name: "Bia", email: "bia@x.com", phone: null } },
  ];
  const consultas: string[] = [];
  const enviados: Array<Record<string, unknown>> = [];
  const marcas: Record<string, Record<string, unknown>> = {};
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = decodeURIComponent(String(url));
    if (u.startsWith("http://tags.teste")) {
      const corpo = JSON.parse(String(init?.body));
      enviados.push(corpo);
      return new Response("{}", { status: corpo.event_id === "sal-falha" ? 502 : 200 });
    }
    if (init?.method === "PATCH") {
      const id = /id=eq\.([^&]+)/.exec(u)?.[1] ?? "";
      marcas[id] = JSON.parse(String(init.body));
      return new Response(null, { status: 204 });
    }
    consultas.push(u);
    return new Response(JSON.stringify(fila), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const r = await enviarPendentes(AGORA);
    assert.deepEqual(r, { fila: 3, enviados: 1, pulados: 1, erros: 1 });

    // A fila só pede SAL aceito, não enviado, com tentativa sobrando, dos últimos 7 dias.
    assert.match(consultas[0], /sal=eq\.aceito/);
    assert.match(consultas[0], /lead:qs_leads\(first_name,full_name,email,phone\)/);
    assert.match(consultas[0], /sal_meta_enviado_em=is\.null/);
    assert.match(consultas[0], /sal_meta_tentativas=lt\.5/);
    assert.match(consultas[0], /sal_at=gte\.2026-11-28T12:00:00\.000Z/);

    assert.deepEqual(enviados.map((e) => e.event_id), ["sal-ok", "sal-falha"]);
    assert.equal(marcas.ok.sal_meta_enviado_em, "2026-12-05T12:00:00.000Z");
    assert.equal(marcas.ok.sal_meta_erro, null);
    assert.equal(marcas.semcontato.sal_meta_tentativas, 5);
    assert.equal(marcas.semcontato.sal_meta_enviado_em, undefined);
    assert.equal(marcas.falha.sal_meta_tentativas, 3);
    assert.match(String(marcas.falha.sal_meta_erro), /HTTP 502/);
  } finally {
    globalThis.fetch = original;
    delete process.env.META_SAL_URL;
  }
});
