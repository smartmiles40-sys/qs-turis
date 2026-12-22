// Painel "Trocar de área" (22/12/2026, prévia aprovada pelo Everton): no lugar
// da listinha do seletor, um painel ao lado do menu com as áreas em cards,
// agrupadas, com busca e teclado (↑ ↓ Enter; o Esc e o clique fora fecham pelo
// useFora do AppShell). Só visual: quem vê cada área e o que acontece ao
// clicar continuam vindo do AppShell, iguais a antes.
import { useMemo, useState, type ReactNode } from "react";
import { SimboloAP } from "@/components/ui/Marca";

export type GrupoArea = "Gestão" | "Comercial" | "Back-office" | "Crescimento e suporte" | "Outros";
const ORDEM: GrupoArea[] = ["Gestão", "Comercial", "Back-office", "Crescimento e suporte", "Outros"];

export interface OpcaoArea {
  id: string;
  grupo: GrupoArea;
  nome: string;
  sub: string;
  /** Fundo do quadradinho do ícone (cor da área). */
  cor: string;
  icone: ReactNode;
  atual?: boolean;
  onClick: () => void;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export default function PainelAreas({ opcoes, subtitulo, onFechar }: { opcoes: OpcaoArea[]; subtitulo: string; onFechar: () => void }) {
  const [busca, setBusca] = useState("");
  // Começa na área em que a pessoa está (na ordem da tela).
  const [foco, setFoco] = useState(() => Math.max(0, ORDEM.flatMap((g) => opcoes.filter((o) => o.grupo === g)).findIndex((o) => o.atual)));
  const visiveis = useMemo(() => {
    const q = norm(busca.trim());
    return q ? opcoes.filter((o) => norm(`${o.nome} ${o.sub}`).includes(q)) : opcoes;
  }, [busca, opcoes]);
  // Ordem da tela (por grupo): é nela que as setas andam.
  const lista = ORDEM.flatMap((g) => visiveis.filter((o) => o.grupo === g));
  const idx = Math.min(foco, Math.max(lista.length - 1, 0));

  const teclas = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); setFoco((idx + 1) % Math.max(lista.length, 1)); }
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); setFoco((idx - 1 + lista.length) % Math.max(lista.length, 1)); }
    else if (e.key === "Enter" && lista[idx]) { e.preventDefault(); lista[idx].onClick(); }
  };

  return (
    <>
      <div className="ap-areas__scrim" onClick={onFechar} aria-hidden />
      <div className="ap-areas" role="dialog" aria-label="Trocar de área" onKeyDown={teclas}>
        <div className="ap-areas__topo">
          <SimboloAP tam={30} />
          <div style={{ minWidth: 0 }}>
            <h2 className="ap-areas__titulo">Trocar de área</h2>
            <p className="ap-areas__sub">{subtitulo}</p>
          </div>
          <label className="ap-areas__busca">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input autoFocus value={busca} placeholder="Buscar área…" aria-label="Buscar área"
              onChange={(e) => { setBusca(e.target.value); setFoco(0); }} />
          </label>
        </div>

        {lista.length === 0 && <p className="ap-areas__vazio">Nenhuma área com “{busca}”.</p>}
        {ORDEM.map((g) => {
          const doGrupo = lista.filter((o) => o.grupo === g);
          if (!doGrupo.length) return null;
          return (
            <div key={g}>
              <div className="ap-areas__g">{g}</div>
              <div className="ap-areas__grade">
                {doGrupo.map((o) => {
                  const i = lista.indexOf(o);
                  return (
                    <button key={o.id} type="button" onClick={o.onClick} onMouseEnter={() => setFoco(i)}
                      className={`ap-area${o.atual ? " ap-area--atual" : ""}${i === idx ? " ap-area--foco" : ""}`}
                      style={{ ["--c" as string]: o.cor.startsWith("linear") ? "#534CD2" : o.cor }} aria-current={o.atual ? "true" : undefined}>
                      <span className="ap-area__ic" style={{ background: o.cor }} aria-hidden>{o.icone}</span>
                      <span style={{ minWidth: 0 }}>
                        <b className="ap-area__nome">{o.nome}</b>
                        <span className="ap-area__sub">{o.sub}</span>
                        {o.atual && <span className="ap-area__selo">✓ Você está aqui</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        <div className="ap-areas__rod">
          <span>↑ ↓ para escolher · Enter para abrir · Esc para fechar</span>
          <span>Agente Pro Enterprise</span>
        </div>
      </div>
    </>
  );
}
