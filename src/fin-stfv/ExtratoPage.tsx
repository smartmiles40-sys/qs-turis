// src/fin-stfv/ExtratoPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Extrato de movimentações (mapa §4): receitas + despesas +
// transferências numa lista só. Parte realizada pela data da baixa; parte em
// aberto pela data de vencimento. "Nova" → Receita | Despesa | Transferência.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ParcelaV, Situacao, TipoLanc } from "./db";
import { brl, dataBR, hoje, lerValor, periodoDoMes, semAcento, type Periodo } from "./fmt";
import { baixasNoPeriodo, criarTransferencia, excluirTransferencia, parcelasPorIds, parcelasPorVencimento, saldos, transferenciasNoPeriodo } from "./api";
import { Botao, Campo, CartaoTotal, ContaSelect, Entrada, MenuAcoes, Modal, Multi, PeriodoFiltro, SituacaoChip, msgErro, useAviso, useCad, useIndices } from "./comp";
import LancamentoForm from "./LancamentoForm";
import { DetalheModal } from "./Janelas";
import { baixarCsv } from "./csv";

interface Linha {
  chave: string; data: string; descricao: string; valor: number; tipo: TipoLanc | "transferencia";
  situacao: Situacao | "transferencia"; conta_id: string | null; categoria_id: string | null; pessoa_id: string | null;
  lancamento_id: string | null; transferencia_id: string | null; realizado: boolean;
}

