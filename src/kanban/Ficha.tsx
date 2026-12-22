// src/kanban/Ficha.tsx
// -----------------------------------------------------------------------------
// FICHA do negócio, no formato do Bitrix: painel grande que abre por cima do
// quadro. Em cima, o título e a barra de etapas em setas (clicar move). À
// esquerda, os campos agrupados (clicar edita). À direita, a LINHA DO TEMPO única
// (o que o QS grava do lead + o histórico do Bitrix) com a caixa de comentário.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Avatar, Btn } from "@/components/ui";
import CampoEditavel from "./CampoEditavel";
import VendaDoCartao from "./VendaDoCartao";
import {
  agruparCampos, agruparPorDia, camposDoFunil, corDaEtapa, corDoTextoSobre, formatarDinheiro, formatarHora,
  linkDoBitrix, separarEtapas, tituloDoCartao, valorDoCampo,
} from "./logica";
import {
  carregarCartao, comentar, extrasDosLeads, linhaDoTempo, listarCampos, listarEtapas, puxarHistorico, salvarCampo,
} from "./api";
import type { ExtrasDoLead, ItemLinhaDoTempo, KbCampo, KbCartao, KbEtapa, UsuarioQs } from "./tipos";
import { BarraDaVenda } from "./VendaNaFicha";
import { vendasDosCartoes } from "./vendaApi";
import { FUNIL_DO_PIPELINE, dealDaVenda, dealsDoCartao, type VendaDoCartaoKb } from "./vendaPipeline";

