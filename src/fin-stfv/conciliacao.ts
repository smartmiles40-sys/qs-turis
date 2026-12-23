// src/fin-stfv/conciliacao.ts
// -----------------------------------------------------------------------------
// Conciliação bancária (mapa §5.3–5.4): importa o extrato (.OFX), sugere o
// lançamento em aberto que bate ("Encontramos" = mesmo valor e data; "Quase lá"
// = mesmo valor, vencimento ±5 dias) e concilia: baixa um lançamento existente
// com a data/valor do banco, cria um lançamento novo já pago/recebido, ou cria
// uma transferência. "Arquivar" tira a linha da fila sem lançar nada.
// -----------------------------------------------------------------------------
import { fin, ok, todos, numerar, type ParcelaV } from "./db";
import { criarLancamento, parcelasDoLancamento } from "./api";
import { deYmd, lerValor, r2, somaDias } from "./fmt";

export interface LinhaBanco {
  id: string; conta_id: string; fitid: string; data: string; valor: number; descricao: string | null;
  status: "pendente" | "conciliado" | "arquivado"; baixa_id: string | null; transferencia_id: string | null;
  /** 13/12: o que a conciliação automática (Asaas) fez — ou, se começa com "conferir:", por que parou. */
  auto?: string | null;
  /** 23/12: "juntadas" = baixas que JÁ existiam (Conta Azul) ligadas a esta linha; taxa_lanc = a taxa lançada junto. */
  detalhe?: { juntadas?: string[]; taxa_lanc?: string | null; [k: string]: unknown } | null;
}
export interface TxOfx { fitid: string; data: string; valor: number; descricao: string }

/** Lê o .OFX (SGML ou XML, Windows-1252 ou UTF-8). */
export async function lerOfx(arquivo: File): Promise<TxOfx[]> {
  const buf = await arquivo.arrayBuffer();
  const cab = new TextDecoder("latin1").decode(buf.slice(0, 600));
  const texto = new TextDecoder(/CHARSET:\s*1252|ENCODING:\s*USASCII/i.test(cab) && !/UTF-?8/i.test(cab) ? "windows-1252" : "utf-8").decode(buf);
  const campo = (bloco: string, tag: string) => {
    const m = bloco.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
    return m ? m[1].trim() : "";
  };
  const blocos = texto.split(/<STMTTRN>/i).slice(1);
  const saida: TxOfx[] = [];
  blocos.forEach((b, i) => {
    const dt = campo(b, "DTPOSTED");
    const bruto = campo(b, "TRNAMT");
    const valor = bruto.includes(",") ? lerValor(bruto) : Number(bruto);
    if (!/^\d{8}/.test(dt) || !Number.isFinite(valor)) return;
    const data = `${dt.slice(0, 4)}-${dt.slice(4, 6)}-${dt.slice(6, 8)}`;
    const descricao = [campo(b, "NAME"), campo(b, "MEMO")].filter(Boolean).filter((v, j, a) => a.indexOf(v) === j).join(" · ");
    const fitid = campo(b, "FITID") || `${data}|${valor}|${descricao}|${i}`;
    saida.push({ fitid, data, valor: r2(valor), descricao });
  });
  return saida;
}

export async function importarExtrato(contaId: string, txs: TxOfx[]): Promise<{ novas: number; repetidas: number }> {
  let novas = 0;
  for (let i = 0; i < txs.length; i += 300) {
    const lote = txs.slice(i, i + 300).map((t) => ({ conta_id: contaId, ...t }));
    const r = ok(await fin.from("stfv_extrato_bancario").upsert(lote, { onConflict: "conta_id,fitid", ignoreDuplicates: true }).select("id")) as { id: string }[];
    novas += r.length;
  }
  return { novas, repetidas: txs.length - novas };
}

