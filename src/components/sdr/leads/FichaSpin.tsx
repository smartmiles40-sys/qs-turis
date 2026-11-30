// src/components/sdr/leads/FichaSpin.tsx
// -----------------------------------------------------------------------------
// A FICHA SPIN/BANT DO LEAD, NA FRENTE DE QUEM ATENDE (Bruno, 30/11/2026):
// "é importante mantermos a ficha do SPIN para todos os SDRs acompanharem pós
// primeiro contato".
//
// Uma ficha por lead (ia_atend_ficha_lead). Quem preenche: a IA de atendimento
// (quando ela estiver no número) e o próprio SDR, à mão. Cada campo guarda quem
// escreveu por último — o SDR que pega o lead depois sabe de onde veio a info.
// A RLS (0434) segue a do qs_leads: quem enxerga o lead, lê e edita a ficha.
//
// Salva sozinho ao sair do campo. Fechada por padrão no card da Fila (uma linha
// só), pra não empurrar o botão de ligar pra baixo.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError } from "@/lib/qs/notify";
import { useQsAuth } from "@/contexts/QsAuthContext";

type Autor = { por?: string | null; nome?: string; em?: string; ia?: boolean };

const CAMPOS: { k: string; rot: string; dica: string }[] = [
  { k: "destino_interesse", rot: "Destino de interesse", dica: "Qual expedição chamou a atenção?" },
  { k: "situacao", rot: "S · Situação", dica: "Quem viaja, já viajou em grupo, o que despertou o interesse" },
  { k: "problema", rot: "P · Problema", dica: "O que trava ou preocupa (tempo, dinheiro, companhia, segurança)" },
  { k: "implicacao", rot: "I · Implicação", dica: "O que perde se adiar ou se for sozinho" },
  { k: "necessidade_solucao", rot: "N · Necessidade de solução", dica: "Como seria a viagem ideal pra ele" },
  { k: "orcamento", rot: "B · Orçamento", dica: "A faixa faz sentido? Precisa parcelar?" },
  { k: "decisor", rot: "A · Quem decide", dica: "Decide sozinho? Quem vai junto?" },
  { k: "necessidade", rot: "N · O que espera da viagem", dica: "Descanso, aventura, cultura, fotografia…" },
  { k: "momento", rot: "T · Momento", dica: "Quando quer viajar? A data da turma serve?" },
  { k: "pessoas", rot: "Pessoas", dica: "Quantas pessoas" },
  { k: "email", rot: "E-mail", dica: "Pro convite da reunião" },
  { k: "temperatura", rot: "Temperatura", dica: "fria, morna ou quente" },
  { k: "observacoes", rot: "Observações", dica: "Qualquer coisa que o próximo precisa saber" },
];

export interface FichaSpinProps {
  leadId: string | null | undefined;
  /** "hero" = card da Fila (fechada, 1 linha) · "coluna" = ficha do lead · "ficha" = painel do closer */
  variante?: "hero" | "coluna" | "ficha";
}

