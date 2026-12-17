// src/clientes/cadastro/JuntarFichas.tsx
// -----------------------------------------------------------------------------
// CPF é a chave da pessoa, passaporte é a segunda (0537, 17/12/2026).
// Digitou um CPF/passaporte que já está em outra ficha: mostra as DUAS e junta
// com um clique. Nunca junta sozinho. Fica a ficha aberta (o id da tela não muda).
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Aviso, Botao, Modal } from "@/rel/ui";
import { fichaRepetida, juntarPeloDocumento, type DocumentoRepetido, type FichaRepetidaInfo, type ResumoFicha } from "./api";

function Resumo({ f, titulo }: { f: ResumoFicha; titulo: string }) {
  return (
    <div className="flex-1 min-w-0 rounded-xl p-3" style={{ border: "1px solid var(--line)" }}>
      <p className="text-[11.5px] font-semibold" style={{ color: "var(--ink3)" }}>{titulo}</p>
      <p className="text-[14.5px] font-bold" style={{ color: "var(--ink)" }}>{f.nome}</p>
      <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
        {f.telefone_fim ? `Telefone final ${f.telefone_fim}` : "Sem telefone"}<br />
        {f.nascimento ? `Nascimento ${f.nascimento.slice(0, 10).split("-").reverse().join("/")}` : "Sem nascimento"}<br />
        {f.viagens === 0 ? "Nenhuma viagem" : f.viagens === 1 ? "1 viagem" : `${f.viagens} viagens`}
      </p>
    </div>
  );
}

export default function JuntarFichas({ clienteId, documento, onFechar, onJuntou }: {
  clienteId: string; documento: DocumentoRepetido; onFechar: () => void;
  /** Já juntou: a tela grava de novo o que a pessoa tinha digitado. */
  onJuntou: () => void;
}) {
  const [info, setInfo] = useState<FichaRepetidaInfo | null | undefined>(undefined);
  const [conferi, setConferi] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const { cpf, passaporte } = documento;
  useEffect(() => {
    let vivo = true;
    fichaRepetida(clienteId, { cpf, passaporte })
      .then((i) => { if (vivo) setInfo(i); })
      .catch((e) => { if (vivo) { setInfo(null); setErro((e as Error).message); } });
    return () => { vivo = false; };
  }, [clienteId, cpf, passaporte]);

  async function juntar() {
    if (!info) return;
    setOcupado(true); setErro(null);
    try {
      await juntarPeloDocumento(clienteId, info.outra.id, info.chave === "CPF" ? { cpf } : { passaporte }, conferi);
      onJuntou();
    } catch (e) { setErro((e as Error).message); setOcupado(false); }
  }

  const pode = !!info && !info.cpf_diferente && (!info.conferir || conferi) && !ocupado;
  return createPortal(
    <div className="rel" style={{ position: "relative", zIndex: 1200 }}>
      <Modal aberto titulo={info ? `Este ${info.chave} já tem ficha` : "Este documento já tem ficha"} onFechar={onFechar}
        rodape={<>
          <Botao variante="fantasma" onClick={onFechar} disabled={ocupado}>{info?.cpf_diferente ? "Fechar" : "Não, vou conferir o número"}</Botao>
          {info && !info.cpf_diferente && <Botao variante="primario" onClick={() => void juntar()} disabled={!pode}>{ocupado ? "Juntando…" : "É a mesma pessoa, juntar"}</Botao>}
        </>}>
        <div className="space-y-3 text-[13.5px]" style={{ color: "var(--ink2)" }}>
          {info === undefined && <p>Procurando a outra ficha…</p>}
          {info === null && !erro && <p>Não encontrei a outra ficha. Feche e salve de novo.</p>}
          {info && <>
            <div className="flex flex-col sm:flex-row gap-3">
              <Resumo f={info.esta} titulo="Ficha aberta" />
              <Resumo f={info.outra} titulo={`Ficha que já tem este ${info.chave}`} />
            </div>
            {info.cpf_diferente
              ? <Aviso tom="erro">As duas fichas têm CPFs diferentes, então são pessoas diferentes. Se um dos CPFs está errado, apague o errado na ficha dele, salve e tente de novo.</Aviso>
              : <>
                <p>Juntando, vira uma ficha só, com as viagens, vendas, conversas e documentos das duas. O que já está preenchido na ficha aberta continua; um nome incompleto dá lugar ao nome completo.</p>
                {info.conferir && (
                  <label className="flex items-start gap-2 rounded-xl p-3" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
                    <input type="checkbox" className="mt-0.5" checked={conferi} onChange={(e) => setConferi(e.target.checked)} />
                    <span>O nome ou o nascimento é diferente nas duas fichas. Conferi com o cliente e é a mesma pessoa.</span>
                  </label>
                )}
              </>}
          </>}
          {erro && <Aviso tom="erro">{erro}</Aviso>}
        </div>
      </Modal>
    </div>, document.body);
}
