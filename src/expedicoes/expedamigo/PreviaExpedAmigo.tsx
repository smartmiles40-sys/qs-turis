// src/expedicoes/expedamigo/PreviaExpedAmigo.tsx
// -----------------------------------------------------------------------------
// PRÉVIA DO EXPEDAMIGO DENTRO DO QS (07/12, pedido do Bruno: "a pré-visualização
// feita dentro, com base no sistema do ExpedAmigo, sem precisar acessar as outras
// páginas").
//
// • Desenha a MESMA tela do portal (src/portal/amigo/Amigo.tsx › AreaDoViajante),
//   com os dados montados pelo MESMO código do /amigo (api/_portalCarga.js +
//   api/_portal.js), por uma rota INTERNA: POST /api/expedicoes?acao=amigo-previa
//   com o token da sessão (só quem tem acesso às Expedições).
// • O portal público continua FORA do QS (regra do Bruno, 07/12): nada de /amigo
//   aqui — é só uma tela da expedição pra quem está logado.
// • Somente leitura: não grava nada, nem log de acesso (aoEvento ausente); o botão
//   da inscrição só avisa. "Baixar PDF" funciona (o PDF é gerado no navegador).
// • Fica num <iframe> do mesmo endereço (srcdoc) com os estilos do QS copiados: assim
//   o celular/computador da prévia tem a largura de verdade (os breakpoints do portal
//   valem), o cabeçalho fixo e o "#roteiro" ficam presos na moldura e o tema/zoom do
//   QS não vazam. O React desenha lá dentro por portal (eventos funcionam).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Btn } from "@/components/ui";
import { AreaDoViajante } from "@/portal/amigo/Amigo";
import { PortalRaiz, toast } from "@/portal/ui";
import type { AmigoDados } from "@/portal/api";
import "@/portal/portal.css";
import { chamarRotaExpedicoes } from "../passageiros/dados";
import { avisosDaPrevia, type SituacaoPrevia } from "../lib/appViajante/previaAmigo";

type Resposta = { dados: AmigoDados; situacao: SituacaoPrevia };
type Estado = { tipo: "carregando" } | { tipo: "erro"; msg: string } | { tipo: "ok"; r: Resposta };
export type Dispositivo = "celular" | "computador";

const ESQUELETO = '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0"></body></html>';

/** Copia os estilos do QS (Tailwind + portal.css) pro documento da moldura e acompanha os que chegam depois (chunks). */
function espelharEstilos(destino: Document): () => void {
  const copiados = new WeakMap<Node, Node>();
  const copiar = (n: Node) => {
    if (copiados.has(n)) return;
    let c: Node | null = null;
    if (n instanceof HTMLStyleElement) c = n.cloneNode(true);
    else if (n instanceof HTMLLinkElement && n.rel === "stylesheet") {
      const l = n.cloneNode(true) as HTMLLinkElement;
      l.href = n.href; // absoluto
      c = l;
    }
    if (c) { copiados.set(n, c); destino.head.appendChild(c); }
  };
  document.head.querySelectorAll("style, link[rel='stylesheet']").forEach(copiar);
  const obs = new MutationObserver((ms) => {
    for (const m of ms) {
      m.addedNodes.forEach(copiar);
      // Vite em dev reescreve o <style> do módulo no lugar: refaz a cópia.
      if (m.type === "characterData" || (m.type === "childList" && m.target instanceof HTMLStyleElement)) {
        const st = (m.target instanceof HTMLStyleElement ? m.target : m.target.parentNode) as HTMLStyleElement | null;
        const c = st ? copiados.get(st) : null;
        if (st && c) c.textContent = st.textContent;
      }
    }
  });
  obs.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => obs.disconnect();
}

