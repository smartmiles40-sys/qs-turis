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
import "@/kanban/kanban.css";
import { corDoTextoSobre } from "@/kanban/logica";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import { ROTULO_ORIGEM } from "@/venda/apiExtra";
import { ROTULO_FORMA, type FormaLinha } from "@/venda/vendaFinal";
import type { OrigemVenda } from "@/venda/api";
import { fin, ok } from "./db";
import { brlR, dataBR, r2, semAcento, somaDias, hoje } from "./fmt";
import { cronograma } from "./cronogramaVenda";
import { Botao, Campo, Entrada, Modal, msgErro, useAviso } from "./comp";

interface VendaQs {
  id: string; origem: string; estado: string; valor_total: number | null; criado_em: string;
  reservada_em: string | null; consolidada_em: string | null; negocio_id: string | null; cliente_id: string | null;
}
interface LinhaPg { venda_id: string; ordem: number; forma: string; valor: number; data: string | null; parcelas: number | null; obs: string | null }
interface LinkFin { id: string; gateway: string; valor: number; parcelas: number | null; url: string | null; status: string; pago_em: string | null; pago_valor: number | null; qs_ref: string | null; criado_em: string; cliente_cpf: string | null; vencimento: string | null }
interface PixFin { id: string; valor: number; status: string; recebido_em: string | null; copia_e_cola: string; qs_ref: string | null; criado_em: string }
interface Conf { venda_id: string; status: "conferido" | "divergencia"; motivo: string | null; por_email: string | null; em: string }

interface Linha {
  v: VendaQs; cliente: string; linhas: LinhaPg[]; links: LinkFin[]; pix: PixFin[]; conf: Conf | null;
  total: number; declarado: number; recebido: number;
  /** 16/12: o que já venceu (data da linha de pagamento < hoje) e não caiu pelo QS. */
  atraso: number; atrasoDesde: string | null;
  /** O próximo vencimento ainda não pago (link/Pix programado para daqui a 30, 40 dias…). */
  proximo: { data: string; valor: number } | null;
}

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
    emLotes<LinkFin>(refs, (l) => fin.from("stfv_links_qs").select("id,gateway,valor,parcelas,url,status,pago_em,pago_valor,qs_ref,criado_em,cliente_cpf,vencimento").in("qs_ref", l)),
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
      ...cronograma(ln, recebido, hoje()),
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

// ── Kanban (Everton, 15/12 → 16/12 "mais simples"): Em aberto · Em atraso · Pagos · Com divergência ──
// A conferência da Milena virou etiqueta ("✓ Conferida") no cartão; a divergência é coluna própria.
type Coluna = "aberto" | "atraso" | "pago" | "divergencia";
const COLUNAS: { id: Coluna; nome: string; cor: string; dica: string }[] = [
  { id: "aberto", nome: "Em aberto · programados", cor: "#2563EB", dica: "Falta receber, mas nada venceu: links e Pix programados (ex.: o cliente paga daqui a 30, 40 dias)." },
  { id: "atraso", nome: "Em atraso", cor: "#EA580C", dica: "Uma parcela já venceu (data da linha de pagamento) e não caiu pelo QS." },
  { id: "pago", nome: "Pagos", cor: "#16A34A", dica: "O que caiu pelo QS já cobre o total da venda." },
  { id: "divergencia", nome: "Com divergência", cor: "#DC2626", dica: "Marcada com problema: valor, link ou pagamento. Volta para o setor ajustar." },
];
const abertoCob = (x: Linha) => x.links.filter((l) => l.status === "aberto").length + x.pix.filter((p) => p.status === "pendente" || p.status === "conferir").length;
const pago = (x: Linha) => x.total > 0 && x.recebido >= x.total - 0.01;
function colunaDe(x: Linha): Coluna {
  if (x.conf?.status === "divergencia") return "divergencia";
  if (pago(x)) return "pago";
  return x.atraso > 0 ? "atraso" : "aberto";
}
const falta = (x: Linha) => Math.max(0, r2(x.total - x.recebido));
const valorBate = (x: Linha) => x.total > 0 && Math.abs(x.declarado - x.total) < 0.01;

