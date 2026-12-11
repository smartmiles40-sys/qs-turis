// src/expedicoes/lista/central/VisaoDestinos.tsx
// -----------------------------------------------------------------------------
// Visão "Por expedição" (ex-"Por destino") da Central. 11/12: 1 coluna por expedição
// (destino + temporada) em ordem de saída — Japão mar e Japão out separados.
// Origem (Bruno, 04/12: "igual do Bitrix! Uma coluna pra
// expedição Tailândia, outra pra Turquia e assim vai, mas somente por ano").
// É a visão PADRÃO da tela de Expedições.
//
//   [2026] [2027] [2028]   ☐ mostrar canceladas
//   ┌ Turquia e Grécia ┐ ┌ Islândia ┐ ┌ Tailândia ┐ …   (rola pro lado)
//   │ 28/40 · 2 turmas │ │ 9/17 · 1 │ │ …         │
//   │ [G1 · mai 20/20] │ │ [ … ]    │ │           │
//   │ + Nova turma     │ │          │ │           │
//
// Conta e ordem: lib/quadroDestinos.ts (puro, testado). Clicar na turma abre o
// cockpit; o "⋯" tem Editar/Status/Excluir (MenuLinha); a bolinha laranja são
// vendas novas que chegaram do Bitrix e o Operacional ainda não conferiu.
// -----------------------------------------------------------------------------
import { useMemo, useState, type KeyboardEvent as KE } from "react";
import { META_FASE } from "../../lib/fase.ts";
import { SEM_DESTINO, montarQuadroDestinos, mesCurto, type LeituraTurma } from "../../lib/quadroDestinos.ts";
import { MenuLinha, type AcoesDaLinha } from "./menu";
import { ddmm, type LinhaExp } from "./linhas";
import "./quadro.css";
import "./destinos.css";

export const lerTurma = (l: LinhaExp): LeituraTurma => ({
  inicio: l.e.data_embarque, destino: l.e.destino, cancelada: l.cancelada,
  vendidos: l.e.pax_confirmados, vagas: l.e.pax_planejados, rotulo: l.grupo,
});

export default function VisaoDestinos({ linhas, ano, anos, onAno, proximaId, abrir, acoes, novasPorExp, onNovaTurma }: {
  linhas: LinhaExp[];
  ano: number;
  /** Anos das pílulas (já inclui o escolhido). */
  anos: number[];
  onAno: (a: number) => void;
  proximaId: string | null;
  abrir: (id: string) => void;
  /** null = modo leitura (sem "⋯" nem botões de criar). */
  acoes: AcoesDaLinha | null;
  novasPorExp: ReadonlyMap<string, number>;
  /** Abre o formulário de nova expedição já com destino (se houver) e ano. */
  onNovaTurma?: (destino: string | null, ano: number) => void;
}) {
  const [verCanceladas, setVerCanceladas] = useState(false);
  const semPacotes = useMemo(() => linhas.filter((l) => l.e.tipo !== "pacote"), [linhas]);
  const { colunas, canceladasNoAno } = useMemo(
    () => montarQuadroDestinos(semPacotes, lerTurma, ano, { mostrarCanceladas: verCanceladas }),
    [semPacotes, ano, verCanceladas],
  );

  return (
    <div className="qd">
      <div className="qd-topo">
        <div className="qd-anos" role="tablist" aria-label="Ano das expedições">
          {anos.map((a) => (
            <button key={a} type="button" role="tab" aria-selected={a === ano} className={`qd-ano${a === ano ? " qd-ano--on" : ""}`} onClick={() => onAno(a)}>
              {a}
            </button>
          ))}
        </div>
        {(canceladasNoAno > 0 || verCanceladas) && (
          <label className="qd-canc">
            <input type="checkbox" checked={verCanceladas} onChange={(e) => setVerCanceladas(e.target.checked)} />
            Mostrar canceladas{canceladasNoAno > 0 && ` (${canceladasNoAno})`}
          </label>
        )}
      </div>

      <div className="qd-board" aria-label={`Expedições de ${ano} em ordem de saída`}>
        {colunas.length === 0 && (
          <div className="qd-vazio">
            Nenhuma expedição em {ano}{linhas.length ? " com esses filtros" : ""}.
            {onNovaTurma && <> Use “+ Novo destino” para criar a primeira.</>}
          </div>
        )}
        {colunas.map((c) => (
          <section key={c.chave} className="qd-col" aria-label={`${c.destino}${c.periodo ? ` (${c.periodo})` : ""}: ${c.nTurmas} ${c.nTurmas === 1 ? "turma" : "turmas"}`}>
            <header className="qd-col__h">
              <span className="qd-col__t" title={`${c.destino}${c.periodo ? ` · ${c.periodo}` : ""}`}>
                {c.destino}{c.periodo && <span className="qd-col__per"> · {c.periodo}</span>}
              </span>
              <span className="qd-col__res">
                <b>{c.vendidos}</b>/{c.vagas} vendidos · {c.nTurmas} {c.nTurmas === 1 ? "turma" : "turmas"}
              </span>
              <div className="cx-barra qd-col__barra" aria-hidden>
                <span style={{ width: `${c.vagas ? Math.min(100, Math.round((c.vendidos / c.vagas) * 100)) : 0}%`, background: "#B45309" }} />
              </div>
            </header>
            <ul className="qd-col__l">
              {c.turmas.map((l) => (
                <CartaoTurma key={l.e.id} l={l} proxima={l.e.id === proximaId} novas={novasPorExp.get(l.e.id) ?? 0} abrir={abrir} acoes={acoes} />
              ))}
            </ul>
            {onNovaTurma && (
              <button type="button" className="qd-col__nova" onClick={() => onNovaTurma(c.destino === SEM_DESTINO ? null : c.destino, ano)}>
                + Nova turma
              </button>
            )}
          </section>
        ))}
        {onNovaTurma && (
          <button type="button" className="qd-novo-destino" onClick={() => onNovaTurma(null, ano)}>
            <span aria-hidden>+</span> Novo destino
          </button>
        )}
      </div>
    </div>
  );
}

