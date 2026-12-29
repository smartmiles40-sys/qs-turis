// src/fin-stfv/PedidosCartaoPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Pedidos de cartão (Everton, 29/12/2026): as áreas pedem, dentro do
// Card da venda, um cartão virtual para pagar fornecedor. Aqui o Financeiro gera o
// cartão no banco, cola número, nome, validade e CVV e libera; a área copia no Card.
// Os dados vão criptografados pela função cartao-virtual (a chave não fica no banco)
// e são apagados 7 dias depois do pedido; fica o final. O histórico mostra cada cópia.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import type { OrigemVenda } from "@/venda/api";
import type { PedidoCartao } from "@/cartao/CartaoVirtualVenda";
import { fin, ok } from "./db";
import { brlR } from "./fmt";
import { Botao, Campo, Entrada, Modal, msgErro, useAviso } from "./comp";

const STATUS: Record<PedidoCartao["status"], { t: string; cor: string }> = {
  aguardando: { t: "Aguardando", cor: "#B45309" }, liberado: { t: "Liberado", cor: "#15803D" },
  usado: { t: "Usado", cor: "#64748B" }, cancelado: { t: "Cancelado", cor: "#DC2626" },
};
const SETOR: Record<string, string> = { closer: "Comercial", ops: "Operacional", rel: "Relacionamento", operacional: "Operacional", relacionamento: "Relacionamento", comercial: "Comercial" };
const ACAO: Record<string, string> = {
  pedido: "pediu", liberado: "liberou", usado: "marcou como usado", cancelado: "cancelou", apagado: "dados apagados",
  copiou_numero: "copiou o número", copiou_nome: "copiou o nome", copiou_validade: "copiou a validade", copiou_cvv: "copiou o CVV",
};
const quando = (d: string | null) => (d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const nome = (e: string | null) => (e ? e.split("@")[0] : "—");
const fmtNumero = (s: string) => s.replace(/\D/g, "").slice(0, 19).replace(/(\d{4})(?=\d)/g, "$1 ");
const fmtValidade = (s: string) => { const d = s.replace(/\D/g, "").slice(0, 4); return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d; };

function Chip({ cor, children }: { cor: string; children: React.ReactNode }) {
  return <span style={{ fontSize: 11.5, fontWeight: 600, padding: "2px 7px", borderRadius: 6, color: cor, background: `color-mix(in srgb, ${cor} 12%, transparent)`, whiteSpace: "nowrap" }}>{children}</span>;
}

export async function contarPedidosCartao(): Promise<number> {
  const { count } = await fin.from("stfv_pedidos_cartao").select("id", { count: "exact", head: true }).eq("status", "aguardando");
  return count ?? 0;
}

export default function PedidosCartaoPage({ onMudou }: { onMudou?: () => void }) {
  const [aviso, avisar] = useAviso();
  const [lista, setLista] = useState<PedidoCartao[] | null>(null);
  const [fStatus, setFStatus] = useState<"" | PedidoCartao["status"]>("aguardando");
  const [colando, setColando] = useState<PedidoCartao | null>(null);
  const [cartao, setCartao] = useState({ numero: "", nome: "", validade: "", cvv: "" });
  const [recusando, setRecusando] = useState<PedidoCartao | null>(null);
  const [motivo, setMotivo] = useState("");
  const [historico, setHistorico] = useState<{ p: PedidoCartao; log: { acao: string; quem: string | null; em: string }[] } | null>(null);
  const [venda, setVenda] = useState<{ id: string; origem: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const desde = new Date(Date.now() - 90 * 86400_000).toISOString();
      const l = await fin.from("stfv_pedidos_cartao").select("id,qs_ref,qs_ref_nome,qs_setor,qs_usuario,valor,fornecedor,finalidade,status,final,liberado_por,liberado_em,usado_por,usado_em,cancelado_por,cancelado_em,motivo,apagado_em,criado_em")
        .gte("criado_em", desde).order("criado_em", { ascending: false }).limit(1000);
      setLista((ok(l) as PedidoCartao[]).map((x) => ({ ...x, valor: Number(x.valor) })));
    } catch (e) { avisar(msgErro(e), true); setLista([]); }
  }, [avisar]);
  useEffect(() => { void carregar(); const t = setInterval(() => void carregar(), 30_000); return () => clearInterval(t); }, [carregar]);

  const base = useMemo(() => lista ?? [], [lista]);
  const filtrada = useMemo(() => base.filter((x) => !fStatus || x.status === fStatus), [base, fStatus]);

  async function chamar(corpo: Record<string, unknown>) {
    setOcupado(true);
    try {
      const { data, error } = await fin.functions.invoke("cartao-virtual", { body: corpo });
      const erro = (data as { erro?: string } | null)?.erro;
      if (error || erro) {
        let msg = erro ?? error?.message ?? "Falhou.";
        try { const j = await (error as { context?: Response })?.context?.json(); if (j?.erro) msg = j.erro; } catch { /* mantém */ }
        throw new Error(msg);
      }
      await carregar(); onMudou?.();
      return true;
    } catch (e) { avisar(msgErro(e), true); return false; }
    finally { setOcupado(false); }
  }
  async function liberar() {
    if (!colando) return;
    if (await chamar({ acao: "liberar", id: colando.id, ...cartao })) {
      setColando(null); setCartao({ numero: "", nome: "", validade: "", cvv: "" });
      avisar("Liberado: a área já vê o cartão no Card da venda.");
    }
  }
  async function recusar() {
    if (!recusando) return;
    if (await chamar({ acao: "recusar", id: recusando.id, motivo })) { setRecusando(null); avisar("Pedido cancelado: a área vê o motivo no Card."); }
  }
  async function abrirHistorico(p: PedidoCartao) {
    try {
      const l = await fin.from("stfv_pedidos_cartao_log").select("acao,quem,em").eq("pedido_id", p.id).order("em");
      setHistorico({ p, log: ok(l) as { acao: string; quem: string | null; em: string }[] });
    } catch (e) { avisar(msgErro(e), true); }
  }
  async function abrirVenda(ref: string) {
    // Pedido do Comercial guarda o Card (negócio); das outras áreas, a venda.
    const { data } = await supabase.from("qs_vendas").select("id,origem").or(`id.eq.${ref},negocio_id.eq.${ref}`).limit(1).maybeSingle();
    if (data) setVenda(data as { id: string; origem: string }); else avisar("Venda não encontrada.", true);
  }

  const cartaoOk = cartao.numero.replace(/\D/g, "").length >= 13 && cartao.nome.trim().length >= 3 && cartao.validade.replace(/\D/g, "").length === 4 && cartao.cvv.length >= 3;

  return (
    <div>
      {aviso}
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--ink2)", maxWidth: 820 }}>
        As áreas pedem aqui, pelo Card da venda, um cartão para pagar fornecedor. Gere o cartão virtual no banco, clique em <b>Colar cartão virtual</b> e libere.
        Os dados ficam criptografados e são apagados 7 dias depois do pedido; fica só o final.
      </p>
      <div className="kb-seg" role="group" aria-label="Situação" style={{ display: "inline-flex", marginBottom: 12 }}>
        {(["aguardando", "liberado", "usado", "cancelado", ""] as const).map((s) => (
          <button key={s || "todos"} type="button" aria-pressed={fStatus === s} onClick={() => setFStatus(s)}>
            {s ? STATUS[s].t : "Todos"} ({base.filter((x) => !s || x.status === s).length})
          </button>
        ))}
      </div>

      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : !filtrada.length ? <p style={{ color: "var(--ink3)" }}>Nenhum pedido aqui.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead><tr style={{ color: "var(--ink3)", textAlign: "left" }}>
              <th>Pedido</th><th>Venda</th><th style={{ textAlign: "right" }}>Valor</th><th>Fornecedor / para quê</th><th>Situação</th><th />
            </tr></thead>
            <tbody>
              {filtrada.map((x) => (
                <tr key={x.id} style={{ borderTop: "1px solid var(--line)", verticalAlign: "top" }}>
                  <td style={{ padding: "8px 8px 8px 0", whiteSpace: "nowrap" }}>{nome(x.qs_usuario)} · {SETOR[x.qs_setor ?? ""] ?? x.qs_setor ?? "—"}
                    <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{quando(x.criado_em)}</div></td>
                  <td style={{ paddingRight: 8 }}><button type="button" onClick={() => void abrirVenda(x.qs_ref)} style={{ textDecoration: "underline", color: "var(--ink2)", textAlign: "left" }}>{x.qs_ref_nome ?? "Abrir venda"}</button></td>
                  <td style={{ textAlign: "right", whiteSpace: "nowrap", paddingRight: 8, fontWeight: 600 }}>{brlR(x.valor)}</td>
                  <td style={{ paddingRight: 8 }}>{x.fornecedor}{x.finalidade && <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{x.finalidade}</div>}</td>
                  <td><Chip cor={STATUS[x.status].cor}>{STATUS[x.status].t}{x.final ? ` ···· ${x.final}` : ""}</Chip>
                    {x.motivo && <div style={{ fontSize: 11.5, color: "var(--err-ink)", marginTop: 2 }}>{x.motivo}</div>}
                    {x.apagado_em && <div style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 2 }}>dados apagados</div>}</td>
                  <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                    {x.status === "aguardando" && <>
                      <Botao variante="primario" onClick={() => { setCartao({ numero: "", nome: "", validade: "", cvv: "" }); setColando(x); }}>Colar cartão virtual</Botao>{" "}
                      <button type="button" onClick={() => { setMotivo(""); setRecusando(x); }} style={{ textDecoration: "underline", color: "#DC2626", marginLeft: 6 }}>Recusar</button>
                    </>}
                    {x.status !== "aguardando" && <Botao variante="secundario" onClick={() => void abrirHistorico(x)}>Ver histórico</Botao>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {colando && (
        <Modal aberto titulo={`Colar cartão virtual · ${nome(colando.qs_usuario)} (${brlR(colando.valor)})`} onFechar={() => setColando(null)}
          rodape={<><Botao variante="secundario" onClick={() => setColando(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={!cartaoOk || ocupado} onClick={() => void liberar()}>{ocupado ? "Liberando…" : "Liberar para a área"}</Botao></>}>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "1fr 1fr" }}>
            <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 13, color: "var(--ink2)" }}>{colando.qs_ref_nome} · {colando.fornecedor}{colando.finalidade ? ` · ${colando.finalidade}` : ""}</p>
            <Campo rotulo="Número"><Entrada autoFocus inputMode="numeric" autoComplete="off" value={cartao.numero} onChange={(e) => setCartao({ ...cartao, numero: fmtNumero(e.target.value) })} placeholder="0000 0000 0000 0000" /></Campo>
            <Campo rotulo="Nome no cartão"><Entrada autoComplete="off" value={cartao.nome} onChange={(e) => setCartao({ ...cartao, nome: e.target.value.toUpperCase() })} /></Campo>
            <Campo rotulo="Validade"><Entrada inputMode="numeric" autoComplete="off" value={cartao.validade} onChange={(e) => setCartao({ ...cartao, validade: fmtValidade(e.target.value) })} placeholder="MM/AA" /></Campo>
            <Campo rotulo="CVV"><Entrada inputMode="numeric" autoComplete="off" type="password" value={cartao.cvv} onChange={(e) => setCartao({ ...cartao, cvv: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></Campo>
            <p style={{ gridColumn: "1 / -1", margin: 0, fontSize: 12, color: "var(--ink3)" }}>Fica guardado criptografado e é apagado em 7 dias. Só quem pediu vê os dados no Card.</p>
          </div>
        </Modal>
      )}
      {recusando && (
        <Modal aberto titulo="Recusar pedido de cartão" onFechar={() => setRecusando(null)}
          rodape={<><Botao variante="secundario" onClick={() => setRecusando(null)}>Voltar</Botao>
            <Botao variante="primario" disabled={motivo.trim().length < 3 || ocupado} onClick={() => void recusar()}>Recusar</Botao></>}>
          <Campo rotulo="Motivo (a área vê no Card)"><Entrada autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: pagar por Pix; valor diferente do combinado" /></Campo>
        </Modal>
      )}
      {historico && (
        <Modal aberto titulo={`Histórico · ${historico.p.qs_ref_nome ?? ""}`} onFechar={() => setHistorico(null)} rodape={<Botao variante="secundario" onClick={() => setHistorico(null)}>Fechar</Botao>}>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, display: "grid", gap: 4 }}>
            {historico.log.map((l, i) => <li key={i}>{quando(l.em)} · {nome(l.quem)} {ACAO[l.acao] ?? l.acao}</li>)}
            {!historico.log.length && <li style={{ color: "var(--ink3)" }}>Sem registros.</li>}
          </ul>
        </Modal>
      )}
      {venda && <PainelDaVenda vendaId={venda.id} origem={(venda.origem as OrigemVenda) ?? "ops"} onFechar={() => setVenda(null)} />}
    </div>
  );
}
