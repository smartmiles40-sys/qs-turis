// src/expedicoes/lib/appViajante/dados.ts
// -----------------------------------------------------------------------------
// Leituras da aba "App do viajante" (03/12). Todas pelas funções da 0484
// (ops_app_viagem_previa / ops_app_acessos / ops_app_eventos_lidos), só pra quem
// tem ops_tem_acesso(). Sem a migration no banco, devolve { semFuncao: true } e a
// tela mostra o aviso em vez de quebrar.
// -----------------------------------------------------------------------------
import { supabase } from "../banco";
import type { AcessoPax } from "./secoes";

export type Lido<T> = { ok: true; dados: T } | { ok: false; semFuncao: boolean; erro: string };

const ehFaltaDeFuncao = (msg: string, code?: string) =>
  code === "PGRST202" || code === "42883" || /could not find the function|does not exist|schema cache/i.test(msg);

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<Lido<T>> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { ok: false, semFuncao: ehFaltaDeFuncao(error.message ?? "", error.code), erro: error.message ?? "Erro desconhecido" };
  return { ok: true, dados: data as T };
}

// ── Formato do app_viagem (0440, contrato v1) — só o que a prévia desenha ──
export interface VooPrevia {
  fonte: string; escopo: "meu" | "grupo" | "extensao" | string; trecho: string | null; companhia: string | null; numero: string | null;
  origem: string | null; destino: string | null; partida_texto: string | null; chegada_texto: string | null;
  partida_em: string | null; chegada_em: string | null; localizador: string | null; assento: string | null; observacoes: string | null;
}
export interface DiaPrevia { dia: number; data: string | null; titulo: string | null; descricao: string | null; cidade: string | null; refeicoes: string | null; hospedagem: string | null; extensao: { id: string; nome: string } | null }
export interface HospPrevia { hotel: string | null; cidade: string | null; check_in: string | null; check_out: string | null; quarto: { numero: string | null; tipo: string | null } | null; divide_com: string[]; extensao: { nome: string } | null }
export interface PendPrevia { id: string; tipo: string; descricao: string | null; status: string; situacao: string; obrigatoriedade: string; bloqueia_embarque: boolean; validade: string | null }
export interface DocPrevia { id: string; fonte: string; tipo: string | null; nome: string | null; descricao: string | null; meu: boolean }
export interface EventoPrevia { id: string; tipo: string; titulo: string; detalhe: string | null; criado_em: string; lido?: boolean }
export interface PreviaApp {
  ref: string;
  viajante: { nome: string; passageiro_id: string; cliente_id: string | null };
  cabecalho: {
    titulo: string | null; destino: string | null; codigo: string | null; tipo: string; data_embarque: string | null; data_retorno: string | null;
    fase: string; dias_para_embarque: number | null; turma: { nome: string } | null; status_reserva: string | null; aereo_incluso: boolean | null;
    total_viajantes: number | null; extensoes: { id: string; nome: string }[];
  };
  roteiro: DiaPrevia[];
  voos: VooPrevia[];
  passeios: { nome: string; data: string | null; horario: string | null; local: string | null }[];
  hospedagem: HospPrevia[];
  informacoes: { titulo: string; conteudo: string | null }[];
  avisos: { tipo: string | null; titulo: string; conteudo: string | null }[];
  pendencias: PendPrevia[];
  pendencias_resumo: { total: number; ok: number; abertas: number; bloqueiam_embarque: number };
  documentos: DocPrevia[];
  ficha: { pct: number; falta: string[]; itens: { chave: string; rotulo: string; ok: boolean }[] } | null;
  viajam_junto: { nome: string; divide_quarto: boolean }[];
  contatos: { operacional: { nome: string | null; whatsapp: string | null } | null; relacionamento: { nome: string | null; whatsapp: string | null } | null } | null;
  eventos: EventoPrevia[];
}

export const carregarPrevia = (passageiroId: string) => rpc<PreviaApp | null>("ops_app_viagem_previa", { p_passageiro_id: passageiroId });
export const carregarAcessos = (expedicaoId: string) => rpc<AcessoPax[]>("ops_app_acessos", { p_expedicao_id: expedicaoId });
export const carregarLidos = (expedicaoId: string) =>
  rpc<{ evento_id: string; lidos: number; passageiros: string[] }[]>("ops_app_eventos_lidos", { p_expedicao_id: expedicaoId });

/** Quantas atualizações visíveis pro viajante a expedição tem (viagem_eventos, 0442). */
export async function contarAtualizacoes(expedicaoId: string): Promise<number | null> {
  const { count, error } = await supabase.from("viagem_eventos").select("id", { count: "exact", head: true })
    .eq("expedicao_id", expedicaoId).neq("visivel_viajante", false);
  return error ? null : count ?? 0;
}
