// src/fin-stfv/api.ts
// -----------------------------------------------------------------------------
// Operações do Financeiro - STFV, com as regras do Conta Azul (mapa 10/12/2026):
// parcelamento (À vista, 1x–60x, 1º vencimento + intervalo em dias), recorrência
// (cada ocorrência é um lançamento próprio "n/N"), rateio por categoria/centro,
// baixa total/parcial com juros/multa/desconto, "Voltar para em aberto",
// edição de série recorrente com as 4 opções, ações em lote e transferências.
// -----------------------------------------------------------------------------
import { fin, ok, todos, numerar, type Baixa, type Lancamento, type ParcelaV, type Rateio, type Recorrencia, type TipoLanc, type Transferencia } from "./db";
import { dividir, hoje, r2, somaDias, somaMeses } from "./fmt";

export const FORMAS_PAGAMENTO = [
  "Boleto bancário", "Cashback", "Cheque", "Cartão de Crédito", "Cartão de Crédito via Link", "Cartão de Débito", "Carteira Digital",
  "Crédito da Loja", "Crédito Virtual", "Débito Automático", "Depósito Bancário", "Dinheiro", "Outros", "Pix - Pagamento Instantâneo",
  "Programa de Fidelidade", "Sem Pagamento", "Transferência Bancária", "Vale Alimentação", "Vale Combustível", "Vale Presente", "Vale Refeição",
];

export const ROTULO_FREQ: Record<Recorrencia["frequencia"], string> = { dia: "Dia(s)", semana: "Semana(s)", mes: "Mês(es)", ano: "Ano(s)" };

// ── Leitura ──────────────────────────────────────────────────────────────────
export async function parcelasPorVencimento(tipo: TipoLanc | null, de: string, ate: string): Promise<ParcelaV[]> {
  const linhas = await todos<ParcelaV>((a, b) => {
    let q = fin.from("stfv_v_parcelas").select("*").gte("vencimento", de).lte("vencimento", ate);
    if (tipo) q = q.eq("tipo", tipo);
    return q.order("vencimento").order("descricao").order("id").range(a, b);
  });
  return linhas.map(numerar);
}
export async function parcelasPorIds(ids: string[]): Promise<ParcelaV[]> {
  const saida: ParcelaV[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    saida.push(...ok(await fin.from("stfv_v_parcelas").select("*").in("id", ids.slice(i, i + 200))).map(numerar));
  }
  return saida;
}
export async function parcelasDoLancamento(lancId: string): Promise<ParcelaV[]> {
  return ok(await fin.from("stfv_v_parcelas").select("*").eq("lancamento_id", lancId).order("numero")).map(numerar);
}
export async function baixasDasParcelas(ids: string[]): Promise<Baixa[]> {
  if (!ids.length) return [];
  const saida: Baixa[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    saida.push(...ok(await fin.from("stfv_baixas").select("*").in("parcela_id", ids.slice(i, i + 200)).order("data")).map(numerar));
  }
  return saida;
}
export async function baixasNoPeriodo(de: string, ate: string): Promise<Baixa[]> {
  return (await todos<Baixa>((a, b) => fin.from("stfv_baixas").select("*").gte("data", de).lte("data", ate).order("data").order("id").range(a, b))).map(numerar);
}
export async function lancamento(id: string): Promise<Lancamento> {
  const l = ok(await fin.from("stfv_lancamentos").select("*").eq("id", id).single()) as Lancamento;
  return { ...l, valor: Number(l.valor) };
}
export async function rateiosDe(lancId: string): Promise<Rateio[]> {
  return ok(await fin.from("stfv_rateios").select("*").eq("lancamento_id", lancId)).map((r: Rateio) => ({ ...r, valor: Number(r.valor), percentual: Number(r.percentual) }));
}
export async function lancamentosPorCompetencia(de: string, ate: string): Promise<Lancamento[]> {
  return (await todos<Lancamento>((a, b) => fin.from("stfv_lancamentos").select("*").gte("data_competencia", de).lte("data_competencia", ate)
    .order("data_competencia").order("descricao").order("id").range(a, b))).map((l) => ({ ...l, valor: Number(l.valor) }));
}
export async function transferenciasNoPeriodo(de: string, ate: string): Promise<Transferencia[]> {
  return (await todos<Transferencia>((a, b) => fin.from("stfv_transferencias").select("*").gte("data", de).lte("data", ate).order("data").order("id").range(a, b)))
    .map((t) => ({ ...t, valor: Number(t.valor) }));
}
export async function saldos(): Promise<Record<string, number>> {
  const linhas = ok(await fin.from("stfv_v_saldos").select("conta_id, saldo")) as { conta_id: string; saldo: number }[];
  return Object.fromEntries(linhas.map((l) => [l.conta_id, Number(l.saldo)]));
}

