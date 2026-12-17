// src/fin-stfv/RelatoriosPages.tsx
// -----------------------------------------------------------------------------
// Fluxo de caixa (diário e mensal), DRE Gerencial e Inadimplentes (mapa §7.2,
// §7.3, §7.4 e §9.2).
// -----------------------------------------------------------------------------
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ParcelaV } from "./db";
import { brl, dataBR, deYmd, hoje, periodoDoMes, semAcento, somaDias, type Periodo } from "./fmt";
// (parcelasPorVencimento saiu: inadimplentes vêm de abertasAte)
import { abertasAte, fluxoDiario, fluxoMensal, type DiaFluxo, type FluxoMensal } from "./relatorios";
import { Botao, Multi, PeriodoFiltro, msgErro, useAviso, useCad, useIndices } from "./comp";
import { BaixaModal, DetalheModal } from "./Janelas";
import { baixarCsv } from "./csv";
import FluxoDetalhe from "./FluxoDetalhe";
import type { Alvo } from "./fluxoItens";
import { fimDoMes } from "./fluxoRegras";

const MES_CURTO = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const rotMes = (m: string) => `${MES_CURTO[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const cor = (v: number) => (v < 0 ? "var(--err-ink)" : undefined);

/** Valor do fluxo que abre o detalhe ao clicar (zerado não abre nada). */
function Valor({ v, onAbrir }: { v: number; onAbrir?: () => void }) {
  const zero = Math.abs(v) < 0.005;
  if (zero || !onAbrir) return <>{brl(zero ? 0 : v)}</>;
  return <button type="button" className="stfv-valor" title="Ver os lançamentos" onClick={(e) => { e.stopPropagation(); onAbrir(); }}>{brl(v)}</button>;
}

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
  const [alvo, setAlvo] = useState<Alvo | null>(null);
  const [rodada, setRodada] = useState(0);
  const h = hoje();
  useEffect(() => {
    let vivo = true; setDados(null);
    fluxoDiario(periodo.de, periodo.ate, contas, h).then((d) => { if (vivo) { setDados(d); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo, contas, h, rodada]);
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  if (!dados) return <p style={{ color: "var(--ink3)" }}>Calculando…</p>;
  const t = dados.dias.reduce((s, d) => ({ rec: s.rec + d.rec, pag: s.pag + d.pag, te: s.te + d.te, ts: s.ts + d.ts }), { rec: 0, pag: 0, te: 0, ts: 0 });
  const abrirDia = (d: string, tipo: Alvo["tipo"], nome: string, valor: number) => () => setAlvo({ titulo: `${nome} · ${dataBR(d)}`, de: d, ate: d, contas, modo: "dia", tipo, cats: null, valor });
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
        <table className="stfv-tab stfv-grade" style={{ minWidth: 720 }}>
          <thead><tr><th>Data</th><th className="num">Recebimentos</th><th className="num">Pagamentos</th><th className="num">Transferências (entrada)</th><th className="num">Transferências (saída)</th><th className="num">Saldo Final</th></tr></thead>
          <tbody>
            <tr className="tot"><td>Saldo inicial</td><td /><td /><td /><td /><td className="num" style={{ color: cor(dados.inicial) }}>{brl(dados.inicial)}</td></tr>
            {dados.dias.map((d) => (
              <tr key={d.data} className={d.data === h ? "grp" : undefined} style={d.data === h ? { fontWeight: 700 } : undefined}>
                <td>{dataBR(d.data)}{d.data === h ? " (hoje)" : ""}</td>
                <td className="num"><Valor v={d.rec} onAbrir={abrirDia(d.data, "receber", "Recebimentos", d.rec)} /></td><td className="num"><Valor v={d.pag} onAbrir={abrirDia(d.data, "pagar", "Pagamentos", -d.pag)} /></td>
                <td className="num"><Valor v={d.te} onAbrir={abrirDia(d.data, "te", "Transferências (entrada)", d.te)} /></td><td className="num"><Valor v={d.ts} onAbrir={abrirDia(d.data, "ts", "Transferências (saída)", -d.ts)} /></td>
                <td className="num" style={{ color: cor(d.saldo) }}>{brl(d.saldo)}</td>
              </tr>
            ))}
            <tr className="fim"><td>Total</td><td className="num">{brl(t.rec)}</td><td className="num">{brl(t.pag)}</td><td className="num">{brl(t.te)}</td><td className="num">{brl(t.ts)}</td><td className="num">{brl(dados.dias.at(-1)?.saldo ?? dados.inicial)}</td></tr>
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>Dias passados: valores baixados. Hoje: baixados + vencidos e vencendo hoje em aberto. Dias futuros: em aberto pelo vencimento. Clique num valor para ver os lançamentos.</p>
      {alvo && <FluxoDetalhe alvo={alvo} onFechar={() => setAlvo(null)} onMudou={() => setRodada((r) => r + 1)} />}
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
  const [alvo, setAlvo] = useState<Alvo | null>(null);
  const [rodada, setRodada] = useState(0);
  useEffect(() => {
    let vivo = true; setF(null);
    fluxoMensal(ano, contas).then((d) => { if (vivo) { setF(d); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [ano, contas, rodada]);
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
  /** Com `det`, cada valor (e o total da linha) abre os lançamentos que formam aquele número. */
  type Det = Pick<Alvo, "tipo" | "cats"> & { nome: string };
  const abrir = (det: Det | undefined, i: number | null, c: "prev" | "real", valor: number) => det && (() => setAlvo({
    titulo: `${det.nome} · ${i === null ? ano : rotMes(f.meses[i])} · ${c === "prev" ? "Previsto" : "Realizado"}`,
    de: i === null ? `${ano}-01-01` : `${f.meses[i]}-01`, ate: i === null ? `${ano}-12-31` : fimDoMes(f.meses[i]), contas, modo: c, tipo: det.tipo, cats: det.cats, valor,
  }));
  const celulas = (fn: (i: number, c: "prev" | "real") => number, negrito = false, det?: Det) => (
    <>
      {f.meses.map((_, i) => cols.map((c) => { const v = fn(i, c); return <td key={`${i}${c}`} className="num" style={{ color: cor(v), fontWeight: negrito ? 700 : undefined }}><Valor v={v} onAbrir={abrir(det, i, c, v)} /></td>; }))}
      {cols.map((c) => { const v = f.meses.reduce((s, _m, i) => s + fn(i, c), 0); return <td key={`t${c}`} className="num" style={{ fontWeight: 700, color: cor(v) }}><Valor v={v} onAbrir={abrir(det, null, c, v)} /></td>; })}
    </>
  );
  const blocoCats = (o: Record<string, { prev: number; real: number }[]>, sinal: 1 | -1, chave: string) => agrupar(o).map(([grupo, ks]) => {
    const id = `${chave}:${grupo}`;
    return (
      <Fragment key={id}>
        <tr className="grp" style={{ cursor: "pointer" }} onClick={() => setAberto((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
          <td style={{ paddingLeft: 24 }}>{aberto.has(id) ? "▾" : "▸"} {grupo}</td>{celulas((i, c) => sinal * somaCats(o, ks, i, c), false, { nome: grupo, tipo: sinal === 1 ? "receber" : "pagar", cats: ks })}
        </tr>
        {aberto.has(id) && ks.map((k) => <tr key={k} className="det"><td style={{ paddingLeft: 48, color: "var(--ink2)" }}>{k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}</td>{celulas((i, c) => sinal * o[k][i][c], false, { nome: k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome ?? "Categoria", tipo: sinal === 1 ? "receber" : "pagar", cats: [k] })}</tr>)}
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
        <table className="stfv-tab stfv-grade" style={{ minWidth: 1200 }}>
          <thead>
            <tr><th rowSpan={cols.length > 1 ? 2 : 1}>Fluxo de caixa {ano}</th>
              {f.meses.map((m) => <th key={m} colSpan={cols.length} className="num">{rotMes(m)}</th>)}<th colSpan={cols.length} className="num">Total</th></tr>
            {cols.length > 1 && <tr>{[...f.meses, "t"].map((m) => cols.map((c) => <th key={`${m}${c}`} className="num">{c === "prev" ? "Previsto" : "Realizado"}</th>))}</tr>}
          </thead>
          <tbody>
            <tr className="tot"><td>Saldo do Mês Anterior</td>{f.meses.map((_, i) => cols.map((c) => <td key={`${i}${c}`} className="num" style={{ color: cor(f.saldoAnterior[i][c]) }}>{brl(f.saldoAnterior[i][c])}</td>))}{cols.map((c) => <td key={c} />)}</tr>
            <tr className="tot"><td>Total de Recebimentos</td>{celulas((i, c) => totalLinha(f.rec, i, c), true, { nome: "Total de Recebimentos", tipo: "receber", cats: null })}</tr>
            {blocoCats(f.rec, 1, "rec")}
            <tr className="tot"><td>Total de Pagamentos</td>{celulas((i, c) => -totalLinha(f.pag, i, c), true, { nome: "Total de Pagamentos", tipo: "pagar", cats: null })}</tr>
            {blocoCats(f.pag, -1, "pag")}
            <tr className="tot"><td>Geração de Caixa do Período</td>{celulas(geracao, true)}</tr>
            <tr className="tot"><td>Total de Transferências</td>{celulas((i, c) => f.te[i][c] - f.ts[i][c], true, { nome: "Transferências", tipo: "transf", cats: null })}</tr>
            <tr className="det"><td style={{ paddingLeft: 24 }}>Transferência de Entrada</td>{celulas((i, c) => f.te[i][c], false, { nome: "Transferência de Entrada", tipo: "te", cats: null })}</tr>
            <tr className="det"><td style={{ paddingLeft: 24 }}>Transferência de Saída</td>{celulas((i, c) => -f.ts[i][c], false, { nome: "Transferência de Saída", tipo: "ts", cats: null })}</tr>
            <tr className="fim"><td>Saldo Final de Caixa</td>{f.meses.map((_, i) => cols.map((c) => <td key={`${i}${c}`} className="num" style={{ fontWeight: 700, color: cor(saldoFinal(i, c)) }}>{brl(saldoFinal(i, c))}</td>))}{cols.map((c) => <td key={c} />)}</tr>
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>Previsto = todos os lançamentos pelo vencimento. Realizado = baixas pela data do pagamento/recebimento. Clique num grupo para ver as categorias e num valor para ver os lançamentos.</p>
      {alvo && <FluxoDetalhe alvo={alvo} onFechar={() => setAlvo(null)} onMudou={() => setRodada((r) => r + 1)} />}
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
    abertasAte(somaDias(hoje(), -1)) // 12/12: só as em aberto, direto do banco
      .then((r) => { if (vivo) setPs(r.filter((p) => p.tipo === "receber")); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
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

