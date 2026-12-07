// Kanban igual ao Bitrix (07/12): as traduções Bitrix → QS (api/_kanbanMapa.js).
// Sem rede: só funções puras.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  semanticaDe, etapaDoStatus, funilIdDe, entidadeDasEtapas, cartaoDoNegocio, eventosDoHistorico, eventoDoComentario,
  textoBitrix, paginasEmOrdem, comandosEncadeados, qs, veFunil, camposBitrixParaTela, fonteLegivel, camposUfDe,
} from "../../api/_kanbanMapa.js";
import { valorParaBitrix, erroLegivel } from "../../api/_kanbanAcoes.js";

test("semântica: S = ganho, F = perdido, resto = aberta", () => {
  assert.equal(semanticaDe("S"), "ganho");
  assert.equal(semanticaDe("success"), "ganho");
  assert.equal(semanticaDe("F"), "perdido");
  assert.equal(semanticaDe(null), "aberta");
  assert.equal(semanticaDe("P"), "aberta");
  assert.equal(semanticaDe("process"), "aberta");
});

test("funil e entidade das colunas: 0 é o funil geral", () => {
  assert.equal(funilIdDe(0), "bx-0");
  assert.equal(funilIdDe("25"), "bx-25");
  assert.equal(entidadeDasEtapas(0), "DEAL_STAGE");
  assert.equal(entidadeDasEtapas(25), "DEAL_STAGE_25");
});

test("coluna do crm.status.list vira kb_etapas (cor, ordem, semântica)", () => {
  const e = etapaDoStatus({ STATUS_ID: "C25:WON", NAME: "Reunião Agendada", SORT: "210", COLOR: "#7bd500", SEMANTICS: "S", CATEGORY_ID: "25" }, 25);
  assert.deepEqual(e, { id: "C25:WON", funil_id: "bx-25", nome: "Reunião Agendada", cor: "#7bd500", ordem: 210, semantica: "ganho", ativo: true });
  const p = etapaDoStatus({ STATUS_ID: "NEW", NAME: "Leads", SORT: "10", COLOR: "#", SEMANTICS: null, EXTRA: { SEMANTICS: "process" } }, 0);
  assert.equal(p.funil_id, "bx-0");
  assert.equal(p.cor, null);
  assert.equal(p.semantica, "aberta");
});

const NEGOCIO = {
  ID: "59181", TITLE: "Negociação #59181", STAGE_ID: "C25:PREPAYMENT_INVOIC", CATEGORY_ID: "25", CURRENCY_ID: "BRL",
  OPPORTUNITY: "12500.50", ASSIGNED_BY_ID: "26499", CONTACT_ID: "42071", CLOSED: "N", SOURCE_ID: "UC_D2NXIQ",
  SOURCE_DESCRIPTION: "LP Islândia", DATE_CREATE: "2026-12-07T20:55:29+03:00", DATE_MODIFY: "2026-12-07T20:55:30+03:00",
  MOVED_TIME: "2026-12-07T20:55:29+03:00", UF_CRM_1743296167520: "69", UF_CRM_VAZIO: null, UF_CRM_LISTA: [], UF_CRM_STR: "",
  UF_CRM_FALSO: false, COMMENTS: "x",
};

test("negócio do Bitrix vira kb_cartoes (datas em UTC, contato, fonte, responsável, lead)", () => {
  const c = cartaoDoNegocio(NEGOCIO, {
    contatos: new Map([["42071", { ID: "42071", NAME: "Stella", LAST_NAME: "Catunda", PHONE: [{ VALUE: "+5511970981307" }], EMAIL: [{ VALUE: "s@x.com" }] }]]),
    fontes: new Map([["UC_D2NXIQ", "Tráfego pago"]]),
    usuarios: new Map([["26499", "u-hugo"]]),
    leads: new Map([["59181", "lead-1"]]),
    agora: "2026-12-07T18:00:00.000Z",
  });
  assert.equal(c.bitrix_deal_id, 59181);
  assert.equal(c.funil_id, "bx-25");
  assert.equal(c.etapa_id, "C25:PREPAYMENT_INVOIC");
  assert.equal(c.valor, 12500.5);
  assert.equal(c.responsavel_bitrix_id, 26499);
  assert.equal(c.responsavel_id, "u-hugo");
  assert.equal(c.contato_nome, "Stella Catunda");
  assert.equal(c.telefone, "+5511970981307");
  assert.equal(c.email, "s@x.com");
  assert.equal(c.fonte, "Tráfego pago — LP Islândia");
  assert.equal(c.lead_id, "lead-1");
  assert.equal(c.fechado, false);
  assert.equal(c.criado_em_bitrix, "2026-12-07T17:55:29.000Z");
  assert.equal(c.etapa_desde, "2026-12-07T17:55:29.000Z");
  assert.deepEqual(c.campos_bitrix, { UF_CRM_1743296167520: "69", UF_CRM_FALSO: false });
  assert.ok(!("campos_qs" in c), "o cron nunca apaga os campos do QS");
  assert.ok(!("bitrix_erro" in c));
});