// ── Criar lançamento ─────────────────────────────────────────────────────────
export interface NovoLancamento {
  tipo: TipoLanc;
  pessoa_id: string | null;
  data_competencia: string;
  descricao: string;
  valor: number;
  categoria_id: string | null;
  centro_custo_id: string | null;
  codigo_referencia: string | null;
  rateios: Rateio[] | null;
  observacoes: string | null;
  nsu: string | null;
  /** "avista" | número de parcelas (2..60, ou 1 = "1x") | recorrência */
  condicao: "avista" | "parcelado" | "recorrente";
  parcelas: number;
  vencimento: string;
  intervalo_dias: number;
  recorrencia: Recorrencia | null;
  forma_pagamento: string | null;
  conta_id: string | null;
  pago: boolean;
  agendado: boolean;
}

function proximaData(base: string, rec: Recorrencia, k: number): string {
  if (k === 0) return base; // 12/12: a 1ª ocorrência é sempre o 1º vencimento digitado
  const n = rec.intervalo * k;
  if (rec.frequencia === "dia") return somaDias(base, n);
  if (rec.frequencia === "semana") return somaDias(base, 7 * n);
  if (rec.frequencia === "ano") return somaMeses(base, 12 * n);
  return somaMeses(base, n, rec.dia_cobranca);
}

export async function criarLancamento(n: NovoLancamento): Promise<string[]> {
  const comum = {
    tipo: n.tipo, pessoa_id: n.pessoa_id, descricao: n.descricao.trim(), valor: r2(n.valor),
    categoria_id: n.rateios?.length ? n.rateios[0].categoria_id : n.categoria_id,
    centro_custo_id: n.rateios?.length ? n.rateios[0].centro_custo_id : n.centro_custo_id,
    codigo_referencia: n.codigo_referencia || null, rateio: !!n.rateios?.length, observacoes: n.observacoes || null, nsu: n.nsu || null,
  };
  const ids: string[] = [];

  if (n.condicao === "recorrente" && n.recorrencia) {
    const serie = crypto.randomUUID();
    const total = Math.max(1, n.recorrencia.ocorrencias);
    for (let k = 0; k < total; k++) {
      const venc = proximaData(n.vencimento, n.recorrencia, k);
      const comp = proximaData(n.data_competencia, { ...n.recorrencia, dia_cobranca: null }, k);
      const l = ok(await fin.from("stfv_lancamentos").insert({
        ...comum, data_competencia: comp, condicao: "recorrente", parcelas_total: 1,
        serie_id: serie, serie_n: k + 1, serie_total: total, recorrencia: n.recorrencia,
      }).select("id").single()) as { id: string };
      ids.push(l.id);
      ok(await fin.from("stfv_parcelas").insert({ lancamento_id: l.id, numero: 1, vencimento: venc, valor: comum.valor, forma_pagamento: n.forma_pagamento, conta_id: n.conta_id }));
      await gravarRateios(l.id, n.rateios);
    }
    return ids;
  }

  const qtd = n.condicao === "parcelado" ? Math.max(1, n.parcelas) : 1;
  const l = ok(await fin.from("stfv_lancamentos").insert({
    ...comum, data_competencia: n.data_competencia, condicao: n.condicao, parcelas_total: qtd,
    intervalo_dias: n.condicao === "parcelado" ? n.intervalo_dias : null,
  }).select("id").single()) as { id: string };
  ids.push(l.id);
  const valores = dividir(comum.valor, qtd);
  const parcelas = valores.map((v, i) => ({
    lancamento_id: l.id, numero: i + 1, vencimento: somaDias(n.vencimento, i * (n.intervalo_dias || 30)), valor: v,
    forma_pagamento: n.forma_pagamento, conta_id: n.conta_id, agendado: n.condicao === "avista" && !n.pago && n.agendado,
  }));
  const criadas = ok(await fin.from("stfv_parcelas").insert(parcelas).select("id, vencimento, valor")) as { id: string; vencimento: string; valor: number }[];
  await gravarRateios(l.id, n.rateios);
  if (n.condicao === "avista" && n.pago && n.conta_id) {
    const p = criadas[0];
    ok(await fin.from("stfv_baixas").insert({ parcela_id: p.id, data: p.vencimento > hoje() ? hoje() : p.vencimento, valor: Number(p.valor), conta_id: n.conta_id, forma_pagamento: n.forma_pagamento }));
  }
  return ids;
}