/** 14/12 (Milena): o último período importado daquela conta (o lote mais recente) e até que dia já tem extrato. */
export async function ultimoPeriodo(contaId: string): Promise<{ de: string; ate: string; em: string; qtd: number; ateGeral: string } | null> {
  const ult = ok(await fin.from("stfv_extrato_bancario").select("importado_em").eq("conta_id", contaId).order("importado_em", { ascending: false }).limit(1)) as { importado_em: string }[];
  if (!ult.length) return null;
  const em = ult[0].importado_em;
  const desde = new Date(new Date(em).getTime() - 120_000).toISOString();
  const lote = ok(await fin.from("stfv_extrato_bancario").select("data").eq("conta_id", contaId).gte("importado_em", desde).lte("importado_em", em).order("data").limit(5000)) as { data: string }[];
  const geral = ok(await fin.from("stfv_extrato_bancario").select("data").eq("conta_id", contaId).order("data", { ascending: false }).limit(1)) as { data: string }[];
  if (!lote.length) return null;
  return { de: lote[0].data, ate: lote[lote.length - 1].data, em, qtd: lote.length, ateGeral: geral[0]?.data ?? lote[lote.length - 1].data };
}

/** Período declarado no próprio arquivo (<DTSTART>/<DTEND>), se houver. */
export async function periodoDoOfx(arquivo: File): Promise<{ de: string; ate: string } | null> {
  const t = new TextDecoder("latin1").decode(await arquivo.arrayBuffer());
  const pega = (tag: string) => t.match(new RegExp(`<${tag}>\\s*(\\d{8})`, "i"))?.[1];
  const a = pega("DTSTART"), b = pega("DTEND");
  const iso = (x: string) => `${x.slice(0, 4)}-${x.slice(4, 6)}-${x.slice(6, 8)}`;
  return a && b ? { de: iso(a), ate: iso(b) } : null;
}

export async function linhasDoBanco(contaId: string, status: LinhaBanco["status"]): Promise<LinhaBanco[]> {
  return (await todos<LinhaBanco>((a, b) => fin.from("stfv_extrato_bancario").select("*").eq("conta_id", contaId).eq("status", status)
    .order("data", { ascending: status === "pendente" }).order("id").range(a, b))).map((l) => ({ ...l, valor: Number(l.valor) }));
}
export async function pendenciasPorConta(): Promise<Record<string, number>> {
  const r = await todos<{ conta_id: string }>((a, b) => fin.from("stfv_extrato_bancario").select("conta_id").eq("status", "pendente").order("id").range(a, b));
  const out: Record<string, number> = {};
  for (const x of r) out[x.conta_id] = (out[x.conta_id] ?? 0) + 1;
  return out;
}

/** Lançamentos em aberto candidatos (para sugestão e "Buscar lançamento"). */
export async function abertosParaConciliar(de: string, ate: string): Promise<ParcelaV[]> {
  return (await todos<ParcelaV>((a, b) => fin.from("stfv_v_parcelas").select("*").gte("vencimento", de).lte("vencimento", ate)
    .in("situacao", ["aberto", "atrasado", "parcial"]).order("id").range(a, b))).map(numerar);
}

export type Sugestao = { parcela: ParcelaV; nivel: "Encontramos" | "Quase lá" };
export function sugerir(l: LinhaBanco, abertos: ParcelaV[]): Sugestao[] {
  const tipo = l.valor < 0 ? "pagar" : "receber";
  const v = Math.abs(l.valor);
  const d0 = deYmd(l.data).getTime();
  return abertos
    .filter((p) => p.tipo === tipo && Math.abs(p.saldo - v) < 0.005 && (!p.conta_id || p.conta_id === l.conta_id))
    .map((p) => ({ p, dias: Math.abs(deYmd(p.vencimento).getTime() - d0) / 86400000 }))
    .filter((x) => x.dias <= 5)
    .sort((a, b) => a.dias - b.dias)
    .map((x) => ({ parcela: x.p, nivel: x.dias === 0 ? "Encontramos" as const : "Quase lá" as const }));
}

async function marcar(linhaId: string, campos: { baixa_id?: string | null; transferencia_id?: string | null; status: LinhaBanco["status"] }) {
  ok(await fin.from("stfv_extrato_bancario").update({ ...campos, conciliado_em: campos.status === "conciliado" ? new Date().toISOString() : null }).eq("id", linhaId));
}

