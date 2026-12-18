// src/fin-stfv/comp.tsx — peças de tela do Financeiro - STFV.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type SelectHTMLAttributes } from "react";
import { REL_CSS } from "@/rel/ui";
import { carregarCadastros, fin, type Cadastros, type Categoria, type Situacao, type TipoLanc } from "./db";
import { brl, moverPeriodo, periodoDe, rotuloPeriodo, semAcento, type Atalho, type Periodo } from "./fmt";

export { Botao, Campo, Entrada, Modal, Aviso, Vazio, Etiqueta } from "@/rel/ui";

/** Cor da área: verde-petróleo (mesma do item no Trocar de setor). */
export const STFV_CSS = `${REL_CSS}
:root { --rel: #0F766E; --rel-hover: #115E59; --rel-ink: #0F766E; --rel-soft: #E6F4F2; }
html.dark { --rel-ink: #5EEAD4; --rel-soft: rgba(45, 212, 191, .14); }
/* 13/12 (v2): visual limpo — estrutura em cinza neutro, cor só onde tem significado (negativo em vermelho). */
/* 18/12: abas do Extrato de movimentações (Todas as contas | Por banco). */
.mvb-abas { display: flex; gap: 4px; border-bottom: 1px solid var(--line, #E5E7EB); margin: 8px 0 12px; }
.mvb-abas button { padding: 9px 14px; font-size: 13.5px; font-weight: 600; color: var(--ink3); border-bottom: 2px solid transparent; margin-bottom: -1px; display: inline-flex; gap: 6px; align-items: center; }
.mvb-abas button[data-on] { color: var(--rel-ink); border-bottom-color: var(--rel); }
.mvb-abas i { font-style: normal; font-size: 11px; background: var(--warn-bg); color: var(--warn-ink); border-radius: 999px; padding: 1px 7px; }
.stfv-tab { width: 100%; border-collapse: collapse; font-size: 13.5px; --zebra: #F8F9FA; --hover: #F1F3F5; --tot: #F1F3F5; --grade: #E9ECEF; --grade-forte: #D5D9DE; }
html.dark .stfv-tab { --zebra: rgba(255,255,255,.025); --hover: rgba(255,255,255,.05); --tot: rgba(255,255,255,.05); --grade: rgba(255,255,255,.07); --grade-forte: rgba(255,255,255,.16); }
.stfv-tab th { text-align: left; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--ink3); padding: 10px 12px; background: transparent; border-bottom: 1px solid var(--grade-forte); white-space: nowrap; user-select: none; }
.stfv-tab td { padding: 11px 12px; border-bottom: 1px solid var(--grade); color: var(--ink); vertical-align: top; background: var(--card); }
.stfv-tab tbody tr:nth-child(even) td { background: var(--zebra); }
.stfv-tab tr:last-child td { border-bottom: none; }
.stfv-tab tbody tr:hover td { background: var(--hover); }
.stfv-tab .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.stfv-tab tr.atrasado td:first-child { box-shadow: inset 2px 0 0 var(--err-ink); }
.stfv-tab th.ord { cursor: pointer; }
/* Grade (fluxo de caixa, DRE): linhas de coluna e de linha, como planilha */
.stfv-grade th, .stfv-grade td { border-right: 1px solid var(--grade); }
.stfv-grade th:last-child, .stfv-grade td:last-child { border-right: none; }
.stfv-grade thead th { text-align: right; }
.stfv-grade thead th:first-child { text-align: left; }
.stfv-grade tbody tr:nth-child(even) td { background: var(--card); }
.stfv-grade tbody tr.tot td { background: var(--tot); font-weight: 650; border-top: 1px solid var(--grade-forte); }
.stfv-grade tbody tr.grp td { font-weight: 550; }
.stfv-grade tbody tr.det td { font-size: 12.5px; color: var(--ink2); }
.stfv-grade tbody tr.det td.num { color: var(--ink2); }
.stfv-grade tbody tr.fim td { background: var(--tot); font-weight: 700; border-top: 2px solid var(--rel); }
.stfv-grade tbody tr:hover td { background: var(--hover); }
.stfv-grade td:first-child, .stfv-grade th:first-child { position: sticky; left: 0; z-index: 1; background-color: var(--card); }
/* valor que abre os lançamentos (fluxo de caixa) */
.stfv-valor { font: inherit; color: inherit; text-align: right; font-variant-numeric: tabular-nums; cursor: pointer; border-radius: 4px; padding: 0 2px; margin: 0 -2px; }
.stfv-valor:hover, .stfv-valor:focus-visible { text-decoration: underline; text-underline-offset: 3px; }
/* etiquetas (categoria, cliente) viram texto discreto, separado por ponto */
.stfv-tag { display: inline; font-size: 12px; padding: 0; border: 0; background: none; color: var(--ink3); max-width: none; white-space: nowrap; }
.stfv-tag + .stfv-tag::before { content: "·"; margin: 0 6px; color: var(--ink3); }
/* situação: ponto colorido + texto, sem "pílula" */
.stfv-sit { display: inline-flex; align-items: center; gap: 6px; background: none !important; font-size: 12.5px; font-weight: 500; white-space: nowrap; }
.stfv-sit[data-p]::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--dot, currentColor); flex: none; }
.stfv-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 14px; }
.stfv-card { text-align: left; background: var(--card); border: 1px solid var(--grade-forte, #E5E7EB); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
.stfv-card[data-on="1"] { outline: 1.5px solid var(--ink); outline-offset: -1px; }
.stfv-card span:first-child { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--ink3); }
.stfv-card b { font-size: 19px; font-weight: 650; font-variant-numeric: tabular-nums; letter-spacing: -.01em; }
.stfv-barra { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
.stfv-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.stfv-sec { font-size: 13px; font-weight: 700; color: var(--ink); margin: 16px 0 8px; }
.stfv-pop { position: absolute; z-index: 40; background: var(--card); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.08); padding: 6px; min-width: 220px; max-height: 320px; overflow: auto; }
.stfv-pop button { display: block; width: 100%; text-align: left; padding: 7px 10px; border-radius: 7px; font-size: 13px; color: var(--ink); }
.stfv-pop button:hover, .stfv-pop button[data-on="1"] { background: var(--card2); }
.stfv-rod { display: flex; flex-wrap: wrap; gap: 18px; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--ink2); }
.stfv-rod b { color: var(--ink); font-variant-numeric: tabular-nums; }
.stfv-chk { width: 16px; height: 16px; accent-color: var(--rel); cursor: pointer; }
/* 13/12: no Financeiro o fundo fica limpo (sem flocos/neve do Clima de Natal) para ler os números */
html.natal .qs-main { background-image: none !important; }
.qs-neve { display: none !important; }
.stfv-tag { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; padding: 1px 7px; border-radius: 999px; background: var(--card2); color: var(--ink2); border: 1px solid var(--line); max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.stfv-sit { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; white-space: nowrap; }
.stfv-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 10px; margin-bottom: 14px; }
.stfv-card { text-align: left; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 4px; }
.stfv-card[data-on="1"] { outline: 2px solid var(--rel); outline-offset: -1px; }
.stfv-card span:first-child { font-size: 12px; color: var(--ink3); }
.stfv-card b { font-size: 18px; font-variant-numeric: tabular-nums; }
.stfv-barra { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
.stfv-grid { display: grid; gap: 12px; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); }
.stfv-sec { font-size: 13px; font-weight: 700; color: var(--ink); margin: 16px 0 8px; }
.stfv-pop { position: absolute; z-index: 40; background: var(--card); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.12); padding: 6px; min-width: 220px; max-height: 320px; overflow: auto; }
.stfv-pop button { display: block; width: 100%; text-align: left; padding: 7px 10px; border-radius: 7px; font-size: 13px; color: var(--ink); }
.stfv-pop button:hover, .stfv-pop button[data-on="1"] { background: var(--rel-soft); }
.stfv-rod { display: flex; flex-wrap: wrap; gap: 18px; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--ink2); }
.stfv-rod b { color: var(--ink); font-variant-numeric: tabular-nums; }
.stfv-chk { width: 16px; height: 16px; accent-color: var(--rel); cursor: pointer; }
`;

