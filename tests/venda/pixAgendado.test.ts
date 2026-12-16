// 0528 (15/12): Pix no dia do vencimento. O motor e a API rodam inteiros contra banco,
// Financeiro e Meta DE MENTIRA. O que não pode acontecer: cobrar duas vezes ou cobrar sem certeza.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://sb.exemplo";
process.env.SUPABASE_SERVICE_ROLE_KEY = "chave";
process.env.CRON_SECRET = "cron-segredo-123";
process.env.FIN_PIX_QS_SECRET = "segredo-fin";
process.env.META_APP_SECRET ||= "x";

const { rodar, decidir, modeloServe, situacaoDaPagina, MODELOS } = await import("../../api/_pixAgendado.js") as any;
const { default: handler, paginaDoPix } = await import("../../api/pix-agendado.js") as any;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NEG = id(1), LEAD = id(2), CLI = id(3), VENDA = id(4), CLOSER = id(5), OUTRO = id(6), ADMIN = id(7), FIN = id(8);
const ms = (s: string) => Date.parse(`${s}:00-03:00`);
const D = "2027-03-10", NOVE = ms(`${D}T09:05`), DEPOIS = ms("2027-03-11T09:05");

let db: any;
beforeEach(() => {
  db = {
    eu: CLOSER, modo: "ligado", etapa: "ganho", estado: "consolidada", optout: false, telefone: "85999990000",
    parcelas: [{ valor: 2500, vencimento: D, status: "a_receber", forma: "pix" }],
    ag: [], pix: new Map(), gerar: [], mensagens: [], avisos: [], bolhas: [], modelos: ["APPROVED", "APPROVED"],
    finFora: false, gerarFalha: 0, metaFalha: "", aoEnviar: null, settings: [], criados: [],
  };
});
const nova = (o: any = {}) => { const a = { id: id(100 + db.ag.length), token: id(200 + db.ag.length), negocio_id: NEG, venda_id: null, setor: "closer", valor: 2500, vencimento: D, status: "agendado", motivo: null, tentativas: 0, conferido: false, pix_id: null, copia_e_cola: null, pix_gerado_em: null, lembrete_em: null, criado_por: CLOSER, criado_em: "2027-03-01T12:00:00Z", atualizado_em: "2027-03-01T12:00:00Z", ...o }; db.ag.push(a); return a; };