/** Concilia com lançamento existente: baixa com a data e o valor do banco (o que passar do saldo vira juros). */
export async function conciliarComParcela(l: LinhaBanco, p0: ParcelaV) {
  // 12/12: lê o saldo ATUAL da parcela (não o da tela) — evita baixar duas vezes a mesma conta.
  const atual = ok(await fin.from("stfv_v_parcelas").select("*").eq("id", p0.id).single()) as ParcelaV;
  const p = numerar(atual);
  if (p.saldo <= 0.004) throw new Error(`"${p.descricao}" já está paga. Escolha outro lançamento.`);
  const v = Math.abs(l.valor);
  const valor = Math.min(v, p.saldo);
  const juros = r2(Math.max(0, v - p.saldo));
  const b = ok(await fin.from("stfv_baixas").insert({ parcela_id: p.id, data: l.data, valor: r2(valor), juros, conta_id: l.conta_id, forma_pagamento: p.forma_pagamento, observacao: "Conciliado com o extrato" }).select("id").single()) as { id: string };
  await marcar(l.id, { baixa_id: b.id, status: "conciliado" });
}

// ── 15/12 (Milena): um lançamento do banco paga VÁRIOS lançamentos (igual "Revisar valores" do Conta Azul) ──
// Ela marca os lançamentos; cada um tem valor a baixar (padrão = o que está em aberto; menos = baixa parcial),
// juros, multa e desconto. Só concilia quando Banco − Selecionado = 0. Cada baixa guarda o extrato_id, então o
// "Desfazer conciliação" apaga todas juntas.
export interface ItemConc { parcela: ParcelaV; valor: number; juros: number; multa: number; desconto: number }
export const valorFinalItem = (i: Pick<ItemConc, "valor" | "juros" | "multa" | "desconto">) => r2(i.valor + i.juros + i.multa - i.desconto);

/** Todos os em aberto de um tipo, sem janela de data (o "Buscar lançamento" acha a conta de qualquer mês). */
export async function abertosDoTipo(tipo: "pagar" | "receber"): Promise<ParcelaV[]> {
  return (await todos<ParcelaV>((a, b) => fin.from("stfv_v_parcelas").select("*").eq("tipo", tipo)
    .in("situacao", ["aberto", "atrasado", "parcial"]).order("vencimento").order("id").range(a, b))).map(numerar);
}

export async function conciliarComVarias(l: LinhaBanco, itens: ItemConc[]) {
  if (!itens.length) throw new Error("Marque pelo menos um lançamento.");
  const banco = r2(Math.abs(l.valor));
  const soma = r2(itens.reduce((s, i) => s + valorFinalItem(i), 0));
  if (Math.abs(soma - banco) > 0.004) throw new Error(`A soma (R$ ${soma.toFixed(2)}) não bate com o banco (R$ ${banco.toFixed(2)}).`);
  // Saldo ATUAL de cada um (não o da tela): nunca baixa duas vezes nem passa do que está em aberto.
  const atuais = (ok(await fin.from("stfv_v_parcelas").select("*").in("id", itens.map((i) => i.parcela.id))) as ParcelaV[]).map(numerar);
  for (const i of itens) {
    const a = atuais.find((x) => x.id === i.parcela.id);
    if (!a || a.saldo <= 0.004) throw new Error(`"${i.parcela.descricao}" já está paga. Tire ela da lista.`);
    if (i.valor <= 0) throw new Error(`"${i.parcela.descricao}": o valor a baixar precisa ser maior que zero.`);
    if (i.valor - a.saldo > 0.004) throw new Error(`"${i.parcela.descricao}": em aberto só R$ ${a.saldo.toFixed(2)}. O que passar vira juros.`);
    if (i.juros < 0 || i.multa < 0 || i.desconto < 0) throw new Error("Juros, multa e desconto não podem ser negativos.");
  }
  const feitas: string[] = [];
  try {
    for (const i of itens) {
      const b = ok(await fin.from("stfv_baixas").insert({
        parcela_id: i.parcela.id, data: l.data, valor: r2(i.valor), juros: r2(i.juros), multa: r2(i.multa), desconto: r2(i.desconto),
        conta_id: l.conta_id, forma_pagamento: i.parcela.forma_pagamento, extrato_id: l.id,
        observacao: itens.length > 1 ? `Conciliado com o extrato (1 lançamento do banco → ${itens.length})` : "Conciliado com o extrato",
      }).select("id").single()) as { id: string };
      feitas.push(b.id);
    }
    await marcar(l.id, { baixa_id: feitas[0], status: "conciliado" });
  } catch (e) {
    // Deu erro no meio: desfaz o que já baixou (não deixa conciliação pela metade).
    if (feitas.length) await fin.from("stfv_baixas").delete().in("id", feitas);
    throw e;
  }
}

