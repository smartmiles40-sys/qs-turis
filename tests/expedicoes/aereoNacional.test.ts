// Aéreo Nacional (porte do antigo 1ba3125/c1cfbab): obrigatório, mas só bloqueia quem
// NÃO é da cidade de São Paulo; quem precisa só fica ok com o voucher anexado.
import { test } from "node:test";
import assert from "node:assert/strict";
import { avaliarProntidao, ehDaCidadeDeSaoPaulo } from "../../src/expedicoes/lib/prontidao/regras.ts";

const exp = { data_embarque: "2027-05-01", data_retorno: "2027-05-15" };
const pax = (cidade: string | null) => ({
  id: "p1", tipo: "Pagante", cpf: "1", data_nascimento: "1990-01-01", nome_completo: "Fulana",
  passaporte: "X", validade_passaporte: "2030-01-01", passaporte_arquivo_id: "a", contrato_assinado: true,
  endereco_cidade: cidade,
}) as never;
const req = (status: string, arquivo_id: string | null = null) => ({
  id: "r1", tipo: "Aéreo Nacional", descricao: "d", status, obrigatoriedade: "Obrigatório",
  bloqueia_embarque: true, validade: null, arquivo_id,
}) as never;
const nacional = (cidade: string | null, reqs: never[]) =>
  avaliarProntidao({ passageiro: pax(cidade), expedicao: exp, destino: "Japão", requisitos: reqs })
    .checagens.find((c) => c.tipo === "Aéreo Nacional")!;

test("cidade de São Paulo (com/sem acento, caixa) não precisa", () => {
  assert.equal(ehDaCidadeDeSaoPaulo("São Paulo"), true);
  assert.equal(ehDaCidadeDeSaoPaulo("  sao paulo "), true);
  assert.equal(ehDaCidadeDeSaoPaulo("SÃO PAULO"), true);
  assert.equal(ehDaCidadeDeSaoPaulo("São Paulo do Potengi"), false);
  assert.equal(ehDaCidadeDeSaoPaulo(null), false);
  assert.equal(nacional("São Paulo", []).semaforo, "na");
});

test("fora de SP: sem instância bloqueia; pendente sem voucher bloqueia; voucher anexado = ok", () => {
  assert.equal(nacional("Fortaleza", []).semaforo, "bloqueio");
  assert.equal(nacional(null, [req("Pendente")]).semaforo, "bloqueio", "sem cidade = assume que precisa");
  assert.equal(nacional("Fortaleza", [req("Pendente", "arq")]).semaforo, "ok");
  assert.equal(nacional("Fortaleza", [req("Aprovado")]).semaforo, "bloqueio", "status sozinho não basta, precisa do voucher");
});

test("Dispensado libera qualquer um", () => {
  const c = nacional("Fortaleza", [req("Dispensado")]);
  assert.equal(c.semaforo, "ok");
  assert.equal(c.detalhe, "Dispensado");
});
