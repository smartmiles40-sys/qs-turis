// src/expedicoes/rooming/RoomingBoard.tsx
// 08/12 (Bruno, tarde): mais visual — cada quarto desenha as VAGAS pela capacidade
// (Duplo = 2, Triplo = 3…), a vaga livre aparece tracejada e quem passou da conta
// fica em vermelho. 08/12 noite: o painel grande "Quem divide com quem" saiu (Bruno
// achou enorme) — cada passageiro mostra "divide com X · Inscrição ↗", que abre o
// cadastro dele (onde está o acompanhante). Distribuir ficou por CLIQUE: clica na
// vaga livre → escolhe quem entra (quem pediu pra dividir aparece primeiro); × tira.
// "Sem quarto" virou uma faixa de nomes em cima e os quartos ficam em grade densa.
// 08/12 (Bruno): a Logística ficou SÓ com este quadro, com o nome "Rooming" (o passo a
// passo e o painel de conferência saíram da tela). Voltaram pra cá "Criar quartos"
// (vários de uma vez num hotel) e "Baixar Excel".
// 04/12: virou o "Ajuste fino" do rooming guiado (RoomingGuiado.tsx). O caminho
// principal agora é o passo a passo; aqui ficou só o quadro de arrastar. Saíram
// daqui (foram pro passo a passo / painel de conferência): faixa de status,
// exportar Excel, "Criar quartos automáticos", painéis de conexões e acompanhantes.
// Quadro do Rooming (app antigo: app/(app)/expedicoes/[id]/rooming/RoomingBoard.tsx).
// Um bloco por hotel/trecho (hotel + datas + extensão), coluna "Sem quarto" e os
// quartos; arrasta passageiro entre quartos (@dnd-kit/core). Quem viaja junto
// (conexão) se move como um bloco e não pode ficar separado. Faixa que diz se
// está tudo alocado (libera o Excel), lista de conexões, acompanhantes indicados
// na inscrição, renomear/redatar/duplicar/excluir hotel, editar/duplicar/excluir
// quarto. Diferenças do antigo: toda escrita é atômica no banco (0168), que
// também confere capacidade e extensão; não dá pra soltar um passageiro num
// hotel de extensão que ele não contratou; os números dos quartos não mudam
// sozinhos (botão "Renumerar" fecha os buracos); o realtime de passageiro_quarto
// agora funciona (tabela entrou na publicação na 0162).
import { corrigirZoomDnd } from "@/lib/escala"; // 16/11: arrastar acompanha o mouse com o zoom do <html>
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import PedidosResumo from "./PedidosResumo";
import { Avatar, Botao, Vazio } from "@/rel/ui";
import { useExp } from "../contexto";
import { BotaoExcluir, Selo } from "../ui";
import { formatDate } from "../lib/utils";
import type { AlocacaoQuartoRow, PassageiroRow, QuartoRow } from "../lib/database";
import * as db from "./dados";
import type { DadosRooming } from "./dados";
import { calcularRooming, capacidade, primeiroNome, quartoCancelado, type Grupo, type GrupoTrecho, type Trecho } from "./calculos";
import { GavetaCriarQuartos, GavetaDuplicar, GavetaEditarQuarto, type OrigemDuplicar, type PrefillHotel } from "./Gavetas";
import { exportarRoomingExcel } from "./exportar";
import PerfilViajante from "../passageiros/PerfilViajante";
import { calcularPedidos, ROTULO_FONTE } from "./origem";

/** Com quem cada passageiro pediu pra dividir e de onde veio (origem.ts). */
type InfoPar = { outros: PassageiroRow[]; fontes: string[] };
const CtxQuadro = createContext<{
  pares: Map<string, InfoPar>;
  alocar: (paxId: string, quartoId: string) => void;
  tirar: (paxId: string, t: Trecho) => void;
  /** 10/12: abre o perfil único da pessoa por cima do quadro (PerfilViajante). */
  abrirPerfil: (paxId: string) => void;
  /** 10/12 (0522): passageiro → extensões que contratou (selo "↪ extensão" no cartão). */
  extensoesDe: Map<string, string[]>;
}>({ pares: new Map(), alocar: () => {}, tirar: () => {}, abrirPerfil: () => {}, extensoesDe: new Map() });

const erroDe = (e: unknown) => (e instanceof Error ? e.message : "Algo deu errado");

