// src/expedicoes/acessoApp/AcessoAppDoPassageiro.tsx
// Quadrinho reutilizável "App do viajante" (0487, 03/12/2026): tem acesso? desde quando /
// origem / já entrou? + "Copiar link de acesso" e "Revogar".
// O acesso nasce SOZINHO quando a venda é consolidada; aqui a equipe só confere,
// copia o convite (uso único, 30 dias) ou revoga. Usado no perfil do passageiro
// (Ops) e na ficha do cliente (Rel). Lógica pura em ./acessoApp.ts.
import { useCallback, useEffect, useState } from "react";
import { Botao, Etiqueta } from "@/rel/ui";
import { copiar } from "@/expedicoes/paginas/_admin/comum";
import { estadoAcessoApp, mensagemErroAcesso, podeRevogar, dataCurta, type ResumoAcessoApp } from "./acessoApp";
import { gerarLinkAcessoApp, lerAcessoApp, revogarAcessoApp } from "./servidor";

const TOM_ETIQUETA = { ok: "rel", aviso: "aviso", erro: "erro", neutro: "neutro" } as const;

export default function AcessoAppDoPassageiro({ clienteId, passageiroId, nome, titulo = "App do viajante", somenteLeitura = false, onMudou }: {
  /** Ficha (rel_clientes). Sem ela o quadrinho só avisa. */
  clienteId: string | null | undefined;
  /** Opcional: usado só pra gerar o link quando a ficha ainda não veio. */
  passageiroId?: string | null;
  nome?: string | null;
  titulo?: string;
  somenteLeitura?: boolean;
  onMudou?: () => void;
}) {
  const [resumo, setResumo] = useState<ResumoAcessoApp | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tom: "ok" | "erro"; texto: string } | null>(null);
  const [indo, setIndo] = useState<"link" | "revogar" | null>(null);
  const [link, setLink] = useState<{ url: string; expira: string } | null>(null);

  const carregar = useCallback(async () => {
    if (!clienteId) { setResumo(null); return; }
    setErro(null);
    try { setResumo(await lerAcessoApp(clienteId)); }
    catch (e) { setResumo(undefined); setErro(mensagemErroAcesso(e)); }
  }, [clienteId]);
  useEffect(() => { setLink(null); setMsg(null); void carregar(); }, [carregar]);

  async function copiarLink() {
    setIndo("link"); setMsg(null);
    try {
      const r = await gerarLinkAcessoApp({ clienteId, passageiroId });
      setLink({ url: r.link, expira: r.expira_em });
      const ok = await copiar(r.link);
      setMsg({ tom: "ok", texto: ok ? `Link copiado. Vale uma vez, até ${dataCurta(r.expira_em)}. Gerar outro derruba este.` : "Link gerado — copie abaixo." });
      await carregar(); onMudou?.();
    } catch (e) { setMsg({ tom: "erro", texto: mensagemErroAcesso(e) }); }
    finally { setIndo(null); }
  }

  async function revogar() {
    if (!clienteId) return;
    const quem = nome?.trim() ? nome.trim().split(/\s+/)[0] : "esta pessoa";
    if (!window.confirm(`Revogar o acesso de ${quem} ao app? Os aparelhos conectados saem na hora e o link de convite deixa de valer.`)) return;
    setIndo("revogar"); setMsg(null);
    try {
      const r = await revogarAcessoApp(clienteId, "Revogado pela equipe no QS");
      setLink(null);
      setMsg({ tom: "ok", texto: `Acesso revogado${r.sessoes_encerradas ? ` · ${r.sessoes_encerradas} aparelho(s) desconectado(s)` : ""}.` });
      await carregar(); onMudou?.();
    } catch (e) { setMsg({ tom: "erro", texto: mensagemErroAcesso(e) }); }
    finally { setIndo(null); }
  }

  const est = resumo === undefined ? null : estadoAcessoApp(resumo);
  return (
    <section className="rounded-xl p-3.5" style={{ border: "1px solid var(--line)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-bold flex-1" style={{ color: "var(--ink)" }}>{titulo}</h4>
        {est && <Etiqueta tom={TOM_ETIQUETA[est.tom]}>{est.rotulo}</Etiqueta>}
      </div>
      {erro && <p className="text-[12.5px] mt-2" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      {!erro && resumo === undefined && <p className="text-[12.5px] mt-2" style={{ color: "var(--ink3)" }}>Carregando…</p>}
      {est && (
        <ul className="mt-2 space-y-0.5 text-[12.5px]" style={{ color: "var(--ink2)" }}>
          {est.linhas.map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
      {!somenteLeitura && resumo && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Botao onClick={() => void copiarLink()} disabled={indo !== null}>{indo === "link" ? "Gerando…" : "Copiar link de acesso"}</Botao>
          {podeRevogar(resumo) && <Botao variante="perigo" onClick={() => void revogar()} disabled={indo !== null}>{indo === "revogar" ? "Revogando…" : "Revogar"}</Botao>}
        </div>
      )}
      {link && (
        <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label="Link de acesso ao app"
          className="mt-2 w-full text-[12px] px-2 py-1.5 rounded-md" style={{ border: "1px solid var(--line)", background: "var(--card2)", color: "var(--ink)" }} />
      )}
      {msg && <p className="text-[12px] mt-1.5" style={{ color: msg.tom === "ok" ? "var(--rel-ink)" : "var(--err-ink)" }}>{msg.texto}</p>}
    </section>
  );
}
