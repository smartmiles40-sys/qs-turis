// src/expedicoes/rooming/RoomingGuiado.tsx
// Rooming em passo a passo (04/12 — pedido do Bruno: "ficou confuso… deixar o mais
// automático possível e sem possibilidade de erro"). Três passos + ajuste fino:
//   1. Quem fica com quem — o sistema já junta (conexão / par da venda) e mostra
//      só o que precisa de gente: tipo de quarto que falta, quem espera par,
//      pedidos que não batem, acompanhante da inscrição pra confirmar.
//   2. Hotéis — os hotéis da viagem; por padrão a mesma divisão vale em todos.
//   3. Gerar quartos — cria todos os quartos e alocações numa operação só (0497).
//   Ajuste fino — o quadro de arrastar de antes (RoomingBoard).
// Painel de conferência sempre à vista: pendências em frases simples; o Excel só
// libera com zero pendências. O banco (0497) barra os erros de verdade mesmo que
// alguém escreva por fora da tela.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Botao, Entrada } from "@/rel/ui";
import { useExp } from "../contexto";
import { Selo } from "../ui";
import { formatDate } from "../lib/utils";
import * as db from "./dados";
import type { DadosRooming } from "./dados";
import { calcularRooming } from "./calculos";
import { calcularDivisao, EXPLICA_TIPO, juntarNomes, sexoDe, TIPOS_ESCOLHA, type GrupoQuarto, type PaxDivisao, type TipoEscolha } from "./divisao";
import { calcularConferencia, chaveHotelPlano, planejarGeracao, resumoTipos, type Conferencia, type HotelPlano, type Pendencia } from "./conferencia";
import { exportarRoomingExcel } from "./exportar";
import RoomingBoard from "./RoomingBoard";

type Passo = 1 | 2 | 3 | 4;
const erroDe = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado");

// ---- memória local (por expedição): hotéis ainda sem quarto, exceções, sugestões dispensadas ----
function useLocal<T>(chave: string, inicial: T): [T, (v: T | ((a: T) => T)) => void] {
  const [v, setV] = useState<T>(() => {
    try { const s = localStorage.getItem(chave); return s ? (JSON.parse(s) as T) : inicial; } catch { return inicial; }
  });
  const set = useCallback((n: T | ((a: T) => T)) => {
    setV((a) => {
      const novo = typeof n === "function" ? (n as (a: T) => T)(a) : n;
      try { localStorage.setItem(chave, JSON.stringify(novo)); } catch { /* sem espaço: segue só na memória */ }
      return novo;
    });
  }, [chave]);
  return [v, set];
}

const nomeCurto = (n: string) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : n; };
const ORIGEM: Record<string, string> = { conexao: "viajam juntos", venda: "mesma venda" };

export interface ExpBasica { id: string; data_embarque?: string | null; data_retorno?: string | null }