async function gravarRateios(lancId: string, rateios: Rateio[] | null) {
  ok(await fin.from("stfv_rateios").delete().eq("lancamento_id", lancId));
  if (!rateios?.length) return;
  ok(await fin.from("stfv_rateios").insert(rateios.map((r) => ({
    lancamento_id: lancId, categoria_id: r.categoria_id, centro_custo_id: r.centro_custo_id, valor: r2(r.valor), percentual: r.percentual,
  }))));
}

// ── Editar lançamento ────────────────────────────────────────────────────────
/** As 4 opções da janela "Edição de lançamento recorrente". */
export type EscopoSerie = "atual" | "nao_vencidos" | "em_aberto" | "todos";
export const ESCOPOS: { id: EscopoSerie; rotulo: string }[] = [
  { id: "atual", rotulo: "Somente o lançamento atual" },
  { id: "nao_vencidos", rotulo: "Lançamento atual e todos os não vencidos que não possuam baixas" },
  { id: "em_aberto", rotulo: "Lançamento atual e todos os em aberto (vencidos + a vencer) que não possuam baixas" },
  { id: "todos", rotulo: "Todos os lançamentos" },
];

export interface EdicaoLancamento extends Omit<NovoLancamento, "tipo" | "recorrencia"> { id: string }

/**
 * Salva a edição. Se o lançamento não tem baixa, refaz as parcelas com a nova
 * condição; se tem, só altera cabeçalho (valor/parcelamento travados — desfaça
 * as baixas antes, como no Conta Azul).
 */
