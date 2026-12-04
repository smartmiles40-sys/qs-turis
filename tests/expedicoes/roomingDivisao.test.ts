// Rooming guiado (04/12): sugestões do passo 1, conferência e plano do passo 3.
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/roomingDivisao.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularDivisao, normalizarTipo, tipoDoAcompanhante, tipoParaParte, type PaxDivisao } from "../../src/expedicoes/rooming/divisao.ts";
import { calcularRooming } from "../../src/expedicoes/rooming/calculos.ts";
import { calcularConferencia, chaveHotelPlano, planejarGeracao, resumoTipos, type HotelPlano } from "../../src/expedicoes/rooming/conferencia.ts";
import type { DadosRooming } from "../../src/expedicoes/rooming/dados.ts";
import type { AlocacaoQuartoRow, PassageiroRow, QuartoRow } from "../../src/expedicoes/lib/database.ts";

let seq = 0;
const pax = (nome: string, extra: Partial<PaxDivisao> = {}): PaxDivisao => ({ id: `p${++seq}`, nome_completo: nome, status_reserva: "Confirmado", ...extra });

test("normaliza o tipo de quarto da venda e do app", () => {
  assert.equal(normalizarTipo("Duplo (casal)"), "Duplo");
  assert.equal(normalizarTipo("Twin (2 camas)"), "Twin");
  assert.equal(normalizarTipo("Compartilhado com outro viajante"), "Twin");
  assert.equal(normalizarTipo("Single"), "Single");
  assert.equal(normalizarTipo("quarto individual"), "Single");
  assert.equal(normalizarTipo("Triplo"), "Triplo");
  assert.equal(normalizarTipo("cama de casal"), "Duplo");
  assert.equal(normalizarTipo(""), null);
  assert.equal(normalizarTipo("tanto faz"), null);
  assert.equal(tipoDoAcompanhante("Dividir quarto e cama"), "Duplo");
  assert.equal(tipoDoAcompanhante("Dividir só o quarto"), "Twin");
  assert.equal(tipoDoAcompanhante(null), null);
});

test("conexão e par da venda juntam sozinhos; tipo vem do pedido", () => {
  const a = pax("Ana Souza", { quarto_par_id: "X", quarto_desejado: "Duplo (casal)" });
  const b = pax("Bruno Souza", { quarto_par_id: "X" });
  const c = pax("Carla Lima", { conexao_viagem_id: "C1", acompanhante_divide_quarto: "Dividir só o quarto" });
  const d = pax("Duda Lima", { conexao_viagem_id: "C1" });
  const e = pax("Eva Rocha", { quarto_desejado: "Single" });
  const r = calcularDivisao([a, b, c, d, e]);
  assert.equal(r.prontos.length, 3);
  const ab = r.grupoDoPax.get(a.id)!;
  assert.equal(ab.tipo, "Duplo");
  assert.deepEqual(ab.membros.map((m) => m.id), [a.id, b.id]);
  assert.deepEqual(ab.origens, ["venda"]);
  assert.equal(r.grupoDoPax.get(c.id)!.tipo, "Twin");
  assert.equal(r.grupoDoPax.get(e.id)!.tipo, "Single");
  assert.equal(r.pessoasProntas, 5);
});

test("conexão + par da venda encadeados viram um grupo só; 3 = Triplo, 5 = grande demais", () => {
  const a = pax("A A", { quarto_par_id: "X" });
  const b = pax("B B", { quarto_par_id: "X", conexao_viagem_id: "K" });
  const c = pax("C C", { conexao_viagem_id: "K" });
  const r = calcularDivisao([a, b, c]);
  assert.equal(r.grupos.length, 1);
  assert.equal(r.grupos[0].tipo, "Triplo");
  assert.equal(r.grupos[0].situacao, "pronto");
  const cinco = Array.from({ length: 5 }, (_, i) => pax(`G${i} X`, { conexao_viagem_id: "G" }));
  const r2 = calcularDivisao(cinco);
  assert.equal(r2.conflitos.length, 1);
  assert.equal(r2.conflitos[0].situacao, "grande");
});

