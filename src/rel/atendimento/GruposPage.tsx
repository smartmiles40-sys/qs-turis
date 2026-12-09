// src/rel/atendimento/GruposPage.tsx
// -----------------------------------------------------------------------------
// GRUPOS do WhatsApp do Relacionamento (0137, 15/10/2026).
//
// Os grupos do número do Relacionamento chegam por uma ligação SEPARADA
// (Evolution, QR) — a API oficial da Meta não entrega grupo. Essa ligação só
// trata grupo: conversa com pessoa nunca entra aqui, e o envio só sai pra grupo.
// Mesmo visual do Atendimento (WA_CSS), sem SLA nem etiquetas.
// 28/10 (0219): foto do grupo, fixar no topo, marcar como lida/não lida (botão
// direito), filtros (não lidas / sem viagem) e "Ligar às viagens" (sugestões).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import ConversaGrupo from "./ConversaGrupo";
import { WA_CSS, horaDaLista } from "./waUi";
import { FotoGrupo } from "./GrupoExtras";
import { VincularGruposModal } from "./VinculoGrupo";
import MenuContexto, { ICO, posicaoDoEvento, type ItemMenu, type PosicaoMenu } from "./MenuContexto";
import ModeloModal from "./ModeloModal";
import { variantesBr } from "./Organizar";
import { carregarGrupo, estadoDosGrupos, fixarGrupo, listarGrupos, marcarGrupo, marcarGrupoLido, ordenarGrupos, paginaDeGrupos, sincronizarGrupos, type FiltroGrupos, type Grupo } from "../lib/grupos";
import { Paginacao } from "../ui";
import { supabase } from "@/lib/supabase";

/** Enquanto a aba está visível, roda `fn` a cada `ms` (e ao voltar pra aba). Uma de cada vez:
 *  se a anterior ainda não voltou (banco lento), pula esta volta em vez de empilhar (22/10). */
function useRepetir(fn: () => unknown, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let rodando = false;
    const vez = () => {
      if (document.hidden || rodando) return;
      rodando = true;
      void Promise.resolve().then(() => ref.current()).catch(() => undefined).finally(() => { rodando = false; });
    };
    const t = setInterval(vez, ms);
    document.addEventListener("visibilitychange", vez);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", vez); };
  }, [ms]);
}

const nomeDoGrupo = (g: Grupo) => g.nome?.trim() || "Grupo sem nome";
/** Grupos por página (09/12, Bruno: "tem que ter página 1 e etc."). */
const POR_PAGINA = 50;

