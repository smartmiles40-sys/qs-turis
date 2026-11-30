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
// -----------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useQsAuth } from "@/contexts/QsAuthContext";
import CascaDeArea, { ICONES_AREA, hashDaArea, lerHashDaArea, type GrupoDoMenu } from "@/area/CascaDeArea";
import EquipePage from "@/rel/equipe/EquipePage";
import { podeGerirTime } from "@/rel/equipe/permissao";
import { REL_CSS } from "@/rel/ui";
import SolicitacoesPage from "@/solicitacoes/SolicitacoesPage";
import { bolinhaDaCentral, useContagemSolicitacoes } from "@/solicitacoes/useContagem";
import PropostasPage from "@/propostas/PropostasPage";
import { useAprovacoesNovas } from "@/propostas/lib";
import { SELO_PROPOSTAS } from "@/propostas/disponivel";
import { TELAS_EXP, type TelaExp } from "@/expedicoes/contexto";
import { grupoExpedicoes } from "@/expedicoes/menu";
import { useContagensExp } from "@/expedicoes/useContagensExp";
import { useContagemSaude } from "@/expedicoes/useContagemSaude";
import { useVendasSemRevisao } from "./useVendasSemRevisao";
import { useContagemDivergencias } from "@/clientes/useContagemDivergencias";

const ExpedicoesArea = lazy(() => import("@/expedicoes/ExpedicoesArea"));
// 23/10 (cadastro único): a ficha do cliente é a MESMA do Relacionamento (0172/0173).
const ClientesPage = lazy(() => import("@/rel/clientes/ClientesPage"));
const ClienteFicha = lazy(() => import("@/rel/clientes/ClienteFicha"));
const FilaDivergencias = lazy(() => import("@/clientes/FilaDivergencias"));
// 28/10 (0214): Ops sobe venda "sem pipeline, só subir a venda" + abre vaga nas expedições.
const SubirVendaOps = lazy(() => import("@/venda/SubirVendaOps"));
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
const TELAS = ["inicio", "solicitacoes", "subir-venda", "revisar-vendas", "cancelamentos", "propostas", "equipe", "fichas", "ficha", "arrumar", "viagem", "prioridades", ...TELAS_EXP] as const;
type Tela = (typeof TELAS)[number];
const ehExp = (t: string): t is TelaExp => (TELAS_EXP as readonly string[]).includes(t);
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
  const contSaude = useContagemSaude(); // 30/10: selo do "Saúde · médico"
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
  const grupos: GrupoDoMenu[] = [
    { id: "demandas", rotulo: "Demandas", icone: ICONES_AREA.pedidos, itens: [
      { id: "solicitacoes", rotulo: "Solicitações", ...bolinhaDaCentral(central) },
      { id: "subir-venda", rotulo: "Subir venda" },
      { id: "revisar-vendas", rotulo: "Vendas para revisar", badge: semRevisao || undefined },
      { id: "cancelamentos", rotulo: "Cancelamentos" },
      { id: "propostas", rotulo: "Propostas", badge: aprovacoes || undefined, selo: SELO_PROPOSTAS },
      // 16/11 (Bruno, limpeza): "Prioridades" saiu do menu (0 desde sempre); #ops/prioridades segue abrindo.
    ] },
    grupoExpedicoes({ ...contExp, saude: contSaude }),
    { id: "clientes-ops", rotulo: "Carteira", icone: ICONES_AREA.lista, itens: [
      { id: "fichas", rotulo: "Clientes" },
      // 16/11 (Bruno, limpeza): "Arrumar cadastros" saiu do menu (112 abertas, 1 resolvida); #ops/arrumar segue abrindo.
    ] },
    { id: "time", rotulo: "Gestão", icone: ICONES_AREA.equipe, itens: [
      ...(podeGerirTime(currentUser, "operacional") ? [{ id: "equipe", rotulo: "Time" }] : []),
      { id: "exp-config", rotulo: "Acesso às Expedições" },
    ] },
  ];

  return (
    <CascaDeArea setor="operacional" nome="Operações" subtitulo="expedições e embarques" css={OPS_CSS}
      grupos={grupos} inicioId="exp-inicio" ativo={rota.tela === "inicio" ? "solicitacoes" : rota.tela === "ficha" || rota.tela === "passageiros" || rota.tela === "clientes" || rota.tela === "acessos-amigo" ? "fichas" : rota.tela === "viagem" ? "pacotes" : rota.tela} onIr={(t) => ir({ tela: t as Tela })} chaveMenu="qs_ops_menu_aberto">
      {(rota.tela === "inicio" || rota.tela === "solicitacoes") && (
        <SolicitacoesPage setor="operacional" abrirId={rota.id ?? null} onMudou={recontar}
          onAbrirId={(id) => ir(id ? { tela: "solicitacoes", id } : { tela: "solicitacoes" })}
          links={{ onAbrirProposta: (id) => ir({ tela: "propostas", id }) }} />
      )}
      {rota.tela === "propostas" && (
        <PropostasPage setor="operacional" abrirId={rota.id ?? null} onMudou={recontarAprovacoes}
          onAbrirId={(id) => ir(id ? { tela: "propostas", id } : { tela: "propostas" })} />
      )}
      {rota.tela === "subir-venda" && <Suspense fallback={null}><SubirVendaOps /></Suspense>}
      {rota.tela === "cancelamentos" && <Suspense fallback={null}><CancelamentosPage area="operacional" podeDecidir={false} /></Suspense>}
      {rota.tela === "revisar-vendas" && (
        <Suspense fallback={null}>
          <VendasParaRevisar onMudou={() => setVersaoRevisao((v) => v + 1)}
            onAbrirExpedicao={(exp, tipo) => ir({ tela: tipo === "pacote" ? "pacotes" : "expedicoes", id: `${exp}/financeiro` })} />
        </Suspense>
      )}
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
      {ehExp(rota.tela) && (
        <Suspense fallback={null}>
          <ExpedicoesArea tela={rota.tela} caminho={rota.id} ir={(tela, id) => ir({ tela, id })} />
        </Suspense>
      )}
    </CascaDeArea>
  );
}
