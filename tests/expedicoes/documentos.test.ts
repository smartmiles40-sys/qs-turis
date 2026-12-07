// Documentos da expedição (07/12) + avisos da prévia do ExpedAmigo — partes puras.
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/documentos.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adivinharPassageiro, adivinharTipo, arquivosDaCelula, arquivosDoDocumento, descricaoDoAnexo, estadoDaChecagem,
  filtrarControle, montarControleDocs, passouDoTeto, planoDoAnexo, resumoControle, tipoDoc, tipoDocDaColuna, tiposDoEscopo,
  type ChecagemLite,
} from "../../src/expedicoes/lib/documentos/controle.ts";
import { avisosDaPrevia } from "../../src/expedicoes/lib/appViajante/previaAmigo.ts";

const t = (id: string) => { const x = tipoDoc(id); assert.ok(x, id); return x!; };

test("catálogo: escopos separados e todo requisito com anexo tem tipo", () => {
  assert.ok(tiposDoEscopo("pax").every((x) => x.escopo === "pax"));
  assert.ok(tiposDoEscopo("exp").every((x) => x.escopo === "exp"));
  for (const r of ["Passaporte", "Vacina", "Seguro", "Visto", "Aéreo Internacional", "Aéreo Nacional", "Ingresso Machu Picchu", "Contrato", "Cartão de embarque", "Vouchers"]) {
    assert.ok(tipoDocDaColuna(r), r);
  }
});

test("palpite do tipo pelo nome do arquivo", () => {
  assert.equal(adivinharTipo("Passaporte_Maria_Silva.pdf", "pax"), "passaporte");
  assert.equal(adivinharTipo("cartao de embarque LATAM.pdf", "pax"), "cartao-embarque");
  assert.equal(adivinharTipo("Certificado-Febre-Amarela.jpg", "pax"), "vacina");
  assert.equal(adivinharTipo("apolice_seguro_joao.pdf", "pax"), "seguro");
  assert.equal(adivinharTipo("ingresso_trem_perurail.pdf", "pax"), "ingresso-trem");
  assert.equal(adivinharTipo("ingresso machu picchu.pdf", "pax"), "ingresso-mp");
  assert.equal(adivinharTipo("bilhete aereo nacional FOR-GRU.pdf", "pax"), "aereo-nac");
  assert.equal(adivinharTipo("eticket LA8084.pdf", "pax"), "aereo-int");
  assert.equal(adivinharTipo("voucher transfer.pdf", "pax"), "voucher-pax");
  assert.equal(adivinharTipo("IMG_2031.jpg", "pax"), null);
  assert.equal(adivinharTipo("reserva hotel cusco.pdf", "exp"), "exp-hospedagem");
  assert.equal(adivinharTipo("manual do lider.pdf", "exp"), "exp-lider");
});

test("palpite do passageiro: nome (1º + mais um), CPF, empate = nada", () => {
  const pax = [
    { id: "a", nome_completo: "Maria da Silva Souza", cpf: "529.982.247-25" },
    { id: "b", nome_completo: "Maria Oliveira" },
    { id: "c", nome_completo: "João Pedro Santos" },
  ];
  assert.equal(adivinharPassageiro("passaporte_maria_silva.pdf", pax), "a");
  assert.equal(adivinharPassageiro("seguro joao santos.pdf", pax), "c");
  assert.equal(adivinharPassageiro("doc 52998224725.pdf", pax), "a");
  assert.equal(adivinharPassageiro("passaporte_maria.pdf", pax), null, "só o 1º nome não basta");
  assert.equal(adivinharPassageiro("silva.pdf", pax), null);
});

test("descrição do anexo: marcadores funcionais do sistema antigo", () => {
  assert.equal(descricaoDoAnexo(t("passaporte")), "Passaporte — prontidão");
  assert.equal(descricaoDoAnexo(t("ingresso-mp")), "Ingresso Machu Picchu — prontidão");
  assert.equal(descricaoDoAnexo(t("exp-lider")), "Documento do líder");
  assert.equal(descricaoDoAnexo(t("voucher-pax"), "  Transfer aeroporto "), "Transfer aeroporto");
  assert.equal(descricaoDoAnexo(t("voucher-pax"), ""), null);
  assert.equal(descricaoDoAnexo(t("ingresso"), "Ingresso Machu Picchu extra"), "Bilhete: Ingresso Machu Picchu extra", "não pode virar o marcador do requisito");
  assert.equal(descricaoDoAnexo(t("exp-hospedagem")), null);
});

