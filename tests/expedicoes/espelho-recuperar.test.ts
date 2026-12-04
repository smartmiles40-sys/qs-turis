// Rodada única do espelho (0439 — Fase 0 da troca do Operacional).
import { test } from "node:test";
import assert from "node:assert/strict";
import { rodarEspelho, liberarRodadaUnica, chamadaAplicar, chamadaApagar, recuperarOk } from "../../api/_expEspelho.js";

const TS = "2026-11-30T16:31:22.317179+00:00";
const CORTE = "2026-11-27T14:10:25.843Z";

test("liberar rodada única: exige o corte da 0439 e recusa encerrada", () => {
  assert.equal(liberarRodadaUnica(undefined).ok, false);
  assert.equal(liberarRodadaUnica(null).ok, false);
  assert.match(liberarRodadaUnica({}).motivo, /corte/);
  assert.match(liberarRodadaUnica({ corte: "ontem" }).motivo, /corte/);
  assert.match(liberarRodadaUnica({ corte: CORTE, encerrada: true }).motivo, /encerrada/);
  assert.deepEqual(liberarRodadaUnica({ corte: "2026-11-27T14:10:25.843+00:00", encerrada: false }), { ok: true, corte: CORTE });
});

test("rpc certa: sem corte = espelho de sempre; com corte = porteiro com p_corte", () => {
  const a = { p_tabela: "quartos", p_linhas: [{ id: "q1" }], p_colunas: ["id"] };
  assert.deepEqual(chamadaAplicar(a), { nome: "exp_espelho_aplicar", args: a });
  assert.deepEqual(chamadaAplicar(a, CORTE), { nome: "exp_recuperar_aplicar", args: { ...a, p_corte: CORTE } });
  const b = { p_tabela: "quartos", p_ids: ["q1"] };
  assert.deepEqual(chamadaApagar(b), { nome: "exp_espelho_apagar", args: b });
  assert.deepEqual(chamadaApagar(b, CORTE), { nome: "exp_recuperar_apagar", args: { ...b, p_corte: CORTE } });
});

test("2º segredo: header x-recuperar-segredo tem que bater com EXP_RECUPERAR_SEGREDO", () => {
  const env = { EXP_RECUPERAR_SEGREDO: "s3gr3do" };
  assert.equal(recuperarOk({ headers: { "x-recuperar-segredo": "s3gr3do" } }, env), true);
  assert.equal(recuperarOk({ headers: { "x-recuperar-segredo": "errado!" } }, env), false);
  assert.equal(recuperarOk({ headers: {} }, env), false);
  assert.equal(recuperarOk({ headers: { "x-recuperar-segredo": "" } }, { EXP_RECUPERAR_SEGREDO: "" }), false, "sem env nunca libera");
});

// ── Rodada com fetch dublê ──────────────────────────────────────────────────

type Pedido = { url: string; method: string; body?: unknown };

