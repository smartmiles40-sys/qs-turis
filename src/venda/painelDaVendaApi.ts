// src/venda/painelDaVendaApi.ts
// -----------------------------------------------------------------------------
// 07/12: o que o PAINEL DA VENDA (Ops/Rel — src/venda/PainelDaVenda.tsx) lê do banco.
// Só leitura; o RLS de qs_vendas/qs_venda_pessoas/rel_clientes deixa Rel/Ops/Fin/gestão
// lerem. A situação dos 3 passos sai de src/venda/passosDaVenda.ts (regra pura, a mesma
// do cartão do closer).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { enviosDoCartao } from "@/closer/contrato";
import { itensDaVenda, temPixDeEntrada } from "./api";
import type { ItemVenda } from "@/closer/vendaItens";
import { statusDosContratos, type StatusContrato } from "./passosDaVenda";

export interface PessoaDoPainel { id: string; nome: string | null; comprador: boolean; vinculo: string | null; menor: boolean | null; valor: number | null }

export interface VendaDoPainel {
  id: string;
  origem: string;
  estado: string | null;
  negocio_id: string | null;
  viagem_id: string | null;
  cliente_id: string | null;
  valor_total: number | null;
  criado_em: string;
  consolidada_em: string | null;
  reservada_em: string | null;
  titular: string;
  telefone: string | null;
  email: string | null;
  pessoas: PessoaDoPainel[];
  itens: ItemVenda[];
  temEntrada: boolean;
  /** Status do contrato que vale (mesma regra do cartão). null = não enviado (ou banco sem a 0502). */
  statusContrato: StatusContrato | null;
}

const COLS = "id, origem, estado, negocio_id, viagem_id, cliente_id, valor_total, criado_em, consolidada_em, reservada_em";

export async function carregarVendaDoPainel(vendaId: string): Promise<VendaDoPainel | null> {
  const { data, error } = await supabase.from("qs_vendas").select(COLS).eq("id", vendaId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const v = data as Record<string, unknown>;
  const clienteId = (v.cliente_id as string | null) ?? null;
  const [cli, pes, itens, temEntrada] = await Promise.all([
    clienteId
      ? supabase.from("rel_clientes").select("nome, telefone, email").eq("id", clienteId).maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from("qs_venda_pessoas").select("id, comprador, vinculo, menor, valor, cliente:rel_clientes!qs_venda_pessoas_cliente_id_fkey(nome)")
      .eq("venda_id", vendaId).is("removida_em", null).order("criado_em"),
    itensDaVenda(vendaId).catch(() => [] as ItemVenda[]),
    temPixDeEntrada(vendaId).catch(() => false),
  ]);
  const c = (cli.data ?? null) as { nome: string | null; telefone: string | null; email: string | null } | null;
  const pessoas = ((pes.error ? [] : pes.data ?? []) as unknown as {
    id: string; comprador: boolean; vinculo: string | null; menor: boolean | null; valor: number | null;
    cliente: { nome: string | null } | { nome: string | null }[] | null;
  }[]).map((p) => {
    const cl = Array.isArray(p.cliente) ? p.cliente[0] : p.cliente;
    return { id: p.id, nome: cl?.nome ?? null, comprador: !!p.comprador, vinculo: p.vinculo, menor: p.menor, valor: p.valor != null ? Number(p.valor) : null };
  });
  const negocioId = (v.negocio_id as string | null) ?? null;
  // O contrato que vale: os envios da venda (ou do cartão ligado). Banco sem a 0502 → null (o bloco avisa).
  let statusContrato: StatusContrato | null = null;
  try {
    const envios = await enviosDoCartao({ vendaId, negocioId });
    statusContrato = statusDosContratos(envios, pessoas.find((p) => p.comprador)?.id ?? null);
  } catch { statusContrato = null; }
  return {
    id: v.id as string,
    origem: (v.origem as string) ?? "",
    estado: (v.estado as string | null) ?? null,
    negocio_id: negocioId,
    viagem_id: (v.viagem_id as string | null) ?? null,
    cliente_id: clienteId,
    valor_total: v.valor_total != null ? Number(v.valor_total) : null,
    criado_em: (v.criado_em as string) ?? "",
    consolidada_em: (v.consolidada_em as string | null) ?? null,
    reservada_em: (v.reservada_em as string | null) ?? null,
    titular: c?.nome?.trim() || pessoas.find((p) => p.comprador)?.nome || "Cliente sem nome",
    telefone: c?.telefone ?? null,
    email: c?.email ?? null,
    pessoas, itens, temEntrada, statusContrato,
  };
}