export async function editarLancamento(e: EdicaoLancamento, escopo: EscopoSerie = "atual"): Promise<void> {
  const atual = await lancamento(e.id);
  const parcelas = await parcelasDoLancamento(e.id);
  const temBaixa = parcelas.some((p) => p.pago > 0);
  const cab = {
    pessoa_id: e.pessoa_id, descricao: e.descricao.trim(), data_competencia: e.data_competencia,
    categoria_id: e.rateios?.length ? e.rateios[0].categoria_id : e.categoria_id,
    centro_custo_id: e.rateios?.length ? e.rateios[0].centro_custo_id : e.centro_custo_id,
    codigo_referencia: e.codigo_referencia || null, rateio: !!e.rateios?.length, observacoes: e.observacoes || null, nsu: e.nsu || null,
    atualizado_em: new Date().toISOString(),
  };
  if (temBaixa && r2(e.valor) !== r2(atual.valor)) throw new Error("Este lançamento tem baixa. Volte as parcelas para em aberto antes de mudar o valor.");

  if (atual.condicao === "recorrente" && atual.serie_id) {
    // Série: cabeçalho nos escolhidos; valor/forma/conta só onde ainda não há baixa (12/12: "Todos" mexia em ocorrências pagas);
    // vencimento e competência só no lançamento atual.
    const alvos = await alvosDaSerie(atual, escopo);
    const pagos = new Set((ok(await fin.from("stfv_v_parcelas").select("lancamento_id, pago").eq("serie_id", atual.serie_id)) as { lancamento_id: string; pago: number }[])
      .filter((x) => Number(x.pago) > 0).map((x) => x.lancamento_id));
    for (const id of alvos) {
      const eh = id === e.id;
      const pago = pagos.has(id);
      const { data_competencia: _c, ...semData } = cab;
      ok(await fin.from("stfv_lancamentos").update({ ...(eh ? cab : semData), ...(pago ? {} : { valor: r2(e.valor) }) }).eq("id", id));
      if (!pago) {
        const upd: Record<string, unknown> = { valor: r2(e.valor), forma_pagamento: e.forma_pagamento, conta_id: e.conta_id };
        if (eh) upd.vencimento = e.vencimento;
        ok(await fin.from("stfv_parcelas").update(upd).eq("lancamento_id", id));
      } else if (eh) ok(await fin.from("stfv_parcelas").update({ vencimento: e.vencimento }).eq("lancamento_id", id));
      await gravarRateios(id, e.rateios);
    }
    return;
  }

  ok(await fin.from("stfv_lancamentos").update({ ...cab, valor: r2(e.valor) }).eq("id", e.id));
  await gravarRateios(e.id, e.rateios);

  // 12/12: só refaz as parcelas quando a ESTRUTURA mudou (valor, condição, nº de parcelas, intervalo ou 1º vencimento).
  // Antes, trocar só a descrição recriava tudo e perdia vencimentos/valores ajustados à mão.
  const qtd = e.condicao === "parcelado" ? Math.max(1, e.parcelas) : 1;
  const p0 = parcelas[0];
  const mudouEstrutura = r2(e.valor) !== r2(atual.valor) || e.condicao !== atual.condicao || qtd !== parcelas.length
    || (e.condicao === "parcelado" && (e.intervalo_dias || 30) !== (atual.intervalo_dias || 30)) || e.vencimento !== p0?.vencimento;
  if (temBaixa || !mudouEstrutura) {
    // Só forma/conta/agendado (e vencimento do à vista) — sem apagar parcela nenhuma.
    if (p0 && ((e.forma_pagamento || null) !== (p0.forma_pagamento || null) || (e.conta_id || null) !== (p0.conta_id || null))) {
      const ids = parcelas.filter((p) => p.pago <= 0 || parcelas.length === 1).map((p) => p.id);
      if (ids.length) ok(await fin.from("stfv_parcelas").update({ forma_pagamento: e.forma_pagamento, conta_id: e.conta_id }).in("id", ids));
    }
    if (parcelas.length === 1 && p0) {
      const upd: Record<string, unknown> = {};
      if (e.vencimento !== p0.vencimento) upd.vencimento = e.vencimento;
      if (!temBaixa && e.condicao === "avista") upd.agendado = !e.pago && e.agendado;
      if (Object.keys(upd).length) ok(await fin.from("stfv_parcelas").update(upd).eq("id", p0.id));
      if (!temBaixa && e.pago && e.conta_id) {
        ok(await fin.from("stfv_baixas").insert({ parcela_id: p0.id, data: e.vencimento > hoje() ? hoje() : e.vencimento, valor: r2(e.valor), conta_id: e.conta_id, forma_pagamento: e.forma_pagamento }));
      }
    }
    return;
  }

  ok(await fin.from("stfv_lancamentos").update({ condicao: e.condicao, parcelas_total: qtd, intervalo_dias: e.condicao === "parcelado" ? e.intervalo_dias : null }).eq("id", e.id));
  const novas = dividir(r2(e.valor), qtd).map((v, i) => ({
    numero: i + 1, vencimento: somaDias(e.vencimento, i * (e.intervalo_dias || 30)), valor: v,
    forma_pagamento: e.forma_pagamento, conta_id: e.conta_id, agendado: e.condicao === "avista" && !e.pago && e.agendado,
  }));
  // Apaga e recria numa transação só (função do banco); se ainda não existir, faz em 2 passos com cópia para desfazer.
  let criadas: { id: string; vencimento: string; valor: number }[];
  const rpc = await fin.rpc("stfv_refazer_parcelas", { p_lancamento: e.id, p_parcelas: novas });
  if (!rpc.error) criadas = rpc.data as { id: string; vencimento: string; valor: number }[];
  else if (/stfv_refazer_parcelas|function|schema cache/i.test(rpc.error.message)) {
    const backup = parcelas.map((p) => ({ lancamento_id: e.id, numero: p.numero, vencimento: p.vencimento, previsao: p.previsao, valor: p.valor, forma_pagamento: p.forma_pagamento, conta_id: p.conta_id, agendado: p.agendado, desconsiderado: p.desconsiderado }));
    ok(await fin.from("stfv_parcelas").delete().eq("lancamento_id", e.id));
    const r = await fin.from("stfv_parcelas").insert(novas.map((x) => ({ ...x, lancamento_id: e.id }))).select("id, vencimento, valor");
    if (r.error) { await fin.from("stfv_parcelas").insert(backup); throw new Error(r.error.message); }
    criadas = r.data as { id: string; vencimento: string; valor: number }[];
  } else throw new Error(rpc.error.message);
  if (e.condicao === "avista" && e.pago && e.conta_id && criadas[0]) {
    ok(await fin.from("stfv_baixas").insert({ parcela_id: criadas[0].id, data: criadas[0].vencimento > hoje() ? hoje() : criadas[0].vencimento, valor: Number(criadas[0].valor), conta_id: e.conta_id, forma_pagamento: e.forma_pagamento }));
  }
}

