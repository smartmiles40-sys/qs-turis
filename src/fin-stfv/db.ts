// src/fin-stfv/db.ts
// -----------------------------------------------------------------------------
// Banco do FINANCEIRO - STFV: projeto Supabase PRÓPRIO (stfev-financeiro), fora
// do banco do QS. Login separado (só dono e financeiro estão em stfv_membros) e
// RLS em todas as tabelas stfv_*. A chave abaixo é a publishable (pública por
// natureza); quem não está logado como membro não lê nada.
// Estrutura espelhada do Conta Azul (mapa de 10/12/2026).
// -----------------------------------------------------------------------------
import { createClient } from "@supabase/supabase-js";

const URL_FIN = "https://nymdzxjcucdjsxrmazzx.supabase.co";
const CHAVE_FIN = "sb_publishable_sCQo8C-9ROd49uxqh1Vxgw_hQjSrKk_";

export const fin = createClient(URL_FIN, CHAVE_FIN, {
  auth: { storageKey: "stfv-financeiro-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

export type TipoLanc = "pagar" | "receber";
export type Situacao = "aberto" | "atrasado" | "pago" | "parcial" | "desconsiderado";

export interface Conta {
  id: string; nome: string; tipo: string; banco: string | null; agencia: string | null; numero: string | null;
  modalidade: string; conta_vinculada_id: string | null; saldo_inicial: number; saldo_inicial_data: string | null;
  padrao: boolean; ativa: boolean; ordem: number;
}
export interface Categoria {
  id: string; tipo: "receita" | "despesa"; codigo: string | null; nome: string; grupo_id: string | null;
  eh_grupo: boolean; dre_linha: string | null; ativa: boolean; ordem: number;
}
export interface CentroCusto { id: string; codigo: string | null; nome: string; ativo: boolean }
export interface Pessoa {
  id: string; tipo_pessoa: "F" | "J" | "E"; nome: string; nome_fantasia: string | null; razao_social: string | null;
  documento: string | null; rg: string | null; codigo: string | null; cliente: boolean; fornecedor: boolean; transportadora: boolean;
  emails: string | null; telefone_comercial: string | null; celular: string | null; nascimento: string | null;
  cobranca_emails: string | null; cobranca_whatsapp: string | null; optante_simples: boolean | null; orgao_publico: boolean | null;
  indicador_ie: string | null; inscricao_estadual: string | null; inscricao_municipal: string | null; inscricao_suframa: string | null;
  cep: string | null; pais: string | null; endereco: string | null; numero: string | null; estado: string | null; cidade: string | null;
  bairro: string | null; complemento: string | null; contatos: Contato[]; observacoes: string | null; ativo: boolean;
}
export interface Contato { nome: string; emails: string; telefone: string; celular: string; cargo: string }

export interface Lancamento {
  id: string; tipo: TipoLanc; pessoa_id: string | null; data_competencia: string; descricao: string; valor: number;
  categoria_id: string | null; centro_custo_id: string | null; codigo_referencia: string | null; rateio: boolean;
  observacoes: string | null; nsu: string | null; origem: string; condicao: "avista" | "parcelado" | "recorrente";
  parcelas_total: number; intervalo_dias: number | null; serie_id: string | null; serie_n: number | null; serie_total: number | null;
  recorrencia: Recorrencia | null; criado_em: string;
}
export interface Recorrencia { intervalo: number; frequencia: "dia" | "semana" | "mes" | "ano"; ocorrencias: number; dia_cobranca: number | null }
export interface Rateio { id?: string; lancamento_id?: string; categoria_id: string; centro_custo_id: string | null; valor: number; percentual: number }

/** Linha da view stfv_v_parcelas: parcela + lançamento + o que já foi baixado. */
export interface ParcelaV {
  id: string; lancamento_id: string; numero: number; vencimento: string; previsao: string | null; valor: number;
  forma_pagamento: string | null; conta_id: string | null; agendado: boolean; desconsiderado: boolean;
  tipo: TipoLanc; descricao: string; pessoa_id: string | null; categoria_id: string | null; centro_custo_id: string | null;
  data_competencia: string; parcelas_total: number; serie_id: string | null; serie_n: number | null; serie_total: number | null;
  condicao: string; origem: string; codigo_referencia: string | null; rateio: boolean;
  pago: number; juros: number; multa: number; desconto: number; ultima_baixa: string | null; saldo: number; situacao: Situacao;
}
export interface Baixa {
  id: string; parcela_id: string; data: string; valor: number; juros: number; multa: number; desconto: number;
  conta_id: string; forma_pagamento: string | null; observacao: string | null; criado_em: string;
}
export interface Transferencia { id: string; conta_origem_id: string; conta_destino_id: string; descricao: string; data: string; valor: number }
export interface Historico { id: number; em: string; user_email: string | null; acao: string; valor: number | null; tabela: string }

/** Lança erro legível (o PostgREST devolve objeto, não Error). */
export function ok<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

/** Busca tudo em páginas de 1000 (limite do PostgREST). */
export async function todos<T>(montar: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const saida: T[] = [];
  for (let de = 0; ; de += 1000) {
    const lote = ok(await montar(de, de + 999)) ?? [];
    saida.push(...lote);
    if (lote.length < 1000) break;
  }
  return saida;
}

// ── Cadastros (carregados uma vez e mantidos em memória) ─────────────────────
export interface Cadastros { contas: Conta[]; categorias: Categoria[]; centros: CentroCusto[]; pessoas: Pessoa[] }
export async function carregarCadastros(): Promise<Cadastros> {
  const [contas, categorias, centros, pessoas] = await Promise.all([
    todos<Conta>((a, b) => fin.from("stfv_contas").select("*").order("ordem").order("nome").order("id").range(a, b)),
    todos<Categoria>((a, b) => fin.from("stfv_categorias").select("*").order("ordem").order("id").range(a, b)),
    todos<CentroCusto>((a, b) => fin.from("stfv_centros_custo").select("*").order("codigo", { nullsFirst: true }).order("nome").order("id").range(a, b)),
    todos<Pessoa>((a, b) => fin.from("stfv_pessoas").select("*").order("nome").order("id").range(a, b)),
  ]);
  return {
    contas: contas.map((c) => ({ ...c, saldo_inicial: Number(c.saldo_inicial) })),
    categorias, centros, pessoas,
  };
}

export const numerar = <T extends { valor: number; pago?: number; juros?: number; multa?: number; desconto?: number; saldo?: number }>(r: T): T => ({
  ...r, valor: Number(r.valor),
  ...(r.pago !== undefined ? { pago: Number(r.pago), juros: Number(r.juros), multa: Number(r.multa), desconto: Number(r.desconto), saldo: Number(r.saldo) } : {}),
});