export async function conciliarComNovo(l: LinhaBanco, d: { descricao: string; categoria_id: string; pessoa_id: string | null; centro_custo_id: string | null }) {
  const [lancId] = await criarLancamento({
    tipo: l.valor < 0 ? "pagar" : "receber", pessoa_id: d.pessoa_id, data_competencia: l.data, descricao: d.descricao, valor: Math.abs(l.valor),
    categoria_id: d.categoria_id, centro_custo_id: d.centro_custo_id, codigo_referencia: null, rateios: null, observacoes: null, nsu: null,
    condicao: "avista", parcelas: 1, vencimento: l.data, intervalo_dias: 30, recorrencia: null, forma_pagamento: null, conta_id: l.conta_id, pago: true, agendado: false,
  });
  ok(await fin.from("stfv_lancamentos").update({ origem: "Conciliação bancária" }).eq("id", lancId));
  const [p] = await parcelasDoLancamento(lancId);
  const b = ok(await fin.from("stfv_baixas").select("id").eq("parcela_id", p.id).limit(1).single()) as { id: string };
  await marcar(l.id, { baixa_id: b.id, status: "conciliado" });
}

export async function conciliarComTransferencia(l: LinhaBanco, outraConta: string, descricao: string) {
  const saida = l.valor < 0;
  // 23/12 (Milena): a transferência já existe (veio do Conta Azul ou da conciliação da outra conta)?
  // Liga nela em vez de criar outra — antes ficava em dobro e o extrato mostrava "Só no sistema".
  const origem = saida ? l.conta_id : outraConta, destino = saida ? outraConta : l.conta_id;
  const candidatas = ok(await fin.from("stfv_transferencias").select("id, data")
    .eq("conta_origem_id", origem).eq("conta_destino_id", destino).eq("valor", Math.abs(l.valor))
    .gte("data", somaDias(l.data, -3)).lte("data", somaDias(l.data, 3))) as { id: string; data: string }[];
  if (candidatas.length) {
    const usadas = ok(await fin.from("stfv_extrato_bancario").select("transferencia_id")
      .eq("conta_id", l.conta_id).in("transferencia_id", candidatas.map((c) => c.id))) as { transferencia_id: string }[];
    const livre = candidatas.filter((c) => !usadas.some((u) => u.transferencia_id === c.id))
      .sort((x, y) => Math.abs(deYmd(x.data).getTime() - deYmd(l.data).getTime()) - Math.abs(deYmd(y.data).getTime() - deYmd(l.data).getTime()))[0];
    if (livre) {
      ok(await fin.from("stfv_extrato_bancario").update({ transferencia_id: livre.id, status: "conciliado", conciliado_em: new Date().toISOString(), auto: "ja_lancado" }).eq("id", l.id));
      return;
    }
  }
  const t = ok(await fin.from("stfv_transferencias").insert({
    conta_origem_id: saida ? l.conta_id : outraConta, conta_destino_id: saida ? outraConta : l.conta_id, descricao, data: l.data, valor: Math.abs(l.valor),
  }).select("id").single()) as { id: string };
  await marcar(l.id, { transferencia_id: t.id, status: "conciliado" });
}