test("negócio sem contato/responsável conhecido e fechado", () => {
  const c = cartaoDoNegocio({ ...NEGOCIO, CONTACT_ID: null, ASSIGNED_BY_ID: "999", CLOSED: "Y", MOVED_TIME: null, SOURCE_ID: null, SOURCE_DESCRIPTION: null }, {});
  assert.equal(c.contato_bitrix_id, null);
  assert.equal(c.contato_nome, null);
  assert.equal(c.responsavel_id, null);
  assert.equal(c.fechado, true);
  assert.equal(c.fonte, null);
  assert.equal(c.etapa_desde, c.criado_em_bitrix, "sem MOVED_TIME usa a criação");
});

test("fonte legível e UF vazios", () => {
  assert.equal(fonteLegivel("CALL", null, new Map([["CALL", "Chamada"]])), "Chamada");
  assert.equal(fonteLegivel("X", "X", new Map()), "X");
  assert.equal(fonteLegivel(null, "só descrição", new Map()), "só descrição");
  assert.deepEqual(camposUfDe({ UF_CRM_A: 0, UF_CRM_B: "0", TITLE: "t" }), { UF_CRM_A: 0, UF_CRM_B: "0" });
});

test("histórico: TYPE 1 = criado; 'de' vem da linha anterior do MESMO negócio; TYPE 3 = troca de funil", () => {
  const ev = eventosDoHistorico([
    { ID: 3, TYPE_ID: 2, OWNER_ID: 10, CREATED_TIME: "2026-12-03T20:54:30+03:00", CATEGORY_ID: 25, STAGE_ID: "C25:UC_271QUB" },
    { ID: 1, TYPE_ID: 1, OWNER_ID: 10, CREATED_TIME: "2026-12-03T19:20:26+03:00", CATEGORY_ID: 25, STAGE_ID: "C25:PREPAYMENT_INVOIC" },
    { ID: 2, TYPE_ID: 2, OWNER_ID: 20, CREATED_TIME: "2026-12-03T19:30:00+03:00", CATEGORY_ID: 0, STAGE_ID: "NEW" },
    { ID: 4, TYPE_ID: 3, OWNER_ID: 10, CREATED_TIME: "2026-12-04T10:00:00+03:00", CATEGORY_ID: 0, STAGE_ID: "EXECUTING" },
  ]);
  assert.deepEqual(ev.map((e) => e.bitrix_ref), ["hist:1", "hist:2", "hist:3", "hist:4"]);
  assert.equal(ev[0].tipo, "criado");
  assert.equal(ev[0].dados.de, null);
  assert.equal(ev[1].dados.de, null, "1ª linha do negócio 20 no lote: de desconhecido (o SQL completa)");
  assert.equal(ev[2].dados.de, "C25:PREPAYMENT_INVOIC");
  assert.equal(ev[3].dados.de, "C25:UC_271QUB");
  assert.equal(ev[3].dados.trocou_funil, true);
  assert.equal(ev[3].dados.funil, "bx-0");
  assert.equal(ev[2]._deal, 10);
  assert.equal(ev[2].origem, "bitrix");
  assert.equal(ev[2].quando, "2026-12-03T17:54:30.000Z");
});

test("comentário: emoji do Bitrix volta a ser emoji; autor desconhecido vira 'Usuário Bitrix #id'", () => {
  const e = eventoDoComentario({ ID: "968939", ENTITY_ID: 58719, CREATED: "2026-12-03T20:54:30+03:00", COMMENT: ":f09f939d: QS Turis: Ligação — às 10:30:00", AUTHOR_ID: "23" }, null);
  assert.equal(e.texto, "📝 QS Turis: Ligação — às 10:30:00");
  assert.equal(e.quem_nome, "Usuário Bitrix #23");
  assert.equal(e.bitrix_ref, "com:968939");
  assert.equal(e._deal, 58719);
  assert.equal(eventoDoComentario({ ID: 1, ENTITY_ID: 1, COMMENT: "x", AUTHOR_ID: "23" }, "Bruno").quem_nome, "Bruno");
});

test("textoBitrix não estraga texto comum", () => {
  assert.equal(textoBitrix(":cafe: e :e29c85: ok"), ":cafe: e ✅ ok");
  assert.equal(textoBitrix(":f09f9384: D_19485"), "📄 D_19485");
  assert.equal(textoBitrix(":f0ffffff:"), ":f0ffffff:", "bytes inválidos ficam como estão");
  assert.equal(textoBitrix(null), "");
});

test("comandos encadeados: o 1º parte do cursor, os outros do último ID do anterior", () => {
  const cmd = comandosEncadeados("crm.deal.list", "select[]=ID", 500, 3);
  assert.equal(cmd.c0, "crm.deal.list?select[]=ID&filter[>ID]=500&order[ID]=ASC&start=-1");
  assert.ok(cmd.c1.includes("filter[>ID]=$result[c0][49][ID]"));
  const h = comandosEncadeados("crm.stagehistory.list", "entityTypeId=2", 0, 2, { lista: "items" });
  assert.ok(h.c1.includes("$result[c0][items][49][ID]"));
});

