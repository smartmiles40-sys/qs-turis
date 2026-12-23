// src/solicitacoes/ligacaoContasPagar.ts
// -----------------------------------------------------------------------------
// 22/12/2026 (Everton): "tudo que for solicitação de pagamento, quando o
// financeiro colocar em provisionado ou pago, tem que ter link com o contas a
// pagar". O Contas a pagar mora no banco do Financeiro - STFV (outro projeto,
// login próprio); quem liga os dois é a tela do Financeiro - STFV, que fornece
// esta ligação pelo contexto. No Operacional não há ligação (contexto vazio) e
// tudo funciona como antes. A implementação: src/fin-stfv/ligacaoSolicitacao.ts.
// -----------------------------------------------------------------------------
import { createContext, useContext, type ComponentType } from "react";
import type { FormPagamento } from "./pagamento";

/** O que o Contas a pagar pede e o pedido não traz (o centro de custo já vem do pedido). */
export interface DadosCp { categoria_id: string | null; centro_custo_id: string | null; conta_id: string | null }

export interface SolCp { id: string; numero: number; titulo: string; criado_por_nome?: string | null; sobre_nome?: string | null }

export interface SituacaoCp { categoria_id: string | null; centro_custo_id: string | null; parcelas: number; pagas: number }

export interface LigacaoContasPagar {
  /** Números das solicitações que já têm lançamento no Contas a pagar. */
  vinculados(): Promise<Set<number>>;
  situacao(numero: number): Promise<SituacaoCp | null>;
  /** Cria (ou atualiza) o lançamento. Devolve como desfazer, se a outra metade falhar. */
  provisionar(s: SolCp, f: FormPagamento, data: string | null, d: DadosCp): Promise<() => Promise<void>>;
  /** Dá baixa no lançamento (cria antes, se o pedido nunca foi provisionado). */
  pagar(s: SolCp, f: FormPagamento, a: { data: string; valor: number | null; d: DadosCp; parcela?: number }): Promise<void>;
  desfazerPagamento(s: SolCp, parcela: number): Promise<void>;
  cancelarParcela(s: SolCp, parcela: number): Promise<void>;
  desprovisionar(s: SolCp): Promise<void>;
  Campos: ComponentType<{ valor: DadosCp; onChange: (d: DadosCp) => void; conta?: boolean }>;
}

export const LigacaoCtx = createContext<LigacaoContasPagar | null>(null);
export const useLigacaoContasPagar = () => useContext(LigacaoCtx);

/** Cartão da empresa entra pela fatura do cartão — não vira conta a pagar avulsa (seria em dobro). */
export const LIGA_NO_CONTAS_PAGAR = (tipo: FormPagamento["tipo"] | undefined) => tipo === "pix" || tipo === "provisao";

export const faltaCp = (d: DadosCp, conta = false): string | null =>
  !d.categoria_id ? "Escolha a categoria do Contas a pagar." : conta && !d.conta_id ? "Escolha a conta que pagou." : null;
