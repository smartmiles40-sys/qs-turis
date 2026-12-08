// src/expedicoes/lib/prontidaoApp.ts
// -----------------------------------------------------------------------------
// "PRONTA PRO APP" (01/12, Fase 2 do app do viajante). O app do viajante lê do QS
// o roteiro, os voos, a hospedagem/quarto, as informações, os documentos e a ficha
// de cada viajante. Esta é a régua do Operacional: o ciclo da expedição em etapas,
// cada uma com critérios OBJETIVOS calculados dos dados, o que falta e a aba do
// cockpit que resolve.
//
//   Montagem → Vendas e passageiros → Documentos → Quartos (Hospedagem no pacote)
//   → Voos → Roteiro e informações → Pré-embarque → Em viagem → Pós-viagem
//
// ESPELHO da migration 0441 (exp_prontidao_app / exp_prontidao_app_fatos). O banco
// devolve os mesmos "fatos" (contagens) e as mesmas etapas; esta conta roda quando a
// função ainda não existe (migration não aplicada) ou o usuário não tem acesso a ela.
// Mudou uma regra aqui → mude lá também (e o teste tests/expedicoes/prontidaoApp.test.ts).
// Lógica PURA (sem React, sem banco, sem alias "@/") pra rodar no node:test.
// -----------------------------------------------------------------------------

/** Contagens de uma expedição — mesmas chaves do jsonb de exp_prontidao_app_fatos(). */
export interface FatosApp {
  id: string;
  codigo: string;
  nome: string;
  tipo: string;
  status: string;
  data_embarque: string | null;
  data_retorno: string | null;
  pax_planejados: number;
  tem_resp_op: boolean;
  n_grupos: number;
  pax_sem_grupo: number;
  /** status_reserva Confirmado ou Pré-reserva (Lead e Cancelado não entram no app). */
  pax_ativos: number;
  pagantes: number;
  pagantes_sem_valor: number;
  pax_com_saldo: number;
  lideres: number;
  /** Sem nome, nascimento, documento (CPF ou passaporte) ou contato (telefone ou e-mail). */
  pax_ficha_incompleta: number;
  pax_liberados: number;
  pax_sem_emergencia: number;
  pax_sem_requisitos: number;
  req_obrig_total: number;
  req_obrig_ok: number;
  /** Requisitos Vencido ou Reprovado. */
  req_problema: number;
  quartos: number;
  /** Sem hotel/cidade, check-in ou check-out. */
  quartos_incompletos: number;
  pax_sem_quarto: number;
  tem_voucher: boolean;
  roteiro_total: number;
  /** Dias distintos do roteiro do grupo principal (sem extensão). */
  roteiro_dias_base: number;
  roteiro_dias_sem_texto: number;
  roteiro_dias_hospedagem: number;
  /** Voos de grupo (passageiro_id nulo). */
  voos_grupo: number;
  voos_incompletos: number;
  voos_sem_localizador: number;
  info: number;
  avisos: number;
  ck_total: number;
  ck_atrasadas: number;
  ck_semana_pend: number;
  ck_pos_total: number;
  ck_pos_pend: number;
  roteiro_lider_dias: number;
  /** 0507: líderes com acesso à Área do Líder (acesso_senhas). null = não dá pra saber (cálculo local: a sessão não lê acesso_senhas). */
  lideres_com_acesso: number | null;
}

export type IdEtapaApp = "montagem" | "vendas" | "documentos" | "quartos" | "voos" | "roteiro" | "pre_embarque" | "em_viagem" | "pos_viagem";

/** Aba/seção do cockpit que resolve o item (ver lib/cockpit/rota.ts). */
export interface AlvoApp {
  aba: "geral" | "passageiros" | "logistica" | "checklist" | "financeiro" | "arquivos" | "portal";
  secao: string | null;
}

export interface ItemApp {
  id: string;
  etapa: IdEtapaApp;
  rotulo: string;
  ok: boolean;
  /** 0..1 — quanto do critério está feito. */
  parcial: number;
  peso: number;
  /** "17/20", "sim"/"não"… */
  detalhe: string;
  /** Frase do que falta (null quando ok). */
  falta: string | null;
  alvo: AlvoApp;
}

