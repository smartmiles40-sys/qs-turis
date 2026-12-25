// src/venda/vendaFinal.ts
// -----------------------------------------------------------------------------
// SUBIR VENDA — SPRINT FINAL (11/11/2026, docs/SUBIR-VENDA-FINAL.md): as regras
// PURAS da tela nova (sem banco, sem React), testadas em tests/venda/vendaFinal.test.ts.
//
//   • Pagamento em LINHAS: forma, valor, data, nº de parcelas; soma = total;
//   • Estado da venda: negociação → reservada → consolidada (ou cancelada);
//   • Vagas: quem já é desta venda não conta contra ela mesma (fila do espelho inclusa, 0368);
//   • Cancelar venda (0367): leitura do retorno e a frase da tela;
//   • Faltas pra consolidar (a mesma ideia da venda_consolidar do banco) e em
//     qual passo da tela cada falta se resolve;
//   • Rascunho da tela inteira (localStorage + qs_vendas.rascunho);
//   • "Quem vai" no cartão (venda_familia_salvar) e o pré-preenchimento pelo
//     contrato (venda_do_contrato).
// Nada aqui importa o supabase (os testes rodam no node puro).
// -----------------------------------------------------------------------------
import {
  VINCULOS_VIAJANTE, extrasParaPayload, lerValor, limparVinculosDe, mostrarValor, normNome, viajanteVazio, vinculoDeValido,
  type ExtrasPessoa, type PagamentoVenda, type PessoaVenda, type Viajante, type VinculoViajante,
} from "./vendaRegras.ts";
import { paisDoAeroporto, problemasDoAereo, type TrechoVenda } from "./iata.ts";
import { destinoNacional } from "./familiaRegras.ts";

const r2 = (n: number) => Math.round(n * 100) / 100;
const txt = (v: unknown): string => (v == null ? "" : String(v));

// ── Pagamento em linhas ─────────────────────────────────────────────────────
// 01/12 (Bruno, 0438): "Pix entrada, Pix, Crédito, Crédito recorrente, Link de pagamento,
// Transferência bancária e só!". As antigas (cartão, boleto, dinheiro, outro) só aparecem
// em venda já gravada com elas — a pessoa troca pra uma das 6.
// 16/12 (Everton: "tira o crédito e deixa só link de pagamento… quanto mais simples, melhor"): a forma
// gravada "credito" (link Pagar.me, 1 cobrança do valor cheio) passa a se chamar "Link de pagamento" na
// tela; o antigo "link" (o Financeiro gerava) sai das opções e vira forma antiga.
export type FormaNova = "pix_entrada" | "pix" | "credito" | "credito_recorrente" | "transferencia";
export type FormaLegado = "cartao" | "boleto" | "dinheiro" | "outro" | "link";
export type FormaLinha = FormaNova | FormaLegado;
/** As 5 que a tela oferece, nesta ordem. */
export const FORMAS_LINHA: Record<FormaNova, string> = {
  pix_entrada: "Pix de entrada", pix: "Pix à vista", credito: "Link de pagamento", credito_recorrente: "Crédito recorrente",
  transferencia: "Transferência bancária",
};
/** Nome de qualquer forma (inclusive as antigas), pra mostrar. */
export const ROTULO_FORMA: Record<FormaLinha, string> = {
  ...FORMAS_LINHA, cartao: "Cartão (antigo)", boleto: "Boleto (antigo)", dinheiro: "Dinheiro (antigo)", outro: "Outro (antigo)",
  link: "Link pelo Financeiro (antigo)",
};
export const formaLegada = (f: string): f is FormaLegado => f === "cartao" || f === "boleto" || f === "dinheiro" || f === "outro" || f === "link";
/** Explica pro Financeiro o que cada forma pede (link a criar, cobrança recorrente…). */
export const AJUDA_FORMA: Record<FormaNova, string> = {
  pix_entrada: "Sinal no Pix — sempre 1 parcela.",
  pix: "Pix à vista (ou em parcelas mensais, uma por mês).",
  credito: "Link de cartão: o cliente parcela no cartão. Pacote e outros: cole o link do Mercado Pago (valor, parcelas e dia vêm sozinhos quando o cliente paga).",
  credito_recorrente: "Cobrança todo mês no cartão (link Asaas recorrente): Valor = total, Parcelas = nº de meses.",
  transferencia: "TED/DOC na conta da agência.",
};
const FORMAS_OK = new Set(Object.keys(ROTULO_FORMA));

export interface LinhaPagamento {
  /** Chave só da tela. */
  chave: string;
  forma: FormaLinha | "";
  /** Texto como digitado ("2.500,00"). */
  valor: string;
  /** yyyy-mm-dd */
  data: string;
  parcelas: string;
  obs: string;
  /** 22/12 (Everton): de quem é este pagamento, em venda com mais de uma pessoa. Nome da pessoa ·
   *  PAGA_TODOS = um paga por todos · "" = não marcado. Vai pro banco dentro do obs ("Pessoa: Nome"). */
  pessoa?: string;
}
export const PAGA_TODOS = "*";

let seqLinha = 0;
export const linhaVazia = (chave = `pg${Date.now().toString(36)}${(seqLinha++).toString(36)}`): LinhaPagamento =>
  ({ chave, forma: "", valor: "", data: "", parcelas: "1", obs: "" });

/** Linha que a pessoa nem começou a preencher (não conta e não vai pro banco). */
export const linhaEmBranco = (l: LinhaPagamento) => !l.forma && !l.valor.trim() && !l.data && !l.obs.trim();

export const somaLinhas = (ls: LinhaPagamento[]) => r2(ls.reduce((s, l) => s + (lerValor(l.valor) ?? 0), 0));

export interface ConferenciaPagamento { soma: number; total: number; diferenca: number; bate: boolean }
/** Soma das linhas × total da venda (diferença positiva = falta lançar; negativa = passou). */
export function conferirPagamento(ls: LinhaPagamento[], total: number): ConferenciaPagamento {
  const soma = somaLinhas(ls);
  const t = r2(Number(total) || 0);
  const diferenca = r2(t - soma);
  return { soma, total: t, diferenca, bate: Math.abs(diferenca) < 0.01 && t > 0 };
}

/** Problema de uma linha (null = ok). `n` começa em 1. Linha em branco não tem problema (é ignorada). */
export function problemaDaLinha(l: LinhaPagamento, n: number): string | null {
  if (linhaEmBranco(l)) return null;
  if (!l.forma) return `Pagamento ${n}: escolha a forma (Pix de entrada, Pix à vista, Link de pagamento, Crédito recorrente ou Transferência).`;
  if (formaLegada(l.forma)) return `Pagamento ${n}: "${ROTULO_FORMA[l.forma]}" não é mais usada — escolha uma das 5 formas.`;
  const v = lerValor(l.valor);
  if (v == null || v <= 0) return `Pagamento ${n}: coloque o valor (só números, ex.: 2.500,00).`;
  const p = Number(l.parcelas || "1");
  if (!Number.isInteger(p) || p < 1 || p > 48) return `Pagamento ${n}: nº de parcelas de 1 a 48.`;
  if (l.forma === "pix_entrada" && p !== 1) return `Pagamento ${n}: Pix entrada é sempre 1 parcela.`;
  // 16/12 (Everton): data obrigatória — é por ela que o Financeiro sabe se está no prazo ou em atraso.
  if (!l.data) return `Pagamento ${n}: coloque a data ${l.forma === "credito" ? "(até quando o cliente paga o link)" : Number(l.parcelas) > 1 ? "da 1ª parcela" : "do pagamento"} — é por ela que o Financeiro vê o que está no prazo e o que está em atraso.`;
  return null;
}

