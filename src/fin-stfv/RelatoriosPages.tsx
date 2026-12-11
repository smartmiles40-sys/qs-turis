// src/fin-stfv/RelatoriosPages.tsx
// -----------------------------------------------------------------------------
// Fluxo de caixa (diário e mensal), DRE Gerencial e Inadimplentes (mapa §7.2,
// §7.3, §7.4 e §9.2).
// -----------------------------------------------------------------------------
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ParcelaV } from "./db";
import { brl, dataBR, deYmd, hoje, periodoDoMes, semAcento, somaDias, type Periodo } from "./fmt";
import { parcelasPorVencimento } from "./api";
import { LINHAS_DRE, dre, fluxoDiario, fluxoMensal, totaisDre, type DiaFluxo, type Dre, type FluxoMensal } from "./relatorios";
import { Botao, Multi, PeriodoFiltro, msgErro, useAviso, useCad, useIndices } from "./comp";
import { BaixaModal, DetalheModal } from "./Janelas";
import { baixarCsv } from "./csv";

const MES_CURTO = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const rotMes = (m: string) => `${MES_CURTO[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const cor = (v: number) => (v < 0 ? "var(--err-ink)" : undefined);

// ── Fluxo de caixa ───────────────────────────────────────────────────────────
export function FluxoCaixaPage() {
  const cad = useCad();
  const [modo, setModo] = useState<"diario" | "mensal">("diario");
  const [mes, setMes] = useState(() => periodoDoMes(hoje()));
  const [ano, setAno] = useState(() => Number(hoje().slice(0, 4)));
  const [contas, setContas] = useState<string[]>([]);
  return (
    <div>
      <div className="stfv-barra">
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={modo === "diario"} onClick={() => setModo("diario")}>Diário</button>
          <button type="button" role="tab" aria-selected={modo === "mensal"} onClick={() => setModo("mensal")}>Mensal</button>
        </div>
        {modo === "diario" ? <PeriodoFiltro rotulo="Mês" valor={mes} onChange={(p) => setMes(p.atalho === "mes" ? p : periodoDoMes(p.de))} /> : (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <Botao variante="fantasma" onClick={() => setAno((a) => a - 1)} aria-label="Ano anterior">‹</Botao>
            <b style={{ minWidth: 50, textAlign: "center" }}>{ano}</b>
            <Botao variante="fantasma" onClick={() => setAno((a) => a + 1)} aria-label="Próximo ano">›</Botao>
          </span>
        )}
        <Multi rotulo="Filtrar por conta" opcoes={cad.contas.map((c) => ({ id: c.id, rotulo: c.nome }))} valor={contas} onChange={setContas} />
      </div>
      {modo === "diario" ? <FluxoDiario periodo={mes} contas={contas} /> : <FluxoMensalTab ano={ano} contas={contas} />}
    </div>
  );
}

function FluxoDiario({ periodo, contas }: { periodo: Periodo; contas: string[] }) {
  const [dados, setDados] = useState<{ inicial: number; dias: DiaFluxo[] } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const h = hoje();
  useEffect(() => {
    let vivo = true; setDados(null);
    fluxoDiario(periodo.de, periodo.ate, contas, h).then((d) => { if (vivo) { setDados(d); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo, contas, h]);
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  if (!dados) return <p style={{ color: "var(--ink3)" }}>Calculando…</p>;
  const t = dados.dias.reduce((s, d) => ({ rec: s.rec + d.rec, pag: s.pag + d.pag, te: s.te + d.te, ts: s.ts + d.ts }), { rec: 0, pag: 0, te: 0, ts: 0 });
  const max = Math.max(1, ...dados.dias.map((d) => Math.max(d.rec, d.pag)));
  return (
    <div>
      <div className="rel-card" style={{ padding: "14px 14px 6px", marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 2, alignItems: "flex-end", height: 120 }} aria-label="Gráfico de recebimentos e pagamentos por dia">
          {dados.dias.map((d) => (
            <div key={d.data} title={`${dataBR(d.data)} · Receb. R$ ${brl(d.rec)} · Pag. R$ ${brl(d.pag)} · Saldo R$ ${brl(d.saldo)}`} style={{ flex: 1, display: "flex", gap: 1, alignItems: "flex-end", height: "100%", opacity: d.projetado && d.data !== h ? 0.55 : 1 }}>
              <div style={{ flex: 1, height: `${(d.rec / max) * 100}%`, background: "var(--green, #15803D)", borderRadius: "2px 2px 0 0" }} />
              <div style={{ flex: 1, height: `${(d.pag / max) * 100}%`, background: "var(--err-ink)", borderRadius: "2px 2px 0 0" }} />
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 14, fontSize: 11.5, color: "var(--ink3)", marginTop: 6 }}>
          <span><span style={{ display: "inline-block", width: 8, height: 8, background: "var(--green, #15803D)", marginRight: 4 }} />Recebimentos</span>
          <span><span style={{ display: "inline-block", width: 8, height: 8, background: "var(--err-ink)", marginRight: 4 }} />Pagamentos</span>
          <span>Dias após hoje (mais claros) = projeção pelo vencimento do que está em aberto.</span>
        </div>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab" style={{ minWidth: 720 }}>
          <thead><tr><th>Data</th><th className="num">Recebimentos</th><th className="num">Pagamentos</th><th className="num">Transferências (entrada)</th><th className="num">Transferências (saída)</th><th className="num">Saldo Final</th></tr></thead>
          <tbody>
            <tr><td style={{ color: "var(--ink3)" }}>Saldo inicial</td><td /><td /><td /><td /><td className="num" style={{ color: cor(dados.inicial) }}>{brl(dados.inicial)}</td></tr>
            {dados.dias.map((d) => (
              <tr key={d.data} style={d.data === h ? { fontWeight: 700 } : undefined}>
                <td>{dataBR(d.data)}{d.data === h ? " (hoje)" : ""}</td>
                <td className="num">{brl(d.rec)}</td><td className="num">{brl(d.pag)}</td><td className="num">{brl(d.te)}</td><td className="num">{brl(d.ts)}</td>
                <td className="num" style={{ color: cor(d.saldo) }}>{brl(d.saldo)}</td>
              </tr>
            ))}
            <tr style={{ fontWeight: 700 }}><td>Total</td><td className="num">{brl(t.rec)}</td><td className="num">{brl(t.pag)}</td><td className="num">{brl(t.te)}</td><td className="num">{brl(t.ts)}</td><td className="num">{brl(dados.dias.at(-1)?.saldo ?? dados.inicial)}</td></tr>
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>Dias passados: valores baixados. Hoje: baixados + vencidos e vencendo hoje em aberto. Dias futuros: em aberto pelo vencimento.</p>
    </div>
  );
}

function FluxoMensalTab({ ano, contas }: { ano: number; contas: string[] }) {
  const idx = useIndices();
  const cad = useCad();
  const [f, setF] = useState<FluxoMensal | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ver, setVer] = useState<"ambos" | "prev" | "real">("ambos");
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  useEffect(() => {
    let vivo = true; setF(null);
    fluxoMensal(ano, contas).then((d) => { if (vivo) { setF(d); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [ano, contas]);
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  if (!f) return <p style={{ color: "var(--ink3)" }}>Calculando…</p>;
  const cols: ("prev" | "real")[] = ver === "ambos" ? ["prev", "real"] : [ver];
  const grupoDe = (catId: string) => { const c = idx.cat[catId]; const g = c?.grupo_id ? idx.cat[c.grupo_id] : null; return g ? `${g.codigo} ${g.nome}` : "Sem grupo"; };
  const agrupar = (o: Record<string, { prev: number; real: number }[]>) => {
    const g: Record<string, string[]> = {};
    for (const k of Object.keys(o)) (g[k === "_sem" ? "Sem categoria" : grupoDe(k)] ??= []).push(k);
    return Object.entries(g).sort(([a], [b]) => a.localeCompare(b));
  };
  const somaCats = (o: Record<string, { prev: number; real: number }[]>, ks: string[], i: number, c: "prev" | "real") => ks.reduce((s, k) => s + o[k][i][c], 0);
  const totalLinha = (o: Record<string, { prev: number; real: number }[]>, i: number, c: "prev" | "real") => somaCats(o, Object.keys(o), i, c);
  const celulas = (fn: (i: number, c: "prev" | "real") => number, negrito = false) => (
    <>
      {f.meses.map((_, i) => cols.map((c) => <td key={`${i}${c}`} className="num" style={{ color: cor(fn(i, c)), fontWeight: negrito ? 700 : undefined }}>{brl(fn(i, c))}</td>))}
      {cols.map((c) => { const v = f.meses.reduce((s, _m, i) => s + fn(i, c), 0); return <td key={`t${c}`} className="num" style={{ fontWeight: 700, color: cor(v) }}>{brl(v)}</td>; })}
    </>
  );
  const blocoCats = (o: Record<string, { prev: number; real: number }[]>, sinal: 1 | -1, chave: string) => agrupar(o).map(([grupo, ks]) => {
    const id = `${chave}:${grupo}`;
    return (
      <Fragment key={id}>
        <tr style={{ cursor: "pointer" }} onClick={() => setAberto((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
          <td style={{ paddingLeft: 24 }}>{aberto.has(id) ? "▾" : "▸"} {grupo}</td>{celulas((i, c) => sinal * somaCats(o, ks, i, c))}
        </tr>
        {aberto.has(id) && ks.map((k) => <tr key={k}><td style={{ paddingLeft: 48, color: "var(--ink2)" }}>{k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}</td>{celulas((i, c) => sinal * o[k][i][c])}</tr>)}
      </Fragment>
    );
  });
  const geracao = (i: number, c: "prev" | "real") => totalLinha(f.rec, i, c) - totalLinha(f.pag, i, c);
  const saldoFinal = (i: number, c: "prev" | "real") => f.saldoAnterior[i][c] + geracao(i, c) + f.te[i][c] - f.ts[i][c];
  function exportar() {
    const cab = ["Linha", ...f!.meses.flatMap((m) => cols.map((c) => `${rotMes(m)} ${c === "prev" ? "Previsto" : "Realizado"}`))];
    const lin = (nome: string, fn: (i: number, c: "prev" | "real") => number) => [nome, ...f!.meses.flatMap((_, i) => cols.map((c) => brl(fn(i, c))))];
    baixarCsv(`fluxo-de-caixa-mensal-${ano}.csv`, cab, [
      lin("Saldo do Mês Anterior", (i, c) => f!.saldoAnterior[i][c]),
      lin("Total de Recebimentos", (i, c) => totalLinha(f!.rec, i, c)),
      ...Object.keys(f!.rec).map((k) => lin(`  ${k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}`, (i, c) => f!.rec[k][i][c])),
      lin("Total de Pagamentos", (i, c) => -totalLinha(f!.pag, i, c)),
      ...Object.keys(f!.pag).map((k) => lin(`  ${k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}`, (i, c) => -f!.pag[k][i][c])),
      lin("Geração de Caixa do Período", geracao),
      lin("Transferência de Entrada", (i, c) => f!.te[i][c]),
      lin("Transferência de Saída", (i, c) => -f!.ts[i][c]),
      lin("Saldo Final de Caixa", saldoFinal),
    ]);
  }
  void cad;
  return (
    <div>
      <div className="stfv-barra">
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={ver === "ambos"} onClick={() => setVer("ambos")}>Previsto e Realizado</button>
          <button type="button" role="tab" aria-selected={ver === "prev"} onClick={() => setVer("prev")}>Previsto</button>
          <button type="button" role="tab" aria-selected={ver === "real"} onClick={() => setVer("real")}>Realizado</button>
        </div>
        <Botao onClick={exportar}>Exportar</Botao>
      </div>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab" style={{ minWidth: 1200 }}>
          <thead>
            <tr><th rowSpan={cols.length > 1 ? 2 : 1} style={{ position: "sticky", left: 0, background: "var(--card)" }}>Fluxo de caixa {ano}</th>
              {f.meses.map((m) => <th key={m} colSpan={cols.length} className="num">{rotMes(m)}</th>)}<th colSpan={cols.length} className="num">Total</th></tr>
            {cols.length > 1 && <tr>{[...f.meses, "t"].map((m) => cols.map((c) => <th key={`${m}${c}`} className="num">{c === "prev" ? "Previsto" : "Realizado"}</th>))}</tr>}
          </thead>
          <tbody>
            <tr><td><b>Saldo do Mês Anterior</b></td>{f.meses.map((_, i) => cols.map((c) => <td key={`${i}${c}`} className="num" style={{ color: cor(f.saldoAnterior[i][c]) }}>{brl(f.saldoAnterior[i][c])}</td>))}{cols.map((c) => <td key={c} />)}</tr>
            <tr><td><b>Total de Recebimentos</b></td>{celulas((i, c) => totalLinha(f.rec, i, c), true)}</tr>
            {blocoCats(f.rec, 1, "rec")}
            <tr><td><b>Total de Pagamentos</b></td>{celulas((i, c) => -totalLinha(f.pag, i, c), true)}</tr>
            {blocoCats(f.pag, -1, "pag")}
            <tr><td><b>Geração de Caixa do Período</b></td>{celulas(geracao, true)}</tr>
            <tr><td><b>Total de Transferências</b></td>{celulas((i, c) => f.te[i][c] - f.ts[i][c], true)}</tr>
            <tr><td style={{ paddingLeft: 24 }}>Transferência de Entrada</td>{celulas((i, c) => f.te[i][c])}</tr>
            <tr><td style={{ paddingLeft: 24 }}>Transferência de Saída</td>{celulas((i, c) => -f.ts[i][c])}</tr>
            <tr><td><b>Saldo Final de Caixa</b></td>{f.meses.map((_, i) => cols.map((c) => <td key={`${i}${c}`} className="num" style={{ fontWeight: 700, color: cor(saldoFinal(i, c)) }}>{brl(saldoFinal(i, c))}</td>))}{cols.map((c) => <td key={c} />)}</tr>
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>Previsto = todos os lançamentos pelo vencimento. Realizado = baixas pela data do pagamento/recebimento. Clique num grupo para ver as categorias.</p>
    </div>
  );
}

// ── DRE Gerencial ────────────────────────────────────────────────────────────
export function DrePage() {
  const cad = useCad();
  const idx = useIndices();
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje()));
  const [centros, setCentros] = useState<string[]>([]);
  const [d, setD] = useState<Dre | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  useEffect(() => {
    let vivo = true; setD(null);
    const de = periodo.atalho === "tudo" ? `${Number(hoje().slice(0, 4)) - 1}-01-01` : periodo.de;
    const ate = periodo.atalho === "tudo" ? hoje() : periodo.ate;
    dre(de, ate, centros, cad.categorias).then((r) => { if (vivo) { setD(r); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo, centros, cad.categorias]);
  const tot = useMemo(() => (d ? totaisDre(d) : null), [d]);
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  const soma = (a: number[]) => a.reduce((s, v) => s + v, 0);
  const base = tot ? soma(tot["01T"]) : 0;
  const av = (v: number) => (base ? `${((v / base) * 100).toFixed(1).replace(".", ",")}%` : "—");
  const meses = d?.meses ?? [];
  const exportar = () => {
    if (!d || !tot) return;
    const linhas: (string | number)[][] = [];
    for (const l of LINHAS_DRE) {
      linhas.push([`${l.id} ${l.nome}`, ...tot[l.id].map(brl), brl(soma(tot[l.id]))]);
      for (const [k, arr] of Object.entries(d.linhas[l.id] ?? {})) linhas.push([`   ${k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}`, ...arr.map(brl), brl(soma(arr))]);
      if (l.total) linhas.push([`${l.total.id} ${l.total.nome}`, ...tot[l.total.id].map(brl), brl(soma(tot[l.total.id]))]);
    }
    baixarCsv(`dre-${periodo.de}-a-${periodo.ate}.csv`, ["Categoria", ...d.meses.map(rotMes), "Total"], linhas);
  };
  return (
    <div>
      <div className="stfv-barra">
        <PeriodoFiltro rotulo="Competência" valor={periodo} onChange={setPeriodo} />
        <Multi rotulo="Centro de custo" opcoes={cad.centros.map((c) => ({ id: c.id, rotulo: `${c.codigo ? c.codigo + " " : ""}${c.nome}` }))} valor={centros} onChange={setCentros} />
        <Botao onClick={exportar} disabled={!d}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
      </div>
      {!d || !tot ? <p style={{ color: "var(--ink3)" }}>Calculando…</p> : (
        <div className="rel-card" style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 640 }}>
            <thead><tr><th>Categoria</th>{meses.length > 1 && meses.map((m) => <th key={m} className="num">{rotMes(m)}</th>)}<th className="num">{meses.length > 1 ? "Total" : rotMes(meses[0] ?? hoje().slice(0, 7))}</th><th className="num">AV %</th></tr></thead>
            <tbody>
              {LINHAS_DRE.map((l) => {
                const cats = Object.entries(d.linhas[l.id] ?? {}).sort((a, b) => Math.abs(soma(b[1])) - Math.abs(soma(a[1])));
                const on = aberto.has(l.id);
                return (
                  <Fragment key={l.id}>
                    <tr style={{ cursor: cats.length ? "pointer" : undefined }} onClick={() => setAberto((s) => { const n = new Set(s); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })}>
                      <td style={{ fontWeight: 600 }}>{cats.length ? (on ? "▾ " : "▸ ") : ""}{l.id} {l.nome}</td>
                      {meses.length > 1 && tot[l.id].map((v, i) => <td key={i} className="num" style={{ color: cor(v) }}>{brl(v)}</td>)}
                      <td className="num" style={{ fontWeight: 600, color: cor(soma(tot[l.id])) }}>{brl(soma(tot[l.id]))}</td><td className="num">{av(soma(tot[l.id]))}</td>
                    </tr>
                    {on && cats.map(([k, arr]) => (
                      <tr key={k}><td style={{ paddingLeft: 32, color: "var(--ink2)" }}>{k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}</td>
                        {meses.length > 1 && arr.map((v, i) => <td key={i} className="num" style={{ color: cor(v) }}>{brl(v)}</td>)}
                        <td className="num" style={{ color: cor(soma(arr)) }}>{brl(soma(arr))}</td><td className="num">{av(soma(arr))}</td></tr>
                    ))}
                    {l.total && (
                      <tr style={{ background: "var(--rel-soft)" }}>
                        <td style={{ fontWeight: 700 }}>{l.total.id} {l.total.nome}</td>
                        {meses.length > 1 && tot[l.total.id].map((v, i) => <td key={i} className="num" style={{ fontWeight: 700, color: cor(v) }}>{brl(v)}</td>)}
                        <td className="num" style={{ fontWeight: 700, color: cor(soma(tot[l.total.id])) }}>{brl(soma(tot[l.total.id]))}</td><td className="num" style={{ fontWeight: 700 }}>{av(soma(tot[l.total.id]))}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>Valores pela data de competência. Cada grupo do plano de contas cai numa linha do DRE (ajuste em Categorias financeiras › Editar grupo). Transferências entre contas ficam fora.</p>
    </div>
  );
}

// ── Inadimplentes ────────────────────────────────────────────────────────────
export function InadimplentesPage() {
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const [ps, setPs] = useState<ParcelaV[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [rodada, setRodada] = useState(0);
  const [baixa, setBaixa] = useState<ParcelaV | null>(null);
  const [detalhe, setDetalhe] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    parcelasPorVencimento("receber", "1900-01-01", somaDias(hoje(), -1))
      .then((r) => { if (vivo) setPs(r.filter((p) => p.saldo > 0 && p.situacao !== "desconsiderado")); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [rodada]);
  const grupos = useMemo(() => {
    const g: Record<string, ParcelaV[]> = {};
    for (const p of ps ?? []) (g[p.pessoa_id ?? "_sem"] ??= []).push(p);
    return Object.entries(g).map(([k, l]) => ({ k, nome: k === "_sem" ? "Sem cliente" : idx.pessoa[k]?.nome ?? "?", l, total: l.reduce((s, p) => s + p.saldo, 0) }))
      .filter((x) => !busca || semAcento(x.nome).includes(semAcento(busca))).sort((a, b) => b.total - a.total);
  }, [ps, idx, busca]);
  const total = grupos.reduce((s, g) => s + g.total, 0);
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  return (
    <div>
      <div className="stfv-barra">
        <input className="rel-input" style={{ maxWidth: 300 }} placeholder="Pesquisar pelo nome do cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span style={{ marginLeft: "auto", fontSize: 13 }}>Recupere seus lançamentos atrasados · Total: <b style={{ color: "var(--err-ink)" }}>R$ {brl(total)}</b> · {ps?.length ?? 0} parcela(s)</span>
      </div>
      {ps === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : !grupos.length ? <p style={{ color: "var(--ink3)" }}>Nenhuma conta a receber atrasada.</p> : grupos.map((g) => (
        <div key={g.k} className="rel-card" style={{ marginBottom: 10, overflow: "hidden" }}>
          <div style={{ display: "flex", justifyContent: "space-between", padding: "10px 14px", borderBottom: "1px solid var(--line)" }}>
            <b>{g.nome} <span style={{ fontWeight: 400, color: "var(--ink3)", fontSize: 12 }}>({g.l.length})</span></b>
            <b style={{ color: "var(--err-ink)" }}>R$ {brl(g.total)}</b>
          </div>
          <table className="stfv-tab">
            <thead><tr><th>Descrição</th><th>Vencimento</th><th>Dias de atraso</th><th className="num">Valor em aberto</th><th /></tr></thead>
            <tbody>{g.l.map((p) => (
              <tr key={p.id}>
                <td>{p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total} ` : ""}{p.descricao}</td>
                <td>{dataBR(p.vencimento)}</td>
                <td>{Math.round((deYmd(hoje()).getTime() - deYmd(p.vencimento).getTime()) / 86400000)}</td>
                <td className="num">{brl(p.saldo)}</td>
                <td style={{ whiteSpace: "nowrap" }}><Botao variante="fantasma" onClick={() => setBaixa(p)}>Informar recebimento</Botao><Botao variante="fantasma" onClick={() => setDetalhe(p.lancamento_id)}>Detalhes</Botao></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ))}
      {baixa && <BaixaModal parcela={baixa} onFechar={() => setBaixa(null)} onFeito={(m) => { avisar(m); setRodada((r) => r + 1); }} />}
      {detalhe && <DetalheModal lancId={detalhe} onFechar={() => setDetalhe(null)} onMudou={(m) => { avisar(m); setRodada((r) => r + 1); }} onEditar={() => avisar("Para editar, use Contas a receber.")} onClonar={() => avisar("Para clonar, use Contas a receber.")} />}
      {aviso}
    </div>
  );
}