// ---- ícones (traço, 24x24) ----
function Ic({ d, t = 14 }: { d: ReactNode; t?: number }) {
  return <svg width={t} height={t} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="flex-shrink-0">{d}</svg>;
}
const I = {
  predio: <><rect x="4" y="2" width="16" height="20" rx="2" /><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01" /></>,
  lapis: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></>,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
  copiar: <><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
  mais: <path d="M12 5v14M5 12h14" />,
  baixar: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5M12 15V3" /></>,
  varinha: <><path d="m15 4-1 1M19 8l1-1M14 2v2M22 10h-2M18 2l-1 1M5 19 17 7l-2-2L3 17Z" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" /><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" /></>,
  abaixo: <path d="m6 9 6 6 6-6" />,
  direita: <path d="m9 6 6 6-6 6" />,
  arrastar: <><circle cx="9" cy="6" r="1" /><circle cx="15" cy="6" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="18" r="1" /><circle cx="15" cy="18" r="1" /></>,
  ok: <><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></>,
  alerta: <><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></>,
  pessoas: <><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /></>,
  cama: <><path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9" /></>,
  rota: <><circle cx="6" cy="19" r="3" /><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15" /><circle cx="18" cy="5" r="3" /></>,
  ordem: <><path d="M11 5h10M11 9h7M11 13h4M3 17l3 3 3-3M6 18V4" /></>,
};

function BotaoIcone({ titulo, onClick, children }: { titulo: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={titulo} aria-label={titulo} onClick={onClick}
      className="inline-flex items-center justify-center w-7 h-7 rounded-md hover:bg-[var(--card2)]" style={{ color: "var(--ink3)" }}>
      {children}
    </button>
  );
}
function BotaoPequeno({ onClick, children, titulo }: { onClick: () => void; children: ReactNode; titulo?: string }) {
  return (
    <button type="button" onClick={onClick} title={titulo}
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-semibold hover:opacity-80"
      style={{ border: "1px solid var(--line)", background: "var(--card)", color: "var(--ink)" }}>
      {children}
    </button>
  );
}

const COR_GRUPO: Record<string, { fundo: string; texto: string }> = {
  G1: { fundo: "#DBEAFE", texto: "#1D4ED8" },
  G2: { fundo: "#EDE9FE", texto: "#5B21B6" },
  misto: { fundo: "var(--warn-bg)", texto: "var(--warn-ink)" },
};
function SeloGrupo({ g, titulo }: { g: Exclude<GrupoTrecho, null>; titulo?: string }) {
  const c = COR_GRUPO[g];
  return <span title={titulo} className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold flex-shrink-0" style={{ background: c.fundo, color: c.texto }}>{g === "misto" ? "G1+G2" : g}</span>;
}

// ---------------------------------------------------------------------------

