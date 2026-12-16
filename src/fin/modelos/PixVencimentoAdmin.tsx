// 0528 (15/12): liga/desliga o Pix no dia do vencimento. Só o admin vê. Mostra o que falta
// (chave do Financeiro, modelos aprovados na Meta) e manda os dois modelos pra aprovação.
import { useEffect, useState } from "react";
import { apiPixAgendado, type SituacaoPix } from "@/venda/pixAgendadoApi";
import { Aviso, Botao, Etiqueta } from "../ui";

const STATUS: Record<string, string> = { APPROVED: "aprovado", PENDING: "em análise na Meta", REJECTED: "recusado", PAUSED: "pausado pela Meta", FALTA: "ainda não enviado" };
const MODO = { desligado: "Desligado", teste: "Em teste (só admin agenda)", ligado: "Ligado" } as const;

export default function PixVencimentoAdmin() {
  const [s, setS] = useState<SituacaoPix | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function pedir(corpo: Record<string, unknown>) {
    setOcupado(true); setErro(null);
    try { setS(await apiPixAgendado<SituacaoPix>(corpo)); } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  useEffect(() => { void pedir({ acao: "situacao" }); }, []);
  if (!s) return erro ? <Aviso tom="erro">Pix no dia do vencimento: {erro}</Aviso> : null;
  const faltaModelo = s.modelos.some((m) => m.status === "FALTA");
  return (
    <section className="rel-card p-4 space-y-3 text-[13px]" style={{ color: "var(--ink2)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold flex-1" style={{ color: "var(--ink)" }}>Pix no dia do vencimento</h2>
        <Etiqueta tom={s.modo === "ligado" ? "rel" : s.modo === "teste" ? "aviso" : "neutro"}>{MODO[s.modo]}</Etiqueta>
      </div>
      <p>Às 9h do dia, o cliente recebe o Pix pelo WhatsApp do Relacionamento. Se não pagar, recebe um lembrete no dia seguinte. Só vale para parcelas que o vendedor agendar.</p>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <ul className="space-y-2">
        <li><b>Financeiro:</b> {s.financeiro ?? "liberado"}</li>
        <li><b>WhatsApp do Relacionamento:</b> {s.numero ? "conectado" : "desconectado"}</li>
        {s.modelos.map((m) => (
          <li key={m.nome}>
            <b>Modelo {m.nome}:</b> {m.status === null ? "não consegui ler na Meta" : STATUS[m.status.toUpperCase()] ?? m.status}
            {m.motivo && m.motivo !== "NONE" ? ` (${m.motivo})` : ""}{m.status !== "FALTA" && m.status !== null && !m.serve ? ". O texto precisa ter os campos {{1}} a {{4}}." : ""}
            <details><summary className="cursor-pointer">Ver o texto</summary><p className="whitespace-pre-wrap rounded-lg p-3 mt-1" style={{ background: "var(--card2)" }}>{m.corpo}</p></details>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {faltaModelo && <Botao variante="primario" disabled={ocupado || !s.numero} onClick={() => void pedir({ acao: "modelos" })}>Enviar modelos para aprovação da Meta</Botao>}
        {s.modo !== "teste" && <Botao variante="secundario" disabled={ocupado || !s.pode_ligar} onClick={() => void pedir({ acao: "modo", modo: "teste" })}>Ligar em teste</Botao>}
        {s.modo === "teste" && <Botao variante="primario" disabled={ocupado || !s.pode_ligar} onClick={() => void pedir({ acao: "modo", modo: "ligado" })}>Ligar para todos</Botao>}
        {s.modo !== "desligado" && <Botao variante="secundario" disabled={ocupado} onClick={() => void pedir({ acao: "modo", modo: "desligado" })}>Desligar</Botao>}
        <Botao variante="fantasma" disabled={ocupado} onClick={() => void pedir({ acao: "situacao" })}>Atualizar</Botao>
      </div>
    </section>
  );
}
