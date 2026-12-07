// Kanban igual ao Bitrix — contas e formatações puras (src/kanban/logica.ts, 07/12/2026).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/kanban/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agruparCampos, agruparPorDia, camposDoFunil, chaveDoDia, chaveDoRotulo, corDoTextoSobre, diasNaColuna, filtroDeBusca,
  formatarCampo, formatarData, formatarDataHora, formatarDinheiro, numeroDoDinheiro, ordenarCampos, quandoFoiCriado,
  rotuloDoDia, separarEtapas, simNao, tempoCurto, tituloDoCartao, valorDoCampo, valorParaEnviar, valorParaInput,
} from "../../src/kanban/logica.ts";
import type { ItemLinhaDoTempo, KbCampo, KbCartao, KbEtapa } from "../../src/kanban/tipos.ts";

const sp = (s: string) => s.replace(/ /g, " "); // o Intl usa espaço sem quebra no "R$ 1,00"

function campo(p: Partial<KbCampo>): KbCampo {
  return {
    id: p.chave ?? "x", funil_id: null, chave: "x", rotulo: "X", tipo: "texto", opcoes: [], grupo: "Geral", ordem: 0,
    no_cartao: false, na_ficha: true, obrigatorio: false, editavel: true, origem: "qs", ativo: true, criado_em: "", ...p,
  };
}
function cartao(p: Partial<KbCartao> = {}): KbCartao {
  return {
    id: "c1", bitrix_deal_id: 123, funil_id: "bx-25", etapa_id: "C25:NEW", titulo: "", valor: 1500, moeda: "BRL",
    responsavel_bitrix_id: null, responsavel_id: "u1", responsavel_nome: null, contato_bitrix_id: null, contato_nome: "Ana", telefone: "11999", email: null,
    fonte: "Instagram", lead_id: null, fechado: false, criado_em_bitrix: "2026-12-05T13:00:00Z", etapa_desde: "2026-12-01T12:00:00Z",
    modificado_em_bitrix: null, campos_bitrix: { UF_CRM_1: "101" }, campos_qs: { qs_obs: "oi" }, bitrix_erro: null,
    sincronizado_em: "", criado_em: "2026-12-05T13:00:00Z", ...p,
  };
}
const item = (quando: string, tipo = "nota"): ItemLinhaDoTempo => ({ quando, tipo, titulo: tipo, texto: null, quem: null, origem: "qs", dados: null });

// ── dinheiro ─────────────────────────────────────────────────────────────────
test("dinheiro: formata em R$ e lê o '1500|BRL' do Bitrix", () => {
  assert.equal(sp(formatarDinheiro(1234.5)), "R$ 1.234,50");
  assert.equal(sp(formatarDinheiro(null)), "R$ 0,00");
  assert.equal(sp(formatarDinheiro(10, "")), "R$ 10,00");
  assert.equal(numeroDoDinheiro("1500|BRL"), 1500);
  assert.equal(numeroDoDinheiro("1.500,50"), 1500.5);
  assert.equal(numeroDoDinheiro("1500.50"), 1500.5);
  assert.equal(numeroDoDinheiro(""), null);
  assert.equal(numeroDoDinheiro("abc"), null);
});

// ── datas ────────────────────────────────────────────────────────────────────
test("datas no horário de Brasília (não do computador)", () => {
  // 02:00 UTC do dia 6 ainda é dia 5 em Brasília (UTC-3)
  assert.equal(chaveDoDia("2026-12-06T02:00:00Z"), "2026-12-05");
  assert.equal(formatarData("2026-12-06T02:00:00Z"), "05/12/2026");
  // data pura não pode virar o dia anterior
  assert.equal(formatarData("2026-12-05"), "05/12/2026");
  assert.equal(formatarDataHora("2026-12-05T17:30:00Z"), "05/12/2026 14:30");
  assert.equal(formatarData(""), "");
});

test("quando foi criado: hoje em minutos/horas, outro dia com a data", () => {
  const agora = new Date("2026-12-07T15:00:00Z"); // 12:00 em Brasília
  assert.equal(quandoFoiCriado("2026-12-07T14:41:00Z", agora), "19 minutos atrás");
  assert.equal(quandoFoiCriado("2026-12-07T14:59:00Z", agora), "1 minuto atrás");
  assert.equal(quandoFoiCriado("2026-12-07T14:59:40Z", agora), "agora mesmo");
  assert.equal(quandoFoiCriado("2026-12-07T12:00:00Z", agora), "3 horas atrás");
  assert.equal(quandoFoiCriado("2026-12-05T13:00:00Z", agora), "05/12/2026");
  // 01:00 UTC do dia 7 = 22:00 do dia 6 em Brasília: já é "outro dia"
  assert.equal(quandoFoiCriado("2026-12-07T01:00:00Z", agora), "06/12/2026");
  assert.equal(quandoFoiCriado(null, agora), "");
});

