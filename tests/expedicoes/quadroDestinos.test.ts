// Testes do quadro por destino + ano da expedição (04/12).
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/quadroDestinos.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { SEM_DESTINO, anoPadrao, anosDisponiveis, chaveDestino, mesCurto, montarQuadroDestinos, type LeituraTurma } from "../../src/expedicoes/lib/quadroDestinos.ts";
import { anoDe, anoInicialDoForm, anosParaEscolher, erroAnoEmbarque, limitesDoAno } from "../../src/expedicoes/lib/anoExpedicao.ts";

interface X { id: string; ini: string | null; dest: string | null; canc?: boolean; v?: number; vagas?: number; g?: string }
const ler = (x: X): LeituraTurma => ({ inicio: x.ini, destino: x.dest, cancelada: !!x.canc, vendidos: x.v ?? 0, vagas: x.vagas ?? 20, rotulo: x.g ?? null });

const ITENS: X[] = [
  { id: "tai-g2", ini: "2027-11-06", dest: "Tailândia", v: 5, g: "G2" },
  { id: "tai-g1", ini: "2027-11-06", dest: "tailandia", v: 12, g: "G1" },
  { id: "tai-g3", ini: "2027-11-02", dest: "Tailândia ", v: 0, g: "G3" },
  { id: "tur-g1", ini: "2027-05-29", dest: "Turquia e Grécia", v: 20, g: "G1" },
  { id: "tur-g2", ini: "2027-06-05", dest: "Turquia & Grécia", v: 8, g: "G2" },
  { id: "tur-canc", ini: "2027-06-12", dest: "Turquia e Grécia", v: 3, canc: true, g: "G3" },
  { id: "isl", ini: "2027-02-13", dest: "Islândia", v: 9, vagas: 17 },
  { id: "isl-2026", ini: "2026-02-12", dest: "Islândia", v: 20 },
  { id: "so-canc", ini: "2027-01-10", dest: "Noruega", canc: true },
  { id: "sem-dest", ini: "2027-09-01", dest: "" },
  { id: "sem-data", ini: null, dest: "Peru" },
  { id: "2028", ini: "2028-03-01", dest: "Japão" },
];

test("chaveDestino ignora maiúscula, acento, espaço e & × e", () => {
  assert.equal(chaveDestino("Turquia & Grécia"), "turquia e grecia");
  assert.equal(chaveDestino("  turquia  E grecia "), "turquia e grecia");
  assert.equal(chaveDestino("Coréia do Sul"), chaveDestino("Coreia do Sul"));
  assert.equal(chaveDestino("Brasil (Amazônia)"), "brasil amazonia");
  assert.notEqual(chaveDestino("Japão"), chaveDestino("Japão e China"));
  assert.equal(chaveDestino(null), "");
});

test("uma coluna por expedição no ano, em ordem de saída (desempate pela turma)", () => {
  const { colunas, canceladasNoAno } = montarQuadroDestinos(ITENS, ler, 2027);
  assert.deepEqual(colunas.map((c) => c.turmas.map((t) => t.id)).flat(),
    ["isl", "tur-g1", "tur-g2", "sem-dest", "tai-g3", "tai-g1", "tai-g2"]);
  assert.ok(colunas.every((c) => c.turmas.length === 1));
  assert.equal(canceladasNoAno, 2);
  // Noruega só tinha cancelada → sem coluna.
  assert.ok(!colunas.some((c) => c.chaveDestino === "noruega"));
  assert.equal(new Set(colunas.map((c) => c.chave)).size, colunas.length);
});

test("contagens da coluna = as da expedição; turma e mês no título", () => {
  const { colunas } = montarQuadroDestinos(ITENS, ler, 2027);
  const tai1 = colunas.find((c) => c.turmas[0].id === "tai-g1")!;
  assert.deepEqual([tai1.vendidos, tai1.vagas, tai1.nTurmas, tai1.turma, tai1.periodo], [12, 20, 1, "G1", "nov"]);
  const isl = colunas.find((c) => c.chaveDestino === "islandia")!;
  assert.deepEqual([isl.vendidos, isl.vagas, isl.turma], [9, 17, null]);
});

test("nome da coluna = grafia mais usada do destino", () => {
  const { colunas } = montarQuadroDestinos(ITENS, ler, 2027);
  assert.ok(colunas.filter((c) => c.chaveDestino === "tailandia").every((c) => c.destino === "Tailândia"));
  assert.ok(colunas.filter((c) => c.chaveDestino === "turquia e grecia").every((c) => c.destino === "Turquia e Grécia"));
});

