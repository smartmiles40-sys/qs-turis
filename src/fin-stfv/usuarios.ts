// src/fin-stfv/usuarios.ts — liberar o Financeiro - STFV (função usuarios-fin; só o dono, com o login do financeiro).
import { fin } from "./db";

export type NivelFin = "receber" | "financeiro";
export interface MembroFin { email: string; nome: string; papel: "dono" | NivelFin }

async function chamar<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data, error } = await fin.functions.invoke("usuarios-fin", { body: corpo });
  if (error) {
    const r = (error as { context?: Response }).context;
    const j = r && typeof r.json === "function" ? await r.json().catch(() => null) as { erro?: string } | null : null;
    throw new Error(j?.erro ?? "Não consegui falar com o financeiro.");
  }
  return data as T;
}
export const listarMembros = async () => (await chamar<{ membros: MembroFin[] }>({ acao: "listar" })).membros;
export const concederFin = (p: { email: string; nome: string; papel: NivelFin; senha?: string }) => chamar<{ ok: boolean; criado: boolean }>({ acao: "conceder", ...p });
export const removerFin = (email: string) => chamar<{ ok: boolean }>({ acao: "remover", email });
export async function papelNoFin(): Promise<string | null> {
  const { data: { session } } = await fin.auth.getSession();
  if (!session) return null;
  const { data } = await fin.rpc("stfv_papel");
  return (data as string | null) ?? "";
}
export async function entrarNoFin(email: string, senha: string) {
  const { error } = await fin.auth.signInWithPassword({ email: email.trim(), password: senha });
  if (error) throw new Error(error.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : error.message);
}