const R = (x: unknown, s = 200) => ({ ok: s < 400, status: s, headers: new Headers(), json: async () => x, text: async () => (x == null ? "" : JSON.stringify(x)) });
function filtrar(linhas: any[], q: URLSearchParams) {
  return linhas.filter((l) => [...q].every(([k, v]) => {
    if (["select", "order", "limit", "on_conflict"].includes(k)) return true;
    const [, op, x] = v.match(/^(not\.is|eq|neq|in|lt|is)\.(.*)$/)!;
    const c = l[k] == null ? null : String(l[k]);
    if (op === "eq") return c === x; if (op === "neq") return c !== x;
    if (op === "in") return x.slice(1, -1).split(",").includes(c!);
    if (op === "lt") return c! < x; if (op === "is") return c === null;
    return c !== null;
  }));
}
(globalThis as any).fetch = async (url: string, init: any = {}) => {
  const metodo = init.method || "GET";
  const body = init.body ? JSON.parse(init.body) : null;
  if (url.endsWith("/auth/v1/user")) return R({ id: db.eu });
  if (url.includes("/functions/v1/pix-qs")) {
    assert.equal(init.headers["x-qs-servidor"], "segredo-fin");
    if (db.finFora) return R({ erro: "fora do ar" }, 503);
    if (body.acao === "gerar") {
      db.gerar.push(body);
      if (db.gerarFalha-- > 0) return R({ erro: "falhou" }, 500);
      if (!db.pix.has(body.chave)) db.pix.set(body.chave, { id: `px${db.pix.size + 1}`, valor: body.valor, status: "pendente", recebido_em: null, qs_ref: body.ref, copia_e_cola: "000201PIX" });
      return R({ pix: db.pix.get(body.chave) });
    }
    return R({ pix: [...db.pix.values()].filter((p: any) => (body.ids ? body.ids.includes(p.id) : p.qs_ref === body.ref)) });
  }
  if (url.includes("graph.facebook.com")) {
    if (url.includes("message_templates")) {
      if (metodo === "POST") { db.criados.push(body); return R({ id: "t", status: "PENDING" }); }
      return R({ data: Object.values(MODELOS).map((m: any, i) => ({ id: i, name: m.nome, language: "pt_BR", category: "UTILITY", status: db.modelos[i], components: [{ type: "BODY", text: m.corpo }] })).filter((m: any) => m.status) });
    }
    db.aoEnviar?.();
    if (db.metaFalha) return R({ error: { message: db.metaFalha, code: 1 } }, 400);
    db.mensagens.push({ para: body.to, modelo: body.template.name, p: body.template.components[0].parameters.map((x: any) => x.text) });
    return R({ messages: [{ id: `wamid.${db.mensagens.length}` }] });
  }
  const [tabela, qs = ""] = url.replace("https://sb.exemplo/rest/v1/", "").split("?");
  const q = new URLSearchParams(qs);
  if (tabela === "qs_pix_agendados") {
    if (metodo === "POST") { for (const l of body) nova(l); return R(null, 201); }
    const achadas = filtrar(db.ag, q);
    if (metodo === "PATCH") { for (const a of achadas) Object.assign(a, body); return R(achadas.map((a) => ({ ...a }))); }
    return R(achadas.map((a) => ({ ...a })));
  }
  if (tabela === "qs_settings") {
    if (metodo === "POST") { db.settings.push(body); if (body.key === "pix_agendado") db.modo = body.value.modo; return R(null, 201); }
    return R(q.get("key") === "eq.pix_agendado" && db.modo ? [{ value: { modo: db.modo } }] : []);
  }
  if (tabela === "qs_closer_negocios") return R([{ id: NEG, lead_id: LEAD, closer_id: CLOSER, etapa: db.etapa }]);
  if (tabela === "qs_vendas") return R(db.estado ? [{ id: VENDA, estado: db.estado, negocio_id: NEG, cliente_id: CLI }] : []);
  if (tabela === "qs_leads") return R([{ full_name: "Maria Souza", phone: "85999990000", cliente_id: CLI }]);
  if (tabela === "rel_clientes") return R([{ id: CLI, nome: "Maria Souza", telefone: db.telefone }]);
  if (tabela === "qs_venda_itens") return R([{ nome: "Expedição", dados: { destino: "Japão\n2027" } }]);
  if (tabela === "fin_planos") { assert.ok(qs.includes(NEG) && qs.includes(VENDA)); return R([{ fin_parcelas: db.parcelas }]); }
  if (tabela === "rpc/rel_cliente_optout") return R(db.optout);
  if (tabela === "rpc/rel_wa_ingest") { db.bolhas.push(body); return R([{ nova: true, conversa_id: id(9) }]); }
  if (tabela === "qs_avisos") { db.avisos.push(...body); return R(null, 201); }
  if (tabela === "qs_users") {
    if (q.get("setores")) return R([{ id: FIN }]);
    return R([{ id: db.eu, name: "Pessoa", role: db.eu === ADMIN ? "admin" : db.eu === FIN ? "financeiro" : "closer", setores: [], is_active: true }]);
  }
  if (tabela === "qs_wa_numeros_meta") return R([{ phone_number_id: "PN", waba_id: "WABA", numero: "5585", status: "conectado", segredo_id: "seg", setor: "relacionamento" }]);
  if (tabela.startsWith("rpc/")) return R("token-meta");
  return R([]);
};
const recebeu = (p: string) => db.mensagens.filter((m: any) => m.modelo === p).length;
async function chamar(body: any, extra: any = {}) {
  const res: any = { st: 0, h: {}, setHeader(k: string, v: string) { this.h[k] = v; }, status(s: number) { this.st = s; return this; }, json(x: any) { this.corpo = x; return this; }, send(x: any) { this.corpo = x; return this; }, on() {}, end() {} };
  await handler({ method: "POST", url: "/api/pix-agendado", headers: { authorization: "Bearer t" }, query: {}, body, ...extra }, res);
  return res;
}

