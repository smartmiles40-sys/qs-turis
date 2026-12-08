// Testes da régua "Pronta pro app" (src/expedicoes/lib/prontidaoApp.ts — espelho da 0441).
import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularProntidaoApp, fatosDasLinhas, fatosVazios, nivelApp, ordenarPainelApp, type FatosApp } from "../../src/expedicoes/lib/prontidaoApp.ts";

const HOJE = "2026-12-01";

/** Expedição redonda: tudo preenchido, embarque daqui a 60 dias (pré-embarque conta). */
const completa = (p: Partial<FatosApp> = {}): FatosApp => fatosVazios({
  id: "e1", codigo: "TST", nome: "Teste", tipo: "expedicao", data_embarque: "2027-01-30", data_retorno: "2027-02-08",
  pax_planejados: 20, tem_resp_op: true, pax_ativos: 20, pagantes: 19, lideres: 1, pax_liberados: 20,
  req_obrig_total: 60, req_obrig_ok: 60, quartos: 10, tem_voucher: true, roteiro_total: 10, roteiro_dias_base: 10,
  voos_grupo: 2, info: 3, avisos: 1, ck_total: 74, roteiro_lider_dias: 10, lideres_com_acesso: 1, ...p,
});

test("expedição completa → 100%, pronta, nada faltando", () => {
  const r = calcularProntidaoApp(completa(), HOJE);
  assert.equal(r.pct, 100);
  assert.equal(r.nivel, "pronta");
  assert.equal(r.faltam, 0);
  assert.equal(r.abre_vazio, false);
  assert.equal(r.fase, "futura");
  assert.equal(r.dias_para_embarque, 60);
  // Em viagem e pós-viagem não contam antes de embarcar
  assert.equal(r.etapas.find((e) => e.id === "em_viagem")?.aplicavel, false);
  assert.equal(r.etapas.find((e) => e.id === "pos_viagem")?.aplicavel, false);
  assert.ok(r.etapas.filter((e) => e.aplicavel).every((e) => e.completa && e.pct === 100));
});

test("expedição vazia → abre vazio, falta, itens com alvo", () => {
  const r = calcularProntidaoApp(fatosVazios({ id: "x", data_embarque: "2027-11-02", data_retorno: "2027-11-17" }), HOJE);
  assert.equal(r.abre_vazio, true);
  assert.deepEqual(r.vazios, ["roteiro", "voos", "informações"]);
  assert.equal(r.nivel, "falta");
  // Documentos não conta sem passageiro; pré-embarque não conta a 336 dias
  assert.equal(r.etapas.find((e) => e.id === "documentos")?.aplicavel, false);
  assert.equal(r.etapas.find((e) => e.id === "pre_embarque")?.aplicavel, false);
  const voos = r.etapas.find((e) => e.id === "voos")!.itens[0];
  assert.deepEqual(voos.alvo, { aba: "portal", secao: "app-voos" });
  assert.equal(voos.falta, "Cadastrar os voos do grupo");
  const vagas = r.etapas.find((e) => e.id === "montagem")!.itens.find((i) => i.id === "m_vagas")!;
  assert.deepEqual(vagas.alvo, { aba: "geral", secao: "editar" });
});

test("parcial: roteiro cobre 13 de 15 dias, 1 voo só", () => {
  const r = calcularProntidaoApp(completa({ data_embarque: "2027-05-29", data_retorno: "2027-06-12", roteiro_dias_base: 13, roteiro_total: 13, voos_grupo: 1 }), HOJE);
  const rot = r.etapas.find((e) => e.id === "roteiro")!;
  const dias = rot.itens.find((i) => i.id === "r_dias")!;
  assert.equal(dias.detalhe, "13/15 dias");
  assert.equal(dias.falta, "2 dias sem roteiro");
  assert.ok(Math.abs(dias.parcial - 13 / 15) < 1e-9);
  const v = r.etapas.find((e) => e.id === "voos")!.itens.find((i) => i.id === "f_voos")!;
  assert.equal(v.parcial, 0.5);
  assert.match(v.falta ?? "", /ida ou volta/);
});

