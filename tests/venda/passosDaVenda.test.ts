// 07/12 (Bruno: "subir vendas tem que ser igual ao do comercial. O mesmo processo que for
// feito por um seja para todos"): os 3 passos são UMA regra (src/venda/passosDaVenda.ts),
// usada pelo cartão do closer e pelo painel da venda de Ops/Rel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { areaDoCancelamento, passosDaVenda, statusDosContratos, vendaEncerrada, type SituacaoDaVenda } from "../../src/venda/passosDaVenda.ts";

const chamadas: string[] = [];
const acoes = {
  abrirEntrada: () => chamadas.push("entrada"),
  abrirConsolidar: () => chamadas.push("consolidar"),
  irParaContrato: () => chamadas.push("contrato"),
};
const sit = (s: Partial<SituacaoDaVenda> = {}): SituacaoDaVenda => ({ vendaEstado: "negociacao", temEntrada: false, statusContrato: null, ...s });
const resumo = (s: Partial<SituacaoDaVenda>) => passosDaVenda(sit(s), acoes).map((p) => `${p.feito ? "✓" : "·"} ${p.estado}${p.botao?.primario ? " *" : ""}`);

test("venda nova: os 3 passos pendentes, o passo 1 em destaque", () => {
  const p = passosDaVenda(sit({ vendaEstado: null }), acoes);
  assert.deepEqual(p.map((x) => x.titulo), ["Receber o 1º pagamento", "Enviar o contrato", "Lançar venda"]);
  assert.deepEqual(resumo({ vendaEstado: null }), ["· Pendente", "· Não enviado *", "· Pendente *"]);
  assert.equal(p[0].botao, undefined);
});

test("Pix lançado (expedição reserva a vaga) → passo 1 feito", () => {
  assert.deepEqual(resumo({ vendaEstado: "reservada" }), ["✓ Vaga reservada", "· Não enviado *", "· Pendente *"]);
  assert.deepEqual(resumo({ temEntrada: true }), ["✓ Pagamento registrado", "· Não enviado *", "· Pendente *"]);
  assert.equal(passosDaVenda(sit({ temEntrada: true }), acoes)[0].botao?.rotulo, "Corrigir");
});

test("contrato: enviado / cliente abriu / assinado / recusado", () => {
  assert.equal(passosDaVenda(sit({ statusContrato: "enviado" }), acoes)[1].estado, "Enviado");
  assert.equal(passosDaVenda(sit({ statusContrato: "visualizado" }), acoes)[1].estado, "Cliente abriu");
  const ass = passosDaVenda(sit({ statusContrato: "assinado" }), acoes)[1];
  assert.equal(ass.estado, "Assinado"); assert.equal(ass.feito, true); assert.equal(ass.botao?.rotulo, "Ver contrato");
  const rec = passosDaVenda(sit({ statusContrato: "recusado" }), acoes)[1];
  assert.equal(rec.estado, "Recusado"); assert.equal(rec.feito, false); assert.equal(rec.tom, "aviso");
});

test("consolidada: tudo do passo 1 e 3 feito, sem botão no passo 1", () => {
  const p = passosDaVenda(sit({ vendaEstado: "consolidada", statusContrato: "assinado" }), acoes);
  assert.deepEqual(p.map((x) => x.feito), [true, true, true]);
  assert.equal(p[0].botao, undefined);
  assert.equal(p[2].botao?.rotulo, "Corrigir a venda");
  // closer: consolidada pelo cartão (consolidada_em) e pré-venda contam igual
  assert.equal(passosDaVenda(sit({ consolidada: true }), acoes)[2].feito, true);
  assert.equal(passosDaVenda(sit({ preVenda: true }), acoes)[0].feito, true);
});

test("os botões chamam a ação certa", () => {
  chamadas.length = 0;
  // 13/12: sem pagamento ainda, o passo 1 não tem botão (o GERAR PIX fica no bloco Pagamentos).
  passosDaVenda(sit(), acoes).forEach((x) => x.botao?.onClick());
  assert.deepEqual(chamadas, ["contrato", "consolidar"]);
  chamadas.length = 0;
  passosDaVenda(sit({ pagoNoQs: 100 }), acoes)[0].botao?.onClick();
  assert.deepEqual(chamadas, ["entrada"]);
});