test("no dia, a partir das 9h: gera o Pix, manda uma vez e não repete", async () => {
  const a = nova();
  assert.equal((await rodar({ agora: ms(`${D}T08:50`) })).foraDoHorario, true);
  assert.equal(db.mensagens.length, 0);
  assert.equal((await rodar({ agora: NOVE })).enviado, 1);
  await rodar({ agora: NOVE + 600_000 });
  assert.equal(db.mensagens.length, 1);
  assert.deepEqual(db.mensagens[0], { para: "5585999990000", modelo: "fin_pix_vencimento", p: ["Maria", "R$ 2.500,00", "Japão 2027", `https://qs.setuforeuvouviagens.com.br/pix/${a.token}`] });
  assert.equal(a.status, "enviado"); assert.equal(a.copia_e_cola, "000201PIX"); assert.equal(db.bolhas.length, 1);
});
test("duas rodadas ao mesmo tempo mandam uma só", async () => {
  nova();
  await Promise.all([rodar({ agora: NOVE }), rodar({ agora: NOVE }), rodar({ agora: NOVE })]);
  assert.equal(db.mensagens.length, 1); assert.equal(db.gerar.length, 1);
});
test("desligado (ou sem configuração): não faz nada", async () => {
  nova();
  for (const m of ["desligado", null, "qualquer"]) { db.modo = m; assert.deepEqual(await rodar({ agora: NOVE }), { desligado: true }); }
  assert.equal(db.gerar.length, 0); assert.equal(db.ag[0].status, "agendado");
});
test("dia que passou não sai atrasado: avisa", async () => {
  nova({ vencimento: "2027-03-09" });
  await rodar({ agora: NOVE });
  assert.equal(db.mensagens.length, 0); assert.equal(db.ag[0].status, "falhou"); assert.ok(db.avisos.length);
});
test("quem não deve receber, não recebe", async () => {
  const casos: [string, () => void, string][] = [
    ["venda cancelada", () => { db.estado = "cancelada"; }, "cancelado"],
    ["cartão cancelado", () => { db.etapa = "venda_cancelada"; }, "cancelado"],
    ["parcela paga", () => { db.parcelas[0].status = "pago"; }, "pago"],
    ["parcela cancelada", () => { db.parcelas[0].status = "cancelado"; }, "cancelado"],
    ["valor mudou", () => { db.parcelas[0].valor = 2600; }, "pausado"],
    ["data mudou", () => { db.parcelas[0].vencimento = "2027-04-10"; }, "pausado"],
    ["sem plano", () => { db.parcelas = []; }, "pausado"],
    ["Pix igual já caiu", () => { db.pix.set("m", { id: "manual", valor: 2500, status: "recebido", recebido_em: "2027-03-08T15:00:00Z", qs_ref: NEG }); }, "pausado"],
    ["Pix igual caiu pela venda", () => { db.pix.set("m", { id: "manual", valor: 2500, status: "recebido", recebido_em: "2027-03-08T15:00:00Z", qs_ref: VENDA }); }, "pausado"],
    ["pediu pra parar", () => { db.optout = true; }, "falhou"],
    ["sem telefone", () => { db.telefone = ""; db.semLead = true; }, "enviado"], // cai no telefone do lead
  ];
  for (const [nome, preparar, esperado] of casos) {
    db = { ...db, estado: "consolidada", etapa: "ganho", optout: false, telefone: "85999990000", parcelas: [{ valor: 2500, vencimento: D, status: "a_receber", forma: "pix" }], ag: [], pix: new Map(), mensagens: [] };
    preparar(); nova();
    await rodar({ agora: NOVE });
    assert.equal(db.ag[0].status, esperado, nome);
    assert.equal(db.mensagens.length, esperado === "enviado" ? 1 : 0, nome);
  }
});
test("Pix parecido: depois que a pessoa confere e retoma, manda", async () => {
  db.pix.set("m", { id: "manual", valor: 2500, status: "recebido", recebido_em: "2027-03-08T15:00:00Z", qs_ref: NEG });
  nova({ conferido: true });
  await rodar({ agora: NOVE });
  assert.equal(db.mensagens.length, 1);
});
test("Financeiro falha antes do envio: tenta de novo; no limite, avisa", async () => {
  nova(); db.gerarFalha = 1;
  assert.equal((await rodar({ agora: NOVE }))["tentar-de-novo"], 1);
  assert.equal(db.ag[0].status, "agendado");
  await rodar({ agora: NOVE + 600_000 });
  assert.equal(db.ag[0].status, "enviado"); assert.equal(db.mensagens.length, 1);
  assert.equal(db.gerar[0].chave, db.gerar[1].chave, "a mesma chave devolve o mesmo Pix");
  db.ag = []; nova(); db.finFora = true;
  for (let i = 0; i < 6; i++) await rodar({ agora: NOVE });
  assert.equal(db.ag[0].status, "falhou"); assert.equal(db.mensagens.length, 1);
});
test("erro na hora de mandar pode significar que saiu: nunca reenvia", async () => {
  nova(); db.metaFalha = "timeout";
  await rodar({ agora: NOVE });
  db.metaFalha = "";
  await rodar({ agora: NOVE + 600_000 });
  assert.equal(db.ag[0].status, "falhou"); assert.equal(db.mensagens.length, 0); assert.ok(db.avisos.length);
});
test("parou no meio do envio: vira 'conferir', não reenvia", async () => {
  nova({ status: "enviando", atualizado_em: new Date(NOVE - 20 * 60_000).toISOString() });
  nova({ status: "enviando", atualizado_em: new Date(NOVE - 60_000).toISOString(), valor: 10 });
  await rodar({ agora: NOVE });
  assert.equal(db.ag[0].status, "falhou"); assert.equal(db.ag[1].status, "enviando"); assert.equal(db.mensagens.length, 0);
});
test("dia seguinte: um lembrete só, e só pra quem não pagou", async () => {
  nova(); await rodar({ agora: NOVE });
  await Promise.all([rodar({ agora: DEPOIS }), rodar({ agora: DEPOIS })]);
  await rodar({ agora: DEPOIS + 600_000 });
  assert.equal(recebeu("fin_pix_lembrete"), 1);
});
test("pagou, Financeiro conferindo, baixa manual ou Financeiro mudo: sem lembrete", async () => {
  for (const preparar of [
    () => { [...db.pix.values()][0].status = "recebido"; },
    () => { [...db.pix.values()][0].status = "conferir"; },
    () => { db.parcelas[0].status = "pago"; },
    () => { db.estado = "cancelada"; },
    () => { db.finFora = true; },
  ]) {
    Object.assign(db, { ag: [], pix: new Map(), mensagens: [], finFora: false, estado: "consolidada", parcelas: [{ valor: 2500, vencimento: D, status: "a_receber", forma: "pix" }] });
    nova(); await rodar({ agora: NOVE }); preparar(); await rodar({ agora: DEPOIS });
    assert.equal(recebeu("fin_pix_vencimento"), 1); assert.equal(recebeu("fin_pix_lembrete"), 0);
  }
});
test("48 horas sem pagar: avisa quem agendou, o closer e o Financeiro", async () => {
  nova({ criado_por: OUTRO }); await rodar({ agora: NOVE }); await rodar({ agora: DEPOIS });
  [...db.pix.values()][0].status = "expirado";
  await rodar({ agora: ms("2027-03-12T09:20") });
  assert.equal(db.ag[0].status, "vencido");
  assert.deepEqual(new Set(db.avisos.map((a: any) => a.user_id)), new Set([OUTRO, CLOSER, FIN]));
});
test("modelo não aprovado: nada sai e a rotina acusa erro", async () => {
  nova(); db.modelos = ["APPROVED", "PENDING"];
  assert.match((await rodar({ agora: NOVE })).erro, /modelos/); assert.equal(db.gerar.length, 0);
});
test("modelos: regra da Meta e campos", () => {
  for (const m of Object.values(MODELOS) as any[]) {
    assert.ok(!/^\s*{{/.test(m.corpo) && !/}}\s*$/.test(m.corpo));
    assert.ok(modeloServe({ nome: m.nome, idioma: "pt_BR", corpo: m.corpo }, m));
    assert.ok(!modeloServe({ nome: m.nome, idioma: "pt_BR", corpo: "Oi {{1}} tudo" }, m));
  }
});

