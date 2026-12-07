// Kanban igual ao Bitrix (07/12): botões do quadro (api/_kanbanAcoes.js) e o
// roteamento/autorização (api/kanban.js). Bitrix e Supabase DE MENTIRA (tests/kanban/_fake.ts).
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ligarFetch, type Banco } from "./_fake.ts";
import handler, { rotear } from "../../api/kanban.js";

const ADMIN = { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Bruno", role: "admin", setores: [], is_active: true, email: "bruno@x.com" };
const SDR = { id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Mariana", role: "sdr", setores: ["comercial"], is_active: true, email: "mari@x.com" };
const OPS = { id: "aaaaaaaa-0000-4000-8000-000000000003", name: "Ana", role: "operacional", setores: ["operacional"], is_active: true, email: "ana@x.com" };
const CARTAO = "cccccccc-0000-4000-8000-000000000001";

let banco: Banco;
let negocio: Record<string, unknown>;
let bitrixRecusa: string | null;
let ligado: ReturnType<typeof ligarFetch>;

function bitrix(metodo: string, p: Record<string, any>) {
  if (bitrixRecusa && metodo === bitrixRecusa) throw new Error("Stage not allowed");
  switch (metodo) {
    case "user.get": throw new Error("insufficient_scope");
    case "crm.item.update": negocio = { ...negocio, CATEGORY_ID: String(p.fields.categoryId), STAGE_ID: p.fields.stageId }; return { item: {} };
    case "crm.deal.get": return negocio;
    case "crm.deal.update": negocio = { ...negocio, ...p.fields }; return true;
    case "crm.stagehistory.list": return { items: [{ ID: 777, STAGE_ID: negocio.STAGE_ID, OWNER_ID: 100, TYPE_ID: 2 }] };
    case "crm.timeline.comment.add": return 5555;
    case "crm.timeline.comment.list": return [];
    case "crm.deal.fields": return { UF_CRM_X: { type: "string", formLabel: "Destino" }, TITLE: { type: "string" } };
    case "crm.duplicate.findbycomm": return {};
    case "crm.contact.add": return 321;
    case "crm.contact.get": return { ID: "321", NAME: "Cliente Novo", PHONE: [{ VALUE: "11999998888" }] };
    case "crm.deal.add":
      negocio = { ID: "200", TITLE: p.fields.TITLE, CATEGORY_ID: String(p.fields.CATEGORY_ID), STAGE_ID: p.fields.STAGE_ID, OPPORTUNITY: String(p.fields.OPPORTUNITY), CONTACT_ID: String(p.fields.CONTACT_ID), ASSIGNED_BY_ID: String(p.fields.ASSIGNED_BY_ID ?? ""), CLOSED: "N", DATE_CREATE: "2026-12-07T10:00:00+03:00" };
      return 200;
    default: throw new Error(`método inesperado no teste: ${metodo}`);
  }
}

beforeEach(() => {
  bitrixRecusa = null;
  negocio = { ID: "100", CATEGORY_ID: "25", STAGE_ID: "C25:NOVO", TITLE: "Negócio", OPPORTUNITY: "0", CLOSED: "N" };
  banco = {
    qs_users: [ADMIN, SDR, OPS],
    qs_settings: [{ key: "bitrix_usuarios", value: { "mari@x.com": "26499" } }],
    qs_leads: [],
    kb_funis: [
      { id: "bx-25", bitrix_category_id: 25, nome: "Pré-Vendas", setores: ["comercial"], ativo: true },
      { id: "bx-0", bitrix_category_id: 0, nome: "Comercial 1", setores: ["comercial"], ativo: true },
      { id: "bx-41", bitrix_category_id: 41, nome: "Operações", setores: ["operacional"], ativo: true },
    ],
    kb_etapas: [
      { id: "C25:NOVO", funil_id: "bx-25", nome: "Novo", semantica: "aberta", ativo: true },
      { id: "C25:FU1", funil_id: "bx-25", nome: "Follow-up 1", semantica: "aberta", ativo: true },
      { id: "EXECUTING", funil_id: "bx-0", nome: "Reunião de Vendas", semantica: "aberta", ativo: true },
      { id: "WON", funil_id: "bx-0", nome: "Venda realizada", semantica: "ganho", ativo: true },
      { id: "C41:NEW", funil_id: "bx-41", nome: "Ops", semantica: "aberta", ativo: true },
    ],
    kb_cartoes: [{ id: CARTAO, bitrix_deal_id: 100, funil_id: "bx-25", etapa_id: "C25:NOVO", titulo: "Negócio", valor: 0, responsavel_id: null, campos_qs: {}, campos_bitrix: {}, fechado: false }],
    kb_campos: [
      { chave: "valor", rotulo: "Valor", tipo: "dinheiro", origem: "sistema", editavel: true, ativo: true, funil_id: null },
      { chave: "fonte", rotulo: "Fonte", tipo: "texto", origem: "sistema", editavel: false, ativo: true, funil_id: null },
      { chave: "obs_ops", rotulo: "Obs. da operação", tipo: "texto", origem: "qs", editavel: true, ativo: true, funil_id: "bx-25" },
      { chave: "UF_CRM_X", rotulo: "Destino", tipo: "texto", origem: "bitrix", editavel: true, ativo: true, funil_id: null },
    ],
    kb_eventos: [],
    kb_sync_estado: [],
  };
  ligado = ligarFetch({ banco, bitrix, usuarios: { "tok-admin": ADMIN.id, "tok-sdr": SDR.id } });
});
afterEach(() => ligado.desligar());

const cartao = () => banco.kb_cartoes.find((c) => c.id === CARTAO)!;
const metodos = () => ligado.bx.map((c) => c.metodo);

test("mover na mesma pipeline: Bitrix (crm.item.update + relê) → QS + evento com ref do histórico", async () => {
  const r = await rotear("mover", SDR, { cartao_id: CARTAO, etapa_id: "C25:FU1" });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  const upd = ligado.bx.find((c) => c.metodo === "crm.item.update")!;
  assert.deepEqual(upd.params, { entityTypeId: 2, id: 100, fields: { categoryId: 25, stageId: "C25:FU1" } });
  assert.ok(metodos().includes("crm.deal.get"), "relê pra conferir");
  assert.ok(!metodos().includes("crm.deal.update"), "nunca crm.deal.update pra mover (ignora CATEGORY_ID)");
  assert.equal(cartao().etapa_id, "C25:FU1");
  assert.equal(cartao().bitrix_erro, null);
  const ev = banco.kb_eventos[0];
  assert.equal(ev.tipo, "etapa");
  assert.equal(ev.origem, "qs");
  assert.equal(ev.quem_nome, "Mariana");
  assert.equal(ev.bitrix_ref, "hist:777");
  assert.deepEqual(ev.dados, { de: "C25:NOVO", para: "C25:FU1", funil: "bx-25" });
});

test("mover pra outro funil que a pessoa vê: troca funil, fecha se for ganho", async () => {
  const r = await rotear("mover", SDR, { cartao_id: CARTAO, etapa_id: "WON" });
  assert.equal(r.body.ok, true);
  assert.equal(cartao().funil_id, "bx-0");
  assert.equal(cartao().fechado, true);
  assert.equal((banco.kb_eventos[0].dados as any).trocou_funil, true);
});

test("mover pra funil que a pessoa NÃO vê: 403 e nada vai pro Bitrix", async () => {
  const r = await rotear("mover", SDR, { cartao_id: CARTAO, etapa_id: "C41:NEW" });
  assert.equal(r.status, 403);
  assert.equal(r.body.ok, false);
  assert.ok(!metodos().includes("crm.item.update"));
  assert.equal(cartao().etapa_id, "C25:NOVO");
});

test("quem não vê o funil do cartão não mexe em nada", async () => {
  for (const acao of ["mover", "comentar", "campo", "puxar-historico"]) {
    const r = await rotear(acao, OPS, { cartao_id: CARTAO, etapa_id: "C25:FU1", texto: "oi", chave: "valor", valor: 1 });
    assert.equal(r.status, 403, acao);
  }
  assert.equal(ligado.bx.length, 0);
});

test("Bitrix recusou o mover: QS NÃO muda, erro legível e gravado no cartão", async () => {
  bitrixRecusa = "crm.item.update";
  const r = await rotear("mover", SDR, { cartao_id: CARTAO, etapa_id: "C25:FU1" });
  assert.equal(r.body.ok, false);
  assert.match(r.body.erro, /O Bitrix recusou: Stage not allowed/);
  assert.equal(cartao().etapa_id, "C25:NOVO");
  assert.match(String(cartao().bitrix_erro), /Stage not allowed/);
  assert.equal(banco.kb_eventos.length, 0);
});

test("Bitrix 'aceitou' mas o negócio não andou (relê e confere): conta como falha", async () => {
  const original = negocio;
  ligado.desligar();
  ligado = ligarFetch({ banco, bitrix: (m, p) => (m === "crm.item.update" ? {} : m === "crm.deal.get" ? original : bitrix(m, p)) });
  const r = await rotear("mover", SDR, { cartao_id: CARTAO, etapa_id: "WON" });
  assert.equal(r.body.ok, false);
  assert.match(r.body.erro, /continua no funil 25/);
  assert.equal(cartao().etapa_id, "C25:NOVO");
});

test("comentar: vai pro Bitrix assinado e entra na linha do tempo com a ref do Bitrix", async () => {
  const r = await rotear("comentar", SDR, { cartao_id: CARTAO, texto: "Cliente pediu proposta" });
  assert.equal(r.body.ok, true);
  const add = ligado.bx.find((c) => c.metodo === "crm.timeline.comment.add")!;
  assert.equal((add.params as any).fields.ENTITY_ID, 100);
  assert.match((add.params as any).fields.COMMENT, /Cliente pediu proposta\n\n— Mariana \(QS\)/);
  assert.equal(banco.kb_eventos[0].bitrix_ref, "com:5555");
  assert.equal(banco.kb_eventos[0].texto, "Cliente pediu proposta");
  assert.equal((await rotear("comentar", SDR, { cartao_id: CARTAO, texto: "  " })).status, 400);
});

test("comentar com Bitrix fora: ok:false e nada na linha do tempo", async () => {
  bitrixRecusa = "crm.timeline.comment.add";
  const r = await rotear("comentar", SDR, { cartao_id: CARTAO, texto: "x" });
  assert.equal(r.body.ok, false);
  assert.equal(banco.kb_eventos.length, 0);
});

test("campo do QS: só no QS (nada no Bitrix) + evento", async () => {
  const r = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "obs_ops", valor: "levar adaptador" });
  assert.equal(r.body.ok, true);
  assert.equal(ligado.bx.length, 0);
  assert.deepEqual(cartao().campos_qs, { obs_ops: "levar adaptador" });
  assert.equal(banco.kb_eventos[0].tipo, "campo");
});

