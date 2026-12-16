// src/cartao/ComprasCartaoSetor.tsx
// -----------------------------------------------------------------------------
// COMPRAS NO CARTÃO DA EMPRESA (Everton, 16/12/2026): "toda compra que o
// Operacional fizer no cartão de crédito tem que ser registrada: qual cartão,
// qual centro de custo e, se for venda de pacote, o Card da venda — pro
// Financeiro saber tudo que foi gasto e conferir".
//
// Fala com a função `cartao-qs` do Financeiro - STFV (como o Pix e os links):
// o QS só vê os cartões (apelido + final) e os centros de custo ativos, lança a
// compra e acompanha a conferência. Saldo, limite e fatura ficam só no Financeiro.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Modal } from "@/rel/ui";
import { codigoDaVenda, faixaDoCodigo, pareceCodigo } from "@/venda/codigoVenda";

const URL_CARTAO = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/cartao-qs";

interface Cartao { id: string; apelido: string; final: string; titular: string | null }
interface Centro { id: string; codigo: string | null; nome: string }
export interface CompraCartao {
  id: string; data_compra: string; descricao: string; fornecedor: string | null; valor: number; parcelas: number;
  qs_ref: string | null; qs_ref_nome: string | null; qs_setor: string | null; qs_usuario: string | null;
  status: "lancada" | "conferida" | "divergencia" | "cancelada"; motivo: string | null; criado_em: string;
  cartao: { apelido: string; final: string } | null; centro: { codigo: string | null; nome: string } | null;
}

async function chamar<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Entre no QS de novo.");
  const r = await fetch(URL_CARTAO, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.erro) throw new Error(j.erro ?? `Falha ao falar com o Financeiro (${r.status}).`);
  return j as T;
}

const brl = (v: number) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
const hojeSp = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const valorDe = (s: string) => {
  const t = s.trim().replace(/[^\d.,]/g, "");
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : 0;
};
export const ROT_STATUS: Record<CompraCartao["status"], { t: string; tom: "neutro" | "rel" | "erro" | "aviso" }> = {
  lancada: { t: "Aguardando o Financeiro", tom: "aviso" }, conferida: { t: "Conferida", tom: "rel" },
  divergencia: { t: "Divergência", tom: "erro" }, cancelada: { t: "Cancelada", tom: "neutro" },
};

interface VendaAchada { id: string; nome: string; valor: number | null; criado_em: string; estado: string; codigo: string }
type VendaRow = { id: string; negocio_id: string | null; cliente_id: string | null; valor_total: number | null; criado_em: string; estado: string };
const CAMPOS_VENDA = "id,negocio_id,cliente_id,valor_total,criado_em,estado";
async function comNomes(vs: VendaRow[]): Promise<VendaAchada[]> {
  const ids = [...new Set(vs.map((v) => v.cliente_id).filter(Boolean) as string[])];
  const { data } = ids.length ? await supabase.from("rel_clientes").select("id,nome").in("id", ids) : { data: [] };
  const nomes = new Map((data ?? []).map((c: { id: string; nome: string }) => [c.id, c.nome]));
  return vs.map((v) => ({ id: v.id, nome: (v.cliente_id && nomes.get(v.cliente_id)) || "—", valor: v.valor_total, criado_em: v.criado_em, estado: v.estado,
    codigo: codigoDaVenda(v.negocio_id ?? v.id) }));
}
/**
 * 16/12 (Everton: "o mais importante é o Card da venda"): acha a venda pelo CÓDIGO da venda (Cód. no Card/venda),
 * pelo nº do Bitrix ou pelo nome do cliente.
 */
