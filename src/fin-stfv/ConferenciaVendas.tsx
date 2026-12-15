// src/fin-stfv/ConferenciaVendas.tsx
// -----------------------------------------------------------------------------
// Financeiro › Conferência de vendas (Everton, 15/12/2026): toda venda nova do
// Comercial, do Relacionamento e do Operacional passa pela Milena — o valor
// declarado bate com o total? os links/Pix gerados estão certos? o dinheiro
// caiu? Ela marca "Conferido" ou "Divergência" (com o motivo).
//
// Lê a venda do QS (qs_vendas + qs_venda_pagamentos + rel_clientes, que o
// financeiro já enxerga pelo RLS) e cruza com os links/Pix do banco do
// Financeiro (stfv_links_qs / stfv_pix_cobrancas, pelo qs_ref). A marcação fica
// SÓ no banco do Financeiro (stfv_conferencia_vendas). "Conferido" não cria
// conta a receber sozinho.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import { ROTULO_ORIGEM } from "@/venda/apiExtra";
import { ROTULO_FORMA, type FormaLinha } from "@/venda/vendaFinal";
import type { OrigemVenda } from "@/venda/api";
import { fin, ok } from "./db";
import { brlR, dataBR, r2, semAcento, somaDias, hoje } from "./fmt";
import { Botao, Campo, Entrada, Modal, msgErro, useAviso } from "./comp";

interface VendaQs {
  id: string; origem: string; estado: string; valor_total: number | null; criado_em: string;
  reservada_em: string | null; consolidada_em: string | null; negocio_id: string | null; cliente_id: string | null;
}
interface LinhaPg { venda_id: string; ordem: number; forma: string; valor: number; data: string | null; parcelas: number | null; obs: string | null }
interface LinkFin { id: string; gateway: string; valor: number; parcelas: number | null; url: string | null; status: string; pago_em: string | null; pago_valor: number | null; qs_ref: string | null; criado_em: string; cliente_cpf: string | null }
interface PixFin { id: string; valor: number; status: string; recebido_em: string | null; copia_e_cola: string; qs_ref: string | null; criado_em: string }
interface Conf { venda_id: string; status: "conferido" | "divergencia"; motivo: string | null; por_email: string | null; em: string }

interface Linha {
  v: VendaQs; cliente: string; linhas: LinhaPg[]; links: LinkFin[]; pix: PixFin[]; conf: Conf | null;
  total: number; declarado: number; recebido: number;
}

type Aba = "conferir" | "divergencia" | "conferidas";
const ESTADOS = ["reservada", "consolidada"];

async function emLotes<T>(ids: string[], ler: (lote: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    if (!lote.length) continue;
    out.push(...ok(await ler(lote)));
  }
  return out;
}