test("campo de sistema 'valor' vai pro OPPORTUNITY; campo não editável é recusado", async () => {
  const r = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "valor", valor: "1.500,50" });
  assert.equal(r.body.ok, true);
  const upd = ligado.bx.find((c) => c.metodo === "crm.deal.update")!;
  assert.deepEqual((upd.params as any).fields, { OPPORTUNITY: 1500.5 });
  assert.equal(cartao().valor, 1500.5);
  const f = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "fonte", valor: "x" });
  assert.equal(f.status, 403);
});

test("campo do Bitrix (UF): grava e relê o que o Bitrix guardou", async () => {
  const r = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "UF_CRM_X", valor: "Japão" });
  assert.equal(r.body.ok, true);
  assert.deepEqual(cartao().campos_bitrix, { UF_CRM_X: "Japão" });
});

test("responsável: precisa ter par no Bitrix (por e-mail)", async () => {
  const semPar = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "responsavel", valor: OPS.id });
  assert.equal(semPar.body.ok, false);
  assert.match(semPar.body.erro, /não tem usuário no Bitrix/);
  const comPar = await rotear("campo", SDR, { cartao_id: CARTAO, chave: "responsavel", valor: SDR.id });
  assert.equal(comPar.body.ok, true);
  assert.equal(cartao().responsavel_id, SDR.id);
  assert.equal(cartao().responsavel_bitrix_id, 26499);
  const ev = banco.kb_eventos.at(-1)!;
  assert.equal(ev.tipo, "responsavel");
  assert.equal((ev.dados as any).para_nome, "Mariana");
});

