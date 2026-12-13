// src/fin-stfv/PixPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Pix (teste) — 13/12/2026. Gera Pix com valor e identificação
// direto na chave da Conta Simples (sem intermediário, sem taxa) e confere no
// extrato da Conta Simples se caiu e se a identificação veio junto. Depois de
// validado, o mesmo componente vai para a tela do closer.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { svgDoQr } from "@/mkt/automacoes/qr";
import { brl, lerValor } from "./fmt";
import { configPix, confirmarPix, criarPix, listarPix, pendentesMesmoValor, verificarPix, type PixCobranca } from "./pix";
import { Botao, Campo, Entrada, msgErro, useAviso } from "./comp";

export default function PixPage() {
  const [aviso, avisar] = useAviso();
  const [cfg, setCfg] = useState<{ chave: string; nome: string; cidade: string } | null>(null);
  const [valor, setValor] = useState("1,00");
  const [desc, setDesc] = useState("Teste QS");
  const [cliente, setCliente] = useState("");
  const [repetidos, setRepetidos] = useState(0);
  const [lista, setLista] = useState<PixCobranca[] | null>(null);
  const [atual, setAtual] = useState<PixCobranca | null>(null);
  const [gerando, setGerando] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [ultimaVerif, setUltimaVerif] = useState<string | null>(null);

  const recarregar = useCallback(async () => {
    const l = await listarPix();
    setLista(l);
    setAtual((a) => (a ? l.find((x) => x.id === a.id) ?? a : a));
  }, []);
  useEffect(() => { configPix().then(setCfg).catch((e) => avisar(msgErro(e), true)); recarregar().catch((e) => avisar(msgErro(e), true)); }, [recarregar, avisar]);

  const verificar = useCallback(async (silencioso = false) => {
    setVerificando(true);
    try {
      const r = await verificarPix();
      setUltimaVerif(new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      await recarregar();
      if (r.recebidos.length) avisar(`${r.recebidos.length} Pix recebido(s)!`);
      else if ((r as { conferir?: number }).conferir) avisar("Chegou Pix com valor igual a mais de um pendente: confira abaixo.", true);
      else if (!silencioso) avisar(r.verificados ? "Ainda não apareceu no extrato da Conta Simples." : "Nenhum Pix pendente.");
    } catch (e) { if (!silencioso) avisar(msgErro(e), true); } finally { setVerificando(false); }
  }, [recarregar, avisar]);

  // Enquanto houver Pix pendente na tela, confere sozinho a cada 30 s.
  const temPendente = (lista ?? []).some((p) => p.status === "pendente" || p.status === "conferir");
  useEffect(() => { const v = lerValor(valor); if (v > 0) pendentesMesmoValor(v).then(setRepetidos).catch(() => setRepetidos(0)); else setRepetidos(0); }, [valor, lista]);
  useEffect(() => {
    if (!temPendente) return;
    const t = setInterval(() => { void verificar(true); }, 30_000);
    return () => clearInterval(t);
  }, [temPendente, verificar]);

  async function gerar() {
    const v = lerValor(valor);
    if (v <= 0) return avisar("Informe o valor.", true);
    setGerando(true);
    try { const p = await criarPix(v, desc.trim(), cliente); setAtual(p); await recarregar(); }
    catch (e) { avisar(msgErro(e), true); } finally { setGerando(false); }
  }
  const copiar = async (t: string) => { try { await navigator.clipboard.writeText(t); avisar("Copia e cola copiado."); } catch { avisar("Não consegui copiar. Selecione o texto e copie.", true); } };

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="rel-card" style={{ padding: 14, fontSize: 13, color: "var(--ink2)", background: "var(--rel-soft)", borderColor: "transparent" }}>
        <b>Teste do Pix direto na Conta Simples.</b> O pagamento é reconhecido pelo <b>valor + horário</b> (e pelo nome do cliente, se houver empate). Gere um Pix pequeno, pague de qualquer banco e clique em "Verificar pagamento"
        (ou espere: a tela confere sozinha a cada 30 segundos). O objetivo é ver se a <b>identificação</b> do Pix aparece no extrato da Conta Simples.
        {cfg && <div style={{ marginTop: 6, fontSize: 12 }}>Recebedor: <b>{cfg.nome}</b>. Envie sempre o QR Code ou o "copia e cola" gerado aqui (cada um é de uma venda).</div>}
      </div>

      <div style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
        <div className="rel-card" style={{ padding: 16, display: "grid", gap: 12 }}>
          <b style={{ fontSize: 15 }}>Gerar Pix</b>
          <Campo rotulo="Valor *"><Entrada inputMode="decimal" value={valor} onFocus={(e) => e.target.select()} onChange={(e) => setValor(e.target.value)} onBlur={() => setValor(brl(lerValor(valor)))} /></Campo>
          <Campo rotulo="Nome do cliente" dica="Quem vai pagar. Usado para desempatar quando dois Pix têm o mesmo valor."><Entrada value={cliente} onChange={(e) => setCliente(e.target.value)} placeholder="Ex.: Maria Souza" /></Campo>
          {repetidos > 0 && <div role="status" style={{ fontSize: 12.5, background: "var(--warn-bg)", color: "var(--warn-ink)", borderRadius: 8, padding: "6px 10px" }}>Já existe {repetidos} Pix aguardando pagamento com esse mesmo valor. Preencha o nome do cliente para o sistema conseguir separar.</div>}
          <Campo rotulo="Descrição (vai junto no Pix)" dica="Ex.: nome do cliente ou da venda. Sem acentos especiais."><Entrada value={desc} maxLength={30} onChange={(e) => setDesc(e.target.value)} /></Campo>
          <Botao variante="primario" onClick={gerar} disabled={gerando || !cfg?.chave}>{gerando ? "Gerando…" : "Gerar Pix"}</Botao>
        </div>

        {atual && (
          <div className="rel-card" style={{ padding: 16, display: "grid", gap: 10, justifyItems: "center", textAlign: "center" }}>
            <div style={{ fontSize: 13, color: "var(--ink3)" }}>Pix de</div>
            <div style={{ fontSize: 26, fontWeight: 700 }}>R$ {brl(atual.valor)}</div>
            <div style={{ fontSize: 12.5, color: "var(--ink3)" }}>Identificação <b style={{ color: "var(--ink)" }}>{atual.txid}</b>{atual.descricao ? ` · ${atual.descricao}` : ""}</div>
            <div style={{ width: 220, height: 220 }} aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: svgDoQr(atual.copia_e_cola) }} />
            <textarea readOnly className="rel-input" rows={3} value={atual.copia_e_cola} style={{ fontSize: 11.5, fontFamily: "monospace" }} onFocus={(e) => e.target.select()} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
              <Botao variante="primario" onClick={() => copiar(atual.copia_e_cola)}>Copiar "copia e cola"</Botao>
              <Botao onClick={() => verificar(false)} disabled={verificando}>{verificando ? "Verificando…" : "Verificar pagamento"}</Botao>
            </div>
            <Situacao p={atual} />
          </div>
        )}
      </div>

      <div className="rel-card" style={{ overflowX: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 14px", borderBottom: "1px solid var(--line)" }}>
          <b>Pix gerados</b>
          <span style={{ fontSize: 12, color: "var(--ink3)" }}>{ultimaVerif ? `Última verificação às ${ultimaVerif}` : ""}{temPendente ? " · conferindo a cada 30 s" : ""}</span>
        </div>
        <table className="stfv-tab">
          <thead><tr><th>Criado</th><th>Identificação</th><th>Cliente / descrição</th><th className="num">Valor</th><th>Situação</th><th>Como foi identificado</th></tr></thead>
          <tbody>
            {lista === null ? <tr><td colSpan={6} style={{ color: "var(--ink3)" }}>Carregando…</td></tr>
              : !lista.length ? <tr><td colSpan={6} style={{ color: "var(--ink3)", padding: 20, textAlign: "center" }}>Nenhum Pix gerado ainda.</td></tr>
              : lista.map((p) => (
                <tr key={p.id} style={{ cursor: "pointer" }} onClick={() => setAtual(p)}>
                  <td style={{ whiteSpace: "nowrap" }}>{new Date(p.criado_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</td>
                  <td style={{ fontFamily: "monospace" }}>{p.txid}</td>
                  <td>{[p.cliente_nome, p.descricao].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="num">{brl(p.valor)}</td>
                  <td>{p.status === "recebido" ? <span className="stfv-sit" style={{ background: "var(--ok-bg, #E7F6EC)", color: "var(--green, #15803D)" }}>✓ Recebido</span>
                    : p.status === "conferir" ? <span className="stfv-sit" style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}>Conferir</span>
                    : p.status === "expirado" ? <span className="stfv-sit" style={{ background: "var(--card2)", color: "var(--ink3)" }}>Expirado</span>
                    : <span className="stfv-sit" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>Aguardando</span>}</td>
                  <td style={{ fontSize: 12.5 }}>{p.status === "conferir" && p.candidato ? (
                    <span>Pix de {p.candidato.pagador ?? "?"} · {new Date(p.candidato.data).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}{" "}
                      <button type="button" className="qs-btn qs-btn--sm" onClick={async (e) => { e.stopPropagation(); try { await confirmarPix(p.id, p.candidato!.transacao_id); await recarregar(); avisar("Confirmado."); } catch (er) { avisar(msgErro(er), true); } }}>É este</button></span>
                  ) : p.identificado_por === "identificacao" ? "Identificação" : p.identificado_por === "valor_horario" || p.identificado_por === "valor" ? "Valor + horário" : p.identificado_por === "valor_nome" ? `Valor + nome (${p.pagador_nome ?? ""})` : p.identificado_por === "manual" ? "Manual" : "—"}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {aviso}
    </div>
  );
}

function Situacao({ p }: { p: PixCobranca }) {
  if (p.status === "conferir") return <div style={{ fontSize: 13, color: "var(--warn-ink)" }}>⚠️ Chegou um Pix com este valor, mas há outro pendente igual. Confirme na lista abaixo.</div>;
  if (p.status === "expirado") return <div style={{ fontSize: 13, color: "var(--ink3)" }}>Expirado (48 h sem pagamento). Se o cliente pagar depois, gere outro ou baixe à mão.</div>;
  if (p.status !== "recebido") return <div style={{ fontSize: 13, color: "var(--warn-ink)" }}>⏳ Aguardando pagamento…</div>;
  const d = (p.detalhe_banco ?? {}) as { campos_com_identificacao?: string[]; description?: string | null; notes?: string | null; sourceDestinationName?: string | null; transactionType?: { description?: string; subType?: string } };
  return (
    <div style={{ fontSize: 13, textAlign: "left", width: "100%", background: "var(--ok-bg, #E7F6EC)", borderRadius: 10, padding: 10 }}>
      <b style={{ color: "var(--green, #15803D)" }}>✅ Pix recebido{p.recebido_em ? ` em ${new Date(p.recebido_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}` : ""}</b>
      <div style={{ marginTop: 6 }}>
        {p.identificado_por === "identificacao" ? <>Reconhecido pela identificação <b>{p.txid}</b>.</>
          : p.identificado_por === "valor_nome" ? <>Reconhecido pelo <b>valor + nome</b> de quem pagou ({p.pagador_nome}).</>
          : p.identificado_por === "manual" ? <>Confirmado manualmente.</>
          : <>Reconhecido pelo <b>valor + horário</b> (único Pix pendente com esse valor).</>}
      </div>
      <div style={{ marginTop: 6, fontSize: 12, color: "var(--ink2)" }}>
        Tipo: {d.transactionType?.description ?? "—"} ({d.transactionType?.subType ?? "—"}) · Descrição no banco: {d.description ?? "—"} · Observação: {d.notes ?? "—"} · Origem: {d.sourceDestinationName ?? "—"}
      </div>
    </div>
  );
}
