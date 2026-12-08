// Testes da aba "App do viajante" (src/expedicoes/lib/appViajante/secoes.ts) — status de
// cada seção do app a partir da régua 0441, acesso de cada passageiro, leitura das atualizações.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularProntidaoApp, fatosVazios, type FatosApp } from "../../src/expedicoes/lib/prontidaoApp.ts";
import {
  contarDocsPrevia, etapaDaSecao, montarSecoes, paxDoApp, quandoRelativo, resumoSecoes, situacaoAcesso, statusDeItens, type AcessoPax,
} from "../../src/expedicoes/lib/appViajante/secoes.ts";
import { resolverRotaCockpit, ABAS_COCKPIT } from "../../src/expedicoes/lib/cockpit/rota.ts";
import { rotuloLeitura, validarPublicacao } from "../../src/viagem-eventos/regras.ts";

const HOJE = "2026-12-01";
const fatos = (p: Partial<FatosApp> = {}): FatosApp => fatosVazios({
  id: "e1", codigo: "TST", nome: "Teste", tipo: "expedicao", data_embarque: "2027-01-30", data_retorno: "2027-02-08",
  pax_planejados: 20, tem_resp_op: true, pax_ativos: 20, pagantes: 19, lideres: 1, pax_liberados: 20,
  req_obrig_total: 60, req_obrig_ok: 60, quartos: 10, tem_voucher: true, roteiro_total: 10, roteiro_dias_base: 10,
  voos_grupo: 2, info: 3, avisos: 1, ck_total: 74, roteiro_lider_dias: 10, lideres_com_acesso: 1, ...p,
});
const docsOk = { docsExpedicao: 2, docsDoViajante: 1, comprovantes: 0 };
const porId = (s: ReturnType<typeof montarSecoes>) => new Map(s.map((x) => [x.id, x]));

test("statusDeItens: vazio → neutro; tudo ok → ok; nada feito → falta; meio → parcial", () => {
  assert.deepEqual(statusDeItens([]), { status: "neutro", pct: null, faltas: [] });
  assert.equal(statusDeItens([{ ok: true, parcial: 1, peso: 1, falta: null }]).status, "ok");
  const f = statusDeItens([{ ok: false, parcial: 0, peso: 1, falta: "Montar o roteiro" }]);
  assert.equal(f.status, "falta"); assert.equal(f.pct, 0); assert.deepEqual(f.faltas, ["Montar o roteiro"]);
  const p = statusDeItens([{ ok: true, parcial: 1, peso: 1, falta: null }, { ok: false, parcial: 0.5, peso: 1, falta: "x" }]);
  assert.equal(p.status, "parcial"); assert.equal(p.pct, 75);
});

test("expedição completa → todas as seções que contam ficam ✓", () => {
  const s = montarSecoes({ prontidao: calcularProntidaoApp(fatos(), HOJE), pacote: false, previa: docsOk, atualizacoes: 2 });
  assert.deepEqual(s.map((x) => x.id), ["roteiro", "voos", "hospedagem", "info", "documentos", "checklist", "acesso", "atualizacoes"]);
  const r = resumoSecoes(s);
  assert.equal(r.completas, r.contam);
  assert.equal(r.contam, 7);
  assert.deepEqual(r.faltas, []);
  assert.equal(porId(s).get("atualizacoes")?.status, "neutro");
  assert.equal(porId(s).get("atualizacoes")?.resumo, "2 publicadas");
});

test("sem roteiro → Roteiro ✗ com o que falta; sem voos → Voos ✗; 1 voo → ½", () => {
  const s = porId(montarSecoes({ prontidao: calcularProntidaoApp(fatos({ roteiro_total: 0, roteiro_dias_base: 0, voos_grupo: 0 }), HOJE), pacote: false, previa: docsOk, atualizacoes: 0 }));
  assert.equal(s.get("roteiro")?.status, "falta");
  assert.ok(s.get("roteiro")?.faltas.some((f) => /dias sem roteiro/.test(f)));
  assert.equal(s.get("voos")?.status, "falta");
  const um = porId(montarSecoes({ prontidao: calcularProntidaoApp(fatos({ voos_grupo: 1 }), HOJE), pacote: false, previa: docsOk, atualizacoes: 0 }));
  assert.equal(um.get("voos")?.status, "parcial");
  assert.equal(um.get("atualizacoes")?.resumo, "nenhuma ainda");
});

