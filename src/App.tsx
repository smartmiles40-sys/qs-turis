import { Component, Suspense, lazy, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from "react";
import { ehErroDeArquivoSumido, recarregandoPorArquivo, refazerCacheDosArquivos } from "@/lib/versao";
import * as Sentry from "@sentry/react";
import LoginPage from "@/components/sdr/auth/LoginPage";
import { QsAuthProvider, setoresDe, useQsAuth } from "@/contexts/QsAuthContext";
import { ChatAppDockProvider } from "@/contexts/ChatAppDockContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
// Avisos na tela (0196): sino, bip, bolinha flutuante e Windows — UM provider pro
// app logado inteiro (fica por fora das cascas, pra bolinha não fechar ao trocar de área).
import AvisosProvider from "@/avisos/AvisosProvider";

// A área de Relacionamento é um app à parte (src/rel). Carrega só quando alguém
// entra por ela: quem é do Comercial não baixa nada do Relacionamento.
const RelApp = lazy(() => import("@/rel/RelApp"));
// Financeiro e Operações (0126, 14/10/2026): mesmo esquema — cada área só baixa
// quando alguém entra por ela.
const FinApp = lazy(() => import("@/fin/FinApp"));
const OpsApp = lazy(() => import("@/ops/OpsApp"));
// Marketing (0240, 30/10/2026): Orgânico + Tráfego + quadro de conteúdo. Ver src/mkt.
const MarketingApp = lazy(() => import("@/mkt/MarketingApp"));
// Área do Closer (22/10/2026): o closer cai direto nela; admin/gestor abrem pelo
// menu do Comercial (#closer). Fica dentro da porta do Comercial — ver src/closer.
const CloserApp = lazy(() => import("@/closer/CloserApp"));
// Comercial (22/10/2026, desempenho): o SDR também baixa a casca dele sob demanda —
// antes ela vinha no pedaço principal e quem é do Rel/Financeiro/Operações
// baixava o Painel do SDR inteiro (tarefas, WhatsApp, agenda) sem nunca abrir.
const SdrLayout = lazy(() => import("@/components/sdr/SdrLayout"));
import { ehHashDoCloser, podeAbrirAreaCloser } from "@/closer/lib";
// Painel de Gestão (27/10/2026): todos os setores numa tela, só admin e gestor.
// Endereço #gestao, aberto pelo seletor de setor. Ver src/gestao.
const GestaoApp = lazy(() => import("@/gestao/GestaoApp"));
import { ehHashDaGestao, podeAbrirGestao } from "@/gestao/acesso";
// Financeiro - STFV (10/12/2026): área financeira da empresa, só do dono. Ver src/fin-stfv.
const FinStfvApp = lazy(() => import("@/fin-stfv/FinStfvApp"));
import { ehHashDoFinStfv, usePodeAbrirFinStfv } from "@/fin-stfv/acesso";
// Kanban igual ao Bitrix (07/12/2026): tela cheia por cima de qualquer área,
// aberta pelo item "Kanban" do menu ou por #kanban/<funil>. Ver src/kanban.
const KanbanApp = lazy(() => import("@/kanban/KanbanApp"));
import { ehHashDoKanban } from "@/kanban/entrada";
/** Kanban aberto pela Área do Closer (#kanban…?de=closer): a casca é a do closer. */
const kanbanDoCloser = () => /[?&]de=closer(&|$)/.test(window.location.hash);
// Fluxos do QS (09/12/2026): o mapa de tudo que existe no QS, pra todos os setores. Ver src/fluxos.
const FluxosApp = lazy(() => import("@/fluxos/FluxosApp"));
import { ehHashDosFluxos } from "@/fluxos/entrada";
// Reportar para o TI (09/12/2026): botão direito em qualquer área + lista em #ti. Ver src/reporteTi.
import BotaoDireitoReporteTi from "@/reporteTi/BotaoDireito";
import { ehHashDoTi } from "@/reporteTi/entrada";
const ReportesApp = lazy(() => import("@/reporteTi/ReportesApp"));
// RH (22/12/2026): área em estruturação, só administrador por enquanto. Ver src/rh.
import { ehHashDoRh } from "@/rh/entrada";
const RhApp = lazy(() => import("@/rh/RhApp"));
// Caixa de e-mail (18/12/2026): o e-mail de cada um, em #email, pra todo mundo logado. Ver src/email.
import { ehHashDoEmail } from "@/email/entrada";
const CaixaEmailPage = lazy(() => import("@/email/CaixaEmailPage"));
import type { Setor } from "@/components/sdr/types";
import { rotaDoPortal } from "@/portal/rota";
import { SimboloAP } from "@/components/ui/Marca";

// Bolinha do QS (22/10/2026): o app do computador abre "<QS>/?bolinha=1" e
// desenha só a bolinha flutuante — nada das áreas. Ver src/bolinha.
const BolinhaApp = lazy(() => import("@/bolinha/BolinhaApp"));
const MODO_BOLINHA = (() => {
  try { return new URLSearchParams(window.location.search).get("bolinha") === "1"; } catch { return false; }
})();

/**
 * Área pelo começo do endereço (#rel/…, #fin/…, #ops/…, #mkt/…, #comercial/…, #closer/…).
 * A Bolinha do QS abre o QS no navegador já num endereço desses: sem isto, o QS
 * abriria na última área usada e o endereço de outra área não levaria a nada.
 */
function areaDoHash(): Setor | null {
  // "?ver=…" no fim do hash é estado da tela (src/lib/hashQuery.ts): "#ops?ver=lista" ainda é o Operações
  const p = window.location.hash.replace(/^#\/?/, "").split("?")[0].split("/")[0];
  if (p === "rel") return "relacionamento";
  if (p === "fin") return "financeiro";
  if (p === "ops") return "operacional";
  if (p === "mkt") return "marketing";
  if (p === "comercial" || p === "closer") return "comercial";
  return null;
}

// Páginas PÚBLICAS do Relacionamento (sem login): o cliente manda documentos
// e responde a pesquisa pós-viagem por um link com token. Abrem antes de
// qualquer coisa de autenticação — quem recebe o link nunca vê o login do QS.
const DocumentosPublico = lazy(() => import("@/rel/publico/DocumentosPublico"));
const PesquisaPublica = lazy(() => import("@/rel/publico/PesquisaPublica"));
// Proposta de viagem pro cliente (0156, 21/10): link + PDF, escolhe a opção.
const PropostaPublica = lazy(() => import("@/propostas/PropostaPublica"));

// Portal da agência (0395): login próprio, fora do Supabase Auth do QS.
const AgenciaApp = lazy(() => import("@/agencia/AgenciaApp"));

// Portal do Viajante (03/12): /amigo, /amigo/acesso, /lider, /inscricao — CPF + senha, fora do Supabase Auth.
const PortalApp = lazy(() => import("@/portal/PortalApp"));

function paginaPublica(): ReactNode | null {
  const rotaPortal = rotaDoPortal(window.location.pathname);
  if (rotaPortal) {
    return (
      <Suspense fallback={<div className="min-h-screen" style={{ background: "#09282b" }} />}>
        <PortalApp rota={rotaPortal} />
      </Suspense>
    );
  }
  if (/^#agencia(\/|$)/i.test(window.location.hash) || /^\/agencia\/?$/i.test(window.location.pathname)) {
    return (
      <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
        <AgenciaApp />
      </Suspense>
    );
  }
  const m =window.location.pathname.match(/^\/(documentos|pesquisa|proposta)\/([0-9a-f]{64})\/?$/i);
  if (!m) return null;
  const token = m[2].toLowerCase();
  const qual = m[1].toLowerCase();
  return (
    <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
      {qual === "documentos" ? <DocumentosPublico token={token} /> : qual === "pesquisa" ? <PesquisaPublica token={token} /> : <PropostaPublica token={token} />}
    </Suspense>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) {
    Sentry.captureException(error, { contexts: { react: { componentStack: info.componentStack ?? "" } } });
    // 08/12: arquivo do app sumido → tenta sozinho 1x (a cada 2 min) refazer o cache e recarregar.
    if (ehErroDeArquivoSumido(error)) {
      try {
        const ult = Number(sessionStorage.getItem("qs_chunk_boundary") ?? 0);
        if (Date.now() - ult > 120_000) {
          sessionStorage.setItem("qs_chunk_boundary", String(Date.now()));
          void refazerCacheDosArquivos(error).finally(() => window.location.reload());
        }
      } catch { /* sem storage: fica o botão */ }
    }
  }
  render() {
    if (this.state.error && recarregandoPorArquivo()) {
      return <div style={{ padding: 40, fontFamily: "sans-serif", color: "var(--muted)" }}>Atualizando o Agente Pro…</div>;
    }
    if (this.state.error) {
      return (
        <div style={{ padding: 40, fontFamily: "sans-serif" }}>
          <h2 style={{ color: "#DC2626" }}>Erro no Agente Pro</h2>
          <pre style={{ background: "var(--err-bg)", padding: 16, borderRadius: 8, fontSize: 13, whiteSpace: "pre-wrap" }}>
            {this.state.error.message}{"\n\n"}{this.state.error.stack}
          </pre>
          <button onClick={() => {
            // 08/12: arquivo do app sumido (deploy no meio) → pede de novo ao servidor e recarrega.
            const e = this.state.error;
            if (ehErroDeArquivoSumido(e)) { void refazerCacheDosArquivos(e).finally(() => window.location.reload()); return; }
            this.setState({ error: null });
          }} style={{ marginTop: 16, padding: "8px 20px", background: "rgb(var(--marca-rgb))", color: "#fff", border: "none", borderRadius: 8, cursor: "pointer" }}>
            Tentar novamente
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const { isAuthenticated, loading, bootFalhou, area, currentUser, trocarArea } = useQsAuth();
  // Gestão abre a Área do Closer pelo endereço #closer (o closer cai nela sempre).
  const [hashCloser, setHashCloser] = useState(ehHashDoCloser);
  const [hashGestao, setHashGestao] = useState(ehHashDaGestao);
  const [hashKanban, setHashKanban] = useState(ehHashDoKanban);
  const [hashFluxos, setHashFluxos] = useState(ehHashDosFluxos);
  const [hashTi, setHashTi] = useState(ehHashDoTi);
  const [hashRh, setHashRh] = useState(ehHashDoRh);
  const [hashEmail, setHashEmail] = useState(ehHashDoEmail);
  const [hashFinStfv, setHashFinStfv] = useState(ehHashDoFinStfv);
  const podeFinStfv = usePodeAbrirFinStfv(currentUser?.email);
  useEffect(() => {
    const on = () => { setHashCloser(ehHashDoCloser()); setHashGestao(ehHashDaGestao()); setHashKanban(ehHashDoKanban()); setHashFluxos(ehHashDosFluxos()); setHashTi(ehHashDoTi()); setHashRh(ehHashDoRh()); setHashEmail(ehHashDoEmail()); setHashFinStfv(ehHashDoFinStfv()); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // Endereço de outra área da pessoa (link aberto pela Bolinha do QS): troca de área.
  // Só ao ABRIR o QS e quando o endereço MUDA — nunca quando a pessoa troca de área
  // pelo menu (o endereço antigo ainda está lá e a puxaria de volta).
  const areaRef = useRef(area);
  areaRef.current = area;
  const trocarRef = useRef(trocarArea);
  trocarRef.current = trocarArea;
  const userIdHash = currentUser?.id ?? null;
  useEffect(() => {
    if (!currentUser) return;
    const on = () => {
      const alvo = areaDoHash();
      if (alvo && alvo !== areaRef.current && setoresDe(currentUser).includes(alvo)) trocarRef.current(alvo);
    };
    on();
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userIdHash]);

  // ── O SERVIDOR NÃO RESPONDEU ──────────────────────────────────────────────
  // Em 20/08 o gateway do Supabase ficou inalcançável da rede do escritório por
  // alguns minutos. O QS estava no ar, o banco também — mas o app não sabia
  // dizer isso: ficava em "Carregando..." pra sempre. O time entendeu como "o
  // QS quebrou", e não havia nem um botão pra tentar de novo.
  //
  // Aqui a falha vira uma frase e um botão. Não conserta a rede; conserta o
  // não-saber — que é o que faz alguém ficar 40 minutos olhando pra tela.
  if (bootFalhou && !isAuthenticated) {
    return (
      <div className="min-h-screen flex items-center justify-center px-6" style={{ background: "var(--bg)" }}>
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          <SimboloAP tam={44} />
          <p className="text-base font-semibold" style={{ color: "var(--ink)" }}>
            Não consegui falar com o servidor
          </p>
          <p className="text-sm leading-snug" style={{ color: "var(--ink3)" }}>
            Sua conta está certa e nada foi perdido — é a conexão com o banco de dados que não
            respondeu. Costuma ser a internet do escritório. Tente de novo em alguns instantes.
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-1 px-4 py-2 rounded-lg text-sm font-bold text-white"
            style={{ background: "rgb(var(--marca-rgb))" }}
          >
            Tentar de novo
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "var(--bg)" }}>
        <div className="flex flex-col items-center gap-3">
          <SimboloAP tam={44} className="animate-pulse" />
          <p className="text-sm text-gray-400">Carregando...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  return <AvisosProvider>{areaLogada()}<BotaoDireitoReporteTi /></AvisosProvider>;

  function areaLogada() {
    // Caixa de e-mail: todo mundo logado; cada um vê só o próprio (RLS + api/email.js).
    if (hashEmail) {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <CaixaEmailPage />
        </Suspense>
      );
    }
    // Fluxos do QS: todo mundo logado vê (é documentação, sem dado de cliente).
    if (hashTi) {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <ReportesApp />
        </Suspense>
      );
    }
    if (hashRh && currentUser?.role === "admin") {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <RhApp />
        </Suspense>
      );
    }
    if (hashFluxos) {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <FluxosApp />
        </Suspense>
      );
    }
    // Kanban (14/12): abre DENTRO da casca da área de onde veio (o AppShell troca as
    // telas pelo quadro quando o endereço é #kanban), com o menu lateral à vista.
    if (hashFinStfv && podeFinStfv) {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <FinStfvApp />
        </Suspense>
      );
    }
    if (hashGestao && podeAbrirGestao(currentUser)) {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <GestaoApp />
        </Suspense>
      );
    }

    if (area === "relacionamento" || area === "financeiro" || area === "operacional" || area === "marketing") {
      return (
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          {area === "relacionamento" ? <RelApp /> : area === "financeiro" ? <FinApp /> : area === "marketing" ? <MarketingApp /> : <OpsApp />}
        </Suspense>
      );
    }

    if (currentUser && (currentUser.role === "closer" || ((hashCloser || (hashKanban && kanbanDoCloser())) && podeAbrirAreaCloser(currentUser)))) {
      return (
        <ChatAppDockProvider>
          <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
            <CloserApp />
          </Suspense>
        </ChatAppDockProvider>
      );
    }

    return (
      <ChatAppDockProvider>
        <Suspense fallback={<div className="min-h-screen" style={{ background: "var(--bg)" }} />}>
          <SdrLayout />
        </Suspense>
      </ChatAppDockProvider>
    );
  }
}

// Vitrine dos componentes do redesign (/dev/ui): só no `vite dev`. O `if` com
// import.meta.env.DEV some do build de produção junto com o import.
const DevUiPage = import.meta.env.DEV ? lazy(() => import("@/components/ui/DevUiPage")) : null;

export default function App() {
  if (DevUiPage && window.location.pathname === "/dev/ui") {
    return <ThemeProvider><Suspense fallback={null}><DevUiPage /></Suspense></ThemeProvider>;
  }
  // Kanban em DEMONSTRAÇÃO (só `vite dev`, ?kanbanDemo=1): dados falsos, sem login
  // e sem banco — pra ver a tela antes das tabelas kb_* existirem. Some do build.
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("kanbanDemo") === "1") {
    return (
      <ThemeProvider>
        <Suspense fallback={null}>
          <KanbanApp usuario={{ id: "u4", name: "Admin (demonstração)", role: "admin", setores: null }} />
        </Suspense>
      </ThemeProvider>
    );
  }
  // Fluxos em DEMONSTRAÇÃO (só `vite dev`, ?fluxosDemo=1): sem login, pra conferir o desenho. Some do build.
  if (import.meta.env.DEV && new URLSearchParams(window.location.search).get("fluxosDemo") === "1") {
    return <ThemeProvider><Suspense fallback={null}><FluxosApp /></Suspense></ThemeProvider>;
  }
  const publica = paginaPublica();
  if (publica) return <ErrorBoundary>{publica}</ErrorBoundary>;
  // Bolinha: sem ThemeProvider (é sempre clara) e sem as áreas; o login é o dela.
  if (MODO_BOLINHA) {
    return (
      <ErrorBoundary>
        <QsAuthProvider>
          <Suspense fallback={null}>
            <BolinhaApp />
          </Suspense>
        </QsAuthProvider>
      </ErrorBoundary>
    );
  }
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QsAuthProvider>
          <AppContent />
        </QsAuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
