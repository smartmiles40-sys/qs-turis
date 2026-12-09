// src/reporteTi/ReportesApp.tsx
// -----------------------------------------------------------------------------
// PIPELINE DE TECNOLOGIA (#ti) — Bruno, 09/12/2026. Toda solicitação de
// alteração/erro/ideia pro TI, em colunas:
//   Novo → Na fila → Em andamento → Em teste → Concluído   (+ Descartado)
//
//   TI (qs_reportes_ti_equipe): vê tudo, arrasta entre etapas, define tipo,
//        prioridade e responsável, responde.
//   Os outros: veem os SEUS pedidos na mesma pipeline; quando chega em
//        "Em teste", conferem: Funcionou (→ Concluído) ou Ainda com problema
//        (→ volta pra Em andamento, com o porquê).
// Entra por: botão direito em qualquer tela (com print) ou "+ Nova solicitação".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import {
  ETAPAS, PRIORIDADE, SITUACAO, TIPO,
  confirmarTeste, criarReporte, equipeTi, linkDoPrint, listarReportes, mudarCampos, mudarSituacao, souDoTi,
  type Prioridade, type Reporte, type SituacaoReporte, type TipoReporte,
} from "./api";
import { TipoEPrioridade } from "./TipoEPrioridade";
import { voltarDosReportesTi } from "./entrada";
import "./reporteTi.css";

const lerId = () => {
  const p = window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  return p[0] === "ti" && p[1] && p[1] !== "nova" ? decodeURIComponent(p[1]) : null;
};

const quando = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** "hoje", "1 d", "12 d" — há quanto tempo está na etapa. */
const idade = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "hoje" : `${d} d`;
};

const FINAIS: SituacaoReporte[] = ["corrigido", "nao_e_erro"];
const LIMITE_FINAIS = 30;

const AREAS = ["QS inteiro", "Comercial", "Closer", "Gestão", "Financeiro", "Operações", "Relacionamento", "Marketing", "Kanban", "Fluxos do QS"];

const ordenar = (a: Reporte, b: Reporte) => {
  if (FINAIS.includes(a.situacao)) return (b.resolvido_em ?? b.etapa_em).localeCompare(a.resolvido_em ?? a.etapa_em);
  const p = PRIORIDADE[a.prioridade ?? "normal"].peso - PRIORIDADE[b.prioridade ?? "normal"].peso;
  return p !== 0 ? p : a.criado_em.localeCompare(b.criado_em);
};