test("sem tipo → falta_tipo; Duplo × Twin → conflito; Single junto de alguém → conflito", () => {
  const s = pax("Sem Tipo");
  const x1 = pax("X Um", { conexao_viagem_id: "X", quarto_desejado: "Duplo" });
  const x2 = pax("X Dois", { conexao_viagem_id: "X", quarto_desejado: "Twin" });
  const y1 = pax("Y Um", { conexao_viagem_id: "Y", quarto_desejado: "Single" });
  const y2 = pax("Y Dois", { conexao_viagem_id: "Y" });
  const z1 = pax("Z Um", { conexao_viagem_id: "Z" });
  const z2 = pax("Z Dois", { conexao_viagem_id: "Z" });
  const r = calcularDivisao([s, x1, x2, y1, y2, z1, z2]);
  assert.equal(r.grupoDoPax.get(s.id)!.situacao, "falta_tipo");
  assert.equal(r.grupoDoPax.get(x1.id)!.situacao, "conflito");
  assert.equal(r.grupoDoPax.get(y1.id)!.situacao, "conflito");
  assert.equal(r.grupoDoPax.get(z1.id)!.situacao, "falta_tipo");
  assert.equal(r.prontos.length, 0);
});

test("quem quer dividir e não tem par fica esperando — nunca junta desconhecidos sozinho", () => {
  const a = pax("Ana", { quarto_desejado: "Twin" });
  const b = pax("Bia", { quarto_desejado: "Twin" });
  const r = calcularDivisao([a, b]);
  assert.equal(r.esperando.length, 2);
  assert.equal(r.prontos.length, 0);
  assert.equal(r.sugestoesPar.length, 0, "sem sexo informado não sugere");
});

test("sugere par só entre mesmo sexo informado e só Twin (Duplo nunca)", () => {
  const a = pax("Ana", { quarto_desejado: "Twin", sexo: "F" });
  const b = pax("Bia", { quarto_desejado: "Compartilhado com outro viajante", sexo: "Feminino" });
  const c = pax("Caio", { quarto_desejado: "Twin", sexo: "M" });
  const d = pax("Duda", { quarto_desejado: "Duplo", sexo: "F" });
  const r = calcularDivisao([a, b, c, d]);
  assert.equal(r.sugestoesPar.length, 1);
  assert.deepEqual([r.sugestoesPar[0].a.id, r.sugestoesPar[0].b.id].sort(), [a.id, b.id].sort());
  assert.equal(r.sugestoesPar[0].sexo, "F");
  // continua "esperando" até o humano confirmar
  assert.equal(r.grupoDoPax.get(a.id)!.situacao, "esperando");
  // sugestão dispensada não volta
  const r2 = calcularDivisao([a, b, c, d], { ignorarSugestoes: new Set([r.sugestoesPar[0].chave]) });
  assert.equal(r2.sugestoesPar.length, 0);
});

test("acompanhante da inscrição vira SUGESTÃO (1 candidato só), não junta sozinho", () => {
  const a = pax("Ana Paula Ribeiro", { acompanhante_divide_quarto: "Dividir quarto e cama", acompanhante_nome: "Carlos Ribeiro" });
  const c = pax("Carlos Eduardo Ribeiro");
  const x = pax("Outra Pessoa", { acompanhante_divide_quarto: "Dividir só o quarto", acompanhante_dividir_com: "Maria" });
  const m1 = pax("Maria Silva");
  const m2 = pax("Maria Souza");
  const r = calcularDivisao([a, c, x, m1, m2]);
  assert.equal(r.sugestoesAcompanhante.length, 1, "Maria tem 2 candidatas → não sugere");
  assert.equal(r.sugestoesAcompanhante[0].para.id, c.id);
  assert.equal(r.sugestoesAcompanhante[0].tipo, "Duplo");
  assert.notEqual(r.grupoDoPax.get(a.id), r.grupoDoPax.get(c.id));
  // já juntos → some a sugestão
  const r2 = calcularDivisao([{ ...a, conexao_viagem_id: "K" }, { ...c, conexao_viagem_id: "K" }]);
  assert.equal(r2.sugestoesAcompanhante.length, 0);
});

