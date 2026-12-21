// src/fin-stfv/AnalisesPages.tsx
// -----------------------------------------------------------------------------
// Relatórios (mapa §7.1): página "Relatórios" com os grupos do Conta Azul, os 4
// tipos de DRE (Gerencial, com análise vertical e horizontal, por centros de
// custo e Visão de caixa) e as análises financeiras (por categoria, por centro,
// pagamentos, recebimentos, posição por cliente/fornecedor, relações e gráficos).
// -----------------------------------------------------------------------------
import { Fragment, useEffect, useMemo, useState } from "react";
import { brl, dataBR, hoje, periodoDoMes, type Periodo } from "./fmt";
import { LINHAS_DRE, dreDeItens, itens, mesesEntre, totaisDre, type Item, type Regime } from "./relatorios";
import { Botao, Multi, PeriodoFiltro, msgErro, useCad, useIndices } from "./comp";
import { baixarCsv } from "./csv";

const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const rotMes = (m: string) => `${MES[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;
const cor = (v: number) => (v < 0 ? "var(--err-ink)" : undefined);
const pct = (v: number, b: number) => (b ? `${((v / b) * 100).toFixed(1).replace(".", ",")}%` : "—");
const ir = (t: string) => { window.location.hash = `#financeiro-stfv/${t}`; };

// ── Página "Relatórios" ──────────────────────────────────────────────────────
export const RELATORIOS: { grupo: string; itens: { id: string; nome: string }[] }[] = [
  { grupo: "DRE", itens: [
    { id: "resultado", nome: "DRE: competência (mês da venda) e caixa" }, { id: "dre", nome: "DRE Gerencial" }, { id: "dre-avah", nome: "DRE com análise vertical e horizontal" }, { id: "dre-centros", nome: "DRE por centros de custo" },
  ] },
  { grupo: "Fluxo de caixa", itens: [{ id: "fluxo", nome: "Fluxo de caixa diário e mensal" }] },
  { grupo: "Visão de caixa (antigo DRE caixa)", itens: [
    { id: "dre-caixa", nome: "Análise de resultados por mês: visão caixa" }, { id: "dre-caixa-centros", nome: "Análise de resultados por centro de custo: visão caixa" },
  ] },
  { grupo: "Análise financeira", itens: [
    { id: "rel-pagamentos", nome: "Análise de pagamentos" }, { id: "rel-recebimentos", nome: "Análise de recebimentos" }, { id: "inadimplentes", nome: "Análise de inadimplentes" },
    { id: "rel-categorias", nome: "Análise por categorias" }, { id: "rel-centros", nome: "Análise por centros de custo" },
    { id: "rel-graf-desp", nome: "Gráfico de despesas por categoria" }, { id: "rel-graf-rec", nome: "Gráfico de receitas por categoria" },
    { id: "rel-graf-venc", nome: "Gráfico de receitas e despesas por vencimento" }, { id: "rel-centro-mes", nome: "Gráfico de saldo mensal por centro de custo" },
    { id: "rel-posicao", nome: "Posição de contas por cliente/fornecedor" }, { id: "rel-relacao", nome: "Relação de contas a receber/pagar" }, { id: "rel-caixa", nome: "Relação de lançamentos no caixa" },
  ] },
];
export function RelatoriosHub() {
  return (
    <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))" }}>
      {RELATORIOS.map((g) => (
        <div key={g.grupo} className="rel-card" style={{ padding: 16 }}>
          <b style={{ fontSize: 14 }}>{g.grupo}</b>
          <ul style={{ listStyle: "none", padding: 0, margin: "8px 0 0" }}>
            {g.itens.map((i) => <li key={i.id}><button type="button" onClick={() => ir(i.id)} style={{ color: "var(--rel-ink)", fontSize: 13.5, padding: "5px 0", textAlign: "left" }}>{i.nome}</button></li>)}
          </ul>
        </div>
      ))}
    </div>
  );
}

