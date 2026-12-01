// src/components/sdr/wa/WaPage.tsx
// -----------------------------------------------------------------------------
// A ABA de WhatsApp — o atendimento em tela cheia.
//
// Por que existe, se já havia o dock lateral: o dock foi desenhado pro SDR, que
// atende ENQUANTO executa a cadência — conversa é o meio, a fila é o trabalho.
// Para um time de atendimento a relação se inverte: a conversa É o trabalho, o
// dia inteiro. Num painel de 440px isso custa caro (lista espremida, sem contexto
// do cliente à vista, rolagem constante).
//
// DESENHO — o que a tela cheia compra que o dock não conseguia:
//
//  1. TRÊS colunas: lista · conversa · contexto. O dock só cabia duas, então
//     saber "quem é essa pessoa" exigia sair da conversa e abrir o card.
//  2. O contexto mostra o aviso de JANELA DE 24H: fora da janela, a Meta só
//     aceita template, e descobrir isso pelo erro de envio é descobrir tarde.
//  3. Reaproveita <WaThreadList/> e <WaConversation/> INTEIROS. Nada aqui é
//     cópia — se fossem duas versões, cada correção viraria dois lugares pra
//     lembrar, e um deles ficaria pra trás.
//
// O dock não é montado enquanto esta aba está aberta (ver SdrLayout): dois
// WhatsApps na mesma tela confundem e assinam o realtime duas vezes.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useState } from "react";
import { useChatAppDock } from "@/contexts/ChatAppDockContext";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { formatPhoneDisplay } from "@/lib/whatsapp";
import { transferLead } from "@/lib/qs/queries";
import { notifySuccess } from "@/lib/qs/notify";
import { useWaAvisos } from "@/lib/qs/waAvisos";
import WaThreadList from "./WaThreadList";
import WaConversation from "./WaConversation";
import WaDesconhecidos from "./WaDesconhecidos";
// import { countDesconhecidos } from "@/lib/qs/waDesconhecidos"; // 16/11: triagem "sem lead" desligada
import { WaAvatar } from "./WaBits";
import BriefingDoLead from "../agenda/BriefingDoLead";
import IgThreadList, { useIgThreads, igTitulo, igDono, igJanelaAberta, type IgThread } from "../instagram/IgThreadList";
import IgConversa, { IgIcone, IG_GRADIENTE, restanteJanelaIg } from "../instagram/IgConversa";
import { urlDoInstagram } from "@/lib/instagram";
import {
  listUsersLite, threadTitle, userName,
  esperandoDesde, humanizarEspera, exportarConversaTxt,
  type WaThread, type UserLite,
} from "@/lib/qs/waInbox";

interface Props {
  onOpenLead?: (leadId: string) => void;
}

/** O que a página guarda da conversa aberta. */
interface Selecao {
  leadId: string;
  nome: string;
  phone: string | null;
  ownerId: string | null;
  /** A linha completa, quando veio da lista — traz janela de 24h e espera. */
  thread: WaThread | null;
  /** Rascunho vindo de um roteiro de cadência (quando o SDR chega de uma tarefa). */
  draft?: string | null;
}

