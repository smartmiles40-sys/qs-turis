// src/expedicoes/lista/central/VisaoFases.tsx
// -----------------------------------------------------------------------------
// Visão "Fases" da Central (Bruno, 03/12 — a PRIMEIRA tela do Operacional):
// colunas Vendendo | Preparação | Embarque ≤30d | Em viagem | Pós-viagem, cada
// expedição um cartão (CartaoFase, o mesmo visual do sistema antigo). A conta das
// colunas é lib/quadroFases.ts (pura, testada); a fase é a de lib/fase.ts.
// No celular as colunas viram seções empilhadas (quadro.css).
// -----------------------------------------------------------------------------
import { useState, type ReactNode } from "react";
import { META_FASE } from "../../lib/fase.ts";
import { TITULO_COLUNA, distribuirPorFase, type TituloColuna } from "../../lib/quadroFases.ts";
import type { Fase } from "../../lib/fase.ts";
import type { ProntidaoApp } from "../../lib/prontidaoApp";
import CartaoFase from "./CartaoFase";
import type { LinhaExp } from "./linhas";
import "./quadro.css";

export default function VisaoFases({ linhas, hoje, proximaId, abrir, onEditar, prontoApp, saudePorExp }: {
  linhas: LinhaExp[];
  hoje: string;
  proximaId: string | null;
  abrir: (id: string) => void;
  onEditar?: (l: LinhaExp) => void;
  prontoApp?: ReadonlyMap<string, ProntidaoApp>;
  saudePorExp?: ReadonlyMap<string, number>;
}) {
  const [verTodasPos, setVerTodasPos] = useState(false);
  const quadro = distribuirPorFase(linhas, (l) => ({ inicio: l.e.data_embarque, fim: l.e.data_retorno, cancelada: l.cancelada, nome: l.e.nome }), hoje, { verTodasPos });
  const cartao = (l: LinhaExp) => (
    <CartaoFase key={l.e.id} l={l} proxima={l.e.id === proximaId} app={prontoApp?.get(l.e.id)}
      saudePendente={saudePorExp?.get(l.e.id)} abrir={abrir} onEditar={onEditar} />
  );
  if (!linhas.length) return <div className="cx-sec cx-vazio">Nenhuma expedição com essa busca.</div>;
  return (
    <>
      <QuadroColunas colunas={quadro.colunas} render={cartao} verTodasPos={verTodasPos} onVerTodasPos={setVerTodasPos} />
      {quadro.canceladas.length > 0 && (
        <details className="qf-canc">
          <summary>Canceladas <span className="cx-sec__n">{quadro.canceladas.length}</span></summary>
          <ul className="qf-canc__l">{quadro.canceladas.map(cartao)}</ul>
        </details>
      )}
    </>
  );
}

/** As 5 colunas — também usadas pelos Pacotes (com títulos próprios). */
export function QuadroColunas<T>({ colunas, render, verTodasPos, onVerTodasPos, titulos }: {
  colunas: { fase: Fase; itens: T[]; total: number; escondidos: number }[];
  render: (t: T) => ReactNode;
  verTodasPos: boolean;
  onVerTodasPos: (v: boolean) => void;
  titulos?: Partial<Record<Fase, TituloColuna>>;
}) {
  return (
    <div className="qf-board" aria-label="Quadro por fase">
      {colunas.map((c) => {
        const t = titulos?.[c.fase] ?? TITULO_COLUNA[c.fase];
        const pos = c.fase === "concluida";
        return (
          <section key={c.fase} className={`qf-col${pos ? " qf-col--pos" : ""}`} aria-label={`${t.titulo}: ${c.total}`}>
            <header className="qf-col__h">
              <span className="cx-dot cx-dot--lg" style={{ background: META_FASE[c.fase].cor }} aria-hidden />
              <span className="qf-col__t">{t.titulo}</span>
              <span className="qf-col__n">{c.total}</span>
              <span className="qf-col__dica">{pos && verTodasPos ? "todas" : t.dica}</span>
            </header>
            {c.itens.length ? <ul className="qf-col__l">{c.itens.map(render)}</ul> : <p className="qf-col__vazia">{c.total ? "" : "Nenhuma"}</p>}
            {pos && (c.escondidos > 0 || verTodasPos) && (
              <button type="button" className="qf-col__mais" onClick={() => onVerTodasPos(!verTodasPos)}>
                {verTodasPos ? "Só as recentes" : `Ver todas (${c.total})`}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
