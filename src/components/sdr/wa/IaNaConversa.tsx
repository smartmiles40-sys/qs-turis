// src/components/sdr/wa/IaNaConversa.tsx
// -----------------------------------------------------------------------------
// "Temos que ter um botão para o SDR continuar o atendimento no lugar da IA"
// (Bruno, 30/11/2026).
//
// Uma linha (ia_atend_conversas) por lead que a IA de atendimento está tocando:
//   estado 'ia'      → faixa amarela "A IA está respondendo" + [Assumir atendimento]
//   estado 'humano'  → linha discreta "Você assumiu" + [Devolver pra IA]
// Lead sem linha = a IA nunca entrou nessa conversa → não desenha nada (hoje,
// com a IA só no simulador, é o caso de todos).
//
// Mandar mensagem pelo QS com a IA ativa também assume sozinho
// (`useIaNaConversa().assumirSeAtiva`): o SDR que já começou a escrever é
// quem está atendendo, e a IA não pode atravessar a conversa dele.
// A Fase 5 (IA no número) só responde quando estado = 'ia'.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { useQsAuth } from "@/contexts/QsAuthContext";

interface Linha { lead_id: string; estado: "ia" | "humano"; assumida_por: string | null; assumida_em: string | null }

export function useIaNaConversa(leadId: string | null | undefined) {
  const { currentUser } = useQsAuth();
  const [linha, setLinha] = useState<Linha | null>(null);

  const carregar = useCallback(async () => {
    if (!leadId) { setLinha(null); return; }
    const { data } = await supabase.from("ia_atend_conversas").select("lead_id, estado, assumida_por, assumida_em").eq("lead_id", leadId).maybeSingle();
    setLinha((data as Linha) ?? null);
  }, [leadId]);
  useEffect(() => { void carregar(); }, [carregar]);

  const mudar = useCallback(async (estado: "ia" | "humano", motivo: string) => {
    if (!leadId) return false;
    const agora = new Date().toISOString();
    const corpo = estado === "humano"
      ? { estado, assumida_por: currentUser?.id ?? null, assumida_em: agora, motivo, atualizada_em: agora }
      : { estado, devolvida_por: currentUser?.id ?? null, devolvida_em: agora, motivo, atualizada_em: agora };
    const { data, error } = await supabase.from("ia_atend_conversas").update(corpo).eq("lead_id", leadId).select("lead_id, estado, assumida_por, assumida_em").maybeSingle();
    if (error) { notifyError(`Não deu pra mudar quem atende: ${error.message}`); return false; }
    setLinha((data as Linha) ?? null);
    return true;
  }, [leadId, currentUser?.id]);

  /** Chamado antes de enviar pelo QS: se a IA estava respondendo, o SDR assume. */
  const assumirSeAtiva = useCallback(async () => {
    if (linha?.estado !== "ia") return;
    if (await mudar("humano", "respondeu pelo QS")) notifySuccess("Você assumiu esta conversa — a IA parou de responder este cliente.");
  }, [linha?.estado, mudar]);

  return { linha, mudar, assumirSeAtiva };
}

export default function IaNaConversa({ ia }: { ia: ReturnType<typeof useIaNaConversa> }) {
  const { linha, mudar } = ia;
  const { currentUser } = useQsAuth();
  if (!linha) return null;

  if (linha.estado === "ia") {
    return (
      <div className="shrink-0 flex items-center gap-2 border-t px-3 py-2" style={{ borderColor: "var(--line)", background: "var(--warn-bg, #FEF3C7)" }}>
        <span className="flex-1 text-[12.5px]" style={{ color: "var(--warn-ink, #92400E)" }}>
          <b>A IA está respondendo este cliente</b> no seu número, do seu jeito. Quer continuar você?
        </span>
        <button type="button" onClick={() => void mudar("humano", "botão Assumir")}
          className="shrink-0 rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ background: "var(--ink, #111)", color: "var(--bg, #fff)" }}>
          Assumir atendimento
        </button>
      </div>
    );
  }
  const fuiEu = linha.assumida_por && linha.assumida_por === currentUser?.id;
  return (
    <div className="shrink-0 flex items-center gap-2 border-t px-3 py-1.5" style={{ borderColor: "var(--line)" }}>
      <span className="flex-1 text-[11.5px]" style={{ color: "var(--ink3)" }}>
        {fuiEu ? "Você assumiu esta conversa" : "Um SDR assumiu esta conversa"} — a IA está pausada aqui.
      </span>
      <button type="button" onClick={() => void mudar("ia", "devolveu pra IA")} className="shrink-0 text-[11.5px] font-semibold underline" style={{ color: "var(--ink2)" }}>
        Devolver pra IA
      </button>
    </div>
  );
}
