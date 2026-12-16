// src/fin-stfv/VisaoGeral.tsx
// -----------------------------------------------------------------------------
// Início › Visão geral — painel do financeiro (11/12/2026, "dashboard mais
// moderno, gráficos e resumo melhor"). Mês escolhido nas setas:
//   1. 4 números: saldo em contas (+ tendência 30 dias), recebido e pago no mês
//      (contra o previsto), resultado do mês (contra o mês anterior);
//   2. faixa de atenção: vencidos, vencendo hoje e menor saldo projetado;
//   3. saldo dos últimos 30 dias + projeção dos próximos 30, e saldo por conta;
//   4. receitas × despesas dos últimos 12 meses (realizado) e despesas por categoria;
//   5. próximos vencimentos (7 dias) e despesas por centro de custo.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { ParcelaV } from "./db";
import { brl, dataBR, deYmd, hoje, moverPeriodo, periodoDoMes, rotuloPeriodo, somaDias, somaMeses, type Periodo } from "./fmt";
import { parcelasPorVencimento, saldos } from "./api";
import { abertasAte, resumoCaixaMensal } from "./relatorios";
import { fluxoDiario, itens, mesesEntre, type DiaFluxo, type Item } from "./relatorios";
import { BaixaModal } from "./Janelas";
import { BarrasH, BarrasMes, GRAF_CSS, GraficoLinha, Progresso, Sparkline, curto } from "./graficos";
import { msgErro, useAviso, useCad, useIndices } from "./comp";

const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const DIA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const PAINEL_CSS = `${GRAF_CSS}
.stfv-dash { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); min-width: 0; width: 100%; }
.stfv-dash > * { min-width: 0; }
.stfv-dash-kpis { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); }
.stfv-dash-2 { display: grid; gap: 16px; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); }
.stfv-dash-3 { display: grid; gap: 16px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 1100px) { .stfv-dash-2, .stfv-dash-3 { grid-template-columns: minmax(0, 1fr); } }
.stfv-painel { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 18px 18px 16px; min-width: 0; }
.stfv-painel h3 { font-size: 14px; font-weight: 700; color: var(--ink); margin: 0; }
.stfv-painel .sub { font-size: 12px; color: var(--ink3); margin-top: 2px; }
.stfv-kpi { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px 18px; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.stfv-kpi .rot { font-size: 12.5px; color: var(--ink3); font-weight: 500; }
.stfv-kpi .val { font-size: 26px; font-weight: 700; letter-spacing: -.02em; font-variant-numeric: tabular-nums; color: var(--ink); line-height: 1.15; }
.stfv-kpi .rod { font-size: 12px; color: var(--ink3); }
.stfv-atencao { display: flex; gap: 10px; flex-wrap: wrap; }
.stfv-atencao button { flex: 1 1 min(220px, 100%); text-align: left; border-radius: 12px; padding: 10px 14px; border: 1px solid var(--line); background: var(--card); display: flex; justify-content: space-between; align-items: center; gap: 10px; font-size: 13px; color: var(--ink2); }
.stfv-atencao button:hover { border-color: var(--rel); }
.stfv-atencao b { font-size: 15px; font-variant-numeric: tabular-nums; }
.stfv-delta { display: inline-flex; align-items: center; gap: 3px; font-size: 11.5px; font-weight: 600; padding: 1px 7px; border-radius: 999px; }
.stfv-venc { display: flex; justify-content: space-between; gap: 8px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
.stfv-venc:last-child { border-bottom: none; }
.stfv-link { color: var(--rel-ink); font-size: 12.5px; font-weight: 600; white-space: nowrap; }
`;

const ir = (t: string) => { window.location.hash = `#financeiro-stfv/${t}`; };

