// Quem este cliente já indicou + botão de cadastrar (cadastro do cliente e conversa do Relacionamento, 17/12/2026).
import { useCallback, useEffect, useState } from "react";
import IndicacaoModal from "./IndicacaoModal";
import { STATUS_INDICADO, indicacoesDe, type Indicado } from "./api";

export default function IndicacoesDoCliente({ clienteId, nome }: { clienteId: string; nome: string }) {
  const [lista, setLista] = useState<Indicado[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const [vez, setVez] = useState(0);
  const recarregar = useCallback(() => setVez((v) => v + 1), []);
  useEffect(() => {
    let vivo = true;
    setLista(null);
    indicacoesDe({ clienteId })
      .then((l) => { if (vivo) { setLista(l); setErro(null); } })
      .catch((e) => { if (vivo) { setLista([]); setErro((e as Error).message); } });
    return () => { vivo = false; };
  }, [clienteId, vez]);
  return (
    <div className="space-y-2 text-[13px]">
      {lista === null ? <p style={{ opacity: .7 }}>Carregando…</p>
        : erro ? <p role="alert">{erro}</p>
        : !lista.length ? <p style={{ opacity: .7 }}>Ainda não indicou ninguém.</p>
        : <ul className="space-y-1.5">
            {lista.map((i) => (
              <li key={i.lead_id}>
                <b>{i.nome || "Sem nome"}</b>{i.telefone_fim ? ` · final ${i.telefone_fim}` : ""}
                <span className="block text-[12px]" style={{ opacity: .75 }}>
                  {STATUS_INDICADO[i.status] ?? i.status} · {new Date(i.quando).toLocaleDateString("pt-BR")}{i.registrado_por ? ` · por ${i.registrado_por.replace(/\s*\|.*$/, "")}` : ""}
                </span>
              </li>
            ))}
          </ul>}
      <button type="button" onClick={() => setAberto(true)} className="h-8 px-3 rounded-full text-[13px] font-semibold" style={{ background: "#6D28D9", color: "#fff" }}>
        🤝 Cadastrar indicação
      </button>
      {aberto && <IndicacaoModal modo="indicou" alvo={{ clienteId, nome }} onFechar={() => setAberto(false)} onSalvo={() => { setAberto(false); recarregar(); }} />}
    </div>
  );
}