test("mostrar canceladas: viram coluna própria, sem contar", () => {
  const { colunas } = montarQuadroDestinos(ITENS, ler, 2027, { mostrarCanceladas: true });
  const canc = colunas.find((c) => c.turmas[0].id === "tur-canc")!;
  assert.deepEqual([canc.nTurmas, canc.vendidos], [0, 0]);
  const nor = colunas.find((c) => c.chaveDestino === "noruega")!;
  assert.equal(nor.primeiraSaida, "2027-01-10");
  assert.equal(colunas[0].chaveDestino, "noruega");
});

test("11/12: cada expedição/turma é uma coluna, em ordem de saída", () => {
  const itens: X[] = [
    { id: "jc-out-g1", ini: "2027-10-14", dest: "Japão e China", g: "G1" },
    { id: "jc-mar-g2", ini: "2027-03-26", dest: "Japão & China", g: "G2" },
    { id: "jc-mar-g1", ini: "2027-03-28", dest: "Japão e China", g: "G1" },
    { id: "jc-out-g2", ini: "2027-10-09", dest: "Japão e China", g: "G2" },
    { id: "egi", ini: "2027-09-16", dest: "Egito" },
    // Turquia: saídas a cada 1–3 semanas = uma expedição só (G1…G4)
    { id: "tur1", ini: "2027-05-29", dest: "Turquia e Grécia" }, { id: "tur2", ini: "2027-06-05", dest: "Turquia e Grécia" },
    { id: "tur3", ini: "2027-06-12", dest: "Turquia e Grécia" }, { id: "tur4", ini: "2027-06-26", dest: "Turquia e Grécia" },
  ];
  const { colunas } = montarQuadroDestinos(itens, ler, 2027);
  assert.deepEqual(colunas.map((c) => c.turmas.map((t) => t.id)).flat(),
    ["jc-mar-g2", "jc-mar-g1", "tur1", "tur2", "tur3", "tur4", "egi", "jc-out-g2", "jc-out-g1"]);
  assert.ok(colunas.every((c) => c.turmas.length === 1));
  assert.deepEqual(colunas.slice(0, 2).map((c) => `${c.destino} ${c.turma} ${c.periodo}`), ["Japão e China G2 mar", "Japão e China G1 mar"]);
  assert.equal(new Set(colunas.map((c) => c.chave)).size, colunas.length);
});

test("outro ano só traz as dele", () => {
  assert.deepEqual(montarQuadroDestinos(ITENS, ler, 2026).colunas.map((c) => c.turmas.map((t) => t.id)), [["isl-2026"]]);
  assert.deepEqual(montarQuadroDestinos(ITENS, ler, 2030).colunas, []);
});

test("anos disponíveis e ano padrão", () => {
  assert.deepEqual(anosDisponiveis(ITENS, ler), [2026, 2027, 2028]);
  assert.equal(anoPadrao(ITENS, ler, "2026-12-04"), 2027);
  assert.equal(anoPadrao(ITENS, ler, "2027-12-01"), 2028);
  // Nada pela frente → o ano mais recente.
  assert.equal(anoPadrao(ITENS, ler, "2029-01-01"), 2028);
  // Lista vazia → o ano de hoje.
  assert.equal(anoPadrao([], ler, "2026-12-04"), 2026);
  // Cancelada não puxa o padrão.
  assert.equal(anoPadrao([{ id: "c", ini: "2026-12-20", dest: "X", canc: true }, { id: "o", ini: "2027-03-01", dest: "Y" }], ler, "2026-12-04"), 2027);
});

test("mesCurto", () => {
  assert.equal(mesCurto("2027-06-05"), "jun");
  assert.equal(mesCurto("2027-12-31"), "dez");
  assert.equal(mesCurto(null), "");
});

test("ano da expedição: seletor, padrão e limites", () => {
  assert.deepEqual(anosParaEscolher(2026), [2026, 2027, 2028, 2029]);
  assert.deepEqual(anosParaEscolher(2026, 2024), [2024, 2026, 2027, 2028, 2029]);
  assert.equal(anoInicialDoForm(2026, 2028), 2028);
  assert.equal(anoInicialDoForm(2026, 2025), 2026);
  assert.equal(anoInicialDoForm(2026, null), 2026);
  assert.deepEqual(limitesDoAno(2027), { min: "2027-01-01", max: "2027-12-31" });
  assert.deepEqual(limitesDoAno(null), {});
  assert.equal(anoDe("2027-06-05"), 2027);
  assert.equal(anoDe(""), null);
});

test("ano da expedição: validação do embarque", () => {
  assert.equal(erroAnoEmbarque(2027, "2027-06-05"), null);
  assert.equal(erroAnoEmbarque(2027, ""), null);
  assert.match(erroAnoEmbarque(null, "2027-06-05")!, /Escolha o ano/);
  assert.match(erroAnoEmbarque(2027, "2028-01-02")!, /precisa ser em 2027.*sai em 2028/);
});