test("dias na coluna: dias inteiros, nunca negativo, null sem data", () => {
  const agora = new Date("2026-12-07T12:00:00Z");
  assert.equal(diasNaColuna("2026-12-01T12:00:00Z", agora), 6);
  assert.equal(diasNaColuna("2026-12-07T01:00:00Z", agora), 0);
  assert.equal(diasNaColuna("2026-12-08T12:00:00Z", agora), 0);
  assert.equal(diasNaColuna(null, agora), null);
  assert.equal(diasNaColuna("lixo", agora), null);
});

test("tempo curto do rodapé do cartão", () => {
  const agora = new Date("2026-12-07T12:00:00Z");
  assert.equal(tempoCurto("2026-12-07T11:48:00Z", agora), "12 min");
  assert.equal(tempoCurto("2026-12-07T07:00:00Z", agora), "5 h");
  assert.equal(tempoCurto("2026-12-04T12:00:00Z", agora), "3 d");
  assert.equal(tempoCurto(null, agora), "");
});

// ── linha do tempo ───────────────────────────────────────────────────────────
test("linha do tempo agrupada por dia, do mais novo pro mais antigo", () => {
  const agora = new Date("2026-12-07T15:00:00Z");
  const dias = agruparPorDia([
    item("2026-12-05T13:00:00Z", "criado"),
    item("2026-12-07T14:00:00Z", "whatsapp"),
    item("2026-12-06T12:00:00Z", "etapa"),
    item("2026-12-07T10:00:00Z", "ligacao"),
    item("2026-12-07T02:00:00Z", "nota"), // 23:00 do dia 6 em Brasília
    item("invalido", "lixo"),
  ], agora);
  assert.deepEqual(dias.map((d) => d.rotulo), ["Hoje", "Ontem", "sábado, 05/12/2026"]);
  assert.deepEqual(dias[0].itens.map((i) => i.tipo), ["whatsapp", "ligacao"]);
  assert.deepEqual(dias[1].itens.map((i) => i.tipo), ["nota", "etapa"]);
  assert.deepEqual(agruparPorDia([], agora), []);
});

test("rótulo do dia", () => {
  const agora = new Date("2026-12-07T15:00:00Z"); // segunda
  assert.equal(rotuloDoDia("2026-12-07", agora), "Hoje");
  assert.equal(rotuloDoDia("2026-12-06", agora), "Ontem");
  assert.equal(rotuloDoDia("2026-12-04", agora), "sexta, 04/12/2026");
});

// ── campos ───────────────────────────────────────────────────────────────────
test("formatar campo por tipo", () => {
  const nomes = new Map([["u1", "Mariana"]]);
  const lista = campo({ tipo: "lista", opcoes: [{ id: "101", rotulo: "Japão" }, { id: "102", rotulo: "Peru" }] });
  assert.equal(formatarCampo(campo({ tipo: "texto" }), "oi"), "oi");
  assert.equal(formatarCampo(campo({ tipo: "texto" }), null), "");
  assert.equal(formatarCampo(campo({ tipo: "texto" }), ""), "");
  assert.equal(formatarCampo(campo({ tipo: "numero" }), 1234), "1.234");
  assert.equal(sp(formatarCampo(campo({ tipo: "dinheiro" }), "2500|BRL")), "R$ 2.500,00");
  assert.equal(sp(formatarCampo(campo({ tipo: "dinheiro" }), 99.9)), "R$ 99,90");
  assert.equal(formatarCampo(campo({ tipo: "data" }), "2026-12-05"), "05/12/2026");
  assert.equal(formatarCampo(campo({ tipo: "data_hora" }), "2026-12-05T17:30:00Z"), "05/12/2026 14:30");
  assert.equal(formatarCampo(lista, "101"), "Japão");
  assert.equal(formatarCampo(lista, 102), "Peru");
  assert.equal(formatarCampo(lista, "999"), "999"); // opção apagada: mostra o id cru
  assert.equal(formatarCampo({ ...lista, tipo: "multipla" }, ["101", "102"]), "Japão, Peru");
  assert.equal(formatarCampo({ ...lista, tipo: "multipla" }, []), "");
  assert.equal(formatarCampo(campo({ tipo: "sim_nao" }), "Y"), "Sim");
  assert.equal(formatarCampo(campo({ tipo: "sim_nao" }), "0"), "Não");
  assert.equal(formatarCampo(campo({ tipo: "sim_nao" }), false), "Não");
  assert.equal(formatarCampo(campo({ tipo: "usuario" }), "u1", { usuarios: nomes }), "Mariana");
  assert.equal(formatarCampo(campo({ tipo: "usuario" }), "77", { usuarios: nomes }), "77");
  // lista que veio múltipla do Bitrix num campo simples: junta
  assert.equal(formatarCampo(lista, ["101", "102"]), "Japão, Peru");
});