/** Desfazer conciliação: apaga a baixa/transferência criada e a linha volta para pendente. */
export async function desfazerConciliacao(l: LinhaBanco) {
  // 23/12: linha ligada a baixas que JÁ existiam: só solta a ligação (as baixas do cliente ficam); a taxa lançada junto sai.
  if (l.detalhe?.juntadas?.length) {
    if (l.detalhe.taxa_lanc) ok(await fin.from("stfv_lancamentos").delete().eq("id", l.detalhe.taxa_lanc).eq("origem", "Conciliação bancária"));
    const { juntadas: _j, taxa_lanc: _t, ...resto } = l.detalhe;
    ok(await fin.from("stfv_extrato_bancario").update({ baixa_id: null, transferencia_id: null, status: "pendente", conciliado_em: null, auto: null, detalhe: resto }).eq("id", l.id));
    return;
  }
  if (l.baixa_id) {
    // Se o lançamento foi CRIADO pela conciliação, sai junto (12/12: antes ficava sobrando em aberto).
    const b = ok(await fin.from("stfv_baixas").select("parcela_id").eq("id", l.baixa_id).maybeSingle()) as { parcela_id: string } | null;
    const lanc = b ? (ok(await fin.from("stfv_parcelas").select("lancamento_id, stfv_lancamentos(origem)").eq("id", b.parcela_id).maybeSingle()) as { lancamento_id: string; stfv_lancamentos: { origem: string } | null } | null) : null;
    if (lanc?.stfv_lancamentos?.origem === "Conciliação bancária" || lanc?.stfv_lancamentos?.origem === "Asaas automático") ok(await fin.from("stfv_lancamentos").delete().eq("id", lanc.lancamento_id));
    else ok(await fin.from("stfv_baixas").delete().eq("id", l.baixa_id));
  }
  // 15/12: as outras baixas da mesma linha (conciliação com vários lançamentos).
  ok(await fin.from("stfv_baixas").delete().eq("extrato_id", l.id));
  // 23/12: transferência que já existia (Conta Azul/outra conta) ou usada pelo extrato da outra conta não é apagada — só solta.
  if (l.transferencia_id && l.auto !== "ja_lancado") {
    const outras = ok(await fin.from("stfv_extrato_bancario").select("id").eq("transferencia_id", l.transferencia_id).neq("id", l.id)) as { id: string }[];
    if (!outras.length) ok(await fin.from("stfv_transferencias").delete().eq("id", l.transferencia_id));
  }
  await marcar(l.id, { baixa_id: null, transferencia_id: null, status: "pendente" });
  ok(await fin.from("stfv_extrato_bancario").update({ auto: null }).eq("id", l.id));
}
export async function arquivar(l: LinhaBanco, voltar = false) { await marcar(l.id, { status: voltar ? "pendente" : "arquivado" }); }

export const janela = (linhas: LinhaBanco[]) => {
  const datas = linhas.map((l) => l.data).sort();
  return { de: somaDias(datas[0] ?? "2000-01-01", -5), ate: somaDias(datas.at(-1) ?? "2000-01-01", 5) };
};

// ── 13/12: Asaas (extrato pela API, concilia sozinho o que é certo) ──────────
export interface SyncAsaas { em?: string; lidos?: number; pendentes?: number; feitos?: Record<string, number>; erro?: string }
/** Busca o extrato do Asaas agora (a rotina também roda sozinha a cada 15 min, das 7h às 22h). */
export async function buscarAsaas(): Promise<SyncAsaas> {
  const { data, error } = await fin.functions.invoke("asaas-sync", { body: {} });
  if (error) {
    let m = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.erro) m = j.erro; } catch { /* */ }
    throw new Error(m);
  }
  return data as SyncAsaas;
}
export async function ultimaSyncAsaas(): Promise<SyncAsaas | null> {
  const r = ok(await fin.from("stfv_config").select("valor").eq("chave", "asaas_ultima_sync").maybeSingle()) as { valor: string } | null;
  try { return r?.valor ? JSON.parse(r.valor) as SyncAsaas : null; } catch { return null; }
}
export const AUTO_ROTULO: Record<string, string> = { juntadas: "ligado a baixas que já estavam lançadas", venda: "pela venda do Agente Pro", baixa: "baixa automática", tarifa: "tarifa automática", transferencia: "transferência automática", ja_lancado: "já estava lançado" };

// ── 23/12 (Milena): repasse que junta vários clientes JÁ BAIXADOS (ex.: TED da Pagar.me; baixas vindas do Conta Azul) ──
// Não cria baixa nem mexe no cliente: liga a linha do banco às baixas que já existem nessa conta. Se o banco veio
// menor (taxa da maquininha), a diferença vira uma despesa já paga, na mesma data. Desfazer só solta a ligação.
export interface BaixaJa { id: string; data: string; valor: number; descricao: string; pessoa_id: string | null; observacao: string | null }

