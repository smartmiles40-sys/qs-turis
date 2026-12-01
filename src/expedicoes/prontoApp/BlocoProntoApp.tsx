// src/expedicoes/prontoApp/BlocoProntoApp.tsx
// -----------------------------------------------------------------------------
// Bloco "Pronta pro app" na Visão geral do cockpit (01/12). As 9 etapas do ciclo
// com o % de cada uma; clicar abre os critérios e o "Resolver" leva à aba/seção
// certa (ExpedAmigo › Voos, Logística › Rooming, Editar…). Regras em lib/prontidaoApp.ts
// (espelho da 0441); sem a função no banco, calcula aqui mesmo.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { Btn } from "@/components/ui";
import { useExp } from "../contexto";
import { useAoVivo } from "../ui";
import type { ExpedicaoComAgregados } from "../lib/database";
import { COR_NIVEL_APP, nivelApp, type AlvoApp, type EtapaApp, type IdEtapaApp, type ProntidaoApp } from "../lib/prontidaoApp";
import { carregarProntidaoApp } from "../lib/prontidaoAppDados";
import type { AbaCockpit, SecaoCockpit } from "../lib/cockpit/rota";
import { SeloApp } from "./SeloApp";
import "./prontoApp.css";

export default function BlocoProntoApp({ exp, irAba, abrirEditar }: {
  exp: ExpedicaoComAgregados;
  irAba: (aba: AbaCockpit, secao?: SecaoCockpit | null) => void;
  abrirEditar?: () => void;
}) {
  const { somenteLeitura } = useExp();
  const [p, setP] = useState<ProntidaoApp | null | undefined>(undefined);
  const [aberta, setAberta] = useState<IdEtapaApp | null>(null);

  const carregar = useCallback(async () => {
    try { setP(await carregarProntidaoApp(exp.id)); } catch { setP(null); }
  }, [exp.id]);
  useEffect(() => { void carregar(); }, [carregar]);
  useAoVivo([
    { tabela: "expedicoes", filtro: `id=eq.${exp.id}` },
    { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "roteiro_dias", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_voos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_info", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "expedicao_avisos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "quartos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "checklist_itens", filtro: `expedicao_id=eq.${exp.id}` },
  ], () => void carregar(), 1200);

  // Primeira etapa que conta e não está completa abre sozinha.
  useEffect(() => {
    if (p && aberta === null) setAberta(p.etapas.find((e) => e.aplicavel && !e.completa)?.id ?? null);
  }, [p]); // eslint-disable-line react-hooks/exhaustive-deps

  const resolver = (alvo: AlvoApp) => {
    if (alvo.secao === "editar") { abrirEditar?.(); return; }
    irAba(alvo.aba as AbaCockpit, (alvo.secao as SecaoCockpit | null) ?? null);
  };

  if (p === undefined) return <section className="ck-card" aria-label="Pronta pro app"><h3 className="ck-h3">Pronta pro app</h3><p className="ck-nota" style={{ margin: 0 }}>Calculando…</p></section>;
  if (p === null) return null;

  const etapa = p.etapas.find((e) => e.id === aberta) ?? null;
  return (
    <section className="ck-card" aria-label="Pronta pro app">
      <div className="ck-card__h">
        <h3 className="ck-h3">Pronta pro app <SeloApp p={p} curto /></h3>
        <span className="ck-nota">
          {p.faltam ? `${p.faltam} ite${p.faltam === 1 ? "m" : "ns"} pra resolver` : "tudo que o app do viajante lê está preenchido"}
          {p.fonte === "local" ? " · calculado na tela" : ""}
        </span>
      </div>
      {p.abre_vazio && <p className="pa-vazio" role="note">Hoje o app do viajante abriria sem {p.vazios.join(", ")}.</p>}
      <div className="pa-etapas">
        {p.etapas.map((e, i) => <CartaoEtapa key={e.id} e={e} n={i + 1} aberta={e.id === aberta} onClick={() => e.aplicavel && setAberta(e.id === aberta ? null : e.id)} />)}
      </div>
      {etapa && etapa.aplicavel && (
        <ul className="pa-itens" aria-label={`Critérios de ${etapa.rotulo}`}>
          {etapa.itens.map((it) => (
            <li key={it.id} className="pa-item">
              <span className={`pa-item__ic pa-item__ic--${it.ok ? "ok" : "no"}`} aria-hidden>{it.ok ? "✓" : "!"}</span>
              <span className="pa-item__t"><b>{it.rotulo}</b>{it.falta && <span>{it.falta}</span>}</span>
              <span className="pa-item__d">{it.detalhe}</span>
              {!it.ok && !somenteLeitura
                ? <Btn onClick={() => resolver(it.alvo)}>Resolver</Btn>
                : <span />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function CartaoEtapa({ e, n, aberta, onClick }: { e: EtapaApp; n: number; aberta: boolean; onClick: () => void }) {
  if (!e.aplicavel) {
    return (
      <div className="pa-etapa pa-etapa--off" title={e.motivo ?? undefined}>
        <span className="pa-etapa__l"><span>{n}. {e.rotulo}</span><span className="ck-tag">—</span></span>
        <span className="pa-etapa__s">{e.motivo}</span>
      </div>
    );
  }
  const nivel = e.completa ? "pronta" : nivelApp(e.pct ?? 0);
  const cor = COR_NIVEL_APP[nivel];
  const faltam = e.itens.filter((i) => !i.ok).length;
  return (
    <button type="button" className="pa-etapa" aria-expanded={aberta} onClick={onClick}>
      <span className="pa-etapa__l"><span>{n}. {e.rotulo}</span><span className="pa-selo" style={{ background: cor.bg, color: cor.fg }}>{e.completa ? "✓" : `${e.pct}%`}</span></span>
      <span className="ck-barra"><span style={{ width: `${Math.max(2, e.pct ?? 0)}%`, background: cor.fg }} /></span>
      <span className="pa-etapa__s">{faltam ? `falta${faltam === 1 ? "" : "m"} ${faltam} de ${e.itens.length}` : `${e.itens.length} de ${e.itens.length} ok`}</span>
    </button>
  );
}