test("sim/não e valor pra API", () => {
  assert.equal(simNao("Y"), true);
  assert.equal(simNao("nao"), false);
  assert.equal(simNao(""), null);
  assert.equal(valorParaEnviar("dinheiro", "1.234,56"), 1234.56);
  assert.equal(valorParaEnviar("numero", ""), null);
  assert.equal(valorParaEnviar("sim_nao", "sim"), true);
  assert.deepEqual(valorParaEnviar("multipla", ["1", "2"]), ["1", "2"]);
  assert.equal(valorParaEnviar("texto", "  oi  "), "oi");
  assert.equal(valorParaInput("data", "2026-12-06T02:00:00Z"), "2026-12-05");
  assert.equal(valorParaInput("data_hora", "2026-12-05T17:30:00Z"), "2026-12-05T14:30");
  assert.equal(valorParaInput("dinheiro", "1500|BRL"), "1500");
  assert.equal(valorParaInput("sim_nao", "Y"), "sim");
});

test("ordenação e campos que valem no funil", () => {
  const cs = [
    campo({ id: "a", chave: "valor", rotulo: "Valor", ordem: 2, origem: "sistema" }),
    campo({ id: "b", chave: "fonte", rotulo: "Fonte", ordem: 1, origem: "sistema" }),
    campo({ id: "c", chave: "UF_1", rotulo: "Destino", ordem: 5, funil_id: "bx-25", origem: "bitrix" }),
    campo({ id: "d", chave: "UF_2", rotulo: "Outro funil", ordem: 3, funil_id: "bx-0", origem: "bitrix" }),
    campo({ id: "e", chave: "qs_x", rotulo: "Inativo", ordem: 0, ativo: false }),
    campo({ id: "f", chave: "fonte", rotulo: "Fonte do funil", ordem: 4, funil_id: "bx-25" }), // sobrepõe o global
    campo({ id: "g", chave: "qs_a", rotulo: "Alfa", ordem: 2 }),
  ];
  assert.deepEqual(ordenarCampos(cs).map((c) => c.id), ["e", "b", "g", "a", "d", "f", "c"]);
  assert.deepEqual(camposDoFunil(cs, "bx-25").map((c) => c.id), ["g", "a", "f", "c"]);
  assert.deepEqual(camposDoFunil(cs, "bx-0").map((c) => c.id), ["b", "g", "a", "d"]);
});

test("agrupar campos por grupo na ordem do primeiro de cada grupo", () => {
  const g = agruparCampos([
    campo({ id: "1", grupo: "Viagem", ordem: 3 }), campo({ id: "2", grupo: "Negócio", ordem: 1 }),
    campo({ id: "3", grupo: "Viagem", ordem: 2 }), campo({ id: "4", grupo: "", ordem: 9 }),
  ]);
  assert.deepEqual(g.map((x) => [x.grupo, x.campos.map((c) => c.id)]), [["Negócio", ["2"]], ["Viagem", ["3", "1"]], ["Geral", ["4"]]]);
});

test("valor do campo conforme a origem", () => {
  const agora = new Date("2026-12-07T12:00:00Z");
  const c = cartao();
  assert.equal(valorDoCampo(c, { chave: "UF_CRM_1", origem: "bitrix" }), "101");
  assert.equal(valorDoCampo(c, { chave: "UF_CRM_9", origem: "bitrix" }), null);
  assert.equal(valorDoCampo(c, { chave: "qs_obs", origem: "qs" }), "oi");
  assert.equal(valorDoCampo(c, { chave: "valor", origem: "sistema" }), 1500);
  assert.equal(valorDoCampo(c, { chave: "responsavel", origem: "sistema" }), "u1");
  assert.equal(valorDoCampo(c, { chave: "dias_na_coluna", origem: "sistema" }, null, agora), 6);
  assert.equal(valorDoCampo(c, { chave: "temperatura", origem: "sistema" }, { temperatura: "Quente", proxima_tarefa: null }), "Quente");
  assert.equal(valorDoCampo(c, { chave: "proxima_tarefa", origem: "sistema" }, { temperatura: null, proxima_tarefa: { quando: "2026-12-08T13:00:00Z", texto: "Ligar" } }), "08/12/2026 10:00 · Ligar");
  assert.equal(valorDoCampo(c, { chave: "proxima_tarefa", origem: "sistema" }, null), null);
});

