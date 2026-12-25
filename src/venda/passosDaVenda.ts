// src/venda/passosDaVenda.ts
// -----------------------------------------------------------------------------
// 07/12 (Bruno: "subir vendas tem que ser igual ao do comercial. O mesmo processo
// que for feito por um seja para todos"). Os 3 passos de subir a venda — iguais
// pro closer (cartão do pipeline), Operacional e Relacionamento (painel da venda):
//   1. Receber o 1º pagamento (13/12: Pix gerado no Card marca sozinho; expedição: reserva a vaga)
//   2. Enviar o contrato (pra todo mundo que vai; o cliente assina pelo celular)
//   3. Consolidar (manda pro Relacionamento e pro Financeiro)
// Regras PURAS (sem React, sem banco) — testadas em tests/venda/passosDaVenda.test.ts.
// O closer chama por passosDoFechamento (src/closer/PerfilPartes.tsx), que só
// traduz o cartão pra SituacaoDaVenda; o painel da venda (src/venda/PainelDaVenda.tsx)
// monta a mesma situação a partir de qs_vendas + contratos da venda.
// -----------------------------------------------------------------------------

export type StatusContrato = "gerando" | "enviado" | "visualizado" | "assinado" | "recusado" | "cancelado" | "erro";

export interface Passo {
  titulo: string; texto: string; estado: string; feito: boolean; tom?: "ok" | "aviso" | "neutro";
  botao?: { rotulo: string; onClick: () => void; primario?: boolean }; alerta?: string;
}

/** O que os passos precisam saber da venda — de onde quer que ela venha. */
export interface SituacaoDaVenda {
  /** qs_vendas.estado (negociacao | reservada | consolidada | cancelada); null = sem venda ainda. */
  vendaEstado: string | null;
  /** Já tem Pix de entrada lançado (qs_venda_pagamentos forma pix_entrada, valor > 0). */
  temEntrada: boolean;
  /** Consolidada por outro caminho (closer: qs_closer_negocios.consolidada_em). */
  consolidada?: boolean;
  /** Closer: pré-venda marcada (conta no Dashboard) — vale como "entrada lançada". */
  preVenda?: boolean;
  /** Status do contrato que vale pra venda (closer: o do cartão; venda: statusDosContratos). */
  statusContrato: string | null;
  /** 13/12: quanto já caiu nos Pix gerados no QS para este Card/venda (Conta Simples, reconhecido sozinho). */
  pagoNoQs?: number;
}

export interface AcoesDosPassos {
  abrirEntrada: () => void;
  abrirConsolidar: () => void;
  /** Leva até o bloco do contrato (rolar a tela). */
  irParaContrato: () => void;
}

/**
 * 04/12 (Bruno): "eles olham pro card da venda e não sabem o que fazer". A sequência é UMA:
 *   1. Receber o Pix de entrada (expedição: já reserva a vaga) → 2. Enviar o contrato → 3. Consolidar.
 * Só o passo da vez tem botão principal. Consolidar também pode vir antes (Bruno: "não tem problema").
 */
export function passosDaVenda(s: SituacaoDaVenda, a: AcoesDosPassos): Passo[] {
  const contratoOk = s.statusContrato === "assinado";
  const contratoFoi = s.statusContrato === "enviado" || s.statusContrato === "visualizado";
  const subiu = !!s.consolidada || s.vendaEstado === "consolidada";
  const entrou = subiu || s.temEntrada || s.vendaEstado === "reservada" || !!s.preVenda;
  const pagoQs = s.pagoNoQs ?? 0;
  return [
    // 13/12 (Everton): não existe "Pix de entrada" à parte — é o 1º pagamento. Gerado no Card,
    // ele se marca sozinho quando cai; só falta registrar na venda o que ele comprou (e a turma).
    {
      titulo: "Receber o 1º pagamento",
      texto: pagoQs > 0 && !entrou
        ? "O pagamento já caiu. Falta registrar na venda o que ele comprou (na expedição, a turma) — valor e data já vêm preenchidos. Na expedição, isso reserva a vaga."
        : "Gere aqui embaixo e mande pro cliente: na expedição, o Pix (quando cai, marca sozinho e reserva a vaga no Operacional); pacote, aéreo, passeio e outros, o link do Mercado Pago. Registre a venda depois que o cliente pagar.",
      estado: subiu ? "Feito" : entrou ? (s.vendaEstado === "reservada" ? "Vaga reservada" : "Pagamento registrado") : pagoQs > 0 ? "Pagamento caiu" : "Pendente",
      feito: entrou, tom: entrou ? "ok" : pagoQs > 0 ? "aviso" : undefined,
      botao: subiu ? undefined
        : entrou ? { rotulo: "Corrigir", onClick: a.abrirEntrada }
        : pagoQs > 0 ? { rotulo: "Registrar na venda", onClick: a.abrirEntrada, primario: true }
        : undefined,   // 13/12 (Everton): pagou fora do QS → vai direto no "Lançar venda"
    },
    {
      titulo: "Enviar o contrato", texto: "Um clique manda pra todo mundo que vai. O cliente assina pelo celular.",
      estado: contratoOk ? "Assinado" : s.statusContrato === "visualizado" ? "Cliente abriu" : contratoFoi ? "Enviado" : s.statusContrato === "recusado" ? "Recusado" : "Não enviado",
      feito: contratoOk || contratoFoi, tom: contratoOk ? "ok" : s.statusContrato === "recusado" ? "aviso" : contratoFoi ? "neutro" : undefined,
      botao: { rotulo: contratoOk || contratoFoi ? "Ver contrato" : "Enviar contrato", onClick: a.irParaContrato, primario: !(contratoOk || contratoFoi) },
    },
    {
      titulo: "Lançar venda", texto: "Como paga o resto (os Pix que caíram já vêm preenchidos) e conferir o que falta. Pagou algo fora do QS? Coloque aqui. Manda pro Relacionamento e pro Financeiro.",
      estado: subiu ? "Consolidada" : "Pendente", feito: subiu, tom: subiu ? "ok" : undefined,
      botao: { rotulo: subiu ? "Corrigir a venda" : "Lançar venda", onClick: a.abrirConsolidar, primario: !subiu },
    },
  ];
}

