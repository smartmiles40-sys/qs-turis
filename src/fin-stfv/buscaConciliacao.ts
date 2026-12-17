// src/fin-stfv/buscaConciliacao.ts
// -----------------------------------------------------------------------------
// Busca do "Buscar lançamento" da Conciliação (regra pura, testável).
// 17/12/2026 (Milena: "não tá puxando pelo nome do cliente pra somar um rateio"): a
// parcela estava prevista no Itaú e o dinheiro caiu no Santander — a busca escondia
// tudo que fosse de outra conta. Agora: SEM texto, só os da conta do extrato (ou sem
// conta); COM texto, procura em TODAS as contas (a tela mostra a conta prevista). A
// baixa sai sempre na conta do extrato, onde o dinheiro caiu.
// Nome: cada palavra vale sozinha ("anna aguiar" acha "Anna Araujo de Aguiar").
// -----------------------------------------------------------------------------
import { brl, semAcento } from "./fmt";

export interface ParaBuscar { descricao: string | null; saldo: number; vencimento: string; conta_id: string | null }

export function buscarAbertos<T extends ParaBuscar>(lista: T[], o: {
  texto: string; contaId: string; data: string; nomeDe: (p: T) => string; max?: number;
}): T[] {
  const t = semAcento(o.texto).replace(/\s+/g, " ").trim();
  const palavras = t.split(" ").filter(Boolean);
  // Valor digitado de qualquer jeito: "4.333,38", "4333,38", "4333.38" ou só "4333".
  const num = /^[\d.,\s]+$/.test(t) ? t.replace(/\D/g, "") : "";
  const d0 = new Date(`${o.data}T12:00:00`).getTime();
  const dist = (p: T) => Math.abs(new Date(`${p.vencimento}T12:00:00`).getTime() - d0);
  return lista
    .filter((p) => {
      if (!t) return !p.conta_id || p.conta_id === o.contaId;
      if (num && p.saldo.toFixed(2).replace(/\D/g, "").startsWith(num)) return true;
      const alvo = semAcento(`${p.descricao ?? ""} ${o.nomeDe(p)} ${brl(p.saldo)} ${p.saldo.toFixed(2)}`);
      return palavras.every((x) => alvo.includes(x));
    })
    .sort((a, b) => dist(a) - dist(b))
    .slice(0, o.max ?? (t ? 40 : 12));
}