async function carregarTudo(desde: string): Promise<Linha[]> {
  const { data: vs, error } = await supabase.from("qs_vendas")
    .select("id,origem,estado,valor_total,criado_em,reservada_em,consolidada_em,negocio_id,cliente_id")
    .in("estado", ESTADOS).gte("criado_em", `${desde}T00:00:00-03:00`).order("criado_em", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  const vendas = (vs ?? []) as VendaQs[];
  if (!vendas.length) return [];
  const ids = vendas.map((v) => v.id);
  const clientes = [...new Set(vendas.map((v) => v.cliente_id).filter(Boolean) as string[])];
  const refs = [...new Set([...ids, ...clientes, ...vendas.map((v) => v.negocio_id).filter(Boolean) as string[]])];

  const [pgs, cls, links, pix, confs] = await Promise.all([
    emLotes<LinhaPg>(ids, (l) => supabase.from("qs_venda_pagamentos").select("venda_id,ordem,forma,valor,data,parcelas,obs").in("venda_id", l)).catch(() => [] as LinhaPg[]),
    emLotes<{ id: string; nome: string }>(clientes, (l) => supabase.from("rel_clientes").select("id,nome").in("id", l)).catch(() => []),
    emLotes<LinkFin>(refs, (l) => fin.from("stfv_links_qs").select("id,gateway,valor,parcelas,url,status,pago_em,pago_valor,qs_ref,criado_em,cliente_cpf").in("qs_ref", l)),
    emLotes<PixFin>(refs, (l) => fin.from("stfv_pix_cobrancas").select("id,valor,status,recebido_em,copia_e_cola,qs_ref,criado_em").in("qs_ref", l)),
    emLotes<Conf>(ids, (l) => fin.from("stfv_conferencia_vendas").select("venda_id,status,motivo,por_email,em").in("venda_id", l)),
  ]);
  const nome = new Map(cls.map((c) => [c.id, c.nome]));
  const conf = new Map(confs.map((c) => [c.venda_id, c]));
  return vendas.map((v) => {
    const minhas = new Set([v.id, v.negocio_id, v.cliente_id].filter(Boolean) as string[]);
    const lk = links.filter((x) => x.qs_ref && minhas.has(x.qs_ref)).map((x) => ({ ...x, valor: Number(x.valor), pago_valor: x.pago_valor != null ? Number(x.pago_valor) : null }));
    const px = pix.filter((x) => x.qs_ref && minhas.has(x.qs_ref)).map((x) => ({ ...x, valor: Number(x.valor) }));
    const ln = pgs.filter((p) => p.venda_id === v.id).map((p) => ({ ...p, valor: Number(p.valor) || 0 })).sort((a, b) => a.ordem - b.ordem);
    const recebido = r2(lk.filter((x) => x.status === "pago").reduce((s, x) => s + (x.pago_valor ?? x.valor), 0)
      + px.filter((x) => x.status === "recebido").reduce((s, x) => s + x.valor, 0));
    return {
      v, cliente: (v.cliente_id && nome.get(v.cliente_id)) || "—", linhas: ln, links: lk, pix: px, conf: conf.get(v.id) ?? null,
      total: r2(Number(v.valor_total) || 0), declarado: r2(ln.reduce((s, p) => s + p.valor, 0)), recebido,
    };
  });
}

/** Bolinha do menu: vendas dos últimos 30 dias sem conferência. */
export async function contarVendasAConferir(): Promise<number> {
  const l = await carregarTudo(somaDias(hoje(), -30));
  return l.filter((x) => !x.conf).length;
}

const ROT_LINK: Record<string, string> = { aberto: "Aguardando pagamento", pago: "Pago", cancelado: "Cancelado", expirado: "Expirado" };
const ROT_PIX: Record<string, string> = { pendente: "Aguardando", conferir: "Conferir", recebido: "Recebido", expirado: "Expirado", cancelado: "Cancelado" };
const corStatus = (s: string) => (s === "pago" || s === "recebido" ? "var(--green, #15803D)" : s === "cancelado" || s === "expirado" ? "var(--ink3)" : "#B45309");

function Sinal({ okk, texto }: { okk: boolean | null; texto: string }) {
  const cor = okk === null ? "var(--ink3)" : okk ? "var(--green, #15803D)" : "var(--err-ink)";
  return <span style={{ fontSize: 12.5, color: cor, whiteSpace: "nowrap" }}>{okk === null ? "○" : okk ? "✓" : "✕"} {texto}</span>;
}

function copiar(t: string, avisar: (m: string) => void) {
  void navigator.clipboard.writeText(t).then(() => avisar("Copiado."));
}

export default function ConferenciaVendas({ onMudou }: { onMudou?: () => void }) {
  const [aviso, avisar] = useAviso();
  const [desde, setDesde] = useState(() => somaDias(hoje(), -30));
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [aba, setAba] = useState<Aba>("conferir");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<string | null>(null);
  const [vendaAberta, setVendaAberta] = useState<VendaQs | null>(null);
  const [divergindo, setDivergindo] = useState<Linha | null>(null);
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    try { setLista(await carregarTudo(desde)); } catch (e) { avisar(msgErro(e), true); setLista([]); }
  }, [desde, avisar]);
  useEffect(() => { void carregar(); }, [carregar]);

  const porAba = useMemo(() => {
    const t = semAcento(busca.trim());
    const l = (lista ?? []).filter((x) => !t || semAcento(`${x.cliente} ${ROTULO_ORIGEM[x.v.origem] ?? x.v.origem}`).includes(t));
    return {
      conferir: l.filter((x) => !x.conf),
      divergencia: l.filter((x) => x.conf?.status === "divergencia"),
      conferidas: l.filter((x) => x.conf?.status === "conferido"),
    };
  }, [lista, busca]);

  async function marcar(x: Linha, status: "conferido" | "divergencia" | null, mot?: string) {
    setSalvando(true);
    try {
      if (status === null) {
        ok(await fin.from("stfv_conferencia_vendas").delete().eq("venda_id", x.v.id).select("venda_id"));
      } else {
        const { data } = await fin.auth.getUser();
        ok(await fin.from("stfv_conferencia_vendas").upsert({
          venda_id: x.v.id, status, motivo: mot?.trim() || null, por_email: data.user?.email ?? null, em: new Date().toISOString(),
          checagens: { total: x.total, declarado: x.declarado, recebido: x.recebido, links: x.links.length, pix: x.pix.length },
        }).select("venda_id"));
      }
      avisar(status === "conferido" ? "Venda conferida." : status === "divergencia" ? "Divergência registrada." : "Voltou para A conferir.");
      setDivergindo(null); setMotivo("");
      await carregar(); onMudou?.();
    } catch (e) { avisar(msgErro(e), true); } finally { setSalvando(false); }
  }

  const itens = porAba[aba];
  const ABAS: { id: Aba; nome: string }[] = [
    { id: "conferir", nome: "A conferir" }, { id: "divergencia", nome: "Divergência" }, { id: "conferidas", nome: "Conferidas" },
  ];

  return (
    <div>
      {aviso}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end", marginBottom: 12 }}>
        <div role="tablist" style={{ display: "flex", gap: 4 }}>
          {ABAS.map((a) => (
            <button key={a.id} type="button" role="tab" aria-selected={aba === a.id} onClick={() => setAba(a.id)}
              style={{ padding: "7px 12px", borderRadius: 8, fontSize: 13.5, fontWeight: 600, border: "1px solid var(--line)",
                background: aba === a.id ? "var(--ink)" : "var(--surface, #fff)", color: aba === a.id ? "#fff" : "var(--ink2)" }}>
              {a.nome} ({porAba[a.id].length})
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <Campo rotulo="Vendas desde"><Entrada type="date" value={desde} onChange={(e) => e.target.value && setDesde(e.target.value)} /></Campo>
        <Campo rotulo="Buscar"><Entrada placeholder="Cliente ou setor" value={busca} onChange={(e) => setBusca(e.target.value)} /></Campo>
      </div>

      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p>
        : !itens.length ? <p style={{ color: "var(--ink3)", padding: 16, textAlign: "center" }}>{aba === "conferir" ? "Nenhuma venda nova para conferir." : "Nada aqui."}</p>
        : (
          <div style={{ display: "grid", gap: 8 }}>
            {itens.map((x) => {
              const valorOk = x.total > 0 && Math.abs(x.declarado - x.total) < 0.01;
              const temCobranca = x.links.length + x.pix.length > 0;
              const exp = aberta === x.v.id;
              return (
                <div key={x.v.id} className="rel-card" style={{ padding: 12 }}>
                  <button type="button" onClick={() => setAberta(exp ? null : x.v.id)} aria-expanded={exp}
                    style={{ display: "flex", flexWrap: "wrap", gap: "4px 16px", alignItems: "center", width: "100%", textAlign: "left" }}>
                    <span style={{ fontSize: 12.5, color: "var(--ink3)", minWidth: 80 }}>{dataBR(x.v.criado_em.slice(0, 10))}</span>
                    <span style={{ fontWeight: 600, flex: "1 1 200px" }}>{x.cliente}</span>
                    <span style={{ fontSize: 12.5, color: "var(--ink2)" }}>{ROTULO_ORIGEM[x.v.origem] ?? x.v.origem} · {x.v.estado === "consolidada" ? "Consolidada" : "Reservada"}</span>
                    <span style={{ fontWeight: 700, minWidth: 110, textAlign: "right" }}>{brlR(x.total)}</span>
                    <span style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <Sinal okk={valorOk} texto={valorOk ? "Valor bate" : `Declarado ${brlR(x.declarado)}`} />
                      <Sinal okk={temCobranca ? true : null} texto={temCobranca ? `${x.links.length} link · ${x.pix.length} Pix` : "Sem link/Pix pelo QS"} />
                      <Sinal okk={x.recebido > 0 ? true : null} texto={`Recebido ${brlR(x.recebido)}`} />
                    </span>
                    <span aria-hidden style={{ color: "var(--ink3)" }}>{exp ? "▴" : "▾"}</span>
                  </button>

                  {exp && (
                    <div style={{ marginTop: 12, borderTop: "1px solid var(--line)", paddingTop: 12, display: "grid", gap: 14 }}>
                      {x.conf && (
                        <p style={{ fontSize: 13, margin: 0, color: x.conf.status === "divergencia" ? "var(--err-ink)" : "var(--green, #15803D)" }}>
                          {x.conf.status === "divergencia" ? "Divergência" : "Conferida"} em {dataBR(x.conf.em.slice(0, 10))}{x.conf.por_email ? ` por ${x.conf.por_email.split("@")[0]}` : ""}{x.conf.motivo ? `: ${x.conf.motivo}` : ""}
                        </p>
                      )}
                      <section>
                        <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Como o vendedor declarou o pagamento</h4>
                        {!x.linhas.length ? <p style={{ fontSize: 13, color: "var(--ink3)", margin: 0 }}>Nenhuma linha de pagamento declarada.</p> : (
                          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
                            <thead><tr style={{ color: "var(--ink3)", textAlign: "left" }}><th>Forma</th><th>Data</th><th>Parcelas</th><th style={{ textAlign: "right" }}>Valor</th><th>Obs.</th></tr></thead>
                            <tbody>
                              {x.linhas.map((p) => (
                                <tr key={p.ordem} style={{ borderTop: "1px solid var(--line)" }}>
                                  <td>{ROTULO_FORMA[p.forma as FormaLinha] ?? p.forma}</td><td>{dataBR(p.data)}</td><td>{p.parcelas ?? 1}x</td>
                                  <td style={{ textAlign: "right" }}>{brlR(p.valor)}</td><td style={{ color: "var(--ink2)" }}>{p.obs ?? ""}</td>
                                </tr>
                              ))}
                              <tr style={{ borderTop: "1px solid var(--line)", fontWeight: 600 }}>
                                <td colSpan={3}>Soma declarada · total da venda {brlR(x.total)}</td>
                                <td style={{ textAlign: "right", color: valorOk ? undefined : "var(--err-ink)" }}>{brlR(x.declarado)}</td><td>{valorOk ? "" : `diferença ${brlR(r2(x.total - x.declarado))}`}</td>
                              </tr>
                            </tbody>
                          </table>
                        )}
                      </section>
                      <section>
                        <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Links e Pix gerados pelo QS</h4>
                        {!temCobranca ? <p style={{ fontSize: 13, color: "var(--ink3)", margin: 0 }}>Nenhum link ou Pix gerado pelo QS para esta venda. Se o cliente pagou por fora (transferência, link manual), confira no extrato.</p> : (
                          <div style={{ display: "grid", gap: 6 }}>
                            {x.links.map((l) => (
                              <div key={l.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                                <span style={{ minWidth: 120 }}>Link {l.gateway === "asaas" ? "Asaas" : l.gateway === "pagarme" ? "Pagar.me" : l.gateway}</span>
                                <span style={{ fontWeight: 600 }}>{brlR(l.valor)}{(l.parcelas ?? 1) > 1 ? ` em ${l.parcelas}x` : ""}</span>
                                <span style={{ color: corStatus(l.status) }}>{ROT_LINK[l.status] ?? l.status}{l.pago_em ? ` em ${dataBR(l.pago_em.slice(0, 10))}` : ""}{l.pago_valor != null && l.status === "pago" ? ` · ${brlR(l.pago_valor)}` : ""}</span>
                                <span style={{ color: "var(--ink3)" }}>{l.cliente_cpf ? "CPF travado" : "sem CPF"}</span>
                                {l.url && <button type="button" onClick={() => copiar(l.url!, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar link</button>}
                              </div>
                            ))}
                            {x.pix.map((p) => (
                              <div key={p.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                                <span style={{ minWidth: 120 }}>Pix</span>
                                <span style={{ fontWeight: 600 }}>{brlR(p.valor)}</span>
                                <span style={{ color: corStatus(p.status) }}>{ROT_PIX[p.status] ?? p.status}{p.recebido_em ? ` em ${dataBR(p.recebido_em.slice(0, 10))}` : ""}</span>
                                {p.status !== "recebido" && <button type="button" onClick={() => copiar(p.copia_e_cola, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar Pix</button>}
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                        <Botao variante="secundario" onClick={() => setVendaAberta(x.v)}>Abrir venda (contrato e links)</Botao>
                        <div style={{ flex: 1 }} />
                        {x.conf ? (
                          <Botao variante="secundario" disabled={salvando} onClick={() => void marcar(x, null)}>Voltar para A conferir</Botao>
                        ) : null}
                        {x.conf?.status !== "divergencia" && <Botao variante="secundario" disabled={salvando} onClick={() => { setMotivo(""); setDivergindo(x); }}>Divergência</Botao>}
                        {x.conf?.status !== "conferido" && <Botao variante="primario" disabled={salvando} onClick={() => void marcar(x, "conferido")}>Conferido</Botao>}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

      {divergindo && (
        <Modal aberto titulo={`Divergência · ${divergindo.cliente}`} onFechar={() => setDivergindo(null)}>
          <Campo rotulo="O que está errado?">
            <Entrada autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: link de R$ 5.000, venda de R$ 5.500; Pix não caiu" />
          </Campo>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
            <Botao variante="secundario" onClick={() => setDivergindo(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={salvando || motivo.trim().length < 3} onClick={() => void marcar(divergindo, "divergencia", motivo)}>Registrar divergência</Botao>
          </div>
        </Modal>
      )}
      {vendaAberta && (
        <PainelDaVenda vendaId={vendaAberta.id} origem={(vendaAberta.origem as OrigemVenda) ?? "rel"}
          onFechar={() => { setVendaAberta(null); void carregar(); }} onMudou={() => void carregar()} />
      )}
    </div>
  );
}