function Icon({ d, size = 18 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
const P = {
  chat: "M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.7A8.4 8.4 0 1 1 21 11.5z",
  back: "M15 18l-6-6 6-6",
  bell: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0",
  bellOff: "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0M3 3l18 18",
  info: "M12 16v-4M12 8h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
};

export default function WaPage({ onOpenLead }: Props) {
  const { currentUser } = useQsAuth();
  const { target } = useChatAppDock();
  const { naoLidas, avisos, alternarAvisos } = useWaAvisos();

  const [sel, setSel] = useState<Selecao | null>(null);
  const [users, setUsers] = useState<UserLite[]>([]);
  const [contextoAberto, setContextoAberto] = useState(true);

  // Direct do Instagram ao lado do WhatsApp (01/12). Canal = qual lista está
  // na tela; cada um guarda a própria conversa aberta, pra ir e voltar sem
  // perder o lugar.
  const [canal, setCanal] = useState<"whatsapp" | "instagram">("whatsapp");
  const [igSel, setIgSel] = useState<IgThread | null>(null);
  const ig = useIgThreads();
  // A linha aberta acompanha a lista recarregada (não lidas, janela, prévia).
  const igAtual = igSel ? (ig.threads.find((x) => x.id === igSel.id) ?? igSel) : null;
  const igDoLeadAberto = sel ? ig.threads.find((x) => x.lead_id === sel.leadId) ?? null : null;

  const [transferindo, setTransferindo] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);

  // Triagem de quem escreveu sem ser lead. Só a gestão enxerga — a RLS da
  // qs_wa_descartadas devolve zero pro SDR, então o botão simplesmente não
  // aparece pra ele em vez de aparecer e recusar o clique.
  const [triagem, setTriagem] = useState(false);
  const [desconhecidos, setDesconhecidos] = useState(0);

  useEffect(() => {
    void listUsersLite().then(setUsers);
    // 16/11 (Bruno, limpeza): a triagem "sem lead" saiu — 488 pendentes e ninguém
    // tratava desde 14/09. Sem a contagem o botão não aparece; pra voltar, descomente:
    // void countDesconhecidos().then(setDesconhecidos);
  }, []);

  // Clicou no WhatsApp de um lead em outra tela com a aba já aberta: abre a
  // conversa dele aqui. Só temos o leadId nesse caminho — o resto do contexto
  // aparece assim que a lista entregar a linha completa.
  useEffect(() => {
    if (!target?.leadId) return;
    setTransferindo(false);
    setCanal("whatsapp");
    setSel({
      leadId: target.leadId,
      nome: target.name || "Lead",
      phone: target.phone ?? null,
      ownerId: target.ownerId ?? null,
      thread: null,
      draft: target.draft ?? null,
    });
  }, [target?.leadId, target?.name, target?.phone, target?.ownerId, target?.draft]);

  const escolher = useCallback((t: WaThread) => {
    setTransferindo(false);
    setSel({
      leadId: t.lead_id,
      nome: threadTitle(t),
      phone: t.lead?.phone ?? null,
      ownerId: t.lead?.owner_id ?? null,
      thread: t,
    });
  }, []);

  const abrirWhatsDoIg = useCallback((t: IgThread) => {
    if (!t.lead_id) return;
    setTransferindo(false);
    setCanal("whatsapp");
    setSel({ leadId: t.lead_id, nome: igTitulo(t), phone: null, ownerId: igDono(t), thread: null });
  }, []);

  const transferirPara = useCallback(async (destino: UserLite) => {
    if (!sel || transferBusy) return;
    setTransferBusy(true);
    const ok = await transferLead(
      sel.leadId,
      sel.ownerId ?? currentUser?.id ?? null,
      destino.id,
      `Transferido pelo atendimento (WhatsApp) por ${currentUser?.name ?? "?"}`
    );
    setTransferBusy(false);
    setTransferindo(false);
    // Transferiu = a conversa deixa de ser deste usuário (a RLS corta na hora).
    // Fechar evita a tela morta de "conversa que não carrega mais".
    if (ok) {
      notifySuccess(`${sel.nome} transferido para ${destino.name} — a conversa foi junto.`);
      setSel(null);
    }
  }, [sel, transferBusy, currentUser]);

  const t = sel?.thread ?? null;
  const espera = t ? esperandoDesde(t) : null;
  const dono = userName(users, sel?.ownerId);
  const foraDaJanela = t?.can_reply === false;
  const destinos = users.filter((u) => u.is_active && (u.role === "sdr" || u.role === "closer") && u.id !== (sel?.ownerId ?? currentUser?.id));

  return (
    <div className="qs-wa h-full flex flex-col overflow-hidden">
      {/* Cabeçalho da página. No celular, com uma conversa aberta, ele sai:
          eram DUAS barras de 56 px empilhadas (mais a do menu do QS em cima),
          e com o teclado aberto sobravam poucas linhas de conversa (04/11). */}
      <header className={`shrink-0 items-center gap-3 px-4 sm:px-6 h-14 ${(canal === "whatsapp" ? sel : igSel) ? "hidden md:flex" : "flex"}`}
              style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
        {canal === "instagram"
          ? <span style={{ color: "#DD2A7B" }}><IgIcone size={20} /></span>
          : <span style={{ color: "var(--wa)" }}><Icon d={P.chat} size={20} /></span>}
        <div className="flex-1 min-w-0">
          <h1 className="text-[16px] font-semibold leading-tight truncate" style={{ color: "var(--ink)" }}>
            {canal === "instagram" ? "Instagram Direct" : "WhatsApp"}
          </h1>
          <p className="text-[12px] leading-tight truncate" style={{ color: "var(--ink3)" }}>
            {canal === "instagram"
              ? (ig.naoLidas > 0 ? `${ig.naoLidas} conversa${ig.naoLidas > 1 ? "s" : ""} sem resposta` : "Nenhum Direct esperando")
              : naoLidas > 0
                ? `${naoLidas} conversa${naoLidas > 1 ? "s" : ""} esperando você`
                : "Nenhuma conversa esperando"}
          </p>
        </div>

        {/* WhatsApp | Instagram — o selo conta quem está esperando em cada um,
            pra ninguém precisar abrir o outro canal só pra conferir. */}
        <div role="tablist" aria-label="Canal" className="shrink-0 flex rounded-lg p-0.5"
             style={{ background: "var(--card2)", border: "1px solid var(--line)" }}>
          {([
            ["whatsapp", "WhatsApp", naoLidas, "var(--wa)"],
            ["instagram", "Instagram", ig.naoLidas, "#DD2A7B"],
          ] as const).map(([k, rot, n, cor]) => (
            <button key={k} role="tab" aria-selected={canal === k} type="button"
                    onClick={() => { setCanal(k); setTriagem(false); }}
                    className="flex items-center gap-1.5 px-2.5 sm:px-3 h-8 rounded-md text-[12.5px] font-semibold"
                    style={canal === k
                      ? { background: "var(--card)", color: "var(--ink)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" }
                      : { color: "var(--ink3)" }}>
              <span className="hidden sm:inline">{rot}</span>
              <span className="sm:hidden">{k === "whatsapp" ? "WA" : "IG"}</span>
              {n > 0 && (
                <span className="grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full text-[10.5px] text-white"
                      style={{ background: cor }}>{n}</span>
              )}
            </button>
          ))}
        </div>

        {canal === "whatsapp" && desconhecidos > 0 && !triagem && (
          <button onClick={() => setTriagem(true)}
                  title="Números que escreveram e não são lead"
                  className="shrink-0 flex items-center gap-2 px-3 h-9 rounded-lg text-[13px] font-semibold"
                  style={{ background: "rgba(245,130,31,.12)", color: "var(--orange)", border: "1px solid rgba(245,130,31,.35)" }}>
            <span className="grid place-items-center w-5 h-5 rounded-full text-[11px] text-white"
                  style={{ background: "var(--orange)" }}>
              {desconhecidos}
            </span>
            <span className="hidden sm:inline">sem lead</span>
          </button>
        )}

        <button onClick={alternarAvisos}
                title={avisos ? "Desligar som e notificação" : "Ligar som e notificação"}
                aria-label={avisos ? "Desligar avisos" : "Ligar avisos"}
                aria-pressed={avisos}
                className="wa-icon-btn w-9 h-9 grid place-items-center rounded-lg">
          <Icon d={avisos ? P.bell : P.bellOff} size={17} />
        </button>
        {(canal === "whatsapp" ? sel : igSel) && (
          <button onClick={() => setContextoAberto((v) => !v)}
                  title={contextoAberto ? "Esconder os dados do cliente" : "Mostrar os dados do cliente"}
                  aria-pressed={contextoAberto}
                  className="wa-icon-btn hidden xl:grid w-9 h-9 place-items-center rounded-lg">
            <Icon d={P.info} size={17} />
          </button>
        )}
      </header>

      {/* A triagem toma a tela inteira de propósito: decidir quem vira lead é
          um trabalho em si, não algo pra fazer de canto de olho enquanto uma
          conversa espera resposta do outro lado. */}
      {triagem && (
        <div className="flex-1 min-h-0">
          <WaDesconhecidos onFechar={() => setTriagem(false)} onMudou={setDesconhecidos} />
        </div>
      )}

      <div className={`flex-1 min-h-0 ${triagem || canal !== "whatsapp" ? "hidden" : "flex"}`}>
        {/* ── Lista ─────────────────────────────────────────────────────────
            No celular, lista e conversa se revezam (a lista some ao abrir uma
            conversa). A partir de lg as duas convivem. */}
        <div className={`${sel ? "hidden lg:block" : "block"} w-full lg:w-[340px] shrink-0 min-h-0`}
             style={{ borderRight: "1px solid var(--line)" }}>
          <WaThreadList selectedLeadId={sel?.leadId ?? null} onPick={escolher} onOpenLead={onOpenLead} />
        </div>

        {/* ── Conversa ──────────────────────────────────────────────────── */}
        <div className={`${sel ? "flex" : "hidden lg:flex"} flex-1 min-w-0 flex-col min-h-0`}>
          {sel ? (
            <>
              {/* Barra da conversa — SEMPRE visível, não só no celular. Entre
                  1024 e 1280px não cabe o painel de contexto, e a
                  <WaConversation/> não tem cabeçalho próprio: sem esta barra,
                  o atendente só saberia com quem fala pela linha marcada na
                  lista. O botão de voltar é que é exclusivo do celular, onde a
                  lista realmente sai da tela. */}
              <div className="shrink-0 flex items-center gap-2 px-2 sm:px-3 h-14"
                   style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
                <button onClick={() => setSel(null)} aria-label="Voltar para as conversas"
                        className="wa-icon-btn lg:hidden w-10 h-10 md:w-9 md:h-9 grid place-items-center rounded-lg shrink-0">
                  <Icon d={P.back} />
                </button>
                <div className="hidden lg:block shrink-0">
                  <WaAvatar nome={sel.nome} url={t?.avatar_url} size={36} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[14.5px] font-semibold leading-tight truncate" style={{ color: "var(--ink)" }}>
                    {sel.nome}
                  </p>
                  <p className="text-[11.5px] leading-tight truncate tabular-nums" style={{ color: "var(--ink3)" }}>
                    {formatPhoneDisplay(sel.phone) || "WhatsApp"}
                  </p>
                </div>
                {/* Abaixo de xl o painel de contexto não existe: estas duas
                    informações são as que mudam a decisão de escrever agora. */}
                {foraDaJanela && (
                  <span className="xl:hidden shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold"
                        style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}
                        title="O cliente não escreve há mais de 24h — só sai modelo aprovado pela Meta.">
                    fora da janela
                  </span>
                )}
                {igDoLeadAberto && (
                  <button onClick={() => { setIgSel(igDoLeadAberto); setCanal("instagram"); }}
                          title="Este cliente também fala com você pelo Direct"
                          className="shrink-0 flex items-center gap-1 px-2.5 h-8 rounded-lg text-[12px] font-semibold text-white"
                          style={{ background: IG_GRADIENTE }}>
                    <IgIcone size={14} />
                    <span className="hidden sm:inline">Direct</span>
                    {igDoLeadAberto.nao_lidas > 0 && <b>· {igDoLeadAberto.nao_lidas}</b>}
                  </button>
                )}
                {onOpenLead && (
                  <button onClick={() => onOpenLead(sel.leadId)}
                          className="wa-chip xl:hidden shrink-0 px-2.5 h-8 rounded-lg text-[12px] font-semibold"
                          style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
                    Ver card
                  </button>
                )}
                <button onClick={() => void exportarConversaTxt(sel.leadId, sel.nome, sel.phone)}
                        title="Baixar a conversa inteira (.txt)"
                        aria-label="Baixar conversa"
                        className="wa-icon-btn shrink-0 w-9 h-9 grid place-items-center rounded-lg">
                  <Icon d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" size={16} />
                </button>
              </div>
              <div className="flex-1 min-h-0">
                <WaConversation
                  key={sel.leadId}
                  leadId={sel.leadId}
                  leadName={sel.nome}
                  phone={sel.phone}
                  initialText={sel.draft}
                />
              </div>
            </>
          ) : (
            <div className="h-full grid place-items-center px-8 text-center" style={{ background: "var(--bg)" }}>
              <div>
                <span className="inline-grid place-items-center w-14 h-14 rounded-2xl mb-3"
                      style={{ background: "var(--card2)", color: "var(--ink3)" }}>
                  <Icon d={P.chat} size={26} />
                </span>
                <p className="text-[15px] font-semibold" style={{ color: "var(--ink2)" }}>
                  Escolha uma conversa
                </p>
                <p className="text-[13px] mt-1" style={{ color: "var(--ink3)" }}>
                  A lista à esquerda mostra quem está esperando resposta.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* ── Contexto do cliente ────────────────────────────────────────────
            Some abaixo de xl: espremer três colunas numa tela de notebook
            deixaria a conversa — que é o trabalho — estreita demais. */}
        {sel && contextoAberto && (
          <aside className="hidden xl:flex w-[300px] shrink-0 flex-col overflow-y-auto"
                 style={{ borderLeft: "1px solid var(--line)", background: "var(--card)" }}>
            <div className="p-5 text-center" style={{ borderBottom: "1px solid var(--line)" }}>
              <div className="flex justify-center mb-3">
                <WaAvatar nome={sel.nome} url={t?.avatar_url} size={64} />
              </div>
              <p className="text-[15px] font-semibold leading-tight" style={{ color: "var(--ink)" }}>
                {sel.nome}
              </p>
              <p className="text-[12.5px] mt-0.5 tabular-nums" style={{ color: "var(--ink3)" }}>
                {formatPhoneDisplay(sel.phone) || "sem telefone"}
              </p>
            </div>

            {/* Alertas: o que muda a decisão de escrever agora */}
            {(foraDaJanela || espera) && (
              <div className="px-4 py-3 space-y-2" style={{ borderBottom: "1px solid var(--line)" }}>
                {foraDaJanela && (
                  <div className="rounded-lg px-3 py-2 text-[11.5px] leading-snug"
                       style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}>
                    <b>Fora da janela de 24h.</b> O cliente não escreve há mais de um dia: só
                    sai modelo aprovado pela Meta — texto livre é recusado.
                  </div>
                )}
                {espera && (
                  <div className="rounded-lg px-3 py-2 text-[11.5px] leading-snug"
                       style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}>
                    <b>Esperando resposta há {humanizarEspera(espera)}.</b> O cliente falou por último.
                  </div>
                )}
              </div>
            )}

            <div className="mb-3"><BriefingDoLead leadId={sel.leadId} /></div>
            <dl className="px-4 py-3 space-y-3 text-[12.5px]" style={{ borderBottom: "1px solid var(--line)" }}>
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>
                  Atendido por
                </dt>
                <dd className="mt-0.5" style={{ color: "var(--ink)" }}>{dono || "sem dono"}</dd>
              </div>
              {t?.lead?.status && (
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>
                    Situação do lead
                  </dt>
                  <dd className="mt-0.5" style={{ color: "var(--ink)" }}>{t.lead.status}</dd>
                </div>
              )}
            </dl>

            <div className="p-4 space-y-2">
              {onOpenLead && (
                <button onClick={() => onOpenLead(sel.leadId)}
                        className="wa-chip w-full px-3 py-2 rounded-lg text-[12.5px] font-semibold"
                        style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
                  Abrir o card do cliente
                </button>
              )}

              <div className="relative">
                <button onClick={() => setTransferindo((v) => !v)}
                        aria-expanded={transferindo}
                        className="wa-chip w-full px-3 py-2 rounded-lg text-[12.5px] font-semibold"
                        style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
                  Transferir para outro atendente
                </button>
                {transferindo && (
                  <div className="absolute left-0 right-0 bottom-11 z-30 rounded-xl border shadow-lg overflow-hidden"
                       style={{ borderColor: "var(--line)", background: "var(--card)" }}>
                    <p className="px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wide"
                       style={{ color: "var(--ink3)" }}>
                      Transferir para
                    </p>
                    {destinos.length === 0 ? (
                      <p className="px-3 pb-3 text-[12px]" style={{ color: "var(--ink3)" }}>
                        Nenhum outro atendente ativo.
                      </p>
                    ) : (
                      destinos.map((u) => (
                        <button key={u.id}
                                onClick={() => void transferirPara(u)}
                                disabled={transferBusy}
                                className="wa-row-btn w-full text-left px-3 py-2 text-[13px] font-medium disabled:opacity-50"
                                style={{ color: "var(--ink)" }}>
                          {u.name}
                        </button>
                      ))
                    )}
                    <p className="px-3 py-2 text-[10.5px] leading-snug border-t"
                       style={{ color: "var(--ink3)", borderColor: "var(--line)" }}>
                      A conversa, as atividades e o histórico vão junto. Esta conversa sai da sua lista.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </aside>
        )}
      </div>

      {/* ── Instagram Direct ──────────────────────────────────────────────────
          Mesmo desenho do WhatsApp (lista · conversa · contexto), com as regras
          do Instagram: sem modelo, só responde até 24 h depois do cliente, e
          não dá pra puxar conversa. */}
      {canal === "instagram" && (
        <div className="flex-1 min-h-0 flex">
          <div className={`${igSel ? "hidden lg:block" : "block"} w-full lg:w-[340px] shrink-0 min-h-0`}
               style={{ borderRight: "1px solid var(--line)" }}>
            <IgThreadList threads={ig.threads} carregando={ig.carregando}
                          selecionada={igSel?.id ?? null} onPick={setIgSel} />
          </div>

          <div className={`${igSel ? "flex" : "hidden lg:flex"} flex-1 min-w-0 flex-col min-h-0`}>
            {igAtual ? (
              <>
                <div className="shrink-0 flex items-center gap-2 px-2 sm:px-3 h-14"
                     style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
                  <button onClick={() => setIgSel(null)} aria-label="Voltar para as conversas"
                          className="wa-icon-btn lg:hidden w-10 h-10 md:w-9 md:h-9 grid place-items-center rounded-lg shrink-0">
                    <Icon d={P.back} />
                  </button>
                  <span aria-hidden className="hidden lg:grid shrink-0 w-9 h-9 place-items-center rounded-full text-white"
                        style={{ background: IG_GRADIENTE }}>
                    <IgIcone size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[14.5px] font-semibold leading-tight truncate" style={{ color: "var(--ink)" }}>
                      {igTitulo(igAtual)}
                    </p>
                    <p className="text-[11.5px] leading-tight truncate" style={{ color: "var(--ink3)" }}>
                      {igAtual.username ? `@${igAtual.username}` : "Instagram"}
                    </p>
                  </div>
                  {!igJanelaAberta(igAtual) && (
                    <span className="xl:hidden shrink-0 px-2 py-1 rounded-lg text-[11px] font-semibold"
                          style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}
                          title="O cliente não escreve há mais de 24h — a Meta não deixa responder pelo QS.">
                      fora da janela
                    </span>
                  )}
                  {igAtual.lead_id && (
                    <button onClick={() => abrirWhatsDoIg(igAtual)}
                            title="Abrir a conversa de WhatsApp deste cliente"
                            className="wa-chip shrink-0 px-2.5 h-8 rounded-lg text-[12px] font-semibold"
                            style={{ border: "1px solid var(--line)", color: "var(--wa)" }}>
                      WhatsApp
                    </button>
                  )}
                  {onOpenLead && igAtual.lead_id && (
                    <button onClick={() => onOpenLead(igAtual.lead_id as string)}
                            className="wa-chip xl:hidden shrink-0 px-2.5 h-8 rounded-lg text-[12px] font-semibold"
                            style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
                      Ver card
                    </button>
                  )}
                </div>
                <div className="flex-1 min-h-0">
                  <IgConversa key={igAtual.id} leadId={null} conversaId={igAtual.id}
                              instagram={igAtual.username ?? igAtual.qs_leads?.instagram ?? null}
                              onMudou={() => void ig.recarregar()} />
                </div>
              </>
            ) : (
              <div className="h-full grid place-items-center px-8 text-center" style={{ background: "var(--bg)" }}>
                <div>
                  <span className="inline-grid place-items-center w-14 h-14 rounded-2xl mb-3 text-white"
                        style={{ background: IG_GRADIENTE }}>
                    <IgIcone size={26} />
                  </span>
                  <p className="text-[15px] font-semibold" style={{ color: "var(--ink2)" }}>
                    Escolha um Direct
                  </p>
                  <p className="text-[13px] mt-1 max-w-[360px]" style={{ color: "var(--ink3)" }}>
                    Aqui caem as mensagens do seu Instagram do trabalho e as dos seus leads.
                    Pelo QS só dá pra responder até 24 h depois da última mensagem do cliente.
                  </p>
                </div>
              </div>
            )}
          </div>

          {igAtual && contextoAberto && (
            <aside className="hidden xl:flex w-[300px] shrink-0 flex-col overflow-y-auto"
                   style={{ borderLeft: "1px solid var(--line)", background: "var(--card)" }}>
              <div className="p-5 text-center" style={{ borderBottom: "1px solid var(--line)" }}>
                <div className="flex justify-center mb-3">
                  <WaAvatar nome={igTitulo(igAtual)} size={64} />
                </div>
                <p className="text-[15px] font-semibold leading-tight" style={{ color: "var(--ink)" }}>
                  {igTitulo(igAtual)}
                </p>
                {igAtual.username && (
                  <a href={urlDoInstagram(igAtual.username)} target="_blank" rel="noopener noreferrer"
                     className="text-[12.5px] mt-0.5 inline-block font-semibold" style={{ color: "#DB2777" }}>
                    @{igAtual.username}
                  </a>
                )}
              </div>

              <div className="px-4 py-3" style={{ borderBottom: "1px solid var(--line)" }}>
                {igJanelaAberta(igAtual) ? (
                  <div className="rounded-lg px-3 py-2 text-[11.5px] leading-snug"
                       style={{ background: "var(--card2)", color: "var(--ink2)" }}>
                    Dá pra responder por mais <b>{restanteJanelaIg(igAtual.ultima_entrada_em)}</b>.
                  </div>
                ) : (
                  <div className="rounded-lg px-3 py-2 text-[11.5px] leading-snug"
                       style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}>
                    <b>Fora da janela de 24h.</b> Responda pelo app do Instagram; quando o cliente
                    escrever de novo, a conversa volta a abrir aqui.
                  </div>
                )}
              </div>

              {igAtual.lead_id && <div className="mb-3"><BriefingDoLead leadId={igAtual.lead_id} /></div>}
              <dl className="px-4 py-3 space-y-3 text-[12.5px]" style={{ borderBottom: "1px solid var(--line)" }}>
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>
                    Atendido por
                  </dt>
                  <dd className="mt-0.5" style={{ color: "var(--ink)" }}>{userName(users, igDono(igAtual)) || "sem dono"}</dd>
                </div>
                {igAtual.qs_leads?.status && (
                  <div>
                    <dt className="text-[10.5px] font-bold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>
                      Situação do lead
                    </dt>
                    <dd className="mt-0.5" style={{ color: "var(--ink)" }}>{igAtual.qs_leads.status}</dd>
                  </div>
                )}
                {!igAtual.lead_id && (
                  <div className="rounded-lg px-3 py-2 text-[11.5px] leading-snug"
                       style={{ background: "rgba(245,130,31,.10)", color: "var(--ink2)" }}>
                    <b>Ainda não é lead.</b> O @ não bate com nenhum card seu. Cadastre o @ no card do
                    cliente (campo Instagram) e a conversa se amarra sozinha.
                  </div>
                )}
              </dl>

              {onOpenLead && igAtual.lead_id && (
                <div className="p-4">
                  <button onClick={() => onOpenLead(igAtual.lead_id as string)}
                          className="wa-chip w-full px-3 py-2 rounded-lg text-[12.5px] font-semibold"
                          style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}>
                    Abrir o card do cliente
                  </button>
                </div>
              )}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