test("documentos aprovados só contam a partir de 120 dias", () => {
  const longe = calcularProntidaoApp(completa({ data_embarque: "2027-09-04", data_retorno: "2027-09-14", req_obrig_ok: 0 }), HOJE);
  assert.equal(longe.etapas.find((e) => e.id === "documentos")!.itens.some((i) => i.id === "d_aprov"), false);
  const perto = calcularProntidaoApp(completa({ req_obrig_ok: 30 }), HOJE);
  const d = perto.etapas.find((e) => e.id === "documentos")!.itens.find((i) => i.id === "d_aprov")!;
  assert.equal(d.parcial, 0.5);
  assert.equal(d.falta, "30 documentos obrigatórios pendentes");
});

test("pacote: sem líder, sem checklist, hospedagem pelo roteiro", () => {
  const r = calcularProntidaoApp(completa({ tipo: "pacote", lideres: 0, ck_total: 0, quartos: 0, roteiro_dias_hospedagem: 5, roteiro_lider_dias: 0 }), HOJE);
  const ids = r.etapas.flatMap((e) => e.itens.map((i) => i.id));
  assert.ok(!ids.includes("v_lider"));
  assert.ok(!ids.includes("m_checklist"));
  assert.ok(!ids.includes("p_lider"));
  assert.ok(ids.includes("q_hosp"));
  assert.equal(r.etapas.find((e) => e.id === "quartos")!.rotulo, "Hospedagem");
  assert.equal(r.pct, 100);
});

test("em viagem e pós-viagem passam a contar pelas datas", () => {
  const viagem = calcularProntidaoApp(completa({ data_embarque: "2026-11-17", data_retorno: "2026-12-02", ck_semana_pend: 3 }), HOJE);
  assert.equal(viagem.fase, "em_viagem");
  const ev = viagem.etapas.find((e) => e.id === "em_viagem")!;
  assert.equal(ev.aplicavel, true);
  assert.equal(ev.pct, 0);
  const fim = calcularProntidaoApp(completa({ data_embarque: "2026-11-01", data_retorno: "2026-11-10", ck_pos_total: 4, ck_pos_pend: 0, pax_com_saldo: 2 }), HOJE);
  assert.equal(fim.fase, "concluida");
  const pos = fim.etapas.find((e) => e.id === "pos_viagem")!;
  // 01/12: saldo não conta mais (o app não mostra valor) — só o checklist de pós-viagem.
  assert.equal(pos.pct, 100);
  assert.equal(pos.itens.find((i) => i.id === "o_saldo"), undefined);
});

test("total = média das etapas que contam", () => {
  // Só o voucher falta: Quartos = 3/4 = 75%; 7 etapas contam (montagem…pré-embarque) → (6×100 + 75)/7 ≈ 96
  const r = calcularProntidaoApp(completa({ tem_voucher: false }), HOJE);
  assert.equal(r.etapas.find((e) => e.id === "quartos")!.pct, 75);
  assert.equal(r.pct, Math.round(((6 * 1 + 0.75) / 7) * 100));
  assert.equal(r.faltam, 1);
});

test("nível e ordenação do painel", () => {
  assert.equal(nivelApp(90), "pronta");
  assert.equal(nivelApp(89), "quase");
  assert.equal(nivelApp(60), "quase");
  assert.equal(nivelApp(59), "falta");
  const l = ordenarPainelApp([
    { id: "c", data_embarque: null, pct: 0 },
    { id: "b", data_embarque: "2027-02-13", pct: 80 },
    { id: "a", data_embarque: "2027-02-13", pct: 40 },
    { id: "d", data_embarque: "2027-01-04", pct: 100 },
  ]);
  assert.deepEqual(l.map((x) => x.id), ["d", "a", "b", "c"]);
});

