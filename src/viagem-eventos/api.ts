// src/viagem-eventos/api.ts
// -----------------------------------------------------------------------------
// Leitura/escrita da linha do tempo do viajante (tabela viagem_eventos, 0442).
// Se a migration ainda não foi aplicada, tudo devolve { emBreve: true } em vez
// de estourar — a tela mostra "em breve" e o resto da ficha segue normal.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { semTabelaEventos, type EventoLinha } from "./regras";

export type Alvo = { expedicaoId: string } | { relViagemId: string };

export type Resultado<T> = { ok: true; dados: T } | { ok: false; emBreve: boolean; erro: string };

const falha = <T,>(e: { code?: string; message?: string } | null): Resultado<T> =>
  ({ ok: false, emBreve: semTabelaEventos(e), erro: e?.message ?? "Erro desconhecido" });

export async function listarEventos(alvo: Alvo, limite = 200): Promise<Resultado<EventoLinha[]>> {
  let q = supabase.from("viagem_eventos")
    .select("id, viagem_ref, expedicao_id, rel_viagem_id, passageiro_id, tipo, titulo, detalhe, dados, visivel_viajante, criado_em, criado_por")
    .order("criado_em", { ascending: false }).limit(limite);
  q = "expedicaoId" in alvo ? q.eq("expedicao_id", alvo.expedicaoId) : q.eq("rel_viagem_id", alvo.relViagemId);
  const { data, error } = await q;
  if (error) return falha(error);
  return { ok: true, dados: (data ?? []) as EventoLinha[] };
}

export interface Publicacao {
  titulo: string;
  detalhe?: string;
  /** expedição: todos / turma / passageiro. Rel: sempre a viagem toda. */
  grupoId?: string | null;
  passageiroId?: string | null;
  visivel?: boolean;
}

export async function publicarEvento(alvo: Alvo, p: Publicacao): Promise<Resultado<string>> {
  const args = {
    p_titulo: p.titulo.trim(),
    p_detalhe: p.detalhe?.trim() || null,
    p_expedicao_id: "expedicaoId" in alvo ? alvo.expedicaoId : null,
    p_grupo_id: p.grupoId ?? null,
    p_passageiro_id: p.passageiroId ?? null,
    p_rel_viagem_id: "relViagemId" in alvo ? alvo.relViagemId : null,
    p_visivel: p.visivel ?? true,
  };
  const { data, error } = await supabase.rpc("viagem_eventos_publicar", args);
  if (error) return falha(error);
  return { ok: true, dados: String(data) };
}

export async function mudarVisibilidade(id: string, visivel: boolean): Promise<Resultado<null>> {
  const { error } = await supabase.from("viagem_eventos").update({ visivel_viajante: visivel }).eq("id", id);
  if (error) return falha(error);
  return { ok: true, dados: null };
}

/** Nomes das turmas e dos passageiros da expedição (para o "para quem"). */
export async function nomesDaExpedicao(expedicaoId: string): Promise<{ grupos: { id: string; nome: string }[]; passageiros: { id: string; nome: string }[] }> {
  const [g, p] = await Promise.all([
    supabase.from("grupos_expedicao").select("id, nome, ordem").eq("expedicao_id", expedicaoId).order("ordem"),
    supabase.from("passageiros").select("id, nome_completo").eq("expedicao_id", expedicaoId).order("nome_completo").limit(1000),
  ]);
  return {
    grupos: ((g.data ?? []) as { id: string; nome: string }[]).map((x) => ({ id: x.id, nome: x.nome })),
    passageiros: ((p.data ?? []) as { id: string; nome_completo: string | null }[]).map((x) => ({ id: x.id, nome: x.nome_completo ?? "(sem nome)" })),
  };
}
