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
// 16/12 (Everton): colunas editáveis — nome, cor, ordem, ocultar as automáticas, criar e excluir colunas
// próprias (o cartão é arrastado pra elas). Fica em qs_settings "kanban_vendas_ops" (gravação: gestão).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { Avatar, Segmented } from "@/components/ui";
import "@/kanban/kanban.css";
import { corDoTextoSobre, tempoCurto } from "@/kanban/logica";
import { supabase } from "@/lib/supabase";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { Aviso, Botao, Entrada, Modal } from "@/rel/ui";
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
interface Coluna { id: string; nome: string; cor: string; regra: Estado | "manual"; ativa: boolean }
interface Config { colunas: Coluna[]; posicao: Record<string, string> }
const PADRAO: Coluna[] = [
  { id: "negociacao", nome: "Em negociação", cor: "#39a8ef", regra: "negociacao", ativa: true },
  { id: "reservada", nome: "Vaga reservada", cor: "#ffa900", regra: "reservada", ativa: true },
  { id: "consolidada", nome: "Venda realizada", cor: "#1eae43", regra: "consolidada", ativa: true },
  { id: "cancelada", nome: "Cancelada", cor: "#ff8b8b", regra: "cancelada", ativa: true },
];
const DICA: Record<string, string> = {
  negociacao: "Venda salva, ainda sem Pix de entrada / vaga.",
  reservada: "Pix de entrada lançado. No Bitrix: Operações › Em Emissão.",
  consolidada: "Venda lançada. No Bitrix: Operações › Negócio ganho (conta no Dashboard).",
  cancelada: "Canceladas nos últimos 30 dias.",
  manual: "Coluna criada por vocês: arraste o cartão pra cá.",
};
const CHAVE = "kanban_vendas_ops";
async function lerConfig(): Promise<Config> {
  const { data } = await supabase.from("qs_settings").select("value").eq("key", CHAVE).maybeSingle();
  const v = (data?.value ?? null) as Partial<Config> | null;
  const colunas = Array.isArray(v?.colunas) && v!.colunas.length ? v!.colunas : PADRAO;
  // automática que sumiu da config volta (nenhuma venda fica sem lugar)
  for (const p of PADRAO) if (!colunas.some((c) => c.id === p.id)) colunas.push(p);
  return { colunas, posicao: v?.posicao && typeof v.posicao === "object" ? v.posicao : {} };
}
async function gravarConfig(c: Config) {
  const { error } = await supabase.from("qs_settings").upsert([{ key: CHAVE, value: c }], { onConflict: "key" });
  if (error) throw new Error(/row-level|permission|42501/i.test(error.message) ? "Só a gestão muda as colunas do quadro." : error.message);
}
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
  const [cfg, setCfg] = useState<Config>({ colunas: PADRAO, posicao: {} });
  const [editando, setEditando] = useState(false);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  useEffect(() => { void lerConfig().then(setCfg).catch(() => undefined); }, [versao]);
  const ativas = cfg.colunas.filter((c) => c.ativa);
  /** Coluna do cartão: a coluna própria onde foi arrastado; senão a automática da fase da venda. */
  const colunaDe = (v: VendaOps): string | null => {
    const m = cfg.posicao[v.id];
    if (m && ativas.some((c) => c.id === m && c.regra === "manual")) return m;
    return ativas.find((c) => c.regra === (v.estado ?? "negociacao"))?.id ?? null;
  };
  async function soltar(vendaId: string, col: Coluna) {
    const v = (lista ?? []).find((x) => x.id === vendaId);
    if (!v) return;
    const posicao = { ...cfg.posicao };
    if (col.regra === "manual") posicao[v.id] = col.id;
    else {
      if (col.regra !== (v.estado ?? "negociacao")) { setAviso({ tom: "erro", t: `A fase da venda (${col.nome}) muda dentro da venda: Pix de entrada, Lançar venda ou Cancelar. Abra o cartão.` }); return; }
      delete posicao[v.id];
    }
    const novo = { ...cfg, posicao };
    try { await gravarConfig(novo); setCfg(novo); } catch (e) { setAviso({ tom: "erro", t: (e as Error).message }); }
  }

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
        <Botao variante="secundario" onClick={() => setEditando(true)}>✎ Editar colunas</Botao>
      </div>
      {aviso && <Aviso tom={aviso.tom}>{aviso.t}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {lista === null ? <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando vendas…</p> : (
        <div className="kb-quadro" style={{ padding: "4px 0 12px", minHeight: 360 }}>
          {ativas.map((c) => {
            const col = visiveis.filter((v) => colunaDe(v) === c.id);
            const soma = col.reduce((s, v) => s + (Number(v.valor_total) || 0), 0);
            return (
              <section key={c.id} aria-label={`Coluna ${c.nome}`} className={`kb-col${sobre === c.id ? " kb-col--alvo" : ""}`}
                onDragOver={(e) => { if (arrastando) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
                onDragEnter={(e) => { if (arrastando) { e.preventDefault(); setSobre(c.id); } }}
                onDrop={(e) => { e.preventDefault(); setSobre(null); setArrastando(null); void soltar(e.dataTransfer.getData("text/plain"), c); }}>
                <div className="kb-col__cab" title={DICA[c.regra]}>
                  <div className="kb-faixa" style={{ background: c.cor, color: corDoTextoSobre(c.cor) }}>
                    <span className="kb-faixa__nome" title={c.nome}>{c.nome}</span>
                    <span className="kb-faixa__n">{col.length}</span>
                  </div>
                </div>
                <div className="kb-col__soma">{reais(soma)}{c.regra === "cancelada" ? " · 30 dias" : ""}</div>
                <div className="kb-col__lista">
                  {!col.length && <div className="kb-col__vazia">Nenhuma venda</div>}
                  {col.map((v) => {
                    const dono = nomes[v.vendedor_id ?? ""] || nomes[v.criado_por ?? ""] || "";
                    const noBitrix = v.estado === "reservada" || v.estado === "consolidada";
                    return (
                      <div key={v.id} role="button" tabIndex={0} draggable className={`kb-cartao${arrastando === v.id ? " kb-cartao--arrastando" : ""}`} style={{ borderLeftColor: c.cor }}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", v.id); e.dataTransfer.effectAllowed = "move"; setArrastando(v.id); }}
                        onDragEnd={() => { setArrastando(null); setSobre(null); }}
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
      {editando && <EditarColunas cfg={cfg} onFechar={() => setEditando(false)}
        onSalvo={(c) => { setCfg(c); setEditando(false); setAviso({ tom: "ok", t: "Colunas salvas." }); }} />}
      {aberta && (
        <AbrirVenda vendaId={aberta} origem="ops" onFechar={() => { setAberta(null); void carregar(); }}
          onMudou={() => void carregar()} onSalvo={() => { setAberta(null); void carregar(); }} />
      )}
    </section>
  );
}

function EditarColunas({ cfg, onFechar, onSalvo }: { cfg: Config; onFechar: () => void; onSalvo: (c: Config) => void }) {
  const [cols, setCols] = useState<Coluna[]>(cfg.colunas.map((c) => ({ ...c })));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const mudar = (i: number, m: Partial<Coluna>) => setCols((l) => l.map((c, j) => (j === i ? { ...c, ...m } : c)));
  const mover = (i: number, d: -1 | 1) => setCols((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  async function salvar() {
    if (cols.some((c) => !c.nome.trim())) { setErro("Toda coluna precisa de nome."); return; }
    setSalvando(true); setErro(null);
    const ids = new Set(cols.map((c) => c.id));
    const posicao = Object.fromEntries(Object.entries(cfg.posicao).filter(([, col]) => ids.has(col)));
    const novo: Config = { colunas: cols.map((c) => ({ ...c, nome: c.nome.trim() })), posicao };
    try { await gravarConfig(novo); onSalvo(novo); } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  }
  return (
    <Modal aberto titulo="Editar colunas do quadro de vendas" onFechar={onFechar} largura={640}>
      <div className="space-y-2">
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
          As colunas automáticas seguem a fase da venda (negociação, vaga reservada, realizada, cancelada): dá pra renomear, mudar a cor e ocultar.
          As colunas novas são de vocês: arraste o cartão pra elas. Excluir uma coluna nova devolve os cartões pra fase da venda.
        </p>
        {cols.map((c, i) => (
          <div key={c.id} className="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5" style={{ border: "1px solid var(--line)", opacity: c.ativa ? 1 : 0.55 }}>
            <input type="color" aria-label="Cor" value={c.cor} onChange={(e) => mudar(i, { cor: e.target.value })} style={{ width: 32, height: 28, border: "none", background: "none" }} />
            <input className="rel-input flex-1" style={{ minWidth: 160 }} value={c.nome} onChange={(e) => mudar(i, { nome: e.target.value })} aria-label="Nome da coluna" />
            <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>{c.regra === "manual" ? "coluna própria" : "automática"}</span>
            <button type="button" className="underline text-[12px]" onClick={() => mover(i, -1)} disabled={i === 0} aria-label="Subir">↑</button>
            <button type="button" className="underline text-[12px]" onClick={() => mover(i, 1)} disabled={i === cols.length - 1} aria-label="Descer">↓</button>
            {c.regra === "manual"
              ? <button type="button" className="underline text-[12px]" style={{ color: "var(--danger)" }} onClick={() => setCols((l) => l.filter((_, j) => j !== i))}>excluir</button>
              : <button type="button" className="underline text-[12px]" onClick={() => mudar(i, { ativa: !c.ativa })}>{c.ativa ? "ocultar" : "mostrar"}</button>}
          </div>
        ))}
        <button type="button" className="kb-col__novo" onClick={() => setCols((l) => [...l, { id: `col_${crypto.randomUUID().slice(0, 8)}`, nome: "Nova coluna", cor: "#8b5cf6", regra: "manual", ativa: true }])}>+ Nova coluna</button>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        <div className="flex justify-end gap-2 pt-1">
          <Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao>
          <Botao variante="primario" disabled={salvando} onClick={() => void salvar()}>{salvando ? "Salvando…" : "Salvar colunas"}</Botao>
        </div>
      </div>
    </Modal>
  );
}
