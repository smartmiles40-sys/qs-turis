// src/fin-stfv/ligacaoSolicitacao.tsx
// -----------------------------------------------------------------------------
// SOLICITAÇÃO DE PAGAMENTO ↔ CONTAS A PAGAR (Everton, 22/12/2026): "quando for
// provisionado, já precisa deixar provisionado no centro de custo e na data
// para pagamento… para não precisar lançar manualmente no contas a pagar".
//
//   Provisionar  → cria o lançamento "a pagar" (fornecedor, categoria, centro de
//                  custo do pedido, vencimento = data em que vai pagar; provisão
//                  com N parcelas gera as N parcelas com as mesmas datas).
//   Marcar pago  → dá baixa na parcela, na conta que pagou (se o pedido nunca foi
//                  provisionado, cria o lançamento antes).
//   Desfazer     → apaga a baixa; tirar de provisionado apaga o lançamento
//                  (só se nada foi pago); parcela cancelada vira desconsiderada.
//
// A chave é o código de referência "SOL-<nº>" com origem "Solicitação de
// pagamento" — dá pra achar o pedido a partir do lançamento e vice-versa.
// Cartão da empresa NÃO entra: ele chega pela fatura do cartão.
// Roda com o login do Financeiro - STFV (RLS do banco do financeiro).
// -----------------------------------------------------------------------------
import { fin, ok } from "./db";
import CamposCp from "./CamposCp";
import { r2, somaDias, somaMeses } from "./fmt";
import { valorDe, type FormPagamento } from "@/solicitacoes/pagamento";
import type { DadosCp, LigacaoContasPagar, SolCp } from "@/solicitacoes/ligacaoContasPagar";

const ORIGEM = "Solicitação de pagamento";
const ref = (numero: number) => `SOL-${numero}`;
const FORMA_PIX = "Pix - Pagamento Instantâneo";

interface LancCp { id: string; categoria_id: string | null; centro_custo_id: string | null }
interface ParcCp { id: string; numero: number; valor: number; forma_pagamento: string | null }

async function buscar(numero: number): Promise<LancCp | null> {
  const l = ok(await fin.from("stfv_lancamentos").select("id, categoria_id, centro_custo_id")
    .eq("origem", ORIGEM).eq("codigo_referencia", ref(numero)).order("criado_em").limit(1)) as LancCp[];
  return l[0] ?? null;
}
async function parcelasDe(lancId: string): Promise<ParcCp[]> {
  return (ok(await fin.from("stfv_parcelas").select("id, numero, valor, forma_pagamento").eq("lancamento_id", lancId).order("numero")) as ParcCp[])
    .map((p) => ({ ...p, valor: Number(p.valor) }));
}
async function temBaixa(parcelaIds: string[]): Promise<boolean> {
  if (!parcelaIds.length) return false;
  const b = ok(await fin.from("stfv_baixas").select("id").in("parcela_id", parcelaIds).limit(1)) as { id: string }[];
  return b.length > 0;
}

/** Fornecedor do pedido: Pix acha pelo CPF/CNPJ; provisão, pelo nome. Não achou → cadastra como fornecedor. */
async function fornecedor(f: FormPagamento): Promise<string | null> {
  if (f.tipo === "pix") {
    const dig = (f.documento ?? "").replace(/\D/g, "");
    const nome = f.favorecido.trim();
    if (dig.length === 11 || dig.length === 14) {
      const achou = ok(await fin.from("stfv_pessoas").select("id").eq("documento", dig).limit(1)) as { id: string }[];
      if (achou[0]) return achou[0].id;
    }
    if (!nome) return null;
    const novo = ok(await fin.from("stfv_pessoas").insert({
      tipo_pessoa: dig.length === 11 ? "F" : "J", nome, documento: dig.length === 11 || dig.length === 14 ? dig : null,
      fornecedor: true, cliente: false, transportadora: false,
    }).select("id").single()) as { id: string };
    return novo.id;
  }
  const nome = (f.fornecedor ?? "").trim();
  if (!nome) return null;
  const achou = ok(await fin.from("stfv_pessoas").select("id").ilike("nome", nome.replace(/[%_]/g, "")).limit(1)) as { id: string }[];
  if (achou[0]) return achou[0].id;
  const novo = ok(await fin.from("stfv_pessoas").insert({ tipo_pessoa: "J", nome, fornecedor: true, cliente: false, transportadora: false })
    .select("id").single()) as { id: string };
  return novo.id;
}

/** As parcelas como o pedido manda: Pix = 1 na data escolhida; provisão = N, a partir do 1º vencimento. */
function plano(f: FormPagamento, data: string | null): { vencimento: string; valor: number }[] {
  const v = r2(valorDe(f));
  if (f.tipo === "pix") return [{ vencimento: data ?? f.data_limite, valor: v }];
  const n = Math.max(1, Number(f.parcelas) || 1);
  const base = f.vencimento;
  return Array.from({ length: n }, (_, i) => ({
    valor: v,
    vencimento: i === 0 ? base : f.frequencia === "semanal" ? somaDias(base, 7 * i) : f.frequencia === "quinzenal" ? somaDias(base, 14 * i) : somaMeses(base, i),
  }));
}

function observacao(s: SolCp): string {
  return [`Solicitação de pagamento #${s.numero} no Agente Pro`, s.sobre_nome, s.criado_por_nome ? `pedido por ${s.criado_por_nome}` : null]
    .filter(Boolean).join(" · ");
}

