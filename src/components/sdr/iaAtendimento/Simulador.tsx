// src/components/sdr/iaAtendimento/Simulador.tsx
// -----------------------------------------------------------------------------
// O SIMULADOR: você faz o papel do cliente, a IA responde como o SDR escolhido.
// Nada sai pro WhatsApp e nada é marcado na agenda — é aqui que ela erra.
//
// Treino em 3 gestos, em cada resposta da IA:
//   👍  boa resposta (fica marcada)
//   Corrigir  você escreve como deveria ser → a conversa segue COM a sua
//             versão, e a IA propõe uma lição geral pra você aprovar
//   Refazer   (só na última) pede outra resposta pra mesma mensagem
//
// "Assumir como SDR" (30/11): treina o botão que o SDR vai ter na conversa de
// verdade — a IA para, você escreve como SDR (e como cliente), e "Devolver pra
// IA" faz ela continuar lendo o que o SDR escreveu como se fosse dela.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import {
  CAMPOS_FICHA, ESTADO_ROTULO, ESTILO, chamarIa, quando,
  type Sdr, type SimMsg, type Simulacao,
} from "./dados";

interface Props { sdrs: Sdr[]; sdrId: string; onSdr: (id: string) => void }

export default function Simulador({ sdrs, sdrId, onSdr }: Props) {
  const [sims, setSims] = useState<Simulacao[]>([]);
  const [simId, setSimId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<SimMsg[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [novaAberta, setNovaAberta] = useState(false);
  const [cenario, setCenario] = useState("");
  const [corrigindo, setCorrigindo] = useState<SimMsg | null>(null);
  const [detalhe, setDetalhe] = useState<number | null>(null);
  const [prompt, setPrompt] = useState<string | null>(null);
  const [comoSdr, setComoSdr] = useState(false);
  const fimRef = useRef<HTMLDivElement>(null);

  const sim = useMemo(() => sims.find((s) => s.id === simId) ?? null, [sims, simId]);
  const nomeSdr = sdrs.find((s) => s.id === sdrId)?.name ?? "SDR";

  const carregarSims = useCallback(async () => {
    if (!sdrId) return;
    const { data, error } = await supabase.from("ia_atend_simulacoes").select("*").eq("sdr_id", sdrId).order("atualizada_em", { ascending: false }).limit(40);
    if (error) { notifyError(error.message); return; }
    const lista = (data ?? []) as Simulacao[];
    setSims(lista);
    setSimId((atual) => (atual && lista.some((s) => s.id === atual) ? atual : lista[0]?.id ?? null));
  }, [sdrId]);

  const carregarMsgs = useCallback(async (id: string) => {
    const { data, error } = await supabase.from("ia_atend_sim_msgs").select("*").eq("simulacao_id", id).order("id");
    if (error) { notifyError(error.message); return; }
    setMsgs((data ?? []) as SimMsg[]);
  }, []);

  useEffect(() => { setSimId(null); setMsgs([]); void carregarSims(); }, [carregarSims]);
  useEffect(() => { if (simId) void carregarMsgs(simId); else setMsgs([]); }, [simId, carregarMsgs]);
  // trocou de conversa: se ela estava assumida, já abre escrevendo como SDR
  const pausadaAqui = !!sims.find((x) => x.id === simId)?.ia_pausada;
  useEffect(() => { setComoSdr(pausadaAqui); }, [simId, pausadaAqui]);
  useEffect(() => { fimRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs.length, enviando]);

  const criar = async () => {
    const { data: u } = await supabase.auth.getUser();
    const { data, error } = await supabase.from("ia_atend_simulacoes")
      .insert({ sdr_id: sdrId, cenario: cenario.trim(), criada_por: u.user?.id ?? null })
      .select("*").single();
    if (error) { notifyError(error.message); return; }
    setSims((l) => [data as Simulacao, ...l]);
    setSimId((data as Simulacao).id);
    setNovaAberta(false);
    setCenario("");
  };

  const apagar = async (s: Simulacao) => {
    const { error } = await supabase.from("ia_atend_simulacoes").delete().eq("id", s.id);
    if (error) { notifyError(error.message); return; }
    setSims((l) => l.filter((x) => x.id !== s.id));
    if (simId === s.id) setSimId(null);
  };

  const pausada = !!sim?.ia_pausada;
  const escrevendoComoSdr = pausada && comoSdr;

  const assumir = async (pausar: boolean) => {
    if (!sim) return;
    try {
      const r = await chamarIa<{ simulacao: Simulacao }>({ acao: "pausar", simulacao_id: sim.id, pausada: pausar });
      setSims((l) => l.map((x) => (x.id === r.simulacao.id ? r.simulacao : x)));
      setComoSdr(pausar);
      await carregarMsgs(sim.id);
    } catch (e) { notifyError((e as Error).message); }
  };

  const enviar = async (regenerar = false) => {
    if (!sim || enviando) return;
    const t = texto.trim();
    if (!regenerar && !t) return;
    if (escrevendoComoSdr) {
      setEnviando(true);
      setTexto("");
      try { await chamarIa({ acao: "mensagem_sdr", simulacao_id: sim.id, texto: t }); }
      catch (e) { notifyError((e as Error).message); setTexto(t); }
      finally { await carregarMsgs(sim.id); setEnviando(false); }
      return;
    }
    setEnviando(true);
    if (!regenerar) {
      // mostra na hora; o servidor grava de verdade
      setMsgs((l) => [...l, { id: -Date.now(), simulacao_id: sim.id, papel: "cliente", conteudo: t, meta: {}, nota: null, correcao: null, criada_em: new Date().toISOString() }]);
      setTexto("");
    } else {
      setMsgs((l) => (l[l.length - 1]?.papel === "ia" ? l.slice(0, -1) : l));
    }
    try {
      const r = await chamarIa<{ mensagem: SimMsg; simulacao: Simulacao }>({ acao: "responder", simulacao_id: sim.id, texto: t, regenerar });
      setSims((l) => l.map((s) => (s.id === r.simulacao.id ? r.simulacao : s)));
    } catch (e) {
      notifyError((e as Error).message);
      if (!regenerar) setTexto(t);
    } finally {
      await carregarMsgs(sim.id);
      setEnviando(false);
    }
  };

  const avaliar = async (m: SimMsg, nota: 1 | -1 | null) => {
    const { error } = await supabase.from("ia_atend_sim_msgs").update({ nota }).eq("id", m.id);
    if (error) { notifyError(error.message); return; }
    setMsgs((l) => l.map((x) => (x.id === m.id ? { ...x, nota } : x)));
  };

  const reabrir = async () => {
    if (!sim) return;
    const { data, error } = await supabase.from("ia_atend_simulacoes").update({ estado: "aberta", desfecho: {} }).eq("id", sim.id).select("*").single();
    if (error) { notifyError(error.message); return; }
    setSims((l) => l.map((s) => (s.id === sim.id ? (data as Simulacao) : s)));
  };

  const verPrompt = async () => {
    try {
      const r = await chamarIa<{ prompt: string }>({ acao: "prompt", sdr_id: sdrId, simulacao_id: simId });
      setPrompt(r.prompt);
    } catch (e) { notifyError((e as Error).message); }
  };

  const ultimaIaId = [...msgs].reverse().find((m) => m.papel === "ia")?.id;

  return (
    <div className="grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)_280px]">
      {/* ── Conversas ───────────────────────────────────────────────── */}
      <aside className="space-y-2">
        <label className="block text-xs" style={ESTILO.medio}>A IA fala como
          <select value={sdrId} onChange={(e) => onSdr(e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}>
            {sdrs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => setNovaAberta(true)} className="w-full rounded-lg px-3 py-2 text-sm font-semibold text-white" style={{ background: "var(--blue, #2563EB)" }}>
          + Nova conversa
        </button>
        <div className="max-h-[60vh] space-y-1 overflow-y-auto">
          {sims.map((s) => (
            <div key={s.id} className="group flex items-start gap-1 rounded-lg px-2 py-1.5 text-xs" style={{ background: s.id === simId ? "var(--accent-soft, #EEF2FF)" : "transparent", cursor: "pointer" }} onClick={() => setSimId(s.id)}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium" style={{ color: "var(--ink, #111)" }}>{s.titulo}</div>
                <div style={ESTILO.fraco}>{ESTADO_ROTULO[s.estado]} · {quando(s.atualizada_em)}</div>
              </div>
              <button type="button" title="Apagar" className="opacity-0 group-hover:opacity-100" style={ESTILO.fraco} onClick={(e) => { e.stopPropagation(); void apagar(s); }}>✕</button>
            </div>
          ))}
          {!sims.length && <p className="px-2 py-4 text-xs" style={ESTILO.fraco}>Nenhuma conversa de treino ainda com {nomeSdr}.</p>}
        </div>
      </aside>

      {/* ── Chat ────────────────────────────────────────────────────── */}
      <section className="flex min-h-[70vh] flex-col overflow-hidden rounded-xl" style={ESTILO.card}>
        {!sim ? (
          <div className="m-auto max-w-sm p-6 text-center text-sm" style={ESTILO.fraco}>
            Comece uma <b>nova conversa</b>. Você faz o papel do cliente; a IA responde como {nomeSdr}. Nada vai pro WhatsApp.
          </div>
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-xs" style={{ borderColor: "var(--line, #e5e7eb)" }}>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold" style={{ color: "var(--ink, #111)" }}>{sim.titulo}</div>
                {sim.cenario && <div className="truncate" style={ESTILO.fraco} title={sim.cenario}>Cenário: {sim.cenario}</div>}
              </div>
              <div className="flex items-center gap-2">
                {sim.estado === "aberta" || pausada ? (
                  pausada ? (
                    <button type="button" onClick={() => void assumir(false)} className="rounded px-2 py-1 font-semibold text-white" style={{ background: "var(--green, #12A18A)" }} title="A IA volta a responder as próximas mensagens do cliente">Devolver pra IA</button>
                  ) : (
                    <button type="button" onClick={() => void assumir(true)} className="rounded px-2 py-1 font-semibold" style={{ background: "var(--warn-bg, #FEF3C7)", color: "var(--warn-ink, #92400E)" }} title="O mesmo botão que o SDR vai ter na conversa real: a IA para de responder">Assumir como SDR</button>
                  )
                ) : null}
                <button type="button" onClick={verPrompt} className="rounded border px-2 py-1" style={ESTILO.campo}>Ver o que a IA lê</button>
              </div>
            </header>

            <div className="flex-1 space-y-3 overflow-y-auto p-3" style={{ background: "var(--bg, #f7f7f5)" }}>
              {msgs.map((m) => (m.papel === "cliente" ? (
                <div key={m.id} className="flex justify-start">
                  <div className="max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-tl-sm px-3 py-2 text-sm shadow-sm" style={{ background: "var(--card, #fff)", color: "var(--ink, #111)" }}>{m.conteudo}</div>
                </div>
              ) : m.papel === "ia" ? (
                <RespostaIa
                  key={m.id}
                  m={m}
                  ultima={m.id === ultimaIaId && sim.estado === "aberta"}
                  aberto={detalhe === m.id}
                  onDetalhe={() => setDetalhe((d) => (d === m.id ? null : m.id))}
                  onAvaliar={(n) => void avaliar(m, n)}
                  onCorrigir={() => setCorrigindo(m)}
                  onRefazer={() => void enviar(true)}
                  ocupado={enviando}
                />
              ) : m.papel === "sdr" ? (
                <div key={m.id} className="flex flex-col items-end gap-0.5">
                  <span className="text-[10px] font-semibold" style={ESTILO.fraco}>{nomeSdr.split(" ")[0]} (humano)</span>
                  {(m.meta?.baloes?.length ? m.meta.baloes : [m.conteudo]).map((b, i) => (
                    <div key={i} className="max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-tr-sm px-3 py-2 text-sm shadow-sm" style={{ background: "var(--accent-soft, #E0E7FF)", color: "var(--ink, #111)" }}>{b}</div>
                  ))}
                </div>
              ) : m.papel === "sistema" ? (
                <div key={m.id} className="text-center text-[11px]" style={ESTILO.fraco}>— {m.conteudo} —</div>
              ) : null))}
              {enviando && !escrevendoComoSdr && <div className="text-xs italic" style={ESTILO.fraco}>{nomeSdr.split(" ")[0]} está digitando…</div>}
              {sim.estado !== "aberta" && !pausada && (
                <div className="rounded-lg border px-3 py-2 text-xs" style={{ borderColor: "var(--line, #e5e7eb)", background: "var(--card, #fff)" }}>
                  <b>{ESTADO_ROTULO[sim.estado]}.</b> <Desfecho d={sim.desfecho} />{" "}
                  <button type="button" className="underline" onClick={() => void reabrir()}>Reabrir pra continuar testando</button>
                </div>
              )}
              <div ref={fimRef} />
            </div>

            <footer className="border-t p-2" style={{ borderColor: "var(--line, #e5e7eb)" }}>
              {pausada && (
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded px-2 py-0.5 font-semibold" style={{ background: "var(--warn-bg, #FEF3C7)", color: "var(--warn-ink, #92400E)" }}>Você assumiu: a IA não responde</span>
                  <span style={ESTILO.fraco}>Escrevendo como</span>
                  <button type="button" onClick={() => setComoSdr(false)} className="rounded border px-2 py-0.5" style={{ ...ESTILO.campo, fontWeight: comoSdr ? 400 : 700 }}>cliente</button>
                  <button type="button" onClick={() => setComoSdr(true)} className="rounded border px-2 py-0.5" style={{ ...ESTILO.campo, fontWeight: comoSdr ? 700 : 400 }}>{nomeSdr.split(" ")[0]} (SDR)</button>
                </div>
              )}
              <div className="flex items-end gap-2">
                <textarea
                  value={texto}
                  onChange={(e) => setTexto(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(); } }}
                  disabled={enviando || (sim.estado !== "aberta" && !pausada)}
                  rows={2}
                  placeholder={escrevendoComoSdr ? `Escreva como ${nomeSdr.split(" ")[0]}… (Enter envia)` : sim.estado === "aberta" || pausada ? "Escreva como se fosse o cliente… (Enter envia, Shift+Enter quebra linha)" : "Conversa encerrada pela IA"}
                  className="min-h-[44px] flex-1 resize-y rounded-lg border px-3 py-2 text-sm"
                  style={ESTILO.campo}
                />
                <button type="button" onClick={() => void enviar()} disabled={enviando || !texto.trim() || (sim.estado !== "aberta" && !pausada)} className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" style={{ background: escrevendoComoSdr ? "var(--blue, #2563EB)" : "var(--wa, #25D366)" }}>
                  Enviar
                </button>
              </div>
            </footer>
          </>
        )}
      </section>

      {/* ── Ficha SPIN/BANT ─────────────────────────────────────────── */}
      <aside className="space-y-2 rounded-xl p-3 text-xs" style={ESTILO.card}>
        <div className="text-sm font-semibold" style={{ color: "var(--ink, #111)" }}>Ficha SPIN / BANT</div>
        <p style={ESTILO.fraco}>O que a IA já descobriu do cliente nesta conversa.</p>
        {CAMPOS_FICHA.map(([k, rot]) => (
          <div key={k}>
            <div className="font-medium" style={ESTILO.medio}>{rot}</div>
            <div style={{ color: sim?.ficha?.[k] ? "var(--ink, #111)" : "var(--ink3, #9ca3af)" }}>{sim?.ficha?.[k] || "—"}</div>
          </div>
        ))}
      </aside>

      {novaAberta && (
        <Modal titulo={`Nova conversa — IA como ${nomeSdr}`} onFechar={() => setNovaAberta(false)}>
          <label className="block text-xs" style={ESTILO.medio}>Cenário (opcional): de onde veio esse lead, o que ele preencheu
            <textarea value={cenario} onChange={(e) => setCenario(e.target.value)} rows={4} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}
              placeholder="Ex.: Preencheu o formulário da LP do Japão. Casal, 45 anos, disse que quer viajar em 2027." />
          </label>
          <p className="text-[11px]" style={ESTILO.fraco}>A IA lê isso como o que o SDR já sabe do lead antes da conversa. Deixe vazio pra testar um contato frio.</p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setNovaAberta(false)} className="rounded-lg border px-3 py-1.5 text-sm" style={ESTILO.campo}>Cancelar</button>
            <button type="button" onClick={() => void criar()} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white" style={{ background: "var(--blue, #2563EB)" }}>Começar</button>
          </div>
        </Modal>
      )}

      {corrigindo && sim && (
        <Corrigir m={corrigindo} sdrId={sdrId} nomeSdr={nomeSdr} simulacaoId={sim.id}
          onFechar={(mudou) => { setCorrigindo(null); if (mudou) void carregarMsgs(sim.id); }} />
      )}

      {prompt != null && (
        <Modal titulo="O que a IA lê antes de responder" onFechar={() => setPrompt(null)} largo>
          <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap rounded-lg p-3 text-[11px] leading-relaxed" style={{ background: "var(--bg, #f7f7f5)", color: "var(--ink, #111)" }}>{prompt}</pre>
        </Modal>
      )}
    </div>
  );
}

function Desfecho({ d }: { d: Record<string, unknown> }) {
  const partes: string[] = [];
  if (d?.quando) partes.push(`Reunião ${String(d.quando)} (simulada — nada foi marcado)`);
  if (d?.email) partes.push(`e-mail ${String(d.email)}`);
  if (d?.motivo) partes.push(`Motivo: ${String(d.motivo)}`);
  if (d?.resumo) partes.push(`Resumo: ${String(d.resumo)}`);
  return <span>{partes.join(" · ")}</span>;
}

function RespostaIa({ m, ultima, aberto, onDetalhe, onAvaliar, onCorrigir, onRefazer, ocupado }: {
  m: SimMsg; ultima: boolean; aberto: boolean; ocupado: boolean;
  onDetalhe: () => void; onAvaliar: (n: 1 | -1 | null) => void; onCorrigir: () => void; onRefazer: () => void;
}) {
  const baloes = m.meta?.baloes?.length ? m.meta.baloes : m.conteudo ? m.conteudo.split(/\n{2,}/) : [];
  const avisos = m.meta?.avisos ?? [];
  return (
    <div className="flex flex-col items-end gap-1">
      {baloes.map((b, i) => (
        <div key={i} className={`max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-tr-sm px-3 py-2 text-sm shadow-sm ${m.correcao ? "line-through opacity-50" : ""}`} style={{ background: "var(--wa-soft, #DCF8C6)", color: "var(--ink, #111)" }}>{b}</div>
      ))}
      {!baloes.length && <div className="text-xs italic" style={{ color: "var(--err-ink, #b91c1c)" }}>(a IA não respondeu nada utilizável)</div>}
      {m.correcao && (
        <div className="max-w-[78%] whitespace-pre-wrap rounded-2xl rounded-tr-sm border-2 border-dashed px-3 py-2 text-sm" style={{ borderColor: "var(--green, #12A18A)", background: "var(--card, #fff)", color: "var(--ink, #111)" }}>
          <div className="mb-1 text-[10px] font-semibold uppercase" style={{ color: "var(--green, #12A18A)" }}>Corrigido — a conversa segue com esta versão</div>
          {m.correcao}
        </div>
      )}
      {avisos.length > 0 && <div className="max-w-[78%] text-right text-[11px]" style={{ color: "var(--warn-ink, #92400e)" }}>⚠ {avisos.join(" · ")}</div>}
      <div className="flex flex-wrap items-center justify-end gap-2 text-[11px]" style={ESTILO.fraco}>
        <button type="button" title="Boa resposta" onClick={() => onAvaliar(m.nota === 1 ? null : 1)} style={{ opacity: m.nota === 1 ? 1 : 0.5 }}>👍</button>
        <button type="button" onClick={onCorrigir} className="underline">Corrigir</button>
        {ultima && <button type="button" onClick={onRefazer} disabled={ocupado} className="underline disabled:opacity-40">Refazer</button>}
        <button type="button" onClick={onDetalhe} className="underline">{aberto ? "Esconder" : "Detalhes"}</button>
        {m.meta?.ms != null && <span>{(m.meta.ms / 1000).toFixed(1)}s</span>}
      </div>
      {aberto && (
        <div className="w-full max-w-[78%] space-y-1 rounded-lg p-2 text-[11px]" style={{ background: "var(--card2, #f3f4f6)", color: "var(--ink2, #374151)" }}>
          <div>Modelo {m.meta?.modelo ?? "?"} · {m.meta?.licoes ?? 0} lições no prompt · tokens {m.meta?.uso?.entrada ?? 0} entrada / {m.meta?.uso?.saida ?? 0} saída</div>
          {(m.meta?.chamadas ?? []).map((c, i) => (
            <details key={i}>
              <summary className="cursor-pointer"><b>{c.nome}</b> {Object.keys(c.args ?? {}).length ? JSON.stringify(c.args) : ""}</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words">{c.resultado}</pre>
            </details>
          ))}
          {!(m.meta?.chamadas ?? []).length && <div>Não consultou nenhuma ferramenta.</div>}
        </div>
      )}
    </div>
  );
}

function Corrigir({ m, sdrId, nomeSdr, simulacaoId, onFechar }: { m: SimMsg; sdrId: string; nomeSdr: string; simulacaoId: string; onFechar: (mudou: boolean) => void }) {
  const inicial = m.correcao ?? (m.meta?.baloes?.length ? m.meta.baloes.join("\n\n") : m.conteudo);
  const [correcao, setCorrecao] = useState(inicial);
  const [comentario, setComentario] = useState("");
  const [passo, setPasso] = useState<"corrigir" | "licao">("corrigir");
  const [licao, setLicao] = useState("");
  const [paraTodos, setParaTodos] = useState(false);
  const [ocupado, setOcupado] = useState(false);

  const salvarCorrecao = async () => {
    if (!correcao.trim()) return;
    setOcupado(true);
    try {
      const r = await chamarIa<{ licao: string }>({ acao: "propor_licao", msg_id: m.id, correcao, comentario });
      setLicao(r.licao || "");
      setPasso("licao");
    } catch (e) { notifyError((e as Error).message); }
    finally { setOcupado(false); }
  };

  const aprovar = async () => {
    if (!licao.trim()) { onFechar(true); return; }
    setOcupado(true);
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_licoes").insert({
      sdr_id: paraTodos ? null : sdrId,
      texto: licao.trim(),
      origem: "correcao",
      status: "aprovada",
      evidencia: { simulacao_id: simulacaoId, msg_id: m.id },
      criada_por: u.user?.id ?? null,
      decidida_por: u.user?.id ?? null,
      decidida_em: new Date().toISOString(),
    });
    setOcupado(false);
    if (error) { notifyError(error.message); return; }
    notifySuccess("Lição aprovada — vale a partir da próxima resposta.");
    onFechar(true);
  };

  return (
    <Modal titulo={passo === "corrigir" ? "Como essa resposta deveria ser?" : "Lição pra IA"} onFechar={() => onFechar(passo === "licao")}>
      {passo === "corrigir" ? (
        <>
          <label className="block text-xs" style={ESTILO.medio}>Resposta certa (linha em branco separa os balões)
            <textarea value={correcao} onChange={(e) => setCorrecao(e.target.value)} rows={7} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} autoFocus />
          </label>
          <label className="block text-xs" style={ESTILO.medio}>Por quê? (opcional — ajuda a IA a entender a regra)
            <input value={comentario} onChange={(e) => setComentario(e.target.value)} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} placeholder="Ex.: ela passou preço antes de saber quando o cliente quer viajar" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onFechar(false)} className="rounded-lg border px-3 py-1.5 text-sm" style={ESTILO.campo}>Cancelar</button>
            <button type="button" onClick={() => void salvarCorrecao()} disabled={ocupado || !correcao.trim()} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40" style={{ background: "var(--blue, #2563EB)" }}>
              {ocupado ? "Pensando na lição…" : "Salvar correção"}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-xs" style={ESTILO.fraco}>Correção salva: a conversa continua com a sua versão. Pra IA não repetir o erro em outras conversas, aprove a lição abaixo (pode editar).</p>
          <textarea value={licao} onChange={(e) => setLicao(e.target.value)} rows={4} className="w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
          <label className="flex items-center gap-2 text-xs" style={ESTILO.medio}>
            <input type="checkbox" checked={paraTodos} onChange={(e) => setParaTodos(e.target.checked)} />
            Vale pra IA de todos os SDRs (desmarcado: só pra {nomeSdr})
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => onFechar(true)} className="rounded-lg border px-3 py-1.5 text-sm" style={ESTILO.campo}>Só a correção</button>
            <button type="button" onClick={() => void aprovar()} disabled={ocupado} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40" style={{ background: "var(--green, #12A18A)" }}>Aprovar lição</button>
          </div>
        </>
      )}
    </Modal>
  );
}

export function Modal({ titulo, children, onFechar, largo = false }: { titulo: string; children: ReactNode; onFechar: () => void; largo?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onFechar]);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/40" onClick={onFechar} />
      <div className={`relative w-full ${largo ? "max-w-3xl" : "max-w-lg"} space-y-3 rounded-2xl p-5 shadow-xl`} style={{ background: "var(--card, #fff)", color: "var(--ink, #111)" }}>
        <div className="flex items-start justify-between gap-3">
          <p className="text-sm font-semibold">{titulo}</p>
          <button type="button" onClick={onFechar} aria-label="Fechar" style={ESTILO.fraco}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
