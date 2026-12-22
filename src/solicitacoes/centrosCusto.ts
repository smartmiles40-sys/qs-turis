// src/solicitacoes/centrosCusto.ts
// -----------------------------------------------------------------------------
// 22/12 (Everton): o pedido de pagamento ao Financeiro escolhe o CENTRO DE CUSTO
// entre os cadastrados no Financeiro - STFV. A lista vem da função `cartao-qs`
// (acao "opcoes"), a mesma das compras no cartão: só centros ATIVOS (código +
// nome), para quem está logado no QS. Nada de saldo, extrato ou lançamento.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";

const URL_OPCOES = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/cartao-qs";
export interface CentroCusto { id: string; codigo: string | null; nome: string }

let cache: Promise<CentroCusto[]> | null = null;
export function centrosDeCusto(recarregar = false): Promise<CentroCusto[]> {
  if (!cache || recarregar) {
    cache = (async () => {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Entre no QS de novo.");
      const r = await fetch(URL_OPCOES, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify({ acao: "opcoes" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.erro) throw new Error(j.erro ?? `Não consegui buscar os centros de custo (${r.status}).`);
      return (j.centros ?? []) as CentroCusto[];
    })();
    cache.catch(() => { cache = null; });
  }
  return cache;
}
export const nomeDoCentro = (c: CentroCusto) => `${c.nome}${c.codigo ? ` (${c.codigo})` : ""}`;
