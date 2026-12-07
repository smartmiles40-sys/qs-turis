// Kanban (0503, 07/12): setores, funis descontinuados e o Operacional mexendo na
// ESTRUTURA dos funis de expedição (api/_kanbanEstrutura.js). Bitrix e Supabase
// DE MENTIRA (tests/kanban/_fake.ts) — nada aqui fala com o Bitrix de verdade.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { ligarFetch, type Banco } from "./_fake.ts";
import { rotear } from "../../api/kanban.js";
import { sincronizarEstrutura } from "../../api/_kanbanSync.js";
import { planejarSortNovo, novoStatusId, separarStatus } from "../../api/_kanbanEstrutura.js";
import { veFunil, podeEstruturar, podeCriarFunil } from "../../api/_kanbanMapa.js";

type P = Record<string, any>;

const ADMIN = { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Bruno", role: "admin", setores: [], is_active: true };
const SDR = { id: "aaaaaaaa-0000-4000-8000-000000000002", name: "Mariana", role: "sdr", setores: ["comercial"], is_active: true };
const OPS = { id: "aaaaaaaa-0000-4000-8000-000000000003", name: "Ana", role: "operacional", setores: ["operacional"], is_active: true };

let banco: Banco;
let bx: ReturnType<typeof bitrixFalso>;
let ligado: ReturnType<typeof ligarFetch>;

/** Bitrix com categorias e colunas que MUDAM de verdade (pra conferir a releitura). */
function bitrixFalso() {
  let seqId = 1000;
  const st = (cat: number, sid: string, nome: string, sort: number, sem: string | null = null, sys = "N"): P => ({
    ID: String(seqId++), ENTITY_ID: cat ? `DEAL_STAGE_${cat}` : "DEAL_STAGE", STATUS_ID: cat ? `C${cat}:${sid}` : sid,
    NAME: nome, SORT: String(sort), COLOR: "#39a8ef", SEMANTICS: sem, SYSTEM: sys, CATEGORY_ID: String(cat),
  });
  const categorias: P[] = [
    { ID: "25", NAME: "Pré-Vendas" }, { ID: "29", NAME: "Expedições 2027" }, { ID: "41", NAME: "Operações" }, { ID: "45", NAME: "B2B" },
  ];
  const status: P[] = [
    st(25, "NEW", "Novo", 10, null, "Y"), st(25, "WON", "Reunião", 20, "S", "Y"), st(25, "LOSE", "Perdido", 30, "F", "Y"),
    st(29, "NEW", "Islândia / Fev", 10, null, "Y"), st(29, "UC_AAAAAA", "Japão / Abr", 20), st(29, "UC_BBBBBB", "Peru / Ago", 30),
    st(29, "WON", "Negócios Fechados", 40, "S", "Y"), st(29, "LOSE", "Negócios Fechados", 50, "F", "Y"), st(29, "APOLOGY", "Cancelado", 60, "F"),
    st(41, "NEW", "Nova Solicitação", 10, null, "Y"), st(41, "WON", "Ganho", 20, "S", "Y"), st(41, "LOSE", "Perdido", 30, "F", "Y"),
    st(45, "NEW", "Aberta", 10, null, "Y"), st(45, "WON", "Ganho", 20, "S", "Y"), st(45, "LOSE", "Perdido", 30, "F", "Y"),
  ];
  const deals: P[] = [];
  const chamadas: { metodo: string; p: P }[] = [];
  const recusa: Record<string, string> = {};
  const finge: Record<string, boolean> = {}; // responde ok sem fazer nada
  const lista = (ent: string) => status.filter((s) => s.ENTITY_ID === ent).sort((a, b) => Number(a.SORT) - Number(b.SORT));

  function chamar(metodo: string, p: P): unknown {
    chamadas.push({ metodo, p });
    if (recusa[metodo]) throw new Error(recusa[metodo]);
    switch (metodo) {
      case "crm.category.add": {
        const id = 51;
        categorias.push({ ID: String(id), NAME: p.fields.name });
        // as colunas padrão que o Bitrix cria num funil novo
        status.push(st(id, "NEW", "Novo", 10, null, "Y"), st(id, "PREPARATION", "Preparação", 20), st(id, "PREPAYMENT_INVOIC", "Fatura", 30),
          st(id, "EXECUTING", "Em andamento", 40), st(id, "FINAL_INVOICE", "Fatura final", 50),
          st(id, "WON", "Negócio fechado", 60, "S", "Y"), st(id, "LOSE", "Negócio perdido", 70, "F", "Y"), st(id, "APOLOGY", "Analisar falha", 80, "F"));
        return { category: { id, name: p.fields.name, entityTypeId: 2 } };
      }
      case "crm.category.get": {
        const c = categorias.find((x) => Number(x.ID) === Number(p.id));
        return { category: { id: Number(c!.ID), name: c!.NAME } };
      }
      case "crm.category.delete": {
        const i = categorias.findIndex((x) => Number(x.ID) === Number(p.id));
        categorias.splice(i, 1);
        for (let k = status.length - 1; k >= 0; k--) if (status[k].ENTITY_ID === `DEAL_STAGE_${p.id}`) status.splice(k, 1);
        return true;
      }
      case "crm.status.list": return lista(p.filter.ENTITY_ID).map((s) => ({ ...s }));
      case "crm.status.add": {
        if (finge[metodo]) return 999;
        const novo = { ID: String(seqId++), ENTITY_ID: p.fields.ENTITY_ID, STATUS_ID: p.fields.STATUS_ID, NAME: p.fields.NAME, SORT: String(p.fields.SORT), COLOR: p.fields.COLOR, SEMANTICS: null, SYSTEM: "N", CATEGORY_ID: p.fields.ENTITY_ID.replace(/\D/g, "") || "0" };
        status.push(novo);
        return Number(novo.ID);
      }
      case "crm.status.update": {
        if (finge[metodo]) return true;
        const s = status.find((x) => Number(x.ID) === Number(p.id))!;
        for (const [k, v] of Object.entries(p.fields)) s[k] = String(v);
        return true;
      }
      case "crm.status.delete": {
        if (finge[metodo]) return true;
        const i = status.findIndex((x) => Number(x.ID) === Number(p.id));
        status.splice(i, 1);
        return true;
      }
      case "crm.deal.list": return deals.filter((d) => d.STAGE_ID === p.filter.STAGE_ID).map((d) => ({ ID: d.ID }));
      case "crm.dealcategory.list": return categorias.map((c) => ({ ...c }));
      case "crm.dealcategory.default.get": return { ID: 0, NAME: "Comercial 1" };
      case "batch": {
        const result: P = {};
        for (const [nome, c] of Object.entries(p.cmd as Record<string, string>)) {
          const ent = /ENTITY_ID%5D=([^&]+)|ENTITY_ID\]=([^&]+)/.exec(String(c));
          const e = decodeURIComponent((ent?.[1] || ent?.[2]) ?? "");
          result[nome] = e === "SOURCE" ? [] : lista(e);
        }
        return { result, result_error: [], result_next: {} };
      }
      default: throw new Error(`método inesperado: ${metodo}`);
    }
  }
  return { chamar, status, categorias, deals, chamadas, recusa, finge, lista };
}