test("criar: contato + negócio no funil/coluna certos, cartão e evento 'criado'", async () => {
  const r = await rotear("criar", SDR, { funil_id: "bx-25", etapa_id: "C25:FU1", titulo: "Família Silva", valor: 9000, contato_nome: "Cliente Novo", telefone: "11 99999-8888", responsavel_id: SDR.id });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const add = ligado.bx.find((c) => c.metodo === "crm.deal.add")!;
  assert.equal((add.params as any).fields.CATEGORY_ID, 25);
  assert.equal((add.params as any).fields.STAGE_ID, "C25:FU1");
  assert.equal((add.params as any).fields.CONTACT_ID, 321);
  assert.equal((add.params as any).fields.ASSIGNED_BY_ID, 26499);
  const novo = banco.kb_cartoes.find((c) => c.bitrix_deal_id === 200)!;
  assert.equal(novo.etapa_id, "C25:FU1");
  assert.equal(novo.contato_nome, "Cliente Novo");
  assert.equal(novo.responsavel_id, SDR.id);
  assert.equal(banco.kb_eventos.at(-1)!.tipo, "criado");
});

test("criar: coluna de outro funil é recusada; funil sem acesso também", async () => {
  assert.equal((await rotear("criar", SDR, { funil_id: "bx-25", etapa_id: "WON", titulo: "x" })).status, 400);
  assert.equal((await rotear("criar", SDR, { funil_id: "bx-41", etapa_id: "C41:NEW", titulo: "x" })).status, 403);
  assert.ok(!metodos().includes("crm.deal.add"));
});