export default function RoomingGuiado({ exp, dados, recarregar }: { exp: ExpBasica; dados: DadosRooming; recarregar: () => Promise<void> }) {
  const { somenteLeitura, avisar } = useExp();
  const [ignoradas, setIgnoradas] = useLocal<string[]>(`rooming-ignorar:${exp.id}`, []);
  const [hoteisLocais, setHoteisLocais] = useLocal<HotelPlano[]>(`rooming-hoteis:${exp.id}`, []);
  const [manuais, setManuais] = useLocal<string[]>(`rooming-manuais:${exp.id}`, []);
  const [ocupado, setOcupado] = useState(false);
  const [exportando, setExportando] = useState(false);

  const r = useMemo(() => calcularRooming(dados, dados.alocacoes), [dados]);
  const div = useMemo(() => calcularDivisao(dados.passageiros, { ignorarSugestoes: new Set(ignoradas) }), [dados.passageiros, ignoradas]);
  const contratantes = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const c of dados.contratacoes) (m.get(c.extensao_id) ?? m.set(c.extensao_id, new Set()).get(c.extensao_id)!).add(c.passageiro_id);
    return m;
  }, [dados.contratacoes]);

  const hoteis = useMemo<HotelPlano[]>(() => {
    const man = new Set(manuais);
    const existentes: HotelPlano[] = r.trechos.map((t) => ({
      chave: t.key, hotel: t.hotel_cidade ?? "", check_in: (t.check_in ?? "").slice(0, 10), check_out: (t.check_out ?? "").slice(0, 10),
      extensao_id: t.extensao_id, manual: man.has(t.key), existe: true,
    }));
    const novos = hoteisLocais.filter((h) => !r.trechos.some((t) => t.key === h.chave)).map((h) => ({ ...h, manual: man.has(h.chave), existe: false }));
    return [...existentes, ...novos].sort((a, b) => a.check_in.localeCompare(b.check_in) || a.hotel.localeCompare(b.hotel, "pt-BR"));
  }, [r.trechos, hoteisLocais, manuais]);
  const hoteisSemQuarto = useMemo(() => hoteis.filter((h) => !h.existe), [hoteis]);

  const conf = useMemo(() => calcularConferencia(r, div, hoteisSemQuarto), [r, div, hoteisSemQuarto]);
  const plano = useMemo(() => planejarGeracao(r, div, hoteis, contratantes), [r, div, hoteis, contratantes]);

  const precisaPasso1 = div.faltaTipo.length + div.esperando.length + div.conflitos.length + div.sugestoesAcompanhante.length + div.sugestoesPar.length;
  const [passo, setPasso] = useState<Passo>(() => (precisaPasso1 > 0 ? 1 : hoteis.length === 0 ? 2 : plano.totalQuartos > 0 ? 3 : 4));

  // Hotel novo que já ganhou quartos sai da lista local.
  useEffect(() => {
    if (hoteisLocais.some((h) => r.trechos.some((t) => t.key === h.chave))) setHoteisLocais((l) => l.filter((h) => !r.trechos.some((t) => t.key === h.chave)));
  }, [r.trechos, hoteisLocais, setHoteisLocais]);

  async function fazer(acao: () => Promise<unknown>, ok?: string) {
    setOcupado(true);
    try { await acao(); if (ok) avisar(ok); await recarregar(); }
    catch (e) { avisar(erroDe(e), "erro"); }
    finally { setOcupado(false); }
  }
  const ignorar = (chave: string) => setIgnoradas((l) => [...new Set([...l, chave])]);

  async function exportar() {
    if (!conf.completo) { avisar("Ainda há pendências. Resolva tudo o que está no painel para baixar o Excel.", "erro"); return; }
    setExportando(true);
    try { await exportarRoomingExcel(r); avisar("Rooming baixado (.xlsx)"); }
    catch (e) { avisar(`Não foi possível gerar o Excel: ${erroDe(e)}`, "erro"); }
    finally { setExportando(false); }
  }

  const ctx: Ctx = { expId: exp.id, somenteLeitura, ocupado, fazer, ignorar };

  return (
    <div className="space-y-4">
      <Numeros conf={conf} prontas={div.pessoasProntas} hoteis={hoteis.length} />
      <Passos passo={passo} onIr={setPasso} pend={contarPorPasso(conf)} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] items-start">
        <aside className="order-first lg:order-last lg:sticky lg:top-3">
          <PainelConferencia conf={conf} onIr={setPasso} onExportar={() => void exportar()} exportando={exportando} />
        </aside>
        <main className="min-w-0">
          {passo === 1 && <Passo1 div={div} ctx={ctx} onProximo={() => setPasso(2)} />}
          {passo === 2 && (
            <Passo2 hoteis={hoteis} dados={dados} exp={exp} ctx={ctx} contratantes={contratantes} total={div.ativos.length}
              onAdicionar={(h) => setHoteisLocais((l) => [...l.filter((x) => x.chave !== h.chave), h])}
              onRemover={(chave) => setHoteisLocais((l) => l.filter((x) => x.chave !== chave))}
              onManual={(chave, v) => setManuais((l) => (v ? [...new Set([...l, chave])] : l.filter((x) => x !== chave)))}
              onAplicarTodos={() => { setManuais([]); setPasso(3); }} />
          )}
          {passo === 3 && (
            <Passo3 plano={plano} div={div} ctx={ctx} onIr={setPasso}
              onGerar={() => void fazer(async () => {
                const hoteisRpc = plano.hoteis.filter((p) => p.quartos.length > 0).map((p) => ({
                  hotel: p.hotel.hotel, check_in: p.hotel.check_in, check_out: p.hotel.check_out, extensao_id: p.hotel.extensao_id,
                  quartos: p.quartos.map((q) => ({ tipo: q.tipo, pax: q.pax })),
                }));
                const n = await db.gerarQuartos(exp.id, plano.grupos, hoteisRpc);
                avisar(`${n} ${n === 1 ? "quarto criado" : "quartos criados"}. Confira o painel ao lado.`);
                setPasso(4);
              })} />
          )}
          {passo === 4 && (
            <div className="space-y-3">
              <Frase>Para mudar alguém de quarto, arraste o nome até o outro quarto. Quem viaja junto se move junto. O sistema não deixa passar da capacidade nem separar quem viaja junto.</Frase>
              {r.trechos.length === 0
                ? <Caixa><p className="text-[13px]" style={{ color: "var(--ink3)" }}>Ainda não há quartos. Gere os quartos no passo 3.</p></Caixa>
                : <RoomingBoard expId={exp.id} dados={dados} recarregar={recarregar} />}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

interface Ctx {
  expId: string;
  somenteLeitura: boolean;
  ocupado: boolean;
  fazer: (acao: () => Promise<unknown>, ok?: string) => Promise<void>;
  ignorar: (chave: string) => void;
}

function contarPorPasso(c: Conferencia): Record<number, number> {
  const n: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const p of c.pendencias) n[p.passo]++;
  return n;
}

// ---------------------------------------------------------------------------
// Peças
// ---------------------------------------------------------------------------
function Frase({ children }: { children: ReactNode }) {
  return <p className="text-[13.5px] leading-snug rounded-lg px-3 py-2.5" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>{children}</p>;
}
function Caixa({ children, tom }: { children: ReactNode; tom?: "aviso" | "ok" }) {
  const borda = tom === "aviso" ? "var(--warn-line)" : "var(--line)";
  return <div className="rounded-xl p-3" style={{ border: `1px solid ${borda}`, background: "var(--card)" }}>{children}</div>;
}
function Titulo({ children, n, tom }: { children: ReactNode; n?: number; tom?: "aviso" | "ok" | "neutro" }) {
  return (
    <h3 className="flex items-center gap-2 text-[13px] font-bold mb-2" style={{ color: "var(--ink)" }}>
      {children}{n != null && <Selo tom={tom ?? "neutro"}>{n}</Selo>}
    </h3>
  );
}
function Chip({ ativo, onClick, children, disabled, titulo }: { ativo?: boolean; onClick: () => void; children: ReactNode; disabled?: boolean; titulo?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={titulo}
      className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold disabled:opacity-50"
      style={{ border: `1px solid ${ativo ? "var(--rel)" : "var(--line)"}`, background: ativo ? "var(--rel)" : "var(--card)", color: ativo ? "#fff" : "var(--ink)" }}>
      {children}
    </button>
  );
}

function Numeros({ conf, prontas, hoteis }: { conf: Conferencia; prontas: number; hoteis: number }) {
  const itens = [
    { n: `${conf.comQuarto} de ${conf.total}`, t: "com quarto em todos os hotéis", ok: conf.total > 0 && conf.comQuarto === conf.total },
    { n: `${prontas} de ${conf.total}`, t: "já sabem com quem ficam", ok: conf.total > 0 && prontas === conf.total },
    { n: String(hoteis), t: hoteis === 1 ? "hotel" : "hotéis", ok: hoteis > 0 },
  ];
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
      {itens.map((i) => (
        <div key={i.t} className="rounded-xl px-3 py-2.5" style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
          <div className="text-[24px] font-extrabold leading-none" style={{ color: i.ok ? "#16A34A" : "var(--ink)" }}>{i.n}</div>
          <div className="text-[12px] mt-1" style={{ color: "var(--ink3)" }}>{i.t}</div>
        </div>
      ))}
    </div>
  );
}

