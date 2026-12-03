// src/expedicoes/acessoApp/servidor.ts
// Chamadas do navegador pro acesso ao app do viajante (0487):
//   · resumo e revogar → RPCs com a permissão DENTRO do banco (Ops/Rel/gestão);
//   · link de convite  → api/app-viajante.js?acao=equipe-link (só o servidor conhece
//     o segredo do app; o banco guarda só o HMAC do link).
import { supabase } from "@/lib/supabase";
import type { ResumoAcessoApp } from "./acessoApp";

export interface LinkConviteApp {
  link: string;
  expira_em: string;
  dias: number;
  cliente_id: string;
  primeiro_nome: string | null;
}

export async function lerAcessoApp(clienteId: string): Promise<ResumoAcessoApp | null> {
  const { data, error } = await supabase.rpc("app_acesso_da_pessoa", { p_cliente_id: clienteId });
  if (error) throw new Error(`${error.code ?? ""} ${error.message}`.trim());
  return (data as ResumoAcessoApp | null) ?? null;
}

export async function revogarAcessoApp(clienteId: string, motivo?: string): Promise<{ acessos_revogados: number; links_queimados: number; sessoes_encerradas: number }> {
  const { data, error } = await supabase.rpc("app_acesso_revogar", { p_cliente_id: clienteId, p_motivo: motivo ?? null });
  if (error) throw new Error(`${error.code ?? ""} ${error.message}`.trim());
  return data as { acessos_revogados: number; links_queimados: number; sessoes_encerradas: number };
}

/** Gera o link de convite (uso único). Gerar outro derruba o anterior. */
export async function gerarLinkAcessoApp(alvo: { clienteId?: string | null; passageiroId?: string | null }): Promise<LinkConviteApp> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("nao-autenticado");
  const r = await fetch("/api/app-viajante?acao=equipe-link", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(alvo.clienteId ? { cliente_id: alvo.clienteId } : { passageiro_id: alvo.passageiroId }),
  });
  let j: (LinkConviteApp & { ok?: boolean; erro?: string; mensagem?: string }) | null = null;
  try { j = await r.json(); } catch { /* resposta vazia */ }
  if (!r.ok || !j?.ok || !j.link) throw new Error(j?.mensagem || j?.erro || `Falha ao gerar o link (${r.status})`);
  return j;
}
