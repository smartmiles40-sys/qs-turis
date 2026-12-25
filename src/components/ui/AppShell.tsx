// src/components/ui/AppShell.tsx
// -----------------------------------------------------------------------------
// A CASCA do redesign (out/2026) — uma só pros 4 setores. Ver HANDOFF.md, "Shell".
//
//   topo:    seletor de setor (substitui os botões "Ir para o …")
//   abaixo:  busca global (Ctrl K)
//   meio:    menu agrupado (rótulos em caixa alta) com contadores
//   rodapé:  notificações, modo claro/noite e o usuário (senha e sair no menu dele)
//
// Em tela estreita (< 1024px) a sidebar vira gaveta aberta por uma barra no topo.
// Quem usa só passa os grupos e reage a `onIr` — a navegação de cada setor
// continua sendo a dela (hash no Rel/Fin/Ops, estado no Comercial).
// -----------------------------------------------------------------------------
import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from "react";
import { setoresDe, useQsAuth } from "@/contexts/QsAuthContext";
import { useTheme } from "@/contexts/ThemeContext";
import { SimboloAP } from "@/components/ui/Marca";
import PainelAreas, { type OpcaoArea } from "@/components/ui/PainelAreas";
import { ICONE_AREA } from "@/components/ui/iconesArea";
import { NOME_SETOR, type Setor } from "@/components/sdr/types";
import { abrirGestao, podeAbrirGestao } from "@/gestao/acesso";
import ChangePasswordModal from "@/components/sdr/settings/ChangePasswordModal";
import { Avatar } from "./index";
import { Icon } from "./icons";
import { Neve } from "@/natal/Neve";
import { useNatal } from "@/natal/natal";
import BotaoBaixarBolinha from "@/bolinha/BaixarBolinha";
import { abrirReportesTi } from "@/reporteTi/entrada";
import { abrirRh } from "@/rh/entrada";
import { abrirFinStfv, usePodeAbrirFinStfv } from "@/fin-stfv/acesso";
import { ITEM_KANBAN, ehHashDoKanban } from "@/kanban/entrada";
import { ITEM_EMAIL, fecharEmail, useEmailAberto } from "@/email/entrada";
import "./ui.css";

// Kanban dentro da casca (14/12/2026, Everton): "quando eu clico parece que sai da
// tela do QS". Com #kanban no endereço a casca continua (menu lateral, setor, sino)
// e o quadro entra no lugar das telas. Baixa só quando alguém abre.
const KanbanApp = lazy(() => import("@/kanban/KanbanApp"));
// Meu e-mail (18/12/2026): também entra no lugar das telas, com o menu ao lado.
const CaixaEmailPage = lazy(() => import("@/email/CaixaEmailPage"));

/** Acompanha se o endereço é do Kanban. */
function useNoKanban() {
  const [no, setNo] = useState(ehHashDoKanban);
  useEffect(() => {
    const ler = () => setNo(ehHashDoKanban());
    window.addEventListener("hashchange", ler);
    return () => window.removeEventListener("hashchange", ler);
  }, []);
  return [no, setNo] as const;
}
/** Sai do endereço do Kanban sem navegar (a área assume com a tela pedida). */
function sairDoKanban() {
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export interface ShellItem {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Contador à direita (cinza). */
  count?: number;
  /** O contador representa ATRASO → vai em --danger. */
  late?: boolean;
  /** Selo à direita (ex.: "Em breve" nas Propostas, 03/11/2026). */
  selo?: string;
}
export interface ShellGroup { label?: string; items: ShellItem[] }
/** O Comercial tem duas portas, SDR e Closer (Bruno, 27/10): as duas viram
 *  opções do seletor de setor em vez de item escondido no menu. */
export interface ComercialDividido {
  atual: "sdr" | "closer";
  irSdr: () => void;
  irCloser: () => void;
}
const PORTA_COMERCIAL = {
  sdr: { nome: "Comercial · SDR", sub: "Fila, leads e reuniões" },
  closer: { nome: "Comercial · Closer", sub: "Pipeline e contratos" },
} as const;

/** Painel de Gestão (27/10): todos os setores, só admin e gestor. */
const GESTAO = { nome: "Gestão", sub: "Todos os setores", cor: "var(--text)" } as const;
/** Financeiro - STFV (10/12/2026): área financeira da empresa, só do dono. Ver src/fin-stfv. */
const FIN_STFV = { nome: "Financeiro - STFV", sub: "Área restrita", cor: "#0F766E" } as const;

export interface ShellMenuAction { id: string; label: string; icon?: ReactNode; onClick: () => void; danger?: boolean }

const SUBTITULO: Record<Setor, string> = {
  comercial: "Pré-venda e vendas",
  relacionamento: "Pós-venda",
  financeiro: "Recebimentos e pagamentos",
  operacional: "Expedições e embarques",
  marketing: "Orgânico e tráfego",
};
const COR: Record<Setor, string> = {
  comercial: "var(--sector-comercial)",
  relacionamento: "var(--sector-relacionamento)",
  financeiro: "var(--sector-financeiro)",
  operacional: "var(--sector-operacoes)",
  marketing: "var(--sector-marketing)",
};
const NOME_PAPEL: Record<string, string> = {
  admin: "Administrador", gestor: "Gestor", sdr: "SDR", closer: "Closer", marketing: "Marketing",
  relacionamento: "Relacionamento", financeiro: "Financeiro", operacional: "Operações",
};

const ROTULO_ROLE = (r?: string) => (r ? NOME_PAPEL[r] ?? r : "");

/** Fecha um popover ao clicar fora ou apertar Esc. */
function useFora(aberto: boolean, fechar: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) fechar(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [aberto, fechar]);
  return ref;
}