/** Um envio de contrato como a tela lê (qs_contratos). */
export interface EnvioParaStatus { status: string; criado_em: string; venda_pessoa_id?: string | null }

/**
 * O status do contrato DA VENDA (painel de Ops/Rel), com a mesma regra do banco pro cartão
 * (contrato_registrar_status + contrato_resumo_cartao, 0180/0352):
 *   • com contrato POR PESSOA (família): o resumo — alguém pendente → "enviado" (ou "visualizado"
 *     se todos os pendentes já abriram); nenhum pendente e algum recusado → "recusado"; todos
 *     assinados → "assinado"; nada vivo → "cancelado". Vale o contrato mais novo de cada pessoa
 *     (o "do cartão", sem pessoa, conta como o do comprador — `compradorVpId`);
 *   • contrato único: o mais novo que não falhou nem foi cancelado; sem nenhum vivo e algum
 *     cancelado → "cancelado"; nada → null ("Não enviado").
 * `gerando` e `erro` sozinhos não mudam nada (null), igual ao cartão.
 */
export function statusDosContratos(envios: EnvioParaStatus[], compradorVpId: string | null = null): StatusContrato | null {
  const lista = [...envios].sort((a, b) => b.criado_em.localeCompare(a.criado_em));
  const vivo = (s: string) => ["gerando", "enviado", "visualizado", "assinado", "recusado"].includes(s);
  if (lista.some((e) => e.venda_pessoa_id)) {
    // Um contrato por pessoa: o vivo mais novo; sem vivo, o mais novo de todos.
    const porPessoa = new Map<string, EnvioParaStatus>();
    for (const e of lista) {
      const p = e.venda_pessoa_id || compradorVpId || "__comprador";
      const ja = porPessoa.get(p);
      if (!ja || (!vivo(ja.status) && vivo(e.status))) porPessoa.set(p, e);
    }
    const st = [...porPessoa.values()].map((e) => e.status);
    const pend = st.filter((s) => s === "enviado" || s === "visualizado");
    const viu = st.filter((s) => s === "visualizado").length;
    const rec = st.filter((s) => s === "recusado").length;
    const ass = st.filter((s) => s === "assinado").length;
    const fech = st.filter((s) => s === "cancelado").length;
    if (pend.length + rec + ass + fech === 0) return null;
    if (pend.length) return viu === pend.length ? "visualizado" : "enviado";
    if (rec) return "recusado";
    if (ass) return "assinado";
    return "cancelado";
  }
  const atual = lista.find((e) => !["erro", "cancelado", "gerando"].includes(e.status));
  if (atual) return atual.status as StatusContrato;
  return lista.some((e) => e.status === "cancelado") ? "cancelado" : null;
}

/** Venda que já não anda (cancelada): sem passo a passo, só o resumo. */
export const vendaEncerrada = (estado: string | null | undefined) => estado === "cancelada";

/** Em que área fica registrado o "Cancelar venda" de quem sobe a venda (src/cancelamento). */
export function areaDoCancelamento(origem: "closer" | "rel" | "ops"): "closer" | "relacionamento" | "operacional" {
  return origem === "rel" ? "relacionamento" : origem === "ops" ? "operacional" : "closer";
}
