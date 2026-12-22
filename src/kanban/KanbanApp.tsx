// src/kanban/KanbanApp.tsx
// -----------------------------------------------------------------------------
// KANBAN IGUAL AO BITRIX (Bruno, 07/12/2026): "ter o modelo de kanban do Bitrix,
// as mesmas informações e um formato muito parecido, pra migração ser simples".
//
// Tela cheia, aberta pelo item "Kanban" do menu de cada área (ou #kanban/<funil>).
// Mesma estrutura do /crm/deal/kanban do Bitrix:
//   topo:     "Negócios", seletor de funil, busca, filtros, "+ Criar"
//   quadro:   colunas lado a lado (faixa colorida + contador + soma em R$),
//             20 cartões por coluna com "carregar mais", arrastar entre colunas
//   embaixo:  ao arrastar, zonas de Ganho/Perdido
//   ficha:    painel grande com campos + linha do tempo (Ficha.tsx)
//   admin:    "Configurar Kanban" (Configurar.tsx)
//
// O quadro LÊ do banco e ESCREVE pela API (o servidor grava no Bitrix também).
// Mover é otimista: o cartão muda na hora e volta se o Bitrix recusar.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Btn, EmptyState } from "@/components/ui";
import { paramsDoHash } from "@/lib/hashQuery";
import Ficha from "./Ficha";
import Configurar from "./Configurar";
import { CartaoKb, Coluna, NegocioRapido, Zonas, type EstadoColuna } from "./Quadro";
import { MenuColuna, NovaColuna, NovoFunil } from "./Estrutura";
import {
  KanbanSemTabelas, apagarEtapa, carregarColuna, somaDasColunas, criarEtapa, criarFunil, criarNegocio, editarEtapa, ehDemo, extrasDosLeads,
  listarCampos, listarEtapas, listarFunis, listarUsuarios, moverCartao, podeCriarFunil, podeEstruturar, type NovoNegocio,
} from "./api";
import {
  MESES_DO_ANO, SEM_DATA_VENDA, anosDoFiltro, camposDoFunil, corDaEtapa, ehFunilPorMesDeVenda, formatarDinheiro, funilInicial, funisDoQuadro,
  mesAtual, proximoNomeDeFunil, rotuloDoMes, separarEtapas, tituloDoCartao,
} from "./logica";
import { origemValida, setorDaOrigem, voltarDoKanban, type OrigemKanban } from "./entrada";
import type { ExtrasDoLead, FiltrosQuadro, KbCampo, KbCartao, KbEtapa, KbFunil, UsuarioQs } from "./tipos";
import { PainelDaVenda } from "./VendaNaFicha";
import PerguntaDaVenda, { type Pergunta, type Resposta } from "./PerguntaDaVenda";
import { moverVenda, salvarForecast, vendasDosCartoes } from "./vendaApi";
import { FUNIL_DO_PIPELINE, acharVenda, dealsDoCartao, decidirSoltar, selosDaVenda, type VendaDoCartaoKb } from "./vendaPipeline";
import type { Etapa } from "@/closer/lib";
import "./kanban.css";

export interface UsuarioKanban { id: string; name: string; role: string; setores?: string[] | null }

/** Lê o endereço: #kanban/<funil>?de=<área>&cartao=<id>. */
function lerRota() {
  const caminho = window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/");
  const p = paramsDoHash();
  return {
    funilId: caminho[0] === "kanban" && caminho[1] ? decodeURIComponent(caminho[1]) : null,
    origem: origemValida(p.get("de")),
    cartao: p.get("cartao"),
  };
}
/** Grava funil e ficha aberta no endereço sem navegar (dá pra mandar o link pra alguém). */
function gravarRota(funilId: string | null, origem: OrigemKanban | null, cartao: string | null) {
  const q = new URLSearchParams();
  if (origem) q.set("de", origem);
  if (cartao) q.set("cartao", cartao);
  const qs = q.toString();
  const h = `#kanban${funilId ? `/${encodeURIComponent(funilId)}` : ""}${qs ? `?${qs}` : ""}`;
  if (h !== window.location.hash) history.replaceState(history.state, "", window.location.pathname + window.location.search + h);
}

/** Grupo de funis que o Operacional pode criar pelo QS (0503). */
const GRUPO_EXPEDICOES = "expedicoes";
/** Valor especial do seletor de funil que abre o modal "Novo funil de expedições". */
const OPCAO_NOVO_FUNIL = "__novo_funil_expedicoes";

const FILTROS_INICIAIS: FiltrosQuadro = { busca: "", responsavelId: null, situacao: "abertos", criadoDias: null, mesVenda: null };

