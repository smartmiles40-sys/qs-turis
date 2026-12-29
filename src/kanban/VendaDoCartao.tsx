// src/kanban/VendaDoCartao.tsx
// -----------------------------------------------------------------------------
// FICHA DO NEGÓCIO › "VENDA NO QS" (17/12/2026, Everton: "quando clica no card ele puxa
// só algumas informações e fica difícil do Financeiro saber as informações da venda…
// código da venda, dados, qual expedição, qual produto, se é pacote, formas de
// pagamento, os links. Tem que deixar isso amarrado").
// O cartão do Kanban é um negócio do Bitrix (inclusive as "(Cópia)" do funil Vendas
// Realizadas). A venda do QS é achada pelo CONTATO do Bitrix → ficha única do cliente
// (rel_clientes.bitrix_contato_id) → vendas em que ele é titular ou viajante; a que tem
// o mesmo valor do cartão vem primeiro (dá pra trocar quando o cliente tem mais de uma).
// Mostra: código, área que lançou, situação, itens (expedição/pacote/aéreo…), pessoas,
// formas de pagamento, links Pagar.me/Asaas e Pix com o status. Só leitura.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { TIPOS } from "@/propostas/lib";
import { vendasDoCliente, type VendaDoCliente, ROTULO_ESTADO, ROTULO_ORIGEM } from "@/venda/apiExtra";
import { carregarVendaDoPainel, type VendaDoPainel } from "@/venda/painelDaVendaApi";
import { ROTULO_FORMA } from "@/venda/vendaFinal";
import { linksDoRef, textoVencimento, type LinkQs } from "@/venda/GerarLinkVenda";
import { pixDoRef, type PixQs } from "@/venda/GerarPixVenda";
import { codigoDaVenda } from "@/venda/codigoVenda";
import { comprovantesDosRefs, urlComprovante, type ComprovanteVenda } from "@/venda/GerarComprovanteVenda";

