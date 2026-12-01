// src/viagem-eventos/AtualizacoesViajante.tsx
// -----------------------------------------------------------------------------
// Bloco "Atualizações para o viajante" (0442, 01/12/2026) — mora no cockpit da
// expedição (aba ExpedAmigo) e na ficha da viagem do Rel. Mostra a linha do
// tempo que o app do viajante vai ler (gerada sozinha pelos gatilhos + o que o
// time publica), com:
//   · "Publicar atualização": título, texto e para quem (todos / turma /
//     passageiro — no Rel é sempre a viagem toda);
//   · olho para mostrar/ocultar cada evento do viajante.
// Sem a migration 0442 no banco, mostra só "em breve" (nada quebra).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { Btn } from "@/components/ui";
import { listarEventos, mudarVisibilidade, nomesDaExpedicao, publicarEvento, type Alvo } from "./api";
import { ehAutomatico, metaDoTipo, paraQuem, quando, validarPublicacao, type EventoLinha } from "./regras";

type Para = "todos" | "turma" | "passageiro";

const S = {
  caixa: { border: "1px solid var(--line, #E8EBF0)", borderRadius: 12, background: "var(--card, #fff)", padding: 16 } as CSSProperties,
  t: { fontSize: 15, fontWeight: 700, color: "var(--ink, #182231)", margin: 0 } as CSSProperties,
  sub: { fontSize: 12.5, color: "var(--ink3, #8B95A4)", margin: "2px 0 0" } as CSSProperties,
  item: { display: "flex", gap: 10, padding: "10px 0", borderTop: "1px solid var(--line2, #EEF1F5)" } as CSSProperties,
  campo: { width: "100%", border: "1px solid var(--line, #E8EBF0)", borderRadius: 8, padding: "7px 9px", fontSize: 13,
    background: "var(--card, #fff)", color: "var(--ink, #182231)" } as CSSProperties,
  rot: { fontSize: 12, fontWeight: 600, color: "var(--ink2, #586274)", display: "block", marginBottom: 4 } as CSSProperties,
  chip: { fontSize: 11, padding: "1px 7px", borderRadius: 999, background: "var(--card2, #FAFBFC)", border: "1px solid var(--line, #E8EBF0)", color: "var(--ink2, #586274)" } as CSSProperties,
};

