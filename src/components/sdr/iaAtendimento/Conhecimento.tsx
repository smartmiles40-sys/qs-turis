// src/components/sdr/iaAtendimento/Conhecimento.tsx
// O que a IA sabe das viagens (rodada 2, 30/11 — "ela se atualiza sozinha"):
//  • TURMAS (ao vivo do cadastro de Expedições): datas + se tem vaga. A IA só
//    enxerga "com vaga"/"grupo fechado" — o número fica aqui, pra você.
//  • PÁGINAS DO SITE (ia_atend_site): roteiro, incluso, faixa de investimento,
//    perguntas frequentes — lidos sozinhos de setuforeuvouviagens.com.br.
//    Mudou a LP, mudou a IA. Ninguém precisa copiar texto pra cá.
//  • OBSERVAÇÕES DO TIME por destino: o que não está na página (ex.: "Peru
//    exige vacina de febre amarela"). Isso o site nunca sobrescreve.
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { ESTILO, chamarIa, dataBr, quando, type PaginaSite, type Turma } from "./dados";

const ORDEM_SECAO: [string, string][] = [
  ["investimento", "Investimento"],
  ["incluso", "O que está incluso"],
  ["nao-incluso", "O que não está incluso"],
  ["roteiro", "Roteiro dia a dia"],
  ["faq", "Perguntas frequentes"],
  ["resumo", "Resumo"],
  ["por-que-com-a-agencia", "Diferenciais e depoimentos"],
];

const R$ = (n: unknown) => (typeof n === "number" ? `R$ ${n.toLocaleString("pt-BR")}` : null);

function faixaDe(p: PaginaSite): string {
  const f = p.principal?.faixaInvestimento as { min?: number; max?: number } | undefined;
  if (f && (f.min || f.max)) return f.min && f.max && f.min !== f.max ? `${R$(f.min)} a ${R$(f.max)}` : `${R$(f.min || f.max)}`;
  const linha = (p.secoes?.investimento || "").split("\n").find((l) => /R\$/.test(l));
  return linha ? linha.replace(/^Preço publicado na página:\s*/, "").slice(0, 80) : "—";
}

