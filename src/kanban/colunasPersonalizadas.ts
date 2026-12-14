// src/kanban/colunasPersonalizadas.ts
// -----------------------------------------------------------------------------
// 14/12/2026 (Everton: "os 3 pontinhos de editar, igual o Kanban"): nome e cor
// das colunas de quadros com etapas FIXAS (Pipeline do closer, Pipeline de vendas
// do Rel). A etapa continua a mesma no banco; aqui só muda como aparece.
// Fica em qs_settings (leitura: todo logado; gravação: gestão — qs_is_manager).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export type ColunasPers = Record<string, { nome?: string; cor?: string }>;

export function useColunasPers(chave: string) {
  const [pers, setPers] = useState<ColunasPers>({});
  useEffect(() => {
    let vivo = true;
    void supabase.from("qs_settings").select("value").eq("key", chave).maybeSingle()
      .then(({ data }) => { if (vivo && data?.value && typeof data.value === "object") setPers(data.value as ColunasPers); });
    return () => { vivo = false; };
  }, [chave]);
  const salvar = useCallback(async (id: string, m: { nome?: string; cor?: string }) => {
    const { data } = await supabase.from("qs_settings").select("value").eq("key", chave).maybeSingle();
    const atual = (data?.value && typeof data.value === "object" ? data.value : {}) as ColunasPers;
    const novo: ColunasPers = { ...atual, [id]: { ...(atual[id] ?? {}), ...m } };
    const { error } = await supabase.from("qs_settings").upsert([{ key: chave, value: novo }], { onConflict: "key" });
    if (error) throw new Error(/row-level|permission|42501/i.test(error.message) ? "Só a gestão muda as colunas." : error.message);
    setPers(novo);
  }, [chave]);
  return { pers, salvar };
}
