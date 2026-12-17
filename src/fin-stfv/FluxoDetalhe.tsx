// src/fin-stfv/FluxoDetalhe.tsx — a lista que abre ao clicar num valor do Fluxo de caixa; cada linha abre o lançamento.
import { useEffect, useMemo, useState } from "react";
import type { Situacao, TipoLanc } from "./db";
import { brl, brlR, dataBR, hoje, r2, semAcento } from "./fmt";
import { Botao, Modal, SituacaoChip, msgErro, useAviso, useIndices } from "./comp";
import { DetalheModal } from "./Janelas";
import LancamentoForm from "./LancamentoForm";
import { baixarCsv } from "./csv";
import { detalharFluxo, lancamentoDoItem, type Alvo, type ItemFluxo } from "./fluxoItens";

const POR_VEZ = 200;

export default function FluxoDetalhe({ alvo, onFechar, onMudou }: { alvo: Alvo; onFechar: () => void; onMudou: () => void }) {
  const idx = useIndices();
  const [aviso, avisar] = useAviso();
  const [itens, setItens] = useState<ItemFluxo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [mostrar, setMostrar] = useState(POR_VEZ);
  const [lanc, setLanc] = useState<string | null>(null);
  const [editar, setEditar] = useState<{ id: string; tipo: TipoLanc } | null>(null);
  const [rodada, setRodada] = useState(0);
  const [mudou, setMudou] = useState(false);
  const transf = alvo.tipo === "te" || alvo.tipo === "ts" || alvo.tipo === "transf";

  useEffect(() => {
    let vivo = true; setItens(null);
    detalharFluxo(alvo, hoje()).then((l) => { if (vivo) { setItens(l); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [alvo, rodada]);

  const lista = useMemo(() => {
    const ws = semAcento(busca.trim()).split(/\s+/).filter(Boolean);
    return (itens ?? []).filter((i) => {
      const t = semAcento(`${i.descricao} ${(i.pessoa && idx.pessoa[i.pessoa]?.nome) || ""} ${(i.categoria && idx.cat[i.categoria]?.nome) || ""} ${(i.conta && idx.conta[i.conta]?.nome) || ""} ${brl(Math.abs(i.valor))}`);
      return ws.every((w) => t.includes(w));
    });
  }, [itens, busca, idx]);
  const soma = r2(lista.reduce((s, i) => s + i.valor, 0));
  const total = r2((itens ?? []).reduce((s, i) => s + i.valor, 0));
  const difere = itens !== null && !mudou && Math.abs(total - alvo.valor) >= 0.05;

  const fechar = () => { if (mudou) onMudou(); onFechar(); };
  const recarregar = (m: string) => { avisar(m); setMudou(true); setRodada((r) => r + 1); };
  async function abrir(i: ItemFluxo) {
    if (transf) return;
    try { const id = await lancamentoDoItem(i); if (id) setLanc(id); } catch (e) { avisar(msgErro(e), true); }
  }
  function exportar() {
    baixarCsv("fluxo-de-caixa-detalhe.csv", ["Data", "Descrição", "Cliente/Fornecedor", "Categoria", "Conta", "Valor"],
      lista.map((i) => [dataBR(i.data), i.descricao, (i.pessoa && idx.pessoa[i.pessoa]?.nome) || "", (i.categoria && idx.cat[i.categoria]?.nome) || "", (i.conta && idx.conta[i.conta]?.nome) || "", brl(i.valor)]));
  }

  return (
    <>
      {aviso}
      {/* Com o lançamento aberto por cima, a lista some (o Esc fecharia as duas) e volta no lugar ao fechar. */}
      <Modal aberto={!lanc && !editar} titulo={alvo.titulo} onFechar={fechar} largura={1000}
        rodape={<><Botao onClick={exportar} disabled={!lista.length}>Exportar</Botao><Botao variante="primario" onClick={fechar}>Fechar</Botao></>}>
        {erro ? <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p> : itens === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
          <div>
            <div className="stfv-barra">
              <input className="rel-input" style={{ maxWidth: 320 }} placeholder="Buscar descrição, pessoa, categoria ou valor" value={busca} onChange={(e) => { setBusca(e.target.value); setMostrar(POR_VEZ); }} />
              <span style={{ marginLeft: "auto", fontSize: 13, color: "var(--ink2)" }}>{lista.length} {transf ? "transferência" : "lançamento"}{lista.length === 1 ? "" : "s"} · <b style={{ color: soma < 0 ? "var(--err-ink)" : "var(--ink)" }}>{brlR(soma)}</b></span>
            </div>
            {difere && <p style={{ fontSize: 12.5, color: "var(--ink2)", marginBottom: 8 }}>A lista soma {brlR(total)} e a tela mostra {brlR(alvo.valor)}: algo mudou depois que o relatório foi aberto. Recarregue a página para atualizar.</p>}
            <div style={{ overflowX: "auto" }}>
              <table className="stfv-tab">
                <thead><tr><th>Data</th><th>Descrição</th><th>{alvo.tipo === "receber" ? "Cliente" : alvo.tipo === "pagar" ? "Fornecedor" : "Tipo"}</th><th>Conta</th><th>Situação</th><th className="num">Valor</th></tr></thead>
                <tbody>
                  {!lista.length && <tr><td colSpan={6} style={{ color: "var(--ink3)" }}>Nenhum lançamento.</td></tr>}
                  {lista.slice(0, mostrar).map((i) => (
                    <tr key={i.chave} style={{ cursor: transf ? undefined : "pointer" }} onClick={() => void abrir(i)}>
                      <td style={{ whiteSpace: "nowrap" }}>{dataBR(i.data)}</td>
                      <td>
                        {transf ? <b style={{ fontWeight: 600 }}>{i.descricao}</b> : (
                          <button type="button" style={{ textAlign: "left", fontWeight: 600, color: "var(--ink)" }} title="Abrir o lançamento" onClick={(e) => { e.stopPropagation(); void abrir(i); }}>{i.descricao || "(sem descrição)"}</button>
                        )}
                        {!transf && <div style={{ fontSize: 12, color: "var(--ink3)" }}>{(i.categoria && idx.cat[i.categoria]?.nome) || "Sem categoria"}</div>}
                      </td>
                      <td>{transf ? (i.valor < 0 ? "Saída" : "Entrada") : (i.pessoa && idx.pessoa[i.pessoa]?.nome) || "—"}</td>
                      <td>{(i.conta && idx.conta[i.conta]?.nome) || "—"}</td>
                      <td>{transf ? "Transferência" : <SituacaoChip s={i.situacao as Situacao} tipo={alvo.tipo as TipoLanc} />}</td>
                      <td className="num" style={{ color: i.valor < 0 ? "var(--err-ink)" : undefined }}>{brl(i.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {lista.length > mostrar && <p style={{ textAlign: "center", marginTop: 10 }}><Botao onClick={() => setMostrar((n) => n + POR_VEZ)}>Mostrar mais ({lista.length - mostrar})</Botao></p>}
          </div>
        )}
      </Modal>
      {lanc && !editar && <DetalheModal lancId={lanc} onFechar={() => setLanc(null)} onMudou={recarregar} onEditar={(id, tipo) => setEditar({ id, tipo })} onClonar={() => avisar("Para clonar, use Contas a pagar ou Contas a receber.")} />}
      {editar && <LancamentoForm tipo={editar.tipo} editarId={editar.id} onFechar={() => setEditar(null)} onSalvo={(m) => { setEditar(null); recarregar(m); }} />}
    </>
  );
}
