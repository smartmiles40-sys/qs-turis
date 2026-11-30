// src/rel/viagens/AlteracoesVoo.tsx
// -----------------------------------------------------------------------------
// ALTERAÇÕES DE VOO PELO E-MAIL reservas@ (0433 + api/rel-email-reservas.js,
// 30/11/2026). A IA lê a caixa a cada 5 min e, quando a cia avisa mudança de
// horário / cancelamento / troca de voo, acha a viagem e o trecho e propõe a
// correção. Aqui o time CONFERE e aplica com 1 clique — a IA nunca muda sozinha.
// "Aplicar" passa pela correção manual (0227): fica no histórico da viagem, com
// desfazer, e o Bitrix/Expedições não sobrescrevem.
//
// Mora em Viagens → "Alterações de voo" (tudo, agrupado por e-mail) e no topo
// do roteiro da viagem (só as pendentes dela — some quando não tem).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { lotes } from "@/lib/lotes";
import { diaBR, diaLocal, horaLocal } from "../lib/problemas";
import { Aviso, Botao, Entrada, Etiqueta, Vazio } from "../ui";

type TipoAlt = "horario" | "cancelamento" | "troca_voo" | "novo_voo" | "outro";
interface Voo {
  partida_em?: string | null; chegada_em?: string | null; partida_fuso?: string | null; chegada_fuso?: string | null;
  origem_codigo?: string | null; destino_codigo?: string | null; origem?: string | null; destino?: string | null;
  companhia?: string | null; numero?: string | null; localizador?: string | null;
}
interface Email {
  id: string; de: string | null; assunto: string | null; recebido_em: string | null; corpo_texto: string | null;
  status: string; motivo: string | null;
  ia_leitura: { resumo?: string; localizadores?: string[]; passageiros?: string[]; companhia?: string | null } | null;
}
interface Alt {
  id: string; email_id: string; viagem_id: string; trecho_id: string | null; tipo: TipoAlt; resumo: string | null;
  antes: Voo | null; campos: Voo | null; status: "pendente" | "aplicada" | "descartada"; resolvido_em: string | null;
}
interface V { id: string; titulo: string; cliente_nome: string | null; data_embarque: string | null }
interface Estado { ultima_leitura: string | null; ultimo_erro: string | null; ultimo_erro_em: string | null }

const TIPO: Record<TipoAlt, { rotulo: string; tom: "aviso" | "erro" | "rel" }> = {
  horario: { rotulo: "Mudou o horário", tom: "aviso" },
  cancelamento: { rotulo: "Voo cancelado", tom: "erro" },
  troca_voo: { rotulo: "Trocou o voo", tom: "aviso" },
  novo_voo: { rotulo: "Voo novo", tom: "rel" },
  outro: { rotulo: "Outra mudança", tom: "aviso" },
};

const msgErro = (e: unknown) => (e instanceof Error ? e.message : (e as { message?: string })?.message || "Falhou.");
function haQuanto(iso: string | null): string {
  if (!iso) return "nunca";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 48 * 60) return `há ${Math.round(min / 60)} h`;
  return `há ${Math.round(min / 1440)} dias`;
}
function quando(v: Voo | null, lado: "partida" | "chegada" = "partida"): string {
  const iso = lado === "partida" ? v?.partida_em : v?.chegada_em;
  const fuso = lado === "partida" ? v?.partida_fuso : v?.chegada_fuso;
  if (!iso) return "—";
  const d = diaLocal(iso, fuso);
  return `${d ? diaBR(d) : ""} ${horaLocal(iso, fuso)}`.trim();
}
const rota = (v: Voo | null) => [v?.origem_codigo || v?.origem, v?.destino_codigo || v?.destino].filter(Boolean).join(" → ");

async function api(body: Record<string, unknown>) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sessão expirada. Entre de novo.");
  const r = await fetch("/api/rel-email-reservas", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `Falhou (HTTP ${r.status}).`);
  return j as Record<string, unknown>;
}

