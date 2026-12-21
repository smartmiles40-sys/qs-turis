// src/fin-stfv/DreModelosPage.tsx
// -----------------------------------------------------------------------------
// Relatórios › DRE: competência × caixa (21/12/2026).
//  • Competência: venda do QS pelo mês da venda; imposto e custo pela premissa de
//    cada produto (margem média e imposto médio); despesas pelo mês de competência.
//  • Caixa: o que entrou e saiu pela data do pagamento.
//  • Premissas: margem média e imposto médio por produto (só o dono altera).
// Contas em ./dreModelo.ts (puras, com teste).
// -----------------------------------------------------------------------------
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { fin, ok } from "./db";
import { brl, hoje, somaDias, type Periodo } from "./fmt";
import { Botao, PeriodoFiltro, msgErro, useCad, useIndices } from "./comp";
import { dreDeItens, itens, mesesEntre } from "./relatorios";
import { PRODUTOS, dreCaixa, dreCompetencia, receitaPorProduto, rotuloProduto, type LinhaDre, type Premissa, type VendaDre } from "./dreModelo";
import { baixarCsv } from "./csv";

const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const rotMes = (m: string) => `${MES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
const pctTxt = (v: number) => `${(v * 100).toFixed(1).replace(".", ",")}%`;
const cor = (v: number) => (v < 0 ? "var(--err-ink)" : undefined);
const somar = (a: number[]) => a.reduce((s, v) => s + v, 0);

type Aba = "competencia" | "caixa" | "premissas";

/** Vendas reservadas/consolidadas do QS, pela data da venda (data informada, senão reserva, senão lançamento). */
async function vendasDoQs(de: string, ate: string): Promise<VendaDre[]> {
  type V = { id: string; valor_total: number | null; criado_em: string; reservada_em: string | null; data_venda_realizada: string | null };
  const vs: V[] = [];
  // Busca com folga: a venda pode ter sido lançada dias depois de fechada.
  for (let a = 0; ; a += 1000) {
    const { data, error } = await supabase.from("qs_vendas")
      .select("id,valor_total,criado_em,reservada_em,data_venda_realizada")
      .in("estado", ["reservada", "consolidada"])
      .gte("criado_em", `${somaDias(de, -45)}T00:00:00-03:00`).lte("criado_em", `${somaDias(ate, 60)}T23:59:59-03:00`)
      .order("criado_em").order("id").range(a, a + 999);
    if (error) throw new Error(error.message);
    vs.push(...((data ?? []) as V[]));
    if (!data || data.length < 1000) break;
  }
  const dia = (ts: string) => new Date(ts).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const comData = vs.map((v) => ({ ...v, data: v.data_venda_realizada ?? dia(v.reservada_em ?? v.criado_em) }))
    .filter((v) => v.data >= de && v.data <= ate);
  const ids = comData.map((v) => v.id);
  const itensPor: Record<string, { tipo: string; valor: number | null }[]> = {};
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase.from("qs_venda_itens").select("venda_id,tipo,valor,status").in("venda_id", ids.slice(i, i + 150));
    if (error) throw new Error(error.message);
    for (const it of (data ?? []) as { venda_id: string; tipo: string; valor: number | null; status: string }[]) {
      if (it.status === "cancelado") continue;
      (itensPor[it.venda_id] ??= []).push({ tipo: it.tipo, valor: it.valor == null ? null : Number(it.valor) });
    }
  }
  return comData.map((v) => ({ id: v.id, data: v.data, valor_total: v.valor_total == null ? null : Number(v.valor_total), itens: itensPor[v.id] ?? [] }));
}

async function lerPremissas(): Promise<Premissa[] | null> {
  const { data, error } = await fin.from("stfv_dre_premissas").select("produto,margem,imposto");
  if (error) return null; // tabela ainda não criada
  return ((data ?? []) as Premissa[]).map((p) => ({ produto: p.produto, margem: p.margem == null ? null : Number(p.margem), imposto: p.imposto == null ? null : Number(p.imposto) }));
}

export default function DreModelosPage({ dono }: { dono: boolean }) {
  const cad = useCad();
  const idx = useIndices();
  const [aba, setAba] = useState<Aba>("competencia");
  const [periodo, setPeriodo] = useState<Periodo>(() => ({ atalho: "ano", de: `${hoje().slice(0, 4)}-01-01`, ate: `${hoje().slice(0, 4)}-12-31` }));
  const [premissas, setPremissas] = useState<Premissa[] | null | undefined>(undefined);
  const [rodadaPrem, setRodadaPrem] = useState(0);
  const [comp, setComp] = useState<{ vendas: VendaDre[]; desp: Awaited<ReturnType<typeof itens>> } | null>(null);
  const [caixa, setCaixa] = useState<Awaited<ReturnType<typeof itens>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const de = periodo.atalho === "tudo" ? `${Number(hoje().slice(0, 4)) - 2}-01-01` : periodo.de;
  const ate = periodo.atalho === "tudo" ? `${hoje().slice(0, 4)}-12-31` : periodo.ate;
  const meses = useMemo(() => mesesEntre(de, ate), [de, ate]);

  useEffect(() => { void lerPremissas().then(setPremissas); }, [rodadaPrem]);
  useEffect(() => {
    if (aba !== "competencia") return;
    let vivo = true; setComp(null); setErro(null);
    Promise.all([vendasDoQs(de, ate), itens("competencia", de, ate)])
      .then(([vendas, desp]) => { if (vivo) setComp({ vendas, desp }); })
      .catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [aba, de, ate]);
  useEffect(() => {
    if (aba !== "caixa") return;
    let vivo = true; setCaixa(null); setErro(null);
    itens("caixa", de, ate).then((x) => { if (vivo) setCaixa(x); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [aba, de, ate]);

  const nomeCat = (id: string) => idx.cat[id]?.nome ?? "—";
  const resComp = useMemo(() => {
    if (!comp) return null;
    const d = dreDeItens(comp.desp, meses, (i) => i.data.slice(0, 7), cad.categorias);
    const r = dreCompetencia({ meses, receita: receitaPorProduto(comp.vendas, meses), premissas: premissas ?? [], despesas: d, nomeCategoria: nomeCat });
    const ref = (l: string) => somar(meses.map((_, i) => Object.values(d.linhas[l] ?? {}).reduce((s, arr) => s + arr[i], 0)));
    return { ...r, qtdVendas: comp.vendas.length, lancado02: ref("02"), lancado03: ref("03"), receitaLancada01: ref("01") };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comp, meses, premissas, cad.categorias]);
  const resCaixa = useMemo(() => (caixa ? dreCaixa({ meses, linhas: dreDeItens(caixa, meses, (i) => i.data.slice(0, 7), cad.categorias).linhas, nomeCategoria: nomeCat }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [caixa, meses, cad.categorias]);

  return (
    <div>
      <div className="mvb-abas" role="tablist" style={{ marginTop: 0 }}>
        <button type="button" role="tab" data-on={aba === "competencia" ? "1" : undefined} onClick={() => setAba("competencia")}>DRE por competência</button>
        <button type="button" role="tab" data-on={aba === "caixa" ? "1" : undefined} onClick={() => setAba("caixa")}>DRE visão caixa</button>
        <button type="button" role="tab" data-on={aba === "premissas" ? "1" : undefined} onClick={() => setAba("premissas")}>Margem e imposto por produto</button>
      </div>

      {aba !== "premissas" && (
        <div className="stfv-barra">
          <PeriodoFiltro rotulo={aba === "caixa" ? "Data do pagamento" : "Mês da venda / despesa"} valor={periodo} onChange={setPeriodo} />
        </div>
      )}
      {erro && <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>}

      {aba === "competencia" && !erro && (!resComp ? <p style={{ color: "var(--ink3)" }}>Calculando…</p> : (
        <>
          {premissas === null && (
            <Aviso>Falta criar a tabela de premissas no banco do Financeiro. Sem ela, imposto e custo ficam zerados.</Aviso>
          )}
          {premissas !== null && resComp.semPremissa.length > 0 && somar(resComp.receitaSemPremissa) > 0 && (
            <Aviso>
              Sem margem ou imposto definido: {resComp.semPremissa.map(rotuloProduto).join(", ")} ({brl(somar(resComp.receitaSemPremissa))} de venda).
              O custo e o imposto dessas vendas estão zerados. Preencha em “Margem e imposto por produto”.
            </Aviso>
          )}
          <TabelaDre linhas={resComp.linhas} meses={meses} base="rb" arquivo={`dre-competencia-${de}`} />
          <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8, lineHeight: 1.6 }}>
            Receita: {resComp.qtdVendas} vendas do QS (reservadas e consolidadas) pelo mês da venda. Imposto e custo do serviço: receita de cada produto × imposto médio e × (1 − margem média).
            Despesas: lançamentos do Financeiro pela data de competência (linhas 04 a 07 do plano de contas).
            Para não contar duas vezes, os custos e impostos lançados no Financeiro não entram aqui. No período eles somam
            {" "}{brl(resComp.lancado03)} (custos) e {brl(resComp.lancado02)} (impostos e deduções), só para conferência.
          </p>
        </>
      ))}

      {aba === "caixa" && !erro && (!resCaixa ? <p style={{ color: "var(--ink3)" }}>Calculando…</p> : (
        <>
          <TabelaDre linhas={resCaixa} meses={meses} base="rec" arquivo={`dre-caixa-${de}`} />
          <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 8 }}>
            Tudo pela data em que o dinheiro entrou ou saiu (com juros, multa e desconto). Transferências entre contas ficam fora. A linha de cada categoria se ajusta em Categorias financeiras.
          </p>
        </>
      ))}

      {aba === "premissas" && <Premissas premissas={premissas} dono={dono} onSalvo={() => setRodadaPrem((r) => r + 1)} />}
    </div>
  );
}

function Aviso({ children }: { children: ReactNode }) {
  return <div role="status" className="rel-card" style={{ padding: "10px 14px", marginBottom: 10, fontSize: 13, background: "var(--warn-bg)", color: "var(--warn-ink)", border: "1px solid var(--warn-line)" }}>{children}</div>;
}

function TabelaDre({ linhas, meses, base, arquivo }: { linhas: LinhaDre[]; meses: string[]; base: string; arquivo: string }) {
  const [aberto, setAberto] = useState<Set<string>>(new Set());
  const porId = Object.fromEntries(linhas.map((l) => [l.id, l]));
  const totalBase = somar(porId[base]?.valores ?? []);
  const totalDe = (l: LinhaDre) => (l.tipo === "pct" && l.razao ? (somar(porId[l.razao[1]].valores) ? somar(porId[l.razao[0]].valores) / somar(porId[l.razao[1]].valores) : 0) : somar(l.valores));
  const fmt = (l: LinhaDre, v: number) => (l.tipo === "pct" ? pctTxt(v) : brl(v));
  const av = (l: LinhaDre) => (l.tipo === "pct" || !totalBase ? "" : pctTxt(totalDe(l) / totalBase));
  const varias = meses.length > 1;
  const exportar = () => {
    const out: (string | number)[][] = [];
    for (const l of linhas) {
      out.push([l.nome, ...l.valores.map((v) => fmt(l, v)), fmt(l, totalDe(l))]);
      for (const d of l.detalhe ?? []) out.push([`   ${d.nome}`, ...d.valores.map(brl), brl(somar(d.valores))]);
    }
    baixarCsv(`${arquivo}.csv`, ["Linha", ...meses.map(rotMes), "Total"], out);
  };
  return (
    <>
      <div className="rel-card" style={{ overflowX: "auto" }}>
        <table className="stfv-tab stfv-grade" style={{ minWidth: 640 }}>
          <thead><tr><th>Linha</th>{varias && meses.map((m) => <th key={m} className="num">{rotMes(m)}</th>)}<th className="num">{varias ? "Total" : rotMes(meses[0] ?? hoje().slice(0, 7))}</th><th className="num">% da receita</th></tr></thead>
          <tbody>
            {linhas.map((l) => {
              const det = (l.detalhe ?? []).filter((d) => d.valores.some((v) => Math.abs(v) >= 0.005));
              const on = aberto.has(l.id);
              const negrito = l.tipo === "total";
              return (
                <Fragment key={l.id}>
                  <tr className={negrito ? "tot" : "grp"} title={l.ajuda} style={{ cursor: det.length ? "pointer" : undefined, fontStyle: l.tipo === "pct" ? "italic" : undefined }}
                    onClick={() => det.length && setAberto((s) => { const n = new Set(s); if (n.has(l.id)) n.delete(l.id); else n.add(l.id); return n; })}>
                    <td style={{ fontWeight: negrito ? 700 : 600 }}>{det.length ? (on ? "▾ " : "▸ ") : ""}{l.nome}</td>
                    {varias && l.valores.map((v, i) => <td key={i} className="num" style={{ color: cor(v), fontWeight: negrito ? 700 : undefined }}>{fmt(l, v)}</td>)}
                    <td className="num" style={{ color: cor(totalDe(l)), fontWeight: 700 }}>{fmt(l, totalDe(l))}</td>
                    <td className="num" style={{ color: "var(--ink3)" }}>{av(l)}</td>
                  </tr>
                  {on && det.map((d) => (
                    <tr key={d.nome} className="det">
                      <td style={{ paddingLeft: 32 }}>{d.nome}</td>
                      {varias && d.valores.map((v, i) => <td key={i} className="num" style={{ color: cor(v) }}>{brl(v)}</td>)}
                      <td className="num" style={{ color: cor(somar(d.valores)) }}>{brl(somar(d.valores))}</td>
                      <td className="num" style={{ color: "var(--ink3)" }}>{totalBase ? pctTxt(somar(d.valores) / totalBase) : ""}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
        <Botao onClick={exportar}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
      </div>
    </>
  );
}

function Premissas({ premissas, dono, onSalvo }: { premissas: Premissa[] | null | undefined; dono: boolean; onSalvo: () => void }) {
  const [edit, setEdit] = useState<Record<string, { margem: string; imposto: string }>>({});
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!premissas) return;
    const txt = (v: number | null) => (v == null ? "" : String(Math.round(v * 10000) / 100).replace(".", ","));
    setEdit(Object.fromEntries(premissas.map((p) => [p.produto, { margem: txt(p.margem), imposto: txt(p.imposto) }])));
  }, [premissas]);
  if (premissas === undefined) return <p style={{ color: "var(--ink3)" }}>Carregando…</p>;
  if (premissas === null) return <Aviso>Falta criar a tabela de premissas no banco do Financeiro (SQL do DRE por competência).</Aviso>;
  const lerPct = (s: string): number | null => {
    const t = s.trim().replace("%", "").replace(",", ".");
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) ? n / 100 : NaN;
  };
  const produtos = [...new Set([...Object.keys(PRODUTOS), ...premissas.map((p) => p.produto)])];
  async function salvar() {
    setMsg(null);
    const linhas = produtos.map((produto) => ({ produto, margem: lerPct(edit[produto]?.margem ?? ""), imposto: lerPct(edit[produto]?.imposto ?? "") }))
      .filter((l) => l.margem !== null || l.imposto !== null || premissas!.some((p) => p.produto === l.produto));
    if (linhas.some((l) => Number.isNaN(l.margem) || Number.isNaN(l.imposto))) { setMsg("Algum valor não é número. Use, por exemplo, 25 ou 25,5."); return; }
    setSalvando(true);
    try {
      ok(await fin.from("stfv_dre_premissas").upsert(linhas.map((l) => ({ ...l, atualizado_em: new Date().toISOString() })), { onConflict: "produto" }));
      setMsg("Salvo.");
      onSalvo();
    } catch (e) { setMsg(msgErro(e)); } finally { setSalvando(false); }
  }
  return (
    <div className="rel-card" style={{ padding: 16, maxWidth: 620 }}>
      <p style={{ fontSize: 13, color: "var(--ink2)", marginTop: 0 }}>
        Margem média: quanto sobra da venda depois de pagar o fornecedor, em % do valor vendido. Imposto médio: % sobre o valor vendido.
        O DRE por competência usa estes números para estimar o custo e o imposto de cada venda.
      </p>
      <table className="stfv-tab" style={{ width: "100%" }}>
        <thead><tr><th>Produto</th><th className="num">Margem média (%)</th><th className="num">Imposto médio (%)</th></tr></thead>
        <tbody>
          {produtos.map((p) => (
            <tr key={p}>
              <td>{rotuloProduto(p)}</td>
              {(["margem", "imposto"] as const).map((k) => (
                <td key={k} className="num">
                  <input className="rel-input" inputMode="decimal" style={{ width: 90, textAlign: "right" }} disabled={!dono} aria-label={`${k === "margem" ? "Margem" : "Imposto"} de ${rotuloProduto(p)}`}
                    value={edit[p]?.[k] ?? ""} placeholder="—" onChange={(e) => setEdit((s) => ({ ...s, [p]: { margem: s[p]?.margem ?? "", imposto: s[p]?.imposto ?? "", [k]: e.target.value } }))} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center" }}>
        {dono ? <Botao variante="primario" disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar"}</Botao>
          : <span style={{ fontSize: 12.5, color: "var(--ink3)" }}>Só o dono altera margem e imposto.</span>}
        {msg && <span style={{ fontSize: 12.5, color: msg === "Salvo." ? "var(--rel-ink)" : "var(--err-ink)" }}>{msg}</span>}
      </div>
    </div>
  );
}