function dubleFetch(origem: Record<string, unknown[]>, cfg: { recuperar?: unknown; idsVistos?: Record<string, string[]>; idsQs?: Record<string, string[]> }) {
  const pedidos: Pedido[] = [];
  const resposta = (dados: unknown) => new Response(JSON.stringify(dados), { status: 200, headers: { "content-type": "application/json" } });
  const fn = async (url: string, init: { method?: string; body?: string } = {}) => {
    const method = init.method || "GET";
    const body = init.body ? JSON.parse(init.body) : undefined;
    pedidos.push({ url, method, body });
    const u = new URL(url);
    if (u.host.startsWith("bnbpsuenlokhljrkvlke")) {
      assert.equal(method, "GET", "nunca escreve no antigo");
      const tabela = u.pathname.replace("/rest/v1/", "");
      if (tabela === "usuarios" && u.searchParams.get("select") === "id,email") return resposta([]);
      const linhas = (origem[tabela] || []) as Record<string, unknown>[];
      const sel = u.searchParams.get("select");
      if (sel && sel !== "*") return resposta(linhas.map((l) => ({ [sel]: l[sel] })));
      return resposta(u.searchParams.get("id")?.startsWith("gt.") ? [] : linhas);
    }
    const caminho = u.pathname;
    if (caminho === "/rest/v1/ops_config") {
      const chave = u.searchParams.get("chave");
      if (chave === "eq.exp_espelho") return resposta([{ valor: { ligado: false } }]);
      if (chave === "eq.exp_recuperar") return resposta(cfg.recuperar === undefined ? [] : [{ valor: cfg.recuperar }]);
    }
    if (caminho === "/rest/v1/exp_espelho_estado") return resposta(method === "GET" ? [] : null);
    if (caminho === "/rest/v1/rpc/exp_espelho_mapa_usuarios") return resposta([]);
    if (caminho === "/rest/v1/rpc/exp_recuperar_aplicar") {
      const n = (body as { p_linhas: unknown[] }).p_linhas.length;
      return resposta({ aplicadas: n - 1, conflitos: 1, convergentes: 0, arquivos_na_fila: 0 });
    }
    if (caminho === "/rest/v1/rpc/exp_recuperar_apagar") return resposta({ apagadas: (body as { p_ids: string[] }).p_ids.length, conflitos: 0, falhas: [] });
    if (caminho === "/rest/v1/rpc/exp_espelho_registrar") return resposta(null);
    if (caminho === "/rest/v1/exp_espelho_storage") return resposta([]);
    if (caminho === "/rest/v1/exp_espelho_ids") {
      const t = (u.searchParams.get("tabela") || "").replace("eq.", "");
      const vistos = cfg.idsVistos?.[t] || [];
      return resposta(u.searchParams.get("id")?.startsWith("gt.") ? [] : vistos.map((id) => ({ id })));
    }
    return resposta([]);
  };
  return { fn, pedidos };
}

const ENV_DESLIGADO = { EXP_ESPELHO_LIGADO: "0", EXPEDICOES_SECRET_KEY: "sb_secret_teste", SUPABASE_URL: "https://qs.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "eyJ.servico" };

test("rodada normal continua respeitando a env desligada", async () => {
  const { fn, pedidos } = dubleFetch({}, { recuperar: { corte: CORTE } });
  const r = await rodarEspelho({ env: ENV_DESLIGADO, fetchImpl: fn as never });
  assert.equal(r.desligado, true);
  assert.equal(pedidos.length, 0);
});

test("rodada única sem a 0439 (sem exp_recuperar): recusa antes de ler o antigo", async () => {
  const { fn, pedidos } = dubleFetch({}, {});
  const r = await rodarEspelho({ env: ENV_DESLIGADO, rodadaUnica: true, fetchImpl: fn as never });
  assert.equal(r.ok, false);
  assert.match(String(r.error), /0439/);
  assert.ok(!pedidos.some((p) => p.url.includes("bnbpsuenlokhljrkvlke")));
});

test("rodada única encerrada: recusa", async () => {
  const { fn, pedidos } = dubleFetch({}, { recuperar: { corte: CORTE, encerrada: true } });
  const r = await rodarEspelho({ env: ENV_DESLIGADO, rodadaUnica: true, fetchImpl: fn as never });
  assert.equal(r.ok, false);
  assert.ok(!pedidos.some((p) => p.url.includes("bnbpsuenlokhljrkvlke")));
});

test("rodada única: roda com env e flag desligadas, tudo pelo porteiro com p_corte, limpeza protegida", async () => {
  const { fn, pedidos } = dubleFetch(
    {
      quartos: [{ id: "q1", numero: "8", updated_at: TS }, { id: "q2", numero: "7", updated_at: TS }],
    },
    // q-velho veio do antigo e sumiu de lá → apagar (pelo porteiro)
    { recuperar: { corte: CORTE }, idsVistos: { quartos: ["q1", "q2", "q-velho"] } },
  );
  const r = await rodarEspelho({ env: ENV_DESLIGADO, rodadaUnica: true, fetchImpl: fn as never });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.rodada_unica, true);
  assert.equal(r.corte, CORTE);
  assert.equal(r.completo, true, JSON.stringify(r));

  const rpcs = pedidos.filter((p) => p.url.includes("/rest/v1/rpc/")).map((p) => p.url.split("/rpc/")[1]);
  assert.ok(!rpcs.includes("exp_espelho_aplicar"), "nunca chama o aplicar direto");
  assert.ok(!rpcs.includes("exp_espelho_apagar"), "nunca chama o apagar direto");

  const aplicar = pedidos.filter((p) => p.url.endsWith("/rpc/exp_recuperar_aplicar")).map((p) => p.body as { p_tabela: string; p_corte: string });
  assert.ok(aplicar.length >= 1);
  for (const a of aplicar) assert.equal(a.p_corte, CORTE);
  assert.equal(r.tabelas.quartos.aplicadas, 1);
  assert.equal(r.conflitos, 1, "o conflito que o porteiro devolveu é somado");

  const apagar = pedidos.filter((p) => p.url.endsWith("/rpc/exp_recuperar_apagar")).map((p) => p.body as { p_tabela: string; p_ids: string[]; p_corte: string });
  const apQuartos = apagar.find((a) => a.p_tabela === "quartos");
  assert.ok(apQuartos, "faz a limpeza de apagados mesmo sem ?limpar=1");
  assert.deepEqual(apQuartos!.p_ids, ["q-velho"]);
  assert.equal(apQuartos!.p_corte, CORTE);

  const reg = pedidos.filter((p) => p.url.endsWith("/rpc/exp_espelho_registrar")).map((p) => (p.body as { p_info: Record<string, unknown> }).p_info);
  assert.ok(reg.some((i) => i.recuperacao_em && i.recuperacao_ok === true), "registra a recuperação");
  assert.ok(!reg.some((i) => "sincronizado_em" in i), "não finge que o espelho ao vivo sincronizou");
});

