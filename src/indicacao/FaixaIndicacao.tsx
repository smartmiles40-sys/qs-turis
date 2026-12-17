// Faixa no topo da conversa do SDR/closer: de quem é a indicação + os dois botões (17/12/2026).
import { useCallback, useEffect, useState } from "react";
import IndicacaoModal from "./IndicacaoModal";
import SeloIndicacao from "./SeloIndicacao";
import { indicadoPor } from "./api";

const BOTAO = "shrink-0 h-7 px-2.5 rounded-lg text-[12px] font-semibold";
const ESTILO = { border: "1px solid #6D28D9", color: "#6D28D9", background: "var(--card)" };

export default function FaixaIndicacao({ leadId, nome }: { leadId: string; nome: string }) {
  const [por, setPor] = useState<string | null>(null);
  const [modo, setModo] = useState<"indicou" | "quem" | null>(null);
  const carregar = useCallback(() => indicadoPor(leadId).catch(() => null), [leadId]);
  useEffect(() => {
    let vivo = true;
    setPor(null); setModo(null);
    void carregar().then((p) => { if (vivo) setPor(p); });
    return () => { vivo = false; };
  }, [carregar]);
  return (
    <div className="shrink-0 flex flex-wrap items-center gap-2 px-3 py-1.5" style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
      <SeloIndicacao por={por} />
      <button type="button" className={BOTAO} style={ESTILO} onClick={() => setModo("quem")}>{por ? "Trocar quem indicou" : "Foi indicado por…"}</button>
      <button type="button" className={BOTAO} style={ESTILO} onClick={() => setModo("indicou")}>+ Indicou alguém</button>
      {modo && <IndicacaoModal modo={modo} alvo={{ leadId, nome }} onFechar={() => setModo(null)}
        onSalvo={() => { setModo(null); void carregar().then(setPor); }} />}
    </div>
  );
}
