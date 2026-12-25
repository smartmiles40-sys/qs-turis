import { test } from "node:test";
import assert from "node:assert/strict";
import { simular, taxaMpDaLinha, textoDaLinha, ehLinhaMp, semTextoMp, type TaxaMp } from "../../src/venda/simuladorMp";

// Taxas de exemplo só para o teste (as reais ficam no banco do Financeiro).
const T: TaxaMp[] = [
  { parcelas: 1, taxa_venda: 3, taxa_parcelamento: 0 },
  { parcelas: 6, taxa_venda: 3, taxa_parcelamento: 5 },
];

test("cobrar arredonda para cima e o líquido nunca fica abaixo do pedido", () => {
  const s = simular(5000, 6, T)!;
  assert.equal(s.taxaPct, 8);
  assert.equal(s.cobrar, 5434.79); // 5000 / 0,92 = 5434,78… → sobe o centavo
  assert.equal(s.parcela, 905.8);
  assert.ok(s.liquido >= 5000);
  assert.equal(s.taxa, 434.79); // cobrar − líquido (vira custo)
  assert.equal(s.liquido, 5000);
});

test("sem taxa para as parcelas ou valor zerado não simula", () => {
  assert.equal(simular(5000, 12, T), null);
  assert.equal(simular(0, 6, T), null);
});

test("texto da linha guarda a taxa para não somar no custo duas vezes", () => {
  const s = simular(5000, 6, T)!;
  const obs = `Pessoa: Ana · ${textoDaLinha(s)}`;
  assert.ok(ehLinhaMp(obs));
  assert.equal(taxaMpDaLinha(obs), s.taxa);
  assert.equal(semTextoMp(obs), "Pessoa: Ana");
  assert.equal(taxaMpDaLinha("cartão da mãe"), 0);
});
