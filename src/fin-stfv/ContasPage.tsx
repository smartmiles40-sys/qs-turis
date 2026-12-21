// src/fin-stfv/ContasPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Contas a pagar / Contas a receber (mapa §2.3–2.4 e §3.3–3.4).
// Lista por VENCIMENTO, cartões de totais clicáveis, "Mais filtros", ações em
// lote, menu "Ações" por linha e rodapé "Totais do período".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ParcelaV, TipoLanc } from "./db";
import { brl, dataBR, hoje, periodoDoMes, semAcento, type Periodo } from "./fmt";
import { ESCOPOS, FORMAS_PAGAMENTO, atualizarParcelas, clonarLancamento, excluirLancamentos, parcelasPorVencimento, voltarParaEmAberto, type EscopoSerie } from "./api";
import { Botao, CartaoTotal, MenuAcoes, Modal, Multi, PeriodoFiltro, Sel, SituacaoChip, msgErro, rotuloSituacao, useAviso, useCad, useIndices } from "./comp";
import LancamentoForm from "./LancamentoForm";
import { BaixaModal, DetalheModal, EditarParcelaModal, LoteModal, type AcaoLote } from "./Janelas";
import { baixarCsv } from "./csv";
import ImportarModal from "./ImportarModal";
import { emitirRecibo } from "./recibo";
import { lerValor } from "./fmt";

/** Colunas opcionais ("Personalizar colunas"). */
const COLUNAS_OPC = [
  { id: "pessoa", rotulo: "Fornecedor/Cliente" }, { id: "categoria", rotulo: "Categoria" }, { id: "centro", rotulo: "Centro de custo" },
  { id: "descricao", rotulo: "Descrição" }, { id: "origem", rotulo: "Origem do lançamento" }, { id: "forma", rotulo: "Forma de pagamento" },
  { id: "recorrencia", rotulo: "Recorrência" }, { id: "referencia", rotulo: "Código de referência" }, { id: "conta", rotulo: "Conta" }, { id: "competencia", rotulo: "Competência" },
] as const;
type ColOpc = (typeof COLUNAS_OPC)[number]["id"];
const lerCols = (): ColOpc[] => { try { return JSON.parse(localStorage.getItem("stfv_cols") ?? "[]"); } catch { return []; } };
type Intervalo = { de: string; ate: string };
const dentro = (d: string | null | undefined, i: Intervalo) => (!i.de && !i.ate) || (!!d && (!i.de || d >= i.de) && (!i.ate || d <= i.ate));

type Cartao = "vencidos" | "hoje" | "avencer" | "pagos" | null;
type Ordem = { col: "vencimento" | "pagamento" | "resumo" | "total" | "saldo"; dir: 1 | -1 };

