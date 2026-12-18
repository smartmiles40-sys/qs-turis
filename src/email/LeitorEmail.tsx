// src/email/LeitorEmail.tsx — um e-mail aberto.
// SEGURANÇA: o HTML vem de terceiros. Só aparece dentro de um iframe com sandbox SEM
// allow-scripts e SEM allow-same-origin (não roda script, não enxerga o QS nem a sessão).
// Nunca usar dangerouslySetInnerHTML aqui.
import { useEffect, useState } from "react";
import { baixarAnexo, buscarCorpo, salvarBase64, type Corpo, type MensagemResumo } from "./api";
import { dataLonga, documentoSeguro, listaEnderecos, tamanhoLegivel } from "./formatar";

export type AcaoResposta = "responder" | "todos" | "encaminhar";

const BOTAO = "px-3 py-1.5 rounded-lg text-sm border";

export default function LeitorEmail({ msg, onVoltar, onResponder, onApagar }: {
  msg: MensagemResumo;
  onVoltar: () => void;
  onResponder: (tipo: AcaoResposta, corpo: Corpo) => void;
  onApagar: () => void;
}) {
  const [corpo, setCorpo] = useState<Corpo | null>(null);
  const [erro, setErro] = useState("");
  const [baixando, setBaixando] = useState<number | null>(null);

  useEffect(() => {
    let vivo = true;
    setCorpo(null); setErro("");
    buscarCorpo(msg.id).then((c) => { if (vivo) setCorpo(c); }).catch((e: Error) => { if (vivo) setErro(e.message); });
    return () => { vivo = false; };
  }, [msg.id]);

  async function baixar(i: number) {
    setBaixando(i); setErro("");
    try { salvarBase64(await baixarAnexo(msg.id, i)); } catch (e) { setErro((e as Error).message); } finally { setBaixando(null); }
  }

  const c = corpo ?? { corpo_html: null, corpo_texto: null };
  const estiloBotao = { borderColor: "var(--line)", color: "var(--ink2)", background: "var(--card)" };

  return (
    <div className="flex flex-col h-full">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b" style={{ borderColor: "var(--line)" }}>
        <button type="button" className={BOTAO} style={estiloBotao} onClick={onVoltar}>← Voltar</button>
        <div className="flex-1" />
        <button type="button" disabled={!corpo} className={BOTAO} style={estiloBotao} onClick={() => onResponder("responder", c)}>Responder</button>
        <button type="button" disabled={!corpo} className={BOTAO} style={estiloBotao} onClick={() => onResponder("todos", c)}>Responder a todos</button>
        <button type="button" disabled={!corpo} className={BOTAO} style={estiloBotao} onClick={() => onResponder("encaminhar", c)}>Encaminhar</button>
        {msg.pasta !== "lixeira" ? (
          <button type="button" className={BOTAO} style={{ ...estiloBotao, color: "var(--red)" }} onClick={onApagar}>Apagar</button>
        ) : null}
      </div>

      <div className="px-6 pt-4 pb-3">
        <h2 className="text-xl font-semibold mb-2" style={{ color: "var(--ink)" }}>{msg.assunto?.trim() || "(sem assunto)"}</h2>
        <div className="text-sm space-y-0.5" style={{ color: "var(--ink2)" }}>
          <div><b>De:</b> {msg.de_nome ? `${msg.de_nome} <${msg.de_email ?? ""}>` : msg.de_email}</div>
          {msg.para?.length ? <div><b>Para:</b> {listaEnderecos(msg.para)}</div> : null}
          {msg.cc?.length ? <div><b>Cc:</b> {listaEnderecos(msg.cc)}</div> : null}
          <div style={{ color: "var(--ink3)" }}>{dataLonga(msg.data)}</div>
        </div>
        {msg.anexos?.length ? (
          <div className="flex flex-wrap gap-2 mt-3">
            {msg.anexos.map((a, i) => (
              <button
                key={i} type="button" onClick={() => baixar(i)} disabled={baixando !== null}
                className="px-3 py-1.5 rounded-lg text-xs border text-left" style={estiloBotao} title="Baixar"
              >
                📎 {a.nome} <span style={{ color: "var(--ink3)" }}>({tamanhoLegivel(a.tamanho ?? 0)})</span>
                {baixando === i ? " — baixando…" : ""}
              </button>
            ))}
          </div>
        ) : null}
        {erro ? <div className="mt-3 text-sm px-3 py-2 rounded-lg" style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}>{erro}</div> : null}
      </div>

      <div className="flex-1 min-h-0 px-6 pb-6">
        {!corpo && !erro ? <div className="text-sm" style={{ color: "var(--ink3)" }}>Carregando…</div> : null}
        {corpo && c.corpo_html ? (
          <iframe
            title="Conteúdo do e-mail"
            sandbox="allow-popups allow-popups-to-escape-sandbox"
            srcDoc={documentoSeguro(c.corpo_html)}
            referrerPolicy="no-referrer"
            className="w-full h-full rounded-lg border"
            style={{ borderColor: "var(--line)", background: "#fff", minHeight: 400 }}
          />
        ) : null}
        {corpo && !c.corpo_html ? (
          <pre className="text-sm" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit", color: "var(--ink)" }}>
            {c.corpo_texto || "(e-mail sem texto)"}
          </pre>
        ) : null}
      </div>
    </div>
  );
}