// ── API ──
const futuro = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
const comParcelas = () => { db.parcelas = [{ valor: 2500, vencimento: futuro, status: "a_receber", forma: "pix" }, { valor: 900, vencimento: futuro, status: "a_receber", forma: "cartao" }, { valor: 2500, vencimento: "2020-01-01", status: "a_receber", forma: "pix" }]; };
test("lista só parcela em Pix, futura e em aberto; agenda uma vez só", async () => {
  comParcelas();
  const l = await chamar({ acao: "listar", negocioId: NEG });
  assert.deepEqual(l.corpo.livres, [{ valor: 2500, vencimento: futuro }]);
  const a = await chamar({ acao: "agendar", negocioId: NEG, setor: "closer", parcelas: l.corpo.livres });
  assert.equal(a.st, 200); assert.equal(a.corpo.itens.length, 1); assert.equal(a.corpo.livres.length, 0);
  assert.equal((await chamar({ acao: "agendar", negocioId: NEG, setor: "closer", parcelas: l.corpo.livres })).st, 409);
  assert.equal(db.ag.length, 1);
  assert.equal((await chamar({ acao: "agendar", vendaId: VENDA, setor: "rel", parcelas: l.corpo.livres })).st, 409, "pela venda é a mesma cobrança");
});
test("valor inventado pela tela não entra", async () => {
  comParcelas();
  assert.equal((await chamar({ acao: "agendar", negocioId: NEG, parcelas: [{ valor: 1, vencimento: futuro }] })).st, 409);
  assert.equal(db.ag.length, 0);
});
test("permissão: outro closer não vê; desligado ninguém agenda; em teste só admin", async () => {
  comParcelas(); db.eu = OUTRO;
  assert.equal((await chamar({ acao: "listar", negocioId: NEG })).st, 403);
  const p = [{ valor: 2500, vencimento: futuro }];
  db.eu = CLOSER; db.modo = "desligado";
  assert.deepEqual((await chamar({ acao: "listar", negocioId: NEG })).corpo, { liberado: false, teste: false, itens: [], livres: [] });
  assert.equal((await chamar({ acao: "agendar", negocioId: NEG, parcelas: p })).st, 409);
  db.modo = "teste";
  assert.equal((await chamar({ acao: "agendar", negocioId: NEG, parcelas: p })).st, 409);
  db.eu = ADMIN;
  assert.equal((await chamar({ acao: "agendar", negocioId: NEG, parcelas: p })).st, 200);
});
test("pausar, retomar e cancelar; e de outro dono não", async () => {
  const a = nova({ vencimento: futuro });
  await chamar({ acao: "pausar", id: a.id }); assert.equal(a.status, "pausado");
  await chamar({ acao: "retomar", id: a.id }); assert.equal(a.status, "agendado"); assert.equal(a.conferido, true);
  db.eu = OUTRO; assert.equal((await chamar({ acao: "cancelar", id: a.id })).st, 403); assert.equal(a.status, "agendado");
  db.eu = CLOSER; await chamar({ acao: "cancelar", id: a.id }); assert.equal(a.status, "cancelado");
  const f = nova({ vencimento: futuro, status: "falhou", pix_id: "px1" });
  assert.equal((await chamar({ acao: "retomar", id: f.id })).st, 409, "pode ter saído: não retoma");
});
test("ligar: só admin, e só com Financeiro e Meta liberados", async () => {
  db.modo = null; assert.equal((await chamar({ acao: "modo", modo: "ligado" })).st, 403);
  db.eu = ADMIN; db.modelos = ["APPROVED", "PENDING"];
  assert.equal((await chamar({ acao: "modo", modo: "ligado" })).st, 409);
  db.modelos = ["APPROVED", "APPROVED"]; db.finFora = true;
  assert.equal((await chamar({ acao: "modo", modo: "teste" })).st, 409);
  db.finFora = false;
  assert.equal((await chamar({ acao: "modo", modo: "ligado" })).corpo.modo, "ligado");
  db.finFora = true; assert.equal((await chamar({ acao: "modo", modo: "desligado" })).st, 200, "desligar sempre pode");
});
test("enviar modelos pra Meta: só os que faltam, com exemplo de cada campo", async () => {
  db.eu = ADMIN; db.modelos = ["PENDING", ""];
  assert.equal((await chamar({ acao: "modelos" })).st, 200);
  assert.equal(db.criados.length, 1); assert.equal(db.criados[0].name, "fin_pix_lembrete"); assert.equal(db.criados[0].components[0].example.body_text[0].length, 4);
});
test("cron sem a senha não roda", async () => {
  nova();
  assert.equal((await chamar(null, { method: "GET", headers: {} })).st, 401);
  assert.equal((await chamar(null, { method: "GET", headers: { authorization: "Bearer cron-segredo-123" } })).st, 200);
});
test("página do cliente: copia só o código; pago, vencido e link errado não mostram Pix", async () => {
  const a = nova({ status: "enviado", pix_id: "px1", copia_e_cola: "000201PIX", pix_gerado_em: new Date().toISOString() });
  db.pix.set("k", { id: "px1", valor: 2500, status: "pendente", qs_ref: NEG });
  const abrir = (t: string) => chamar(null, { method: "GET", headers: {}, query: { t } });
  const r = await abrir(a.token);
  assert.equal(r.st, 200); assert.match(r.corpo, />000201PIX<\/textarea>/); assert.match(r.corpo, /Maria/); assert.ok(!r.corpo.includes("Souza")); assert.equal(r.h["Cache-Control"], "no-store");
  db.pix.get("k").status = "recebido"; assert.ok(!(await abrir(a.token)).corpo.includes("000201PIX"), "pagou agora há pouco");
  db.pix.get("k").status = "pendente"; db.estado = "cancelada"; assert.ok(!(await abrir(a.token)).corpo.includes("000201PIX"));
  assert.equal((await abrir(id(999))).st, 404); assert.equal((await abrir("x' or 1=1")).st, 404);
  assert.equal(situacaoDaPagina({ ...a, pix_gerado_em: "2020-01-01T00:00:00Z" }), "vencido");
  assert.ok(!paginaDoPix({ situacao: "pagar", nome: "<img src=x>", valor: 1, viagem: "a", codigo: "</textarea><script>x" }).includes("<img"));
});
test("decidir: Pix de outra parcela agendada não conta como esta", () => {
  const cobranca = { valor: 2500, vencimento: D };
  const base = { cobranca, vendaCancelada: false, parcelas: [{ valor: 2500, vencimento: D, status: "a_receber" }], pixRecebidos: [{ id: "a", valor: 2500, recebido_em: "2027-03-08T12:00:00Z" }] };
  assert.equal(decidir(base).acao, "pausar"); assert.equal(decidir({ ...base, pixDeOutras: ["a"] }).acao, "mandar");
});
