// src/components/sdr/settings/acessosRegras.ts
// Traduz "quais módulos a pessoa usa" para papel + setores do QS (as regras do gatilho 0240).
import type { Setor, UserRole } from "../types";

export type Modulo = "sdr" | "closer" | "relacionamento" | "operacional" | "marketing" | "financeiro";
export const MODULOS: { id: Modulo; nome: string; dica: string }[] = [
  { id: "sdr", nome: "Comercial · Qualificação (SDR)", dica: "Leads, WhatsApp, cadências e agendamento." },
  { id: "closer", nome: "Comercial · Closer", dica: "Agenda, reuniões, propostas e vendas." },
  { id: "relacionamento", nome: "Relacionamento", dica: "Clientes, viagens e WhatsApp do Relacionamento." },
  { id: "operacional", nome: "Operacional", dica: "Expedições, vendas de Operações e fornecedores." },
  { id: "marketing", nome: "Marketing", dica: "Conteúdo e campanhas. Também vê o Comercial, só leitura." },
  { id: "financeiro", nome: "Financeiro - STFV", dica: "Escolha o nível abaixo." },
];
const AREAS: Modulo[] = ["relacionamento", "operacional", "financeiro"];

export function papelDosModulos(mods: Modulo[], gestor: boolean): { role: UserRole; setores: Setor[] } | { erro: string } {
  const m = new Set(mods);
  if (!m.size) return { erro: "Escolha pelo menos um módulo." };
  const com = m.has("sdr") || m.has("closer");
  const setores: Setor[] = [...(com ? ["comercial" as Setor] : []), ...(["relacionamento", "financeiro", "operacional", "marketing"] as Setor[]).filter((s) => m.has(s as Modulo))];
  if (gestor) return { role: "gestor", setores };
  if (m.has("sdr") && m.has("closer")) return { erro: "Escolha Qualificação ou Closer. Para os dois, marque Gestor(a)." };
  if (com) return { role: m.has("sdr") ? "sdr" : "closer", setores };
  if (m.has("marketing")) return { role: "marketing", setores: ["comercial", ...setores] };
  const areas = AREAS.filter((a) => m.has(a));
  if (areas.length > 1) return { erro: "Sem o Comercial, mais de um módulo só funciona com Gestor(a) marcado." };
  return { role: areas[0] as UserRole, setores: [areas[0] as Setor] };
}

export function modulosDaPessoa(u: { role: UserRole; setores?: Setor[] | null }): { mods: Modulo[]; gestor: boolean } {
  const s = new Set(u.setores ?? []);
  const mods: Modulo[] = [];
  if (u.role === "closer") mods.push("closer");
  else if (u.role === "sdr") mods.push("sdr");
  else if (u.role === "gestor" && s.has("comercial")) mods.push("sdr", "closer");
  for (const x of ["relacionamento", "operacional", "marketing", "financeiro"] as const) if (s.has(x) || u.role === x) mods.push(x);
  return { mods, gestor: u.role === "gestor" };
}

/** Senha provisória forte, sem caracteres que se confundem (0/O, 1/l/I). */
export function gerarSenha(n = 14): string {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const max = 256 - (256 % abc.length);
  let s = "";
  while (s.length < n) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < max && s.length < n) s += abc[b % abc.length];
  return s;
}