// ── Cadastros em memória (contas, categorias, centros, pessoas) ──────────────
interface CtxCad extends Cadastros { recarregar: () => Promise<void> }
const Ctx = createContext<CtxCad | null>(null);
export function CadastrosProvider({ children }: { children: ReactNode }) {
  const [cad, setCad] = useState<Cadastros | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const recarregar = useCallback(async () => {
    try { setCad(await carregarCadastros()); setErro(null); } catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
  }, []);
  useEffect(() => { void recarregar(); }, [recarregar]);
  if (erro) return <div style={{ padding: 24, color: "var(--err-ink)" }}>Não carregou os cadastros: {erro}</div>;
  if (!cad) return <div style={{ padding: 24, color: "var(--ink3)" }}>Carregando…</div>;
  return <Ctx.Provider value={{ ...cad, recarregar }}>{children}</Ctx.Provider>;
}
export function useCad(): CtxCad {
  const c = useContext(Ctx);
  if (!c) throw new Error("CadastrosProvider ausente");
  return c;
}
/** Índices por id para montar a lista rápido. */
export function useIndices() {
  const c = useCad();
  return useMemo(() => ({
    conta: Object.fromEntries(c.contas.map((x) => [x.id, x])),
    cat: Object.fromEntries(c.categorias.map((x) => [x.id, x])),
    centro: Object.fromEntries(c.centros.map((x) => [x.id, x])),
    pessoa: Object.fromEntries(c.pessoas.map((x) => [x.id, x])),
  }), [c]);
}

