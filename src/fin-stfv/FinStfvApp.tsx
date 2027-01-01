// src/fin-stfv/FinStfvApp.tsx
// -----------------------------------------------------------------------------
// FINANCEIRO - STFV — área financeira da empresa, só do dono e do financeiro.
// Espelha o Conta Azul (mapa de 10/12/2026). Endereço #financeiro-stfv/<tela>.
//
// Duas travas: (1) o menu só aparece para os e-mails de ./acesso; (2) os dados
// ficam no banco PRÓPRIO (./db), com login separado e RLS — quem administra o
// QS não lê nada dali.
// -----------------------------------------------------------------------------
import { Suspense, lazy, useCallback, useEffect, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQsAuth } from "@/contexts/QsAuthContext";
import AppShell from "@/components/ui/AppShell";
import { Page, PageHeader } from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import SinoDeAvisos from "@/avisos/SinoDeAvisos";
import { comercialDividido } from "@/area/CascaDeArea";
import { sairDoFinStfv } from "./acesso";
import { fin } from "./db";
import { Botao, CadastrosProvider, Campo, Entrada, Modal, STFV_CSS, msgErro } from "./comp";
import VisaoGeral from "./VisaoGeral";
import ContasPage from "./ContasPage";
import ExtratoPage from "./ExtratoPage";
import CompetenciaPage from "./CompetenciaPage";
import ConciliacaoPage from "./ConciliacaoPage";
import MovimentacoesBanco from "./MovimentacoesBanco";
import ConferenciaVendas, { contarVendasAConferir } from "./ConferenciaVendas";
import ReceberConsulta from "./ReceberConsulta";
import ComprasCartaoPage from "./ComprasCartaoPage";
import PedidosCartaoPage, { contarPedidosCartao } from "./PedidosCartaoPage";
import FiscalPage from "./FiscalPage";
import DreModelosPage from "./DreModelosPage";
import { FluxoCaixaPage, InadimplentesPage } from "./RelatoriosPages";
import { ANALISES, AnalisePage, DrePage, RELATORIOS, RelatoriosHub } from "./AnalisesPages";
import QuadroPagamentos, { contarPagamentosPendentes } from "@/solicitacoes/QuadroPagamentos";
// 22/12: solicitação de pagamento ligada ao Contas a pagar (provisionar/pagar lança aqui).
import { LigacaoCtx } from "@/solicitacoes/ligacaoContasPagar";
import { ligacaoContasPagar } from "./ligacaoSolicitacao";
import AtendimentosPage, { FaixaDoAtendimento } from "@/fin/atendimentos/AtendimentosPage";
import { supabase } from "@/lib/supabase";
import { bolinhaDaCentral, useContagemSolicitacoes } from "@/solicitacoes/useContagem";
import { ICONE_KANBAN, ITEM_KANBAN, abrirKanban } from "@/kanban/entrada";
import { CategoriasPage, CentrosCustoPage, ContasFinanceirasPage, HistoricoPage, PessoasPage } from "./CadastrosPages";

// 17/12: o grupo Atendimento veio do Financeiro antigo (src/fin). São as MESMAS telas e os
// mesmos dados do banco do QS (fin_atendimentos, rel_wa_fila): nada foi copiado para o
// banco próprio do financeiro, e nada do financeiro sai para o QS.
const AtendimentoPage = lazy(() => import("@/rel/atendimento/AtendimentoPage"));
const AcessosDono = lazy(() => import("@/components/sdr/settings/AcessosDono"));
const ModelosPage = lazy(() => import("@/fin/modelos/ModelosPage"));
// 01/01/2027 (Everton): a Central de Solicitações das outras áreas ficava só no Financeiro antigo (#fin),
// que o time não abre mais: pedido esquecido. Agora fica aqui também (mesma tela e dados do QS).
const SolicitacoesPage = lazy(() => import("@/solicitacoes/SolicitacoesPage"));
// telas na moldura da casca antiga (sem o cabeçalho do financeiro): elas trazem o próprio
const TELAS_ATENDIMENTO = ["atendimentos", "conversas", "modelos", "solicitacoes"];
// Papel "receber" (17/12): só Atendimento, Kanban, Contas a receber (consulta) e Conferência.
// Isto só monta o menu; quem nega os outros dados é o RLS do banco do financeiro.
const TELAS_RECEBER = [...TELAS_ATENDIMENTO, "receber", "conferencia"];
type Papel = "dono" | "financeiro" | "receber";

