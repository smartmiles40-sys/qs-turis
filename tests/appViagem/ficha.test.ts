// Testes da regra pura "o que falta na ficha" do app do viajante (src/lib/appViagem/tipos.ts),
// espelho de _app_ficha() da migration 0440.
// Rodar: npx tsx --test tests/appViagem/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAMPOS_SAUDE, SAUDE_OBRIGATORIAS, destinoDoCampo, faltaDaFichaApp, faltaNaFicha, itensDaFicha, motivoValidade,
  pctFicha, saudeRespondida, somarMesesISO, type EntradaFalta, type Ficha, type Saude,
} from "../../src/lib/appViagem/tipos.ts";
import { calcularCompletude } from "../../src/rel/clientes/ficha/regras.ts";

const HOJE = "2026-12-01";
const saudeOk: Saude = Object.fromEntries(SAUDE_OBRIGATORIAS.map((k) => [k, "Não"]));

function completa(): EntradaFalta {
  return {
    pessoa: {
      nome: "Maria Souza", cpf: "12345678909", nascimento: "1980-05-10", telefone: "5585999990000", email: "m@x.com",
      passaporte: "FZ123456", passaporte_validade: "2030-01-01", foto_passaporte_enviada: true,
      endereco: { cep: "60000-000", rua: "Rua A", cidade: "Fortaleza" },
    },
    perfil: { contato_emergencia_nome: "João", contato_emergencia_fone: "85999990000", camiseta: "M", saude: saudeOk },
    exigeCamiseta: true,
    volta: "2027-04-11",
  };
}

test("ficha completa não falta nada e dá 100%", () => {
  assert.deepEqual(faltaNaFicha(completa(), HOJE), []);
  assert.equal(pctFicha(completa(), HOJE), 100);
});

test("ficha vazia: falta tudo, na ordem do banco", () => {
  const e: EntradaFalta = {
    pessoa: { nome: "Maria", cpf: null, nascimento: null, telefone: " ", email: null, passaporte: null, passaporte_validade: null,
      foto_passaporte_enviada: false, endereco: { cep: null, rua: null, cidade: null } },
    perfil: { contato_emergencia_nome: null, contato_emergencia_fone: null, camiseta: null, saude: null },
    exigeCamiseta: true, volta: null,
  };
  assert.deepEqual(faltaNaFicha(e, HOJE), [
    "nome", "cpf", "nascimento", "telefone", "email", "passaporte", "passaporte_validade", "doc_passaporte",
    "endereco", "emergencia", "camiseta", "saude",
  ]);
  assert.equal(pctFicha(e, HOJE), 0);
});

test("camiseta só é cobrada quando exige (expedição)", () => {
  const e = completa();
  e.perfil.camiseta = null;
  assert.deepEqual(faltaNaFicha(e, HOJE), ["camiseta"]);
  e.exigeCamiseta = false;
  assert.deepEqual(faltaNaFicha(e, HOJE), []);
  assert.equal(itensDaFicha(e, HOJE).some((i) => i.chave === "camiseta"), false);
});

test("regra dos 6 meses usa a volta DESTA viagem", () => {
  const e = completa();
  e.volta = "2027-04-11";
  e.pessoa.passaporte_validade = "2027-09-30"; // < 11/10/2027
  const item = itensDaFicha(e, HOJE).find((i) => i.chave === "passaporte_validade")!;
  assert.equal(item.ok, false);
  assert.equal(item.motivo, "Vence menos de 6 meses depois da volta da viagem");
  e.pessoa.passaporte_validade = "2027-10-11"; // exatamente 6 meses: serve
  assert.deepEqual(faltaNaFicha(e, HOJE), []);
});

test("passaporte vencido e viagem passada", () => {
  assert.equal(motivoValidade("2026-11-30", "2027-01-10", HOJE), "Vencido");
  assert.equal(motivoValidade("2027-03-01", "2025-01-10", HOJE), "Vence em menos de 6 meses"); // viagem já passou: base = hoje
  assert.equal(motivoValidade("2027-06-01", "2025-01-10", HOJE), null);
  assert.equal(motivoValidade(null, "2027-01-10", HOJE), null);
});

