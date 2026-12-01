// src/expedicoes/prontoApp/PainelProntoApp.tsx
// -----------------------------------------------------------------------------
// Menu Expedições › "Pronto pro app" (01/12). Todas as expedições e pacotes
// futuros ou em andamento, embarque mais próximo primeiro (empate: pior %). Cada
// linha: selo, as 9 etapas em quadradinhos, o que o app não teria hoje e as 3
// primeiras pendências — clicar numa pendência abre o cockpit já na aba certa
// (#ops/expedicoes/<id>?aba=portal&secao=app-voos).
// -----------------------------------------------------------------------------
import { useMemo, useState } from "react";
import { Btn, SearchInput } from "@/components/ui";
import { Carregando } from "../ui";
import { formatDate } from "../lib/utils";
import { COR_NIVEL_APP, LIMITE_PRONTA, LIMITE_QUASE, nivelApp, type AlvoApp, type NivelApp, type ProntidaoApp } from "../lib/prontidaoApp";
import { SeloApp, useProntidaoAppLista } from "./SeloApp";
import "../lista/central/central.css";
import "./prontoApp.css";

type Filtro = "" | NivelApp | "vazio";

/** Abre o cockpit da viagem na aba/seção do alvo (mantém a área atual do hash: ops ou rel). */
export function abrirNoCockpit(p: Pick<ProntidaoApp, "expedicao_id" | "tipo">, alvo?: AlvoApp | null) {
  const area = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0] || "ops";
  const tela = p.tipo === "pacote" ? "pacotes" : "expedicoes";
  const q = new URLSearchParams();
  if (alvo && alvo.aba !== "geral") q.set("aba", alvo.aba);
  if (alvo?.secao) q.set("secao", alvo.secao);
  const s = q.toString();
  window.location.hash = `#${area}/${tela}/${encodeURIComponent(p.expedicao_id)}${s ? `?${s}` : ""}`;
}

