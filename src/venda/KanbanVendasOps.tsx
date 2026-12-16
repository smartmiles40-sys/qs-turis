// src/venda/KanbanVendasOps.tsx
// -----------------------------------------------------------------------------
// OPERAÇÕES › VENDAS EM KANBAN (16/12/2026, Everton: "dentro de operações não tem um
// Kanban das vendas igual tem no relacionamento e no comercial… quando sobe a venda ele
// some… tem que ter esse Kanban pra ter registro das vendas, e ali o botão do reenviar
// ao Bitrix"). Mesmo visual dos outros quadros (classes kb-*): uma coluna por fase da
// venda — Em negociação → Vaga reservada → Venda lançada → Cancelada (30 dias).
// O cartão abre a venda (Painel da venda: Pix, link, contrato, lançar, cancelar) e tem
// "Reenviar ao Bitrix" (funil Operações: reservada → Em Emissão; lançada → Negócio ganho).
// Venda ligada a um cartão do closer vai pelo cartão dele (Comercial 1).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { Avatar, Segmented } from "@/components/ui";
import "@/kanban/kanban.css";
import { corDoTextoSobre, tempoCurto } from "@/kanban/logica";
import { supabase } from "@/lib/supabase";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { Aviso, Entrada } from "@/rel/ui";
import AbrirVenda from "./AbrirVenda";
import { espelharVendaLigadaNoBitrix } from "./apiExtra";
import { codigoDaVenda } from "./codigoVenda";

type Estado = "negociacao" | "reservada" | "consolidada" | "cancelada";
interface VendaOps {
  id: string; estado: Estado | null; valor_total: number | null; criado_em: string; atualizado_em: string | null;
  reservada_em: string | null; consolidada_em: string | null; cancelada_em: string | null;
  negocio_id: string | null; criado_por: string | null; vendedor_id: string | null;
  cliente: { nome: string | null; telefone: string | null } | null;
}
const COLUNAS: { id: Estado; nome: string; cor: string; dica: string }[] = [
  { id: "negociacao", nome: "Em negociação", cor: "#39a8ef", dica: "Venda salva, ainda sem Pix de entrada / vaga." },
  { id: "reservada", nome: "Vaga reservada", cor: "#ffa900", dica: "Pix de entrada lançado. No Bitrix: Operações › Em Emissão." },
  { id: "consolidada", nome: "Venda realizada", cor: "#1eae43", dica: "Venda lançada. No Bitrix: Operações › Negócio ganho (conta no Dashboard)." },
  { id: "cancelada", nome: "Cancelada", cor: "#ff8b8b", dica: "Canceladas nos últimos 30 dias." },
];
const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const nomeCurto = (n: string) => n.trim().split(/\s+/).slice(0, 2).join(" ");

