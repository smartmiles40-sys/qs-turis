// src/gestao/MapaVivo.tsx
// -----------------------------------------------------------------------------
// MAPA VIVO (Everton, 24/12/2026) — 1ª tela da Gestão. De onde vem → quem
// trabalha → para onde vai, com os pontilhados correndo, o batimento da última
// hora, a jornada de hoje e um cartão por robô. Atualiza sozinho a cada minuto.
// Regras em ./mapaVivoRegras, leituras em ./mapaVivoDados.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./mapaVivo.css";
import {
  GRUPOS, LIGACOES, ROBOS, SAIDAS, haQuanto, situacao, integracoesFora,
  type Estado, type IdDestino, type IdFonte, type IdGrupo, type Situacao,
} from "./mapaVivoRegras";
import { carregarMapa, type DadosMapa } from "./mapaVivoDados";

const FONTES: { id: IdFonte; nome: string; d: string; cor: string; ico: string }[] = [
  { id: "instagram", nome: "Instagram", d: "DMs, comentários, bio e live", cor: "#E1306C", ico: "◎" },
  { id: "whatsapp", nome: "WhatsApp", d: "API oficial e números do time", cor: "#25D366", ico: "✆" },
  { id: "site", nome: "Site e LPs", d: "formulários e autoagendamento", cor: "#0147FF", ico: "⌂" },
  { id: "trafego", nome: "Tráfego Meta", d: "campanhas com UTM", cor: "#1877F2", ico: "◆" },
  { id: "indicacao", nome: "Indicação", d: "cliente indica", cor: "#F5B400", ico: "★" },
  { id: "google", nome: "Google", d: "busca e links rastreados", cor: "#4285F4", ico: "G" },
  { id: "relogio", nome: "Relógio", d: "rotinas que rodaram na última hora", cor: "#2F3B52", ico: "⏱" },
  { id: "sistemas", nome: "Sistemas", d: "Bitrix, resgate e outros", cor: "#7A5AF8", ico: "⇄" },
];
const DESTINOS: { id: IdDestino; nome: string; d: string; cor: string; ico: string }[] = [
  { id: "card", nome: "Card no Agente Pro", d: "lead, negócio e viagem", cor: "#0147FF", ico: "▦" },
  { id: "wacliente", nome: "WhatsApp do cliente", d: "resposta, lembrete, Pix", cor: "#25D366", ico: "✆" },
  { id: "fin", nome: "Financeiro", d: "a receber, baixa, comissão", cor: "#12A18A", ico: "$" },
  { id: "portal", nome: "Portal do Viajante", d: "roteiro, documentos, voos", cor: "#F5821F", ico: "✈" },
  { id: "bitrix", nome: "Bitrix", d: "card, comentários, gravação", cor: "#7A5AF8", ico: "⇄" },
  { id: "meta", nome: "Meta Ads", d: "conversões e travas de verba", cor: "#1877F2", ico: "◆" },
  { id: "time", nome: "Time", d: "sino e alarmes da gestão", cor: "#E5484D", ico: "●" },
  { id: "email", nome: "E-mail", d: "campanhas e reservas", cor: "#586274", ico: "✉" },
];

const CLASSE: Record<Estado, string> = { ok: "", atencao: "w", parado: "x", aguardando: "o", quieto: "o", fora: "o" };
const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("pt-BR"));

