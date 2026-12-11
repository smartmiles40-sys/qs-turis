// src/expedicoes/lista/pacotes/KanbanPacotes.tsx
// -----------------------------------------------------------------------------
// KANBAN DOS PACOTES (Bruno, 11/12: "vamos lançar a visão de kanban para as viagens
// (pacotes), tem que ser algo bem parecido com as expedições, para fazer todo o
// acompanhamento de todas as atividades").
//
// Mesmo visual do quadro Por expedição (qd-*). Cada coluna é uma etapa da Esteira do
// Relacionamento (rel/lib/etapas.ts — a MESMA regra da Esteira e da ficha da viagem):
//   Sem data · Bastão · Revisão · D-30 · D-7 · D-3 · Check-in · Em viagem · Retorno · Concluídos
// O pacote fica na etapa atual (a 1ª não feita que se aplica). O cartão mostra o cliente,
// destino, datas, pax, quem cuida, a situação da etapa (atrasada / a fazer / abre dd/mm),
// quantas etapas já foram feitas (linha de 8 bolinhas, 1 por etapa) e as tarefas atrasadas. Clicar abre a ficha da viagem,
// onde o Rel conclui a etapa. Dentro da coluna: atrasadas primeiro, depois por embarque.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState, type KeyboardEvent as KE } from "react";
import { ETAPA, ETAPAS, estadoDaEsteira, etapasDe, type EstadoEtapa, type EtapaId, type RegistroEtapa } from "@/rel/lib/etapas";
import { periodo, type Viagem } from "@/rel/lib/viagens";
import { COR_SITUACAO, ROTULO_SITUACAO, quandoTexto } from "@/rel/viagens/EtapasViagem";
import { SeloCurto } from "@/prioridades/SeloPrioridade";
import { Carregando } from "../../ui";
import "../central/quadro.css";
import "../central/destinos.css";

export type PacoteKanban = Pick<Viagem, "id" | "titulo" | "destino" | "data_venda" | "data_embarque" | "data_retorno" | "status" | "fase"
  | "acompanhamento" | "cliente_nome" | "responsavel_nome" | "passageiros" | "qtd_passageiros" | "tarefas_atrasadas" | "tarefas_pendentes">;

type ColunaId = "sem_data" | EtapaId | "concluidos";
interface Item { p: PacoteKanban; etapas: EstadoEtapa[]; atual: EstadoEtapa | null }

const COLUNAS: { id: ColunaId; nome: string; cor: string; dica?: string }[] = [
  { id: "sem_data", nome: "Sem data", cor: "#94A3B8", dica: "o Relacionamento ainda precisa pôr a data de ida" },
  ...ETAPAS.map((e) => ({ id: e.id as ColunaId, nome: e.nome, cor: e.cor })),
  { id: "concluidos", nome: "Concluídos", cor: "#16A34A", dica: "todas as etapas feitas" },
];
const ORDEM_SITUACAO = { atrasada: 0, a_fazer: 1, aguardando: 2, feita: 3, nao_se_aplica: 4, zerada: 5 } as const;
const POR_COLUNA = 30;

function colunaDe(it: Item): ColunaId {
  if (!it.p.data_embarque) return "sem_data";
  return it.atual ? it.atual.id : "concluidos";
}

