// 0528 (15/12): Pix no dia do vencimento — chamadas do /api/pix-agendado.
import { supabase } from "@/lib/supabase";

export interface PixAgendado {
  id: string; valor: number; vencimento: string; motivo: string | null;
  status: "agendado" | "pausado" | "enviando" | "enviado" | "pago" | "vencido" | "falhou";
  enviado_em: string | null; lembrete_em: string | null; pago_em: string | null; pode_retomar: boolean;
}
export interface ParcelaLivre { valor: number; vencimento: string }
export interface AgendaPix { liberado: boolean; teste?: boolean; itens: PixAgendado[]; livres: ParcelaLivre[] }
export interface SituacaoPix {
  modo: "desligado" | "teste" | "ligado"; numero: boolean; financeiro: string | null; pode_ligar: boolean;
  modelos: { nome: string; corpo: string; status: string | null; motivo: string | null; serve: boolean }[];
}

export async function apiPixAgendado<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Entre no QS de novo.");
  const r = await fetch("/api/pix-agendado", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(corpo),
  }).catch(() => null);
  if (!r) throw new Error("Sem conexão. Tente de novo.");
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error ?? `Não deu certo (${r.status}).`);
  return j as T;
}