export default function MapaVivo() {
  const [dados, setDados] = useState<DadosMapa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  const [filtro, setFiltro] = useState<IdGrupo | null>(null);

  const ler = useCallback(() => {
    carregarMapa().then((d) => { setDados(d); setErro(null); setAgora(Date.now()); })
      .catch((e: unknown) => setErro(e instanceof Error ? e.message : "não carregou"));
  }, []);
  useEffect(() => {
    ler();
    const a = window.setInterval(ler, 60_000);
    const b = window.setInterval(() => setAgora(Date.now()), 2_000);
    return () => { window.clearInterval(a); window.clearInterval(b); };
  }, [ler]);

  const sits = useMemo(() => {
    const m = new Map<string, Situacao>();
    if (dados) ROBOS.forEach((r) => m.set(r.id, situacao(r, dados.leituras, agora)));
    return m;
  }, [dados, agora]);
  const conta = (e: Estado[]) => ROBOS.filter((r) => e.includes(sits.get(r.id)?.estado ?? "aguardando")).length;
  const ok = conta(["ok"]), atencao = conta(["atencao"]), parados = conta(["parado"]);
  const vivos = ROBOS.filter((r) => r.sinal.tipo !== "fora").length;

  // A linha só apaga quando o grupo inteiro está parado (sem batida ainda = vivo: o sistema está rodando).
  const grupoVivo = useCallback((g: IdGrupo) => !ROBOS.filter((r) => r.grupo === g && r.sinal.tipo === "batida").every((r) => sits.get(r.id)?.estado === "parado") || !ROBOS.some((r) => r.grupo === g && r.sinal.tipo === "batida"), [sits]);
  const j = dados?.jornada;
  const fora = dados ? integracoesFora(dados.leituras) : [];

  return (
    <div className="mv">
      <div className="mv-fundo" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="mv-top">
          <div className={`mv-check ${atencao + parados ? "w" : ""}`} aria-hidden>{atencao + parados ? "!" : "✓"}</div>
          <div>
            <div className="mv-live"><i />Ao vivo · <Relogio /></div>
            <h1>{atencao + parados ? "Agente Pro em operação, com pontos de atenção" : "Agente Pro em operação"}</h1>
            <div className="mv-sub">{ROBOS.length} robôs trabalhando sozinhos, do primeiro "oi" no Instagram até a pesquisa depois da viagem.</div>
          </div>
          <div className="mv-kpis">
            <div className="mv-kpi"><b style={{ color: "var(--mv-ok)" }}>{dados ? ok : "—"}</b><span>funcionando</span></div>
            <div className="mv-kpi"><b style={{ color: "var(--mv-warn)" }}>{dados ? atencao : "—"}</b><span>atenção</span></div>
            <div className="mv-kpi"><b style={{ color: parados ? "var(--mv-err)" : undefined }}>{dados ? parados : "—"}</b><span>parados</span></div>
            <div className="mv-kpi"><b>{fmt(dados?.acoesHora)}</b><span>ações na última hora</span></div>
          </div>
        </div>
        {erro && <p className="mv-nota" role="alert">Não carregou: {erro}</p>}
        {fora.length > 0 && (
          <div className="mv-alarme" role="alert">
            <b>{fora.length === 1 ? "Integração parada" : `${fora.length} integrações paradas`}: pode custar venda</b>
            {fora.map((x) => (
              <div key={x.id} className="mv-alarme-i">
                <span className="n">{x.nome}</span>
                <span>{x.impacto}</span>
                <span className="q">{x.desde ? `fora ${haQuanto(x.desde, agora)}` : "fora"}{x.erro ? ` · ${x.erro}` : ""}</span>
              </div>
            ))}
            <small>O time de gestão e o Financeiro já foram avisados no sino. Some daqui sozinho quando voltar.</small>
          </div>
        )}

        <Batimento porMinuto={dados?.porMinuto} lidoEm={dados?.lidoEm} agora={agora} />

        <Mapa dados={dados} grupoVivo={grupoVivo} sits={sits} filtro={filtro} onFiltro={setFiltro} />

        <div className="mv-sec">Jornada de hoje</div>
        <div className="mv-card mv-steps">
          <Passo k="Lead chega" n={j?.leads} s={j?.canalTop ?? "entradas de hoje"} />
          <Passo k="IA e SDR" n={j?.mensagens} s="mensagens enviadas" />
          <Passo k="Reunião" n={j?.reunioes} s={`agendadas · ${fmt(j?.realizadas)} realizadas`} />
          <Passo k="Venda" n={j?.vendas} s={`fechadas · ${fmt(j?.contratos)} contratos enviados`} />
          <Passo k="Dinheiro" n={j?.pagos} s="pagamentos reconhecidos" />
          <Passo k="Viagem" n={j?.emViagem} s="viagens acontecendo agora" />
          <Passo k="Pós-viagem" n={j?.recompras} s="oportunidades de recompra" />
        </div>

        <div className="mv-sec" style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span>Robôs{filtro ? ` · ${GRUPOS.find((g) => g.id === filtro)?.nome}` : ""}</span>
          {filtro && <button type="button" className="mv-nota" style={{ background: "none", border: 0, cursor: "pointer", textDecoration: "underline" }} onClick={() => setFiltro(null)}>ver todos</button>}
        </div>
        <div className="mv-robots">
          {ROBOS.filter((r) => !filtro || r.grupo === filtro).map((r) => {
            const s = sits.get(r.id);
            return (
              <div key={r.id} className="mv-card mv-rb">
                <div className="t"><span>{r.nome}</span><span className={`mv-tag ${CLASSE[s?.estado ?? "aguardando"]}`}>{dados ? s?.rotulo : "…"}</span></div>
                <div className="d">{r.o_que}</div>
                <Ciclo r={r} s={s} agora={agora} />
                <div className="f"><span>{r.frequencia}</span><span>{s?.ultima ? `última vez ${haQuanto(s.ultima, agora)}` : r.sinal.tipo === "fora" ? "" : "—"}</span></div>
              </div>
            );
          })}
        </div>
        <p className="mv-nota">
          {vivos} robôs mandam sinal para este painel; os do Financeiro rodam no banco do Financeiro. "Aguardando 1ª batida" some sozinho na próxima rodada de cada um.
          Atualiza a cada minuto{dados ? ` · lido ${haQuanto(new Date(dados.lidoEm).toISOString(), agora)}` : ""}.
        </p>
      </div>
    </div>
  );
}

