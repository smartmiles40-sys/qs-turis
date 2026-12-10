// src/components/sdr/iaAtendimento/Inicio.tsx
// -----------------------------------------------------------------------------
// INÍCIO DA IA DE ATENDIMENTO (Bruno, 30/11/2026): "tela de início pra ligar e
// desligar, horário de atendimento da IA, um botão de todos os atendimentos que
// ela fez (na nossa visão 'Mariana - IA', pro cliente só o nome dela em
// negrito) e embaixo pedir os ajustes, assim economizamos uma tela".
//
// A IA só responde cliente com as DUAS chaves ligadas (geral + a do SDR) e
// dentro do horário. Quem decide de verdade é o servidor (api/_iaAtendVivo.js),
// que confere tudo de novo na hora de responder.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { useChatAppDock } from "@/contexts/ChatAppDockContext";
import { ESTILO, chamarIa, nomeCurtoSdr, quando, type Sdr } from "./dados";
import { DIAS_CURTOS, dentroDoHorario, horarioPorExtenso, type Horario } from "./horario";
import PedirAjuste from "./PedirAjuste";
import AberturaLead from "./AberturaLead";

interface Cfg { ligada: boolean; horario: Horario; ligada_em: string | null }
interface NumeroSdr { sdr_id: string; conectado: boolean; numero: string | null }
interface Atendimento {
  lead_id: string; estado: "ia" | "humano"; sdr_id: string | null; iniciada_em: string; ultima_ia_em: string | null;
  msgs_ia: number; motivo: string | null; desfecho: { tipo?: string; quando?: string; motivo?: string } | null;
  lead: { full_name: string | null; first_name: string | null; phone: string | null; owner_id: string | null } | null;
}
interface Turno { id: number; em: string; cliente: string | null; baloes: string[]; enviados: number; avisos: string[]; estado: string | null; erro: string | null }

// 09/12: a IA cobre o que o time não cobre — noite (20h→8h) e o fim de semana inteiro.
const HORARIO_PADRAO: Horario = { dias: [0, 1, 2, 3, 4, 5, 6], inicio: "20:00", fim: "08:00", dias_inteiros: [0, 6] };

function Chave({ ligada, onClick, disabled, rotulo }: { ligada: boolean; onClick: () => void; disabled?: boolean; rotulo: string }) {
  return (
    <button type="button" role="switch" aria-checked={ligada} aria-label={rotulo} disabled={disabled} onClick={onClick}
      className="relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors disabled:opacity-40"
      style={{ background: ligada ? "var(--green, #16A34A)" : "var(--line, #d1d5db)" }}>
      <span className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform" style={{ transform: `translateX(${ligada ? 24 : 4}px)` }} />
    </button>
  );
}

function situacao(a: Atendimento): { texto: string; cor: string } {
  const t = a.desfecho?.tipo;
  if (a.estado === "ia") return { texto: "IA respondendo", cor: "var(--green, #16A34A)" };
  if (t === "agendou") return { texto: `Agendou${a.desfecho?.quando ? ` · ${a.desfecho.quando}` : ""}`, cor: "var(--blue, #2563EB)" };
  if (t === "transferiu") return { texto: "Passou pro SDR", cor: "var(--warn-ink, #92400E)" };
  if (t === "encerrada") return { texto: "Encerrou", cor: "var(--ink3, #6b7280)" };
  return { texto: `SDR assumiu${a.motivo ? ` (${a.motivo})` : ""}`, cor: "var(--ink2, #374151)" };
}