export default function GruposPage({ grupoJid, abrir, abrirConversa, abas }: {
  grupoJid: string | null; abrir: (jid: string | null) => void;
  /** Abas do Atendimento (Em viagem · Conversas · Grupos · Chamados) — 01/12. */
  abas?: ReactNode;
  /** Conversa no número oficial do Relacionamento (Atendimento). */
  abrirConversa: (id: string) => void;
}) {
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [modeloPara, setModeloPara] = useState<{ telefone: string; nome: string } | null>(null);

  // "Conversar no privado" (21/10): já tem conversa no número do Relacionamento → abre;
  // senão a Meta só deixa começar com modelo aprovado. Nada sai pela ligação dos grupos.
  const chamarNoPrivado = async (telefone: string, nome: string) => {
    const { data, error } = await supabase.from("rel_wa_conversas").select("id").in("telefone", variantesBr(telefone))
      .order("atualizado_em", { ascending: false }).limit(1);
    if (error) { setAviso("Não consegui procurar a conversa dessa pessoa. Tente de novo."); return; }
    const id = (data?.[0] as { id: string } | undefined)?.id;
    if (id) abrirConversa(id);
    else setModeloPara({ telefone, nome });
  };
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [buscaBanco, setBuscaBanco] = useState("");
  const [total, setTotal] = useState(0);
  const [temVinculo, setTemVinculo] = useState(false); // 0219 já rodou no banco?
  const [estado, setEstado] = useState<{ conectado: boolean; estado: string; agendadas?: boolean } | null>(null);
  const [filtro, setFiltro] = useState<FiltroGrupos>("todos");
  const [menuGrupo, setMenuGrupo] = useState<{ g: Grupo; pos: PosicaoMenu } | null>(null);
  const [vinculando, setVinculando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  // A busca espera a pessoa parar de digitar (350 ms).
  useEffect(() => { const t = setTimeout(() => setBuscaBanco(busca.trim()), 350); return () => clearTimeout(t); }, [busca]);
  // Página (09/12): mudou o filtro ou a busca → volta pra página 1.
  const chaveFiltro = `${filtro}|${buscaBanco}`;
  const [pag, setPag] = useState({ chave: chaveFiltro, n: 0 });
  const pagina = pag.chave === chaveFiltro ? pag.n : 0;
  const irPagina = useCallback((n: number) => setPag({ chave: chaveFiltro, n: Math.max(0, n) }), [chaveFiltro]);

  // Só a página aberta (50) — o banco filtra, ordena e conta. Resposta atrasada de filtro antigo é descartada.
  const pedidoRef = useRef(0);
  const carregar = useCallback(async () => {
    const meu = ++pedidoRef.current;
    try {
      const r = await paginaDeGrupos({ busca: buscaBanco, filtro, pagina, porPagina: POR_PAGINA });
      if (meu !== pedidoRef.current) return;
      setGrupos(r.grupos); setTotal(r.total); setTemVinculo(r.tem0219);
      const ultima = Math.max(0, Math.ceil(r.total / POR_PAGINA) - 1);
      if (pagina > ultima) irPagina(ultima);
    } catch { /* mantém a lista */ }
    if (meu === pedidoRef.current) setCarregando(false);
  }, [buscaBanco, filtro, pagina, irPagina]);
  useEffect(() => { setCarregando(true); void carregar(); }, [carregar]);
  // Trocou de página: volta pro topo da lista.
  const listaRef = useRef<HTMLDivElement>(null);
  useEffect(() => { listaRef.current?.scrollTo({ top: 0 }); }, [pagina]);
  useRepetir(carregar, 10000);

  // "Ligar às viagens" precisa de todos os grupos: lê só quando abre.
  const [todosGrupos, setTodosGrupos] = useState<Grupo[]>([]);
  useEffect(() => { if (vinculando) listarGrupos().then(setTodosGrupos).catch(() => undefined); }, [vinculando]);

  const conferirEstado = useCallback(async () => {
    try { setEstado(await estadoDosGrupos()); } catch { setEstado({ conectado: false, estado: "erro" }); }
  }, []);
  useEffect(() => { void conferirEstado(); }, [conferirEstado]);
  useRepetir(conferirEstado, 60000);

  const sincronizar = async () => {
    setSincronizando(true); setAviso(null);
    try {
      const r = await sincronizarGrupos();
      setAviso(r.aviso || (r.grupos == null ? "Atualizei os grupos." : `${r.grupos} grupo${r.grupos === 1 ? "" : "s"} encontrado${r.grupos === 1 ? "" : "s"}${r.sairam ? ` · ${r.sairam} que o número saiu` : ""}.`));
      await carregar();
    } catch (e) { setAviso((e as Error).message); }
    setSincronizando(false);
  };

  // Filtro e busca já vêm feitos do banco (09/12).
  const visiveis = grupos;

  // fixar / lida / não lida (só no QS — o celular não muda). Otimista: mexe na lista e confirma no servidor.
  const mexer = async (jid: string, mudanca: Partial<Grupo>, fn: () => Promise<unknown>) => {
    setGrupos((l) => ordenarGrupos(l.map((g) => (g.jid === jid ? { ...g, ...mudanca } : g))));
    try { await fn(); } catch (e) { setAviso((e as Error).message); void carregar(); }
  };
  const itensDoGrupo = (g: Grupo): ItemMenu[] => {
    const lida = !(g.nao_lidas ?? 0) && !g.mencionado_em;
    return [
      { rotulo: "Abrir", icone: ICO.lista, onClick: () => abrir(g.jid) },
      ...(temVinculo ? [{ rotulo: g.fixado_em ? "Desafixar" : "Fixar no topo", icone: ICO.fixar, onClick: () => void mexer(g.jid, { fixado_em: g.fixado_em ? null : new Date().toISOString() }, () => fixarGrupo(g.jid, !g.fixado_em)) }] : []),
      lida
        ? { rotulo: "Marcar como não lida", icone: ICO.lida, onClick: () => void mexer(g.jid, { nao_lidas: 1 }, () => marcarGrupo(g.jid, false)) }
        : { rotulo: "Marcar como lida", icone: ICO.lida, onClick: () => void mexer(g.jid, { nao_lidas: 0, mencionado_em: null }, () => marcarGrupo(g.jid, true)) },
    ];
  };
  // O grupo aberto pode não estar na página (link, outra página): busca ele sozinho.
  const naPagina = grupos.find((g) => g.jid === grupoJid) || null;
  const [grupoFora, setGrupoFora] = useState<Grupo | null>(null);
  const estaNaPagina = !!naPagina;
  useEffect(() => {
    if (!grupoJid || estaNaPagina) return;
    let vivo = true;
    void carregarGrupo(grupoJid).then((g) => { if (vivo) setGrupoFora(g); });
    return () => { vivo = false; };
  }, [grupoJid, estaNaPagina]);
  const aberto = naPagina ?? (grupoFora && grupoFora.jid === grupoJid ? grupoFora : null);
  // abriu o grupo = leu (zera a bolinha e o @)
  useEffect(() => {
    if (!aberto || (!(aberto.nao_lidas ?? 0) && !aberto.mencionado_em)) return;
    void marcarGrupoLido(aberto.jid).then(() => setGrupos((l) => l.map((g) => (g.jid === aberto.jid ? { ...g, nao_lidas: 0, mencionado_em: null } : g))));
  }, [aberto]);

  return (
    <div className="-mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8 wa">
      <style>{WA_CSS}</style>
      {abas}
      {estado && !estado.conectado && (
        <div className="px-4 py-2 text-[13px]" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
          A ligação dos grupos está fora do ar ({estado.estado}) — mensagens novas dos grupos não estão chegando.
        </div>
      )}
      <div className={`flex relative ${abas ? "h-[calc(calc(100dvh/var(--qs-zoom,1))-100px)] lg:h-[calc(calc(100dvh/var(--qs-zoom,1))-44px)]" : "h-[calc(calc(100dvh/var(--qs-zoom,1))-56px)] lg:h-[calc(100dvh/var(--qs-zoom,1))]"}`}>
        <aside className={`${grupoJid ? "hidden lg:flex" : "flex"} flex-col w-full lg:w-[380px] xl:w-[420px] lg:flex-shrink-0 border-r min-h-0 wa-lista`}
          style={{ borderColor: "var(--wa-line)" }}>
          <div className="px-4 pt-4 pb-2 flex items-center gap-2">
            <h1 className="text-[20px] font-bold flex-1" style={{ color: "var(--wa-txt)" }}>Grupos</h1>
            <button type="button" className="wa-icone px-3 py-1.5 text-[13px] font-medium" onClick={sincronizar} disabled={sincronizando}
              title="Buscar os grupos do número no WhatsApp">
              {sincronizando ? "Buscando…" : "Atualizar lista"}
            </button>
            {temVinculo && (
              <button type="button" className="wa-icone px-3 py-1.5 text-[13px] font-medium" onClick={() => setVinculando(true)} title="Ligar os grupos às expedições, com sugestão pelo nome">
                Ligar às viagens
              </button>
            )}
          </div>
          <div className="px-3 pb-2">
            <input className="wa-campo w-full px-3 py-2 text-[14px]" style={{ background: "var(--wa-head)" }} placeholder="Pesquisar grupo"
              value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Pesquisar grupo" />
          </div>
          <div className="px-3 pb-2 flex gap-1.5 flex-wrap" role="tablist" aria-label="Filtrar grupos">
            {([["todos", "Todos"], ["naolidas", "Não lidas"], ...(temVinculo ? [["comviagem", "Com viagem"], ["semviagem", "Sem viagem"]] : [])] as [typeof filtro, string][]).map(([id, r]) => (
              <button key={id} type="button" role="tab" aria-selected={filtro === id} onClick={() => setFiltro(id)}
                className="px-3 py-1 rounded-full text-[13px]"
                style={filtro === id ? { background: "rgba(0,168,132,.15)", color: "var(--wa-green-ink)", fontWeight: 600 } : { background: "var(--wa-head)", color: "var(--wa-meta)" }}>{r}</button>
            ))}
          </div>
          {aviso && <p className="px-4 pb-2 text-[12.5px]" style={{ color: "var(--wa-meta)" }}>{aviso}</p>}
          <div ref={listaRef} className="flex-1 overflow-y-auto min-h-0">
            {carregando && visiveis.length === 0 && <p className="px-4 py-6 text-[13px]" style={{ color: "var(--wa-meta)" }}>Carregando…</p>}
            {!carregando && visiveis.length === 0 && (
              <div className="px-6 py-10 text-center text-[13.5px]" style={{ color: "var(--wa-meta)" }}>
                {busca ? "Nenhum grupo com esse nome." : <>Nenhum grupo ainda. Clique em <strong>Atualizar lista</strong> para buscar os grupos do número.</>}
              </div>
            )}
            {visiveis.map((g) => (
              <button key={g.jid} type="button" onClick={() => abrir(g.jid)} aria-current={g.jid === grupoJid}
                onContextMenu={(e) => { e.preventDefault(); setMenuGrupo({ g, pos: posicaoDoEvento(e) }); }}
                className="wa-item w-full text-left flex items-center gap-3 px-3 py-2.5">
                <FotoGrupo grupo={g} />
                <span className="flex-1 min-w-0 border-b pb-2.5 -mb-2.5" style={{ borderColor: "var(--wa-line)" }}>
                  <span className="flex items-baseline gap-2">
                    <span className="flex-1 truncate text-[16px]" style={{ color: "var(--wa-txt)" }}>{nomeDoGrupo(g)}</span>
                    <span className="text-[12px] flex-shrink-0" style={{ color: (g.nao_lidas ?? 0) > 0 ? "var(--wa-green)" : "var(--wa-meta)", fontWeight: (g.nao_lidas ?? 0) > 0 ? 600 : 400 }}>{horaDaLista(g.ultima_msg_em)}</span>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="flex-1 min-w-0 truncate text-[14px]" style={{ color: (g.nao_lidas ?? 0) > 0 ? "var(--wa-txt)" : "var(--wa-meta)" }}>{g.ultima_msg || (g.participantes ? `${g.participantes} participantes` : "")}</span>
                    {/* igual ao WhatsApp: @ quando marcaram o número, bolinha verde com as não lidas */}
                    {g.fixado_em && <span className="flex-shrink-0" title="Fixado" aria-label="Fixado" style={{ color: "var(--wa-meta)" }}>
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M16 3l5 5-3 1-4 4 1 5-2 2-4-4-5 5-1-1 5-5-4-4 2-2 5 1 4-4z" /></svg>
                    </span>}
                    {g.mencionado_em && <span className="w-5 h-5 rounded-full flex-shrink-0 inline-flex items-center justify-center text-[12px] font-bold" style={{ background: "var(--wa-green)", color: "#fff" }} title="Marcaram o número neste grupo" aria-label="Marcaram o número neste grupo">@</span>}
                    {(g.nao_lidas ?? 0) > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full flex-shrink-0 inline-flex items-center justify-center text-[11.5px] font-bold tabular-nums" style={{ background: "var(--wa-green)", color: "#fff" }} aria-label={`${g.nao_lidas} não lidas`}>{g.nao_lidas! > 99 ? "99+" : g.nao_lidas}</span>}
                  </span>
                </span>
              </button>
            ))}
          </div>
          <Paginacao pagina={pagina} total={total} porPagina={POR_PAGINA} onIr={irPagina} carregando={carregando}
            className="px-3 py-1.5 flex-shrink-0" style={{ borderTop: "1px solid var(--wa-line)", color: "var(--wa-meta)" }} />
        </aside>
        <section className={`${grupoJid ? "flex" : "hidden lg:flex"} flex-1 flex-col min-w-0 min-h-0`}>
          {aberto ? <ConversaGrupo key={aberto.jid} grupo={aberto} onVoltar={() => abrir(null)} onMudou={carregar} onPrivado={(t, n) => void chamarNoPrivado(t, n)} onAbrirConversa={abrirConversa} agendadasLigadas={estado?.agendadas ?? null} />
            : (
              <div className="flex-1 flex items-center justify-center px-8 text-center wa-cab">
                <p className="text-[14px] max-w-sm" style={{ color: "var(--wa-meta)" }}>
                  Escolha um grupo à esquerda. Por aqui só passam <strong>grupos</strong> — conversas com pessoas continuam em Conversas.
                </p>
              </div>
            )}
        </section>
      </div>
      <MenuContexto pos={menuGrupo?.pos ?? null} itens={menuGrupo ? itensDoGrupo(menuGrupo.g) : []} onFechar={() => setMenuGrupo(null)} rotulo="Opções do grupo" />
      <VincularGruposModal aberto={vinculando} grupos={todosGrupos.length ? todosGrupos : grupos} onFechar={() => setVinculando(false)} onMudou={() => void carregar()} />
      <ModeloModal aberto={!!modeloPara} alvo={{ telefone: modeloPara?.telefone }} nomeCliente={modeloPara?.nome ?? null}
        onFechar={() => setModeloPara(null)}
        onEnviado={(id) => { setModeloPara(null); if (id) abrirConversa(id); else setAviso("Modelo enviado. Quando a pessoa responder, a conversa libera."); }} />
    </div>
  );
}
