// src/components/sdr/iaAtendimento/PedirAjuste.tsx
// -----------------------------------------------------------------------------
// "Pedir ajuste" (Bruno, 30/11/2026): a supervisão escreve em português o que
// quer mudar na IA, o Claude (api/ia-ajustes.js) propõe as mudanças nos textos
// que ela segue, e a pessoa aprova uma a uma. Aplicar usa a sessão de quem
// aprovou: o histórico da aba Regras grava o nome e o Desfazer funciona.
// -----------------------------------------------------------------------------

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { ESTILO } from "./dados";
import { authHeaders } from "@/lib/qs/waInbox";

interface Mudanca { alvo: "regras" | "metodo" | "observacoes" | "licao"; slug: string; trocar: string; por: string; resumo: string }
interface Recusada extends Partial<Mudanca> { motivo: string }
interface Proposta { resposta: string; mudancas: Mudanca[]; recusadas: Recusada[]; finais: Record<string, string> }
interface Fala { de: "voce" | "assistente"; texto: string; proposta?: Proposta; aplicada?: boolean }

const ONDE: Record<Mudanca["alvo"], string> = { regras: "Regras gerais", metodo: "Método SPIN/BANT", observacoes: "Observações do destino", licao: "Nova lição" };

const EXEMPLOS = [
  "Ela não pode prometer que vai confirmar e retornar depois",
  "No Egito, criança só a partir de 12 anos",
  "A reunião com o especialista dura 40 minutos",
  "Quando perguntarem de seguro viagem, dizer que está incluso",
];