test("hospedagem: expedição edita no rooming; pacote edita nos dias do roteiro", () => {
  const e = porId(montarSecoes({ prontidao: calcularProntidaoApp(fatos({ pax_sem_quarto: 5 }), HOJE), pacote: false, previa: docsOk, atualizacoes: 0 }));
  assert.equal(e.get("hospedagem")?.status, "parcial");
  assert.deepEqual(e.get("hospedagem")?.acoes[0], { tipo: "aba", rotulo: "Editar quartos (rooming)", aba: "logistica", secao: "rooming" });
  const p = porId(montarSecoes({ prontidao: calcularProntidaoApp(fatos({ tipo: "pacote", quartos: 0 }), HOJE), pacote: true, previa: docsOk, atualizacoes: 0 }));
  assert.equal(p.get("hospedagem")?.rotulo, "Hospedagem");
  assert.ok(p.get("hospedagem")?.acoes.every((a) => a.tipo === "gaveta"), "pacote não tem Logística");
});

test("documentos: sem prévia → neutro; nada do grupo → ½; comprovante vira alerta", () => {
  const base = { prontidao: calcularProntidaoApp(fatos(), HOJE), pacote: false, atualizacoes: 0 };
  assert.equal(porId(montarSecoes({ ...base, previa: null })).get("documentos")?.status, "neutro");
  const semGrupo = porId(montarSecoes({ ...base, previa: { docsExpedicao: 0, docsDoViajante: 3, comprovantes: 0 } })).get("documentos");
  assert.equal(semGrupo?.status, "parcial");
  const comp = porId(montarSecoes({ ...base, previa: { docsExpedicao: 1, docsDoViajante: 3, comprovantes: 2 } })).get("documentos");
  assert.equal(comp?.status, "ok");
  assert.ok(comp?.faltas.some((f) => /2 comprovantes de pagamento/.test(f)));
});

test("checklist do viajante e acesso usam a régua (fichas, emergência, requisitos, liberados)", () => {
  const s = porId(montarSecoes({ prontidao: calcularProntidaoApp(fatos({ pax_ficha_incompleta: 4, pax_liberados: 0 }), HOJE), pacote: false, previa: docsOk, atualizacoes: 0 }));
  assert.equal(s.get("checklist")?.status, "parcial");
  assert.equal(s.get("acesso")?.status, "falta");
  assert.deepEqual(s.get("acesso")?.acoes, [{ tipo: "gaveta", rotulo: "Liberar acesso", etapa: "acesso" }]);
});

test("sem régua carregada → tudo neutro, sem quebrar", () => {
  const s = montarSecoes({ prontidao: null, pacote: false, previa: null, atualizacoes: null });
  assert.ok(s.every((x) => x.status === "neutro"));
  assert.equal(resumoSecoes(s).contam, 0);
});

test("contarDocsPrevia separa grupo × viajante e acha comprovantes", () => {
  assert.deepEqual(contarDocsPrevia([
    { fonte: "expedicao", meu: false, tipo: "Vouchers" }, { fonte: "expedicao", meu: true, tipo: "Vistos" },
    { fonte: "rel", meu: true, tipo: "comprovante" }, { fonte: "rel", meu: true, tipo: "bilhete" },
  ]), { docsExpedicao: 1, docsDoViajante: 3, comprovantes: 1 });
  assert.deepEqual(contarDocsPrevia(null), { docsExpedicao: 0, docsDoViajante: 0, comprovantes: 0 });
});

const AGORA = new Date("2026-12-03T15:00:00Z");
const acesso = (p: Partial<AcessoPax> = {}): AcessoPax => ({
  passageiro_id: "p1", tem_ficha: true, liberado_expedamigo: false, app_sessoes_ativas: 0, app_primeiro_acesso: null,
  app_ultimo_acesso: null, amigo_eventos: 0, amigo_ultimo_acesso: null, ...p,
});

