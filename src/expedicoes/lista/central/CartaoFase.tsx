// src/expedicoes/lista/central/CartaoFase.tsx
// -----------------------------------------------------------------------------
// CARTÃO DA EXPEDIÇÃO no quadro por fase (Bruno, 03/12: "pode deixar igual o
// operacional deixou mesmo"). É o cartão da tela de Expedições do sistema antigo
// (o mesmo de lista/ExpedicoesLista.tsx › CardExpedicao): faixa escura com status,
// contagem e nome/destino; anel de pax vendidos (x/vagas) e anel de aptos; datas e
// código no rodapé. Novo só a linha "o que falta": selo pronto-pro-app (✓ ½ ✗) e
// alertas vermelhos (vagas acima do limite, tarefas atrasadas, laudos pendentes).
//
// Clique abre o cockpit; o lápis abre a edição rápida (EditarExpedicao).
// -----------------------------------------------------------------------------
import type { KeyboardEvent as KE } from "react";
import { Anel, PilulaStatus } from "../../ui";
import { COR_NIVEL_APP, ROTULO_NIVEL_APP, type ProntidaoApp } from "../../lib/prontidaoApp";
import { alertasDoCartao, contagemDaFase } from "../../lib/quadroFases.ts";
import { ddmm, ddmmaaaa, type LinhaExp } from "./linhas";

const SIMBOLO_APP = { pronta: "✓", quase: "½", falta: "✗" } as const;

export default function CartaoFase({ l, proxima, app, saudePendente, abrir, onEditar }: {
  l: LinhaExp;
  proxima: boolean;
  app?: ProntidaoApp;
  saudePendente?: number;
  abrir: (id: string) => void;
  /** Sem = modo leitura (sem lápis). */
  onEditar?: (l: LinhaExp) => void;
}) {
  const { e, inf } = l;
  const contagem = l.cancelada ? "cancelada" : contagemDaFase(inf, !!e.data_embarque);
  const alertas = alertasDoCartao({
    fase: l.fase, cancelada: l.cancelada, confirmados: e.pax_confirmados, vagas: e.pax_planejados,
    checklistAtrasadas: e.checklist_atrasadas, saudePendente,
  });
  const mostraApp = !!app && !l.cancelada && l.fase !== "concluida";
  const tecla = (ev: KE) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) abrir(e.id); };
  const apagado = l.cancelada || l.fase === "concluida";
  const urgente = l.fase === "embarque" || l.fase === "em_viagem";

  return (
    <li className={`qf-card${proxima ? " qf-card--prox" : ""}${apagado ? " qf-card--fim" : ""}`} tabIndex={0}
      onClick={() => abrir(e.id)} onKeyDown={tecla} aria-label={`Abrir ${e.nome}`}>
      <div className="qf-card__top">
        <div className="qf-card__l1">
          <PilulaStatus status={e.status} />
          <span className={`qf-card__cont${urgente ? " qf-card__cont--forte" : ""}`}>{contagem}</span>
          {proxima && <span className="qf-card__prox" title="Próxima expedição a embarcar">★ Próxima</span>}
          {onEditar && (
            <button type="button" className="qf-card__lapis" aria-label={`Editar ${e.nome}`} title="Edição rápida"
              onClick={(ev) => { ev.stopPropagation(); onEditar(l); }} onKeyDown={(ev) => ev.stopPropagation()}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
            </button>
          )}
        </div>
        <h3 className="qf-card__nome">{e.nome}</h3>
        {e.destino && <p className="qf-card__dest">{e.destino}</p>}
        {l.fase === "em_viagem" && !l.cancelada && (
          <div className="qf-card__prog" aria-hidden><span style={{ width: `${Math.round(inf.progresso * 100)}%` }} /></div>
        )}
      </div>
      <div className="qf-card__aneis">
        <span className="qf-card__anel" title="Pax vendidos (confirmados, sem líderes) / vagas">
          <Anel fracao={l.ocupacao} tamanho={38} cor="#B45309" vazio={!e.pax_planejados} />
          <span><b>{e.pax_confirmados}</b>/{e.pax_planejados} pax</span>
        </span>
        <span className="qf-card__anel" title="Passageiros aptos a embarcar / avaliados">
          <Anel fracao={l.aptos ?? 0} tamanho={38} vazio={!e.prontidao_total} />
          <span><b>{e.prontidao_aptos}</b>/{e.prontidao_total} aptos</span>
        </span>
      </div>
      {(mostraApp || alertas.length > 0) && (
        <div className="qf-card__falta">
          {mostraApp && app && (
            <span className="qf-selo" style={{ background: COR_NIVEL_APP[app.nivel].bg, color: COR_NIVEL_APP[app.nivel].fg }}
              title={`Pronta pro app: ${app.pct}% (${ROTULO_NIVEL_APP[app.nivel]})${app.abre_vazio ? ` · o app abriria sem ${app.vazios.join(", ")}` : ""}`}>
              App {SIMBOLO_APP[app.nivel]}{app.nivel !== "pronta" && ` ${app.pct}%`}
            </span>
          )}
          {alertas.map((a) => <span key={a.texto} className={`qf-alerta qf-alerta--${a.tom}`}>{a.texto}</span>)}
        </div>
      )}
      <div className="qf-card__rod">
        <span>{ddmm(e.data_embarque)} → {ddmmaaaa(e.data_retorno)}</span>
        <span className="qf-card__cod">{e.codigo}</span>
      </div>
    </li>
  );
}