function etapasDoBitrix(cat: number) {
  return bx.lista(`DEAL_STAGE_${cat}`).map((s) => ({ id: s.STATUS_ID, funil_id: `bx-${cat}`, nome: s.NAME, cor: s.COLOR, ordem: Number(s.SORT), semantica: s.SEMANTICS === "S" ? "ganho" : s.SEMANTICS === "F" ? "perdido" : "aberta", ativo: true }));
}

beforeEach(() => {
  bx = bitrixFalso();
  banco = {
    qs_users: [ADMIN, SDR, OPS],
    qs_settings: [],
    kb_funis: [
      { id: "bx-25", bitrix_category_id: 25, nome: "Pré-Vendas", setores: ["comercial"], ordem: 1, ativo: true, descontinuado: false, grupo: null, estrutura_setores: [] },
      { id: "bx-41", bitrix_category_id: 41, nome: "Operações", setores: ["operacional"], ordem: 6, ativo: true, descontinuado: false, grupo: null, estrutura_setores: [] },
      { id: "bx-29", bitrix_category_id: 29, nome: "Expedições 2027", setores: ["operacional"], ordem: 8, ativo: true, descontinuado: false, grupo: "expedicoes", estrutura_setores: ["operacional"] },
      { id: "bx-21", bitrix_category_id: 21, nome: "Marketing", setores: ["marketing"], ordem: 11, ativo: true, descontinuado: false, grupo: null, estrutura_setores: [] },
      { id: "bx-45", bitrix_category_id: 45, nome: "B2B", setores: ["comercial"], ordem: 90, ativo: true, descontinuado: true, grupo: null, estrutura_setores: [] },
    ],
    kb_etapas: [...etapasDoBitrix(25), ...etapasDoBitrix(29), ...etapasDoBitrix(41), ...etapasDoBitrix(45)],
    kb_cartoes: [], kb_eventos: [], kb_sync_estado: [], kb_campos: [],
  };
  ligado = ligarFetch({ banco, bitrix: bx.chamar });
});
afterEach(() => ligado.desligar());

