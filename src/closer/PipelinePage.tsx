// src/closer/PipelinePage.tsx
// -----------------------------------------------------------------------------
// O PIPELINE DO CLOSER (0174 → 0205, 26/10/2026): um cartão por cliente.
//
//   Aguardando reunião · Reagendamento · Em cotação · Em negociação · No-show ·
//   Oportunidade futura · Aguardando emissão · Venda cancelada · Perdido ·
//   Venda realizada
//
// Tudo é feito AQUI e vai pro Bitrix depois (na hora; o cron reenvia o que
// ficou pendente). O cartão nasce na reunião agendada e anda sozinho com ela
// (reagendou, no-show, realizada → Em cotação) e com a proposta enviada
// (→ Em negociação). Aguardando emissão só pela ficha de fechamento.
// Cliente que já tinha card no Bitrix: "Trazer do Bitrix" pelo ID do negócio.
// O closer vê só os próprios cartões; a gestão filtra por closer.
// Filtros: período (quando entrou no pipeline), etapa e closer (só a gestão).
// Cada coluna mostra quantos cartões e quanto vale.
// 0351: cartão com família vira PASTA — "Família · N pessoas" e, aberto, quem vai.
// 0352: com contrato por pessoa, a pasta mostra "contratos 2/4 assinados".
// -----------------------------------------------------------------------------
import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { useQsAuth, coordena } from "@/contexts/QsAuthContext";
import { Aviso, Botao, Etiqueta, Modal, Vazio } from "@/rel/ui";
import { TIPOS_DE_VENDA, valorNumerico } from "@/components/sdr/agenda/DesfechoVenda";
import { criarNegocioRapido, ETAPAS, ETAPAS_COM_FORECAST, ETAPAS_COM_MOTIVO, forecastCompleto, salvarNegocio, ETAPAS_FINAIS, NOME_ETAPA, paxDaPrevia, bancoSemPipelineV2, brl, dataBr, emPreVenda, espelharNoBitrix, listarNegocios, moverNegocio, nomeDoLead, seloDaVenda, trazerDoBitrix, useConfigDaArea, type Etapa, type Negocio } from "./lib";
import NegocioPainel, { type LinksDoPainel } from "./NegocioPainel";
import { Avatar, Btn } from "@/components/ui";
import { corDoTextoSobre, tempoCurto } from "@/kanban/logica";
import "@/kanban/kanban.css";
import { MenuColuna } from "@/kanban/Estrutura";
import { useColunasPers } from "@/kanban/colunasPersonalizadas";

