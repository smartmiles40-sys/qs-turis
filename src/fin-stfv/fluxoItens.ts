// src/fin-stfv/fluxoItens.ts
// -----------------------------------------------------------------------------
// O que está por trás de cada valor do Fluxo de caixa (17/12/2026, Everton: "quando
// eu clicar em algum valor, preciso ver do que se trata"). Lê as MESMAS consultas que
// formam o número (stfv_itens_caixa = realizado, stfv_itens_vencimento = previsto),
// com o mesmo filtro de conta e o mesmo rateio, para a lista somar igual à célula.
// -----------------------------------------------------------------------------
import { fin, ok, todos } from "./db";
import { transferenciasNoPeriodo } from "./api";
import { abertasAte } from "./relatorios";
import { filtroDeCategoria } from "./fluxoRegras";

export interface Alvo {
  titulo: string; de: string; ate: string; contas: string[];
  /** "real" = baixas; "prev" = vencimentos; "dia" = fluxo diário (baixado até hoje + em aberto a partir de hoje). */
  modo: "real" | "prev" | "dia";
  tipo: "receber" | "pagar" | "te" | "ts" | "transf";
  /** null = todas; "_sem" = sem categoria. */
  cats: string[] | null;
  /** O número da célula clicada (conferência com a soma da lista). */
  valor: number;
}
export interface ItemFluxo {
  chave: string; data: string; descricao: string; pessoa: string | null; categoria: string | null; conta: string | null;
  /** Entrada +, saída −. */
  valor: number; situacao: string;
  lancamento?: string; parcela?: string; baixa?: string;
}

type Linha = { chave: string; data: string; tipo: "pagar" | "receber"; categoria_id: string | null; pessoa_id: string | null; conta_id: string | null; descricao: string; valor: number; situacao?: string };

async function itensDoBanco(a: Alvo): Promise<ItemFluxo[]> {
  const real = a.modo === "real";
  const f = filtroDeCategoria(a.cats);
  const linhas = await todos<Linha>((de, ate) => {
    let q = fin.rpc(real ? "stfv_itens_caixa" : "stfv_itens_vencimento", { p_de: a.de, p_ate: a.ate }).eq("tipo", a.tipo);
    if (f.tipo === "in") q = q.in("categoria_id", f.ids);
    else if (f.tipo === "nulo") q = q.is("categoria_id", null);
    else if (f.tipo === "or") q = q.or(f.expr);
    if (a.contas.length) q = q.in("conta_id", a.contas);
    return q.order("chave").range(de, ate);
  });
  return linhas.map((l) => {
    const id = l.chave.split(":")[0];
    return { chave: l.chave, data: l.data, descricao: l.descricao, pessoa: l.pessoa_id, categoria: l.categoria_id, conta: l.conta_id,
      valor: (l.tipo === "receber" ? 1 : -1) * Number(l.valor), situacao: real ? "pago" : l.situacao ?? "aberto", ...(real ? { baixa: id } : { parcela: id }) };
  });
}

async function transferencias(a: Alvo): Promise<ItemFluxo[]> {
  const conta = (id: string) => !a.contas.length || a.contas.includes(id);
  const out: ItemFluxo[] = [];
  for (const t of await transferenciasNoPeriodo(a.de, a.ate)) {
    const base = { data: t.data, descricao: t.descricao, pessoa: null, categoria: null, situacao: "transferencia" };
    if (a.tipo !== "ts" && conta(t.conta_destino_id)) out.push({ ...base, chave: `te-${t.id}`, conta: t.conta_destino_id, valor: t.valor });
    if (a.tipo !== "te" && conta(t.conta_origem_id)) out.push({ ...base, chave: `ts-${t.id}`, conta: t.conta_origem_id, valor: -t.valor });
  }
  return out;
}

/** Um dia do fluxo diário: mesma regra de fluxoDiario (passado = baixado; hoje = baixado + em aberto até hoje; futuro = em aberto no dia). */
async function itensDoDia(a: Alvo, hoje: string): Promise<ItemFluxo[]> {
  const conta = (id: string | null) => !a.contas.length || (id != null && a.contas.includes(id));
  const out: ItemFluxo[] = [];
  if (a.de <= hoje) {
    type M = { id: string; data: string; conta_id: string | null; valor: number; descricao: string; categoria_id: string | null; pessoa_id: string | null; lancamento_id: string };
    const ms = await todos<M>((de, ate) => fin.from("stfv_v_movimentos").select("id, data, conta_id, valor, descricao, categoria_id, pessoa_id, lancamento_id").eq("data", a.de).eq("origem", "baixa").order("id").range(de, ate));
    for (const m of ms) {
      const v = Number(m.valor);
      if (conta(m.conta_id) && (v >= 0) === (a.tipo === "receber")) out.push({ chave: m.id, data: m.data, descricao: m.descricao, pessoa: m.pessoa_id, categoria: m.categoria_id, conta: m.conta_id, valor: v, situacao: "pago", lancamento: m.lancamento_id });
    }
  }
  if (a.de >= hoje) {
    for (const p of await abertasAte(a.de)) {
      if (p.tipo !== a.tipo || !conta(p.conta_id) || (a.de > hoje && p.vencimento !== a.de)) continue;
      out.push({ chave: `p-${p.id}`, data: p.vencimento, descricao: p.descricao, pessoa: p.pessoa_id, categoria: p.categoria_id, conta: p.conta_id, valor: (p.tipo === "receber" ? 1 : -1) * p.saldo, situacao: p.situacao, lancamento: p.lancamento_id });
    }
  }
  return out;
}

export async function detalharFluxo(a: Alvo, hoje: string): Promise<ItemFluxo[]> {
  const l = a.tipo === "te" || a.tipo === "ts" || a.tipo === "transf" ? await transferencias(a) : a.modo === "dia" ? await itensDoDia(a, hoje) : await itensDoBanco(a);
  return l.sort((x, y) => x.data.localeCompare(y.data) || Math.abs(y.valor) - Math.abs(x.valor));
}

/** De qual lançamento é o item (a consulta do fluxo devolve a baixa ou a parcela). */
export async function lancamentoDoItem(i: ItemFluxo): Promise<string | null> {
  if (i.lancamento) return i.lancamento;
  const parcela = i.parcela ?? (i.baixa ? (ok(await fin.from("stfv_baixas").select("parcela_id").eq("id", i.baixa).single()) as { parcela_id: string }).parcela_id : null);
  if (!parcela) return null;
  return (ok(await fin.from("stfv_parcelas").select("lancamento_id").eq("id", parcela).single()) as { lancamento_id: string }).lancamento_id;
}
