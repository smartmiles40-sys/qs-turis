// src/ops/OpsApp.tsx
// -----------------------------------------------------------------------------
// ÁREA OPERAÇÕES (0126, 14/10/2026). Porta própria no login, cor âmbar,
// endereço #ops/<tela>. O resto das telas é a Fase 6 do roadmap do QS — a base
// vai ser o sistema de Expedições (voos, passageiros, fornecedores).
//
// 20/10 (0149): a CENTRAL DE SOLICITAÇÕES é a casa de Operações — o Início abre
// direto nela ("Operações vai ficar 100% no QS, ainda mais na questão de
// demandas" — Bruno). #ops/solicitacoes/<id> abre um pedido.
//
// Pra pôr uma tela: mesmo jeito do src/fin/FinApp.tsx (TELAS → grupo → render).
// Banco: ops_tem_acesso() / ops_pode_configurar() nas policies (0126).
//
// 21/10: EXPEDIÇÕES — todas as telas internas do Sistema de Expedições vivem
// aqui (src/expedicoes/, banco 0160–0162). Grupo "Expedições" no menu.
//
// 03/12 (Bruno: "o pipeline do Operacional está fragmentado demais"):
//  - a área abre direto nas EXPEDIÇÕES em colunas por fase (#ops sem rota → a
//    Central, visão Fases). O 1º item do menu passou a ser "Expedições".
//  - menu enxuto: Expedições · Pacotes · Vendas novas · Solicitações · Clientes,
//    e embaixo "Mais" (Subir venda, Propostas, Cancelamentos) e "Gestão"
//    (Fornecedores, Time, Acesso às Expedições).
//  - "Vendas novas" junta numa tela com abas (VendasNovas.tsx) o que eram 3 itens:
//    Novas vendas (sync Bitrix), Vendas para revisar e Inscrições. A bolinha soma.
//  - "Pronto pro app", "Saúde · médico" e o Resumo (antigo Início das Expedições)
//    viraram atalhos no topo da tela de Expedições.
//  - NENHUMA rota antiga morreu: #ops/novas-vendas, #ops/revisar-vendas,
//    #ops/inscricoes abrem a aba certa; #ops/pronto-app, #ops/saude,
//    #ops/exp-inicio, #ops/solicitacoes etc. abrem as mesmas telas de antes.
// -----------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import CascaDeArea, { ICONES_AREA, hashDaArea, lerHashDaArea, type GrupoDoMenu } from "@/area/CascaDeArea";
import EquipePage from "@/rel/equipe/EquipePage";
import { podeGerirTime } from "@/rel/equipe/permissao";
import { Botao, REL_CSS } from "@/rel/ui";
import SolicitacoesPage from "@/solicitacoes/SolicitacoesPage";
import { bolinhaDaCentral, useContagemSolicitacoes } from "@/solicitacoes/useContagem";
import PropostasPage from "@/propostas/PropostasPage";
import { useAprovacoesNovas } from "@/propostas/lib";
import { SELO_PROPOSTAS } from "@/propostas/disponivel";
import { TELAS_EXP, type TelaExp } from "@/expedicoes/contexto";
import { useContagensExp } from "@/expedicoes/useContagensExp";
import { Icon } from "@/components/ui/icons";
import { useVendasSemRevisao } from "./useVendasSemRevisao";
import VendasNovas, { ABAS_VENDAS, abaInicialVendas, type AbaVendas } from "./VendasNovas";
import { useContagemDivergencias } from "@/clientes/useContagemDivergencias";

const ExpedicoesArea = lazy(() => import("@/expedicoes/ExpedicoesArea"));
// 23/10 (cadastro único): a ficha do cliente é a MESMA do Relacionamento (0172/0173).
const ClientesPage = lazy(() => import("@/rel/clientes/ClientesPage"));
const ClienteFicha = lazy(() => import("@/rel/clientes/ClienteFicha"));
const FilaDivergencias = lazy(() => import("@/clientes/FilaDivergencias"));
// 28/10 (0214): Ops sobe venda "sem pipeline, só subir a venda" + abre vaga nas expedições.
const SubirVendaOps = lazy(() => import("@/venda/SubirVendaOps"));
const PagamentosOps = lazy(() => import("./PagamentosOps"));
const ComprasCartaoSetor = lazy(() => import("@/cartao/ComprasCartaoSetor"));
// 29/10: Pacotes personalizados — a MESMA ficha da viagem do Relacionamento (só o Rel edita; o banco garante).
const ViagemPage = lazy(() => import("@/rel/viagens/ViagemPage"));
const PrioridadesPage = lazy(() => import("@/prioridades/PrioridadesPage")); // V2 (0226): pacotes prioritários
// 09/11 (0338): o Ops REVISA as vendas dos closers (nunca aprova).
const VendasParaRevisar = lazy(() => import("./VendasParaRevisar"));
const CancelamentosPage = lazy(() => import("@/cancelamento/CancelamentosPage"));