export interface EtapaApp {
  id: IdEtapaApp;
  rotulo: string;
  aplicavel: boolean;
  /** Por que a etapa ainda não conta (quando não aplicável). */
  motivo: string | null;
  /** 0..100, null quando não aplicável. */
  pct: number | null;
  completa: boolean;
  itens: ItemApp[];
}

export type NivelApp = "pronta" | "quase" | "falta";

export interface ProntidaoApp {
  expedicao_id: string;
  codigo: string;
  nome: string;
  tipo: string;
  data_embarque: string | null;
  data_retorno: string | null;
  fase: "futura" | "em_viagem" | "concluida" | "sem_data";
  dias_para_embarque: number | null;
  pct: number;
  nivel: NivelApp;
  /** O app abriria sem roteiro, sem voos ou sem informações. */
  abre_vazio: boolean;
  /** O que o app não teria (roteiro / voos / informações). */
  vazios: string[];
  /** Itens não ok nas etapas que contam. */
  faltam: number;
  etapas: EtapaApp[];
  /** "banco" = veio da função 0441; "local" = calculado aqui (fallback). */
  fonte: "banco" | "local";
  fatos?: FatosApp;
}

export const ROTULO_ETAPA_APP: Record<IdEtapaApp, string> = {
  montagem: "Montagem",
  vendas: "Vendas e passageiros",
  documentos: "Documentos",
  quartos: "Quartos",
  voos: "Voos",
  roteiro: "Roteiro e informações",
  pre_embarque: "Pré-embarque",
  em_viagem: "Em viagem",
  pos_viagem: "Pós-viagem",
};

export const ORDEM_ETAPAS_APP: readonly IdEtapaApp[] = ["montagem", "vendas", "documentos", "quartos", "voos", "roteiro", "pre_embarque", "em_viagem", "pos_viagem"];

/** Documentos aprovados e o Pré-embarque passam a contar a partir de N dias do embarque (= fase Preparação). */
export const DIAS_PRE_EMBARQUE = 120;

/** Faixas do selo. */
export const LIMITE_PRONTA = 90;
export const LIMITE_QUASE = 60;

export function nivelApp(pct: number): NivelApp {
  return pct >= LIMITE_PRONTA ? "pronta" : pct >= LIMITE_QUASE ? "quase" : "falta";
}

export const ROTULO_NIVEL_APP: Record<NivelApp, string> = { pronta: "Pronta", quase: "Quase", falta: "Falta" };