test("cancelado não entra em nada", () => {
  const a = pax("Ana", { quarto_par_id: "X", quarto_desejado: "Duplo" });
  const b = pax("Bia", { quarto_par_id: "X", status_reserva: "Cancelado" });
  const r = calcularDivisao([a, b]);
  assert.equal(r.ativos.length, 1);
  assert.equal(r.grupoDoPax.get(a.id)!.situacao, "esperando");
  assert.equal(r.grupoDoPax.has(b.id), false);
});

test("tipo pra parte do grupo (extensão)", () => {
  assert.equal(tipoParaParte("Duplo", 2), "Duplo");
  assert.equal(tipoParaParte("Duplo", 1), "Single");
  assert.equal(tipoParaParte("Triplo", 2), "Twin");
  assert.equal(tipoParaParte("Compartilhado", 3), "Triplo");
});

// ---------------------------------------------------------------------------
// Conferência + plano (com o calcularRooming de verdade)
// ---------------------------------------------------------------------------
const P = (id: string, nome: string, extra: Partial<PassageiroRow> = {}) =>
  ({ id, nome_completo: nome, status_reserva: "Confirmado", tipo: "Pagante", conexao_viagem_id: null, grupo_id: null, ...extra }) as PassageiroRow;
const Q = (id: string, numero: string, tipo: string, hotel: string, extra: Partial<QuartoRow> = {}) =>
  ({ id, expedicao_id: "E", numero, tipo, hotel_cidade: hotel, check_in: "2027-05-01", check_out: "2027-05-04", status: "ativo",
    observacoes: null, extensao_id: null, created_at: `2026-01-0${numero}`, updated_at: "", ...extra }) as QuartoRow;
const A = (p: string, q: string) => ({ id: `${p}-${q}`, passageiro_id: p, quarto_id: q, created_at: "1" }) as AlocacaoQuartoRow;
const dados = (passageiros: PassageiroRow[], quartos: QuartoRow[], extra: Partial<DadosRooming> = {}): DadosRooming =>
  ({ passageiros, quartos, alocacoes: [], grupos: [], extensoes: [], contratacoes: [], ...extra });

test("conferência: frases simples e Excel só com zero pendências", () => {
  const ps = [
    P("a", "Maria Souza", { quarto_desejado: "Single" }),
    P("j", "João Alves", { conexao_viagem_id: "K", quarto_desejado: "Duplo" }),
    P("n", "Ana Alves", { conexao_viagem_id: "K" }),
    P("s", "Sem Tipo"),
  ];
  const qs = [Q("q1", "1", "Duplo", "Istambul"), Q("q2", "2", "Duplo", "Istambul"), Q("q3", "3", "Single", "Istambul")];
  const d = dados(ps, qs);
  const aloc = [A("j", "q1"), A("n", "q2"), A("s", "q3")];
  const r = calcularRooming(d, aloc);
  const div = calcularDivisao(ps);
  const c = calcularConferencia(r, div);
  const textos = c.pendencias.map((p) => p.texto);
  assert.ok(textos.includes("Maria Souza ainda não tem quarto."), textos.join(" | "));
  assert.ok(textos.includes("O quarto 1 do hotel Istambul é Duplo e tem 1 pessoa."), textos.join(" | "));
  assert.ok(textos.some((t) => t === "Ana Alves e João Alves viajam juntos e estão separados no hotel Istambul."), textos.join(" | "));
  assert.ok(!textos.some((t) => t.includes("sem tipo de quarto")), "Sem Tipo já está acomodado → não cobra o tipo");
  assert.equal(c.completo, false);
  assert.equal(c.total, 4);
  assert.equal(c.comQuarto, 3);

  // arrumado: tudo certo
  const qs2 = [Q("q1", "1", "Duplo", "Istambul"), Q("q3", "3", "Single", "Istambul"), Q("q4", "4", "Single", "Istambul")];
  const r2 = calcularRooming(dados(ps, qs2), [A("j", "q1"), A("n", "q1"), A("s", "q3"), A("a", "q4")]);
  const c2 = calcularConferencia(r2, div);
  assert.deepEqual(c2.pendencias, []);
  assert.equal(c2.completo, true);
});

