// src/lib/visaoFixada.tsx
// -----------------------------------------------------------------------------
// VISÃO FIXADA (04/12/2026, Bruno: "temos que ter como fixar o modo preferido de
// visualização, se é kanban, fases ou lista").
//
// Cada tela com seletor de visão (Expedições: Fases/Por ano/Tabela; Pacotes:
// Fases/Lista; Solicitações: Quadro/Lista/Prazos) ganha um botão "Fixar esta
// visão". A escolha fica guardada neste navegador e vale sempre que a tela abre
// sem ?visao= no endereço. Link com a visão no endereço continua mandando.
//
// O "padrão" de cada tela passa a ser: fixada ?? padrão do sistema. As telas só
// escrevem a visão no endereço quando ela é diferente desse padrão.
// -----------------------------------------------------------------------------
import { useState } from "react";

const PREFIXO = "qs_visao_fixa:";

export function lerVisaoFixada<T extends string>(tela: string, validas: readonly T[]): T | null {
  try {
    const v = localStorage.getItem(PREFIXO + tela);
    return v && (validas as readonly string[]).includes(v) ? (v as T) : null;
  } catch { return null; }
}

function gravar(tela: string, v: string | null) {
  try { if (v) localStorage.setItem(PREFIXO + tela, v); else localStorage.removeItem(PREFIXO + tela); } catch { /* sem storage */ }
}

/** [visão fixada (ou null), fixar(v | null)] */
export function useVisaoFixada<T extends string>(tela: string, validas: readonly T[]) {
  const [fixada, setFixada] = useState<T | null>(() => lerVisaoFixada(tela, validas));
  const fixar = (v: T | null) => { gravar(tela, v); setFixada(v); };
  return [fixada, fixar] as const;
}

/** Botão ao lado do seletor: fixa a visão atual ou mostra que ela é a fixada. */
export function BotaoFixarVisao<T extends string>({ atual, fixada, onFixar, nome }: {
  atual: T; fixada: T | null; onFixar: (v: T | null) => void; nome?: string;
}) {
  const eh = fixada === atual;
  const rotulo = nome ?? atual;
  return (
    <button type="button" onClick={() => onFixar(eh ? null : atual)} aria-pressed={eh}
      title={eh ? `"${rotulo}" abre sempre nesta tela. Clique para desafixar.` : `Abrir esta tela sempre em "${rotulo}"`}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, minHeight: 34, padding: "0 12px", borderRadius: 10, cursor: "pointer",
        font: "600 13px var(--font-sans, inherit)", whiteSpace: "nowrap",
        border: `1px solid ${eh ? "var(--rel, var(--accent))" : "var(--border-strong, var(--line))"}`,
        background: eh ? "var(--rel-soft, var(--surface-2))" : "var(--surface, var(--card))",
        color: eh ? "var(--rel-ink, var(--text))" : "var(--muted, var(--ink2))",
      }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill={eh ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
      </svg>
      {eh ? "Visão fixada" : "Fixar esta visão"}
    </button>
  );
}