/** `embutido`: aberto dentro da casca das áreas (14/12) — o menu lateral já leva de volta, sem "Voltar". */
export default function KanbanApp({ usuario, embutido = false }: { usuario: UsuarioKanban; embutido?: boolean }) {
  const rota0 = useMemo(lerRota, []);
  const [origem] = useState<OrigemKanban | null>(rota0.origem);
  const ehAdmin = usuario.role === "admin";
  // Link do lead no QS: o closer abre na área dele, os outros no Comercial.
  const hashDoLead = useCallback((id: string) => `#${usuario.role === "closer" ? "closer" : "comercial"}/lead/${id}`, [usuario.role]);

  const [funis, setFunis] = useState<KbFunil[] | null>(null);
  const [erroGeral, setErroGeral] = useState<"sem-tabelas" | string | null>(null);
  const [funilId, setFunilId] = useState<string | null>(null);
  const [vista, setVista] = useState<"quadro" | "config">("quadro");
  const [etapas, setEtapas] = useState<KbEtapa[]>([]);
  const [campos, setCampos] = useState<KbCampo[]>([]);
  const [usuarios, setUsuarios] = useState<UsuarioQs[]>([]);
  const [filtros, setFiltros] = useState<FiltrosQuadro>(FILTROS_INICIAIS);
  const [buscaDigitada, setBuscaDigitada] = useState("");
  const [colunas, setColunas] = useState<Record<string, EstadoColuna>>({});
  /** Soma exata por coluna (só no funil de vendas, com o filtro de mês). */
  const [somas, setSomas] = useState<Record<string, number> | null>(null);
  const [extras, setExtras] = useState<Map<string, ExtrasDoLead>>(new Map());
  const [salvando, setSalvando] = useState<Set<string>>(new Set());
  const [arrastando, setArrastando] = useState<KbCartao | null>(null);
  const [alvo, setAlvo] = useState<string | null>(null);
  const [ficha, setFicha] = useState<{ id: string; focar?: boolean } | null>(rota0.cartao ? { id: rota0.cartao } : null);
  const [novoNa, setNovoNa] = useState<string | "topo" | null>(null);
  const [aviso, setAviso] = useState<{ tom: "erro" | "ok"; texto: string } | null>(null);
  const [versao, setVersao] = useState(0); // sobe pra recarregar o quadro
  const [agora, setAgora] = useState(() => new Date());
  // Estrutura (0503): pode mexer nas colunas deste funil? (1 pergunta por funil, guardada)
  const [podeEstr, setPodeEstr] = useState<Record<string, boolean>>({});
  const [podeCriarExp, setPodeCriarExp] = useState(false);
  const [novoFunilAberto, setNovoFunilAberto] = useState(false);
  const geracao = useRef(0); // ignora resposta atrasada de um filtro/funil antigo
  const pedidosExtras = useRef(new Set<string>());
  // ── Comercial 1 (18/12): a venda do Pipeline de cada cartão ────────────────
  const [vendas, setVendas] = useState<Map<string, VendaDoCartaoKb>>(new Map());
  const [versaoVendas, setVersaoVendas] = useState(0);
  const pedidosVendas = useRef(new Set<string>());
  const [painel, setPainel] = useState<{ negocioId: string; titulo: string; detalhes?: boolean } | null>(null);
  const [pergunta, setPergunta] = useState<{ p: Pergunta; cartao: KbCartao; venda: VendaDoCartaoKb; para: string } | null>(null);

  // relógio do "19 minutos atrás" / tempo no rodapé: anda a cada minuto
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 60_000); return () => clearInterval(t); }, []);
  // aviso some sozinho
  useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(null), 7000); return () => clearTimeout(t); }, [aviso]);
  // busca com folga de 350 ms (não consulta a cada tecla)
  useEffect(() => {
    const t = setTimeout(() => setFiltros((f) => (f.busca === buscaDigitada ? f : { ...f, busca: buscaDigitada })), 350);
    return () => clearTimeout(t);
  }, [buscaDigitada]);

  // texto (não a lista) pra dependência não mudar a cada render do pai.
  // Papel marketing conta só como marketing (mesma regra do kb_meus_setores, 0503).
  const setorDoUsuario = usuario.role === "marketing" ? "marketing" : usuario.setores?.[0] ?? null;
  // ── Funis (e o funil inicial: o da rota, senão o 1º do setor de quem abriu) ─
  const carregarFunis = useCallback(async () => {
    setErroGeral(null);
    try {
      const f = await listarFunis();
      setFunis(f);
      // O quadro nunca abre funil descontinuado (o admin vê esses só no Configurar).
      const q = funisDoQuadro(f);
      setFunilId((atual) => {
        if (atual && q.some((x) => x.id === atual)) return atual;
        const daRota = lerRota().funilId;
        if (daRota && q.some((x) => x.id === daRota)) return daRota;
        // 1º funil do setor de quem abriu (os SÓ do setor antes dos compartilhados)
        // (se a área de onde veio não tem funil pra pessoa — ex.: Marketing abrindo
        //  pelo menu do Comercial — usa o setor efetivo dela)
        const daOrigem = setorDaOrigem(origem);
        const setor = daOrigem && q.some((x) => x.setores?.includes(daOrigem)) ? daOrigem : setorDoUsuario ?? daOrigem;
        return funilInicial(q, setor)?.id ?? null;
      });
    } catch (e) {
      setFunis([]);
      setErroGeral(e instanceof KanbanSemTabelas ? "sem-tabelas" : e instanceof Error ? e.message : "Não consegui abrir o Kanban.");
    }
  }, [origem, setorDoUsuario]);
  useEffect(() => { void carregarFunis(); void listarUsuarios().then(setUsuarios); }, [carregarFunis]);
  useEffect(() => { void podeCriarFunil(GRUPO_EXPEDICOES).then(setPodeCriarExp); }, []);
  useEffect(() => {
    if (!funilId || funilId in podeEstr) return;
    void podeEstruturar(funilId).then((v) => setPodeEstr((m) => ({ ...m, [funilId]: v })));
  }, [funilId, podeEstr]);

  // Outro #kanban/<funil> colado no endereço com a tela aberta: troca de funil.
  useEffect(() => {
    const on = () => { const r = lerRota(); if (r.funilId) setFunilId(r.funilId); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => { gravarRota(funilId, origem, ficha?.id ?? null); }, [funilId, origem, ficha]);

  // Funil de vendas abre sempre no mês atual (pela data da venda realizada); os outros, sem filtro de mês.
  const porMes = ehFunilPorMesDeVenda(funilId);
  useEffect(() => {
    setFiltros((f) => {
      const mes = porMes ? mesAtual() : null;
      return f.mesVenda === mes ? f : { ...f, mesVenda: mes };
    });
  }, [funilId, porMes]);

  // ── Colunas e campos do funil ──────────────────────────────────────────────
  useEffect(() => {
    if (!funilId) return;
    let vivo = true;
    setEtapas([]); setColunas({});
    Promise.all([listarEtapas(funilId), listarCampos(funilId)])
      .then(([e, c]) => { if (vivo) { setEtapas(e); setCampos(camposDoFunil(c, funilId)); } })
      .catch((e) => { if (vivo) setErroGeral(e instanceof KanbanSemTabelas ? "sem-tabelas" : e instanceof Error ? e.message : "Erro ao ler o funil."); });
    return () => { vivo = false; };
  }, [funilId, versao]);

  const separadas = useMemo(() => separarEtapas(etapas), [etapas]);
  const visiveis = useMemo(
    () => (filtros.situacao === "abertos" ? separadas.abertas : [...separadas.abertas, ...separadas.ganho, ...separadas.perdido]),
    [separadas, filtros.situacao],
  );
  const finais = useMemo(() => [...separadas.ganho, ...separadas.perdido], [separadas]);
  const corPorEtapa = useMemo(() => new Map(etapas.map((e) => [e.id, corDaEtapa(e)])), [etapas]);
  const nomes = useMemo(() => new Map(usuarios.map((u) => [u.id, u.name])), [usuarios]);
  const camposNoCartao = useMemo(() => campos.filter((c) => c.no_cartao), [campos]);
  const precisaExtras = camposNoCartao.some((c) => c.chave === "proxima_tarefa" || c.chave === "temperatura");

  // ── Cartões: 1ª página de cada coluna visível ──────────────────────────────
  useEffect(() => {
    if (!funilId || !visiveis.length) return;
    const g = ++geracao.current;
    setColunas(Object.fromEntries(visiveis.map((e) => [e.id, { cartoes: [], total: null, carregando: true, erro: null }])));
    for (const e of visiveis) {
      carregarColuna(funilId, e.id, filtros, 0)
        .then((p) => { if (g === geracao.current) setColunas((c) => ({ ...c, [e.id]: { cartoes: p.cartoes, total: p.total, carregando: false, erro: null } })); })
        .catch((er) => {
          if (g !== geracao.current) return;
          if (er instanceof KanbanSemTabelas) setErroGeral("sem-tabelas");
          setColunas((c) => ({ ...c, [e.id]: { cartoes: [], total: 0, carregando: false, erro: er instanceof Error ? er.message : "Erro ao carregar." } }));
        });
    }
  }, [funilId, visiveis, filtros]);

  // Soma exata de cada coluna (funil de vendas): o total do mês tem que bater, não "≥".
  useEffect(() => {
    setSomas(null);
    if (!funilId || !porMes || !visiveis.length) return;
    let vivo = true;
    somaDasColunas(funilId, visiveis.map((e) => e.id), filtros)
      .then((r) => { if (vivo) setSomas(r); })
      .catch(() => { if (vivo) setSomas(null); });
    return () => { vivo = false; };
  }, [funilId, porMes, visiveis, filtros, versao]);
  const totalDoFiltro = useMemo(() => {
    if (!porMes) return null;
    const n = visiveis.reduce((a, e) => (colunas[e.id]?.total == null ? NaN : a + (colunas[e.id]!.total as number)), 0);
    const v = somas ? Object.values(somas).reduce((a, x) => a + x, 0) : null;
    return { n: Number.isNaN(n) ? null : n, v };
  }, [porMes, visiveis, colunas, somas]);

  // Próxima tarefa e temperatura dos leads dos cartões que apareceram (só se algum desses campos vai no cartão).
  useEffect(() => {
    if (!precisaExtras) return;
    const ids = Object.values(colunas).flatMap((c) => c.cartoes.map((x) => x.lead_id)).filter((x): x is string => !!x && !pedidosExtras.current.has(x));
    if (!ids.length) return;
    ids.forEach((id) => pedidosExtras.current.add(id));
    extrasDosLeads(ids).then((m) => setExtras((a) => new Map([...a, ...m]))).catch(() => undefined);
  }, [colunas, precisaExtras]);

  async function carregarMais(etapaId: string) {
    const col = colunas[etapaId];
    if (!funilId || !col || col.carregando) return;
    const g = geracao.current;
    setColunas((c) => ({ ...c, [etapaId]: { ...c[etapaId], carregando: true } }));
    try {
      const p = await carregarColuna(funilId, etapaId, filtros, col.cartoes.length);
      if (g !== geracao.current) return;
      setColunas((c) => {
        const ja = new Set(c[etapaId].cartoes.map((x) => x.id));
        return { ...c, [etapaId]: { cartoes: [...c[etapaId].cartoes, ...p.cartoes.filter((x) => !ja.has(x.id))], total: p.total, carregando: false, erro: null } };
      });
    } catch (e) {
      setColunas((c) => ({ ...c, [etapaId]: { ...c[etapaId], carregando: false, erro: e instanceof Error ? e.message : "Erro ao carregar." } }));
    }
  }

  // ── Mover (otimista) ───────────────────────────────────────────────────────
  /** Tira o cartão de uma coluna e põe em outra (só mexe na tela). */
  function trocarNaTela(cartao: KbCartao, de: string, para: string | null, indiceVolta?: number) {
    setColunas((prev) => {
      const n = { ...prev };
      if (n[de]) {
        const sem = n[de].cartoes.filter((c) => c.id !== cartao.id);
        n[de] = { ...n[de], cartoes: sem, total: n[de].total != null && sem.length < n[de].cartoes.length ? n[de].total! - 1 : n[de].total };
      }
      if (para && n[para]) {
        const sem = n[para].cartoes.filter((c) => c.id !== cartao.id);
        const i = indiceVolta != null ? Math.min(indiceVolta, sem.length) : 0;
        const veio = sem.length === n[para].cartoes.length;
        n[para] = { ...n[para], cartoes: [...sem.slice(0, i), cartao, ...sem.slice(i)], total: n[para].total != null && veio ? n[para].total! + 1 : n[para].total };
      }
      return n;
    });
  }

  /** Comercial 1: move a VENDA no Pipeline (que manda pro Bitrix) e o cartão acompanha. */
  const moverPeloPipeline = useCallback(async (cartao: KbCartao, venda: VendaDoCartaoKb, etapa: Etapa, para: string, motivo?: string): Promise<KbCartao> => {
    const de = cartao.etapa_id;
    const indice = colunas[de]?.cartoes.findIndex((c) => c.id === cartao.id) ?? -1;
    const provisorio: KbCartao = { ...cartao, etapa_id: para, etapa_desde: new Date().toISOString() };
    trocarNaTela(provisorio, de, para);
    setSalvando((s) => new Set(s).add(cartao.id));
    try {
      const r = await moverVenda(cartao, venda.negocio_id, etapa, motivo);
      const novo = r.cartao ?? provisorio;
      // o Pipeline escolhe a coluna do Bitrix pela etapa (ex.: "Gerar Pagamento" → "Em Emissão")
      if (novo.funil_id !== funilId) trocarNaTela(novo, para, null);
      else trocarNaTela(novo, para, novo.etapa_id, 0);
      setVendas((m) => { const n = new Map(m); const v = n.get(venda.deal_id); if (v) n.set(venda.deal_id, { ...v, etapa }); return n; });
      if (r.avisoBitrix) setAviso({ tom: "erro", texto: r.avisoBitrix });
      return novo;
    } catch (e) {
      trocarNaTela(cartao, para, de, indice < 0 ? 0 : indice);
      setAviso({ tom: "erro", texto: `Não moveu “${tituloDoCartao(cartao)}”: ${e instanceof Error ? e.message : "erro desconhecido"}` });
      throw e;
    } finally {
      setSalvando((s) => { const n = new Set(s); n.delete(cartao.id); return n; });
    }
  }, [colunas, funilId]);

  const mover = useCallback(async (cartao: KbCartao, para: string): Promise<KbCartao> => {
    const de = cartao.etapa_id;
    if (de === para) return cartao;
    // Comercial 1 com venda no Pipeline: as regras do Pipeline valem aqui (18/12).
    const venda = cartao.funil_id === FUNIL_DO_PIPELINE ? acharVenda(cartao, vendas) : undefined;
    const col = etapas.find((e) => e.id === para);
    if (venda && col) {
      const d = decidirSoltar(venda, col);
      const titulo = tituloDoCartao(cartao);
      if (d.acao === "aviso") { setAviso({ tom: "erro", texto: d.texto }); return cartao; }
      if (d.acao === "abrir") {
        setAviso({ tom: "ok", texto: d.texto });
        if (venda.pode_ver) setPainel({ negocioId: venda.negocio_id, titulo, detalhes: !!venda.consolidada_em });
        return cartao;
      }
      if (d.acao === "motivo") { setPergunta({ p: { tipo: "motivo", etapa: d.etapa, titulo }, cartao, venda, para }); return cartao; }
      if (d.acao === "forecast") {
        setPergunta({ p: { tipo: "forecast", etapa: d.etapa, titulo, nomeEtapa: col.nome, tipoVenda: venda.tipo_venda, valor: venda.valor_previsto }, cartao, venda, para });
        return cartao;
      }
      if (d.etapa === venda.etapa) { setAviso({ tom: "ok", texto: `“${titulo}” já está nessa etapa no Pipeline.` }); return cartao; }
      return moverPeloPipeline(cartao, venda, d.etapa, para);
    }
    const indice = colunas[de]?.cartoes.findIndex((c) => c.id === cartao.id) ?? -1;
    const provisorio: KbCartao = { ...cartao, etapa_id: para, etapa_desde: new Date().toISOString(), modificado_em_bitrix: new Date().toISOString() };
    trocarNaTela(provisorio, de, para);
    setSalvando((s) => new Set(s).add(cartao.id));
    try {
      const r = await moverCartao(cartao.id, para);
      const novo = r.cartao ?? provisorio;
      // pode ter ido pra outro funil: aí sai do quadro
      if (novo.funil_id !== funilId) trocarNaTela(novo, para, null);
      else trocarNaTela(novo, para, para, 0);
      return novo;
    } catch (e) {
      // o Bitrix recusou: o cartão volta pro lugar e a pessoa vê o porquê
      trocarNaTela(cartao, para, de, indice < 0 ? 0 : indice);
      setAviso({ tom: "erro", texto: `Não moveu “${tituloDoCartao(cartao)}”: ${e instanceof Error ? e.message : "erro desconhecido"}` });
      throw e;
    } finally {
      setSalvando((s) => { const n = new Set(s); n.delete(cartao.id); return n; });
    }
  }, [colunas, funilId, vendas, etapas, moverPeloPipeline]);

  /** Respondeu a pergunta (motivo ou forecast): agora move. */
  async function responder(r: Resposta) {
    if (!pergunta) return;
    const { p, cartao, venda, para } = pergunta;
    if ("tipoVenda" in r) await salvarForecast(venda.negocio_id, r.tipoVenda, r.valor);
    setPergunta(null);
    const v = "tipoVenda" in r ? { ...venda, tipo_venda: r.tipoVenda, valor_previsto: r.valor } : venda;
    await moverPeloPipeline(cartao, v, p.etapa, para, "motivo" in r ? r.motivo : undefined).catch(() => undefined);
    setVersaoVendas((n) => n + 1);
  }

  // Lê a venda de cada cartão do Comercial 1 que apareceu no quadro (uma vez por negócio).
  const dealsDoQuadro = useMemo(() => (funilId !== FUNIL_DO_PIPELINE ? "" : [...new Set(
    Object.values(colunas).flatMap((c) => c.cartoes.flatMap((x) => dealsDoCartao(x))),
  )].sort().join(",")), [colunas, funilId]);
  const versaoLida = useRef(0);
  useEffect(() => {
    // A venda pode ter mudado (painel fechado, pergunta respondida): relê tudo.
    if (versaoLida.current !== versaoVendas) { pedidosVendas.current.clear(); versaoLida.current = versaoVendas; }
    if (!dealsDoQuadro) return;
    const faltam = dealsDoQuadro.split(",").filter((d) => !pedidosVendas.current.has(d));
    if (!faltam.length) return;
    faltam.forEach((d) => pedidosVendas.current.add(d));
    vendasDosCartoes(faltam)
      .then((m) => setVendas((prev) => {
        const n = new Map(prev);
        for (const d of faltam) { const v = m.get(d); if (v) n.set(d, v); else n.delete(d); }
        return n;
      }))
      .catch(() => faltam.forEach((d) => pedidosVendas.current.delete(d)));
  }, [dealsDoQuadro, versaoVendas]);

  function soltarEm(etapaId: string) {
    const c = arrastando;
    setArrastando(null); setAlvo(null);
    if (c && c.etapa_id !== etapaId) mover(c, etapaId).catch(() => undefined);
  }

  /** A ficha mudou um campo: atualiza o cartão no quadro. */
  const atualizarNaTela = useCallback((novo: KbCartao) => {
    setColunas((prev) => {
      const col = prev[novo.etapa_id];
      if (!col) return prev;
      return { ...prev, [novo.etapa_id]: { ...col, cartoes: col.cartoes.map((c) => (c.id === novo.id ? novo : c)) } };
    });
  }, []);

  async function criar(n: NovoNegocio) {
    const r = await criarNegocio(n);
    setNovoNa(null);
    setAviso({ tom: "ok", texto: "Negócio criado (no Bitrix também)." });
    if (r.cartao && colunas[r.cartao.etapa_id]) trocarNaTela(r.cartao, "", r.cartao.etapa_id, 0);
    else setVersao((v) => v + 1);
  }

  // ── Estrutura: colunas e funis novos (0503) ────────────────────────────────
  const estruturar = !!(funilId && podeEstr[funilId]);
  const filtrosAtivos = !!(filtros.responsavelId || filtros.criadoDias || filtros.busca || filtros.mesVenda);

  /** Por que esta coluna não pode ser apagada agora (null = pode). */
  function motivoNaoApaga(etapaId: string): string | null {
    const col = colunas[etapaId];
    if (separadas.abertas.length <= 1) return "O funil precisa de pelo menos uma coluna aberta.";
    if (filtrosAtivos) return "Limpe os filtros pra conferir se a coluna está vazia.";
    if (!col || col.carregando || col.total == null) return "Conferindo se a coluna está vazia…";
    if (col.total > 0) return `Só dá pra apagar coluna vazia: esta tem ${col.total} negócio(s). Mova todos antes.`;
    return null;
  }

  async function aposMudarEstrutura(texto: string) {
    setAviso({ tom: "ok", texto });
    setVersao((v) => v + 1);
  }

  async function novaColuna(nome: string, cor: string, depoisDe: string | null) {
    if (!funilId) return;
    await criarEtapa(funilId, nome, cor, depoisDe);
    await aposMudarEstrutura(`Coluna “${nome}” criada (no Bitrix também).`);
  }

  async function mudarColuna(e: KbEtapa, m: { nome?: string; cor?: string; ordem?: "esquerda" | "direita" }) {
    await editarEtapa(e.id, m);
    await aposMudarEstrutura(m.ordem ? `Coluna “${e.nome}” mudou de lugar.` : `Coluna “${m.nome ?? e.nome}” salva (no Bitrix também).`);
  }

  async function tirarColuna(e: KbEtapa) {
    await apagarEtapa(e.id);
    await aposMudarEstrutura(`Coluna “${e.nome}” apagada (no Bitrix também).`);
  }

  async function novoFunil(nome: string, colunasNovas: string[]) {
    const r = await criarFunil(nome, GRUPO_EXPEDICOES, colunasNovas);
    setNovoFunilAberto(false);
    await carregarFunis();
    setFunilId(r.funil_id);
    setVista("quadro");
    setAviso({ tom: "ok", texto: `Funil “${nome}” criado (no Bitrix também).` });
  }

  const fecharFicha = useCallback(() => setFicha(null), []);
  const funisQuadro = useMemo(() => funisDoQuadro(funis ?? []), [funis]);
  const funil = funisQuadro.find((f) => f.id === funilId) ?? null;
  const nomeSugerido = useMemo(
    () => proximoNomeDeFunil((funis ?? []).filter((f) => f.grupo === GRUPO_EXPEDICOES).map((f) => f.nome)),
    [funis],
  );

  // ── Tela ───────────────────────────────────────────────────────────────────
  const topo = (
    <header className="kb-topo">
      {!embutido && <Btn variant="ghost" onClick={() => voltarDoKanban(origem)} title="Voltar pra área">← Voltar</Btn>}
      <h1>Negócios</h1>
      {funisQuadro.length > 0 && (
        <select className="kb-sel kb-sel--funil" value={funilId ?? ""} aria-label="Funil"
          onChange={(e) => {
            if (e.target.value === OPCAO_NOVO_FUNIL) { setNovoFunilAberto(true); return; }
            setFunilId(e.target.value); setVista("quadro");
          }}>
          {funisQuadro.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
          {podeCriarExp && <option value={OPCAO_NOVO_FUNIL}>+ Novo funil de expedições</option>}
        </select>
      )}
      {vista === "quadro" && funil && (
        <label className="qs-search kb-busca" style={{ height: 34 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Buscar: nome, título, #negócio, telefone" value={buscaDigitada} onChange={(e) => setBuscaDigitada(e.target.value)} aria-label="Buscar negócio" />
        </label>
      )}
      <span className="kb-topo__esp" />
      {ehDemo() && <span className="kb-tag">DEMONSTRAÇÃO — dados falsos</span>}
      {vista === "quadro" && funil && <Btn onClick={() => setVersao((v) => v + 1)} title="Recarregar o quadro">Atualizar</Btn>}
      {ehAdmin && <Btn onClick={() => setVista(vista === "config" ? "quadro" : "config")}>{vista === "config" ? "Ver quadro" : "Configurar Kanban"}</Btn>}
      {vista === "quadro" && funil && separadas.abertas.length > 0 && <Btn variant="primary" onClick={() => setNovoNa("topo")}>+ Criar</Btn>}
    </header>
  );

  if (vista === "config" && ehAdmin) {
    return (
      <div className="kb-app">
        {topo}
        <Configurar funis={funis ?? []} funilInicial={funilId} onVoltar={() => setVista("quadro")}
          onMudou={() => {
            setVersao((v) => v + 1); void carregarFunis();
            // quem estrutura pode ter mudado: pergunta de novo ao banco
            setPodeEstr({}); void podeCriarFunil(GRUPO_EXPEDICOES).then(setPodeCriarExp);
          }} />
        {novoFunilAberto && (
          <NovoFunil nomeSugerido={nomeSugerido} onCriar={novoFunil} onCancelar={() => setNovoFunilAberto(false)} />
        )}
      </div>
    );
  }

  let corpo;
  if (funis === null) {
    corpo = <div className="kb-vazio"><span style={{ color: "var(--muted)" }}>Carregando o Kanban…</span></div>;
  } else if (erroGeral === "sem-tabelas" || (!erroGeral && funisQuadro.length === 0)) {
    corpo = (
      <div className="kb-vazio">
        <EmptyState title="Kanban ainda não sincronizado"
          description={ehAdmin
            ? "Os funis do Bitrix ainda não chegaram no QS. Confira se a migration 0498 foi aplicada no banco e use “Configurar Kanban → Sincronizar agora”. A primeira importação pode levar alguns minutos."
            : "Os funis do Bitrix ainda não chegaram no QS (ou nenhum funil foi liberado pro seu setor). Fale com o administrador."}
          action={ehAdmin ? <Btn variant="primary" onClick={() => setVista("config")}>Configurar Kanban</Btn> : undefined} />
      </div>
    );
  } else if (erroGeral) {
    corpo = (
      <div className="kb-vazio">
        <EmptyState title="Não consegui abrir o Kanban" description={erroGeral}
          action={<Btn onClick={() => { void carregarFunis(); setVersao((v) => v + 1); }}>Tentar de novo</Btn>} />
      </div>
    );
  } else if (funil && etapas.length === 0) {
    corpo = <div className="kb-vazio"><span style={{ color: "var(--muted)" }}>Carregando as colunas… (se não aparecer nada, este funil ainda não foi sincronizado com o Bitrix)</span></div>;
  } else {
    corpo = (
      <>
        <div className="kb-filtros">
          <select className="kb-sel" value={filtros.responsavelId ?? ""} aria-label="Responsável"
            onChange={(e) => setFiltros((f) => ({ ...f, responsavelId: e.target.value || null }))}>
            <option value="">Todos os responsáveis</option>
            <option value={usuario.id}>Só os meus</option>
            {usuarios.filter((u) => u.id !== usuario.id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <div className="kb-seg" role="group" aria-label="Situação">
            <button type="button" aria-pressed={filtros.situacao === "abertos"} onClick={() => setFiltros((f) => ({ ...f, situacao: "abertos" }))}>Em andamento</button>
            <button type="button" aria-pressed={filtros.situacao === "todos"} onClick={() => setFiltros((f) => ({ ...f, situacao: "todos" }))}>Todos (com ganhos e perdidos)</button>
          </div>
          <select className="kb-sel" value={filtros.criadoDias ?? ""} aria-label="Criado em"
            onChange={(e) => setFiltros((f) => ({ ...f, criadoDias: e.target.value ? Number(e.target.value) : null }))}>
            <option value="">Criado: qualquer data</option>
            <option value="1">Criado hoje / 24 h</option>
            <option value="7">Criado nos últimos 7 dias</option>
            <option value="30">Criado nos últimos 30 dias</option>
            <option value="90">Criado nos últimos 90 dias</option>
          </select>
          {porMes && (() => {
            const mv = filtros.mesVenda;
            const ehMes = !!mv && mv !== SEM_DATA_VENDA;
            const ano = ehMes ? mv!.slice(0, 4) : mesAtual().slice(0, 4);
            const mesSel = ehMes ? mv!.slice(5, 7) : mv === SEM_DATA_VENDA ? SEM_DATA_VENDA : "";
            const por = (m: string) => setFiltros((f) => ({ ...f, mesVenda: m }));
            return (
              <>
                <select className="kb-sel" value={mesSel} aria-label="Mês da venda realizada" title="Pela data da venda realizada"
                  onChange={(e) => { const v = e.target.value; setFiltros((f) => ({ ...f, mesVenda: !v ? null : v === SEM_DATA_VENDA ? SEM_DATA_VENDA : `${ano}-${v}` })); }}>
                  <option value="">Venda: todos os meses</option>
                  {MESES_DO_ANO.map((m) => <option key={m.id} value={m.id}>Venda em {m.nome}</option>)}
                  <option value={SEM_DATA_VENDA}>Sem data da venda</option>
                </select>
                <select className="kb-sel" value={ano} aria-label="Ano da venda" disabled={!ehMes}
                  onChange={(e) => por(`${e.target.value}-${mv!.slice(5, 7)}`)}>
                  {anosDoFiltro().map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
                {mv !== mesAtual() && <Btn size="sm" variant="ghost" onClick={() => por(mesAtual())}>Mês atual</Btn>}
              </>
            );
          })()}
          {(filtros.responsavelId || filtros.criadoDias || buscaDigitada) && (
            <Btn size="sm" variant="ghost" onClick={() => { setFiltros({ ...FILTROS_INICIAIS, situacao: filtros.situacao, mesVenda: filtros.mesVenda }); setBuscaDigitada(""); }}>Limpar filtros</Btn>
          )}
        </div>
        {totalDoFiltro && (
          <div className="kb-resumo-mes" role="status">
            <strong>{filtros.mesVenda === SEM_DATA_VENDA ? "Vendas sem data da venda realizada" : filtros.mesVenda ? `Vendas de ${rotuloDoMes(filtros.mesVenda)}` : "Vendas de todos os meses"}</strong>
            <span>{totalDoFiltro.n == null ? "…" : `${totalDoFiltro.n} ${totalDoFiltro.n === 1 ? "venda" : "vendas"}`}</span>
            <span>{totalDoFiltro.v == null ? "…" : formatarDinheiro(totalDoFiltro.v)}</span>
            <em>{filtros.mesVenda === SEM_DATA_VENDA ? "Abra o card e preencha a data da venda realizada." : "Pela data da venda realizada, não pela data em que o card foi criado."}</em>
          </div>
        )}
        <div className="kb-quadro" onDragEnd={() => { setArrastando(null); setAlvo(null); }}>
          {visiveis.map((e) => (
            <Coluna key={e.id} etapa={e} estado={colunas[e.id]} somaExata={porMes && somas ? somas[e.id] ?? 0 : null} alvo={!!arrastando && alvo === e.id && arrastando.etapa_id !== e.id}
              arrastandoAlgo={!!arrastando} onEntrar={() => setAlvo(e.id)} onSoltar={() => soltarEm(e.id)}
              onMais={() => void carregarMais(e.id)} onNovo={() => setNovoNa(novoNa === e.id ? null : e.id)}
              menu={estruturar ? (
                <MenuColuna etapa={e} primeira={separadas.abertas[0]?.id === e.id} ultima={separadas.abertas.at(-1)?.id === e.id}
                  motivoNaoApaga={e.semantica === "aberta" ? motivoNaoApaga(e.id) : null}
                  onEditar={(m) => mudarColuna(e, m)} onApagar={() => tirarColuna(e)} />
              ) : null}
              novoAberto={novoNa === e.id && funilId ? (
                <NegocioRapido compacto funilId={funilId} etapaId={e.id} responsavelId={usuario.id} onCriar={criar} onCancelar={() => setNovoNa(null)} />
              ) : null}>
              {(colunas[e.id]?.cartoes ?? []).map((c) => (
                <CartaoKb key={c.id} cartao={c} cor={corPorEtapa.get(c.etapa_id) ?? "#94a3b8"} campos={camposNoCartao}
                  extras={c.lead_id ? extras.get(c.lead_id) ?? null : null} nomes={nomes} salvando={salvando.has(c.id)}
                  arrastando={arrastando?.id === c.id} agora={agora} hashDoLead={hashDoLead}
                  onAbrir={() => setFicha({ id: c.id })} onAtividade={() => setFicha({ id: c.id, focar: true })}
                  onArrastar={() => setArrastando(c)} onSoltarArrasto={() => { setArrastando(null); setAlvo(null); }}
                  selos={funilId === FUNIL_DO_PIPELINE ? (() => { const v = acharVenda(c, vendas); return v ? selosDaVenda(v, agora) : undefined; })() : undefined} />
              ))}
            </Coluna>
          ))}
          {estruturar && <NovaColuna key={`nova-${funilId}-${versao}`} abertas={separadas.abertas} onCriar={novaColuna} />}
          {/* espaço pra última coluna não ficar colada na borda */}
          <div style={{ flex: "0 0 8px" }} />
        </div>
        {arrastando && <Zonas etapas={finais} alvo={alvo} onEntrar={setAlvo} onSoltar={soltarEm} />}
      </>
    );
  }

  return (
    <div className="kb-app">
      {topo}
      {corpo}
      {novoNa === "topo" && funilId && separadas.abertas.length > 0 && (
        <NegocioRapido funilId={funilId} etapaId={separadas.abertas[0].id} etapas={separadas.abertas} responsavelId={usuario.id}
          onCriar={criar} onCancelar={() => setNovoNa(null)} />
      )}
      {novoFunilAberto && (
        <NovoFunil nomeSugerido={nomeSugerido} onCriar={novoFunil} onCancelar={() => setNovoFunilAberto(false)} />
      )}
      {ficha && (
        <Ficha key={ficha.id} cartaoId={ficha.id} usuarios={usuarios} focarComentario={ficha.focar} onFechar={fecharFicha}
          onMover={mover} onAtualizado={atualizarNaTela} hashDoLead={hashDoLead}
          usuario={usuario} versaoVenda={versaoVendas} onAviso={(t) => { setAviso({ tom: "ok", texto: t }); setVersaoVendas((n) => n + 1); }}
          onAbrirVenda={(negocioId, titulo, detalhes) => setPainel({ negocioId, titulo, detalhes })} />
      )}
      {painel && (
        <PainelDaVenda negocioId={painel.negocioId} titulo={painel.titulo} detalhes={painel.detalhes}
          onVoltar={() => { setPainel(null); setVersaoVendas((n) => n + 1); setVersao((n) => n + 1); }} />
      )}
      {pergunta && <PerguntaDaVenda pergunta={pergunta.p} onResponder={responder} onCancelar={() => setPergunta(null)} />}
      {aviso && (
        <div className={`kb-aviso kb-aviso--${aviso.tom}`} role={aviso.tom === "erro" ? "alert" : "status"}>
          <span>{aviso.texto}</span>
          <button type="button" onClick={() => setAviso(null)} aria-label="Fechar aviso">×</button>
        </div>
      )}
    </div>
  );
}