function Moldura({ largura, altura, titulo, children }: { largura: number | string; altura: number; titulo: string; children: ReactNode }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [corpo, setCorpo] = useState<HTMLElement | null>(null);
  const desligar = useRef<(() => void) | null>(null);
  const preparado = useRef<Document | null>(null);
  const preparar = useCallback(() => {
    const doc = ref.current?.contentDocument;
    if (!doc?.body || preparado.current === doc) return;
    preparado.current = doc;
    desligar.current?.();
    desligar.current = espelharEstilos(doc);
    const h = doc.documentElement;
    h.classList.add("portal-ativo");
    h.style.colorScheme = "light";
    h.style.setProperty("--qs-zoom", "1");
    h.style.setProperty("--qs-zoom-icone", "1");
    // Âncoras da página ("Ver o roteiro", barra de seções): rola dentro da moldura, sem mexer em endereço nenhum.
    doc.addEventListener("click", (e) => {
      const a = (e.target as Element | null)?.closest?.("a[href^='#']") as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      const alvo = doc.getElementById(decodeURIComponent(a.getAttribute("href")!.slice(1)));
      alvo?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    setCorpo(doc.body);
  }, []);
  useEffect(() => {
    // Alguns navegadores já terminaram o srcdoc antes do onLoad ser ligado.
    const d = ref.current?.contentDocument;
    if (d?.readyState === "complete" && d.URL === "about:srcdoc" && d.body) preparar();
    return () => desligar.current?.();
  }, [preparar]);
  return (
    <>
      <iframe ref={ref} title={titulo} srcDoc={ESQUELETO} onLoad={preparar} className="pv-ea__frame"
        style={{ width: largura, height: altura }} />
      {corpo && createPortal(children, corpo)}
    </>
  );
}

export default function PreviaExpedAmigo({ passageiroId, dispositivo: dispInicial = "celular", altura = 700, onAbrirGrande }: {
  passageiroId: string;
  dispositivo?: Dispositivo;
  altura?: number;
  /** Botão "Ampliar" (abre a prévia grande). Ausente = sem o botão. */
  onAbrirGrande?: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ tipo: "carregando" });
  const [dispositivo, setDispositivo] = useState<Dispositivo>(dispInicial);
  const [selecionada, setSelecionada] = useState<string | null>(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let vivo = true;
    setEstado({ tipo: "carregando" });
    chamarRotaExpedicoes<Resposta & { ok: true }>("amigo-previa", { passageiro_id: passageiroId })
      .then((r) => {
        if (!vivo) return;
        setEstado({ tipo: "ok", r: { dados: r.dados, situacao: r.situacao } });
        // Abre direto na viagem (é o que o time quer conferir); o logo volta pra home do viajante.
        setSelecionada(r.dados.expedicoes[0]?.id ?? null);
      })
      .catch((e) => { if (vivo) setEstado({ tipo: "erro", msg: e instanceof Error ? e.message : "Não foi possível montar a prévia." }); });
    return () => { vivo = false; };
  }, [passageiroId, n]);

  const avisos = estado.tipo === "ok" ? avisosDaPrevia(estado.r.situacao) : [];
  const largura = dispositivo === "celular" ? 390 : "100%";

  return (
    <div className="pv-ea">
      <div className="pv-ea__barra">
        <div className="pv-ea__disp" role="group" aria-label="Tamanho da tela">
          <button type="button" aria-pressed={dispositivo === "celular"} onClick={() => setDispositivo("celular")}>Celular</button>
          <button type="button" aria-pressed={dispositivo === "computador"} onClick={() => setDispositivo("computador")}>Computador</button>
        </div>
        <Btn size="sm" variant="ghost" onClick={() => setN((x) => x + 1)} title="Ler de novo do banco">Atualizar</Btn>
        {onAbrirGrande && <Btn size="sm" onClick={onAbrirGrande}>Ampliar</Btn>}
      </div>
      {avisos.length > 0 && (
        <ul className="pv-ea__avisos">
          {avisos.map((a, i) => <li key={i} data-tom={a.tom}>{a.texto}</li>)}
        </ul>
      )}
      <div className={`pv-ea__palco pv-ea__palco--${dispositivo}`}>
        {estado.tipo === "carregando" && <p className="pv-ea__msg" style={{ height: altura }}>Montando a prévia do ExpedAmigo…</p>}
        {estado.tipo === "erro" && <p className="pv-ea__msg" style={{ height: altura }}>Não deu pra montar a prévia: {estado.msg}</p>}
        {estado.tipo === "ok" && (
          <Moldura key={dispositivo} largura={largura} altura={altura} titulo="Prévia do ExpedAmigo (como o viajante vê)">
            <PortalRaiz>
              <AreaDoViajante
                dados={estado.r.dados}
                selecionadaId={selecionada}
                onSelecionar={setSelecionada}
                irParaInscricao={async () => { toast.info("Na prévia o formulário de inscrição não abre — o viajante cai nele pelo portal."); }}
              />
            </PortalRaiz>
          </Moldura>
        )}
      </div>
      <p className="pv-ea__rodape">Prévia só de leitura, dentro do QS: nada é gravado e o acesso não entra no log do portal.</p>
    </div>
  );
}
