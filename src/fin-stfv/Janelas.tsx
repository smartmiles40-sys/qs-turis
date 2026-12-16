// src/fin-stfv/Janelas.tsx
// -----------------------------------------------------------------------------
// Janelas do Contas a pagar/receber: "Informar pagamento/recebimento" (baixa
// total ou parcial), "Detalhes da despesa/receita" e as janelas das ações em
// lote (Definir como pago, Alterar vencimento e/ou previsão, Alterar valor,
// Alterar conta). Mapa §2.4 e §3.4.
// -----------------------------------------------------------------------------
import { useEffect, useState, type ReactNode } from "react";
import type { Baixa, Lancamento, ParcelaV, Rateio, TipoLanc } from "./db";
import { brl, dataBR, hoje, lerValor, r2, somaMeses } from "./fmt";
import {
  alterarValorParcelas, atualizarParcelas, baixar, baixarEmLote, baixasDasParcelas, editarBaixa, editarParcela, lancamento,
  parcelasDoLancamento, rateiosDe, repetirLancamento, voltarParaEmAberto,
} from "./api";
import { Botao, Campo, ContaSelect, Entrada, Modal, SituacaoChip, msgErro, useIndices } from "./comp";
import { FormaSelect } from "./LancamentoForm";
import Anexos from "./Anexos";
import { emitirRecibo } from "./recibo";
import { fin, numerar } from "./db";