// ── datas (texto "YYYY-MM-DD", calendário de São Paulo — use dataSP de ./fase.ts) ──
function diasEntre(de: string, ate: string): number {
  const a = Date.UTC(+de.slice(0, 4), +de.slice(5, 7) - 1, +de.slice(8, 10));
  const b = Date.UTC(+ate.slice(0, 4), +ate.slice(5, 7) - 1, +ate.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

const n = (x: unknown): number => (typeof x === "number" && Number.isFinite(x) ? x : Number(x) || 0);
const plural = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;
/** Fração feita: (total - faltando) / total, presa em 0..1. */
const fracao = (feitos: number, total: number) => (total > 0 ? Math.min(1, Math.max(0, feitos / total)) : 1);

/**
 * Calcula as etapas e o selo a partir dos fatos. `hoje` em "YYYY-MM-DD" (SP).
 * MESMA regra do plpgsql exp_prontidao_app (0441).
 */
export function calcularProntidaoApp(f: FatosApp, hoje: string): ProntidaoApp {
  const pacote = f.tipo === "pacote";
  const emb = f.data_embarque ? f.data_embarque.slice(0, 10) : null;
  const ret = f.data_retorno ? f.data_retorno.slice(0, 10) : null;
  const diasPara = emb ? diasEntre(hoje, emb) : null;
  const fase: ProntidaoApp["fase"] = !emb ? "sem_data"
    : ret && ret < hoje ? "concluida"
    : emb <= hoje ? "em_viagem" : "futura";
  const diasViagem = emb && ret && ret >= emb ? diasEntre(emb, ret) + 1 : 0;
  const perto = diasPara !== null && diasPara <= DIAS_PRE_EMBARQUE;

  const ativos = n(f.pax_ativos);
  const itens: ItemApp[] = [];
  const add = (etapa: IdEtapaApp, id: string, rotulo: string, parcial: number, detalhe: string, falta: string, alvo: AlvoApp) => {
    const p = Math.min(1, Math.max(0, parcial));
    const ok = p >= 1;
    itens.push({ id, etapa, rotulo, ok, parcial: p, peso: 1, detalhe, falta: ok ? null : falta, alvo });
  };
  const sim = (b: boolean) => (b ? 1 : 0);
  const EDITAR: AlvoApp = { aba: "geral", secao: "editar" };
  const PAX: AlvoApp = { aba: "passageiros", secao: null };
  const app = (s: string): AlvoApp => ({ aba: "portal", secao: `app-${s}` });

  // 1. Montagem
  const datasOk = !!emb && !!ret && ret >= emb;
  add("montagem", "m_datas", "Datas de embarque e retorno", sim(datasOk), datasOk ? "ok" : "faltando", "Preencher embarque e retorno (retorno depois do embarque)", EDITAR);
  add("montagem", "m_vagas", "Vagas planejadas", sim(n(f.pax_planejados) > 0), String(n(f.pax_planejados)), "Informar quantas vagas a viagem tem", EDITAR);
  add("montagem", "m_resp", "Responsável operacional", sim(!!f.tem_resp_op), f.tem_resp_op ? "ok" : "sem", "Escolher o responsável operacional", EDITAR);
  if (n(f.n_grupos) > 0 && ativos > 0) {
    const sem = n(f.pax_sem_grupo);
    add("montagem", "m_turmas", "Todos numa turma (G1/G2…)", fracao(ativos - sem, ativos), `${ativos - sem}/${ativos}`,
      `${plural(sem, "passageiro sem turma", "passageiros sem turma")}`, PAX);
  }
  if (!pacote) add("montagem", "m_checklist", "Checklist da operação criado", sim(n(f.ck_total) > 0), n(f.ck_total) ? `${n(f.ck_total)} tarefas` : "vazio", "Gerar o checklist a partir do padrão", { aba: "checklist", secao: null });

  // 2. Vendas e passageiros
  add("vendas", "v_pax", "Passageiros cadastrados", sim(ativos > 0), String(ativos), "Nenhum passageiro confirmado ou pré-reservado", PAX);
  if (!pacote) add("vendas", "v_lider", "Líder escalado", sim(n(f.lideres) > 0), String(n(f.lideres)), "Cadastrar o líder como passageiro do tipo Líder", PAX);
  // 01/12 (Bruno): o app não mostra valor → sem critério de valor contratado.
  if (ativos > 0) {
    const inc = n(f.pax_ficha_incompleta);
    add("vendas", "v_ficha", "Ficha do viajante completa", fracao(ativos - inc, ativos), `${ativos - inc}/${ativos}`,
      `${plural(inc, "ficha incompleta", "fichas incompletas")} (nascimento, CPF/passaporte ou contato)`, PAX);
    const lib = n(f.pax_liberados);
    add("vendas", "v_acesso", "Acesso ao app liberado", fracao(lib, ativos), `${lib}/${ativos}`, `${plural(ativos - lib, "passageiro sem acesso", "passageiros sem acesso")} ao app`, app("acesso"));
  }

  // 3. Documentos
  if (ativos > 0) {
    const semReq = n(f.pax_sem_requisitos);
    add("documentos", "d_req", "Requisitos gerados pra todos", fracao(ativos - semReq, ativos), `${ativos - semReq}/${ativos}`,
      `${plural(semReq, "passageiro sem lista de documentos", "passageiros sem lista de documentos")}`, PAX);
    if (perto && n(f.req_obrig_total) > 0) {
      const t = n(f.req_obrig_total), ok = n(f.req_obrig_ok);
      add("documentos", "d_aprov", "Documentos obrigatórios aprovados", fracao(ok, t), `${ok}/${t}`, `${plural(t - ok, "documento obrigatório pendente", "documentos obrigatórios pendentes")}`, PAX);
    }
    const prob = n(f.req_problema);
    add("documentos", "d_problema", "Nenhum documento vencido ou reprovado", sim(prob === 0), String(prob), `${plural(prob, "documento vencido/reprovado", "documentos vencidos/reprovados")}`, PAX);
  }

  // 4. Quartos (expedição) / Hospedagem (pacote)
  if (!pacote) {
    const q = n(f.quartos);
    add("quartos", "q_quartos", "Quartos cadastrados", sim(q > 0), String(q), "Montar os quartos do rooming", { aba: "logistica", secao: "rooming" });
    if (q > 0) {
      const inc = n(f.quartos_incompletos);
      add("quartos", "q_dados", "Hotel e datas em todos os quartos", fracao(q - inc, q), `${q - inc}/${q}`, `${plural(inc, "quarto sem hotel ou datas", "quartos sem hotel ou datas")}`, { aba: "logistica", secao: "rooming" });
      if (ativos > 0) {
        const sem = n(f.pax_sem_quarto);
        add("quartos", "q_alocados", "Todos alocados num quarto", fracao(ativos - sem, ativos), `${ativos - sem}/${ativos}`, `${plural(sem, "passageiro sem quarto", "passageiros sem quarto")}`, { aba: "logistica", secao: "rooming" });
      }
    }
  } else {
    const temHosp = n(f.roteiro_dias_hospedagem) > 0 || n(f.quartos) > 0;
    add("quartos", "q_hosp", "Hospedagem informada nos dias", sim(temHosp), temHosp ? "ok" : "vazio", "Preencher a hospedagem nos dias do roteiro", app("roteiro"));
  }
  add("quartos", "q_voucher", "Voucher da hospedagem anexado", sim(!!f.tem_voucher), f.tem_voucher ? "anexado" : "sem", "Anexar o voucher da hospedagem", app("hospedagem"));

  // 5. Voos
  const voos = n(f.voos_grupo);
  add("voos", "f_voos", "Voos do grupo (ida e volta)", Math.min(voos, 2) / 2, String(voos), voos ? "Só 1 voo cadastrado (falta ida ou volta)" : "Cadastrar os voos do grupo", app("voos"));
  if (voos > 0) {
    const inc = n(f.voos_incompletos);
    add("voos", "f_dados", "Voos com companhia, número, trecho e horário", fracao(voos - inc, voos), `${voos - inc}/${voos}`, `${plural(inc, "voo incompleto", "voos incompletos")}`, app("voos"));
  }

  // 6. Roteiro e informações
  const base = n(f.roteiro_dias_base);
  add("roteiro", "r_dias", "Roteiro dia a dia cobre a viagem", diasViagem ? base / diasViagem : sim(base > 0),
    diasViagem ? `${Math.min(base, diasViagem)}/${diasViagem} dias` : String(base),
    diasViagem ? `${plural(Math.max(0, diasViagem - base), "dia sem roteiro", "dias sem roteiro")}` : "Montar o roteiro dia a dia", app("roteiro"));
  const rt = n(f.roteiro_total);
  if (rt > 0) {
    const sem = n(f.roteiro_dias_sem_texto);
    add("roteiro", "r_texto", "Dias com título e descrição", fracao(rt - sem, rt), `${rt - sem}/${rt}`, `${plural(sem, "dia sem título ou descrição", "dias sem título ou descrição")}`, app("roteiro"));
  }
  add("roteiro", "r_info", "Informações do destino", sim(n(f.info) > 0), String(n(f.info)), "Escrever as informações do destino (clima, moeda, tomada…)", app("info"));
  add("roteiro", "r_avisos", "Avisos pro grupo", sim(n(f.avisos) > 0), String(n(f.avisos)), "Publicar pelo menos um aviso (ex.: o que levar)", app("avisos"));

  // 7. Pré-embarque (conta a partir de 120 dias do embarque)
  if (perto) {
    if (ativos > 0) {
      const sem = n(f.pax_sem_emergencia);
      add("pre_embarque", "p_emerg", "Contato de emergência de todos", fracao(ativos - sem, ativos), `${ativos - sem}/${ativos}`, `${plural(sem, "passageiro sem contato de emergência", "passageiros sem contato de emergência")}`, PAX);
    }
    if (n(f.ck_total) > 0) {
      const at = n(f.ck_atrasadas);
      add("pre_embarque", "p_checklist", "Checklist sem tarefa atrasada", sim(at === 0), String(at), `${plural(at, "tarefa atrasada", "tarefas atrasadas")} no checklist`, { aba: "checklist", secao: null });
    }
    // 0507 (08/12, Bruno: "todo líder tenha um acesso com todas as informações dos viajantes"):
    // "Roteiro do líder montado" virou "Líder com acesso à Área do Líder". Sem o dado (cálculo local), o item não entra.
    if (!pacote && f.lideres_com_acesso != null) {
      const ld = n(f.lideres), ac = n(f.lideres_com_acesso);
      add("pre_embarque", "p_lider", "Líder com acesso à Área do Líder", ld > 0 ? Math.min(1, ac / ld) : 0, `${ac}/${ld}`,
        ld === 0 ? "Cadastrar o líder (passageiro do tipo Líder) e mandar o link de acesso" : "Mandar o link de acesso pro líder (Acessos ao ExpedAmigo → Link de acesso)", PAX);
    }
    if (voos > 0) {
      const sem = n(f.voos_sem_localizador);
      add("pre_embarque", "p_localizador", "Localizador nos voos", fracao(voos - sem, voos), `${voos - sem}/${voos}`, `${plural(sem, "voo sem localizador", "voos sem localizador")}`, app("voos"));
    }
  }

  // 8. Em viagem
  if ((fase === "em_viagem" || fase === "concluida") && n(f.ck_total) > 0) {
    const p = n(f.ck_semana_pend);
    add("em_viagem", "e_semana", "Tarefas da semana do embarque concluídas", sim(p === 0), String(p), `${plural(p, "tarefa de \"Na semana\" aberta", "tarefas de \"Na semana\" abertas")}`, { aba: "checklist", secao: null });
  }

  // 9. Pós-viagem
  if (fase === "concluida") {
    if (n(f.ck_pos_total) > 0) {
      const p = n(f.ck_pos_pend);
      add("pos_viagem", "o_checklist", "Tarefas de pós-viagem concluídas", sim(p === 0), String(p), `${plural(p, "tarefa de pós-viagem aberta", "tarefas de pós-viagem abertas")}`, { aba: "checklist", secao: null });
    }
    // 01/12: sem critério de saldo (o app não mostra valor).
  }

  const motivoDe = (id: IdEtapaApp): string => {
    if (id === "documentos") return "Sem passageiros ainda";
    if (id === "pre_embarque") return `Conta a partir de ${DIAS_PRE_EMBARQUE} dias do embarque`;
    if (id === "em_viagem") return "Conta durante a viagem";
    if (id === "pos_viagem") return "Conta depois do retorno";
    return "Nada a conferir";
  };

  const etapas: EtapaApp[] = ORDEM_ETAPAS_APP.map((id) => {
    const its = itens.filter((i) => i.etapa === id);
    const peso = its.reduce((s, i) => s + i.peso, 0);
    const raw = peso ? its.reduce((s, i) => s + i.parcial * i.peso, 0) / peso : null;
    return {
      id,
      rotulo: id === "quartos" && pacote ? "Hospedagem" : ROTULO_ETAPA_APP[id],
      aplicavel: raw !== null,
      motivo: raw === null ? motivoDe(id) : null,
      pct: raw === null ? null : Math.round(raw * 100),
      completa: raw !== null && its.every((i) => i.ok),
      itens: its,
    };
  });
  const contam = etapas.filter((e) => e.aplicavel);
  const rawTotal = contam.length
    ? contam.reduce((s, e) => s + e.itens.reduce((a, i) => a + i.parcial * i.peso, 0) / e.itens.reduce((a, i) => a + i.peso, 0), 0) / contam.length
    : 0;
  const pct = Math.round(rawTotal * 100);
  const vazios = [
    ...(rt === 0 ? ["roteiro"] : []),
    ...(voos === 0 ? ["voos"] : []),
    ...(n(f.info) === 0 ? ["informações"] : []),
  ];

  return {
    expedicao_id: f.id,
    codigo: f.codigo,
    nome: f.nome,
    tipo: f.tipo,
    data_embarque: emb,
    data_retorno: ret,
    fase,
    dias_para_embarque: diasPara,
    pct,
    nivel: nivelApp(pct),
    abre_vazio: vazios.length > 0,
    vazios,
    faltam: itens.filter((i) => !i.ok).length,
    etapas,
    fonte: "local",
    fatos: f,
  };
}

/** Painel: embarque mais próximo primeiro; empate → pior %. Sem data no fim. */
export function ordenarPainelApp<T extends Pick<ProntidaoApp, "data_embarque" | "pct">>(lista: readonly T[]): T[] {
  return [...lista].sort((a, b) => {
    if (!a.data_embarque !== !b.data_embarque) return a.data_embarque ? -1 : 1;
    const d = (a.data_embarque ?? "").localeCompare(b.data_embarque ?? "");
    return d || a.pct - b.pct;
  });
}

/** Cores do selo (tokens do tema; funcionam no modo escuro). */
export const COR_NIVEL_APP: Record<NivelApp, { bg: string; fg: string }> = {
  pronta: { bg: "var(--ok-bg)", fg: "var(--ok)" },
  quase: { bg: "var(--warn-bg)", fg: "var(--warn)" },
  falta: { bg: "var(--danger-bg)", fg: "var(--danger)" },
};

// ── Fallback: monta os fatos a partir das linhas lidas pela tela (mesmas regras do SQL) ──

export interface LinhasApp {
  exp: { id: string; codigo: string; nome: string; tipo: string | null; status: string; data_embarque: string | null; data_retorno: string | null;
    pax_planejados: number | null; responsavel_operacional_id: string | null; hospedagem_voucher_arquivo_id: string | null };
  grupos: number;
  /** Só Confirmado / Pré-reserva. */
  pax: { id: string; tipo: string; grupo_id: string | null; valor_contratado_brl: number | string | null; saldo_brl: number | string | null;
    nome_completo: string | null; data_nascimento: string | null; cpf: string | null; passaporte: string | null; telefone: string | null; email: string | null;
    liberado_expedamigo: boolean | null; contato_emergencia_nome: string | null; contato_emergencia_fone: string | null; quarto_id: string | null }[];
  requisitos: { passageiro_id: string; obrigatoriedade: string; status: string }[];
  /** passageiro_id com linha em passageiro_quarto. */
  paxComQuarto: ReadonlySet<string>;
  quartos: { hotel_cidade: string | null; check_in: string | null; check_out: string | null }[];
  roteiro: { dia: number | null; extensao_id: string | null; titulo: string | null; descricao: string | null; hospedagem: string | null }[];
  /** Só voos de grupo (passageiro_id nulo). */
  voos: { companhia: string | null; numero_voo: string | null; origem: string | null; destino: string | null; partida: string | null; localizador: string | null }[];
  info: number;
  avisos: number;
  checklist: { status: string; prazo: string | null; etapa: string | null }[];
  roteiroLider: number;
}

const vazio = (s: string | null | undefined) => !s || !String(s).trim();

export function fatosDasLinhas(l: LinhasApp, hoje: string): FatosApp {
  const { exp, pax } = l;
  const comReq = new Set(l.requisitos.map((r) => r.passageiro_id));
  const obrig = l.requisitos.filter((r) => r.obrigatoriedade === "Obrigatório");
  const pagantes = pax.filter((p) => p.tipo === "Pagante");
  const aberto = (c: { status: string }) => c.status !== "Concluído";
  return fatosVazios({
    id: exp.id, codigo: exp.codigo, nome: exp.nome, tipo: exp.tipo ?? "expedicao", status: exp.status,
    data_embarque: exp.data_embarque, data_retorno: exp.data_retorno, pax_planejados: exp.pax_planejados ?? 0,
    tem_resp_op: !!exp.responsavel_operacional_id,
    n_grupos: l.grupos,
    pax_sem_grupo: pax.filter((p) => !p.grupo_id).length,
    pax_ativos: pax.length,
    pagantes: pagantes.length,
    pagantes_sem_valor: pagantes.filter((p) => !(Number(p.valor_contratado_brl) > 0)).length,
    pax_com_saldo: pagantes.filter((p) => Number(p.saldo_brl) > 0).length,
    lideres: pax.filter((p) => p.tipo === "Líder").length,
    pax_ficha_incompleta: pax.filter((p) => vazio(p.nome_completo) || !p.data_nascimento || (vazio(p.cpf) && vazio(p.passaporte)) || (vazio(p.telefone) && vazio(p.email))).length,
    pax_liberados: pax.filter((p) => !!p.liberado_expedamigo).length,
    pax_sem_emergencia: pax.filter((p) => vazio(p.contato_emergencia_nome) || vazio(p.contato_emergencia_fone)).length,
    pax_sem_requisitos: pax.filter((p) => !comReq.has(p.id)).length,
    req_obrig_total: obrig.length,
    req_obrig_ok: obrig.filter((r) => r.status === "Aprovado" || r.status === "Dispensado").length,
    req_problema: l.requisitos.filter((r) => r.status === "Vencido" || r.status === "Reprovado").length,
    quartos: l.quartos.length,
    quartos_incompletos: l.quartos.filter((q) => vazio(q.hotel_cidade) || !q.check_in || !q.check_out).length,
    pax_sem_quarto: pax.filter((p) => !p.quarto_id && !l.paxComQuarto.has(p.id)).length,
    tem_voucher: !!exp.hospedagem_voucher_arquivo_id,
    roteiro_total: l.roteiro.length,
    roteiro_dias_base: new Set(l.roteiro.filter((r) => !r.extensao_id && r.dia != null).map((r) => r.dia)).size,
    roteiro_dias_sem_texto: l.roteiro.filter((r) => vazio(r.titulo) || vazio(r.descricao)).length,
    roteiro_dias_hospedagem: l.roteiro.filter((r) => !vazio(r.hospedagem)).length,
    voos_grupo: l.voos.length,
    voos_incompletos: l.voos.filter((v) => vazio(v.companhia) || vazio(v.numero_voo) || vazio(v.origem) || vazio(v.destino) || vazio(v.partida)).length,
    voos_sem_localizador: l.voos.filter((v) => vazio(v.localizador)).length,
    info: l.info,
    avisos: l.avisos,
    ck_total: l.checklist.length,
    ck_atrasadas: l.checklist.filter((c) => aberto(c) && !!c.prazo && c.prazo.slice(0, 10) < hoje).length,
    ck_semana_pend: l.checklist.filter((c) => c.etapa === "Na semana" && aberto(c)).length,
    ck_pos_total: l.checklist.filter((c) => c.etapa === "Pós-viagem").length,
    ck_pos_pend: l.checklist.filter((c) => c.etapa === "Pós-viagem" && aberto(c)).length,
    roteiro_lider_dias: l.roteiroLider,
  });
}

/** Fatos vazios (base dos testes e do fallback). */
export function fatosVazios(p: Partial<FatosApp> = {}): FatosApp {
  return {
    id: "", codigo: "", nome: "", tipo: "expedicao", status: "Vendas Abertas", data_embarque: null, data_retorno: null,
    pax_planejados: 0, tem_resp_op: false, n_grupos: 0, pax_sem_grupo: 0, pax_ativos: 0, pagantes: 0, pagantes_sem_valor: 0,
    pax_com_saldo: 0, lideres: 0, pax_ficha_incompleta: 0, pax_liberados: 0, pax_sem_emergencia: 0, pax_sem_requisitos: 0,
    req_obrig_total: 0, req_obrig_ok: 0, req_problema: 0, quartos: 0, quartos_incompletos: 0, pax_sem_quarto: 0, tem_voucher: false,
    roteiro_total: 0, roteiro_dias_base: 0, roteiro_dias_sem_texto: 0, roteiro_dias_hospedagem: 0, voos_grupo: 0, voos_incompletos: 0,
    voos_sem_localizador: 0, info: 0, avisos: 0, ck_total: 0, ck_atrasadas: 0, ck_semana_pend: 0, ck_pos_total: 0, ck_pos_pend: 0,
    roteiro_lider_dias: 0, lideres_com_acesso: null, ...p,
  };
}