export default function ExtratoPage() {
  const cad = useCad();
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(hoje()));
  const [linhas, setLinhas] = useState<Linha[] | null>(null);
  const [saldoContas, setSaldoContas] = useState<Record<string, number>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [rodada, setRodada] = useState(0);
  const [busca, setBusca] = useState("");
  const [fContas, setFContas] = useState<string[]>([]);
  const [fTipo, setFTipo] = useState<string[]>([]);
  const [fSit, setFSit] = useState<string[]>([]);
  const [fCats, setFCats] = useState<string[]>([]);
  const [novo, setNovo] = useState<"pagar" | "receber" | "transf" | null>(null);
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [pagina, setPagina] = useState(0);
  const POR = 50;

  useEffect(() => {
    let vivo = true;
    setLinhas(null);
    (async () => {
      const [abertas, baixas, transf, sal] = await Promise.all([
        parcelasPorVencimento(null, periodo.de, periodo.ate), baixasNoPeriodo(periodo.de, periodo.ate), transferenciasNoPeriodo(periodo.de, periodo.ate), saldos(),
      ]);
      const conhecidas = new Map(abertas.map((p) => [p.id, p]));
      const faltam = [...new Set(baixas.map((b) => b.parcela_id).filter((id) => !conhecidas.has(id)))];
      (await parcelasPorIds(faltam)).forEach((p) => conhecidas.set(p.id, p));
      const out: Linha[] = [];
      const sinal = (t: TipoLanc) => (t === "receber" ? 1 : -1);
      for (const p of abertas) {
        if (p.saldo <= 0 || p.situacao === "desconsiderado") continue;
        out.push({ chave: `a-${p.id}`, data: p.vencimento, descricao: rotulo(p), valor: sinal(p.tipo) * p.saldo, tipo: p.tipo, situacao: p.situacao,
          conta_id: p.conta_id, categoria_id: p.categoria_id, pessoa_id: p.pessoa_id, lancamento_id: p.lancamento_id, transferencia_id: null, realizado: false });
      }
      for (const b of baixas) {
        const p = conhecidas.get(b.parcela_id);
        if (!p) continue;
        out.push({ chave: `b-${b.id}`, data: b.data, descricao: rotulo(p), valor: sinal(p.tipo) * (b.valor + b.juros + b.multa - b.desconto), tipo: p.tipo, situacao: "pago",
          conta_id: b.conta_id, categoria_id: p.categoria_id, pessoa_id: p.pessoa_id, lancamento_id: p.lancamento_id, transferencia_id: null, realizado: true });
      }
      for (const t of transf) {
        out.push({ chave: `ts-${t.id}`, data: t.data, descricao: t.descricao, valor: -t.valor, tipo: "transferencia", situacao: "transferencia", conta_id: t.conta_origem_id, categoria_id: null, pessoa_id: null, lancamento_id: null, transferencia_id: t.id, realizado: true });
        out.push({ chave: `te-${t.id}`, data: t.data, descricao: t.descricao, valor: t.valor, tipo: "transferencia", situacao: "transferencia", conta_id: t.conta_destino_id, categoria_id: null, pessoa_id: null, lancamento_id: null, transferencia_id: t.id, realizado: true });
      }
      out.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.descricao.localeCompare(b.descricao)));
      if (vivo) { setLinhas(out); setSaldoContas(sal); setErro(null); }
    })().catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [periodo, rodada]);
  const recarregar = useCallback((m?: string) => { setRodada((r) => r + 1); if (m) avisar(m); }, [avisar]);
  useEffect(() => { setPagina(0); }, [busca, fContas, fTipo, fSit, fCats, periodo]);

  const filtradas = useMemo(() => {
    const q = semAcento(busca.trim());
    return (linhas ?? []).filter((l) => {
      if (fContas.length && !fContas.includes(l.conta_id ?? "")) return false;
      if (fTipo.length && !fTipo.includes(l.tipo)) return false;
      if (fSit.length && !fSit.includes(l.realizado ? "realizado" : "aberto")) return false;
      if (fCats.length && !fCats.includes(l.categoria_id ?? "")) return false;
      if (q) {
        const extra = `${l.pessoa_id ? idx.pessoa[l.pessoa_id]?.nome ?? "" : ""} ${l.categoria_id ? idx.cat[l.categoria_id]?.nome ?? "" : ""} ${brl(Math.abs(l.valor))}`;
        if (!semAcento(`${l.descricao} ${extra}`).includes(q)) return false;
      }
      return true;
    });
  }, [linhas, busca, fContas, fTipo, fSit, fCats, idx]);

  const tot = useMemo(() => {
    const t = { recAberto: 0, recReal: 0, despAberto: 0, despReal: 0 };
    for (const l of filtradas) {
      if (l.tipo === "receber") { if (l.realizado) t.recReal += l.valor; else t.recAberto += l.valor; }
      if (l.tipo === "pagar") { if (l.realizado) t.despReal += l.valor; else t.despAberto += l.valor; }
    }
    return t;
  }, [filtradas]);
  const totalPeriodo = filtradas.reduce((s, l) => s + (l.tipo === "transferencia" && !fContas.length ? 0 : l.valor), 0);
  const saldoSel = (fContas.length ? fContas : cad.contas.map((c) => c.id)).reduce((s, id) => s + (saldoContas[id] ?? 0), 0);
  const paginas = Math.max(1, Math.ceil(filtradas.length / POR));
  const visiveis = filtradas.slice(pagina * POR, (pagina + 1) * POR);

  return (
    <div>
      <div className="stfv-barra">
        <Botao variante="primario" onClick={() => setNovo("receber")}>Nova receita</Botao>
        <Botao variante="primario" onClick={() => setNovo("pagar")}>Nova despesa</Botao>
        <Botao onClick={() => setNovo("transf")}>Nova transferência</Botao>
        <Botao onClick={() => baixarCsv(`extrato-${periodo.de}-a-${periodo.ate}.csv`, ["Data", "Descrição", "Tipo", "Conta", "Categoria", "Cliente/Fornecedor", "Situação", "Valor"],
          filtradas.map((l) => [dataBR(l.data), l.descricao, l.tipo === "receber" ? "Receita" : l.tipo === "pagar" ? "Despesa" : "Transferência", l.conta_id ? idx.conta[l.conta_id]?.nome ?? "" : "",
            l.categoria_id ? idx.cat[l.categoria_id]?.nome ?? "" : "", l.pessoa_id ? idx.pessoa[l.pessoa_id]?.nome ?? "" : "", l.realizado ? "Realizado" : "Em aberto", brl(l.valor)]))} disabled={!filtradas.length}>Exportar</Botao>
        <Botao onClick={() => window.print()}>Imprimir</Botao>
        <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink2)" }}>Saldo atual {fContas.length ? "das contas filtradas" : "de todas as contas"}: <b style={{ color: saldoSel < 0 ? "var(--err-ink)" : "var(--ink)" }}>R$ {brl(saldoSel)}</b></span>
      </div>
      <div className="stfv-barra">
        <PeriodoFiltro rotulo="Período" valor={periodo} onChange={setPeriodo} />
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Pesquisar no período selecionado" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <Multi rotulo="Conta" opcoes={cad.contas.map((c) => ({ id: c.id, rotulo: c.nome }))} valor={fContas} onChange={setFContas} />
        <Multi rotulo="Tipo" opcoes={[{ id: "receber", rotulo: "Receita" }, { id: "pagar", rotulo: "Despesa" }, { id: "transferencia", rotulo: "Transferência" }]} valor={fTipo} onChange={setFTipo} />
        <Multi rotulo="Situação" opcoes={[{ id: "realizado", rotulo: "Realizado" }, { id: "aberto", rotulo: "Em aberto" }]} valor={fSit} onChange={setFSit} />
        <Multi rotulo="Categoria" opcoes={cad.categorias.filter((c) => !c.eh_grupo).map((c) => ({ id: c.id, rotulo: `${c.nome} (${c.tipo})` }))} valor={fCats} onChange={setFCats} />
      </div>
      <div className="stfv-cards">
        <CartaoTotal rotulo="Receitas em aberto (R$)" valor={tot.recAberto} cor="verde" />
        <CartaoTotal rotulo="Receitas realizadas (R$)" valor={tot.recReal} cor="verde" />
        <CartaoTotal rotulo="Despesas em aberto (R$)" valor={tot.despAberto} cor="verm" />
        <CartaoTotal rotulo="Despesas realizadas (R$)" valor={tot.despReal} cor="verm" />
        <CartaoTotal rotulo="Total do período (R$)" valor={totalPeriodo} cor="azul" />
      </div>
      {erro && <div role="alert" style={{ color: "var(--err-ink)", marginBottom: 10 }}>Não carregou: {erro}</div>}
      <div className="rel-card" style={{ overflow: "hidden" }}>
        <div style={{ overflowX: "auto" }}>
          <table className="stfv-tab" style={{ minWidth: 760 }}>
            <thead><tr><th>Data</th><th>Resumo do lançamento</th><th>Conta</th><th>Situação</th><th className="num">Valor (R$)</th><th /></tr></thead>
            <tbody>
              {linhas === null && !erro && <tr><td colSpan={6} style={{ color: "var(--ink3)" }}>Carregando…</td></tr>}
              {linhas !== null && !visiveis.length && <tr><td colSpan={6} style={{ color: "var(--ink3)", padding: 24, textAlign: "center" }}>Nenhuma movimentação no período.</td></tr>}
              {visiveis.map((l) => (
                <tr key={l.chave} style={{ cursor: l.lancamento_id ? "pointer" : undefined }} onClick={() => l.lancamento_id && setDetalhe(l.lancamento_id)}>
                  <td style={{ whiteSpace: "nowrap" }}>{dataBR(l.data)}</td>
                  <td>
                    <div style={{ fontWeight: 600 }}>{l.tipo === "transferencia" ? (l.valor < 0 ? "Transferência de saída · " : "Transferência de entrada · ") : ""}{l.descricao}</div>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginTop: 3 }}>
                      {l.categoria_id && <span className="stfv-tag">{idx.cat[l.categoria_id]?.nome}</span>}
                      {l.pessoa_id && <span className="stfv-tag">{idx.pessoa[l.pessoa_id]?.nome}</span>}
                    </div>
                  </td>
                  <td style={{ fontSize: 12.5 }}>{l.conta_id ? idx.conta[l.conta_id]?.nome : "—"}</td>
                  <td>{l.situacao === "transferencia" ? <span className="stfv-sit" data-p style={{ color: "var(--ink2)", ["--dot" as string]: "var(--ink3)" }}>Transferência</span> : <SituacaoChip s={l.situacao} tipo={l.tipo as TipoLanc} />}</td>
                  <td className="num" style={{ color: l.valor < 0 ? "var(--err-ink)" : undefined, fontWeight: 600 }}>{brl(l.valor)}</td>
                  <td onClick={(e) => e.stopPropagation()}>
                    {l.transferencia_id
                      ? <MenuAcoes itens={[{ rotulo: "Excluir transferência", perigo: true, onClick: async () => { if (!confirm("Excluir esta transferência?")) return; try { await excluirTransferencia(l.transferencia_id!); recarregar("Transferência excluída."); } catch (e) { avisar(msgErro(e), true); } } }]} />
                      : <MenuAcoes itens={[{ rotulo: "Ver detalhes do lançamento", onClick: () => setDetalhe(l.lancamento_id) }]} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="stfv-rod" style={{ justifyContent: "space-between" }}>
          <span>{filtradas.length} movimentação(ões) · Valor total do período: <b>R$ {brl(totalPeriodo)}</b></span>
          <span style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <Botao variante="fantasma" disabled={pagina === 0} onClick={() => setPagina((p) => p - 1)}>Anterior</Botao>
            <span>Página {pagina + 1} de {paginas}</span>
            <Botao variante="fantasma" disabled={pagina >= paginas - 1} onClick={() => setPagina((p) => p + 1)}>Próxima</Botao>
          </span>
        </div>
      </div>

      {(novo === "pagar" || novo === "receber") && <LancamentoForm tipo={novo} onFechar={() => setNovo(null)} onSalvo={(m) => recarregar(m)} />}
      {novo === "transf" && <TransferenciaModal saldos={saldoContas} onFechar={() => setNovo(null)} onFeito={(m) => recarregar(m)} />}
      {detalhe && <DetalheModal lancId={detalhe} onFechar={() => setDetalhe(null)} onMudou={(m) => recarregar(m)} onEditar={() => avisar("Para editar, abra o lançamento em Contas a pagar/receber.")} onClonar={() => avisar("Para clonar, use Contas a pagar/receber.")} />}
      {aviso}
    </div>
  );
}