test("somarMesesISO igual ao Postgres (+ interval '6 months')", () => {
  assert.equal(somarMesesISO("2026-08-31", 6), "2027-02-28");
  assert.equal(somarMesesISO("2027-08-31", 6), "2028-02-29");
  assert.equal(somarMesesISO("2026-12-15", 1), "2027-01-15");
});

test("saúde: todas as obrigatórias respondidas; gravidez não conta", () => {
  assert.equal(saudeRespondida(saudeOk), true);
  assert.equal(saudeRespondida({ ...saudeOk, ronca_cpap: "" }), false);
  assert.equal(saudeRespondida(null), false);
  assert.equal(SAUDE_OBRIGATORIAS.includes("gravidez" as never), false);
  for (const k of SAUDE_OBRIGATORIAS) assert.ok((CAMPOS_SAUDE as readonly string[]).includes(k), k);
});

test("emergência precisa de nome E telefone; endereço precisa de cep, rua e cidade", () => {
  const e = completa();
  e.perfil.contato_emergencia_fone = "";
  e.pessoa.endereco.cidade = null;
  assert.deepEqual(faltaNaFicha(e, HOJE), ["endereco", "emergencia"]);
});

test("mesma decisão que calcularCompletude (regras da ficha do Rel)", () => {
  const casos: EntradaFalta[] = [completa(), (() => { const e = completa(); e.pessoa.cpf = null; e.perfil.saude = {}; return e; })(),
    (() => { const e = completa(); e.pessoa.passaporte_validade = "2027-05-01"; e.pessoa.foto_passaporte_enviada = false; return e; })()];
  for (const e of casos) {
    const rel = calcularCompletude({
      nome: e.pessoa.nome, cpf: e.pessoa.cpf, nascimento: e.pessoa.nascimento, telefone: e.pessoa.telefone, email: e.pessoa.email,
      passaporte: e.pessoa.passaporte, passaporte_validade: e.pessoa.passaporte_validade, endereco: e.pessoa.endereco,
      emergenciaNome: e.perfil.contato_emergencia_nome, emergenciaFone: e.perfil.contato_emergencia_fone, camiseta: e.perfil.camiseta,
      saudeRespondida: saudeRespondida(e.perfil.saude), semFoto: !e.pessoa.foto_passaporte_enviada, voltaReferencia: e.volta,
    }, HOJE);
    assert.deepEqual(faltaNaFicha(e, HOJE), rel.falta.map((i) => i.chave));
  }
});

test("faltaDaFichaApp lê o JSON que o banco devolve", () => {
  const e = completa();
  const f = {
    cliente_id: "x", exige_camiseta: false, itens: [], falta: [], pct: 0,
    pessoa: { ...e.pessoa, rg: null, endereco: { ...e.pessoa.endereco, numero: null, complemento: null, bairro: null, estado: null } },
    perfil: { ...e.perfil, saude: {}, nome_passaporte: null, sexo: null, nacionalidade: null, contato_emergencia_vinculo: null,
      restricoes_alimentares: null, profissao: null, instagram: null, pref_marcar_assento: null, pref_upgrade_classe: null,
      ja_viajou_internacional: null, paises_visitados: null, milhas: [] },
    viagem: { quarto_desejado: null, dividir_quarto_com: null, condicoes_medicas: null },
  } satisfies Ficha;
  assert.deepEqual(faltaDaFichaApp(f, "2027-01-02", HOJE), ["saude"]);
});

test("destinoDoCampo separa pessoa / perfil / viagem", () => {
  assert.equal(destinoDoCampo("cpf"), "pessoa");
  assert.equal(destinoDoCampo("endereco_cep"), "pessoa");
  assert.equal(destinoDoCampo("saude"), "perfil");
  assert.equal(destinoDoCampo("camiseta"), "perfil");
  assert.equal(destinoDoCampo("quarto_desejado"), "viagem");
  assert.equal(destinoDoCampo("nome"), null); // nome do passaporte não muda pelo app
  assert.equal(destinoDoCampo("senha"), null);
});
