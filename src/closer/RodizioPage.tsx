// src/closer/RodizioPage.tsx
// -----------------------------------------------------------------------------
// RODÍZIO DOS AGENDAMENTOS (Bruno, 08/12/2026; 0505). A tela onde o closer
// confere que a distribuição está certa: as duas filas (expedição e pacote),
// quantos cada um recebeu no mês, de quem é a vez agora e, linha a linha, cada
// agendamento que o SDR fez — pra quem foi e por quê ("Era a vez" ou "Fulano
// já tinha reunião nesse horário").
//
// 08/12 (tarde): fica embaixo da Agenda do closer (não é mais item do menu),
// abrindo no mês atual — dezembro inteiro entrou na conta pela 0507.
//
// Só aparece aqui o que o SDR agendou pelo sistema. O que closer e gestor
// marcam (retorno, retomada…) e as remarcações não entram na conta.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  closersDoRodizio,
  fetchFilaDoRodizio,
  fetchReservaIds,
  fimDoMesDe,
  inicioDoMesDe,
  ordemDaFila,
  ROTULO_FILA,
  type AgendamentoDaFila,
  type FilaRodizio,
} from "@/lib/qs/closerAgenda";

const FILAS: FilaRodizio[] = ["expedicao", "pacote"];

const STATUS: Record<string, string> = {
  agendada: "Agendada",
  confirmada: "Confirmada",
  realizada: "Realizada",
  no_show: "No-show",
  reagendada: "Remarcada",
  cancelada: "Cancelada",
  desistencia: "Desistência",
  arquivada: "Arquivada",
  aguardando_aprovacao: "Aguardando gestor",
};

