// src/mkt/automacoes/Paginacao.tsx
// -----------------------------------------------------------------------------
// Rodapé "1–50 de 812 · ‹ Anterior · Página 1 de 17 · Próxima ›" das listas de
// conversas do Marketing (WhatsApp e DMs do Instagram). 09/12/2026 (Bruno: "tem
// que ter página 1 e etc."). A página é contada a partir de 0; o banco devolve
// só a página pedida (.range) e o total (count).
// -----------------------------------------------------------------------------
import { Botao } from "./ui";

export const POR_PAGINA = 50;

/** Faixa [de, até] do .range() do PostgREST para a página (base 0). */
export const faixaDaPagina = (pagina: number): [number, number] => [pagina * POR_PAGINA, (pagina + 1) * POR_PAGINA - 1];

/** Tira da busca o que quebra o filtro .or() do PostgREST (vírgula, parênteses, curingas). */
export const limparBusca = (s: string) => s.replace(/[,()*%\\"]/g, " ").trim();

export function Paginacao({ pagina, total, onIr, carregando }: { pagina: number; total: number; onIr: (p: number) => void; carregando?: boolean }) {
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  if (total <= 0) return null;
  const de = pagina * POR_PAGINA + 1, ate = Math.min(total, (pagina + 1) * POR_PAGINA);
  return (
    <div className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1.5 border-t text-[11.5px]" style={{ borderColor: "var(--line)", color: "var(--ink3)" }}>
      <span>{de}–{ate} de {total}</span>
      {paginas > 1 && (
        <div className="flex items-center gap-1">
          <Botao className="!px-2 !py-0.5 !text-[11.5px]" disabled={carregando || pagina === 0} onClick={() => onIr(pagina - 1)}>‹ Anterior</Botao>
          <span className="px-1" style={{ color: "var(--ink)" }}>Página {pagina + 1} de {paginas}</span>
          <Botao className="!px-2 !py-0.5 !text-[11.5px]" disabled={carregando || pagina >= paginas - 1} onClick={() => onIr(pagina + 1)}>Próxima ›</Botao>
        </div>
      )}
    </div>
  );
}