const etapa = (id: string) => banco.kb_etapas.find((e) => e.id === id);
const abertasQs = (funil: string) => banco.kb_etapas.filter((e) => e.funil_id === funil && e.ativo && e.semantica === "aberta").sort((a, b) => Number(a.ordem) - Number(b.ordem)).map((e) => e.nome);
const escritasBx = () => bx.chamadas.filter((c) => /\.(add|update|delete)$/.test(c.metodo));

// ── permissões (regras puras, iguais às funções do banco) ───────────────────
test("permissões: operacional estrutura o 29 e não o 25; SDR não cria funil; descontinuado some pra quem não é admin", () => {
  const f = (id: string) => banco.kb_funis.find((x) => x.id === id)!;
  assert.equal(podeEstruturar(OPS, f("bx-29")), true);
  assert.equal(podeEstruturar(OPS, f("bx-25")), false);
  assert.equal(podeEstruturar(SDR, f("bx-29")), false);
  assert.equal(podeEstruturar(ADMIN, f("bx-25")), true);
  assert.equal(podeEstruturar(ADMIN, f("bx-45")), false, "descontinuado: ninguém mexe");
  const exp = banco.kb_funis.filter((x) => x.grupo === "expedicoes");
  assert.equal(podeCriarFunil(OPS, exp), true);
  assert.equal(podeCriarFunil(SDR, exp), false);
  assert.equal(podeCriarFunil(ADMIN, []), true);
  assert.equal(veFunil(SDR, f("bx-45")), false);
  assert.equal(veFunil(ADMIN, f("bx-45")), true);
  assert.equal(veFunil(SDR, f("bx-25")), true);
});

test("pela API: operacional cria coluna no 29 mas não no 25; SDR não cria funil (nada vai pro Bitrix)", async () => {
  assert.equal((await rotear("criar-etapa", OPS, { funil_id: "bx-25", nome: "X" })).status, 403);
  assert.equal((await rotear("criar-funil", SDR, { nome: "Expedições 2029", grupo: "expedicoes" })).status, 403);
  assert.equal((await rotear("editar-etapa", SDR, { etapa_id: "C29:NEW", nome: "x" })).status, 403);
  assert.equal((await rotear("apagar-etapa", SDR, { etapa_id: "C29:UC_AAAAAA" })).status, 403);
  assert.equal(escritasBx().length, 0);
  const r = await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "Itália / Set" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
});