test("plano: passaporte é da PESSOA (linha do passageiro), com validade", () => {
  const p = planoDoAnexo({ tipo: t("passaporte"), inst: null, arquivoId: "f1", validade: "2031-05-01" });
  assert.deepEqual(p.passageiro, { passaporte_arquivo_id: "f1", validade_passaporte: "2031-05-01" });
  assert.equal(p.requisito, null);
  assert.equal(planoDoAnexo({ tipo: t("passaporte"), inst: null, arquivoId: "f1", validade: "lixo" }).passageiro?.validade_passaporte, undefined);
});

test("plano: aéreo/seguro/vacina com anexo = Aprovado; Dispensado não muda", () => {
  const a = planoDoAnexo({ tipo: t("seguro"), inst: { status: "Pendente", arquivo_id: null, validade: null }, arquivoId: "f2" });
  assert.deepEqual(a.requisito, { arquivo_id: "f2", status: "Aprovado" });
  assert.equal(a.criarInstancia, false);
  const d = planoDoAnexo({ tipo: t("seguro"), inst: { status: "Dispensado", arquivo_id: null, validade: null }, arquivoId: "f2" });
  assert.deepEqual(d.requisito, { arquivo_id: "f2" });
  const v = planoDoAnexo({ tipo: t("vacina"), inst: null, arquivoId: "f3", validade: "2040-01-01" });
  assert.equal(v.criarInstancia, true);
  assert.equal(v.vacina, true);
  assert.deepEqual(v.requisito, { arquivo_id: "f3", status: "Aprovado", validade: "2040-01-01" });
});

test("plano: vários por pessoa — o 1º vira comprovante, os seguintes só entram na pasta", () => {
  const p = planoDoAnexo({ tipo: t("aereo-int"), inst: { status: "Aprovado", arquivo_id: "f0", validade: null }, arquivoId: "f9" });
  assert.equal(p.requisito, null);
  const q = planoDoAnexo({ tipo: t("ingresso-mp"), inst: { status: "Pendente", arquivo_id: null, validade: null }, arquivoId: "f9" });
  assert.deepEqual(q.requisito, { arquivo_id: "f9", status: "Enviado" });
});

test("plano: visto/RG = Enviado (alguém confere); contrato só marca assinado se pedido", () => {
  assert.deepEqual(planoDoAnexo({ tipo: t("visto"), inst: { status: "Reprovado", arquivo_id: "x", validade: null }, arquivoId: "f4" }).requisito, { arquivo_id: "f4", status: "Enviado" });
  assert.deepEqual(planoDoAnexo({ tipo: t("visto"), inst: { status: "Aprovado", arquivo_id: "x", validade: null }, arquivoId: "f4" }).requisito, { arquivo_id: "f4" });
  assert.deepEqual(planoDoAnexo({ tipo: t("contrato"), inst: null, arquivoId: "f5", contratoAssinado: true }).passageiro, { contrato_assinado: true });
  assert.equal(planoDoAnexo({ tipo: t("contrato"), inst: null, arquivoId: "f5", contratoAssinado: false }).passageiro, null);
  const o = planoDoAnexo({ tipo: t("cartao-embarque"), inst: null, arquivoId: "f6" });
  assert.deepEqual([o.passageiro, o.requisito, o.criarInstancia], [null, null, false]);
});

test("teto do Ingresso Machu Picchu (2 por pessoa)", () => {
  assert.equal(passouDoTeto(t("ingresso-mp"), 1, 1), null);
  assert.match(passouDoTeto(t("ingresso-mp"), 2, 1) ?? "", /no máximo 2/);
  assert.equal(passouDoTeto(t("seguro"), 9, 9), null);
});

test("estado da célula a partir da checagem da prontidão", () => {
  const c = (semaforo: ChecagemLite["semaforo"], detalhe: string): ChecagemLite => ({ tipo: "X", semaforo, detalhe, bloqueia_embarque: true });
  assert.deepEqual(estadoDaChecagem(c("ok", "Aprovado")), { estado: "ok", grave: false });
  assert.deepEqual(estadoDaChecagem(c("ok", "Dispensado")), { estado: "dispensado", grave: false });
  assert.deepEqual(estadoDaChecagem(c("bloqueio", "Falta anexar o documento")), { estado: "falta", grave: true });
  assert.deepEqual(estadoDaChecagem(c("atencao", "Vencido em 2026-01-01")), { estado: "validade", grave: false });
  assert.deepEqual(estadoDaChecagem(c("bloqueio", "Vence em 2027-01-01 (antes do retorno) · documento anexado")), { estado: "validade", grave: true });
  assert.deepEqual(estadoDaChecagem(c("bloqueio", "Válido até 2030-01-01 · falta anexar o passaporte")), { estado: "falta", grave: true });
  assert.deepEqual(estadoDaChecagem(c("na", "Não requer")), { estado: "na", grave: false });
});