/** Cor de Operações: âmbar escuro (#B45309 com texto branco = 5:1, WCAG AA). */
const OPS_CSS = `${REL_CSS}
:root { --rel: #B45309; --rel-hover: #92400E; --rel-ink: #9A3412; --rel-soft: #FDF0E3; --ops: #B45309; }
html.dark { --rel-ink: #FDBA74; --rel-soft: rgba(251, 146, 60, .15); }
.rel-input:focus, .rel-input:focus-visible { box-shadow: 0 0 0 3px rgba(180, 83, 9, .25); }
`;

const PREFIXO = "ops";
const TELAS = ["inicio", "vendas-novas", "solicitacoes", "pagamentos", "cartao", "subir-venda", "revisar-vendas", "cancelamentos", "propostas", "equipe", "fichas", "ficha", "arrumar", "viagem", "prioridades", ...TELAS_EXP] as const;
type Tela = (typeof TELAS)[number];
const ehExp = (t: string): t is TelaExp => (TELAS_EXP as readonly string[]).includes(t);
const ehAbaVendas = (t: string): t is AbaVendas => (ABAS_VENDAS as readonly string[]).includes(t);
/** Telas que acendem "Expedições" no menu (a Central e o que virou atalho dela). */
const DA_CENTRAL = new Set(["inicio", "expedicoes", "pronto-app", "saude", "exp-inicio", "painel", "avisos", "receitas", "checklist-padrao"]);
interface Rota { tela: Tela; id?: string }

function lerRota(): Rota {
  const r = lerHashDaArea(PREFIXO);
  return (TELAS as readonly string[]).includes(r.tela) ? (r as Rota) : { tela: "inicio" };
}