const icone = (d: ReactNode) => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>
);
const IC_TEL = icone(<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />);
const IC_MAIL = icone(<><rect x="2" y="4" width="20" height="16" rx="2" /><path d="m22 7-10 6L2 7" /></>);
const IC_CHAT = icone(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z" />);
import { familiasDosNegocios } from "@/venda/familia";
import { ativas, ehFamilia, linhaCurta, resumoContratosFamilia, resumoFamilia, type FamiliaDaVenda } from "@/venda/familiaRegras";

const PERIODOS = [
  { id: "30", rotulo: "Últimos 30 dias" },
  { id: "90", rotulo: "Últimos 90 dias" },
  { id: "365", rotulo: "Último ano" },
  { id: "tudo", rotulo: "Tudo" },
];

export default function PipelinePage({ abrirId, onAbrirId, links }: {
  abrirId: string | null;
  onAbrirId: (id: string | null) => void;
  links: LinksDoPainel;
}) {
  const { currentUser } = useQsAuth();
  const gestao = coordena(currentUser, "comercial");
  const ehCloser = currentUser?.role === "closer";
  const [lista, setLista] = useState<Negocio[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState(() => { try { return localStorage.getItem("qs_closer_periodo") || "90"; } catch { return "90"; } });
  const [etapaFiltro, setEtapaFiltro] = useState<Etapa | "">("");
  const [closerFiltro, setCloserFiltro] = useState("");
  const [closers, setClosers] = useState<{ id: string; name: string }[]>([]);
  const [busca, setBusca] = useState("");
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [alvo, setAlvo] = useState<Etapa | null>(null);
  const [novoNa, setNovoNa] = useState<Etapa | "topo" | null>(null);
  const [perdendo, setPerdendo] = useState<{ id: string; etapa: Etapa; motivo: string } | null>(null);
  // 0450: mover pra Em cotação/Em negociação sem forecast → pede tipo + valor antes.
  const [completando, setCompletando] = useState<{ id: string; etapa: Etapa; tipo: string; valor: string; ocupado?: boolean; erro?: string } | null>(null);
  const [trazendo, setTrazendo] = useState<{ dealId: string; closerId?: string; ocupado: boolean; erro: string | null } | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const config = useConfigDaArea();

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const desde = periodo === "tudo" ? null : new Date(Date.now() - Number(periodo) * 86400000).toISOString();
      // Closer: só os clientes dele.
      setLista(await listarNegocios({ desde, closerId: ehCloser ? currentUser?.id ?? null : closerFiltro || null }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setCarregando(false);
    }
  }, [periodo, closerFiltro, ehCloser, currentUser?.id]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { try { localStorage.setItem("qs_closer_periodo", periodo); } catch { /* sem memória */ } }, [periodo]);
  useEffect(() => {
    if (!gestao) return;
    void supabase.from("qs_users").select("id, name").eq("role", "closer").eq("is_active", true).order("name")
      .then(({ data }) => setClosers((data ?? []) as { id: string; name: string }[]));
  }, [gestao]);

  // ZUMBIS (09/11): cartão em Aguardando reunião/Reagendamento cuja reunião foi
  // CANCELADA e o lead não tem reunião mais nova. Nada anda sozinho — o cartão
  // só ganha um selo pro closer reagendar ou marcar perdido. Uma consulta pelos
  // ids da lista (+1 só pros leads das canceladas).
  const [zumbis, setZumbis] = useState<Set<string>>(new Set());
  useEffect(() => {
    const alvo = lista.filter((n) => (n.etapa === "aguardando_reuniao" || n.etapa === "reagendamento") && n.meeting_id);
    if (!alvo.length) { setZumbis(new Set()); return; }
    let vivo = true;
    void (async () => {
      try {
        const ids = [...new Set(alvo.map((n) => n.meeting_id as string))];
        const canceladas = new Map<string, { lead_id: string; created_at: string }>();
        for (let i = 0; i < ids.length; i += 150) {
          const { data, error } = await supabase.from("qs_meetings").select("id, lead_id, status, created_at")
            .in("id", ids.slice(i, i + 150)).eq("status", "cancelada");
          if (error) return;
          for (const m of (data ?? []) as { id: string; lead_id: string; created_at: string }[]) canceladas.set(m.id, m);
        }
        const novas = new Map<string, string>(); // lead → created_at da reunião não cancelada mais nova
        const leads = [...new Set([...canceladas.values()].map((m) => m.lead_id))];
        for (let i = 0; i < leads.length; i += 150) {
          const { data, error } = await supabase.from("qs_meetings").select("lead_id, created_at")
            .in("lead_id", leads.slice(i, i + 150)).neq("status", "cancelada");
          if (error) return;
          for (const m of (data ?? []) as { lead_id: string; created_at: string }[]) {
            if (!novas.has(m.lead_id) || m.created_at > (novas.get(m.lead_id) as string)) novas.set(m.lead_id, m.created_at);
          }
        }
        const set = new Set<string>();
        for (const n of alvo) {
          const c = canceladas.get(n.meeting_id as string);
          if (!c) continue;
          const nova = novas.get(c.lead_id);
          if (!nova || new Date(nova) <= new Date(c.created_at)) set.add(n.id);
        }
        if (vivo) setZumbis(set);
      } catch { /* selo é extra: falhou, o quadro segue igual */ }
    })();
    return () => { vivo = false; };
  }, [lista]);

  // 0351: a PASTA da família de cada cartão (venda_familia). Extra: falhou, o quadro segue igual.
  const [familias, setFamilias] = useState<Map<string, FamiliaDaVenda>>(new Map());
  const [pastaAberta, setPastaAberta] = useState<Set<string>>(new Set());
  useEffect(() => {
    const ids = lista.filter((n) => n.pre_venda_em || n.consolidada_em).map((n) => n.id);
    if (!ids.length) { setFamilias(new Map()); return; }
    let vivo = true;
    familiasDosNegocios(ids).then((m) => vivo && setFamilias(m)).catch(() => undefined);
    return () => { vivo = false; };
  }, [lista]);

  const filtrados = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return lista.filter((n) => !b || nomeDoLead(n.lead).toLowerCase().includes(b) || (n.lead?.phone ?? "").includes(b));
  }, [lista, busca]);
  // 14/12: nome/cor das colunas editáveis pelo "⋯" (gestão), iguais ao Kanban.
  const { pers, salvar: salvarColuna } = useColunasPers("pipeline_closer_colunas");
  const colunas = useMemo(() => ETAPAS.filter((e) => !etapaFiltro || e.id === etapaFiltro)
    .map((e) => ({ ...e, rotulo: pers[e.id]?.nome || e.rotulo, cor: pers[e.id]?.cor || e.cor })), [etapaFiltro, pers]);
  const porEtapa = useMemo(() => {
    const m = new Map<Etapa, Negocio[]>();
    for (const n of filtrados) m.set(n.etapa, [...(m.get(n.etapa) ?? []), n]);
    return m;
  }, [filtrados]);

  const abertos = filtrados.filter((n) => !ETAPAS_FINAIS.includes(n.etapa));
  // Pré-venda (0207) já é venda pro Dashboard: conta aqui também.
  const vendas = filtrados.filter((n) => n.etapa === "venda_realizada" || n.etapa === "aguardando_emissao" || emPreVenda(n));
  const valorDe = (n: Negocio) => Number(n.ficha?.valor_total ?? n.pre_venda_valor ?? n.valor_previsto ?? 0);

  /** Moveu no QS → manda pro Bitrix na hora (se falhar, o cron tenta de novo). */
  async function mover(id: string, etapa: Etapa, motivo?: string) {
    try {
      setLista((l) => l.map((x) => (x.id === id ? { ...x, etapa } : x)));
      await moverNegocio(id, etapa, motivo);
      void espelharNoBitrix(id)
        .then((r) => { if (!r.ok && r.status === "erro") setAviso(`Mudou no QS, mas o Bitrix recusou: ${r.mensagem}`); })
        .catch(() => null)
        .finally(() => void carregar());
    } catch (e) {
      setAviso((e as Error).message);
    }
    void carregar();
  }

  function soltar(id: string, etapa: Etapa) {
    const n = lista.find((x) => x.id === id);
    if (!n || n.etapa === etapa) return;
    if (etapa === "aguardando_emissao" && !n.consolidada_em) {
      setAviso(emPreVenda(n)
        ? "Pra ir pra Venda lançada, use \"Lançar venda\" no cartão."
        : "Pra ir pra Venda lançada, use \"Lançar venda\" no cartão.");
      onAbrirId(id);
      return;
    }
    // 14/12 (Everton): Venda realizada só pelo "Revisar e finalizar venda" do cartão
    // (confere contrato assinado e 1º pagamento) — arrastar não finaliza.
    if (etapa === "venda_realizada" && n.consolidada_em) {
      setAviso("Pra finalizar, use \"Revisar e finalizar venda\" no cartão: confere se o contrato foi assinado e se o 1º pagamento caiu.");
      onAbrirId(id);
      return;
    }
    if ((etapa === "venda_realizada" || etapa === "venda_cancelada") && !n.consolidada_em) {
      setAviso(`${NOME_ETAPA[etapa]} vale só pra venda fechada. Abra o cartão: "Registrar venda" e depois "Fechar a venda".`);
      return;
    }
    if (ETAPAS_COM_MOTIVO.includes(etapa)) { setPerdendo({ id, etapa, motivo: "" }); return; }
    if (ETAPAS_COM_FORECAST.includes(etapa) && !forecastCompleto(n)) {
      setCompletando({ id, etapa, tipo: n.tipo_venda ?? "", valor: n.valor_previsto ? String(n.valor_previsto).replace(".", ",") : "" });
      return;
    }
    void mover(id, etapa);
  }

  async function trazer() {
    if (!trazendo?.dealId.trim() || trazendo.ocupado) return;
    setTrazendo({ ...trazendo, ocupado: true, erro: null });
    try {
      const r = await trazerDoBitrix(trazendo.dealId, gestao ? trazendo.closerId || closerFiltro || null : null);
      setTrazendo(null);
      setAviso(r.comOutro
        ? `${r.cliente || "Esse cliente"} já está com ${r.com} (cartão em “${NOME_ETAPA[r.etapa]}”). Se for seu, peça pra ${r.com} ou pro gestor passar pra você em “Trocar responsável”.`
        : `${r.cliente || "Cliente"} entrou no quadro em “${NOME_ETAPA[r.etapa]}”${r.com ? `, com ${r.com}` : ""}.`);
      void carregar();
    } catch (e) {
      setTrazendo((t) => (t ? { ...t, ocupado: false, erro: (e as Error).message } : t));
    }
  }

  function depoisDeCriar(texto: string) {
    setNovoNa(null);
    setAviso(texto);
    // o cartão pode ter entrado antes do período escolhido? não: nasce agora.
    void carregar();
  }

  if (abrirId) {
    return <NegocioPainel id={abrirId} onVoltar={() => { onAbrirId(null); void carregar(); }} links={links} />;
  }

  const agora = new Date();
  const hashDoLead = (leadId: string) => `/#closer/lead/${leadId}`;

  return (
    // 14/12/2026 (Everton): mesmo formato do Kanban de Negócios — topo, filtros,
    // colunas com faixa colorida + contador + soma e cartão no formato do Bitrix.
    // Usa as classes kb-* (src/kanban/kanban.css); o comportamento é o de sempre.
    <div className="kb-app kb-pipeline">
      <header className="kb-topo">
        <h1>Pipeline</h1>
        <label className="qs-search kb-busca" style={{ height: 34 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input placeholder="Buscar: cliente ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar cliente" />
        </label>
        <span className="kb-topo__esp" />
        <span className="kb-pipeline__resumo">
          Em aberto <b>{abertos.length}</b> · {brl(abertos.reduce((s, n) => s + valorDe(n), 0))}
          <span aria-hidden> &nbsp;|&nbsp; </span>
          Vendas <b>{vendas.length}</b> · {brl(vendas.reduce((s, n) => s + valorDe(n), 0))}
        </span>
        <Btn onClick={() => void carregar()} title="Recarregar o quadro">Atualizar</Btn>
        {config?.bitrix !== false && <Btn onClick={() => setTrazendo({ dealId: "", closerId: closerFiltro, ocupado: false, erro: null })}>Trazer do Bitrix</Btn>}
        <Btn variant="primary" onClick={() => setNovoNa("topo")}>+ Criar</Btn>
      </header>

      <div className="kb-filtros">
        {gestao && (
          <select className="kb-sel" value={closerFiltro} onChange={(e) => setCloserFiltro(e.target.value)} aria-label="Closer">
            <option value="">Todos os closers</option>
            {closers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        <select className="kb-sel" value={etapaFiltro} onChange={(e) => setEtapaFiltro(e.target.value as Etapa | "")} aria-label="Etapa">
          <option value="">Todas as etapas</option>
          {ETAPAS.map((e) => <option key={e.id} value={e.id}>{e.rotulo}</option>)}
        </select>
        <select className="kb-sel" value={periodo} onChange={(e) => setPeriodo(e.target.value)} aria-label="Período">
          {PERIODOS.map((p) => <option key={p.id} value={p.id}>Entrou: {p.rotulo.toLowerCase()}</option>)}
        </select>
      </div>

      {(aviso || erro || (!carregando && bancoSemPipelineV2)) && (
        <div className="kb-pipeline__avisos">
          {aviso && <Aviso>{aviso} <button className="underline ml-1" onClick={() => setAviso(null)}>ok</button></Aviso>}
          {erro && <Aviso tom="erro">{erro}</Aviso>}
          {!carregando && bancoSemPipelineV2 && (
            <Aviso>Prévia: o banco ainda está na versão antiga do pipeline (falta aplicar a 0205 junto com o deploy). Os cartões antigos aparecem na coluna nova equivalente; não mova nada por aqui.</Aviso>
          )}
        </div>
      )}

      {carregando ? (
        <p className="kb-col__vazia">Carregando…</p>
      ) : !filtrados.length ? (
        <div className="kb-pipeline__avisos">
          <Vazio titulo="Nenhum cliente no pipeline" texto="Toda reunião agendada com você cria um cartão em “Aguardando reunião”. Cliente que já tinha card no Bitrix: use “Trazer do Bitrix”." />
        </div>
      ) : (
        <div className="kb-quadro">
          {colunas.map((col) => {
            const itens = porEtapa.get(col.id) ?? [];
            const total = itens.reduce((s, n) => s + valorDe(n), 0);
            return (
              <section key={col.id} aria-label={`Coluna ${col.rotulo}`} className={`kb-col${alvo === col.id ? " kb-col--alvo" : ""}`}
                onDragOver={(e) => { if (arrastando) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
                onDragEnter={(e) => { if (arrastando) { e.preventDefault(); setAlvo(col.id); } }}
                onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); setArrastando(null); setAlvo(null); if (id) void soltar(id, col.id); }}>
                <div className="kb-col__cab">
                  <div className="kb-faixa" style={{ background: col.cor, color: corDoTextoSobre(col.cor) }}>
                    <span className="kb-faixa__nome" title={col.rotulo}>{col.rotulo}</span>
                    <span className="kb-faixa__n">{itens.length}</span>
                  </div>
                  {gestao && (
                    <MenuColuna simples primeira ultima motivoNaoApaga={null} onApagar={async () => {}}
                      etapa={{ id: col.id, funil_id: "pipeline_closer", nome: col.rotulo, cor: col.cor, ordem: 0, semantica: "aberta", ativo: true }}
                      onEditar={async (m) => { if (m.nome || m.cor) await salvarColuna(col.id, { ...(m.nome ? { nome: m.nome } : {}), ...(m.cor ? { cor: m.cor } : {}) }); }} />
                  )}
                </div>
                <div className="kb-col__soma">{brl(total)}</div>
                {ETAPAS_RAPIDO.includes(col.id) && (
                  <button type="button" className="kb-col__novo" onClick={() => setNovoNa(novoNa === col.id ? null : col.id)}>+ Negócio rápido</button>
                )}
                <div className="kb-col__lista">
                  {novoNa === col.id && (
                    <NegocioRapidoCloser etapa={col.id} closers={gestao ? closers : null} closerInicial={closerFiltro}
                      onCriado={depoisDeCriar} onCancelar={() => setNovoNa(null)} />
                  )}
                  {!itens.length && novoNa !== col.id && <div className="kb-col__vazia">Nenhum cliente</div>}
                  {itens.map((n) => {
                    const atrasada = n.proxima_acao_em && new Date(n.proxima_acao_em).getTime() < Date.now();
                    const fam = familias.get(n.id);
                    const pasta = fam && ehFamilia(fam) ? fam : null;
                    const aberta = pastaAberta.has(n.id);
                    const tel = n.lead?.phone?.replace(/[^\d+]/g, "");
                    const pax = paxDaPrevia(n.previa);
                    const selo = seloDaVenda(n);
                    const parar = (e: { stopPropagation: () => void }) => e.stopPropagation();
                    return (
                      <div key={n.id} role="button" tabIndex={0} draggable
                        className={`kb-cartao${arrastando === n.id ? " kb-cartao--arrastando" : ""}`}
                        style={{ borderLeftColor: col.cor, ...(pasta ? { boxShadow: "3px 3px 0 0 var(--border)" } : {}) }}
                        onClick={() => onAbrirId(n.id)}
                        onKeyDown={(e) => { if (e.key === "Enter") onAbrirId(n.id); }}
                        onDragStart={(e) => { e.dataTransfer.setData("text/plain", n.id); e.dataTransfer.effectAllowed = "move"; setArrastando(n.id); }}
                        onDragEnd={() => { setArrastando(null); setAlvo(null); }}
                        aria-label={`${nomeDoLead(n.lead)}. Abrir o cartão`}>
                        <span className="kb-cartao__t">
                          {nomeDoLead(n.lead)}
                          {n.lead?.bitrix_id && <span className="kb-cartao__id">#{n.lead.bitrix_id}</span>}
                        </span>
                        <span className="kb-cartao__valor">{valorDe(n) ? brl(valorDe(n)) : "R$ 0,00"}</span>
                        <span className="kb-cartao__quando">Entrou em {dataBr(n.criado_em)}</span>
                        {gestao && n.closer?.name && <span className="kb-cartao__campo"><span>Closer</span><span>{n.closer.name}</span></span>}
                        {pax > 0 && <span className="kb-cartao__campo"><span>Pax</span><span>{pax}</span></span>}
                        <span className="kb-cartao__campo"><span>Dias na coluna</span><span>{Math.max(0, Math.floor((agora.getTime() - new Date(n.etapa_em).getTime()) / 86400000))}</span></span>
                        {n.proxima_acao && (
                          <span className="kb-cartao__campo">
                            <span>Próxima ação</span>
                            <span style={atrasada ? { color: "var(--danger)" } : undefined}>{n.proxima_acao_em ? `${dataBr(n.proxima_acao_em)} · ` : ""}{n.proxima_acao}</span>
                          </span>
                        )}
                        {ETAPAS_COM_MOTIVO.includes(n.etapa) && n.motivo_perda && <span className="kb-cartao__campo"><span>Motivo</span><span>{n.motivo_perda}</span></span>}
                        {(selo || zumbis.has(n.id) || (ETAPAS_COM_FORECAST.includes(n.etapa) && !forecastCompleto(n)) || n.bitrix_status === "erro" || n.bitrix_status === "sem_card") && (
                          <div className="flex flex-wrap gap-1 min-w-0 [&>span]:whitespace-normal [&>span]:max-w-full [&>span]:break-words [&>span]:leading-snug">
                            {selo && <Etiqueta tom={selo.tom}>{selo.t}</Etiqueta>}
                            {zumbis.has(n.id) && <Etiqueta tom="aviso">Reunião cancelada — reagende ou marque perdido</Etiqueta>}
                            {ETAPAS_COM_FORECAST.includes(n.etapa) && !forecastCompleto(n) && <Etiqueta tom="aviso">Falta tipo/valor</Etiqueta>}
                            {n.bitrix_status === "erro" && <Etiqueta tom="erro">Bitrix não atualizou</Etiqueta>}
                            {n.bitrix_status === "sem_card" && <Etiqueta>Sem card no Bitrix</Etiqueta>}
                          </div>
                        )}
                        {pasta && (() => {
                          const r = resumoFamilia(pasta);
                          // 0352: um contrato por pessoa → "contratos 2/4 assinados".
                          const rc = resumoContratosFamilia(pasta);
                          return (
                            <div className="kb-cartao__pasta" onClick={parar}>
                              <button type="button" aria-expanded={aberta} className="w-full text-left text-[12px] font-semibold flex items-start gap-1.5 break-words min-w-0"
                                style={{ color: "var(--primary)" }}
                                onClick={() => setPastaAberta((s) => { const c = new Set(s); if (c.has(n.id)) c.delete(n.id); else c.add(n.id); return c; })}>
                                <span aria-hidden>{aberta ? "▾" : "▸"}</span> {r.texto}
                                {r.menores > 0 && <span style={{ color: "var(--muted)", fontWeight: 400 }}> · {r.menores} menor{r.menores > 1 ? "es" : ""}</span>}
                                {r.incompletas > 0 && <span style={{ color: "var(--danger)", fontWeight: 400 }}> · {r.incompletas} sem dados</span>}
                                {rc.texto && <span style={{ color: "var(--muted)", fontWeight: 400 }}> · {rc.texto}</span>}
                              </button>
                              {aberta && (
                                <ul className="mt-1 space-y-0.5">
                                  {ativas(pasta.pessoas).map((p) => (
                                    <li key={p.id} className="text-[12px] truncate" style={{ color: p.comprador ? "var(--text)" : "var(--muted)" }} title={linhaCurta(p)}>
                                      {p.comprador ? "★ " : "• "}{linhaCurta(p)}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          );
                        })()}
                        <span className="kb-cartao__icones">
                          <a className="kb-ic" href={tel ? `tel:${tel}` : undefined} aria-disabled={!tel} onClick={parar} title={n.lead?.phone ? `Ligar: ${n.lead.phone}` : "Sem telefone"}>{IC_TEL}</a>
                          <a className="kb-ic" href={n.lead?.email ? `mailto:${n.lead.email}` : undefined} aria-disabled={!n.lead?.email} onClick={parar} title={n.lead?.email ?? "Sem e-mail"}>{IC_MAIL}</a>
                          <a className="kb-ic" href={n.lead_id ? hashDoLead(n.lead_id) : undefined} target="_blank" rel="noopener noreferrer"
                            aria-disabled={!n.lead_id} onClick={parar} title="Abrir a conversa no lead do QS">{IC_CHAT}</a>
                        </span>
                        <span className="kb-cartao__pe">
                          <span className="kb-cartao__ativ">Abrir cartão</span>
                          <span className="kb-cartao__tempo" title="Desde a última mudança">{tempoCurto(n.atualizado_em, agora)}</span>
                          {n.closer?.name ? <span title={n.closer.name}><Avatar name={n.closer.name} size={22} /></span> : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {novoNa === "topo" && (
        <NegocioRapidoCloser etapa="em_cotacao" escolherColuna closers={gestao ? closers : null} closerInicial={closerFiltro}
          onCriado={depoisDeCriar} onCancelar={() => setNovoNa(null)} />
      )}

      <Modal aberto={!!perdendo} titulo={perdendo?.etapa === "venda_cancelada" ? "Cancelar a venda" : "Marcar como perdido"} onFechar={() => setPerdendo(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setPerdendo(null)}>Cancelar</Botao>
          <Botao variante="perigo" disabled={!perdendo?.motivo.trim()} onClick={async () => {
            if (!perdendo) return;
            const { id, etapa, motivo } = perdendo;
            setPerdendo(null);
            await mover(id, etapa, motivo);
          }}>{perdendo?.etapa === "venda_cancelada" ? "Cancelar venda" : "Marcar perdido"}</Botao>
        </>}>
        <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="motivo-perda">{perdendo?.etapa === "venda_cancelada" ? "Por que a venda foi cancelada?" : "Por que não fechou?"}</label>
        <textarea id="motivo-perda" className="rel-input" rows={3} value={perdendo?.motivo ?? ""} onChange={(e) => perdendo && setPerdendo({ ...perdendo, motivo: e.target.value })} />
      </Modal>

      <Modal aberto={!!completando} titulo={`Antes de ir para ${completando ? NOME_ETAPA[completando.etapa] : ""}`} onFechar={() => setCompletando(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setCompletando(null)}>Cancelar</Botao>
          <Botao variante="primario" disabled={!completando?.tipo || !valorNumerico(completando?.valor ?? "") || completando?.ocupado} onClick={async () => {
            if (!completando) return;
            const { id, etapa, tipo, valor } = completando;
            setCompletando({ ...completando, ocupado: true, erro: undefined });
            try {
              await salvarNegocio(id, { tipo_venda: tipo, valor_previsto: valorNumerico(valor) });
              setCompletando(null);
              await mover(id, etapa);
            } catch (e) {
              setCompletando((c) => (c ? { ...c, ocupado: false, erro: (e as Error).message } : c));
            }
          }}>{completando?.ocupado ? "Salvando…" : "Salvar e mover"}</Botao>
        </>}>
        <p className="text-[13px] mb-3" style={{ color: "var(--ink2)" }}>
          Toda reunião vira forecast: o cartão precisa do <b>tipo de venda</b> e do <b>valor previsto</b> (igual ao Bitrix).
        </p>
        <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="fc-tipo">O que o cliente quer</label>
        <select id="fc-tipo" className="rel-input mb-3" value={completando?.tipo ?? ""} onChange={(e) => completando && setCompletando({ ...completando, tipo: e.target.value })}>
          <option value="">Escolha…</option>
          {TIPOS_DE_VENDA.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
        </select>
        <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="fc-valor">Valor previsto (R$)</label>
        <input id="fc-valor" className="rel-input" inputMode="decimal" placeholder="34.000,00" value={completando?.valor ?? ""}
          onChange={(e) => completando && setCompletando({ ...completando, valor: e.target.value.replace(/[^d.,]/g, "") })} />
        {completando?.erro && <div className="mt-3"><Aviso tom="erro">{completando.erro}</Aviso></div>}
      </Modal>

      <Modal aberto={!!trazendo} titulo="Trazer cliente do Bitrix" onFechar={() => setTrazendo(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setTrazendo(null)}>Cancelar</Botao>
          <Botao variante="primario" disabled={!trazendo?.dealId.trim() || trazendo?.ocupado || (gestao && !trazendo?.closerId)} onClick={() => void trazer()}>
            {trazendo?.ocupado ? "Buscando…" : "Trazer"}
          </Botao>
        </>}>
        <p className="text-[13px] mb-3" style={{ color: "var(--ink2)" }}>
          Pra quem já tinha card no Bitrix antes do quadro novo. Cole o ID do negócio (o número no endereço do card).
          O cartão entra na coluna em que o negócio está no Bitrix.
        </p>
        {gestao && (
          <>
            {/* 09/11: trazido pela conta Master sem escolher closer, o Fabrício ficou no nome do Master. */}
            <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="trazer-closer">Closer responsável</label>
            <select id="trazer-closer" className="rel-input mb-3" value={trazendo?.closerId ?? ""}
              onChange={(e) => trazendo && setTrazendo({ ...trazendo, closerId: e.target.value })}>
              <option value="">Escolha o closer…</option>
              {closers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </>
        )}
        <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="deal-id">ID do negócio no Bitrix</label>
        <input id="deal-id" className="rel-input" inputMode="numeric" autoFocus value={trazendo?.dealId ?? ""}
          onChange={(e) => trazendo && setTrazendo({ ...trazendo, dealId: e.target.value.replace(/\D/g, "") })}
          onKeyDown={(e) => { if (e.key === "Enter") void trazer(); }} />
        {trazendo?.erro && <div className="mt-2"><Aviso tom="erro">{trazendo.erro}</Aviso></div>}
      </Modal>
    </div>
  );
}

/** Colunas que aceitam negócio rápido (as de venda/cancelamento pedem a ficha de fechamento). */
const ETAPAS_RAPIDO: Etapa[] = ["aguardando_reuniao", "reagendamento", "em_cotacao", "em_negociacao", "no_show", "oportunidade_futura"];

/** Mini-form "Negócio rápido" (14/12, igual ao Kanban): na coluna ou pelo "+ Criar" do topo. */
function NegocioRapidoCloser({ etapa: etapa0, escolherColuna, closers, closerInicial, onCriado, onCancelar }: {
  etapa: Etapa;
  /** "+ Criar" do topo: mostra o seletor de coluna. */
  escolherColuna?: boolean;
  /** Gestão: escolhe o closer (closer cria sempre pra si). */
  closers: { id: string; name: string }[] | null;
  closerInicial: string;
  onCriado: (texto: string) => void;
  onCancelar: () => void;
}) {
  const [nome, setNome] = useState("");
  const [tel, setTel] = useState("");
  const [valor, setValor] = useState("");
  const [tipo, setTipo] = useState("");
  const [etapa, setEtapa] = useState<Etapa>(etapa0);
  const [closerId, setCloserId] = useState(closerInicial);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const pedeForecast = ETAPAS_COM_FORECAST.includes(etapa);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (salvando) return;
    setErro(null);
    if (nome.trim().length < 2) { setErro("Informe o nome do cliente."); return; }
    if (tel.replace(/\D/g, "").length < 10) { setErro("Informe o telefone com DDD."); return; }
    if (pedeForecast && (!tipo || !valorNumerico(valor))) { setErro(`${NOME_ETAPA[etapa]} pede tipo de venda e valor.`); return; }
    if (closers && !closerId) { setErro("Escolha o closer."); return; }
    setSalvando(true);
    try {
      const r = await criarNegocioRapido({ nome, telefone: tel, valor: valorNumerico(valor) || null, tipoVenda: tipo || null, etapa, closerId: closers ? closerId : null });
      onCriado(r.comOutro
        ? `${r.cliente} já está com ${r.com} (cartão em “${NOME_ETAPA[r.etapa]}”). Peça pra ${r.com} ou pro gestor passar pra você.`
        : `${r.cliente} entrou em “${NOME_ETAPA[r.etapa]}”${r.clienteNovo ? "" : " (cliente que já estava no QS)"}.`);
    } catch (err) {
      setErro((err as Error).message);
      setSalvando(false);
    }
  }

  const form = (
    <form className="kb-form" onSubmit={enviar}>
      <input className="kb-in" placeholder="Nome do cliente" value={nome} onChange={(e) => setNome(e.target.value)} autoFocus aria-label="Nome do cliente" />
      <input className="kb-in" placeholder="Telefone com DDD" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} aria-label="Telefone" />
      <input className="kb-in" placeholder={pedeForecast ? "Valor previsto (R$)" : "Valor previsto (opcional)"} inputMode="decimal" value={valor}
        onChange={(e) => setValor(e.target.value.replace(/[^\d.,]/g, ""))} aria-label="Valor previsto" />
      <select className="kb-sel" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo de venda">
        <option value="">{pedeForecast ? "Tipo de venda…" : "Tipo de venda (opcional)"}</option>
        {TIPOS_DE_VENDA.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
      </select>
      {escolherColuna && (
        <select className="kb-sel" value={etapa} onChange={(e) => setEtapa(e.target.value as Etapa)} aria-label="Coluna">
          {ETAPAS.filter((x) => ETAPAS_RAPIDO.includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.rotulo}</option>)}
        </select>
      )}
      {closers && (
        <select className="kb-sel" value={closerId} onChange={(e) => setCloserId(e.target.value)} aria-label="Closer">
          <option value="">Closer…</option>
          {closers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      {erro && <span className="kb-erro-txt">{erro}</span>}
      <div className="kb-form__acoes">
        <Btn variant="ghost" onClick={onCancelar}>Cancelar</Btn>
        <Btn variant="primary" type="submit" disabled={salvando}>{salvando ? "Criando…" : "Criar"}</Btn>
      </div>
    </form>
  );
  if (!escolherColuna) return <div className="kb-mini">{form}</div>;
  return (
    <div className="kb-fundo" onClick={onCancelar}>
      <div className="kb-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Negócio rápido">
        <h2>Negócio rápido</h2>
        {form}
      </div>
    </div>
  );
}