function CartaoTurma({ l, proxima, novas, abrir, acoes }: {
  l: LinhaExp; proxima: boolean; novas: number; abrir: (id: string) => void; acoes: AcoesDaLinha | null;
}) {
  const { e } = l;
  const rotulo = l.grupo ?? l.base;
  const mes = mesCurto(e.data_embarque);
  const pct = e.pax_planejados ? Math.min(100, Math.round((e.pax_confirmados / e.pax_planejados) * 100)) : 0;
  const fase = l.cancelada
    ? { t: "Cancelada", bg: "var(--danger-bg)", fg: "var(--danger)" }
    : { t: META_FASE[l.fase].curto, bg: META_FASE[l.fase].bg, fg: META_FASE[l.fase].fg };
  const tecla = (ev: KE) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) abrir(e.id); };
  const apagado = l.cancelada || l.fase === "concluida";
  const lotada = e.pax_planejados > 0 && e.pax_confirmados >= e.pax_planejados;

  return (
    <li className={`qd-card${apagado ? " qd-card--fim" : ""}${proxima ? " qd-card--prox" : ""}`} tabIndex={0}
      onClick={() => abrir(e.id)} onKeyDown={tecla} aria-label={`Abrir ${e.nome}`}>
      <div className="qd-card__l1">
        <span className="qd-card__rot" title={e.nome}>{rotulo}{mes && <span className="qd-card__mes"> · {mes}</span>}</span>
        {novas > 0 && (
          <span className="qd-novas" title={`${novas} ${novas === 1 ? "venda nova" : "vendas novas"} do Bitrix ainda não ${novas === 1 ? "conferida" : "conferidas"}`}>
            {novas}
          </span>
        )}
        {acoes && <span className="qd-card__menu" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}><MenuLinha l={l} acoes={acoes} /></span>}
      </div>
      {l.grupo && <div className="qd-card__base" title={l.base}>{l.base}</div>}
      <div className="qd-card__datas">
        {ddmm(e.data_embarque)} → {ddmm(e.data_retorno)}
        {proxima && <span className="qd-card__prox" title="Próxima expedição a embarcar">★ Próxima</span>}
      </div>
      <div className="qd-card__oc">
        <span><b>{e.pax_confirmados}</b>/{e.pax_planejados} vendidos{lotada && " · lotada"}</span>
        <span className="qd-fase" style={{ background: fase.bg, color: fase.fg }}>{fase.t}</span>
      </div>
      <div className="cx-barra" aria-hidden><span style={{ width: `${Math.max(2, pct)}%`, background: lotada ? "var(--ok, #15803d)" : "var(--text)" }} /></div>
    </li>
  );
}