function Passos({ passo, onIr, pend }: { passo: Passo; onIr: (p: Passo) => void; pend: Record<number, number> }) {
  const lista: { p: Passo; t: string }[] = [
    { p: 1, t: "Quem fica com quem" }, { p: 2, t: "Hotéis" }, { p: 3, t: "Gerar quartos" }, { p: 4, t: "Ajuste fino" },
  ];
  return (
    <nav className="flex gap-1.5 overflow-x-auto pb-1" aria-label="Passos do rooming">
      {lista.map(({ p, t }) => {
        const on = p === passo;
        return (
          <button key={p} type="button" onClick={() => onIr(p)} aria-current={on ? "step" : undefined}
            className="flex items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold whitespace-nowrap"
            style={{ border: `1px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: on ? "var(--rel-ink)" : "var(--ink2)" }}>
            <span className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-bold"
              style={{ background: on ? "var(--rel)" : "var(--card2)", color: on ? "#fff" : "var(--ink3)" }}>{p === 4 ? "✎" : p}</span>
            {t}
            {pend[p] > 0 && <Selo tom="aviso">{pend[p]}</Selo>}
          </button>
        );
      })}
    </nav>
  );
}

function PainelConferencia({ conf, onIr, onExportar, exportando }: { conf: Conferencia; onIr: (p: Passo) => void; onExportar: () => void; exportando: boolean }) {
  const [todas, setTodas] = useState(false);
  const [verAvisos, setVerAvisos] = useState(false);
  const frac = conf.total ? conf.comQuarto / conf.total : 0;
  const lista = todas ? conf.pendencias : conf.pendencias.slice(0, 6);
  return (
    <section className="rounded-xl p-3 space-y-3" style={{ border: `1px solid ${conf.completo ? "#86EFAC" : "var(--line)"}`, background: "var(--card)" }}>
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[13px] font-bold" style={{ color: "var(--ink)" }}>Conferência</h3>
          <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{conf.comQuarto} de {conf.total} com quarto</span>
        </div>
        <div className="h-2 rounded-full mt-1.5 overflow-hidden" style={{ background: "var(--card2)" }}>
          <div className="h-full rounded-full" style={{ width: `${Math.round(frac * 100)}%`, background: conf.completo ? "#16A34A" : "var(--rel)" }} />
        </div>
      </div>
      {conf.completo ? (
        <p className="text-[13px] font-semibold rounded-lg px-3 py-2" style={{ background: "#DCFCE7", color: "#166534" }}>Tudo certo! Ninguém sem quarto, nenhum quarto errado. Pode baixar o Excel.</p>
      ) : (
        <div className="space-y-1.5">
          <p className="text-[12.5px] font-semibold" style={{ color: "var(--warn-ink)" }}>
            {conf.pendencias.length === 1 ? "Falta resolver 1 coisa" : `Faltam resolver ${conf.pendencias.length} coisas`} para liberar o Excel:
          </p>
          <ul className="space-y-1">
            {lista.map((p) => <LinhaPendencia key={p.chave} p={p} onIr={onIr} />)}
          </ul>
          {conf.pendencias.length > 6 && (
            <button type="button" className="text-[12px] font-semibold hover:underline" style={{ color: "var(--rel-ink)" }} onClick={() => setTodas((v) => !v)}>
              {todas ? "Mostrar menos" : `Ver todas (${conf.pendencias.length})`}
            </button>
          )}
        </div>
      )}
      {conf.avisos.length > 0 && (
        <div>
          <button type="button" className="text-[12px] font-semibold hover:underline" style={{ color: "var(--ink2)" }} onClick={() => setVerAvisos((v) => !v)}>
            {verAvisos ? "Esconder avisos" : `${conf.avisos.length} ${conf.avisos.length === 1 ? "aviso" : "avisos"} (não travam)`}
          </button>
          {verAvisos && <ul className="space-y-1 mt-1.5">{conf.avisos.map((p) => <LinhaPendencia key={p.chave} p={p} onIr={onIr} />)}</ul>}
        </div>
      )}
      <Botao variante={conf.completo ? "primario" : "secundario"} className="w-full justify-center" onClick={onExportar} disabled={!conf.completo || exportando}
        title={conf.completo ? "Baixar o rooming em Excel" : "Libera quando não houver nenhuma pendência"}>
        {exportando ? "Gerando…" : conf.completo ? "Baixar Excel" : "Excel bloqueado até zerar as pendências"}
      </Botao>
    </section>
  );
}

function LinhaPendencia({ p, onIr }: { p: Pendencia; onIr: (p: Passo) => void }) {
  return (
    <li className="flex items-start gap-2 text-[12.5px] leading-snug" style={{ color: "var(--ink)" }}>
      <span className="mt-1.5 w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: p.nivel === "bloqueia" ? "var(--warn-ink)" : "var(--ink3)" }} />
      <span className="flex-1">{p.texto}</span>
      <button type="button" onClick={() => onIr(p.passo)} className="text-[11.5px] font-semibold whitespace-nowrap hover:underline" style={{ color: "var(--rel-ink)" }}>Resolver</button>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Passo 1 — Quem fica com quem
// ---------------------------------------------------------------------------
function Passo1({ div, ctx, onProximo }: { div: ReturnType<typeof calcularDivisao>; ctx: Ctx; onProximo: () => void }) {
  const { expId, somenteLeitura, ocupado, fazer, ignorar } = ctx;
  const [verProntos, setVerProntos] = useState(false);
  const precisa = div.sugestoesAcompanhante.length + div.faltaTipo.length + div.conflitos.length + div.esperando.length + div.sugestoesPar.length;
  // quem pode ser par de quem está esperando: outros sozinhos ainda sem quarto definido
  const sozinhos = [...div.esperando, ...div.faltaTipo].filter((g) => g.membros.length === 1).map((g) => g.membros[0]);

  const marcarTipo = (g: GrupoQuarto, t: TipoEscolha) =>
    fazer(() => db.marcarPax(expId, g.membros.map((m) => m.id), t, null), `${juntarNomes(g.membros.map((m) => nomeCurto(m.nome_completo)))}: ${t}`);
  const separar = (g: GrupoQuarto) =>
    fazer(() => db.separarPax(expId, g.membros.map((m) => m.id)), "Separados. Cada um agora aparece sozinho.");

  return (
    <div className="space-y-4">
      <Frase>
        O sistema já juntou quem vai no mesmo quarto (mesma venda ou viajam juntos). {precisa > 0
          ? <>Resolva só o que está em <strong>amarelo</strong> abaixo — o resto já está pronto.</>
          : <>Está tudo resolvido aqui. Siga para os hotéis.</>}
      </Frase>

      {div.sugestoesAcompanhante.length > 0 && (
        <Caixa tom="aviso">
          <Titulo n={div.sugestoesAcompanhante.length} tom="aviso">Confirme quem divide quarto (informado na inscrição)</Titulo>
          <ul className="space-y-2">
            {div.sugestoesAcompanhante.map((s) => {
              const ga = div.grupoDoPax.get(s.de.id)!, gb = div.grupoDoPax.get(s.para.id)!;
              const todos = [...new Set([...ga.membros, ...gb.membros].map((m) => m.id))];
              return (
                <li key={s.chave} className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                  <span className="flex-1 min-w-[220px]">
                    <strong>{nomeCurto(s.de.nome_completo)}</strong> escreveu que divide o quarto com “{s.nomeEscrito}”. É <strong>{s.para.nome_completo}</strong>?
                    {s.tipo && <span style={{ color: "var(--ink3)" }}> ({s.tipo} — {EXPLICA_TIPO[s.tipo]})</span>}
                  </span>
                  {!somenteLeitura && (
                    <>
                      <Botao variante="primario" disabled={ocupado || todos.length > 4}
                        title={todos.length > 4 ? "Ficariam mais de 4 pessoas no mesmo quarto" : undefined}
                        onClick={() => void fazer(() => db.juntarPax(expId, todos, todos.length === 2 ? s.tipo : null), "Confirmado: dividem o quarto")}>Sim, dividem</Botao>
                      <Botao disabled={ocupado} onClick={() => ignorar(s.chave)}>Não</Botao>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </Caixa>
      )}

      {div.faltaTipo.length > 0 && (
        <Caixa tom="aviso">
          <Titulo n={div.faltaTipo.reduce((s, g) => s + g.membros.length, 0)} tom="aviso">Falta saber o tipo de quarto</Titulo>
          <p className="text-[12px] mb-2" style={{ color: "var(--ink3)" }}>Toque no tipo certo. Single = sozinho · Duplo = 1 cama de casal · Twin = 2 camas · Triplo = 3 pessoas.</p>
          <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
            {div.faltaTipo.map((g) => (
              <li key={g.chave} className="py-2 flex flex-wrap items-center gap-2">
                <span className="flex-1 min-w-[200px] text-[13px] font-semibold" style={{ color: "var(--ink)" }}>
                  {juntarNomes(g.membros.map((m) => m.nome_completo))}
                  {g.membros.length > 1 && <span className="font-normal" style={{ color: "var(--ink3)" }}> · {g.origens.map((o) => ORIGEM[o]).join(", ")}</span>}
                </span>
                {!somenteLeitura && (g.membros.length === 2 ? (["Duplo", "Twin"] as const) : TIPOS_ESCOLHA).map((t) => (
                  <Chip key={t} disabled={ocupado} onClick={() => void marcarTipo(g, t)} titulo={EXPLICA_TIPO[t]}>{t}</Chip>
                ))}
              </li>
            ))}
          </ul>
        </Caixa>
      )}

      {div.conflitos.length > 0 && (
        <Caixa tom="aviso">
          <Titulo n={div.conflitos.length} tom="aviso">Pedidos que não batem</Titulo>
          <ul className="space-y-2">
            {div.conflitos.map((g) => (
              <li key={g.chave} className="flex flex-wrap items-center gap-2">
                <span className="flex-1 min-w-[220px] text-[13px]" style={{ color: "var(--ink)" }}>
                  <strong>{juntarNomes(g.membros.map((m) => nomeCurto(m.nome_completo)))}</strong> — {g.explicacao}
                </span>
                {!somenteLeitura && g.situacao === "conflito" && g.membros.length === 2 && (["Duplo", "Twin"] as const).map((t) => (
                  <Chip key={t} disabled={ocupado} onClick={() => void marcarTipo(g, t)} titulo={EXPLICA_TIPO[t]}>{t}</Chip>
                ))}
                {!somenteLeitura && <Botao disabled={ocupado} onClick={() => void separar(g)}>Separar</Botao>}
              </li>
            ))}
          </ul>
        </Caixa>
      )}

      {div.sugestoesPar.length > 0 && (
        <Caixa tom="aviso">
          <Titulo n={div.sugestoesPar.length} tom="aviso">Sugestão de par (confirme com os viajantes)</Titulo>
          <ul className="space-y-2">
            {div.sugestoesPar.map((s) => (
              <li key={s.chave} className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                <span className="flex-1 min-w-[220px]"><strong>{s.a.nome_completo}</strong> e <strong>{s.b.nome_completo}</strong> — {s.sexo === "F" ? "duas mulheres" : "dois homens"}, as duas pessoas querem dividir quarto Twin.</span>
                {!somenteLeitura && (
                  <>
                    <Botao variante="primario" disabled={ocupado} onClick={() => void fazer(() => db.juntarPax(expId, [s.a.id, s.b.id], "Twin"), "Par confirmado")}>Confirmar par</Botao>
                    <Botao disabled={ocupado} onClick={() => ignorar(s.chave)}>Não</Botao>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Caixa>
      )}

      {div.esperando.length > 0 && (
        <Caixa tom="aviso">
          <Titulo n={div.esperando.length} tom="aviso">Esperando par</Titulo>
          <p className="text-[12px] mb-2" style={{ color: "var(--ink3)" }}>
            Querem dividir quarto e ainda não têm com quem. O sistema <strong>nunca</strong> junta desconhecidos sozinho: escolha o par ou marque que fica sozinho.
            Informe o sexo (F/M) para o sistema sugerir pares.
          </p>
          <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
            {div.esperando.map((g) => <LinhaEsperando key={g.chave} g={g} sozinhos={sozinhos} ctx={ctx} />)}
          </ul>
        </Caixa>
      )}

      <Caixa>
        <div className="flex items-start justify-between gap-2">
          <Titulo n={div.prontos.length} tom="ok">Quartos sugeridos (prontos)</Titulo>
          <button type="button" className="text-[12px] font-semibold hover:underline" style={{ color: "var(--rel-ink)" }} onClick={() => setVerProntos((v) => !v)} aria-expanded={verProntos}>
            {verProntos ? "Esconder" : "Ver todos"}
          </button>
        </div>
        {verProntos && (
          div.prontos.length === 0
            ? <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Nenhum ainda.</p>
            : <ul className="grid gap-2 sm:grid-cols-2">
              {div.prontos.map((g) => (
                <li key={g.chave} className="rounded-lg p-2.5" style={{ border: "1px solid var(--line)", background: "var(--card2)" }}>
                  <div className="flex items-center gap-1.5 mb-1">
                    <Selo tom="lista">{g.tipo}</Selo>
                    <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>{g.tipo ? EXPLICA_TIPO[g.tipo] : ""}{g.origens.length ? ` · ${g.origens.map((o) => ORIGEM[o]).join(", ")}` : ""}</span>
                  </div>
                  <div className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{g.membros.map((m) => m.nome_completo).join(" · ")}</div>
                  {!somenteLeitura && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {g.membros.length === 1 && g.tipo === "Single" && (
                        <button type="button" className="text-[11.5px] font-semibold hover:underline" style={{ color: "var(--ink2)" }} disabled={ocupado}
                          onClick={() => void marcarTipo(g, "Twin")}>Na verdade quer dividir</button>
                      )}
                      {g.membros.length === 2 && (["Duplo", "Twin"] as const).filter((t) => t !== g.tipo).map((t) => (
                        <button key={t} type="button" className="text-[11.5px] font-semibold hover:underline" style={{ color: "var(--ink2)" }} disabled={ocupado}
                          onClick={() => void marcarTipo(g, t)}>Trocar para {t}</button>
                      ))}
                      {g.membros.length > 1 && (
                        <button type="button" className="text-[11.5px] font-semibold hover:underline ml-auto" style={{ color: "var(--err-ink)" }} disabled={ocupado}
                          onClick={() => void separar(g)}>Separar</button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
        )}
      </Caixa>

      <div className="flex justify-end"><Botao variante="primario" onClick={onProximo}>Próximo: hotéis →</Botao></div>
    </div>
  );
}

function LinhaEsperando({ g, sozinhos, ctx }: { g: GrupoQuarto; sozinhos: PaxDivisao[]; ctx: Ctx }) {
  const { expId, somenteLeitura, ocupado, fazer } = ctx;
  const [par, setPar] = useState("");
  const opcoes = sozinhos.filter((p) => !g.membros.some((m) => m.id === p.id));
  const tipoFinal = (n: number): TipoEscolha | null =>
    n >= 3 || g.tipo === "Triplo" ? (n <= 3 ? "Triplo" : null) : g.tipo === "Duplo" || g.tipo === "Twin" ? g.tipo : "Twin";
  return (
    <li className="py-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1 min-w-[200px] text-[13px]" style={{ color: "var(--ink)" }}>
          <strong>{juntarNomes(g.membros.map((m) => m.nome_completo))}</strong>
          <span style={{ color: "var(--ink3)" }}> · pediu {g.tipo}{g.tipo ? ` (${EXPLICA_TIPO[g.tipo]})` : ""}{g.faltam > 1 ? ` · faltam ${g.faltam}` : ""}</span>
        </span>
        {!somenteLeitura && g.membros.length === 1 && (
          <span className="flex items-center gap-1">
            <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>Sexo:</span>
            {(["F", "M"] as const).map((s) => (
              <Chip key={s} ativo={sexoDe(g.membros[0]) === s} disabled={ocupado}
                onClick={() => void fazer(() => db.marcarPax(expId, [g.membros[0].id], null, sexoDe(g.membros[0]) === s ? "" : s))}>{s}</Chip>
            ))}
          </span>
        )}
      </div>
      {!somenteLeitura && (
        <div className="flex flex-wrap items-center gap-2">
          <select className="rel-input" style={{ maxWidth: 280, padding: "6px 8px", fontSize: 13 }} value={par} onChange={(e) => setPar(e.target.value)} aria-label="Escolher com quem divide">
            <option value="">Divide com…</option>
            {opcoes.map((p) => <option key={p.id} value={p.id}>{p.nome_completo}</option>)}
          </select>
          <Botao variante="primario" disabled={!par || ocupado}
            onClick={() => void fazer(() => db.juntarPax(expId, [...g.membros.map((m) => m.id), par], tipoFinal(g.membros.length + 1)), "Par confirmado")}>Juntar</Botao>
          {g.membros.length === 1 && (
            <Botao disabled={ocupado} onClick={() => void fazer(() => db.marcarPax(expId, [g.membros[0].id], "Single", null), "Marcado como Single (sozinho)")}>Fica sozinho (Single)</Botao>
          )}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Passo 2 — Hotéis
// ---------------------------------------------------------------------------
function Passo2({ hoteis, dados, exp, ctx, contratantes, total, onAdicionar, onRemover, onManual, onAplicarTodos }: {
  hoteis: HotelPlano[]; dados: DadosRooming; exp: ExpBasica; ctx: Ctx; contratantes: Map<string, Set<string>>; total: number;
  onAdicionar: (h: HotelPlano) => void; onRemover: (chave: string) => void; onManual: (chave: string, v: boolean) => void; onAplicarTodos: () => void;
}) {
  const { somenteLeitura } = ctx;
  const ultimo = hoteis[hoteis.length - 1];
  const [hotel, setHotel] = useState("");
  const [ci, setCi] = useState("");
  const [co, setCo] = useState("");
  const [ext, setExt] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  // datas sugeridas: depois do último hotel, ou o embarque da viagem
  useEffect(() => {
    setCi((v) => v || (ultimo?.check_out || (exp.data_embarque ?? "").slice(0, 10)));
  }, [ultimo?.check_out, exp.data_embarque]);
  const nomeExt = new Map(dados.extensoes.map((e) => [e.id, e.nome]));

  function adicionar() {
    const nome = hotel.trim().replace(/\s+/g, " ");
    if (!nome) { setErro("Escreva o nome do hotel (ou a cidade)."); return; }
    if (!ci || !co) { setErro("Informe a data de entrada e de saída."); return; }
    if (co < ci) { setErro("A saída não pode ser antes da entrada."); return; }
    const h = { hotel: nome, check_in: ci, check_out: co, extensao_id: ext || null };
    const chave = chaveHotelPlano(h);
    if (hoteis.some((x) => x.chave === chave)) { setErro("Esse hotel com essas datas já está na lista."); return; }
    onAdicionar({ ...h, chave, manual: false, existe: false });
    setHotel(""); setCi(co); setCo(""); setExt(""); setErro(null);
  }

  return (
    <div className="space-y-4">
      <Frase>Confira os hotéis da viagem, com a data de entrada e de saída. Por padrão, a mesma divisão de quartos vale em todos os hotéis.</Frase>
      <Caixa>
        <Titulo n={hoteis.length}>Hotéis</Titulo>
        {hoteis.length === 0 ? (
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Nenhum hotel ainda. Adicione abaixo o primeiro hotel da viagem.</p>
        ) : (
          <ul className="space-y-2">
            {hoteis.map((h) => {
              const pessoas = h.extensao_id ? (contratantes.get(h.extensao_id)?.size ?? 0) : total;
              const nQuartos = dados.quartos.filter((q) => h.existe && chaveHotelPlano({ hotel: q.hotel_cidade ?? "", check_in: (q.check_in ?? "").slice(0, 10), check_out: (q.check_out ?? "").slice(0, 10), extensao_id: q.extensao_id }) === h.chave).length;
              return (
                <li key={h.chave} className="rounded-lg p-2.5 flex flex-wrap items-center gap-2" style={{ border: "1px solid var(--line)", background: "var(--card2)" }}>
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-[13.5px] font-bold" style={{ color: "var(--ink)" }}>
                      {h.hotel || "Hotel sem nome"}
                      {h.extensao_id && <span className="ml-1.5"><Selo tom="lista">Extensão: {nomeExt.get(h.extensao_id) ?? "extensão"}</Selo></span>}
                    </div>
                    <div className="text-[12px]" style={{ color: "var(--ink3)" }}>
                      Entrada {h.check_in ? formatDate(h.check_in) : "?"} · Saída {h.check_out ? formatDate(h.check_out) : "?"} · {pessoas} {pessoas === 1 ? "pessoa" : "pessoas"}
                      {h.extensao_id ? " (só quem contratou)" : ""} · {h.existe ? `${nQuartos} ${nQuartos === 1 ? "quarto criado" : "quartos criados"}` : "ainda sem quartos"}
                    </div>
                  </div>
                  {!somenteLeitura && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Chip ativo={!h.manual} onClick={() => onManual(h.chave, false)} titulo="Os quartos deste hotel seguem a divisão do passo 1">Mesma divisão</Chip>
                      <Chip ativo={h.manual} onClick={() => onManual(h.chave, true)} titulo="Este hotel é exceção: monte no Ajuste fino">Exceção (à mão)</Chip>
                      {!h.existe && <Botao variante="fantasma" onClick={() => onRemover(h.chave)} title="Tirar da lista">Tirar</Botao>}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {hoteis.some((h) => h.existe) && (
          <p className="text-[11.5px] mt-2" style={{ color: "var(--ink3)" }}>Para mudar o nome ou as datas de um hotel que já tem quartos, use o Ajuste fino (lápis ao lado do nome).</p>
        )}
      </Caixa>

      {!somenteLeitura && (
        <Caixa>
          <Titulo>Adicionar hotel</Titulo>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
            <label className="block text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>Hotel ou cidade
              <Entrada value={hotel} onChange={(e) => setHotel(e.target.value)} placeholder="Ex.: Hotel Sultanahmet — Istambul" onKeyDown={(e) => { if (e.key === "Enter") adicionar(); }} />
            </label>
            <label className="block text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>Entrada
              <Entrada type="date" value={ci} onChange={(e) => setCi(e.target.value)} />
            </label>
            <label className="block text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>Saída
              <Entrada type="date" value={co} min={ci || undefined} onChange={(e) => setCo(e.target.value)} />
            </label>
          </div>
          {dados.extensoes.length > 0 && (
            <label className="block text-[12px] font-semibold mt-2" style={{ color: "var(--ink2)" }}>Este hotel é de
              <select className="rel-input" value={ext} onChange={(e) => setExt(e.target.value)}>
                <option value="">Viagem principal (todos)</option>
                {dados.extensoes.map((e) => <option key={e.id} value={e.id}>Extensão: {e.nome} (só quem contratou)</option>)}
              </select>
            </label>
          )}
          {erro && <p className="text-[12px] mt-1.5" style={{ color: "var(--err-ink)" }}>{erro}</p>}
          <div className="mt-2"><Botao onClick={adicionar}>+ Adicionar hotel</Botao></div>
        </Caixa>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <Botao variante="primario" disabled={hoteis.length === 0} onClick={onAplicarTodos}>Aplicar a mesma divisão em todos os hotéis →</Botao>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Passo 3 — Gerar quartos
// ---------------------------------------------------------------------------
function Passo3({ plano, div, ctx, onIr, onGerar }: {
  plano: ReturnType<typeof planejarGeracao>; div: ReturnType<typeof calcularDivisao>; ctx: Ctx; onIr: (p: Passo) => void; onGerar: () => void;
}) {
  const { somenteLeitura, ocupado } = ctx;
  const [aberto, setAberto] = useState<string | null>(null);
  const foraDoPlano = div.ativos.length - div.pessoasProntas;
  return (
    <div className="space-y-4">
      <Frase>Confira o resumo e clique em <strong>Gerar quartos</strong>. O sistema cria todos os quartos de uma vez, já com as pessoas dentro. Quem já tem quarto não é mexido.</Frase>
      {foraDoPlano > 0 && (
        <Caixa tom="aviso">
          <p className="text-[13px]" style={{ color: "var(--ink)" }}>
            <strong>{foraDoPlano} {foraDoPlano === 1 ? "pessoa fica" : "pessoas ficam"} de fora</strong> até resolver o passo 1 (tipo de quarto ou par).{" "}
            <button type="button" className="font-semibold hover:underline" style={{ color: "var(--rel-ink)" }} onClick={() => onIr(1)}>Ir para o passo 1</button>
          </p>
        </Caixa>
      )}
      {plano.hoteis.length === 0 ? (
        <Caixa><p className="text-[13px]" style={{ color: "var(--ink3)" }}>Nenhum hotel ainda. <button type="button" className="font-semibold hover:underline" style={{ color: "var(--rel-ink)" }} onClick={() => onIr(2)}>Cadastre os hotéis no passo 2</button>.</p></Caixa>
      ) : (
        <ul className="space-y-2">
          {plano.hoteis.map((p) => (
            <li key={p.hotel.chave}>
              <Caixa>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex-1 min-w-[200px]">
                    <div className="text-[13.5px] font-bold" style={{ color: "var(--ink)" }}>{p.hotel.hotel || "Hotel sem nome"}</div>
                    <div className="text-[12px]" style={{ color: "var(--ink3)" }}>
                      {p.hotel.check_in ? formatDate(p.hotel.check_in) : "?"} → {p.hotel.check_out ? formatDate(p.hotel.check_out) : "?"}
                      {p.jaMontados > 0 ? ` · ${p.jaMontados} ${p.jaMontados === 1 ? "quarto já estava montado" : "quartos já estavam montados"}` : ""}
                    </div>
                  </div>
                  {p.hotel.manual
                    ? <Selo>exceção — montar no Ajuste fino</Selo>
                    : p.quartos.length === 0
                      ? <Selo tom="ok">nada a criar</Selo>
                      : <Selo tom="lista">vai criar {p.quartos.length} {p.quartos.length === 1 ? "quarto" : "quartos"}: {resumoTipos(p.quartos)}</Selo>}
                  {p.quartos.length > 0 && (
                    <button type="button" className="text-[12px] font-semibold hover:underline" style={{ color: "var(--rel-ink)" }}
                      onClick={() => setAberto((a) => (a === p.hotel.chave ? null : p.hotel.chave))}>{aberto === p.hotel.chave ? "Esconder" : "Ver quartos"}</button>
                  )}
                </div>
                {aberto === p.hotel.chave && (
                  <ol className="mt-2 grid gap-1 sm:grid-cols-2 text-[12.5px]" style={{ color: "var(--ink)" }}>
                    {p.quartos.map((q, i) => (
                      <li key={i} className="rounded-md px-2 py-1" style={{ background: "var(--card2)" }}>
                        <span className="font-semibold">{q.tipo}</span> · {q.nomes.map(nomeCurto).join(" + ")}
                      </li>
                    ))}
                  </ol>
                )}
              </Caixa>
            </li>
          ))}
        </ul>
      )}
      {!somenteLeitura && (
        <div className="flex flex-wrap justify-end gap-2">
          <Botao onClick={() => onIr(4)}>Ir para o ajuste fino</Botao>
          <Botao variante="primario" disabled={ocupado || plano.totalQuartos === 0} onClick={onGerar}>
            {ocupado ? "Gerando…" : plano.totalQuartos === 0 ? "Nada a gerar" : `Gerar ${plano.totalQuartos} ${plano.totalQuartos === 1 ? "quarto" : "quartos"}`}
          </Botao>
        </div>
      )}
    </div>
  );
}
