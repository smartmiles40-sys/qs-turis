// src/rel/RelApp.tsx
// -----------------------------------------------------------------------------
// ÁREA DE RELACIONAMENTO (pós-venda) — roadmap de 09/10/2026, Fases 1 a 5.
//
// Um app à parte dentro do QS: menu, telas e cor próprios, nada reaproveitado
// do Comercial (pedido do Bruno: "um sistema 100% do zero"). O que é comum aos
// dois é só o que TEM que ser: o login, o banco e o cliente.
//
// MENU EM GRUPOS (Bruno, 09/10: "está ficando muita coisa na aba esquerda").
// Cada grupo abre e fecha; o grupo da tela aberta abre sozinho, e um grupo
// fechado mostra a soma das bolinhas dos itens dele — nada que pede atenção
// fica escondido. Configurações saiu da lista e virou o ícone de engrenagem
// perto do nome de quem está logado.
//
// Navegação pelo endereço (#rel/clientes, #rel/viagem/<id>...): o botão
// "voltar" do navegador funciona e dá pra mandar o link de uma tela pra
// alguém do time.
// -----------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { supabase } from "@/lib/supabase";
import { carregarResumoDoMenu, type ResumoDoMenu } from "./lib/clientes";
import { contarEsperando } from "./lib/whatsapp";
import { COM_ACOMPANHAMENTO, hojeSP } from "./lib/viagens";
import { Etiqueta, REL_CSS } from "./ui";
import { contarGruposNovos } from "./lib/grupos";
import { podeGerirRelacionamento, podeGerirTime } from "./equipe/permissao";
import { usePode } from "./equipe/usePode";
import { bolinhaDaCentral, useContagemSolicitacoes } from "@/solicitacoes/useContagem";
import { useAprovacoesNovas } from "@/propostas/lib";
import type { TelaExp } from "@/expedicoes/contexto";
import SinoDeAvisos from "@/avisos/SinoDeAvisos";
import AppShell from "@/components/ui/AppShell";
import { OUTROS_ID, itensDeFora, itensDoMenu, montarMenuRel, type Contagens } from "./menu";
import { filtroDoMenu, useMenuPorPapel } from "./equipe/menuPorPapel";
import { Segmented } from "@/components/ui";
import { hashSemQuery } from "@/lib/hashQuery";
import { contarDivergenciasAbertas } from "@/clientes/useContagemDivergencias";
import { ICONE_KANBAN, ITEM_KANBAN, abrirKanban } from "@/kanban/entrada";
import { GRUPO_FLUXOS, abrirItemComoFunciona } from "@/fluxos/entrada";

// Telas carregadas sob demanda (22/10, desempenho): o Rel abre só com o menu e
// o Início; cada tela baixa o seu pedaço na primeira vez que é aberta (o
// Atendimento, com emojis, editor de foto e modelos da Meta, é o maior).
const ClientesPage = lazy(() => import("./clientes/ClientesPage"));
const ClienteFicha = lazy(() => import("./clientes/ClienteFicha"));
const QuadroCadastrosPage = lazy(() => import("./clientes/QuadroCadastrosPage"));
const ArrumarCadastrosPage = lazy(() => import("./clientes/ArrumarCadastrosPage"));
const AtendimentoPage = lazy(() => import("./atendimento/AtendimentoPage"));
const GruposPage = lazy(() => import("./atendimento/GruposPage"));
// Abas do Atendimento: componente pequeno, mas mora no mesmo arquivo da página (lazy) — então vem por um lazy próprio.
const AbasAtendimento = lazy(() => import("./atendimento/AtendimentoPage").then((m) => ({ default: m.AbasAtendimento })));
const ConfigPage = lazy(() => import("./config/ConfigPage"));
const ViagensPage = lazy(() => import("./viagens/ViagensPage"));
const EsteiraPage = lazy(() => import("./viagens/EsteiraPage"));
const ViagemPage = lazy(() => import("./viagens/ViagemPage"));
// 03/11 (Bruno: "pode tirar a parte de Alertas, que ninguém vai olhar"): a tela
// Alertas (viagens/AlertasPage.tsx, rel_alertas) saiu do caminho — sem menu, sem
// bloco no Início. O endereço antigo #rel/alertas cai em Viagens (lerRota).
const PrioridadesPage = lazy(() => import("@/prioridades/PrioridadesPage")); // V2 (0226): pacotes prioritários
// Disparos (28/10, 0217): o motor único do disparo em massa (o mesmo do
// Comercial), com o público de clientes e o link do grupo. A tela antiga
// (rel_campanhas, 0 usos) saiu do menu; as Automações seguem em rel-disparos.
// 19/11 (0408): o Rel ganhou o disparo "igual ao ManyChat" (envio oficial pelo
// número dele, etiquetas, botões que respondem sozinhos) — tela própria.
const DisparosPage = lazy(() => import("./disparos/DisparosRelPage"));
const AutomacoesPage = lazy(() => import("./disparos/AutomacoesPage"));
const PesquisasPage = lazy(() => import("./pos/PesquisasPage"));
const RecompraPage = lazy(() => import("./pos/RecompraPage"));
// 0218: o Rel vende pra base (a recompra não vai mais pro Comercial)
const PipelinePage = lazy(() => import("./vendas/PipelinePage"));
// V2 (30/10): Disparos, Automações, Pesquisas e Recompra numa página só
const CampanhasPage = lazy(() => import("./campanhas/CampanhasPage"));
const VendasComPendencia = lazy(() => import("@/venda/VendasComPendencia")); // 0230: análise pós-venda
const KpisPage = lazy(() => import("./kpis/KpisPage"));
const WhatsAppPage = lazy(() => import("./whatsapp/WhatsAppPage"));
const EquipePage = lazy(() => import("./equipe/EquipePage"));
const ModelosPage = lazy(() => import("./modelos/ModelosPage"));
const AgendaPage = lazy(() => import("./agenda/AgendaPage"));
const SolicitacoesPage = lazy(() => import("@/solicitacoes/SolicitacoesPage"));
const PropostasPage = lazy(() => import("@/propostas/PropostasPage"));