export default function OpsApp() {
  const { currentUser } = useQsAuth();
  const [rota, setRota] = useState<Rota>(lerRota);
  const [central, recontar] = useContagemSolicitacoes("operacional");
  const [aprovacoes, recontarAprovacoes] = useAprovacoesNovas(currentUser?.id, "operacional");
  const contExp = useContagensExp();
  const [versaoRevisao, setVersaoRevisao] = useState(0);
  const semRevisao = useVendasSemRevisao(versaoRevisao);
  const [, recontarDivergencias] = useContagemDivergencias(); // ponte/pedidos: recontagem da tela "Arrumar cadastros" (16/11: saiu do menu, rota segue)

  useEffect(() => {
    const onHash = () => setRota(lerRota());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const ir = useCallback((r: Rota) => {
    window.location.hash = hashDaArea(PREFIXO, r);
    setRota(r);
    window.scrollTo(0, 0);
  }, []);

  if (!currentUser) return null;
  const contVendas: Record<AbaVendas, number> = { "novas-vendas": contExp.novasVendas, "revisar-vendas": semRevisao, inscricoes: contExp.inscricoes };
  const somaVendas = contVendas["novas-vendas"] + contVendas["revisar-vendas"] + contVendas.inscricoes;
  // O 1º item ("Expedições") vem da casca (inicioId). Grupo sem rótulo = continua a lista de cima.
  const grupos: GrupoDoMenu[] = [
    { id: "dia-a-dia", rotulo: "", icone: ICONES_AREA.aviao, itens: [
      { id: "pacotes", rotulo: "Pacotes", icone: Icon.mapa },
      { id: "vendas-novas", rotulo: "Vendas novas", badge: somaVendas || undefined, icone: Icon.dinheiro },
      // 16/12 (Everton): o Kanban das vendas do Operacional no topo do menu (antes só em Mais).
      { id: "subir-venda", rotulo: "Kanban de vendas", icone: Icon.mais },
      { id: "solicitacoes", rotulo: "Solicitações", ...bolinhaDaCentral(central) },
      { id: "fichas", rotulo: "Clientes" },
      // 16/11 (Bruno, limpeza): "Arrumar cadastros" e "Prioridades" saíram do menu; #ops/arrumar e #ops/prioridades seguem abrindo.
    ] },
    // 16/12 (Everton): tudo o que é com o Financeiro num grupo só.
    { id: "financeiro", rotulo: "Financeiro", icone: ICONES_AREA.dinheiro, itens: [
      // 15/12: pedir e acompanhar pagamentos ao Financeiro (no lugar de mensagem).
      { id: "pagamentos", rotulo: "Pedir pagamento", icone: Icon.dinheiro },
      // 16/12: toda compra no cartão da empresa registrada (cartão, centro de custo, venda).
      { id: "cartao", rotulo: "Compras no cartão", icone: Icon.carteira },
    ] },
    { id: "mais", rotulo: "Mais", icone: ICONES_AREA.pedidos, itens: [
      { id: "propostas", rotulo: "Propostas", badge: aprovacoes || undefined, selo: SELO_PROPOSTAS },
      { id: "cancelamentos", rotulo: "Cancelamentos", icone: Icon.alerta },
    ] },
    { id: "time", rotulo: "Gestão", icone: ICONES_AREA.equipe, itens: [
      { id: "fornecedores", rotulo: "Fornecedores" },
      ...(podeGerirTime(currentUser, "operacional") ? [{ id: "equipe", rotulo: "Time" }] : []),
      { id: "exp-config", rotulo: "Acesso às Expedições" },
      // 09/12 (Bruno): log de acesso ao Portal do Viajante voltou pro menu.
      { id: "acessos-amigo", rotulo: "Acessos ao portal" },
    ] },
  ];
  const ativo = DA_CENTRAL.has(rota.tela) ? "expedicoes"
    : ehAbaVendas(rota.tela) || rota.tela === "vendas-novas" ? "vendas-novas"
    : rota.tela === "ficha" || rota.tela === "passageiros" || rota.tela === "clientes" || rota.tela === "arrumar" ? "fichas"
    : rota.tela === "viagem" || rota.tela === "prioridades" ? "pacotes"
    : rota.tela;
  const onIr = (t: string) => ir({ tela: (t === "vendas-novas" ? abaInicialVendas(contVendas) : t) as Tela });
  // #ops/vendas-novas digitado/salvo: abre a 1ª aba com pendência.
  const abaVendas: AbaVendas | null = ehAbaVendas(rota.tela) ? rota.tela : rota.tela === "vendas-novas" ? abaInicialVendas(contVendas) : null;

  return (
    <CascaDeArea setor="operacional" nome="Operações" subtitulo="expedições e embarques" css={OPS_CSS}
      grupos={grupos} inicioId="expedicoes" rotuloInicio="Expedições" iconeInicio={Icon.aviao} ativo={ativo} onIr={onIr} chaveMenu="qs_ops_menu_aberto">
      {/* 15/12 (0516): aviso grande de vendas a revisar — some ao abrir a aba "Para revisar". */}
      {semRevisao > 0 && rota.tela !== "revisar-vendas" && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3"
          style={{ background: "var(--rel-soft)", border: "1px solid var(--rel)" }}>
          <div className="flex items-center gap-2 min-w-0">
            <span style={{ color: "var(--rel-ink)" }}>{Icon.alerta}</span>
            <span className="text-[14px] font-semibold" style={{ color: "var(--rel-ink)" }}>
              Você tem {semRevisao} {semRevisao === 1 ? "venda para revisar" : "vendas para revisar"}
            </span>
          </div>
          <Botao variante="primario" onClick={() => ir({ tela: "revisar-vendas" })}>Revisar agora</Botao>
        </div>
      )}
      {/* 03/12: #ops sem rota = Expedições em colunas por fase. */}
      {rota.tela === "inicio" && (
        <Suspense fallback={null}>
          <ExpedicoesArea tela="expedicoes" ir={(tela, id) => ir({ tela, id })} />
        </Suspense>
      )}
      {abaVendas && (
        <VendasNovas aba={abaVendas} contagens={contVendas} onAba={(a) => ir({ tela: a })}>
          {abaVendas === "revisar-vendas" ? (
            <Suspense fallback={null}>
              <VendasParaRevisar onMudou={() => setVersaoRevisao((v) => v + 1)}
                onAbrirExpedicao={(exp, tipo) => ir({ tela: tipo === "pacote" ? "pacotes" : "expedicoes", id: `${exp}/financeiro` })} />
            </Suspense>
          ) : (
            <Suspense fallback={null}>
              <ExpedicoesArea tela={abaVendas} ir={(tela, id) => ir({ tela, id })} />
            </Suspense>
          )}
        </VendasNovas>
      )}
      {rota.tela === "solicitacoes" && (
        <SolicitacoesPage setor="operacional" abrirId={rota.id ?? null} onMudou={recontar}
          onAbrirId={(id) => ir(id ? { tela: "solicitacoes", id } : { tela: "solicitacoes" })}
          links={{ onAbrirProposta: (id) => ir({ tela: "propostas", id }) }} />
      )}
      {rota.tela === "propostas" && (
        <PropostasPage setor="operacional" abrirId={rota.id ?? null} onMudou={recontarAprovacoes}
          onAbrirId={(id) => ir(id ? { tela: "propostas", id } : { tela: "propostas" })} />
      )}
      {rota.tela === "subir-venda" && <Suspense fallback={null}><SubirVendaOps /></Suspense>}
      {rota.tela === "pagamentos" && <Suspense fallback={null}><PagamentosOps /></Suspense>}
      {rota.tela === "cartao" && <Suspense fallback={null}><ComprasCartaoSetor setor="operacional" /></Suspense>}
      {rota.tela === "cancelamentos" && <Suspense fallback={null}><CancelamentosPage area="operacional" podeDecidir={false} /></Suspense>}
      {rota.tela === "prioridades" && <Suspense fallback={null}><PrioridadesPage setor="operacional" /></Suspense>}
      {rota.tela === "equipe" && <EquipePage area="operacional" />}
      {rota.tela === "fichas" && <Suspense fallback={null}><ClientesPage onAbrir={(id) => ir({ tela: "ficha", id })} /></Suspense>}
      {rota.tela === "ficha" && rota.id && (
        <Suspense fallback={null}>
          <ClienteFicha key={rota.id} id={rota.id} setor="operacional" onAbrir={(id) => ir({ tela: "ficha", id })} onVoltar={() => ir({ tela: "fichas" })}
            onAbrirViagem={(id) => ir({ tela: "viagem", id })}
            onAbrirExpedicao={(exp, tipo, pax) => ir({ tela: tipo === "pacote" ? "pacotes" : "expedicoes", id: pax ? `${exp}/passageiros/pax/${pax}` : exp })} />
        </Suspense>
      )}
      {rota.tela === "viagem" && rota.id && (
        <Suspense fallback={null}>
          <ViagemPage key={rota.id} id={rota.id} onVoltar={() => ir({ tela: "pacotes" })} onAbrirCliente={(id) => ir({ tela: "ficha", id })}
            onAbrirConversa={() => { window.location.hash = "#rel/atendimento"; }}
            onAbrirExpedicao={(exp, tipo) => ir({ tela: tipo === "pacote" ? "pacotes" : "expedicoes", id: exp })} />
        </Suspense>
      )}
      {rota.tela === "arrumar" && (
        <Suspense fallback={null}>
          <div className="max-w-4xl mx-auto space-y-4">
            <div>
              <h1 className="text-xl font-bold" style={{ color: "var(--ink)" }}>Arrumar cadastros</h1>
              <p className="text-[13px]" style={{ color: "var(--ink3)" }}>
                Onde a ficha do cliente e o passageiro da expedição discordam (CPF, passaporte, nascimento…). Escolha o que vale: a ficha e todas as viagens da pessoa ficam iguais.
              </p>
            </div>
            <FilaDivergencias onAbrirCliente={(id) => ir({ tela: "ficha", id })} onMudou={recontarDivergencias}
              onAbrirPassageiro={(exp, tipo, pax) => ir({ tela: tipo === "pacote" ? "pacotes" : "expedicoes", id: `${exp}/passageiros/pax/${pax}` })} />
          </div>
        </Suspense>
      )}
      {ehExp(rota.tela) && !ehAbaVendas(rota.tela) && (
        <Suspense fallback={null}>
          <ExpedicoesArea tela={rota.tela} caminho={rota.id} ir={(tela, id) => ir({ tela, id })} />
        </Suspense>
      )}
    </CascaDeArea>
  );
}