type Filtro = "todos" | "pendentes" | Coluna;
const FILTROS: { id: Filtro; nome: string; teste: (x: Linha) => boolean }[] = [
  { id: "pendentes", nome: "Pendentes de conferência", teste: (x) => !x.conf },
  { id: "aberto", nome: "Em aberto", teste: (x) => colunaDe(x) === "aberto" },
  { id: "atraso", nome: "Em atraso", teste: (x) => colunaDe(x) === "atraso" },
  { id: "pago", nome: "Pagos", teste: (x) => colunaDe(x) === "pago" },
  { id: "divergencia", nome: "Com divergência", teste: (x) => colunaDe(x) === "divergencia" },
  { id: "todos", nome: "Todas", teste: () => true },
];
const ORIGENS: { id: string; nome: string }[] = [{ id: "", nome: "Todas as áreas" }, { id: "closer", nome: "Comercial" }, { id: "rel", nome: "Relacionamento" }, { id: "ops", nome: "Operacional" }];
const nomeOrigem = (o: string) => ORIGENS.find((x) => x.id === o)?.nome ?? ROTULO_ORIGEM[o] ?? o;

function Etq({ cor, children }: { cor: string; children: React.ReactNode }) {
  return <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 6px", borderRadius: 6, color: cor, background: `color-mix(in srgb, ${cor} 12%, transparent)` }}>{children}</span>;
}