export default function ContasPage({ tipo }: { tipo: TipoLanc }) {
  const ehPagar = tipo === "pagar";
  const cad = useCad();
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje()));
  const [linhas, setLinhas] = useState<ParcelaV[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodada, setRodada] = useState(0);
  const [busca, setBusca] = useState("");
  const [vencendo, setVencendo] = useState<ParcelaV | null>(null);
  const [buscaEm, setBuscaEm] = useState<"pessoa" | "descricao" | "tudo">("pessoa");
  const [fContas, setFContas] = useState<string[]>([]);
  const [fPessoas, setFPessoas] = useState<string[]>([]);
  const [fCats, setFCats] = useState<string[]>([]);
  const [fCentros, setFCentros] = useState<string[]>([]);
  const [fSit, setFSit] = useState<string[]>([]);
  const [fFormas, setFFormas] = useState<string[]>([]);
  const [fRec, setFRec] = useState<string[]>([]);
  const [maisFiltros, setMaisFiltros] = useState(false);
  const [fComp, setFComp] = useState<Intervalo>({ de: "", ate: "" });
  const [fPag, setFPag] = useState<Intervalo>({ de: "", ate: "" });
  const [fPrev, setFPrev] = useState<Intervalo>({ de: "", ate: "" });
  const [fCad, setFCad] = useState<Intervalo>({ de: "", ate: "" });
  const [fOrigem, setFOrigem] = useState<string[]>([]);
  const [fAgend, setFAgend] = useState<string[]>([]);
  const [fValor, setFValor] = useState({ min: "", max: "" });
  const [cols, setCols] = useState<ColOpc[]>(lerCols);
  const [verCols, setVerCols] = useState(false);
  const [importar, setImportar] = useState(false);
  const [cartao, setCartao] = useState<Cartao>(null);
  const [ordem, setOrdem] = useState<Ordem>({ col: "vencimento", dir: 1 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [pagina, setPagina] = useState(0);
  const [porPagina, setPorPagina] = useState(50);
  const [form, setForm] = useState<{ editar?: string | null } | null>(null);
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [baixa, setBaixa] = useState<ParcelaV | null>(null);
  const [lote, setLote] = useState<AcaoLote | null>(null);
  const [excluir, setExcluir] = useState<{ ids: string[]; serie: boolean } | null>(null);
  const [escopoExc, setEscopoExc] = useState<EscopoSerie>("atual");

  useEffect(() => {
    let vivo = true;
    setLinhas(null);
    parcelasPorVencimento(tipo, periodo.de, periodo.ate)
      .then((r) => { if (vivo) { setLinhas(r); setErro(null); } })
      .catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [tipo, periodo, rodada]);
  const recarregar = useCallback((msg?: string) => { setRodada((r) => r + 1); setSel(new Set()); if (msg) avisar(msg); }, [avisar]);
  useEffect(() => { setPagina(0); }, [busca, fContas, fPessoas, fCats, fCentros, fSit, fFormas, fRec, fComp, fPag, fPrev, fCad, fOrigem, fAgend, fValor, porPagina, cartao, periodo]);

  const h = hoje();
  // Filtros (sem o cartão) → base dos cartões; com o cartão → lista.
  const filtradas = useMemo(() => {
    const q = semAcento(busca.trim());
    return (linhas ?? []).filter((p) => {
      if (fContas.length && !fContas.includes(p.conta_id ?? "")) return false;
      if (fPessoas.length && !fPessoas.includes(p.pessoa_id ?? "")) return false;
      if (fCats.length && !fCats.includes(p.categoria_id ?? "")) return false;
      if (fCentros.length && !fCentros.includes(p.centro_custo_id ?? "")) return false;
      if (fSit.length && !fSit.includes(p.situacao)) return false;
      if (fFormas.length && !fFormas.includes(p.forma_pagamento ?? "")) return false;
      if (fRec.length && !fRec.includes(p.condicao === "recorrente" ? "sim" : "nao")) return false;
      if (!dentro(p.data_competencia, fComp) || !dentro(p.ultima_baixa, fPag) || !dentro(p.previsao, fPrev) || !dentro((p as ParcelaV & { criado_em?: string }).criado_em?.slice(0, 10), fCad)) return false;
      if (fOrigem.length && !fOrigem.includes(p.origem)) return false;
      if (fAgend.length && !fAgend.includes(p.agendado ? "sim" : "nao")) return false;
      if (fValor.min && p.valor < lerValor(fValor.min)) return false;
      if (fValor.max && p.valor > lerValor(fValor.max)) return false;
      if (q) {
        // 14/12 (Milena, "o mais importante"): por padrão procura pelo NOME do cliente/fornecedor
        // (nome, fantasia, CPF/CNPJ), não pela descrição do lançamento.
        const ps = p.pessoa_id ? idx.pessoa[p.pessoa_id] : undefined;
        const pessoa = ps ? `${ps.nome} ${ps.nome_fantasia ?? ""} ${ps.documento ?? ""}` : "";
        const cat = p.categoria_id ? idx.cat[p.categoria_id]?.nome ?? "" : "";
        const alvo = buscaEm === "pessoa" ? pessoa : buscaEm === "descricao" ? `${p.descricao} ${p.codigo_referencia ?? ""}` : `${p.descricao} ${pessoa} ${cat} ${p.codigo_referencia ?? ""} ${brl(p.valor)}`;
        if (!semAcento(alvo).includes(q)) return false;
      }
      return true;
    });
  }, [linhas, busca, buscaEm, fContas, fPessoas, fCats, fCentros, fSit, fFormas, fRec, fComp, fPag, fPrev, fCad, fOrigem, fAgend, fValor, idx]);

  const tot = useMemo(() => {
    const t = { vencidos: 0, hoje: 0, avencer: 0, pagos: 0 };
    for (const p of filtradas) {
      if (p.situacao === "desconsiderado") continue;
      t.pagos += p.pago;
      if (p.saldo > 0) {
        if (p.vencimento < h) t.vencidos += p.saldo;
        else if (p.vencimento === h) t.hoje += p.saldo;
        else t.avencer += p.saldo;
      }
    }
    return t;
  }, [filtradas, h]);

  const lista = useMemo(() => {
    const base = filtradas.filter((p) => {
      if (!cartao) return true;
      if (cartao === "pagos") return p.pago > 0;
      if (p.saldo <= 0 || p.situacao === "desconsiderado") return false;
      if (cartao === "vencidos") return p.vencimento < h;
      if (cartao === "hoje") return p.vencimento === h;
      return p.vencimento > h;
    });
    const chave = (p: ParcelaV): string | number => {
      switch (ordem.col) {
        case "pagamento": return p.ultima_baixa ?? "";
        case "resumo": return semAcento(p.descricao);
        case "total": return p.valor;
        case "saldo": return p.saldo;
        default: return p.vencimento;
      }
    };
    return [...base].sort((a, b) => { const x = chave(a), y = chave(b); return (x < y ? -1 : x > y ? 1 : 0) * ordem.dir; });
  }, [filtradas, cartao, ordem, h]);

  const paginas = Math.max(1, Math.ceil(lista.length / porPagina));
  const visiveis = lista.slice(pagina * porPagina, (pagina + 1) * porPagina);
  const selecionadas = lista.filter((p) => sel.has(p.id));
  // 21/12 (Giovana): soma dos selecionados no rodapé.
  const somaSel = selecionadas.reduce((a, p) => ({ total: a.total + Number(p.valor), aberto: a.aberto + Number(p.saldo), pago: a.pago + Number(p.pago) }), { total: 0, aberto: 0, pago: 0 });
  const todasMarcadas = visiveis.length > 0 && visiveis.every((p) => sel.has(p.id));

  const ordenar = (col: Ordem["col"]) => setOrdem((o) => ({ col, dir: o.col === col ? (o.dir === 1 ? -1 : 1) : 1 }));
  const seta = (col: Ordem["col"]) => (ordem.col === col ? (ordem.dir === 1 ? " ↑" : " ↓") : "");
  const limpar = () => { setBusca(""); setFContas([]); setFPessoas([]); setFCats([]); setFCentros([]); setFSit([]); setFFormas([]); setFRec([]); setCartao(null);
    setFComp({ de: "", ate: "" }); setFPag({ de: "", ate: "" }); setFPrev({ de: "", ate: "" }); setFCad({ de: "", ate: "" }); setFOrigem([]); setFAgend([]); setFValor({ min: "", max: "" }); };
  const mudarCols = (c: ColOpc[]) => { setCols(c); try { localStorage.setItem("stfv_cols", JSON.stringify(c)); } catch { /* sem storage */ } };
  const intervalo = (rot: string, v: Intervalo, set: (i: Intervalo) => void) => (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--ink3)" }}>
      {rot}
      <input type="date" className="rel-input" style={{ width: 140, padding: "4px 6px" }} value={v.de} onChange={(e) => set({ ...v, de: e.target.value })} aria-label={`${rot} de`} />
      a
      <input type="date" className="rel-input" style={{ width: 140, padding: "4px 6px" }} value={v.ate} onChange={(e) => set({ ...v, ate: e.target.value })} aria-label={`${rot} até`} />
    </span>
  );
  const valorCol = (p: ParcelaV, c: ColOpc): string => {
    switch (c) {
      case "pessoa": return p.pessoa_id ? idx.pessoa[p.pessoa_id]?.nome ?? "" : "";
      case "categoria": return p.rateio ? "Rateio" : p.categoria_id ? idx.cat[p.categoria_id]?.nome ?? "" : "";
      case "centro": return p.rateio ? "Rateio" : p.centro_custo_id ? idx.centro[p.centro_custo_id]?.nome ?? "" : "";
      case "descricao": return p.descricao;
      case "origem": return p.origem;
      case "forma": return p.forma_pagamento ?? "";
      case "recorrencia": return p.condicao === "recorrente" ? `${p.serie_n}/${p.serie_total}` : "";
      case "referencia": return p.codigo_referencia ?? "";
      case "conta": return p.conta_id ? idx.conta[p.conta_id]?.nome ?? "" : "";
      case "competencia": return dataBR(p.data_competencia);
    }
  };

  async function acao(fn: () => Promise<void>, msg: string) {
    try { await fn(); recarregar(msg); } catch (e) { avisar(msgErro(e), true); }
  }
  function pedirExclusao(ps: ParcelaV[]) {
    const ids = [...new Set(ps.map((p) => p.lancamento_id))];
    setEscopoExc("atual");
    setExcluir({ ids, serie: ids.length === 1 && ps[0].condicao === "recorrente" });
  }
  function exportar() {
    baixarCsv(`contas-a-${ehPagar ? "pagar" : "receber"}-${periodo.de}-a-${periodo.ate}.csv`,
      ["Vencimento", ehPagar ? "Pagamento" : "Recebimento", "Descrição", ehPagar ? "Fornecedor" : "Cliente", "Categoria", "Centro de custo", "Conta", "Forma de pagamento", "Parcela", "Total", ehPagar ? "A pagar" : "A receber", "Situação"],
      lista.map((p) => [dataBR(p.vencimento), dataBR(p.ultima_baixa), p.descricao, p.pessoa_id ? idx.pessoa[p.pessoa_id]?.nome ?? "" : "",
        p.categoria_id ? idx.cat[p.categoria_id]?.nome ?? "" : "", p.centro_custo_id ? idx.centro[p.centro_custo_id]?.nome ?? "" : "",
        p.conta_id ? idx.conta[p.conta_id]?.nome ?? "" : "", p.forma_pagamento ?? "", p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total}` : "",
        brl(p.valor), brl(p.saldo), rotuloSituacao(p.situacao, p.tipo)]));
  }

  const pessoasOpc = cad.pessoas.filter((p) => (ehPagar ? p.fornecedor : p.cliente)).map((p) => ({ id: p.id, rotulo: p.nome }));
  const catsOpc = cad.categorias.filter((c) => !c.eh_grupo && c.tipo === (ehPagar ? "despesa" : "receita")).map((c) => ({ id: c.id, rotulo: c.nome }));
  const sitOpc = (["atrasado", "aberto", "parcial", "pago", "desconsiderado"] as const).map((s) => ({ id: s, rotulo: rotuloSituacao(s, tipo) }));

  return (
    <div>
      <div className="stfv-barra" style={{ justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Botao variante="primario" onClick={() => setForm({})}>{ehPagar ? "Nova despesa" : "Nova receita"}</Botao>
          <Botao onClick={() => setImportar(true)}>Importar</Botao>
          <MenuAcoesRel ehPagar={ehPagar} />
          <Botao onClick={exportar} disabled={!lista.length}>Exportar</Botao>
          <Botao onClick={() => window.print()}>Imprimir</Botao>
        </div>
      </div>

      <div className="stfv-barra">
        <PeriodoFiltro rotulo="Vencimento" valor={periodo} onChange={setPeriodo} />
        <span style={{ display: "inline-flex", gap: 4 }}>
          <Sel value={buscaEm} onChange={(e) => setBuscaEm(e.target.value as typeof buscaEm)} style={{ maxWidth: 170 }} aria-label="Pesquisar por">
            <option value="pessoa">{ehPagar ? "Fornecedor" : "Cliente"}</option>
            <option value="descricao">Descrição</option>
            <option value="tudo">Tudo</option>
          </Sel>
          <input className="rel-input" style={{ maxWidth: 260 }} placeholder={buscaEm === "pessoa" ? `Nome do ${ehPagar ? "fornecedor" : "cliente"} (no período)` : "Pesquisar no período selecionado"} value={busca} onChange={(e) => setBusca(e.target.value)} />
        </span>
        <Multi rotulo="Conta" opcoes={cad.contas.map((c) => ({ id: c.id, rotulo: c.nome }))} valor={fContas} onChange={setFContas} />
        <Botao variante="fantasma" onClick={() => setMaisFiltros((m) => !m)}>{maisFiltros ? "Menos filtros" : "Mais filtros"}</Botao>
        <Botao variante="fantasma" onClick={limpar}>Limpar filtros</Botao>
        <span style={{ position: "relative", marginLeft: "auto" }}>
          <Botao variante="fantasma" onClick={() => setVerCols((v) => !v)}>Personalizar colunas</Botao>
          {verCols && (
            <div className="stfv-pop" style={{ right: 0, top: "calc(100% + 4px)" }}>
              {COLUNAS_OPC.map((c) => (
                <button key={c.id} type="button" data-on={cols.includes(c.id) ? "1" : undefined} onClick={() => mudarCols(cols.includes(c.id) ? cols.filter((x) => x !== c.id) : [...cols, c.id])}>
                  <input type="checkbox" readOnly checked={cols.includes(c.id)} className="stfv-chk" style={{ marginRight: 8, verticalAlign: "middle" }} />{c.rotulo}
                </button>
              ))}
              <button type="button" onClick={() => { mudarCols([]); setVerCols(false); }}>Restaurar padrão</button>
            </div>
          )}
        </span>
      </div>
      {maisFiltros && (
        <div className="stfv-barra">
          <Multi rotulo={ehPagar ? "Fornecedor" : "Cliente"} opcoes={pessoasOpc} valor={fPessoas} onChange={setFPessoas} />
          <Multi rotulo="Categoria" opcoes={catsOpc} valor={fCats} onChange={setFCats} />
          <Multi rotulo="Centro de custo" opcoes={cad.centros.map((c) => ({ id: c.id, rotulo: `${c.codigo ? c.codigo + " " : ""}${c.nome}` }))} valor={fCentros} onChange={setFCentros} />
          <Multi rotulo="Situação" opcoes={sitOpc} valor={fSit} onChange={setFSit} />
          <Multi rotulo={ehPagar ? "Forma de pagamento" : "Forma de recebimento"} opcoes={FORMAS_PAGAMENTO.map((f) => ({ id: f, rotulo: f }))} valor={fFormas} onChange={setFFormas} />
          <Multi rotulo="Recorrência" opcoes={[{ id: "sim", rotulo: "Recorrentes" }, { id: "nao", rotulo: "Não recorrentes" }]} valor={fRec} onChange={setFRec} />
          <Multi rotulo="Origem do lançamento" opcoes={[...new Set((linhas ?? []).map((p) => p.origem))].map((o) => ({ id: o, rotulo: o }))} valor={fOrigem} onChange={setFOrigem} />
          {ehPagar && <Multi rotulo="Situação do agendamento" opcoes={[{ id: "sim", rotulo: "Agendado" }, { id: "nao", rotulo: "Não agendado" }]} valor={fAgend} onChange={setFAgend} />}
          {intervalo("Data do lançamento", fComp, setFComp)}
          {intervalo(ehPagar ? "Pagamento" : "Recebimento", fPag, setFPag)}
          {intervalo(ehPagar ? "Previsão de pagamento" : "Previsão de recebimento", fPrev, setFPrev)}
          {intervalo("Data de cadastro", fCad, setFCad)}
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, color: "var(--ink3)" }}>
            Valor da parcela
            <input className="rel-input" style={{ width: 90, padding: "4px 6px" }} placeholder="mín." value={fValor.min} onChange={(e) => setFValor({ ...fValor, min: e.target.value })} />
            <input className="rel-input" style={{ width: 90, padding: "4px 6px" }} placeholder="máx." value={fValor.max} onChange={(e) => setFValor({ ...fValor, max: e.target.value })} />
          </span>
        </div>
      )}

      <div className="stfv-cards">
        <CartaoTotal rotulo="Vencidos (R$)" valor={tot.vencidos} cor="verm" ativo={cartao === "vencidos"} onClick={() => setCartao((c) => (c === "vencidos" ? null : "vencidos"))} />
        <CartaoTotal rotulo="Vencem hoje (R$)" valor={tot.hoje} cor="verm" ativo={cartao === "hoje"} onClick={() => setCartao((c) => (c === "hoje" ? null : "hoje"))} />
        <CartaoTotal rotulo="A vencer (R$)" valor={tot.avencer} cor="azul" ativo={cartao === "avencer"} onClick={() => setCartao((c) => (c === "avencer" ? null : "avencer"))} />
        <CartaoTotal rotulo={ehPagar ? "Pagos (R$)" : "Recebidos (R$)"} valor={tot.pagos} cor="verde" ativo={cartao === "pagos"} onClick={() => setCartao((c) => (c === "pagos" ? null : "pagos"))} />
        <CartaoTotal rotulo="Total do período (R$)" valor={tot.vencidos + tot.hoje + tot.avencer + tot.pagos} cor="azul" ativo={!cartao} onClick={() => setCartao(null)} />
      </div>

      {selecionadas.length > 0 && (
        <div className="stfv-barra" style={{ background: "var(--rel-soft)", borderRadius: 10, padding: "8px 10px" }}>
          <b style={{ fontSize: 13 }}>{selecionadas.length} selecionado(s) · R$ {brl(somaSel.total)}</b>
          <Botao onClick={() => setLote("pagar")}>{ehPagar ? "Definir como pago" : "Definir como recebido"}</Botao>
          <Botao onClick={() => acao(() => voltarParaEmAberto(selecionadas.map((p) => p.id)), "Voltaram para em aberto.")}>Definir como em aberto</Botao>
          {ehPagar && <Botao onClick={() => acao(() => atualizarParcelas(selecionadas.map((p) => p.id), { agendado: true }), "Marcados como agendados.")}>Marcar como agendado</Botao>}
          {ehPagar && <Botao onClick={() => acao(() => atualizarParcelas(selecionadas.map((p) => p.id), { agendado: false }), "Agendamento desmarcado.")}>Desmarcar como agendado</Botao>}
          <Botao onClick={() => setLote("vencimento")}>Alterar vencimento e/ou previsão</Botao>
          <Botao onClick={() => setLote("valor")}>Alterar valor</Botao>
          <Botao onClick={() => setLote("conta")}>Alterar conta</Botao>
          <Botao variante="perigo" onClick={() => pedirExclusao(selecionadas)}>Excluir</Botao>
          <Botao variante="fantasma" onClick={() => setSel(new Set())}>Limpar seleção</Botao>
        </div>
      )}

      {erro && <div role="alert" style={{ color: "var(--err-ink)", marginBottom: 10 }}>Não carregou: {erro}</div>}
      <div className="rel-card" style={{ overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th style={{ width: 32 }}><input type="checkbox" className="stfv-chk" aria-label="Selecionar todos" checked={todasMarcadas}
                  onChange={(e) => setSel((s) => { const n = new Set(s); visiveis.forEach((p) => (e.target.checked ? n.add(p.id) : n.delete(p.id))); return n; })} /></th>
                <th className="ord" onClick={() => ordenar("vencimento")}>Vencimento{seta("vencimento")}</th>
                <th className="ord" onClick={() => ordenar("pagamento")}>{ehPagar ? "Pagamento" : "Recebimento"}{seta("pagamento")}</th>
                <th className="ord" onClick={() => ordenar("resumo")}>Resumo do lançamento{seta("resumo")}</th>
                <th className="ord num" onClick={() => ordenar("total")}>Total (R$){seta("total")}</th>
                <th className="ord num" onClick={() => ordenar("saldo")}>{ehPagar ? "A pagar (R$)" : "A receber (R$)"}{seta("saldo")}</th>
                {cols.map((c) => <th key={c}>{COLUNAS_OPC.find((x) => x.id === c)?.rotulo}</th>)}
                <th>Situação</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {linhas === null && !erro && <tr><td colSpan={8 + cols.length} style={{ color: "var(--ink3)" }}>Carregando…</td></tr>}
              {linhas !== null && !visiveis.length && <tr><td colSpan={8 + cols.length} style={{ color: "var(--ink3)", padding: 24, textAlign: "center" }}>Nenhum lançamento no período.</td></tr>}
              {visiveis.map((p) => {
                const pessoa = p.pessoa_id ? idx.pessoa[p.pessoa_id]?.nome : null;
                const cat = p.rateio ? "Rateio" : p.categoria_id ? idx.cat[p.categoria_id]?.nome : null;
                const prefixo = p.condicao === "recorrente" ? `${p.serie_n}/${p.serie_total} ` : p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total} ` : "";
                const itens = p.situacao === "pago" ? [
                  { rotulo: "Editar lançamento", onClick: () => setForm({ editar: p.lancamento_id }) },
                  { rotulo: ehPagar ? "Editar pagamento" : "Editar recebimento", onClick: () => setDetalhe(p.lancamento_id) },
                  { rotulo: "Emitir recibo", onClick: () => { emitirRecibo(p).catch((e) => avisar(msgErro(e), true)); } },
                  { rotulo: "Voltar para em aberto", onClick: () => acao(() => voltarParaEmAberto([p.id]), "Voltou para em aberto.") },
                  { rotulo: "Clonar lançamento", onClick: () => acao(async () => { await clonarLancamento(p.lancamento_id); }, "Lançamento clonado.") },
                  { rotulo: "Ver detalhes do lançamento", onClick: () => setDetalhe(p.lancamento_id) },
                  { rotulo: "Excluir lançamento", onClick: () => pedirExclusao([p]), perigo: true },
                ] : [
                  { rotulo: ehPagar ? "Informar pagamento" : "Informar recebimento", onClick: () => setBaixa(p) },
                  { rotulo: "Alterar vencimento", onClick: () => setVencendo(p) },
                  { rotulo: "Editar lançamento", onClick: () => setForm({ editar: p.lancamento_id }) },
                  ...(ehPagar ? [{ rotulo: p.agendado ? "Desmarcar como agendado" : "Marcar como agendado", onClick: () => acao(() => atualizarParcelas([p.id], { agendado: !p.agendado }), p.agendado ? "Agendamento desmarcado." : "Marcado como agendado.") }] : []),
                  ...(p.pago > 0 ? [{ rotulo: "Voltar para em aberto", onClick: () => acao(() => voltarParaEmAberto([p.id]), "Voltou para em aberto.") }] : []),
                  { rotulo: p.desconsiderado ? "Considerar novamente" : "Desconsiderar", onClick: () => acao(() => atualizarParcelas([p.id], { desconsiderado: !p.desconsiderado }), "Atualizado.") },
                  { rotulo: "Clonar lançamento", onClick: () => acao(async () => { await clonarLancamento(p.lancamento_id); }, "Lançamento clonado.") },
                  { rotulo: "Ver detalhes do lançamento", onClick: () => setDetalhe(p.lancamento_id) },
                  { rotulo: "Excluir lançamento", onClick: () => pedirExclusao([p]), perigo: true },
                ];
                return (
                  <tr key={p.id} className={p.situacao === "atrasado" ? "atrasado" : undefined} style={{ cursor: "pointer" }} onClick={() => setDetalhe(p.lancamento_id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" className="stfv-chk" aria-label="Selecionar" checked={sel.has(p.id)}
                        onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n; })} />
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>{dataBR(p.vencimento)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{p.ultima_baixa ? dataBR(p.ultima_baixa) : "—"}</td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{p.condicao === "recorrente" ? "↻ " : ""}{prefixo}{p.descricao}</div>
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                        {cat && <span className="stfv-tag">{cat}</span>}
                        {pessoa && <span className="stfv-tag">{pessoa}</span>}
                        {p.agendado && p.saldo > 0 && <span className="stfv-tag" style={{ color: "var(--blue-ink)" }}>Agendado</span>}
                      </div>
                    </td>
                    <td className="num">{brl(p.valor)}</td>
                    <td className="num">{brl(p.saldo)}</td>
                    {cols.map((c) => <td key={c} style={{ fontSize: 12.5 }}>{valorCol(p, c)}</td>)}
                    <td><SituacaoChip s={p.situacao} tipo={p.tipo} /></td>
                    <td onClick={(e) => e.stopPropagation()}><MenuAcoes itens={itens} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="stfv-rod">
          <span>Totais do período ({dataBR(periodo.de === "1900-01-01" ? null : periodo.de)} a {dataBR(periodo.ate === "2999-12-31" ? null : periodo.ate)})</span>
          <span>Em aberto (A vencer): <b>{brl(tot.avencer)}</b></span>
          <span>Em aberto (Vence hoje): <b>{brl(tot.hoje)}</b></span>
          <span>Em aberto (Vencido): <b style={{ color: "var(--err-ink)" }}>{brl(tot.vencidos)}</b></span>
          <span>{ehPagar ? "Pagos" : "Recebidos"}: <b>{brl(tot.pagos)}</b></span>
        </div>
        {selecionadas.length > 0 && (
          <div className="stfv-rod" style={{ background: "var(--rel-soft)" }}>
            <span><b>Selecionados ({selecionadas.length})</b></span>
            <span>Total: <b>{brl(somaSel.total)}</b></span>
            <span>{ehPagar ? "A pagar" : "A receber"}: <b>{brl(somaSel.aberto)}</b></span>
            <span>{ehPagar ? "Pago" : "Recebido"}: <b>{brl(somaSel.pago)}</b></span>
          </div>
        )}
        <div className="stfv-rod" style={{ justifyContent: "space-between" }}>
          <span>{lista.length} lançamento(s)</span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <select className="rel-input" style={{ width: 90, padding: "4px 8px" }} value={porPagina} onChange={(e) => { setPorPagina(Number(e.target.value)); setPagina(0); }}>
              {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <Botao variante="fantasma" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Botao>
            <span>Página {pagina + 1} de {paginas}</span>
            <Botao variante="fantasma" disabled={pagina >= paginas - 1} onClick={() => setPagina((p) => p + 1)}>Próxima</Botao>
          </span>
        </div>
      </div>

      {form && <LancamentoForm tipo={tipo} editarId={form.editar ?? null} onFechar={() => setForm(null)} onSalvo={(m) => recarregar(m)} />}
      {detalhe && <DetalheModal lancId={detalhe} onFechar={() => setDetalhe(null)} onMudou={(m) => recarregar(m)}
        onEditar={(id) => { setDetalhe(null); setForm({ editar: id }); }}
        onClonar={(id) => { setDetalhe(null); void acao(async () => { await clonarLancamento(id); }, "Lançamento clonado."); }} />}
      {baixa && <BaixaModal parcela={baixa} onFechar={() => setBaixa(null)} onFeito={(m) => recarregar(m)} />}
      {vencendo && <EditarParcelaModal parcela={vencendo} onFechar={() => setVencendo(null)} onFeito={(m) => recarregar(m)} />}
      {lote && <LoteModal acao={lote} parcelas={selecionadas} tipo={tipo} onFechar={() => setLote(null)} onFeito={(m) => recarregar(m)} />}
      {excluir && (
        <Modal aberto titulo={excluir.serie ? "Excluir lançamento recorrente" : "Excluir lançamento"} onFechar={() => setExcluir(null)} largura={520}
          rodape={<>
            <Botao variante="fantasma" onClick={() => setExcluir(null)}>Cancelar</Botao>
            <Botao variante="perigo" onClick={() => { const e = excluir; setExcluir(null); void acao(() => excluirLancamentos(e.ids, e.serie ? escopoExc : "atual"), "Excluído."); }}>Excluir</Botao>
          </>}>
          {excluir.serie ? (
            <>
              <p style={{ fontSize: 13.5, marginBottom: 8 }}>A exclusão deve valer para:</p>
              {ESCOPOS.map((o) => (
                <label key={o.id} style={{ display: "flex", gap: 8, fontSize: 13.5, padding: "5px 0" }}>
                  <input type="radio" checked={escopoExc === o.id} onChange={() => setEscopoExc(o.id)} /> {o.rotulo}
                </label>
              ))}
            </>
          ) : (
            <p style={{ fontSize: 13.5 }}>Excluir {excluir.ids.length} lançamento(s)? Parcelas e baixas deles também saem. Fica registrado no Histórico.</p>
          )}
        </Modal>
      )}
      {importar && <ImportarModal alvo={{ tipo: "lanc", lanc: tipo }} onFechar={() => setImportar(false)} onFeito={(m) => recarregar(m)} />}
      {aviso}
    </div>
  );
}

/** Menu "Relatórios" da tela (igual ao Conta Azul). */
function MenuAcoesRel({ ehPagar }: { ehPagar: boolean }) {
  const ir = (t: string) => { window.location.hash = `#financeiro-stfv/${t}`; };
  return <MenuAcoes itens={[
    { rotulo: ehPagar ? "Gráfico de despesas por categoria" : "Gráfico de receitas por categoria", onClick: () => ir(ehPagar ? "rel-graf-desp" : "rel-graf-rec") },
    { rotulo: "Relação de contas a receber/pagar", onClick: () => ir("rel-relacao") },
    { rotulo: "Relatórios financeiros", onClick: () => ir("relatorios") },
  ]} rotulo="Relatórios" />;
}