test("situacaoAcesso: app novo > portal antigo > liberado > sem acesso", () => {
  assert.deepEqual(situacaoAcesso(acesso({ app_sessoes_ativas: 1, app_primeiro_acesso: "2026-12-01T10:00:00Z", app_ultimo_acesso: "2026-12-03T10:00:00Z" }), false, AGORA),
    { tom: "ok", texto: "No app · hoje" });
  assert.equal(situacaoAcesso(acesso({ app_primeiro_acesso: "2026-11-01T10:00:00Z", app_ultimo_acesso: "2026-11-30T10:00:00Z" }), false, AGORA).tom, "info");
  assert.deepEqual(situacaoAcesso(acesso({ amigo_eventos: 2, amigo_ultimo_acesso: "2026-12-02T10:00:00Z" }), true, AGORA),
    { tom: "info", texto: "Entrou no portal · ontem" });
  assert.deepEqual(situacaoAcesso(acesso({ liberado_expedamigo: true }), true, AGORA), { tom: "warn", texto: "Liberado, nunca entrou" });
  assert.deepEqual(situacaoAcesso(acesso({ tem_ficha: false }), false, AGORA), { tom: "neutro", texto: "Sem ficha de cliente" });
  // sem a 0484: só a liberação
  assert.deepEqual(situacaoAcesso(undefined, true, AGORA), { tom: "warn", texto: "Liberado" });
  assert.deepEqual(situacaoAcesso(undefined, false, AGORA), { tom: "neutro", texto: "Sem acesso" });
});

test("quandoRelativo", () => {
  assert.equal(quandoRelativo(null, AGORA), "");
  assert.equal(quandoRelativo("2026-11-28T15:00:00Z", AGORA), "há 5 dias");
  assert.equal(quandoRelativo("2026-09-01T15:00:00Z", AGORA), "há 3 meses");
});

test("paxDoApp: só Confirmado/Pré-reserva, líder primeiro, depois por nome", () => {
  const l = paxDoApp([
    { id: "1", nome_completo: "Zé", status_reserva: "Confirmado", tipo: "Pagante" },
    { id: "2", nome_completo: "Ana", status_reserva: "Cancelado", tipo: "Pagante" },
    { id: "3", nome_completo: "Bia", status_reserva: "Pré-reserva", tipo: "Pagante" },
    { id: "4", nome_completo: "Líder Lu", status_reserva: "Confirmado", tipo: "Líder" },
    { id: "5", nome_completo: "Caio", status_reserva: "Lead", tipo: "Pagante" },
  ]);
  assert.deepEqual(l.map((p) => p.id), ["4", "3", "1"]);
});

test("etapaDaSecao: links da régua/antigos abrem a gaveta certa", () => {
  assert.equal(etapaDaSecao("app-voos"), "voos");
  assert.equal(etapaDaSecao("docs-lider"), "lider");
  assert.equal(etapaDaSecao("rooming"), null);
  assert.equal(etapaDaSecao(null), null);
});

test("rota: a aba 'portal' se chama App do viajante e aceita ?aba=app", () => {
  assert.equal(ABAS_COCKPIT.find((a) => a.id === "portal")?.rotulo, "App do viajante");
  const r = resolverRotaCockpit({ caminho: "abc", hash: "#ops/expedicoes/abc?aba=app" });
  assert.equal(r.aba, "portal");
  assert.equal(r.normalizar, true);
  const v = resolverRotaCockpit({ caminho: "abc", hash: "#ops/expedicoes/abc?aba=portal&secao=app-voos" });
  assert.equal(v.aba, "portal"); assert.equal(v.secao, "app-voos"); assert.equal(v.normalizar, false);
});

test("atualizações: publicar pra passageiros escolhidos e rótulo de leitura", () => {
  assert.equal(validarPublicacao({ titulo: "Ok", para: "alguns", alvoIds: [] }), "Escolha pelo menos um passageiro.");
  assert.equal(validarPublicacao({ titulo: "Ok", para: "alguns", alvoIds: ["p1"] }), null);
  assert.equal(rotuloLeitura({ passageiro_id: "p1", visivel_viajante: true }, { lidos: 1, passageiros: ["p1"] }, 17), "lido");
  assert.equal(rotuloLeitura({ passageiro_id: "p1", visivel_viajante: true }, undefined, 17), "não lido");
  assert.equal(rotuloLeitura({ passageiro_id: null, visivel_viajante: true }, { lidos: 3, passageiros: ["a", "b", "c"] }, 17), "lido por 3 de 17");
  assert.equal(rotuloLeitura({ passageiro_id: null, visivel_viajante: true }, undefined, 17), "ninguém leu ainda");
  assert.equal(rotuloLeitura({ passageiro_id: null, visivel_viajante: false }, undefined, 17), null);
});
