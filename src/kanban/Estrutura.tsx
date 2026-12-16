// src/kanban/Estrutura.tsx
// -----------------------------------------------------------------------------
// Mexer nas COLUNAS e criar FUNIS pelo QS (Bruno, 07/12/2026 — migration 0503):
// "o Operacional poder criar expedições e novos pipelines de expedição".
//   - MenuColuna: o "⋯" no cabeçalho de cada coluna aberta (renomear, cor,
//     mover ← →, apagar — apagar só com a coluna vazia);
//   - NovaColuna: a coluna "fantasma" no fim do quadro ("+ Nova coluna");
//   - NovoFunil: o modal "+ Novo funil de expedições" do seletor de funil.
// Só aparecem pra quem pode (kb_pode_estruturar / kb_pode_criar_funil). Tudo
// vai pela API (/api/kanban), que grava no Bitrix primeiro.
// -----------------------------------------------------------------------------
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Btn } from "@/components/ui";
import { colunasDoTexto } from "./logica";
import type { KbEtapa } from "./tipos";

/** Cores do Bitrix pras colunas (as mesmas que o Bitrix oferece). */
export const CORES_COLUNA = ["#39a8ef", "#2fc6f6", "#55d0e0", "#47e4c2", "#a5de00", "#1eae43", "#ffa900", "#e89b06", "#ff8b8b", "#c5a3ff", "#e2e3e5"];

const erroTxt = (e: unknown) => (e instanceof Error ? e.message : "Não deu certo. Tente de novo.");

function Cores({ valor, onEscolher }: { valor: string; onEscolher: (c: string) => void }) {
  return (
    <div className="kb-cores" role="radiogroup" aria-label="Cor da coluna">
      {CORES_COLUNA.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={valor.toLowerCase() === c} aria-label={c}
          className="kb-cor" style={{ background: c }} onClick={() => onEscolher(c)} />
      ))}
      <input type="color" value={valor} onChange={(e) => onEscolher(e.target.value)} aria-label="Outra cor" className="kb-cor kb-cor--livre" />
    </div>
  );
}

