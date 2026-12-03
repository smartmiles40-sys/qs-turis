// Testes do quadro por fase (03/12). Rodar: ver docs/MAPA-EXPEDICOES.md › Testes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { infoFase } from "../../src/expedicoes/lib/fase.ts";
import { COLUNAS_QUADRO, alertasDoCartao, contagemDaFase, distribuirPorFase } from "../../src/expedicoes/lib/quadroFases.ts";

const HOJE = "2026-12-03";
interface X { id: string; ini: string | null; fim: string | null; canc?: boolean }
const ler = (x: X) => ({ inicio: x.ini, fim: x.fim, cancelada: !!x.canc, nome: x.id });
const ids = (xs: X[]) => xs.map((x) => x.id);

const ITENS: X[] = [
  { id: "venda-longe", ini: "2027-09-10", fim: "2027-09-20" },
  { id: "venda-perto", ini: "2027-05-01", fim: "2027-05-10" },
  { id: "sem-data", ini: null, fim: null },
  { id: "prep", ini: "2027-02-10", fim: "2027-02-20" },
  { id: "emb-10", ini: "2026-12-13", fim: "2026-12-20" },
  { id: "emb-2", ini: "2026-12-05", fim: "2026-12-12" },
  { id: "viagem", ini: "2026-12-01", fim: "2026-12-08" },
  { id: "voltou-ontem", ini: "2026-11-20", fim: "2026-12-02" },
  { id: "voltou-30d", ini: "2026-10-25", fim: "2026-11-03" },
  { id: "voltou-90d", ini: "2026-08-25", fim: "2026-09-04" },
  { id: "cancelada", ini: "2027-01-10", fim: "2027-01-15", canc: true },
];

test("colunas na ordem da vida da viagem", () => {
  assert.deepEqual([...COLUNAS_QUADRO], ["vendendo", "preparacao", "embarque", "em_viagem", "concluida"]);
  const q = distribuirPorFase(ITENS, ler, HOJE);
  assert.deepEqual(q.colunas.map((c) => c.fase), [...COLUNAS_QUADRO]);
});

test("cada item cai na fase das datas e a cancelada fica fora", () => {
  const q = distribuirPorFase(ITENS, ler, HOJE);
  const col = Object.fromEntries(q.colunas.map((c) => [c.fase, ids(c.itens)]));
  assert.deepEqual(col.vendendo, ["venda-perto", "venda-longe", "sem-data"]);
  assert.deepEqual(col.preparacao, ["prep"]);
  assert.deepEqual(col.embarque, ["emb-2", "emb-10"]);
  assert.deepEqual(col.em_viagem, ["viagem"]);
  assert.deepEqual(ids(q.canceladas), ["cancelada"]);
});

test("embarque mais próximo em cima; sem data por último", () => {
  const q = distribuirPorFase(ITENS, ler, HOJE);
  const vend = q.colunas.find((c) => c.fase === "vendendo")!;
  assert.equal(vend.itens.at(-1)!.id, "sem-data");
  assert.equal(vend.itens[0].id, "venda-perto");
});

test("pós-viagem: mais recente em cima e só os últimos 60 dias", () => {
  const q = distribuirPorFase(ITENS, ler, HOJE);
  const pos = q.colunas.find((c) => c.fase === "concluida")!;
  assert.deepEqual(ids(pos.itens), ["voltou-ontem", "voltou-30d"]);
  assert.equal(pos.total, 3);
  assert.equal(pos.escondidos, 1);
});

test("pós-viagem: 'ver todas' mostra o resto", () => {
  const q = distribuirPorFase(ITENS, ler, HOJE, { verTodasPos: true });
  const pos = q.colunas.find((c) => c.fase === "concluida")!;
  assert.deepEqual(ids(pos.itens), ["voltou-ontem", "voltou-30d", "voltou-90d"]);
  assert.equal(pos.escondidos, 0);
});

test("desempate pelo nome (grupo 2 antes do 10)", () => {
  const q = distribuirPorFase([
    { id: "Japão G10", ini: "2027-10-09", fim: "2027-10-26" },
    { id: "Japão G2", ini: "2027-10-09", fim: "2027-10-26" },
  ], ler, HOJE);
  assert.deepEqual(ids(q.colunas[0].itens), ["Japão G2", "Japão G10"]);
});

test("lista vazia dá 5 colunas vazias", () => {
  const q = distribuirPorFase([] as X[], ler, HOJE);
  assert.equal(q.colunas.length, 5);
  assert.ok(q.colunas.every((c) => c.itens.length === 0 && c.total === 0));
});

test("contagem regressiva / dia X de Y / voltou há", () => {
  assert.equal(contagemDaFase(infoFase("2026-12-13", "2026-12-20", HOJE), true), "embarca em 10 dias");
  assert.equal(contagemDaFase(infoFase("2026-12-04", "2026-12-20", HOJE), true), "embarca amanhã");
  assert.equal(contagemDaFase(infoFase("2026-12-01", "2026-12-08", HOJE), true), "dia 3 de 8");
  assert.equal(contagemDaFase(infoFase("2026-12-03", "2026-12-08", HOJE), true), "dia 1 de 6");
  assert.equal(contagemDaFase(infoFase("2026-11-20", "2026-12-02", HOJE), true), "voltou ontem");
  assert.equal(contagemDaFase(infoFase("2026-10-25", "2026-11-03", HOJE), true), "voltou há 30 dias");
  assert.equal(contagemDaFase(infoFase(null, null, HOJE), false), "sem data");
});

test("alertas: vagas acima, checklist atrasado e laudo pendente", () => {
  assert.deepEqual(alertasDoCartao({ fase: "embarque", cancelada: false, confirmados: 22, vagas: 20, checklistAtrasadas: 3, saudePendente: 1 }).map((a) => a.texto),
    ["2 acima das vagas", "3 tarefas atrasadas", "1 laudo pendente"]);
  assert.deepEqual(alertasDoCartao({ fase: "vendendo", cancelada: false, confirmados: 20, vagas: 20 }), []);
  assert.deepEqual(alertasDoCartao({ fase: "vendendo", cancelada: false, confirmados: 5, vagas: 0 }), [], "sem vagas cadastradas não acusa");
  assert.deepEqual(alertasDoCartao({ fase: "concluida", cancelada: false, confirmados: 30, vagas: 20, checklistAtrasadas: 4 }), [], "pós-viagem não alerta");
  assert.deepEqual(alertasDoCartao({ fase: "embarque", cancelada: true, confirmados: 30, vagas: 20 }), [], "cancelada não alerta");
});
