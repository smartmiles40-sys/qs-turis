// src/components/sdr/wa/WaPaginacao.tsx
// -----------------------------------------------------------------------------
// Rodapé de páginas da lista de Conversas (09/12/2026):
//   "1–50 de 812 · ‹ Anterior · Página 1 de 17 · Próxima ›"
// Mesma régua do Paginacao dos Acessos ao portal, apertada pra caber na coluna
// de 292–360 px da lista (por isso duas linhas: contagem em cima, botões embaixo).
// -----------------------------------------------------------------------------

import type { ReactNode } from "react";

interface Props {
  /** Página atual, começando em 0. */
  pagina: number;
  total: number;
  porPagina: number;
  carregando?: boolean;
  onIr: (p: number) => void;
}

function BotaoPagina({ disabled, onClick, title, children }: {
  disabled: boolean; onClick: () => void; title?: string; children: ReactNode;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} title={title}
            className="wa-chip px-2 py-1 rounded-lg text-[11.5px] font-semibold disabled:opacity-40 disabled:cursor-default"
            style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
      {children}
    </button>
  );
}

export default function WaPaginacao({ pagina, total, porPagina, carregando = false, onIr }: Props) {
  if (total <= 0) return null;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const de = pagina * porPagina + 1;
  const ate = Math.min(total, (pagina + 1) * porPagina);
  const total$ = total.toLocaleString("pt-BR");
  if (paginas <= 1) {
    return (
      <p className="text-center text-[11px] tabular-nums" style={{ color: "var(--ink3)" }}>
        {total$} conversa{total === 1 ? "" : "s"}
      </p>
    );
  }
  return (
    <nav aria-label="Páginas das conversas" className="space-y-1.5 text-[11.5px] tabular-nums" style={{ color: "var(--ink3)" }}>
      <p className="text-center">{de}–{ate} de {total$}</p>
      <div className="flex items-center justify-center gap-1.5">
        <BotaoPagina disabled={carregando || pagina === 0} onClick={() => onIr(0)} title="Primeira página">«</BotaoPagina>
        <BotaoPagina disabled={carregando || pagina === 0} onClick={() => onIr(pagina - 1)}>‹ Anterior</BotaoPagina>
        <span className="px-1 whitespace-nowrap" style={{ color: "var(--ink)" }}>Página {pagina + 1} de {paginas}</span>
        <BotaoPagina disabled={carregando || pagina >= paginas - 1} onClick={() => onIr(pagina + 1)}>Próxima ›</BotaoPagina>
        <BotaoPagina disabled={carregando || pagina >= paginas - 1} onClick={() => onIr(paginas - 1)} title="Última página">»</BotaoPagina>
      </div>
    </nav>
  );
}