// Expedições (21/10): o Rel vê o módulo de Expedições do QS em modo só-leitura
// (as policies já barram a escrita — is_readonly) e decide inscrições.
// Telas com prefixo "exp-" pra não bater com as do Rel ("clientes", "passageiros").
const ExpedicoesArea = lazy(() => import("@/expedicoes/ExpedicoesArea"));
const REL_EXP = { "exp-expedicoes": "expedicoes", "exp-pacotes": "pacotes", "exp-passageiros": "passageiros", "exp-inscricoes": "inscricoes", "exp-avisos": "avisos", "exp-receitas": "receitas", "exp-saude": "saude", "exp-painel": "painel", "exp-acessos": "acessos-amigo" } as const satisfies Record<string, TelaExp>;
type TelaRelExp = keyof typeof REL_EXP;
const ehRelExp = (t: string): t is TelaRelExp => t in REL_EXP;

type Rota =
  | { tela: "inicio" }
  | { tela: "atendimento"; id?: string } | { tela: "grupos"; id?: string } | { tela: "chamados" } | { tela: "solicitacoes"; id?: string } | { tela: "propostas"; id?: string } | { tela: "modelos" } | { tela: "agenda" } | { tela: "prazo" } | { tela: "kpis" } | { tela: "whatsapp" } | { tela: "equipe" }
  | { tela: "clientes" } | { tela: "ficha"; id: string } | { tela: "duplicados" } | { tela: "cadastros" } | { tela: "quadro-cadastros" }
  | { tela: "esteira" } | { tela: "viagens"; tipo?: string } | { tela: "viagem"; id: string } | { tela: "prioridades" }
  | { tela: "campanhas" } | { tela: "disparos" } | { tela: "automacoes" } | { tela: "pesquisas" } | { tela: "recompra" } | { tela: "vendas"; id?: string }
  | { tela: "config" } | { tela: "faxina" } | { tela: "mais" } | { tela: TelaRelExp; id?: string };
type Tela = Rota["tela"];

const SIMPLES: Tela[] = ["inicio", "chamados", "modelos", "agenda", "prazo", "kpis", "whatsapp", "equipe", "clientes", "duplicados", "cadastros", "quadro-cadastros", "esteira", "viagens", "prioridades", "campanhas", "disparos", "automacoes", "pesquisas", "recompra", "config", "faxina", "mais"];

/** As 4 telas que moram dentro de Campanhas: abertas, acendem "Campanhas" no menu. */
const DENTRO_DE_CAMPANHAS: string[] = ["disparos", "automacoes", "pesquisas", "recompra"];

