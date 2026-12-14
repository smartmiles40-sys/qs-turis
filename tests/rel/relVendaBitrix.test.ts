import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS da API
import { etapaAlvo, espelharVendaRel } from "../../api/_relVendaBitrix.js";

test("etapa: reservada → Emissão; consolidada → Venda Realizada; negociação não mexe", () => {
  assert.equal(etapaAlvo("reservada", null), "C3:PREPAYMENT_INVOICE");
  assert.equal(etapaAlvo("consolidada", "C3:NEW"), "C3:WON");
  assert.equal(etapaAlvo("negociacao", null), null);
});
test("nunca volta etapa", () => {
  assert.equal(etapaAlvo("reservada", "C3:WON"), null);
  assert.equal(etapaAlvo("consolidada", "C3:WON"), null);
});

function deps(over: Record<string, unknown> = {}) {
  const chamadas: { m: string; p: any }[] = [];
  const rest = async (q: string) => {
    if (q.startsWith("qs_vendas")) return [{ id: "v1", origem: "rel", estado: "consolidada", valor_total: 1000, cliente_id: "c1", negocio_id: null, vendedor_id: "u1" }];
    if (q.startsWith("rel_clientes")) return [{ nome: "Ana", bitrix_contato_id: "77" }];
    if (q.startsWith("qs_users")) return [{ email: "rel@x.com" }];
    return [];
  };
  const bx = async (m: string, p: any) => { chamadas.push({ m, p }); if (m === "crm.deal.add") return 999; return (over[m] as any) ?? []; };
  return { chamadas, d: { rest, bx, usuariosDoBitrix: async () => new Map([["rel@x.com", "5"]]) } };
}

test("sem negócio: cria no Comercial 2 em Venda Realizada com contato e responsável", async () => {
  const { chamadas, d } = deps();
  const r = await espelharVendaRel("v1", d);
  assert.equal(r.ok, true); assert.equal(r.dealId, 999);
  const add = chamadas.find((c) => c.m === "crm.deal.add")!.p.fields;
  assert.equal(add.CATEGORY_ID, 3); assert.equal(add.STAGE_ID, "C3:WON"); assert.equal(add.CONTACT_ID, "77");
  assert.equal(add.ASSIGNED_BY_ID, "5"); assert.equal(add.ORIGIN_ID, "v1"); assert.equal(add.OPPORTUNITY, 1000);
});
test("negócio aberto do contato no Comercial 2: move esse, não cria", async () => {
  let n = 0;
  const { chamadas, d } = deps();
  const bx0 = d.bx;
  d.bx = async (m: string, p: any) => { if (m === "crm.deal.list") { n++; return n === 1 ? [] : [{ ID: "50", STAGE_ID: "C3:UC_ODXILZ", CATEGORY_ID: "3" }]; } return bx0(m, p); };
  const r = await espelharVendaRel("v1", d);
  assert.equal(r.dealId, "50");
  assert.ok(!chamadas.some((c) => c.m === "crm.deal.add"));
  const up = chamadas.find((c) => c.m === "crm.deal.update")!.p;
  assert.equal(up.fields.STAGE_ID, "C3:WON"); assert.equal(up.fields.ORIGIN_ID, "v1");
});
