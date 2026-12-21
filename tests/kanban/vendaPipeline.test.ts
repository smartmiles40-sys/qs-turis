// Kanban como tela principal do closer (18/12/2026): src/kanban/vendaPipeline.ts.
// Sem rede. Confere a cópia coluna → etapa contra a do servidor
// (api/_closerBitrixPlano.js) com as colunas reais do portal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as P from "../../api/_closerBitrixPlano.js";
import {
  acharVenda, dealDaVenda, dealsDoCartao, decidirSoltar, ehCardDeFamiliar, etapaDaColuna, quando, selosDaVenda, type VendaDoCartaoKb,
} from "../../src/kanban/vendaPipeline.ts";

const FUNIS = JSON.parse(readFileSync(new URL("../closer/funis-03-11.json", import.meta.url), "utf8")) as Record<string, { STATUS_ID: string; NAME: string }[]>;

// Colunas do Comercial 1 como estão no Kanban em 18/12/2026 (kb_etapas, funil bx-0).
const C1_HOJE: [string, string][] = [
  ["NEW", "Leads - Qualificação"], ["PREPAYMENT_INVOICE", "SQL - Orçamentos e Propostas"], ["EXECUTING", "Reunião de Vendas"],
  ["UC_3I8BDW", "Em cotação"], ["UC_YGG9JY", "Em Negociação"], ["UC_ANBZSL", "Reagendamento"], ["UC_3Y96XD", "No-Show"],
  ["UC_PV9OAM", "Oportunidade futura"], ["UC_70BW8E", "Em Emissão / Pix Expedição"], ["UC_IHT3PF", "Gerar Pagamento"],
  ["UC_FYJCD5", "Envio de contrato"], ["WON", "Venda realizada"], ["LOSE", "Perdidos"], ["UC_NV92A7", "Cancelamento/Desistência"],
];

const venda = (extra: Partial<VendaDoCartaoKb> = {}): VendaDoCartaoKb => ({
  deal_id: "100", negocio_id: "n1", closer_id: "c1", closer_nome: "Talita", etapa: "em_cotacao",
  consolidada_em: null, pre_venda_em: null, proxima_acao: null, proxima_acao_em: null,
  tipo_venda: "69", valor_previsto: 5000, pre_venda_valor: null, pessoas: 1, contratos_total: 0, contratos_assinados: 0,
  pode_ver: true, pode_mexer: true, ...extra,
});
const col = (id: string) => {
  const c = C1_HOJE.find(([i]) => i === id);
  assert.ok(c, id);
  return { id: c[0], nome: c[1] };
};

test("coluna → etapa: igual ao servidor em todas as colunas reais (funis 0, 3 e 25)", () => {
  for (const funil of ["0", "3", "25"]) {
    for (const c of FUNIS[funil]) {
      assert.equal(etapaDaColuna({ id: c.STATUS_ID, nome: c.NAME }), P.etapaParaColuna(FUNIS[funil], c.STATUS_ID).etapa ?? null, `${funil}:${c.STATUS_ID} ${c.NAME}`);
    }
  }
  const lista = C1_HOJE.map(([STATUS_ID, NAME]) => ({ STATUS_ID, NAME }));
  for (const [id, nome] of C1_HOJE) assert.equal(etapaDaColuna({ id, nome }), P.etapaParaColuna(lista, id).etapa ?? null, nome);
});

test("coluna → etapa: as do Comercial 1 de hoje", () => {
  assert.equal(etapaDaColuna(col("EXECUTING")), "aguardando_reuniao");
  assert.equal(etapaDaColuna(col("UC_3I8BDW")), "em_cotacao");
  assert.equal(etapaDaColuna(col("UC_70BW8E")), "aguardando_emissao");
  assert.equal(etapaDaColuna(col("UC_IHT3PF")), "aguardando_emissao");
  assert.equal(etapaDaColuna(col("WON")), "venda_realizada");
  assert.equal(etapaDaColuna(col("LOSE")), "perdido");
  assert.equal(etapaDaColuna(col("UC_NV92A7")), "venda_cancelada");
  // as duas que não existem no Pipeline
  assert.equal(etapaDaColuna(col("NEW")), null);
  assert.equal(etapaDaColuna(col("PREPAYMENT_INVOICE")), null);
});

test("negócio da venda: card de familiar aponta pro titular", () => {
  assert.equal(dealDaVenda({ bitrix_deal_id: 555, campos_bitrix: {} }), "555");
  // 18/12: "Começar a venda" é sempre no próprio negócio, nunca no do "ID pai".
  assert.equal(dealDaVenda({ bitrix_deal_id: 556, campos_bitrix: { UF_CRM_1790891281841: "555" } }), "556");
  assert.deepEqual(dealsDoCartao({ bitrix_deal_id: 556, campos_bitrix: { UF_CRM_1790891281841: "555" } }), ["556", "555"]);
  assert.deepEqual(dealsDoCartao({ bitrix_deal_id: 555, campos_bitrix: { UF_CRM_1790891281841: "555" } }), ["555"]);
  assert.equal(dealDaVenda({ bitrix_deal_id: null, campos_bitrix: {} }), null);
  assert.equal(ehCardDeFamiliar({ bitrix_deal_id: 556, campos_bitrix: { UF_CRM_1790891281841: "555" } }), true);
  assert.equal(ehCardDeFamiliar({ bitrix_deal_id: 555, campos_bitrix: { UF_CRM_1790891281841: "555" } }), false);
  assert.equal(ehCardDeFamiliar({ bitrix_deal_id: 555, campos_bitrix: {} }), false);
});