const quandoCurto = (iso?: string) => (iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");

export default function FichaSpin({ leadId, variante = "hero" }: FichaSpinProps) {
  const { currentUser } = useQsAuth();
  const [ficha, setFicha] = useState<Record<string, string>>({});
  const [autores, setAutores] = useState<Record<string, Autor>>({});
  const [rascunho, setRascunho] = useState<Record<string, string>>({});
  const [aberta, setAberta] = useState(variante !== "hero");
  const [carregou, setCarregou] = useState(false);

  const carregar = useCallback(async () => {
    if (!leadId) return;
    const { data, error } = await supabase.from("ia_atend_ficha_lead").select("ficha, autores").eq("lead_id", leadId).maybeSingle();
    if (error) { setCarregou(true); return; } // sem permissão / tabela fora do ar: some calado
    setFicha((data?.ficha as Record<string, string>) ?? {});
    setAutores((data?.autores as Record<string, Autor>) ?? {});
    setRascunho({});
    setCarregou(true);
  }, [leadId]);

  useEffect(() => { setCarregou(false); setFicha({}); setAutores({}); void carregar(); }, [carregar]);

  const salvar = async (k: string) => {
    if (!leadId) return;
    const novo = (rascunho[k] ?? "").trim();
    if (novo === (ficha[k] ?? "")) { setRascunho((r) => { const c = { ...r }; delete c[k]; return c; }); return; }
    const fichaNova = { ...ficha };
    if (novo) fichaNova[k] = novo; else delete fichaNova[k];
    const autoresNovos = { ...autores, [k]: { por: currentUser?.id ?? null, nome: (currentUser?.name ?? "").split(" ")[0], em: new Date().toISOString() } };
    setFicha(fichaNova);
    setAutores(autoresNovos);
    setRascunho((r) => { const c = { ...r }; delete c[k]; return c; });
    const { error } = await supabase.from("ia_atend_ficha_lead").upsert({
      lead_id: leadId, ficha: fichaNova, autores: autoresNovos, atualizada_em: new Date().toISOString(), atualizada_por: currentUser?.id ?? null,
    });
    if (error) { notifyError(`Não salvou a ficha: ${error.message}`); void carregar(); }
  };

  if (!leadId || !carregou) return null;
  const preenchidos = CAMPOS.filter((c) => ficha[c.k]).length;
  const daIa = Object.values(autores).some((a) => a?.ia);

  const corpo = (
    <div className="grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: variante === "hero" ? "1fr" : "repeat(auto-fill, minmax(220px, 1fr))" }}>
      {CAMPOS.map((c) => {
        const valor = rascunho[c.k] ?? ficha[c.k] ?? "";
        const a = autores[c.k];
        return (
          <label key={c.k} className="block min-w-0">
            <span className="flex items-baseline justify-between gap-2">
              <span className="text-[11.5px] font-semibold" style={{ color: "var(--ink2)" }}>{c.rot}</span>
              {a && ficha[c.k] && <span className="truncate text-[10px]" style={{ color: "var(--ink3)" }}>{a.ia ? "pela IA" : a.nome || "alguém"} · {quandoCurto(a.em)}</span>}
            </span>
            {c.k === "temperatura" ? (
              <select value={valor} onChange={(e) => { setRascunho((r) => ({ ...r, [c.k]: e.target.value })); }} onBlur={() => void salvar(c.k)}
                className="mt-0.5 w-full rounded-md border px-2 py-1 text-[12.5px]" style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}>
                <option value="">—</option><option value="fria">fria</option><option value="morna">morna</option><option value="quente">quente</option>
              </select>
            ) : (
              <textarea value={valor} placeholder={c.dica} rows={valor.length > 60 ? 2 : 1}
                onChange={(e) => setRascunho((r) => ({ ...r, [c.k]: e.target.value }))} onBlur={() => void salvar(c.k)}
                className="mt-0.5 w-full resize-y rounded-md border px-2 py-1 text-[12.5px] leading-snug" style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }} />
            )}
          </label>
        );
      })}
    </div>
  );

  const cabecalho = (
    <button type="button" onClick={() => setAberta((v) => !v)} className="flex w-full items-center gap-1.5 text-left" aria-expanded={aberta}>
      <span className="text-[12px] font-bold" style={{ color: "var(--ink)" }}>{aberta ? "▾" : "▸"} Ficha SPIN / BANT</span>
      <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>
        {preenchidos ? `${preenchidos} de ${CAMPOS.length} preenchidos${daIa ? " · parte pela IA" : ""}` : "vazia — anote o que descobrir no contato"}
      </span>
    </button>
  );

  if (variante === "coluna") {
    return (
      <section className="fl-card" aria-label="Ficha SPIN/BANT">
        <div>
          {cabecalho}
          <p className="fl-mudo" style={{ marginTop: 4 }}>O que já se sabe do cliente. Salva sozinho; todo o time vê.</p>
        </div>
        {aberta && corpo}
      </section>
    );
  }
  if (variante === "ficha") {
    return (
      <div className="rounded-xl border p-5" style={{ background: "var(--card)", borderColor: "var(--line)" }}>
        {cabecalho}
        <p className="mb-3 mt-1 text-xs" style={{ color: "var(--ink3)" }}>O que o SDR (ou a IA) descobriu antes da reunião.</p>
        {aberta && corpo}
      </div>
    );
  }
  return (
    <div className="rounded-xl px-3.5 py-2" style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
      {cabecalho}
      {aberta && <div className="mt-2">{corpo}</div>}
    </div>
  );
}
