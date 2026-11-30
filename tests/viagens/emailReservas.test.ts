import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error módulo JS da API
import { _regras } from "../../api/rel-email-reservas.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
const { temCaraDeVoo, numeroVoo, mesmaPessoa, acharTrecho, camposDaMudanca, alteracoesDaViagem } = _regras as Record<string, (...a: any[]) => any>;

const trecho = (o: Record<string, unknown>) => ({
  id: "t1", tipo: "voo_internacional", status_manual: null, numero: "LA 8084", companhia: "LATAM",
  origem_codigo: "GRU", destino_codigo: "MXP", partida_em: "2026-12-14T23:55:00-03:00", partida_fuso: "-03:00",
  chegada_em: "2026-12-15T15:30:00+01:00", chegada_fuso: "+01:00", localizador: "FIQYRW", ...o,
});
const voo = (o: Record<string, unknown>) => ({
  numero: "LA 8084", companhia: "LATAM", origem: "São Paulo", origem_codigo: "GRU", destino: "Milão", destino_codigo: "MXP",
  partida_local: "2026-12-14T23:55", partida_fuso: null, chegada_local: "2026-12-15T15:30", chegada_fuso: null, internacional: true, ...o,
});

test("filtro barato: e-mail de voo passa, propaganda não", () => {
  assert.equal(temCaraDeVoo("Alteração no seu voo LA8084", ""), true);
  assert.equal(temCaraDeVoo("Schedule change - PNR FIQYRW", ""), true);
  assert.equal(temCaraDeVoo("Black Friday: 50% off em fones", "compre já"), false);
});

test("número do voo normaliza espaço e zero à esquerda", () => {
  assert.equal(numeroVoo("LA 8084"), numeroVoo("la08084"));
  assert.equal(numeroVoo("G3 1234"), "G31234");
  assert.notEqual(numeroVoo("LA 8084"), numeroVoo("LA 8085"));
});

test("nome da passagem (SOBRENOME/NOME MR) bate com o cadastro", () => {
  assert.equal(mesmaPessoa("SILVA/JOAO PEDRO MR", "João Pedro da Silva"), true);
  assert.equal(mesmaPessoa("SILVA/MARIA MRS", "João Silva"), false);
});

test("acha o trecho pelo nº do voo no mesmo dia, não o de outra data", () => {
  const ida = trecho({ id: "ida" });
  const volta = trecho({ id: "volta", numero: "LA 8085", origem_codigo: "MXP", destino_codigo: "GRU", partida_em: "2026-12-28T18:00:00+01:00", partida_fuso: "+01:00" });
  const t = acharTrecho({ situacao: "alterado", antes: voo({}), depois: voo({ partida_local: "2026-12-14T21:40" }) }, [volta, ida]);
  assert.equal(t?.id, "ida");
});

test("mudança de horário: só a hora muda, mantém o fuso do aeroporto que já estava no trecho", () => {
  const c = camposDaMudanca(voo({ partida_local: "2026-12-14T21:40", chegada_local: "2026-12-15T13:15" }), trecho({}));
  assert.deepEqual(c, {
    partida_em: "2026-12-14T21:40:00-03:00", partida_fuso: "-03:00",
    chegada_em: "2026-12-15T13:15:00+01:00", chegada_fuso: "+01:00",
  });
});

test("e-mail que repete o que já está no trecho não vira alteração", () => {
  assert.equal(camposDaMudanca(voo({}), trecho({})), null);
});

test("cancelado sem substituto vira cancelamento; voo que não existe vira voo novo", () => {
  const lido = {
    localizadores: ["FIQYRW"],
    segmentos: [
      { situacao: "cancelado", antes: voo({}), depois: null },
      { situacao: "novo", antes: null, depois: voo({ numero: "AZ 675", companhia: "ITA", origem_codigo: "GRU", destino_codigo: "FCO", partida_local: "2026-12-14T17:10", partida_fuso: "-03:00", chegada_local: null }) },
    ],
  };
  const alts = alteracoesDaViagem(lido, [trecho({})]);
  assert.equal(alts.length, 2);
  assert.equal(alts[0].tipo, "cancelamento");
  assert.equal(alts[0].trecho_id, "t1");
  assert.equal(alts[1].tipo, "novo_voo");
  assert.equal(alts[1].trecho_id, null);
  assert.equal(alts[1].campos.numero, "AZ 675");
  assert.equal(alts[1].campos.localizador, "FIQYRW");
});

test("troca do nº do voo no mesmo dia/rota = troca_voo", () => {
  const lido = { segmentos: [{ situacao: "alterado", antes: voo({}), depois: voo({ numero: "LA 8070", partida_local: "2026-12-14T22:30" }) }] };
  const [a] = alteracoesDaViagem(lido, [trecho({})]);
  assert.equal(a.tipo, "troca_voo");
  assert.equal(a.campos.numero, "LA 8070");
});
