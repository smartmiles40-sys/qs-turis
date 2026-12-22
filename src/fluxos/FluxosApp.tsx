// src/fluxos/FluxosApp.tsx
// -----------------------------------------------------------------------------
// FLUXOS DO QS (Bruno, 09/12/2026): "tudo que existe dentro do QS eu quero
// desenhado num fluxo, desde o primeiro passo até a última interação com o
// lead, pra todos os setores, e algo que todo mundo veja fácil".
//
// Tela cheia, aberta pelo item "Fluxos do QS" do menu de qualquer área.
//   topo:   voltar, abas dos setores, busca, legenda
//   geral:  a corrente dos setores (lead → … → pós-viagem → indicação)
//   setor:  um desenho por bloco; cada caixa é uma etapa, seta = "vai para"
//   ficha:  clicou na caixa → painel com regras, de onde vem, pra onde vai
//
// O desenho é montado sozinho a partir de ./dados — ninguém posiciona caixa.
// Pra mudar o fluxo, muda o dado (e anota em ./dados/mudancas.ts).
// -----------------------------------------------------------------------------
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SETORES, MUDANCAS, VISAO_GERAL } from "./dados";
import type { Bloco, Etapa, Quem, SetorFluxo, Status } from "./tipos";
import { voltarDosFluxos } from "./entrada";
import "./fluxos.css";

// ── Cores ────────────────────────────────────────────────────────────────────
export const COR_QUEM: Record<Quem, string> = {
  Cliente: "#7C3AED", Sistema: "#475569", IA: "#DB2777", Bitrix: "#0EA5E9",
  SDR: "#0147FF", Closer: "#1D4ED8", Gestor: "#0F766E",
  Financeiro: "#3730A3", Operações: "#B45309", Líder: "#A16207",
  Relacionamento: "#0E7C6A", Marketing: "#BE185D", Todos: "#334155",
};
const STATUS: Record<Status, { rotulo: string; cor: string }> = {
  "no-ar": { rotulo: "No ar", cor: "#12A18A" },
  parcial: { rotulo: "Parcial", cor: "#E8920B" },
  "nao-testado": { rotulo: "No ar, não testado", cor: "#2563EB" },
  desligado: { rotulo: "Desligado / falta ligar", cor: "#E5484D" },
};

// ── Índice global (etapa → setor/bloco) ──────────────────────────────────────
interface Onde { setor: SetorFluxo; bloco: Bloco; etapa: Etapa }
function montarIndice(): Map<string, Onde> {
  const m = new Map<string, Onde>();
  for (const setor of SETORES) for (const bloco of setor.blocos) for (const etapa of bloco.etapas) m.set(etapa.id, { setor, bloco, etapa });
  return m;
}

// ── Rota: #fluxos/<setor>/<etapa> ────────────────────────────────────────────
function lerRota() {
  const p = window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  return { setor: p[1] ? decodeURIComponent(p[1]) : "geral", etapa: p[2] ? decodeURIComponent(p[2]) : null };
}
function gravarRota(setor: string, etapa: string | null) {
  const h = `#fluxos${setor !== "geral" ? `/${setor}` : ""}${setor !== "geral" && etapa ? `/${etapa}` : ""}`;
  if (h !== window.location.hash) history.replaceState(history.state, "", window.location.pathname + window.location.search + h);
}

