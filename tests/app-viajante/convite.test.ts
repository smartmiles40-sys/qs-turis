// App do viajante — convite/acesso automático da venda consolidada (0487, 03/12/2026):
// helpers puros + a rota equipe-link e o bloqueio da equipe no roteador (banco num dublê).
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  diasConvite, montarLinkConvite, alvoDoConvite, bloqueadoPelosAcessos, mesmaOrigem, gerarTokenLink, hashSegredo, tokenLinkValido,
  // @ts-expect-error — módulo JS das funções da Vercel, sem tipos
} from "../../api/_appViajante.js";

const SEG = "x".repeat(40);
const CLI = "11111111-1111-4111-8111-111111111111";
const PAX = "44444444-4444-4444-8444-444444444444";
const EQUIPE = "99999999-9999-4999-8999-999999999999";
const ACESSO = "88888888-8888-4888-8888-888888888888";

describe("helpers do convite", () => {
  test("dias do convite: env 1–90, padrão 30", () => {
    assert.equal(diasConvite({}), 30);
    assert.equal(diasConvite({ APP_VIAJANTE_CONVITE_DIAS: "45" }), 45);
    assert.equal(diasConvite({ APP_VIAJANTE_CONVITE_DIAS: "0" }), 30);
    assert.equal(diasConvite({ APP_VIAJANTE_CONVITE_DIAS: "365" }), 30);
  });
  test("link do convite = /entrar?t= do app (o mesmo que entrar-link aceita)", () => {
    const t = gerarTokenLink();
    assert.equal(montarLinkConvite("https://app.exemplo.com/", t), `https://app.exemplo.com/entrar?t=${t}`);
    assert.equal(montarLinkConvite("", t), null);
    assert.equal(montarLinkConvite("javascript:alert(1)", t), null);
    assert.equal(montarLinkConvite("https://app.exemplo.com", "curto"), null);
  });
  test("alvo: cliente_id OU passageiro_id (uuid)", () => {
    assert.deepEqual(alvoDoConvite({ cliente_id: CLI.toUpperCase() }), { tipo: "cliente", id: CLI });
    assert.deepEqual(alvoDoConvite({ passageiro_id: PAX }), { tipo: "passageiro", id: PAX });
    assert.equal(alvoDoConvite({ cliente_id: "1; drop" }), null);
    assert.equal(alvoDoConvite({}), null);
  });
  test("bloqueio: só quando a equipe revogou e não sobrou acesso ativo", () => {
    assert.equal(bloqueadoPelosAcessos([]), false, "cliente antigo sem venda pelo QS não é bloqueado");
    assert.equal(bloqueadoPelosAcessos([{ revogado_em: "x", revogado_motivo: "equipe" }]), true);
    assert.equal(bloqueadoPelosAcessos([{ revogado_em: "x", revogado_motivo: "equipe" }, { revogado_em: null, revogado_motivo: null }]), false, "venda nova destrava");
    assert.equal(bloqueadoPelosAcessos([{ revogado_em: "x", revogado_motivo: "venda_cancelada" }]), false);
  });
  test("mesma origem: host do Origin = host do pedido", () => {
    assert.equal(mesmaOrigem("https://qs.exemplo.com", { host: "qs.exemplo.com" }), true);
    assert.equal(mesmaOrigem("https://qs.exemplo.com", { "x-forwarded-host": "qs.exemplo.com", host: "interno" }), true);
    assert.equal(mesmaOrigem("https://mal.com", { host: "qs.exemplo.com" }), false);
    assert.equal(mesmaOrigem("null", { host: "qs.exemplo.com" }), false);
  });
});