test("rodada única sem_apagar (0453): traz pelo porteiro mas não apaga nada no QS", async () => {
  const { fn, pedidos } = dubleFetch(
    {
      quartos: [{ id: "q1", numero: "8", updated_at: TS }],
      passageiro_quarto: [{ id: "pq1", passageiro_id: "p1", quarto_id: "q1" }],
    },
    { recuperar: { corte: CORTE }, idsVistos: { quartos: ["q1", "q-velho"], passageiro_quarto: ["pq1", "pq-velho"] } },
  );
  const r = await rodarEspelho({ env: ENV_DESLIGADO, rodadaUnica: true, semApagar: true, fetchImpl: fn as never });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sem_apagar, true);
  assert.match(String(r.limpeza), /pulada/);
  assert.ok(pedidos.some((p) => p.url.endsWith("/rpc/exp_recuperar_aplicar")), "traz pelo porteiro");
  assert.ok(!pedidos.some((p) => p.url.endsWith("/rpc/exp_recuperar_apagar")), "não apaga (nem rooming)");
  assert.ok(!pedidos.some((p) => p.url.endsWith("/rpc/exp_espelho_apagar")), "não apaga (nem rooming)");
});

test("sem_apagar só vale na rodada única (rodada normal desligada continua não fazendo nada)", async () => {
  const { fn, pedidos } = dubleFetch({}, { recuperar: { corte: CORTE } });
  const r = await rodarEspelho({ env: ENV_DESLIGADO, semApagar: true, fetchImpl: fn as never });
  assert.equal(r.desligado, true);
  assert.equal(pedidos.length, 0);
});

test("rodada única seca: só conta, não chama porteiro nem grava estado", async () => {
  const { fn, pedidos } = dubleFetch({ quartos: [{ id: "q1", numero: "8", updated_at: TS }] }, { recuperar: { corte: CORTE } });
  const r = await rodarEspelho({ env: ENV_DESLIGADO, rodadaUnica: true, seco: true, fetchImpl: fn as never });
  assert.equal(r.tabelas.quartos.lidas, 1);
  const escritas = pedidos.filter((p) => p.method !== "GET" && !p.url.endsWith("/rpc/exp_espelho_mapa_usuarios"));
  assert.deepEqual(escritas.map((p) => p.url), []);
});