export default function KanbanPacotes({ pacotes, abrir }: { pacotes: PacoteKanban[]; abrir: (id: string) => void }) {
  const [registros, setRegistros] = useState<Map<string, RegistroEtapa[]> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [verConcluidos, setVerConcluidos] = useState(false);
  const [verTudo, setVerTudo] = useState<Set<ColunaId>>(new Set());
  const ativos = useMemo(() => pacotes.filter((p) => p.status !== "cancelada"), [pacotes]);
  const chaveIds = ativos.map((p) => p.id).join(",");

  useEffect(() => {
    let vivo = true;
    etapasDe(ativos.map((p) => p.id))
      .then((m) => { if (vivo) { setRegistros(m); setErro(null); } })
      .catch((e) => { if (vivo) setErro(e instanceof Error ? e.message : "Não carregou as etapas"); });
    return () => { vivo = false; };
  }, [chaveIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const porColuna = useMemo(() => {
    const m = new Map<ColunaId, Item[]>(COLUNAS.map((c) => [c.id, []]));
    if (!registros) return m;
    for (const p of ativos) {
      const { etapas, atual } = estadoDaEsteira(p, registros.get(p.id) ?? []);
      const it = { p, etapas, atual };
      m.get(colunaDe(it))!.push(it);
    }
    for (const [id, lista] of m) {
      lista.sort((a, b) => (a.atual && b.atual ? ORDEM_SITUACAO[a.atual.situacao] - ORDEM_SITUACAO[b.atual.situacao] : 0)
        || String(a.p.data_embarque ?? "9999").localeCompare(String(b.p.data_embarque ?? "9999")));
      if (id === "concluidos") lista.reverse(); // quem voltou por último primeiro
    }
    return m;
  }, [ativos, registros]);

  if (erro) return <div className="cx-sec cx-vazio">Não carregou as etapas dos pacotes: {erro}</div>;
  if (!registros) return <Carregando texto="Carregando as etapas…" />;

  const atrasadasTotal = [...porColuna.values()].flat().filter((it) => it.atual?.situacao === "atrasada").length;
  const nConcluidos = porColuna.get("concluidos")!.length;
  const colunas = COLUNAS.filter((c) => (c.id === "sem_data" ? porColuna.get(c.id)!.length > 0 : c.id === "concluidos" ? verConcluidos : true));

  return (
    <div className="qd">
      <div className="qd-topo">
        <span style={{ fontSize: 13, color: "var(--muted)" }}>
          {ativos.length - nConcluidos} em andamento
          {atrasadasTotal > 0 && <b style={{ color: "var(--danger)" }}> · {atrasadasTotal} com etapa atrasada</b>}
        </span>
        {nConcluidos > 0 && (
          <label className="qd-canc">
            <input type="checkbox" checked={verConcluidos} onChange={(e) => setVerConcluidos(e.target.checked)} />
            Mostrar concluídos ({nConcluidos})
          </label>
        )}
      </div>

      <div className="qd-board" aria-label="Pacotes por etapa">
        {colunas.map((c) => {
          const lista = porColuna.get(c.id)!;
          const atrasadas = lista.filter((it) => it.atual?.situacao === "atrasada").length;
          const mostra = verTudo.has(c.id) ? lista : lista.slice(0, POR_COLUNA);
          return (
            <section key={c.id} className="qd-col" aria-label={`${c.nome}: ${lista.length}`}>
              <header className="qd-col__h" style={{ borderTopColor: c.cor }}>
                <span className="qd-col__t" title={c.dica ?? c.nome}>{c.nome}</span>
                <span className="qd-col__res">
                  <b>{lista.length}</b> {lista.length === 1 ? "pacote" : "pacotes"}
                  {atrasadas > 0 && <b style={{ color: "var(--danger)" }}> · {atrasadas} atrasado{atrasadas > 1 ? "s" : ""}</b>}
                </span>
              </header>
              <ul className="qd-col__l">
                {mostra.map((it) => <CartaoPacote key={it.p.id} it={it} abrir={abrir} />)}
                {lista.length > mostra.length && (
                  <li><button type="button" className="qd-col__nova" style={{ width: "100%", margin: 0 }}
                    onClick={() => setVerTudo((s) => new Set(s).add(c.id))}>ver mais {lista.length - mostra.length}</button></li>
                )}
                {!lista.length && <li style={{ fontSize: 12.5, color: "var(--muted)", textAlign: "center", padding: "8px 0" }}>vazio</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function CartaoPacote({ it, abrir }: { it: Item; abrir: (id: string) => void }) {
  const { p, atual, etapas } = it;
  const pax = p.passageiros || p.qtd_passageiros || 0;
  const aplicaveis = etapas.filter((e) => e.situacao !== "nao_se_aplica" && e.situacao !== "zerada");
  const feitas = aplicaveis.filter((e) => e.situacao === "feita").length;
  const pct = aplicaveis.length ? Math.round((feitas / aplicaveis.length) * 100) : 0;
  const cor = atual ? COR_SITUACAO[atual.situacao] : COR_SITUACAO.feita;
  const alteracao = etapas.some((e) => e.registro?.houve_alteracao);
  const tecla = (ev: KE) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) abrir(p.id); };

  return (
    <li className={`qd-card${atual ? "" : " qd-card--fim"}`} tabIndex={0} style={{ borderLeft: `4px solid ${cor}` }}
      onClick={() => abrir(p.id)} onKeyDown={tecla} aria-label={`Abrir ${p.cliente_nome ?? p.titulo}`}>
      <div className="qd-card__l1">
        <span className="qd-card__rot" title={p.titulo}>{p.cliente_nome ?? p.titulo}</span>
        <SeloCurto viagemId={p.id} />
      </div>
      <div className="qd-card__base" title={p.destino ?? p.titulo}>{p.destino ?? p.titulo}{pax > 0 && ` · ${pax} pax`}</div>
      <div className="qd-card__datas">{periodo(p)}</div>
      <div className="qd-card__oc">
        <span>{p.responsavel_nome ? `Rel: ${p.responsavel_nome.split(" ")[0]}` : <span style={{ color: "var(--danger)" }}>sem responsável</span>}</span>
        {atual
          ? <span className="qd-fase" style={{ background: `${cor}1A`, color: cor }}>{quandoTexto(atual)}</span>
          : <span className="qd-fase" style={{ background: `${cor}1A`, color: cor }}>tudo feito</span>}
      </div>
      <div className="qd-card__oc">
        <span><b>{feitas}</b>/{aplicaveis.length} etapas</span>
        {(p.tarefas_atrasadas ?? 0) > 0
          ? <span style={{ color: "var(--danger)", fontWeight: 700 }}>{p.tarefas_atrasadas} tarefa{p.tarefas_atrasadas! > 1 ? "s" : ""} atrasada{p.tarefas_atrasadas! > 1 ? "s" : ""}</span>
          : (p.tarefas_pendentes ?? 0) > 0 ? <span>{p.tarefas_pendentes} tarefa{p.tarefas_pendentes! > 1 ? "s" : ""} pendente{p.tarefas_pendentes! > 1 ? "s" : ""}</span> : null}
      </div>
      {/* 11/12: a linha das 8 etapas do pacote — verde feita, vermelha atrasada, laranja a fazer, cinza ainda não abriu */}
      <div style={{ display: "flex", gap: 4, alignItems: "center" }} aria-label={`${feitas} de ${aplicaveis.length} etapas feitas (${pct}%)`}>
        {etapas.map((e) => (
          <span key={e.id} title={`${ETAPA[e.id].nome}: ${ROTULO_SITUACAO[e.situacao]}`}
            style={{ flex: 1, height: 8, borderRadius: 999, background: COR_SITUACAO[e.situacao],
              opacity: e.situacao === "nao_se_aplica" || e.situacao === "zerada" ? 0.35 : 1,
              outline: atual?.id === e.id ? "2px solid var(--text)" : undefined, outlineOffset: 1 }} />
        ))}
      </div>
      {alteracao && <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--danger)" }}>⚠ teve alteração na reserva</div>}
    </li>
  );
}
