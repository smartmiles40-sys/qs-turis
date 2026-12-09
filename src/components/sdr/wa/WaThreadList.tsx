// src/components/sdr/wa/WaThreadList.tsx
// -----------------------------------------------------------------------------
// "Minhas conversas": a lista de WhatsApp do usuário logado.
//
// O recorte de QUEM aparece vem da RLS (migrations 0024/0025) — o Supabase só
// devolve as conversas dos leads dele (mais as que ele passou pro closer, pra
// poder acompanhar). As abas e filtros daqui são organização em cima disso, não
// segurança: mesmo que alguém refaça a query no DevTools, continua vendo só o seu.
//
// DESENHO — três decisões que mudam a leitura da lista:
//  1. Avatar à esquerda: dá a âncora de varredura que não existia (79% das
//     pessoas varrem em F; sem coluna fixa à esquerda, varrer vira ler).
//  2. Trilho de 3px na borda: carrega o estado (ativa/fixada/esperando) em vez
//     de três selos coloridos brigando por espaço na mesma linha.
//  3. Altura previsível: 2 linhas fixas + 1 de meta que NUNCA quebra. Antes a
//     altura variava de 62 a 90px e o olho perdia o ritmo.
// -----------------------------------------------------------------------------

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  listarConversasPagina, POR_PAGINA_CONVERSAS, listPinnedLeadIds, listUsersLite, togglePin,
  shortWhen, subscribeToThreads, threadTitle, userName,
  esperandoDesde, humanizarEspera,
  markThreadRead, markThreadUnread, exportarConversaTxt,
  type WaThread, type UserLite, type AbaConversas, type CanalConversas,
  type FiltroConversas, type PaginaConversas,
} from "@/lib/qs/waInbox";
import { formatPhoneDisplay } from "@/lib/whatsapp";
import { useQsAuth, coordena } from "@/contexts/QsAuthContext";
import { WaAvatar, WaLinhaEsqueleto } from "./WaBits";
import { waPlain } from "./waFormat";
import WaMenuContexto, { IconeMenu, PATHS, useToqueLongo, type ItemMenu, type PosMenu } from "./WaMenuContexto";
import WaPaginacao from "./WaPaginacao";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { igTitulo, igDono, igEsperando, type IgThread } from "../instagram/IgThreadList";

type CanalFiltro = CanalConversas;
type Aba = AbaConversas;

interface Props {
  selectedLeadId?: string | null;
  onPick: (t: WaThread) => void;
  /** Abrir o card do cliente — vira um item do menu do botão direito. */
  onOpenLead?: (leadId: string) => void;
  /** Directs do Instagram misturados na mesma lista (01/12). Sem isto (o dock
   *  lateral), a lista é só de WhatsApp e o seletor de canal some. */
  comInstagram?: boolean;
  igSelecionadaId?: string | null;
  onPickIg?: (t: IgThread) => void;
  /** A página trouxe a linha do Direct aberto: entrega a versão fresca. */
  onIgAtualizada?: (t: IgThread) => void;
  /** Mudou o número = reler a página atual (ex.: respondeu um Direct). */
  recarregarSinal?: number;
}

function IconPin({ size = 13, filled = false }: { size?: number; filled?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"}
         stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 17v5M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
    </svg>
  );
}

// Aba, filtros e PÁGINA sobrevivem a abrir uma conversa e voltar — no celular
// e no dock estreito a lista é desmontada quando a conversa abre. Fica na
// memória da aba do navegador (some no F5) e só vale pro mesmo usuário.
interface Memoria {
  userId: string | null;
  aba: Aba; buscaTxt: string; soNaoRespondidas: boolean;
  donoFiltro: string; canalFiltro: CanalFiltro; pagina: number;
}
let memoria: Memoria | null = null;