export default function Inicio({ sdrs }: { sdrs: Sdr[] }) {
  const { currentUser } = useQsAuth();
  const dock = useChatAppDock();
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [horario, setHorario] = useState<Horario>(HORARIO_PADRAO);
  const [ligados, setLigados] = useState<Record<string, boolean>>({});
  const [numeros, setNumeros] = useState<NumeroSdr[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [lista, setLista] = useState<Atendimento[] | null>(null);
  const [verLista, setVerLista] = useState(false);
  const [filtroSdr, setFiltroSdr] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [, setTique] = useState(0);

  const carregar = useCallback(async () => {
    const [c, p, a] = await Promise.all([
      supabase.from("ia_atend_config").select("ligada, horario, ligada_em").eq("id", 1).maybeSingle(),
      supabase.from("ia_atend_perfis").select("sdr_id, ligado_no_numero"),
      supabase.from("ia_atend_conversas")
        .select("lead_id, estado, sdr_id, iniciada_em, ultima_ia_em, msgs_ia, motivo, desfecho, lead:qs_leads(full_name, first_name, phone, owner_id)")
        .order("iniciada_em", { ascending: false }).limit(300),
    ]);
    if (c.error) notifyError(`Não li a configuração da IA: ${c.error.message}`);
    if (c.data) { setCfg(c.data as Cfg); setHorario({ ...HORARIO_PADRAO, ...((c.data as Cfg).horario || {}) }); }
    setLigados(Object.fromEntries(((p.data ?? []) as { sdr_id: string; ligado_no_numero: boolean }[]).map((x) => [x.sdr_id, !!x.ligado_no_numero])));
    setLista((a.data ?? []) as unknown as Atendimento[]);
  }, []);

  useEffect(() => {
    void carregar();
    chamarIa<{ numeros: NumeroSdr[] }>({ acao: "numeros_sdr" }).then((r) => setNumeros(r.numeros || [])).catch(() => setNumeros([]));
    const t = setInterval(() => { if (!document.hidden) { setTique((x) => x + 1); void carregar(); } }, 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    if (!aberto) { setTurnos([]); return; }
    supabase.from("ia_atend_turnos").select("id, em, cliente, baloes, enviados, avisos, estado, erro").eq("lead_id", aberto).order("em", { ascending: false }).limit(20)
      .then(({ data }) => setTurnos((data ?? []) as Turno[]));
  }, [aberto]);

  const nomeSdr = useCallback((id: string | null) => nomeCurtoSdr(sdrs.find((s) => s.id === id)?.name ?? "SDR"), [sdrs]);

  async function mudarGeral(ligar: boolean) {
    setSalvando(true);
    const { error } = await supabase.from("ia_atend_config")
      .update({ ligada: ligar, ligada_por: currentUser?.id ?? null, ligada_em: new Date().toISOString() }).eq("id", 1);
    setSalvando(false); setConfirmando(false);
    if (error) { notifyError(`Não mudou: ${error.message}`); return; }
    notifySuccess(ligar ? "IA ligada. Ela responde nos números com a chave do SDR ligada, dentro do horário." : "IA desligada. Nenhum cliente recebe mensagem dela.");
    void carregar();
  }

  async function mudarSdr(sdrId: string, ligar: boolean) {
    setLigados((l) => ({ ...l, [sdrId]: ligar }));
    const { error } = await supabase.from("ia_atend_perfis").upsert({ sdr_id: sdrId, ligado_no_numero: ligar, atualizado_em: new Date().toISOString() }, { onConflict: "sdr_id" });
    if (error) { setLigados((l) => ({ ...l, [sdrId]: !ligar })); notifyError(`Não mudou: ${error.message}`); }
  }

  async function salvarHorario() {
    if (!horario.dias.length && !(horario.dias_inteiros ?? []).length) { notifyError("Escolha pelo menos um dia."); return; }
    setSalvando(true);
    const { error } = await supabase.from("ia_atend_config").update({ horario }).eq("id", 1);
    setSalvando(false);
    if (error) notifyError(`Não salvou o horário: ${error.message}`);
    else { notifySuccess("Horário salvo."); void carregar(); }
  }

  const horarioMudou = JSON.stringify(horario) !== JSON.stringify({ ...HORARIO_PADRAO, ...(cfg?.horario || {}) });
  const agoraDentro = dentroDoHorario(cfg?.horario);
  const algumSdr = sdrs.some((s) => ligados[s.id]);
  const status = !cfg?.ligada ? { t: "Desligada: não fala com nenhum cliente.", c: "var(--ink3, #6b7280)" }
    : !algumSdr ? { t: "Ligada, mas nenhum SDR com a chave ligada: não fala com ninguém.", c: "var(--warn-ink, #92400E)" }
    : agoraDentro ? { t: "Atendendo agora.", c: "var(--green, #16A34A)" }
    : { t: "Ligada, fora do horário: volta sozinha quando o horário começar.", c: "var(--warn-ink, #92400E)" };

  const visiveis = useMemo(() => (lista ?? []).filter((a) => !filtroSdr || a.sdr_id === filtroSdr), [lista, filtroSdr]);
  const respondendo = (lista ?? []).filter((a) => a.estado === "ia").length;
  const agendou = (lista ?? []).filter((a) => a.desfecho?.tipo === "agendou").length;

  if (!cfg) return <p className="text-sm" style={ESTILO.fraco}>Carregando…</p>;

  return (
    <div className="space-y-4 max-w-4xl">
      {/* ── Liga/desliga ── */}
      <section className="rounded-xl p-4 space-y-4" style={ESTILO.card}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[220px]">
            <h2 className="text-base font-semibold" style={{ color: "var(--ink, #111)" }}>IA {cfg.ligada ? "ligada" : "desligada"}</h2>
            <p className="text-[13px] font-medium" style={{ color: status.c }}>{status.t}</p>
            {cfg.ligada_em && <p className="text-[11.5px]" style={ESTILO.fraco}>Última mudança: {quando(cfg.ligada_em)}</p>}
          </div>
          {!confirmando ? (
            <Chave ligada={cfg.ligada} rotulo="Ligar ou desligar a IA" disabled={salvando}
              onClick={() => (cfg.ligada ? void mudarGeral(false) : setConfirmando(true))} />
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2" style={{ background: "var(--warn-bg, #FEF3C7)" }}>
              <span className="text-[12.5px]" style={{ color: "var(--warn-ink, #92400E)" }}>Ela vai responder clientes de verdade. Confirma?</span>
              <button type="button" disabled={salvando} onClick={() => void mudarGeral(true)} className="rounded-lg px-3 py-1.5 text-[12.5px] font-bold" style={{ background: "var(--green, #16A34A)", color: "var(--on-positive, #fff)" }}>Ligar</button>
              <button type="button" onClick={() => setConfirmando(false)} className="text-[12.5px] underline" style={ESTILO.medio}>Cancelar</button>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-semibold" style={ESTILO.medio}>Em qual número ela atende</p>
          {sdrs.map((s) => {
            const n = numeros.find((x) => x.sdr_id === s.id);
            const temNumero = !!n?.conectado;
            return (
              <div key={s.id} className="flex items-center gap-3 rounded-lg px-3 py-2" style={{ border: "1px solid var(--line, #e5e7eb)" }}>
                <span className="flex-1 text-sm" style={{ color: "var(--ink, #111)" }}>
                  {s.name}
                  <span className="block text-[11.5px]" style={ESTILO.fraco}>
                    {temNumero ? `Número dela(e) conectado${n?.numero ? ` · ${n.numero}` : ""}` : "Sem número próprio conectado na Meta"}
                  </span>
                </span>
                <Chave ligada={!!ligados[s.id]} rotulo={`IA no número de ${s.name}`} disabled={!temNumero && !ligados[s.id]} onClick={() => void mudarSdr(s.id, !ligados[s.id])} />
              </div>
            );
          })}
        </div>
        <p className="text-[11.5px]" style={ESTILO.fraco}>
          Ela só entra em conversa nova se o SDR não falou com o cliente nas últimas 2 horas e o cliente não tem reunião marcada. O SDR pode assumir a qualquer momento pelo botão na conversa, ou respondendo (pelo QS ou pelo celular).
        </p>
      </section>

      {/* ── Lead novo: 1 minuto (10/12) ── */}
      <AberturaLead sdrs={sdrs} />

      {/* ── Horário ── */}
      <section className="rounded-xl p-4 space-y-3" style={ESTILO.card}>
        <div>
          <h2 className="text-base font-semibold" style={{ color: "var(--ink, #111)" }}>Horário de atendimento da IA</h2>
          <p className="text-[12.5px]" style={ESTILO.fraco}>Agora: {horarioPorExtenso(cfg.horario)} (horário de Brasília). Fora disso ela fica calada e o cliente espera o SDR.</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = horario.dias.includes(d);
            return (
              <button key={d} type="button" aria-pressed={on}
                onClick={() => setHorario((h) => ({ ...h, dias: on ? h.dias.filter((x) => x !== d) : [...h.dias, d] }))}
                className="rounded-lg px-3 py-1.5 text-[13px] font-semibold"
                style={on ? { background: "var(--ink, #111)", color: "var(--bg, #fff)" } : { border: "1px solid var(--line, #e5e7eb)", color: "var(--ink2, #374151)" }}>
                {DIAS_CURTOS[d]}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold" style={ESTILO.medio}>Das
            <input type="time" value={horario.inicio} onChange={(e) => setHorario((h) => ({ ...h, inicio: e.target.value }))} className="block mt-1 rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
          </label>
          <label className="text-xs font-semibold" style={ESTILO.medio}>Até
            <input type="time" value={horario.fim} onChange={(e) => setHorario((h) => ({ ...h, fim: e.target.value }))} className="block mt-1 rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
          </label>
          <button type="button" disabled={!horarioMudou || salvando} onClick={() => void salvarHorario()}
            className="rounded-lg px-3 py-2 text-[13px] font-bold text-white disabled:opacity-40" style={{ background: "var(--blue, #2563EB)" }}>
            Salvar horário
          </button>
        </div>
        <div className="space-y-1.5">
          <p className="text-xs font-semibold" style={ESTILO.medio}>Dia inteiro (24 h) em</p>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const on = (horario.dias_inteiros ?? []).includes(d);
              return (
                <button key={d} type="button" aria-pressed={on}
                  onClick={() => setHorario((h) => { const atual = h.dias_inteiros ?? []; return { ...h, dias_inteiros: on ? atual.filter((x) => x !== d) : [...atual, d] }; })}
                  className="rounded-lg px-3 py-1.5 text-[13px] font-semibold"
                  style={on ? { background: "var(--ink, #111)", color: "var(--bg, #fff)" } : { border: "1px solid var(--line, #e5e7eb)", color: "var(--ink2, #374151)" }}>
                  {DIAS_CURTOS[d]}
                </button>
              );
            })}
          </div>
        </div>
        <p className="text-[11.5px]" style={ESTILO.fraco}>Início igual ao fim = o dia inteiro. Início depois do fim (ex.: 19:00 até 08:00) = atende à noite.</p>
      </section>

      {/* ── Todos os atendimentos ── */}
      <section className="rounded-xl p-4 space-y-3" style={ESTILO.card}>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => setVerLista((v) => !v)}
            className="rounded-lg px-4 py-2 text-[13.5px] font-bold" style={{ background: "var(--ink, #111)", color: "var(--bg, #fff)" }}>
            {verLista ? "Fechar" : "Todos os atendimentos"} ({lista?.length ?? 0})
          </button>
          <span className="text-[12.5px]" style={ESTILO.fraco}>{respondendo} com a IA agora · {agendou} agendaram</span>
          {verLista && (
            <select value={filtroSdr} onChange={(e) => setFiltroSdr(e.target.value)} className="ml-auto rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}>
              <option value="">Todos os SDRs</option>
              {sdrs.map((s) => <option key={s.id} value={s.id}>{nomeCurtoSdr(s.name)} - IA</option>)}
            </select>
          )}
        </div>

        {verLista && (!visiveis.length ? (
          <p className="text-sm" style={ESTILO.fraco}>Nenhum atendimento ainda. Quando ela responder um cliente, aparece aqui.</p>
        ) : (
          <ul className="divide-y" style={{ borderColor: "var(--line, #e5e7eb)" }}>
            {visiveis.map((a) => {
              const s = situacao(a);
              const nome = a.lead?.full_name || a.lead?.first_name || "Cliente";
              return (
                <li key={a.lead_id} className="py-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="flex-1 min-w-[180px] text-sm" style={{ color: "var(--ink, #111)" }}>
                      <b>{nome}</b>
                      <span className="block text-[12px]" style={ESTILO.fraco}>
                        <b style={ESTILO.medio}>{nomeSdr(a.sdr_id)} - IA</b> · começou {quando(a.iniciada_em)} · {a.msgs_ia} mensage{a.msgs_ia === 1 ? "m" : "ns"} da IA
                      </span>
                    </span>
                    <span className="text-[12.5px] font-semibold" style={{ color: s.cor }}>{s.texto}</span>
                    <button type="button" onClick={() => setAberto(aberto === a.lead_id ? null : a.lead_id)} className="text-[12.5px] underline" style={ESTILO.medio}>
                      {aberto === a.lead_id ? "Esconder" : "O que ela fez"}
                    </button>
                    <button type="button" onClick={() => dock.openForLead({ leadId: a.lead_id, name: nome, phone: a.lead?.phone ?? null, ownerId: a.lead?.owner_id ?? null })}
                      className="rounded-lg px-2.5 py-1 text-[12.5px] font-semibold" style={{ border: "1px solid var(--line, #e5e7eb)", color: "var(--ink, #111)" }}>
                      Abrir conversa
                    </button>
                  </div>
                  {aberto === a.lead_id && (
                    <div className="mt-2 space-y-2 rounded-lg p-3" style={{ background: "var(--card2, #f9fafb)" }}>
                      {!turnos.length && <p className="text-[12.5px]" style={ESTILO.fraco}>Carregando…</p>}
                      {turnos.map((t) => (
                        <div key={t.id} className="text-[12.5px] space-y-1">
                          <p style={ESTILO.fraco}>{quando(t.em)}{t.estado && t.estado !== "aberta" ? ` · ${t.estado}` : ""}</p>
                          {t.cliente && <p style={ESTILO.medio}><b>Cliente:</b> {t.cliente}</p>}
                          {t.baloes?.map((b, i) => (
                            <p key={i} className="whitespace-pre-wrap" style={{ color: "var(--ink, #111)" }}>
                              <b>{nomeSdr(a.sdr_id)} - IA:</b> {b}{i >= t.enviados ? " (não enviado)" : ""}
                            </p>
                          ))}
                          {t.erro && <p style={{ color: "var(--red, #DC2626)" }}>Erro: {t.erro}</p>}
                          {t.avisos?.map((v, i) => <p key={i} style={{ color: "var(--warn-ink, #92400E)" }}>⚠ {v}</p>)}
                        </div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ))}
        <p className="text-[11.5px]" style={ESTILO.fraco}>
          No QS a mensagem aparece como <b>{nomeCurtoSdr(sdrs[0]?.name ?? "Mariana")} - IA</b>. O cliente vê só o nome do SDR em negrito, igual às mensagens normais.
        </p>
      </section>

      {/* ── Pedir ajuste ── */}
      <section className="space-y-2">
        <h2 className="text-base font-semibold" style={{ color: "var(--ink, #111)" }}>Pedir ajuste</h2>
        <PedirAjuste />
      </section>
    </div>
  );
}