const TELAS: Record<string, { titulo: string; sub: string }> = {
  inicio: { titulo: "Visão geral", sub: "A receber, a pagar e saldo das contas." },
  pagar: { titulo: "Contas a pagar", sub: "Despesas por data de vencimento." },
  receber: { titulo: "Contas a receber", sub: "Receitas por data de vencimento." },
  extrato: { titulo: "Extrato de movimentações", sub: "Receitas, despesas e transferências numa lista só." },
  competencia: { titulo: "Visão de competência", sub: "Cada lançamento pela data de competência, com o valor total." },
  fluxo: { titulo: "Fluxo de caixa", sub: "Diário e mensal, previsto × realizado." },
  dre: { titulo: "DRE Gerencial", sub: "Resultado pela data de competência." },
  resultado: { titulo: "DRE: competência e caixa", sub: "Competência: venda pelo mês da venda, custo e imposto pela margem média de cada produto, despesas pelo mês. Caixa: pela data do pagamento." },
  relatorios: { titulo: "Relatórios", sub: "DRE, fluxo de caixa, visão de caixa e análises financeiras." },
  ...Object.fromEntries(RELATORIOS.flatMap((g) => g.itens).filter((i) => i.id.startsWith("dre-") || i.id.startsWith("rel-")).map((i) => [i.id, { titulo: i.nome, sub: "" }])),
  inadimplentes: { titulo: "Inadimplentes", sub: "Contas a receber vencidas e não recebidas, por cliente." },
  solicitacoes: { titulo: "Solicitações", sub: "Pedidos das outras áreas para o Financeiro." },
  pagamentos: { titulo: "Solicitações de pagamento", sub: "Pedidos do Operacional e dos outros setores: assuma, pague com comprovante ou provisione." },
  conferencia: { titulo: "Conferência de vendas", sub: "Toda venda nova do Comercial, Relacionamento e Operacional: valor, links/Pix e se o dinheiro caiu." },
  "pedidos-cartao": { titulo: "Pedidos de cartão", sub: "Cartão virtual que as áreas pedem no Card da venda para pagar fornecedor: cole o cartão e libere." },
  cartao: { titulo: "Compras no cartão", sub: "Tudo o que os setores gastaram no cartão da empresa: cartão, centro de custo e venda. Confira ou marque divergência." },
  conciliacao: { titulo: "Conciliação bancária", sub: "Importe o extrato .OFX e concilie com os lançamentos." },
  movimentacoes: { titulo: "Extrato de movimentações", sub: "Por banco, dia a dia: o que está lançado no sistema × o que mexeu no extrato. Concilie, edite ou exclua pela linha." },
  contas: { titulo: "Contas financeiras", sub: "Bancos, aplicações e cartões, com saldo." },
  categorias: { titulo: "Categorias financeiras", sub: "Plano de contas." },
  centros: { titulo: "Centros de custo", sub: "" },
  clientes: { titulo: "Clientes", sub: "" },
  fornecedores: { titulo: "Fornecedores", sub: "" },
  atendimentos: { titulo: "Atendimentos", sub: "" },
  conversas: { titulo: "Conversas (WhatsApp)", sub: "" },
  modelos: { titulo: "Modelos de mensagem", sub: "" },
  acessos: { titulo: "Acessos por módulo", sub: "Crie usuário e senha e escolha o que cada pessoa abre." },
  fiscal: { titulo: "Fiscal", sub: "Reforma tributária (2027): antecipação por parcela, acerto no fornecimento e lastro dos repasses." },
  historico: { titulo: "Histórico", sub: "Quem fez o quê, e quando." },
};