const pagina = (de: number, n: number) => Array.from({ length: n }, (_, i) => ({ ID: String(de + i) }));

test("páginas: para na 1ª incompleta e ignora o recomeço do Bitrix (referência vazia)", () => {
  const r = paginasEmOrdem({ c0: pagina(1, 50), c1: pagina(51, 7), c2: pagina(1, 50) }, 3);
  assert.equal(r.itens.length, 57);
  assert.equal(r.ultimoId, 57);
  assert.equal(r.fim, true);
});

test("páginas: tudo cheio = não acabou; página que volta pra trás = não acabou", () => {
  const cheio = paginasEmOrdem({ c0: pagina(1, 50), c1: pagina(51, 50) }, 2);
  assert.equal(cheio.itens.length, 100);
  assert.equal(cheio.fim, false);
  const volta = paginasEmOrdem({ c0: pagina(100, 50), c1: pagina(1, 50) }, 2, { aPartirDoId: 99 });
  assert.equal(volta.itens.length, 50);
  assert.equal(volta.fim, false);
});

test("páginas: 1º comando com erro estoura (não pode virar 'fim' e pular a importação)", () => {
  assert.throws(() => paginasEmOrdem({}, 3));
  const meio = paginasEmOrdem({ c0: pagina(1, 50) }, 3);
  assert.equal(meio.fim, false);
  assert.equal(meio.ultimoId, 50);
  const hist = paginasEmOrdem({ c0: { items: pagina(1, 3) } }, 2, { lista: "items" });
  assert.equal(hist.itens.length, 3);
  assert.equal(hist.fim, true);
});

test("querystring do batch codifica a chave (>= não quebra) e listas", () => {
  assert.equal(qs({ filter: { ">=DATE_MODIFY": "2026-12-07T10:00:00.000Z" } }), "filter[%3E%3DDATE_MODIFY]=2026-12-07T10%3A00%3A00.000Z");
  assert.equal(qs({ filter: { ID: [1, 2] }, select: ["*", "UF_*"] }), "filter[ID][]=1&filter[ID][]=2&select[]=*&select[]=UF_*");
});

test("quem vê o funil: admin tudo; resto pelo setor; inativo nada", () => {
  const funil = { setores: ["comercial"] };
  assert.equal(veFunil({ role: "admin", is_active: true, setores: [] }, funil), true);
  assert.equal(veFunil({ role: "sdr", is_active: true, setores: ["comercial"] }, funil), true);
  assert.equal(veFunil({ role: "sdr", is_active: true, setores: ["operacional"] }, funil), false);
  assert.equal(veFunil({ role: "sdr", is_active: true, setores: ["comercial"] }, { setores: [] }), false);
  assert.equal(veFunil({ role: "admin", is_active: false, setores: [] }, funil), false);
  assert.equal(veFunil(null, funil), false);
});

test("campos do Bitrix pra tela de configuração", () => {
  const lista = camposBitrixParaTela({
    TITLE: { type: "string", title: "Nome" },
    UF_CRM_B: { type: "enumeration", isMultiple: true, formLabel: "Destinos", items: [{ ID: "1", VALUE: "Japão" }] },
    UF_CRM_A: { type: "date", formLabel: "Primeiro contato" },
    UF_CRM_C: { type: "rest_1_ankca_chatappdialoguserfield", listLabel: "Chat" },
  });
  assert.deepEqual(lista.map((c: { chave: string }) => c.chave), ["UF_CRM_C", "UF_CRM_B", "UF_CRM_A"]);
  const b = lista.find((c: { chave: string }) => c.chave === "UF_CRM_B");
  assert.equal(b.tipo, "multipla");
  assert.deepEqual(b.opcoes, [{ id: "1", rotulo: "Japão" }]);
  assert.equal(lista.find((c: { chave: string }) => c.chave === "UF_CRM_A").tipo, "data");
  assert.equal(lista.find((c: { chave: string }) => c.chave === "UF_CRM_C").tipo, "texto");
});

test("valor da tela → valor do Bitrix por tipo; erro legível", () => {
  assert.equal(valorParaBitrix("sim_nao", true), "Y");
  assert.equal(valorParaBitrix("sim_nao", false), "N");
  assert.equal(valorParaBitrix("dinheiro", "1500,5"), 1500.5);
  assert.equal(valorParaBitrix("dinheiro", "R$ 1.500,50"), 1500.5);
  assert.equal(valorParaBitrix("dinheiro", "12500.50"), 12500.5);
  assert.equal(valorParaBitrix("dinheiro", 99.999), 100);
  assert.deepEqual(valorParaBitrix("multipla", "3"), ["3"]);
  assert.equal(valorParaBitrix("texto", null), "");
  assert.match(erroLegivel(new Error("Not found")), /não foi encontrado/);
  assert.match(erroLegivel(new Error("STAGE_ID inválido")), /^O Bitrix recusou: STAGE_ID/);
});