function rotulo(p: ParcelaV): string {
  const pref = p.condicao === "recorrente" ? `${p.serie_n}/${p.serie_total} ` : p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total} ` : "";
  return pref + p.descricao;
}

function TransferenciaModal({ saldos, onFechar, onFeito }: { saldos: Record<string, number>; onFechar: () => void; onFeito: (m: string) => void }) {
  const [origem, setOrigem] = useState<string | null>(null);
  const [destino, setDestino] = useState<string | null>(null);
  const [descricao, setDescricao] = useState("");
  const [data, setData] = useState(hoje());
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  async function salvar() {
    const v = lerValor(valor);
    if (!origem || !destino) return setErro("Escolha a conta de origem e a de destino.");
    if (origem === destino) return setErro("Origem e destino precisam ser contas diferentes.");
    if (!descricao.trim()) return setErro("Informe a descrição.");
    if (!data) return setErro("Informe a data da transferência.");
    if (v <= 0) return setErro("Informe o valor.");
    setSalvando(true);
    try { await criarTransferencia({ conta_origem_id: origem, conta_destino_id: destino, descricao: descricao.trim(), data, valor: v }); onFeito("Transferência salva."); onFechar(); }
    catch (e) { setErro(msgErro(e)); } finally { setSalvando(false); }
  }
  return (
    <Modal aberto titulo="Nova transferência entre contas" onFechar={onFechar} largura={560}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Botao></>}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      <div className="stfv-grid">
        <Campo rotulo="Conta de origem *" dica={origem ? `Saldo disponível: R$ ${brl(saldos[origem] ?? 0)}` : undefined}><ContaSelect value={origem} onChange={setOrigem} /></Campo>
        <Campo rotulo="Conta de destino *"><ContaSelect value={destino} onChange={setDestino} /></Campo>
        <Campo rotulo="Descrição *"><Entrada value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
        <Campo rotulo="Data da transferência *"><Entrada type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo rotulo="Valor *"><Entrada inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} onBlur={() => setValor(brl(lerValor(valor)))} /></Campo>
      </div>
    </Modal>
  );
}