test("matriz de controle: colunas do destino (sem Dados Pessoais) + info; resumo e filtros", () => {
  const pax = [
    { id: "a", nome_completo: "Ana Lima", passaporte_arquivo_id: "pp" },
    { id: "b", nome_completo: "Bruno Reis", passaporte_arquivo_id: null },
  ];
  const ch = (tipo: string, semaforo: ChecagemLite["semaforo"], detalhe: string): ChecagemLite => ({ tipo, semaforo, detalhe, bloqueia_embarque: true });
  const checagens = new Map<string, ChecagemLite[]>([
    ["a", [ch("Passaporte", "ok", "Válido · documento anexado"), ch("Dados Pessoais", "ok", ""), ch("Seguro", "ok", "Aprovado")]],
    ["b", [ch("Passaporte", "bloqueio", "Sem passaporte cadastrado · falta anexar o passaporte"), ch("Dados Pessoais", "bloqueio", ""), ch("Seguro", "atencao", "Vencido em 2026-01-01")]],
  ]);
  const arquivos = [
    { id: "s1", passageiro_id: "a", categoria: "Seguros" as const, descricao: "Seguro — prontidão" },
    { id: "s2", passageiro_id: "a", categoria: "Seguros" as const, descricao: null },
    { id: "c1", passageiro_id: "a", categoria: "Cartão de embarque" as const, descricao: null },
    { id: "pp", passageiro_id: "a", categoria: "Documentos pessoais" as const, descricao: "Passaporte — prontidão" },
  ];
  const m = montarControleDocs({ pax, checagens, arquivos });
  assert.deepEqual(m.colunas, ["Passaporte", "Seguro", "Cartão de embarque", "Vouchers"]);
  const [a, b] = m.linhas;
  assert.equal(a.celulas.Seguro.arquivos, 1, "só o marcado como prontidão conta pro requisito");
  assert.equal(a.celulas["Cartão de embarque"].estado, "ok");
  assert.equal(a.celulas.Vouchers.estado, "na");
  assert.equal(b.celulas.Passaporte.estado, "falta");
  assert.equal(b.celulas.Seguro.estado, "validade");
  assert.deepEqual([a.faltas, b.faltas, b.validades], [0, 1, 1]);
  const r = resumoControle(m.linhas);
  assert.deepEqual([r.pax, r.completos, r.faltas, r.validades, r.porColuna.Seguro], [2, 1, 1, 1, 1]);
  assert.deepEqual(filtrarControle(m.linhas, "pendentes").map((l) => l.paxId), ["b"]);
  assert.deepEqual(filtrarControle(m.linhas, "completos").map((l) => l.paxId), ["a"]);
  assert.deepEqual(filtrarControle(m.linhas, "todos", "bruno").map((l) => l.paxId), ["b"]);
  assert.deepEqual(filtrarControle(m.linhas, "todos", "", "Seguro").map((l) => l.paxId), ["b"]);
  assert.deepEqual(arquivosDaCelula("Passaporte", pax[0], arquivos).map((x) => x.id), ["pp"]);
  assert.equal(arquivosDoDocumento("Passaporte", { id: "z", nome_completo: "Z", passaporte_arquivo_id: "de-outra-exp" }, []), 1);
});

test("prévia do ExpedAmigo: avisos de liberação e senha", () => {
  const base = { liberado: true, status_reserva: "Confirmado", expedicao_cancelada: false, tem_cpf: true, tem_senha: true };
  assert.deepEqual(avisosDaPrevia(base).map((a) => a.tom), ["ok"]);
  assert.match(avisosDaPrevia({ ...base, liberado: false })[0].texto, /NÃO liberado/);
  assert.match(avisosDaPrevia({ ...base, tem_senha: false })[0].texto, /senha/);
  assert.match(avisosDaPrevia({ ...base, tem_cpf: false })[0].texto, /CPF/);
  assert.equal(avisosDaPrevia({ ...base, status_reserva: "Cancelado" })[0].tom, "erro");
});
