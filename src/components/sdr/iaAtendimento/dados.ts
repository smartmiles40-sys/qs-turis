// src/components/sdr/iaAtendimento/dados.ts
// Tipos + chamadas da aba "IA de Atendimento" (0432 + api/ia-atendimento.js).
import type { CSSProperties } from "react";
import { supabase } from "@/lib/supabase";
import { authHeaders } from "@/lib/qs/waInbox";

export interface Sdr { id: string; name: string }

export interface Metricas {
  mensagens?: number;
  descartadas_script?: number;
  tamanho_mediano?: number;
  tamanho_p90?: number;
  pct_emoji?: number;
  pct_pergunta?: number;
  pct_quebra_linha?: number;
  pct_espaco_antes_interrogacao?: number;
  pct_kkk?: number;
  emojis?: { e: string; n: number }[];
  aberturas?: { w: string; n: number }[];
  curtas?: { t: string; n: number }[];
}

export interface Perfil {
  sdr_id: string;
  metricas: Metricas;
  estilo: string;
  estilo_travado: boolean;
  instrucoes: string;
  exemplos: { lead_id: string; realizada: boolean; msgs: { de: "cliente" | "sdr"; t: string }[] }[];
  mensagens_base: number;
  calculado_em: string | null;
}

export interface Simulacao {
  id: string;
  sdr_id: string;
  titulo: string;
  cenario: string;
  ficha: Record<string, string>;
  estado: "aberta" | "agendou" | "transferiu" | "encerrada";
  desfecho: Record<string, unknown>;
  ia_pausada?: boolean;
  criada_em: string;
  atualizada_em: string;
}

export interface Chamada { nome: string; args: Record<string, unknown>; resultado: string }

export interface SimMsg {
  id: number;
  simulacao_id: string;
  papel: "cliente" | "ia" | "sistema" | "sdr";
  conteudo: string;
  meta: { baloes?: string[]; chamadas?: Chamada[]; avisos?: string[]; uso?: { entrada: number; saida: number }; ms?: number; modelo?: string; licoes?: number };
  nota: -1 | 1 | null;
  correcao: string | null;
  criada_em: string;
}

export interface Licao {
  id: string;
  sdr_id: string | null;
  texto: string;
  origem: "manual" | "correcao" | "revisor";
  status: "pendente" | "aprovada" | "rejeitada" | "desativada";
  evidencia: { porque?: string; lead_id?: string | null; desfecho?: string | null; simulacao_id?: string; msg_id?: number };
  criada_em: string;
  decidida_em: string | null;
}

export interface Config {
  id: number;
  modelo: string;
  modelo_revisor: string;
  regras_base: string;
  metodo: string;
  revisor_ligado: boolean;
  atualizado_em: string;
}

export interface Turma {
  id: string; codigo: string; nome: string; destino: string;
  data_embarque: string | null; data_retorno: string | null; status: string;
  pax_planejados: number; ocupados: number; vagas: number; slug: string | null;
}

export interface PaginaSite {
  slug: string; url: string | null; tipo: "expedicao" | "pacote"; ativo: boolean; nome: string | null;
  principal: Record<string, unknown> | null; secoes: Record<string, string>;
  lido_em: string | null; mudou_em: string | null; erro: string | null;
  mudancas: { em: string; o_que: string[] }[];
  notas_time: string; notas_em: string | null;
}

export interface Mudanca { id: number; alvo: string; rotulo: string; antes: string | null; depois: string | null; por: string | null; em: string }

export interface Fonte { id: number; slug: string; secao: string; titulo: string | null; conteudo: string; ativo: boolean; atualizada_em: string }

export interface Revisao { id: number; sdr_id: string | null; tipo: "perfil" | "revisor"; rodada_em: string; resumo: Record<string, unknown>; erro: string | null }

export const CAMPOS_FICHA: [string, string][] = [
  ["destino_interesse", "Destino de interesse"],
  ["situacao", "S · Situação"],
  ["problema", "P · Problema"],
  ["implicacao", "I · Implicação"],
  ["necessidade_solucao", "N · Necessidade de solução"],
  ["orcamento", "B · Orçamento"],
  ["decisor", "A · Quem decide"],
  ["necessidade", "N · Necessidade"],
  ["momento", "T · Momento"],
  ["pessoas", "Pessoas"],
  ["email", "E-mail"],
  ["temperatura", "Temperatura"],
  ["observacoes", "Observações"],
];

export const ESTADO_ROTULO: Record<Simulacao["estado"], string> = {
  aberta: "Em conversa",
  agendou: "Agendou",
  transferiu: "Passou pro SDR",
  encerrada: "Encerrou",
};

export async function chamarIa<T = Record<string, unknown>>(corpo: Record<string, unknown>): Promise<T> {
  const r = await fetch("/api/ia-atendimento", { method: "POST", headers: await authHeaders(), body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `Erro ${r.status}`);
  return j as T;
}

export async function listarSdrs(): Promise<Sdr[]> {
  const { data, error } = await supabase.from("qs_users").select("id, name").eq("is_active", true).eq("role", "sdr").order("name");
  if (error) throw error;
  return (data ?? []) as Sdr[];
}

export const quando = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—";
export const dataBr = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");

export const ESTILO = {
  card: { background: "var(--card, #fff)", border: "1px solid var(--line, #e5e7eb)" } as CSSProperties,
  campo: { borderColor: "var(--line, #e5e7eb)", background: "var(--card, #fff)", color: "var(--ink, #111)" } as CSSProperties,
  fraco: { color: "var(--ink3, #6b7280)" } as CSSProperties,
  medio: { color: "var(--ink2, #374151)" } as CSSProperties,
};

/** Mesmo nome que a IA usa (api/_iaAtend.js nomeDoSdr): "Victor Hugo" inteiro, "Yanca Manuella Ruivo" → "Yanca". */
export function nomeCurtoSdr(nome: string | null | undefined): string {
  const partes = String(nome || "").trim().split(/\s+/).filter(Boolean);
  return partes.length === 2 && partes[1].length <= 5 ? partes.join(" ") : partes[0] || "SDR";
}
