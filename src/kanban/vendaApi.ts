// src/kanban/vendaApi.ts
// -----------------------------------------------------------------------------
// Leitura e escrita da VENDA do cartão (Kanban como tela principal, 18/12/2026).
// A lógica (selos, regras de soltar, coluna → etapa) mora em ./vendaPipeline.
//   - lê o resumo pela rpc kb_vendas_dos_cartoes (0540);
//   - move pelo Pipeline (closer_negocio_mover + espelhar no Bitrix) e depois
//     relê o negócio do Bitrix pro cartão do Kanban acompanhar na hora;
//   - "Começar a venda" = o "Trazer do Bitrix" do Pipeline (api/closer importar).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { espelharNoBitrix, moverNegocio, salvarNegocio, trazerDoBitrix, type Etapa } from "@/closer/lib";
import { carregarCartao, ehDemo, puxarHistorico } from "./api";
import type { KbCartao } from "./tipos";
import type { VendaDoCartaoKb } from "./vendaPipeline";

/** Resumo da venda de cada negócio do Bitrix (chave = id do negócio). */
export async function vendasDosCartoes(deals: string[]): Promise<Map<string, VendaDoCartaoKb>> {
  const mapa = new Map<string, VendaDoCartaoKb>();
  const ids = [...new Set(deals.filter(Boolean))];
  if (!ids.length || (import.meta.env.DEV && ehDemo())) return mapa;
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await supabase.rpc("kb_vendas_dos_cartoes", { p_deals: ids.slice(i, i + 500) });
    if (error) {
      // Banco sem a 0540: o Kanban segue como antes (sem selos, sem painel).
      if (/kb_vendas_dos_cartoes|could not find the function|PGRST202/i.test(`${error.code} ${error.message}`)) return mapa;
      throw new Error(error.message);
    }
    for (const r of (data ?? []) as VendaDoCartaoKb[]) {
      mapa.set(String(r.deal_id), {
        ...r,
        valor_previsto: r.valor_previsto != null ? Number(r.valor_previsto) : null,
        pre_venda_valor: r.pre_venda_valor != null ? Number(r.pre_venda_valor) : null,
      });
    }
  }
  return mapa;
}

/**
 * Move a venda no Pipeline (mesma RPC do quadro do closer), manda pro Bitrix e
 * relê o negócio, pro cartão do Kanban já mostrar a coluna nova.
 * Devolve o cartão relido (ou null se não deu pra reler) e o aviso do Bitrix.
 */
export async function moverVenda(cartao: KbCartao, negocioId: string, etapa: Etapa, motivo?: string): Promise<{ cartao: KbCartao | null; avisoBitrix: string | null }> {
  await moverNegocio(negocioId, etapa, motivo);
  let avisoBitrix: string | null = null;
  try {
    const r = await espelharNoBitrix(negocioId);
    if (!r.ok && r.status === "erro") avisoBitrix = `Mudou no QS, mas o Bitrix recusou: ${r.mensagem ?? "erro"}. O QS tenta de novo sozinho.`;
  } catch {
    avisoBitrix = "Mudou no QS. O Bitrix não respondeu agora; o QS tenta de novo sozinho.";
  }
  const relido = await relerDoBitrix(cartao.id);
  return { cartao: relido, avisoBitrix };
}

/** Pede ao servidor pra trazer o negócio do Bitrix agora e relê o cartão. */
export async function relerDoBitrix(cartaoId: string): Promise<KbCartao | null> {
  await puxarHistorico(cartaoId).catch(() => undefined);
  return carregarCartao(cartaoId).catch(() => null);
}

/** Forecast (tipo + valor) antes de ir pra Em cotação / Em negociação. */
export const salvarForecast = (negocioId: string, tipo: string, valor: number) =>
  salvarNegocio(negocioId, { tipo_venda: tipo, valor_previsto: valor });

/**
 * "Começar a venda": cria o cartão do Pipeline pro negócio (o mesmo "Trazer do
 * Bitrix"). Closer clicando = fica com ele; gestão = com o responsável do cartão.
 */
export function comecarVenda(deal: string, closerId: string | null) {
  return trazerDoBitrix(deal, closerId);
}
