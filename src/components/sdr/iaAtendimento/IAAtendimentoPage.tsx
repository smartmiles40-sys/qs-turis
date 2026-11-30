// src/components/sdr/iaAtendimento/IAAtendimentoPage.tsx
// -----------------------------------------------------------------------------
// IA DE ATENDIMENTO (Bruno, 30/11/2026) — Fases 1 a 4, só no simulador.
//
// "Não vamos colocar para nenhuma SDR ainda, vamos implementar uma ABA de IA de
// atendimento, assim ali dentro mesmo conseguimos fazer alterações e treinar a
// nossa ia de atendimento! Não deixando para dar o erro na mão do cliente."
//
// Abas: Pedir ajuste (Claude, 30/11) · Simulador · Voz dos SDRs · Lições · Conhecimento · Regras.
// Núcleo no servidor: api/_iaAtend.js. Banco: migration 0432.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { notifyError } from "@/lib/qs/notify";
import { ESTILO, listarSdrs, type Sdr } from "./dados";
import Simulador from "./Simulador";
import VozDosSdrs from "./VozDosSdrs";
import Licoes from "./Licoes";
import Conhecimento from "./Conhecimento";
import Regras from "./Regras";
import PedirAjuste from "./PedirAjuste";

type Aba = "ajuste" | "simulador" | "voz" | "licoes" | "conhecimento" | "regras";
const ABAS: { id: Aba; r: string; d: string }[] = [
  { id: "ajuste", r: "Pedir ajuste", d: "Diga em português o que mudar" },
  { id: "simulador", r: "Simulador", d: "Converse com a IA como se fosse o cliente" },
  { id: "voz", r: "Voz dos SDRs", d: "Como cada SDR escreve" },
  { id: "licoes", r: "Lições", d: "O que ela aprendeu" },
  { id: "conhecimento", r: "Conhecimento", d: "Turmas, vagas e roteiros" },
  { id: "regras", r: "Regras", d: "Regras gerais e SPIN/BANT" },
];
const CHAVE_ABA = "qs_ia_atend_aba";
const CHAVE_SDR = "qs_ia_atend_sdr";

const ler = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const gravar = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem storage */ } };

export default function IAAtendimentoPage() {
  const [aba, setAba] = useState<Aba>(() => (ABAS.some((a) => a.id === ler(CHAVE_ABA)) ? (ler(CHAVE_ABA) as Aba) : "simulador"));
  const [sdrs, setSdrs] = useState<Sdr[]>([]);
  const [sdrId, setSdrId] = useState<string>(() => ler(CHAVE_SDR) ?? "");

  useEffect(() => {
    listarSdrs().then((l) => {
      setSdrs(l);
      setSdrId((atual) => (l.some((s) => s.id === atual) ? atual : l[0]?.id ?? ""));
    }).catch((e) => notifyError((e as Error).message));
  }, []);

  const trocarAba = (a: Aba) => { setAba(a); gravar(CHAVE_ABA, a); };
  const trocarSdr = (id: string) => { setSdrId(id); gravar(CHAVE_SDR, id); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold" style={{ color: "var(--ink, #111)" }}>IA de Atendimento</h1>
          <p className="text-xs" style={ESTILO.fraco}>
            Treino da IA que vai atender no número de cada SDR, falando do jeito dele. <b>Ainda não está ligada em nenhum número</b>: tudo aqui é simulação.
          </p>
        </div>
      </div>

      <nav className="flex flex-wrap gap-1 border-b" style={{ borderColor: "var(--line, #e5e7eb)" }}>
        {ABAS.map((a) => (
          <button key={a.id} type="button" onClick={() => trocarAba(a.id)} title={a.d}
            className="-mb-px border-b-2 px-3 py-2 text-sm font-medium"
            style={{ borderColor: aba === a.id ? "var(--blue, #2563EB)" : "transparent", color: aba === a.id ? "var(--ink, #111)" : "var(--ink3, #6b7280)" }}>
            {a.r}
          </button>
        ))}
      </nav>

      {!sdrId && aba !== "conhecimento" && aba !== "regras" ? (
        <p className="text-sm" style={ESTILO.fraco}>Carregando SDRs…</p>
      ) : (
        <>
          {aba === "simulador" && <Simulador sdrs={sdrs} sdrId={sdrId} onSdr={trocarSdr} />}
          {aba === "voz" && <VozDosSdrs sdrs={sdrs} sdrId={sdrId} onSdr={trocarSdr} />}
          {aba === "licoes" && <Licoes sdrs={sdrs} sdrId={sdrId} onSdr={trocarSdr} />}
          {aba === "conhecimento" && <Conhecimento />}
          {aba === "regras" && <Regras />}
          {aba === "ajuste" && <PedirAjuste />}
        </>
      )}
    </div>
  );
}
