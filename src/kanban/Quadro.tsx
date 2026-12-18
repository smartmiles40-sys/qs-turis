// src/kanban/Quadro.tsx
// -----------------------------------------------------------------------------
// As PEÇAS do quadro (o estado mora no KanbanApp): coluna com faixa colorida,
// cartão no formato do Bitrix, mini-formulário "Negócio rápido" e as zonas de
// Ganho/Perdido que aparecem embaixo ao arrastar.
// Arrastar usa o drag-and-drop nativo do navegador (o mesmo do Pipeline do
// Closer, src/closer/PipelinePage.tsx) — sem biblioteca nova.
// -----------------------------------------------------------------------------
import { useState, type DragEvent, type FormEvent, type ReactNode } from "react";
import { Avatar, Btn } from "@/components/ui";
import {
  corDaEtapa, corDoTextoSobre, formatarCampo, formatarDinheiro, numeroDoDinheiro, quandoFoiCriado, somaDosCartoes,
  tempoCurto, tituloDoCartao, valorDoCampo,
} from "./logica";
import type { NovoNegocio } from "./api";
import type { ExtrasDoLead, KbCampo, KbCartao, KbEtapa } from "./tipos";
import type { SeloKb } from "./vendaPipeline";

export interface EstadoColuna {
  cartoes: KbCartao[];
  total: number | null;
  carregando: boolean;
  erro: string | null;
}

/** Campos que já têm lugar próprio no cartão (não repetem na lista de campos). */
const JA_NO_CARTAO = new Set(["valor", "contato", "responsavel", "titulo"]);

const ic = (d: ReactNode) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const IC_TEL = ic(<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />);
const IC_MAIL = ic(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>);
const IC_CHAT = ic(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />);