// ── Selects ──────────────────────────────────────────────────────────────────
export function Sel(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`rel-input ${props.className ?? ""}`} />;
}

// ── Lista pesquisável com "+ Criar" (14/12, Milena) ─────────────────────────
// Digita pra filtrar (sem acento); Enter escolhe a 1ª; "+ Criar “X”" quando não acha.
interface OpcaoBusca { id: string; rotulo: string; grupo?: string; sub?: string }
function ComboBusca({ opcoes, value, onChange, disabled, placeholder, rotuloCriar, onCriar }: {
  opcoes: OpcaoBusca[]; value: string | null; onChange: (id: string | null) => void; disabled?: boolean; placeholder: string;
  rotuloCriar?: string; onCriar?: (texto: string) => Promise<string | null>;
}) {
  const atual = opcoes.find((o) => o.id === value);
  const [txt, setTxt] = useState(atual?.rotulo ?? "");
  const [aberto, setAberto] = useState(false);
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => { setTxt(atual?.rotulo ?? ""); }, [atual?.rotulo]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) { setAberto(false); setTxt(atual?.rotulo ?? ""); } };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto, atual?.rotulo]);
  const q = semAcento(txt.trim());
  const filtrando = aberto && txt !== (atual?.rotulo ?? "");
  const lista = opcoes.filter((o) => !filtrando || !q || semAcento(`${o.rotulo} ${o.grupo ?? ""} ${o.sub ?? ""}`).includes(q)).slice(0, 80);
  const igual = opcoes.some((o) => semAcento(o.rotulo) === q);
  let grupoAnt: string | undefined;
  async function criar() {
    if (!onCriar || !txt.trim()) return;
    setCriando(true); setErro(null);
    try { const id = await onCriar(txt.trim()); if (id) { onChange(id); setAberto(false); } }
    catch (e) { setErro(e instanceof Error ? e.message : String(e)); }
    finally { setCriando(false); }
  }
  return (
    <div ref={raiz} style={{ position: "relative" }}>
      <input className="rel-input" value={txt} placeholder={placeholder} disabled={disabled}
        onFocus={(e) => { setAberto(true); e.currentTarget.select(); }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (lista[0] && filtrando) { onChange(lista[0].id); setTxt(lista[0].rotulo); setAberto(false); } } if (e.key === "Escape") { setAberto(false); setTxt(atual?.rotulo ?? ""); } }}
        onChange={(e) => { setTxt(e.target.value); setAberto(true); if (!e.target.value) onChange(null); }} />
      {aberto && !disabled && (
        <div className="stfv-pop" style={{ left: 0, right: 0, top: "calc(100% + 4px)", maxHeight: 300, overflowY: "auto" }}>
          {lista.map((o) => {
            const cab = o.grupo && o.grupo !== grupoAnt ? o.grupo : null;
            grupoAnt = o.grupo;
            return (
              <div key={o.id}>
                {cab && <div style={{ padding: "6px 10px 2px", fontSize: 11, fontWeight: 700, color: "var(--ink3)", textTransform: "uppercase" }}>{cab}</div>}
                <button type="button" data-on={o.id === value ? "1" : undefined} onClick={() => { onChange(o.id); setTxt(o.rotulo); setAberto(false); }}>
                  {o.rotulo}{o.sub ? <span style={{ color: "var(--ink3)", fontSize: 11 }}> · {o.sub}</span> : null}
                </button>
              </div>
            );
          })}
          {!lista.length && <div style={{ padding: "7px 10px", fontSize: 12.5, color: "var(--ink3)" }}>Nada encontrado.</div>}
          {onCriar && txt.trim() && filtrando && !igual && (
            <button type="button" disabled={criando} style={{ color: "var(--rel-ink)", fontWeight: 600 }} onClick={() => void criar()}>
              {criando ? "Criando…" : `+ Criar ${rotuloCriar ?? ""} “${txt.trim()}”`}
            </button>
          )}
          {erro && <div style={{ padding: "6px 10px", fontSize: 12, color: "var(--err-ink)" }}>{erro}</div>}
        </div>
      )}
    </div>
  );
}