export default function PedirAjuste() {
  const { currentUser } = useQsAuth();
  const [falas, setFalas] = useState<Fala[]>([]);
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState(false);
  const [aplicando, setAplicando] = useState<number | null>(null);

  const pedir = async (t = texto) => {
    const pedido = t.trim();
    if (!pedido || pensando) return;
    const historico = falas.map((f) => ({ de: f.de === "voce" ? "voce" : "assistente", texto: f.texto }));
    setFalas((l) => [...l, { de: "voce", texto: pedido }]);
    setTexto("");
    setPensando(true);
    try {
      const r = await fetch("/api/ia-ajustes", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ pedido, conversa: historico }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Erro ${r.status}`);
      setFalas((l) => [...l, { de: "assistente", texto: j.resposta || "Pronto, veja a proposta abaixo.", proposta: j }]);
    } catch (e) {
      setFalas((l) => [...l, { de: "assistente", texto: `Não consegui agora: ${(e as Error).message}` }]);
    } finally { setPensando(false); }
  };

  const aplicar = async (i: number) => {
    const p = falas[i]?.proposta;
    if (!p) return;
    setAplicando(i);
    try {
      const agora = new Date().toISOString();
      const cfg: Record<string, string> = {};
      if (p.finais.regras !== undefined) cfg.regras_base = p.finais.regras;
      if (p.finais.metodo !== undefined) cfg.metodo = p.finais.metodo;
      if (Object.keys(cfg).length) {
        const { error } = await supabase.from("ia_atend_config").update({ ...cfg, atualizado_em: agora, atualizado_por: currentUser?.id ?? null }).eq("id", 1);
        if (error) throw error;
      }
      for (const [k, v] of Object.entries(p.finais)) {
        if (!k.startsWith("observacoes:")) continue;
        const { error } = await supabase.from("ia_atend_site").update({ notas_time: v, notas_por: currentUser?.id ?? null, notas_em: agora }).eq("slug", k.slice(12));
        if (error) throw error;
      }
      const licoes = p.mudancas.filter((m) => m.alvo === "licao");
      if (licoes.length) {
        const { error } = await supabase.from("ia_atend_licoes").insert(licoes.map((m) => ({
          sdr_id: null, texto: m.por, origem: "manual", status: "aprovada", criada_por: currentUser?.id ?? null, decidida_em: agora, decidida_por: currentUser?.id ?? null,
        })));
        if (error) throw error;
      }
      setFalas((l) => l.map((f, j) => (j === i ? { ...f, aplicada: true } : f)));
      notifySuccess("Aplicado. A IA já segue isso na próxima mensagem. Dá pra desfazer na aba Regras › Histórico.");
    } catch (e) { notifyError(`Não aplicou: ${(e as Error).message}`); }
    finally { setAplicando(null); }
  };

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-3">
      <div className="rounded-xl border p-4 text-sm" style={ESTILO.card}>
        <b>Peça em português o que a IA deve mudar.</b>{" "}
        <span style={ESTILO.fraco}>O assistente mostra exatamente o que vai mudar e só aplica quando você aprovar. Preço, roteiro e datas vêm sozinhos do site e do cadastro, não daqui.</span>
      </div>

      {!falas.length && (
        <div className="flex flex-wrap gap-2">
          {EXEMPLOS.map((e) => (
            <button key={e} type="button" onClick={() => setTexto(e)} className="rounded-full border px-3 py-1 text-xs" style={ESTILO.campo}>{e}</button>
          ))}
        </div>
      )}

      {falas.map((f, i) => (
        <div key={i} className={f.de === "voce" ? "self-end max-w-[85%]" : "self-start w-full"}>
          {f.de === "voce" ? (
            <div className="whitespace-pre-wrap rounded-2xl rounded-tr-sm px-3 py-2 text-sm" style={{ background: "var(--accent-soft, #E0E7FF)", color: "var(--ink)" }}>{f.texto}</div>
          ) : (
            <div className="rounded-xl border p-3 text-sm" style={ESTILO.card}>
              <p className="whitespace-pre-wrap">{f.texto}</p>
              {f.proposta && f.proposta.mudancas.length > 0 && (
                <div className="mt-3 flex flex-col gap-2">
                  {f.proposta.mudancas.map((m, k) => (
                    <div key={k} className="rounded-lg border p-2.5" style={{ borderColor: "var(--line)" }}>
                      <div className="text-xs font-semibold" style={{ color: "var(--ink2)" }}>{ONDE[m.alvo]}{m.slug ? ` · ${m.slug}` : ""}</div>
                      <div className="mt-0.5 text-[13px]">{m.resumo}</div>
                      {m.trocar && (
                        <div className="mt-1.5 whitespace-pre-wrap rounded px-2 py-1 text-xs line-through" style={{ background: "var(--err-bg, #FEE2E2)", color: "var(--err-ink, #991B1B)" }}>{m.trocar}</div>
                      )}
                      <div className="mt-1 whitespace-pre-wrap rounded px-2 py-1 text-xs" style={{ background: "var(--ok-bg, #DCFCE7)", color: "var(--ink)" }}>{m.por}</div>
                    </div>
                  ))}
                  {f.aplicada ? (
                    <span className="text-xs font-semibold" style={{ color: "var(--green, #12A18A)" }}>✓ Aplicado</span>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" disabled={aplicando !== null} onClick={() => void aplicar(i)} className="rounded-lg px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50" style={{ background: "var(--green, #12A18A)" }}>
                        {aplicando === i ? "Aplicando…" : "Aplicar"}
                      </button>
                      <span className="self-center text-xs" style={ESTILO.fraco}>ou escreva abaixo o que ajustar na proposta</span>
                    </div>
                  )}
                </div>
              )}
              {f.proposta && f.proposta.recusadas.length > 0 && (
                <p className="mt-2 text-xs" style={ESTILO.fraco}>Deixei de fora {f.proposta.recusadas.length} mudança(s) que não batiam com o texto atual. Se faltar algo, peça de novo.</p>
              )}
            </div>
          )}
        </div>
      ))}
      {pensando && <div className="self-start text-xs" style={ESTILO.fraco}>Pensando na mudança…</div>}

      <div className="sticky bottom-0 flex items-end gap-2 rounded-xl border p-2" style={ESTILO.card}>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} placeholder="Ex.: quando o cliente perguntar de seguro viagem, ela deve dizer que…"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void pedir(); } }}
          className="flex-1 resize-none rounded-lg border px-3 py-2 text-sm" style={ESTILO.campo} />
        <button type="button" disabled={pensando || !texto.trim()} onClick={() => void pedir()} className="rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" style={{ background: "var(--blue, #2563EB)" }}>Pedir</button>
      </div>
    </div>
  );
}