// ── Coluna ───────────────────────────────────────────────────────────────────
export function Coluna({ etapa, estado, alvo, arrastandoAlgo, onEntrar, onSoltar, onMais, onNovo, novoAberto, menu, somaExata, children }: {
  etapa: KbEtapa;
  estado: EstadoColuna | undefined;
  /** Um cartão está sendo arrastado por cima desta coluna. */
  alvo: boolean;
  arrastandoAlgo: boolean;
  onEntrar: () => void;
  onSoltar: () => void;
  onMais: () => void;
  onNovo: () => void;
  /** O mini-form de "Negócio rápido" aberto nesta coluna (vai antes dos cartões). */
  novoAberto: ReactNode;
  /** O "⋯" de renomear/cor/mover/apagar (só pra quem pode mexer nas colunas — 0503). */
  menu?: ReactNode;
  /** Soma exata da coluna com os filtros (funil de vendas). Sem ela, soma o que carregou. */
  somaExata?: number | null;
  children: ReactNode;
}) {
  const cor = corDaEtapa(etapa);
  const cartoes = estado?.cartoes ?? [];
  const total = estado?.total ?? null;
  const temMais = somaExata == null && total != null && cartoes.length < total;
  const soma = somaExata ?? somaDosCartoes(cartoes);
  return (
    <section className={`kb-col${alvo ? " kb-col--alvo" : ""}`} aria-label={`Coluna ${etapa.nome}`}
      onDragOver={(e: DragEvent) => { if (arrastandoAlgo) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
      onDragEnter={(e: DragEvent) => { if (arrastandoAlgo) { e.preventDefault(); onEntrar(); } }}
      onDrop={(e: DragEvent) => { e.preventDefault(); onSoltar(); }}>
      {/* cabeçalho fora da faixa recortada (clip-path), senão o menu "⋯" ficaria cortado */}
      <div className="kb-col__cab">
        <div className="kb-faixa" style={{ background: cor, color: corDoTextoSobre(cor) }}>
          <span className="kb-faixa__nome" title={etapa.nome}>{etapa.nome}</span>
          <span className="kb-faixa__n">{total ?? (estado?.carregando ? "…" : cartoes.length)}</span>
        </div>
        {menu}
      </div>
      {/* Soma em R$: soma o que já carregou; com mais cartões pra baixo vira "≥" */}
      <div className="kb-col__soma" title={temMais ? "Soma dos cartões carregados — a coluna tem mais" : "Soma da coluna"}>
        {temMais ? "≥ " : ""}{formatarDinheiro(soma)}
      </div>
      <button type="button" className="kb-col__novo" onClick={onNovo}>+ Negócio rápido</button>
      <div className="kb-col__lista">
        {novoAberto}
        {children}
        {estado?.erro && <div className="kb-cartao__erro">{estado.erro}</div>}
        {!estado?.carregando && !estado?.erro && !cartoes.length && <div className="kb-col__vazia">Nenhum negócio</div>}
        {estado?.carregando && <div className="kb-col__vazia">Carregando…</div>}
        {temMais && !estado?.carregando && (
          <button type="button" className="kb-col__mais" onClick={onMais}>Carregar mais ({total! - cartoes.length})</button>
        )}
      </div>
    </section>
  );
}

// ── Cartão ───────────────────────────────────────────────────────────────────
export function CartaoKb({ cartao, cor, campos, extras, nomes, salvando, arrastando, agora, onAbrir, onAtividade, onArrastar, onSoltarArrasto, hashDoLead, selos }: {
  cartao: KbCartao;
  cor: string;
  /** Campos marcados "no cartão" (já filtrados e ordenados). */
  campos: KbCampo[];
  extras: ExtrasDoLead | null;
  nomes: Map<string, string>;
  salvando: boolean;
  arrastando: boolean;
  agora: Date;
  onAbrir: () => void;
  onAtividade: () => void;
  onArrastar: () => void;
  onSoltarArrasto: () => void;
  hashDoLead: (leadId: string) => string;
  /** Selos da venda do Pipeline (Comercial 1, 18/12). */
  selos?: SeloKb[];
}) {
  const resp = (cartao.responsavel_id ? nomes.get(cartao.responsavel_id) : null) ?? cartao.responsavel_nome ?? null;
  const linhas = campos.filter((c) => !JA_NO_CARTAO.has(c.chave))
    .map((c) => ({ c, t: formatarCampo(c, valorDoCampo(cartao, c, extras, agora), { usuarios: nomes, moeda: cartao.moeda }) }))
    .filter((x) => x.t);
  const mostraValor = campos.some((c) => c.chave === "valor");
  const mostraContato = campos.some((c) => c.chave === "contato");
  const titulo = tituloDoCartao(cartao);
  const parar = (e: { stopPropagation: () => void }) => e.stopPropagation();
  const tel = cartao.telefone?.replace(/[^\d+]/g, "");

  return (
    <div role="button" tabIndex={0} draggable={!salvando}
      className={`kb-cartao${arrastando ? " kb-cartao--arrastando" : ""}${salvando ? " kb-cartao--salvando" : ""}`}
      style={{ borderLeftColor: cor }}
      onClick={onAbrir}
      onKeyDown={(e) => { if (e.key === "Enter") onAbrir(); }}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", cartao.id); e.dataTransfer.effectAllowed = "move"; onArrastar(); }}
      onDragEnd={onSoltarArrasto}
      aria-label={`${titulo}. Abrir a ficha`}>
      <span className="kb-cartao__t">
        {titulo}
        {cartao.titulo && cartao.bitrix_deal_id && !titulo.includes(String(cartao.bitrix_deal_id)) && <span className="kb-cartao__id">#{cartao.bitrix_deal_id}</span>}
      </span>
      {mostraValor && <span className="kb-cartao__valor">{formatarDinheiro(cartao.valor, cartao.moeda)}</span>}
      {mostraContato && cartao.contato_nome && (
        cartao.lead_id
          ? <a className="kb-cartao__contato" href={`/${hashDoLead(cartao.lead_id)}`} target="_blank" rel="noopener noreferrer" onClick={parar} title="Abrir o lead no QS">{cartao.contato_nome}</a>
          : <span style={{ fontSize: 13 }}>{cartao.contato_nome}</span>
      )}
      <span className="kb-cartao__quando">{quandoFoiCriado(cartao.criado_em_bitrix ?? cartao.criado_em, agora)}</span>
      {selos && selos.length > 0 && (
        <span className="kb-selos">{selos.map((x) => <span key={x.texto} className={`kb-sl${x.tom === "neutro" ? "" : ` kb-sl--${x.tom}`}`}>{x.texto}</span>)}</span>
      )}
      {linhas.map(({ c, t }) => (
        <span key={c.id} className="kb-cartao__campo"><span>{c.rotulo}</span><span>{t}</span></span>
      ))}
      {cartao.bitrix_erro && <span className="kb-cartao__erro" title={cartao.bitrix_erro}>Falha no Bitrix: {cartao.bitrix_erro}</span>}
      <span className="kb-cartao__icones">
        <a className="kb-ic" href={tel ? `tel:${tel}` : undefined} aria-disabled={!tel} onClick={parar} title={cartao.telefone ? `Ligar: ${cartao.telefone}` : "Sem telefone"}>{IC_TEL}</a>
        <a className="kb-ic" href={cartao.email ? `mailto:${cartao.email}` : undefined} aria-disabled={!cartao.email} onClick={parar} title={cartao.email ?? "Sem e-mail"}>{IC_MAIL}</a>
        {/* A conversa mora no lead do QS (WhatsApp oficial), não no wa.me */}
        <a className="kb-ic" href={cartao.lead_id ? `/${hashDoLead(cartao.lead_id)}` : undefined} target="_blank" rel="noopener noreferrer"
          aria-disabled={!cartao.lead_id} onClick={parar} title={cartao.lead_id ? "Abrir a conversa no lead do QS" : "Sem lead no QS"}>{IC_CHAT}</a>
      </span>
      <span className="kb-cartao__pe">
        <button type="button" className="kb-cartao__ativ" onClick={(e) => { e.stopPropagation(); onAtividade(); }}>+ Atividade</button>
        <span className="kb-cartao__tempo" title="Desde a última mudança">{tempoCurto(cartao.modificado_em_bitrix ?? cartao.sincronizado_em, agora)}</span>
        {resp ? <span title={resp}><Avatar name={resp} size={22} /></span> : <span className="kb-cartao__tempo" style={{ marginLeft: 0 }} title="Sem responsável no QS">—</span>}
      </span>
    </div>
  );
}

// ── Negócio rápido ───────────────────────────────────────────────────────────
/** Mini-form: título, valor, contato e telefone (+ coluna, quando vem do "+ Criar"). */
export function NegocioRapido({ funilId, etapaId, etapas, responsavelId, onCriar, onCancelar, compacto }: {
  funilId: string;
  etapaId: string;
  /** Passando as colunas, aparece o seletor de coluna (botão "+ Criar" do topo). */
  etapas?: KbEtapa[];
  responsavelId: string;
  onCriar: (n: NovoNegocio) => Promise<void>;
  onCancelar: () => void;
  compacto?: boolean;
}) {
  const [titulo, setTitulo] = useState("");
  const [valor, setValor] = useState("");
  const [contato, setContato] = useState("");
  const [telefone, setTelefone] = useState("");
  const [etapa, setEtapa] = useState(etapaId);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!titulo.trim() && !contato.trim()) { setErro("Dê um título ou o nome do contato."); return; }
    setSalvando(true);
    setErro(null);
    try {
      await onCriar({
        funil_id: funilId, etapa_id: etapa, titulo: titulo.trim() || contato.trim(),
        valor: numeroDoDinheiro(valor), responsavel_id: responsavelId,
        contato_nome: contato.trim() || undefined, telefone: telefone.trim() || undefined,
      });
    } catch (er) {
      setErro(er instanceof Error ? er.message : "Não deu pra criar o negócio.");
      setSalvando(false);
    }
  }

  const form = (
    <form className="kb-form" onSubmit={enviar} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancelar(); } }}>
      {etapas && (
        <label>Coluna
          <select className="kb-sel" value={etapa} onChange={(e) => setEtapa(e.target.value)}>
            {etapas.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </label>
      )}
      <label>{compacto ? null : "Título do negócio"}<input className="kb-in" autoFocus placeholder="Título do negócio" value={titulo} onChange={(e) => setTitulo(e.target.value)} /></label>
      <label>{compacto ? null : "Valor (R$)"}<input className="kb-in" inputMode="decimal" placeholder="Valor (R$)" value={valor} onChange={(e) => setValor(e.target.value)} /></label>
      <label>{compacto ? null : "Contato"}<input className="kb-in" placeholder="Nome do contato" value={contato} onChange={(e) => setContato(e.target.value)} /></label>
      <label>{compacto ? null : "Telefone"}<input className="kb-in" type="tel" placeholder="Telefone" value={telefone} onChange={(e) => setTelefone(e.target.value)} /></label>
      {erro && <span className="kb-erro-txt">{erro}</span>}
      <div className="kb-form__acoes">
        <Btn size="sm" variant="ghost" onClick={onCancelar} disabled={salvando}>Cancelar</Btn>
        <Btn size="sm" variant="primary" type="submit" disabled={salvando}>{salvando ? "Criando no Bitrix…" : "Salvar"}</Btn>
      </div>
    </form>
  );
  if (compacto) return <div className="kb-mini">{form}</div>;
  return (
    <div className="kb-fundo" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancelar(); }}>
      <div className="kb-modal" role="dialog" aria-modal="true" aria-label="Novo negócio">
        <h2>Novo negócio</h2>
        {form}
      </div>
    </div>
  );
}

// ── Zonas de ganho / perdido ─────────────────────────────────────────────────
export function Zonas({ etapas, alvo, onEntrar, onSoltar }: {
  etapas: KbEtapa[]; alvo: string | null; onEntrar: (id: string) => void; onSoltar: (id: string) => void;
}) {
  if (!etapas.length) return null;
  return (
    <div className="kb-zonas" aria-label="Solte aqui para finalizar o negócio">
      {etapas.map((e) => (
        <div key={e.id} className={`kb-zona kb-zona--${e.semantica === "ganho" ? "ganho" : "perdido"}${alvo === e.id ? " kb-zona--alvo" : ""}`}
          onDragOver={(ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = "move"; }}
          onDragEnter={(ev) => { ev.preventDefault(); onEntrar(e.id); }}
          onDrop={(ev) => { ev.preventDefault(); onSoltar(e.id); }}>
          {e.semantica === "ganho" ? "✓ " : "✕ "}{e.nome}
        </div>
      ))}
    </div>
  );
}