export default function ReportesApp() {
  const { currentUser } = useQsAuth();
  const [ehTi, setEhTi] = useState(false);
  const [equipe, setEquipe] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    void souDoTi().then((v) => { setEhTi(v); if (v) void equipeTi().then(setEquipe); });
  }, []);
  const [lista, setLista] = useState<Reporte[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(lerId);
  const [nova, setNova] = useState(() => /^#\/?ti\/nova/.test(window.location.hash));
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState<TipoReporte | "todos">("todos");
  const [resp, setResp] = useState<string>("todos");
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<SituacaoReporte | null>(null);
  const [verTodosFinais, setVerTodosFinais] = useState(false);

  const carregar = useCallback(() => {
    listarReportes().then((l) => { setLista(l); setErro(null); }).catch((e: Error) => setErro(e.message));
  }, []);
  useEffect(carregar, [carregar]);
  // Outro do TI pode estar mexendo: recarrega a cada 60 s com a aba visível.
  useEffect(() => {
    const t = window.setInterval(() => { if (!document.hidden) carregar(); }, 60_000);
    return () => window.clearInterval(t);
  }, [carregar]);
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

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return (lista ?? []).filter((r) =>
      (tipo === "todos" || r.tipo === tipo)
      && (resp === "todos" || (resp === "ninguem" ? !r.responsavel_id : r.responsavel_id === resp))
      && (!q || `${r.titulo} ${r.observacao ?? ""} ${r.area ?? ""} ${r.autor?.name ?? ""}`.toLowerCase().includes(q)));
  }, [lista, busca, tipo, resp]);

  const porEtapa = useMemo(() => {
    const m = Object.fromEntries(ETAPAS.map((e) => [e, [] as Reporte[]])) as Record<SituacaoReporte, Reporte[]>;
    for (const r of filtrados) (m[r.situacao] ?? m.aberto).push(r);
    for (const e of ETAPAS) m[e].sort(ordenar);
    return m;
  }, [filtrados]);

  const atual = lista?.find((r) => r.id === aberto) ?? null;
  const abertos = (lista ?? []).filter((r) => !FINAIS.includes(r.situacao)).length;

  const mover = async (id: string, para: SituacaoReporte) => {
    const r = lista?.find((x) => x.id === id);
    if (!r || r.situacao === para) return;
    setLista((l) => l?.map((x) => (x.id === id ? { ...x, situacao: para, etapa_em: new Date().toISOString() } : x)) ?? l);
    try {
      await mudarSituacao(id, para);
      // Descartar pede uma resposta pra quem pediu: abre o cartão.
      if (para === "nao_e_erro" && !r.resposta) abrir(id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não moveu.");
    }
    carregar();
  };

  return (
    <div className="rti-app">
      <header className="rti-topo">
        <button className="rti-voltar" onClick={voltarDosReportesTi}>← Voltar ao QS</button>
        <div className="rti-titulo">
          <h1>Pipeline de Tecnologia</h1>
          <span className="rti-sub">
            {ehTi ? `${abertos} em aberto · arraste os cartões entre as etapas` : "Os seus pedidos ao TI e em que etapa cada um está"}
            {" · "}botão direito em qualquer tela também cria um pedido (com print)
          </span>
        </div>
        <button className="rti-pri rti-nova" onClick={() => setNova(true)}>+ Nova solicitação</button>
      </header>

      <div className="rti-barra">
        <input className="rti-busca" type="search" placeholder="Buscar por título, área, pessoa…" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar" />
        <div className="rti-filtros" role="group" aria-label="Filtrar por tipo">
          <Chip on={tipo === "todos"} onClick={() => setTipo("todos")}>Tudo</Chip>
          {(Object.keys(TIPO) as TipoReporte[]).map((t) => (
            <Chip key={t} on={tipo === t} onClick={() => setTipo(t)}>{TIPO[t].ico} {TIPO[t].rotulo}</Chip>
          ))}
        </div>
        {ehTi && (
          <select className="rti-sel" value={resp} onChange={(e) => setResp(e.target.value)} aria-label="Responsável">
            <option value="todos">Todos os responsáveis</option>
            {currentUser && equipe.some((p) => p.id === currentUser.id) && <option value={currentUser.id}>Comigo</option>}
            <option value="ninguem">Sem responsável</option>
            {equipe.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>

      {erro && <p className="rti-erro rti-erro-topo">Não consegui: {erro}</p>}
      {!lista && !erro && <p className="rti-vazio rti-pad">Carregando…</p>}

      {lista && (
        <main className="rti-quadro">
          {ETAPAS.map((e) => {
            const todos = porEtapa[e];
            const cartoes = FINAIS.includes(e) && !verTodosFinais ? todos.slice(0, LIMITE_FINAIS) : todos;
            return (
              <section key={e} className={`rti-col${sobre === e ? " rti-col-sobre" : ""}`} aria-label={SITUACAO[e].rotulo}
                onDragOver={(ev) => { if (ehTi && arrastando) { ev.preventDefault(); setSobre(e); } }}
                onDragLeave={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node)) setSobre(null); }}
                onDrop={(ev) => { ev.preventDefault(); setSobre(null); const id = ev.dataTransfer.getData("text/plain") || arrastando; setArrastando(null); if (id) void mover(id, e); }}>
                <header className="rti-col-cab" style={{ borderTopColor: SITUACAO[e].cor }} title={SITUACAO[e].dica}>
                  <span className="rti-ponto" style={{ background: SITUACAO[e].cor }} />
                  <b>{SITUACAO[e].rotulo}</b>
                  <span className="rti-col-n">{todos.length}</span>
                </header>
                <p className="rti-col-dica">{SITUACAO[e].dica}</p>
                <div className="rti-col-lista">
                  {cartoes.map((r) => (
                    <Cartao key={r.id} r={r} ehTi={ehTi} on={aberto === r.id} arrastando={arrastando === r.id}
                      onAbrir={() => abrir(r.id)}
                      onArrastar={(id) => setArrastando(id)} />
                  ))}
                  {todos.length === 0 && <p className="rti-col-vazia">—</p>}
                  {cartoes.length < todos.length && (
                    <button className="rti-mais" onClick={() => setVerTodosFinais(true)}>Ver os {todos.length - cartoes.length} mais antigos</button>
                  )}
                </div>
              </section>
            );
          })}
        </main>
      )}

      {atual && <Detalhe key={atual.id} r={atual} ehTi={ehTi} meuId={currentUser?.id ?? null} equipe={equipe} onFechar={() => abrir(null)} onMudou={carregar} />}
      {nova && currentUser && (
        <NovaSolicitacao userId={currentUser.id} onFechar={() => setNova(false)}
          onCriada={(id) => { setNova(false); carregar(); abrir(id); }} />
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={`rti-chip${on ? " rti-chip-on" : ""}`} aria-pressed={on} onClick={onClick}>{children}</button>;
}

const iniciais = (n?: string | null) => (n ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");

function Cartao({ r, ehTi, on, arrastando, onAbrir, onArrastar }: {
  r: Reporte; ehTi: boolean; on: boolean; arrastando: boolean; onAbrir: () => void; onArrastar: (id: string | null) => void;
}) {
  const pr = PRIORIDADE[r.prioridade ?? "normal"];
  return (
    <button className={`rti-card${on ? " rti-card-on" : ""}${arrastando ? " rti-card-arr" : ""}`} onClick={onAbrir}
      draggable={ehTi}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", r.id); e.dataTransfer.effectAllowed = "move"; onArrastar(r.id); }}
      onDragEnd={() => onArrastar(null)}>
      <span className="rti-card-topo">
        <span className="rti-tipo" title={TIPO[r.tipo ?? "erro"].rotulo}>{TIPO[r.tipo ?? "erro"].ico} {TIPO[r.tipo ?? "erro"].rotulo}</span>
        {r.prioridade !== "normal" && <span className="rti-prio" style={{ color: pr.cor, borderColor: pr.cor }}>{pr.rotulo}</span>}
      </span>
      <b className="rti-card-tit">{r.titulo}</b>
      <span className="rti-card-meta">
        {r.autor?.name ? `${r.autor.name.split(" ")[0]} · ` : ""}{r.area ?? "—"}{r.print_path ? " · 📷" : ""}
      </span>
      <span className="rti-card-pe">
        <span title="Há quanto tempo está nesta etapa">⏱ {idade(r.etapa_em ?? r.criado_em)}</span>
        {r.retorno_autor && r.situacao === "em_correcao" && <span className="rti-volta" title={r.retorno_autor}>↩ voltou do teste</span>}
        {r.responsavel?.name
          ? <span className="rti-av" title={`Com ${r.responsavel.name}`}>{iniciais(r.responsavel.name)}</span>
          : ehTi && !FINAIS.includes(r.situacao) ? <span className="rti-av rti-av-vazio" title="Sem responsável">?</span> : null}
      </span>
    </button>
  );
}

function Detalhe({ r, ehTi, meuId, equipe, onFechar, onMudou }: {
  r: Reporte; ehTi: boolean; meuId: string | null; equipe: { id: string; name: string }[]; onFechar: () => void; onMudou: () => void;
}) {
  const [print, setPrint] = useState<string | null>(null);
  const [resposta, setResposta] = useState(r.resposta ?? "");
  const [retorno, setRetorno] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (r.print_path) void linkDoPrint(r.print_path).then(setPrint);
  }, [r.print_path]);
  useEffect(() => { setResposta(r.resposta ?? ""); }, [r.resposta]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onFechar]);

  const rodar = async (fn: () => Promise<void>) => {
    setSalvando(true); setErro(null);
    try { await fn(); onMudou(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não salvou."); }
    finally { setSalvando(false); }
  };

  const i = ETAPAS.indexOf(r.situacao);
  const proxima = i >= 0 && i < 4 ? ETAPAS[i + 1] : null; // até Concluído
  const respostaMudou = (resposta.trim() || null) !== (r.resposta ?? null);
  const souQuemPediu = !!meuId && r.criado_por === meuId;

  return (
    <aside className="rti-detalhe" aria-label={`Solicitação: ${r.titulo}`}>
      <div className="rti-cab">
        <span className="rti-sit" style={{ background: SITUACAO[r.situacao].cor }}>{SITUACAO[r.situacao].rotulo}</span>
        <button className="rti-x" onClick={onFechar} aria-label="Fechar">×</button>
      </div>
      <h2>{r.titulo}</h2>
      <p className="rti-meta">
        {TIPO[r.tipo ?? "erro"].ico} {TIPO[r.tipo ?? "erro"].rotulo} · prioridade {PRIORIDADE[r.prioridade ?? "normal"].rotulo.toLowerCase()}
        {" · "}{r.autor?.name ?? "—"} · {r.area ?? "—"} · {quando(r.criado_em)}
      </p>

      {ehTi && (
        <div className="rti-grade">
          <label className="rti-campo"><span>Etapa</span>
            <select value={r.situacao} disabled={salvando} onChange={(e) => void rodar(() => mudarSituacao(r.id, e.target.value as SituacaoReporte, resposta))}>
              {ETAPAS.map((e) => <option key={e} value={e}>{SITUACAO[e].rotulo}</option>)}
            </select>
          </label>
          <label className="rti-campo"><span>Responsável</span>
            <select value={r.responsavel_id ?? ""} disabled={salvando} onChange={(e) => void rodar(() => mudarCampos(r.id, { responsavel_id: e.target.value || null }))}>
              <option value="">Ninguém ainda</option>
              {equipe.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="rti-campo"><span>Tipo</span>
            <select value={r.tipo ?? "erro"} disabled={salvando} onChange={(e) => void rodar(() => mudarCampos(r.id, { tipo: e.target.value as TipoReporte }))}>
              {(Object.keys(TIPO) as TipoReporte[]).map((t) => <option key={t} value={t}>{TIPO[t].rotulo}</option>)}
            </select>
          </label>
          <label className="rti-campo"><span>Prioridade</span>
            <select value={r.prioridade ?? "normal"} disabled={salvando} onChange={(e) => void rodar(() => mudarCampos(r.id, { prioridade: e.target.value as Prioridade }))}>
              {(Object.keys(PRIORIDADE) as Prioridade[]).map((p) => <option key={p} value={p}>{PRIORIDADE[p].rotulo}</option>)}
            </select>
          </label>
        </div>
      )}

      {r.observacao && <p className="rti-obs">{r.observacao}</p>}
      {r.retorno_autor && (
        <div className="rti-retorno"><b>{r.situacao === "corrigido" ? "Quem pediu conferiu" : "Voltou do teste"}</b><p>{r.retorno_autor}</p></div>
      )}

      {r.print_path && (
        print
          ? <a href={print} target="_blank" rel="noreferrer" className="rti-print" title="Abrir o print grande"><img src={print} alt="Print da tela no momento do pedido" /></a>
          : <p className="rti-vazio">Carregando o print…</p>
      )}

      <dl className="rti-ctx">
        {r.responsavel?.name && <><dt>Com</dt><dd>{r.responsavel.name}</dd></>}
        <dt>Nesta etapa</dt><dd>desde {quando(r.etapa_em ?? r.criado_em)}</dd>
        {r.url && <><dt>Tela</dt><dd><a href={r.url} target="_blank" rel="noreferrer">{r.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</a></dd></>}
        {r.tela_tamanho && <><dt>Tamanho da tela</dt><dd>{r.tela_tamanho}</dd></>}
        {r.navegador && <><dt>Navegador</dt><dd className="rti-nav">{r.navegador}</dd></>}
        {r.resolvido_em && <><dt>{r.situacao === "corrigido" ? "Concluído" : "Respondido"}</dt><dd>{quando(r.resolvido_em)}{r.resolvedor?.name ? ` · ${r.resolvedor.name}` : ""}</dd></>}
      </dl>

      {ehTi && (
        <div className="rti-acoes">
          <label className="rti-campo">
            <span>Resposta pra quem pediu</span>
            <textarea value={resposta} onChange={(e) => setResposta(e.target.value)} rows={3} maxLength={4000}
              placeholder="O que foi feito / como testar (vai pro sino da pessoa em Em teste, Concluído e Descartado)" />
          </label>
          {erro && <p className="rti-erro">{erro}</p>}
          <div className="rti-botoes rti-botoes-3">
            {respostaMudou && <button className="rti-sec" disabled={salvando} onClick={() => void rodar(() => mudarCampos(r.id, { resposta: resposta.trim() || null }))}>Salvar resposta</button>}
            {r.situacao !== "nao_e_erro" && r.situacao !== "corrigido" && (
              <button className="rti-sec" disabled={salvando} onClick={() => void rodar(() => mudarSituacao(r.id, "nao_e_erro", resposta))}>Descartar</button>
            )}
            {proxima && (
              <button className={`rti-pri${proxima === "corrigido" ? " rti-verde" : ""}`} disabled={salvando}
                onClick={() => void rodar(async () => {
                  await mudarSituacao(r.id, proxima, resposta);
                  if (proxima === "em_correcao" && !r.responsavel_id && meuId && equipe.some((p) => p.id === meuId)) await mudarCampos(r.id, { responsavel_id: meuId });
                })}>
                {proxima === "em_correcao" && !r.responsavel_id ? "Pegar e começar →" : `${SITUACAO[proxima].rotulo} →`}
              </button>
            )}
            {FINAIS.includes(r.situacao) && <button className="rti-sec" disabled={salvando} onClick={() => void rodar(() => mudarSituacao(r.id, "na_fila"))}>Reabrir</button>}
          </div>
        </div>
      )}

      {!ehTi && r.resposta && (
        <div className="rti-resposta"><b>Resposta do TI</b><p>{r.resposta}</p></div>
      )}

      {r.situacao === "em_teste" && souQuemPediu && (
        <div className="rti-teste">
          <b>Pronto pra você testar</b>
          <p>Confira na tela e diga se ficou certo.</p>
          <label className="rti-campo">
            <span>Comentário (obrigatório se ainda tiver problema)</span>
            <textarea value={retorno} onChange={(e) => setRetorno(e.target.value)} rows={2} maxLength={2000} placeholder="O que ainda não está certo?" />
          </label>
          {erro && !ehTi && <p className="rti-erro">{erro}</p>}
          <div className="rti-botoes rti-botoes-3">
            <button className="rti-sec" disabled={salvando || retorno.trim().length < 3} onClick={() => void rodar(() => confirmarTeste(r.id, false, retorno))}>Ainda com problema</button>
            <button className="rti-pri rti-verde" disabled={salvando} onClick={() => void rodar(() => confirmarTeste(r.id, true, retorno))}>✓ Funcionou</button>
          </div>
        </div>
      )}
    </aside>
  );
}

function NovaSolicitacao({ userId, onFechar, onCriada }: { userId: string; onFechar: () => void; onCriada: (id: string) => void }) {
  const [titulo, setTitulo] = useState("");
  const [obs, setObs] = useState("");
  const [area, setArea] = useState(AREAS[0]);
  const [tipo, setTipo] = useState<TipoReporte>("alteracao");
  const [prioridade, setPrioridade] = useState<Prioridade>("normal");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const ok = titulo.trim().length >= 3 && !enviando;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !enviando) onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [enviando, onFechar]);

  const enviar = async () => {
    if (!ok) return;
    setEnviando(true); setErro(null);
    try {
      const r = await criarReporte(userId, { titulo, observacao: obs, print: null, area, url: window.location.href, tipo, prioridade });
      onCriada(r.id);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu pra enviar.");
      setEnviando(false);
    }
  };

  return (
    <div className="rti-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget && !enviando) onFechar(); }}>
      <form className="rti-janela" role="dialog" aria-label="Nova solicitação pro TI" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
        <div className="rti-cab">
          <h2>Nova solicitação pro TI</h2>
          <button type="button" className="rti-x" onClick={onFechar} aria-label="Fechar" disabled={enviando}>×</button>
        </div>
        <p className="rti-onde">Pra erro numa tela específica, o botão direito em cima dela já manda o print junto.</p>
        <TipoEPrioridade tipo={tipo} setTipo={setTipo} prioridade={prioridade} setPrioridade={setPrioridade} />
        <label className="rti-campo">
          <span>Onde no QS</span>
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            {AREAS.map((a) => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label className="rti-campo">
          <span>O que precisa *</span>
          <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} autoFocus
            placeholder="Ex.: Mostrar o valor da entrada no cartão do closer" />
        </label>
        <label className="rti-campo">
          <span>Detalhes</span>
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} maxLength={4000} rows={5}
            placeholder="Por que precisa, como é hoje e como deveria ficar. Exemplo de cliente/lead, se tiver." />
        </label>
        {erro && <p className="rti-erro">{erro}</p>}
        <div className="rti-botoes">
          <button type="button" className="rti-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
          <button type="submit" className="rti-pri" disabled={!ok}>{enviando ? "Enviando…" : "Mandar pro TI"}</button>
        </div>
      </form>
    </div>
  );
}