function lerRota(): Rota {
  // "?aba=…" no fim do hash é estado da tela (src/lib/hashQuery.ts), não parte da rota
  const h = hashSemQuery();
  const [area, tela, id] = h.split("/");
  if (area !== "rel") return { tela: "inicio" };
  if (tela === "cliente" && id) return { tela: "ficha", id };
  if (tela === "viagem" && id) return { tela: "viagem", id };
  // 03/11: Alertas saiu; link antigo (favorito, mensagem) abre Viagens e o endereço é reescrito
  if (tela === "alertas") {
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}#rel/viagens`);
    return { tela: "viagens" };
  }
  if (tela === "atendimento") return id ? { tela: "atendimento", id } : { tela: "atendimento" };
  if (tela === "grupos") return id ? { tela: "grupos", id: decodeURIComponent(id) } : { tela: "grupos" };
  if (tela === "solicitacoes") return id ? { tela: "solicitacoes", id } : { tela: "solicitacoes" };
  if (tela === "propostas") return id ? { tela: "propostas", id } : { tela: "propostas" };
  if (tela === "vendas") return id ? { tela: "vendas", id } : { tela: "vendas" };
  // 03/11 (Viagens + Pacotes numa porta só): a lista de Pacotes virou Viagens › Pacotes.
  // Com id (#rel/exp-pacotes/<id>…) continua abrindo o cockpit do pacote.
  if (tela === "exp-pacotes" && !id) {
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}${hashDe({ tela: "viagens", tipo: "pacote" })}`);
    return { tela: "viagens", tipo: "pacote" };
  }
  if (ehRelExp(tela)) return id ? { tela, id: decodeURIComponent(id) } : { tela };
  if ((SIMPLES as string[]).includes(tela)) return { tela } as Rota;
  return { tela: "inicio" };
}

function hashDe(r: Rota) {
  if (r.tela === "ficha") return `#rel/cliente/${r.id}`;
  if (r.tela === "viagem") return `#rel/viagem/${r.id}`;
  if (r.tela === "viagens" && r.tipo) return `#rel/viagens?tipo=${encodeURIComponent(r.tipo)}`;
  if (r.tela === "atendimento" && r.id) return `#rel/atendimento/${r.id}`;
  if (r.tela === "grupos" && r.id) return `#rel/grupos/${encodeURIComponent(r.id)}`;
  if (r.tela === "solicitacoes" && r.id) return `#rel/solicitacoes/${r.id}`;
  if (r.tela === "propostas" && r.id) return `#rel/propostas/${r.id}`;
  if (r.tela === "vendas" && r.id) return `#rel/vendas/${r.id}`;
  if (ehRelExp(r.tela) && "id" in r && r.id) return `#rel/${r.tela}/${encodeURIComponent(r.id)}`;
  return r.tela === "inicio" ? "#rel" : `#rel/${r.tela}`;
}

/** Sai do endereço do Relacionamento (ao trocar de área ou sair). */
function limparHash() {
  history.replaceState(null, "", window.location.pathname + window.location.search);
}

// ── Contadores do menu ──
interface Contadores {
  esperando: number; foraDoPrazo: number; duplicados: number;
  chamadosVencidos: number;
  /** 0142: grupos com mensagem nova e quantos marcaram o número */
  gruposNovos?: number; gruposMencao?: number;
  /** 0184: viagens que eu cuido (vão acontecer) e as que ninguém cuida */
  minhasViagens?: number; semDono?: number;
  /** ponte/pedidos (13/11): divergências ficha × expedição em aberto (cad_divergencias) e se há alguma com mais de 7 dias */
  divergencias?: number; divergenciasAntigas?: boolean;
}

async function contarDonos(eu: string): Promise<{ minhasViagens: number; semDono: number }> {
  const base = () => supabase.from("rel_viagens_v").select("id", { count: "exact", head: true })
    .eq("status", "ativa").in("fase", ["antes", "em_viagem"]).in("acompanhamento", ["completo", "leve"]);
  // 24/11 (Bruno): sem dono — conta as viagens do time todo
  void eu;
  const m = await base();
  return { minhasViagens: m.count ?? 0, semDono: 0 };
}

async function contarChamadosVencidos(): Promise<{ chamadosVencidos: number }> {
  const c = await supabase.from("rel_chamados").select("id", { count: "exact", head: true }).neq("status", "resolvido").lt("prazo", new Date().toISOString());
  return { chamadosVencidos: c.count ?? 0 };
}