function useItens(regime: Regime, periodo: Periodo) {
  const [d, setD] = useState<Item[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true; setD(null);
    const de = periodo.atalho === "tudo" ? `${Number(hoje().slice(0, 4)) - 2}-01-01` : periodo.de;
    const ate = periodo.atalho === "tudo" ? `${Number(hoje().slice(0, 4)) + 1}-12-31` : periodo.ate;
    itens(regime, de, ate).then((r) => { if (vivo) { setD(r); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [regime, periodo]);
  return { d, erro };
}

// ── DRE (4 variantes) ────────────────────────────────────────────────────────
export function DrePage({ variante }: { variante: "gerencial" | "avah" | "centros" | "caixa" | "caixa-centros" }) {
  const cad = useCad();
  const idx = useIndices();
  const caixa = variante === "caixa" || variante === "caixa-centros";
  const porCentro = variante === "centros" || variante === "caixa-centros";
  const [periodo, setPeriodo] = useState<Periodo>(() => (variante === "avah" ? { atalho: "ano", de: `${hoje().slice(0, 4)}-01-01`, ate: `${hoje().slice(0, 4)}-12-31` } : periodoDoMes(hoje())));
  const [centros, setCentros] = useState<string[]>([]);
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  const { d: its, erro } = useItens(caixa ? "caixa" : "competencia", periodo);
  const colunas = useMemo(() => {
    if (!its) return [];
    if (!porCentro) return mesesEntre(periodo.atalho === "tudo" ? (its.map((i) => i.data).sort()[0] ?? hoje()) : periodo.de, periodo.atalho === "tudo" ? hoje() : periodo.ate);
    const usados = new Set(its.map((i) => i.centro ?? "_sem"));
    return [...cad.centros.filter((c) => usados.has(c.id)).map((c) => c.id), ...(usados.has("_sem") ? ["_sem"] : [])];
  }, [its, porCentro, periodo, cad.centros]);
  const d = useMemo(() => (its ? dreDeItens(its.filter((i) => !centros.length || centros.includes(i.centro ?? "")), colunas, (i) => (porCentro ? i.centro ?? "_sem" : i.data.slice(0, 7)), cad.categorias) : null), [its, colunas, porCentro, centros, cad.categorias]);
  const tot = useMemo(() => (d ? totaisDre(d) : null), [d]);
  const soma = (a: number[]) => a.reduce((s, v) => s + v, 0);
  const base = tot ? soma(tot["01T"]) : 0;
  const rotCol = (c: string) => (porCentro ? (c === "_sem" ? "Sem centro" : `${idx.centro[c]?.codigo ? idx.centro[c].codigo + " " : ""}${idx.centro[c]?.nome ?? ""}`) : rotMes(c));
  const ah = variante === "avah";
  const celulasLinha = (arr: number[], negrito: boolean) => arr.map((v, i) => (
    <Fragment key={i}>
      <td className="num" style={{ color: cor(v), fontWeight: negrito ? 700 : undefined }}>{brl(v)}</td>
      {ah && <td className="num" style={{ color: "var(--ink3)", fontSize: 12 }}>{i === 0 || !arr[i - 1] ? "—" : pct(v - arr[i - 1], Math.abs(arr[i - 1]))}</td>}
    </Fragment>
  ));
  const exportar = () => {
    if (!d || !tot) return;
    const linhas: (string | number)[][] = [];
    for (const l of LINHAS_DRE) {
      linhas.push([`${l.id} ${l.nome}`, ...tot[l.id].map(brl), brl(soma(tot[l.id]))]);
      for (const [k, arr] of Object.entries(d.linhas[l.id] ?? {})) linhas.push([`   ${k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}`, ...arr.map(brl), brl(soma(arr))]);
      if (l.total) linhas.push([`${l.total.id} ${l.total.nome}`, ...tot[l.total.id].map(brl), brl(soma(tot[l.total.id]))]);
    }
    baixarCsv(`dre-${variante}-${periodo.de}.csv`, ["Categoria", ...colunas.map(rotCol), "Total"], linhas);
  };
  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>;
  const varias = colunas.length > 1;
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="fantasma" onClick={() => ir("relatorios")}>‹ Relatórios</Botao>
        <PeriodoFiltro rotulo={caixa ? "Data do pagamento" : "Competência"} valor={periodo} onChange={setPeriodo} />
        {!porCentro && <Multi rotulo="Centro de custo" opcoes={cad.centros.map((c) => ({ id: c.id, rotulo: `${c.codigo ? c.codigo + " " : ""}${c.nome}` }))} valor={centros} onChange={setCentros} />}
        <Botao onClick={exportar} disabled={!d}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
      </div>
      {!d || !tot ? <p style={{ color: "var(--ink3)" }}>Calculando…</p> : (
        <div className="rel-card" style={{ overflowX: "auto" }}>
          <table className="stfv-tab stfv-grade" style={{ minWidth: 640 }}>
            <thead><tr><th>Categoria</th>{varias && colunas.map((c) => <Fragment key={c}><th className="num">{rotCol(c)}</th>{ah && <th className="num">AH %</th>}</Fragment>)}<th className="num">{varias ? "Total" : rotCol(colunas[0] ?? hoje().slice(0, 7))}</th><th className="num">AV %</th></tr></thead>
            <tbody>
              {LINHAS_DRE.map((l) => {
                const cats = Object.entries(d.linhas[l.id] ?? {}).sort((a, b) => Math.abs(soma(b[1])) - Math.abs(soma(a[1])));
                const on = aberto.has(l.id);
                return (
                  <Fragment key={l.id}>
                    <tr className="grp" style={{ cursor: cats.length ? "pointer" : undefined }} onClick={() => setAberto((s) => { const n = new Set(s); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })}>
                      <td style={{ fontWeight: 600 }}>{cats.length ? (on ? "▾ " : "▸ ") : ""}{l.id} {l.nome}</td>
                      {varias && celulasLinha(tot[l.id], false)}
                      <td className="num" style={{ fontWeight: 600, color: cor(soma(tot[l.id])) }}>{brl(soma(tot[l.id]))}</td><td className="num">{pct(soma(tot[l.id]), base)}</td>
                    </tr>
                    {on && cats.map(([k, arr]) => (
                      <tr key={k} className="det"><td style={{ paddingLeft: 32 }}>{k === "_sem" ? "Sem categoria" : idx.cat[k]?.nome}</td>
                        {varias && celulasLinha(arr, false)}
                        <td className="num" style={{ color: cor(soma(arr)) }}>{brl(soma(arr))}</td><td className="num">{pct(soma(arr), base)}</td></tr>
                    ))}
                    {l.total && (
                      <tr className="tot">
                        <td style={{ fontWeight: 700 }}>{l.total.id} {l.total.nome}</td>
                        {varias && celulasLinha(tot[l.total.id], true)}
                        <td className="num" style={{ fontWeight: 700, color: cor(soma(tot[l.total.id])) }}>{brl(soma(tot[l.total.id]))}</td><td className="num" style={{ fontWeight: 700 }}>{pct(soma(tot[l.total.id]), base)}</td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>
        {caixa ? "Visão de caixa: valores pela data do pagamento/recebimento (com juros, multa e desconto)." : "Valores pela data de competência."} AV % = participação sobre a Receita Bruta{ah ? "; AH % = variação sobre a coluna anterior" : ""}. A linha do DRE de cada grupo se ajusta em Categorias financeiras › Editar. Transferências entre contas ficam fora.
      </p>
    </div>
  );
}

// ── Análises financeiras ─────────────────────────────────────────────────────
type Agrupar = "categoria" | "centro" | "pessoa" | "mes" | "lista";
interface Config { titulo: string; regime: Regime; tipo: "pagar" | "receber" | "ambos"; agrupar: Agrupar; medida: "valor" | "aberto"; grafico?: boolean }
export const ANALISES: Record<string, Config> = {
  "rel-pagamentos": { titulo: "Análise de pagamentos", regime: "caixa", tipo: "pagar", agrupar: "categoria", medida: "valor" },
  "rel-recebimentos": { titulo: "Análise de recebimentos", regime: "caixa", tipo: "receber", agrupar: "categoria", medida: "valor" },
  "rel-categorias": { titulo: "Análise por categorias", regime: "competencia", tipo: "ambos", agrupar: "categoria", medida: "valor" },
  "rel-centros": { titulo: "Análise por centros de custo", regime: "competencia", tipo: "ambos", agrupar: "centro", medida: "valor" },
  "rel-graf-desp": { titulo: "Gráfico de despesas por categoria", regime: "competencia", tipo: "pagar", agrupar: "categoria", medida: "valor", grafico: true },
  "rel-graf-rec": { titulo: "Gráfico de receitas por categoria", regime: "competencia", tipo: "receber", agrupar: "categoria", medida: "valor", grafico: true },
  "rel-graf-venc": { titulo: "Gráfico de receitas e despesas por vencimento", regime: "vencimento", tipo: "ambos", agrupar: "mes", medida: "valor", grafico: true },
  "rel-centro-mes": { titulo: "Gráfico de saldo mensal por centro de custo", regime: "caixa", tipo: "ambos", agrupar: "centro", medida: "valor", grafico: true },
  "rel-posicao": { titulo: "Posição de contas por cliente/fornecedor", regime: "vencimento", tipo: "ambos", agrupar: "pessoa", medida: "aberto" },
  "rel-relacao": { titulo: "Relação de contas a receber/pagar", regime: "vencimento", tipo: "ambos", agrupar: "lista", medida: "valor" },
  "rel-caixa": { titulo: "Relação de lançamentos no caixa", regime: "caixa", tipo: "ambos", agrupar: "lista", medida: "valor" },
};

export function AnalisePage({ id }: { id: string }) {
  const cfg = ANALISES[id];
  const idx = useIndices();
  const cad = useCad();
  const [periodo, setPeriodo] = useState<Periodo>(() => (cfg.agrupar === "mes" ? { atalho: "ano", de: `${hoje().slice(0, 4)}-01-01`, ate: `${hoje().slice(0, 4)}-12-31` } : periodoDoMes(hoje())));
  const [tipo, setTipo] = useState(cfg.tipo);
  const [contas, setContas] = useState<string[]>([]);
  const { d, erro } = useItens(cfg.regime, periodo);
  useEffect(() => { setTipo(cfg.tipo); }, [cfg.tipo]);
  const filtrados = useMemo(() => (d ?? []).filter((i) => (tipo === "ambos" || i.tipo === tipo) && (!contas.length || contas.includes(i.conta ?? "")) && (cfg.medida !== "aberto" || i.aberto > 0.004)), [d, tipo, contas, cfg.medida]);
  const nomeGrupo = (i: Item): string => {
    switch (cfg.agrupar) {
      case "categoria": return i.categoria ? idx.cat[i.categoria]?.nome ?? "?" : "Sem categoria";
      case "centro": return i.centro ? `${idx.centro[i.centro]?.codigo ? idx.centro[i.centro].codigo + " " : ""}${idx.centro[i.centro]?.nome ?? "?"}` : "Sem centro de custo";
      case "pessoa": return i.pessoa ? idx.pessoa[i.pessoa]?.nome ?? "?" : "Sem cliente/fornecedor";
      case "mes": return rotMes(i.data.slice(0, 7));
      default: return "";
    }
  };
  const grupos = useMemo(() => {
    const g = new Map<string, { rec: number; pag: number; chave: string }>();
    for (const i of filtrados) {
      const k = nomeGrupo(i);
      const x = g.get(k) ?? { rec: 0, pag: 0, chave: cfg.agrupar === "mes" ? i.data.slice(0, 7) : k };
      const v = cfg.medida === "aberto" ? i.aberto : i.valor;
      if (i.tipo === "receber") x.rec += v; else x.pag += v;
      g.set(k, x);
    }
    const arr = [...g.entries()].map(([nome, x]) => ({ nome, ...x, liq: x.rec - x.pag }));
    return cfg.agrupar === "mes" ? arr.sort((a, b) => a.chave.localeCompare(b.chave)) : arr.sort((a, b) => Math.abs(b.rec + b.pag) - Math.abs(a.rec + a.pag));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrados, cfg, idx]);
  const totRec = grupos.reduce((s, g) => s + g.rec, 0), totPag = grupos.reduce((s, g) => s + g.pag, 0);
  const max = Math.max(1, ...grupos.map((g) => Math.max(g.rec, g.pag)));
  const mostraRec = tipo !== "pagar", mostraPag = tipo !== "receber";
  const exportar = () => {
    if (cfg.agrupar === "lista") baixarCsv(`${id}.csv`, ["Data", "Tipo", "Descrição", "Categoria", "Centro de custo", "Cliente/Fornecedor", "Conta", "Situação", "Valor", "Em aberto"],
      filtrados.map((i) => [dataBR(i.data), i.tipo === "receber" ? "Receita" : "Despesa", i.descricao, i.categoria ? idx.cat[i.categoria]?.nome ?? "" : "", i.centro ? idx.centro[i.centro]?.nome ?? "" : "", i.pessoa ? idx.pessoa[i.pessoa]?.nome ?? "" : "", i.conta ? idx.conta[i.conta]?.nome ?? "" : "", i.situacao ?? (cfg.regime === "caixa" ? "realizado" : ""), brl(i.valor), brl(i.aberto)]));
    else baixarCsv(`${id}.csv`, ["Grupo", ...(mostraRec ? ["Receitas"] : []), ...(mostraPag ? ["Despesas"] : []), ...(mostraRec && mostraPag ? ["Resultado"] : [])],
      grupos.map((g) => [g.nome, ...(mostraRec ? [brl(g.rec)] : []), ...(mostraPag ? [brl(g.pag)] : []), ...(mostraRec && mostraPag ? [brl(g.liq)] : [])]));
  };
  const rotPeriodo = cfg.regime === "caixa" ? "Data do pagamento" : cfg.regime === "vencimento" ? "Vencimento" : "Competência";
  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="fantasma" onClick={() => ir("relatorios")}>‹ Relatórios</Botao>
        <PeriodoFiltro rotulo={rotPeriodo} valor={periodo} onChange={setPeriodo} />
        {cfg.tipo === "ambos" && (
          <div className="qs-seg" role="tablist">
            <button type="button" role="tab" aria-selected={tipo === "ambos"} onClick={() => setTipo("ambos")}>Receitas e despesas</button>
            <button type="button" role="tab" aria-selected={tipo === "receber"} onClick={() => setTipo("receber")}>Receitas</button>
            <button type="button" role="tab" aria-selected={tipo === "pagar"} onClick={() => setTipo("pagar")}>Despesas</button>
          </div>
        )}
        {cfg.regime !== "competencia" && <Multi rotulo="Conta" opcoes={cad.contas.map((c) => ({ id: c.id, rotulo: c.nome }))} valor={contas} onChange={setContas} />}
        <Botao onClick={exportar} disabled={!d}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
      </div>
      {erro ? <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p> : !d ? <p style={{ color: "var(--ink3)" }}>Calculando…</p> : cfg.agrupar === "lista" ? (
        <div className="rel-card" style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 820 }}>
            <thead><tr><th>Data</th><th>Descrição</th><th>Categoria</th><th>Cliente/Fornecedor</th><th>Conta</th>{cfg.regime === "vencimento" && <th>Situação</th>}<th className="num">Valor</th>{cfg.regime === "vencimento" && <th className="num">Em aberto</th>}</tr></thead>
            <tbody>
              {!filtrados.length && <tr><td colSpan={8} style={{ color: "var(--ink3)", padding: 20, textAlign: "center" }}>Nada no período.</td></tr>}
              {[...filtrados].sort((a, b) => a.data.localeCompare(b.data)).map((i, n) => (
                <tr key={n}><td>{dataBR(i.data)}</td><td>{i.descricao}</td><td>{i.categoria ? idx.cat[i.categoria]?.nome : "—"}</td><td>{i.pessoa ? idx.pessoa[i.pessoa]?.nome : "—"}</td><td>{i.conta ? idx.conta[i.conta]?.nome : "—"}</td>
                  {cfg.regime === "vencimento" && <td>{i.situacao}</td>}
                  <td className="num" style={{ color: i.tipo === "pagar" ? "var(--err-ink)" : undefined }}>{brl(i.tipo === "pagar" ? -i.valor : i.valor)}</td>
                  {cfg.regime === "vencimento" && <td className="num">{brl(i.aberto)}</td>}</tr>
              ))}
            </tbody>
          </table>
          <div className="stfv-rod"><span>Receitas: <b>{brl(totRec)}</b></span><span>Despesas: <b>{brl(totPag)}</b></span><span>Resultado: <b style={{ color: cor(totRec - totPag) }}>{brl(totRec - totPag)}</b></span></div>
        </div>
      ) : (
        <div className="rel-card" style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 640 }}>
            <thead><tr><th>{cfg.agrupar === "categoria" ? "Categoria" : cfg.agrupar === "centro" ? "Centro de custo" : cfg.agrupar === "pessoa" ? "Cliente/Fornecedor" : "Mês"}</th>
              {cfg.grafico && <th style={{ width: "35%" }} />}
              {mostraRec && <th className="num">{cfg.medida === "aberto" ? "A receber" : "Receitas"}</th>}{mostraPag && <th className="num">{cfg.medida === "aberto" ? "A pagar" : "Despesas"}</th>}
              {mostraRec && mostraPag && <th className="num">{cfg.medida === "aberto" ? "Saldo" : "Resultado"}</th>}<th className="num">%</th></tr></thead>
            <tbody>
              {!grupos.length && <tr><td colSpan={6} style={{ color: "var(--ink3)", padding: 20, textAlign: "center" }}>Nada no período.</td></tr>}
              {grupos.map((g) => (
                <tr key={g.nome}>
                  <td>{g.nome}</td>
                  {cfg.grafico && (
                    <td><div style={{ display: "grid", gap: 2 }}>
                      {mostraRec && <div style={{ height: 8, width: `${(g.rec / max) * 100}%`, background: "var(--green, #15803D)", borderRadius: 3 }} />}
                      {mostraPag && <div style={{ height: 8, width: `${(g.pag / max) * 100}%`, background: "var(--err-ink)", borderRadius: 3 }} />}
                    </div></td>
                  )}
                  {mostraRec && <td className="num">{brl(g.rec)}</td>}{mostraPag && <td className="num">{brl(g.pag)}</td>}
                  {mostraRec && mostraPag && <td className="num" style={{ color: cor(g.liq), fontWeight: 600 }}>{brl(g.liq)}</td>}
                  <td className="num" style={{ color: "var(--ink3)" }}>{pct(tipo === "pagar" ? g.pag : tipo === "receber" ? g.rec : g.rec + g.pag, tipo === "pagar" ? totPag : tipo === "receber" ? totRec : totRec + totPag)}</td>
                </tr>
              ))}
              <tr style={{ fontWeight: 700 }}><td>Total</td>{cfg.grafico && <td />}{mostraRec && <td className="num">{brl(totRec)}</td>}{mostraPag && <td className="num">{brl(totPag)}</td>}{mostraRec && mostraPag && <td className="num" style={{ color: cor(totRec - totPag) }}>{brl(totRec - totPag)}</td>}<td /></tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
