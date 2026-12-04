// src/lib/semAcento.ts
// -----------------------------------------------------------------------------
// 03/12 (Bruno): busca SEM ACENTO — "Jose" acha "José", "Fatima" acha "Fátima".
// O banco guarda o nome já limpo em colunas geradas (migration 0465):
//   rel_clientes.nome_busca  ·  qs_leads.full_name_busca   (= qs_sem_acento(nome))
// Aqui o termo digitado passa pelo MESMO tratamento (minúsculas, sem acento) e a
// busca compara com essas colunas.
// -----------------------------------------------------------------------------

/** "José FÁTIMA" → "jose fatima". */
export function semAcento(t: string): string {
  return String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}