// ── criar-funil ─────────────────────────────────────────────────────────────
test("criar-funil: categoria no Bitrix, colunas renomeadas/criadas, ganho/perdido mantidos, kb_funis herda setores", async () => {
  const colunas = ["Islândia / Fev", "Japão / Abr", "Peru / Ago", "Egito / Set", "Itália / Set", "Tailândia / Nov"];
  const r = await rotear("criar-funil", OPS, { nome: "Expedições 2029", grupo: "expedicoes", colunas });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  assert.equal(r.body.funil_id, "bx-51");
  const add = bx.chamadas.find((c) => c.metodo === "crm.category.add")!;
  assert.deepEqual(add.p, { entityTypeId: 2, fields: { name: "Expedições 2029", sort: 500 } });

  // No Bitrix: as abertas são exatamente as pedidas, na ordem; 1 ganho + 1 perdido.
  const { abertas, finais } = separarStatus(bx.lista("DEAL_STAGE_51"));
  assert.deepEqual(abertas.map((s) => s.NAME), colunas);
  assert.deepEqual(finais.map((s) => [s.NAME, s.SEMANTICS]), [["Negócio ganho", "S"], ["Negócio perdido", "F"]]);
  assert.ok(Number(abertas.at(-1)!.SORT) < Number(finais[0].SORT), "colunas novas antes de ganho/perdido");
  assert.ok(!bx.chamadas.some((c) => c.metodo === "crm.status.add" && c.p.fields.SEMANTICS), "nunca manda semântica");

  // No QS: setores/estrutura copiados do grupo, ordem logo depois do 2027, colunas gravadas.
  const f = banco.kb_funis.find((x) => x.id === "bx-51")!;
  assert.deepEqual(f.setores, ["operacional"]);
  assert.deepEqual(f.estrutura_setores, ["operacional"]);
  assert.equal(f.grupo, "expedicoes");
  assert.equal(f.ordem, 9);
  assert.equal(f.descontinuado, false);
  assert.equal(banco.kb_funis.find((x) => x.id === "bx-21")!.ordem, 12, "quem vinha depois andou uma casa");
  assert.deepEqual(abertasQs("bx-51"), colunas);
});

test("criar-funil sem colunas: fica 'Expedições' + ganho/perdido", async () => {
  const r = await rotear("criar-funil", ADMIN, { nome: "Expedições 2030", grupo: "expedicoes" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const { abertas, finais } = separarStatus(bx.lista("DEAL_STAGE_51"));
  assert.deepEqual(abertas.map((s) => s.NAME), ["Expedições"]);
  assert.equal(finais.length, 2);
});

test("criar-funil: Bitrix sem permissão (escopo do webhook) → erro legível e nada no QS", async () => {
  bx.recusa["crm.category.add"] = "insufficient_scope";
  const antes = JSON.stringify(banco.kb_funis);
  const r = await rotear("criar-funil", OPS, { nome: "Expedições 2029", grupo: "expedicoes" });
  assert.equal(r.status, 422);
  assert.match(r.body.erro, /não tem permissão pra mexer em funis/);
  assert.equal(JSON.stringify(banco.kb_funis), antes);
});

test("criar-funil: falhou no meio → desfaz o funil no Bitrix e o QS fica intacto", async () => {
  bx.recusa["crm.status.add"] = "STATUS_ID inválido";
  const r = await rotear("criar-funil", OPS, { nome: "Expedições 2029", grupo: "expedicoes", colunas: Array.from({ length: 8 }, (_, i) => `Coluna ${i + 1}`) });
  assert.equal(r.status, 422);
  assert.match(r.body.erro, /STATUS_ID inválido/);
  assert.ok(bx.chamadas.some((c) => c.metodo === "crm.category.delete"));
  assert.ok(!bx.categorias.some((c) => c.ID === "51"));
  assert.ok(!banco.kb_funis.some((x) => x.id === "bx-51"));
  assert.ok(!banco.kb_etapas.some((x) => x.funil_id === "bx-51"));
});

// ── criar-etapa ─────────────────────────────────────────────────────────────
test("criar-etapa: SORT entre as vizinhas (sem renumerar) e grava no QS", async () => {
  const r = await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "Islândia / Fev - G2", cor: "#ff8b8b", depois_de: "C29:NEW" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const add = bx.chamadas.find((c) => c.metodo === "crm.status.add")!;
  assert.equal(add.p.fields.ENTITY_ID, "DEAL_STAGE_29");
  assert.equal(add.p.fields.SORT, 15, "entre 10 e 20");
  assert.match(add.p.fields.STATUS_ID, /^C29:UC_[A-Z0-9]{6}$/);
  assert.ok(add.p.fields.STATUS_ID.length <= 20);
  assert.equal(add.p.fields.COLOR, "#ff8b8b");
  assert.ok(!bx.chamadas.some((c) => c.metodo === "crm.status.update"), "tinha espaço: ninguém renumera");
  assert.equal(r.body.etapa_id, add.p.fields.STATUS_ID);
  assert.deepEqual(abertasQs("bx-29"), ["Islândia / Fev", "Islândia / Fev - G2", "Japão / Abr", "Peru / Ago"]);
});

test("criar-etapa sem depois_de: entra no fim das abertas, antes de ganho/perdido", async () => {
  const r = await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "Tailândia / Nov" });
  assert.equal(r.body.ok, true);
  assert.equal(bx.chamadas.find((c) => c.metodo === "crm.status.add")!.p.fields.SORT, 35);
  assert.equal(abertasQs("bx-29").at(-1), "Tailândia / Nov");
});