export default function ConferenciaVendas({ onMudou }: { onMudou?: () => void }) {
  const [aviso, avisar] = useAviso();
  const [desde, setDesde] = useState(() => somaDias(hoje(), -30));
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todos");
  const [origem, setOrigem] = useState("");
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

  const base = useMemo(() => {
    const t = semAcento(busca.trim());
    return (lista ?? []).filter((x) => (!origem || x.v.origem === origem) && (!t || semAcento(`${x.cliente} ${nomeOrigem(x.v.origem)}`).includes(t)));
  }, [lista, busca, origem]);
  const filtrada = useMemo(() => base.filter(FILTROS.find((f) => f.id === filtro)!.teste), [base, filtro]);
  const x = aberta ? (lista ?? []).find((l) => l.v.id === aberta) ?? null : null;

  async function marcar(l: Linha, status: "conferido" | "divergencia" | null, mot?: string) {
    setSalvando(true);
    try {
      if (status === null) {
        ok(await fin.from("stfv_conferencia_vendas").delete().eq("venda_id", l.v.id).select("venda_id"));
      } else {
        const { data } = await fin.auth.getUser();
        ok(await fin.from("stfv_conferencia_vendas").upsert({
          venda_id: l.v.id, status, motivo: mot?.trim() || null, por_email: data.user?.email ?? null, em: new Date().toISOString(),
          checagens: { total: l.total, declarado: l.declarado, recebido: l.recebido, links: l.links.length, pix: l.pix.length },
        }).select("venda_id"));
      }
      avisar(status === "conferido" ? "Venda conferida." : status === "divergencia" ? "Divergência registrada." : "Voltou para conferência.");
      setDivergindo(null); setMotivo("");
      await carregar(); onMudou?.();
    } catch (e) { avisar(msgErro(e), true); } finally { setSalvando(false); }
  }

  const cartao = (l: Linha) => {
    const cor = COLUNAS.find((c) => c.id === colunaDe(l))!.cor;
    const pend = abertoCob(l);
    const nCob = l.links.length + l.pix.length;
    return (
      <button key={l.v.id} type="button" className="kb-cartao" style={{ borderLeftColor: cor, textAlign: "left" }} onClick={() => setAberta(l.v.id)}>
        <span className="kb-cartao__t">{l.cliente}</span>
        <span className="kb-cartao__valor">{brlR(l.total)}</span>
        <span className="kb-cartao__quando">{nomeOrigem(l.v.origem)} · {l.v.estado === "consolidada" ? "Consolidada" : "Reservada"} · {dataBR(l.v.criado_em.slice(0, 10))}</span>
        <span style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {l.conf?.status === "conferido" && <Etq cor="#15803D">✓ Conferida</Etq>}
          {l.atraso > 0 && <Etq cor="#C2410C">{brlR(l.atraso)} em atraso desde {dataBR(l.atrasoDesde)}</Etq>}
          {l.atraso <= 0 && l.proximo && !pago(l) && <Etq cor="#1D4ED8">Próximo: {dataBR(l.proximo.data)} · {brlR(l.proximo.valor)}</Etq>}
          {!valorBate(l) && <Etq cor="#DC2626">Valor não bate</Etq>}
          {pend > 0 && <Etq cor="#B45309">{pend} link/Pix aguardando</Etq>}
          {!nCob && !pago(l) && <Etq cor="#475569">Falta link/Pix</Etq>}
        </span>
        <span className="kb-cartao__campo"><span>Recebido pelo QS</span><span>{brlR(l.recebido)} de {brlR(l.total)}</span></span>
        {nCob > 0 && <span className="kb-cartao__campo"><span>Cobranças</span><span>{l.links.length} link · {l.pix.length} Pix</span></span>}
        {l.conf?.motivo && <span className="kb-cartao__campo"><span>Motivo</span><span>{l.conf.motivo}</span></span>}
        <span className="kb-cartao__pe">
          <span className="kb-cartao__ativ">{l.conf ? "Ver conferência" : "Conferir"}</span>
          {l.conf && <span className="kb-cartao__tempo">{dataBR(l.conf.em.slice(0, 10))}</span>}
        </span>
      </button>
    );
  };

  return (
    <div>
      {aviso}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <div className="kb-seg" role="group" aria-label="Filtro">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
              {f.nome} ({base.filter(f.teste).length})
            </button>
          ))}
        </div>
        <select className="kb-sel" value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="Área">
          {ORIGENS.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
        </select>
        <input className="kb-in kb-busca" placeholder="Buscar cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5, color: "var(--ink2)" }}>
          Vendas desde <input type="date" className="kb-in" value={desde} onChange={(e) => e.target.value && setDesde(e.target.value)} />
        </label>
      </div>

      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div className="kb-quadro" style={{ padding: "4px 0 12px", minHeight: 460 }}>
          {COLUNAS.map((c) => {
            const col = filtrada.filter((l) => colunaDe(l) === c.id);
            // Em aberto / em atraso: o que falta receber; Pagos / divergência: o total das vendas.
            const soma = col.reduce((s, l) => s + (c.id === "aberto" ? falta(l) : c.id === "atraso" ? l.atraso : l.total), 0);
            return (
              <section key={c.id} aria-label={`Coluna ${c.nome}`} className="kb-col">
                <div className="kb-col__cab" title={c.dica}>
                  <div className="kb-faixa" style={{ background: c.cor, color: corDoTextoSobre(c.cor) }}>
                    <span className="kb-faixa__nome">{c.nome}</span>
                    <span className="kb-faixa__n">{col.length}</span>
                  </div>
                </div>
                <div className="kb-col__soma">{brlR(soma)}</div>
                <div className="kb-col__lista">
                  {!col.length && <div className="kb-col__vazia">Nenhuma venda</div>}
                  {col.map(cartao)}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {x && (
        <Modal aberto titulo={`${x.cliente} · ${brlR(x.total)}`} onFechar={() => setAberta(null)} largura={760}
          rodape={<>
            <Botao variante="secundario" onClick={() => setVendaAberta(x.v)}>Abrir venda (contrato e links)</Botao>
            <div style={{ flex: 1 }} />
            {x.conf && <Botao variante="secundario" disabled={salvando} onClick={() => void marcar(x, null)}>Voltar para conferência</Botao>}
            {x.conf?.status !== "divergencia" && <Botao variante="secundario" disabled={salvando} onClick={() => { setMotivo(""); setDivergindo(x); }}>Divergência</Botao>}
            {x.conf?.status !== "conferido" && <Botao variante="primario" disabled={salvando} onClick={() => void marcar(x, "conferido")}>Conferido</Botao>}
          </>}>
          <div style={{ display: "grid", gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>{nomeOrigem(x.v.origem)} · {x.v.estado === "consolidada" ? "Consolidada" : "Reservada"} · subida em {dataBR(x.v.criado_em.slice(0, 10))}</p>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <Sinal okk={valorBate(x)} texto={valorBate(x) ? "Valor declarado bate com o total" : `Declarado ${brlR(x.declarado)} · diferença ${brlR(r2(x.total - x.declarado))}`} />
              <Sinal okk={x.links.length + x.pix.length ? true : null} texto={x.links.length + x.pix.length ? `${x.links.length} link · ${x.pix.length} Pix` : "Sem link/Pix pelo QS"} />
              <Sinal okk={x.recebido > 0 ? true : null} texto={`Recebido ${brlR(x.recebido)}`} />
              {x.atraso > 0 ? <Sinal okk={false} texto={`${brlR(x.atraso)} em atraso desde ${dataBR(x.atrasoDesde)}`} />
                : x.proximo && !pago(x) ? <Sinal okk={null} texto={`Próximo vencimento ${dataBR(x.proximo.data)} · ${brlR(x.proximo.valor)}`} /> : null}
            </div>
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
                    {x.linhas.map((pg) => (
                      <tr key={pg.ordem} style={{ borderTop: "1px solid var(--line)" }}>
                        <td>{ROTULO_FORMA[pg.forma as FormaLinha] ?? pg.forma}</td><td>{dataBR(pg.data)}</td><td>{pg.parcelas ?? 1}x</td>
                        <td style={{ textAlign: "right" }}>{brlR(pg.valor)}</td><td style={{ color: "var(--ink2)" }}>{pg.obs ?? ""}</td>
                      </tr>
                    ))}
                    <tr style={{ borderTop: "1px solid var(--line)", fontWeight: 600 }}>
                      <td colSpan={3}>Soma declarada · total da venda {brlR(x.total)}</td>
                      <td style={{ textAlign: "right", color: valorBate(x) ? undefined : "var(--err-ink)" }}>{brlR(x.declarado)}</td><td />
                    </tr>
                  </tbody>
                </table>
              )}
            </section>
            <section>
              <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Links e Pix gerados pelo QS</h4>
              {!(x.links.length + x.pix.length) ? <p style={{ fontSize: 13, color: "var(--ink3)", margin: 0 }}>Nenhum link ou Pix gerado pelo QS para esta venda. Se o cliente pagou por fora (transferência, link manual), confira no extrato.</p> : (
                <div style={{ display: "grid", gap: 6 }}>
                  {x.links.map((l) => (
                    <div key={l.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                      <span style={{ minWidth: 120 }}>Link {l.gateway === "asaas" ? "Asaas" : l.gateway === "pagarme" ? "Pagar.me" : l.gateway}</span>
                      <span style={{ fontWeight: 600 }}>{brlR(l.valor)}{(l.parcelas ?? 1) > 1 ? ` em ${l.parcelas}x` : ""}</span>
                      <span style={{ color: corStatus(l.status) }}>{ROT_LINK[l.status] ?? l.status}{l.pago_em ? ` em ${dataBR(l.pago_em.slice(0, 10))}` : ""}{l.pago_valor != null && l.status === "pago" ? ` · ${brlR(l.pago_valor)}` : ""}</span>
                      {l.vencimento && <span style={{ color: l.status === "aberto" && l.vencimento < hoje() ? "var(--err-ink)" : "var(--ink2)" }}>{l.status === "aberto" && l.vencimento < hoje() ? `venceu ${dataBR(l.vencimento)} · em atraso` : `paga até ${dataBR(l.vencimento)}`}</span>}
                      <span style={{ color: "var(--ink3)" }}>{l.cliente_cpf ? "CPF travado" : "sem CPF"}</span>
                      {l.url && <button type="button" onClick={() => copiar(l.url!, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar link</button>}
                    </div>
                  ))}
                  {x.pix.map((pp) => (
                    <div key={pp.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                      <span style={{ minWidth: 120 }}>Pix</span>
                      <span style={{ fontWeight: 600 }}>{brlR(pp.valor)}</span>
                      <span style={{ color: corStatus(pp.status) }}>{ROT_PIX[pp.status] ?? pp.status}{pp.recebido_em ? ` em ${dataBR(pp.recebido_em.slice(0, 10))}` : ""}</span>
                      {pp.status !== "recebido" && <button type="button" onClick={() => copiar(pp.copia_e_cola, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar Pix</button>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </Modal>
      )}

      {divergindo && (
        <Modal aberto titulo={`Divergência · ${divergindo.cliente}`} onFechar={() => setDivergindo(null)}
          rodape={<>
            <Botao variante="secundario" onClick={() => setDivergindo(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={salvando || motivo.trim().length < 3} onClick={() => void marcar(divergindo, "divergencia", motivo)}>Registrar divergência</Botao>
          </>}>
          <Campo rotulo="O que está errado?">
            <Entrada autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: link de R$ 5.000, venda de R$ 5.500; Pix não caiu" />
          </Campo>
        </Modal>
      )}
      {vendaAberta && (
        <PainelDaVenda vendaId={vendaAberta.id} origem={(vendaAberta.origem as OrigemVenda) ?? "rel"}
          onFechar={() => { setVendaAberta(null); void carregar(); }} onMudou={() => void carregar()} />
      )}
    </div>
  );
}