// ── De quem é o pagamento (22/12) ───────────────────────────────────────────
// Sem coluna nova no banco: a pessoa vai no começo do obs da linha ("Pessoa: Ana Souza · …"),
// que o Financeiro já vê e o contrato (api/_contrato.js, pessoaDoObs) lê de volta.
const RE_PESSOA = /^\s*Pessoa:\s*([^·]+?)\s*(?:·\s*|$)/;
export const TODOS_NO_OBS = "todos (um paga por todos)";
export function obsComPessoa(obs: string, pessoa?: string): string {
  const o = obs.trim();
  const p = (pessoa ?? "").trim();
  if (!p) return o;
  const marca = `Pessoa: ${p === PAGA_TODOS ? TODOS_NO_OBS : p}`;
  return o ? `${marca} · ${o}` : marca;
}
export function pessoaDoObs(obs: string): { pessoa: string; obs: string } {
  const m = RE_PESSOA.exec(obs ?? "");
  if (!m) return { pessoa: "", obs: obs ?? "" };
  const nome = m[1].trim();
  return { pessoa: normNome(nome) === normNome(TODOS_NO_OBS) ? PAGA_TODOS : nome, obs: (obs ?? "").slice(m[0].length).trim() };
}

export interface PessoaDoPagamento {
  nome: string;
  valor: number | null;
  /** 22/12: CPF desta pessoa — o link de cartão sai no nome e no CPF de QUEM paga a linha. */
  cpf?: string | null;
}

/** 22/12: de quem é a linha, pra gerar o link no nome certo.
 *  Linha sem pessoa, "um paga por todos" ou nome que não está na venda → o comprador. */
export function pagadorDaLinha(
  l: Pick<LinhaPagamento, "pessoa">,
  pessoas: PessoaDoPagamento[],
  comprador: PessoaDoPagamento,
): PessoaDoPagamento {
  const alvo = (l.pessoa ?? "").trim();
  if (!alvo || alvo === PAGA_TODOS) return comprador;
  return pessoas.find((p) => normNome(p.nome) === normNome(alvo)) ?? comprador;
}
/**
 * Venda com 2+ pessoas: cada linha precisa dizer de quem é; e, se ninguém paga por todos,
 * o que cada pessoa paga tem de bater com o valor dela (é o que sai no contrato de cada uma).
 */
export function problemasDePessoas(ls: LinhaPagamento[], pessoas: PessoaDoPagamento[]): string[] {
  const ps = pessoas.filter((p) => p.nome.trim());
  if (ps.length < 2) return [];
  const f: string[] = [];
  const nomes = new Map(ps.map((p) => [normNome(p.nome), p]));
  let todos = false;
  ls.forEach((l, i) => {
    if (linhaEmBranco(l)) return;
    const p = (l.pessoa ?? "").trim();
    if (!p) f.push(`Pagamento ${i + 1}: diga de quem é (venda com ${ps.length} pessoas: cada uma tem a sua forma de pagamento no contrato).`);
    else if (p === PAGA_TODOS) todos = true;
    else if (!nomes.has(normNome(p))) f.push(`Pagamento ${i + 1}: ${p} não está mais na venda. Escolha de quem é.`);
  });
  if (f.length || todos) return f;
  for (const p of ps) {
    if (!(Number(p.valor) > 0)) continue;
    const soma = somaLinhas(ls.filter((l) => normNome(l.pessoa) === normNome(p.nome)));
    if (Math.abs(soma - r2(Number(p.valor))) >= 0.01) f.push(`Pagamento de ${p.nome}: soma ${brl(soma)} ≠ valor de ${p.nome.split(" ")[0]} ${brl(Number(p.valor))}.`);
  }
  return f;
}

/** Linhas → `pagamentos` da venda_subir (só as preenchidas, na ordem). */
export function linhasParaPayload(ls: LinhaPagamento[]) {
  return ls.filter((l) => !linhaEmBranco(l)).map((l, i) => ({
    ordem: i + 1, forma: l.forma || "outro", valor: lerValor(l.valor) ?? 0, data: l.data || null,
    parcelas: l.forma === "pix_entrada" ? 1 : Math.max(1, Number(l.parcelas || "1") || 1), obs: obsComPessoa(l.obs, l.pessoa) || null,
  }));
}