describe("rota equipe-link e bloqueio no roteador", () => {
  const fetchOriginal = globalThis.fetch;
  const envOriginal = { ...process.env };
  type Resp = { status: number; body: unknown };
  let rotas: Array<[RegExp, (url: string, init: RequestInit) => Resp]> = [];
  let chamadas: Array<{ url: string; init: RequestInit }> = [];

  beforeEach(() => {
    process.env.SUPABASE_URL = "https://db.teste";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    process.env.APP_VIAJANTE_SEGREDO = SEG;
    process.env.APP_VIAJANTE_URL = "https://app.exemplo.com";
    delete process.env.SENTRY_DSN;
    rotas = [[/rpc\/qs_lp_rate_bump/, () => ({ status: 200, body: true })]];
    chamadas = [];
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      chamadas.push({ url, init });
      const r = rotas.find(([re]) => re.test(url));
      const resp = r ? r[1](url, init) : { status: 404, body: { code: "PGRST205", message: "Could not find the table" } };
      return new Response(JSON.stringify(resp.body), { status: resp.status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = fetchOriginal; process.env = { ...envOriginal }; });

  function chamar(handler: (req: unknown, res: unknown) => Promise<unknown>, { method = "POST", query = {}, body = undefined as unknown, headers = {} as Record<string, string> }) {
    return new Promise<{ status: number; body: any; headers: Record<string, string> }>((resolve) => {
      const h: Record<string, string> = {};
      const res = {
        statusCode: 200,
        setHeader(k: string, v: string) { h[k.toLowerCase()] = v; },
        status(c: number) { this.statusCode = c; return this; },
        json(b: unknown) { resolve({ status: this.statusCode, body: b, headers: h }); return this; },
        end() { resolve({ status: this.statusCode, body: null, headers: h }); return this; },
      };
      handler({ method, query, body, headers }, res);
    });
  }
  // @ts-expect-error — módulo JS
  const carregar = async () => (await import("../../api/app-viajante.js")).default;
  const equipeOk = (): [RegExp, () => Resp] => [/rpc\/app_acesso_pode_gerenciar/, () => ({ status: 200, body: EQUIPE })];
  const ficha = (): [RegExp, () => Resp] => [/rel_clientes\?select=id,nome,mesclado_em_id/, () => ({ status: 200, body: [{ id: CLI, nome: "Ana Souza", mesclado_em_id: null, arquivado_em: null }] })];

  test("sem token da equipe → 401; sem permissão no banco → 403 (nada é gravado)", async () => {
    const h = await carregar();
    const sem = await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI } });
    assert.equal(sem.status, 401);
    rotas.push([/rpc\/app_acesso_pode_gerenciar/, () => ({ status: 200, body: null })]);
    const neg = await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI }, headers: { authorization: "Bearer jwt-da-sdr" } });
    assert.equal(neg.status, 403);
    assert.ok(!chamadas.some((c) => /app_acesso_registrar_link/.test(c.url)));
  });

  test("token do APP não serve como equipe (a permissão é do banco, com o token de quem clicou)", async () => {
    rotas.push([/rpc\/app_acesso_pode_gerenciar/, (_u, init) => {
      const auth = String((init.headers as Record<string, string>).Authorization);
      return auth === "Bearer jwt-ops" ? { status: 200, body: EQUIPE } : { status: 401, body: { code: "PGRST301", message: "JWT" } };
    }]);
    const h = await carregar();
    assert.equal((await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI }, headers: { authorization: "Bearer token-do-app" } })).status, 401);
  });

  test("gera link /entrar?t=, grava só o HMAC amarrado ao acesso e devolve o link uma vez", async () => {
    let corpo: any = null;
    rotas.push(equipeOk(), ficha(), [/rpc\/app_acesso_registrar_link/, (_u, init) => { corpo = JSON.parse(String(init.body)); return { status: 200, body: ACESSO }; }]);
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI }, headers: { authorization: "Bearer jwt-ops", origin: "https://qs.exemplo.com", host: "qs.exemplo.com" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const t = String(r.body.link).split("?t=")[1];
    assert.ok(r.body.link.startsWith("https://app.exemplo.com/entrar?t=") && tokenLinkValido(t));
    assert.equal(corpo.p_hash, hashSegredo(SEG, "link", t), "mesmo hash que entrar-link confere (app_viajante_usar_link)");
    assert.ok(!JSON.stringify(corpo).includes(t), "token em claro não vai pro banco");
    assert.equal(corpo.p_por, EQUIPE);
    assert.equal(corpo.p_cliente_id, CLI);
    const dias = Math.round((new Date(corpo.p_expira_em).getTime() - Date.now()) / 86_400_000);
    assert.equal(dias, 30);
    assert.equal(r.body.primeiro_nome, "Ana");
    assert.equal(r.headers["access-control-allow-origin"], undefined, "mesma origem: sem CORS");
  });

  test("passageiro sem ficha → 400 explicando", async () => {
    rotas.push(equipeOk(), [/passageiros\?select=cliente_id/, () => ({ status: 200, body: [{ cliente_id: null }] })]);
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "equipe-link" }, body: { passageiro_id: PAX }, headers: { authorization: "Bearer jwt-ops" } });
    assert.equal(r.status, 400);
    assert.match(r.body.mensagem, /ficha/);
  });

  test("sem APP_VIAJANTE_URL → 503 e nada gravado", async () => {
    delete process.env.APP_VIAJANTE_URL;
    rotas.push(equipeOk(), ficha());
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI }, headers: { authorization: "Bearer jwt-ops" } });
    assert.equal(r.status, 503);
    assert.ok(!chamadas.some((c) => /app_acesso_registrar_link/.test(c.url)));
  });

  test("origem de fora continua barrada na rota da equipe", async () => {
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "equipe-link" }, body: { cliente_id: CLI }, headers: { authorization: "Bearer jwt-ops", origin: "https://mal.com", host: "qs.exemplo.com" } });
    assert.equal(r.status, 403);
  });

  test("login pelo link: revogado pela equipe → recusa; sem a tabela da 0487 → não bloqueia", async () => {
    const t = gerarTokenLink();
    const base: Array<[RegExp, (u: string, i: RequestInit) => Resp]> = [
      [/rpc\/qs_lp_rate_bump/, () => ({ status: 200, body: true })],
      [/rpc\/app_viajante_usar_link/, () => ({ status: 200, body: CLI })],
      ficha(),
      [/app_cliente_acessos/, () => ({ status: 200, body: [] })],
      [/app_viajante_sessoes/, () => ({ status: 201, body: [{ id: "33333333-3333-4333-8333-333333333333", geracao: 1, papel: "viajante" }] })],
    ];
    rotas = [...base, [/app_viajante_acessos/, () => ({ status: 200, body: [{ revogado_em: "2026-12-03T00:00:00Z", revogado_motivo: "equipe" }] })]];
    const h = await carregar();
    const bloq = await chamar(h, { query: { acao: "entrar-link" }, body: { t } });
    assert.equal(bloq.status, 403);
    rotas = [...base, [/app_viajante_acessos/, () => ({ status: 404, body: { code: "PGRST205", message: "Could not find the table" } })]];
    const ok = await chamar(h, { query: { acao: "entrar-link" }, body: { t } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
  });
});
