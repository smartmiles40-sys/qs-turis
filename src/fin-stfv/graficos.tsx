// src/fin-stfv/graficos.tsx
// -----------------------------------------------------------------------------
// Gráficos do painel (SVG puro, sem biblioteca). Regras: marcas finas, ponta de
// barra arredondada (4px) presa na base, linha de 2px, 2px de respiro entre
// barras, grade recessiva, um eixo só, tooltip no hover. Cores: receitas e
// despesas validadas para daltonismo (claro e escuro) em --stfv-rec/--stfv-desp.
// -----------------------------------------------------------------------------
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { brl } from "./fmt";

export const GRAF_CSS = `
:root { --stfv-rec: #0E9384; --stfv-desp: #E25C33; --stfv-saldo: #334155; --stfv-saldo-area: rgba(51,65,85,.08); --stfv-grade: rgba(15,23,42,.07); }
html.dark { --stfv-rec: #0FA394; --stfv-desp: #E8693F; --stfv-saldo: #CBD5E1; --stfv-saldo-area: rgba(203,213,225,.08); --stfv-grade: rgba(255,255,255,.07); }
.stfv-tip { position: absolute; pointer-events: none; z-index: 20; background: var(--card); border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.12); padding: 8px 10px; font-size: 12px; color: var(--ink); white-space: nowrap; transform: translate(-50%, calc(-100% - 10px)); }
.stfv-tip b { font-variant-numeric: tabular-nums; }
.stfv-leg { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12px; color: var(--ink2); }
.stfv-leg i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; vertical-align: -1px; }
`;

/** "R$ 12,3 mil" / "R$ 1,2 mi" para eixos e rótulos curtos. */
export function curto(v: number): string {
  const a = Math.abs(v), s = v < 0 ? "-" : "";
  if (a >= 1e6) return `${s}R$ ${(a / 1e6).toFixed(1).replace(".", ",")} mi`;
  if (a >= 1e3) return `${s}R$ ${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1).replace(".", ",")} mil`;
  return `${s}R$ ${a.toFixed(0)}`;
}

function useLargura<T extends HTMLElement>(): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(600);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Escala "redonda" para a grade (0, 25 mil, 50 mil…). */
function ticks(min: number, max: number, n = 4): number[] {
  const span = Math.max(1, max - min);
  const passo0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(passo0));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= passo0) ?? passo0;
  const ini = Math.floor(min / passo) * passo;
  const out: number[] = [];
  for (let v = ini; v <= max + passo * 0.001; v += passo) out.push(Math.round(v * 100) / 100);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + passo);
  return out;
}

