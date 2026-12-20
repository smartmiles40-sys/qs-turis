// src/fin-stfv/contratoConferencia.ts
// -----------------------------------------------------------------------------
// 19/12 (Everton): na Conferência de vendas, coluna "Pendente de assinatura de
// contrato". O contrato é POR PESSOA (0352): cada pessoa ativa da venda precisa
// do dela assinado; menor de idade é assinado pelo responsável, mas o contrato
// continua sendo da pessoa. O contrato antigo "do cartão" (sem venda_pessoa_id)
// vale como o do comprador — a mesma regra de _contratos_por_pessoa no banco.
// -----------------------------------------------------------------------------

export interface PessoaVenda { id: string; venda_id: string; cliente_id: string; comprador: boolean; removida_em: string | null }
export interface ContratoQs { venda_id: string | null; negocio_id: string | null; venda_pessoa_id: string | null; status: string; criado_em: string }

export type StatusContrato = "assinado" | "visualizado" | "enviado" | "recusado" | "sem_contrato";
export interface ContratoPessoa { pessoaId: string; clienteId: string; comprador: boolean; status: StatusContrato; nome?: string }
export interface SituacaoContrato { pessoas: ContratoPessoa[]; total: number; assinados: number; pendente: boolean }

const PESO: Record<string, number> = { assinado: 4, visualizado: 3, enviado: 2, recusado: 1 };

/** O contrato que vale de cada pessoa ativa e se ainda falta alguém assinar. */
export function situacaoDoContrato(
  venda: { id: string; negocio_id: string | null; cliente_id: string | null },
  pessoas: PessoaVenda[],
  contratos: ContratoQs[],
): SituacaoContrato {
  let ativas = pessoas.filter((p) => p.venda_id === venda.id && !p.removida_em);
  // Venda sem a lista de quem vai: o próprio cliente é o único que assina.
  if (!ativas.length && venda.cliente_id) ativas = [{ id: "", venda_id: venda.id, cliente_id: venda.cliente_id, comprador: true, removida_em: null }];
  const daVenda = contratos.filter((c) => (c.venda_id && c.venda_id === venda.id) || (c.negocio_id && c.negocio_id === venda.negocio_id));
  const melhor = (lista: ContratoQs[]): StatusContrato => {
    let s: StatusContrato = "sem_contrato";
    for (const c of lista) if ((PESO[c.status] ?? 0) > (PESO[s] ?? 0)) s = c.status as StatusContrato;
    return s;
  };
  const doCartao = daVenda.filter((c) => !c.venda_pessoa_id);
  const out = ativas.map((p) => {
    const meus = daVenda.filter((c) => p.id && c.venda_pessoa_id === p.id);
    const status = melhor(p.comprador || ativas.length === 1 ? [...meus, ...doCartao] : meus);
    return { pessoaId: p.id, clienteId: p.cliente_id, comprador: p.comprador, status };
  });
  const assinados = out.filter((x) => x.status === "assinado").length;
  return { pessoas: out, total: out.length, assinados, pendente: out.length > 0 && assinados < out.length };
}

export const ROTULO_CONTRATO: Record<StatusContrato, string> = {
  assinado: "Assinado", visualizado: "Visto, sem assinar", enviado: "Enviado, aguardando", recusado: "Recusado", sem_contrato: "Sem contrato enviado",
};