// ── Informar pagamento / recebimento ─────────────────────────────────────────
export function BaixaModal({ parcela, baixaEditar, onFechar, onFeito }: {
  parcela: ParcelaV; baixaEditar?: Baixa | null; onFechar: () => void; onFeito: (msg: string) => void;
}) {
  const ehPagar = parcela.tipo === "pagar";
  // 12/12: conta vencida → data do pagamento vem com HOJE (antes vinha com o vencimento).
  const [data, setData] = useState(baixaEditar?.data ?? (parcela.vencimento < hoje() ? hoje() : parcela.vencimento));
  const [forma, setForma] = useState(baixaEditar?.forma_pagamento ?? parcela.forma_pagamento ?? "");
  const [conta, setConta] = useState<string | null>(baixaEditar?.conta_id ?? parcela.conta_id);
  const [valor, setValor] = useState(brl(baixaEditar?.valor ?? parcela.saldo));
  const [juros, setJuros] = useState(brl(baixaEditar?.juros ?? 0));
  const [multa, setMulta] = useState(brl(baixaEditar?.multa ?? 0));
  const [desc, setDesc] = useState(brl(baixaEditar?.desconto ?? 0));
  const [obs, setObs] = useState(baixaEditar?.observacao ?? "");
  // 14/12 (Milena): alterar o vencimento aqui mesmo e "repetir" (tornar recorrente) ao baixar.
  const [venc, setVenc] = useState(parcela.vencimento);
  const podeRepetir = !baixaEditar && parcela.condicao !== "recorrente";
  const [repetir, setRepetir] = useState(false);
  const [vezes, setVezes] = useState("11");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const total = r2(lerValor(valor) + lerValor(juros) + lerValor(multa) - lerValor(desc));
  const limite = r2(parcela.saldo + (baixaEditar?.valor ?? 0));

  async function confirmar() {
    const v = lerValor(valor);
    if (!data) return setErro(`Informe a data do ${ehPagar ? "pagamento" : "recebimento"}.`);
    if (!conta) return setErro("Escolha a conta.");
    if (v <= 0) return setErro(`Informe o valor ${ehPagar ? "pago" : "recebido"}.`);
    if (v > limite) return setErro(`O valor não pode passar do saldo em aberto (R$ ${brl(limite)}).`);
    if (lerValor(desc) > v + lerValor(juros) + lerValor(multa)) return setErro("O desconto não pode ser maior que o valor pago + juros + multa.");
    if (!venc) return setErro("Informe o vencimento.");
    const nVezes = Math.floor(Number(vezes) || 0);
    if (repetir && (nVezes < 1 || nVezes > 60)) return setErro("Repetir: de 1 a 60 vezes.");
    setSalvando(true); setErro(null);
    try {
      if (venc !== parcela.vencimento) await editarParcela(parcela.id, { vencimento: venc });
      const dados = { parcela_id: parcela.id, data, valor: v, juros: lerValor(juros), multa: lerValor(multa), desconto: lerValor(desc), conta_id: conta, forma_pagamento: forma || null, observacao: obs || null };
      if (baixaEditar) await editarBaixa(baixaEditar.id, dados); else await baixar(dados);
      let extra = "";
      if (repetir && podeRepetir) {
        const n = await repetirLancamento(parcela.lancamento_id, { vencimento: venc, valor: parcela.valor }, nVezes);
        extra = ` Criadas mais ${n} ${ehPagar ? "despesas" : "receitas"} mensais (recorrente), a partir de ${dataBR(somaMeses(venc, 1, Number(venc.slice(8, 10))))}.`;
      }
      onFeito((v < limite ? `Baixa parcial registrada. Restam R$ ${brl(r2(limite - v))} em aberto.` : `${ehPagar ? "Pagamento" : "Recebimento"} registrado.`) + extra);
      onFechar();
    } catch (e) { setErro(msgErro(e)); } finally { setSalvando(false); }
  }

  const titulo = baixaEditar ? (ehPagar ? "Editar pagamento" : "Editar recebimento") : (ehPagar ? "Informar pagamento" : "Informar recebimento");
  return (
    <Modal aberto titulo={titulo} onFechar={onFechar} largura={620}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar} disabled={salvando}>Cancelar</Botao>
        <Botao variante="primario" onClick={confirmar} disabled={salvando}>{salvando ? "Salvando…" : ehPagar ? "Confirmar pagamento" : "Confirmar recebimento"}</Botao>
      </>}>
      <p style={{ fontSize: 13, color: "var(--ink2)", marginBottom: 12 }}>
        Você pode fazer o {ehPagar ? "pagamento" : "recebimento"} total ou parcial do saldo da parcela. O valor restante ficará em aberto.
      </p>
      <p style={{ fontSize: 13, marginBottom: 12 }}><b>{parcela.descricao}</b>{parcela.parcelas_total > 1 ? ` · parcela ${parcela.numero}/${parcela.parcelas_total}` : ""}</p>
      {erro && <div role="alert" style={{ background: "var(--err-bg)", color: "var(--err-ink)", borderRadius: 10, padding: "8px 12px", fontSize: 13, marginBottom: 10 }}>{erro}</div>}
      <div className="stfv-grid">
        <Campo rotulo="Valor da parcela"><Entrada value={brl(parcela.valor)} disabled /></Campo>
        <Campo rotulo="Vencimento *" dica={venc !== parcela.vencimento ? `Era ${dataBR(parcela.vencimento)}: muda ao confirmar.` : undefined}><Entrada type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></Campo>
        <Campo rotulo={`Data do ${ehPagar ? "pagamento" : "recebimento"} *`}><Entrada type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>
        <Campo rotulo="Forma de pagamento"><FormaSelect value={forma} onChange={setForma} /></Campo>
        <Campo rotulo="Conta *"><ContaSelect value={conta} onChange={setConta} /></Campo>
        <Campo rotulo={`Valor ${ehPagar ? "pago" : "recebido"} *`} dica={`Em aberto: R$ ${brl(limite)}`}><Entrada inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} onBlur={() => setValor(brl(lerValor(valor)))} /></Campo>
        <Campo rotulo="Juros *"><Entrada inputMode="decimal" value={juros} onChange={(e) => setJuros(e.target.value)} onBlur={() => setJuros(brl(lerValor(juros)))} /></Campo>
        <Campo rotulo="Multa *"><Entrada inputMode="decimal" value={multa} onChange={(e) => setMulta(e.target.value)} onBlur={() => setMulta(brl(lerValor(multa)))} /></Campo>
        <Campo rotulo="Desconto *"><Entrada inputMode="decimal" value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => setDesc(brl(lerValor(desc)))} /></Campo>
      </div>
      <p style={{ fontSize: 14, marginTop: 12 }}>Total {ehPagar ? "pago" : "recebido"}: <b>R$ {brl(total)}</b></p>
      <div style={{ marginTop: 10 }}>
        <Campo rotulo="Observações"><textarea className="rel-input" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} /></Campo>
      </div>
      {podeRepetir && (
        <div style={{ marginTop: 12, border: "1px solid var(--line)", borderRadius: 10, padding: "10px 12px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 600, cursor: "pointer" }}>
            <input type="checkbox" className="stfv-chk" checked={repetir} onChange={(e) => setRepetir(e.target.checked)} />
            Repetir {ehPagar ? "esta despesa" : "esta receita"} (recorrente)
          </label>
          {repetir && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 10, marginTop: 8 }}>
              <Campo rotulo="Quantas vezes mais (mensal)"><Entrada inputMode="numeric" value={vezes} onChange={(e) => setVezes(e.target.value.replace(/\D/g, "").slice(0, 2))} style={{ maxWidth: 120 }} /></Campo>
              <p style={{ fontSize: 12.5, color: "var(--ink3)", margin: 0, flex: 1, minWidth: 220 }}>
                Cria {Number(vezes) || 0} {ehPagar ? "despesa(s)" : "receita(s)"} de R$ {brl(parcela.valor)} todo dia {Number(venc.slice(8, 10)) || ""}, a partir de {venc ? dataBR(somaMeses(venc, 1, Number(venc.slice(8, 10)))) : "—"}, com o mesmo {ehPagar ? "fornecedor" : "cliente"}, categoria e centro de custo. Elas ficam em aberto, como série recorrente.
              </p>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Detalhes do lançamento ───────────────────────────────────────────────────
export function DetalheModal({ lancId, onFechar, onEditar, onClonar, onMudou }: {
  lancId: string; onFechar: () => void; onEditar: (id: string, tipo: TipoLanc) => void; onClonar: (id: string) => void; onMudou: (msg: string) => void;
}) {
  const idx = useIndices();
  const [l, setL] = useState<Lancamento | null>(null);
  const [ps, setPs] = useState<ParcelaV[]>([]);
  const [bx, setBx] = useState<Baixa[]>([]);
  const [rs, setRs] = useState<Rateio[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [baixaDe, setBaixaDe] = useState<{ p: ParcelaV; b?: Baixa } | null>(null);
  const [editParc, setEditParc] = useState<ParcelaV | null>(null);
  const [rodada, setRodada] = useState(0);
  const [serie, setSerie] = useState<ParcelaV[]>([]);

  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const [a, b] = await Promise.all([lancamento(lancId), parcelasDoLancamento(lancId)]);
        if (a.serie_id) {
          const r = await fin.from("stfv_v_parcelas").select("*").eq("serie_id", a.serie_id).order("serie_n");
          if (vivo && !r.error) setSerie((r.data as ParcelaV[]).map(numerar));
        }
        const [c, d] = await Promise.all([baixasDasParcelas(b.map((p) => p.id)), a.rateio ? rateiosDe(lancId) : Promise.resolve([])]);
        if (vivo) { setL(a); setPs(b); setBx(c); setRs(d); }
      } catch (e) { if (vivo) setErro(msgErro(e)); }
    })();
    return () => { vivo = false; };
  }, [lancId, rodada]);

  const recarregar = (msg: string) => { setRodada((r) => r + 1); onMudou(msg); };
  if (!l) return <Modal aberto titulo="Detalhes" onFechar={onFechar}>{erro ? <p style={{ color: "var(--err-ink)" }}>{erro}</p> : <p style={{ color: "var(--ink3)" }}>Carregando…</p>}</Modal>;

  const ehPagar = l.tipo === "pagar";
  const aberto = r2(ps.reduce((s, p) => s + p.saldo, 0));
  const pagoTot = r2(ps.reduce((s, p) => s + p.pago, 0));
  const juros = r2(ps.reduce((s, p) => s + p.juros + p.multa, 0));
  const desc = r2(ps.reduce((s, p) => s + p.desconto, 0));
  const linha = (rot: string, val: ReactNode) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}><span style={{ fontSize: 11.5, color: "var(--ink3)" }}>{rot}</span><span style={{ fontSize: 13.5 }}>{val || "—"}</span></div>
  );

  return (
    <Modal aberto titulo={`Detalhes da ${ehPagar ? "despesa" : "receita"}${l.condicao === "recorrente" ? " recorrente" : ""}`} onFechar={onFechar} largura={940}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar}>Voltar</Botao>
        <Botao onClick={() => onClonar(l.id)}>Clonar lançamento</Botao>
        <Botao onClick={() => onEditar(l.id, l.tipo)}>Editar lançamento</Botao>
        {ps.some((p) => p.saldo > 0) && <Botao variante="primario" onClick={() => setBaixaDe({ p: ps.find((p) => p.saldo > 0)! })}>{ehPagar ? "Informar pagamento" : "Informar recebimento"}</Botao>}
      </>}>
      <div className="stfv-sec" style={{ marginTop: 0 }}>Informações de lançamento</div>
      <div className="stfv-grid">
        {linha(ehPagar ? "Fornecedor" : "Cliente", l.pessoa_id ? idx.pessoa[l.pessoa_id]?.nome : null)}
        {linha("Tipo", l.origem)}
        {linha("Data de competência", dataBR(l.data_competencia))}
        {linha("Categoria", l.rateio ? "Rateio" : l.categoria_id ? idx.cat[l.categoria_id]?.nome : null)}
        {linha("Centro de custo", l.rateio ? "Rateio" : l.centro_custo_id ? idx.centro[l.centro_custo_id]?.nome : null)}
        {linha("Código de referência", l.codigo_referencia)}
        {linha("Descrição", l.descricao)}
        {linha("Valor total", `R$ ${brl(l.valor)}`)}
        {!ehPagar && l.nsu ? linha("NSU", l.nsu) : null}
      </div>
      {rs.length > 0 && (
        <>
          <div className="stfv-sec">Rateio</div>
          <table className="stfv-tab"><thead><tr><th>Categoria</th><th>Centro de custo</th><th className="num">%</th><th className="num">Valor (R$)</th></tr></thead>
            <tbody>{rs.map((r, i) => <tr key={i}><td>{idx.cat[r.categoria_id]?.nome}</td><td>{r.centro_custo_id ? idx.centro[r.centro_custo_id]?.nome : "—"}</td><td className="num">{brl(r.percentual)}</td><td className="num">{brl(r.valor)}</td></tr>)}</tbody>
          </table>
        </>
      )}
      {l.condicao === "recorrente" && (
        <>
          <div className="stfv-sec">Informações de recorrência</div>
          <div className="stfv-grid">
            {linha("Lançamento recorrente?", `${l.serie_n}/${l.serie_total}`)}
            {linha("Configuração de recorrência", l.recorrencia ? `A cada ${l.recorrencia.intervalo} ${l.recorrencia.frequencia === "mes" ? "mês(es)" : l.recorrencia.frequencia === "ano" ? "ano(s)" : l.recorrencia.frequencia === "semana" ? "semana(s)" : "dia(s)"}, ${l.recorrencia.ocorrencias} vez(es)` : null)}
          </div>
        </>
      )}

      {serie.length > 1 && (
        <details style={{ marginTop: 10 }}>
          <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 700 }}>Recorrências ({serie.length})</summary>
          <table className="stfv-tab" style={{ marginTop: 6 }}>
            <thead><tr><th>Lançamento</th><th>Data de vencimento</th><th className="num">Valor</th><th>Situação</th></tr></thead>
            <tbody>{serie.map((p) => (
              <tr key={p.id} style={p.lancamento_id === l.id ? { fontWeight: 700 } : undefined}><td>{p.serie_n}/{p.serie_total} {p.descricao}</td><td>{dataBR(p.vencimento)}</td><td className="num">{brl(p.valor)}</td><td><SituacaoChip s={p.situacao} tipo={p.tipo} /></td></tr>
            ))}</tbody>
          </table>
        </details>
      )}
      <div className="stfv-sec">Informações detalhadas do {ehPagar ? "pagamento" : "recebimento"}</div>
      <div style={{ overflowX: "auto" }}>
        <table className="stfv-tab">
          <thead><tr><th>Vencimento</th><th>Forma de pagamento</th><th>Conta</th><th className="num">Valor R$</th><th className="num">Juros/Multa R$</th><th className="num">Desconto R$</th><th>Situação</th><th /></tr></thead>
          <tbody>
            {ps.map((p) => (
              <tr key={p.id}>
                <td>{p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total} · ` : ""}{dataBR(p.vencimento)}</td>
                <td>{p.forma_pagamento ?? "—"}</td>
                <td>{p.conta_id ? idx.conta[p.conta_id]?.nome : "—"}</td>
                <td className="num">{brl(p.valor)}</td>
                <td className="num">{brl(p.juros + p.multa)}</td>
                <td className="num">{brl(p.desconto)}</td>
                <td><SituacaoChip s={p.situacao} tipo={p.tipo} />{p.agendado && p.situacao !== "pago" ? <span className="stfv-tag" style={{ marginLeft: 4 }}>Agendado</span> : null}</td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {p.saldo > 0 && <Botao variante="fantasma" onClick={() => setBaixaDe({ p })}>{ehPagar ? "Pagar" : "Receber"}</Botao>}
                  <Botao variante="fantasma" onClick={() => setEditParc(p)}>Editar</Botao>
                  {ehPagar && p.saldo > 0 && <Botao variante="fantasma" onClick={async () => { try { await atualizarParcelas([p.id], { agendado: !p.agendado }); recarregar(p.agendado ? "Agendamento desmarcado." : "Marcado como agendado."); } catch (e) { setErro(msgErro(e)); } }}>{p.agendado ? "Desmarcar agendado" : "Marcar agendado"}</Botao>}
                  {p.pago > 0 && <Botao variante="fantasma" onClick={async () => { if (!confirm("Voltar esta parcela para em aberto? As baixas dela serão desfeitas.")) return; try { await voltarParaEmAberto([p.id]); recarregar("Parcela voltou para em aberto."); } catch (e) { setErro(msgErro(e)); } }}>Voltar p/ em aberto</Botao>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {bx.length > 0 && (
        <>
          <div className="stfv-sec">Baixas</div>
          <table className="stfv-tab">
            <thead><tr><th>Data</th><th>Conta</th><th>Forma</th><th className="num">Valor</th><th className="num">Juros</th><th className="num">Multa</th><th className="num">Desconto</th><th /></tr></thead>
            <tbody>{bx.map((b) => (
              <tr key={b.id}>
                <td>{dataBR(b.data)}</td><td>{idx.conta[b.conta_id]?.nome}</td><td>{b.forma_pagamento ?? "—"}</td>
                <td className="num">{brl(b.valor)}</td><td className="num">{brl(b.juros)}</td><td className="num">{brl(b.multa)}</td><td className="num">{brl(b.desconto)}</td>
                <td style={{ whiteSpace: "nowrap" }}><Botao variante="fantasma" onClick={() => setBaixaDe({ p: ps.find((p) => p.id === b.parcela_id)!, b })}>{ehPagar ? "Editar pagamento" : "Editar recebimento"}</Botao>
                  <Botao variante="fantasma" onClick={() => emitirRecibo(ps.find((p) => p.id === b.parcela_id)!, b).catch((e) => setErro(msgErro(e)))}>Emitir recibo</Botao></td>
              </tr>
            ))}</tbody>
          </table>
        </>
      )}
      <div style={{ display: "flex", gap: 24, justifyContent: "flex-end", marginTop: 12, fontSize: 13 }}>
        <span>Parcelas: <b>R$ {brl(l.valor)}</b></span>
        <span>Juros/Multas: <b>R$ {brl(juros)}</b></span>
        <span>Descontos: <b>R$ {brl(desc)}</b></span>
        <span>Valor {ehPagar ? "pago" : "recebido"}: <b>R$ {brl(pagoTot)}</b></span>
        <span>Valor em aberto: <b style={{ color: aberto > 0 ? "var(--err-ink)" : undefined }}>R$ {brl(aberto)}</b></span>
      </div>
      {l.observacoes && (<><div className="stfv-sec">Observações</div><p style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>{l.observacoes}</p></>)}
      <Anexos lancamentoId={l.id} />
      {erro && <p style={{ color: "var(--err-ink)", fontSize: 13, marginTop: 8 }}>{erro}</p>}

      {baixaDe && <BaixaModal parcela={baixaDe.p} baixaEditar={baixaDe.b} onFechar={() => setBaixaDe(null)} onFeito={recarregar} />}
      {editParc && <EditarParcelaModal parcela={editParc} onFechar={() => setEditParc(null)} onFeito={recarregar} />}
    </Modal>
  );
}

export function EditarParcelaModal({ parcela, onFechar, onFeito }: { parcela: ParcelaV; onFechar: () => void; onFeito: (m: string) => void }) {
  const [venc, setVenc] = useState(parcela.vencimento);
  const [prev, setPrev] = useState(parcela.previsao ?? "");
  const [valor, setValor] = useState(brl(parcela.valor));
  const [forma, setForma] = useState(parcela.forma_pagamento ?? "");
  const [conta, setConta] = useState<string | null>(parcela.conta_id);
  const [erro, setErro] = useState<string | null>(null);
  const travaValor = parcela.pago > 0;
  return (
    <Modal aberto titulo={`Editar parcela ${parcela.numero}/${parcela.parcelas_total}`} onFechar={onFechar} largura={560}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao>
        <Botao variante="primario" onClick={async () => {
          try {
            await editarParcela(parcela.id, { vencimento: venc, previsao: prev || null, ...(travaValor ? {} : { valor: lerValor(valor) }), forma_pagamento: forma || null, conta_id: conta });
            onFeito("Parcela atualizada."); onFechar();
          } catch (e) { setErro(msgErro(e)); }
        }}>Salvar</Botao>
      </>}>
      {erro && <p style={{ color: "var(--err-ink)", fontSize: 13 }}>{erro}</p>}
      <div className="stfv-grid">
        <Campo rotulo="Vencimento *"><Entrada type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></Campo>
        <Campo rotulo={parcela.tipo === "pagar" ? "Previsão de pagamento" : "Previsão de recebimento"}><Entrada type="date" value={prev} onChange={(e) => setPrev(e.target.value)} /></Campo>
        <Campo rotulo="Valor" dica={travaValor ? "Parcela com baixa: valor travado." : "O total do lançamento não muda sozinho."}><Entrada value={valor} disabled={travaValor} onChange={(e) => setValor(e.target.value)} /></Campo>
        <Campo rotulo="Forma de pagamento"><FormaSelect value={forma} onChange={setForma} /></Campo>
        <Campo rotulo="Conta"><ContaSelect value={conta} onChange={setConta} /></Campo>
      </div>
    </Modal>
  );
}

// ── Ações em lote ────────────────────────────────────────────────────────────
export type AcaoLote = "pagar" | "vencimento" | "valor" | "conta";
export function LoteModal({ acao, parcelas, tipo, onFechar, onFeito }: {
  acao: AcaoLote; parcelas: ParcelaV[]; tipo: TipoLanc; onFechar: () => void; onFeito: (msg: string) => void;
}) {
  const ehPagar = tipo === "pagar";
  const [usarVenc, setUsarVenc] = useState(true);
  const [data, setData] = useState(hoje());
  const [prev, setPrev] = useState("");
  const [valor, setValor] = useState("");
  const [conta, setConta] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const n = parcelas.length;
  const titulos: Record<AcaoLote, string> = {
    pagar: ehPagar ? "Definir como pago" : "Definir como recebido",
    vencimento: "Alterar vencimento e/ou previsão", valor: "Alterar valor", conta: "Alterar conta",
  };
  async function confirmar() {
    setSalvando(true); setErro(null);
    try {
      const ids = parcelas.map((p) => p.id);
      if (acao === "pagar") { await baixarEmLote(parcelas, usarVenc ? "vencimento" : data, conta); onFeito(`${n} lançamento(s) baixado(s).`); }
      if (acao === "vencimento") {
        const campos: Record<string, unknown> = {};
        if (data && !usarVenc) campos.vencimento = data;
        if (prev) campos.previsao = prev;
        if (!Object.keys(campos).length) throw new Error("Informe o novo vencimento ou a previsão.");
        await atualizarParcelas(ids, campos); onFeito(`${n} lançamento(s) atualizado(s).`);
      }
      if (acao === "valor") {
        const v = lerValor(valor); if (v <= 0) throw new Error("Informe o valor.");
        if (parcelas.some((p) => p.pago > 0)) throw new Error("Há lançamentos com baixa na seleção. Volte para em aberto antes de alterar o valor.");
        await alterarValorParcelas(parcelas, v); onFeito(`${n} lançamento(s) com valor alterado.`);
      }
      if (acao === "conta") { if (!conta) throw new Error("Escolha a conta."); await atualizarParcelas(ids, { conta_id: conta }); onFeito(`${n} lançamento(s) com conta alterada.`); }
      onFechar();
    } catch (e) { setErro(msgErro(e)); } finally { setSalvando(false); }
  }
  return (
    <Modal aberto titulo={titulos[acao]} onFechar={onFechar} largura={520}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={confirmar} disabled={salvando}>{salvando ? "Salvando…" : "Confirmar"}</Botao></>}>
      <p style={{ fontSize: 13, color: "var(--ink2)", marginBottom: 10 }}>{n} lançamento(s) selecionado(s).</p>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{erro}</p>}
      {acao === "pagar" && (
        <div style={{ display: "grid", gap: 10 }}>
          <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input type="radio" checked={usarVenc} onChange={() => setUsarVenc(true)} /> Usar a data de vencimento de cada um</label>
          <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input type="radio" checked={!usarVenc} onChange={() => setUsarVenc(false)} /> Usar a data:</label>
          {!usarVenc && <Entrada type="date" value={data} onChange={(e) => setData(e.target.value)} />}
          <Campo rotulo="Conta (para os que estão sem conta)"><ContaSelect value={conta} onChange={setConta} /></Campo>
        </div>
      )}
      {acao === "vencimento" && (
        <div style={{ display: "grid", gap: 10 }}>
          <label style={{ fontSize: 13, display: "flex", gap: 8 }}><input type="checkbox" className="stfv-chk" checked={!usarVenc} onChange={(e) => setUsarVenc(!e.target.checked)} /> Alterar vencimento</label>
          {!usarVenc && <Campo rotulo="Novo vencimento"><Entrada type="date" value={data} onChange={(e) => setData(e.target.value)} /></Campo>}
          <Campo rotulo={ehPagar ? "Previsão de pagamento" : "Previsão de recebimento"}><Entrada type="date" value={prev} onChange={(e) => setPrev(e.target.value)} /></Campo>
        </div>
      )}
      {acao === "valor" && <Campo rotulo="Novo valor da parcela"><Entrada inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>}
      {acao === "conta" && <Campo rotulo="Nova conta"><ContaSelect value={conta} onChange={setConta} /></Campo>}
    </Modal>
  );
}