// ── Linha com área (saldo) ───────────────────────────────────────────────────
export interface PontoLinha { rot: string; v: number; projetado?: boolean; extra?: ReactNode }
export function GraficoLinha({ pontos, altura = 220, marco, rotuloMarco = "hoje" }: { pontos: PontoLinha[]; altura?: number; marco?: number; rotuloMarco?: string }) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (!pontos.length) return null;
  const pad = { t: 12, r: 12, b: 26, l: 64 };
  const vals = pontos.map((p) => p.v);
  const tk = ticks(Math.min(0, ...vals), Math.max(...vals, 1));
  const y0 = tk[0], y1 = tk[tk.length - 1];
  const iw = w - pad.l - pad.r, ih = altura - pad.t - pad.b;
  const x = (i: number) => pad.l + (pontos.length === 1 ? iw / 2 : (i / (pontos.length - 1)) * iw);
  const y = (v: number) => pad.t + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const linha = (de: number, ate: number) => pontos.slice(de, ate + 1).map((p, k) => `${k ? "L" : "M"}${x(de + k).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const corte = marco ?? pontos.length - 1;
  const area = `${linha(0, pontos.length - 1)}L${x(pontos.length - 1)},${y(Math.max(0, y0))}L${x(0)},${y(Math.max(0, y0))}Z`;
  const passoRot = Math.max(1, Math.ceil(pontos.length / Math.max(2, Math.floor(iw / 70))));
  return (
    <div ref={ref} style={{ position: "relative", width: "100%", minWidth: 0, overflow: "hidden" }}>
      <svg width={w} height={altura} style={{ display: "block" }} role="img" aria-label="Gráfico de linha do saldo"
        onMouseMove={(e) => { const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / iw) * (pontos.length - 1)); setHover(Math.max(0, Math.min(pontos.length - 1, i))); }}
        onMouseLeave={() => setHover(null)}>
        {tk.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--line)" : "var(--stfv-grade)"} strokeWidth={1} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ink3)">{curto(t)}</text>
          </g>
        ))}
        <path d={area} fill="var(--stfv-saldo-area)" />
        <path d={linha(0, corte)} fill="none" stroke="var(--stfv-saldo)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {corte < pontos.length - 1 && <path d={linha(corte, pontos.length - 1)} fill="none" stroke="var(--stfv-saldo)" strokeWidth={2} strokeDasharray="5 5" strokeLinecap="round" />}
        {marco != null && (
          <g>
            <line x1={x(marco)} x2={x(marco)} y1={pad.t} y2={pad.t + ih} stroke="var(--ink3)" strokeWidth={1} strokeDasharray="2 3" />
            <text x={x(marco) + 4} y={pad.t + 10} fontSize={11} fill="var(--ink3)">{rotuloMarco}</text>
          </g>
        )}
        {pontos.map((p, i) => ((i % passoRot === 0 && pontos.length - 1 - i >= passoRot * 0.6) || i === pontos.length - 1) && (
          <text key={i} x={x(i)} y={altura - 8} textAnchor={i === pontos.length - 1 ? "end" : i === 0 ? "start" : "middle"} fontSize={11} fill="var(--ink3)">{p.rot}</text>
        ))}
        {hover != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--ink2)" strokeWidth={1} />
            <circle cx={x(hover)} cy={y(pontos[hover].v)} r={5} fill="var(--stfv-saldo)" stroke="var(--card)" strokeWidth={2} />
          </g>
        )}
      </svg>
      {hover != null && (
        <div className="stfv-tip" style={{ left: x(hover), top: y(pontos[hover].v) }}>
          <div style={{ color: "var(--ink3)" }}>{pontos[hover].rot}{pontos[hover].projetado ? " · projeção" : ""}</div>
          <b>R$ {brl(pontos[hover].v)}</b>{pontos[hover].extra}
        </div>
      )}
    </div>
  );
}

// ── Barras agrupadas por mês (receitas × despesas) ───────────────────────────
export interface GrupoBarra { rot: string; rec: number; desp: number }
export function BarrasMes({ grupos, altura = 240 }: { grupos: GrupoBarra[]; altura?: number }) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { t: 12, r: 8, b: 26, l: 64 };
  const tk = ticks(0, Math.max(1, ...grupos.flatMap((g) => [g.rec, g.desp])));
  const y1 = tk[tk.length - 1];
  const iw = w - pad.l - pad.r, ih = altura - pad.t - pad.b;
  const slot = iw / Math.max(1, grupos.length);
  const bw = Math.max(4, Math.min(22, (slot - 14) / 2));
  const y = (v: number) => pad.t + ih - (v / (y1 || 1)) * ih;
  const barra = (cx: number, v: number, cor: string) => {
    const h = Math.max(0, pad.t + ih - y(v));
    if (h < 0.5) return null;
    const r = Math.min(4, h, bw / 2), x0 = cx, yb = pad.t + ih, yt = yb - h;
    return <path d={`M${x0},${yb}V${yt + r}Q${x0},${yt} ${x0 + r},${yt}H${x0 + bw - r}Q${x0 + bw},${yt} ${x0 + bw},${yt + r}V${yb}Z`} fill={cor} />;
  };
  return (
    <div ref={ref} style={{ position: "relative", width: "100%", minWidth: 0, overflow: "hidden" }}>
      <svg width={w} height={altura} style={{ display: "block" }} role="img" aria-label="Receitas e despesas por mês" onMouseLeave={() => setHover(null)}>
        {tk.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--line)" : "var(--stfv-grade)"} />
            <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ink3)">{curto(t)}</text>
          </g>
        ))}
        {grupos.map((g, i) => {
          const cx = pad.l + slot * i + slot / 2;
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill={hover === i ? "var(--stfv-grade)" : "transparent"} />
              {barra(cx - bw - 1, g.rec, "var(--stfv-rec)")}
              {barra(cx + 1, g.desp, "var(--stfv-desp)")}
              <text x={cx} y={altura - 8} textAnchor="middle" fontSize={11} fill="var(--ink3)">{g.rot}</text>
            </g>
          );
        })}
      </svg>
      {hover != null && (
        <div className="stfv-tip" style={{ left: pad.l + slot * hover + slot / 2, top: y(Math.max(grupos[hover].rec, grupos[hover].desp)) }}>
          <div style={{ color: "var(--ink3)", marginBottom: 2 }}>{grupos[hover].rot}</div>
          <div><i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "var(--stfv-rec)", marginRight: 6 }} />Receitas <b>R$ {brl(grupos[hover].rec)}</b></div>
          <div><i style={{ display: "inline-block", width: 8, height: 8, borderRadius: 2, background: "var(--stfv-desp)", marginRight: 6 }} />Despesas <b>R$ {brl(grupos[hover].desp)}</b></div>
          <div style={{ marginTop: 2 }}>Resultado <b style={{ color: grupos[hover].rec - grupos[hover].desp < 0 ? "var(--err-ink)" : undefined }}>R$ {brl(grupos[hover].rec - grupos[hover].desp)}</b></div>
        </div>
      )}
    </div>
  );
}

// ── Barras horizontais (ranking) ─────────────────────────────────────────────
export function BarrasH({ itens, cor, total }: { itens: { nome: string; valor: number }[]; cor: string; total: number }) {
  const max = Math.max(1, ...itens.map((i) => i.valor));
  return (
    <div style={{ display: "grid", gap: 10 }}>
      {itens.map((i) => (
        <div key={i.nome} title={`${i.nome}: R$ ${brl(i.valor)}`}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 12.5, marginBottom: 4 }}>
            <span style={{ color: "var(--ink2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{i.nome}</span>
            <span style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}><b>{curto(i.valor)}</b> <span style={{ color: "var(--ink3)" }}>{total ? Math.round((i.valor / total) * 100) : 0}%</span></span>
          </div>
          <div style={{ height: 8, borderRadius: 4, background: "var(--stfv-grade)" }}>
            <div style={{ height: 8, width: `${(i.valor / max) * 100}%`, borderRadius: 4, background: cor }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Mini linha (sparkline) para os cartões. */
export function Sparkline({ valores, cor = "var(--stfv-saldo)", w = 120, h = 36 }: { valores: number[]; cor?: string; w?: number; h?: number }) {
  if (valores.length < 2) return null;
  const min = Math.min(...valores), max = Math.max(...valores), span = max - min || 1;
  const d = valores.map((v, i) => `${i ? "L" : "M"}${((i / (valores.length - 1)) * (w - 4) + 2).toFixed(1)},${(h - 3 - ((v - min) / span) * (h - 6)).toFixed(1)}`).join("");
  return <svg width={w} height={h} aria-hidden><path d={d} fill="none" stroke={cor} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

/** Barra de progresso fina (realizado / previsto). */
export function Progresso({ valor, total, cor }: { valor: number; total: number; cor: string }) {
  const p = total > 0 ? Math.min(100, (valor / total) * 100) : 0;
  return (
    <div style={{ height: 6, borderRadius: 3, background: "var(--stfv-grade)", overflow: "hidden" }} role="progressbar" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100}>
      <div style={{ height: 6, width: `${p}%`, background: cor, borderRadius: 3 }} />
    </div>
  );
}