async function alvosDaSerie(atual: Lancamento, escopo: EscopoSerie): Promise<string[]> {
  if (escopo === "atual" || !atual.serie_id) return [atual.id];
  const serie = ok(await fin.from("stfv_v_parcelas").select("lancamento_id, vencimento, pago, serie_n").eq("serie_id", atual.serie_id)) as
    { lancamento_id: string; vencimento: string; pago: number; serie_n: number }[];
  const h = hoje();
  const ids = serie.filter((p) => {
    if (p.lancamento_id === atual.id) return true;
    if (escopo === "todos") return true;
    if (Number(p.pago) > 0) return false;
    if (escopo === "nao_vencidos") return p.vencimento >= h && (p.serie_n ?? 0) > (atual.serie_n ?? 0);
    return true; // em_aberto: vencidos + a vencer sem baixa
  }).map((p) => p.lancamento_id);
  return [...new Set(ids)];
}

/** Edita uma parcela (vencimento, valor, forma, conta) — "Editar" na tabela de pagamentos. */
export async function editarParcela(id: string, campos: { vencimento?: string; previsao?: string | null; valor?: number; forma_pagamento?: string | null; conta_id?: string | null }) {
  ok(await fin.from("stfv_parcelas").update(campos).eq("id", id));
}

export async function excluirLancamentos(ids: string[], escopo: EscopoSerie = "atual") {
  let alvos = ids;
  if (escopo !== "atual" && ids.length === 1) {
    const l = await lancamento(ids[0]);
    alvos = await alvosDaSerie(l, escopo);
  }
  for (let i = 0; i < alvos.length; i += 200) ok(await fin.from("stfv_lancamentos").delete().in("id", alvos.slice(i, i + 200)));
}

// ── Baixas ───────────────────────────────────────────────────────────────────
export interface NovaBaixa { parcela_id: string; data: string; valor: number; juros: number; multa: number; desconto: number; conta_id: string; forma_pagamento: string | null; observacao: string | null }
export async function baixar(b: NovaBaixa) {
  ok(await fin.from("stfv_baixas").insert({ ...b, valor: r2(b.valor), juros: r2(b.juros), multa: r2(b.multa), desconto: r2(b.desconto) }));
}
export async function editarBaixa(id: string, b: Partial<NovaBaixa>) {
  ok(await fin.from("stfv_baixas").update(b).eq("id", id));
}
/** "Voltar para em aberto": desfaz todas as baixas das parcelas. */
export async function voltarParaEmAberto(parcelaIds: string[]) {
  for (let i = 0; i < parcelaIds.length; i += 200) ok(await fin.from("stfv_baixas").delete().in("parcela_id", parcelaIds.slice(i, i + 200)));
}
/** "Definir como pago/recebido" em lote: baixa o saldo de cada parcela. */
export async function baixarEmLote(parcelas: ParcelaV[], data: "vencimento" | string, contaPadrao: string | null) {
  const linhas = parcelas.filter((p) => p.saldo > 0 && p.situacao !== "desconsiderado").map((p) => {
    const conta = p.conta_id ?? contaPadrao;
    if (!conta) throw new Error(`"${p.descricao}" está sem conta. Escolha a conta para baixar.`);
    return { parcela_id: p.id, data: data === "vencimento" ? p.vencimento : data, valor: p.saldo, conta_id: conta, forma_pagamento: p.forma_pagamento };
  });
  if (linhas.length) ok(await fin.from("stfv_baixas").insert(linhas));
}
export async function atualizarParcelas(ids: string[], campos: Record<string, unknown>) {
  for (let i = 0; i < ids.length; i += 200) ok(await fin.from("stfv_parcelas").update(campos).in("id", ids.slice(i, i + 200)));
}
/** "Alterar valor" em lote: novo valor da parcela (e do lançamento quando é parcela única). */
export async function alterarValorParcelas(parcelas: ParcelaV[], valor: number) {
  for (const p of parcelas) {
    ok(await fin.from("stfv_parcelas").update({ valor: r2(valor) }).eq("id", p.id));
    if (p.parcelas_total === 1) ok(await fin.from("stfv_lancamentos").update({ valor: r2(valor) }).eq("id", p.lancamento_id));
  }
}