async function criar(s: SolCp, f: FormPagamento, data: string | null, d: DadosCp): Promise<string> {
  if (!d.categoria_id) throw new Error("Escolha a categoria do Contas a pagar.");
  const ps = plano(f, data);
  if (!ps[0]?.vencimento) throw new Error("Escolha a data em que vai pagar.");
  const pessoa = await fornecedor(f);
  const n = ps.length;
  const l = ok(await fin.from("stfv_lancamentos").insert({
    tipo: "pagar", pessoa_id: pessoa, data_competencia: ps[0].vencimento, descricao: s.titulo.trim().slice(0, 300),
    valor: r2(ps.reduce((t, p) => t + p.valor, 0)), categoria_id: d.categoria_id, centro_custo_id: d.centro_custo_id,
    codigo_referencia: ref(s.numero), rateio: false, observacoes: observacao(s), origem: ORIGEM,
    condicao: n > 1 ? "parcelado" : "avista", parcelas_total: n,
    intervalo_dias: n > 1 ? (f.frequencia === "semanal" ? 7 : f.frequencia === "quinzenal" ? 14 : 30) : null,
  }).select("id").single()) as { id: string };
  try {
    ok(await fin.from("stfv_parcelas").insert(ps.map((p, i) => ({
      lancamento_id: l.id, numero: i + 1, vencimento: p.vencimento, valor: p.valor,
      forma_pagamento: f.tipo === "pix" ? FORMA_PIX : null, conta_id: d.conta_id,
    }))));
  } catch (e) {
    await fin.from("stfv_lancamentos").delete().eq("id", l.id);
    throw e;
  }
  return l.id;
}

export const ligacaoContasPagar: LigacaoContasPagar = {
  async vinculados() {
    const l = ok(await fin.from("stfv_lancamentos").select("codigo_referencia").eq("origem", ORIGEM).limit(5000)) as { codigo_referencia: string | null }[];
    return new Set(l.map((x) => Number((x.codigo_referencia ?? "").replace(/^SOL-/, ""))).filter((n) => n > 0));
  },

  async situacao(numero) {
    const l = await buscar(numero);
    if (!l) return null;
    const ps = await parcelasDe(l.id);
    const pagas = ps.length ? (ok(await fin.from("stfv_baixas").select("parcela_id").in("parcela_id", ps.map((p) => p.id))) as { parcela_id: string }[]) : [];
    return { categoria_id: l.categoria_id, centro_custo_id: l.centro_custo_id, parcelas: ps.length, pagas: new Set(pagas.map((b) => b.parcela_id)).size };
  },

  async provisionar(s, f, data, d) {
    const l = await buscar(s.numero);
    if (!l) {
      const id = await criar(s, f, data, d);
      return async () => { await fin.from("stfv_lancamentos").delete().eq("id", id); };
    }
    // Já existe (provisionou de novo / mudou a data): atualiza sem mexer no que foi pago.
    ok(await fin.from("stfv_lancamentos").update({ categoria_id: d.categoria_id ?? l.categoria_id, centro_custo_id: d.centro_custo_id ?? l.centro_custo_id }).eq("id", l.id));
    if (f.tipo === "pix" && data) {
      const ps = await parcelasDe(l.id);
      if (ps[0] && !(await temBaixa([ps[0].id]))) {
        ok(await fin.from("stfv_parcelas").update({ vencimento: data }).eq("id", ps[0].id));
        ok(await fin.from("stfv_lancamentos").update({ data_competencia: data }).eq("id", l.id));
      }
    }
    return async () => undefined;
  },

  async pagar(s, f, a) {
    if (!a.d.conta_id) throw new Error("Escolha a conta que pagou.");
    let l = await buscar(s.numero);
    if (!l) { await criar(s, f, f.tipo === "pix" ? a.data : null, a.d); l = await buscar(s.numero); }
    if (!l) throw new Error("Não achei o lançamento no Contas a pagar.");
    const ps = await parcelasDe(l.id);
    const p = ps.find((x) => x.numero === (a.parcela ?? 1));
    if (!p) throw new Error(`O lançamento no Contas a pagar não tem a parcela ${a.parcela ?? 1}.`);
    if (await temBaixa([p.id])) return;
    ok(await fin.from("stfv_baixas").insert({
      parcela_id: p.id, data: a.data, valor: r2(a.valor ?? p.valor), conta_id: a.d.conta_id, forma_pagamento: p.forma_pagamento,
    }));
  },

  async desfazerPagamento(s, parcela) {
    const l = await buscar(s.numero);
    if (!l) return;
    const p = (await parcelasDe(l.id)).find((x) => x.numero === parcela);
    if (p) ok(await fin.from("stfv_baixas").delete().eq("parcela_id", p.id));
  },

  async cancelarParcela(s, parcela) {
    const l = await buscar(s.numero);
    if (!l) return;
    const p = (await parcelasDe(l.id)).find((x) => x.numero === parcela);
    if (p) ok(await fin.from("stfv_parcelas").update({ desconsiderado: true }).eq("id", p.id));
  },

  async desprovisionar(s) {
    const l = await buscar(s.numero);
    if (!l) return;
    const ps = await parcelasDe(l.id);
    if (await temBaixa(ps.map((p) => p.id))) throw new Error("Esse lançamento já tem pagamento no Contas a pagar — desfaça a baixa lá antes.");
    ok(await fin.from("stfv_lancamentos").delete().eq("id", l.id));
  },

  Campos: CamposCp,
};
