// src/components/sdr/iaAtendimento/Licoes.tsx
// O que a IA aprendeu. Lição só entra no prompt APROVADA.
// Origens: correção no simulador, revisor diário (compara conversas reais do
// SDR que agendaram × que esfriaram) e lição escrita à mão.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, chamarIa, quando, type Licao, type Revisao, type Sdr } from "./dados";

const ORIGEM: Record<Licao["origem"], string> = { manual: "escrita à mão", correcao: "correção no simulador", revisor: "revisor das conversas reais" };
const ABAS: { v: Licao["status"]; r: string }[] = [
  { v: "pendente", r: "Pra aprovar" }, { v: "aprovada", r: "Valendo" }, { v: "rejeitada", r: "Rejeitadas" }, { v: "desativada", r: "Desativadas" },
];

export default function Licoes({ sdrs, sdrId, onSdr }: { sdrs: Sdr[]; sdrId: string; onSdr: (id: string) => void }) {
  const [lista, setLista] = useState<Licao[]>([]);
  const [revisoes, setRevisoes] = useState<Revisao[]>([]);
  const [status, setStatus] = useState<Licao["status"]>("pendente");
  const [escopo, setEscopo] = useState<"sdr" | "todos">("sdr");
  const [nova, setNova] = useState("");
  const [novaParaTodos, setNovaParaTodos] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [textoEd, setTextoEd] = useState("");
  const [dias, setDias] = useState(7);
  const [revisando, setRevisando] = useState(false);
  const nome = (id: string | null) => (id ? sdrs.find((s) => s.id === id)?.name ?? "SDR" : "Todos os SDRs");

  const carregar = useCallback(async () => {
    const [l, r] = await Promise.all([
      supabase.from("ia_atend_licoes").select("*").order("criada_em", { ascending: false }).limit(300),
      supabase.from("ia_atend_revisoes").select("*").order("rodada_em", { ascending: false }).limit(20),
    ]);
    if (l.error) { notifyError(l.error.message); return; }
    setLista((l.data ?? []) as Licao[]);
    setRevisoes((r.data ?? []) as Revisao[]);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const visiveis = useMemo(() => lista.filter((l) => l.status === status && (escopo === "todos" || l.sdr_id === sdrId || l.sdr_id === null)), [lista, status, escopo, sdrId]);
  const contagem = (s: Licao["status"]) => lista.filter((l) => l.status === s && (escopo === "todos" || l.sdr_id === sdrId || l.sdr_id === null)).length;

  const decidir = async (l: Licao, novo: Licao["status"], texto?: string) => {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_licoes")
      .update({ status: novo, ...(texto != null ? { texto } : {}), decidida_por: u.user?.id ?? null, decidida_em: new Date().toISOString() })
      .eq("id", l.id);
    if (error) { notifyError(error.message); return; }
    setEditando(null);
    await carregar();
  };

  const salvarTexto = async (l: Licao) => {
    const { error } = await supabase.from("ia_atend_licoes").update({ texto: textoEd.trim() }).eq("id", l.id);
    if (error) { notifyError(error.message); return; }
    setEditando(null);
    await carregar();
  };

  const mudarEscopo = async (l: Licao) => {
    const { error } = await supabase.from("ia_atend_licoes").update({ sdr_id: l.sdr_id ? null : sdrId }).eq("id", l.id);
    if (error) { notifyError(error.message); return; }
    await carregar();
  };

  const criar = async () => {
    if (!nova.trim()) return;
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_licoes").insert({
      sdr_id: novaParaTodos ? null : sdrId, texto: nova.trim(), origem: "manual", status: "aprovada",
      criada_por: u.user?.id ?? null, decidida_por: u.user?.id ?? null, decidida_em: new Date().toISOString(),
    });
    if (error) { notifyError(error.message); return; }
    setNova("");
    notifySuccess("Lição valendo.");
    await carregar();
  };

  const revisar = async () => {
    setRevisando(true);
    try {
      const r = await chamarIa<{ conversas: number; agendou: number; licoes: number; motivo?: string }>({ acao: "revisor", sdr_id: sdrId, dias });
      notifySuccess(r.motivo
        ? `Revisor: ${r.motivo} (${r.conversas} conversas).`
        : `Revisor leu ${r.conversas} conversas (${r.agendou} agendaram) e propôs ${r.licoes} lição(ões).`);
      setStatus("pendente");
      await carregar();
    } catch (e) { notifyError((e as Error).message); }
    finally { setRevisando(false); }
  };

  return (
    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs" style={ESTILO.medio}>SDR
            <select value={sdrId} onChange={(e) => onSdr(e.target.value)} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}>
              {sdrs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 pb-2 text-xs" style={ESTILO.medio}>
            <input type="checkbox" checked={escopo === "todos"} onChange={(e) => setEscopo(e.target.checked ? "todos" : "sdr")} />
            mostrar de todos os SDRs
          </label>
        </div>

        <div className="flex flex-wrap gap-1">
          {ABAS.map((a) => (
            <button key={a.v} type="button" onClick={() => setStatus(a.v)} className="rounded-full px-3 py-1 text-xs font-medium"
              style={{ background: status === a.v ? "var(--ink, #111)" : "var(--card2, #f3f4f6)", color: status === a.v ? "var(--card, #fff)" : "var(--ink2, #374151)" }}>
              {a.r} ({contagem(a.v)})
            </button>
          ))}
        </div>

        <div className="space-y-2">
          {visiveis.map((l) => (
            <div key={l.id} className="space-y-1.5 rounded-xl p-3 text-sm" style={ESTILO.card}>
              {editando === l.id ? (
                <textarea value={textoEd} onChange={(e) => setTextoEd(e.target.value)} rows={3} className="w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} autoFocus />
              ) : <div style={{ color: "var(--ink, #111)" }}>{l.texto}</div>}
              <div className="text-[11px]" style={ESTILO.fraco}>
                {nome(l.sdr_id)} · {ORIGEM[l.origem]} · {quando(l.criada_em)}
                {l.evidencia?.porque ? <> · <i>{l.evidencia.porque}</i></> : null}
                {l.evidencia?.desfecho ? <> · conversa que {l.evidencia.desfecho === "agendou" ? "agendou" : l.evidencia.desfecho}</> : null}
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                {editando === l.id ? (
                  <>
                    {l.status === "pendente"
                      ? <Botao cor="var(--green, #12A18A)" onClick={() => void decidir(l, "aprovada", textoEd.trim())}>Aprovar com este texto</Botao>
                      : <Botao cor="var(--blue, #2563EB)" onClick={() => void salvarTexto(l)}>Salvar</Botao>}
                    <button type="button" className="underline" onClick={() => setEditando(null)}>cancelar</button>
                  </>
                ) : (
                  <>
                    {l.status === "pendente" && <Botao cor="var(--green, #12A18A)" onClick={() => void decidir(l, "aprovada")}>Aprovar</Botao>}
                    {l.status === "pendente" && <button type="button" className="underline" onClick={() => void decidir(l, "rejeitada")}>Rejeitar</button>}
                    {l.status === "aprovada" && <button type="button" className="underline" onClick={() => void decidir(l, "desativada")}>Desativar</button>}
                    {(l.status === "rejeitada" || l.status === "desativada") && <button type="button" className="underline" onClick={() => void decidir(l, "aprovada")}>Voltar a valer</button>}
                    <button type="button" className="underline" onClick={() => { setEditando(l.id); setTextoEd(l.texto); }}>Editar</button>
                    <button type="button" className="underline" onClick={() => void mudarEscopo(l)}>{l.sdr_id ? "Valer pra todos" : `Só pra ${nome(sdrId)}`}</button>
                  </>
                )}
              </div>
            </div>
          ))}
          {!visiveis.length && <p className="rounded-xl p-6 text-center text-sm" style={{ ...ESTILO.card, ...ESTILO.fraco }}>Nada aqui.</p>}
        </div>
      </div>

      <aside className="space-y-3">
        <div className="space-y-2 rounded-xl p-3 text-xs" style={ESTILO.card}>
          <div className="text-sm font-semibold">Escrever uma lição</div>
          <textarea value={nova} onChange={(e) => setNova(e.target.value)} rows={3} className="w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}
            placeholder="Ex.: Antes de passar a faixa de preço, pergunte pra quando a pessoa quer viajar." />
          <label className="flex items-center gap-1.5" style={ESTILO.medio}>
            <input type="checkbox" checked={novaParaTodos} onChange={(e) => setNovaParaTodos(e.target.checked)} /> vale pra todos os SDRs
          </label>
          <Botao cor="var(--blue, #2563EB)" onClick={() => void criar()} disabled={!nova.trim()}>Adicionar (já vale)</Botao>
        </div>

        <div className="space-y-2 rounded-xl p-3 text-xs" style={ESTILO.card}>
          <div className="text-sm font-semibold">Revisor das conversas reais</div>
          <p style={ESTILO.fraco}>Lê as conversas recentes de {nome(sdrId)} no WhatsApp, compara as que agendaram com as que esfriaram e propõe lições. Roda sozinho todo dia às 6h; aqui você roda na hora.</p>
          <div className="flex items-center gap-2">
            <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="rounded-lg border px-2 py-1" style={ESTILO.campo}>
              {[3, 7, 14, 30].map((d) => <option key={d} value={d}>últimos {d} dias</option>)}
            </select>
            <Botao cor="var(--ink, #111)" onClick={() => void revisar()} disabled={revisando}>{revisando ? "Lendo… (até 1 min)" : "Rodar agora"}</Botao>
          </div>
        </div>

        <div className="space-y-1 rounded-xl p-3 text-xs" style={ESTILO.card}>
          <div className="text-sm font-semibold">Últimas rodadas</div>
          {revisoes.map((r) => (
            <div key={r.id} className="flex justify-between gap-2">
              <span>{r.tipo === "perfil" ? "Voz" : "Revisor"} · {nome(r.sdr_id).split(" ")[0]}</span>
              <span style={r.erro ? { color: "var(--err-ink, #b91c1c)" } : ESTILO.fraco} title={r.erro ?? JSON.stringify(r.resumo)}>
                {r.erro ? "erro" : r.tipo === "revisor" ? `${(r.resumo as { licoes?: number }).licoes ?? 0} lição(ões)` : `${(r.resumo as { mensagens?: number }).mensagens ?? 0} msgs`} · {quando(r.rodada_em)}
              </span>
            </div>
          ))}
          {!revisoes.length && <div style={ESTILO.fraco}>Nenhuma ainda.</div>}
        </div>
      </aside>
    </div>
  );
}

function Botao({ cor, onClick, disabled, children }: { cor: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return <button type="button" onClick={onClick} disabled={disabled} className="rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-40" style={{ background: cor, color: cor.includes("--ink") ? "var(--bg, #fff)" : cor.includes("--green") ? "var(--on-positive, #fff)" : "#fff" }}>{children}</button>;
}