test("planejarSortNovo: sem espaço entre vizinhas, renumera tudo de 10 em 10", () => {
  const s = (ID: string, SORT: number, SEMANTICS: string | null = null) => ({ ID, SORT: String(SORT), SEMANTICS });
  const { abertas, finais } = separarStatus([s("1", 10), s("2", 11), s("3", 12, "S"), s("4", 13, "F")]);
  const p = planejarSortNovo(abertas, finais, 1);
  assert.equal(p.sort, 20);
  assert.deepEqual(p.renumerar, [{ ID: "2", SORT: 30 }, { ID: "3", SORT: 40 }, { ID: "4", SORT: 50 }]);
  assert.deepEqual(planejarSortNovo(abertas, finais, 2).sort, 30);
  const sem = separarStatus([s("9", 10, "S")]);
  assert.equal(planejarSortNovo(sem.abertas, sem.finais, 0).sort, 5);
  assert.equal(novoStatusId(0, new Set()).startsWith("UC_"), true);
});

test("criar-etapa: Bitrix recusou → QS intacto; Bitrix 'aceitou' sem criar → erro", async () => {
  const antes = JSON.stringify(banco.kb_etapas);
  bx.recusa["crm.status.add"] = "Nome repetido";
  const r = await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "X" });
  assert.equal(r.status, 422);
  assert.match(r.body.erro, /O Bitrix recusou: Nome repetido/);
  assert.equal(JSON.stringify(banco.kb_etapas), antes);
  delete bx.recusa["crm.status.add"];
  bx.finge["crm.status.add"] = true;
  const r2 = await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "X" });
  assert.equal(r2.body.ok, false);
  assert.match(r2.body.erro, /não apareceu/);
  assert.equal(JSON.stringify(banco.kb_etapas), antes);
});

test("criar-etapa: depois_de tem que ser coluna aberta do funil; descontinuado é recusado", async () => {
  assert.equal((await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "X", depois_de: "C29:WON" })).status, 400);
  assert.equal((await rotear("criar-etapa", ADMIN, { funil_id: "bx-45", nome: "X" })).status, 400);
  assert.equal((await rotear("criar-etapa", OPS, { funil_id: "bx-29", nome: "X", cor: "vermelho" })).status, 400);
  assert.equal(escritasBx().length, 0);
});

