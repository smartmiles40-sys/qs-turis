// src/reporteTi/BotaoDireito.tsx
// -----------------------------------------------------------------------------
// BOTÃO DIREITO → "REPORTAR PARA O TI" (Bruno, 09/12/2026), em TODAS as áreas.
//
//   Etapa 1  clicou em "Reportar para o TI" → o menu some e o QS tira o print
//   Etapa 2  janela com o print, nome da tarefa e observação
//   Etapa 3  cria o reporte (qs_reportes_ti) → aparece em #ti e no sino do TI
//
// O menu normal do navegador continua onde ele faz falta: campo de texto,
// texto selecionado, link, imagem — e sempre com Shift + botão direito.
// -----------------------------------------------------------------------------
import { useEffect, useRef, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { ATRIBUTO_FORA_DO_PRINT, tirarPrint } from "./captura";
import { criarReporte, type Prioridade, type TipoReporte } from "./api";
import { TipoEPrioridade } from "./TipoEPrioridade";
import { abrirReportesTi } from "./entrada";
import "./reporteTi.css";

const fora = { [ATRIBUTO_FORA_DO_PRINT]: "" };

/** Onde o menu do navegador é mais útil que o nosso. */
function querMenuNormal(e: MouseEvent): boolean {
  if (e.shiftKey) return true;
  const alvo = e.target as Element | null;
  if (alvo?.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true'], a[href], img, video")) return true;
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().trim().length > 0;
}

/** Em qual área a pessoa está (vai junto no reporte). */
function areaAtual(areaLogada: string | null): string {
  const h = window.location.hash.replace(/^#\/?/, "").split(/[/?]/)[0];
  const porHash: Record<string, string> = { closer: "Closer", gestao: "Gestão", kanban: "Kanban", fluxos: "Fluxos do QS", rel: "Relacionamento", fin: "Financeiro", ops: "Operações", mkt: "Marketing", ti: "Pipeline de Tecnologia" };
  const porArea: Record<string, string> = { comercial: "Comercial", relacionamento: "Relacionamento", financeiro: "Financeiro", operacional: "Operações", marketing: "Marketing" };
  return porHash[h] ?? porArea[areaLogada ?? ""] ?? "QS";
}

type Estado =
  | { fase: "fechado" }
  | { fase: "menu"; x: number; y: number }
  | { fase: "fotografando" }
  | { fase: "form"; print: Blob | null; previa: string | null; area: string; url: string }
  | { fase: "enviado"; semPrint: boolean };

export default function BotaoDireitoReporteTi() {
  const { currentUser, area } = useQsAuth();
  const [st, setSt] = useState<Estado>({ fase: "fechado" });
  const clique = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const abrir = (e: MouseEvent) => {
      // Tela com menu próprio (conversas do WhatsApp, grupos, automações) já tratou: o dela vale.
      if (e.defaultPrevented) return;
      if (querMenuNormal(e)) return;
      if ((e.target as Element | null)?.closest?.(`[${ATRIBUTO_FORA_DO_PRINT}]`)) { e.preventDefault(); return; }
      e.preventDefault();
      clique.current = { x: e.clientX, y: e.clientY };
      setSt({ fase: "menu", x: e.clientX, y: e.clientY });
    };
    window.addEventListener("contextmenu", abrir);
    return () => window.removeEventListener("contextmenu", abrir);
  }, []);

  useEffect(() => {
    if (st.fase !== "menu") return;
    const fechar = () => setSt({ fase: "fechado" });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    const fora = (e: MouseEvent) => { if (!(e.target as Element)?.closest?.(".rti-menu")) fechar(); };
    window.addEventListener("keydown", esc);
    window.addEventListener("mousedown", fora);
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    return () => { window.removeEventListener("keydown", esc); window.removeEventListener("mousedown", fora); window.removeEventListener("scroll", fechar, true); window.removeEventListener("resize", fechar); };
  }, [st.fase]);

  if (!currentUser) return null;

  const reportar = async () => {
    // Etapa 1: o menu some ANTES do print (senão ele sai na foto).
    setSt({ fase: "fotografando" });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const print = await tirarPrint(clique.current);
    setSt({ fase: "form", print, previa: print ? URL.createObjectURL(print) : null, area: areaAtual(area), url: window.location.href });
  };

  if (st.fase === "fechado") return null;

  if (st.fase === "menu") {
    // O QS aplica zoom no <html> (~90%): o clique vem em px da tela, o left/top do menu é em px do zoom.
    const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    const x = Math.min(st.x, window.innerWidth - 250) / zoom, y = Math.min(st.y, window.innerHeight - 140) / zoom;
    return (
      <div className="rti-menu" role="menu" style={{ left: x, top: y }} {...fora}>
        <button role="menuitem" onClick={() => void reportar()} autoFocus>
          <span className="rti-ico" aria-hidden>⚠</span> Reportar para o TI
        </button>
        <button role="menuitem" onClick={() => { setSt({ fase: "fechado" }); abrirReportesTi(); }}>
          <span className="rti-ico" aria-hidden>☰</span> Pipeline de Tecnologia
        </button>
        <span className="rti-dica">Shift + botão direito: menu normal</span>
      </div>
    );
  }

  if (st.fase === "fotografando") {
    // Nada na tela durante a foto (o aviso só aparece se demorar).
    // (sem aviso na tela: o print nativo fotografa a aba inteira e ele sairia junto)
    return null;
  }

  return (
    <div className="rti-fundo" {...fora} onMouseDown={(e) => { if (e.target === e.currentTarget && st.fase === "enviado") setSt({ fase: "fechado" }); }}>
      {st.fase === "form" ? (
        <Formulario st={st} userId={currentUser.id} onFechar={() => { if (st.previa) URL.revokeObjectURL(st.previa); setSt({ fase: "fechado" }); }}
          onEnviado={(semPrint) => { if (st.previa) URL.revokeObjectURL(st.previa); setSt({ fase: "enviado", semPrint }); }} />
      ) : (
        <div className="rti-janela rti-ok" role="dialog" aria-label="Reporte enviado">
          <div className="rti-ok-ico" aria-hidden>✓</div>
          <h2>Reporte enviado pro TI</h2>
          <p>Entrou na Pipeline de Tecnologia. O sino avisa quando estiver pronto pra você testar.{st.semPrint ? " (O print não foi junto — se precisar, descreva bem na observação.)" : ""}</p>
          <div className="rti-botoes">
            <button className="rti-sec" onClick={() => { setSt({ fase: "fechado" }); abrirReportesTi(); }}>Ver na pipeline</button>
            <button className="rti-pri" onClick={() => setSt({ fase: "fechado" })} autoFocus>Fechar</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Formulario({ st, userId, onFechar, onEnviado }: {
  st: Extract<Estado, { fase: "form" }>; userId: string; onFechar: () => void; onEnviado: (semPrint: boolean) => void;
}) {
  const [titulo, setTitulo] = useState("");
  const [obs, setObs] = useState("");
  const [comPrint, setComPrint] = useState(!!st.print);
  const [tipo, setTipo] = useState<TipoReporte>("erro");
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
      const r = await criarReporte(userId, { titulo, observacao: obs, print: comPrint ? st.print : null, area: st.area, url: st.url, tipo, prioridade });
      onEnviado(comPrint && r.semPrint);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu pra enviar.");
      setEnviando(false);
    }
  };

  return (
    <form className="rti-janela" role="dialog" aria-label="Reportar para o TI" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
      <div className="rti-cab">
        <h2>Reportar para o TI</h2>
        <button type="button" className="rti-x" onClick={onFechar} aria-label="Fechar" disabled={enviando}>×</button>
      </div>
      <p className="rti-onde">{st.area} · o print e o endereço da tela vão junto</p>

      {st.previa ? (
        <div className={`rti-previa${comPrint ? "" : " rti-previa-off"}`}>
          <img src={st.previa} alt="Print da tela que vai junto" />
        </div>
      ) : (
        <p className="rti-semprint">Sem print (o Chrome não recebeu o "Permitir", ou a tela é pesada demais pra fotografar sem ele). Descreva bem o que aconteceu.</p>
      )}
      {st.previa && (
        <label className="rti-check">
          <input type="checkbox" checked={comPrint} onChange={(e) => setComPrint(e.target.checked)} /> Mandar o print junto
        </label>
      )}

      <TipoEPrioridade tipo={tipo} setTipo={setTipo} prioridade={prioridade} setPrioridade={setPrioridade} />
      <label className="rti-campo">
        <span>Nome da tarefa *</span>
        <input value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={200} autoFocus
          placeholder="Ex.: Botão de salvar não faz nada na ficha do cliente" />
      </label>
      <label className="rti-campo">
        <span>Observação</span>
        <textarea value={obs} onChange={(e) => setObs(e.target.value)} maxLength={4000} rows={4}
          placeholder="O que você fez, o que esperava e o que aconteceu. Qual cliente/lead, se tiver." />
      </label>
      {erro && <p className="rti-erro">{erro}</p>}
      <div className="rti-botoes">
        <button type="button" className="rti-sec" onClick={onFechar} disabled={enviando}>Cancelar</button>
        <button type="submit" className="rti-pri" disabled={!ok}>{enviando ? "Enviando…" : "Enviar pro TI"}</button>
      </div>
    </form>
  );
}
