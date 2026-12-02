// IA de atendimento: saber parar + ritmo de gente (api/_iaRitmo.js, 02/12/2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { clienteEncerrando, soEncerramento, tempoDeDigitar, pausaAntesDoPrimeiro, pausaEntreBaloes } from "../api/_iaRitmo.js";

test("só encerramento: agradecimento, ok, tchau, emoji", () => {
  for (const t of ["Obrigada!", "ok", "Ok obrigado", "valeu 👍", "👍", "🙏🏻", "blz, valeu", "Muito obrigada pela atenção", "tá bom, obrigado", "show", "kkkk valeu", "Combinado!", "tchau, até mais", "obg"]) {
    assert.equal(soEncerramento(t), true, t);
  }
});

test("não é encerramento: pergunta, recomeço, decisão em aberto, conteúdo", () => {
  for (const t of ["ok, e quanto fica pra 2 pessoas?", "obrigada! tem data em março?", "bom dia", "boa tarde, tudo bem?", "vou pensar", "te aviso", "Oi", "sim, pode ser terça às 15h", "meu email é ana@x.com", "[mandou um arquivo/foto]", "ok mas achei caro"]) {
    assert.equal(soEncerramento(t), false, t);
  }
});

test("cliente encerrando: só quando a nossa última não fez pergunta", () => {
  const fechou = [
    { papel: "cliente", texto: "quero saber da Islândia" },
    { papel: "ia", texto: "Perfeito! Fica marcado quinta às 15h com o especialista 😊" },
    { papel: "cliente", texto: "Obrigada!\n🙏" },
  ];
  assert.equal(clienteEncerrando(fechou), true);

  const perguntamos = [
    { papel: "ia", texto: "Te mando o roteiro completo por aqui?" },
    { papel: "cliente", texto: "ok" },
  ];
  assert.equal(clienteEncerrando(perguntamos), false, '"ok" depois de pergunta é resposta');

  assert.equal(clienteEncerrando([{ papel: "cliente", texto: "ok" }]), false, "sem conversa ainda: não é fim");
  assert.equal(clienteEncerrando([{ papel: "ia", texto: "Fico à disposição!" }, { papel: "cliente", texto: "obrigado, e o seguro está incluso?" }]), false);
});

test("pausas: crescem com o texto, com piso e teto", () => {
  assert.equal(tempoDeDigitar("oi", 0.5), 2500);
  assert.ok(tempoDeDigitar("a".repeat(60), 0.5) > tempoDeDigitar("a".repeat(20), 0.5));
  assert.equal(tempoDeDigitar("a".repeat(2000), 1), 14000);
  assert.equal(pausaAntesDoPrimeiro("a".repeat(40), 60_000, 0.5), 0, "pensou muito: manda já");
  assert.ok(pausaAntesDoPrimeiro("a".repeat(40), 1000, 0.5) > 0);
  const p = pausaEntreBaloes("Qual mês fica melhor pra você?", 0.5);
  assert.ok(p >= 3000 && p <= 16000, String(p));
});