export default function WaThreadList({
  selectedLeadId, onPick, onOpenLead, comInstagram = false, igSelecionadaId = null, onPickIg,
  onIgAtualizada, recarregarSinal = 0,
}: Props) {
  const { currentUser } = useQsAuth();
  const ehGestor = coordena(currentUser, "comercial");
  // O closer atende a empresa inteira (0050): pra ele "Meus" nunca teve
  // sentido — ele não tem carteira. As abas passam a funcionar como as do
  // gestor, e ele abre já numa lista com gente de verdade dentro.
  const ehCloser = currentUser?.role === "closer";
  const visaoDeEquipe = ehGestor || ehCloser;

  const lembrado = memoria && memoria.userId === (currentUser?.id ?? null) ? memoria : null;

  const [users, setUsers] = useState<UserLite[]>([]);
  const [fixadas, setFixadas] = useState<Set<string>>(new Set());

  const [aba, setAba] = useState<Aba>(
    // O closer não tem leads próprios: abrir em "Meus" era abrir vazio.
    lembrado?.aba ?? (currentUser?.role === "closer" ? "todos" : "meus")
  );
  const [buscaTxt, setBuscaTxt] = useState(lembrado?.buscaTxt ?? "");
  const [busca, setBusca] = useState((lembrado?.buscaTxt ?? "").trim());
  const [soNaoRespondidas, setSoNaoRespondidas] = useState(lembrado?.soNaoRespondidas ?? false);
  const [donoFiltro, setDonoFiltro] = useState<string>(lembrado?.donoFiltro ?? "todos");   // só gestor
  const [canalFiltro, setCanalFiltro] = useState<CanalFiltro>(lembrado?.canalFiltro ?? "todos");
  const [pagina, setPagina] = useState(lembrado?.pagina ?? 0);

  useEffect(() => {
    memoria = { userId: currentUser?.id ?? null, aba, buscaTxt, soNaoRespondidas, donoFiltro, canalFiltro, pagina };
  }, [currentUser?.id, aba, buscaTxt, soNaoRespondidas, donoFiltro, canalFiltro, pagina]);

  // A busca espera a pessoa parar de digitar (350 ms) e volta pra página 1.
  useEffect(() => {
    const q = buscaTxt.trim();
    if (q === busca) return;
    const t = window.setTimeout(() => { setBusca(q); setPagina(0); }, 350);
    return () => window.clearTimeout(t);
  }, [buscaTxt, busca]);

  // ── Página do banco (09/12/2026) ─────────────────────────────────────────
  // Antes: milhares de conversas baixadas e filtradas aqui. Agora o banco
  // (qs_conversas_pagina, 0518) devolve só a página de 50, já filtrada e na
  // ordem certa entre WhatsApp e Instagram, com o total e as contagens das abas.
  const filtro = useMemo<FiltroConversas>(() => ({
    aba,
    equipe: visaoDeEquipe,
    dono: visaoDeEquipe && donoFiltro !== "todos" ? donoFiltro : null,
    soEsperando: soNaoRespondidas,
    canal: comInstagram ? canalFiltro : "whatsapp",
    busca,
  }), [aba, visaoDeEquipe, donoFiltro, soNaoRespondidas, comInstagram, canalFiltro, busca]);

  const [dados, setDados] = useState<PaginaConversas | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const loading = !dados && !erro;

  // O tempo real e o relógio chamam `carregar` sem saber do filtro: ele lê o
  // filtro e a página da vez por esta ref. A última resposta pedida é a que vale.
  const atual = useRef({ filtro, pagina });
  useEffect(() => { atual.current = { filtro, pagina }; }, [filtro, pagina]);
  const seq = useRef(0);
  const listaRef = useRef<HTMLDivElement>(null);

  const carregar = useCallback(async () => {
    const meu = ++seq.current;
    const { filtro: f, pagina: p } = atual.current;
    setCarregando(true);
    const r = await listarConversasPagina(f, p);
    if (meu !== seq.current) return;
    setCarregando(false);
    if (!r.dados) { setErro(r.erro); return; }   // a página de antes fica na tela
    setErro(null);
    // A lista encolheu (alguém respondeu, filtro novo) e a página sumiu: vai pra última.
    const ultima = Math.max(0, Math.ceil(r.dados.total / POR_PAGINA_CONVERSAS) - 1);
    if (p > ultima) { setPagina(ultima); return; }
    setDados(r.dados);
  }, []);

  // Declarado DEPOIS do efeito que atualiza a ref: os dois rodam na ordem, então
  // aqui o filtro/página já são os novos.
  useEffect(() => { void carregar(); }, [filtro, pagina, carregar]);
  // Página nova começa do topo.
  useEffect(() => { listaRef.current?.scrollTo({ top: 0 }); }, [pagina, filtro]);

  // Quem está de fora mandou reler (respondeu um Direct).
  const sinalVisto = useRef(recarregarSinal);
  useEffect(() => {
    if (sinalVisto.current === recarregarSinal) return;
    sinalVisto.current = recarregarSinal;
    void carregar();
  }, [recarregarSinal, carregar]);

  // Tempo real: qualquer mexida em qs_wa_threads relê SÓ a página atual + as
  // contagens (uma chamada). O aviso já vem agrupado de 1,5 s; aqui ainda segura
  // no máximo uma releitura a cada 3 s — o closer vê a empresa inteira e, sem
  // isso, cada mensagem do time era uma ida ao banco.
  const ultimoRt = useRef(0);
  const rtTimer = useRef<number | null>(null);
  useEffect(() => {
    const desliga = subscribeToThreads(() => {
      if (rtTimer.current != null) return;
      const espera = Math.max(0, ultimoRt.current + 3_000 - Date.now());
      rtTimer.current = window.setTimeout(() => {
        rtTimer.current = null;
        ultimoRt.current = Date.now();
        void carregar();
      }, espera);
    });
    return () => {
      desliga();
      if (rtTimer.current != null) { window.clearTimeout(rtTimer.current); rtTimer.current = null; }
    };
  }, [carregar]);

  // Rede de segurança do tempo real: o websocket cai (notebook dorme, wi-fi
  // troca, proxy derruba conexão ociosa) e volta SEM reenviar o que perdeu.
  // Relê a página atual ao voltar o foco e a cada 30 s com a aba visível — o
  // Instagram não tem tempo real, então este relógio é também o dele.
  useEffect(() => {
    const aoVoltar = () => { if (!document.hidden) void carregar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    const t = setInterval(aoVoltar, 30_000);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [carregar]);

  useEffect(() => {
    listUsersLite().then(setUsers);
    listPinnedLeadIds().then(setFixadas);
  }, []);

  // O Direct aberto na tela acompanha a página relida (não lidas, janela, prévia).
  useEffect(() => {
    if (!igSelecionadaId || !onIgAtualizada || !dados) return;
    const it = dados.itens.find((i) => i.tipo === "ig" && i.t.id === igSelecionadaId);
    if (it && it.tipo === "ig") onIgAtualizada(it.t);
  }, [dados, igSelecionadaId, onIgAtualizada]);

  const alternarFixar = useCallback(async (leadId: string) => {
    const novo = await togglePin(leadId);
    if (novo == null) return;
    setFixadas((prev) => {
      const s = new Set(prev);
      if (novo) s.add(leadId); else s.delete(leadId);
      return s;
    });
    // Fixar muda a ordem (fixadas no topo da página 1): relê.
    void carregar();
  }, [carregar]);

  // ── Menu do botão direito na conversa ─────────────────────────────────────
  const [menu, setMenu] = useState<{ pos: PosMenu; t: WaThread } | null>(null);

  const alternarLida = useCallback(async (t: WaThread) => {
    const temNaoLida = (t.unread || 0) > 0;
    if (temNaoLida) {
      await markThreadRead(t.lead_id);
    } else if (!(await markThreadUnread(t.lead_id))) {
      // Sem a 0045 no banco a marcação não existe — dizer isso é melhor do que
      // um clique que não faz nada e deixa a pessoa clicando de novo.
      notifyError("Marcar como não lida ainda não está ativo no banco (falta a migration 0045).");
      return;
    }
    // Otimista: a lista recarrega sozinha pelo realtime, mas o retorno visual
    // imediato é o que faz o clique parecer que funcionou.
    setDados((prev) => prev && {
      ...prev,
      itens: prev.itens.map((i) =>
        i.tipo === "wa" && i.t.lead_id === t.lead_id
          ? { tipo: "wa" as const, t: { ...i.t, unread: temNaoLida ? 0 : Math.max(1, i.t.unread || 0) } }
          : i),
    });
    notifySuccess(temNaoLida ? "Conversa marcada como lida." : "Conversa marcada como não lida.");
  }, []);

  const itensMenu = useCallback((t: WaThread): ItemMenu[] => {
    const naoLida = (t.unread || 0) > 0;
    const fixada = fixadas.has(t.lead_id);
    return [
      {
        id: "lida",
        label: naoLida ? "Marcar como lida" : "Marcar como não lida",
        icone: <IconeMenu d={naoLida ? PATHS.lida : PATHS.naoLida} />,
        onClick: () => void alternarLida(t),
      },
      {
        id: "fixar",
        label: fixada ? "Desafixar" : "Fixar no topo",
        icone: <IconeMenu d={PATHS.fixar} />,
        onClick: () => void alternarFixar(t.lead_id),
      },
      {
        id: "card",
        label: "Abrir o card do cliente",
        icone: <IconeMenu d={PATHS.card} />,
        escondido: !onOpenLead,
        onClick: () => onOpenLead?.(t.lead_id),
      },
      {
        id: "baixar",
        label: "Baixar conversa (.txt)",
        icone: <IconeMenu d={PATHS.baixar} />,
        onClick: () => void exportarConversaTxt(t.lead_id, threadTitle(t), t.lead?.phone ?? null),
      },
    ];
  }, [fixadas, alternarLida, alternarFixar, onOpenLead]);

  // No celular não existe botão direito: segurar o dedo abre o mesmo menu. O ref
  // guarda QUAL linha está sob o dedo — hook não pode ser chamado dentro do map.
  const alvoToque = useRef<WaThread | null>(null);
  const toque = useToqueLongo(useCallback((pos: PosMenu) => {
    if (alvoToque.current) setMenu({ pos, t: alvoToque.current });
  }, []));

  // Tudo abaixo já vem pronto do banco: a página, as contagens das abas (total
  // de verdade, não só o que está carregado) e quantas esperam resposta.
  const itens = dados?.itens ?? [];
  const contarAba = (a: Aba) => dados?.contagens[a] ?? 0;
  const naoRespondidas = dados?.esperando ?? 0;
  const temFiltro = Boolean(busca) || soNaoRespondidas || donoFiltro !== "todos" || (comInstagram && canalFiltro !== "todos");

  // Linha de um Direct: mesma régua visual da do WhatsApp (avatar, 2 linhas +
  // meta), com o selo do Instagram na foto. Sem alfinete/menu: isso mora no
  // WhatsApp (qs_wa_pins é por lead) e não vale a confusão de meia função.
  const linhaIg = (t: IgThread) => {
    const ativa = t.id === igSelecionadaId;
    const naoLidas = t.nao_lidas || 0;
    const espera = igEsperando(t);
    const donoId = igDono(t);
    const dono = userName(users, donoId);
    const mostraDono = Boolean(dono) && donoId !== currentUser?.id;
    const nome = igTitulo(t);
    return (
      <div key={`ig-${t.id}`} className="wa-row"
           data-ativa={ativa} data-esperando={espera} data-nao-lida={naoLidas > 0}>
        <button onClick={() => onPickIg?.(t)}
                className="wa-row-btn w-full text-left flex items-start gap-3 pl-3 pr-3 py-2.5">
          <WaAvatar nome={nome} size={40} canal="instagram" />
          <span className="flex-1 min-w-0">
            <span className="flex items-baseline gap-2">
              <span className="wa-row-nome flex-1 min-w-0 truncate text-[14px] font-medium" style={{ color: "var(--ink)" }}>
                {nome}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums" style={{ color: espera ? "var(--red)" : "var(--ink3)" }}>
                {shortWhen(t.ultima_mensagem_em)}
              </span>
            </span>
            <span className="flex items-center gap-2 mt-0.5">
              <span className="wa-row-preview flex-1 min-w-0 truncate text-[12px]" style={{ color: "var(--ink2)" }}>
                {t.ultima_previa || (t.username ? `@${t.username}` : "—")}
              </span>
              {naoLidas > 0 && (
                <span className="shrink-0 min-w-[19px] h-[19px] px-1.5 rounded-full text-white text-[11px] font-semibold grid place-items-center tabular-nums"
                      style={{ background: "#DD2A7B" }}>
                  {naoLidas > 99 ? "99+" : naoLidas}
                </span>
              )}
            </span>
            <span className="flex items-center gap-2 mt-1 min-w-0 text-[11px]">
              {espera && t.ultima_entrada_em && (
                <span className="shrink-0 font-semibold" style={{ color: "var(--red)" }}>
                  esperando {humanizarEspera(t.ultima_entrada_em)}
                </span>
              )}
              {!t.lead_id && <span className="shrink-0 font-semibold" style={{ color: "var(--orange)" }}>sem lead</span>}
              {t.username && <span className="min-w-0 truncate" style={{ color: "var(--ink3)" }}>@{t.username}</span>}
              {mostraDono && <span className="min-w-0 truncate" style={{ color: "var(--ink3)" }}>· {dono}</span>}
            </span>
          </span>
        </button>
      </div>
    );
  };

  const ABAS: { key: Aba; label: string }[] = [
    { key: "meus", label: visaoDeEquipe ? "Da equipe" : "Meus leads" },
    { key: "closers", label: "Com closers" },
    { key: "todos", label: "Todos" },
  ];

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Abas */}
      <div className="shrink-0 flex" style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}
           role="tablist" aria-label="Filtrar conversas">
        {ABAS.map((a) => (
          <button
            key={a.key}
            role="tab"
            aria-selected={aba === a.key}
            onClick={() => {
              setAba(a.key);
              setPagina(0);
              // "Equipe" e "Todos" agora vêm sem teto de 100 — são mais de mil
              // conversas. Abrir com o filtro de quem espera resposta ligado é o
              // que torna isso útil em vez de uma parede de nomes; o botão ao
              // lado desliga quando alguém quiser ver a lista inteira.
              // Liga nas abas de equipe (lista sem teto) e DESLIGA ao voltar —
              // senão "Meus" ficava escondendo conversa respondida sem aviso.
              setSoNaoRespondidas(a.key !== "meus");
            }}
            className="wa-tab flex-1 px-2 py-2.5 text-[12px] font-semibold"
          >
            {a.label}
            <span className="ml-1.5 font-normal tabular-nums" style={{ color: "var(--ink3)" }}>
              {contarAba(a.key)}
            </span>
          </button>
        ))}
      </div>

      {/* Busca e filtros */}
      <div className="shrink-0 px-3 py-2.5 space-y-2"
           style={{ background: "var(--card)", borderBottom: "1px solid var(--line)" }}>
        <div className="relative">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
               strokeLinecap="round" className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
               style={{ color: "var(--ink3)" }}>
            <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
          </svg>
          <input
            value={buscaTxt}
            onChange={(e) => setBuscaTxt(e.target.value)}
            placeholder="Buscar nome, telefone ou @"
            aria-label="Buscar conversa"
            className="w-full rounded-lg pl-9 pr-3 py-2 text-[13px] outline-none"
            style={{ border: "1px solid var(--line)", background: "var(--card2)", color: "var(--ink)" }}
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => { setSoNaoRespondidas((v) => !v); setPagina(0); }}
            aria-pressed={soNaoRespondidas}
            title="Só conversas em que o cliente falou por último"
            className="wa-chip px-2.5 py-1 rounded-lg text-[11px] font-semibold"
            style={soNaoRespondidas
              ? { background: "var(--wa-err-bg)", color: "var(--wa-err-ink)", border: "1px solid transparent" }
              : { background: "transparent", color: "var(--ink3)", border: "1px solid var(--line)" }}
          >
            Esperando resposta
            {naoRespondidas > 0 && <span className="ml-1 tabular-nums">{naoRespondidas}</span>}
          </button>

          {/* Canal: por padrão os dois juntos; dá pra olhar só um. O dock
              lateral é só WhatsApp: lá o seletor não aparece. */}
          {comInstagram && <span role="group" aria-label="Canal" className="inline-flex rounded-lg overflow-hidden"
                style={{ border: "1px solid var(--line)" }}>
            {([["todos", "Todos"], ["whatsapp", "WhatsApp"], ["instagram", "Instagram"]] as const).map(([k, rot]) => (
              <button key={k} type="button" onClick={() => { setCanalFiltro(k); setPagina(0); }} aria-pressed={canalFiltro === k}
                      className="px-2 py-1 text-[11px] font-semibold"
                      style={canalFiltro === k
                        ? { background: k === "instagram" ? "#DD2A7B" : k === "whatsapp" ? "#25D366" : "var(--ink)", color: k === "todos" ? "var(--card)" : "#fff" }
                        : { background: "transparent", color: "var(--ink3)" }}>
                {rot}
              </button>
            ))}
          </span>}

          {visaoDeEquipe && (
            <select
              value={donoFiltro}
              onChange={(e) => { setDonoFiltro(e.target.value); setPagina(0); }}
              aria-label="Filtrar por atendente"
              className="ml-auto rounded-lg px-2 py-1 text-[11px] outline-none"
              style={{ border: "1px solid var(--line)", background: "transparent", color: "var(--ink2)" }}
            >
              <option value="todos">Todos os atendentes</option>
              {users.filter((u) => u.is_active).map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Lista */}
      <div ref={listaRef} className="flex-1 min-h-0 overflow-y-auto" aria-busy={carregando}
           style={{ background: "var(--bg)", opacity: carregando && dados ? 0.6 : 1, transition: "opacity .15s" }}>
        {erro && (
          <div className="mx-3 mt-3 rounded-lg px-3 py-2 text-[12px] leading-snug"
               style={{ background: "var(--wa-err-bg)", color: "var(--wa-err-ink)" }}>
            {erro}{" "}
            <button onClick={() => void carregar()} className="underline font-semibold">Tentar de novo</button>
          </div>
        )}
        {loading ? (
          Array.from({ length: 7 }).map((_, i) => <WaLinhaEsqueleto key={i} />)
        ) : !dados ? null : itens.length === 0 ? (
          <div className="text-center py-12 px-6">
            <p className="text-[14px] font-semibold" style={{ color: "var(--ink2)" }}>
              {temFiltro ? "Nada com esse filtro" : "Nenhuma conversa ainda"}
            </p>
            <p className="text-[12px] mt-1.5 leading-relaxed" style={{ color: "var(--ink3)" }}>
              {temFiltro
                ? "Tente outro nome, número ou período."
                : aba === "closers"
                  ? "Aqui aparecem os seus leads que já foram para um closer."
                  : "As conversas dos seus leads aparecem assim que alguém escrever."}
            </p>
            {temFiltro && (
              <button
                onClick={() => { setBuscaTxt(""); setBusca(""); setSoNaoRespondidas(false); setDonoFiltro("todos"); setCanalFiltro("todos"); setPagina(0); }}
                className="wa-chip mt-3 px-3 py-1.5 rounded-lg text-[12px] font-semibold"
                style={{ border: "1px solid var(--line)", color: "var(--ink2)" }}
              >
                Limpar filtros
              </button>
            )}
          </div>
        ) : (
          itens.map((it) => {
            if (it.tipo === "ig") return linhaIg(it.t);
            const t = it.t;
            // Com um Direct aberto, nenhuma linha de WhatsApp fica marcada.
            const ativa = !igSelecionadaId && t.lead_id === selectedLeadId;
            const naoLidas = t.unread || 0;
            const fixada = fixadas.has(t.lead_id);
            const espera = esperandoDesde(t);
            const dono = userName(users, t.lead?.owner_id);
            const nome = threadTitle(t);
            // O próprio nome repetido em 40 linhas é ruído: só mostra o dono
            // quando ele NÃO é você.
            const mostraDono = Boolean(dono) && t.lead?.owner_id !== currentUser?.id;

            return (
              <div key={`wa-${t.lead_id}`} className="wa-row"
                   data-ativa={ativa} data-fixada={fixada}
                   data-esperando={Boolean(espera)} data-nao-lida={naoLidas > 0}
                   onContextMenu={(e) => { e.preventDefault(); setMenu({ pos: { x: e.clientX, y: e.clientY }, t }); }}
                   onTouchStart={(e) => { alvoToque.current = t; toque.onTouchStart(e); }}
                   onTouchMove={toque.onTouchMove}
                   onTouchEnd={toque.onTouchEnd}
                   onTouchCancel={toque.onTouchCancel}>
                <button
                  onClick={() => onPick(t)}
                  className="wa-row-btn w-full text-left flex items-start gap-3 pl-3 pr-10 py-2.5"
                >
                  <WaAvatar nome={nome} url={t.avatar_url} size={40} canal="whatsapp" />

                  <span className="flex-1 min-w-0">
                    {/* linha 1 — nome + hora */}
                    <span className="flex items-baseline gap-2">
                      <span className="wa-row-nome flex-1 min-w-0 truncate text-[14px] font-medium"
                            style={{ color: "var(--ink)" }}>
                        {nome}
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums"
                            style={{ color: espera ? "var(--red)" : "var(--ink3)" }}>
                        {shortWhen(t.last_at)}
                      </span>
                    </span>

                    {/* linha 2 — prévia + não lidas (altura sempre igual) */}
                    <span className="flex items-center gap-2 mt-0.5">
                      <span className="wa-row-preview flex-1 min-w-0 truncate text-[12px]"
                            style={{ color: "var(--ink2)" }}>
                        {t.last_direction === "out" && <span style={{ color: "var(--ink3)" }}>você: </span>}
                        {/* Sem os sinais de formatação: numa linha só, truncada,
                            negrito não ajuda — e `*Victor Hugo*` só rouba espaço. */}
                        {waPlain(t.last_message) || formatPhoneDisplay(t.lead?.phone) || "—"}
                      </span>
                      {naoLidas > 0 && (
                        <span className="shrink-0 min-w-[19px] h-[19px] px-1.5 rounded-full text-white text-[11px] font-semibold grid place-items-center tabular-nums"
                              style={{ background: "var(--wa-bright)" }}>
                          {naoLidas > 99 ? "99+" : naoLidas}
                        </span>
                      )}
                    </span>

                    {/* linha 3 — meta. Uma linha só, com truncate: nunca quebra. */}
                    {(espera || mostraDono) && (
                      <span className="flex items-center gap-2 mt-1 min-w-0 text-[11px]">
                        {espera && (
                          <span className="shrink-0 font-semibold" style={{ color: "var(--red)" }}>
                            esperando {humanizarEspera(espera)}
                          </span>
                        )}
                        {mostraDono && (
                          <span className="min-w-0 truncate" style={{ color: "var(--ink3)" }}>{dono}</span>
                        )}
                      </span>
                    )}
                  </span>
                </button>

                {/* Alfinete FORA do botão: interativo dentro de interativo é HTML
                    inválido e deixava fixar inalcançável por teclado. */}
                <button
                  onClick={() => alternarFixar(t.lead_id)}
                  aria-pressed={fixada}
                  aria-label={fixada ? `Desafixar ${nome}` : `Fixar ${nome} no topo`}
                  title={fixada ? "Desafixar" : "Fixar no topo"}
                  className="wa-pin absolute right-2 top-2.5 w-8 h-8 grid place-items-center rounded-lg"
                >
                  <IconPin size={13} filled={fixada} />
                </button>
              </div>
            );
          })
        )}
        {dados && (
          <div className="py-3 px-3">
            <WaPaginacao pagina={pagina} total={dados.total} porPagina={POR_PAGINA_CONVERSAS}
                         carregando={carregando} onIr={setPagina} />
          </div>
        )}
      </div>

      <WaMenuContexto
        pos={menu?.pos ?? null}
        titulo={menu ? threadTitle(menu.t) : null}
        itens={menu ? itensMenu(menu.t) : []}
        onFechar={() => setMenu(null)}
      />
    </div>
  );
}