/** Categoria agrupada como no Conta Azul ("3.01 Receitas de Vendas…" › categorias). Busca digitando e "+ Criar". */
export function CategoriaSelect({ tipo, value, onChange, disabled, incluirInativas, semCriar }: {
  tipo: "receita" | "despesa"; value: string | null; onChange: (id: string | null) => void; disabled?: boolean; incluirInativas?: boolean; semCriar?: boolean;
}) {
  const { categorias, recarregar } = useCad();
  const grupos = categorias.filter((c) => c.tipo === tipo && c.eh_grupo);
  const filhas = (g: string | null) => categorias.filter((c) => c.tipo === tipo && !c.eh_grupo && c.grupo_id === g && (incluirInativas || c.ativa || c.id === value));
  const opcoes: OpcaoBusca[] = [
    ...grupos.flatMap((g) => filhas(g.id).map((c) => ({ id: c.id, rotulo: c.nome, grupo: `${g.codigo ?? ""} ${g.nome}`.trim() }))),
    ...filhas(null).map((c) => ({ id: c.id, rotulo: c.nome, grupo: "Outras" })),
  ];
  async function criar(nome: string) {
    // grupo: o da categoria escolhida antes (se houver), senão "Outras"; a linha do DRE vem do grupo.
    const base = categorias.find((c) => c.id === value);
    const grupo = base?.grupo_id ? categorias.find((c) => c.id === base.grupo_id) : null;
    if (!window.confirm(`Criar a categoria de ${tipo} “${nome}”${grupo ? ` no grupo “${grupo.nome}”` : ""}? Dá pra ajustar o grupo depois em Cadastros › Categorias.`)) return null;
    const { data, error } = await fin.from("stfv_categorias").insert({ tipo, nome, grupo_id: grupo?.id ?? null, dre_linha: grupo?.dre_linha ?? null, ordem: 50000 }).select("id").single();
    if (error) throw new Error(error.message);
    await recarregar();
    return (data as { id: string }).id;
  }
  return <ComboBusca opcoes={opcoes} value={value} onChange={onChange} disabled={disabled} placeholder="Digite ou escolha a categoria" rotuloCriar="categoria" onCriar={semCriar ? undefined : criar} />;
}
export function CentroSelect({ value, onChange, disabled, semCriar }: { value: string | null; onChange: (id: string | null) => void; disabled?: boolean; semCriar?: boolean }) {
  const { centros, recarregar } = useCad();
  const opcoes: OpcaoBusca[] = centros.filter((c) => c.ativo || c.id === value).map((c) => ({ id: c.id, rotulo: c.nome, sub: c.codigo ?? undefined }));
  async function criar(nome: string) {
    if (!window.confirm(`Criar o centro de custo “${nome}”?`)) return null;
    const { data, error } = await fin.from("stfv_centros_custo").insert({ nome }).select("id").single();
    if (error) throw new Error(error.message);
    await recarregar();
    return (data as { id: string }).id;
  }
  return <ComboBusca opcoes={opcoes} value={value} onChange={onChange} disabled={disabled} placeholder="Digite ou escolha o centro de custo" rotuloCriar="centro de custo" onCriar={semCriar ? undefined : criar} />;
}
export function ContaSelect({ value, onChange, vazio = "Selecione", disabled }: { value: string | null; onChange: (id: string | null) => void; vazio?: string; disabled?: boolean }) {
  const { contas } = useCad();
  return (
    <Sel value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} disabled={disabled}>
      <option value="">{vazio}</option>
      {contas.filter((c) => c.ativa || c.id === value).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
    </Sel>
  );
}
export const nomeCategoria = (c: Categoria | undefined) => c?.nome ?? "";

