// src/expedicoes/drive/nomeExibicao.ts
// Vouchers do passageiro: o NOME que ele vê no portal (ExpedAmigo) fica em
// `arquivos.descricao` (vazio → nome do arquivo). Só a pasta "Vouchers" tem esse
// nome editável: nas outras pastas a `descricao` é marcador funcional (prontidão
// "<tipo> — prontidão", documento do líder, fotos do portal) e não pode ser trocada.
// (Porte do 51c110e do app antigo.)

export const CATEGORIA_NOME_EXIBICAO = "Vouchers";

/**
 * Só voucher DO PASSAGEIRO: na pasta Vouchers da expedição (sem passageiro) a
 * descricao "Voucher"/"Voucher hospedagem" é marcador que o portal lê — não mexe.
 */
export function temNomeExibicao(a: { categoria: string; passageiro_id?: string | null }): boolean {
  return a.categoria === CATEGORIA_NOME_EXIBICAO && !!a.passageiro_id;
}

/** Como o voucher aparece no portal: a descrição (se houver) ou o nome do arquivo. */
export function nomeExibicao(a: { nome: string; descricao: string | null }): string {
  return (a.descricao ?? "").trim() || a.nome;
}

/** Normaliza o que foi digitado: corta em 200, vazio → null (volta a usar o nome do arquivo). */
export function normalizarNomeExibicao(v: string | null | undefined): string | null {
  const t = (v ?? "").trim().slice(0, 200);
  return t || null;
}