/** Barra do ciclo: quanto da rodada já passou desde a última batida (enche e recomeça). */
function Ciclo({ r, s, agora }: { r: (typeof ROBOS)[number]; s?: Situacao; agora: number }) {
  const cada = r.sinal.tipo === "batida" ? r.sinal.cadaMs : 0;
  const t = s?.ultima ? Date.parse(s.ultima) : NaN;
  const pct = cada && Number.isFinite(t) ? Math.min(100, ((agora - t) / cada) * 100) : 0;
  const cls = s?.estado === "ok" ? "" : s?.estado === "atencao" ? "w" : s?.estado === "parado" ? "x" : "o";
  return <div className={`mv-ciclo ${cls}`} aria-hidden><i style={{ width: `${s?.estado === "ok" && r.sinal.tipo !== "batida" ? 100 : pct}%` }} /></div>;
}

function Relogio() {
  const [t, setT] = useState(() => new Date());
  useEffect(() => { const i = window.setInterval(() => setT(new Date()), 1000); return () => window.clearInterval(i); }, []);
  return <span style={{ fontVariantNumeric: "tabular-nums" }}>{t.toLocaleTimeString("pt-BR")}</span>;
}

function Passo({ k, n, s }: { k: string; n: number | null | undefined; s: string }) {
  return <div className="mv-step"><div className="k">{k}</div><b>{fmt(n)}</b><span>{s}</span></div>;
}

function Batimento({ porMinuto, lidoEm, agora }: { porMinuto?: number[]; lidoEm?: number; agora: number }) {
  const max = Math.max(1, ...(porMinuto ?? [0]));
  return (
    <div className="mv-card mv-beat">
      <div className="h"><span><b>Batimento do relógio</b> · um traço por minuto da última hora (robôs, mensagens e leads)</span>
        <span>{lidoEm ? `última leitura ${haQuanto(new Date(lidoEm).toISOString(), agora)}` : "lendo…"}</span></div>
      <div className="mv-ticks" role="img" aria-label="Movimento por minuto na última hora">
        {(porMinuto ?? Array.from({ length: 60 }, () => 0)).map((v, i) => (
          <i key={i} className={v ? "" : "z"} style={{ height: `${v ? 40 + (v / max) * 60 : 30}%` }} title={`${v} no minuto`} />
        ))}
        <span className="mv-scan" aria-hidden />
      </div>
    </div>
  );
}