const ic = (d: ReactNode) => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
/** Ícone de cada tipo de item da linha do tempo. */
const ICONE_TIPO: Record<string, ReactNode> = {
  entrada: ic(<><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" /><path d="m10 17 5-5-5-5M15 12H3" /></>),
  whatsapp: ic(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />),
  ligacao: ic(<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />),
  tarefa: ic(<><path d="m9 11 3 3 8-8" /><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9" /></>),
  nota: ic(<><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6M8 13h8M8 17h5" /></>),
  reuniao: ic(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>),
  etapa: ic(<><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>),
  comentario: ic(<><path d="M4 4h16v12H5.2L4 17.2z" /><path d="M8 9h8M8 12h5" /></>),
  campo: ic(<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>),
  responsavel: ic(<><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0M19 8v6M22 11h-6" /></>),
  closer: ic(<><circle cx="12" cy="8" r="4" /><path d="M5 21a7 7 0 0 1 14 0" /></>),
  criado: ic(<path d="M12 5v14M5 12h14" />),
};
const ICONE_PADRAO = ic(<circle cx="12" cy="12" r="3" />);

export default function Ficha({ cartaoId, usuarios, focarComentario, onFechar, onMover, onAtualizado, hashDoLead, usuario, versaoVenda = 0, onAbrirVenda, onAviso }: {
  cartaoId: string;
  usuarios: UsuarioQs[];
  /** Abriu pelo "+ Atividade" do cartão: já com o cursor no comentário. */
  focarComentario?: boolean;
  onFechar: () => void;
  /** Move pelo mesmo caminho do quadro (o quadro se atualiza junto). Lança erro se falhar. */
  onMover: (c: KbCartao, etapaId: string) => Promise<KbCartao>;
  /** Avisa o quadro que o cartão mudou (campo, valor, responsável). */
  onAtualizado: (c: KbCartao) => void;
  hashDoLead: (leadId: string) => string;
  /** Quem está usando (Comercial 1: "Começar a venda" e quem pode mexer — 18/12). */
  usuario?: { id: string; role: string };
  /** Sobe quando a venda pode ter mudado (painel fechado): relê a barra da venda. */
  versaoVenda?: number;
  /** Abre o painel do Pipeline por cima do Kanban. */
  onAbrirVenda?: (negocioId: string, titulo: string, detalhes?: boolean) => void;
  /** Aviso no topo do quadro (ex.: "Venda começada"). */
  onAviso?: (texto: string) => void;
}) {
  const [cartao, setCartao] = useState<KbCartao | null>(null);
  const [etapas, setEtapas] = useState<KbEtapa[]>([]);
  const [campos, setCampos] = useState<KbCampo[]>([]);
  const [extras, setExtras] = useState<ExtrasDoLead | null>(null);
  const [linha, setLinha] = useState<ItemLinhaDoTempo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroMover, setErroMover] = useState<string | null>(null);
  const [movendo, setMovendo] = useState<string | null>(null);
  const [comentario, setComentario] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erroComent, setErroComent] = useState<string | null>(null);
  const caixaComent = useRef<HTMLTextAreaElement>(null);
  // Comercial 1 (18/12): a venda do Pipeline ligada a este negócio. undefined = lendo.
  const [venda, setVenda] = useState<VendaDoCartaoKb | null | undefined>(undefined);
  const [lerVenda, setLerVenda] = useState(0);
  const ehDoPipeline = cartao?.funil_id === FUNIL_DO_PIPELINE;
  const dealVenda = cartao ? dealDaVenda(cartao) : null;
  // Onde procurar a venda: o próprio negócio e, sem venda nele, o do "ID pai".
  const ondeProcurar = cartao ? dealsDoCartao(cartao).join(",") : "";
  // A venda mudou por fora (pergunta respondida, painel fechado): relê o cartão (coluna nova).
  useEffect(() => {
    if (!versaoVenda) return;
    let vivo = true;
    carregarCartao(cartaoId).then((c) => { if (vivo && c) setCartao(c); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [versaoVenda, cartaoId]);
  useEffect(() => {
    if (!ehDoPipeline) return;
    let vivo = true;
    setVenda(undefined);
    if (!ondeProcurar) { setVenda(null); return; }
    const deals = ondeProcurar.split(",");
    vendasDosCartoes(deals)
      // na ordem: o próprio negócio primeiro, o "ID pai" só sem venda no próprio
      .then((m) => { if (vivo) setVenda(deals.map((d) => m.get(d)).find(Boolean) ?? null); })
      .catch(() => { if (vivo) setVenda(null); });
    return () => { vivo = false; };
  }, [ehDoPipeline, ondeProcurar, versaoVenda, lerVenda]);

  const nomes = useMemo(() => new Map(usuarios.map((u) => [u.id, u.name])), [usuarios]);

  const recarregarLinha = useCallback(async () => {
    try { setLinha(await linhaDoTempo(cartaoId)); } catch { setLinha((l) => l ?? []); }
  }, [cartaoId]);

  // Abre: cartão → (colunas, campos, extras do lead, linha do tempo) em paralelo.
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const c = await carregarCartao(cartaoId);
        if (!vivo) return;
        if (!c) { setErro("Este negócio não existe mais (ou você não tem acesso ao funil dele)."); return; }
        setCartao(c);
        const [e, cs, ex] = await Promise.all([
          listarEtapas(c.funil_id), listarCampos(c.funil_id),
          c.lead_id ? extrasDosLeads([c.lead_id]) : Promise.resolve(new Map<string, ExtrasDoLead>()),
        ]);
        if (!vivo) return;
        setEtapas(e);
        setCampos(camposDoFunil(cs, c.funil_id));
        setExtras(c.lead_id ? ex.get(c.lead_id) ?? null : null);
        await recarregarLinha();
        // Negócio fechado pode não ter o histórico importado ainda: pede ao servidor
        // e relê. Se falhar, segue com o que tem (não é erro pra pessoa).
        if (c.fechado) {
          puxarHistorico(c.id).then(() => { if (vivo) void recarregarLinha(); }).catch(() => undefined);
        }
      } catch (e) {
        if (vivo) setErro(e instanceof Error ? e.message : "Não consegui abrir o negócio.");
      }
    })();
    return () => { vivo = false; };
  }, [cartaoId, recarregarLinha]);

  // Esc fecha a ficha
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onFechar]);

  useEffect(() => { if (focarComentario && cartao) caixaComent.current?.focus(); }, [focarComentario, cartao]);

  const grupos = useMemo(() => agruparCampos(campos.filter((c) => c.na_ficha)), [campos]);
  const dias = useMemo(() => agruparPorDia(linha ?? []), [linha]);
  const ordemEtapas = useMemo(() => {
    const s = separarEtapas(etapas);
    return { ...s, todas: [...s.abertas, ...s.ganho, ...s.perdido] };
  }, [etapas]);

  async function mover(etapaId: string) {
    if (!cartao || etapaId === cartao.etapa_id || movendo) return;
    setMovendo(etapaId);
    setErroMover(null);
    try {
      const novo = await onMover(cartao, etapaId);
      setCartao(novo);
      void recarregarLinha();
    } catch (e) {
      setErroMover(e instanceof Error ? e.message : "Não deu pra mover.");
    } finally {
      setMovendo(null);
    }
  }

  async function salvar(campo: KbCampo, valor: unknown) {
    if (!cartao) return;
    const r = await salvarCampo(cartao.id, campo.chave, valor);
    // o servidor devolve o cartão atualizado; se não devolver, relê do banco
    const novo = r.cartao ?? (await carregarCartao(cartao.id)) ?? cartao;
    setCartao(novo);
    onAtualizado(novo);
    void recarregarLinha();
  }

  async function enviarComentario() {
    if (!cartao || !comentario.trim()) return;
    setEnviando(true);
    setErroComent(null);
    try {
      await comentar(cartao.id, comentario.trim());
      setComentario("");
      await recarregarLinha();
    } catch (e) {
      setErroComent(e instanceof Error ? e.message : "Não deu pra comentar.");
    } finally {
      setEnviando(false);
    }
  }

  const atual = etapas.find((e) => e.id === cartao?.etapa_id);
  const idxAtual = ordemEtapas.abertas.findIndex((e) => e.id === cartao?.etapa_id);

  /** Cor de cada seta: as que já passaram ficam com a cor da etapa atual (como no Bitrix). */
  function estiloSeta(e: KbEtapa, i: number) {
    if (!atual) return undefined;
    let pinta = false;
    if (e.semantica === "aberta") pinta = atual.semantica === "ganho" || (atual.semantica === "aberta" && i <= idxAtual);
    else pinta = e.id === atual.id;
    if (!pinta) return undefined;
    const cor = corDaEtapa(atual);
    return { background: cor, color: corDoTextoSobre(cor) };
  }

  return (
    <div className="kb-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onFechar(); }}>
      <aside className="kb-ficha" role="dialog" aria-modal="true" aria-label="Ficha do negócio">
        <div className="kb-ficha__topo">
          <div className="kb-ficha__linha1">
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 className="kb-ficha__titulo">{cartao ? tituloDoCartao(cartao) : "Carregando…"}</h2>
              {cartao && (
                <div className="kb-ficha__sub">
                  <span className="qs-num" style={{ fontWeight: 700, color: "var(--text)", fontSize: 15 }}>{formatarDinheiro(cartao.valor, cartao.moeda)}</span>
                  {cartao.bitrix_deal_id && <span>Negócio #{cartao.bitrix_deal_id}</span>}
                  {(() => {
                    // usuário do QS; se não houver, o nome que está no Bitrix (0500)
                    const respNome = (cartao.responsavel_id ? nomes.get(cartao.responsavel_id) : null) ?? cartao.responsavel_nome;
                    return respNome ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Avatar name={respNome} size={20} />{respNome}
                      </span>
                    ) : null;
                  })()}
                  {cartao.bitrix_deal_id && <a href={linkDoBitrix(cartao.bitrix_deal_id)} target="_blank" rel="noopener noreferrer">Abrir no Bitrix ↗</a>}
                  {cartao.lead_id && <a href={`/${hashDoLead(cartao.lead_id)}`} target="_blank" rel="noopener noreferrer">Abrir lead no QS ↗</a>}
                </div>
              )}
            </div>
            <Btn variant="ghost" onClick={onFechar} aria-label="Fechar a ficha" title="Fechar (Esc)">✕</Btn>
          </div>
          {etapas.length > 0 && (
            <div className="kb-etapas" role="group" aria-label="Etapas — clique para mover">
              {ordemEtapas.todas.map((e) => (
                <button key={e.id} type="button" className={`kb-etapa${e.semantica !== "aberta" ? " kb-etapa--fim" : ""}`}
                  style={estiloSeta(e, ordemEtapas.abertas.indexOf(e))} disabled={!!movendo}
                  aria-current={e.id === cartao?.etapa_id ? "step" : undefined}
                  title={e.id === cartao?.etapa_id ? `${e.nome} (etapa atual)` : `Mover para ${e.nome}`}
                  onClick={() => void mover(e.id)}>
                  {movendo === e.id ? "Movendo…" : e.nome}
                </button>
              ))}
            </div>
          )}
          {erroMover && <div className="qs-alert qs-alert--danger" role="alert"><span className="qs-alert__tx">{erroMover}</span></div>}
          {cartao?.bitrix_erro && <div className="qs-alert qs-alert--warn"><span className="qs-alert__tx">Última falha ao gravar no Bitrix: {cartao.bitrix_erro}</span></div>}
        </div>

        {erro ? (
          <div className="kb-vazio"><div className="qs-alert qs-alert--danger"><span className="qs-alert__tx">{erro}</span></div></div>
        ) : (
          <div className="kb-ficha__corpo">
            {/* ── campos ── */}
            <div className="kb-ficha__esq">
              {!cartao && <p style={{ color: "var(--muted)", fontSize: 13 }}>Carregando…</p>}
              {cartao && ehDoPipeline && usuario && (
                <BarraDaVenda cartao={cartao} venda={venda} deal={dealVenda} usuario={usuario} usuarios={usuarios}
                  onAbrir={(id, detalhes) => onAbrirVenda?.(id, tituloDoCartao(cartao), detalhes)}
                  onComecou={(t) => { onAviso?.(t); setLerVenda((n) => n + 1); }} />
              )}
              {cartao && grupos.map((g) => (
                <section key={g.grupo} className="kb-grupo">
                  <h3>{g.grupo}</h3>
                  {g.campos.map((c) => (
                    <CampoEditavel key={c.id} campo={c} valor={valorDoCampo(cartao, c, extras)} usuarios={usuarios} nomes={nomes}
                      moeda={cartao.moeda} onSalvar={(v) => salvar(c, v)} />
                  ))}
                </section>
              ))}
              {cartao && !grupos.length && <p style={{ color: "var(--muted)", fontSize: 13 }}>Nenhum campo configurado pra ficha deste funil.</p>}
              {/* 17/12 (Everton): a venda do QS amarrada ao negócio — código, itens, pagamentos, links e Pix. */}
              {cartao && <VendaDoCartao contatoBitrixId={cartao.contato_bitrix_id} valor={Number(cartao.valor) || 0} />}
            </div>

            {/* ── linha do tempo ── */}
            <div className="kb-ficha__dir">
              <div className="kb-coment">
                <textarea ref={caixaComent} className="kb-ta" placeholder="Escreva um comentário… (vai pro Bitrix também)"
                  value={comentario} onChange={(e) => setComentario(e.target.value)} disabled={!cartao}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void enviarComentario(); }} />
                <div className="kb-coment__acoes">
                  {erroComent && <span className="kb-erro-txt" style={{ marginRight: "auto" }}>{erroComent}</span>}
                  <span style={{ fontSize: 11, color: "var(--muted)" }}>Ctrl+Enter envia</span>
                  <Btn size="sm" variant="primary" disabled={!comentario.trim() || enviando || !cartao} onClick={() => void enviarComentario()}>
                    {enviando ? "Enviando…" : "Comentar"}
                  </Btn>
                </div>
              </div>
              {linha === null && <p style={{ color: "var(--muted)", fontSize: 13 }}>Carregando a linha do tempo…</p>}
              {linha && !linha.length && <p style={{ color: "var(--muted)", fontSize: 13 }}>Nada registrado ainda.</p>}
              {dias.map((d) => (
                <div key={d.chave} className="kb-dia">
                  <span className="kb-dia__r">{d.rotulo}</span>
                  {d.itens.map((it, i) => (
                    <div key={`${it.quando}-${i}`} className="kb-ev">
                      <span className="kb-ev__ic" aria-hidden>{ICONE_TIPO[it.tipo] ?? ICONE_PADRAO}</span>
                      <div className="kb-ev__caixa">
                        <div className="kb-ev__cab">
                          <strong>{it.titulo || it.tipo}</strong>
                          <span>{formatarHora(it.quando)}</span>
                          {it.quem && <span>· {it.quem}</span>}
                          {it.origem && (
                            <span className={`kb-selo kb-selo--${it.origem === "bitrix" ? "bitrix" : "qs"}`}>{it.origem === "bitrix" ? "Bitrix" : "QS"}</span>
                          )}
                        </div>
                        {it.texto && <div className="kb-ev__txt">{it.texto}</div>}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