// ── "⋯" no cabeçalho da coluna ──────────────────────────────────────────────
export function MenuColuna({ etapa, primeira, ultima, motivoNaoApaga, onEditar, onApagar, simples }: {
  etapa: KbEtapa;
  primeira: boolean;
  ultima: boolean;
  /** null = pode apagar; texto = por que não dá. */
  motivoNaoApaga: string | null;
  onEditar: (m: { nome?: string; cor?: string; ordem?: "esquerda" | "direita" }) => Promise<void>;
  onApagar: () => Promise<void>;
  /** 14/12: quadros de etapas fixas (Pipeline do closer / do Rel): só renomear e cor, salva no QS. */
  simples?: boolean;
}) {
  const [aberto, setAberto] = useState<null | "menu" | "nome" | "cor" | "apagar">(null);
  const [nome, setNome] = useState(etapa.nome);
  const [cor, setCor] = useState(etapa.cor ?? "#39a8ef");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const aberta = etapa.semantica === "aberta";

  // fecha ao clicar fora
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (caixa.current && !caixa.current.contains(e.target as Node)) setAberto(null); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberto]);

  async function fazer(acao: () => Promise<void>) {
    setOcupado(true); setErro(null);
    try { await acao(); setAberto(null); }
    catch (e) { setErro(erroTxt(e)); }
    finally { setOcupado(false); }
  }

  return (
    <div className="kb-colmenu" ref={caixa}>
      <button type="button" className="kb-colmenu__bt" aria-label={`Opções da coluna ${etapa.nome}`} aria-expanded={!!aberto}
        onClick={() => { setAberto(aberto ? null : "menu"); setErro(null); setNome(etapa.nome); setCor(etapa.cor ?? "#39a8ef"); }}>⋯</button>
      {aberto && (
        <div className="kb-colmenu__pop" role="menu" onKeyDown={(e) => { if (e.key === "Escape") setAberto(null); }}>
          {aberto === "menu" && (
            <>
              <button type="button" role="menuitem" onClick={() => setAberto("nome")}>Renomear</button>
              <button type="button" role="menuitem" onClick={() => setAberto("cor")}>Cor</button>
              {aberta && !simples && (
                <>
                  <button type="button" role="menuitem" disabled={primeira || ocupado} onClick={() => void fazer(() => onEditar({ ordem: "esquerda" }))}>← Mover pra esquerda</button>
                  <button type="button" role="menuitem" disabled={ultima || ocupado} onClick={() => void fazer(() => onEditar({ ordem: "direita" }))}>Mover pra direita →</button>
                  <button type="button" role="menuitem" className="kb-colmenu__perigo" disabled={!!motivoNaoApaga || ocupado} onClick={() => setAberto("apagar")}>Apagar coluna</button>
                  {motivoNaoApaga && <p className="kb-colmenu__dica">{motivoNaoApaga}</p>}
                </>
              )}
              {simples && <p className="kb-colmenu__dica">Muda só o nome e a cor que aparecem no quadro (vale pra todos). A etapa continua a mesma.</p>}
              {!aberta && !simples && <p className="kb-colmenu__dica">Colunas de ganho/perdido ficam sempre no fim: dá pra renomear e mudar a cor, mas não mover nem apagar.</p>}
            </>
          )}
          {aberto === "nome" && (
            <form className="kb-form" onSubmit={(e: FormEvent) => { e.preventDefault(); if (nome.trim()) void fazer(() => onEditar({ nome: nome.trim() })); }}>
              <label>Nome da coluna<input className="kb-in" autoFocus maxLength={60} value={nome} onChange={(e) => setNome(e.target.value)} /></label>
              <div className="kb-form__acoes">
                <Btn size="sm" variant="ghost" onClick={() => setAberto("menu")} disabled={ocupado}>Voltar</Btn>
                <Btn size="sm" variant="primary" type="submit" disabled={ocupado || !nome.trim() || nome.trim() === etapa.nome}>{ocupado ? (simples ? "Salvando…" : "Salvando no Bitrix…") : "Salvar"}</Btn>
              </div>
            </form>
          )}
          {aberto === "cor" && (
            <div className="kb-form">
              <Cores valor={cor} onEscolher={setCor} />
              <div className="kb-form__acoes">
                <Btn size="sm" variant="ghost" onClick={() => setAberto("menu")} disabled={ocupado}>Voltar</Btn>
                <Btn size="sm" variant="primary" disabled={ocupado || cor.toLowerCase() === (etapa.cor ?? "").toLowerCase()} onClick={() => void fazer(() => onEditar({ cor }))}>{ocupado ? "Salvando…" : "Salvar cor"}</Btn>
              </div>
            </div>
          )}
          {aberto === "apagar" && (
            <div className="kb-form">
              <p style={{ margin: 0, fontSize: 13 }}>Apagar a coluna “{etapa.nome}”? Ela some aqui e no Bitrix.</p>
              <div className="kb-form__acoes">
                <Btn size="sm" variant="ghost" onClick={() => setAberto("menu")} disabled={ocupado}>Cancelar</Btn>
                <Btn size="sm" variant="primary" style={{ background: "var(--danger)", borderColor: "var(--danger)", color: "#fff" }} disabled={ocupado} onClick={() => void fazer(onApagar)}>{ocupado ? "Apagando…" : "Apagar"}</Btn>
              </div>
            </div>
          )}
          {erro && <p className="kb-erro-txt" style={{ margin: "6px 0 0" }}>{erro}</p>}
        </div>
      )}
    </div>
  );
}