function telaDoHash(): string {
  const t = window.location.hash.replace(/^#\/?financeiro-stfv\/?/, "").split(/[/?]/)[0];
  return TELAS[t] ? t : "inicio";
}
/** "#financeiro-stfv/conversas/<id>" → o <id> (só o Atendimento usa). */
function idDoHash(): string | null {
  if (!/^#\/?financeiro-stfv\//.test(window.location.hash)) return null;
  const id = window.location.hash.replace(/^#\/?financeiro-stfv\/?/, "").split("?")[0].split("/")[1];
  return id ? decodeURIComponent(id) : null;
}

export default function FinStfvApp() {
  const { currentUser, area } = useQsAuth();
  const [telaPedida, setTela] = useState(telaDoHash);
  const [idAberto, setIdAberto] = useState(idDoHash);
  const [sessao, setSessao] = useState<Session | null | undefined>(undefined);
  /** null = conferindo; "" = sem acesso. */
  const [papel, setPapel] = useState<Papel | "" | null>(null);
  const membro = papel === null ? null : papel !== "";
  const soReceber = papel === "receber";
  const tela = soReceber && !TELAS_RECEBER.includes(telaPedida) ? "receber" : (telaPedida === "acessos" || telaPedida === "fiscal") && papel !== "dono" ? "inicio" : telaPedida;
  const [trocarSenha, setTrocarSenha] = useState(false);

  useEffect(() => {
    const on = () => { setTela(telaDoHash()); setIdAberto(idDoHash()); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    fin.auth.getSession().then(({ data }) => setSessao(data.session));
    const { data } = fin.auth.onAuthStateChange((_e, s) => setSessao(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!sessao) { setPapel(null); return; }
    fin.rpc("stfv_papel").then(({ data }) => setPapel((data as Papel | null) ?? ""));
  }, [sessao]);

  const ir = (t: string, id?: string | null) => { window.location.hash = `#financeiro-stfv/${t}${id ? `/${encodeURIComponent(id)}` : ""}`; };
  const item = (id: string, label: string, icon: JSX.Element, count?: number) => ({ id, label, icon, ...(count ? { count, late: true } : {}) });
  // 15/12: bolinha com o que está pendente pro Financeiro (pedidos de pagamento novos/em andamento).
  const [pendPag, setPendPag] = useState(0);
  const [pendConf, setPendConf] = useState(0);
  const [pendCartao, setPendCartao] = useState(0);
  const [central, recontarCentral] = useContagemSolicitacoes("financeiro");
  const bolaCentral = bolinhaDaCentral(central);
  useEffect(() => {
    if (!sessao || membro !== true) return;
    let vivo = true;
    const contar = () => {
      if (!soReceber) contarPagamentosPendentes().then((n) => { if (vivo) setPendPag(n); }).catch(() => undefined);
      if (!soReceber) contarPedidosCartao().then((n) => { if (vivo) setPendCartao(n); }).catch(() => undefined);
      contarVendasAConferir().then((n) => { if (vivo) setPendConf(n); }).catch(() => undefined);
    };
    void contar(); const t = setInterval(contar, 60_000);
    return () => { vivo = false; clearInterval(t); };
  }, [tela, sessao, membro, soReceber]);
  // Bolinhas do Atendimento: clientes sem dono e conversas esperando resposta (as mesmas do Financeiro antigo).
  const [atend, setAtend] = useState({ novos: 0, esperando: 0 });
  const contarAtend = useCallback(async () => {
    const [a, c] = await Promise.all([
      supabase.from("fin_atendimentos").select("id", { count: "exact", head: true }).eq("status", "novo"),
      supabase.from("rel_wa_fila").select("id", { count: "exact", head: true }).eq("setor", "financeiro").not("aguardando_desde", "is", null),
    ]);
    setAtend((v) => ({ novos: a.error ? v.novos : a.count ?? 0, esperando: c.error ? v.esperando : c.count ?? 0 }));
  }, []);
  useEffect(() => {
    if (!sessao || membro !== true) return;
    void contarAtend();
    const t = setInterval(() => { if (!document.hidden) void contarAtend(); }, 30_000);
    return () => clearInterval(t);
  }, [tela, sessao, membro, contarAtend]);
  const itemCentral = { label: "Gestão", items: [{ id: "solicitacoes", label: "Solicitações", icon: Icon.inbox, ...(bolaCentral.badge ? { count: bolaCentral.badge, late: bolaCentral.alerta } : {}) }] };
  const gruposReceber = [
    { label: "Atendimento", items: [item("atendimentos", "Atendimentos", Icon.inbox, atend.novos), item("conversas", "Conversas (WhatsApp)", Icon.chat, atend.esperando),
      item("modelos", "Modelos de mensagem", Icon.modelo)] },
    { label: "Negócios", items: [{ id: ITEM_KANBAN, label: "Kanban", icon: ICONE_KANBAN }] },
    itemCentral,
    { label: "Recebimentos", items: [item("receber", "Contas a receber", Icon.dinheiro), item("conferencia", "Conferência de vendas", Icon.check, pendConf)] },
  ];
  const groups = soReceber ? gruposReceber : [
    { items: [item("inicio", "Visão geral", Icon.inicio)] },
    { label: "Atendimento", items: [item("atendimentos", "Atendimentos", Icon.inbox, atend.novos), item("conversas", "Conversas (WhatsApp)", Icon.chat, atend.esperando),
      item("modelos", "Modelos de mensagem", Icon.modelo)] },
    // Kanban dos negócios (vendas de cada área): o mesmo quadro das outras áreas, aberto dentro desta casca.
    { label: "Negócios", items: [{ id: ITEM_KANBAN, label: "Kanban", icon: ICONE_KANBAN }] },
    itemCentral,
    { label: "Financeiro", items: [item("pagar", "Contas a pagar", Icon.pagamento), item("receber", "Contas a receber", Icon.dinheiro),
      item("extrato", "Extrato de movimentações", Icon.doc), item("competencia", "Visão de competência", Icon.grafico), item("inadimplentes", "Inadimplentes", Icon.alerta), item("conciliacao", "Conciliação bancária", Icon.check), item("pagamentos", "Solicitações de pagamento", Icon.pagamento, pendPag), item("conferencia", "Conferência de vendas", Icon.check, pendConf), item("pedidos-cartao", "Pedidos de cartão", Icon.carteira, pendCartao), item("cartao", "Compras no cartão", Icon.carteira)] },
    { label: "Relatórios", items: [item("relatorios", "Relatórios", Icon.doc), item("fluxo", "Fluxo de caixa", Icon.kpi), item("dre", "DRE Gerencial", Icon.grafico), item("resultado", "DRE: competência e caixa", Icon.grafico)] },
    ...(papel === "dono" ? [{ label: "Fiscal", items: [item("fiscal", "Fiscal (reforma 2027)", Icon.doc)] }] : []),
    { label: "Cadastros", items: [item("contas", "Contas financeiras", Icon.carteira), item("categorias", "Categorias financeiras", Icon.funil),
      item("centros", "Centros de custo", Icon.mapa), item("clientes", "Clientes", Icon.cliente), item("fornecedores", "Fornecedores", Icon.fornecedor)] },
    { label: "Controle", items: [item("historico", "Histórico", Icon.doc), ...(papel === "dono" ? [item("acessos", "Acessos por módulo", Icon.cadeado)] : [])] },
  ];
  const logado = !!sessao && membro === true;
  const userActions = logado ? [
    { id: "senha-fin", label: "Trocar senha do financeiro", onClick: () => setTrocarSenha(true) },
    { id: "sair-fin", label: "Sair do financeiro", onClick: () => { void fin.auth.signOut(); } },
  ] : [];
  const info = TELAS[tela];

  return (
    <AppShell setor={area} naFinStfv groups={logado ? groups : [{ items: [item("inicio", "Entrar", Icon.cadeado)] }]}
      active={logado ? (/^(rel-|dre-)/.test(tela) ? "relatorios" : tela === "movimentacoes" ? "extrato" : tela) : "inicio"} onNavigate={(id) => (!logado ? undefined : id === ITEM_KANBAN ? abrirKanban("stfv") : ir(id))} notifications={<SinoDeAvisos />}
      userActions={userActions} comercial={comercialDividido(currentUser, "sdr")} onBeforeSwitch={sairDoFinStfv}>
      <style>{STFV_CSS}</style>
      {logado && TELAS_ATENDIMENTO.includes(tela) ? (
        // Mesma moldura da casca antiga: a tela de conversas calcula a altura contando com ela.
        <div className="qs-area-conteudo px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          <Suspense fallback={<p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>}>
            {tela === "atendimentos" && (
              <AtendimentosPage abrirId={idAberto} onAbrirId={(id) => ir("atendimentos", id)} onAbrirConversa={(id) => ir("conversas", id)} />
            )}
            {tela === "conversas" && (
              <AtendimentoPage setor="financeiro" conversaId={idAberto} abrir={(id) => ir("conversas", id)} onMudou={() => void contarAtend()}
                extraCabecalho={(c, recarregar) => (
                  <FaixaDoAtendimento conversaId={c.id} onAbrir={(id) => ir("atendimentos", id)} onMudou={() => { recarregar(); void contarAtend(); }} />
                )} />
            )}
            {tela === "modelos" && <ModelosPage />}
            {tela === "solicitacoes" && (
              <SolicitacoesPage setor="financeiro" abrirId={idAberto} onMudou={recontarCentral}
                onAbrirId={(id) => ir("solicitacoes", id)} />
            )}
          </Suspense>
        </div>
      ) : (
      <Page wide>
        {sessao === undefined || (sessao && membro === null) ? <p style={{ color: "var(--ink3)" }}>Carregando…</p>
          : !sessao ? <Login />
          : !membro ? <SemAcesso email={sessao.user.email ?? ""} />
          : (
            <CadastrosProvider>
              <PageHeader title={info.titulo} crumb="Financeiro - STFV" subtitle={info.sub || undefined} />
              {tela === "inicio" && <VisaoGeral />}
              {tela === "pagar" && <ContasPage key="pagar" tipo="pagar" />}
              {tela === "receber" && (soReceber ? <ReceberConsulta /> : <ContasPage key="receber" tipo="receber" />)}
              {(tela === "extrato" || tela === "movimentacoes") && (
                <div className="mvb-abas" role="tablist" style={{ marginTop: 0 }}>
                  <button type="button" role="tab" data-on={tela === "extrato" ? "1" : undefined} onClick={() => ir("extrato")}>Todas as contas</button>
                  <button type="button" role="tab" data-on={tela === "movimentacoes" ? "1" : undefined} onClick={() => ir("movimentacoes")}>Por banco (dia a dia × extrato)</button>
                </div>
              )}
              {tela === "extrato" && <ExtratoPage />}
              {tela === "competencia" && <CompetenciaPage />}
              {tela === "fluxo" && <FluxoCaixaPage />}
              {tela === "relatorios" && <RelatoriosHub />}
              {tela === "dre" && <DrePage key="g" variante="gerencial" />}
              {tela === "resultado" && <DreModelosPage dono={papel === "dono"} />}
              {tela === "dre-avah" && <DrePage key="a" variante="avah" />}
              {tela === "dre-centros" && <DrePage key="c" variante="centros" />}
              {tela === "dre-caixa" && <DrePage key="x" variante="caixa" />}
              {tela === "dre-caixa-centros" && <DrePage key="xc" variante="caixa-centros" />}
              {ANALISES[tela] && <AnalisePage key={tela} id={tela} />}
              {tela === "inadimplentes" && <InadimplentesPage />}
              {tela === "conciliacao" && <ConciliacaoPage />}
              {tela === "movimentacoes" && <MovimentacoesBanco />}
              {tela === "conferencia" && <ConferenciaVendas podeEditarColunas={!soReceber} onMudou={() => contarVendasAConferir().then(setPendConf).catch(() => undefined)} />}
              {tela === "pedidos-cartao" && <PedidosCartaoPage onMudou={() => contarPedidosCartao().then(setPendCartao).catch(() => undefined)} />}
              {tela === "cartao" && <ComprasCartaoPage />}
              {tela === "pagamentos" && (
                <LigacaoCtx.Provider value={ligacaoContasPagar}>
                  <QuadroPagamentos onMudou={() => contarPagamentosPendentes().then(setPendPag).catch(() => undefined)} />
                </LigacaoCtx.Provider>
              )}
              {tela === "contas" && <ContasFinanceirasPage />}
              {tela === "categorias" && <CategoriasPage />}
              {tela === "centros" && <CentrosCustoPage />}
              {tela === "clientes" && <PessoasPage key="c" papel="cliente" />}
              {tela === "fornecedores" && <PessoasPage key="f" papel="fornecedor" />}
              {tela === "fiscal" && <FiscalPage />}
              {tela === "historico" && <HistoricoPage />}
              {tela === "acessos" && <Suspense fallback={<p style={{ color: "var(--ink3)" }}>Carregando…</p>}><AcessosDono semTitulo /></Suspense>}
            </CadastrosProvider>
          )}
      </Page>
      )}
      {trocarSenha && <TrocarSenha onFechar={() => setTrocarSenha(false)} />}
    </AppShell>
  );
}

function Login() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);
  async function entrar(e: FormEvent) {
    e.preventDefault();
    setEntrando(true); setErro(null);
    const { error } = await fin.auth.signInWithPassword({ email: email.trim(), password: senha });
    if (error) setErro(error.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : error.message);
    setEntrando(false);
  }
  return (
    <div style={{ maxWidth: 400, margin: "48px auto" }}>
      <PageHeader title="Financeiro - STFV" crumb="Área restrita" subtitle="Login próprio do financeiro, separado do login do QS." />
      <form onSubmit={entrar} className="rel-card" style={{ padding: 20, display: "grid", gap: 12 }}>
        {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13 }}>{erro}</p>}
        <Campo rotulo="E-mail"><Entrada type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></Campo>
        <Campo rotulo="Senha"><Entrada type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></Campo>
        <Botao variante="primario" type="submit" disabled={entrando || !email || !senha}>{entrando ? "Entrando…" : "Entrar"}</Botao>
      </form>
    </div>
  );
}

function SemAcesso({ email }: { email: string }) {
  return (
    <div style={{ maxWidth: 460, margin: "48px auto" }} className="rel-card">
      <div style={{ padding: 20 }}>
        <b>Sem acesso ao financeiro</b>
        <p style={{ fontSize: 13.5, color: "var(--ink2)", margin: "8px 0 14px" }}>O login {email} não está na lista de quem pode ver o financeiro.</p>
        <Botao onClick={() => { void fin.auth.signOut(); }}>Sair</Botao>
      </div>
    </div>
  );
}

function TrocarSenha({ onFechar }: { onFechar: () => void }) {
  const [s1, setS1] = useState("");
  const [s2, setS2] = useState("");
  const [msg, setMsg] = useState<{ t: string; ok: boolean } | null>(null);
  async function salvar() {
    if (s1.length < 10) return setMsg({ t: "Use pelo menos 10 caracteres.", ok: false });
    if (s1 !== s2) return setMsg({ t: "As senhas não são iguais.", ok: false });
    try {
      const { error } = await fin.auth.updateUser({ password: s1 });
      if (error) throw error;
      setMsg({ t: "Senha trocada.", ok: true }); setTimeout(onFechar, 1200);
    } catch (e) { setMsg({ t: msgErro(e), ok: false }); }
  }
  return (
    <Modal aberto titulo="Trocar senha do financeiro" onFechar={onFechar} largura={440}
      rodape={<><Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao><Botao variante="primario" onClick={salvar}>Salvar</Botao></>}>
      <style>{STFV_CSS}</style>
      {msg && <p role="status" style={{ color: msg.ok ? "var(--green, #15803D)" : "var(--err-ink)", fontSize: 13, marginBottom: 8 }}>{msg.t}</p>}
      <div style={{ display: "grid", gap: 12 }}>
        <Campo rotulo="Nova senha" dica="Mínimo de 10 caracteres. Não use a mesma senha do QS."><Entrada type="password" autoComplete="new-password" value={s1} onChange={(e) => setS1(e.target.value)} /></Campo>
        <Campo rotulo="Repita a nova senha"><Entrada type="password" autoComplete="new-password" value={s2} onChange={(e) => setS2(e.target.value)} /></Campo>
      </div>
    </Modal>
  );
}
