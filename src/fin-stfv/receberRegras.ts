// src/fin-stfv/receberRegras.ts — contas da tela "Contas a receber" de consulta (papel "receber").
import { r2, semAcento } from "./fmt";

export interface ItemReceber { vencimento: string; saldo: number; valor: number; descricao: string; cliente: string }
export type Aba = "atrasadas" | "a_vencer" | "aberto";

export function resumir(itens: Pick<ItemReceber, "vencimento" | "saldo">[], hoje: string) {
  const mes = hoje.slice(0, 7);
  let atrasado = 0, esteMes = 0, depois = 0;
  for (const p of itens) {
    if (p.vencimento < hoje) atrasado += p.saldo;
    else if (p.vencimento.slice(0, 7) === mes) esteMes += p.saldo;
    else depois += p.saldo;
  }
  return { atrasado: r2(atrasado), esteMes: r2(esteMes), depois: r2(depois), total: r2(atrasado + esteMes + depois) };
}

export function filtrar<T extends ItemReceber>(itens: T[], f: { aba: Aba; mes: string; busca: string }, hoje: string): T[] {
  const palavras = semAcento(f.busca.trim()).split(/\s+/).filter(Boolean);
  return itens.filter((p) => {
    if (f.aba === "atrasadas" && p.vencimento >= hoje) return false;
    if (f.aba === "a_vencer" && p.vencimento < hoje) return false;
    if (f.mes && p.vencimento.slice(0, 7) !== f.mes) return false;
    const t = semAcento(`${p.cliente} ${p.descricao}`);
    return palavras.every((w) => t.includes(w));
  });
}

/** Total em aberto de cada mês de vencimento, em ordem. */
export function porMes(itens: Pick<ItemReceber, "vencimento" | "saldo">[]): { mes: string; total: number; n: number }[] {
  const m = new Map<string, { total: number; n: number }>();
  for (const p of itens) {
    const k = p.vencimento.slice(0, 7); const a = m.get(k) ?? { total: 0, n: 0 };
    a.total += p.saldo; a.n++; m.set(k, a);
  }
  return [...m].map(([mes, a]) => ({ mes, total: r2(a.total), n: a.n })).sort((a, b) => a.mes.localeCompare(b.mes));
}
