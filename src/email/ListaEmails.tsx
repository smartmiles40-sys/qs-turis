// src/email/ListaEmails.tsx — a lista de e-mails de uma pasta (cara de Gmail).
import type { MensagemResumo, Pasta } from "./api";
import { dataCurta, nomeDe } from "./formatar";

const CLIPE = (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-label="Tem anexo">
    <path d="m21.4 11.1-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
  </svg>
);

function quem(m: MensagemResumo, pasta: Pasta): string {
  if (pasta === "enviados") {
    const p = m.para ?? [];
    if (!p.length) return "(sem destinatário)";
    return `Para: ${p.map(nomeDe).join(", ")}`;
  }
  return m.de_nome?.trim() || m.de_email || "(sem remetente)";
}

export default function ListaEmails({ itens, pasta, carregando, temMais, onAbrir, onMais }: {
  itens: MensagemResumo[];
  pasta: Pasta;
  carregando: boolean;
  temMais: boolean;
  onAbrir: (m: MensagemResumo) => void;
  onMais: () => void;
}) {
  if (!carregando && itens.length === 0) {
    return <div className="p-10 text-center text-sm" style={{ color: "var(--ink3)" }}>Nenhum e-mail aqui.</div>;
  }
  return (
    <div>
      <ul>
        {itens.map((m) => {
          const negrito = pasta === "entrada" && !m.lido;
          return (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => onAbrir(m)}
                className="w-full text-left flex items-center gap-3 px-4 py-2.5 border-b hover:brightness-95"
                style={{ borderColor: "var(--line)", background: negrito ? "var(--card)" : "var(--card2)", color: "var(--ink)" }}
              >
                <span className={`w-48 shrink-0 truncate text-sm ${negrito ? "font-bold" : ""}`}>{quem(m, pasta)}</span>
                <span className="flex-1 min-w-0 truncate text-sm">
                  <span className={negrito ? "font-bold" : ""}>{m.assunto?.trim() || "(sem assunto)"}</span>
                  {m.trecho ? <span style={{ color: "var(--ink3)" }}> — {m.trecho}</span> : null}
                </span>
                {m.tem_anexo ? <span className="shrink-0" style={{ color: "var(--ink3)" }}>{CLIPE}</span> : null}
                <span className={`w-16 shrink-0 text-right text-xs ${negrito ? "font-bold" : ""}`} style={{ color: negrito ? "var(--ink)" : "var(--ink3)" }}>
                  {dataCurta(m.data)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {carregando ? <div className="p-4 text-center text-sm" style={{ color: "var(--ink3)" }}>Carregando…</div> : null}
      {!carregando && temMais ? (
        <div className="p-4 text-center">
          <button type="button" onClick={onMais} className="px-4 py-1.5 rounded-lg text-sm border" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}>
            Carregar mais
          </button>
        </div>
      ) : null}
    </div>
  );
}