test("campos-bitrix e sincronizar: só admin", async () => {
  assert.equal((await rotear("campos-bitrix", SDR, {})).status, 403);
  assert.equal((await rotear("sincronizar", SDR, {})).status, 403);
  const r = await rotear("campos-bitrix", ADMIN, {});
  assert.equal(r.body.ok, true);
  assert.deepEqual(r.body.campos.map((c: { chave: string }) => c.chave), ["UF_CRM_X"]);
  assert.equal((await rotear("qualquer", ADMIN, {})).status, 400);
});

// ── handler HTTP ────────────────────────────────────────────────────────────
function resFake() {
  const r: any = { statusCode: 200, headers: {}, corpo: null };
  r.status = (s: number) => { r.statusCode = s; return r; };
  r.json = (b: unknown) => { r.corpo = b; return r; };
  r.setHeader = (k: string, v: string) => { r.headers[k] = v; };
  return r;
}

test("handler: POST sem login = 401; com login roteia", async () => {
  const sem = resFake();
  await handler({ method: "POST", url: "/api/kanban", headers: {}, body: { acao: "mover" } } as any, sem);
  assert.equal(sem.statusCode, 401);
  const com = resFake();
  await handler({ method: "POST", url: "/api/kanban", headers: { authorization: "Bearer tok-sdr" }, body: { acao: "comentar", cartao_id: CARTAO, texto: "oi" } } as any, com);
  assert.equal(com.statusCode, 200);
  assert.equal(com.corpo.ok, true);
});

test("handler: cron exige CRON_SECRET; status só admin", async () => {
  process.env.CRON_SECRET = "segredo-teste";
  const r1 = resFake();
  await handler({ method: "GET", url: "/api/kanban?acao=cron", query: { acao: "cron" }, headers: { authorization: "Bearer errado" } } as any, r1);
  assert.equal(r1.statusCode, 401);
  const r2 = resFake();
  await handler({ method: "GET", url: "/api/kanban?acao=status", query: { acao: "status" }, headers: { authorization: "Bearer tok-sdr" } } as any, r2);
  assert.equal(r2.statusCode, 403);
  const r3 = resFake();
  await handler({ method: "GET", url: "/api/kanban?acao=status", query: { acao: "status" }, headers: { authorization: "Bearer tok-admin" } } as any, r3);
  assert.equal(r3.statusCode, 200);
  assert.equal(r3.corpo.ok, true);
});