test("conferência: sem hotel, sem tipo, cancelado ocupando quarto, extensão não contratada", () => {
  const ps = [P("a", "Ana"), P("b", "Bia"), P("c", "Caio", { status_reserva: "Cancelado" })];
  const c0 = calcularConferencia(calcularRooming(dados(ps, []), []), calcularDivisao(ps));
  assert.ok(c0.pendencias.some((p) => p.texto === "Nenhum hotel cadastrado ainda."));
  assert.ok(c0.pendencias.some((p) => p.texto === "2 pessoas estão sem tipo de quarto."));

  const qs = [Q("q1", "1", "Twin", "Capadócia"), Q("x1", "1", "Single", "Pamukkale", { extensao_id: "EXT" })];
  const d = dados(ps, qs, { extensoes: [{ id: "EXT", nome: "Pamukkale" }], contratacoes: [] });
  const r = calcularRooming(d, [A("a", "q1"), A("c", "q1"), A("b", "x1")]);
  const textos = calcularConferencia(r, calcularDivisao(ps)).pendencias.map((p) => p.texto);
  assert.ok(textos.some((t) => t.startsWith("Caio está com a reserva cancelada")), textos.join(" | "));
  assert.ok(textos.some((t) => t.startsWith("Bia está no quarto 1 do hotel Pamukkale, mas não contratou")), textos.join(" | "));
});

test("plano: um quarto por grupo pronto, extensão só pra quem contratou, não mexe em quem já tem quarto", () => {
  const ps = [
    P("a", "Ana", { quarto_par_id: "X", quarto_desejado: "Duplo" }),
    P("b", "Beto", { quarto_par_id: "X" }),
    P("c", "Caio", { quarto_desejado: "Single" }),
    P("d", "Duda", { quarto_desejado: "Twin" }), // esperando par → fica de fora
  ];
  const qs = [Q("q1", "1", "Single", "Istambul")];
  const d = dados(ps, qs);
  const r = calcularRooming(d, [A("c", "q1")]);
  const div = calcularDivisao(ps);
  const ist: HotelPlano = { chave: r.trechos[0].key, hotel: "Istambul", check_in: "2027-05-01", check_out: "2027-05-04", extensao_id: null, manual: false, existe: true };
  const novo = { hotel: "Capadócia", check_in: "2027-05-04", check_out: "2027-05-07", extensao_id: null };
  const cap: HotelPlano = { ...novo, chave: chaveHotelPlano(novo), manual: false, existe: false };
  const extH = { hotel: "Pamukkale", check_in: "2027-05-07", check_out: "2027-05-08", extensao_id: "EXT" };
  const ext: HotelPlano = { ...extH, chave: chaveHotelPlano(extH), manual: false, existe: false };
  const manual: HotelPlano = { ...novo, hotel: "Éfeso", chave: "efeso", manual: true };
  const plano = planejarGeracao(r, div, [ist, cap, ext, manual], new Map([["EXT", new Set(["a"])]]));
  const [pIst, pCap, pExt, pMan] = plano.hoteis;
  assert.equal(pIst.quartos.length, 1, "Caio já tem quarto em Istambul");
  assert.equal(pIst.jaMontados, 1);
  assert.deepEqual(pIst.quartos[0], { tipo: "Duplo", pax: ["a", "b"], nomes: ["Ana", "Beto"] });
  assert.equal(pCap.quartos.length, 2);
  assert.equal(resumoTipos(pCap.quartos), "1 Duplo · 1 Single");
  assert.deepEqual(pExt.quartos, [{ tipo: "Single", pax: ["a"], nomes: ["Ana"] }], "só a Ana contratou a extensão");
  assert.equal(pMan.quartos.length, 0);
  assert.deepEqual(plano.grupos, [["a", "b"]]);
  assert.equal(plano.totalQuartos, 4);
});