// ── Tela inicial ──
function Inicio({ resumo, cont, nome, ir }: { resumo: ResumoDoMenu | null; cont: Contadores | null; nome: string; ir: (r: Rota) => void }) {
  const [embarques, setEmbarques] = useState<{ id: string; titulo: string; data_embarque: string; passageiros: number }[]>([]);
  useEffect(() => {
    // dia de São Paulo (o UTC já virava o dia às 21h) e só o que pede acompanhamento (0148: seguro sozinho não é embarque)
    const hoje = hojeSP();
    const em30 = new Date(new Date(`${hoje}T12:00:00Z`).getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
    supabase.from("rel_viagens_v").select("id, titulo, data_embarque, passageiros").eq("status", "ativa").in("acompanhamento", COM_ACOMPANHAMENTO).gte("data_embarque", hoje).lte("data_embarque", em30).order("data_embarque").limit(6)
      .then(({ data }) => setEmbarques((data ?? []) as typeof embarques));
  }, []);

  const cartoes: { rotulo: string; valor: number | undefined; dica: string; rota: Rota; tom?: "aviso" | "erro" }[] = [
    { rotulo: "Esperando resposta", valor: cont?.esperando, dica: cont?.foraDoPrazo ? `${cont.foraDoPrazo} fora do prazo` : "no WhatsApp", rota: { tela: "atendimento" }, tom: cont?.foraDoPrazo ? "erro" : undefined },
    { rotulo: "Chamados vencidos", valor: cont?.chamadosVencidos, dica: "passaram do prazo", rota: { tela: "chamados" }, tom: cont?.chamadosVencidos ? "erro" : undefined },
    { rotulo: "Clientes", valor: resumo?.clientes, dica: resumo?.duplicados ? `${resumo.duplicados} possíveis duplicados` : "fichas ativas", rota: { tela: "clientes" } },
  ];
  const hora = new Date().getHours();
  const saudacao = hora < 12 ? "Bom dia" : hora < 18 ? "Boa tarde" : "Boa noite";
  const cor = (t?: "aviso" | "erro") => (t === "erro" ? { bg: "var(--err-bg)", line: "var(--err-line)", ink: "var(--err-ink)" } : t === "aviso" ? { bg: "var(--warn-bg)", line: "var(--warn-line)", ink: "var(--warn-ink)" } : null);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-xl font-bold" style={{ color: "var(--ink)" }}>{saudacao}, {nome.split(" ")[0]}</h1>
        <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Relacionamento · cuidar de quem já comprou com a gente.</p>
      </div>
      {/* 0184: o trabalho do dia primeiro — as etapas das viagens que eu cuido */}
      {/* 16/11 (Bruno, limpeza): o cartão "Viagens sem dono" saiu — ninguém assumiu
          viagem desde que existe (0 de 1.926). */}
      <div className="grid gap-3">
        <button onClick={() => ir({ tela: "esteira" })} className="rel-card p-4 text-left transition-shadow hover:shadow-md flex items-center gap-4"
          style={{ borderColor: "var(--rel)", background: "var(--rel-soft)" }}>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-bold" style={{ color: "var(--rel-ink)" }}>Atividades do time hoje →</span>
            <span className="block text-[12.5px] mt-0.5" style={{ color: "var(--ink2)" }}>
              {cont?.minhasViagens ? `Check-ins e etapas das ${cont.minhasViagens} viage${cont.minhasViagens === 1 ? "m" : "ns"} do Relacionamento: concluir em 1 clique.` : "Nenhuma viagem pra acompanhar agora."}
            </span>
          </span>
          <span className="text-3xl font-bold tabular-nums" style={{ color: "var(--rel-ink)" }}>{cont?.minhasViagens ?? "–"}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {cartoes.map((c) => {
          const k = cor(c.tom);
          return (
            <button key={c.rotulo} onClick={() => ir(c.rota)} className="rel-card p-4 text-left transition-shadow hover:shadow-md"
              style={k ? { borderColor: k.line, background: k.bg } : undefined}>
              <span className="block text-[12px] font-semibold" style={{ color: k?.ink ?? "var(--ink2)" }}>{c.rotulo}</span>
              <span className="block text-3xl font-bold mt-1 tabular-nums" style={{ color: k?.ink ?? "var(--ink)" }}>{c.valor ?? "–"}</span>
              <span className="block text-[11px] mt-0.5" style={{ color: "var(--ink3)" }}>{c.dica}</span>
            </button>
          );
        })}
      </div>

      <div>
        <section className="rel-card p-4 sm:p-5">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-[13px] font-bold uppercase tracking-wide" style={{ color: "var(--ink2)" }}>Embarques nos próximos 30 dias</h2>
            <button className="text-[12px] font-semibold" style={{ color: "var(--rel-ink)" }} onClick={() => ir({ tela: "viagens" })}>Viagens</button>
          </div>
          {embarques.length === 0 ? <p className="text-[13px] py-2" style={{ color: "var(--ink3)" }}>Nenhum embarque nos próximos 30 dias.</p> : (
            <ul className="space-y-1">
              {embarques.map((v) => (
                <li key={v.id}>
                  <button className="rel-linha w-full text-left p-2 -mx-2 rounded-lg flex items-center gap-3" onClick={() => ir({ tela: "viagem", id: v.id })}>
                    <span className="w-12 text-center flex-shrink-0">
                      <span className="block text-lg font-bold leading-none" style={{ color: "var(--rel-ink)" }}>{v.data_embarque.slice(8, 10)}</span>
                      <span className="block text-[10px] uppercase" style={{ color: "var(--ink3)" }}>
                        {new Date(v.data_embarque + "T12:00:00").toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}
                      </span>
                    </span>
                    <span className="flex-1 min-w-0 text-[13px] font-semibold truncate" style={{ color: "var(--ink)" }}>{v.titulo}</span>
                    <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{v.passageiros} pax</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export default function RelApp() {
  const { currentUser } = useQsAuth();
  // KPIs: some do menu pra quem o cargo não deixa ver (0135).
  const verKpis = usePode("relacionamento.kpis") !== false;
  const [central, recontarCentral] = useContagemSolicitacoes("relacionamento");
  const [aprovacoes, recontarAprovacoes] = useAprovacoesNovas(currentUser?.id, "relacionamento");
  // V2 (30/10, 0229): menu por papel (CX/CS/Hunter). Sem a 0229, ou desligado, = menu completo.
  const menuPapel = useMenuPorPapel(currentUser?.id ?? "");
  const [rota, setRota] = useState<Rota>(lerRota);
  // Ficha aberta pelo Quadro de cadastros: "voltar" devolve o quadro com a busca e os filtros.
  const veioDoQuadro = useRef<string | null>(null);
  useEffect(() => { if (rota.tela !== "ficha") veioDoQuadro.current = null; }, [rota.tela]);
  const [resumo, setResumo] = useState<ResumoDoMenu | null>(null);
  const [cont, setCont] = useState<Contadores | null>(null);
  const eu = currentUser?.id ?? "";

  useEffect(() => {
    const onHash = () => setRota(lerRota());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const ir = useCallback((r0: Rota) => {
    // a lista de Pacotes (sem id) mora em Viagens › Pacotes — "ver todos" do Painel e o "voltar" do cockpit caem lá
    const r: Rota = r0.tela === "exp-pacotes" && !("id" in r0 && r0.id) ? { tela: "viagens", tipo: "pacote" } : r0;
    window.location.hash = hashDe(r);
    setRota(r);
    window.scrollTo(0, 0);
  }, []);

  // Uma contagem por vez: se pedirem outra no meio (onMudou de uma tela), roda
  // UMA de novo no fim — nunca empilha.
  const emCurso = useRef(false);
  const deNovo = useRef(false);
  const ultimaContagem = useRef(0);
  const atualizar = useCallback(() => {
    if (emCurso.current) { deNovo.current = true; return; }
    const rodar = () => {
      emCurso.current = true;
      ultimaContagem.current = Date.now();
      void Promise.all([
        carregarResumoDoMenu().catch(() => null),
        contarEsperando().catch(() => null),
        contarChamadosVencidos().catch(() => null),
        contarGruposNovos().catch(() => null),
        eu ? contarDonos(eu).catch(() => null) : Promise.resolve(null),
        contarDivergenciasAbertas().catch(() => null),
      ]).then(([r, f, ac, g, d, dv]) => {
        if (r) setResumo(r);
        setCont({
          esperando: f?.esperando ?? 0, foraDoPrazo: f?.foraDoPrazo ?? 0, duplicados: r?.duplicados ?? 0,
          chamadosVencidos: ac?.chamadosVencidos ?? 0,
          gruposNovos: g?.grupos ?? 0, gruposMencao: g?.mencoes ?? 0,
          minhasViagens: d?.minhasViagens ?? 0, semDono: d?.semDono ?? 0,
          divergencias: dv?.abertas ?? 0, divergenciasAntigas: !!dv?.antigas,
        });
      }).finally(() => {
        if (deNovo.current) { deNovo.current = false; rodar(); } else emCurso.current = false;
      });
    };
    rodar();
  }, [eu]);
  // O Atendimento avisa a cada mensagem enviada: aí só recontam as 2 bolinhas
  // dele (esperando resposta e chamados vencidos), não o menu inteiro.
  const recontarAtendimento = useCallback(() => {
    void Promise.all([
      contarEsperando(),
      supabase.from("rel_chamados").select("id", { count: "exact", head: true }).neq("status", "resolvido").lt("prazo", new Date().toISOString()),
    ]).then(([f, ch]) => setCont((c) => (c ? { ...c, esperando: f.esperando, foraDoPrazo: f.foraDoPrazo, chamadosVencidos: ch.count ?? c.chamadosVencidos } : c)))
      .catch(() => undefined);
  }, []);
  // As bolinhas do menu se atualizam sozinhas — a cada 2 min, ao voltar pra aba
  // e ao voltar pro Início (22/10, desempenho). Antes eram a cada 30 s E a cada
  // troca de tela: ~1 s de banco por aba aberta. Quem muda algo numa tela
  // (juntar duplicado, concluir atendimento…) chama onMudou → atualiza na hora.
  useEffect(() => {
    atualizar();
    const t = setInterval(() => { if (!document.hidden) atualizar(); }, 120_000);
    const aoVoltar = () => { if (!document.hidden && Date.now() - ultimaContagem.current > 30_000) atualizar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", aoVoltar); };
  }, [atualizar]);
  useEffect(() => {
    // o Início mostra os números grandes: se estão com mais de 30 s, recontar
    if (rota.tela === "inicio" && Date.now() - ultimaContagem.current > 30_000) atualizar();
  }, [rota.tela, atualizar]);

  if (!currentUser) return null;
  const abrirCliente = (id: string) => ir({ tela: "ficha", id });
  const abrirViagem = (id: string) => ir({ tela: "viagem", id });
  const abrirConversa = (id: string) => ir({ tela: "atendimento", id });

  const supervisao = podeGerirRelacionamento(currentUser);
  const verTime = podeGerirTime(currentUser, "relacionamento");

  // MENU V2 (30/10, Bruno: tirar o "Mais ▸" — "ninguém vai usar"). O menu é um
  // catálogo (src/rel/menu.tsx) em grupos sempre visíveis:
  //   Início, Minhas atividades · Atendimento · Entre setores · Pós-venda ·
  //   Expedições · Carteira · Acompanhamento · Supervisão
  // Disparos, Automações, Pesquisas e Recompra viraram UM item, "Campanhas",
  // que abre a página-hub. Receitas saiu do menu (vai morar na ficha do
  // cliente); a rota #rel/exp-receitas continua abrindo.
  //
  // Menu por papel (0229): quem tem papel (CX/CS/Hunter) e não é da gestão vê
  // só os painéis do papel — se a gestão ligou. O resto fica em "Outros painéis".
  const acesso = { supervisao, verTime, verKpis };
  const filtro = supervisao ? null : filtroDoMenu(menuPapel.cfg, menuPapel.papeis);
  const sol = bolinhaDaCentral(central);
  const contagens: Contagens = {
    atendimento: { count: cont?.esperando, late: !!cont?.foraDoPrazo },
    // Grupos (15/10, 0137): vermelho quando marcaram o número com @
    grupos: { count: cont?.gruposNovos, late: !!cont?.gruposMencao, label: cont?.gruposMencao ? "Grupos  @" : undefined },
    chamados: { count: cont?.chamadosVencidos, late: true },
    solicitacoes: { count: sol.badge, late: sol.alerta },
    propostas: { count: aprovacoes || undefined },
    // Clientes: possíveis duplicados + divergências ficha × expedição (vermelho se alguma passou de 7 dias)
    clientes: { count: ((cont?.duplicados ?? 0) + (cont?.divergencias ?? 0)) || undefined, late: !!cont?.divergenciasAntigas },
  };
  // Kanban igual ao Bitrix (07/12/2026): item a mais no fim do menu; abre em tela cheia.
  const grupos = [...montarMenuRel(acesso, filtro, contagens), { label: "Negócios", items: [{ id: ITEM_KANBAN, label: "Kanban", icon: ICONE_KANBAN }] }, GRUPO_FLUXOS];
  const noMenu = new Set(itensDoMenu(acesso, filtro).map((i) => i.id));

  // A tela de detalhe acende o item da lista dela.
  const ativo: Tela = rota.tela === "ficha" ? "clientes" : rota.tela === "duplicados" || rota.tela === "cadastros" ? "clientes" : rota.tela === "exp-passageiros" ? "clientes"
    // 03/11: Inscrições e Avisos saíram do menu (moram dentro da expedição): o link antigo acende Expedições
    : rota.tela === "exp-inscricoes" || rota.tela === "exp-avisos" ? "exp-expedicoes" : rota.tela === "viagem" || rota.tela === "exp-pacotes" ? "viagens" : rota.tela === "prazo" ? "kpis" : rota.tela === "whatsapp" ? "config" : rota.tela;
  // Disparos/Automações/Pesquisas/Recompra abertos acendem "Campanhas" (se não estão soltos no menu).
  const ativoNoMenu = DENTRO_DE_CAMPANHAS.includes(ativo) && !noMenu.has(ativo) && noMenu.has("campanhas") ? "campanhas" : ativo;
  const navegar = (id: string) => (id === ITEM_KANBAN ? abrirKanban("rel") : abrirItemComoFunciona(id) ? undefined : ir({ tela: id === OUTROS_ID ? "mais" : id } as Rota));
  const deFora = itensDeFora(acesso, filtro);

  // Abas do Atendimento: Em viagem e Conversas moram na mesma tela; Grupos e Chamados são rotas.
  const trocarVisaoAtendimento = (v: "em_viagem" | "conversas" | "grupos" | "chamados") => {
    if (v === "em_viagem" || v === "conversas") { try { localStorage.setItem("rel_atend_visao", v); } catch { /* sem storage */ } }
    ir(v === "chamados" ? { tela: "chamados" } : v === "grupos" ? { tela: "grupos" } : { tela: "atendimento" });
  };

  return (
    <>
      <style>{REL_CSS}</style>
      <AppShell setor="relacionamento" groups={grupos} active={ativoNoMenu} onNavigate={navegar}
        notifications={<SinoDeAvisos />} onBeforeSwitch={limparHash}
        onSettings={() => ir({ tela: "config" })} settingsActive={ativo === "config"}>
        <div className="px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {/* telas sob demanda: enquanto o pedaço da tela baixa, o mesmo "Carregando…" das listas */}
          <Suspense fallback={<p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>}>
          {rota.tela === "inicio" &&<Inicio resumo={resumo} cont={cont} nome={currentUser.name} ir={ir} />}
          {rota.tela === "atendimento" && (
            <AtendimentoPage
              conversaId={rota.id ?? null}
              abrir={(id) => ir(id ? { tela: "atendimento", id } : { tela: "atendimento" })}
              onAbrirCliente={abrirCliente}
              onAbrirViagem={abrirViagem}
              onTrocarVisao={trocarVisaoAtendimento}
              onMudou={recontarAtendimento}
            />
          )}
          {rota.tela === "solicitacoes" && (
            <SolicitacoesPage setor="relacionamento" abrirId={rota.id ?? null} onMudou={recontarCentral}
              onAbrirId={(id) => ir(id ? { tela: "solicitacoes", id } : { tela: "solicitacoes" })}
              links={{ onAbrirViagem: abrirViagem, onAbrirCliente: abrirCliente, onAbrirConversa: abrirConversa, onAbrirProposta: (id) => ir({ tela: "propostas", id }) }} />
          )}
          {rota.tela === "propostas" && (
            <PropostasPage setor="relacionamento" abrirId={rota.id ?? null} onMudou={recontarAprovacoes}
              onAbrirId={(id) => ir(id ? { tela: "propostas", id } : { tela: "propostas" })} />
          )}
          {rota.tela === "grupos" && (
            <GruposPage grupoJid={rota.id ?? null} abrir={(jid) => ir(jid ? { tela: "grupos", id: jid } : { tela: "grupos" })} abrirConversa={abrirConversa}
              abas={<AbasAtendimento visao="grupos" trocar={trocarVisaoAtendimento} />} />
          )}
          {/* Chamados é a visão kanban DENTRO do Atendimento (13/10) */}
          {rota.tela === "chamados" && (
            <AtendimentoPage
              visao="chamados"
              conversaId={null}
              abrir={(id) => ir(id ? { tela: "atendimento", id } : { tela: "atendimento" })}
              onAbrirCliente={abrirCliente}
              onAbrirViagem={abrirViagem}
              onTrocarVisao={trocarVisaoAtendimento}
              onMudou={recontarAtendimento}
            />
          )}
          {/* Prazo de resposta saiu do Atendimento e virou parte dos KPIs; link antigo cai lá */}
          {(rota.tela === "kpis" || rota.tela === "prazo") && (verKpis ? <KpisPage /> : <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Seu cargo não vê os KPIs.</p>)}
          {rota.tela === "whatsapp" && <WhatsAppPage />}
          {/* Clientes e Arrumar cadastros: duas abas do mesmo cadastro (Bruno, 27/10) */}
          {(rota.tela === "clientes" || rota.tela === "cadastros" || rota.tela === "duplicados") && (
            <div className="mb-4">
              <Segmented label="Clientes" value={rota.tela === "clientes" ? "clientes" : "cadastros"}
                onChange={(v) => ir({ tela: v } as Rota)}
                options={[
                  { value: "clientes", label: "Clientes" },
                  { value: "cadastros", label: "Arrumar cadastros", count: ((cont?.duplicados ?? 0) + (cont?.divergencias ?? 0)) || undefined },
                ]} />
            </div>
          )}
          {rota.tela === "clientes" && <ClientesPage onAbrir={abrirCliente} />}
          {rota.tela === "quadro-cadastros" && <QuadroCadastrosPage onAbrir={(id) => { veioDoQuadro.current = id; abrirCliente(id); }} />}
          {rota.tela === "duplicados" && <ArrumarCadastrosPage abaInicial="duplicados" nDuplicados={cont?.duplicados} onAbrir={abrirCliente} onAbrirViagem={abrirViagem} onAbrirConversa={abrirConversa} onMudou={atualizar} />}
          {rota.tela === "cadastros" && <ArrumarCadastrosPage nDuplicados={cont?.duplicados} onAbrir={abrirCliente} onAbrirViagem={abrirViagem} onAbrirConversa={abrirConversa} onMudou={atualizar} />}
          {rota.tela === "ficha" && (
            <ClienteFicha key={rota.id} id={rota.id} onAbrir={abrirCliente}
              onVoltar={() => (veioDoQuadro.current === rota.id ? history.back() : ir({ tela: "clientes" }))}
              onAbrirConversa={abrirConversa} onAbrirViagem={abrirViagem}
              onAbrirExpedicao={(exp, tipo, pax) => ir({ tela: tipo === "pacote" ? "exp-pacotes" : "exp-expedicoes", id: pax ? `${exp}/passageiros/pax/${pax}` : exp })} />
          )}
          {rota.tela === "esteira" && <EsteiraPage onAbrirViagem={abrirViagem} onAbrirExpedicao={(id) => ir({ tela: "exp-expedicoes", id })} onAbrirConversa={abrirConversa} onAbrirSolicitacao={(id) => ir({ tela: "solicitacoes", id })} />}
          {rota.tela === "prioridades" && <PrioridadesPage setor="relacionamento" />}
          {rota.tela === "viagens" && <ViagensPage key="viagens" onAbrirViagem={abrirViagem} onAbrirCliente={abrirCliente} onAbrirPacoteExpedicao={(id) => ir({ tela: "exp-pacotes", id })} />}
          {/* Faxina (supervisão): a mesma lista de Viagens, com todas as filas à mostra */}
          {rota.tela === "faxina" && <ViagensPage key="faxina" faxina onAbrirViagem={abrirViagem} onAbrirCliente={abrirCliente} />}
          {/* "Outros painéis" (#rel/mais, o endereço antigo do Mais): o que ficou fora do
              menu da pessoa. Sem menu por papel, é a lista de todos os painéis. */}
          {rota.tela === "mais" && (() => {
            const lista = deFora.length ? deFora : itensDoMenu(acesso, null);
            return (
              <div className="max-w-3xl mx-auto">
                <h1 className="text-xl font-bold mb-1" style={{ color: "var(--ink)" }}>{deFora.length ? "Outros painéis" : "Todos os painéis"}</h1>
                <p className="text-[13px] mb-4" style={{ color: "var(--ink3)" }}>
                  {deFora.length ? "Não estão no seu menu porque não são do seu papel no setor, mas você pode abrir quando precisar." : "Tudo o que o Relacionamento tem. Tudo isto já está no seu menu."}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {lista.map((i) => (
                    <button key={i.id} type="button" className="rel-card p-3 text-left flex items-start gap-2"
                      style={{ color: "var(--ink)" }} onClick={() => ir({ tela: i.id } as Rota)}>
                      <span className="mt-0.5">{i.icon}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13.5px] font-semibold">{i.label}</span>
                        <span className="block text-[12px]" style={{ color: "var(--ink3)" }}>{i.dica}</span>
                      </span>
                      {!!contagens[i.id]?.count && <Etiqueta tom={contagens[i.id]?.late ? "erro" : "aviso"}>{contagens[i.id]?.count}</Etiqueta>}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {rota.tela === "campanhas" && <CampanhasPage ir={(t) => ir({ tela: t })} />}
          {rota.tela === "viagem" && (
            <ViagemPage key={rota.id} id={rota.id} onVoltar={() => ir({ tela: "viagens" })} onAbrirCliente={abrirCliente} onAbrirConversa={abrirConversa}
              onAbrirExpedicao={(exp, tipo) => ir({ tela: tipo === "pacote" ? "exp-pacotes" : "exp-expedicoes", id: exp })} />
          )}
          {rota.tela === "disparos" && <DisparosPage />}
          {rota.tela === "automacoes" && <AutomacoesPage />}
          {rota.tela === "pesquisas" && <PesquisasPage onAbrirCliente={abrirCliente} onAbrirViagem={abrirViagem} />}
          {rota.tela === "recompra" && <RecompraPage onAbrirCliente={abrirCliente} onAbrirOportunidade={(id) => ir({ tela: "vendas", id })} />}
          {rota.tela === "vendas" && !rota.id && <div className="mb-4"><VendasComPendencia compacto /></div>}
          {rota.tela === "vendas" && (
            <PipelinePage abrirId={rota.id ?? null} onAbrirId={(id) => ir(id ? { tela: "vendas", id } : { tela: "vendas" })}
              onAbrirCliente={abrirCliente} onAbrirViagem={abrirViagem} onAbrirProposta={(id) => ir({ tela: "propostas", id })} />
          )}
          {rota.tela === "config" && <ConfigPage onAbrirWhatsApp={() => ir({ tela: "whatsapp" })} />}
          {rota.tela === "equipe" && <EquipePage />}
          {ehRelExp(rota.tela) && (
            <Suspense fallback={null}>
              <ExpedicoesArea setorRelacionamento tela={REL_EXP[rota.tela]} caminho={"id" in rota ? rota.id : undefined}
                ir={(tela, id) => {
                  const rel = (Object.keys(REL_EXP) as TelaRelExp[]).find((k) => REL_EXP[k] === tela);
                  if (rel) ir({ tela: rel, id });
                }} />
            </Suspense>
          )}
          {rota.tela === "modelos" && (supervisao ? <ModelosPage /> : (
            <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Modelos de mensagem são cuidados pela supervisão do Relacionamento.</p>
          ))}
          {rota.tela === "agenda" && <AgendaPage onAbrirCliente={(id) => ir({ tela: "ficha", id })} onAbrirViagem={(id) => ir({ tela: "viagem", id })} onAbrirConversa={(id) => ir({ tela: "atendimento", id })} />}
          </Suspense>
        </div>
      </AppShell>
    </>
  );
}
