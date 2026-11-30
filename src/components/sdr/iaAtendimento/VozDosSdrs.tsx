// src/components/sdr/iaAtendimento/VozDosSdrs.tsx
// A voz de cada SDR: números medidos nas mensagens reais (90 dias), o guia de
// estilo que a IA segue (gerado e editável) e as conversas que viraram reunião.
// Recalcula sozinho toda semana; texto editado à mão fica travado.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, chamarIa, quando, type Perfil, type Sdr } from "./dados";

export default function VozDosSdrs({ sdrs, sdrId, onSdr }: { sdrs: Sdr[]; sdrId: string; onSdr: (id: string) => void }) {
  const [perfil, setPerfil] = useState<Perfil | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [calculando, setCalculando] = useState(false);
  const [estilo, setEstilo] = useState("");
  const [instrucoes, setInstrucoes] = useState("");
  const [verExemplo, setVerExemplo] = useState<number | null>(null);
  const nome = sdrs.find((s) => s.id === sdrId)?.name ?? "SDR";

  const carregar = useCallback(async () => {
    if (!sdrId) return;
    setCarregando(true);
    const { data, error } = await supabase.from("ia_atend_perfis").select("*").eq("sdr_id", sdrId).maybeSingle();
    setCarregando(false);
    if (error) { notifyError(error.message); return; }
    const p = (data ?? null) as Perfil | null;
    setPerfil(p);
    setEstilo(p?.estilo ?? "");
    setInstrucoes(p?.instrucoes ?? "");
  }, [sdrId]);

  useEffect(() => { void carregar(); }, [carregar]);

  const recalcular = async (forcarEstilo: boolean) => {
    setCalculando(true);
    try {
      await chamarIa({ acao: "recalcular_perfil", sdr_id: sdrId, forcar_estilo: forcarEstilo });
      notifySuccess(`Voz de ${nome} recalculada.`);
      await carregar();
    } catch (e) { notifyError((e as Error).message); }
    finally { setCalculando(false); }
  };

  const salvar = async () => {
    const mudouEstilo = estilo !== (perfil?.estilo ?? "");
    const { error } = await supabase.from("ia_atend_perfis").upsert({
      sdr_id: sdrId,
      estilo,
      instrucoes,
      ...(mudouEstilo ? { estilo_travado: true } : {}),
      atualizado_em: new Date().toISOString(),
    });
    if (error) { notifyError(error.message); return; }
    notifySuccess(mudouEstilo ? "Salvo. O guia editado não será sobrescrito no recálculo semanal." : "Salvo.");
    await carregar();
  };

  const destravar = async () => {
    const { error } = await supabase.from("ia_atend_perfis").update({ estilo_travado: false }).eq("sdr_id", sdrId);
    if (error) { notifyError(error.message); return; }
    await carregar();
  };

  const m = perfil?.metricas ?? {};
  const alterado = estilo !== (perfil?.estilo ?? "") || instrucoes !== (perfil?.instrucoes ?? "");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs" style={ESTILO.medio}>SDR
          <select value={sdrId} onChange={(e) => onSdr(e.target.value)} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}>
            {sdrs.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => void recalcular(false)} disabled={calculando} className="rounded-lg px-3 py-2 text-sm font-semibold text-white disabled:opacity-40" style={{ background: "var(--blue, #2563EB)" }}>
          {calculando ? "Lendo as mensagens… (até 1 min)" : perfil ? "Recalcular agora" : "Calcular a voz"}
        </button>
        <span className="text-xs" style={ESTILO.fraco}>
          {perfil?.calculado_em ? `Calculado em ${quando(perfil.calculado_em)} com ${perfil.mensagens_base} mensagens. Recalcula sozinho toda semana.` : "Ainda não calculado."}
        </span>
      </div>

      {carregando ? <p className="text-sm" style={ESTILO.fraco}>Carregando…</p> : !perfil ? (
        <div className="rounded-xl p-6 text-sm" style={ESTILO.card}>
          A IA ainda não conhece o jeito de {nome}. Clique em <b>Calcular a voz</b>: ela lê as mensagens que {nome} mandou nos últimos 90 dias (tirando textos prontos e mensagens automáticas) e as conversas que viraram reunião.
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-3">
            <div className="space-y-2 rounded-xl p-3" style={ESTILO.card}>
              <div className="flex items-center justify-between gap-2">
                <div className="text-sm font-semibold">Guia de estilo que a IA segue</div>
                {perfil.estilo_travado && (
                  <span className="text-[11px]" style={ESTILO.fraco}>
                    🔒 editado à mão · <button type="button" className="underline" onClick={() => void destravar()}>deixar o recálculo atualizar</button>
                    {" · "}<button type="button" className="underline" onClick={() => void recalcular(true)} disabled={calculando}>gerar de novo agora</button>
                  </span>
                )}
              </div>
              <textarea value={estilo} onChange={(e) => setEstilo(e.target.value)} rows={16} className="w-full rounded-lg border px-2 py-1.5 font-mono text-[12px] leading-relaxed" style={ESTILO.campo} />
              <label className="block text-xs" style={ESTILO.medio}>Observações suas sobre {nome} (entram no prompt)
                <textarea value={instrucoes} onChange={(e) => setInstrucoes(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}
                  placeholder="Ex.: chama o cliente pelo apelido; nunca manda áudio; usa 'especialista' e não 'closer'." />
              </label>
              <div className="flex justify-end">
                <button type="button" onClick={() => void salvar()} disabled={!alterado} className="rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-40" style={{ background: "var(--green, #12A18A)", color: "var(--on-positive, #fff)" }}>Salvar</button>
              </div>
            </div>

            <div className="space-y-2 rounded-xl p-3" style={ESTILO.card}>
              <div className="text-sm font-semibold">Conversas de {nome} que viraram reunião ({perfil.exemplos.length})</div>
              <p className="text-xs" style={ESTILO.fraco}>As 3 primeiras entram no prompt como referência de tom e condução.</p>
              <div className="flex flex-wrap gap-2">
                {perfil.exemplos.map((c, i) => (
                  <button key={i} type="button" onClick={() => setVerExemplo(verExemplo === i ? null : i)} className="rounded-lg border px-2 py-1 text-xs" style={{ ...ESTILO.campo, background: verExemplo === i ? "var(--accent-soft, #EEF2FF)" : undefined }}>
                    Exemplo {i + 1}{i < 3 ? " · no prompt" : ""}{c.realizada ? " · reunião aconteceu" : ""}
                  </button>
                ))}
              </div>
              {verExemplo != null && perfil.exemplos[verExemplo] && (
                <div className="max-h-[50vh] space-y-1.5 overflow-y-auto rounded-lg p-2" style={{ background: "var(--bg, #f7f7f5)" }}>
                  {perfil.exemplos[verExemplo].msgs.map((x, i) => (
                    <div key={i} className={`flex ${x.de === "sdr" ? "justify-end" : "justify-start"}`}>
                      <div className="max-w-[80%] whitespace-pre-wrap rounded-xl px-2.5 py-1.5 text-[12px]" style={{ background: x.de === "sdr" ? "var(--wa-soft, #DCF8C6)" : "var(--card, #fff)" }}>{x.t}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="space-y-2 rounded-xl p-3 text-xs" style={ESTILO.card}>
            <div className="text-sm font-semibold">Números de {nome}</div>
            <Linha r="Mensagens analisadas" v={`${m.mensagens ?? 0}`} />
            <Linha r="Textos prontos descartados" v={`${m.descartadas_script ?? 0}`} />
            <Linha r="Tamanho típico do balão" v={`${Math.round(m.tamanho_mediano ?? 0)} caracteres`} />
            <Linha r="Balão longo (90%)" v={`até ${Math.round(m.tamanho_p90 ?? 0)}`} />
            <Linha r="Com emoji" v={`${m.pct_emoji ?? 0}%`} />
            <Linha r="Termina em pergunta" v={`${m.pct_pergunta ?? 0}%`} />
            <Linha r="Quebra de linha no balão" v={`${m.pct_quebra_linha ?? 0}%`} />
            <Linha r='Espaço antes do "?"' v={`${m.pct_espaco_antes_interrogacao ?? 0}%`} />
            <Linha r="Risada (kkk, haha)" v={`${m.pct_kkk ?? 0}%`} />
            <div className="pt-1 font-medium" style={ESTILO.medio}>Emojis</div>
            <div className="text-base leading-relaxed">{(m.emojis ?? []).map((e) => <span key={e.e} title={`${e.n}x`} className="mr-1">{e.e}</span>)}</div>
            <div className="pt-1 font-medium" style={ESTILO.medio}>Como começa</div>
            <div>{(m.aberturas ?? []).slice(0, 10).map((a) => a.w).join(" · ")}</div>
            <div className="pt-1 font-medium" style={ESTILO.medio}>Respostas curtas que repete</div>
            <div className="space-y-0.5">{(m.curtas ?? []).slice(0, 12).map((c) => <div key={c.t}>“{c.t}” <span style={ESTILO.fraco}>{c.n}x</span></div>)}</div>
          </div>
        </div>
      )}
    </div>
  );
}

function Linha({ r, v }: { r: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span style={ESTILO.fraco}>{r}</span>
      <span className="font-medium tabular-nums">{v}</span>
    </div>
  );
}