async function carregar(viagemId?: string) {
  let qa = supabase.from("rel_alteracoes_voo").select("*").order("criado_em", { ascending: false });
  qa = viagemId ? qa.eq("viagem_id", viagemId).eq("status", "pendente")
    : qa.or(`status.eq.pendente,resolvido_em.gte.${new Date(Date.now() - 14 * 864e5).toISOString()}`).limit(300);
  const { data: alts, error } = await qa;
  if (error) throw error;
  const lista = (alts ?? []) as Alt[];

  const semViagem: Email[] = [];
  let estado: Estado | null = null;
  if (!viagemId) {
    const [rs, re] = await Promise.all([
      supabase.from("rel_email_reservas").select("id,de,assunto,recebido_em,corpo_texto,status,motivo,ia_leitura").eq("status", "nao_identificado").order("recebido_em", { ascending: false }).limit(50),
      supabase.from("rel_email_reservas_estado").select("ultima_leitura,ultimo_erro,ultimo_erro_em").eq("id", 1).maybeSingle(),
    ]);
    if (rs.error) throw rs.error;
    semViagem.push(...((rs.data ?? []) as Email[]));
    estado = (re.data ?? null) as Estado | null;
  }

  const emails = new Map<string, Email>();
  for (const e of semViagem) emails.set(e.id, e);
  const idsE = [...new Set(lista.map((a) => a.email_id))].filter((id) => !emails.has(id));
  for (const l of lotes(idsE, 100)) {
    const { data, error: er } = await supabase.from("rel_email_reservas").select("id,de,assunto,recebido_em,corpo_texto,status,motivo,ia_leitura").in("id", l);
    if (er) throw er;
    for (const e of (data ?? []) as Email[]) emails.set(e.id, e);
  }
  const viagens = new Map<string, V>();
  for (const l of lotes([...new Set(lista.map((a) => a.viagem_id))], 150)) {
    const { data, error: er } = await supabase.from("rel_viagens_v").select("id,titulo,cliente_nome,data_embarque").in("id", l);
    if (er) throw er;
    for (const v of (data ?? []) as V[]) viagens.set(v.id, v);
  }
  return { lista, emails, viagens, semViagem, estado };
}

// ── Uma linha: antes → depois + Aplicar/Descartar ───────────────────────────