async function buscarVendas(termo: string): Promise<VendaAchada[]> {
  const t = termo.trim().replace(/^#/, "");
  if (t.length < 3) return [];
  const base = () => supabase.from("qs_vendas").select(CAMPOS_VENDA).neq("estado", "cancelada").order("criado_em", { ascending: false }).limit(30);
  if (pareceCodigo(t)) {
    const [de, ate] = faixaDoCodigo(t);
    const { data } = await base().or(`and(id.gte.${de},id.lte.${ate}),and(negocio_id.gte.${de},negocio_id.lte.${ate})`);
    if (data?.length) return comNomes(data as VendaRow[]);
  }
  if (/^\d{3,}$/.test(t)) {
    const { data: leads } = await supabase.from("qs_leads").select("id").eq("bitrix_id", t).limit(5);
    const lids = (leads ?? []).map((l: { id: string }) => l.id);
    if (lids.length) {
      const { data: ngs } = await supabase.from("qs_closer_negocios").select("id").in("lead_id", lids).limit(10);
      const nids = (ngs ?? []).map((x: { id: string }) => x.id);
      if (nids.length) { const { data } = await base().in("negocio_id", nids); if (data?.length) return comNomes(data as VendaRow[]); }
    }
  }
  const { data: cls } = await supabase.from("rel_clientes").select("id").ilike("nome", `%${t}%`).is("mesclado_em_id", null).limit(30);
  const cids = (cls ?? []).map((c: { id: string }) => c.id);
  if (!cids.length) return [];
  const { data } = await base().in("cliente_id", cids);
  return comNomes((data ?? []) as VendaRow[]);
}

const vazio = () => ({ cartao_id: "", data_compra: hojeSp(), descricao: "", fornecedor: "", valor: "", parcelas: "1", centro_custo_id: "", deVenda: true });

export default function ComprasCartaoSetor({ setor }: { setor: "operacional" | "relacionamento" | "comercial" }) {
  const [opcoes, setOpcoes] = useState<{ cartoes: Cartao[]; centros: Centro[] } | null>(null);
  const [lista, setLista] = useState<CompraCartao[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [f, setF] = useState(vazio);
  const [venda, setVenda] = useState<VendaAchada | null>(null);
  const [busca, setBusca] = useState("");
  const [achadas, setAchadas] = useState<VendaAchada[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | CompraCartao["status"]>("todas");
  // 16/12 (Everton): cadastrar o cartão na hora de lançar (só apelido + 4 finais).
  const [novoCartao, setNovoCartao] = useState<{ apelido: string; final: string; titular: string } | null>(null);
  const [salvandoCartao, setSalvandoCartao] = useState(false);
  async function cadastrarCartao() {
    if (!novoCartao) return;
    setErroForm(null);
    if (novoCartao.apelido.trim().length < 2) return setErroForm("Dê um nome ao cartão (ex.: Itaú Operacional).");
    if (!/^\d{4}$/.test(novoCartao.final)) return setErroForm("Coloque só os 4 últimos números do cartão.");
    setSalvandoCartao(true);
    try {
      const r = await chamar<{ cartao: Cartao }>({ acao: "cadastrar_cartao", ...novoCartao });
      setOpcoes((o) => (o ? { ...o, cartoes: o.cartoes.some((c) => c.id === r.cartao.id) ? o.cartoes : [...o.cartoes, r.cartao] } : o));
      setF((x) => ({ ...x, cartao_id: r.cartao.id }));
      setNovoCartao(null);
    } catch (e) { setErroForm((e as Error).message); }
    finally { setSalvandoCartao(false); }
  }

  const carregar = useCallback(async () => {
    try {
      const [o, l] = await Promise.all([
        chamar<{ cartoes: Cartao[]; centros: Centro[] }>({ acao: "opcoes" }),
        chamar<{ compras: CompraCartao[] }>({ acao: "listar", setor }),
      ]);
      setOpcoes(o); setLista(l.compras); setErro(null);
    } catch (e) { setErro((e as Error).message); setLista([]); }
  }, [setor]);
  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    if (!abrindo || venda) return;
    const t = setTimeout(() => { void buscarVendas(busca).then(setAchadas).catch(() => setAchadas([])); }, 350);
    return () => clearTimeout(t);
  }, [busca, abrindo, venda]);

  const visiveis = useMemo(() => (lista ?? []).filter((c) => filtro === "todas" || c.status === filtro), [lista, filtro]);
  const totalMes = useMemo(() => {
    const m = hojeSp().slice(0, 7);
    return (lista ?? []).filter((c) => c.status !== "cancelada" && c.data_compra.startsWith(m)).reduce((s, c) => s + Number(c.valor), 0);
  }, [lista]);

  function abrir() {
    setF(vazio()); setVenda(null); setBusca(""); setAchadas([]); setErroForm(null);
    setNovoCartao(opcoes && !opcoes.cartoes.length ? { apelido: "", final: "", titular: "" } : null);
    setAbrindo(true);
  }

  async function salvar() {
    setErroForm(null);
    const valor = valorDe(f.valor);
    if (!f.cartao_id) return setErroForm("Escolha o cartão usado.");
    if (!f.data_compra) return setErroForm("Coloque a data da compra.");
    if (f.descricao.trim().length < 3) return setErroForm("Diga o que foi comprado (ex.: hotel em Bangkok, 2 noites).");
    if (!(valor > 0)) return setErroForm("Coloque o valor da compra.");
    if (!f.centro_custo_id) return setErroForm("Escolha o centro de custo.");
    if (f.deVenda && !venda) return setErroForm("Compra de venda/pacote: escolha a venda do cliente (busque pelo nome).");
    setSalvando(true);
    try {
      await chamar({
        acao: "lancar", setor, cartao_id: f.cartao_id, data_compra: f.data_compra, descricao: f.descricao, fornecedor: f.fornecedor,
        valor, parcelas: Number(f.parcelas) || 1, centro_custo_id: f.centro_custo_id,
        qs_ref: f.deVenda ? venda?.id : null, qs_ref_nome: f.deVenda && venda ? `Cód. ${venda.codigo} · ${venda.nome} · venda de ${dataBr(venda.criado_em)}${venda.valor ? ` · ${brl(venda.valor)}` : ""}` : null,
      });
      setAbrindo(false); setAviso("Compra registrada. O Financeiro confere e o status aparece aqui.");
      await carregar();
    } catch (e) { setErroForm((e as Error).message); }
    finally { setSalvando(false); }
  }

  async function cancelar(c: CompraCartao) {
    if (!window.confirm(`Cancelar o registro "${c.descricao}" (${brl(c.valor)})?`)) return;
    try { await chamar({ acao: "cancelar", id: c.id }); await carregar(); } catch (e) { setErro((e as Error).message); }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Botao variante="primario" onClick={abrir} disabled={!opcoes}>💳 Registrar compra no cartão</Botao>
        <span className="text-[13px]" style={{ color: "var(--ink2)" }}>
          Comprou no cartão da empresa? Registre aqui: cartão, centro de custo e, se for de um pacote, a venda do cliente. <b>Este mês: {brl(totalMes)}</b>
        </span>
      </div>
      {aviso && <Aviso tom="ok">{aviso}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}

      <div className="flex flex-wrap gap-1.5">
        {(["todas", "lancada", "conferida", "divergencia", "cancelada"] as const).map((s) => (
          <button key={s} type="button" onClick={() => setFiltro(s)} className="rounded-lg px-2.5 py-1 text-[12.5px] font-semibold"
            style={{ border: `1px solid ${filtro === s ? "var(--rel)" : "var(--line)"}`, background: filtro === s ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
            {s === "todas" ? "Todas" : ROT_STATUS[s].t} ({(lista ?? []).filter((c) => s === "todas" || c.status === s).length})
          </button>
        ))}
      </div>

      {lista === null ? <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p> : !visiveis.length ? (
        <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Nenhuma compra aqui.</p>
      ) : (
        <div className="rel-card overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-left" style={{ color: "var(--ink3)" }}>
              <th className="py-2 px-3">Data</th><th className="py-2 pr-3">O que</th><th className="py-2 pr-3">Cartão</th><th className="py-2 pr-3">Centro de custo</th>
              <th className="py-2 pr-3">Venda</th><th className="py-2 pr-3 text-right">Valor</th><th className="py-2 pr-3">Status</th><th />
            </tr></thead>
            <tbody>
              {visiveis.map((c) => (
                <tr key={c.id} style={{ borderTop: "1px solid var(--line)", opacity: c.status === "cancelada" ? 0.55 : 1 }}>
                  <td className="py-2 px-3 whitespace-nowrap">{dataBr(c.data_compra)}</td>
                  <td className="py-2 pr-3">{c.descricao}{c.fornecedor ? <span style={{ color: "var(--ink3)" }}> · {c.fornecedor}</span> : null}
                    <div className="text-[11.5px]" style={{ color: "var(--ink3)" }}>{c.qs_usuario?.split("@")[0]}</div></td>
                  <td className="py-2 pr-3 whitespace-nowrap">{c.cartao ? `${c.cartao.apelido} ·· ${c.cartao.final}` : "—"}</td>
                  <td className="py-2 pr-3">{c.centro?.nome ?? "—"}</td>
                  <td className="py-2 pr-3">{c.qs_ref_nome ?? <span style={{ color: "var(--ink3)" }}>—</span>}</td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap">{brl(c.valor)}{c.parcelas > 1 ? <div className="text-[11.5px]" style={{ color: "var(--ink3)" }}>{c.parcelas}x</div> : null}</td>
                  <td className="py-2 pr-3"><Etiqueta tom={ROT_STATUS[c.status].tom}>{ROT_STATUS[c.status].t}</Etiqueta>
                    {c.motivo && <div className="text-[11.5px] mt-0.5" style={{ color: "var(--err-ink)" }}>{c.motivo}</div>}</td>
                  <td className="py-2 pr-3">{c.status === "lancada" && <button type="button" className="underline text-[12px]" style={{ color: "var(--ink3)" }} onClick={() => void cancelar(c)}>cancelar</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal aberto={abrindo} titulo="Registrar compra no cartão" onFechar={() => setAbrindo(false)} largura={640}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setAbrindo(false)}>Fechar</Botao>
          <Botao variante="primario" onClick={() => void salvar()} disabled={salvando}>{salvando ? "Registrando…" : "Registrar compra"}</Botao>
        </>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <Campo rotulo="Cartão usado *">
              <select className="rel-input" value={f.cartao_id} onChange={(e) => setF({ ...f, cartao_id: e.target.value })}>
                <option value="">{opcoes?.cartoes.length ? "Escolha…" : "Nenhum cartão ainda: cadastre abaixo"}</option>
                {(opcoes?.cartoes ?? []).map((c) => <option key={c.id} value={c.id}>{c.apelido} · final {c.final}{c.titular ? ` · ${c.titular}` : ""}</option>)}
              </select>
            </Campo>
            {!novoCartao && <button type="button" className="underline text-[12px] mt-1" style={{ color: "var(--rel-ink)" }}
              onClick={() => setNovoCartao({ apelido: "", final: "", titular: "" })}>+ cadastrar outro cartão</button>}
          </div>
          {novoCartao && (
            <div className="sm:col-span-2 rounded-xl p-3 space-y-2" style={{ border: "1px dashed var(--rel)", background: "var(--rel-soft)" }}>
              <p className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>Cadastrar cartão (só o apelido e os 4 últimos números)</p>
              <div className="grid gap-2 sm:grid-cols-3">
                <Entrada value={novoCartao.apelido} placeholder="Apelido (ex.: Itaú Operacional)" aria-label="Apelido do cartão" onChange={(e) => setNovoCartao({ ...novoCartao, apelido: e.target.value })} />
                <Entrada inputMode="numeric" maxLength={4} value={novoCartao.final} placeholder="4 últimos números" aria-label="4 últimos números" onChange={(e) => setNovoCartao({ ...novoCartao, final: e.target.value.replace(/\D/g, "").slice(0, 4) })} />
                <Entrada value={novoCartao.titular} placeholder="Titular (opcional)" aria-label="Titular" onChange={(e) => setNovoCartao({ ...novoCartao, titular: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <Botao variante="primario" onClick={() => void cadastrarCartao()} disabled={salvandoCartao}>{salvandoCartao ? "Salvando…" : "Salvar cartão"}</Botao>
                {!!opcoes?.cartoes.length && <Botao variante="fantasma" onClick={() => setNovoCartao(null)}>Cancelar</Botao>}
              </div>
            </div>
          )}
          <Campo rotulo="Data da compra *"><Entrada type="date" value={f.data_compra} max={hojeSp()} onChange={(e) => setF({ ...f, data_compra: e.target.value })} /></Campo>
          <div className="sm:col-span-2">
            <Campo rotulo="O que foi comprado *"><Entrada value={f.descricao} placeholder="Ex.: hotel em Bangkok, 2 noites · grupo Tailândia março" onChange={(e) => setF({ ...f, descricao: e.target.value })} /></Campo>
          </div>
          <Campo rotulo="Fornecedor"><Entrada value={f.fornecedor} placeholder="Ex.: Booking, Latam" onChange={(e) => setF({ ...f, fornecedor: e.target.value })} /></Campo>
          <div className="grid grid-cols-2 gap-2">
            <Campo rotulo="Valor total (R$) *"><Entrada inputMode="decimal" value={f.valor} placeholder="0,00" onChange={(e) => setF({ ...f, valor: e.target.value })} /></Campo>
            <Campo rotulo="Parcelas"><Entrada type="number" min={1} max={24} value={f.parcelas} onChange={(e) => setF({ ...f, parcelas: e.target.value })} /></Campo>
          </div>
          <div className="sm:col-span-2">
            <Campo rotulo="Centro de custo *">
              <select className="rel-input" value={f.centro_custo_id} onChange={(e) => setF({ ...f, centro_custo_id: e.target.value })}>
                <option value="">Escolha…</option>
                {(opcoes?.centros ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}{c.codigo ? ` (${c.codigo})` : ""}</option>)}
              </select>
            </Campo>
          </div>
          <div className="sm:col-span-2 rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
            <label className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
              <input type="checkbox" checked={f.deVenda} onChange={(e) => { setF({ ...f, deVenda: e.target.checked }); if (!e.target.checked) setVenda(null); }} />
              É de uma venda de cliente (pacote, aéreo, hotel…)
            </label>
            {f.deVenda && !venda && (
              <p className="text-[12px]" style={{ color: "var(--ink2)" }}>
                <b style={{ color: "var(--err-ink)" }}>Obrigatório:</b> ligue a compra ao Card da venda. Digite o <b>código da venda</b> (o "Cód." que aparece no Card/venda) — ou o nº do Bitrix ou o nome do cliente — e <b>clique na venda</b> que aparecer abaixo.
              </p>
            )}
            {f.deVenda && (venda ? (
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span aria-hidden>🔗</span><b style={{ color: "var(--ink)" }}>Venda ligada:</b>
                <Etiqueta tom="rel">Cód. {venda.codigo} · {venda.nome}</Etiqueta>
                <span style={{ color: "var(--ink2)" }}>venda de {dataBr(venda.criado_em)}{venda.valor ? ` · ${brl(venda.valor)}` : ""}</span>
                <button type="button" className="underline text-[12px]" style={{ color: "var(--ink3)" }} onClick={() => { setVenda(null); setBusca(""); }}>trocar</button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Entrada value={busca} placeholder="Código da venda (Cód. no Card), nº do Bitrix ou nome do cliente" onChange={(e) => setBusca(e.target.value)} aria-label="Buscar venda pelo cliente" />
                {busca.trim().length >= 3 && !achadas.length && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Nenhuma venda achada. Confira o código no Card da venda.</p>}
                {achadas.map((v) => (
                  <button key={v.id} type="button" onClick={() => setVenda(v)} className="w-full text-left rounded-lg px-3 py-1.5 text-[13px]"
                    style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
                    <b>Cód. {v.codigo}</b> · <b>{v.nome}</b> <span style={{ color: "var(--ink3)" }}>· venda de {dataBr(v.criado_em)}{v.valor ? ` · ${brl(v.valor)}` : ""} · {v.estado}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
        {erroForm && <div className="mt-3"><Aviso tom="erro">{erroForm}</Aviso></div>}
      </Modal>
    </div>
  );
}
