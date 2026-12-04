// Testes do bloco "O que o Comercial sabe" (src/clientes/jornadaRegras.ts).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/visao-cruzada/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  linhasDoCloser, linhasPreferencias, linhasSpin, temAlgoDoSdr, temperaturaDoLead, textoConversa, textoDatas, textoPax,
  type LeadJornada, type NegocioJornada,
} from "../../src/clientes/jornadaRegras.ts";

const lead = (x: Partial<LeadJornada> = {}): LeadJornada => ({
  id: "l1", nome: "Ana", status: "ganho", dono: "Yanca Ruivo", motivo_perda: null, respostas: [], notas: [], negocio: null, ...x,
});
const negocio = (x: Partial<NegocioJornada> = {}): NegocioJornada => ({
  id: "n1", etapa: "em_negociacao", closer: "Talita", motivo_perda: null, atualizado_em: "2026-12-01T10:00:00Z", ...x,
});

test("SPIN: só os preenchidos, na ordem da ficha; campo novo entra no fim", () => {
  const l = linhasSpin({ observacoes: "liga depois das 18h", destino_interesse: "Islândia", orcamento: " ", extra_novo: "x" });
  assert.deepEqual(l.map((x) => x.rotulo), ["Destino de interesse", "Observações", "extra novo"]);
  assert.deepEqual(linhasSpin(null), []);
});

test("temperatura: a do SDR manda; senão a da ficha", () => {
  assert.equal(temperaturaDoLead({ temperatura: "Quente", spin: { temperatura: "fria" } }), "quente");
  assert.equal(temperaturaDoLead({ temperatura: null, spin: { temperatura: "morna" } }), "morna");
  assert.equal(temperaturaDoLead({ temperatura: " ", spin: null }), null);
});

test("pax e datas em português", () => {
  assert.equal(textoPax({ adultos: 2, criancas: 1 }), "2 adultos, 1 criança");
  assert.equal(textoPax({ adultos: 1, bebes: 2 }), "1 adulto, 2 bebês");
  assert.equal(textoPax({}), "");
  assert.equal(textoDatas("2027-09-10", "2027-09-20"), "10/09/2027 → 20/09/2027");
  assert.equal(textoDatas("2027-09-10", null), "a partir de 10/09/2027");
  assert.equal(textoDatas(null, null), "");
});

test("closer: Informações da venda, valor/tipo, contrato e pagamento", () => {
  const l = linhasDoCloser(negocio({
    previa: { destino: "Japão", adultos: 2, ida: "2027-10-09", volta: "2027-10-26", obs: "lua de mel" },
    valor_previsto: 42990, tipo_venda: "69", status_contrato: "assinado", contrato_assinado_em: "2026-12-02T12:00:00Z",
    status_pagamento: "parcial", propostas: 2,
  }), (id) => (id === "69" ? "Expedições" : null));
  const m = Object.fromEntries(l.map((x) => [x.rotulo, x.valor]));
  assert.equal(m["Destino"], "Japão");
  assert.equal(m["Quem vai"], "2 adultos");
  assert.equal(m["Datas"], "09/10/2027 → 26/10/2027");
  assert.match(m["Valor previsto"], /42\.990,00 · Expedições$/);
  assert.equal(m["Contrato"], "assinado em 02/12/2026");
  assert.equal(m["Pagamento"], "pago em parte");
  assert.equal(m["Propostas"], "2 propostas anexadas");
  assert.equal(m["Obs. do closer"], "lua de mel");
  assert.deepEqual(linhasDoCloser(null), []);
  assert.deepEqual(linhasDoCloser(negocio({ tipo_venda: "67" }), () => "Pacotes de Viagens"), [{ rotulo: "Tipo de venda", valor: "Pacotes de Viagens" }]);
});

test("preferências do closer: só as preenchidas", () => {
  assert.deepEqual(linhasPreferencias({ gostos: "trilha", alergias: "", restricoes: " vegano " }),
    [{ rotulo: "Gostos", valor: "trilha" }, { rotulo: "Restrições", valor: "vegano" }]);
  assert.deepEqual(linhasPreferencias(null), []);
});

test("conversa: WhatsApp com período e Direct", () => {
  assert.equal(textoConversa({ wa: 10, wa_primeira: "2026-11-23T19:36:00Z", wa_ultima: "2026-11-30T10:00:00Z", ig: 3 }),
    "WhatsApp: 10 mensagens de 23/11/2026 a 30/11/2026 · Direct: 3 mensagens");
  assert.equal(textoConversa({ wa: 1, wa_primeira: "2026-11-23T19:36:00Z", wa_ultima: "2026-11-23T19:36:00Z", ig: 0 }), "WhatsApp: 1 mensagem em 23/11/2026");
  assert.equal(textoConversa({ wa: 0, wa_primeira: null, wa_ultima: null, ig: 0 }), "");
});

test("tem algo do SDR além do formulário?", () => {
  assert.equal(temAlgoDoSdr(lead()), false);
  assert.equal(temAlgoDoSdr(lead({ instagram: "@ana" })), true);
  assert.equal(temAlgoDoSdr(lead({ spin: { situacao: "vai com a filha" } })), true);
});
