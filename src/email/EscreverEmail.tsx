// src/email/EscreverEmail.tsx — janela "Escrever" no canto (tipo Gmail).
import { useRef, useState } from "react";
import { LIMITE_ANEXOS, arquivoParaBase64, enviar, type AnexoEnvio } from "./api";
import { emailValido, separarEnderecos, tamanhoLegivel } from "./formatar";

/** O que já vem preenchido (Responder / Responder a todos / Encaminhar). */
export interface Rascunho { para: string; cc: string; assunto: string; texto: string; responder_a?: string }

interface AnexoLocal extends AnexoEnvio { tamanho: number }

export default function EscreverEmail({ inicial, onFechar, onEnviado }: {
  inicial: Rascunho;
  onFechar: () => void;
  onEnviado: () => void;
}) {
  const [para, setPara] = useState(inicial.para);
  const [cc, setCc] = useState(inicial.cc);
  const [mostrarCc, setMostrarCc] = useState(!!inicial.cc);
  const [assunto, setAssunto] = useState(inicial.assunto);
  const [texto, setTexto] = useState(inicial.texto);
  const [anexos, setAnexos] = useState<AnexoLocal[]>([]);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [minimizado, setMinimizado] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  const total = anexos.reduce((s, a) => s + a.tamanho, 0);

  async function anexar(lista: FileList | null) {
    if (!lista?.length) return;
    setErro("");
    let soma = total;
    const novos: AnexoLocal[] = [];
    for (const f of Array.from(lista)) {
      if (soma + f.size > LIMITE_ANEXOS) { setErro(`Os anexos passam de 3 MB. "${f.name}" ficou de fora.`); continue; }
      try {
        novos.push({ nome: f.name, tipo: f.type || "application/octet-stream", base64: await arquivoParaBase64(f), tamanho: f.size });
        soma += f.size;
      } catch (e) { setErro((e as Error).message); }
    }
    setAnexos((a) => [...a, ...novos]);
    if (arquivo.current) arquivo.current.value = "";
  }

  async function mandar() {
    const listaPara = separarEnderecos(para);
    const listaCc = separarEnderecos(cc);
    const ruins = [...listaPara, ...listaCc].filter((e) => !emailValido(e));
    if (!listaPara.length) { setErro("Coloque pelo menos um destinatário em Para."); return; }
    if (ruins.length) { setErro(`E-mail inválido: ${ruins.join(", ")}`); return; }
    if (total > LIMITE_ANEXOS) { setErro("Os anexos passam de 3 MB."); return; }
    if (!assunto.trim() && !window.confirm("Enviar sem assunto?")) return;
    setEnviando(true); setErro("");
    try {
      await enviar({
        para: listaPara, cc: listaCc, assunto: assunto.trim(), texto,
        ...(inicial.responder_a ? { responder_a: inicial.responder_a } : {}),
        anexos: anexos.map(({ nome, tipo, base64 }) => ({ nome, tipo, base64 })),
      });
      onEnviado();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  const campo = "w-full px-3 py-2 text-sm outline-none border-b bg-transparent";
  const corCampo = { borderColor: "var(--line)", color: "var(--ink)" };

  return (
    <div
      className="fixed bottom-0 right-6 z-50 w-[560px] max-w-[calc(100vw-24px)] rounded-t-xl shadow-2xl flex flex-col border"
      style={{ background: "var(--card)", borderColor: "var(--line)", maxHeight: minimizado ? undefined : "80vh" }}
    >
      <div className="flex items-center gap-2 px-4 py-2 rounded-t-xl cursor-pointer" style={{ background: "var(--ink)", color: "var(--bg)" }} onClick={() => setMinimizado((m) => !m)}>
        <span className="flex-1 text-sm font-semibold truncate">{assunto.trim() || "Nova mensagem"}</span>
        <button type="button" title={minimizado ? "Abrir" : "Minimizar"} className="px-1">{minimizado ? "▴" : "▾"}</button>
        <button type="button" title="Fechar" className="px-1" onClick={(e) => { e.stopPropagation(); if (!enviando) onFechar(); }}>✕</button>
      </div>
      {minimizado ? null : (
        <>
          <div className="flex items-center">
            <input className={campo} style={corCampo} placeholder="Para" value={para} onChange={(e) => setPara(e.target.value)} autoFocus={!inicial.para} />
            {!mostrarCc ? (
              <button type="button" className="px-3 text-xs border-b py-2" style={{ ...corCampo, color: "var(--ink3)" }} onClick={() => setMostrarCc(true)}>Cc</button>
            ) : null}
          </div>
          {mostrarCc ? <input className={campo} style={corCampo} placeholder="Cc (opcional)" value={cc} onChange={(e) => setCc(e.target.value)} /> : null}
          <input className={campo} style={corCampo} placeholder="Assunto" value={assunto} onChange={(e) => setAssunto(e.target.value)} />
          <textarea
            className="w-full flex-1 min-h-[240px] px-3 py-2 text-sm outline-none resize-none bg-transparent"
            style={{ color: "var(--ink)" }}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            autoFocus={!!inicial.para}
            onFocus={(e) => { if (inicial.responder_a) e.currentTarget.setSelectionRange(0, 0); }}
          />
          {anexos.length ? (
            <div className="flex flex-wrap gap-2 px-3 pb-2">
              {anexos.map((a, i) => (
                <span key={i} className="text-xs px-2 py-1 rounded-lg border flex items-center gap-1" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}>
                  📎 {a.nome} ({tamanhoLegivel(a.tamanho)})
                  <button type="button" title="Tirar" onClick={() => setAnexos((l) => l.filter((_, j) => j !== i))}>✕</button>
                </span>
              ))}
            </div>
          ) : null}
          {erro ? <div className="mx-3 mb-2 text-sm px-3 py-2 rounded-lg" style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}>{erro}</div> : null}
          <div className="flex items-center gap-3 px-3 py-2 border-t" style={{ borderColor: "var(--line)" }}>
            <button
              type="button" onClick={mandar} disabled={enviando}
              className="px-5 py-2 rounded-full text-sm font-bold text-white disabled:opacity-60"
              style={{ background: "rgb(var(--marca-rgb))" }}
            >
              {enviando ? "Enviando…" : "Enviar"}
            </button>
            <button type="button" onClick={() => arquivo.current?.click()} disabled={enviando} className="text-sm" style={{ color: "var(--ink2)" }} title="Anexar arquivos (até 3 MB no total)">
              📎 Anexar
            </button>
            <input ref={arquivo} type="file" multiple hidden onChange={(e) => void anexar(e.target.files)} />
            <span className="text-xs ml-auto" style={{ color: "var(--ink3)" }}>{anexos.length ? `${tamanhoLegivel(total)} de 3 MB` : ""}</span>
          </div>
        </>
      )}
    </div>
  );
}