/** Linhas gravadas (qs_venda_pagamentos) → tela. */
export function linhasDoBanco(rows: unknown[]): LinhaPagamento[] {
  return (rows ?? [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .sort((a, b) => (Number(a.ordem) || 0) - (Number(b.ordem) || 0))
    .map((r) => ({
      ...linhaVazia(),
      forma: (FORMAS_OK.has(txt(r.forma)) ? txt(r.forma) : "outro") as FormaLinha,
      valor: mostrarValor(r.valor == null ? null : Number(r.valor)),
      data: txt(r.data).slice(0, 10),
      parcelas: String(Math.max(1, Number(r.parcelas) || 1)),
      ...pessoaDoObs(txt(r.obs)),
    }));
}

/** Venda antiga (só o `pagamento` jsonb da 0214) → linhas. Entrada vira 1 linha; o resto, outra. */
export function linhasDoLegado(p: PagamentoVenda, total: number): LinhaPagamento[] {
  if (!p.forma && !p.entrada) return [linhaVazia()];
  const forma = (FORMAS_OK.has(p.forma) ? p.forma : p.forma ? "outro" : "") as FormaLinha | "";
  const t = r2(Number(total) || 0);
  if (p.condicao === "entrada") {
    const ent = lerValor(p.entrada) ?? 0;
    return [
      { ...linhaVazia(), forma, valor: mostrarValor(ent || null), data: p.entrada_data, parcelas: "1", obs: "Entrada" },
      { ...linhaVazia(), forma, valor: t > ent ? mostrarValor(r2(t - ent)) : "", data: p.primeira_parcela, parcelas: p.parcelas || "1", obs: "" },
    ];
  }
  return [{ ...linhaVazia(), forma, valor: t > 0 ? mostrarValor(t) : "", data: p.primeira_parcela,
    parcelas: p.condicao === "parcelado" ? p.parcelas || "1" : "1", obs: "" }];
}

/** O `pagamento` jsonb antigo, derivado das linhas (a venda_subir de hoje ainda lê ele). */
export function pagamentoLegadoDasLinhas(ls: LinhaPagamento[], obs = ""): PagamentoVenda {
  const v = ls.filter((l) => !linhaEmBranco(l));
  const forma = v[0]?.forma || "";
  if (v.length >= 2) {
    const resto = v.slice(1);
    return { forma, condicao: "entrada", entrada: v[0].valor, entrada_data: v[0].data,
      parcelas: String(resto.reduce((s, l) => s + Math.max(1, Number(l.parcelas) || 1), 0)), primeira_parcela: resto[0].data, obs };
  }
  // 23/12: uma linha SÓ de entrada é entrada, não "à vista". Antes caía no galho
  // de baixo e virava condicao "avista" com entrada e data vazias — aí o contrato
  // dizia que o cliente paga o TOTAL de uma vez: uma entrada de R$ 2.000 numa
  // venda de R$ 12.000 virava "À vista (R$ 12.000,00)".
  if (v.length === 1 && v[0].forma === "pix_entrada") {
    return { forma, condicao: "entrada", entrada: v[0].valor, entrada_data: v[0].data,
      parcelas: "", primeira_parcela: "", obs };
  }
  const p = Math.max(1, Number(v[0]?.parcelas) || 1);
  return { forma, condicao: p > 1 ? "parcelado" : "avista", entrada: "", entrada_data: "",
    parcelas: p > 1 ? String(p) : "", primeira_parcela: v[0]?.data ?? "", obs };
}

// ── Estado da venda ─────────────────────────────────────────────────────────
export type EstadoVenda = "negociacao" | "reservada" | "consolidada" | "cancelada";
export const ESTADOS_VENDA: Record<EstadoVenda, { rotulo: string; tom: "neutro" | "aviso" | "rel" | "erro" }> = {
  negociacao: { rotulo: "Em negociação", tom: "neutro" },
  reservada: { rotulo: "Vaga reservada", tom: "aviso" },
  consolidada: { rotulo: "Venda consolidada", tom: "rel" },
  cancelada: { rotulo: "Cancelada", tom: "erro" },
};

/** Estado gravado (qs_vendas.estado) ou, em banco antigo, deduzido do cartão. */
export function estadoDaVenda(gravado: unknown, cartao?: { consolidada?: boolean; preVenda?: boolean }): EstadoVenda {
  const g = txt(gravado);
  if (g === "negociacao" || g === "reservada" || g === "consolidada" || g === "cancelada") return g;
  if (cartao?.consolidada) return "consolidada";
  if (cartao?.preVenda) return "reservada";
  return "negociacao";
}

// ── Vagas ───────────────────────────────────────────────────────────────────
/** Quantos desta venda JÁ ocupam vaga na expedição (têm linha em `passageiros`). */
export const jaOcupamVaga = (vs: Pick<Viajante, "passageiro_id">[]) => vs.filter((v) => !!v.passageiro_id).length;

/**
 * Vagas livres PRA ESTA VENDA = vagas da expedição + quem já é desta venda (reabrir não trava).
 * `destaVenda` (0368, exp_vagas_para_venda(p_venda).desta_venda) conta também quem desta venda
 * ainda espera na fila do espelho (sem passageiro_id). Sem ele, vale o passageiro_id da tela.
 */
export function vagasParaEstaVenda(vagasDaExpedicao: number, vs: Pick<Viajante, "passageiro_id">[], destaVenda?: number | null): number {
  const proprios = destaVenda != null && Number.isFinite(Number(destaVenda)) ? Math.max(0, Number(destaVenda)) : jaOcupamVaga(vs);
  return Math.max(0, Number(vagasDaExpedicao) || 0) + proprios;
}

/** Passageiro que já está ATIVO na expedição (exp_passageiros_ativos, 30/11). */
export interface PaxAtivo { passageiro_id: string; cliente_id: string | null; nome: string; cpf: string | null; valor_contratado_brl: number | null; status: string | null; venda_id: string | null }

/**
 * 30/11: quantas pessoas da tela PRECISAM de vaga nova. Quem já é passageiro ativo da
 * expedição com o mesmo cliente_id (veio do Bitrix ou de outra venda) não ocupa outra vaga —
 * a mesma regra da venda_subir (só conta quem ainda não está ativo). Quem já é desta venda
 * continua contando aqui, porque volta somado nas "vagas livres pra esta venda".
 */
export function pessoasQueOcupamVaga(
  vs: Pick<Viajante, "comprador" | "cliente_id">[], ativos: Pick<PaxAtivo, "cliente_id" | "venda_id">[],
  compradorClienteId?: string | null, vendaId?: string | null,
): number {
  const fora = new Set(ativos.filter((a) => a.cliente_id && (!vendaId || a.venda_id !== vendaId)).map((a) => a.cliente_id as string));
  return vs.filter((v) => {
    const cid = v.comprador ? compradorClienteId ?? v.cliente_id : v.cliente_id;
    return !(cid && fora.has(cid));
  }).length;
}

/** A pessoa da venda (comprador ou quem vai) já está na lista desta expedição? Aí lotada não trava. */
export function alguemJaNaExpedicao(ids: (string | null | undefined)[], ativos: Pick<PaxAtivo, "cliente_id">[]): boolean {
  const s = new Set(ids.filter(Boolean));
  return ativos.some((a) => !!a.cliente_id && s.has(a.cliente_id));
}

/** "2 reservadas aguardando a troca do sistema" (0368: na fila do espelho). Vazio quando não há. */
export function textoNaFila(naFila?: number | null): string {
  const n = Math.max(0, Number(naFila) || 0);
  if (!n) return "";
  return `${n} reservada${n > 1 ? "s" : ""} aguardando a troca do sistema`;
}

// ── Cancelar venda (0367) ───────────────────────────────────────────────────
export interface ResultadoCancelamento {
  jaEstava: boolean;
  passageiros: number;
  parcelas: number;
  parcelaPaga: boolean;
  viagemCancelada: boolean;
  cartaoMovido: boolean;
}

/** Retorno da venda_cancelar (jsonb) → objeto da tela. Banco antigo (0357) devolve menos campos: viram 0/false. */
export function lerCancelamento(j: unknown): ResultadoCancelamento {
  const o = (j && typeof j === "object" ? j : {}) as Record<string, unknown>;
  return {
    jaEstava: o.ja_estava === true,
    passageiros: Number(o.passageiros_cancelados) || 0,
    parcelas: Number(o.parcelas_canceladas) || 0,
    parcelaPaga: o.parcela_paga === true,
    viagemCancelada: o.viagem_cancelada === true,
    cartaoMovido: o.cartao_movido === true,
  };
}

/** A frase que a tela mostra depois de cancelar. */
export function mensagemDoCancelamento(r: ResultadoCancelamento): string {
  if (r.jaEstava) return "Esta venda já estava cancelada.";
  const partes = ["Venda cancelada."];
  partes.push(r.passageiros ? `${r.passageiros} vaga${r.passageiros > 1 ? "s voltaram" : " voltou"} para a expedição.` : "A reserva de vaga foi desfeita.");
  partes.push("Deixou de contar na comissão.");
  if (r.parcelas) partes.push(`${r.parcelas} parcela${r.parcelas > 1 ? "s" : ""} a receber cancelada${r.parcelas > 1 ? "s" : ""} no Financeiro.`);
  if (r.parcelaPaga) partes.push("Atenção: já tem parcela PAGA — combine o reembolso com o Financeiro.");
  if (r.viagemCancelada) partes.push("A viagem no Relacionamento foi cancelada.");
  if (r.cartaoMovido) partes.push('O cartão foi para "Venda cancelada".');
  return partes.join(" ");
}

// ── Viagem internacional (30/11; o passaporte é com o Relacionamento, 16/12) ──
/**
 * Internacional = expedição com destino fora do Brasil (mesma regra do banco,
 * _destino_nacional) OU aéreo com algum aeroporto fora do Brasil (src/venda/iata.ts).
 * Aeroporto que não está na lista (sem país) não decide nada.
 */
export function vendaInternacional(p: { destinosExpedicao: (string | null | undefined)[]; aeroportos: (string | null | undefined)[] }): boolean {
  if (p.destinosExpedicao.some((d) => !!String(d ?? "").trim() && !destinoNacional(d))) return true;
  return p.aeroportos.some((c) => { const pais = paisDoAeroporto(String(c ?? "").toUpperCase()); return !!pais && pais !== "Brasil"; });
}

// ── Tipo da venda pro Bitrix (mesma regra da 0424) ──────────────────────────
const COM_AEREO_VIRA_PACOTE = new Set(["hospedagem", "passeio", "transfer", "trem", "carro", "cruzeiro"]);
/**
 * O tipo que vale pra venda inteira (Bitrix/Dashboard e serviço da viagem no Rel):
 *   1) tem expedição → expedicao; 2) tem pacote → pacote;
 *   3) aéreo + hospedagem/passeio/transfer/trem/carro/cruzeiro → pacote;
 *   4) senão, o do item mais caro (empate: o primeiro). null = sem itens.
 * Seguro/visto/concierge/outro sozinhos não transformam aéreo em pacote.
 */
export function tipoDaVenda(itens: { tipo: string; valor?: number | null }[]): string | null {
  const ts = itens.map((i) => i.tipo);
  if (ts.includes("expedicao")) return "expedicao";
  if (ts.includes("pacote")) return "pacote";
  if (ts.includes("aereo") && ts.some((t) => COM_AEREO_VIRA_PACOTE.has(t))) return "pacote";
  let melhor: { tipo: string; valor?: number | null } | null = null;
  for (const i of itens) if (!melhor || (Number(i.valor) || 0) > (Number(melhor.valor) || 0)) melhor = i;
  return melhor?.tipo ?? null;
}

// ── Faltas pra consolidar ───────────────────────────────────────────────────
export const PASSO = { quem: 0, oque: 1, detalhes: 2, pagamento: 3, analise: 4 } as const;

/**
 * 30/11: o MÍNIMO pra "Salvar" (o que a venda_subir acao 'salvar' recusa). O resto
 * (CPF, vínculo, vagas, pagamento que fecha…) só no Reservar/Consolidar.
 */
export function problemaParaSalvar(e: {
  nomeComprador: string;
  acompanhantes: Pick<Viajante, "nome">[];
  itens: { tipo: string; rotulo: string; expedicaoEscolhida?: boolean; data_inicio?: string; data_fim?: string }[];
  total: number;
  linhas: LinhaPagamento[];
}): string | null {
  if (e.nomeComprador.trim().length < 3) return "Escreva o nome completo de quem comprou.";
  if (e.acompanhantes.some((v) => v.nome.trim().length < 3)) return "Quem vai junto: escreva o nome de cada pessoa (ou tire quem não vai).";
  if (!e.itens.length) return "Toque em pelo menos um cartão: o que o cliente comprou?";
  const exp = e.itens.find((i) => i.tipo === "expedicao" && i.expedicaoEscolhida === false);
  if (exp) return `${exp.rotulo}: escolha qual expedição foi vendida.`;
  const errado = e.itens.find((i) => i.data_inicio && i.data_fim && i.data_fim < i.data_inicio);
  if (errado) return `${errado.rotulo}: a segunda data está antes da primeira.`;
  if (!(Number(e.total) > 0)) return "Coloque o valor de pelo menos um item (o total não pode ficar zerado).";
  for (const [n, l] of e.linhas.entries()) { const p = problemaDaLinha(l, n + 1); if (p) return p; }
  return null;
}

/** Em qual passo da tela a falta (texto em PT-BR, nosso ou da venda_consolidar) se resolve. */
export function passoDaFalta(f: string): number {
  const t = normNome(f);
  // 0437: "Rateio: …" (valor de cada pessoa passa do total) — o valor por pessoa fica em Detalhes.
  if (/^rateio|valor de cada pessoa/.test(t)) return PASSO.detalhes;
  if (/pagamento|soma|parcela|forma de pag|financeiro|total|valor da venda|custo/.test(t)) return PASSO.pagamento;
  // "falta a data de nascimento" é da PESSOA (antes caía em Detalhes pelo "data").
  if (/nascimento|cpf|vinculo|telefone|e-?mail|passaporte/.test(t)) return PASSO.quem;
  if (/o que (o cliente )?(comprou|vendeu)|nenhum item|tipo de venda/.test(t)) return PASSO.oque;
  if (/expedic|item|voo|aereo|hotel|hosped|data|quarto|seguro|pacote/.test(t)) return PASSO.detalhes;
  return PASSO.quem; // pessoa, vínculo, CPF, nascimento, nome…
}

/** O passo mais cedo entre as faltas (é pra lá que a tela leva). */
export const primeiroPassoDasFaltas = (fs: string[]) => (fs.length ? Math.min(...fs.map(passoDaFalta)) : PASSO.analise);

export interface EntradaFaltas {
  comprador: Pick<PessoaVenda, "nome"> & Partial<Pick<PessoaVenda, "cpf" | "nascimento" | "telefone" | "email">>;
  /** Todos que vão junto (sem o comprador). */
  acompanhantes: (Pick<Viajante, "nome" | "vinculo"> & Partial<Pick<Viajante, "cpf" | "nascimento">>)[];
  /** `trechos`: só nos itens COM aéreo (aéreo; pacote/outro "Inclui aéreo") — ver src/venda/iata.ts. */
  itens: { tipo: string; rotulo: string; expedicaoEscolhida?: boolean; trechos?: TrechoVenda[] | null }[];
  total: number;
  linhas: LinhaPagamento[];
  /** 22/12: quem está na venda (com o valor de cada um) — 2+ pessoas pedem o pagamento por pessoa. */
  pessoasPagamento?: PessoaDoPagamento[];
}

const vazio = (v: string | null | undefined) => !String(v ?? "").trim();

/**
 * O que falta pra consolidar. Vazio = pode.
 * 12/11: confere AS MESMAS coisas que a venda_consolidar do banco (CPF, nascimento,
 * telefone/e-mail do comprador, data de cada pagamento). Antes a tela deixava passar,
 * já reservava a vaga e só o banco barrava — o closer achava que tinha consolidado.
 */
export function faltasParaConsolidar(e: EntradaFaltas): string[] {
  const f: string[] = [];
  const quem = e.comprador.nome.trim() || "Quem comprou";
  if (e.comprador.nome.trim().length < 3) f.push("Quem comprou: falta o nome completo.");
  if ("cpf" in e.comprador && vazio(e.comprador.cpf)) f.push(`${quem}: falta o CPF.`);
  if ("nascimento" in e.comprador && vazio(e.comprador.nascimento)) f.push(`${quem}: falta a data de nascimento.`);
  if (("telefone" in e.comprador || "email" in e.comprador) && vazio(e.comprador.telefone) && vazio(e.comprador.email)) f.push(`${quem}: falta telefone ou e-mail.`);
  e.acompanhantes.forEach((a, i) => {
    const nome = a.nome.trim() || `Acompanhante ${i + 1}`;
    if (a.nome.trim().length < 3) f.push(`${nome}: falta o nome completo.`);
    if (!a.vinculo) f.push(`${nome}: falta o vínculo (cônjuge, filho, amigo…).`);
    if ("cpf" in a && vazio(a.cpf)) f.push(`${nome}: falta o CPF.`);
    if ("nascimento" in a && vazio(a.nascimento)) f.push(`${nome}: falta a data de nascimento.`);
  });
  if (!e.itens.length) f.push("O que vendeu: nenhum item marcado.");
  for (const i of e.itens) if (i.tipo === "expedicao" && i.expedicaoEscolhida === false) f.push(`${i.rotulo}: escolha qual expedição foi vendida.`);
  // 11/11: aéreo SÓ com código IATA (origem e destino de cada trecho, inclusive voo interno).
  for (const i of e.itens) if (i.trechos) f.push(...problemasDoAereo(i.trechos, i.tipo === "aereo" ? i.rotulo : `${i.rotulo} — aéreo`));
  const c = conferirPagamento(e.linhas, e.total);
  if (c.total <= 0) f.push("Pagamento: o total da venda está zerado.");
  e.linhas.forEach((l, i) => {
    const p = problemaDaLinha(l, i + 1);
    if (p) f.push(p);
    else if (!linhaEmBranco(l) && vazio(l.data)) f.push(`Pagamento ${i + 1}: falta a data.`);
  });
  if (!e.linhas.some((l) => !linhaEmBranco(l))) f.push("Pagamento: lance pelo menos uma linha (forma, valor e data).");
  else if (c.total > 0 && !c.bate) f.push(`Pagamento: soma ${brl(c.soma)} ≠ total ${brl(c.total)}.`);
  if (e.pessoasPagamento) f.push(...problemasDePessoas(e.linhas, e.pessoasPagamento));
  return f;
}

/**
 * 01/12 (Bruno): "Reservar vaga" é SÓ pra expedição e só guarda o essencial — quem vai,
 * o valor de cada um e a ENTRADA (forma, valor e data). Não precisa do pagamento fechar
 * com o total nem de CPF/nascimento (isso é do Consolidar). Vazio = pode reservar.
 */
export function faltasParaReservar(e: { temExpedicao: boolean; expedicaoEscolhida: boolean; linhas: LinhaPagamento[]; total: number }): string[] {
  const f: string[] = [];
  if (!e.temExpedicao) f.push("Reservar vaga é só pra expedição. Em pacote ou outros, use \"Consolidar venda\".");
  else if (!e.expedicaoEscolhida) f.push("Escolha qual expedição foi vendida.");
  if (e.total <= 0) f.push("Coloque o valor de cada pessoa na expedição.");
  const preenchidas = e.linhas.filter((l) => !linhaEmBranco(l));
  e.linhas.forEach((l, i) => { const p = problemaDaLinha(l, i + 1); if (p) f.push(p); });
  const entrada = preenchidas.find((l) => l.forma && (lerValor(l.valor) ?? 0) > 0 && !vazio(l.data));
  if (!entrada) f.push("Pagamento: lance a entrada (forma, valor e data) — é ela que segura a vaga.");
  return f;
}

export const brl = (v: number | null | undefined) =>
  (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// ── Juntar a família com a lista da expedição ───────────────────────────────
// `responsavel` fica de fora: aponta pra uma chave da lista de origem, que pode não existir na outra.
const CAMPOS_PESSOAIS = ["nome", "telefone", "cpf", "email", "nascimento", "passaporte", "passaporte_validade", "vinculo", "cliente_id"] as const;

function acharMesma(v: Viajante, lista: Viajante[]): number {
  let i = lista.findIndex((x) => !x.comprador && x.chave === v.chave);
  if (i < 0 && v.cliente_id) i = lista.findIndex((x) => !x.comprador && x.cliente_id === v.cliente_id);
  if (i < 0 && v.cpf.replace(/\D/g, "").length === 11) i = lista.findIndex((x) => !x.comprador && x.cpf.replace(/\D/g, "") === v.cpf.replace(/\D/g, ""));
  if (i < 0 && normNome(v.nome)) i = lista.findIndex((x) => !x.comprador && normNome(x.nome) === normNome(v.nome));
  return i;
}

/**
 * Leva os dados pessoais de `de` pra `para` (mesma pessoa = mesma chave, ficha,
 * CPF ou nome). Quem está só em `de` entra em `para` se `adicionar`. Nunca tira
 * ninguém de `para` e nunca apaga um campo preenchido com vazio.
 */
export function juntarPessoas(de: Viajante[], para: Viajante[], adicionar: boolean): Viajante[] {
  const out = para.map((v) => ({ ...v }));
  for (const v of de.filter((x) => !x.comprador)) {
    const i = acharMesma(v, out);
    if (i >= 0) {
      const alvo = out[i];
      for (const k of CAMPOS_PESSOAIS) {
        const novo = v[k];
        if (novo != null && String(novo).trim() !== "") (alvo as unknown as Record<string, unknown>)[k] = novo;
      }
      if (v.extras) alvo.extras = { ...alvo.extras, ...v.extras };
    } else if (adicionar && v.nome.trim()) {
      out.push({ ...viajanteVazio(false, v.nome, v.chave), ...Object.fromEntries(CAMPOS_PESSOAIS.map((k) => [k, v[k] ?? ""])), cliente_id: v.cliente_id ?? null,
        ...(v.extras ? { extras: { ...v.extras } } : {}) } as Viajante);
    }
  }
  // 02/12 (0445): "de quem é o vínculo" — as chaves de uma lista não valem na outra: acha a mesma pessoa lá.
  // Quem respondeu o vínculo (`vinculo` preenchido) leva também o "do titular" ("").
  for (const v of de.filter((x) => !x.comprador && x.vinculo)) {
    const i = acharMesma(v, out);
    if (i < 0) continue;
    const alvoDe = vinculoDeValido(v, de) ? de.find((x) => x.chave === v.vinculo_de) : undefined;
    const j = alvoDe ? acharMesma(alvoDe, out) : -1;
    out[i].vinculo_de = j >= 0 && j !== i ? out[j].chave : "";
  }
  return limparVinculosDe(out);
}

/** Tira de `lista` (nunca o comprador) quem bate com algum de `removidos` — quem sai do passo 1 sai da expedição e vice-versa. */
export function tirarPessoas(lista: Viajante[], removidos: Viajante[]): Viajante[] {
  if (!removidos.length) return lista;
  const restante = [...lista];
  const tiradas = new Set<string>();
  for (const r of removidos.filter((x) => !x.comprador)) {
    const i = acharMesma(r, restante);
    if (i >= 0) { tiradas.add(restante[i].chave); restante.splice(i, 1); }
  }
  if (!tiradas.size) return lista;
  return restante.map((x) => ({
    ...x, responsavel: x.responsavel && tiradas.has(x.responsavel) ? "" : x.responsavel,
    divide: x.divide.startsWith("v:") && tiradas.has(x.divide.slice(2)) ? "" : x.divide,
    // 0445: quem era "de" quem saiu volta pro titular.
    vinculo_de: x.vinculo_de && tiradas.has(x.vinculo_de) ? "" : x.vinculo_de,
  }));
}

/** Quem estava em `antes` e não está em `depois` (mesma chave). */
export const quemSaiu = (antes: Viajante[], depois: Viajante[]) => {
  const ficam = new Set(depois.map((v) => v.chave));
  return antes.filter((v) => !v.comprador && !ficam.has(v.chave));
};

// ── "Quem vai" no cartão (venda_familia_salvar) ─────────────────────────────
export interface PessoaQuemVai {
  chave: string;
  pessoa_id?: string | null;
  cliente_id?: string | null;
  nome: string;
  vinculo: VinculoViajante;
  cpf: string;
  nascimento: string;
  email: string;
  telefone: string;
  valor?: number | null;
  removida?: boolean;
  /** 02/12 (0445): chave de outra pessoa da lista de quem é o vínculo; "" / ausente = do titular. */
  vinculo_de?: string;
  /** 02/12: veio da busca na hora (contato do Bitrix, RG, endereço). */
  extras?: ExtrasPessoa;
}

export function problemaQuemVai(ps: PessoaQuemVai[]): string | null {
  for (const [i, p] of ps.filter((x) => !x.removida).entries()) {
    const quem = p.nome.trim() || `Pessoa ${i + 1}`;
    if (p.nome.trim().length < 3) return `${quem}: escreva o nome completo.`;
    if (!p.vinculo) return `${quem}: escolha o vínculo (cônjuge, filho, amigo…).`;
    if (p.cpf.trim() && p.cpf.replace(/\D/g, "").length !== 11) return `${quem}: o CPF tem 11 números (ou deixe em branco).`;
    if (p.email.trim() && !/^\S+@\S+\.\S+$/.test(p.email.trim())) return `${quem}: e-mail que não entendi.`;
  }
  return null;
}

/** Corpo da venda_familia_salvar (só quem vai JUNTO: o titular a RPC sempre põe). */
export function familiaParaPayload(negocioId: string, ps: PessoaQuemVai[]) {
  const v = (s: string) => (s.trim() ? s.trim() : null);
  // 0445: só vale apontar pra quem fica (e tem nome); quem sai leva o vínculo dependente pro titular.
  const ficam = ps.filter((p) => !p.removida && p.nome.trim());
  return {
    negocio_id: negocioId,
    pessoas: ps.filter((p) => p.removida ? !!(p.pessoa_id || p.cliente_id) : p.nome.trim()).map((p) => ({
      ...extrasParaPayload(p.extras),
      chave: p.chave, pessoa_id: p.pessoa_id ?? null, cliente_id: p.cliente_id ?? null,
      nome: p.nome.trim(), vinculo: p.vinculo || null,
      vinculo_de_chave: p.removida ? null : vinculoDeValido(p, ficam) || null,
      cpf: p.cpf.replace(/\D/g, "") || null, nascimento: v(p.nascimento), email: v(p.email), telefone: v(p.telefone),
      valor: p.valor ?? null, removida: !!p.removida,
    })),
  };
}

// ── Pré-preencher pelo contrato (venda_do_contrato) ─────────────────────────
export interface PessoaDoContrato {
  nome: string; cpf: string; nascimento: string; email: string; telefone: string; vinculo: VinculoViajante; comprador: boolean;
  /** 02/12: o valor que saiu no contrato DESTA pessoa (null = não veio). */
  valor?: number | null;
}
export interface VendaDoContrato { pessoas: PessoaDoContrato[]; tipo: "expedicao" | "aereo" | "pacote" | null; expedicao_id: string | null; valor: number | null }

const VINCULOS_OK = new Set(Object.keys(VINCULOS_VIAJANTE));

/** Lê o jsonb da venda_do_contrato sem confiar no formato (null = nada útil). */
export function lerVendaDoContrato(j: unknown): VendaDoContrato | null {
  if (!j || typeof j !== "object") return null;
  const o = (Array.isArray(j) ? j[0] : j) as Record<string, unknown> | undefined;
  if (!o || typeof o !== "object") return null;
  const pessoas = (Array.isArray(o.pessoas) ? o.pessoas : [])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object" && !!txt((p as Record<string, unknown>).nome).trim())
    .map((p, i) => ({
      nome: txt(p.nome).trim(), cpf: txt(p.cpf), nascimento: txt(p.nascimento).slice(0, 10), email: txt(p.email), telefone: txt(p.telefone),
      vinculo: (VINCULOS_OK.has(txt(p.vinculo)) ? txt(p.vinculo) : "") as VinculoViajante,
      comprador: p.comprador === true || p.titular === true || (i === 0 && !("comprador" in p) && !("titular" in p) && !txt(p.vinculo)),
      valor: p.valor == null || p.valor === "" || !(Number(p.valor) > 0) ? null : Number(p.valor),
    }));
  // 02/12 (Bruno): a RPC manda `tipo` = o modelo do contrato (pacote | expedicao) e `servico` = o
  // que foi vendido (expedicao | aereo | pacote). Antes só lia `tipo` e jogava "pacote" fora — o
  // contrato de PACOTE nunca marcava o item no Subir venda. Agora: `servico` primeiro, depois `tipo`.
  const tb = (txt(o.servico) || txt(o.tipo)).toLowerCase();
  const tipo = tb.startsWith("exped") ? "expedicao" : tb.startsWith("aer") || tb.startsWith("aér") ? "aereo" : tb.startsWith("pacote") ? "pacote" : null;
  const valor = o.valor == null || o.valor === "" ? null : Number(o.valor);
  const r: VendaDoContrato = { pessoas, tipo, expedicao_id: txt(o.expedicao_id) || null, valor: Number.isFinite(valor) && (valor as number) > 0 ? valor : null };
  return r.pessoas.length || r.tipo ? r : null;
}

// ── 02/12 (Bruno): o que foi digitado/corrigido no CONTRATO aparece no Subir venda ──
// "Quando as pessoas cadastrarem um contrato com os dados das pessoas, já reflita no
// registrar venda — hoje tem dado que aparece no contrato mas não no registrar venda."
// O contrato mora em qs_contratos.campos (o closer lê os do próprio cartão, RLS). Aqui:
//   • qual contrato vale pro TITULAR (o do cartão ou o do comprador; assinado > mais novo);
//   • os campos dele no formato da venda (datas ISO, CPF só números);
//   • o "viajante menor" (texto livre do contrato de menor) vira uma pessoa de "Quem vai";
//   • ida/volta/destino/inclusos viram o item quando a venda nasce do contrato.
// Regra: nunca troca um valor preenchido por VAZIO. Sobrescrever (com valor) só quando o
// contrato é MAIS NOVO que a venda gravada (ou não há venda) — senão só completa o vazio.
export interface ContratoDoCartao {
  id: string;
  status: string;
  criado_em: string;
  venda_pessoa_id?: string | null;
  campos: Record<string, unknown> | null;
}
export interface DadosDoContrato {
  contratoId: string;
  criado_em: string;
  tipo: "expedicao" | "pacote" | null;
  /** Do titular (quem assina o contrato do cartão), no formato da tela da venda. */
  pessoa: Partial<PessoaVenda>;
  rg: string;
  endereco: string;
  /** "Viajante menor de idade" do contrato do responsável (null = não tem). */
  menor: { nome: string; nascimento: string } | null;
  ida: string;
  volta: string;
  destino: string;
  inclusos: string;
  expedicao: string;
  forma_pagamento: string;
  valor: number | null;
}
const VIVOS = new Set(["enviado", "visualizado", "assinado"]);

/** "dd/mm/aaaa" ou "aaaa-mm-dd…" → "aaaa-mm-dd" ('' se não for data de verdade). */
export function dataIsoDoContrato(v: unknown): string {
  const s = txt(v).trim();
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const [d, m, a] = br ? [+br[1], +br[2], +br[3]] : iso ? [+iso[3], +iso[2], +iso[1]] : [0, 0, 0];
  if (!a) return "";
  const x = new Date(Date.UTC(a, m - 1, d, 12));
  if (x.getUTCDate() !== d || x.getUTCMonth() !== m - 1) return "";
  return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "Ana Souza, nascida em 10/03/2015, CPF …" → { nome: "Ana Souza", nascimento: "2015-03-10" }. */
export function menorDoContrato(texto: unknown): { nome: string; nascimento: string } | null {
  const s = txt(texto).replace(/\s+/g, " ").trim();
  if (!s) return null;
  const nome = s.split(/[,;(]| - | – /)[0].replace(/\b(nascid[oa]|menor)\b.*$/i, "").trim();
  if (!nome || /\d/.test(nome)) return null;
  const dt = s.match(/(\d{2}\/\d{2}\/\d{4})/);
  return { nome, nascimento: dt ? dataIsoDoContrato(dt[1]) : "" };
}

/**
 * O contrato que vale pro TITULAR: vivo (enviado/visto/assinado), do cartão (sem pessoa) ou
 * do comprador da família; assinado ganha, depois o mais novo. null = nenhum.
 */
export function dadosDoContrato(contratos: ContratoDoCartao[] | null | undefined, compradorVendaPessoaId?: string | null): DadosDoContrato | null {
  const doTitular = (contratos ?? []).filter((k) => VIVOS.has(k.status) && k.campos && typeof k.campos === "object"
    && (!k.venda_pessoa_id || (compradorVendaPessoaId != null && k.venda_pessoa_id === compradorVendaPessoaId)));
  if (!doTitular.length) return null;
  const k = [...doTitular].sort((a, b) => Number(b.status === "assinado") - Number(a.status === "assinado") || txt(b.criado_em).localeCompare(txt(a.criado_em)))[0];
  const c = k.campos as Record<string, unknown>;
  const t = (x: string) => txt(c[x]).replace(/\s+/g, " ").trim();
  const cpf = t("cpf").replace(/\D/g, "");
  const email = t("email").toLowerCase();
  const pessoa: Partial<PessoaVenda> = {
    nome: t("nome") === "." ? "" : t("nome"),
    cpf: cpf.length === 11 ? cpf : "",
    nascimento: dataIsoDoContrato(t("nascimento")),
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "",
    telefone: t("telefone").replace(/\D/g, "").length >= 10 ? t("telefone") : "",
  };
  const v = lerValor(t("valor_total").replace(/^R\$\s*/i, ""));
  const tp = t("tipo");
  return {
    contratoId: k.id, criado_em: k.criado_em, tipo: tp === "expedicao" || tp === "pacote" ? tp : null, pessoa,
    rg: t("rg"), endereco: txt(c.endereco).trim(), menor: menorDoContrato(c.viajante),
    ida: dataIsoDoContrato(t("ida")), volta: dataIsoDoContrato(t("volta")),
    destino: txt(c.destino).trim(), inclusos: txt(c.inclusos).trim(), expedicao: t("expedicao"),
    forma_pagamento: txt(c.forma_pagamento).trim(), valor: v != null && v > 0 ? v : null,
  };
}

/** O contrato é mais novo que a referência (venda gravada / rascunho)? Sem referência = sim. */
export function contratoMaisNovo(criadoEm: string | null | undefined, referencia: string | null | undefined): boolean {
  if (!criadoEm) return false;
  if (!referencia) return true;
  const a = Date.parse(criadoEm), b = Date.parse(referencia);
  return !Number.isFinite(b) || (Number.isFinite(a) && a > b);
}

const CAMPOS_DO_CONTRATO = ["nome", "telefone", "email", "cpf", "nascimento"] as const;
/**
 * Põe os dados do contrato em quem comprou. `sobrescrever` = o contrato é mais novo:
 * o valor do contrato troca o que estava (nunca por vazio). Senão: só completa o vazio.
 * → { pessoa, mudou } (mudou = campos que vieram do contrato).
 */
export function pessoaComContrato(atual: PessoaVenda, doContrato: Partial<PessoaVenda> | null | undefined, sobrescrever: boolean): { pessoa: PessoaVenda; mudou: string[] } {
  const pessoa = { ...atual };
  const mudou: string[] = [];
  if (!doContrato) return { pessoa, mudou };
  for (const k of CAMPOS_DO_CONTRATO) {
    const novo = txt(doContrato[k]).trim();
    if (!novo) continue;
    const velho = txt(pessoa[k]).trim();
    const igual = k === "cpf" || k === "telefone" ? velho.replace(/\D/g, "") === novo.replace(/\D/g, "")
      : k === "nome" || k === "email" ? velho.toLowerCase() === novo.toLowerCase() : velho === novo;
    if (igual) continue;
    if (!velho || sobrescrever) { pessoa[k] = novo; mudou.push(k); }
  }
  return { pessoa, mudou };
}

/** Venda que nasce do contrato: datas e o que dá pra tirar do contrato pro item (pacote). */
export function itemPeloContrato(d: Pick<DadosDoContrato, "ida" | "volta" | "destino" | "inclusos">, tipo: string): { data_inicio: string; data_fim: string; dados: Record<string, string> } {
  const dados: Record<string, string> = {};
  if (tipo === "pacote") {
    if (d.destino) dados.destino = d.destino.replace(/\s+/g, " ").slice(0, 300);
    if (d.inclusos) dados.inclui = d.inclusos;
  }
  // Expedição: as datas vêm da própria expedição escolhida.
  const comDatas = tipo !== "expedicao";
  return { data_inicio: comDatas ? d.ida : "", data_fim: comDatas && (!d.ida || !d.volta || d.volta >= d.ida) ? d.volta : "", dados };
}

// ── Rascunho da tela inteira ────────────────────────────────────────────────
export const VERSAO_RASCUNHO = 1;
export interface RascunhoTela {
  v: number;
  /** ISO — quando a tela guardou. */
  salvo_em: string;
  passo: number;
  pessoa: PessoaVenda;
  itens: unknown[];
  valores: Record<string, string>;
  viajantes: Record<string, Viajante[]>;
  outros: Viajante[];
  linhas: LinhaPagamento[];
  especial: boolean;
  especialObs: string;
  obs: string;
  obsFin: string;
  /** 0423: quem cuida no Relacionamento ("" = fila sem dono). Rascunho antigo não tem. */
  relResp?: string;
}

/** Chave do localStorage: um rascunho por cartão (closer) ou por cliente/viagem (Rel/Ops). */
export function chaveRascunho(p: { origem: string; negocioId?: string | null; clienteId?: string | null; viagemId?: string | null; vendaId?: string | null }): string {
  if (p.negocioId) return `qs:subir-venda:neg:${p.negocioId}`;
  // 30/11: venda aberta pelo id (Rel/Ops corrigindo uma venda existente) — um rascunho por venda.
  if (p.vendaId) return `qs:subir-venda:venda:${p.vendaId}`;
  return `qs:subir-venda:${p.origem}:${p.clienteId || "novo"}:${p.viagemId || "-"}`;
}

/** Texto (localStorage) ou jsonb (qs_vendas.rascunho) → rascunho válido, ou null. */
export function lerRascunho(bruto: unknown): RascunhoTela | null {
  let o: unknown = bruto;
  if (typeof bruto === "string") { try { o = JSON.parse(bruto); } catch { return null; } }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Partial<RascunhoTela>;
  if (r.v !== VERSAO_RASCUNHO || !r.salvo_em || !r.pessoa || !Array.isArray(r.itens) || !Array.isArray(r.linhas)) return null;
  return {
    v: VERSAO_RASCUNHO, salvo_em: String(r.salvo_em), passo: Math.min(Math.max(Number(r.passo) || 0, 0), PASSO.pagamento),
    pessoa: r.pessoa, itens: r.itens, valores: r.valores ?? {}, viajantes: r.viajantes ?? {}, outros: Array.isArray(r.outros) ? r.outros : [],
    linhas: r.linhas, especial: !!r.especial, especialObs: txt(r.especialObs), obs: txt(r.obs), obsFin: txt(r.obsFin),
    ...(typeof r.relResp === "string" ? { relResp: r.relResp } : {}),
  };
}

/**
 * Qual rascunho restaurar ao reabrir:
 *  • o do aparelho (localStorage) é trabalho NÃO gravado: vale se for mais novo que a venda gravada;
 *  • o do banco (qs_vendas.rascunho, gravado junto com a venda) vale se ninguém mexeu
 *    na venda depois (tolerância de 5 min pro relógio do aparelho).
 */
export function escolherRascunho(local: RascunhoTela | null, banco: RascunhoTela | null, vendaAtualizadaEm?: string | null): { r: RascunhoTela; de: "aparelho" | "banco" } | null {
  const t = (s?: string | null) => (s ? Date.parse(s) || 0 : 0);
  const gravada = t(vendaAtualizadaEm);
  if (local && t(local.salvo_em) > gravada) return { r: local, de: "aparelho" };
  if (banco && (!gravada || gravada - t(banco.salvo_em) <= 5 * 60 * 1000)) return { r: banco, de: "banco" };
  return null;
}


// ── 14/12/2026 (Everton): LANÇAR × FINALIZAR ───────────────────────────────
// Lançar a venda (closer) exige TUDO GERADO E ENVIADO: contrato enviado e, para cada
// forma de pagamento, o meio de pagar gerado (Pix no QS; link do cartão/recorrente).
// O cliente NÃO precisa ter assinado nem pago — isso é do "Revisar e finalizar".
const FORMAS_PIX = new Set(["pix", "pix_entrada"]);
const FORMAS_LINK = new Set(["credito", "credito_recorrente", "link", "cartao"]);

export interface GeradoParaLancar {
  linhas: Pick<LinhaPagamento, "forma" | "valor">[];
  /** Status do contrato do cartão (gerando/enviado/visualizado/assinado/recusado/cancelado/erro). */
  statusContrato: string | null;
  /** Há Pix gerado no QS para este Card (pendente, pago ou a conferir). */
  temPixGerado: boolean;
  /** 16/12: comprovante de Pix pago direto na chave, anexado e não recusado: vale no lugar do Pix gerado. */
  temComprovante?: boolean;
  /** Há link de pagamento no Card, ou o pedido de link ao Financeiro já foi feito. */
  temLinkOuPedido: boolean;
}
export function faltasDoGeradoParaLancar(g: GeradoParaLancar): string[] {
  const f: string[] = [];
  if (!["enviado", "visualizado", "assinado"].includes(String(g.statusContrato ?? ""))) {
    f.push("Contrato: envie o contrato ao cliente antes de lançar (não precisa estar assinado).");
  }
  const formas = new Set(g.linhas.filter((l) => l.forma && String(l.valor ?? "").trim()).map((l) => String(l.forma)));
  if ([...formas].some((x) => FORMAS_PIX.has(x)) && !g.temPixGerado && !g.temComprovante) {
    f.push("Pagamento: gere o Pix no Card (botão GERAR PIX) antes de lançar — não precisa estar pago. Se o cliente já pagou direto, marque \"Já pagou — anexar comprovante\" na linha do Pix.");
  }
  if ([...formas].some((x) => FORMAS_LINK.has(x)) && !g.temLinkOuPedido) {
    f.push("Pagamento: cole o link do cartão/recorrente no bloco Pagamento do Card, ou peça o link ao Financeiro, antes de lançar.");
  }
  return f;
}

// FINALIZAR ("Venda realizada"): contrato ASSINADO e 1º pagamento CONFIRMADO
// (Pix do QS que caiu, parcela baixada no Financeiro ou pagamento marcado como pago).
export interface SituacaoParaFinalizar {
  consolidada: boolean;
  statusContrato: string | null;
  /** Contratos por pessoa (família): assinados / total. null = contrato único do cartão. */
  contratosFamilia?: { assinados: number; total: number } | null;
  pagoNoQs: number;
  parcelasPagasNoFinanceiro: number;
  marcadoPago: boolean;
}
export function faltasParaFinalizar(s: SituacaoParaFinalizar): string[] {
  const f: string[] = [];
  if (!s.consolidada) f.push("A venda ainda não foi lançada.");
  const fam = s.contratosFamilia && s.contratosFamilia.total > 0 ? s.contratosFamilia : null;
  if (fam ? fam.assinados < fam.total : s.statusContrato !== "assinado") {
    f.push(fam ? `Contrato assinado: ${fam.assinados} de ${fam.total}.` : "Contrato: o cliente ainda não assinou.");
  }
  if (!(s.pagoNoQs > 0 || s.parcelasPagasNoFinanceiro > 0 || s.marcadoPago)) {
    f.push("1º pagamento: ainda não caiu (Pix do QS, parcela baixada no Financeiro ou pagamento marcado como pago).");
  }
  return f;
}