test("aceita números vindos como texto/nulos do jsonb", () => {
  const f = completa();
  (f as unknown as Record<string, unknown>).pax_ativos = "20";
  (f as unknown as Record<string, unknown>).info = null;
  const r = calcularProntidaoApp(f, HOJE);
  assert.ok(r.vazios.includes("informações"));
  assert.equal(r.etapas.find((e) => e.id === "vendas")!.itens.find((i) => i.id === "v_ficha")!.detalhe, "20/20");
});

// ── Espelho do SQL: fatos reais (ensaio da 0441 em 01/12) → mesmo % que o plpgsql devolveu ──
// 01/12: sem o critério de valor contratado (o app não mostra valor) — só a etapa Vendas mudou.
const casosDoBanco: { f: Partial<FatosApp>; pct: number; etapas: string }[] = [
  { // TAI-G3-2026-11 (em viagem)
    f: { tipo: "expedicao", data_embarque: "2026-11-17", data_retorno: "2026-12-02", pax_planejados: 20, info: 11, avisos: 7, lideres: 2, quartos: 44, ck_total: 74,
      pagantes: 20, pax_ativos: 22, voos_grupo: 7, ck_atrasadas: 74, req_obrig_ok: 6, req_obrig_total: 64, pax_liberados: 22, pax_sem_grupo: 22, roteiro_total: 16,
      ck_semana_pend: 6, roteiro_dias_base: 16, pagantes_sem_valor: 20, pax_sem_emergencia: 4, roteiro_lider_dias: 16, lideres_com_acesso: 2, pax_ficha_incompleta: 2, roteiro_dias_hospedagem: 12 },
    pct: 73, etapas: "75 98 70 75 100 100 70 0 -" },
  { // PAC-ITA-DANIELE (pacote)
    f: { tipo: "pacote", data_embarque: "2026-12-26", data_retorno: "2027-01-17", info: 10, avisos: 5, quartos: 6, pagantes: 4, pax_ativos: 4, voos_grupo: 5,
      pax_sem_grupo: 4, roteiro_total: 23, roteiro_dias_base: 23, pagantes_sem_valor: 4, pax_sem_emergencia: 4, pax_sem_requisitos: 4, pax_ficha_incompleta: 4, roteiro_dias_hospedagem: 20 },
    pct: 60, etapas: "33 33 50 50 100 100 50 - -" },
  { // ISLNDI-FEV2027
    f: { tipo: "expedicao", lideres_com_acesso: 0, data_embarque: "2027-02-13", data_retorno: "2027-02-23", pax_planejados: 17, tem_resp_op: true, quartos: 9, ck_total: 74, pagantes: 13,
      pax_ativos: 13, voos_grupo: 4, ck_atrasadas: 51, pax_liberados: 13, pax_sem_grupo: 13, roteiro_total: 11, ck_semana_pend: 6, pax_sem_quarto: 9,
      req_obrig_total: 39, roteiro_dias_base: 11, pagantes_sem_valor: 13, pax_sem_emergencia: 1, pax_ficha_incompleta: 1 },
    pct: 71, etapas: "100 73 67 58 100 50 48 - -" },
  { // AMZ-2027-07
    f: { tipo: "expedicao", lideres_com_acesso: 0, data_embarque: "2027-07-07", data_retorno: "2027-07-11", pax_planejados: 25, pagantes: 23, pax_ativos: 23, pax_liberados: 21, pax_sem_grupo: 23,
      roteiro_total: 5, pax_sem_quarto: 23, req_obrig_total: 63, roteiro_dias_base: 5, pagantes_sem_valor: 23, pax_sem_emergencia: 15, pax_sem_requisitos: 2, pax_ficha_incompleta: 7 },
    pct: 43, etapas: "50 65 96 0 0 50 - - -" },
  { // TAILND-NOV2027-G4 (vazia)
    f: { tipo: "expedicao", lideres_com_acesso: 0, data_embarque: "2027-11-02", data_retorno: "2027-11-17", pax_planejados: 20, tem_resp_op: true },
    pct: 15, etapas: "75 0 - 0 0 0 - - -" },
];