export default function RoomingBoard({ expId, dados, recarregar }: { expId: string; dados: DadosRooming; recarregar: () => Promise<void> }) {
  const { somenteLeitura, avisar } = useExp();
  const [localAloc, setLocalAloc] = useState<AlocacaoQuartoRow[]>(dados.alocacoes);
  useEffect(() => setLocalAloc(dados.alocacoes), [dados.alocacoes]);
  const r = useMemo(() => calcularRooming(dados, localAloc), [dados, localAloc]);

  const [criar, setCriar] = useState<{ modo: "novo" | "auto"; prefill: PrefillHotel | null } | null>(null);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [duplicar, setDuplicar] = useState<OrigemDuplicar | null>(null);
  const [recolhidos, setRecolhidos] = useState<Set<string>>(new Set());
  const [exportando, setExportando] = useState(false);
  const [perfilDe, setPerfilDe] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
  );
  const quartoEditando = editandoId ? r.quartoById.get(editandoId) ?? null : null;
  const depois = useCallback(() => { void recarregar(); }, [recarregar]);

  // ---------- alocação (otimista, com volta se der erro) ----------
  async function alocar(paxId: string, quartoId: string) {
    const quarto = r.quartoById.get(quartoId);
    if (!quarto) return;
    if (quartoCancelado(quarto)) { avisar("Este quarto está cancelado. Reative-o antes de alocar.", "erro"); return; }
    let membros = r.membrosConexaoByPax.get(paxId) ?? [paxId];
    const trecho = r.trechoDoQuarto.get(quartoId);
    if (trecho?.extensao_id) {
      // hotel de extensão: só quem contratou (da conexão, vão juntos só os que contrataram)
      const relevantes = new Set(r.paxRelevantes(trecho).map((p) => p.id));
      if (!relevantes.has(paxId)) { avisar(`${r.paxById.get(paxId)?.nome_completo ?? "Este passageiro"} não contratou a extensão deste hotel.`, "erro"); return; }
      membros = membros.filter((id) => relevantes.has(id));
    }
    const cap = capacidade(quarto.tipo);
    const fixos = (r.ocupantesPorQuarto.get(quartoId) ?? []).filter((id) => !membros.includes(id)).length;
    if (fixos + membros.length > cap) {
      avisar(membros.length > 1
        ? `A conexão não cabe junta: são ${membros.length} pessoas que viajam juntas e o quarto (${quarto.tipo}) comporta ${cap}. Use um quarto maior ou desfaça a conexão.`
        : `Quarto cheio: ${quarto.tipo} comporta no máximo ${cap} ${cap === 1 ? "pessoa" : "pessoas"}.`, "erro");
      return;
    }
    const idsTrecho = new Set(trecho ? trecho.quartos.map((q) => q.id) : [quartoId]);
    const anterior = localAloc;
    setLocalAloc((prev) => [
      ...prev.filter((a) => !(membros.includes(a.passageiro_id) && idsTrecho.has(a.quarto_id))),
      ...membros.map((pid) => ({ id: `tmp-${pid}-${quartoId}`, passageiro_id: pid, quarto_id: quartoId, created_at: "9999" })),
    ]);
    try { await db.alocar(membros, quartoId); depois(); }
    catch (e) { setLocalAloc(anterior); avisar(`Erro ao alocar: ${erroDe(e)}`, "erro"); }
  }

  async function tirarDoQuarto(paxId: string, trecho: Trecho) {
    const membros = r.membrosConexaoByPax.get(paxId) ?? [paxId]; // juntos saem juntos
    const idsTrecho = trecho.quartos.map((q) => q.id);
    const set = new Set(idsTrecho);
    if (!localAloc.some((a) => membros.includes(a.passageiro_id) && set.has(a.quarto_id))) return;
    const anterior = localAloc;
    setLocalAloc((prev) => prev.filter((a) => !(membros.includes(a.passageiro_id) && set.has(a.quarto_id))));
    try { await db.desalocar(membros, idsTrecho); depois(); }
    catch (e) { setLocalAloc(anterior); avisar(`Erro ao remover do quarto: ${erroDe(e)}`, "erro"); }
  }

  async function juntarConexao(membros: PassageiroRow[], quartoId: string) {
    try { await db.alocar(membros.map((m) => m.id), quartoId); avisar("Conexão alocada no mesmo quarto"); depois(); }
    catch (e) { avisar(`Não foi possível juntar: ${erroDe(e)}`, "erro"); }
  }

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over) return;
    const paxId = String(active.id).split("::")[1];
    const overId = String(over.id);
    if (overId.startsWith("sem::")) {
      const t = r.trechos.find((x) => x.key === overId.slice(5));
      if (t) void tirarDoQuarto(paxId, t);
    } else {
      // já está nesse quarto? nada a fazer
      if ((r.ocupantesPorQuarto.get(overId) ?? []).includes(paxId)) return;
      void alocar(paxId, overId);
    }
  }

  const pares = useMemo(() => {
    const m = new Map<string, InfoPar>();
    for (const ped of calcularPedidos(r.paxAtivos).pedidos) {
      const fontes = ped.fontes.map((f) => ROTULO_FONTE[f.tipo]);
      for (const x of ped.membros) {
        const atual = m.get(x.id) ?? { outros: [], fontes: [] };
        for (const o of ped.membros) if (o.id !== x.id && !atual.outros.some((a) => a.id === o.id)) atual.outros.push(o);
        atual.fontes = [...new Set([...atual.fontes, ...fontes])];
        m.set(x.id, atual);
      }
    }
    return m;
  }, [r.paxAtivos]);
  const extensoesDe = useMemo(() => {
    const nome = new Map(dados.extensoes.map((e) => [e.id, e.nome]));
    const m = new Map<string, string[]>();
    for (const c of dados.contratacoes) m.set(c.passageiro_id, [...(m.get(c.passageiro_id) ?? []), nome.get(c.extensao_id) ?? "extensão"]);
    return m;
  }, [dados.extensoes, dados.contratacoes]);
  const ctx = useMemo(() => ({
    pares,
    alocar: (a: string, q: string) => void alocar(a, q),
    tirar: (a: string, t: Trecho) => void tirarDoQuarto(a, t),
    abrirPerfil: (a: string) => setPerfilDe(a),
    extensoesDe,
  }), [pares, localAloc, r, extensoesDe]); // eslint-disable-line react-hooks/exhaustive-deps

  const alternar = (k: string) => setRecolhidos((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <CtxQuadro.Provider value={ctx}>
    <DndContext sensors={sensors} modifiers={[corrigirZoomDnd]} onDragEnd={onDragEnd}>
      <div className="space-y-4">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between flex-wrap gap-2">
          <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
            {r.trechos.length} hotel(éis) · {dados.quartos.length} quartos · {r.paxAtivos.length} passageiros{somenteLeitura ? "" : " · clique numa vaga livre pra escolher quem entra (ou arraste)"}
          </p>
          <div className="flex flex-wrap gap-2">
            {r.trechos.length > 0 && (
              <Botao disabled={exportando} onClick={async () => {
                setExportando(true);
                try { await exportarRoomingExcel(r); avisar("Rooming baixado (.xlsx)"); }
                catch (e) { avisar(`Não foi possível gerar o Excel: ${erroDe(e)}`, "erro"); }
                finally { setExportando(false); }
              }}>{exportando ? "Gerando…" : "Baixar Excel"}</Botao>
            )}
            {!somenteLeitura && <>
              <Botao onClick={() => setCriar({ modo: "novo", prefill: null })}><Ic d={I.mais} /> Quarto avulso</Botao>
              <Botao variante="primario" onClick={() => setCriar({ modo: "auto", prefill: null })}><Ic d={I.mais} /> Criar quartos</Botao>
            </>}
          </div>
        </div>

        {/* Quem divide com quem */}
        <PedidosResumo expId={expId} passageiros={r.paxAtivos} r={r} recarregar={recarregar} />

        {/* Hotéis */}
        {r.trechos.length === 0 ? (
          <div className="rounded-2xl" style={{ border: "1px dashed var(--line)", background: "var(--card)" }}>
            <Vazio titulo="Ainda não há quartos" texto="Clique em Criar quartos: informe o hotel, as datas, o tipo e quantos quartos. Depois é só arrastar cada passageiro pro quarto dele."
              acao={!somenteLeitura ? <Botao variante="primario" onClick={() => setCriar({ modo: "auto", prefill: null })}>Criar quartos</Botao> : undefined} />
          </div>
        ) : (
          r.itens.map((item) =>
            item.tipo === "cabecalho" ? (
              <div key={item.key} className="flex items-center gap-2 pt-2">
                <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[12px] font-bold" style={{ background: COR_GRUPO[item.grupo].fundo, color: COR_GRUPO[item.grupo].texto }}>
                  {item.grupo === "G1" ? "Grupo 1" : item.grupo === "G2" ? "Grupo 2" : "Ambos os grupos"}
                </span>
                <span className="h-px flex-1" style={{ background: "var(--line)" }} />
              </div>
            ) : (
              <BlocoHotel key={item.t.key} t={item.t} r={r} expId={expId} recolhido={recolhidos.has(item.t.key)} onAlternar={() => alternar(item.t.key)}
                onAdicionar={() => setCriar({ modo: "auto", prefill: { hotel_cidade: item.t.hotel_cidade ?? "", check_in: item.t.check_in ?? "", check_out: item.t.check_out ?? "", extensao_id: item.t.extensao_id } })}
                onDuplicar={(o) => setDuplicar(o)} onEditarQuarto={setEditandoId} onJuntar={juntarConexao} depois={depois} />
            ),
          )
        )}

        <GavetaCriarQuartos modo={criar?.modo ?? null} prefill={criar?.prefill ?? null} expId={expId} extensoes={dados.extensoes} onFechar={() => setCriar(null)} onSalvo={depois} />
        <GavetaEditarQuarto quarto={quartoEditando} ocupantes={quartoEditando ? (r.ocupantesPorQuarto.get(quartoEditando.id) ?? []).length : 0}
          extensoes={dados.extensoes} onFechar={() => setEditandoId(null)} onSalvo={depois} />
        <GavetaDuplicar expId={expId} origem={duplicar} onFechar={() => setDuplicar(null)} onSalvo={depois} />
      </div>
    </DndContext>
    {perfilDe && <PerfilViajante paxId={perfilDe} onFechar={() => setPerfilDe(null)} onMudou={depois} />}
    </CtxQuadro.Provider>
  );
}

