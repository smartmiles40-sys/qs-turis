// src/fin-stfv/CompetenciaPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Visão de competência (mapa §6): cada lançamento aparece UMA vez,
// pela data de competência e com o valor total (não por parcela).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Lancamento } from "./db";
import { brl, dataBR, hoje, periodoDoMes, semAcento, type Periodo } from "./fmt";
import { excluirLancamentos, lancamentosPorCompetencia } from "./api";
import { Botao, CartaoTotal, Multi, PeriodoFiltro, msgErro, useAviso, useCad, useIndices } from "./comp";
import LancamentoForm from "./LancamentoForm";
import { DetalheModal } from "./Janelas";
import { baixarCsv } from "./csv";

export default function CompetenciaPage() {
  const cad = useCad();
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje()));
  const [linhas, setLinhas] = useState<Lancamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [rodada, setRodada] = useState(0);
  const [busca, setBusca] = useState("");
  const [fCats, setFCats] = useState<string[]>([]);
  const [fCentros, setFCentros] = useState<string[]>([]);
  const [fPessoas, setFPessoas] = useState<string[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [editar, setEditar] = useState<Lancamento | null>(null);
  const [novo, setNovo] = useState<"pagar" | "receber" | null>(null);
  const [pagina, setPagina] = useState(0);
  const POR = 50;

  useEffect(() => {
    let vivo = true;
    setLinhas(null);
    lancamentosPorCompetencia(periodo.de, periodo.ate).then((r) => { if (vivo) { setLinhas(r); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo, rodada]);
  const recarregar = useCallback((m?: string) => { setRodada((r) => r + 1); setSel(new Set()); if (m) avisar(m); }, [avisar]);
  useEffect(() => { setPagina(0); }, [busca, fCats, fCentros, fPessoas, periodo]);

  const filtradas = useMemo(() => {
    const q = semAcento(busca.trim());
    return (linhas ?? []).filter((l) => {
      if (fCats.length && !fCats.includes(l.categoria_id ?? "")) return false;
      if (fCentros.length && !fCentros.includes(l.centro_custo_id ?? "")) return false;
      if (fPessoas.length && !fPessoas.includes(l.pessoa_id ?? "")) return false;
      if (q && !semAcento(`${l.descricao} ${l.pessoa_id ? idx.pessoa[l.pessoa_id]?.nome ?? "" : ""} ${brl(l.valor)}`).includes(q)) return false;
      return true;
    });
  }, [linhas, busca, fCats, fCentros, fPessoas, idx]);
  const rec = filtradas.filter((l) => l.tipo === "receber").reduce((s, l) => s + l.valor, 0);
  const desp = filtradas.filter((l) => l.tipo === "pagar").reduce((s, l) => s + l.valor, 0);
  const selTot = filtradas.filter((l) => sel.has(l.id)).reduce((s, l) => s + (l.tipo === "pagar" ? -l.valor : l.valor), 0);
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR));
  const visiveis = filtradas.slice(pagina * POR, (pagina + 1) * POR);

  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setNovo("receber")}>Nova receita</Botao>
        <Botao variante="primario" onClick={() => setNovo("pagar")}>Nova despesa</Botao>
        <Botao disabled={!filtradas.length} onClick={() => baixarCsv(`competencia-${periodo.de}-a-${periodo.ate}.csv`, ["Competência", "Origem", "Descrição", "Categoria", "Centro de custo", "Cliente/Fornecedor", "Cond. pagto", "Valor"],
          filtradas.map((l) => [dataBR(l.data_competencia), l.origem, l.descricao, l.categoria_id ? idx.cat[l.categoria_id]?.nome ?? "" : "", l.centro_custo_id ? idx.centro[l.centro_custo_id]?.nome ?? "" : "",
            l.pessoa_id ? idx.pessoa[l.pessoa_id]?.nome ?? "" : "", condicao(l), brl(l.tipo === "pagar" ? -l.valor : l.valor)]))}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
      </div>
      <div className="stfv-barra">
        <PeriodoFiltro rotulo="Competência" valor={periodo} onChange={setPeriodo} />
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Pesquisar no período selecionado" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <Multi rotulo="Categoria" opcoes={cad.categorias.filter((c) => !c.eh_grupo).map((c) => ({ id: c.id, rotulo: `${c.nome} (${c.tipo})` }))} valor={fCats} onChange={setFCats} />
        <Multi rotulo="Centro de custo" opcoes={cad.centros.map((c) => ({ id: c.id, rotulo: `${c.codigo ? c.codigo + " " : ""}${c.nome}` }))} valor={fCentros} onChange={setFCentros} />
        <Multi rotulo="Cliente/Fornecedor" opcoes={cad.pessoas.map((p) => ({ id: p.id, rotulo: p.nome }))} valor={fPessoas} onChange={setFPessoas} />
      </div>
      <div className="stfv-cards">
        <CartaoTotal rotulo="Receitas (R$)" valor={rec} cor="verde" />
        <CartaoTotal rotulo="Despesas (R$)" valor={-desp} cor="verm" />
        <CartaoTotal rotulo="Total do período (R$)" valor={rec - desp} cor="azul" />
      </div>
      {sel.size > 0 && (
        <div className="stfv-barra" style={{ background: "var(--rel-soft)", borderRadius: 10, padding: "8px 10px" }}>
          <b style={{ fontSize: 13 }}>{sel.size} selecionado(s) · R$ {brl(selTot)}</b>
          <Botao variante="perigo" onClick={async () => { if (!confirm(`Excluir ${sel.size} lançamento(s)?`)) return; try { await excluirLancamentos([...sel]); recarregar("Excluído."); } catch (e) { avisar(msgErro(e), true); } }}>Excluir lançamento(s)</Botao>
          <Botao variante="fantasma" onClick={() => setSel(new Set())}>Limpar seleção</Botao>
        </div>
      )}
      {erro && <div role="alert" style={{ color: "var(--err-ink)", marginBottom: 10 }}>Não carregou: {erro}</div>}
      <div className="rel-card" style={{ overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 760 }}>
            <thead><tr><th style={{ width: 32 }} /><th>Competência</th><th>Origem do lançamento</th><th>Resumo do lançamento</th><th>Cond. pagto</th><th className="num">Valor (R$)</th></tr></thead>
            <tbody>
              {linhas === null && !erro && <tr><td colSpan={6} style={{ color: "var(--ink3)" }}>Carregando…</td></tr>}
              {linhas !== null && !visiveis.length && <tr><td colSpan={6} style={{ color: "var(--ink3)", padding: 24, textAlign: "center" }}>Nenhum lançamento com competência no período.</td></tr>}
              {visiveis.map((l) => (
                <tr key={l.id} style={{ cursor: "pointer" }} onClick={() => setDetalhe(l.id)}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" className="stfv-chk" checked={sel.has(l.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(l.id); else n.delete(l.id); return n; })} /></td>
                  <td>{dataBR(l.data_competencia)}</td>
                  <td style={{ fontSize: 12.5 }}>{l.origem}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{l.condicao === "recorrente" ? `↻ ${l.serie_n}/${l.serie_total} ` : ""}{l.descricao}</div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                      {(l.rateio || l.categoria_id) && <span className="stfv-tag">{l.rateio ? "Rateio" : idx.cat[l.categoria_id!]?.nome}</span>}
                      {l.pessoa_id && <span className="stfv-tag">{idx.pessoa[l.pessoa_id]?.nome}</span>}
                    </div>
                  </td>
                  <td>{condicao(l)}</td>
                  <td className="num" style={{ color: l.tipo === "pagar" ? "var(--err-ink)" : "var(--green, #15803D)", fontWeight: 600 }}>{brl(l.tipo === "pagar" ? -l.valor : l.valor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="stfv-rod" style={{ justifyContent: "space-between" }}>
          <span>Valor total do período: <b>R$ {brl(rec - desp)}</b></span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Botao variante="fantasma" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Botao>
            <span>Página {pagina + 1} de {paginas}</span>
            <Botao variante="fantasma" disabled={pagina >= paginas - 1} onClick={() => setPagina((p) => p + 1)}>Próxima</Botao>
          </span>
        </div>
      </div>
      {novo && <LancamentoForm tipo={novo} onFechar={() => setNovo(null)} onSalvo={(m) => recarregar(m)} />}
      {editar && <LancamentoForm tipo={editar.tipo} editarId={editar.id} onFechar={() => setEditar(null)} onSalvo={(m) => recarregar(m)} />}
      {detalhe && <DetalheModal lancId={detalhe} onFechar={() => setDetalhe(null)} onMudou={(m) => recarregar(m)}
        onEditar={(id) => { setDetalhe(null); const l = (linhas ?? []).find((x) => x.id === id); if (l) setEditar(l); }}
        onClonar={() => avisar("Para clonar, use Contas a pagar/receber.")} />}
      {aviso}
    </div>
  );
}

const condicao = (l: Lancamento) => (l.condicao === "parcelado" ? `${l.parcelas_total}x` : l.condicao === "recorrente" ? "Recorrente" : "1x");
