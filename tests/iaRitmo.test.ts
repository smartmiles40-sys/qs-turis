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

// ── Contexto: nova × em andamento × retomando ──
import { situacaoDaConversa, marcaDePausa, haQuanto } from "../api/_iaRitmo.js";
import { contextoDoLead } from "../api/_iaAtendVivo.js";

const em = (h: number) => new Date(Date.UTC(2026, 10, 20, 12) + h * 3600_000).toISOString();

test("situação: nova, em andamento e retomando", () => {
  assert.equal(situacaoDaConversa([{ direction: "in", sent_at: em(0) }]).tipo, "nova");
  assert.equal(situacaoDaConversa([{ direction: "in", sent_at: em(0) }, { direction: "out", sent_at: em(0.1) }, { direction: "in", sent_at: em(0.5) }]).tipo, "andamento");
  const r = situacaoDaConversa([{ direction: "in", sent_at: em(0) }, { direction: "out", sent_at: em(1) }, { direction: "in", sent_at: em(73) }, { direction: "in", sent_at: em(73.01) }]);
  assert.equal(r.tipo, "retomando");
  assert.equal(haQuanto(r.pausaMs), "há 3 dias");
  // falou, ninguém respondeu, voltou dias depois
  const s = situacaoDaConversa([{ direction: "in", sent_at: em(0) }, { direction: "in", sent_at: em(50) }]);
  assert.equal(s.tipo, "retomando");
  assert.equal(s.semResposta, true);
});

test("marca de pausa só depois de 12 h e não atrapalha o 'obrigada'", () => {
  assert.equal(marcaDePausa(2 * 3600_000), "");
  assert.equal(marcaDePausa(5 * 24 * 3600_000), "(mensagem mandada 5 dias depois da anterior)\n");
  assert.equal(clienteEncerrando([{ papel: "ia", texto: "Fico à disposição!" }, { papel: "cliente", texto: "(mensagem mandada 2 dias depois da anterior)\nobrigada!" }]), true);
});

test("contexto do lead: retomada com reunião que o cliente faltou", () => {
  const t = contextoDoLead({
    nomeLead: "Ana", nomeSdr: "Mariana",
    msgs: [{ direction: "in", sent_at: em(0) }, { direction: "out", sent_at: em(1) }, { direction: "in", sent_at: em(200) }],
    reunioes: [{ status: "no_show", scheduled_at: em(30) }],
  });
  assert.match(t, /RETOMANDO/);
  assert.match(t, /há 8 dias/);
  assert.match(t, /o cliente não apareceu/);
  assert.match(contextoDoLead({ nomeLead: "", nomeSdr: "Mariana", msgs: [{ direction: "in", sent_at: em(0) }] }), /conversa NOVA/);
});

// ── Voz fiel: respostas reais parecidas + hábitos (0451) ──
import { blocoParecidos, montarPrompt } from "../api/_iaAtend.js";

test("bloco de respostas parecidas: cada balão separado, sem bloco quando vazio", () => {
  assert.equal(blocoParecidos("Yanca", []), "");
  const t = blocoParecidos("Yanca", [
    { cliente: "Oi [nome]", resposta: ["Oiie [nome], tudo bem ?", "Qual seria o seu interesse ?"], abertura: true, retomada: false },
  ]);
  assert.match(t, /COMO YANCA RESPONDEU DE VERDADE/);
  assert.match(t, /1ª resposta da conversa/);
  assert.match(t, /Yanca: \["Oiie \[nome\], tudo bem \?","Qual seria o seu interesse \?"\]/);
});

test("prompt leva hábitos e respostas parecidas", () => {
  const p = montarPrompt({
    config: { regras_base: "regras", metodo: "método" },
    sdr: { name: "Mariana" },
    perfil: { metricas: { mensagens: 10, habitos: { turnos: 100, baloes_1: 71, baloes_2: 22, baloes_3mais: 7, pct_ponto_final: 1, pct_exclamacao: 9, pct_pra: 1, pct_vc: 0, abreviacoes: [] } } },
    licoes: [], ficha: {},
    parecidos: [{ cliente: "Quanto custa em duplo?", resposta: ["O valor seria por pessoa"] }],
  });
  assert.match(p, /1 balão em 71%/);
  assert.match(p, /quase nunca põe ponto final/);
  assert.match(p, /escreve "você" por extenso/);
  assert.match(p, /O valor seria por pessoa/);
});

// ── Qualificação mínima antes de agendar (02/12) ──
import { faltaParaAgendar, produtoDaFicha, resumoParaCloser, executarFerramenta } from "../api/_iaAtend.js";

const fichaOk = { destino_interesse: "Japão 2027", produto: "expedicao", pessoas: "2, casal", momento: "outubro", orcamento: "faixa faz sentido" };

test("falta pra agendar: lista o que o especialista ainda não sabe", () => {
  assert.equal(faltaParaAgendar({}).length, 5);
  assert.deepEqual(faltaParaAgendar({ ...fichaOk, orcamento: "" }), ["se a faixa de investimento faz sentido pra ele (já falou do valor?)"]);
  assert.equal(faltaParaAgendar(fichaOk).length, 0);
  assert.equal(produtoDaFicha({ produto: "Pacote personalizado" }), "pacote");
  assert.equal(produtoDaFicha({ produto: "expedição em grupo" }), "expedicao");
  assert.match(resumoParaCloser(fichaOk) || "", /Quantas pessoas: 2, casal/);
});

test("ver_horarios e agendar recusam sem qualificação", async () => {
  const r = await executarFerramenta("ver_horarios", {}, { modo: "simulacao", ficha: { destino_interesse: "Japão" } });
  assert.equal(r.ok, false);
  assert.ok(r.falta.length === 4);
  const a = await executarFerramenta("agendar_reuniao", { opcao_id: "x" }, { modo: "simulacao", ficha: {}, opcoes: ["x"] });
  assert.equal(a.ok, false);
  assert.match(a.erro, /qualificar/);
  const semEmail = await executarFerramenta("agendar_reuniao", { opcao_id: "x" }, { modo: "simulacao", ficha: fichaOk, opcoes: ["x"] });
  assert.match(semEmail.erro, /e-mail/);
});

test("prompt mostra o que falta antes de oferecer horário", () => {
  const p = montarPrompt({ config: { regras_base: "", metodo: "" }, sdr: { name: "Mariana" }, perfil: null, licoes: [], ficha: { destino_interesse: "Peru" } });
  assert.match(p, /Ainda falta saber: se é expedição em grupo/);
  const ok = montarPrompt({ config: { regras_base: "", metodo: "" }, sdr: { name: "Mariana" }, perfil: null, licoes: [], ficha: fichaOk });
  assert.match(ok, /pode oferecer horário/);
});