// ── outros ───────────────────────────────────────────────────────────────────
test("chave de campo novo a partir do rótulo", () => {
  assert.equal(chaveDoRotulo("Data da viagem"), "qs_data_da_viagem");
  assert.equal(chaveDoRotulo("Já viajou? (sim/não)"), "qs_ja_viajou_sim_nao");
  assert.equal(chaveDoRotulo("!!!"), "qs_campo");
});

test("separar etapas abertas, ganho e perdido (na ordem)", () => {
  const e = (id: string, ordem: number, semantica: KbEtapa["semantica"], ativo = true): KbEtapa => ({ id, funil_id: "f", nome: id, cor: null, ordem, semantica, ativo });
  const s = separarEtapas([e("WON", 90, "ganho"), e("B", 20, "aberta"), e("A", 10, "aberta"), e("LOSE", 91, "perdido"), e("X", 15, "aberta", false)]);
  assert.deepEqual(s.abertas.map((x) => x.id), ["A", "B"]);
  assert.deepEqual(s.ganho.map((x) => x.id), ["WON"]);
  assert.deepEqual(s.perdido.map((x) => x.id), ["LOSE"]);
});

test("cor do texto sobre a faixa da coluna", () => {
  assert.equal(corDoTextoSobre("#000000"), "#ffffff");
  assert.equal(corDoTextoSobre("#e2e3e5"), "#1f2937");
  assert.equal(corDoTextoSobre("39a8ef"), "#ffffff"); // azul do Bitrix: texto branco
  assert.equal(corDoTextoSobre(null), "#1f2937");
});

test("busca vira filtro 'or' do PostgREST sem quebrar a sintaxe", () => {
  assert.equal(filtroDeBusca("  "), null);
  assert.equal(filtroDeBusca("Ana, (x)"), 'titulo.ilike."*Ana x*",contato_nome.ilike."*Ana x*",email.ilike."*Ana x*"');
  const num = filtroDeBusca("#98007")!;
  assert.ok(num.includes("bitrix_deal_id.eq.98007"));
  assert.ok(num.includes('telefone.ilike."*98007*"'));
  assert.ok(filtroDeBusca("ana@x.com")!.includes('email.ilike."*ana@x.com*"'));
});

test("título do cartão: o do Bitrix, senão 'Negociação #id'", () => {
  assert.equal(tituloDoCartao({ titulo: "Lua de mel", bitrix_deal_id: 1 }), "Lua de mel");
  assert.equal(tituloDoCartao({ titulo: "  ", bitrix_deal_id: 98007 }), "Negociação #98007");
  assert.equal(tituloDoCartao({ titulo: "", bitrix_deal_id: null }), "Negócio sem título");
});

// ── 0503: funis por setor, descontinuados, novo funil de expedição ──────────
import { colunasDoTexto, funilInicial, funisDoQuadro, proximoNomeDeFunil } from "../../src/kanban/logica.ts";

test("funil inicial do setor: o exclusivo do setor antes do compartilhado; descontinuado nunca", () => {
  const f = (id: string, setores: string[], ordem: number, descontinuado = false) => ({ id, setores, ordem, descontinuado });
  const funis = [
    f("bx-25", ["comercial"], 1), f("bx-41", ["operacional"], 6), f("bx-15", ["operacional"], 7), f("bx-29", ["operacional"], 8),
    f("bx-39", ["comercial", "relacionamento", "operacional", "financeiro", "marketing"], 10), f("bx-21", ["marketing"], 11),
    f("bx-45", ["comercial"], 0, true),
  ];
  assert.equal(funilInicial(funis, "operacional")!.id, "bx-41");
  assert.equal(funilInicial(funis, "marketing")!.id, "bx-21", "não abre no Vendas Realizadas");
  assert.equal(funilInicial(funis, "financeiro")!.id, "bx-39");
  assert.equal(funilInicial(funis, "comercial")!.id, "bx-25", "B2B descontinuado não conta");
  assert.equal(funilInicial(funis, null)!.id, "bx-25");
  assert.deepEqual(funisDoQuadro(funis).map((x) => x.id).includes("bx-45"), false);
});

test("novo funil de expedição: nome sugerido e colunas uma por linha", () => {
  assert.equal(proximoNomeDeFunil(["Expedições Se tu for eu vou", "Expedições 2027", "Expedições 2028"]), "Expedições 2029");
  assert.deepEqual(colunasDoTexto("Islândia / Fev\r\n\n  Japão   / Abr \nislândia / fev\n"), ["Islândia / Fev", "Japão / Abr"]);
});