export default function VisaoGeral() {
  const cad = useCad();
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const h = hoje();
  const [mes, setMes] = useState<Periodo>(() => periodoDoMes(h));
  const [rodada, setRodada] = useState(0);
  const [sal, setSal] = useState<Record<string, number> | null>(null);
  const [fluxo, setFluxo] = useState<DiaFluxo[] | null>(null);
  const [caixa12, setCaixa12] = useState<{ mes: string; tipo: "pagar" | "receber"; total: number }[] | null>(null);
  const [parcMes, setParcMes] = useState<ParcelaV[] | null>(null);
  const [compMes, setCompMes] = useState<Item[] | null>(null);
  const [abertas, setAbertas] = useState<ParcelaV[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [baixa, setBaixa] = useState<ParcelaV | null>(null);
  // 15/12 (Everton): "o período todo para frente, para saber o quanto tem a receber e a pagar".
  const [tudo, setTudo] = useState(false);

  // Fixos (não dependem do mês escolhido)
  useEffect(() => {
    const de12 = `${somaMeses(h, -11).slice(0, 7)}-01`;
    // 12/12: totais por mês e só as parcelas em aberto vêm prontos do banco (antes ~50 s baixando ~26 mil linhas).
    Promise.all([saldos(), fluxoDiario(somaDias(h, -30), somaDias(h, 30), [], h), resumoCaixaMensal(de12, periodoDoMes(h).ate), abertasAte("2999-12-31")])
      .then(([s, f, c, a]) => { setSal(s); setFluxo(f.dias); setCaixa12(c); setAbertas(a); })
      .catch((e) => setErro(msgErro(e)));
  }, [h, rodada]);
  // Do mês escolhido
  useEffect(() => {
    let vivo = true; setParcMes(null); setCompMes(null);
    Promise.all([parcelasPorVencimento(null, mes.de, mes.ate), itens("competencia", mes.de, mes.ate)])
      .then(([p, c]) => { if (vivo) { setParcMes(p); setCompMes(c); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [mes, rodada]);

  const saldoTotal = sal ? cad.contas.filter((c) => c.ativa).reduce((s, c) => s + (sal[c.id] ?? 0), 0) : null;
  const meses12 = useMemo(() => {
    if (!caixa12) return [];
    return mesesEntre(`${somaMeses(h, -11).slice(0, 7)}-01`, h).map((m) => {
      const doMes = caixa12.filter((i) => i.mes === m);
      return { m, rot: MES[Number(m.slice(5, 7)) - 1], rec: doMes.filter((i) => i.tipo === "receber").reduce((s, i) => s + i.total, 0), desp: doMes.filter((i) => i.tipo === "pagar").reduce((s, i) => s + i.total, 0) };
    });
  }, [caixa12, h]);

  // Recebido/pago no mês: pelo caixa (data da baixa) quando o mês está nos últimos 12; senão, o que já foi baixado das parcelas do mês.
  const mm = mes.de.slice(0, 7);
  const noCaixa = meses12.find((x) => x.m === mm);
  const realRec = noCaixa?.rec ?? (parcMes ?? []).filter((p) => p.tipo === "receber").reduce((s, p) => s + p.pago, 0);
  const realPag = noCaixa?.desp ?? (parcMes ?? []).filter((p) => p.tipo === "pagar").reduce((s, p) => s + p.pago, 0);
  const prevRec = (parcMes ?? []).filter((p) => p.tipo === "receber" && p.situacao !== "desconsiderado").reduce((s, p) => s + p.valor, 0);
  const prevPag = (parcMes ?? []).filter((p) => p.tipo === "pagar" && p.situacao !== "desconsiderado").reduce((s, p) => s + p.valor, 0);
  const resultado = realRec - realPag;
  const ant = meses12.find((x) => x.m === somaMeses(mes.de, -1).slice(0, 7));
  const resAnt = ant ? ant.rec - ant.desp : null;
  const delta = resAnt != null && resAnt !== 0 ? ((resultado - resAnt) / Math.abs(resAnt)) * 100 : null;

  const vencidos = (t: "pagar" | "receber") => (abertas ?? []).filter((p) => p.tipo === t && p.vencimento < h);
  const hojeV = (abertas ?? []).filter((p) => p.vencimento === h);
  const prox7 = (t: "pagar" | "receber") => (abertas ?? []).filter((p) => p.tipo === t && p.vencimento >= h && p.vencimento <= somaDias(h, 7)).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const soma = (ps: ParcelaV[]) => ps.reduce((s, p) => s + p.saldo, 0);

  const ranking = (campo: "categoria" | "centro") => {
    const m = new Map<string, number>();
    for (const i of (compMes ?? []).filter((x) => x.tipo === "pagar")) {
      const k = campo === "categoria" ? (i.categoria ? idx.cat[i.categoria]?.nome ?? "?" : "Sem categoria") : (i.centro ? idx.centro[i.centro]?.nome ?? "?" : "Sem centro de custo");
      m.set(k, (m.get(k) ?? 0) + i.valor);
    }
    const arr = [...m.entries()].map(([nome, valor]) => ({ nome, valor })).sort((a, b) => b.valor - a.valor);
    const top = arr.slice(0, 6);
    const resto = arr.slice(6).reduce((s, x) => s + x.valor, 0);
    if (resto > 0) top.push({ nome: `Outros (${arr.length - 6})`, valor: resto });
    return { itens: top, total: arr.reduce((s, x) => s + x.valor, 0) };
  };
  const porCat = ranking("categoria"), porCentro = ranking("centro");

  const hojeIdx = fluxo ? fluxo.findIndex((d) => d.data === h) : -1;
  const pontos = (fluxo ?? []).map((d) => ({
    rot: `${d.data.slice(8, 10)}/${d.data.slice(5, 7)}`, v: d.saldo, projetado: d.data > h,
    extra: <div style={{ color: "var(--ink3)", marginTop: 2 }}>entradas {curto(d.rec + d.te)} · saídas {curto(d.pag + d.ts)}</div>,
  }));
  const projetado30 = fluxo?.at(-1)?.saldo ?? null;
  const menorFuturo = fluxo && hojeIdx >= 0 ? fluxo.slice(hojeIdx).reduce((m, d) => (d.saldo < m.saldo ? d : m), fluxo[hojeIdx]) : null;

  // Em aberto, todas as datas (vencido + a vencer)
  const emAberto = useMemo(() => {
    const l = abertas ?? [];
    const de = (t: "pagar" | "receber") => l.filter((p) => p.tipo === t);
    const tot = (ps: ParcelaV[]) => ps.reduce((s, p) => s + p.saldo, 0);
    const rec = de("receber"), pag = de("pagar");
    const porMes = new Map<string, { rec: number; desp: number }>();
    for (const p of l) {
      const m = p.vencimento < h ? "vencido" : p.vencimento.slice(0, 7);
      const x = porMes.get(m) ?? { rec: 0, desp: 0 };
      if (p.tipo === "receber") x.rec += p.saldo; else x.desp += p.saldo;
      porMes.set(m, x);
    }
    const meses = [...porMes.entries()].sort(([a], [b]) => (a === "vencido" ? -1 : b === "vencido" ? 1 : a.localeCompare(b)))
      .map(([m, v]) => ({ m, rot: m === "vencido" ? "Vencido" : `${MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`, ...v }));
    const porConta = (t: "pagar" | "receber") => {
      const mm = new Map<string, { v: number; n: number }>();
      for (const p of de(t)) {
        const k = p.conta_id ? idx.conta[p.conta_id]?.nome ?? "Conta removida" : "Sem conta definida";
        const x = mm.get(k) ?? { v: 0, n: 0 }; x.v += p.saldo; x.n++; mm.set(k, x);
      }
      return [...mm.entries()].map(([nome, x]) => ({ nome, ...x })).sort((a, b) => b.v - a.v);
    };
    return {
      rec: tot(rec), pag: tot(pag), recVenc: tot(rec.filter((p) => p.vencimento < h)), pagVenc: tot(pag.filter((p) => p.vencimento < h)),
      nRec: rec.length, nPag: pag.length, ultimo: l.reduce((u, p) => (p.vencimento > u ? p.vencimento : u), ""),
      meses, contaRec: porConta("receber"), contaPag: porConta("pagar"),
    };
  }, [abertas, h, idx]);

  const kpi = (rot: string, val: ReactNode, rod: ReactNode, extra?: ReactNode) => (
    <div className="stfv-kpi">
      <span className="rot">{rot}</span>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 8 }}><span className="val">{val}</span>{extra}</div>
      <span className="rod">{rod}</span>
    </div>
  );
  const carregando = <span style={{ color: "var(--ink3)", fontSize: 18 }}>…</span>;
  const vazio = abertas !== null && caixa12 !== null && parcMes !== null && !abertas.length && !caixa12.length && !parcMes.length;

  return (
    <div className="stfv-dash">
      <style>{PAINEL_CSS}</style>
      {erro && <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4, border: "1px solid var(--line)", borderRadius: 12, padding: 3, background: "var(--card)" }}>
          <button type="button" className="qs-btn qs-btn--ghost qs-btn--sm" aria-label="Mês anterior" disabled={tudo} onClick={() => setMes(moverPeriodo(mes, -1))}>‹</button>
          <b style={{ minWidth: 150, textAlign: "center", fontSize: 14 }}>{tudo ? "Todo o período" : rotuloPeriodo(mes)}</b>
          <button type="button" className="qs-btn qs-btn--ghost qs-btn--sm" aria-label="Próximo mês" disabled={tudo} onClick={() => setMes(moverPeriodo(mes, 1))}>›</button>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {!tudo && mm !== h.slice(0, 7) && <button type="button" className="qs-btn qs-btn--sm" onClick={() => setMes(periodoDoMes(h))}>Voltar para este mês</button>}
          <div className="qs-seg" role="tablist" aria-label="Período da visão geral">
            <button type="button" role="tab" aria-selected={!tudo} onClick={() => setTudo(false)}>Por mês</button>
            <button type="button" role="tab" aria-selected={tudo} onClick={() => setTudo(true)}>Todo o período (em aberto)</button>
          </div>
        </div>
      </div>

      {vazio && (
        <div className="stfv-painel" style={{ background: "var(--rel-soft)", borderColor: "transparent" }}>
          <b>O financeiro ainda está sem lançamentos.</b>
          <p style={{ fontSize: 13, color: "var(--ink2)", margin: "4px 0 0" }}>Importe as planilhas do Conta Azul em Contas a pagar › Importar e Contas a receber › Importar, e informe o saldo inicial de cada conta em Contas financeiras. O painel se monta sozinho.</p>
        </div>
      )}

      {tudo && (() => {
        const e = emAberto, liq = e.rec - e.pag;
        const tabela = (titulo: string, linhas: { nome: string; v: number; n: number }[], total: number) => (
          <div className="stfv-painel">
            <h3>{titulo}</h3><div className="sub" style={{ marginBottom: 10 }}>Por conta financeira (onde vai cair / de onde vai sair) · total R$ {brl(total)}</div>
            <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
              <tbody>
                {linhas.map((x) => (
                  <tr key={x.nome} style={{ borderTop: "1px solid var(--line)" }}>
                    <td style={{ padding: "6px 0" }}>{x.nome} <span style={{ color: "var(--ink3)" }}>({x.n})</span></td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>R$ {brl(x.v)}</td>
                    <td style={{ textAlign: "right", color: "var(--ink3)", width: 54 }}>{total ? Math.round((x.v / total) * 100) : 0}%</td>
                  </tr>
                ))}
                {!linhas.length && <tr><td style={{ color: "var(--ink3)", padding: 8 }}>Nada em aberto.</td></tr>}
              </tbody>
            </table>
          </div>
        );
        return (
          <>
            <div className="stfv-dash-kpis">
              {kpi("A receber em aberto", abertas == null ? carregando : curto(e.rec),
                <>{e.nRec} parcela(s) · vencido <b style={{ color: e.recVenc ? "var(--err-ink)" : undefined }}>{curto(e.recVenc)}</b> · a vencer {curto(e.rec - e.recVenc)}</>)}
              {kpi("A pagar em aberto", abertas == null ? carregando : curto(e.pag),
                <>{e.nPag} parcela(s) · vencido <b style={{ color: e.pagVenc ? "var(--err-ink)" : undefined }}>{curto(e.pagVenc)}</b> · a vencer {curto(e.pag - e.pagVenc)}</>)}
              {kpi("A receber − a pagar", abertas == null ? carregando : <span style={{ color: liq < 0 ? "var(--err-ink)" : undefined }}>{curto(liq)}</span>,
                e.ultimo ? `Tudo o que está lançado, até ${dataBR(e.ultimo)}` : "—")}
              {kpi("Saldo em contas + a receber − a pagar", abertas == null || saldoTotal == null ? carregando : <span style={{ color: saldoTotal + liq < 0 ? "var(--err-ink)" : undefined }}>{curto(saldoTotal + liq)}</span>,
                saldoTotal == null ? "—" : `Hoje em contas ${curto(saldoTotal)}`)}
            </div>
            <div className="stfv-painel">
              <h3>A receber × a pagar em aberto, por mês de vencimento</h3>
              <div className="sub" style={{ marginBottom: 10 }}>O que já venceu e não foi baixado aparece em "Vencido"</div>
              {abertas ? <BarrasMes grupos={e.meses.map((m) => ({ rot: m.rot, rec: m.rec, desp: m.desp }))} /> : <div style={{ height: 240 }} />}
              <div style={{ overflowX: "auto", marginTop: 8 }}>
                <table style={{ width: "100%", fontSize: 12.5, borderCollapse: "collapse", minWidth: 520 }}>
                  <thead><tr style={{ color: "var(--ink3)", textAlign: "right" }}><th style={{ textAlign: "left" }}>Mês</th><th>A receber</th><th>A pagar</th><th>Diferença</th><th>Acumulado</th></tr></thead>
                  <tbody>
                    {e.meses.reduce<{ rows: JSX.Element[]; ac: number }>((o, m) => {
                      o.ac += m.rec - m.desp;
                      o.rows.push(<tr key={m.m} style={{ borderTop: "1px solid var(--line)", textAlign: "right" }}>
                        <td style={{ textAlign: "left", padding: "5px 0" }}>{m.rot}</td><td>R$ {brl(m.rec)}</td><td>R$ {brl(m.desp)}</td>
                        <td style={{ color: m.rec - m.desp < 0 ? "var(--err-ink)" : undefined }}>R$ {brl(m.rec - m.desp)}</td>
                        <td style={{ color: o.ac < 0 ? "var(--err-ink)" : undefined }}>R$ {brl(o.ac)}</td></tr>);
                      return o;
                    }, { rows: [], ac: 0 }).rows}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="stfv-dash-2" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
              {tabela("A receber em aberto", e.contaRec, e.rec)}
              {tabela("A pagar em aberto", e.contaPag, e.pag)}
            </div>
          </>
        );
      })()}

      {!tudo && <div className="stfv-dash-kpis">
        {kpi("Saldo em contas", saldoTotal == null ? carregando : <span style={{ color: saldoTotal < 0 ? "var(--err-ink)" : undefined }}>{curto(saldoTotal)}</span>,
          projetado30 != null ? <>Em 30 dias: <b style={{ color: projetado30 < 0 ? "var(--err-ink)" : "var(--ink2)" }}>{curto(projetado30)}</b> (projeção)</> : "—",
          fluxo && hojeIdx > 0 ? <Sparkline valores={fluxo.slice(0, hojeIdx + 1).map((d) => d.saldo)} /> : null)}
        {kpi("Recebido no mês", parcMes == null ? carregando : curto(realRec),
          <><Progresso valor={realRec} total={prevRec} cor="var(--stfv-rec)" /><div style={{ marginTop: 6 }}>{prevRec ? `${Math.round((realRec / prevRec) * 100)}% de ${curto(prevRec)} previstos` : "Nada previsto no mês"}</div></>)}
        {kpi("Pago no mês", parcMes == null ? carregando : curto(realPag),
          <><Progresso valor={realPag} total={prevPag} cor="var(--stfv-desp)" /><div style={{ marginTop: 6 }}>{prevPag ? `${Math.round((realPag / prevPag) * 100)}% de ${curto(prevPag)} previstos` : "Nada previsto no mês"}</div></>)}
        {kpi("Resultado do mês (caixa)", parcMes == null ? carregando : <span style={{ color: resultado < 0 ? "var(--err-ink)" : undefined }}>{curto(resultado)}</span>,
          delta == null || resAnt == null ? "Recebido − pago no mês" : <>
            <span className="stfv-delta" style={{ background: delta >= 0 ? "var(--ok-bg, #E7F6EC)" : "var(--err-bg)", color: delta >= 0 ? "var(--green, #15803D)" : "var(--err-ink)" }}>{delta >= 0 ? "▲" : "▼"} {Math.abs(delta).toFixed(0)}%</span> vs mês anterior ({curto(resAnt)})
          </>)}
      </div>}

      <div className="stfv-atencao">
        <button type="button" onClick={() => ir("receber")}><span>A receber vencido <span style={{ color: "var(--ink3)" }}>({vencidos("receber").length})</span></span><b style={{ color: vencidos("receber").length ? "var(--err-ink)" : undefined }}>R$ {brl(soma(vencidos("receber")))}</b></button>
        <button type="button" onClick={() => ir("pagar")}><span>A pagar vencido <span style={{ color: "var(--ink3)" }}>({vencidos("pagar").length})</span></span><b style={{ color: vencidos("pagar").length ? "var(--err-ink)" : undefined }}>R$ {brl(soma(vencidos("pagar")))}</b></button>
        <button type="button" onClick={() => ir("pagar")}><span>Vence hoje <span style={{ color: "var(--ink3)" }}>({hojeV.length})</span></span>
          <span style={{ textAlign: "right", fontSize: 12, lineHeight: 1.35 }}>entra <b style={{ fontSize: 13 }}>R$ {brl(soma(hojeV.filter((p) => p.tipo === "receber")))}</b><br />sai <b style={{ fontSize: 13 }}>R$ {brl(soma(hojeV.filter((p) => p.tipo === "pagar")))}</b></span></button>
        {menorFuturo && <button type="button" onClick={() => ir("fluxo")}><span>Menor saldo (30 dias)</span><b style={{ color: menorFuturo.saldo < 0 ? "var(--err-ink)" : undefined }}>{curto(menorFuturo.saldo)} <span style={{ fontWeight: 400, fontSize: 12, color: "var(--ink3)" }}>em {dataBR(menorFuturo.data).slice(0, 5)}</span></b></button>}
      </div>

      <div className="stfv-dash-2">
        <div className="stfv-painel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 10 }}>
            <div><h3>Saldo em contas</h3><div className="sub">Últimos 30 dias (realizado, linha cheia) e próximos 30 (projeção, tracejada)</div></div>
            <button type="button" className="stfv-link" onClick={() => ir("fluxo")}>Fluxo de caixa ›</button>
          </div>
          {fluxo ? <GraficoLinha pontos={pontos} altura={330} marco={hojeIdx >= 0 ? hojeIdx : undefined} /> : <div style={{ height: 330 }} />}
        </div>
        <div className="stfv-painel">
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 12 }}>
            <div><h3>Contas financeiras</h3><div className="sub">Saldo atual</div></div>
            <button type="button" className="stfv-link" onClick={() => ir("contas")}>Ver contas ›</button>
          </div>
          {sal && (() => {
            const todas = cad.contas.filter((c) => c.ativa).map((c) => ({ c, v: sal[c.id] ?? 0 })).sort((a, b) => b.v - a.v);
            const lista = todas.filter((x) => Math.abs(x.v) >= 0.01);
            const zeradas = todas.length - lista.length;
            const max = Math.max(1, ...lista.map((x) => Math.abs(x.v)));
            return [...lista.map(({ c, v }) => (
              <div key={c.id} style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 4, gap: 8 }}>
                  <span style={{ color: "var(--ink2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.nome}</span>
                  <b style={{ fontVariantNumeric: "tabular-nums", color: v < 0 ? "var(--err-ink)" : "var(--ink)" }}>R$ {brl(v)}</b>
                </div>
                <div style={{ height: 6, borderRadius: 3, background: "var(--stfv-grade)" }}><div style={{ height: 6, width: `${(Math.abs(v) / max) * 100}%`, borderRadius: 3, background: v < 0 ? "var(--stfv-desp)" : "var(--stfv-saldo)" }} /></div>
              </div>
            )), zeradas ? <div key="z" style={{ fontSize: 12, color: "var(--ink3)", marginBottom: 10 }}>+ {zeradas} conta(s) com saldo zero</div> : null];
          })()}
          {saldoTotal != null && <div style={{ display: "flex", justifyContent: "space-between", borderTop: "1px solid var(--line)", paddingTop: 10, fontSize: 13 }}><span>Total</span><b>R$ {brl(saldoTotal)}</b></div>}
        </div>
      </div>

      <div className="stfv-dash-2">
        <div className="stfv-painel">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 10, flexWrap: "wrap" }}>
            <div><h3>Receitas × despesas</h3><div className="sub">Realizado por mês, últimos 12 meses</div></div>
            <div className="stfv-leg"><span><i style={{ background: "var(--stfv-rec)" }} />Receitas</span><span><i style={{ background: "var(--stfv-desp)" }} />Despesas</span></div>
          </div>
          {caixa12 ? <BarrasMes grupos={meses12} /> : <div style={{ height: 240 }} />}
          {caixa12 && (
            <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>
              <span>12 meses · Receitas <b style={{ color: "var(--ink)" }}>{curto(meses12.reduce((s, x) => s + x.rec, 0))}</b></span>
              <span>Despesas <b style={{ color: "var(--ink)" }}>{curto(meses12.reduce((s, x) => s + x.desp, 0))}</b></span>
              <span>Resultado <b style={{ color: "var(--ink)" }}>{curto(meses12.reduce((s, x) => s + x.rec - x.desp, 0))}</b></span>
            </div>
          )}
        </div>
        <div className="stfv-painel">
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 14, gap: 8 }}>
            <div><h3>Despesas por categoria</h3><div className="sub">{rotuloPeriodo(mes)} · competência · total {curto(porCat.total)}</div></div>
            <button type="button" className="stfv-link" onClick={() => ir("rel-graf-desp")}>Detalhar ›</button>
          </div>
          {compMes == null ? null : porCat.itens.length ? <BarrasH itens={porCat.itens} cor="var(--stfv-desp)" total={porCat.total} /> : <p style={{ fontSize: 13, color: "var(--ink3)" }}>Sem despesas no mês.</p>}
        </div>
      </div>

      <div className="stfv-dash-3">
        {(["pagar", "receber"] as const).map((t) => {
          const lista = prox7(t);
          return (
            <div key={t} className="stfv-painel">
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8, gap: 8 }}>
                <div><h3>{t === "pagar" ? "A pagar" : "A receber"} nos próximos 7 dias</h3><div className="sub">{lista.length} lançamento(s) · R$ {brl(soma(lista))}</div></div>
                <button type="button" className="stfv-link" onClick={() => ir(t)}>Ver tudo ›</button>
              </div>
              {!lista.length ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Nada vencendo.</p> : lista.slice(0, 6).map((p) => (
                <div key={p.id} className="stfv-venc">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.descricao}</div>
                    <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{p.vencimento === h ? "hoje" : `${DIA[deYmd(p.vencimento).getDay()]} ${dataBR(p.vencimento).slice(0, 5)}`}{p.pessoa_id ? ` · ${idx.pessoa[p.pessoa_id]?.nome ?? ""}` : ""}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <b style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>R$ {brl(p.saldo)}</b>
                    <button type="button" className="qs-btn qs-btn--sm" onClick={() => setBaixa(p)}>{t === "pagar" ? "Pagar" : "Receber"}</button>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
        <div className="stfv-painel">
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 14, gap: 8 }}>
            <div><h3>Despesas por centro de custo</h3><div className="sub">{rotuloPeriodo(mes)} · competência</div></div>
            <button type="button" className="stfv-link" onClick={() => ir("rel-centros")}>Detalhar ›</button>
          </div>
          {compMes == null ? null : porCentro.itens.length ? <BarrasH itens={porCentro.itens} cor="var(--stfv-saldo)" total={porCentro.total} /> : <p style={{ fontSize: 13, color: "var(--ink3)" }}>Sem despesas no mês.</p>}
        </div>
      </div>

      {baixa && <BaixaModal parcela={baixa} onFechar={() => setBaixa(null)} onFeito={(m) => { avisar(m); setRodada((r) => r + 1); }} />}
      {aviso}
    </div>
  );
}