function LinhaAlteracao({ a, ocupado, onAplicar, onDescartar }: {
  a: Alt; ocupado: string | null; onAplicar: () => void; onDescartar: () => void;
}) {
  const t = TIPO[a.tipo] ?? TIPO.outro;
  const depois: Voo | null = a.campos ? { ...a.antes, ...a.campos } : null;
  return (
    <li className="rounded-lg px-3 py-2 text-[12.5px] space-y-1" style={{ background: "var(--card2)", color: "var(--ink2)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <Etiqueta tom={t.tom}>{t.rotulo}</Etiqueta>
        <b style={{ color: "var(--ink)" }}>{[depois?.numero || a.antes?.numero, rota(depois || a.antes)].filter(Boolean).join(" · ")}</b>
        {a.status !== "pendente" && <Etiqueta>{a.status === "aplicada" ? "✓ aplicada" : "descartada"}</Etiqueta>}
      </div>
      <div className="grid gap-1 sm:grid-cols-2">
        <div>
          <span className="text-[11px] uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Como estava</span>
          <div className="tabular-nums" style={a.antes ? { textDecoration: depois ? "none" : "line-through" } : undefined}>
            {a.antes ? <>sai {quando(a.antes)}{a.antes.chegada_em ? ` · chega ${quando(a.antes, "chegada")}` : ""}</> : <i>não existia na viagem</i>}
          </div>
        </div>
        <div>
          <span className="text-[11px] uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Como ficou</span>
          <div className="tabular-nums font-semibold" style={{ color: depois ? "var(--ink)" : "var(--err-ink)" }}>
            {depois ? <>sai {quando(depois)}{depois.chegada_em ? ` · chega ${quando(depois, "chegada")}` : ""}</> : "cancelado"}
          </div>
        </div>
      </div>
      {a.status === "pendente" && (
        <div className="flex flex-wrap gap-1 pt-1">
          <Botao variante="primario" disabled={!!ocupado} onClick={onAplicar}>{ocupado === a.id ? "Aplicando…" : "Aplicar na viagem"}</Botao>
          <Botao variante="fantasma" disabled={!!ocupado} onClick={onDescartar}>Descartar</Botao>
        </div>
      )}
    </li>
  );
}

// ── Cartão de um e-mail (todas as viagens que ele mexe) ──────────────────────

function CartaoEmail({ email, alts, viagens, sozinho, onAbrirViagem, onMudou }: {
  email: Email | undefined; alts: Alt[]; viagens: Map<string, V>; sozinho: boolean;
  onAbrirViagem?: (id: string) => void; onMudou: () => void;
}) {
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [verEmail, setVerEmail] = useState(false);
  const pendentes = alts.filter((a) => a.status === "pendente");
  const porViagem = useMemo(() => {
    const m = new Map<string, Alt[]>();
    for (const a of alts) m.set(a.viagem_id, [...(m.get(a.viagem_id) ?? []), a]);
    return [...m.entries()];
  }, [alts]);

  async function rodar(chave: string, ids: string[], fn: (id: string) => PromiseLike<{ error: unknown }>) {
    setOcupado(chave); setErro(null);
    try {
      for (const id of ids) { const { error } = await fn(id); if (error) throw error; }
      onMudou();
    } catch (e) { setErro(msgErro(e)); } finally { setOcupado(null); }
  }
  const aplicar = (ids: string[], chave: string) => rodar(chave, ids, (id) => supabase.rpc("rel_alteracao_aplicar", { p_id: id }));
  const descartar = (ids: string[], chave: string) => rodar(chave, ids, (id) => supabase.rpc("rel_alteracao_descartar", { p_id: id, p_motivo: null }));

  return (
    <article className="rel-card p-4 space-y-2">
      <header className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <b className="text-[14px]" style={{ color: "var(--ink)" }}>{email?.ia_leitura?.resumo || email?.assunto || "Alteração de voo"}</b>
        </div>
        <div className="text-[12px]" style={{ color: "var(--ink3)" }}>
          {email?.de ? `${email.de} · ` : ""}{haQuanto(email?.recebido_em ?? null)}
          {email?.ia_leitura?.localizadores?.length ? ` · localizador ${email.ia_leitura.localizadores.join(", ")}` : ""}
          {email && <> · <button className="underline" onClick={() => setVerEmail((x) => !x)}>{verEmail ? "esconder e-mail" : "ver e-mail"}</button></>}
        </div>
        {verEmail && email && (
          <pre className="text-[12px] whitespace-pre-wrap rounded-lg p-3 max-h-80 overflow-auto" style={{ background: "var(--card2)", color: "var(--ink2)", fontFamily: "inherit" }}>
            <b>{email.assunto}</b>{"\n\n"}{email.corpo_texto}
          </pre>
        )}
      </header>

      {porViagem.map(([vid, lista]) => {
        const v = viagens.get(vid);
        const pend = lista.filter((a) => a.status === "pendente");
        return (
          <section key={vid} className="space-y-1">
            {!sozinho && (
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <b style={{ color: "var(--ink)" }}>{v?.cliente_nome || v?.titulo || "Viagem"}</b>
                {v?.titulo && v?.cliente_nome && <span style={{ color: "var(--ink3)" }}>{v.titulo}</span>}
                {onAbrirViagem && <Botao variante="fantasma" onClick={() => onAbrirViagem(vid)}>Abrir viagem</Botao>}
                {pend.length > 1 && <Botao disabled={!!ocupado} onClick={() => void aplicar(pend.map((a) => a.id), `v:${vid}`)}>{ocupado === `v:${vid}` ? "Aplicando…" : `Aplicar as ${pend.length}`}</Botao>}
              </div>
            )}
            <ul className="space-y-1">
              {lista.map((a) => (
                <LinhaAlteracao key={a.id} a={a} ocupado={ocupado}
                  onAplicar={() => void aplicar([a.id], a.id)} onDescartar={() => void descartar([a.id], a.id)} />
              ))}
            </ul>
          </section>
        );
      })}

      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!sozinho && porViagem.length > 1 && pendentes.length > 1 && (
        <footer className="flex flex-wrap items-center gap-2 pt-1">
          <Botao variante="primario" disabled={!!ocupado} onClick={() => void aplicar(pendentes.map((a) => a.id), "todas")}>
            {ocupado === "todas" ? "Aplicando…" : `Aplicar em todas as ${porViagem.length} viagens`}
          </Botao>
          <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>Mesmo localizador de grupo: o e-mail vale pra todos.</span>
        </footer>
      )}
    </article>
  );
}

// ── E-mail que a IA não ligou a nenhuma viagem ──────────────────────────────

function SemViagem({ email, onMudou }: { email: Email; onMudou: () => void }) {
  const [busca, setBusca] = useState("");
  const [opcoes, setOpcoes] = useState<V[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [verEmail, setVerEmail] = useState(false);

  useEffect(() => {
    const b = busca.trim();
    if (b.length < 3) { setOpcoes([]); return; }
    const t = setTimeout(() => {
      const termo = b.replace(/[%,()]/g, " ");
      supabase.from("rel_viagens_v").select("id,titulo,cliente_nome,data_embarque")
        .or(`cliente_nome.ilike.%${termo}%,titulo.ilike.%${termo}%`).order("data_embarque", { ascending: false }).limit(8)
        .then(({ data }) => setOpcoes((data ?? []) as V[]));
    }, 250);
    return () => clearTimeout(t);
  }, [busca]);

  async function ligar(viagemId: string) {
    setOcupado(true); setErro(null); setOk(null);
    try {
      const r = await api({ acao: "vincular", email_id: email.id, viagem_id: viagemId });
      if (r.aviso) setOk(String(r.aviso)); else onMudou();
    } catch (e) { setErro(msgErro(e)); } finally { setOcupado(false); }
  }
  async function resolver() {
    setOcupado(true); setErro(null);
    const { error } = await supabase.rpc("rel_email_reservas_resolver", { p_email: email.id });
    setOcupado(false);
    if (error) setErro(msgErro(error)); else onMudou();
  }

  const l = email.ia_leitura;
  return (
    <article className="rel-card p-4 space-y-2">
      <b className="text-[14px]" style={{ color: "var(--ink)" }}>{l?.resumo || email.assunto}</b>
      <div className="text-[12px]" style={{ color: "var(--ink3)" }}>
        {email.de ? `${email.de} · ` : ""}{haQuanto(email.recebido_em)}
        {l?.localizadores?.length ? ` · localizador ${l.localizadores.join(", ")}` : ""}
        {l?.passageiros?.length ? ` · ${l.passageiros.join(", ")}` : ""}
        {" · "}<button className="underline" onClick={() => setVerEmail((x) => !x)}>{verEmail ? "esconder e-mail" : "ver e-mail"}</button>
      </div>
      {verEmail && (
        <pre className="text-[12px] whitespace-pre-wrap rounded-lg p-3 max-h-80 overflow-auto" style={{ background: "var(--card2)", color: "var(--ink2)", fontFamily: "inherit" }}>
          <b>{email.assunto}</b>{"\n\n"}{email.corpo_texto}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-[240px] flex-1 max-w-md">
          <Entrada placeholder="De quem é? Busque o cliente ou a viagem…" value={busca} onChange={(e) => setBusca(e.target.value)} disabled={ocupado} />
        </div>
        <Botao variante="fantasma" disabled={ocupado} onClick={() => void resolver()}>Já resolvi / não é nosso</Botao>
      </div>
      {opcoes.length > 0 && (
        <ul className="space-y-1">
          {opcoes.map((v) => (
            <li key={v.id}>
              <button className="w-full text-left rounded-lg px-3 py-1.5 text-[12.5px]" style={{ background: "var(--card2)", color: "var(--ink)" }}
                disabled={ocupado} onClick={() => void ligar(v.id)}>
                <b>{v.cliente_nome || "—"}</b> · {v.titulo}{v.data_embarque ? ` · embarque ${diaBR(v.data_embarque)}` : ""}
              </button>
            </li>
          ))}
        </ul>
      )}
      {ocupado && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>A IA está comparando os voos do e-mail com os da viagem…</p>}
      {ok && <Aviso tom="ok">{ok}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
    </article>
  );
}

// ── Tela ────────────────────────────────────────────────────────────────────

/** A lista toda (sem `viagemId`) ou só as pendentes da viagem aberta (some se não tiver). */
export default function AlteracoesVoo({ viagemId, onAbrirViagem, onMudou }: { viagemId?: string; onAbrirViagem?: (id: string) => void; onMudou?: () => void }) {
  const [dados, setDados] = useState<Awaited<ReturnType<typeof carregar>> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [versao, setVersao] = useState(0);
  const [verificando, setVerificando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const [verHistorico, setVerHistorico] = useState(false);

  const recarregar = useCallback(() => { setVersao((x) => x + 1); onMudou?.(); }, [onMudou]);
  useEffect(() => {
    let vivo = true;
    carregar(viagemId).then((d) => { if (vivo) { setDados(d); setErro(null); } }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [viagemId, versao]);

  const grupos = useMemo(() => {
    const pend = new Map<string, Alt[]>(), hist = new Map<string, Alt[]>();
    for (const a of dados?.lista ?? []) {
      const m = a.status === "pendente" ? pend : hist;
      m.set(a.email_id, [...(m.get(a.email_id) ?? []), a]);
    }
    return { pend: [...pend.entries()], hist: [...hist.entries()] };
  }, [dados]);

  async function verificarAgora() {
    setVerificando(true); setResultado(null);
    try {
      const r = await api({ acao: "verificar" }) as { baixados?: number; erroImap?: string; processados?: Record<string, number> };
      const p = r.processados ?? {};
      setResultado(r.erroImap ? `Não leu a caixa: ${r.erroImap}`
        : `${r.baixados ?? 0} e-mail(s) novo(s) · ${p.alteracao ?? 0} com alteração · ${p.ignorado ?? 0} sem alteração${p.nao_identificado ? ` · ${p.nao_identificado} sem viagem achada` : ""}.`);
      recarregar();
    } catch (e) { setResultado(msgErro(e)); } finally { setVerificando(false); }
  }

  if (viagemId) {
    if (!dados || !grupos.pend.length) return null;
    return (
      <div className="mb-3 space-y-2">
        {grupos.pend.map(([eid, alts]) => (
          <CartaoEmail key={eid} email={dados.emails.get(eid)} alts={alts} viagens={dados.viagens} sozinho onMudou={recarregar} />
        ))}
      </div>
    );
  }

  if (erro) return <Aviso tom="erro">{erro}</Aviso>;
  if (!dados) return <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>;
  const est = dados.estado;
  const erroRecente = est?.ultimo_erro && (!est.ultima_leitura || (est.ultimo_erro_em ?? "") > est.ultima_leitura);
  return (
    <div className="space-y-3 w-full">
      <Aviso tom={erroRecente ? "erro" : "aviso"}>
        A IA lê a caixa <b>reservas@</b> a cada 5 minutos e traz aqui toda mudança de voo que as companhias avisam. Confira e clique em
        {" "}<b>Aplicar na viagem</b>: o roteiro é corrigido (fica no histórico da viagem, com desfazer).
        {" "}Última leitura: <b>{haQuanto(est?.ultima_leitura ?? null)}</b>.
        {erroRecente && <><br />Problema na leitura: {est?.ultimo_erro}</>}
      </Aviso>
      <div className="flex flex-wrap items-center gap-2">
        <Botao disabled={verificando} onClick={() => void verificarAgora()}>{verificando ? "Lendo a caixa…" : "Verificar agora"}</Botao>
        {resultado && <span className="text-[12.5px]" style={{ color: "var(--ink2)" }}>{resultado}</span>}
      </div>

      {grupos.pend.length === 0 && dados.semViagem.length === 0
        ? <div className="rel-card"><Vazio titulo="Nenhuma alteração de voo pendente" texto="Quando uma companhia avisar mudança no reservas@, ela aparece aqui." /></div>
        : grupos.pend.map(([eid, alts]) => (
            <CartaoEmail key={eid} email={dados.emails.get(eid)} alts={alts} viagens={dados.viagens} sozinho={false} onAbrirViagem={onAbrirViagem} onMudou={recarregar} />
          ))}

      {dados.semViagem.length > 0 && (
        <>
          <h3 className="text-[13px] font-bold pt-2" style={{ color: "var(--ink)" }}>Sem viagem achada ({dados.semViagem.length})</h3>
          <p className="text-[12px]" style={{ color: "var(--ink3)" }}>A IA viu uma alteração, mas não achou o localizador nem o passageiro em nenhuma viagem ativa. Diga de quem é.</p>
          {dados.semViagem.map((e) => <SemViagem key={e.id} email={e} onMudou={recarregar} />)}
        </>
      )}

      {grupos.hist.length > 0 && (
        <div className="pt-2">
          <button className="text-[12.5px] underline" style={{ color: "var(--ink2)" }} onClick={() => setVerHistorico((x) => !x)}>
            {verHistorico ? "Esconder" : "Ver"} as resolvidas nos últimos 14 dias ({grupos.hist.length})
          </button>
          {verHistorico && (
            <div className="space-y-2 mt-2">
              {grupos.hist.map(([eid, alts]) => (
                <CartaoEmail key={eid} email={dados.emails.get(eid)} alts={alts} viagens={dados.viagens} sozinho={false} onAbrirViagem={onAbrirViagem} onMudou={recarregar} />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Quantas pendentes (pro número na aba). */
export async function contarAlteracoesPendentes(): Promise<number> {
  const { count } = await supabase.from("rel_alteracoes_voo").select("id", { count: "exact", head: true }).eq("status", "pendente");
  const r = await supabase.from("rel_email_reservas").select("id", { count: "exact", head: true }).eq("status", "nao_identificado");
  return (count ?? 0) + (r.count ?? 0);
}