/** "Clonar lançamento": mesmo lançamento, em aberto, mesmas datas. */
export async function clonarLancamento(id: string): Promise<string> {
  const l = await lancamento(id);
  const parcelas = await parcelasDoLancamento(id);
  const rateios = l.rateio ? await rateiosDe(id) : null;
  const p0 = parcelas[0];
  const ids = await criarLancamento({
    tipo: l.tipo, pessoa_id: l.pessoa_id, data_competencia: l.data_competencia, descricao: l.descricao, valor: l.valor,
    categoria_id: l.categoria_id, centro_custo_id: l.centro_custo_id, codigo_referencia: l.codigo_referencia, rateios,
    observacoes: l.observacoes, nsu: l.nsu, condicao: l.condicao === "recorrente" ? "avista" : l.condicao, parcelas: l.parcelas_total,
    vencimento: p0?.vencimento ?? l.data_competencia, intervalo_dias: l.intervalo_dias ?? 30, recorrencia: null,
    forma_pagamento: p0?.forma_pagamento ?? null, conta_id: p0?.conta_id ?? null, pago: false, agendado: false,
  });
  return ids[0];
}

/** 14/12 (Milena): ao baixar, "repetir esta receita/despesa" — cria as próximas N ocorrências mensais
 *  (mesmo cliente/fornecedor, categoria, centro, valor e dia de vencimento), como uma série recorrente. */
export async function repetirLancamento(lancId: string, base: { vencimento: string; valor: number }, vezes: number): Promise<number> {
  const l = await lancamento(lancId);
  const parcelas = await parcelasDoLancamento(lancId);
  const p0 = parcelas[0];
  const n = Math.max(1, Math.min(60, Math.floor(vezes)));
  const dia = Number(base.vencimento.slice(8, 10)) || null;
  const umaParcela = (l.parcelas_total ?? 1) <= 1;
  const ids = await criarLancamento({
    tipo: l.tipo, pessoa_id: l.pessoa_id, data_competencia: somaMeses(l.data_competencia, 1), descricao: l.descricao, valor: base.valor,
    categoria_id: l.categoria_id, centro_custo_id: l.centro_custo_id, codigo_referencia: l.codigo_referencia,
    rateios: umaParcela && l.rateio ? await rateiosDe(lancId) : null,
    observacoes: l.observacoes, nsu: null, condicao: "recorrente", parcelas: 1,
    vencimento: somaMeses(base.vencimento, 1, dia), intervalo_dias: 30,
    recorrencia: { intervalo: 1, frequencia: "mes", ocorrencias: n, dia_cobranca: dia },
    forma_pagamento: p0?.forma_pagamento ?? null, conta_id: p0?.conta_id ?? null, pago: false, agendado: false,
  });
  return ids.length;
}

// ── Transferências ───────────────────────────────────────────────────────────
export async function criarTransferencia(t: Omit<Transferencia, "id">) {
  ok(await fin.from("stfv_transferencias").insert({ ...t, valor: r2(t.valor) }));
}
export async function excluirTransferencia(id: string) {
  ok(await fin.from("stfv_transferencias").delete().eq("id", id));
}
