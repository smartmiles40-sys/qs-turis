// src/fin-stfv/ComprasCartaoPage.tsx
// -----------------------------------------------------------------------------
// Financeiro › Compras no cartão (Everton, 16/12/2026): tudo o que o Operacional
// (e os outros setores) gastou no cartão da empresa, registrado no QS pela
// função cartao-qs: qual cartão, centro de custo e, se for de pacote, a venda.
// A Milena confere (ou marca divergência com o motivo, que volta pro setor) e
// cadastra os cartões que aparecem pra escolher.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import type { OrigemVenda } from "@/venda/api";
import { fin, ok } from "./db";
import { brlR, dataBR, hoje, somaDias } from "./fmt";
import { Botao, Campo, ContaSelect, Entrada, Modal, msgErro, useAviso } from "./comp";

interface Cartao { id: string; apelido: string; final: string; titular: string | null; conta_id: string | null; ativo: boolean }
interface Compra {
  id: string; cartao_id: string; data_compra: string; descricao: string; fornecedor: string | null; valor: number; parcelas: number;
  centro_custo_id: string; qs_ref: string | null; qs_ref_nome: string | null; qs_setor: string | null; qs_usuario: string | null;
  status: "lancada" | "conferida" | "divergencia" | "cancelada"; motivo: string | null; conferido_por: string | null; conferido_em: string | null; criado_em: string;
}
const STATUS: Record<Compra["status"], { t: string; cor: string }> = {
  lancada: { t: "A conferir", cor: "#B45309" }, conferida: { t: "Conferida", cor: "#15803D" },
  divergencia: { t: "Divergência", cor: "#DC2626" }, cancelada: { t: "Cancelada", cor: "#64748B" },
};
const SETOR: Record<string, string> = { operacional: "Operacional", relacionamento: "Relacionamento", comercial: "Comercial" };

function Chip({ cor, children }: { cor: string; children: React.ReactNode }) {
  return <span style={{ fontSize: 11.5, fontWeight: 600, padding: "2px 7px", borderRadius: 6, color: cor, background: `color-mix(in srgb, ${cor} 12%, transparent)`, whiteSpace: "nowrap" }}>{children}</span>;
}

