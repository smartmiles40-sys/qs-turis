// src/components/sdr/agenda/CampoIndicacao.tsx
// -----------------------------------------------------------------------------
// INDICAÇÃO NO AGENDAMENTO (Bruno, 04/12/2026; migration 0493).
//
// Cliente que já comprou indica alguém: a reunião do indicado vai pro
// especialista que vendeu (ou atendeu) quem indicou — não pro rodízio. O SDR
// marca "É indicação", busca quem indicou e o sistema acha o especialista.
// O nome do especialista não aparece (o SDR não escolhe nem vê, 02/12): a tela
// só diz se achou ou se vai pro rodízio.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export interface Indicacao {
  /** Lead de quem indicou (null = só o nome, não achado no QS). */
  leadId: string | null;
  nome: string;
  /** Especialista de quem indicou. null = vai pro rodízio. */
  closerId: string | null;
  closerNome: string | null;
}

interface Achado {
  lead_id: string;
  nome: string | null;
  telefone_fim: string | null;
  closer_id: string | null;
  closer_nome: string | null;
  vendeu: boolean;
}

interface Props {
  value: Indicacao | null;
  onChange: (v: Indicacao | null) => void;
  /** Lead que está sendo agendado — não pode indicar a si mesmo. */
  leadAtualId?: string | null;
}

export default function CampoIndicacao({ value, onChange, leadAtualId }: Props) {
  const [ligado, setLigado] = useState(!!value);
  const [busca, setBusca] = useState("");
  const [achados, setAchados] = useState<Achado[]>([]);
  const [buscando, setBuscando] = useState(false);

  useEffect(() => {
    if (!ligado || value) return;
    const q = busca.trim();
    if (q.length < 3) { setAchados([]); return; }
    let vivo = true;
    setBuscando(true);
    const t = setTimeout(async () => {
      const { data } = await supabase.rpc("qs_buscar_indicador", { p_q: q });
      if (!vivo) return;
      setAchados(((data ?? []) as Achado[]).filter((a) => a.lead_id !== leadAtualId));
      setBuscando(false);
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [busca, ligado, value, leadAtualId]);

  function alternar(v: boolean) {
    setLigado(v);
    if (!v) { onChange(null); setBusca(""); setAchados([]); }
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
        <input type="checkbox" checked={ligado} onChange={(e) => alternar(e.target.checked)} />
        É indicação de um cliente
      </label>

      {ligado && !value && (
        <div className="mt-2">
          <input
            type="text"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Quem indicou? Nome ou telefone"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
          />
          {buscando && <p className="mt-1 text-xs text-gray-400">Buscando…</p>}
          {!!achados.length && (
            <ul className="mt-2 divide-y divide-gray-100 rounded-md border border-gray-100">
              {achados.map((a) => (
                <li key={a.lead_id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50"
                    onClick={() => onChange({ leadId: a.lead_id, nome: a.nome ?? "Cliente", closerId: a.closer_id, closerNome: a.closer_nome })}
                  >
                    <span className="truncate">
                      {a.nome ?? "Sem nome"}
                      {a.telefone_fim && <span className="ml-1 text-xs text-gray-400">· final {a.telefone_fim}</span>}
                    </span>
                    <span className={`shrink-0 text-xs ${a.closer_id ? "text-green-700" : "text-gray-400"}`}>
                      {a.vendeu ? "comprou" : a.closer_id ? "já atendido" : "sem especialista"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {busca.trim().length >= 3 && !buscando && (
            <button
              type="button"
              className="mt-2 text-xs text-blue-700 underline"
              onClick={() => onChange({ leadId: null, nome: busca.trim(), closerId: null, closerNome: null })}
            >
              Não achei — usar só o nome "{busca.trim()}" (vai pro rodízio)
            </button>
          )}
        </div>
      )}

      {ligado && value && (
        <div className="mt-2 flex items-start justify-between gap-2 text-sm">
          <div>
            <p className="text-gray-800">Indicado por <strong>{value.nome}</strong></p>
            <p className={`text-xs ${value.closerId ? "text-green-700" : "text-amber-700"}`}>
              {value.closerId
                ? "A reunião vai pro especialista que atendeu quem indicou — a agenda abaixo é a dele."
                : "Não achamos o especialista de quem indicou: a reunião vai pro rodízio normal."}
            </p>
          </div>
          <button type="button" className="text-xs text-gray-500 underline" onClick={() => onChange(null)}>
            Trocar
          </button>
        </div>
      )}
    </div>
  );
}

/** Grava no lead quem indicou (best-effort: não pode impedir o agendamento). */
export async function salvarIndicacaoNoLead(leadId: string, ind: Indicacao | null): Promise<void> {
  if (!ind) return;
  const { error } = await supabase
    .from("qs_leads")
    .update({ indicado_por_lead_id: ind.leadId, indicado_por_nome: ind.nome })
    .eq("id", leadId);
  if (error) console.warn("[indicacao] não gravou quem indicou:", error.message);
}
