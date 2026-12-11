// src/expedicoes/lista/central/CentralExpedicoes.tsx
// -----------------------------------------------------------------------------
// CENTRAL DE EXPEDIÇÕES (redesign 29/10, docs/ref-expedicoes/qs-redesign-expedicoes.md §2;
// mockup ref-expedicoes.dc.html). Substitui a lista em cards/tabela por ano
// (lista/ExpedicoesLista.tsx — que continua servindo os PACOTES).
//
//   cabeçalho (total + hoje, Exportar, Nova) → 5 indicadores por fase →
//   barra (visão, busca, Destino, Resp. operacional, Status, Período) →
//   Por fase | Linha do tempo | Tabela.
//
// 29/10 (Bruno): saiu o "Precisa de atenção" ("não tem tanta importância").
// Depois: "tem que ser algo de fácil acesso, entrar fácil e fazer as alterações
// rápido; uma expedição do lado da outra só com as informações principais" →
// a tela virou BUSCA + GRADE DE CARTÕES (VisaoCartoes), com TODAS as expedições
// (canceladas e concluídas no fim). Saíram os indicadores, o Por fase e a Linha
// do tempo; a Tabela fica como alternativa (ordenar, reordenar arrastando).
//
// A fase vem das DATAS (lib/fase.ts), não do status manual. Visão, busca,
// filtros e ordenação ficam na query do hash (#ops/expedicoes?visao=tabela&q=…),
// pra dar pra mandar o link. Nenhuma ação da lista antiga sumiu — ver
// docs/MAPA-EXPEDICOES.md › "Central: onde ficou cada ação da lista antiga".
//
// 03/12 (Bruno: "o pipeline do Operacional está fragmentado demais"): a Central é
// a PRIMEIRA tela do Operacional (#ops sem rota) e abre na visão FASES — colunas
// Vendendo | Preparação | Embarque ≤30d | Em viagem | Pós-viagem (VisaoFases,
// lib/quadroFases.ts), cartão igual ao do sistema antigo. A grade por ano
// (Cartões) e a Tabela continuam como as outras duas visões; busca e filtros
// valem nas três. "Pronto pro app" e "Saúde · médico" saíram do menu e viraram
// atalhos com contagem aqui no topo (só no Operacional). Tudo em lote: lista
// agregada (1 leitura), prontidão do app (1 RPC), saúde (1 leitura) — sem N+1.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Btn, SearchInput, Segmented } from "@/components/ui";
import { Botao, Modal } from "@/rel/ui";
import { gravarParamNoHash, lerParamDoHash } from "@/lib/hashQuery";
import { BotaoFixarVisao, lerVisaoFixada, useVisaoFixada } from "@/lib/visaoFixada";
import { useExp } from "../../contexto";
import { Carregando, useAoVivo } from "../../ui";
import { supabase, listarExpedicoes, traduzirErro } from "../../lib/banco";
import { agregarExpedicoes } from "../../lib/agregados";
import { esquecer } from "../../lib/cache";
import { STATUS_EXPEDICAO } from "../../lib/constants";
import { META_FASE, dataSP } from "../../lib/fase.ts";
import type { ExpedicaoComAgregados, StatusExpedicao } from "../../lib/database";
import { EditarExpedicao, NovaExpedicao, salvarCampoExpedicao } from "../FormExpedicao";
import { ORDEM_ANOS, ORDENACAO_PADRAO, ROTULO_ANO, csvDasLinhas, grupoAno, lerOrdenacao, montarLinha, porInicio, type Ordenacao } from "./linhas";
import { type AcoesDaLinha } from "./menu";
import VisaoCartoes from "./VisaoCartoes";
import VisaoTabela from "./VisaoTabela";
import VisaoFases from "./VisaoFases";
import VisaoDestinos, { lerTurma } from "./VisaoDestinos";
import { anoPadrao, anosDisponiveis } from "../../lib/quadroDestinos.ts";
import { useProntidaoAppLista } from "../../prontoApp/SeloApp";
import { useSaudePendente } from "../../useContagemSaude";
import "./central.css";

