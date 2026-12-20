import { test } from "node:test";
import assert from "node:assert/strict";
import { regraVigente, aliquotaEfetiva, cenariosAntecipacao, acertoFornecimento, totaisCarteira, type Regra, type LinhaCarteira } from "../../src/fin-stfv/fiscalMotor.ts";

const R = (chave: string, valor_num: number | null, inicio: string, situacao: Regra["situacao"] = "definido", fim: string | null = null): Regra =>
  ({ chave, valor_num, valor_txt: null, vigencia_inicio: inicio, vigencia_fim: fim, situacao, fonte: null });

test("regra vigente respeita início e fim", () => {
  const rs = [R("cbs_aliquota", 0.1, "2027-01-01", "definido", "2027-12-31"), R("cbs_aliquota", 0.2, "2028-01-01")];
  assert.equal(regraVigente(rs, "cbs_aliquota", "2026-12-31"), null);
  assert.equal(regraVigente(rs, "cbs_aliquota", "2027-06-01")?.valor_num, 0.1);
  assert.equal(regraVigente(rs, "cbs_aliquota", "2028-03-01")?.valor_num, 0.2);
});

test("alíquota efetiva = (CBS + IBS) × (1 − redução), provisória se algum parâmetro não está definido", () => {
  const rs = [R("cbs_aliquota", 0.104, "2027-01-01"), R("ibs_aliquota_teste", 0.001, "2027-01-01"), R("reducao_agencia", 0.4, "2027-01-01", "provisorio")];
  const a = aliquotaEfetiva(rs, "2027-02-10");
  assert.ok(a);
  assert.equal(a.efetiva, 0.063);
  assert.equal(a.provisoria, true);
  assert.equal(aliquotaEfetiva(rs, "2026-12-01"), null);
});

test("cenários: parcela inteira × base líquida e a exposição entre eles", () => {
  const c = cenariosAntecipacao(1000, 0.063, 0.2);
  assert.deepEqual(c, { parcelaInteira: 63, baseLiquida: 12.6, exposicao: 50.4 });
  assert.deepEqual(cenariosAntecipacao(1000, 0.063, null), { parcelaInteira: 63, baseLiquida: null, exposicao: null });
});

test("acerto no fornecimento: recuperar quando antecipou demais, pagar quando antecipou de menos", () => {
  const rec = acertoFornecimento({ precoTotal: 1000, repassesDocumentados: 800, aliquota: 0.063, antecipado: 63 });
  assert.equal(rec.base, 200); assert.equal(rec.definitivo, 12.6); assert.equal(rec.diferenca, -50.4); assert.equal(rec.sentido, "recuperar");
  const pag = acertoFornecimento({ precoTotal: 1000, repassesDocumentados: 500, aliquota: 0.063, antecipado: 12.6 });
  assert.equal(pag.sentido, "pagar"); assert.equal(pag.diferenca, 18.9);
});

test("totais da carteira somam e contam expedições sem orçamento", () => {
  const base = { ativo: true, recebido_regime_novo: 0, repassado_dedutivel_com_lastro: 0, repassado_dedutivel_sem_lastro: 0, repassado_a_classificar: 0, versao_orcamento: null, data_fornecimento: null, regime: "novo" };
  const ls: LinhaCarteira[] = [
    { ...base, centro_custo_id: "a", nome: "A", contratado: 100.1, recebido: 50.05, a_receber: 50.05, repassado: 10, margem_prevista: 0.2 },
    { ...base, centro_custo_id: "b", nome: "B", contratado: 200.2, recebido: 0, a_receber: 200.2, repassado: 0, margem_prevista: null },
  ];
  const t = totaisCarteira(ls);
  assert.equal(t.contratado, 300.3); assert.equal(t.a_receber, 250.25); assert.equal(t.sem_orcamento, 1);
});