const brl = (v: number | null | undefined) => (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dia = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
interface Pagamento { ordem: number; forma: string; valor: number; data: string | null; parcelas: number | null; obs: string | null }

async function vendasDoContato(contatoBitrixId: number): Promise<VendaDoCliente[]> {
  const { data } = await supabase.from("rel_clientes").select("id").eq("bitrix_contato_id", String(contatoBitrixId)).limit(5);
  const ids = (data ?? []).map((r: { id: string }) => r.id);
  const todas = (await Promise.all(ids.map((id) => vendasDoCliente(id).catch(() => [] as VendaDoCliente[])))).flat();
  const unicas = new Map(todas.map((v) => [v.id, v]));
  return [...unicas.values()];
}

export default function VendaDoCartao({ contatoBitrixId, valor }: { contatoBitrixId: number | null; valor: number }) {
  const [vendas, setVendas] = useState<VendaDoCliente[] | null>(null);
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [v, setV] = useState<VendaDoPainel | null>(null);
  const [pags, setPags] = useState<Pagamento[]>([]);
  const [links, setLinks] = useState<LinkQs[]>([]);
  const [pix, setPix] = useState<PixQs[]>([]);
  const [comps, setComps] = useState<ComprovanteVenda[]>([]);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    setVendas(null); setEscolhida(null);
    if (!contatoBitrixId) { setVendas([]); return; }
    void vendasDoContato(contatoBitrixId).then((l) => {
      if (!vivo) return;
      const ord = [...l].filter((x) => x.estado !== "negociacao" || l.length === 1)
        .sort((a, b) => Math.abs((Number(a.valor_total) || 0) - valor) - Math.abs((Number(b.valor_total) || 0) - valor) || b.criado_em.localeCompare(a.criado_em));
      setVendas(ord.length ? ord : l);
      setEscolhida((ord[0] ?? l[0])?.id ?? null);
    }).catch((e) => { if (vivo) { setVendas([]); setErro((e as Error).message); } });
    return () => { vivo = false; };
  }, [contatoBitrixId, valor]);

  useEffect(() => {
    let vivo = true;
    setV(null); setPags([]); setLinks([]); setPix([]); setComps([]);
    if (!escolhida) return;
    void (async () => {
      try {
        const x = await carregarVendaDoPainel(escolhida);
        if (!vivo) return;
        setV(x);
        const { data } = await supabase.from("qs_venda_pagamentos").select("ordem, forma, valor, data, parcelas, obs").eq("venda_id", escolhida).order("ordem");
        if (vivo) setPags((data ?? []) as Pagamento[]);
        // Links/Pix ficam pelo Card do closer, pela venda ou pela ficha do comprador (Lançar venda do Ops/Rel).
        // 29/12: + viagem (venda lançada pelo Rel a partir da viagem) e os comprovantes anexados pelo vendedor.
        const refs = [...new Set([escolhida, x?.negocio_id, x?.cliente_id, x?.viagem_id].filter(Boolean) as string[])];
        const [lk, px, cp] = await Promise.all([
          Promise.all(refs.map((r) => linksDoRef(r).catch(() => [] as LinkQs[]))),
          Promise.all(refs.map((r) => pixDoRef(r).catch(() => [] as PixQs[]))),
          comprovantesDosRefs(refs, escolhida).catch(() => [] as ComprovanteVenda[]),
        ]);
        if (!vivo) return;
        setComps(cp.sort((a, b) => a.ordem - b.ordem));
        setLinks(lk.flat().filter((l, i, a) => a.findIndex((y) => y.id === l.id) === i));
        setPix(px.flat().filter((p, i, a) => a.findIndex((y) => y.id === p.id) === i));
      } catch (e) { if (vivo) setErro((e as Error).message); }
    })();
    return () => { vivo = false; };
  }, [escolhida]);

  const somaPag = useMemo(() => pags.reduce((s, p) => s + (Number(p.valor) || 0), 0), [pags]);
  const lbl = { fontSize: 11.5, color: "var(--ink3)", fontWeight: 600, textTransform: "uppercase" as const, letterSpacing: ".04em", margin: "10px 0 4px" };
  const linha = { display: "flex", justifyContent: "space-between", gap: 8, fontSize: 13, padding: "3px 0", borderBottom: "1px solid var(--line)" };

  // Negócio sem venda no QS (lead, cotação…): o bloco nem aparece.
  if (vendas !== null && !vendas.length) return null;
  return (
    <section className="kb-grupo" style={{ borderColor: "var(--rel, #1eae43)" }}>
      <h3>Venda no QS</h3>
      {vendas === null ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Procurando a venda…</p>
        : (
          <div>
            {vendas.length > 1 && (
              <select className="rel-input" style={{ width: "100%", marginBottom: 6 }} value={escolhida ?? ""} onChange={(e) => setEscolhida(e.target.value)} aria-label="Venda do cliente">
                {vendas.map((x) => <option key={x.id} value={x.id}>Cód. {codigoDaVenda(x.id)} · {brl(x.valor_total)} · {ROTULO_ESTADO[x.estado ?? ""] ?? x.estado} · {dia(x.criado_em)}</option>)}
              </select>
            )}
            {erro && <p style={{ fontSize: 12.5, color: "var(--err-ink)" }}>{erro}</p>}
            {!v ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Carregando a venda…</p> : (
              <div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "baseline", fontSize: 13 }}>
                  <b style={{ fontSize: 15 }}>Cód. {codigoDaVenda(v.id)}</b>
                  <span>{brl(v.valor_total)}</span>
                  <span className="kb-selo kb-selo--qs">{ROTULO_ESTADO[v.estado ?? ""] ?? v.estado}</span>
                  <span style={{ color: "var(--ink3)" }}>lançada por {ROTULO_ORIGEM[v.origem] ?? v.origem} · {dia(v.consolidada_em ?? v.reservada_em ?? v.criado_em)}</span>
                </div>
                <div style={{ fontSize: 13, marginTop: 4 }}>Titular: <b>{v.titular}</b>{v.telefone ? ` · ${v.telefone}` : ""}{v.email ? ` · ${v.email}` : ""}</div>

                <div style={lbl}>O que foi vendido</div>
                {v.itens.map((i, n) => (
                  <div key={i.id ?? n} style={linha}>
                    <span>{TIPOS[i.tipo]?.emoji} <b>{TIPOS[i.tipo]?.rotulo ?? i.tipo}</b> · {i.nome || "—"}{i.dados?.codigo ? ` (${i.dados.codigo})` : ""}{i.data_inicio ? ` · ${dia(i.data_inicio)}${i.data_fim ? ` a ${dia(i.data_fim)}` : ""}` : ""}</span>
                    <span style={{ whiteSpace: "nowrap" }}>{brl(i.valor)}</span>
                  </div>
                ))}
                {v.pessoas.length > 1 && <div style={{ fontSize: 12.5, color: "var(--ink2)", marginTop: 4 }}>Pessoas: {v.pessoas.map((p) => p.nome ?? "—").join(", ")}</div>}

                <div style={lbl}>Formas de pagamento</div>
                {!pags.length && <p style={{ fontSize: 13, color: "var(--ink3)" }}>Sem pagamento lançado.</p>}
                {pags.map((p) => (
                  <div key={p.ordem} style={linha}>
                    <span>{ROTULO_FORMA[p.forma as keyof typeof ROTULO_FORMA] ?? p.forma}{(p.parcelas ?? 1) > 1 ? ` · ${p.parcelas}x` : ""} · {dia(p.data)}{p.obs ? <span style={{ color: "var(--ink3)" }}> · {p.obs.replace(/Link QS [0-9a-f-]{36}/g, "link do QS")}</span> : null}</span>
                    <span style={{ whiteSpace: "nowrap" }}>{brl(p.valor)}</span>
                  </div>
                ))}
                {pags.length > 0 && (
                  <div style={{ fontSize: 12.5, marginTop: 4, color: Math.abs(somaPag - (Number(v.valor_total) || 0)) < 0.01 ? "var(--ink3)" : "var(--err-ink)" }}>
                    Soma {brl(somaPag)} {Math.abs(somaPag - (Number(v.valor_total) || 0)) < 0.01 ? "= total ✓" : `≠ total ${brl(v.valor_total)}`}
                  </div>
                )}

                <div style={lbl}>Links e Pix</div>
                {!links.length && !pix.length && <p style={{ fontSize: 13, color: "var(--ink3)" }}>Nenhum link ou Pix gerado pelo QS.</p>}
                {links.map((l) => {
                  const venc = textoVencimento(l);
                  return (
                    <div key={l.id} style={linha}>
                      <span>{l.gateway === "asaas" ? "Asaas recorrente" : "Pagar.me"} · {l.modo === "recorrente" ? `${brl(l.valor)}/mês × ${l.parcelas}` : `${brl(l.valor)} até ${l.parcelas}x`}{l.pagador_tipo === "PJ" ? ` · PJ ${l.cliente_nome ?? ""}` : ""}{venc ? ` · ${venc.t}` : ""}</span>
                      <span style={{ whiteSpace: "nowrap", fontWeight: 600, color: l.status === "pago" ? "var(--green, #15803D)" : venc?.atraso ? "var(--err-ink)" : "var(--ink2)" }}>
                        {l.status === "pago" ? `pago ${dia(l.pago_em)}` : l.status === "aberto" ? "aguardando" : l.status}
                      </span>
                    </div>
                  );
                })}
                {pix.map((p) => (
                  <div key={p.id} style={linha}>
                    <span>Pix · {brl(p.valor)} · gerado {dia(p.criado_em)}{p.pagador_nome ? ` · pagou ${p.pagador_nome}` : ""}</span>
                    <span style={{ whiteSpace: "nowrap", fontWeight: 600, color: p.status === "recebido" ? "var(--green, #15803D)" : "var(--ink2)" }}>
                      {p.status === "recebido" ? `recebido ${dia(p.recebido_em)}` : p.status === "pendente" ? "aguardando" : p.status}
                    </span>
                  </div>
                ))}

                <div style={lbl}>Comprovantes anexados</div>
                {!comps.length && <p style={{ fontSize: 13, color: "var(--ink3)" }}>Nenhum comprovante anexado.</p>}
                {comps.map((c) => (
                  <div key={c.id} style={linha}>
                    <span>Pagamento {c.ordem} · {brl(c.valor)} · anexado {dia(c.criado_em)} · <button type="button" className="rel-link" style={{ background: "none", border: 0, padding: 0, color: "var(--rel, #1eae43)", cursor: "pointer", fontWeight: 600 }}
                      onClick={() => void urlComprovante(c.arquivo_path).then((u) => { if (u) window.open(u, "_blank", "noreferrer"); })}>Ver comprovante</button></span>
                    <span style={{ whiteSpace: "nowrap", fontWeight: 600, color: c.status === "conferido" ? "var(--green, #15803D)" : c.status === "recusado" ? "var(--err-ink)" : "var(--ink2)" }}>
                      {c.status === "conferido" ? `conferido ${dia(c.conferido_em)}` : c.status === "recusado" ? "recusado" : "a conferir"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
    </section>
  );
}