export async function baixasParaJuntar(l: LinhaBanco): Promise<BaixaJa[]> {
  const de = somaDias(l.data, -15), ate = somaDias(l.data, 5);
  const tipo = l.valor < 0 ? "pagar" : "receber";
  type Raw = { id: string; data: string; valor: number; juros: number | null; multa: number | null; desconto: number | null; extrato_id: string | null; observacao: string | null;
    stfv_parcelas: { stfv_lancamentos: { tipo: string; descricao: string; pessoa_id: string | null } | null } | null };
  const [bx, usadas] = await Promise.all([
    todos<Raw>((a, b) => fin.from("stfv_baixas").select("id,data,valor,juros,multa,desconto,extrato_id,observacao,stfv_parcelas(stfv_lancamentos(tipo,descricao,pessoa_id))")
      .eq("conta_id", l.conta_id).gte("data", de).lte("data", ate).is("extrato_id", null).order("data").order("id").range(a, b).returns<Raw[]>()),
    todos<{ baixa_id: string | null; detalhe: LinhaBanco["detalhe"] }>((a, b) => fin.from("stfv_extrato_bancario").select("baixa_id,detalhe")
      .eq("conta_id", l.conta_id).eq("status", "conciliado").gte("data", somaDias(de, -30)).order("id").range(a, b)),
  ]);
  const ligadas = new Set<string>();
  for (const u of usadas) { if (u.baixa_id) ligadas.add(u.baixa_id); for (const j of u.detalhe?.juntadas ?? []) ligadas.add(j); }
  return bx.filter((b) => !ligadas.has(b.id) && b.stfv_parcelas?.stfv_lancamentos?.tipo === tipo).map((b) => ({
    id: b.id, data: b.data, valor: r2(Number(b.valor) + Number(b.juros ?? 0) + Number(b.multa ?? 0) - Number(b.desconto ?? 0)),
    descricao: b.stfv_parcelas?.stfv_lancamentos?.descricao ?? "—", pessoa_id: b.stfv_parcelas?.stfv_lancamentos?.pessoa_id ?? null, observacao: b.observacao,
  }));
}

export async function conciliarJuntando(l: LinhaBanco, baixas: BaixaJa[], taxa: { categoria_id: string } | null) {
  if (!baixas.length) throw new Error("Marque as baixas que formam este valor do banco.");
  const banco = r2(Math.abs(l.valor));
  const soma = r2(baixas.reduce((s, b) => s + b.valor, 0));
  const dif = r2(soma - banco);
  if (dif < -0.004) throw new Error(`As baixas marcadas (R$ ${soma.toFixed(2)}) somam menos que o banco (R$ ${banco.toFixed(2)}). Marque mais.`);
  if (dif > 0.004 && !taxa) throw new Error(`Sobram R$ ${dif.toFixed(2)}: escolha a categoria da taxa ou desmarque baixas.`);
  // Ninguém ligou essas baixas a outra linha enquanto a tela estava aberta?
  const ids = baixas.map((b) => b.id);
  const ja = ok(await fin.from("stfv_extrato_bancario").select("id").in("baixa_id", ids).limit(1)) as { id: string }[];
  if (ja.length) throw new Error("Uma das baixas marcadas já foi ligada a outra linha do extrato. Atualize a tela.");
  let taxaLanc: string | null = null;
  if (dif > 0.004 && taxa) {
    [taxaLanc] = await criarLancamento({
      tipo: l.valor < 0 ? "receber" : "pagar", pessoa_id: null, data_competencia: l.data, descricao: `Taxa do repasse · ${l.descricao ?? "extrato"}`.slice(0, 200), valor: dif,
      categoria_id: taxa.categoria_id, centro_custo_id: null, codigo_referencia: null, rateios: null, observacoes: null, nsu: null,
      condicao: "avista", parcelas: 1, vencimento: l.data, intervalo_dias: 30, recorrencia: null, forma_pagamento: null, conta_id: l.conta_id, pago: true, agendado: false,
    });
    ok(await fin.from("stfv_lancamentos").update({ origem: "Conciliação bancária" }).eq("id", taxaLanc));
  }
  const { error } = await fin.from("stfv_extrato_bancario").update({
    status: "conciliado", baixa_id: ids[0], conciliado_em: new Date().toISOString(), auto: "juntadas",
    detalhe: { ...(l.detalhe ?? {}), juntadas: ids, taxa_lanc: taxaLanc },
  }).eq("id", l.id);
  if (error) { if (taxaLanc) await fin.from("stfv_lancamentos").delete().eq("id", taxaLanc); throw new Error(error.message); }
}