type Visao = "destinos" | "fases" | "cartoes" | "tabela";
const VISOES: { value: Visao; label: string }[] = [
  { value: "destinos", label: "Por expedição" }, { value: "fases", label: "Fases" }, { value: "cartoes", label: "Por ano" }, { value: "tabela", label: "Tabela" },
];
/** 04/12 (Bruno: "igual do Bitrix"): a visão Por destino é a padrão. */
const VISAO_PADRAO: Visao = "destinos";
const PERIODOS = [
  { id: "", rotulo: "Todas" }, { id: "30", rotulo: "Próx. 30d" }, { id: "60", rotulo: "Próx. 60d" },
  { id: "90", rotulo: "Próx. 90d" }, { id: "ano", rotulo: "Este ano" },
] as const;
const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const VALIDAS: Visao[] = ["destinos", "fases", "cartoes", "tabela"];
/** 04/12: endereço manda; sem ?visao=, vale a visão fixada (cada área a sua); senão Por destino. */
const chaveVisao = () => (window.location.hash.startsWith("#rel") ? "expedicoes-rel" : "expedicoes-ops");
const lerVisao = (): Visao => {
  const v = lerParamDoHash("visao");
  return VALIDAS.includes(v as Visao) ? (v as Visao) : lerVisaoFixada(chaveVisao(), VALIDAS) ?? VISAO_PADRAO;
};

const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** expedicao_id → nomes dos passageiros (minúsculos, sem acento), paginado (teto 1000 do PostgREST). */
async function nomesDosPassageiros(): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from("passageiros").select("id, expedicao_id, nome_completo")
      .order("id").range(de, de + 999);
    if (error) throw new Error(traduzirErro(error.message));
    for (const p of (data ?? []) as { expedicao_id: string; nome_completo: string | null }[]) {
      if (p.nome_completo) m.set(p.expedicao_id, `${m.get(p.expedicao_id) ?? ""} ${semAcento(p.nome_completo)}`);
    }
    if (!data || data.length < 1000) return m;
  }
}

/** 04/12: expedicao_id → nº de vendas novas do Bitrix ainda não conferidas (passageiros.nova_venda, 0317).
    Sem a coluna (ou sem acesso), volta vazio — a bolinha só não aparece. */
async function novasVendasPorExp(): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  try {
    for (let de = 0; ; de += 1000) {
      const { data, error } = await supabase.from("passageiros").select("id, expedicao_id")
        .eq("nova_venda", true).order("id").range(de, de + 999);
      if (error) return new Map();
      for (const p of (data ?? []) as { expedicao_id: string }[]) m.set(p.expedicao_id, (m.get(p.expedicao_id) ?? 0) + 1);
      if (!data || data.length < 1000) return m;
    }
  } catch { return new Map(); }
}

