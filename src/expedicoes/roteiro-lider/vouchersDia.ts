// src/expedicoes/roteiro-lider/vouchersDia.ts
// Vouchers/documentos por dia do Roteiro do Líder (porte do 4013f7f do app antigo).
// `roteiro_lider_dias.arquivo_ids` (text[], 0439) guarda os ids dos "Documentos da
// Área do Líder" anexados ao dia — o portal do líder mostra em "Você pode precisar".

/** Marca/desmarca um arquivo no dia, sem duplicar e mantendo a ordem de escolha. */
export function alternarArquivoDia(ids: readonly string[], id: string, marcado: boolean): string[] {
  const sem = ids.filter((x) => x !== id);
  return marcado ? [...sem, id] : sem;
}

/** Documentos do dia que ainda existem (um doc apagado some da contagem/lista). */
export function arquivosDoDia<T extends { id: string }>(ids: readonly string[] | null | undefined, docs: readonly T[]): T[] {
  if (!ids?.length) return [];
  const porId = new Map(docs.map((d) => [d.id, d]));
  return ids.map((i) => porId.get(i)).filter((d): d is T => !!d);
}

/** Valor a gravar: lista vazia vira null (igual ao antigo). */
export function arquivoIdsParaGravar(ids: readonly string[]): string[] | null {
  return ids.length ? [...ids] : null;
}