export default function Conhecimento() {
  const [turmas, setTurmas] = useState<Turma[]>([]);
  const [paginas, setPaginas] = useState<PaginaSite[]>([]);
  const [aberta, setAberta] = useState<string>("");
  const [notas, setNotas] = useState<Record<string, string>>({});
  const [lendo, setLendo] = useState<string | null>(null);
  const [novoSlug, setNovoSlug] = useState("");

  const carregar = useCallback(async () => {
    const [t, p] = await Promise.all([
      supabase.rpc("ia_atend_turmas"),
      supabase.from("ia_atend_site").select("*").order("tipo").order("slug"),
    ]);
    if (t.error) notifyError(t.error.message); else setTurmas((t.data ?? []) as Turma[]);
    if (p.error) notifyError(p.error.message); else setPaginas((p.data ?? []) as PaginaSite[]);
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const slugs = useMemo(() => paginas.filter((p) => p.ativo).map((p) => p.slug), [paginas]);
  const nuncaLidas = paginas.filter((p) => p.ativo && !p.lido_em).length;

  const vincular = async (t: Turma, novo: string) => {
    const r = novo
      ? await supabase.from("ia_atend_vinculo").upsert({ expedicao_id: t.id, slug: novo })
      : await supabase.from("ia_atend_vinculo").delete().eq("expedicao_id", t.id);
    if (r.error) { notifyError(r.error.message); return; }
    setTurmas((l) => l.map((x) => (x.id === t.id ? { ...x, slug: novo || null } : x)));
  };

  const lerSite = async (slug?: string) => {
    setLendo(slug ?? "*");
    try {
      const { resultado } = await chamarIa<{ resultado: { slug: string; status: string; mudancas?: string[]; erro?: string }[] }>({ acao: "atualizar_site", ...(slug ? { slug } : {}) });
      const erros = resultado.filter((r) => r.status === "erro");
      const mudaram = resultado.filter((r) => r.status === "mudou" || r.status === "novo");
      if (erros.length) notifyError(`Não consegui ler: ${erros.map((e) => `${e.slug} (${e.erro})`).join("; ")}`);
      else notifySuccess(mudaram.length ? `Lido. ${mudaram.length} página(s) com novidade: ${mudaram.map((m) => m.slug).join(", ")}.` : "Lido. Nada mudou no site desde a última leitura.");
      await carregar();
    } catch (e) { notifyError((e as Error).message); }
    finally { setLendo(null); }
  };

  const salvarNotas = async (p: PaginaSite) => {
    const texto = notas[p.slug];
    if (texto == null) return;
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("ia_atend_site").update({ notas_time: texto, notas_por: u.user?.id ?? null, notas_em: new Date().toISOString() }).eq("slug", p.slug);
    if (error) { notifyError(error.message); return; }
    notifySuccess("Observação salva. A IA usa na próxima resposta (e dá pra desfazer em Regras › Histórico).");
    setNotas((n) => { const c = { ...n }; delete c[p.slug]; return c; });
    await carregar();
  };

  const adicionar = async () => {
    const s = novoSlug.trim().toLowerCase().replace(/^https?:\/\/[^/]+\//, "").replace(/\/.*$/, "");
    if (!/^[a-z0-9-]{2,60}$/.test(s)) { notifyError("Cole o endereço da página (ex.: setuforeuvouviagens.com.br/islandia) ou só o final (islandia)."); return; }
    setNovoSlug("");
    await lerSite(s);
  };

  const alternarAtivo = async (p: PaginaSite) => {
    const { error } = await supabase.from("ia_atend_site").update({ ativo: !p.ativo }).eq("slug", p.slug);
    if (error) { notifyError(error.message); return; }
    await carregar();
  };

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Páginas do site (a IA lê sozinha)</div>
            <p className="text-xs" style={ESTILO.fraco}>
              Roteiro, incluso, faixa de investimento e perguntas frequentes vêm direto de <b>setuforeuvouviagens.com.br</b>.
              Mudou a página, a IA já responde com o novo: ela confere o site antes de falar de uma expedição (no máximo a cada 30 min) e toda manhã relê tudo.
              Não precisa copiar nada pra cá.
            </p>
          </div>
          <button type="button" onClick={() => void lerSite()} disabled={!!lendo} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" style={{ background: "var(--blue, #2563EB)" }}>
            {lendo === "*" ? "Lendo o site…" : "Ler o site agora"}
          </button>
        </div>
        {nuncaLidas > 0 && !lendo && (
          <p className="rounded-lg px-3 py-2 text-xs" style={{ background: "var(--warn-bg, #FEF3C7)", color: "var(--warn-ink, #92400E)" }}>
            {nuncaLidas} página(s) ainda não foram lidas. Clique em <b>Ler o site agora</b>.
          </p>
        )}

        <div className="overflow-x-auto rounded-xl" style={ESTILO.card}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left" style={ESTILO.fraco}>
                <th className="px-3 py-2">Página</th><th className="px-3 py-2">Investimento (do site)</th><th className="px-3 py-2">Datas</th><th className="px-3 py-2">Conferida</th><th className="px-3 py-2">Última mudança</th><th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {paginas.map((p) => {
                const ult = p.mudancas?.[0];
                const aberto = aberta === p.slug;
                const nota = notas[p.slug] ?? p.notas_time ?? "";
                const notaMudou = notas[p.slug] != null && notas[p.slug] !== p.notas_time;
                return [
                  <tr key={p.slug} className="border-t align-top" style={{ borderColor: "var(--line, #e5e7eb)", opacity: p.ativo ? 1 : 0.5 }}>
                    <td className="px-3 py-2">
                      <button type="button" onClick={() => setAberta(aberto ? "" : p.slug)} className="text-left font-semibold underline-offset-2 hover:underline">
                        {aberto ? "▾" : "▸"} {p.nome || p.slug}
                      </button>
                      <div style={ESTILO.fraco}>/{p.slug} · {p.tipo === "pacote" ? "pacote" : "expedição"}{p.notas_time?.trim() ? " · tem observação do time" : ""}</div>
                      {p.erro && <div className="mt-0.5" style={{ color: "var(--err-ink, #b91c1c)" }}>Falhou na última leitura: {p.erro}. A IA segue com o que foi lido antes.</div>}
                    </td>
                    <td className="px-3 py-2 font-medium tabular-nums">{p.lido_em ? faixaDe(p) : "—"}</td>
                    <td className="px-3 py-2">{String(p.principal?.dataRange ?? p.principal?.tipo ?? "—")}</td>
                    <td className="whitespace-nowrap px-3 py-2" style={ESTILO.fraco}>{quando(p.lido_em)}</td>
                    <td className="px-3 py-2" style={ESTILO.medio}>
                      {ult ? <><span style={ESTILO.fraco}>{quando(ult.em)}:</span> {ult.o_que.join("; ")}</> : <span style={ESTILO.fraco}>—</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button type="button" onClick={() => void lerSite(p.slug)} disabled={!!lendo} className="underline disabled:opacity-50">{lendo === p.slug ? "lendo…" : "reler"}</button>
                      {p.url && <> · <a href={p.url} target="_blank" rel="noreferrer" className="underline">abrir</a></>}
                    </td>
                  </tr>,
                  aberto && (
                    <tr key={p.slug + "-x"}>
                      <td colSpan={6} className="px-3 pb-4">
                        <div className="grid gap-3 lg:grid-cols-[1fr_340px]">
                          <div className="space-y-2">
                            {ORDEM_SECAO.filter(([k]) => p.secoes?.[k]).map(([k, rot]) => (
                              <details key={k} open={k === "investimento" || k === "incluso"} className="rounded-lg p-2" style={{ background: "var(--card2, #f8fafc)" }}>
                                <summary className="cursor-pointer text-xs font-semibold" style={ESTILO.medio}>{rot}</summary>
                                <pre className="mt-1 whitespace-pre-wrap font-sans text-[12px] leading-relaxed" style={ESTILO.medio}>{p.secoes[k].split("\n").slice(1).join("\n")}</pre>
                              </details>
                            ))}
                            {!Object.keys(p.secoes || {}).length && <p className="text-xs" style={ESTILO.fraco}>Ainda não lida.</p>}
                            {p.lido_em && !p.secoes?.roteiro && (
                              <p className="text-xs" style={{ color: "var(--warn-ink, #92400E)" }}>
                                A página não mostra roteiro nem perguntas (expedição esgotada costuma mostrar só o básico). A IA dá só uma ideia geral pela ficha antiga de agosto e deixa os detalhes pro especialista.
                              </p>
                            )}
                          </div>
                          <div className="space-y-2">
                            <label className="block space-y-1 rounded-lg p-2 text-xs" style={ESTILO.card}>
                              <span className="font-semibold" style={ESTILO.medio}>Observações do time sobre {p.nome || p.slug}</span>
                              <span className="block" style={ESTILO.fraco}>O que não está no site e a IA precisa saber. Ex.: “Peru: pedir vacina de febre amarela”, “Não oferecer quarto individual”. O site nunca apaga isso.</span>
                              <textarea value={nota} onChange={(e) => setNotas((n) => ({ ...n, [p.slug]: e.target.value }))} rows={6} className="w-full rounded-lg border px-2 py-1.5 text-[12px]" style={ESTILO.campo} />
                              <span className="flex items-center justify-between gap-2">
                                <span style={ESTILO.fraco}>{p.notas_em ? `salva ${quando(p.notas_em)}` : ""}</span>
                                {notaMudou && <button type="button" onClick={() => void salvarNotas(p)} className="rounded-lg px-3 py-1 font-semibold text-white" style={{ background: "var(--green, #12A18A)" }}>Salvar</button>}
                              </span>
                            </label>
                            {p.mudancas?.length > 0 && (
                              <div className="rounded-lg p-2 text-xs" style={ESTILO.card}>
                                <div className="font-semibold" style={ESTILO.medio}>O que mudou no site</div>
                                <ul className="mt-1 space-y-1">
                                  {p.mudancas.map((m, i) => <li key={i}><span style={ESTILO.fraco}>{quando(m.em)}</span> — {m.o_que.join("; ")}</li>)}
                                </ul>
                              </div>
                            )}
                            <button type="button" onClick={() => void alternarAtivo(p)} className="text-xs underline" style={ESTILO.fraco}>
                              {p.ativo ? "Parar de ler esta página" : "Voltar a ler esta página"}
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span style={ESTILO.fraco}>Página nova no site?</span>
          <input value={novoSlug} onChange={(e) => setNovoSlug(e.target.value)} placeholder="setuforeuvouviagens.com.br/nova-expedicao" className="min-w-[260px] rounded-lg border px-2 py-1" style={ESTILO.campo} />
          <button type="button" onClick={() => void adicionar()} disabled={!novoSlug.trim() || !!lendo} className="rounded-lg border px-2.5 py-1 font-semibold disabled:opacity-50" style={ESTILO.campo}>Adicionar e ler</button>
        </div>
      </section>

      <section className="space-y-2">
        <div>
          <div className="text-sm font-semibold">Turmas à venda (ao vivo)</div>
          <p className="text-xs" style={ESTILO.fraco}>Datas e vagas vêm do cadastro de Expedições. A IA nunca vê nem fala o número: só “com vaga” ou “grupo fechado”. Se o site disser outra data, vale a daqui. Na última coluna, de qual página do site ela tira roteiro e preço.</p>
        </div>
        <div className="overflow-x-auto rounded-xl" style={ESTILO.card}>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left" style={ESTILO.fraco}>
                <th className="px-3 py-2">Turma</th><th className="px-3 py-2">Datas</th><th className="px-3 py-2 text-right">Vagas</th><th className="px-3 py-2">A IA vê</th><th className="px-3 py-2">Página do site</th>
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
                    <select value={t.slug ?? ""} onChange={(e) => void vincular(t, e.target.value)} className="rounded border px-1.5 py-0.5" style={{ ...ESTILO.campo, borderColor: t.slug && slugs.includes(t.slug) ? "var(--line, #e5e7eb)" : "var(--orange, #F5821F)" }}>
                      <option value="">— sem página —</option>
                      {t.slug && !slugs.includes(t.slug) && <option value={t.slug}>{t.slug} (não está no site)</option>}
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
    </div>
  );
}