export default function ComprasCartaoPage() {
  const [aviso, avisar] = useAviso();
  const [aba, setAba] = useState<"compras" | "cartoes">("compras");
  const [cartoes, setCartoes] = useState<Cartao[]>([]);
  const [centros, setCentros] = useState<{ id: string; nome: string }[]>([]);
  const [lista, setLista] = useState<Compra[] | null>(null);
  const [de, setDe] = useState(() => somaDias(hoje(), -60));
  const [ate, setAte] = useState(hoje());
  const [fCartao, setFCartao] = useState("");
  const [fCentro, setFCentro] = useState("");
  const [fSetor, setFSetor] = useState("");
  const [fStatus, setFStatus] = useState<"" | Compra["status"]>("lancada");
  const [divergindo, setDivergindo] = useState<Compra | null>(null);
  const [motivo, setMotivo] = useState("");
  const [venda, setVenda] = useState<{ id: string; origem: string } | null>(null);
  const [novo, setNovo] = useState<{ apelido: string; final: string; titular: string; conta_id: string | null } | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [c, cc, l] = await Promise.all([
        fin.from("stfv_cartoes").select("id,apelido,final,titular,conta_id,ativo").order("apelido"),
        fin.from("stfv_centros_custo").select("id,nome").order("nome"),
        fin.from("stfv_compras_cartao").select("*").gte("data_compra", de).lte("data_compra", ate).order("data_compra", { ascending: false }).limit(2000),
      ]);
      setCartoes(ok(c) as Cartao[]); setCentros(ok(cc) as { id: string; nome: string }[]);
      setLista((ok(l) as Compra[]).map((x) => ({ ...x, valor: Number(x.valor) })));
    } catch (e) { avisar(msgErro(e), true); setLista([]); }
  }, [de, ate, avisar]);
  useEffect(() => { void carregar(); }, [carregar]);

  const nomeCartao = useMemo(() => new Map(cartoes.map((c) => [c.id, `${c.apelido} ·· ${c.final}`])), [cartoes]);
  const nomeCentro = useMemo(() => new Map(centros.map((c) => [c.id, c.nome])), [centros]);
  const base = useMemo(() => (lista ?? []).filter((x) => (!fCartao || x.cartao_id === fCartao) && (!fCentro || x.centro_custo_id === fCentro) && (!fSetor || x.qs_setor === fSetor)), [lista, fCartao, fCentro, fSetor]);
  const filtrada = useMemo(() => base.filter((x) => !fStatus || x.status === fStatus), [base, fStatus]);
  const total = filtrada.filter((x) => x.status !== "cancelada").reduce((s, x) => s + x.valor, 0);
  const porCentro = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of base) if (x.status !== "cancelada") m.set(x.centro_custo_id, (m.get(x.centro_custo_id) ?? 0) + x.valor);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [base]);

  async function marcar(x: Compra, status: Compra["status"], mot?: string) {
    try {
      const { data } = await fin.auth.getUser();
      ok(await fin.from("stfv_compras_cartao").update({
        status, motivo: status === "divergencia" ? mot?.trim() || null : null,
        conferido_por: status === "lancada" ? null : data.user?.email ?? null, conferido_em: status === "lancada" ? null : new Date().toISOString(),
      }).eq("id", x.id).select("id"));
      avisar(status === "conferida" ? "Compra conferida." : status === "divergencia" ? "Divergência registrada: o setor vê o motivo na tela dele." : "Voltou para conferir.");
      setDivergindo(null); setMotivo("");
      await carregar();
    } catch (e) { avisar(msgErro(e), true); }
  }

  async function abrirVenda(ref: string) {
    const { data } = await supabase.from("qs_vendas").select("id,origem").eq("id", ref).maybeSingle();
    if (data) setVenda(data as { id: string; origem: string }); else avisar("Venda não encontrada no QS.", true);
  }

  async function salvarCartao() {
    if (!novo) return;
    if (!novo.apelido.trim() || !/^\d{4}$/.test(novo.final)) { avisar("Coloque o apelido e os 4 últimos números do cartão.", true); return; }
    try {
      ok(await fin.from("stfv_cartoes").insert({ apelido: novo.apelido.trim(), final: novo.final, titular: novo.titular.trim() || null, conta_id: novo.conta_id }).select("id"));
      setNovo(null); avisar("Cartão cadastrado: já aparece para o Operacional escolher."); await carregar();
    } catch (e) { avisar(msgErro(e), true); }
  }
  async function alternar(c: Cartao) {
    try { ok(await fin.from("stfv_cartoes").update({ ativo: !c.ativo }).eq("id", c.id).select("id")); await carregar(); } catch (e) { avisar(msgErro(e), true); }
  }

  return (
    <div>
      {aviso}
      <div className="kb-seg" role="group" aria-label="Aba" style={{ display: "inline-flex", marginBottom: 12 }}>
        <button type="button" aria-pressed={aba === "compras"} onClick={() => setAba("compras")}>Compras</button>
        <button type="button" aria-pressed={aba === "cartoes"} onClick={() => setAba("cartoes")}>Cartões ({cartoes.filter((c) => c.ativo).length})</button>
      </div>

      {aba === "cartoes" ? (
        <div style={{ display: "grid", gap: 10, maxWidth: 760 }}>
          <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>Os cartões ativos aparecem para o Operacional escolher ao registrar uma compra (só o apelido e o final; limite e fatura ficam aqui).</p>
          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead><tr style={{ color: "var(--ink3)", textAlign: "left" }}><th>Apelido</th><th>Final</th><th>Titular</th><th>Situação</th><th /></tr></thead>
            <tbody>
              {cartoes.map((c) => (
                <tr key={c.id} style={{ borderTop: "1px solid var(--line)", opacity: c.ativo ? 1 : 0.55 }}>
                  <td style={{ padding: "6px 0" }}>{c.apelido}</td><td>{c.final}</td><td>{c.titular ?? "—"}</td><td>{c.ativo ? "Ativo" : "Inativo"}</td>
                  <td style={{ textAlign: "right" }}><button type="button" onClick={() => void alternar(c)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>{c.ativo ? "Desativar" : "Ativar"}</button></td>
                </tr>
              ))}
              {!cartoes.length && <tr><td colSpan={5} style={{ padding: 8, color: "var(--ink3)" }}>Nenhum cartão cadastrado ainda.</td></tr>}
            </tbody>
          </table>
          <div><Botao variante="primario" onClick={() => setNovo({ apelido: "", final: "", titular: "", conta_id: null })}>+ Cadastrar cartão</Botao></div>
        </div>
      ) : (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
            <div className="kb-seg" role="group" aria-label="Status">
              {(["lancada", "divergencia", "conferida", ""] as const).map((s) => (
                <button key={s || "todas"} type="button" aria-pressed={fStatus === s} onClick={() => setFStatus(s)}>
                  {s ? STATUS[s].t : "Todas"} ({base.filter((x) => !s || x.status === s).length})
                </button>
              ))}
            </div>
            <select className="kb-sel" value={fCartao} onChange={(e) => setFCartao(e.target.value)} aria-label="Cartão">
              <option value="">Todos os cartões</option>{cartoes.map((c) => <option key={c.id} value={c.id}>{c.apelido} ·· {c.final}</option>)}
            </select>
            <select className="kb-sel" value={fCentro} onChange={(e) => setFCentro(e.target.value)} aria-label="Centro de custo">
              <option value="">Todos os centros</option>{centros.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
            <select className="kb-sel" value={fSetor} onChange={(e) => setFSetor(e.target.value)} aria-label="Setor">
              <option value="">Todos os setores</option>{Object.entries(SETOR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5, color: "var(--ink2)" }}>
              De <input type="date" className="kb-in" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} />
              até <input type="date" className="kb-in" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} />
            </label>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10, fontSize: 13 }}>
            <b>Total: {brlR(total)}</b>
            {porCentro.map(([id, v]) => <span key={id} style={{ color: "var(--ink2)" }}>· {nomeCentro.get(id) ?? "—"}: {brlR(v)}</span>)}
          </div>
          {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : !filtrada.length ? <p style={{ color: "var(--ink3)" }}>Nenhuma compra com esses filtros.</p> : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
                <thead><tr style={{ color: "var(--ink3)", textAlign: "left" }}>
                  <th>Data</th><th>O que</th><th>Cartão</th><th>Centro de custo</th><th>Venda</th><th>Quem</th><th style={{ textAlign: "right" }}>Valor</th><th>Status</th><th />
                </tr></thead>
                <tbody>
                  {filtrada.map((x) => (
                    <tr key={x.id} style={{ borderTop: "1px solid var(--line)", verticalAlign: "top", opacity: x.status === "cancelada" ? 0.55 : 1 }}>
                      <td style={{ padding: "7px 8px 7px 0", whiteSpace: "nowrap" }}>{dataBR(x.data_compra)}</td>
                      <td style={{ paddingRight: 8 }}>{x.descricao}{x.fornecedor ? <span style={{ color: "var(--ink3)" }}> · {x.fornecedor}</span> : null}</td>
                      <td style={{ whiteSpace: "nowrap", paddingRight: 8 }}>{nomeCartao.get(x.cartao_id) ?? "—"}</td>
                      <td style={{ paddingRight: 8 }}>{nomeCentro.get(x.centro_custo_id) ?? "—"}</td>
                      <td style={{ paddingRight: 8 }}>{x.qs_ref ? <button type="button" onClick={() => void abrirVenda(x.qs_ref!)} style={{ textDecoration: "underline", color: "var(--ink2)", textAlign: "left" }}>{x.qs_ref_nome ?? "Abrir venda"}</button> : <span style={{ color: "var(--ink3)" }}>—</span>}</td>
                      <td style={{ paddingRight: 8, whiteSpace: "nowrap" }}>{SETOR[x.qs_setor ?? ""] ?? x.qs_setor ?? "—"}<div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{x.qs_usuario?.split("@")[0]}</div></td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap", paddingRight: 8 }}>{brlR(x.valor)}{x.parcelas > 1 ? <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{x.parcelas}x</div> : null}</td>
                      <td><Chip cor={STATUS[x.status].cor}>{STATUS[x.status].t}</Chip>{x.motivo && <div style={{ fontSize: 11.5, color: "var(--err-ink)", marginTop: 2 }}>{x.motivo}</div>}</td>
                      <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                        {x.status === "lancada" && <>
                          <button type="button" onClick={() => void marcar(x, "conferida")} style={{ textDecoration: "underline", color: "#15803D", marginRight: 8 }}>Conferir</button>
                          <button type="button" onClick={() => { setMotivo(""); setDivergindo(x); }} style={{ textDecoration: "underline", color: "#DC2626" }}>Divergência</button>
                        </>}
                        {(x.status === "conferida" || x.status === "divergencia") && <button type="button" onClick={() => void marcar(x, "lancada")} style={{ textDecoration: "underline", color: "var(--ink3)" }}>Desfazer</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {divergindo && (
        <Modal aberto titulo={`Divergência · ${divergindo.descricao}`} onFechar={() => setDivergindo(null)}
          rodape={<>
            <Botao variante="secundario" onClick={() => setDivergindo(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={motivo.trim().length < 3} onClick={() => void marcar(divergindo, "divergencia", motivo)}>Registrar divergência</Botao>
          </>}>
          <Campo rotulo="O que está errado? (o setor vê esta mensagem)">
            <Entrada autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: valor na fatura é R$ 1.250; centro de custo errado" />
          </Campo>
        </Modal>
      )}
      {novo && (
        <Modal aberto titulo="Cadastrar cartão" onFechar={() => setNovo(null)}
          rodape={<><Botao variante="secundario" onClick={() => setNovo(null)}>Cancelar</Botao><Botao variante="primario" onClick={() => void salvarCartao()}>Cadastrar</Botao></>}>
          <div style={{ display: "grid", gap: 10 }}>
            <Campo rotulo="Apelido *"><Entrada value={novo.apelido} placeholder="Ex.: Itaú Operacional" onChange={(e) => setNovo({ ...novo, apelido: e.target.value })} /></Campo>
            <Campo rotulo="4 últimos números *"><Entrada inputMode="numeric" maxLength={4} value={novo.final} onChange={(e) => setNovo({ ...novo, final: e.target.value.replace(/\D/g, "").slice(0, 4) })} /></Campo>
            <Campo rotulo="Titular / quem usa"><Entrada value={novo.titular} onChange={(e) => setNovo({ ...novo, titular: e.target.value })} /></Campo>
            <Campo rotulo="Conta da fatura (opcional)"><ContaSelect value={novo.conta_id} onChange={(id) => setNovo({ ...novo, conta_id: id })} vazio="Nenhuma" /></Campo>
          </div>
        </Modal>
      )}
      {venda && <PainelDaVenda vendaId={venda.id} origem={(venda.origem as OrigemVenda) ?? "ops"} onFechar={() => setVenda(null)} />}
    </div>
  );
}