// ── Coluna fantasma "+ Nova coluna" ─────────────────────────────────────────
export function NovaColuna({ abertas, onCriar }: {
  abertas: KbEtapa[];
  onCriar: (nome: string, cor: string, depoisDe: string | null) => Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState("");
  const [cor, setCor] = useState(CORES_COLUNA[0]);
  const [depois, setDepois] = useState<string>(abertas.at(-1)?.id ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) { setErro("Dê um nome à coluna."); return; }
    setOcupado(true); setErro(null);
    try { await onCriar(nome.trim(), cor, depois || null); setNome(""); setAberto(false); }
    catch (er) { setErro(erroTxt(er)); }
    finally { setOcupado(false); }
  }

  if (!aberto) {
    return (
      <button type="button" className="kb-col kb-col--fantasma" onClick={() => { setAberto(true); setDepois(abertas.at(-1)?.id ?? ""); }}>
        + Nova coluna
      </button>
    );
  }
  return (
    <section className="kb-col kb-col--fantasma kb-col--fantasma-aberta" aria-label="Nova coluna">
      <form className="kb-form" onSubmit={enviar} onKeyDown={(e) => { if (e.key === "Escape") setAberto(false); }}>
        <label>Nome<input className="kb-in" autoFocus maxLength={60} placeholder="Ex.: Islândia / Fev" value={nome} onChange={(e) => setNome(e.target.value)} /></label>
        <label>Cor<Cores valor={cor} onEscolher={setCor} /></label>
        <label>Depois de
          <select className="kb-sel" value={depois} onChange={(e) => setDepois(e.target.value)}>
            <option value="">(no começo)</option>
            {abertas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
        <span style={{ fontSize: 11, color: "var(--muted)" }}>A coluna é criada no Bitrix também. Ganho/perdido continuam no fim.</span>
        {erro && <span className="kb-erro-txt">{erro}</span>}
        <div className="kb-form__acoes">
          <Btn size="sm" variant="ghost" onClick={() => setAberto(false)} disabled={ocupado}>Cancelar</Btn>
          <Btn size="sm" variant="primary" type="submit" disabled={ocupado}>{ocupado ? "Criando no Bitrix…" : "Criar coluna"}</Btn>
        </div>
      </form>
    </section>
  );
}

// ── Modal "+ Novo funil de expedições" ──────────────────────────────────────
export function NovoFunil({ nomeSugerido, onCriar, onCancelar }: {
  nomeSugerido: string;
  onCriar: (nome: string, colunas: string[]) => Promise<void>;
  onCancelar: () => void;
}) {
  const [nome, setNome] = useState(nomeSugerido);
  const [colunasTxt, setColunasTxt] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const colunas = colunasDoTexto(colunasTxt);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!nome.trim()) { setErro("Dê um nome ao funil."); return; }
    setOcupado(true); setErro(null);
    try { await onCriar(nome.trim(), colunas); }
    catch (er) { setErro(erroTxt(er)); setOcupado(false); }
  }

  return (
    <div className="kb-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget && !ocupado) onCancelar(); }}>
      <div className="kb-modal" role="dialog" aria-modal="true" aria-label="Novo funil de expedições" style={{ width: "min(520px, 94vw)" }}>
        <h2>Novo funil de expedições</h2>
        <form className="kb-form" onSubmit={enviar} onKeyDown={(e) => { if (e.key === "Escape" && !ocupado) onCancelar(); }}>
          <label>Nome do funil<input className="kb-in" autoFocus maxLength={100} value={nome} onChange={(e) => setNome(e.target.value)} /></label>
          <label>Colunas (uma por linha, na ordem)
            <textarea className="kb-ta" rows={8} value={colunasTxt} onChange={(e) => setColunasTxt(e.target.value)}
              placeholder={"Islândia / Fev\nJapão e China / Abr\nPeru / Ago"} />
          </label>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>
            {colunas.length ? `${colunas.length} coluna(s)` : "Sem colunas: o funil nasce com uma coluna “Expedições”"} + “Negócio ganho” e “Negócio perdido” no fim.
            O funil é criado no Bitrix também e enxergado pelos mesmos setores dos outros funis de expedição.
          </span>
          {erro && <span className="kb-erro-txt">{erro}</span>}
          <div className="kb-form__acoes">
            <Btn variant="ghost" onClick={onCancelar} disabled={ocupado}>Cancelar</Btn>
            <Btn variant="primary" type="submit" disabled={ocupado}>{ocupado ? "Criando no Bitrix… (pode levar uns segundos)" : "Criar funil"}</Btn>
          </div>
        </form>
      </div>
    </div>
  );
}
