// src/components/sdr/iaAtendimento/Conhecimento.tsx
// O que a IA sabe das viagens:
//  • TURMAS (ao vivo do cadastro de Expedições): datas + se tem vaga. A IA só
//    enxerga "com vaga"/"grupo fechado" — o número fica aqui, pra você.
//  • FICHAS (texto das páginas oficiais, gloria_fontes): roteiro, incluso, faixa
//    de preço, perguntas frequentes. Editáveis aqui; vale na próxima resposta.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, dataBr, quando, type Fonte, type Turma } from "./dados";

const ORDEM_SECAO = ["resumo", "roteiro", "incluso", "nao-incluso", "investimento", "faq", "contexto-do-destino", "por-que-com-a-agencia", "catalogo", "sobre"];

export default function Conhecimento() {
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [fontes, setFontes] = useState<Fonte[]>([]);
  const [slug, setSlug] = useState<string>("");
  const [rascunho, setRascunho] = useState<Record<number, string>>({});

  const carregar = useCallback(async () => {
    const [t, f] = await Promise.all([
      supabase.rpc("ia_atend_turmas"),
      supabase.from("gloria_fontes").select("*").eq("ativo", true).order("slug"),
    ]);
    if (t.error) notifyError(t.error.message); else setTurmas((t.data ?? []) as Turma[]);
    if (f.error) notifyError(f.error.message); else setFontes((f.data ?? []) as Fonte[]);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const slugs = useMemo(() => [...new Set(fontes.map((f) => f.slug))].sort(), [fontes]);
  useEffect(() => { if (!slug && slugs.length) setSlug(slugs.find((s) => s !== "agencia") ?? slugs[0]); }, [slug, slugs]);
  const secoes = useMemo(() => fontes.filter((f) => f.slug === slug)
    .sort((a, b) => ORDEM_SECAO.indexOf(a.secao) - ORDEM_SECAO.indexOf(b.secao)), [fontes, slug]);

  const vincular = async (t: Turma, novo: string) => {
    const r = novo
      ? await supabase.from("ia_atend_vinculo").upsert({ expedicao_id: t.id, slug: novo })
      : await supabase.from("ia_atend_vinculo").delete().eq("expedicao_id", t.id);
    if (r.error) { notifyError(r.error.message); return; }
    setTurmas((l) => l.map((x) => (x.id === t.id ? { ...x, slug: novo || null } : x)));
  };

  const salvarSecao = async (f: Fonte) => {
    const conteudo = rascunho[f.id];
    if (conteudo == null) return;
    const { error } = await supabase.from("gloria_fontes").update({ conteudo, atualizada_em: new Date().toISOString() }).eq("id", f.id);
    if (error) { notifyError(error.message); return; }
    notifySuccess("Ficha salva — a IA usa na próxima resposta.");
    setRascunho((r) => { const n = { ...r }; delete n[f.id]; return n; });
    await carregar();
  };

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <div>
          <div className="text-sm font-semibold">Turmas à venda (ao vivo)</div>
          <p className="text-xs" style={ESTILO.fraco}>Datas e vagas vêm do cadastro de Expedições. A IA nunca vê nem fala o número: só “com vaga” ou “grupo fechado”. Se a ficha disser outra data, vale a daqui.</p>
        </div>
        <div className="overflow-x-auto rounded-xl" style={ESTILO.card}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left" style={ESTILO.fraco}>
                <th className="px-3 py-2">Turma</th><th className="px-3 py-2">Datas</th><th className="px-3 py-2 text-right">Vagas</th><th className="px-3 py-2">A IA vê</th><th className="px-3 py-2">Ficha (roteiro/preço)</th>
              </tr>
            </thead>
            <tbody>
              {turmas.map((t) => (
                <tr key={t.id} className="border-t" style={{ borderColor: "var(--line, #e5e7eb)" }}>
                  <td className="px-3 py-1.5 font-medium">{t.nome}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">{dataBr(t.data_embarque)} → {dataBr(t.data_retorno)}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{t.ocupados}/{t.pax_planejados}</td>
                  <td className="px-3 py-1.5">
                    <span className="rounded px-1.5 py-0.5 text-[11px] font-medium" style={t.vagas > 0 ? { background: "var(--ok-bg, #DCFCE7)", color: "var(--green, #12A18A)" } : { background: "var(--err-bg, #FEE2E2)", color: "var(--err-ink, #b91c1c)" }}>
                      {t.vagas > 0 ? "com vaga" : "grupo fechado"}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">
                    <select value={t.slug ?? ""} onChange={(e) => void vincular(t, e.target.value)} className="rounded border px-1.5 py-0.5" style={{ ...ESTILO.campo, borderColor: t.slug ? "var(--line, #e5e7eb)" : "var(--orange, #F5821F)" }}>
                      <option value="">— sem ficha —</option>
                      {slugs.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
              {!turmas.length && <tr><td colSpan={5} className="px-3 py-6 text-center" style={ESTILO.fraco}>Nenhuma turma à venda.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <div className="text-sm font-semibold">Fichas das expedições</div>
            <p className="text-xs" style={ESTILO.fraco}>Texto que a IA consulta (vem das páginas oficiais). Mudou preço, roteiro ou incluso? Ajuste aqui.</p>
          </div>
          <select value={slug} onChange={(e) => setSlug(e.target.value)} className="ml-auto rounded-lg border px-2 py-1.5 text-sm" style={ESTILO.campo}>
            {slugs.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {secoes.map((f) => {
            const valor = rascunho[f.id] ?? f.conteudo;
            const mudou = rascunho[f.id] != null && rascunho[f.id] !== f.conteudo;
            return (
              <div key={f.id} className="space-y-1.5 rounded-xl p-3" style={ESTILO.card}>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold uppercase tracking-wide" style={ESTILO.medio}>{f.secao}</span>
                  <span style={ESTILO.fraco}>atualizada {quando(f.atualizada_em)}</span>
                </div>
                <textarea value={valor} onChange={(e) => setRascunho((r) => ({ ...r, [f.id]: e.target.value }))} rows={Math.min(18, Math.max(5, valor.split("\n").length + 1))}
                  className="w-full rounded-lg border px-2 py-1.5 text-[12px] leading-relaxed" style={ESTILO.campo} />
                {mudou && (
                  <div className="flex justify-end gap-2 text-xs">
                    <button type="button" className="underline" onClick={() => setRascunho((r) => { const n = { ...r }; delete n[f.id]; return n; })}>descartar</button>
                    <button type="button" onClick={() => void salvarSecao(f)} className="rounded-lg px-3 py-1 font-semibold text-white" style={{ background: "var(--green, #12A18A)" }}>Salvar</button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