type R = ReturnType<typeof calcularRooming>;

function BlocoHotel({ t, r, expId, recolhido, onAlternar, onAdicionar, onDuplicar, onEditarQuarto, onJuntar, depois }: {
  t: Trecho; r: R; expId: string; recolhido: boolean; onAlternar: () => void; onAdicionar: () => void;
  onDuplicar: (o: OrigemDuplicar) => void; onEditarQuarto: (id: string) => void; onJuntar: (m: PassageiroRow[], q: string) => void; depois: () => void;
}) {
  const { somenteLeitura, avisar } = useExp();
  const [modo, setModo] = useState<"nome" | "datas" | null>(null);
  const [nome, setNome] = useState("");
  const [ci, setCi] = useState("");
  const [co, setCo] = useState("");
  const [salvando, setSalvando] = useState(false);
  const ids = t.quartos.map((q) => q.id);
  const sem = r.semQuarto(t);
  const relevantes = r.paxRelevantes(t).length;
  const grupo = r.grupoDoTrecho(t);
  const quartos = r.quartosOrdenados(t);
  const temBuraco = t.quartos.some((q) => !/^\d+$/.test(String(q.numero))) ||
    [...t.quartos].map((q) => Number(q.numero)).sort((a, b) => a - b).some((n, i) => n !== i + 1);

  async function salvarNome() {
    if (!nome.trim()) { avisar("Informe o nome do hotel.", "erro"); return; }
    setSalvando(true);
    try { await db.renomearHotel(expId, ids, nome); setModo(null); avisar("Hotel renomeado"); depois(); }
    catch (e) { avisar(`Erro ao renomear: ${erroDe(e)}`, "erro"); } finally { setSalvando(false); }
  }
  async function salvarDatas() {
    if (ci && co && co < ci) { avisar("O check-out não pode ser antes do check-in.", "erro"); return; }
    setSalvando(true);
    try { await db.redatarHotel(expId, ids, ci, co); setModo(null); avisar("Datas do hotel atualizadas"); depois(); }
    catch (e) { avisar(`Erro ao atualizar datas: ${erroDe(e)}`, "erro"); } finally { setSalvando(false); }
  }
  async function renumerar() {
    try { const n = await db.renumerarHotel(expId, ids); avisar(n ? `Quartos renumerados (${n} mudaram)` : "A numeração já estava em ordem"); depois(); }
    catch (e) { avisar(`Erro ao renumerar: ${erroDe(e)}`, "erro"); }
  }
  const teclas = (salvar: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); salvar(); }
    if (e.key === "Escape") setModo(null);
  };

  return (
    <section className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
      <header className="flex items-center justify-between gap-2 px-3 py-2 flex-wrap" style={{ background: "var(--card2)", borderBottom: recolhido ? undefined : "1px solid var(--line)" }}>
        {modo === "nome" ? (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span style={{ color: "var(--ink3)" }}><Ic d={I.predio} t={16} /></span>
            <input autoFocus className="rel-input" style={{ padding: "4px 8px", maxWidth: 360 }} value={nome} disabled={salvando}
              placeholder="Nome do hotel" onChange={(e) => setNome(e.target.value)} onKeyDown={teclas(salvarNome)} />
            <Botao variante="primario" className="!px-2.5 !py-1 !text-[12px]" disabled={salvando} onClick={salvarNome}>{salvando ? "Salvando…" : "Salvar"}</Botao>
            <Botao className="!px-2.5 !py-1 !text-[12px]" disabled={salvando} onClick={() => setModo(null)}>Cancelar</Botao>
          </div>
        ) : modo === "datas" ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span style={{ color: "var(--ink3)" }}><Ic d={I.cal} t={16} /></span>
            <label className="flex items-center gap-1 text-[11.5px]" style={{ color: "var(--ink3)" }}>
              Check-in <input type="date" autoFocus className="rel-input" style={{ padding: "4px 8px" }} value={ci} disabled={salvando} onChange={(e) => setCi(e.target.value)} onKeyDown={teclas(salvarDatas)} />
            </label>
            <label className="flex items-center gap-1 text-[11.5px]" style={{ color: "var(--ink3)" }}>
              Check-out <input type="date" className="rel-input" style={{ padding: "4px 8px" }} value={co} min={ci || undefined} disabled={salvando} onChange={(e) => setCo(e.target.value)} onKeyDown={teclas(salvarDatas)} />
            </label>
            <Botao variante="primario" className="!px-2.5 !py-1 !text-[12px]" disabled={salvando} onClick={salvarDatas}>{salvando ? "Salvando…" : "Salvar"}</Botao>
            <Botao className="!px-2.5 !py-1 !text-[12px]" disabled={salvando} onClick={() => setModo(null)}>Cancelar</Botao>
          </div>
        ) : (
          <div className="flex min-w-0 items-center gap-1">
            <button type="button" onClick={onAlternar} aria-expanded={!recolhido} title={recolhido ? "Expandir hotel" : "Recolher hotel"}
              className="flex items-center gap-2 min-w-0 text-left rounded-md px-1 py-0.5 -mx-1 hover:bg-[var(--card)]">
              <span style={{ color: "var(--ink3)" }}><Ic d={recolhido ? I.direita : I.abaixo} t={16} /></span>
              <span style={{ color: "var(--ink3)" }}><Ic d={I.predio} /></span>
              <span className="font-bold text-[13px] truncate" style={{ color: "var(--ink)" }}>{t.hotel_cidade ?? "Hotel"}</span>
              <span className="text-[11.5px] whitespace-nowrap" style={{ color: "var(--ink3)" }}>
                {t.check_in ? formatDate(t.check_in) : "?"} → {t.check_out ? formatDate(t.check_out) : "?"}
              </span>
              {recolhido && <span className="text-[11.5px]" style={{ color: "var(--ink3)" }}>· {t.quartos.length} quarto(s)</span>}
              {grupo && <SeloGrupo g={grupo} titulo={grupo === "misto" ? "Hotel com pax dos dois grupos" : `Hotel do ${grupo === "G1" ? "Grupo 1" : "Grupo 2"}`} />}
              {t.extensao_id && (
                <span title="Hotel de extensão — só quem contratou entra na alocação" className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold flex-shrink-0" style={{ background: "#EDE9FE", color: "#5B21B6" }}>
                  <Ic d={I.rota} t={10} />{r.nomeExtensao.get(t.extensao_id) ?? "Extensão"}
                </span>
              )}
            </button>
            {!somenteLeitura && (
              <>
                <BotaoIcone titulo="Renomear hotel" onClick={() => { setNome(t.hotel_cidade ?? ""); setModo("nome"); }}><Ic d={I.lapis} /></BotaoIcone>
                <BotaoIcone titulo="Editar datas (check-in / check-out)" onClick={() => { setCi((t.check_in ?? "").slice(0, 10)); setCo((t.check_out ?? "").slice(0, 10)); setModo("datas"); }}><Ic d={I.cal} /></BotaoIcone>
              </>
            )}
          </div>
        )}
        <div className="flex items-center gap-1.5 flex-wrap">
          <Selo tom={sem.length === 0 ? "ok" : "aviso"}>{relevantes - sem.length}/{relevantes} alocados</Selo>
          {!somenteLeitura && (
            <>
              <BotaoPequeno onClick={onAdicionar} titulo="Adicionar quartos a este hotel (mesmas datas)"><Ic d={I.mais} t={12} /> Adicionar quarto</BotaoPequeno>
              <BotaoPequeno onClick={() => onDuplicar({ quartoIds: ids, hotelOrigem: t.hotel_cidade })} titulo="Duplicar todos os quartos deste hotel (com os mesmos pax) para outro hotel">
                <Ic d={I.copiar} t={12} /> Duplicar hotel
              </BotaoPequeno>
              {temBuraco && (
                <BotaoPequeno onClick={() => void renumerar()} titulo="Deixa os números 1, 2, 3… sem buracos, mantendo a ordem atual dos quartos">
                  <Ic d={I.ordem} t={12} /> Renumerar
                </BotaoPequeno>
              )}
            </>
          )}
          <BotaoExcluir icone={false} rotulo="Excluir hotel" titulo={`Excluir a reserva de "${t.hotel_cidade ?? "Hotel"}"?`}
            descricao={`Serão excluídos os ${t.quartos.length} quarto(s) deste hotel e todas as alocações de passageiros neles. Esta ação não pode ser desfeita.`}
            sucesso="Reserva do hotel excluída" onConfirmar={async () => { await db.excluirQuartos(expId, ids); depois(); }} />
        </div>
      </header>

      {!recolhido && (
        <>
          {r.conexoes.length > 0 && (
            <div className="px-3 py-2 space-y-1" style={{ borderBottom: "1px solid var(--line)" }}>
              {r.conexoes.map((c) => {
                const membros = t.extensao_id ? c.membros.filter((m) => r.paxRelevantes(t).some((p) => p.id === m.id)) : c.membros;
                if (membros.length < 2) return null;
                const st = r.conexaoNoTrecho(membros, t);
                const ancora = st.quartoAncora ? r.quartoById.get(st.quartoAncora)?.numero : null;
                return (
                  <div key={c.id} className="flex items-center gap-2 text-[11.5px] flex-wrap">
                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: c.cor }} />
                    <span className="truncate" style={{ color: "var(--ink2)" }}>{membros.map((m) => primeiroNome(m.nome_completo)).join(" + ")}</span>
                    {st.juntos ? <Selo tom="ok">juntos{ancora ? ` · Quarto ${ancora}` : ""}</Selo>
                      : st.porQuarto.size === 0 ? <span style={{ color: "var(--ink3)" }}>a alocar</span>
                        : (
                          <>
                            {st.porQuarto.size > 1 ? <Selo tom="erro">separados</Selo> : <Selo tom="aviso">incompleto</Selo>}
                            {st.quartoAncora && !somenteLeitura && (
                              <button type="button" onClick={() => onJuntar(membros, st.quartoAncora!)} className="font-semibold hover:underline" style={{ color: "var(--rel-ink)" }}>
                                Juntar no Quarto {ancora}
                              </button>
                            )}
                          </>
                        )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="p-3 space-y-3">
            {/* Quem falta: faixa de nomes em cima (some quando todo mundo tem quarto). */}
            <ZonaSoltar id={`sem::${t.key}`} estilo={{ border: sem.length ? "1.5px dashed #F59E0B" : "1px solid var(--line)", background: "var(--card2)" }}>
              {sem.length === 0 ? (
                <p className="text-[11.5px]" style={{ color: "var(--ink3)" }}>Todos têm quarto neste hotel 👌</p>
              ) : (
                <>
                  <div className="flex items-center gap-2 mb-2 flex-wrap">
                    <h3 className="text-[11px] font-bold uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Falta quarto</h3>
                    <Selo tom="aviso">{sem.length}</Selo>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {sem.map((p) => <CartaoPax key={p.id} p={p} trechoKey={t.key} conexao={r.conexaoByPax.get(p.id)} grupo={r.grupoDoPax(p)} compacto />)}
                  </div>
                </>
              )}
            </ZonaSoltar>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
              {quartos.map((q) => (
                <CartaoQuarto key={q.id} q={q} t={t} r={r} expId={expId} onEditar={() => onEditarQuarto(q.id)}
                  onDuplicar={() => onDuplicar({ quartoIds: [q.id], hotelOrigem: q.hotel_cidade })} depois={depois} />
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function CartaoQuarto({ q, t, r, expId, onEditar, onDuplicar, depois }: {
  q: QuartoRow; t: Trecho; r: R; expId: string; onEditar: () => void; onDuplicar: () => void; depois: () => void;
}) {
  const { somenteLeitura } = useExp();
  const { pares, alocar, tirar } = useContext(CtxQuadro);
  const [escolhendo, setEscolhendo] = useState(false);
  const ocup = r.ocupantesPorQuarto.get(q.id) ?? [];
  const cap = capacidade(q.tipo);
  const cancelado = quartoCancelado(q);
  const g = r.grupoDoQuarto(q);
  const tomOcup = ocup.length >= cap ? "ok" : ocup.length > 0 ? "aviso" : "neutro";
  // Quem pode entrar: quem está sem quarto neste hotel; quem pediu pra dividir com
  // alguém daqui aparece primeiro.
  const semQuarto = escolhendo ? r.semQuarto(t) : [];
  const sugeridos = new Set(ocup.flatMap((id) => (pares.get(id)?.outros ?? []).map((o) => o.id)));
  const opcoes = [...semQuarto].sort((a, b) => Number(sugeridos.has(b.id)) - Number(sugeridos.has(a.id)));
  const podeEscolher = !somenteLeitura && !cancelado && r.semQuarto(t).length > 0;
  return (
    <ZonaSoltar id={q.id} desligada={cancelado} estilo={{ border: "1px solid var(--line)", background: "var(--card)", opacity: cancelado ? 0.6 : 1 }}>
      <div className="flex items-center justify-between mb-2 gap-2">
        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
          <span className="font-bold text-[13px] truncate" style={{ color: "var(--ink)" }}>Quarto {q.numero}</span>
          <Selo tom="lista">{q.tipo}</Selo>
          {g && <SeloGrupo g={g as Grupo} titulo={g === "G1" ? "Quarto do Grupo 1" : "Quarto do Grupo 2"} />}
          {cancelado && <Selo tom="erro">cancelado</Selo>}
        </div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          <Selo tom={tomOcup}>{ocup.length}/{cap}</Selo>
          {!somenteLeitura && <BotaoIcone titulo="Editar quarto" onClick={onEditar}><Ic d={I.lapis} /></BotaoIcone>}
          {!somenteLeitura && <BotaoIcone titulo="Duplicar este quarto (com os mesmos pax) para outro hotel" onClick={onDuplicar}><Ic d={I.copiar} /></BotaoIcone>}
          <BotaoExcluir titulo={`Excluir quarto ${q.numero}?`} rotulo="Excluir quarto"
            descricao={ocup.length > 0 ? `Há ${ocup.length} passageiro(s) alocado(s). Eles serão desvinculados deste quarto.` : "Esta ação não pode ser desfeita."}
            sucesso="Quarto excluído" onConfirmar={async () => { await db.excluirQuartos(expId, [q.id]); depois(); }} />
        </div>
      </div>
      {q.observacoes && <p className="text-[11px] mb-1.5 italic" style={{ color: "var(--ink3)" }}>{q.observacoes}</p>}
      {/* VAGAS (08/12): uma linha por vaga da capacidade; a livre fica tracejada e
          quem passou da capacidade aparece com o aviso em vermelho. */}
      <div className="space-y-1.5 min-h-[40px]">
        {cancelado && ocup.length === 0 ? (
          <p className="text-[11.5px] italic py-2" style={{ color: "var(--ink3)" }}>Quarto cancelado — não recebe passageiros</p>
        ) : (
          <>
            {ocup.map((id, i) => {
              const p = r.paxById.get(id);
              if (!p) return null;
              return (
                <div key={id}>
                  <CartaoPax p={p} trechoKey={t.key} conexao={r.conexaoByPax.get(p.id)} grupo={r.grupoDoPax(p)} onTirar={() => tirar(p.id, t)} />
                  {i >= cap && <p className="text-[10.5px] font-semibold mt-0.5" style={{ color: "var(--red, #B91C1C)" }}>Acima da capacidade do {q.tipo} ({cap})</p>}
                </div>
              );
            })}
            {!cancelado && Array.from({ length: Math.max(0, cap - ocup.length) }, (_, i) => (
              <button key={`vaga-${i}`} type="button" disabled={!podeEscolher} onClick={() => setEscolhendo(true)}
                className={`w-full flex items-center gap-2 rounded-lg px-2 py-1.5 text-[11.5px] text-left ${podeEscolher ? "hover:bg-[var(--card2)] cursor-pointer" : "cursor-default"}`}
                style={{ border: "1.5px dashed var(--line)", color: "var(--ink3)" }}>
                <Ic d={I.cama} t={14} />
                <span>{podeEscolher ? "Vaga livre — clique pra escolher" : "Vaga livre"}</span>
              </button>
            ))}
            {escolhendo && (
              <div className="relative">
                <button type="button" aria-label="Fechar" className="fixed inset-0 z-40 cursor-default" onClick={() => setEscolhendo(false)} />
                <div className="absolute left-0 right-0 top-1 z-50 max-h-72 overflow-auto rounded-lg py-1 shadow-xl" style={{ background: "var(--card)", border: "1px solid var(--line)" }}>
                  <p className="px-2.5 pt-1 pb-1.5 text-[10.5px] font-bold uppercase tracking-wide" style={{ color: "var(--ink3)" }}>Quem entra no Quarto {q.numero}?</p>
                  {opcoes.length === 0 && <p className="px-2.5 py-2 text-[11.5px]" style={{ color: "var(--ink3)" }}>Todos já têm quarto neste hotel.</p>}
                  {opcoes.map((p) => (
                    <button key={p.id} type="button" onClick={() => { setEscolhendo(false); alocar(p.id, q.id); }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[12px] hover:bg-[var(--card2)]" style={{ color: "var(--ink)" }}>
                      <Avatar nome={p.nome_completo} tamanho={18} />
                      <span className="flex-1 truncate">{p.nome_completo}</span>
                      {sugeridos.has(p.id) && <Selo tom="ok">pediu pra dividir</Selo>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ZonaSoltar>
  );
}

function ZonaSoltar({ id, estilo, desligada, children }: { id: string; estilo: React.CSSProperties; desligada?: boolean; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled: desligada });
  return (
    <div ref={setNodeRef} className="rounded-lg p-2.5"
      style={{ ...estilo, ...(isOver ? { outline: "2px solid var(--rel)", outlineOffset: 1 } : null) }}>
      {children}
    </div>
  );
}

function CartaoPax({ p, trechoKey, conexao, grupo, compacto, onTirar }: {
  p: PassageiroRow; trechoKey: string; conexao?: { cor: string; companheiros: string }; grupo: Grupo | null; compacto?: boolean; onTirar?: () => void;
}) {
  const { somenteLeitura } = useExp();
  const { pares, abrirPerfil, extensoesDe } = useContext(CtxQuadro);
  const par = pares.get(p.id);
  const ext = extensoesDe.get(p.id);
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `${trechoKey}::${p.id}`, disabled: somenteLeitura });
  const style: React.CSSProperties = {
    border: "1px solid var(--line)", background: "var(--card)",
    ...(transform ? { transform: CSS.Translate.toString(transform), zIndex: 50, position: "relative" } : null),
    ...(isDragging ? { opacity: 0.6, boxShadow: "0 8px 20px rgba(0,0,0,.15)" } : null),
  };
  // O nome abre o perfil num clique, mas continua servindo pra arrastar: se houve
  // arraste, o clique que o navegador solta no fim é ignorado.
  const arrastou = useRef(false);
  useEffect(() => { if (isDragging) arrastou.current = true; }, [isDragging]);
  // Botões dentro do cartão não podem começar o arrastar.
  const semArrastar = { onPointerDown: (e: React.PointerEvent) => e.stopPropagation() };
  return (
    <div ref={setNodeRef} style={style} {...(somenteLeitura ? {} : listeners)} {...(somenteLeitura ? {} : attributes)}
      className={`${compacto ? "inline-flex max-w-full" : "flex"} items-center gap-2 rounded-lg px-2 py-1.5 select-none ${somenteLeitura ? "cursor-default" : "cursor-grab active:cursor-grabbing touch-none"}`}>
      {conexao && <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: conexao.cor }} title={`Viaja com: ${conexao.companheiros}`} />}
      <Avatar nome={p.nome_completo} tamanho={compacto ? 18 : 20} />
      <div className="flex-1 min-w-0">
        <button type="button" onPointerDown={() => { arrastou.current = false; }} onClick={(e) => { e.stopPropagation(); if (arrastou.current) { arrastou.current = false; return; } abrirPerfil(p.id); }} title={`Abrir o perfil de ${p.nome_completo}`}
          className="block max-w-full truncate text-left text-[12.5px] font-semibold hover:underline" style={{ color: "var(--ink)" }}>{p.nome_completo}</button>
        {par && (
          <button type="button" {...semArrastar} onClick={(e) => { e.stopPropagation(); abrirPerfil(p.id); }}
            title={`De onde veio: ${par.fontes.join(", ")}. Clique pra abrir o perfil.`}
            className="block max-w-full truncate text-left text-[10.5px] hover:underline" style={{ color: "var(--rel-ink)" }}>
            divide com {par.outros.map((o) => primeiroNome(o.nome_completo)).join(", ")} · {par.fontes.join(" + ")} ↗
          </button>
        )}
      </div>
      {ext && <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0" title={`Estende a viagem: ${ext.join(", ")}`}
        style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>↪ extensão</span>}
      {grupo && <SeloGrupo g={grupo} titulo={grupo === "G1" ? "Grupo 1" : "Grupo 2"} />}
      {onTirar && !somenteLeitura && (
        <button type="button" {...semArrastar} onClick={(e) => { e.stopPropagation(); onTirar(); }} title="Tirar do quarto" aria-label={`Tirar ${p.nome_completo} do quarto`}
          className="inline-flex items-center justify-center w-6 h-6 rounded-md flex-shrink-0 text-[15px] leading-none hover:bg-[var(--card2)]" style={{ color: "var(--ink3)" }}>×</button>
      )}
    </div>
  );
}