/** Fornecedor/Cliente com busca (lista pesquisável). */
export function PessoaPicker({ papel, value, onChange, onNova }: {
  papel: "cliente" | "fornecedor"; value: string | null; onChange: (id: string | null) => void; onNova?: (nome: string) => void;
}) {
  const { pessoas } = useCad();
  const atual = pessoas.find((p) => p.id === value);
  const [txt, setTxt] = useState(atual?.nome ?? "");
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => { setTxt(atual?.nome ?? ""); }, [atual?.nome]);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);
  const q = semAcento(txt.trim());
  const lista = pessoas.filter((p) => p.ativo && (p[papel] || p.id === value) && (!q || semAcento(`${p.nome} ${p.nome_fantasia ?? ""} ${p.documento ?? ""}`).includes(q))).slice(0, 50);
  return (
    <div ref={raiz} style={{ position: "relative" }}>
      <input className="rel-input" value={txt} placeholder={papel === "cliente" ? "Pesquisar cliente" : "Pesquisar fornecedor"}
        onFocus={() => setAberto(true)} onChange={(e) => { setTxt(e.target.value); setAberto(true); if (!e.target.value) onChange(null); }} />
      {aberto && (
        <div className="stfv-pop" style={{ left: 0, right: 0, top: "calc(100% + 4px)" }}>
          {lista.map((p) => (
            <button key={p.id} type="button" data-on={p.id === value ? "1" : undefined} onClick={() => { onChange(p.id); setTxt(p.nome); setAberto(false); }}>
              {p.nome}{p.documento ? <span style={{ color: "var(--ink3)", fontSize: 11 }}> · {p.documento}</span> : null}
            </button>
          ))}
          {!lista.length && <div style={{ padding: "7px 10px", fontSize: 12.5, color: "var(--ink3)" }}>Nenhum cadastro encontrado.</div>}
          {onNova && txt.trim() && (
            <button type="button" style={{ color: "var(--rel-ink)", fontWeight: 600 }} onClick={() => { setAberto(false); onNova(txt.trim()); }}>
              + Cadastrar “{txt.trim()}”
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Período (mês com setas + atalhos) ────────────────────────────────────────
const ATALHOS: { id: Atalho; rotulo: string }[] = [
  { id: "hoje", rotulo: "Hoje" }, { id: "semana", rotulo: "Esta semana" }, { id: "mes", rotulo: "Este mês" }, { id: "ano", rotulo: "Este ano" },
  { id: "30d", rotulo: "Últimos 30 dias" }, { id: "12m", rotulo: "Últimos 12 meses" }, { id: "tudo", rotulo: "Todo o período" },
];
export function PeriodoFiltro({ rotulo, valor, onChange }: { rotulo: string; valor: Periodo; onChange: (p: Periodo) => void }) {
  const [aberto, setAberto] = useState(false);
  const [de, setDe] = useState(valor.de);
  const [ate, setAte] = useState(valor.ate);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);
  const setas = ["mes", "ano", "hoje", "semana"].includes(valor.atalho);
  const seta = (d: 1 | -1) => (
    <button type="button" className="qs-btn qs-btn--ghost qs-btn--sm" aria-label={d < 0 ? "Período anterior" : "Próximo período"} disabled={!setas} onClick={() => onChange(moverPeriodo(valor, d))}>
      {d < 0 ? "‹" : "›"}
    </button>
  );
  return (
    <div ref={raiz} style={{ position: "relative", display: "inline-flex", alignItems: "center", gap: 4, border: "1px solid var(--line)", borderRadius: 10, padding: "2px 4px", background: "var(--card)" }}>
      <span style={{ fontSize: 11.5, color: "var(--ink3)", padding: "0 6px" }}>{rotulo}</span>
      {seta(-1)}
      <button type="button" onClick={() => setAberto((a) => !a)} style={{ fontSize: 13, fontWeight: 600, padding: "4px 8px", minWidth: 150, color: "var(--ink)" }}>{rotuloPeriodo(valor)}</button>
      {seta(1)}
      {aberto && (
        <div className="stfv-pop" style={{ left: 0, top: "calc(100% + 4px)" }}>
          {ATALHOS.map((a) => (
            <button key={a.id} type="button" data-on={valor.atalho === a.id ? "1" : undefined} onClick={() => { onChange(periodoDe(a.id)); setAberto(false); }}>{a.rotulo}</button>
          ))}
          <div style={{ borderTop: "1px solid var(--line)", margin: "6px 0", padding: "8px 6px 2px", display: "grid", gap: 6 }}>
            <span style={{ fontSize: 11.5, color: "var(--ink3)" }}>Período personalizado</span>
            <input type="date" className="rel-input" value={de} onChange={(e) => setDe(e.target.value)} />
            <input type="date" className="rel-input" value={ate} onChange={(e) => setAte(e.target.value)} />
            <button type="button" style={{ background: "var(--rel)", color: "#fff", textAlign: "center", fontWeight: 600 }}
              onClick={() => { if (de && ate) { onChange({ atalho: "personalizado", de, ate }); setAberto(false); } }}>Aplicar</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── Multisseleção (Conta, Categoria, Situação…) ──────────────────────────────
export function Multi({ rotulo, opcoes, valor, onChange }: { rotulo: string; opcoes: { id: string; rotulo: string }[]; valor: string[]; onChange: (v: string[]) => void }) {
  const [aberto, setAberto] = useState(false);
  const [q, setQ] = useState("");
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);
  const lista = opcoes.filter((o) => !q || semAcento(o.rotulo).includes(semAcento(q)));
  const resumo = !valor.length ? "Todos" : valor.length === 1 ? (opcoes.find((o) => o.id === valor[0])?.rotulo ?? "1") : `${valor.length} selecionados`;
  return (
    <div ref={raiz} style={{ position: "relative" }}>
      <button type="button" className="qs-btn qs-btn--sm" onClick={() => setAberto((a) => !a)} style={valor.length ? { borderColor: "var(--rel)", color: "var(--rel-ink)" } : undefined}>
        {rotulo}: {resumo} ▾
      </button>
      {aberto && (
        <div className="stfv-pop" style={{ left: 0, top: "calc(100% + 4px)", minWidth: 260 }}>
          {opcoes.length > 8 && <input className="rel-input" placeholder="Pesquisar" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 6 }} />}
          <button type="button" onClick={() => onChange([])}>{valor.length ? "Limpar seleção" : "Todos"}</button>
          {lista.map((o) => {
            const on = valor.includes(o.id);
            return (
              <button key={o.id} type="button" data-on={on ? "1" : undefined} onClick={() => onChange(on ? valor.filter((v) => v !== o.id) : [...valor, o.id])}>
                <input type="checkbox" readOnly checked={on} className="stfv-chk" style={{ marginRight: 8, verticalAlign: "middle" }} />{o.rotulo}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Situação ─────────────────────────────────────────────────────────────────
export function rotuloSituacao(s: Situacao, tipo: TipoLanc): string {
  if (s === "pago") return tipo === "pagar" ? "Pago" : "Recebido";
  if (s === "parcial") return tipo === "pagar" ? "Pago Parcial" : "Recebido Parcial";
  if (s === "atrasado") return "Atrasado";
  if (s === "desconsiderado") return "Desconsiderado";
  return "Em Aberto";
}
export function SituacaoChip({ s, tipo }: { s: Situacao; tipo: TipoLanc }) {
  // 13/12: ponto colorido + texto (sem pílula). Texto em cinza; vermelho só no atrasado.
  const ponto = s === "pago" ? "#16A34A" : s === "atrasado" ? "var(--err-ink)" : s === "desconsiderado" ? "var(--ink3)" : s === "parcial" ? "#2563EB" : "#D97706";
  const fg = s === "atrasado" ? "var(--err-ink)" : s === "desconsiderado" ? "var(--ink3)" : "var(--ink2)";
  return <span className="stfv-sit" data-p style={{ color: fg, ["--dot" as string]: ponto }}>{rotuloSituacao(s, tipo)}</span>;
}

// ── Cartão de total clicável ─────────────────────────────────────────────────
export function CartaoTotal({ rotulo, valor, cor, ativo, onClick }: { rotulo: string; valor: number; cor: "verm" | "azul" | "verde"; ativo?: boolean; onClick?: () => void }) {
  const c = cor === "verm" || valor < 0 ? "var(--err-ink)" : "var(--ink)"; // 13/12: positivo em cor normal, negativo em vermelho
  return (
    <button type="button" className="stfv-card" data-on={ativo ? "1" : undefined} onClick={onClick} disabled={!onClick} style={{ cursor: onClick ? "pointer" : "default" }}>
      <span>{rotulo}</span>
      <b style={{ color: c }}>{brl(valor)}</b>
    </button>
  );
}

/** Menu "Ações" de uma linha. */
export function MenuAcoes({ itens, rotulo = "Ações" }: { itens: { rotulo: string; onClick: () => void; perigo?: boolean }[]; rotulo?: string }) {
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!raiz.current?.contains(e.target as Node)) setAberto(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);
  return (
    <div ref={raiz} style={{ position: "relative", display: "inline-block" }} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="qs-btn qs-btn--sm" onClick={() => setAberto((a) => !a)}>{rotulo} ▾</button>
      {aberto && (
        <div className="stfv-pop" style={{ right: 0, top: "calc(100% + 4px)" }}>
          {itens.map((i) => (
            <button key={i.rotulo} type="button" style={i.perigo ? { color: "var(--err-ink)" } : undefined} onClick={() => { setAberto(false); i.onClick(); }}>{i.rotulo}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Mensagem curta no canto (salvou, excluiu…). */
export function useAviso(): [ReactNode, (msg: string, erro?: boolean) => void] {
  const [m, setM] = useState<{ t: string; e: boolean } | null>(null);
  useEffect(() => { if (!m) return; const t = setTimeout(() => setM(null), m.e ? 7000 : 3000); return () => clearTimeout(t); }, [m]);
  const el = m ? (
    <div role="status" style={{ position: "fixed", bottom: 20, right: 20, zIndex: 80, padding: "10px 14px", borderRadius: 10, fontSize: 13.5, fontWeight: 600, maxWidth: 420,
      background: m.e ? "var(--err-bg)" : "var(--card)", color: m.e ? "var(--err-ink)" : "var(--ink)", border: `1px solid ${m.e ? "var(--err-line)" : "var(--line)"}`, boxShadow: "0 8px 24px rgba(0,0,0,.12)" }}>
      {m.t}
    </div>
  ) : null;
  return [el, useCallback((t: string, e = false) => setM({ t, e }), [])];
}
export const msgErro = (e: unknown) => (e instanceof Error ? e.message : String(e));