async function listarVendasOps(): Promise<VendaOps[]> {
  const desde = new Date(Date.now() - 30 * 86400_000).toISOString();
  const { data, error } = await supabase.from("qs_vendas")
    .select("id,estado,valor_total,criado_em,atualizado_em,reservada_em,consolidada_em,cancelada_em,negocio_id,criado_por,vendedor_id,cliente:rel_clientes(nome,telefone)")
    .eq("origem", "ops")
    .or(`estado.neq.cancelada,cancelada_em.gte.${desde}`)
    .order("criado_em", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as VendaOps[];
}
async function nomesDe(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const { data } = await supabase.from("qs_users").select("id,name").in("id", ids);
  return Object.fromEntries((data ?? []).map((u: { id: string; name: string | null }) => [u.id, u.name ?? ""]));
}

export default function KanbanVendasOps({ versao = 0 }: { versao?: number }) {
  const { currentUser } = useQsAuth();
  const [lista, setLista] = useState<VendaOps[] | null>(null);
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tom: "ok" | "erro"; t: string } | null>(null);
  const [quem, setQuem] = useState<"todos" | "meus">("todos");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const l = await listarVendasOps();
      setLista(l); setErro(null);
      const ids = [...new Set(l.flatMap((v) => [v.vendedor_id, v.criado_por]).filter(Boolean) as string[])];
      setNomes(await nomesDe(ids).catch(() => ({})));
    } catch (e) { setLista([]); setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar, versao]);

  const eu = currentUser?.id ?? "";
  const t = busca.trim().toLowerCase().replace(/[^0-9a-zà-ú ]/gi, "");
  const visiveis = useMemo(() => (lista ?? []).filter((v) =>
    (quem === "todos" || v.criado_por === eu || v.vendedor_id === eu)
    && (!t || `${v.cliente?.nome ?? ""} ${codigoDaVenda(v.id)}`.toLowerCase().includes(t))), [lista, quem, eu, t]);

  async function reenviar(v: VendaOps) {
    setEnviando(v.id); setAviso(null);
    const b = await espelharVendaLigadaNoBitrix(v.id).catch(() => null);
    setEnviando(null);
    setAviso(b?.ok
      ? { tom: "ok", t: `${v.cliente?.nome ?? "Venda"}: Bitrix atualizado (${v.negocio_id ? "Card do closer" : v.estado === "consolidada" ? "Operações › Negócio ganho" : "Operações › Em Emissão"}). O Dashboard pega na próxima atualização dele.` }
      : { tom: "erro", t: `${v.cliente?.nome ?? "Venda"}: o Bitrix não atualizou${b?.mensagem ? ` (${b.mensagem})` : ""}. Tente de novo.` });
  }

  const agora = new Date();
  return (
    <section className="rel-card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>Vendas do Operacional</h2>
        <Segmented label="De quem" value={quem} onChange={(x) => setQuem(x as typeof quem)}
          options={[{ value: "todos", label: "Todas" }, { value: "meus", label: "Minhas" }]} />
        <div className="min-w-[200px]"><Entrada value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente ou código da venda" /></div>
      </div>
      {aviso && <Aviso tom={aviso.tom}>{aviso.t}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {lista === null ? <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando vendas…</p> : (
        <div className="kb-quadro" style={{ padding: "4px 0 12px", minHeight: 360 }}>
          {COLUNAS.map((c) => {
            const col = visiveis.filter((v) => (v.estado ?? "negociacao") === c.id);
            const soma = col.reduce((s, v) => s + (Number(v.valor_total) || 0), 0);
            return (
              <section key={c.id} aria-label={`Coluna ${c.nome}`} className="kb-col">
                <div className="kb-col__cab" title={c.dica}>
                  <div className="kb-faixa" style={{ background: c.cor, color: corDoTextoSobre(c.cor) }}>
                    <span className="kb-faixa__nome" title={c.nome}>{c.nome}</span>
                    <span className="kb-faixa__n">{col.length}</span>
                  </div>
                </div>
                <div className="kb-col__soma">{reais(soma)}{c.id === "cancelada" ? " · 30 dias" : ""}</div>
                <div className="kb-col__lista">
                  {!col.length && <div className="kb-col__vazia">Nenhuma venda</div>}
                  {col.map((v) => {
                    const dono = nomes[v.vendedor_id ?? ""] || nomes[v.criado_por ?? ""] || "";
                    const noBitrix = v.estado === "reservada" || v.estado === "consolidada";
                    return (
                      <div key={v.id} role="button" tabIndex={0} className="kb-cartao" style={{ borderLeftColor: c.cor }}
                        onClick={() => setAberta(v.id)} onKeyDown={(e) => { if (e.key === "Enter") setAberta(v.id); }}
                        aria-label={`${v.cliente?.nome ?? "Venda"}. Abrir`}>
                        <span className="kb-cartao__t">{v.cliente?.nome ?? "—"}</span>
                        <span className="kb-cartao__valor">{reais(Number(v.valor_total) || 0)}</span>
                        <span className="kb-cartao__campo"><span>Código</span><span>{codigoDaVenda(v.id)}</span></span>
                        <span className="kb-cartao__campo"><span>Subida em</span><span>{new Date(v.criado_em).toLocaleDateString("pt-BR")}</span></span>
                        {v.negocio_id && <span className="kb-cartao__campo"><span>Bitrix</span><span>pelo Card do closer</span></span>}
                        {noBitrix && (
                          <button type="button" className="kb-col__novo" style={{ marginTop: 4 }} disabled={enviando === v.id}
                            onClick={(e) => { e.stopPropagation(); void reenviar(v); }}>
                            {enviando === v.id ? "Enviando…" : "↻ Reenviar ao Bitrix"}
                          </button>
                        )}
                        <span className="kb-cartao__pe">
                          <span className="kb-cartao__ativ">Abrir venda</span>
                          <span className="kb-cartao__tempo" title="Desde a última mudança">{tempoCurto(v.atualizado_em ?? v.criado_em, agora)}</span>
                          {dono ? <span title={dono}><Avatar name={nomeCurto(dono)} size={22} /></span> : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
      {aberta && (
        <AbrirVenda vendaId={aberta} origem="ops" onFechar={() => { setAberta(null); void carregar(); }}
          onMudou={() => void carregar()} onSalvo={() => { setAberta(null); void carregar(); }} />
      )}
    </section>
  );
}