// 0507: os casos são fotos do banco antes da 0507; onde havia roteiro do líder, o líder tinha acesso (lideres_com_acesso = lideres).
test("mesmo resultado do plpgsql (0441) nos fatos reais", () => {
  for (const c of casosDoBanco) {
    const r = calcularProntidaoApp(fatosVazios(c.f), HOJE);
    assert.equal(r.etapas.map((e) => (e.pct === null ? "-" : String(e.pct))).join(" "), c.etapas, `etapas ${c.f.data_embarque}`);
    assert.equal(r.pct, c.pct, `pct ${c.f.data_embarque}`);
  }
});

test("fatosDasLinhas conta igual ao SQL", () => {
  const f = fatosDasLinhas({
    exp: { id: "e", codigo: "X", nome: "X", tipo: null, status: "Vendas Abertas", data_embarque: "2027-01-01", data_retorno: "2027-01-05",
      pax_planejados: 10, responsavel_operacional_id: "u", hospedagem_voucher_arquivo_id: null },
    grupos: 0,
    pax: [
      { id: "p1", tipo: "Pagante", grupo_id: null, valor_contratado_brl: "1000", saldo_brl: "0", nome_completo: "Ana", data_nascimento: "1990-01-01", cpf: "1", passaporte: null,
        telefone: "11", email: null, liberado_expedamigo: true, contato_emergencia_nome: "Mãe", contato_emergencia_fone: "11", quarto_id: null },
      { id: "p2", tipo: "Líder", grupo_id: null, valor_contratado_brl: null, saldo_brl: null, nome_completo: "Bia", data_nascimento: null, cpf: " ", passaporte: null,
        telefone: null, email: null, liberado_expedamigo: false, contato_emergencia_nome: null, contato_emergencia_fone: null, quarto_id: null },
    ],
    requisitos: [{ passageiro_id: "p1", obrigatoriedade: "Obrigatório", status: "Aprovado" }, { passageiro_id: "p1", obrigatoriedade: "Obrigatório", status: "Vencido" }],
    paxComQuarto: new Set(["p1"]),
    quartos: [{ hotel_cidade: "Roma", check_in: "2027-01-01", check_out: null }],
    roteiro: [{ dia: 1, extensao_id: null, titulo: "Chegada", descricao: "", hospedagem: "Hotel" }, { dia: 1, extensao_id: "x", titulo: "a", descricao: "b", hospedagem: null }],
    voos: [{ companhia: "LA", numero_voo: "1", origem: "GRU", destino: "FCO", partida: "10:00", localizador: null }],
    info: 0, avisos: 2,
    checklist: [{ status: "Pendente", prazo: "2026-11-01", etapa: "Na semana" }, { status: "Concluído", prazo: "2026-11-01", etapa: "Pós-viagem" }],
    roteiroLider: 3,
  }, HOJE);
  assert.equal(f.tipo, "expedicao");
  assert.equal(f.pax_ativos, 2);
  assert.equal(f.pagantes_sem_valor, 0);
  assert.equal(f.lideres, 1);
  assert.equal(f.pax_ficha_incompleta, 1);
  assert.equal(f.pax_liberados, 1);
  assert.equal(f.pax_sem_emergencia, 1);
  assert.equal(f.pax_sem_requisitos, 1);
  assert.equal(f.req_obrig_total, 2);
  assert.equal(f.req_obrig_ok, 1);
  assert.equal(f.req_problema, 1);
  assert.equal(f.quartos_incompletos, 1);
  assert.equal(f.pax_sem_quarto, 1);
  assert.equal(f.roteiro_dias_base, 1);
  assert.equal(f.roteiro_dias_sem_texto, 1);
  assert.equal(f.roteiro_dias_hospedagem, 1);
  assert.equal(f.voos_sem_localizador, 1);
  assert.equal(f.ck_atrasadas, 1);
  assert.equal(f.ck_semana_pend, 1);
  assert.equal(f.ck_pos_total, 1);
  assert.equal(f.ck_pos_pend, 0);
});