export default function AtualizacoesViajante({ alvo, podeEscrever = true }: { alvo: Alvo; podeEscrever?: boolean }) {
  const [eventos, setEventos] = useState<EventoLinha[] | null>(null);
  const [emBreve, setEmBreve] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [nomes, setNomes] = useState<{ grupos: { id: string; nome: string }[]; passageiros: { id: string; nome: string }[] }>({ grupos: [], passageiros: [] });
  const [abrir, setAbrir] = useState(false);
  const [verOcultos, setVerOcultos] = useState(true);
  const ehExp = "expedicaoId" in alvo;
  const chave = ehExp ? `e:${alvo.expedicaoId}` : `r:${alvo.relViagemId}`;

  const carregar = useCallback(async () => {
    const r = await listarEventos(alvo);
    if (r.ok) { setEventos(r.dados); setEmBreve(false); setErro(null); }
    else if (r.emBreve) { setEmBreve(true); setEventos([]); }
    else { setErro(r.erro); setEventos([]); }
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    if (!ehExp) return;
    void nomesDaExpedicao(alvo.expedicaoId).then(setNomes).catch(() => undefined);
  }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps

  const mapas = useMemo(() => ({
    grupos: new Map(nomes.grupos.map((g) => [g.id, g.nome])),
    passageiros: new Map(nomes.passageiros.map((p) => [p.id, p.nome])),
  }), [nomes]);

  const alternar = async (e: EventoLinha) => {
    const novo = !e.visivel_viajante;
    setEventos((l) => l?.map((x) => (x.id === e.id ? { ...x, visivel_viajante: novo } : x)) ?? l);
    const r = await mudarVisibilidade(e.id, novo);
    if (!r.ok) { setErro(r.erro); void carregar(); }
  };

  const lista = (eventos ?? []).filter((e) => verOcultos || e.visivel_viajante);
  const ocultos = (eventos ?? []).filter((e) => !e.visivel_viajante).length;

  return (
    <section style={S.caixa} aria-label="Atualizações para o viajante">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start", flexWrap: "wrap" }}>
        <div>
          <h2 style={S.t}>Atualizações para o viajante</h2>
          <p style={S.sub}>O que mudou na viagem — é o que o app do viajante vai mostrar. Voos, quarto, documentos, roteiro e avisos entram sozinhos.</p>
        </div>
        {!emBreve && podeEscrever && <Btn variant="primary" size="sm" onClick={() => setAbrir((v) => !v)}>{abrir ? "Fechar" : "Publicar atualização"}</Btn>}
      </div>

      {emBreve && (
        <p style={{ ...S.sub, marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--card2, #FAFBFC)" }}>
          Em breve: a linha do tempo do viajante ainda não foi ligada no banco (migration 0442).
        </p>
      )}
      {erro && <p style={{ ...S.sub, color: "var(--danger, #c0392b)", marginTop: 10 }}>Não deu pra carregar/gravar: {erro}</p>}

      {abrir && !emBreve && (
        <FormPublicar ehExp={ehExp} nomes={nomes}
          onPublicar={async (p) => {
            const r = await publicarEvento(alvo, p);
            if (!r.ok) return r.emBreve ? "A migration 0442 ainda não foi aplicada." : r.erro;
            setAbrir(false); void carregar(); return null;
          }} />
      )}

      {!emBreve && (
        <div style={{ marginTop: 12 }}>
          {eventos === null ? <p style={S.sub}>Carregando…</p>
            : eventos.length === 0 ? <p style={S.sub}>Nenhuma atualização ainda.</p>
            : (
              <>
                {ocultos > 0 && (
                  <label style={{ ...S.sub, display: "inline-flex", gap: 6, alignItems: "center", marginBottom: 6 }}>
                    <input type="checkbox" checked={verOcultos} onChange={(e) => setVerOcultos(e.target.checked)} />
                    mostrar os {ocultos} oculto{ocultos > 1 ? "s" : ""} do viajante
                  </label>
                )}
                <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {lista.map((e) => {
                    const m = metaDoTipo(e.tipo);
                    return (
                      <li key={e.id} style={{ ...S.item, opacity: e.visivel_viajante ? 1 : 0.55 }}>
                        <span aria-hidden style={{ fontSize: 16, lineHeight: "20px", width: 20, textAlign: "center" }}>{m.icone}</span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "baseline" }}>
                            <strong style={{ fontSize: 13.5, color: "var(--ink, #182231)" }}>{e.titulo}</strong>
                            {!e.visivel_viajante && <span style={S.chip}>oculto</span>}
                          </div>
                          {e.detalhe && <div style={{ fontSize: 12.5, color: "var(--ink2, #586274)", whiteSpace: "pre-line", marginTop: 2 }}>{e.detalhe}</div>}
                          <div style={{ fontSize: 11.5, color: "var(--ink3, #8B95A4)", marginTop: 3, display: "flex", gap: 8, flexWrap: "wrap" }}>
                            <span title={new Date(e.criado_em).toLocaleString("pt-BR")}>{quando(e.criado_em)}</span>
                            <span>· {m.rotulo}</span>
                            <span>· {paraQuem(e, mapas)}</span>
                            <span>· {ehAutomatico(e) ? "automático" : "publicado pelo time"}</span>
                          </div>
                        </div>
                        {podeEscrever && (
                          <Btn size="sm" variant="ghost" onClick={() => void alternar(e)}
                            title={e.visivel_viajante ? "Ocultar do viajante" : "Mostrar ao viajante"}>
                            {e.visivel_viajante ? "Ocultar" : "Mostrar"}
                          </Btn>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </>
            )}
        </div>
      )}
    </section>
  );
}

function FormPublicar({ ehExp, nomes, onPublicar }: {
  ehExp: boolean;
  nomes: { grupos: { id: string; nome: string }[]; passageiros: { id: string; nome: string }[] };
  onPublicar: (p: { titulo: string; detalhe?: string; grupoId?: string | null; passageiroId?: string | null; visivel?: boolean }) => Promise<string | null>;
}) {
  const [titulo, setTitulo] = useState("");
  const [detalhe, setDetalhe] = useState("");
  const [para, setPara] = useState<Para>("todos");
  const [alvoId, setAlvoId] = useState("");
  const [visivel, setVisivel] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const enviar = async () => {
    const v = validarPublicacao({ titulo, para, alvoId });
    if (v) { setMsg(v); return; }
    setSalvando(true); setMsg(null);
    const e = await onPublicar({
      titulo, detalhe, visivel,
      grupoId: para === "turma" ? alvoId : null,
      passageiroId: para === "passageiro" ? alvoId : null,
    });
    setSalvando(false);
    if (e) setMsg(e);
  };

  const opcoes = para === "turma" ? nomes.grupos : nomes.passageiros;
  return (
    <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "var(--card2, #FAFBFC)", display: "grid", gap: 10 }}>
      <label><span style={S.rot}>Título</span>
        <input style={S.campo} value={titulo} maxLength={140} placeholder="Ex.: Ponto de encontro mudou" onChange={(e) => setTitulo(e.target.value)} />
      </label>
      <label><span style={S.rot}>Texto</span>
        <textarea style={{ ...S.campo, minHeight: 70, resize: "vertical" }} value={detalhe} placeholder="O que o viajante precisa saber" onChange={(e) => setDetalhe(e.target.value)} />
      </label>
      {ehExp ? (
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label><span style={S.rot}>Para quem</span>
            <select style={S.campo} value={para} onChange={(e) => { setPara(e.target.value as Para); setAlvoId(""); }}>
              <option value="todos">Todos da expedição</option>
              {nomes.grupos.length > 0 && <option value="turma">Uma turma</option>}
              <option value="passageiro">Um passageiro</option>
            </select>
          </label>
          {para !== "todos" && (
            <label style={{ flex: 1, minWidth: 200 }}><span style={S.rot}>{para === "turma" ? "Turma" : "Passageiro"}</span>
              <select style={S.campo} value={alvoId} onChange={(e) => setAlvoId(e.target.value)}>
                <option value="">Escolha…</option>
                {opcoes.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
              </select>
            </label>
          )}
        </div>
      ) : <p style={S.sub}>Vai para todos desta viagem.</p>}
      <label style={{ ...S.sub, display: "inline-flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />
        visível para o viajante (desmarque para deixar só de registro interno)
      </label>
      {msg && <p style={{ ...S.sub, color: "var(--danger, #c0392b)" }}>{msg}</p>}
      <div><Btn variant="primary" disabled={salvando} onClick={() => void enviar()}>{salvando ? "Publicando…" : "Publicar"}</Btn></div>
    </div>
  );
}
