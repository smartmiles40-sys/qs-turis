/** Regra PURA da vacina universal da pessoa (ver vacina-sync.ts e a migração 0456). Sem imports: testável no node. */
const STATUS_VERIFICAVEIS = new Set(["Aprovado", "Reprovado", "Dispensado"]);

export type ReqVacina = { id: string; arquivo_id: string | null; status: string; validade: string | null };
export type PatchVacina = { arquivo_id?: string | null; status?: string; validade?: string | null };

/** Campos de um patch de requisito que espelham na pessoa inteira (arquivo/status/validade). */
export function camposVacinaAEspelhar(patch: Record<string, unknown>): ("arquivo_id" | "status" | "validade")[] {
  return (["arquivo_id", "status", "validade"] as const).filter((c) => c in patch && !(c === "status" && patch.status === "Dispensado"));
}

/**
 * PURO: o que atualizar em cada slot "Vacina" da pessoa pra aplicar `patch`.
 * "Dispensado" nunca é propagado nem sobrescrito; na herança só slot sem arquivo.
 */
export function planoPropagacaoVacina(
  reqs: ReqVacina[],
  patch: PatchVacina,
  opts: { sobrescrever: boolean; exceto?: string | null; agora?: string },
): { id: string; upd: Record<string, unknown> }[] {
  const propagaStatus = "status" in patch && !!patch.status && patch.status !== "Dispensado";
  const out: { id: string; upd: Record<string, unknown> }[] = [];
  for (const r of reqs) {
    if (r.id === opts.exceto) continue;
    if (r.status === "Dispensado") continue; // respeita "não exige aqui"
    if (!opts.sobrescrever && r.arquivo_id) continue; // herança: só slot vazio
    const upd: Record<string, unknown> = {};
    if ("arquivo_id" in patch) upd.arquivo_id = patch.arquivo_id ?? null;
    if ("validade" in patch) upd.validade = patch.validade ?? null;
    if (propagaStatus) {
      upd.status = patch.status;
      if (STATUS_VERIFICAVEIS.has(patch.status as string)) upd.verificado_em = opts.agora ?? new Date().toISOString();
    }
    if (Object.keys(upd).length) out.push({ id: r.id, upd });
  }
  return out;
}

/** PURO: estado canônico da vacina da pessoa (herança): validade mais recente + Aprovado se algum já foi. */
export function estadoCanonicoVacina(reqs: ReqVacina[]): { validade: string | null; status: "Aprovado" | "Enviado" } {
  const validade = reqs.filter((r) => r.status !== "Dispensado").map((r) => r.validade).filter((v): v is string => !!v).sort().at(-1) ?? null;
  return { validade, status: reqs.some((r) => r.status === "Aprovado") ? "Aprovado" : "Enviado" };
}
