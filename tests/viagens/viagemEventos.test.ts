// Linha do tempo do viajante (0442): o texto TS tem que ser igual ao que o SQL
// (_viagem_voo_rotulo / _viagem_voo_detalhe / _viagem_ts_txt) escreve.
// Os textos esperados abaixo foram conferidos no ensaio de 01/12 (BEGIN…ROLLBACK).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  detalheVoo, ehAutomatico, instanteNoFuso, metaDoTipo, paraQuem, quando, rotuloVoo, semTabelaEventos, validarPublicacao,
} from "../../src/viagem-eventos/regras.ts";

const BA = { companhia: "British Airways", numero: "246", origem: "São Paulo (GRU)", destino: "Londres (LHR)",
  partida: "13/02/2027 16:25", chegada: "14/02/2027 06:45", localizador: "CU36KJ", trecho: "Ida", rotulo_tipo: "Voo" };

test("rotuloVoo: companhia + número + rota", () => {
  assert.equal(rotuloVoo(BA), "British Airways 246 (São Paulo (GRU) → Londres (LHR))");
  assert.equal(rotuloVoo({ companhia: "LATAM", numero: "8084", origem: "LHR", destino: "GRU" }), "LATAM 8084 (LHR → GRU)");
});

test("rotuloVoo: sem número cai na descrição, depois no tipo, depois 'Voo'", () => {
  assert.equal(rotuloVoo({ trecho: "Transfer hotel", origem: "  ", destino: "Aeroporto" }), "Transfer hotel");
  assert.equal(rotuloVoo({ rotulo_tipo: "Trem" }), "Trem");
  assert.equal(rotuloVoo({}), "Voo");
});

test("detalheVoo: igual ao ensaio (número + partida)", () => {
  assert.equal(detalheVoo(BA, { ...BA, numero: "247", partida: "13/02/2027 18:00" }),
    "Voo: British Airways 246 → British Airways 247; Partida: 13/02/2027 16:25 → 13/02/2027 18:00");
});

test("detalheVoo: ordem fixa e vazio vira —", () => {
  const d = detalheVoo(
    { origem: "GRU", destino: "LIM", chegada: "x", localizador: null, ponto_encontro: "Saguão" },
    { origem: "GRU", destino: "CUZ", chegada: "y", localizador: "ABC123", ponto_encontro: "" },
  );
  assert.equal(d, "Rota: GRU–LIM → GRU–CUZ; Chegada: x → y; Localizador: — → ABC123; Ponto de encontro: Saguão → —");
});

test("detalheVoo: nada que o viajante vê mudou → null (espaços não contam)", () => {
  assert.equal(detalheVoo(BA, { ...BA, localizador: " CU36KJ " }), null);
  assert.equal(detalheVoo({ observacoes: "a" } as never, { observacoes: "b" } as never), null);
});

test("instanteNoFuso: deslocamento do trecho (não POSIX) e padrão Brasília", () => {
  assert.equal(instanteNoFuso("2027-10-14T03:00:00+00:00", null), "14/10/2027 00:00");
  assert.equal(instanteNoFuso("2027-10-14T05:00:00+00:00", "-03:00"), "14/10/2027 02:00");
  assert.equal(instanteNoFuso("2027-10-14T05:00:00+00:00", "+09:00"), "14/10/2027 14:00");
  assert.equal(instanteNoFuso(null), null);
});

test("paraQuem: passageiro > turma > viagem do Rel > todos", () => {
  const nomes = { grupos: new Map([["g1", "G2"]]), passageiros: new Map([["p1", "Ana Souza"]]) };
  assert.equal(paraQuem({ passageiro_id: "p1", rel_viagem_id: null, dados: {} }, nomes), "Ana Souza");
  assert.equal(paraQuem({ passageiro_id: null, rel_viagem_id: null, dados: { grupo_id: "g1" } }, nomes), "Turma: G2");
  assert.equal(paraQuem({ passageiro_id: null, rel_viagem_id: "r", dados: null }), "Toda a viagem");
  assert.equal(paraQuem({ passageiro_id: null, rel_viagem_id: null, dados: {} }), "Todos");
});

test("ehAutomatico e metaDoTipo", () => {
  assert.equal(ehAutomatico({ criado_por: null, dados: { auto: true } }), true);
  assert.equal(ehAutomatico({ criado_por: "u", dados: {} }), false);
  assert.equal(metaDoTipo("voo_cancelado").rotulo, "Voo cancelado");
  assert.equal(metaDoTipo("tipo_novo").rotulo, "tipo novo");
});

test("semTabelaEventos: migration não aplicada → em breve; outros erros não", () => {
  assert.equal(semTabelaEventos({ code: "42P01", message: 'relation "public.viagem_eventos" does not exist' }), true);
  assert.equal(semTabelaEventos({ code: "PGRST205", message: "Could not find the table 'public.viagem_eventos' in the schema cache" }), true);
  assert.equal(semTabelaEventos({ code: "PGRST202", message: "Could not find the function public.viagem_eventos_publicar" }), true);
  assert.equal(semTabelaEventos({ code: "42501", message: "permission denied" }), false);
  assert.equal(semTabelaEventos(null), false);
});

test("validarPublicacao", () => {
  assert.equal(validarPublicacao({ titulo: "  ", para: "todos" }), "Escreva um título.");
  assert.equal(validarPublicacao({ titulo: "Ok", para: "turma", alvoId: "" }), "Escolha a turma.");
  assert.equal(validarPublicacao({ titulo: "Ok", para: "passageiro" }), "Escolha o passageiro.");
  assert.equal(validarPublicacao({ titulo: "x".repeat(141), para: "todos" }), "Título muito longo (máx. 140 caracteres).");
  assert.equal(validarPublicacao({ titulo: "Ponto de encontro mudou", para: "todos" }), null);
});

test("quando: relativo curto", () => {
  const agora = new Date(2026, 11, 1, 15, 0, 0);
  assert.equal(quando(new Date(2026, 11, 1, 14, 55).toISOString(), agora), "há 5 min");
  assert.equal(quando(new Date(2026, 11, 1, 9, 5).toISOString(), agora), "hoje 09:05");
  assert.equal(quando(new Date(2026, 10, 30, 18, 40).toISOString(), agora), "ontem 18:40");
  assert.equal(quando(new Date(2026, 10, 28, 8, 0).toISOString(), agora), "28/11 08:00");
  assert.equal(quando(new Date(2025, 10, 28, 8, 0).toISOString(), agora), "28/11/2025 08:00");
});