const normal = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function FluxosApp() {
  const indice = useMemo(montarIndice, []);
  const [rota, setRota] = useState(lerRota);
  const [busca, setBusca] = useState("");
  const [filtroStatus, setFiltroStatus] = useState<Status | null>(null);

  useEffect(() => {
    const on = () => setRota(lerRota());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const ir = (setor: string, etapa: string | null = null) => {
    gravarRota(setor, etapa);
    setRota({ setor, etapa });
    if (!etapa && setor !== rota.setor) window.scrollTo({ top: 0 });
    if (etapa) requestAnimationFrame(() => document.getElementById(`fx-${etapa}`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };
  const abrirEtapa = (id: string) => {
    const o = indice.get(id);
    if (o) ir(o.setor.id, id);
  };

  // Rolar até a etapa aberta por link.
  useEffect(() => {
    if (rota.etapa) setTimeout(() => document.getElementById(`fx-${rota.etapa}`)?.scrollIntoView({ block: "center" }), 80);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const achados = useMemo(() => {
    const q = normal(busca.trim());
    if (q.length < 2) return [];
    const r: Onde[] = [];
    for (const o of indice.values()) {
      const texto = normal([o.etapa.titulo, o.etapa.oque, o.etapa.tela, o.etapa.quem, ...(o.etapa.regras ?? [])].join(" "));
      if (texto.includes(q)) r.push(o);
    }
    return r.slice(0, 30);
  }, [busca, indice]);
  const destacados = useMemo(() => new Set(achados.map((a) => a.etapa.id)), [achados]);

  const setor = SETORES.find((s) => s.id === rota.setor) ?? null;
  const aberta = rota.etapa ? indice.get(rota.etapa) ?? null : null;

  const contagem = useMemo(() => {
    const c: Record<Status, number> = { "no-ar": 0, parcial: 0, "nao-testado": 0, desligado: 0 };
    for (const o of indice.values()) c[o.etapa.status]++;
    return c;
  }, [indice]);

  return (
    <div className="fx-app">
      <header className="fx-topo">
        <div className="fx-topo-linha">
          <button className="fx-voltar" onClick={voltarDosFluxos}>← Voltar ao QS</button>
          <h1 className="fx-titulo">Fluxos do Agente Pro</h1>
          <span className="fx-sub">{indice.size} etapas · atualizado {MUDANCAS[0]?.data ?? "—"}</span>
          <div className="fx-busca">
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar etapa, regra, tela…" aria-label="Buscar nos fluxos" />
            {achados.length > 0 && (
              <div className="fx-achados" role="listbox">
                {achados.map((a) => (
                  <button key={a.etapa.id} onClick={() => { abrirEtapa(a.etapa.id); setBusca(""); }}>
                    <span className="fx-ponto" style={{ background: a.setor.cor }} />
                    <b>{a.etapa.titulo}</b>
                    <span className="fx-achado-onde">{a.setor.nome} › {a.bloco.nome}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <nav className="fx-abas" aria-label="Setores">
          <Aba ativa={rota.setor === "geral"} onClick={() => ir("geral")} cor="#182231">Visão geral</Aba>
          {SETORES.map((s) => (
            <Aba key={s.id} ativa={rota.setor === s.id} onClick={() => ir(s.id)} cor={s.cor}>{s.nome}</Aba>
          ))}
          <Aba ativa={rota.setor === "mudancas"} onClick={() => ir("mudancas")} cor="#586274">Mudanças</Aba>
        </nav>
      </header>

      <main className="fx-corpo">
        {rota.setor === "geral" && <VisaoGeral onIr={(id) => ir(id)} contagem={contagem} filtro={filtroStatus} onFiltro={setFiltroStatus} />}
        {rota.setor === "mudancas" && <ListaMudancas />}
        {setor && (
          <section>
            <div className="fx-setor-cab">
              <span className="fx-setor-barra" style={{ background: setor.cor }} />
              <div>
                <h2>{setor.nome}</h2>
                <p>{setor.resumo}</p>
              </div>
              <Legenda filtro={filtroStatus} onFiltro={setFiltroStatus} />
            </div>
            {setor.blocos.map((b) => (
              <Diagrama key={b.nome} bloco={b} setor={setor} indice={indice} aberta={rota.etapa}
                destacados={destacados} filtro={filtroStatus} onAbrir={abrirEtapa} />
            ))}
          </section>
        )}
      </main>

      {aberta && <Ficha onde={aberta} indice={indice} onAbrir={abrirEtapa} onFechar={() => ir(aberta.setor.id, null)} />}
    </div>
  );
}

function Aba({ ativa, onClick, cor, children }: { ativa: boolean; onClick: () => void; cor: string; children: ReactNode }) {
  return (
    <button className={`fx-aba${ativa ? " fx-aba-on" : ""}`} onClick={onClick} style={ativa ? { background: cor, borderColor: cor } : { borderColor: "var(--line)" }}>
      {!ativa && <span className="fx-ponto" style={{ background: cor }} />}{children}
    </button>
  );
}

function Legenda({ filtro, onFiltro }: { filtro: Status | null; onFiltro: (s: Status | null) => void }) {
  return (
    <div className="fx-legenda" role="group" aria-label="Filtrar por situação">
      {(Object.keys(STATUS) as Status[]).map((s) => (
        <button key={s} className={filtro === s ? "fx-leg-on" : ""} onClick={() => onFiltro(filtro === s ? null : s)} title="Clique pra destacar só essas">
          <span className="fx-ponto" style={{ background: STATUS[s].cor }} />{STATUS[s].rotulo}
        </button>
      ))}
    </div>
  );
}

// ── Visão geral: a corrente dos setores ──────────────────────────────────────
function VisaoGeral({ onIr, contagem, filtro, onFiltro }: { onIr: (id: string) => void; contagem: Record<Status, number>; filtro: Status | null; onFiltro: (s: Status | null) => void }) {
  return (
    <section className="fx-geral">
      <p className="fx-intro">
        O caminho completo de uma pessoa no QS. Cada caixa é um setor — clique pra ver as etapas por dentro.
        Cada etapa diz <b>quem</b> faz, <b>onde</b> aparece no QS, as <b>regras</b> e <b>pra onde</b> vai depois.
      </p>
      <ol className="fx-corrente">
        {VISAO_GERAL.map((p, i) => {
          const s = SETORES.find((x) => x.id === p.setor);
          return (
            <li key={i}>
              <button className="fx-elo" onClick={() => s && onIr(s.id)} style={{ borderTopColor: s?.cor ?? "#586274" }}>
                <span className="fx-elo-num" style={{ background: s?.cor ?? "#586274" }}>{i + 1}</span>
                <b>{p.titulo}</b>
                <span>{p.texto}</span>
                {s && <em style={{ color: s.cor }}>Abrir {s.nome} →</em>}
              </button>
              {i < VISAO_GERAL.length - 1 && <span className="fx-elo-seta" aria-hidden>↓</span>}
            </li>
          );
        })}
      </ol>
      <div className="fx-resumo-status">
        <h3>Situação de hoje</h3>
        <div className="fx-legenda">
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <button key={s} className={filtro === s ? "fx-leg-on" : ""} onClick={() => onFiltro(filtro === s ? null : s)}>
              <span className="fx-ponto" style={{ background: STATUS[s].cor }} />{STATUS[s].rotulo}: <b>{contagem[s]}</b>
            </button>
          ))}
        </div>
        <h3>Quem faz</h3>
        <div className="fx-quem-lista">
          {(Object.keys(COR_QUEM) as Quem[]).map((q) => <span key={q} className="fx-quem" style={{ background: COR_QUEM[q] }}>{q}</span>)}
        </div>
      </div>
    </section>
  );
}

function ListaMudancas() {
  return (
    <section className="fx-mudancas">
      <h2>O que mudou no fluxo</h2>
      <p className="fx-intro">Toda mudança no QS entra aqui, com a data. O mais novo fica em cima.</p>
      <ul>
        {MUDANCAS.map((m, i) => {
          const s = SETORES.find((x) => x.id === m.setor);
          return (
            <li key={i}>
              <span className="fx-mud-data">{m.data}</span>
              <span className="fx-mud-setor" style={{ color: s?.cor ?? "var(--ink2)" }}>{s?.nome ?? m.setor}</span>
              <span className="fx-mud-texto">{m.texto}{m.commit && <code> {m.commit}</code>}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ── Diagrama de um bloco ─────────────────────────────────────────────────────
/** Camadas: cada etapa fica uma linha abaixo da mais funda que aponta pra ela (setas de volta não contam). */
function camadas(etapas: Etapa[]): Etapa[][] {
  const ids = new Set(etapas.map((e) => e.id));
  const ordem = new Map(etapas.map((e, i) => [e.id, i]));
  // Seta "de volta" = aponta pra uma etapa que vem antes na lista. Assim quem escreve o dado controla a ordem.
  const entram = new Map<string, string[]>();
  for (const e of etapas) for (const p of e.proximos ?? []) {
    if (!ids.has(p.id) || (ordem.get(p.id)! <= ordem.get(e.id)!)) continue;
    entram.set(p.id, [...(entram.get(p.id) ?? []), e.id]);
  }
  const nivel = new Map<string, number>();
  for (const e of etapas) {
    const pais = entram.get(e.id) ?? [];
    nivel.set(e.id, pais.length ? Math.max(...pais.map((p) => (nivel.get(p) ?? 0) + 1)) : 0);
  }
  const linhas: Etapa[][] = [];
  for (const e of etapas) (linhas[nivel.get(e.id)!] ??= []).push(e);
  return linhas.filter(Boolean);
}

interface Seta { d: string; rotulo?: string; lx: number; ly: number; volta: boolean }

function Diagrama({ bloco, setor, indice, aberta, destacados, filtro, onAbrir }: {
  bloco: Bloco; setor: SetorFluxo; indice: Map<string, Onde>; aberta: string | null;
  destacados: Set<string>; filtro: Status | null; onAbrir: (id: string) => void;
}) {
  const linhas = useMemo(() => camadas(bloco.etapas), [bloco]);
  const caixa = useRef<HTMLDivElement>(null);
  const [setas, setSetas] = useState<Seta[]>([]);
  const [tam, setTam] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ids = new Set(bloco.etapas.map((e) => e.id));
    const ordem = new Map(bloco.etapas.map((e, i) => [e.id, i]));
    const desenhar = () => {
      const base = el.getBoundingClientRect();
      // O QS tem zoom no <html> (90% em telas menores): a medida da tela vem encolhida,
      // o desenho não. Divide pela escala pra seta cair no lugar certo.
      const k = el.offsetWidth ? base.width / el.offsetWidth : 1;
      const r = (id: string) => {
        const n = el.querySelector<HTMLElement>(`[data-fx="${id}"]`);
        if (!n) return null;
        const b = n.getBoundingClientRect();
        return { x: (b.left - base.left) / k - el.clientLeft, y: (b.top - base.top) / k - el.clientTop, w: b.width / k, h: b.height / k };
      };
      const novas: Seta[] = [];
      for (const e of bloco.etapas) {
        const a = r(e.id);
        if (!a) continue;
        for (const p of e.proximos ?? []) {
          if (!ids.has(p.id)) continue;
          const b = r(p.id);
          if (!b) continue;
          const volta = ordem.get(p.id)! <= ordem.get(e.id)!;
          if (volta) {
            // Sai pela direita e entra pela direita, por fora.
            const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x + b.w, y2 = b.y + b.h / 2;
            const fora = Math.max(x1, x2) + 36;
            novas.push({ d: `M${x1},${y1} C${fora},${y1} ${fora},${y2} ${x2 + 6},${y2}`, rotulo: p.quando, lx: fora - 4, ly: (y1 + y2) / 2, volta });
          } else if (Math.abs(a.y - b.y) < 4) {
            // Mesma linha: lado a lado.
            const dir = b.x > a.x;
            const x1 = dir ? a.x + a.w : a.x, x2 = dir ? b.x - 6 : b.x + b.w + 6, y = a.y + a.h / 2;
            novas.push({ d: `M${x1},${y} L${x2},${y}`, rotulo: p.quando, lx: (x1 + x2) / 2, ly: y - 8, volta: false });
          } else if (b.y - (a.y + a.h) > 90) {
            // Pula uma ou mais linhas: entra pela lateral da caixa, pra não cruzar a do meio.
            const esq = a.x + a.w / 2 < b.x + b.w / 2;
            const x1 = a.x + a.w / 2, y1 = a.y + a.h;
            const x2 = esq ? b.x - 6 : b.x + b.w + 6, y2 = b.y + Math.min(28, b.h / 2);
            novas.push({ d: `M${x1},${y1} C${x1},${y2} ${x1},${y2} ${x2},${y2}`, rotulo: p.quando, lx: (x1 + x2) / 2, ly: y2 - 9, volta: false });
          } else {
            const x1 = a.x + a.w / 2, y1 = a.y + a.h, x2 = b.x + b.w / 2, y2 = b.y - 6;
            const m = (y1 + y2) / 2;
            novas.push({ d: `M${x1},${y1} C${x1},${m} ${x2},${m} ${x2},${y2}`, rotulo: p.quando, lx: (x1 + x2) / 2, ly: m, volta: false });
          }
        }
      }
      setSetas(novas);
      setTam({ w: el.scrollWidth, h: el.scrollHeight });
    };
    // Redesenha quando o quadro OU qualquer caixa muda (fonte carregando, janela, linha quebrando).
    let pedido = 0;
    const agendar = () => { cancelAnimationFrame(pedido); pedido = requestAnimationFrame(desenhar); };
    desenhar();
    const ro = new ResizeObserver(agendar);
    ro.observe(el);
    el.querySelectorAll("[data-fx]").forEach((n) => ro.observe(n));
    window.addEventListener("resize", agendar);
    void document.fonts?.ready.then(agendar);
    const t = setTimeout(agendar, 300);
    return () => { ro.disconnect(); window.removeEventListener("resize", agendar); cancelAnimationFrame(pedido); clearTimeout(t); };
  }, [bloco, linhas]);

  const idMarca = `fx-seta-${setor.id}-${bloco.nome.replace(/\W/g, "")}`;
  return (
    <div className="fx-bloco">
      <h3 className="fx-bloco-nome" style={{ color: setor.cor }}>{bloco.nome}</h3>
      <div className="fx-desenho" ref={caixa}>
        <svg className="fx-svg" width={tam.w} height={tam.h} aria-hidden>
          <defs>
            <marker id={idMarca} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="var(--ink3)" />
            </marker>
          </defs>
          {setas.map((s, i) => (
            <path key={i} d={s.d} fill="none" stroke="var(--ink3)" strokeWidth={1.5} strokeDasharray={s.volta ? "5 4" : undefined} markerEnd={`url(#${idMarca})`} />
          ))}
        </svg>
        {setas.filter((s) => s.rotulo).map((s, i) => (
          <span key={i} className="fx-rotulo" style={{ left: s.lx, top: s.ly }} title={s.rotulo}>{s.rotulo}</span>
        ))}
        {linhas.map((linha, i) => (
          <div key={i} className="fx-linha">
            {linha.map((e) => (
              <Cartao key={e.id} etapa={e} indice={indice} bloco={bloco} aberta={aberta === e.id}
                destacada={destacados.has(e.id)} apagada={!!filtro && e.status !== filtro} onAbrir={onAbrir} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function Cartao({ etapa, indice, bloco, aberta, destacada, apagada, onAbrir }: {
  etapa: Etapa; indice: Map<string, Onde>; bloco: Bloco; aberta: boolean; destacada: boolean; apagada: boolean; onAbrir: (id: string) => void;
}) {
  const doBloco = new Set(bloco.etapas.map((e) => e.id));
  const saidas = (etapa.proximos ?? []).filter((p) => !doBloco.has(p.id)).map((p) => ({ p, o: indice.get(p.id) }));
  const st = STATUS[etapa.status];
  return (
    <div id={`fx-${etapa.id}`} data-fx={etapa.id}
      className={`fx-cartao${aberta ? " fx-cartao-on" : ""}${destacada ? " fx-cartao-achado" : ""}${apagada ? " fx-cartao-apagado" : ""}`}
      style={{ borderTopColor: COR_QUEM[etapa.quem] }}>
      <button className="fx-cartao-corpo" onClick={() => onAbrir(etapa.id)}>
        <span className="fx-cartao-cab">
          <span className="fx-quem" style={{ background: COR_QUEM[etapa.quem] }}>{etapa.quem}</span>
          <span className="fx-status" title={st.rotulo + (etapa.obs ? ` — ${etapa.obs}` : "")}><span className="fx-ponto" style={{ background: st.cor }} />{etapa.status !== "no-ar" ? st.rotulo : ""}</span>
        </span>
        <b className="fx-cartao-titulo">{etapa.titulo}</b>
        <span className="fx-cartao-texto">{etapa.oque}</span>
      </button>
      {saidas.length > 0 && (
        <span className="fx-saidas">
          {saidas.map(({ p, o }) => (
            <button key={p.id} className="fx-saida" onClick={() => onAbrir(p.id)} style={{ color: o?.setor.cor }}
              title={o ? `${o.setor.nome} › ${o.bloco.nome} › ${o.etapa.titulo}` : p.id}>
              → {o ? (o.bloco === bloco ? "" : o.setor.id === indice.get(etapa.id)?.setor.id ? `${o.bloco.nome}: ` : `${o.setor.nome}: `) : ""}{o?.etapa.titulo ?? p.id}{p.quando ? ` (${p.quando})` : ""}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

// ── Ficha da etapa ───────────────────────────────────────────────────────────
function Ficha({ onde, indice, onAbrir, onFechar }: { onde: Onde; indice: Map<string, Onde>; onAbrir: (id: string) => void; onFechar: () => void }) {
  const { etapa, setor, bloco } = onde;
  const st = STATUS[etapa.status];
  const vemDe = useMemo(() => {
    const r: { o: Onde; quando?: string }[] = [];
    for (const o of indice.values()) for (const p of o.etapa.proximos ?? []) if (p.id === etapa.id) r.push({ o, quando: p.quando });
    return r;
  }, [etapa.id, indice]);
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onFechar]);
  const copiar = () => {
    void navigator.clipboard?.writeText(window.location.href).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 1600); });
  };
  return (
    <aside className="fx-ficha" aria-label={`Etapa: ${etapa.titulo}`}>
      <div className="fx-ficha-cab">
        <span className="fx-ficha-onde" style={{ color: setor.cor }}>{setor.nome} › {bloco.nome}</span>
        <button onClick={onFechar} aria-label="Fechar" className="fx-fechar">×</button>
      </div>
      <h2>{etapa.titulo}</h2>
      <div className="fx-ficha-chips">
        <span className="fx-quem" style={{ background: COR_QUEM[etapa.quem] }}>{etapa.quem}</span>
        <span className="fx-status-chip" style={{ color: st.cor, borderColor: st.cor }}><span className="fx-ponto" style={{ background: st.cor }} />{st.rotulo}</span>
      </div>
      {etapa.obs && <p className="fx-obs">{etapa.obs}</p>}
      <p className="fx-ficha-texto">{etapa.oque}</p>
      <dl>
        <dt>Onde no QS</dt><dd>{etapa.tela}</dd>
      </dl>
      {etapa.regras?.length ? (<><h4>Regras</h4><ul className="fx-regras">{etapa.regras.map((r, i) => <li key={i}>{r}</li>)}</ul></>) : null}
      {vemDe.length > 0 && (<><h4>Vem de</h4><Ligacoes itens={vemDe.map(({ o, quando }) => ({ id: o.etapa.id, o, quando }))} atual={setor} onAbrir={onAbrir} /></>)}
      {etapa.proximos?.length ? (<><h4>Vai para</h4><Ligacoes itens={etapa.proximos.map((p) => ({ id: p.id, o: indice.get(p.id), quando: p.quando }))} atual={setor} onAbrir={onAbrir} /></>) : <><h4>Vai para</h4><p className="fx-fim">Fim do caminho.</p></>}
      {etapa.arquivos?.length ? (<><h4>No código</h4><ul className="fx-arquivos">{etapa.arquivos.map((a) => <li key={a}><code>{a}</code></li>)}</ul></>) : null}
      <button className="fx-copiar" onClick={copiar}>{copiado ? "Link copiado ✓" : "Copiar link desta etapa"}</button>
      <p className="fx-dica">Quer mudar esta etapa? Mande o link pro Bruno com o que deve mudar — o fluxo é atualizado junto com o QS.</p>
    </aside>
  );
}

function Ligacoes({ itens, atual, onAbrir }: { itens: { id: string; o?: Onde; quando?: string }[]; atual: SetorFluxo; onAbrir: (id: string) => void }) {
  return (
    <ul className="fx-ligacoes">
      {itens.map(({ id, o, quando }, i) => (
        <li key={id + i}>
          <button onClick={() => onAbrir(id)} disabled={!o}>
            <span className="fx-ponto" style={{ background: o?.setor.cor ?? "#999" }} />
            <b>{o?.etapa.titulo ?? id}</b>
            {o && o.setor.id !== atual.id && <span className="fx-lig-setor">{o.setor.nome}</span>}
            {quando && <span className="fx-lig-quando">{quando}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
