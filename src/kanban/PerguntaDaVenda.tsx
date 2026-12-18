// src/kanban/PerguntaDaVenda.tsx
// -----------------------------------------------------------------------------
// As duas perguntas que o Pipeline faz ao arrastar, agora também no Kanban
// (Comercial 1, 18/12/2026) — mesmos textos e regras do PipelinePage:
//   • Perdido / Venda cancelada → o motivo (obrigatório);
//   • Em cotação / Em negociação sem forecast → tipo de venda + valor previsto.
// -----------------------------------------------------------------------------
import { useState } from "react";
import { Btn } from "@/components/ui";
import { TIPOS_DE_VENDA, valorNumerico } from "@/components/sdr/agenda/DesfechoVenda";
import type { Etapa } from "@/closer/lib";

export type Pergunta =
  | { tipo: "motivo"; etapa: Etapa; titulo: string }
  | { tipo: "forecast"; etapa: Etapa; titulo: string; nomeEtapa: string; tipoVenda: string | null; valor: number | null };

export type Resposta = { motivo: string } | { tipoVenda: string; valor: number };

export default function PerguntaDaVenda({ pergunta, onResponder, onCancelar }: {
  pergunta: Pergunta;
  /** Lança erro se não deu: a mensagem aparece na própria janela. */
  onResponder: (r: Resposta) => Promise<void>;
  onCancelar: () => void;
}) {
  const [motivo, setMotivo] = useState("");
  const [tipo, setTipo] = useState(pergunta.tipo === "forecast" ? pergunta.tipoVenda ?? "" : "");
  const [valor, setValor] = useState(pergunta.tipo === "forecast" && pergunta.valor ? String(pergunta.valor).replace(".", ",") : "");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const cancelar = pergunta.tipo === "motivo" && pergunta.etapa === "venda_cancelada";
  const titulo = pergunta.tipo === "motivo"
    ? `${cancelar ? "Cancelar a venda" : "Marcar como perdido"} — ${pergunta.titulo}`
    : `Antes de ir para ${pergunta.nomeEtapa} — ${pergunta.titulo}`;
  const pronto = pergunta.tipo === "motivo" ? !!motivo.trim() : !!tipo && !!valorNumerico(valor);

  async function confirmar() {
    if (!pronto || ocupado) return;
    setOcupado(true); setErro(null);
    try {
      await onResponder(pergunta.tipo === "motivo" ? { motivo: motivo.trim() } : { tipoVenda: tipo, valor: valorNumerico(valor)! });
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não deu pra salvar.");
      setOcupado(false);
    }
  }

  return (
    <div className="kb-modal-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget && !ocupado) onCancelar(); }}>
      <div className="kb-modal" role="dialog" aria-modal="true" aria-label={titulo}
        onKeyDown={(e) => { if (e.key === "Escape" && !ocupado) onCancelar(); }}>
        <h3>{titulo}</h3>
        {pergunta.tipo === "motivo" ? (
          <label className="kb-modal__campo">{cancelar ? "Por que a venda foi cancelada?" : "Por que não fechou?"}
            <textarea className="kb-ta" rows={3} autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </label>
        ) : (
          <>
            <p className="kb-modal__txt">Toda reunião vira forecast: o cartão precisa do <b>tipo de venda</b> e do <b>valor previsto</b> (igual ao Bitrix).</p>
            <label className="kb-modal__campo">O que o cliente quer
              <select className="kb-sel" value={tipo} onChange={(e) => setTipo(e.target.value)}>
                <option value="">Escolha…</option>
                {TIPOS_DE_VENDA.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
              </select>
            </label>
            <label className="kb-modal__campo">Valor previsto (R$)
              <input className="kb-in" inputMode="decimal" placeholder="34.000,00" value={valor}
                onChange={(e) => setValor(e.target.value.replace(/[^\d.,]/g, ""))} />
            </label>
          </>
        )}
        {erro && <span className="kb-erro-txt">{erro}</span>}
        <div className="kb-modal__acoes">
          <Btn variant="ghost" disabled={ocupado} onClick={onCancelar}>Cancelar</Btn>
          <Btn variant="primary" disabled={!pronto || ocupado} onClick={() => void confirmar()}>
            {ocupado ? "Salvando…" : pergunta.tipo === "motivo" ? (cancelar ? "Cancelar venda" : "Marcar perdido") : "Salvar e mover"}
          </Btn>
        </div>
      </div>
    </div>
  );
}
