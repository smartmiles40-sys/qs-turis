// src/components/sdr/instagram/InstagramDoLead.tsx
// -----------------------------------------------------------------------------
// INSTAGRAM NA CONVERSA DO SDR (Bruno, 27/11/2026) — o MODAL da ficha do lead.
//
// As DMs ficam amarradas ao lead pelo @ (0430). Aqui a SDR lê e responde sem
// sair do QS. O miolo (mensagens + resposta + regra das 24 h) mora no
// <IgConversa/>, o mesmo usado na aba de Conversas (01/12).
// -----------------------------------------------------------------------------
import { useEffect } from "react";
import { urlDoInstagram } from "@/lib/instagram";
import IgConversa, { IgIcone, IG_GRADIENTE } from "./IgConversa";

export { conversaIgDoLead, type ConversaIg } from "./IgConversa";

export default function InstagramDoLead({ leadId, conversaId = null, instagram, nome, aberto, onFechar, onMudou }: {
  /** Conversa do lead (a mais recente)… */
  leadId: string | null;
  /** …ou uma conversa específica (contato novo, ainda sem lead). */
  conversaId?: string | null;
  /** @ cadastrado no lead (sem o @). */
  instagram: string | null;
  nome: string;
  aberto: boolean;
  onFechar: () => void;
  /** Avisa a ficha pra atualizar o selo de não lidas. */
  onMudou?: () => void;
}) {
  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberto, onFechar]);

  if (!aberto) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label={`Instagram de ${nome}`}>
      <div className="absolute inset-0" style={{ background: "rgba(0,0,0,.45)" }} onClick={onFechar} />
      <div className="relative flex h-[min(640px,92vh)] w-full max-w-[520px] flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl"
        style={{ background: "var(--card)", color: "var(--ink)", border: "1px solid var(--line)" }}>
        <header className="flex items-center gap-3 px-4 py-3" style={{ borderBottom: "1px solid var(--line)" }}>
          <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-full text-white" style={{ background: IG_GRADIENTE }}>
            <IgIcone />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold">{nome}</div>
            <div className="truncate text-[12.5px]" style={{ color: "var(--ink3)" }}>
              {instagram ? <a href={urlDoInstagram(instagram)} target="_blank" rel="noopener noreferrer" style={{ color: "#DB2777", fontWeight: 600 }}>@{instagram}</a> : "sem @ cadastrado"}
            </div>
          </div>
          <button type="button" onClick={onFechar} className="rounded-lg px-2 py-1 text-[20px] leading-none" aria-label="Fechar" style={{ color: "var(--ink3)" }}>×</button>
        </header>
        <div className="min-h-0 flex-1">
          <IgConversa leadId={leadId} conversaId={conversaId} instagram={instagram} onMudou={onMudou} />
        </div>
      </div>
    </div>
  );
}
