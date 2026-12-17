// src/indicacao/IndicacaoModal.tsx
// -----------------------------------------------------------------------------
// Duas janelas pequenas (17/12/2026):
//   "indicou" → o cliente desta conversa indicou alguém: nome + WhatsApp → lead quente;
//   "quem"    → este lead foi indicado: busca quem indicou (cliente ou lead) ou só o nome.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { notifySuccess } from "@/lib/qs/notify";
import { buscarQuemIndicou, criarIndicacao, fraseDoResultado, salvarQuemIndicou, type Achado, type Alvo } from "./api";

const CAMPO = "w-full rounded-lg px-3 h-10 text-[14px]";
const ESTILO = { background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" };

export default function IndicacaoModal({ modo, alvo, onFechar, onSalvo }: {
  modo: "indicou" | "quem"; alvo: Alvo; onFechar: () => void; onSalvo: (frase: string) => void;
}) {
  const [nome, setNome] = useState("");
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
    if (modo !== "quem" || escolhido) return;
    const q = nome.trim();
    if (q.length < 3) { setAchados([]); setBuscando(false); return; }
    let vivo = true;
    setBuscando(true);
    const t = setTimeout(() => {
      buscarQuemIndicou(q)
        .then((l) => { if (vivo) { setAchados(l.filter((a) => !a.lead_id || a.lead_id !== alvo.leadId)); setErro(null); } })
        .catch((e) => { if (vivo) { setAchados([]); setErro((e as Error).message); } })
        .finally(() => { if (vivo) setBuscando(false); });
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [nome, modo, escolhido, alvo.leadId]);

  const digitos = telefone.replace(/\D/g, "");
  const pode = nome.trim().length >= 2 && (modo === "quem" || digitos.length >= 10) && !salvando;

  async function salvar() {
    if (!pode) return;
    setSalvando(true); setErro(null);
    try {
      let frase: string;
      if (modo === "indicou") {
        frase = fraseDoResultado(nome.trim(), await criarIndicacao(alvo, { nome: nome.trim(), telefone, observacao }));
      } else {
        const r = await salvarQuemIndicou(alvo.leadId!, escolhido, nome.trim());
        frase = `Indicação de ${r.nome} registrada.${r.quente ? " O lead ficou quente." : ""}`;
      }
      notifySuccess(frase);
      onSalvo(frase);
    } catch (e) { setErro((e as Error).message); setSalvando(false); }
  }

  const titulo = modo === "indicou" ? `${alvo.nome} indicou alguém` : "Quem indicou este lead?";
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={titulo}
      style={{ background: "rgba(0,0,0,.45)" }} onClick={() => { if (!salvando) onFechar(); }}>
      <form className="w-full max-w-md rounded-xl p-5 space-y-3 max-h-[90dvh] overflow-y-auto shadow-2xl" style={{ background: "var(--card)", color: "var(--ink)" }}
        onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <h2 className="text-[16px] font-bold">🤝 {titulo}</h2>
        <p className="text-[13px]" style={{ color: "var(--ink2)" }}>
          {modo === "indicou"
            ? "A pessoa indicada entra como lead quente no pipe do SDR, com o nome de quem indicou."
            : "Busque o cliente pelo nome ou telefone. Se não achar, salve só com o nome."}
        </p>

        {modo === "quem" && escolhido ? (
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

        {modo === "quem" && !escolhido && nome.trim().length >= 3 && (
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

        {modo === "indicou" && <>
          <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            WhatsApp com DDD
            <input type="tel" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(11) 99999-9999" className={`${CAMPO} mt-1 font-normal`} style={ESTILO} />
          </label>
          <label className="block text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
            Observação (opcional)
            <textarea value={observacao} onChange={(e) => setObservacao(e.target.value)} rows={2} maxLength={500} placeholder="Ex.: é irmã, quer ir para o Japão"
              className="w-full rounded-lg px-3 py-2 text-[14px] mt-1 font-normal resize-none" style={ESTILO} />
          </label>
        </>}

        {erro && <p role="alert" className="text-[13px] font-medium" style={{ color: "var(--danger, #B91C1C)" }}>{erro}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onFechar} disabled={salvando} className="h-10 px-4 rounded-lg text-[13.5px] font-semibold" style={{ border: "1px solid var(--line)" }}>Cancelar</button>
          <button type="submit" disabled={!pode} className="h-10 px-4 rounded-lg text-[13.5px] font-semibold disabled:opacity-50" style={{ background: "#6D28D9", color: "#fff" }}>
            {salvando ? "Salvando…" : modo === "indicou" ? "Cadastrar indicação" : "Salvar"}
          </button>
        </div>
      </form>
    </div>, document.body);
}