function Mapa({ dados, grupoVivo, sits, filtro, onFiltro }: {
  dados: DadosMapa | null; grupoVivo: (g: IdGrupo) => boolean; sits: Map<string, Situacao>;
  filtro: IdGrupo | null; onFiltro: (g: IdGrupo | null) => void;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const [linhas, setLinhas] = useState<{ d: string; vivo: boolean }[]>([]);
  const [tam, setTam] = useState({ w: 0, h: 0 });

  const desenhar = useCallback(() => {
    const el = caixa.current;
    if (!el) return;
    const m = el.getBoundingClientRect();
    // O Agente Pro aplica zoom na página (--qs-zoom): o retângulo da tela vem com zoom e o SVG desenha sem.
    const k = m.width ? el.offsetWidth / m.width : 1;
    const pos = (id: string) => el.querySelector(`[data-k="${id}"]`)?.getBoundingClientRect();
    const curva = (a?: DOMRect, b?: DOMRect) => {
      if (!a || !b) return null;
      const x1 = (a.right - m.left) * k + el.scrollLeft, y1 = (a.top + a.height / 2 - m.top) * k;
      const x2 = (b.left - m.left) * k + el.scrollLeft, y2 = (b.top + b.height / 2 - m.top) * k, cx = (x1 + x2) / 2;
      return `M${x1},${y1} C${cx},${y1} ${cx},${y2} ${x2},${y2}`;
    };
    const ls: { d: string; vivo: boolean }[] = [];
    LIGACOES.forEach(([f, g]) => { const d = curva(pos(`f-${f}`), pos(`g-${g}`)); if (d) ls.push({ d, vivo: grupoVivo(g) }); });
    SAIDAS.forEach(([g, s]) => { const d = curva(pos(`g-${g}`), pos(`s-${s}`)); if (d) ls.push({ d, vivo: grupoVivo(g) }); });
    setLinhas(ls);
    setTam({ w: el.scrollWidth, h: el.scrollHeight });
  }, [dados, grupoVivo]);

  useLayoutEffect(() => { desenhar(); }, [desenhar]);
  useEffect(() => {
    const ro = new ResizeObserver(() => desenhar());
    if (caixa.current) ro.observe(caixa.current);
    return () => ro.disconnect();
  }, [desenhar]);

  return (
    <div className="mv-card mv-map" ref={caixa}>
      <svg className="mv-wires" width={tam.w} height={tam.h} aria-hidden>
        {linhas.map((l, i) => (
          <g key={i}>
            <path className="mv-wire" d={l.d} />
            <path className={`mv-flow ${l.vivo ? "" : "off"}`} d={l.d} style={{ animationDelay: `-${(i * 0.17) % 1.2}s` }} />
            {l.vivo && <circle className="mv-pt" r={3.2}><animateMotion dur={`${2.2 + (i % 5) * 0.5}s`} begin={`-${(i * 0.37).toFixed(2)}s`} repeatCount="indefinite" path={l.d} /></circle>}
          </g>
        ))}
      </svg>
      <div className="mv-cols">
        <div>
          <div className="mv-colh">De onde vem · últimas 24 h</div>
          {FONTES.map((f) => (
            <div key={f.id} className="mv-node" data-k={`f-${f.id}`}>
              <div className="t"><span className="mv-ico" style={{ background: f.cor }}>{f.ico}</span>{f.nome}</div>
              <div className="d">{f.d}</div>
              <span className="n">{dados ? fmt(dados.fontes[f.id] ?? 0) : "…"}</span>
            </div>
          ))}
        </div>
        <div>
          <div className="mv-colh" style={{ textAlign: "center" }}>Quem trabalha</div>
          {GRUPOS.filter((g) => g.noMapa).map((g) => {
            const rs = ROBOS.filter((r) => r.grupo === g.id);
            const est = rs.map((r) => sits.get(r.id)?.estado ?? "aguardando");
            const bons = est.filter((e) => e === "ok" || e === "fora").length;
            const ruim = est.some((e) => e === "atencao" || e === "parado");
            return (
              <button key={g.id} type="button" className="mv-grp" data-k={`g-${g.id}`} aria-pressed={filtro === g.id}
                onClick={() => onFiltro(filtro === g.id ? null : g.id)} title="Ver os robôs deste grupo">
                <div className="t">{g.nome}<small className={ruim ? "w" : ""}>{dados ? `${bons}/${rs.length}` : "…"}</small></div>
                <div className="mv-dots">{est.map((e, i) => <i key={i} className={CLASSE[e]} />)}</div>
                <div className="d">{g.o_que}</div>
              </button>
            );
          })}
        </div>
        <div>
          <div className="mv-colh">Para onde vai</div>
          {DESTINOS.map((s) => (
            <div key={s.id} className="mv-node" data-k={`s-${s.id}`}>
              <div className="t"><span className="mv-ico" style={{ background: s.cor }}>{s.ico}</span>{s.nome}</div>
              <div className="d">{s.d}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