export default function CentralExpedicoes() {
  const { somenteLeitura, usuarios, ir, avisar, setorRelacionamento } = useExp();
  const [lista, setLista] = useState<ExpedicaoComAgregados[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [visao, setVisao] = useState<Visao>(lerVisao);
  const [visaoFixada, fixarVisao] = useVisaoFixada(chaveVisao(), VALIDAS);
  const [busca, setBusca] = useState(() => lerParamDoHash("q") ?? "");
  const [destino, setDestino] = useState(() => lerParamDoHash("destino") ?? "");
  const [respOp, setRespOp] = useState(() => lerParamDoHash("resp") ?? "");
  const [status, setStatus] = useState(() => lerParamDoHash("status") ?? "");
  const [periodo, setPeriodo] = useState(() => lerParamDoHash("periodo") ?? "");
  const [ano, setAno] = useState(() => lerParamDoHash("ano") ?? "");
  // Cadastro de clientes (29/10): nomes dos passageiros de cada expedição, pra
  // busca achar a expedição pelo nome do cliente.
  const [paxPorExp, setPaxPorExp] = useState<Map<string, string>>(() => new Map());
  const [ordenacao, setOrdenacao] = useState<Ordenacao>(() => lerOrdenacao(lerParamDoHash("ord")));
  const [novasPorExp, setNovasPorExp] = useState<Map<string, number>>(() => new Map());
  // Nova expedição: null = fechado; o objeto traz o que já vem preenchido (destino da coluna, ano do filtro).
  const [nova, setNovaInicial] = useState<{ destino?: string | null; ano?: number } | null>(null);
  const [editando, setEditando] = useState<ExpedicaoComAgregados | null>(null);
  const [excluindo, setExcluindo] = useState<ExpedicaoComAgregados | null>(null);
  const [indo, setIndo] = useState(false);

  const hoje = dataSP(new Date());
  // 01/12: selo "Pronta pro app" (0441 ou cálculo local) — só das futuras/em andamento.
  const { lista: listaApp } = useProntidaoAppLista();
  const prontoApp = useMemo(() => new Map((listaApp ?? []).map((p) => [p.expedicao_id, p] as const)), [listaApp]);
  // 03/12: atalhos do topo (só no Operacional) — Pronto pro app (não prontas) e Saúde · médico (laudos em até 45 dias).
  const atalhos = !setorRelacionamento;
  const saude = useSaudePendente(atalhos);
  const naoProntas = useMemo(() => (listaApp ?? []).filter((p) => p.fase !== "concluida" && p.nivel !== "pronta").length, [listaApp]);

  // Estado → URL (sem navegar; ver lib/hashQuery.ts)
  useEffect(() => { gravarParamNoHash("visao", visao === (visaoFixada ?? VISAO_PADRAO) ? null : visao); }, [visao, visaoFixada]);
  useEffect(() => { gravarParamNoHash("q", busca.trim() || null); }, [busca]);
  useEffect(() => { gravarParamNoHash("destino", destino || null); }, [destino]);
  useEffect(() => { gravarParamNoHash("resp", respOp || null); }, [respOp]);
  useEffect(() => { gravarParamNoHash("status", status || null); }, [status]);
  useEffect(() => { gravarParamNoHash("periodo", periodo || null); }, [periodo]);
  useEffect(() => { gravarParamNoHash("ano", ano || null); }, [ano]);
  useEffect(() => {
    const igual = ordenacao.col === ORDENACAO_PADRAO.col && ordenacao.dir === ORDENACAO_PADRAO.dir;
    gravarParamNoHash("ord", igual ? null : `${ordenacao.col}:${ordenacao.dir}`);
  }, [ordenacao]);

  // Mesma leitura da lista antiga (lib/cache.ts): aproveita a de outra tela ao abrir.
  const carregar = useCallback(async (fresco = true) => {
    if (fresco) esquecer("expedicoes");
    try {
      const [l, pax, novas] = await Promise.all([agregarExpedicoes(await listarExpedicoes("expedicao")), nomesDosPassageiros(), novasVendasPorExp()]);
      setLista(l); setPaxPorExp(pax); setNovasPorExp(novas); setErro(null);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao carregar"); }
  }, []);
  useEffect(() => { void carregar(false); }, [carregar]);
  // Operacional criou/editou expedição ou mexeu em passageiro (vagas, confirmados,
  // nome do cliente) → a Central recarrega sozinha, em qualquer tela aberta.
  useAoVivo([{ tabela: "expedicoes" }, { tabela: "passageiros" }], carregar, 300);

  // Atalho "n" = nova (igual à lista antiga) e "/" = busca.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (/INPUT|TEXTAREA|SELECT/.test(alvo.tagName) || alvo.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "n" && !somenteLeitura) abrirNovaRef.current();
      if (e.key === "/") { e.preventDefault(); document.getElementById("cx-busca")?.focus(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [somenteLeitura]);

  const linhas = useMemo(() => (lista ?? []).map((e) => montarLinha(e, hoje)), [lista, hoje]);
  const ordemDe = useMemo(() => new Map((lista ?? []).map((e, i) => [e.id, i])), [lista]);
  const destinos = useMemo(() => [...new Set(linhas.map((l) => l.e.destino).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [linhas]);
  const responsaveis = useMemo(() => usuarios.filter((u) => u.papel === "operacional" || u.papel === "admin"), [usuarios]);

  const filtradas = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const anoAtual = hoje.slice(0, 4);
    return linhas.filter((l) => {
      const e = l.e;
      if (q && !`${e.codigo} ${e.nome} ${e.destino}`.toLowerCase().includes(q) && !semAcento(paxPorExp.get(e.id) ?? "").includes(semAcento(q))) return false;
      // Ano: no Por destino quem filtra é o próprio quadro (pílulas); nas outras, "2028" = o ano exato e "futuras"/"anteriores" = o grupo.
      if (ano && visao !== "destinos" && (/^\d{4}$/.test(ano) ? (e.data_embarque ?? "").slice(0, 4) !== ano : grupoAno(l) !== ano)) return false;
      if (destino && e.destino !== destino) return false;
      if (respOp && e.responsavel_operacional_id !== respOp) return false;
      if (status && e.status !== status) return false;
      if (periodo === "ano") return (e.data_embarque ?? "").startsWith(anoAtual);
      if (periodo) { const d = l.inf.diasParaInicio; if (!e.data_embarque || d < 0 || d > Number(periodo)) return false; }
      return true;
    });
  }, [linhas, busca, destino, respOp, status, periodo, ano, hoje, paxPorExp, visao]);
  const filtrosAtivos = [busca.trim(), destino, respOp, status, periodo, visao === "destinos" ? "" : ano].filter(Boolean).length;
  const anosComExp = useMemo(() => new Set(linhas.map(grupoAno)), [linhas]);
  const opcoesAno = useMemo(() => {
    const ops = ORDEM_ANOS.filter((g) => anosComExp.has(g)).map((g) => ({ v: g as string, r: ROTULO_ANO[g] }));
    return ano && !ops.some((o) => o.v === ano) ? [...ops, { v: ano, r: ano }] : ops;
  }, [anosComExp, ano]);

  // Por destino (04/12): ano do quadro = o do endereço (?ano=2027) ou, sem ele, o da próxima expedição a embarcar.
  const anoQuadroPadrao = useMemo(() => anoPadrao(linhas, lerTurma, hoje), [linhas, hoje]);
  const anoQuadro = /^\d{4}$/.test(ano) ? Number(ano) : anoQuadroPadrao;
  const anosQuadro = useMemo(() => [...new Set([...anosDisponiveis(linhas, lerTurma), anoQuadro])].sort((a, b) => a - b), [linhas, anoQuadro]);
  const escolherAnoQuadro = (a: number) => setAno(a === anoQuadroPadrao ? "" : String(a));
  const abrirNova = (destinoInicial?: string | null, anoInicial?: number) =>
    setNovaInicial({ destino: destinoInicial ?? null, ano: anoInicial ?? (/^\d{4}$/.test(ano) ? Number(ano) : anoQuadroPadrao) });
  const abrirNovaRef = useRef(abrirNova);
  abrirNovaRef.current = abrirNova;

  const ativas = filtradas.filter((l) => !l.cancelada);

  const proximaId = useMemo(() => {
    const prox = ativas.filter((l) => l.e.data_embarque && l.inf.diasParaInicio >= 0).sort(porInicio)[0];
    return prox?.e.id ?? null;
  }, [ativas]);

  const abrir = (id: string, aba = "") => ir("expedicoes", aba ? `${id}/${aba}` : id);

  const acoes: AcoesDaLinha | null = somenteLeitura ? null : {
    onEditar: (l) => setEditando(l.e),
    onExcluir: (l) => setExcluindo(l.e),
    onStatus: (l, s: StatusExpedicao) => {
      void salvarCampoExpedicao(l.e.id, "status", s)
        .then(() => { avisar(`Status: ${s}`); void carregar(); })
        .catch((er) => avisar(er instanceof Error ? er.message : "Erro ao salvar", "erro"));
    },
  };

  const reordenar = async (idsVisiveis: string[]) => {
    // Os ids visíveis ocupam as MESMAS posições que tinham na ordem global, na nova sequência.
    const global = (lista ?? []).map((e) => e.id);
    const vis = new Set(idsVisiveis);
    let i = 0;
    const nova = global.map((id) => (vis.has(id) ? idsVisiveis[i++] : id));
    setLista((l) => l && [...l].sort((a, b) => nova.indexOf(a.id) - nova.indexOf(b.id)));
    const { error } = await supabase.rpc("exp_reordenar", { p_ids: nova });
    if (error) { avisar("Erro ao salvar nova ordem", "erro"); void carregar(); }
  };

  const exportar = () => {
    const rotulo = (f: keyof typeof META_FASE) => META_FASE[f].curto;
    const linhasCsv = [...filtradas].sort(porInicio);
    const blob = new Blob([csvDasLinhas(linhasCsv, rotulo)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `expedicoes-${hoje}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };


  const hojeTexto = `${DIAS_SEMANA[new Date(`${hoje}T12:00:00Z`).getUTCDay()]} ${hoje.slice(8, 10)}/${hoje.slice(5, 7)}/${hoje.slice(0, 4)}`;
  const nTotal = linhas.filter((l) => !l.cancelada).length;

  return (
    <div className={`cx-page${visao === "fases" || visao === "destinos" ? " cx-page--largo" : ""}`}>
      <header className="cx-head">
        <div>
          <h1>Expedições</h1>
          <p>{lista ? `${nTotal} ${nTotal === 1 ? "expedição" : "expedições"}` : "…"} · hoje, {hojeTexto}
            {filtrosAtivos > 0 && ` · ${filtrosAtivos} filtro${filtrosAtivos > 1 ? "s" : ""} ativo${filtrosAtivos > 1 ? "s" : ""}`}</p>
        </div>
        <div className="cx-acts">
          <Btn onClick={exportar} disabled={!lista?.length} title="Baixar CSV das expedições visíveis">Exportar</Btn>
          {!somenteLeitura && <Btn variant="primary" onClick={() => abrirNova()} title="Atalho: n">Nova expedição</Btn>}
        </div>
      </header>

      {atalhos && (
        <nav className="qf-atalhos" aria-label="Atalhos">
          <button type="button" className="qf-atalho" onClick={() => ir("pronto-app")} title="O que falta em cada viagem futura pro app do viajante abrir completo">
            Pronto pro app{listaApp && <span className={`qf-atalho__n${naoProntas ? " qf-atalho__n--aviso" : ""}`}>{naoProntas ? `${naoProntas} a completar` : "todas ok"}</span>}
          </button>
          <button type="button" className="qf-atalho" onClick={() => ir("saude")} title="Laudos médicos a fazer de quem embarca em até 45 dias">
            Saúde · médico{saude.total > 0 && <span className="qf-atalho__n qf-atalho__n--erro">{saude.total}</span>}
          </button>
          <button type="button" className="qf-atalho" onClick={() => ir("exp-inicio")} title="Números gerais, prontidão, prazos e momentos especiais">Resumo geral</button>
        </nav>
      )}

      {erro && <p style={{ color: "var(--danger)", fontSize: 13, margin: 0 }}>{erro}</p>}

      {!lista ? <Carregando /> : (
        <>
          <section className="cx-bar" aria-label="Controles">
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <Segmented label="Visualização" options={VISOES} value={visao} onChange={setVisao} />
              <BotaoFixarVisao atual={visao} fixada={visaoFixada} onFixar={fixarVisao} nome={VISOES.find((o) => o.value === visao)?.label} />
            </div>
            <div className="cx-bar__f">
              <SearchInput id="cx-busca" placeholder="Buscar por expedição, código, destino ou cliente  [/]" value={busca}
                onChange={(e) => setBusca(e.target.value)} aria-label="Buscar expedição" autoFocus />
              {visao !== "destinos" && <Seletor rotulo="Ano" valor={ano} onMudar={setAno} todos="Todos" opcoes={opcoesAno} />}
              <Seletor rotulo="Destino" valor={destino} onMudar={setDestino} opcoes={destinos.map((x) => ({ v: x, r: x }))} />
              <Seletor rotulo="Resp. operacional" valor={respOp} onMudar={setRespOp}
                opcoes={responsaveis.map((u) => ({ v: u.id, r: u.nome.split(" ")[0] }))} />
              <Seletor rotulo="Status" valor={status} onMudar={setStatus} opcoes={STATUS_EXPEDICAO.map((x) => ({ v: x, r: x }))} />
              <Seletor rotulo="Período" valor={periodo} onMudar={setPeriodo} todos="Todas"
                opcoes={PERIODOS.filter((p) => p.id).map((p) => ({ v: p.id, r: p.rotulo }))} />
              {filtrosAtivos > 0 && (
                <Btn variant="ghost" onClick={() => { setBusca(""); setDestino(""); setRespOp(""); setStatus(""); setPeriodo(""); setAno(""); }}>Limpar</Btn>
              )}
            </div>
          </section>

          {lista.length === 0 ? (
            <div className="cx-sec cx-vazio">
              Nenhuma expedição ainda. Crie a primeira viagem em grupo para organizar passageiros, prazos, rooming e prontidão.
              {!somenteLeitura && <div style={{ marginTop: 12 }}><Btn variant="primary" onClick={() => abrirNova()}>Criar primeira expedição</Btn></div>}
            </div>
          ) : visao === "destinos" ? (
            <VisaoDestinos linhas={filtradas} ano={anoQuadro} anos={anosQuadro} onAno={escolherAnoQuadro} proximaId={proximaId}
              abrir={abrir} acoes={acoes} novasPorExp={novasPorExp} onNovaTurma={somenteLeitura ? undefined : (d, a) => abrirNova(d, a)} />
          ) : visao === "fases" ? (
            <VisaoFases linhas={filtradas} hoje={hoje} proximaId={proximaId} abrir={abrir} prontoApp={prontoApp}
              saudePorExp={saude.porExpedicao} onEditar={somenteLeitura ? undefined : (l) => setEditando(l.e)} />
          ) : visao === "cartoes" ? (
            <VisaoCartoes linhas={filtradas} proximaId={proximaId} abrir={abrir} acoes={acoes} prontoApp={prontoApp} />
          ) : (
            <VisaoTabela linhas={filtradas} ordemDe={ordemDe} ordenacao={ordenacao} onOrdenar={setOrdenacao} abrir={abrir} acoes={acoes}
              proximaId={proximaId} onReordenar={reordenar} podeArrastar={filtrosAtivos === 0} prontoApp={prontoApp} />
          )}
        </>
      )}

      <NovaExpedicao aberta={!!nova} tipo="expedicao" destinoInicial={nova?.destino ?? undefined} anoInicial={nova?.ano}
        onFechar={() => setNovaInicial(null)} onCriada={(id) => { setNovaInicial(null); void carregar(); abrir(id); }} />
      <EditarExpedicao exp={editando} onFechar={() => setEditando(null)} onSalva={() => { setEditando(null); void carregar(); }} />
      <Modal aberto={!!excluindo} titulo={excluindo ? `Excluir "${excluindo.nome}"?` : ""} onFechar={() => setExcluindo(null)} largura={440}
        rodape={<>
          <Botao onClick={() => setExcluindo(null)}>Cancelar</Botao>
          <Botao variante="perigo" disabled={indo} onClick={async () => {
            if (!excluindo) return;
            setIndo(true);
            const { error } = await supabase.from("expedicoes").delete().eq("id", excluindo.id);
            setIndo(false);
            if (error) { avisar(traduzirErro(error.message), "erro"); return; }
            setExcluindo(null); avisar("Expedição excluída"); void carregar();
          }}>{indo ? "Excluindo…" : "Excluir"}</Botao>
        </>}>
        <div style={{ fontSize: 13.5, color: "var(--muted)" }}>Apaga também passageiros, custos, pagamentos e checklist desta expedição. Não dá pra desfazer.</div>
      </Modal>
    </div>
  );
}

function Seletor({ rotulo, valor, onMudar, opcoes, todos = "Todos" }: {
  rotulo: string; valor: string; onMudar: (v: string) => void; opcoes: { v: string; r: string }[]; todos?: string;
}) {
  return (
    <label className="cx-sel">
      <span>{rotulo}</span>
      <select value={valor} onChange={(e) => onMudar(e.target.value)}>
        <option value="">{todos}</option>
        {opcoes.map((o) => <option key={o.v} value={o.v}>{o.r}</option>)}
      </select>
    </label>
  );
}
