// src/indicacao/IndicacaoModal.tsx
// -----------------------------------------------------------------------------
// Três janelas pequenas (17/12/2026):
//   "indicou" → o cliente desta conversa indicou alguém: nome + WhatsApp → lead quente;
//   "quem"    → este lead foi indicado: busca quem indicou (cliente ou lead) ou só o nome;
//   "encaminhar" → a pessoa indicada escreveu pro Relacionamento: quem indicou + nome dela
//               → lead quente dos SDRs, e a conversa fecha como "encaminhado".
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { notifySuccess } from "@/lib/qs/notify";
import { buscarQuemIndicou, concluirEncaminhada, criarIndicacao, encaminharAoSdr, fraseDoResultado, salvarQuemIndicou, type Achado, type Alvo } from "./api";

const CAMPO = "w-full rounded-lg px-3 h-10 text-[14px]";
const ESTILO = { background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" };

export default function IndicacaoModal({ modo, alvo, onFechar, onSalvo }: {
  modo: "indicou" | "quem" | "encaminhar"; alvo: Alvo; onFechar: () => void; onSalvo: (frase: string) => void;
}) {
  const buscaQuem = modo !== "indicou";
  const [nome, setNome] = useState(""); // no "indicou" é o indicado; nos outros, quem indicou
  const [pessoa, setPessoa] = useState(modo === "encaminhar" && !/\d{6}/.test(alvo.nome.replace(/\D/g, "")) ? alvo.nome : "");
  const [concluir, setConcluir] = useState(true);
  const [telefone, setTelefone] = useState("");
  const [observacao, setObservacao] = useState("");
  const [achados, setAchados] = useState<Achado[]>([]);
  const [escolhido, setEscolhido] = useState<Achado | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !salvando) onFechar(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onFechar, salvando]);

  useEffect(() => {
    if (!buscaQuem || escolhido) return;
    const q = nome.trim();
    if (q.length < 3) { setAchados([]); setBuscando(false); return; }
    let vivo = true;
    setBuscando(true);
    const t = setTimeout(() => {
      buscarQuemIndicou(q)
        .then((l) => { if (vivo) { setAchados(l.filter((a) => (!a.lead_id || a.lead_id !== alvo.leadId) && (!a.cliente_id || modo !== "encaminhar" || a.cliente_id !== alvo.clienteId))); setErro(null); } })
        .catch((e) => { if (vivo) { setAchados([]); setErro((e as Error).message); } })
        .finally(() => { if (vivo) setBuscando(false); });
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [nome, modo, buscaQuem, escolhido, alvo.leadId, alvo.clienteId]);

  const digitos = telefone.replace(/\D/g, "");
  const pode = nome.trim().length >= 2 && (buscaQuem || digitos.length >= 10) && (modo !== "encaminhar" || pessoa.trim().length >= 2) && !salvando;

  async function salvar() {
    if (!pode) return;
    setSalvando(true); setErro(null);
    try {
      let frase: string;
      if (modo === "indicou") {
        frase = fraseDoResultado(nome.trim(), await criarIndicacao(alvo, { nome: nome.trim(), telefone, observacao }));
      } else if (modo === "encaminhar") {
        const r = await encaminharAoSdr(alvo.conversaId!, escolhido, { nome: pessoa.trim(), quemNome: nome.trim(), observacao });
        frase = fraseDoResultado(pessoa.trim(), r);
        if (concluir && !(await concluirEncaminhada(alvo.conversaId!, nome.trim()))) frase += " A conversa não foi concluída: conclua por aqui.";
      } else {
        const r = await salvarQuemIndicou(alvo.leadId!, escolhido, nome.trim());
        frase = `Indicação de ${r.nome} registrada.${r.quente ? " O lead ficou quente." : ""}`;
      }
      notifySuccess(frase);
      onSalvo(frase);
    } catch (e) { setErro((e as Error).message); setSalvando(false); }
  }

  const titulo = modo === "indicou" ? `${alvo.nome} indicou alguém` : modo === "encaminhar" ? "Enviar para os SDRs" : "Quem indicou este lead?";
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={titulo}
      style={{ background: "rgba(0,0,0,.45)" }} onClick={() => { if (!salvando) onFechar(); }}>
      <form className="w-full max-w-md rounded-xl p-5 space-y-3 max-h-[90dvh] overflow-y-auto shadow-2xl" style={{ background: "var(--card)", color: "var(--ink)" }}
        onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <h2 className="text-[16px] font-bold">🤝 {titulo}</h2>
        <p className="text-[13px]" style={{ color: "var(--ink2)" }}>
          {modo === "indicou"
            ? "A pessoa indicada entra como lead quente no pipe do SDR, com o nome de quem indicou."
            : modo === "encaminhar"
              ? "Esta pessoa vira lead quente na fila dos SDRs, com o nome de quem indicou. Avise que um consultor vai chamar por outro número."
              : "Busque o cliente pelo nome ou telefone. Se não achar, salve só com o nome."}
        </p>

        {buscaQuem && escolhido ? (
          <div className="flex items-center justify-between gap-2 rounded-lg px-3 py-2" style={ESTILO}>
            <span className="text-[14px] min-w-0 truncate"><b>{escolhido.nome}</b>{escolhido.telefone_fim ? ` · final ${escolhido.telefone_fim}` : ""}</span>
            <button type="button" className="text-[12.5px] underline shrink-0" onClick={() => { setEscolhido(null); setNome(""); }}>Trocar</button>
          </div>
        ) : (
          <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            {modo === "indicou" ? "Nome de quem foi indicado" : "Nome ou telefone de quem indicou"}
            <input autoFocus value={nome} onChange={(e) => setNome(e.target.value)} className={`${CAMPO} mt-1 font-normal`} style={ESTILO} />
          </label>
        )}

        {buscaQuem && !escolhido && nome.trim().length >= 3 && (
          <ul className="rounded-lg overflow-hidden" style={{ border: "1px solid var(--line)" }}>
            {achados.map((a) => (
              <li key={`${a.cliente_id}-${a.lead_id}`}>
                <button type="button" className="w-full text-left px-3 py-2 text-[13.5px] flex justify-between gap-2"
                  onClick={() => { setEscolhido(a); setNome(a.nome ?? "Cliente"); }}>
                  <span className="truncate">{a.nome ?? "Sem nome"}{a.telefone_fim ? ` · final ${a.telefone_fim}` : ""}</span>
                  <span className="shrink-0 text-[12px]" style={{ color: "var(--ink3)" }}>{a.cliente_id ? "cliente" : "lead"}</span>
                </button>
              </li>
            ))}
            {!achados.length && <li className="px-3 py-2 text-[13px]" style={{ color: "var(--ink3)" }}>{buscando ? "Buscando…" : `Ninguém encontrado. Salvar vai registrar só o nome “${nome.trim()}”.`}</li>}
          </ul>
        )}

        {modo === "encaminhar" && (
          <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            Nome de quem escreveu (o lead)
            <input value={pessoa} onChange={(e) => setPessoa(e.target.value)} className={`${CAMPO} mt-1 font-normal`} style={ESTILO} />
          </label>
        )}
        {modo !== "quem" && <>
          {modo === "indicou" && <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            WhatsApp com DDD
            <input type="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(11) 99999-9999" className={`${CAMPO} mt-1 font-normal`} style={ESTILO} />
          </label>}
          <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            Observação (opcional)
            <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} maxLength={500} placeholder="Ex.: é irmã, quer ir para o Japão"
              className="w-full rounded-lg px-3 py-2 text-[14px] mt-1 font-normal resize-none" style={ESTILO} />
          </label>
        </>}
        {modo === "encaminhar" && (
          <label className="flex items-center gap-2 text-[13px]" style={{ color: "var(--ink2)" }}>
            <input type="checkbox" checked={concluir} onChange={(e) => setConcluir(e.target.checked)} /> Concluir esta conversa como “Encaminhado”
          </label>
        )}

        {erro && <p role="alert" className="text-[13px] font-medium" style={{ color: "var(--danger, #B91C1C)" }}>{erro}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onFechar} disabled={salvando} className="h-10 px-4 rounded-lg text-[13.5px] font-semibold" style={{ border: "1px solid var(--line)" }}>Cancelar</button>
          <button type="submit" disabled={!pode} className="h-10 px-4 rounded-lg text-[13.5px] font-semibold disabled:opacity-50" style={{ background: "#6D28D9", color: "#fff" }}>
            {salvando ? "Salvando…" : modo === "indicou" ? "Cadastrar indicação" : modo === "encaminhar" ? "Enviar para os SDRs" : "Salvar"}
          </button>
        </div>
      </form>
    </div>, document.body);
}
