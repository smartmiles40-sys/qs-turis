// src/reporteTi/ReportesApp.tsx
// -----------------------------------------------------------------------------
// REPORTES AO TI (#ti) — a lista de tarefas que nasce do botão direito.
//   TI (qs_reportes_ti_equipe):  todos os reportes; muda a situação (Em correção, Corrigido,
//                Não é erro) com uma resposta que vai pro sino de quem reportou.
//   Os outros:   os próprios reportes e a situação de cada um.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { SITUACAO, linkDoPrint, listarReportes, mudarSituacao, souDoTi, type Reporte, type SituacaoReporte } from "./api";
import { voltarDosReportesTi } from "./entrada";
import "./reporteTi.css";

type Filtro = "pendentes" | SituacaoReporte | "todos";

const lerId = () => {
  const p = window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  return p[0] === "ti" && p[1] ? decodeURIComponent(p[1]) : null;
};

const quando = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export default function ReportesApp() {
  const [ehTi, setEhTi] = useState(false);
  useEffect(() => { void souDoTi().then(setEhTi); }, []);
  const [lista, setLista] = useState<Reporte[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("pendentes");
  const [aberto, setAberto] = useState<string | null>(lerId);

  const carregar = useCallback(() => {
    listarReportes().then(setLista).catch((e: Error) => setErro(e.message));
  }, []);
  useEffect(carregar, [carregar]);
  useEffect(() => {
    const on = () => setAberto(lerId());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const abrir = (id: string | null) => {
    const h = `#ti${id ? `/${id}` : ""}`;
    history.replaceState(history.state, "", window.location.pathname + window.location.search + h);
    setAberto(id);
  };

  const contagem = useMemo(() => {
    const c: Record<SituacaoReporte, number> = { aberto: 0, em_correcao: 0, corrigido: 0, nao_e_erro: 0 };
    for (const r of lista ?? []) c[r.situacao]++;
    return c;
  }, [lista]);

  const visiveis = (lista ?? []).filter((r) =>
    filtro === "todos" ? true : filtro === "pendentes" ? r.situacao === "aberto" || r.situacao === "em_correcao" : r.situacao === filtro);
  const atual = lista?.find((r) => r.id === aberto) ?? null;

  return (
    <div className="rti-app">
      <header className="rti-topo">
        <button className="rti-voltar" onClick={voltarDosReportesTi}>← Voltar ao QS</button>
        <h1>{ehTi ? "Reportes ao TI" : "Meus reportes ao TI"}</h1>
        <span className="rti-sub">Clique com o botão direito em qualquer tela do QS → "Reportar para o TI"</span>
      </header>
      <main className="rti-corpo">
        <div className="rti-filtros" role="group" aria-label="Filtrar">
          <Chip on={filtro === "pendentes"} onClick={() => setFiltro("pendentes")}>Pendentes <b>{contagem.aberto + contagem.em_correcao}</b></Chip>
          {(Object.keys(SITUACAO) as SituacaoReporte[]).map((s) => (
            <Chip key={s} on={filtro === s} onClick={() => setFiltro(s)} cor={SITUACAO[s].cor}>{SITUACAO[s].rotulo} <b>{contagem[s]}</b></Chip>
          ))}
          <Chip on={filtro === "todos"} onClick={() => setFiltro("todos")}>Todos <b>{lista?.length ?? 0}</b></Chip>
        </div>

        {erro && <p className="rti-erro">Não consegui carregar: {erro}</p>}
        {!lista && !erro && <p className="rti-vazio">Carregando…</p>}
        {lista && visiveis.length === 0 && (
          <p className="rti-vazio">{filtro === "pendentes" ? "Nada pendente. 🎉" : "Nenhum reporte aqui."}</p>
        )}

        <ul className="rti-lista">
          {visiveis.map((r) => (
            <li key={r.id}>
              <button className={`rti-item${aberto === r.id ? " rti-item-on" : ""}`} onClick={() => abrir(r.id)}>
                <span className="rti-sit" style={{ background: SITUACAO[r.situacao].cor }}>{SITUACAO[r.situacao].rotulo}</span>
                <span className="rti-item-txt">
                  <b>{r.titulo}</b>
                  <span>{ehTi && r.autor?.name ? `${r.autor.name} · ` : ""}{r.area ?? "—"} · {quando(r.criado_em)}{r.print_path ? " · 📷" : ""}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </main>
      {atual && <Detalhe r={atual} ehTi={ehTi} onFechar={() => abrir(null)} onMudou={carregar} />}
    </div>
  );
}

function Chip({ on, onClick, cor, children }: { on: boolean; onClick: () => void; cor?: string; children: React.ReactNode }) {
  return (
    <button className={`rti-chip${on ? " rti-chip-on" : ""}`} onClick={onClick}>
      {cor && <span className="rti-ponto" style={{ background: cor }} />}{children}
    </button>
  );
}

function Detalhe({ r, ehTi, onFechar, onMudou }: { r: Reporte; ehTi: boolean; onFechar: () => void; onMudou: () => void }) {
  const [print, setPrint] = useState<string | null>(null);
  const [resposta, setResposta] = useState(r.resposta ?? "");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setPrint(null); setResposta(r.resposta ?? ""); setErro(null);
    if (r.print_path) void linkDoPrint(r.print_path).then(setPrint);
  }, [r.id, r.print_path, r.resposta]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onFechar]);

  const mudar = async (s: SituacaoReporte) => {
    setSalvando(true); setErro(null);
    try { await mudarSituacao(r.id, s, resposta); onMudou(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não salvou."); }
    finally { setSalvando(false); }
  };

  return (
    <aside className="rti-detalhe" aria-label={`Reporte: ${r.titulo}`}>
      <div className="rti-cab">
        <span className="rti-sit" style={{ background: SITUACAO[r.situacao].cor }}>{SITUACAO[r.situacao].rotulo}</span>
        <button className="rti-x" onClick={onFechar} aria-label="Fechar">×</button>
      </div>
      <h2>{r.titulo}</h2>
      <p className="rti-meta">{r.autor?.name ?? "—"} · {r.area ?? "—"} · {quando(r.criado_em)}</p>
      {r.observacao && <p className="rti-obs">{r.observacao}</p>}

      {r.print_path && (
        print
          ? <a href={print} target="_blank" rel="noreferrer" className="rti-print" title="Abrir o print grande"><img src={print} alt="Print da tela no momento do reporte" /></a>
          : <p className="rti-vazio">Carregando o print…</p>
      )}

      <dl className="rti-ctx">
        {r.url && <><dt>Tela</dt><dd><a href={r.url} target="_blank" rel="noreferrer">{r.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</a></dd></>}
        {r.tela_tamanho && <><dt>Tamanho da tela</dt><dd>{r.tela_tamanho}</dd></>}
        {r.navegador && <><dt>Navegador</dt><dd className="rti-nav">{r.navegador}</dd></>}
        {r.resolvido_em && <><dt>{r.situacao === "corrigido" ? "Corrigido" : "Respondido"}</dt><dd>{quando(r.resolvido_em)}{r.resolvedor?.name ? ` · ${r.resolvedor.name}` : ""}</dd></>}
      </dl>

      {ehTi ? (
        <div className="rti-acoes">
          <label className="rti-campo">
            <span>Resposta pra quem reportou</span>
            <textarea value={resposta} onChange={(e) => setResposta(e.target.value)} rows={3} maxLength={4000}
              placeholder="O que foi corrigido (vai pro sino da pessoa ao marcar Corrigido / Não é erro)" />
          </label>
          {erro && <p className="rti-erro">{erro}</p>}
          <div className="rti-botoes rti-botoes-3">
            {r.situacao !== "em_correcao" && <button className="rti-sec" disabled={salvando} onClick={() => void mudar("em_correcao")}>Em correção</button>}
            {r.situacao !== "nao_e_erro" && <button className="rti-sec" disabled={salvando} onClick={() => void mudar("nao_e_erro")}>Não é erro</button>}
            {r.situacao !== "corrigido"
              ? <button className="rti-pri rti-verde" disabled={salvando} onClick={() => void mudar("corrigido")}>✓ Corrigido</button>
              : <button className="rti-sec" disabled={salvando} onClick={() => void mudar("aberto")}>Reabrir</button>}
          </div>
        </div>
      ) : r.resposta ? (
        <div className="rti-resposta"><b>Resposta do TI</b><p>{r.resposta}</p></div>
      ) : null}
    </aside>
  );
}
