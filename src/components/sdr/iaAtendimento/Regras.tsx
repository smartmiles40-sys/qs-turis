// src/components/sdr/iaAtendimento/Regras.tsx
// Regras gerais + método SPIN/BANT + modelos. {SDR} vira o nome do SDR.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, quando, type Config } from "./dados";

const MODELOS = ["gpt-5-mini", "gpt-5", "gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini"];

export default function Regras() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const [ed, setEd] = useState<Config | null>(null);

  const carregar = useCallback(async () => {
    const { data, error } = await supabase.from("ia_atend_config").select("*").eq("id", 1).maybeSingle();
    if (error) { notifyError(error.message); return; }
    setCfg(data as Config | null);
    setEd(data as Config | null);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  if (!ed || !cfg) return <p className="text-sm" style={ESTILO.fraco}>Carregando… (se não aparecer nada, falta aplicar a migration 0432)</p>;
  const mudou = JSON.stringify(ed) !== JSON.stringify(cfg);

  const salvar = async () => {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_config").update({
      modelo: ed.modelo.trim(), modelo_revisor: ed.modelo_revisor.trim(), regras_base: ed.regras_base, metodo: ed.metodo,
      revisor_ligado: ed.revisor_ligado, atualizado_em: new Date().toISOString(), atualizado_por: u.user?.id ?? null,
    }).eq("id", 1);
    if (error) { notifyError(error.message); return; }
    notifySuccess("Regras salvas — valem na próxima resposta.");
    await carregar();
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3 rounded-xl p-3 text-xs" style={ESTILO.card}>
        <label style={ESTILO.medio}>Modelo do atendimento
          <input list="ia-modelos" value={ed.modelo} onChange={(e) => setEd({ ...ed, modelo: e.target.value })} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
        </label>
        <label style={ESTILO.medio}>Modelo do revisor / voz
          <input list="ia-modelos" value={ed.modelo_revisor} onChange={(e) => setEd({ ...ed, modelo_revisor: e.target.value })} className="mt-1 block rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo} />
        </label>
        <datalist id="ia-modelos">{MODELOS.map((m) => <option key={m} value={m} />)}</datalist>
        <label className="flex items-center gap-1.5 pb-2" style={ESTILO.medio}>
          <input type="checkbox" checked={ed.revisor_ligado} onChange={(e) => setEd({ ...ed, revisor_ligado: e.target.checked })} />
          revisor diário ligado (propõe lições às 6h)
        </label>
        <span className="ml-auto pb-2" style={ESTILO.fraco}>Última mudança {quando(cfg.atualizado_em)}</span>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <label className="block space-y-1 rounded-xl p-3 text-xs" style={{ ...ESTILO.card, ...ESTILO.medio }}>
          <span className="text-sm font-semibold" style={{ color: "var(--ink, #111)" }}>Regras gerais</span>
          <span className="block" style={ESTILO.fraco}>Quem ela é, o objetivo e o que nunca fazer. <code>{"{SDR}"}</code> vira o nome do SDR.</span>
          <textarea value={ed.regras_base} onChange={(e) => setEd({ ...ed, regras_base: e.target.value })} rows={26} className="w-full rounded-lg border px-2 py-1.5 font-mono text-[12px] leading-relaxed" style={ESTILO.campo} />
        </label>
        <label className="block space-y-1 rounded-xl p-3 text-xs" style={{ ...ESTILO.card, ...ESTILO.medio }}>
          <span className="text-sm font-semibold" style={{ color: "var(--ink, #111)" }}>Método SPIN + BANT</span>
          <span className="block" style={ESTILO.fraco}>Como ela conduz e quando agenda.</span>
          <textarea value={ed.metodo} onChange={(e) => setEd({ ...ed, metodo: e.target.value })} rows={26} className="w-full rounded-lg border px-2 py-1.5 font-mono text-[12px] leading-relaxed" style={ESTILO.campo} />
        </label>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setEd(cfg)} disabled={!mudou} className="rounded-lg border px-3 py-1.5 text-sm disabled:opacity-40" style={ESTILO.campo}>Descartar</button>
        <button type="button" onClick={() => void salvar()} disabled={!mudou} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40" style={{ background: "var(--green, #12A18A)" }}>Salvar regras</button>
      </div>
    </div>
  );
}