export default function AppShell({
  setor, groups, active, onNavigate, notifications, userActions = [], extraSectors = [], comercial,
  onBeforeSwitch: antesDeTrocar, onSettings, settingsActive, mainClassName, children, after, naGestao, naFinStfv,
}: {
  setor: Setor;
  groups: ShellGroup[];
  active: string;
  onNavigate: (id: string) => void;
  /** O sino do setor (Avisos, ou o NotificationsPanel do Comercial). */
  notifications?: ReactNode;
  /** Itens a mais no menu do usuário (Configurar telefone, bolinha…). */
  userActions?: ShellMenuAction[];
  /** Destinos extras no seletor de setor (ex.: Área do Closer). */
  extraSectors?: { id: string; label: string; sub: string; color: string; onClick: () => void }[];
  /** Quem abre as duas portas do Comercial: o seletor mostra SDR e Closer. */
  comercial?: ComercialDividido;
  /** Roda antes de trocar de setor ou sair (limpar o endereço da área). */
  onBeforeSwitch?: () => void;
  /** Engrenagem ao lado do usuário. */
  onSettings?: () => void;
  settingsActive?: boolean;
  mainClassName?: string;
  children: ReactNode;
  /** Fica fora do <main>, à direita (o dock de WhatsApp do Comercial). */
  after?: ReactNode;
  /** Painel de Gestão aberto (#gestao, 27/10): o seletor mostra "Gestão" e
   *  escolher qualquer setor — até o mesmo da `setor` — sai do painel. */
  naGestao?: boolean;
  /** Financeiro - STFV aberto (#financeiro-stfv): mesmo esquema do naGestao. */
  naFinStfv?: boolean;
}) {
  const { currentUser, trocarArea, logout } = useQsAuth();
  const { isDark, preferencia, toggleTheme } = useTheme();
  const natal = useNatal();
  const [setorAberto, setSetorAberto] = useState(false);
  const [userAberto, setUserAberto] = useState(false);
  const [gaveta, setGaveta] = useState(false);
  // 24/12 (Everton): botão discreto no topo pra esconder o menu e ganhar tela. Fica lembrado neste navegador.
  const [semMenu, setSemMenu] = useState(() => { try { return localStorage.getItem("qs:menu-oculto") === "1"; } catch { return false; } });
  const alternarMenu = () => setSemMenu((v) => { try { localStorage.setItem("qs:menu-oculto", v ? "0" : "1"); } catch { /* sem armazenamento */ } return !v; });
  const [senha, setSenha] = useState(false);
  const verFinStfv = usePodeAbrirFinStfv(currentUser?.email);
  const [noKanban, setNoKanban] = useNoKanban();
  // Trocar de setor ou sair com o Kanban aberto: o endereço do Kanban não vai junto.
  const emailAberto = useEmailAberto();
  // A área foi pra outra tela por outro caminho (busca, link): o e-mail sai da frente.
  const telaAntes = useRef(active);
  useEffect(() => { if (telaAntes.current !== active) { telaAntes.current = active; fecharEmail(); } }, [active]);
  const onBeforeSwitch = () => { fecharEmail(); if (noKanban) { setNoKanban(false); sairDoKanban(); } antesDeTrocar?.(); };
  const setorRef = useFora(setorAberto, () => setSetorAberto(false));
  const userRef = useFora(userAberto, () => setUserAberto(false));
  if (!currentUser) return null;

  const setores = setoresDe(currentUser);
  const verGestao = podeAbrirGestao(currentUser);
  // No painel de Gestão nenhum setor está "aberto": nada leva o check.
  const fixo = naFinStfv ? FIN_STFV : naGestao ? GESTAO : null;
  const aqui = (s: Setor) => !fixo && s === setor;
  const ir = (id: string) => {
    setGaveta(false);
    if (id !== ITEM_EMAIL) fecharEmail();
    if (noKanban) {
      if (id === ITEM_KANBAN) return; // já está nele
      setNoKanban(false);
      sairDoKanban();
    }
    onNavigate(id);
  };
  const ativo = noKanban ? ITEM_KANBAN : emailAberto ? ITEM_EMAIL : active;
  const buscar = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true }));

  const side = (
    <aside className={`qs-side${gaveta ? " qs-side--open" : ""}`} aria-label={`Menu do ${NOME_SETOR[setor]}`}>
      <div className="qs-sector" ref={setorRef}>
        <button type="button" className="qs-btn qs-btn--ghost qs-sector__btn" aria-haspopup="menu" aria-expanded={setorAberto}
          aria-label="Trocar de setor" onClick={() => setSetorAberto((v) => !v)}>
          <span className="qs-sector__logo" title="Agente Pro Enterprise"><SimboloAP tam={28} /></span>
          <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 2, textAlign: "left", minWidth: 0 }}>
            {/* 22/12: o topo do menu mostra a marca; o setor aparece ao abrir o seletor. */}
            <span style={{ fontWeight: 700, fontSize: 15, color: "var(--text)", lineHeight: 1.1 }}>Agente Pro</span>
            <span style={{ fontSize: 9.5, fontWeight: 600, letterSpacing: "0.32em", color: "var(--subtle)", lineHeight: 1 }}>ENTERPRISE</span>
          </span>
          <span style={{ marginLeft: "auto", display: "inline-flex" }}>{Icon.seletor}</span>
        </button>
        {setorAberto && (() => {
          // 22/12 (prévia aprovada): painel em cards. As regras de cada clique são as
          // mesmas da lista antiga — só mudou o desenho.
          const fechar = () => setSetorAberto(false);
          const opcoes: OpcaoArea[] = [];
          if (verGestao) opcoes.push({ id: "gestao", grupo: "Gestão", nome: GESTAO.nome, sub: "Todos os setores num painel só",
            cor: "linear-gradient(135deg, #534CD2, #2DE374)", icone: ICONE_AREA.gestao, atual: !!naGestao,
            onClick: () => { fechar(); if (naGestao) return; onBeforeSwitch?.(); abrirGestao(); } });
          for (const s of setores) {
            if (comercial && s === "comercial") {
              for (const porta of ["sdr", "closer"] as const) opcoes.push({ id: `comercial-${porta}`, grupo: "Comercial",
                nome: PORTA_COMERCIAL[porta].nome, sub: PORTA_COMERCIAL[porta].sub,
                cor: porta === "sdr" ? COR.comercial : "#2563EB", icone: porta === "sdr" ? ICONE_AREA.sdr : ICONE_AREA.closer,
                atual: aqui("comercial") && porta === comercial.atual,
                onClick: () => {
                  fechar();
                  if (aqui("comercial") && porta === comercial.atual) return;
                  if (fixo) onBeforeSwitch?.();
                  if (setor !== "comercial") { if (!fixo) onBeforeSwitch?.(); trocarArea("comercial"); }
                  if (porta === "sdr") comercial.irSdr(); else comercial.irCloser();
                } });
            } else {
              const grupo = s === "comercial" || s === "relacionamento" ? "Comercial" : s === "marketing" ? "Crescimento e suporte" : "Back-office";
              opcoes.push({ id: s, grupo, nome: NOME_SETOR[s], sub: SUBTITULO[s], cor: COR[s], icone: ICONE_AREA[s === "comercial" ? "sdr" : s],
                atual: aqui(s), onClick: () => { fechar(); if (!aqui(s)) { onBeforeSwitch?.(); trocarArea(s); } } });
            }
          }
          if (verFinStfv) opcoes.push({ id: "fin-stfv", grupo: "Back-office", nome: FIN_STFV.nome, sub: FIN_STFV.sub,
            cor: "#7C3AED", icone: ICONE_AREA.restrita, atual: !!naFinStfv,
            onClick: () => { fechar(); if (naFinStfv) return; onBeforeSwitch?.(); abrirFinStfv(); } });
          for (const x of extraSectors) opcoes.push({ id: `extra-${x.id}`, grupo: "Outros", nome: x.label, sub: x.sub, cor: x.color,
            icone: ICONE_AREA.outro, onClick: () => { fechar(); x.onClick(); } });
          // Pipeline de Tecnologia (09/12/2026): todo mundo; o TI vê tudo, os outros os próprios pedidos.
          opcoes.push({ id: "tecnologia", grupo: "Crescimento e suporte", nome: "Tecnologia", sub: "Pipeline de pedidos ao TI",
            cor: "#0EA5E9", icone: ICONE_AREA.tecnologia, onClick: () => { fechar(); abrirReportesTi(); } });
          // RH (22/12/2026): área em estruturação, só administrador por enquanto.
          if (currentUser.role === "admin") opcoes.push({ id: "rh", grupo: "Back-office", nome: "RH", sub: "Pessoas · em estruturação",
            cor: "#DB2777", icone: ICONE_AREA.rh, onClick: () => { fechar(); abrirRh(); } });
          // Financeiro - STFV fica logo depois de Gestão no grupo Back-office (como na prévia).
          opcoes.sort((a, b) => (a.id === "fin-stfv" ? -1 : 0) - (b.id === "fin-stfv" ? -1 : 0));
          const sub = currentUser.role === "admin" ? "Você é administrador: vê todas as áreas." : "As áreas que você pode abrir.";
          return <PainelAreas opcoes={opcoes} subtitulo={sub} onFechar={fechar} />;
        })()}
      </div>

      <button type="button" className="qs-btn" style={{ width: "100%", justifyContent: "flex-start", color: "var(--subtle)", margin: "8px 0" }} onClick={buscar}>
        {Icon.busca}Buscar<span className="qs-kbd" style={{ marginLeft: "auto" }}>Ctrl K</span>
      </button>

      <nav style={{ display: "flex", flexDirection: "column", gap: 2 }} aria-label="Menu principal">
        {groups.map((g, gi) => (
          <div key={g.label ?? gi} style={{ display: "contents" }}>
            {g.label && <div className="qs-side__group">{g.label}</div>}
            {g.items.map((it) => (
              <button key={it.id} type="button" className="qs-nav" aria-current={ativo === it.id ? "page" : undefined} onClick={() => ir(it.id)}>
                {it.icon}<span className="qs-nav__label">{it.label}</span>
                {!!it.count && <span className={`qs-nav__n${it.late ? " qs-nav__n--danger" : ""}`}>{it.count}</span>}
                {it.selo && <span className="qs-nav__selo">{it.selo}</span>}
              </button>
            ))}
          </div>
        ))}
      </nav>

      <div className="qs-side__foot">
        {notifications && (
          <div style={{ display: "flex", alignItems: "center", gap: 4, paddingLeft: 2, color: "var(--muted)", fontWeight: 500 }}>
            {notifications}<span>Notificações</span>
          </div>
        )}
        {/* 03/12: instalador da Bolinha do QS (Windows) pra todo mundo logado. */}
        <BotaoBaixarBolinha />
        {/* 30/11: Automático (segue o aparelho) → Claro → Escuro. */}
        <button type="button" className="qs-nav" onClick={toggleTheme} title="Trocar: automático (segue o aparelho), claro ou escuro">
          {isDark ? Icon.lua : Icon.sol}<span className="qs-nav__label">{preferencia === "auto" ? "Tema automático" : isDark ? "Modo escuro" : "Modo claro"}</span>
          <span className="qs-nav__n">{preferencia === "auto" ? (isDark ? "escuro" : "claro") : "fixo"}</span>
        </button>
        {natal.epoca && (
          <button type="button" className="qs-nav" onClick={natal.alternar} title="Gorro de Papai Noel no logo do QS até 6/1">
            <span aria-hidden style={{ width: 16, textAlign: "center", fontSize: 14, lineHeight: 1 }}>🎄</span>
            <span className="qs-nav__label">Clima de Natal</span>
            <span className="qs-nav__n">{natal.ligado ? "ligado" : "desligado"}</span>
          </button>
        )}
        <div className="qs-sector" ref={userRef} style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <button type="button" className="qs-nav" style={{ height: 44, flex: 1 }} aria-haspopup="menu" aria-expanded={userAberto} onClick={() => setUserAberto((v) => !v)}>
            <Avatar name={currentUser.name} size={28} />
            <span style={{ display: "flex", flexDirection: "column", minWidth: 0, textAlign: "left" }}>
              <span style={{ fontWeight: 600, fontSize: 13, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentUser.name}</span>
              <span style={{ fontSize: 12, color: "var(--subtle)", fontWeight: 400 }}>{ROTULO_ROLE(currentUser.role)}</span>
            </span>
          </button>
          {onSettings && (
            <button type="button" className="qs-btn qs-btn--ghost qs-btn--icon" aria-label="Configurações" title="Configurações"
              aria-current={settingsActive ? "page" : undefined} onClick={() => { setGaveta(false); fecharEmail(); onSettings(); }}>
              {Icon.config}
            </button>
          )}
          {userAberto && (
            <div className="qs-pop qs-pop--up" role="menu">
              <span className="qs-pop__title">{currentUser.email}</span>
              <button type="button" role="menuitem" className="qs-pop__item" onClick={() => { setUserAberto(false); setSenha(true); }}>{Icon.cadeado}Trocar senha</button>
              {userActions.map((a) => (
                <button key={a.id} type="button" role="menuitem" className={`qs-pop__item${a.danger ? " qs-pop__item--danger" : ""}`}
                  onClick={() => { setUserAberto(false); a.onClick(); }}>{a.icon}{a.label}</button>
              ))}
              <button type="button" role="menuitem" className="qs-pop__item qs-pop__item--danger"
                onClick={() => { setUserAberto(false); onBeforeSwitch?.(); logout(); }}>{Icon.sair}Sair</button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <div className={`qs-shell${semMenu ? " qs-shell--sem-menu" : ""}`}>
      <button type="button" className="qs-recolher" onClick={alternarMenu}
        aria-label={semMenu ? "Mostrar o menu" : "Esconder o menu"} title={semMenu ? "Mostrar o menu" : "Esconder o menu"}>
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <rect x="1.8" y="2.5" width="12.4" height="11" rx="2" /><path d="M6 2.5v11" />{semMenu ? <path d="M8.8 6.2 10.6 8l-1.8 1.8" /> : <path d="M10.6 6.2 8.8 8l1.8 1.8" />}
        </svg>
      </button>
      <header className="qs-topbar">
        <button type="button" className="qs-btn qs-btn--ghost qs-btn--icon" aria-label="Abrir menu" onClick={() => setGaveta(true)}>{Icon.menu}</button>
        <span className="qs-sector__logo" title="Agente Pro Enterprise"><SimboloAP tam={28} /></span>
        <span style={{ fontWeight: 600, flex: 1 }}>{fixo ? fixo.nome : NOME_SETOR[setor]}</span>
        <button type="button" className="qs-btn qs-btn--ghost qs-btn--icon" aria-label="Buscar" onClick={buscar}>{Icon.busca}</button>
      </header>
      {gaveta && <div className="qs-scrim" onClick={() => setGaveta(false)} aria-hidden />}
      {side}
      {noKanban ? (
        <main className="qs-main qs-main--kanban">
          <Suspense fallback={null}><KanbanApp usuario={currentUser} embutido /></Suspense>
        </main>
      ) : emailAberto ? (
        <main className="qs-main qs-main--kanban">
          <Suspense fallback={null}><CaixaEmailPage embutida /></Suspense>
        </main>
      ) : (
        <main className={`qs-main ${mainClassName ?? ""}`}>{children}</main>
      )}
      <Neve />
      {after}
      <ChangePasswordModal open={senha} onClose={() => setSenha(false)} />
    </div>
  );
}
