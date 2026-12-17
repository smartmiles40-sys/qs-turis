// src/indicacao/api.ts — indicação de clientes (17/12/2026; api/indicacao.js + 0535)
import { supabase } from "@/lib/supabase";

/** De quem é a conversa/ficha aberta. */
export type Alvo = { leadId?: string | null; clienteId?: string | null; nome: string; conversaId?: string | null };
export interface Achado { cliente_id: string | null; lead_id: string | null; nome: string | null; telefone_fim: string | null }
export interface Indicado { lead_id: string; nome: string | null; telefone_fim: string | null; status: string; quando: string; registrado_por: string | null }
export interface RespostaCriar {
  novo: boolean; situacao: "criar" | "aproveitar" | "registrar"; sdr: string | null; ja_indicado_por: string | null; sem_card: boolean;
}

async function chamar<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const r = await fetch("/api/indicacao", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(corpo),
  });
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !j) throw new Error(j?.error || "Não consegui salvar a indicação. Tente de novo.");
  return j;
}
const quemDoAlvo = (a: Alvo) => (a.leadId ? { lead_id: a.leadId } : { cliente_id: a.clienteId });

export const criarIndicacao = (a: Alvo, d: { nome: string; telefone: string; observacao: string }) =>
  chamar<RespostaCriar>({ acao: "criar", quem: quemDoAlvo(a), ...d });
export const salvarQuemIndicou = (leadId: string, achado: Achado | null, nome: string) =>
  chamar<{ nome: string; quente: boolean }>({
    acao: "quem_indicou", lead_id: leadId, nome, quem: achado ? { lead_id: achado.lead_id, cliente_id: achado.cliente_id } : null,
  });

/** A pessoa indicada escreveu pro Relacionamento: vira lead quente dos SDRs. O telefone sai da conversa, no servidor. */
export const encaminharAoSdr = (conversaId: string, achado: Achado | null, d: { nome: string; quemNome: string; observacao: string }) =>
  chamar<RespostaCriar>({
    acao: "encaminhar", conversa_id: conversaId, nome: d.nome, quem_nome: d.quemNome, observacao: d.observacao,
    quem: achado ? { lead_id: achado.lead_id, cliente_id: achado.cliente_id } : null,
  });
/** Conclui a conversa como "encaminhado" (sem pesquisa de nota: a pessoa ainda nem foi atendida). */
export async function concluirEncaminhada(conversaId: string, quemNome: string): Promise<boolean> {
  const { error } = await supabase.rpc("rel_wa_concluir", { p_conversa: conversaId, p_motivo: "encaminhado", p_nota: `Indicação de ${quemNome}: enviada para os SDRs.` });
  return !error;
}

export async function buscarQuemIndicou(q: string): Promise<Achado[]> {
  const { data, error } = await supabase.rpc("qs_buscar_quem_indicou", { p_q: q });
  if (error) throw new Error("A busca não funcionou. Dá para salvar só com o nome.");
  return (data ?? []) as Achado[];
}
export async function indicacoesDe(a: Pick<Alvo, "leadId" | "clienteId">): Promise<Indicado[]> {
  const { data, error } = await supabase.rpc("qs_indicacoes_de", { p_cliente: a.clienteId ?? null, p_lead: a.leadId ?? null });
  if (error) throw new Error("As indicações não carregaram.");
  return (data ?? []) as Indicado[];
}
export async function indicadoPor(leadId: string): Promise<string | null> {
  const { data } = await supabase.from("qs_leads").select("indicado_por_nome").eq("id", leadId).maybeSingle();
  return (data as { indicado_por_nome: string | null } | null)?.indicado_por_nome ?? null;
}

/** A frase que a pessoa lê depois de salvar. */
export function fraseDoResultado(nome: string, r: RespostaCriar): string {
  const sdr = r.sdr ? ` com ${r.sdr.replace(/\s*\|.*$/, "")}` : "";
  const jaTinha = r.ja_indicado_por ? ` Já constava como indicação de ${r.ja_indicado_por}; isso não mudou.` : "";
  if (r.situacao === "criar") return `${nome} virou lead quente${sdr}.${r.sem_card ? " O card do Bitrix ficou pendente e o QS tenta de novo sozinho." : ""}`;
  if (r.situacao === "aproveitar") return `${nome} já era lead${sdr}. Não criei outro: marquei como quente${r.ja_indicado_por ? "." : " e como indicação."}${jaTinha}`;
  return `${nome} já está com o especialista. Não criei outro lead.${r.ja_indicado_por ? jaTinha : " A indicação ficou registrada."}`;
}
export const STATUS_INDICADO: Record<string, string> = {
  nao_iniciado: "Ainda não atendido", em_prospeccao: "Em atendimento", ganho: "Reunião marcada", perdido: "Perdido",
};