test("o cartão do closer dá o MESMO resultado de antes (passosDoFechamento traduz o cartão)", () => {
  // Mesma tabela que o cartão usava: (consolidada_em, pre_venda_em, status_contrato, estado da venda, temEntrada).
  const casos: [Partial<SituacaoDaVenda>, string[]][] = [
    [{ vendaEstado: null }, ["· Pendente", "· Não enviado *", "· Pendente *"]],
    [{ preVenda: true, statusContrato: "enviado" }, ["✓ Pagamento registrado", "✓ Enviado", "· Pendente *"]],
    [{ consolidada: true, statusContrato: "assinado" }, ["✓ Feito", "✓ Assinado", "✓ Consolidada"]],
  ];
  for (const [s, esperado] of casos) assert.deepEqual(resumo(s), esperado);
});

const k = (status: string, criado_em: string, venda_pessoa_id: string | null = null) => ({ status, criado_em, venda_pessoa_id });

test("status do contrato da venda — contrato único (mesma regra do cartão)", () => {
  assert.equal(statusDosContratos([]), null);
  assert.equal(statusDosContratos([k("erro", "2026-12-07T10:00Z")]), null, "só erro não muda nada");
  assert.equal(statusDosContratos([k("gerando", "2026-12-07T10:00Z")]), null, "gerando não conta");
  assert.equal(statusDosContratos([k("enviado", "2026-12-07T10:00Z")]), "enviado");
  // o mais novo que vale ganha; o cancelado antigo não atrapalha
  assert.equal(statusDosContratos([k("cancelado", "2026-12-07T09:00Z"), k("assinado", "2026-12-07T11:00Z")]), "assinado");
  // reenviou: o novo (enviado) vale, o antigo foi cancelado
  assert.equal(statusDosContratos([k("visualizado", "2026-12-07T12:00Z"), k("cancelado", "2026-12-07T09:00Z")]), "visualizado");
  assert.equal(statusDosContratos([k("cancelado", "2026-12-07T09:00Z")]), "cancelado");
});

test("status do contrato da venda — um por pessoa (resumo igual ao contrato_resumo_cartao)", () => {
  const A = "vp-a", B = "vp-b", C = "vp-c";
  // alguém pendente → enviado
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T10:00Z", A), k("enviado", "2026-12-07T10:01Z", B)]), "enviado");
  // todos os pendentes já abriram → visualizado
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T10:00Z", A), k("visualizado", "2026-12-07T10:01Z", B)]), "visualizado");
  // ninguém pendente e alguém recusou → recusado
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T10:00Z", A), k("recusado", "2026-12-07T10:01Z", B)]), "recusado");
  // todos assinaram → assinado
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T10:00Z", A), k("assinado", "2026-12-07T10:01Z", B)]), "assinado");
  // o vivo vence o cancelado da mesma pessoa, mesmo sendo mais antigo
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T09:00Z", A), k("cancelado", "2026-12-07T11:00Z", A), k("assinado", "2026-12-07T10:00Z", B)]), "assinado");
  // o contrato "sem pessoa" conta como o do comprador
  assert.equal(statusDosContratos([k("enviado", "2026-12-07T09:00Z", null), k("assinado", "2026-12-07T10:00Z", C)], "vp-comprador"), "enviado");
  assert.equal(statusDosContratos([k("assinado", "2026-12-07T09:00Z", null), k("assinado", "2026-12-07T10:00Z", C)], C), "assinado");
  // só gerando/erro → nada
  assert.equal(statusDosContratos([k("gerando", "2026-12-07T10:00Z", A), k("erro", "2026-12-07T10:01Z", B)]), null);
  // nada vivo → cancelado
  assert.equal(statusDosContratos([k("cancelado", "2026-12-07T10:00Z", A)]), "cancelado");
});

test("venda cancelada não tem passo a passo; área do cancelamento de quem sobe", () => {
  assert.equal(vendaEncerrada("cancelada"), true);
  assert.equal(vendaEncerrada("consolidada"), false);
  assert.equal(vendaEncerrada(null), false);
  assert.equal(areaDoCancelamento("ops"), "operacional");
  assert.equal(areaDoCancelamento("rel"), "relacionamento");
  assert.equal(areaDoCancelamento("closer"), "closer");
});

test("13/12: Pix do QS caiu e a venda ainda não registrou → passo 1 pede 'Registrar na venda'", () => {
  const p = passosDaVenda(sit({ pagoNoQs: 1500 }), acoes)[0];
  assert.equal(p.feito, false); assert.equal(p.estado, "Pagamento caiu"); assert.equal(p.botao?.rotulo, "Registrar na venda"); assert.equal(p.botao?.primario, true);
});
