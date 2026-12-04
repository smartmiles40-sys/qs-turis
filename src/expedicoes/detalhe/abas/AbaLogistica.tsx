// src/expedicoes/detalhe/abas/AbaLogistica.tsx
// -----------------------------------------------------------------------------
// ABA "LOGÍSTICA" DO COCKPIT (redesign 29/10, spec §3.2). Junta 4 abas antigas:
//   • Hospedagem e rooming  (era "Rooming")      → 04/12: rooming em passo a passo
//     (RoomingGuiado: quem fica com quem → hotéis → gerar quartos → ajuste fino),
//     com painel de conferência e Excel só com zero pendências
//   • Roteiro do líder      (era "Roteiro Líder") → mesmo editor, com tags por dia
//   • Divisões              (era "Grupos")
// (30/10: o Checklist saiu daqui e virou aba própria do cockpit, entre Logística e
// Financeiro — AbaChecklist.tsx. ?secao=checklist redireciona pra ela, ver rota.ts.)
// Cada bloco é uma seção recolhível; ?secao=rooming|roteiro|divisoes abre
// e rola até ela (os links antigos chegam assim — ver lib/cockpit/rota.ts).
// Não existe em pacote (o cockpit nem mostra a aba).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useAoVivo, Carregando } from "../../ui";
import { carregarRooming, type DadosRooming } from "../../rooming/dados";
import RoomingGuiado from "../../rooming/RoomingGuiado";
import type { SecaoCockpit } from "../../lib/cockpit/rota";
import type { PropsAba } from "../ExpedicaoDetalhe";
import AbaRoteiroLider from "./AbaRoteiroLider";
import AbaGrupos from "./AbaGrupos";

type SecaoLog = "rooming" | "roteiro" | "divisoes";
const SECOES_LOG: readonly SecaoLog[] = ["rooming", "roteiro", "divisoes"];

export default function AbaLogistica(props: PropsAba) {
  const { cockpit } = props;
  const pedida = cockpit?.secao ?? null;
  const [abertas, setAbertas] = useState<Set<SecaoLog>>(() => new Set<SecaoLog>([ehLog(pedida) ? pedida : "rooming"]));

  // Link com ?secao= → abre e rola até a seção.
  useEffect(() => {
    if (!ehLog(pedida)) return;
    setAbertas((s) => (s.has(pedida) ? s : new Set(s).add(pedida)));
    const t = window.setTimeout(() => document.getElementById(`ck-sec-${pedida}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    return () => window.clearTimeout(t);
  }, [pedida]);

  const alternar = (id: SecaoLog, aberta: boolean) => setAbertas((s) => {
    if (s.has(id) === aberta) return s;
    const n = new Set(s);
    if (aberta) n.add(id); else n.delete(id);
    return n;
  });

  const secao = (id: SecaoLog, titulo: string, nota: ReactNode, corpo: ReactNode) => (
    <details key={id} id={`ck-sec-${id}`} className="ck-sec" open={abertas.has(id)}
      onToggle={(e) => alternar(id, (e.currentTarget as HTMLDetailsElement).open)}>
      <summary><h3 className="ck-h3">{titulo}</h3>{nota && <span className="ck-nota">{nota}</span>}</summary>
      {/* Só monta o conteúdo aberto: cada seção lê o banco por conta própria. */}
      {abertas.has(id) && <div className="ck-sec__b">{corpo}</div>}
    </details>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {secao("rooming", "Hospedagem e rooming", "passo a passo: quem fica com quem → hotéis → gerar quartos", <Hospedagem {...props} />)}
      {secao("roteiro", "Roteiro do líder", "aparece na Área do Líder, nesta ordem", <AbaRoteiroLider {...props} />)}
      {secao("divisoes", "Divisões", "G1 / G2 e quem vai em cada", <AbaGrupos {...props} />)}
    </div>
  );
}

const ehLog = (s: SecaoCockpit | null): s is SecaoLog => !!s && (SECOES_LOG as readonly string[]).includes(s);

/** Rooming guiado (passo a passo + conferência + ajuste fino). */
function Hospedagem({ exp, cockpit }: PropsAba) {
  const [dados, setDados] = useState<DadosRooming | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setDados(await carregarRooming(exp.id)); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao carregar o rooming"); }
  }, [exp.id]);
  useEffect(() => { setDados(null); void carregar(); }, [carregar]);
  useAoVivo([
    { tabela: "quartos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "extensoes", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "grupos_expedicao", filtro: `expedicao_id=eq.${exp.id}` },
  ], carregar, 500);
  // Sem expedicao_id no realtime: espera de 2 s (igual à aba Rooming antiga).
  useAoVivo([{ tabela: "passageiro_quarto" }, { tabela: "passageiro_extensao" }], carregar, 2000);

  // Mudou algo → o resumo do cockpit (faixa da viagem, matriz) também.
  const recarregar = useCallback(async () => { await carregar(); cockpit?.recarregarResumo(); }, [carregar, cockpit]);

  if (erro && !dados) return <p className="ck-vazio" style={{ color: "var(--danger)" }}>{erro}</p>;
  if (!dados) return <Carregando texto="Carregando rooming…" />;
  return <RoomingGuiado exp={exp} dados={dados} recarregar={recarregar} />;
}
