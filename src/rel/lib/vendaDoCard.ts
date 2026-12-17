// src/rel/lib/vendaDoCard.ts — 17/12/2026
// De qual venda é cada Card do pipeline do Relacionamento (pra mostrar o código da venda no Card).
// Mesma regra do Card aberto (OportunidadeModal): Card nascido de uma venda → é ela;
// senão, a última venda do Rel do cliente criada depois do Card, sem as canceladas.
// Lógica pura (sem supabase): tests/rel/vendaDoCard.test.ts.
export interface CardMin { id: string; cliente_id: string; criado_em: string; origem_chave?: string | null }
export interface VendaMin { id: string; cliente_id: string | null; estado: string | null; criado_em: string }

const ms = (s: string) => new Date(s).getTime();

/** id do Card → id da venda (Card sem venda fica de fora). */
export function vendaDeCadaCard(cards: CardMin[], vendas: VendaMin[]): Map<string, string> {
  const porCliente = new Map<string, VendaMin[]>();
  for (const v of vendas) {
    if (!v.cliente_id || v.estado === "cancelada") continue;
    porCliente.set(v.cliente_id, [...(porCliente.get(v.cliente_id) ?? []), v]);
  }
  for (const l of porCliente.values()) l.sort((a, b) => ms(b.criado_em) - ms(a.criado_em));
  const out = new Map<string, string>();
  for (const c of cards) {
    const daVenda = c.origem_chave?.startsWith("venda:") ? c.origem_chave.slice(6) : null;
    const id = daVenda ?? porCliente.get(c.cliente_id)?.find((v) => ms(v.criado_em) >= ms(c.criado_em))?.id;
    if (id) out.set(c.id, id);
  }
  return out;
}