export default function PainelProntoApp() {
  const { lista, erro, recarregar } = useProntidaoAppLista();
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Filtro>("");

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista ?? []).filter((p) => {
      if (q && !`${p.codigo} ${p.nome}`.toLowerCase().includes(q)) return false;
      if (filtro === "vazio") return p.abre_vazio;
      if (filtro) return p.nivel === filtro;
      return true;
    });
  }, [lista, busca, filtro]);

  const conta = (f: (p: ProntidaoApp) => boolean) => (lista ?? []).filter(f).length;
  const local = (lista ?? []).some((p) => p.fonte === "local");

  return (
    <div className="cx-page">
      <header className="cx-head">
        <div>
          <h1>Pronto pro app</h1>
          <p>O que falta em cada viagem futura pro app do viajante abrir completo · embarque mais próximo e pior % primeiro
            {local ? " · calculado na tela (função 0441 ainda não está no banco)" : ""}</p>
        </div>
        <div className="cx-acts"><Btn onClick={recarregar}>Atualizar</Btn></div>
      </header>

      {erro && <p style={{ color: "var(--danger)", fontSize: 13, margin: 0 }}>{erro}</p>}
      {!lista ? <Carregando texto="Conferindo as viagens…" /> : (
        <>
          <div className="pa-resumo" role="group" aria-label="Filtrar por situação">
            <Filtrinho on={filtro === ""} onClick={() => setFiltro("")} txt={`Todas · ${lista.length}`} />
            <Filtrinho on={filtro === "falta"} onClick={() => setFiltro("falta")} txt={`Falta (< ${LIMITE_QUASE}%) · ${conta((p) => p.nivel === "falta")}`} nivel="falta" />
            <Filtrinho on={filtro === "quase"} onClick={() => setFiltro("quase")} txt={`Quase · ${conta((p) => p.nivel === "quase")}`} nivel="quase" />
            <Filtrinho on={filtro === "pronta"} onClick={() => setFiltro("pronta")} txt={`Pronta (≥ ${LIMITE_PRONTA}%) · ${conta((p) => p.nivel === "pronta")}`} nivel="pronta" />
            <Filtrinho on={filtro === "vazio"} onClick={() => setFiltro("vazio")} txt={`App abriria vazio · ${conta((p) => p.abre_vazio)}`} nivel="falta" />
            <SearchInput placeholder="Buscar viagem ou código" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar viagem" />
          </div>

          {visiveis.length === 0 ? <div className="cx-tab cx-vazio">Nenhuma viagem com esse filtro.</div> : (
            <div className="cx-tab">
              <table>
                <thead>
                  <tr>
                    <th><span style={{ display: "inline-block", padding: "14px 10px 14px 18px" }}>Embarque</span></th>
                    <th><span style={{ display: "inline-block", padding: "14px 10px" }}>Viagem</span></th>
                    <th><span style={{ display: "inline-block", padding: "14px 10px" }}>Pronta</span></th>
                    <th><span style={{ display: "inline-block", padding: "14px 10px" }} title="Montagem · Vendas · Documentos · Quartos · Voos · Roteiro · Pré-embarque · Em viagem · Pós-viagem">Etapas</span></th>
                    <th><span style={{ display: "inline-block", padding: "14px 10px" }}>O que falta primeiro</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((p) => <Linha key={p.expedicao_id} p={p} />)}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Filtrinho({ on, onClick, txt, nivel }: { on: boolean; onClick: () => void; txt: string; nivel?: NivelApp }) {
  const cor = nivel ? COR_NIVEL_APP[nivel] : null;
  return (
    <button type="button" className="pa-selo" aria-pressed={on} onClick={onClick}
      style={{ cursor: "pointer", border: `1px solid ${on ? "var(--text)" : "transparent"}`, ...(cor ? { background: cor.bg, color: cor.fg } : {}) }}>
      {txt}
    </button>
  );
}

function Linha({ p }: { p: ProntidaoApp }) {
  const pend = p.etapas.filter((e) => e.aplicavel).flatMap((e) => e.itens.filter((i) => !i.ok).map((i) => ({ e, i }))).slice(0, 3);
  const quando = p.fase === "em_viagem" ? "em viagem" : p.dias_para_embarque != null ? `em ${p.dias_para_embarque} dia${p.dias_para_embarque === 1 ? "" : "s"}` : "sem data";
  return (
    <tr tabIndex={0} onClick={() => abrirNoCockpit(p)} onKeyDown={(ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) abrirNoCockpit(p); }}>
      <td style={{ whiteSpace: "nowrap" }}>
        <div style={{ fontWeight: 600 }}>{p.data_embarque ? formatDate(p.data_embarque) : "—"}</div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}>{quando}</div>
      </td>
      <td style={{ minWidth: 220 }}>
        <div style={{ fontWeight: 600 }}>{p.nome}</div>
        <div style={{ fontSize: 12, color: "var(--muted)" }}><span className="cx-cod">{p.codigo}</span> · {p.tipo === "pacote" ? "pacote" : "expedição"}</div>
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        <SeloApp p={p} curto />
        {p.abre_vazio && <div style={{ fontSize: 12, color: "var(--danger)", marginTop: 4 }}>sem {p.vazios.join(", ")}</div>}
      </td>
      <td>
        <div className="pa-mini" aria-label="Etapas">
          {p.etapas.map((e) => (
            <span key={e.id} title={`${e.rotulo}: ${e.aplicavel ? `${e.pct}%` : e.motivo ?? "não conta"}`}
              className={e.aplicavel ? `pa-mini--${e.completa ? "ok" : nivelApp(e.pct ?? 0) === "pronta" ? "ok" : nivelApp(e.pct ?? 0)}` : undefined} />
          ))}
        </div>
      </td>
      <td onClick={(ev) => ev.stopPropagation()}>
        {pend.length === 0 ? <span style={{ color: "var(--ok)", fontSize: 13 }}>Nada pendente</span> : (
          <div className="pa-faltas">
            {pend.map(({ e, i }) => (
              <button key={i.id} type="button" className="pa-falta" onClick={() => abrirNoCockpit(p, i.alvo.secao === "editar" ? { aba: "geral", secao: "editar" } : i.alvo)}>
                <em>{e.rotulo}:</em> {i.falta}
              </button>
            ))}
            {p.faltam > pend.length && <span style={{ fontSize: 12, color: "var(--muted)" }}>+ {p.faltam - pend.length} no cockpit</span>}
          </div>
        )}
      </td>
    </tr>
  );
}