// ── editar-etapa ────────────────────────────────────────────────────────────
test("editar-etapa: renomeia + recolore e confere relendo", async () => {
  const r = await rotear("editar-etapa", OPS, { etapa_id: "C29:UC_AAAAAA", nome: "Japão e China / Abr", cor: "#ffa900" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  const upd = bx.chamadas.find((c) => c.metodo === "crm.status.update")!;
  assert.deepEqual(upd.p.fields, { NAME: "Japão e China / Abr", COLOR: "#ffa900" });
  assert.equal(etapa("C29:UC_AAAAAA")!.nome, "Japão e China / Abr");
  assert.equal(etapa("C29:UC_AAAAAA")!.cor, "#ffa900");
});

test("editar-etapa: mover ← troca com a vizinha; → na última aberta não passa pra depois de ganho", async () => {
  const r = await rotear("editar-etapa", OPS, { etapa_id: "C29:UC_BBBBBB", ordem: "esquerda" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  assert.deepEqual(abertasQs("bx-29"), ["Islândia / Fev", "Peru / Ago", "Japão / Abr"]);
  const ultima = await rotear("editar-etapa", OPS, { etapa_id: "C29:UC_AAAAAA", ordem: "direita" });
  assert.equal(ultima.status, 400);
  assert.match(ultima.body.erro, /última coluna antes de ganho/);
  const ganho = await rotear("editar-etapa", OPS, { etapa_id: "C29:WON", ordem: "esquerda" });
  assert.equal(ganho.status, 400);
  // renomear ganho pode; semântica nunca vai no update
  const nomeGanho = await rotear("editar-etapa", OPS, { etapa_id: "C29:WON", nome: "Embarcou" });
  assert.equal(nomeGanho.body.ok, true);
  assert.ok(!bx.chamadas.some((c) => c.metodo === "crm.status.update" && "SEMANTICS" in c.p.fields));
  assert.equal(etapa("C29:WON")!.semantica, "ganho");
});

test("editar-etapa: Bitrix responde ok mas não muda → erro e QS igual ao Bitrix", async () => {
  bx.finge["crm.status.update"] = true;
  const r = await rotear("editar-etapa", OPS, { etapa_id: "C29:UC_AAAAAA", nome: "Novo nome" });
  assert.equal(r.status, 422);
  assert.match(r.body.erro, /nome não mudou/);
  assert.equal(etapa("C29:UC_AAAAAA")!.nome, "Japão / Abr");
});

// ── apagar-etapa ────────────────────────────────────────────────────────────
test("apagar-etapa: bloqueia com cartão no QS (mesmo fechado), com negócio no Bitrix, e ganho/perdido", async () => {
  banco.kb_cartoes.push({ id: "c1", bitrix_deal_id: 1, funil_id: "bx-29", etapa_id: "C29:UC_AAAAAA", fechado: true });
  const comCartao = await rotear("apagar-etapa", OPS, { etapa_id: "C29:UC_AAAAAA" });
  assert.equal(comCartao.status, 409);
  assert.match(comCartao.body.erro, /Ainda tem negócio/);
  bx.deals.push({ ID: "77", STAGE_ID: "C29:UC_BBBBBB" });
  const noBitrix = await rotear("apagar-etapa", OPS, { etapa_id: "C29:UC_BBBBBB" });
  assert.equal(noBitrix.status, 409);
  assert.match(noBitrix.body.erro, /O Bitrix ainda tem negócio/);
  assert.equal((await rotear("apagar-etapa", OPS, { etapa_id: "C29:WON" })).status, 400);
  assert.equal((await rotear("apagar-etapa", OPS, { etapa_id: "C29:LOSE" })).status, 400);
  assert.equal((await rotear("apagar-etapa", OPS, { etapa_id: "C29:NEW" })).status, 400, "coluna fixa do Bitrix");
  assert.ok(!bx.chamadas.some((c) => c.metodo === "crm.status.delete"));
});

test("apagar-etapa vazia: some do Bitrix e fica inativa no QS", async () => {
  const r = await rotear("apagar-etapa", OPS, { etapa_id: "C29:UC_BBBBBB" });
  assert.equal(r.body.ok, true, JSON.stringify(r.body));
  assert.ok(!bx.lista("DEAL_STAGE_29").some((s) => s.STATUS_ID === "C29:UC_BBBBBB"));
  assert.equal(etapa("C29:UC_BBBBBB")!.ativo, false);
});

test("apagar-etapa: Bitrix recusou → QS intacto", async () => {
  bx.recusa["crm.status.delete"] = "Stage is used";
  const r = await rotear("apagar-etapa", OPS, { etapa_id: "C29:UC_BBBBBB" });
  assert.equal(r.status, 422);
  assert.equal(etapa("C29:UC_BBBBBB")!.ativo, true);
});

// ── o sync não desfaz o que é do QS ─────────────────────────────────────────
test("sync da estrutura NÃO mexe em descontinuado, setores, grupo, estrutura_setores nem ordem", async () => {
  const antes = banco.kb_funis.map((f) => ({ ...f }));
  const r = await sincronizarEstrutura({ forcar: true });
  assert.ok(r.funis >= 4);
  for (const a of antes) {
    const d = banco.kb_funis.find((f) => f.id === a.id)!;
    if (a.id === "bx-21") continue; // não existe no Bitrix falso → fica inativo (regra antiga)
    assert.equal(d.descontinuado, a.descontinuado, a.id);
    assert.deepEqual(d.setores, a.setores, a.id);
    assert.equal(d.grupo, a.grupo, a.id);
    assert.deepEqual(d.estrutura_setores, a.estrutura_setores, a.id);
    assert.equal(d.ordem, a.ordem, a.id);
    assert.equal(d.ativo, true, a.id);
  }
  assert.equal(banco.kb_funis.find((f) => f.id === "bx-45")!.descontinuado, true);
});

test("descontinuado: ninguém cria negócio lá (nem admin); SDR não move pra lá", async () => {
  const r = await rotear("criar", ADMIN, { funil_id: "bx-45", etapa_id: "C45:NEW", titulo: "x" });
  assert.equal(r.status, 400);
  assert.match(r.body.erro, /descontinuado/);
  banco.kb_cartoes.push({ id: "cccccccc-0000-4000-8000-000000000009", bitrix_deal_id: 9, funil_id: "bx-25", etapa_id: "C25:NEW", titulo: "x", campos_qs: {}, campos_bitrix: {}, fechado: false });
  const m = await rotear("mover", SDR, { cartao_id: "cccccccc-0000-4000-8000-000000000009", etapa_id: "C45:NEW" });
  assert.equal(m.status, 403);
  const a = await rotear("mover", ADMIN, { cartao_id: "cccccccc-0000-4000-8000-000000000009", etapa_id: "C45:NEW" });
  assert.equal(a.status, 400);
  assert.equal(escritasBx().length, 0);
});

test("papel marketing conta SÓ como setor marketing (igual ao kb_meus_setores do banco)", () => {
  const MKT = { id: "m", name: "Gi", role: "marketing", setores: ["comercial", "marketing"], is_active: true };
  const f = (setores: string[], estrutura: string[] = []) => ({ setores, estrutura_setores: estrutura, ativo: true, descontinuado: false });
  assert.equal(veFunil(MKT, f(["comercial"])), false, "não vê Pré-Vendas mesmo com 'comercial' na lista");
  assert.equal(veFunil(MKT, f(["marketing"])), true);
  assert.equal(veFunil(MKT, f(["comercial", "marketing"])), true, "Vendas Realizadas (todos) continua visível");
  assert.equal(podeEstruturar(MKT, f(["comercial"], ["comercial"])), false);
  assert.equal(podeCriarFunil(MKT, [f(["comercial"], ["comercial"])]), false);
  const GESTOR = { ...MKT, role: "gestor" };
  assert.equal(veFunil(GESTOR, f(["comercial"])), true, "outros papéis seguem os setores normais");
});
