// src/clientes/visaoCruzada.ts
// -----------------------------------------------------------------------------
// VISÃO CRUZADA (13/11/2026) — as chamadas às RPCs 0381–0384. Regra de ouro:
// a tela funciona COM ou SEM as migrations. Função ausente → `null` (a tela
// cai no comportamento antigo / esconde o bloco). Sem acesso → `null` também:
// é informação de apoio, nunca erro na cara de quem está atendendo.
// Nada de dado pessoal em log.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import {
  semMigration,
  type ContextoComercial, type LinhaPessoa, type ParcelaReal, type ResumoSetores,
} from "./visaoCruzadaRegras";
import type { JornadaComercial, MensagemComercial } from "./jornadaRegras";

async function rpc<T>(nome: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    const { data, error } = await supabase.rpc(nome, args);
    if (error) {
      if (!semMigration(error)) console.warn(`[visao-cruzada] ${nome}: ${error.code ?? "erro"}`);
      return null;
    }
    return (data ?? null) as T | null;
  } catch {
    return null;
  }
}

/** Resumo da pessoa dona deste lead (faixa "Cliente da casa"). null = sem ficha / sem migration. */
export const resumoDoLead = (leadId: string) => rpc<ResumoSetores>("lead_resumo_setores", { p_lead: leadId });

/** Resumo da pessoa pela ficha. */
export const resumoDaPessoa = (clienteId: string) => rpc<ResumoSetores>("cliente_resumo_setores", { p_cliente: clienteId });

/** O que o Comercial viveu com a pessoa (Rel/Ops/Fin/gestor). */
export const contextoComercial = (clienteId: string) => rpc<ContextoComercial>("pessoa_contexto_comercial", { p_cliente: clienteId });

/** Linha do tempo unificada. null = RPC ausente → a ficha fica com a linha antiga. */
export const linhaDoTempoDaPessoa = (clienteId: string, limite = 200) =>
  rpc<LinhaPessoa[]>("pessoa_linha_do_tempo", { p_cliente: clienteId, p_limite: limite });

/** Parcelas reais do plano do negócio. null = RPC ausente → o cartão usa o caminho antigo. */
export const parcelasDoNegocio = (negocioId: string) => rpc<ParcelaReal[]>("negocio_parcelas", { p_negocio: negocioId });

// ── 0460: "O que o Comercial sabe" (o processo é um só) ─────────────────────
// Mesma regra: sem a 0460 a pessoa_contexto_comercial antiga continua servindo
// (os campos novos só não vêm) e as duas novas devolvem null (o bloco cai na da pessoa / some).

/** Tudo o que o SDR e o closer anotaram, pela ficha da pessoa (inclui compras em que ela foi acompanhante). */
export const jornadaDaPessoa = (clienteId: string) => rpc<JornadaComercial>("pessoa_contexto_comercial", { p_cliente: clienteId });

/** O lead da venda DESTA viagem primeiro, depois o resto da pessoa. */
export const jornadaDaViagem = (viagemId: string) => rpc<JornadaComercial>("viagem_contexto_comercial", { p_viagem: viagemId });

/**
 * O e-mail que o SDR (ou a IA) anotou na ficha SPIN — completa quem comprou no
 * Subir venda quando o lead veio sem e-mail (dado digitado 1x). null = nada/sem acesso.
 */
export async function emailDaFichaSpin(leadId: string | null | undefined): Promise<string | null> {
  if (!leadId) return null;
  try {
    const { data, error } = await supabase.from("ia_atend_ficha_lead").select("ficha").eq("lead_id", leadId).maybeSingle();
    if (error || !data) return null;
    const e = String((data.ficha as Record<string, unknown> | null)?.email ?? "").trim().toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
  } catch {
    return null;
  }
}

/** As últimas mensagens do WhatsApp/Direct do lead com o Comercial (só leitura). */
export const conversaDoComercial = (leadId: string, limite = 80) =>
  rpc<MensagemComercial[]>("comercial_conversa", { p_lead: leadId, p_limite: limite });