function dataHora(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function nomeDoMes(d: Date): string {
  const s = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export default function RodizioPage({ embutido = false }: { embutido?: boolean } = {}) {
  const [mes, setMes] = useState(() => inicioDoMesDe(new Date()));
  const [linhas, setLinhas] = useState<AgendamentoDaFila[]>([]);
  const [titulares, setTitulares] = useState<{ id: string; name: string }[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [filtro, setFiltro] = useState<FilaRodizio | "todas">("todas");

  const mesAtual = inicioDoMesDe(new Date()).getTime() === mes.getTime();

  const carregar = useCallback(async () => {
    setCarregando(true);
    const [r, { closers }, reserva] = await Promise.all([fetchFilaDoRodizio(mes), closersDoRodizio(), fetchReservaIds()]);
    if (!r.ok) {
      setErro(/qs_rodizio_fila/.test(r.error) ? "A contagem do rodízio ainda não foi ligada no banco (migration 0505)." : r.error);
      setLinhas([]);
    } else {
      setErro(null);
      const fim = fimDoMesDe(mes).getTime();
      setLinhas(r.linhas.filter((l) => new Date(l.criado_em).getTime() < fim));
    }
    const t = closers.filter((c) => !reserva.has(c.id));
    setTitulares((t.length ? t : closers).map((c) => ({ id: c.id, name: c.name })));
    setCarregando(false);
  }, [mes]);

  useEffect(() => {
    void carregar();
    // O mês corrente se atualiza sozinho enquanto a tela está aberta.
    if (!mesAtual) return;
    const t = window.setInterval(() => void carregar(), 60_000);
    return () => window.clearInterval(t);
  }, [carregar, mesAtual]);

  const doMes = useMemo(() => linhas.filter((l) => !l.anterior), [linhas]);

  /** Quem aparece no placar: os titulares de hoje + quem recebeu no mês. */
  const participantes = useMemo(() => {
    const m = new Map(titulares.map((c) => [c.id, c]));
    for (const l of doMes) if (l.closer_id && !m.has(l.closer_id)) m.set(l.closer_id, { id: l.closer_id, name: l.closer_nome ?? "Especialista" });
    return [...m.values()];
  }, [titulares, doMes]);

  const mostradas = useMemo(
    () => [...doMes].filter((l) => filtro === "todas" || l.fila === filtro).reverse(),
    [doMes, filtro]
  );

  return (
    <div className={embutido ? "space-y-5 mt-10 pt-8 border-t" : "space-y-5"} style={embutido ? { borderColor: "var(--line)" } : undefined}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[220px]">
          <h2 className={embutido ? "text-[18px] font-bold" : "text-[22px] font-bold"} style={{ color: "var(--ink)" }}>Rodízio dos agendamentos</h2>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>
            1 pra 1 em cada fila. Só conta o que o SDR agenda — o que o closer ou o gestor marcam e as remarcações ficam fora.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl" style={{ background: "var(--card2)" }}>
          <button className="px-2.5 py-1.5 rounded-lg text-[13px] font-semibold" style={{ color: "var(--ink2)" }}
            onClick={() => setMes((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))} aria-label="Mês anterior">‹</button>
          <span className="px-2 text-[13px] font-semibold tabular-nums" style={{ color: "var(--ink)" }}>{nomeDoMes(mes)}</span>
          <button className="px-2.5 py-1.5 rounded-lg text-[13px] font-semibold disabled:opacity-30" style={{ color: "var(--ink2)" }}
            disabled={mesAtual} onClick={() => setMes((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))} aria-label="Próximo mês">›</button>
        </div>
      </div>

      {erro && (
        <p className="rel-card p-4 text-[13.5px]" style={{ color: "var(--red)" }}>{erro}</p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {FILAS.map((fila) => {
          const ordem = ordemDaFila(participantes, linhas, fila);
          const total = doMes.filter((l) => l.fila === fila).length;
          const pulos = doMes.filter((l) => l.fila === fila && l.da_vez_id && l.da_vez_id !== l.closer_id).length;
          const max = Math.max(1, ...ordem.map((p) => p.recebidos));
          return (
            <section key={fila} className="rel-card p-4 sm:p-5">
              <header className="flex items-baseline gap-2 mb-3">
                <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>Fila de {ROTULO_FILA[fila]}</h2>
                <span className="text-[12px] tabular-nums" style={{ color: "var(--ink3)" }}>
                  {total} agendamento{total === 1 ? "" : "s"}{pulos ? ` · ${pulos} por horário ocupado` : ""}
                </span>
              </header>
              {mesAtual && ordem[0] && (
                <p className="mb-3 px-3 py-2 rounded-lg text-[13.5px]" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
                  Próximo agendamento vai para <b>{ordem[0].name}</b>
                  <span className="opacity-75"> (se estiver livre no horário)</span>
                </p>
              )}
              <ul className="space-y-2">
                {[...ordem].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")).map((p) => (
                  <li key={p.id}>
                    <div className="flex items-center gap-2 text-[13.5px]">
                      <span className="flex-1 font-semibold" style={{ color: "var(--ink)" }}>{p.name}</span>
                      {p.recebeuOUltimo && <span className="text-[11px]" style={{ color: "var(--ink3)" }}>recebeu o último</span>}
                      <span className="tabular-nums font-bold w-8 text-right" style={{ color: "var(--ink)" }}>{p.recebidos}</span>
                    </div>
                    <div className="h-1.5 mt-1 rounded-full" style={{ background: "var(--card2)" }} aria-hidden>
                      <div className="h-1.5 rounded-full" style={{ width: `${(p.recebidos / max) * 100}%`, background: "var(--rel)" }} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <section className="rel-card overflow-hidden">
        <header className="px-4 py-3 border-b flex flex-wrap items-center gap-2" style={{ borderColor: "var(--line)" }}>
          <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>Agendamento a agendamento</h2>
          <div className="flex gap-1 p-1 rounded-xl" style={{ background: "var(--card2)" }} role="tablist" aria-label="Fila">
            {(["todas", ...FILAS] as const).map((f) => (
              <button key={f} role="tab" aria-selected={filtro === f} onClick={() => setFiltro(f)}
                className="px-3 py-1 rounded-lg text-[12.5px] font-semibold"
                style={filtro === f ? { background: "var(--card)", color: "var(--rel-ink)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" } : { color: "var(--ink2)" }}>
                {f === "todas" ? "Todas" : ROTULO_FILA[f]}
              </button>
            ))}
          </div>
        </header>
        {carregando && !linhas.length ? (
          <p className="p-4 text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>
        ) : !mostradas.length ? (
          <p className="p-4 text-[13px]" style={{ color: "var(--ink3)" }}>Nenhum agendamento de SDR nesta fila no mês.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr style={{ color: "var(--ink3)" }}>
                  <th className="text-left font-semibold px-4 py-2 whitespace-nowrap">Agendado em</th>
                  <th className="text-left font-semibold px-3 py-2">Fila</th>
                  <th className="text-left font-semibold px-3 py-2">SDR</th>
                  <th className="text-left font-semibold px-3 py-2">Cliente</th>
                  <th className="text-left font-semibold px-3 py-2 whitespace-nowrap">Reunião</th>
                  <th className="text-left font-semibold px-3 py-2">Foi para</th>
                  <th className="text-left font-semibold px-3 py-2">Por quê</th>
                  <th className="text-left font-semibold px-3 py-2">Situação</th>
                </tr>
              </thead>
              <tbody>
                {mostradas.map((l) => {
                  const pulou = !!l.da_vez_id && l.da_vez_id !== l.closer_id;
                  return (
                    <tr key={l.id} className="rel-linha border-t" style={{ borderColor: "var(--line)" }}>
                      <td className="px-4 py-2 tabular-nums whitespace-nowrap" style={{ color: "var(--ink2)" }}>{dataHora(l.criado_em)}</td>
                      <td className="px-3 py-2" style={{ color: "var(--ink2)" }}>{ROTULO_FILA[l.fila]}</td>
                      <td className="px-3 py-2" style={{ color: "var(--ink2)" }}>{l.agendado_por ?? "—"}</td>
                      <td className="px-3 py-2" style={{ color: "var(--ink)" }}>{l.lead_nome ?? "—"}</td>
                      <td className="px-3 py-2 tabular-nums whitespace-nowrap" style={{ color: "var(--ink2)" }}>{dataHora(l.reuniao_em)}</td>
                      <td className="px-3 py-2 font-semibold whitespace-nowrap" style={{ color: "var(--ink)" }}>{l.closer_nome ?? "—"}</td>
                      <td className="px-3 py-2" style={{ color: pulou ? "var(--amber, #B45309)" : "var(--ink3)" }}>{l.motivo ?? "Era a vez"}</td>
                      <td className="px-3 py-2 whitespace-nowrap" style={{ color: "var(--ink3)" }}>{STATUS[l.status ?? ""] ?? l.status ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