test("soltar: cartão de outro closer não move", () => {
  const d = decidirSoltar(venda({ pode_mexer: false, closer_nome: "Paulo" }), col("UC_YGG9JY"));
  assert.equal(d.acao, "aviso");
  assert.match((d as { texto: string }).texto, /Paulo/);
});

test("soltar: coluna sem etapa no Pipeline não move", () => {
  assert.equal(decidirSoltar(venda(), col("PREPAYMENT_INVOICE")).acao, "aviso");
});

test("soltar: mesmas regras do Pipeline", () => {
  assert.deepEqual(decidirSoltar(venda(), col("UC_YGG9JY")), { acao: "mover", etapa: "em_negociacao" });
  assert.deepEqual(decidirSoltar(venda({ tipo_venda: null }), col("UC_YGG9JY")), { acao: "forecast", etapa: "em_negociacao" });
  assert.deepEqual(decidirSoltar(venda({ valor_previsto: 0, etapa: "aguardando_reuniao" }), col("UC_3I8BDW")), { acao: "forecast", etapa: "em_cotacao" });
  assert.deepEqual(decidirSoltar(venda({ tipo_venda: null }), col("UC_3Y96XD")), { acao: "mover", etapa: "no_show" });
  assert.deepEqual(decidirSoltar(venda(), col("LOSE")), { acao: "motivo", etapa: "perdido" });
  // Em Emissão só com venda fechada: abre o painel
  assert.equal(decidirSoltar(venda(), col("UC_70BW8E")).acao, "abrir");
  assert.equal(decidirSoltar(venda({ pre_venda_em: "2026-12-18T10:00:00Z" }), col("UC_IHT3PF")).acao, "abrir");
  // Venda realizada: fechada → finalizar pelo painel; aberta → aviso
  assert.equal(decidirSoltar(venda({ consolidada_em: "2026-12-18T10:00:00Z" }), col("WON")).acao, "abrir");
  assert.equal(decidirSoltar(venda(), col("WON")).acao, "aviso");
  // Cancelar só venda fechada; fechada pede motivo
  assert.equal(decidirSoltar(venda(), col("UC_NV92A7")).acao, "aviso");
  assert.deepEqual(decidirSoltar(venda({ consolidada_em: "2026-12-18T10:00:00Z", etapa: "aguardando_emissao" }), col("UC_NV92A7")), { acao: "motivo", etapa: "venda_cancelada" });
});

test("selos: venda registrada, fechada, família, contratos, próxima ação", () => {
  const agora = new Date("2026-12-18T15:00:00Z");
  assert.deepEqual(selosDaVenda(venda(), agora), []);
  assert.deepEqual(selosDaVenda(venda({ pre_venda_em: "2026-12-18T10:00:00Z", pessoas: 4 }), agora).map((s) => s.texto),
    ["Venda registrada · falta fechar", "Família · 4 pessoas"]);
  assert.deepEqual(selosDaVenda(venda({ consolidada_em: "2026-12-18T10:00:00Z", pessoas: 3, contratos_total: 3, contratos_assinados: 1 }), agora).map((s) => s.texto),
    ["Fechada", "Família · 3 pessoas", "Contratos 1/3 assinados"]);
  assert.deepEqual(selosDaVenda(venda({ proxima_acao: "mandar cotação", proxima_acao_em: "2026-12-19T13:00:00Z" }), agora).map((s) => s.texto),
    ["Próxima ação: mandar cotação · amanhã"]);
  // perdido não mostra "Fechada" nem próxima ação
  assert.deepEqual(selosDaVenda(venda({ etapa: "perdido", pre_venda_em: "2026-12-18T10:00:00Z", proxima_acao: "x" }), agora), []);
});

test("quando: hoje, amanhã, ontem e data, no fuso de São Paulo", () => {
  const agora = new Date("2026-12-18T15:00:00Z"); // 12h em SP
  assert.equal(quando("2026-12-18T02:00:00Z", agora), "ontem"); // 23h do dia 17 em SP
  assert.equal(quando("2026-12-18T20:00:00Z", agora), "hoje");
  assert.equal(quando("2026-12-19T12:00:00Z", agora), "amanhã");
  assert.equal(quando("2026-12-25T12:00:00Z", agora), "25/12");
});

test("acharVenda: a venda do próprio negócio vem antes da do ID pai", () => {
  const filha = { bitrix_deal_id: 60393, campos_bitrix: { UF_CRM_1790891281841: "39653" } };
  // só o pai tem venda → é a do titular (família)
  assert.equal(acharVenda(filha, new Map([["39653", "venda do titular"]])), "venda do titular");
  // os dois têm → a do próprio negócio
  assert.equal(acharVenda(filha, new Map([["39653", "venda do titular"], ["60393", "venda dela"]])), "venda dela");
  // nenhum → nada (aí a ficha oferece "Começar a venda" no próprio negócio)
  assert.equal(acharVenda(filha, new Map()), undefined);
});
