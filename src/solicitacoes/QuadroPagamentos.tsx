// src/solicitacoes/QuadroPagamentos.tsx
// -----------------------------------------------------------------------------
// KANBAN DE SOLICITAÇÕES DE PAGAMENTO (Everton, 15/12/2026): "o time de
// operações fica pedindo pagamento por mensagem". O pedido é o mesmo de sempre
// (Pedir pagamento → Pix fornecedor, cartão da empresa, provisão, link — com a
// expedição/cliente amarrado, 0201); aqui ele vira um quadro:
//
//   Novo → Em andamento → Aguardando quem pediu → Provisionado → Realizar pagamento → Pago / feito
//   (Recusado/cancelado fica recolhido embaixo)
//
// 22/12/2026 (0543): o Financeiro confere e PROVISIONA (Pix/cartão com a data em
// que vai pagar; provisão gera as parcelas). Um dia antes da data o card vai
// SOZINHO para "Realizar pagamento" — atrasado também fica lá, em vermelho.
//
// Clicar no cartão abre a solicitação (SolicitacaoDetalhe): ali o Financeiro
// assume, pede ajuste, marca PAGO com o comprovante ou provisiona — e quem pediu
// é avisado. O mesmo quadro aparece no Financeiro (todos) e no Operacional
// (só os pedidos do Operacional, pra acompanhar e ver o comprovante).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState, type MouseEvent } from "react";
import SolicitacaoDetalhe from "./SolicitacaoDetalhe";
import { LIGA_NO_CONTAS_PAGAR, faltaCp, useLigacaoContasPagar, type DadosCp } from "./ligacaoContasPagar";
import { NOME_SETOR, type Setor } from "./lib";
import {
  NOME_TIPO_PAG, TIPO_PAG_DO, acaoPagamento, dataBr, dinheiro, lerPagamento, listarAgenda, listarPagamentos, textoFinalidade, valorDe, venceEm, type Pagamento,
} from "./pagamento";

type Coluna = "novo" | "andamento" | "ajuste" | "provisionado" | "realizar" | "pago" | "fechado";
const COLUNAS: { id: Coluna; nome: string; cor: string }[] = [
  { id: "novo", nome: "Novo", cor: "#2563EB" },
  { id: "andamento", nome: "Em andamento", cor: "#0EA5E9" },
  { id: "ajuste", nome: "Aguardando quem pediu", cor: "#F59E0B" },
  { id: "provisionado", nome: "Provisionado", cor: "#8B5CF6" },
  { id: "realizar", nome: "Realizar pagamento", cor: "#E11D48" },
  { id: "pago", nome: "Pago / feito", cor: "#16A34A" },
];

const hojeSP = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
/** Hoje + n dias, em AAAA-MM-DD (data local de São Paulo). */
function diaMais(n: number): string {
  const [a, m, d] = hojeSP().split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
const diasAte = (iso: string) => Math.round((Date.parse(iso) - Date.parse(hojeSP())) / 86_400_000);

/** Quantos dias antes da data o card pula pra "Realizar pagamento". */
const ANTECEDENCIA = 1;

/** `quando` = data provisionada (Pix/cartão) ou próxima parcela a pagar (provisão). */
export function colunaDoPagamento(p: Pick<Pagamento, "status" | "aguardando_quem" | "tipo_id" | "pag_parcelas_abertas">, quando?: string | null): Coluna {
  const pelaData = (): Coluna => (quando && quando <= diaMais(ANTECEDENCIA) ? "realizar" : "provisionado");
  if (p.status === "nova") return "novo";
  if (p.status === "aguardando" && p.aguardando_quem === "solicitante") return "ajuste";
  if (p.status === "em_andamento" || p.status === "aguardando") return quando ? pelaData() : "andamento";
  if (p.status === "concluida") {
    if (TIPO_PAG_DO[p.tipo_id ?? ""] !== "provisao") return "pago";
    return p.pag_parcelas_abertas > 0 ? pelaData() : "pago";
  }
  return "fechado";
}

/** Pendentes pro Financeiro (a bolinha do menu): novo + em andamento + realizar pagamento. */
export async function contarPagamentosPendentes(): Promise<number> {
  const [l, ag] = await Promise.all([listarPagamentos(1), listarAgenda()]);
  return l.filter((p) => { const c = colunaDoPagamento(p, ag.get(p.id)); return c === "novo" || c === "andamento" || c === "realizar"; }).length;
}

const CSS = `
.ap-mover { font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 8px; border: 1px solid #8B5CF6; color: #6D28D9; background: transparent; cursor: pointer; }
.ap-mover:hover:not(:disabled) { background: #8B5CF6; color: #fff; }
.ap-mover--ok { background: #8B5CF6; color: #fff; }
.ap-mover--sec { border-color: var(--line); color: var(--ink2); }
.ap-mover--sec:hover:not(:disabled) { background: var(--line); color: var(--ink); }
.ap-mover:disabled { opacity: .6; cursor: default; }
html.dark .ap-mover { color: #C4B5FD; }
html.dark .ap-mover--ok, html.dark .ap-mover:hover:not(:disabled) { color: #fff; }
`;

function selo(quando: string): { txt: string; cor: string } {
  const n = diasAte(quando);
  if (n < 0) return { txt: `Atrasado ${-n} dia${n === -1 ? "" : "s"}`, cor: "var(--err-ink)" };
  if (n === 0) return { txt: "Pagar hoje", cor: "var(--err-ink)" };
  if (n === 1) return { txt: "Pagar amanhã", cor: "#B45309" };
  return { txt: `Pagar em ${dataBr(quando)} · faltam ${n} dias`, cor: "var(--ink2)" };
}

function deQue(p: Pagamento): string {
  const f = lerPagamento(p.formulario);
  if (f?.vinculo === "finalidade") return textoFinalidade(f);
  if (f?.vinculo === "expedicao") return p.sobre_nome ?? `Expedição ${f.expedicao_nome}`;
  return p.sobre_nome ?? "—";
}

export default function QuadroPagamentos({ deSetor, onMudou }: {
  /** Só os pedidos deste setor (Operacional acompanhando os seus). Sem = todos (Financeiro). */
  deSetor?: Setor;
  onMudou?: () => void;
}) {
  const [lista, setLista] = useState<Pagamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [verFechados, setVerFechados] = useState(false);
  const [agenda, setAgenda] = useState<Map<string, string>>(new Map());
  const [provisionando, setProvisionando] = useState<{ id: string; data: string; d: DadosCp } | null>(null);
  // 22/12: no Financeiro - STFV o quadro vem ligado ao Contas a pagar (contexto).
  const lig = useLigacaoContasPagar();
  const [vinc, setVinc] = useState<Set<number>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const financeiro = !deSetor;

  const carregar = useCallback(async () => {
    try {
      const [l, ag, v] = await Promise.all([listarPagamentos(45), listarAgenda(), lig ? lig.vinculados().catch(() => new Set<number>()) : Promise.resolve(new Set<number>())]);
      setLista(l); setAgenda(ag); setVinc(v); setErro(null);
    }
    catch (e) { setErro(e instanceof Error ? e.message : "Não carregou."); setLista([]); }
  }, [lig]);
  useEffect(() => { void carregar(); const t = setInterval(() => void carregar(), 60_000); return () => clearInterval(t); }, [carregar]);

  const filtrada = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista ?? []).filter((p) => (!deSetor || p.de_setor === deSetor)
      && (!t || `${p.numero} ${p.titulo} ${deQue(p)} ${p.criado_por_nome ?? ""}`.toLowerCase().includes(t)));
  }, [lista, deSetor, busca]);
  const porColuna = (c: Coluna) => {
    const l = filtrada.filter((p) => colunaDoPagamento(p, agenda.get(p.id)) === c);
    // Provisionado e Realizar: o que vence primeiro em cima.
    if (c === "provisionado" || c === "realizar") l.sort((a, b) => (agenda.get(a.id) ?? "").localeCompare(agenda.get(b.id) ?? ""));
    return l;
  };

  async function provisionar(p: Pagamento, data: string, d: DadosCp) {
    const f = lerPagamento(p.formulario);
    const liga = !!lig && !!f && LIGA_NO_CONTAS_PAGAR(f.tipo);
    const falta = liga ? faltaCp(d) : null;
    if (falta) { setErro(falta); return; }
    setOcupado(true); setErro(null);
    try {
      // 1º o Contas a pagar; se o pedido não aceitar, desfaz o lançamento.
      const desfazer = liga ? await lig!.provisionar(p, f!, data, d) : null;
      try { await acaoPagamento(p.id, "provisionar", { data }); }
      catch (e) { await desfazer?.().catch(() => undefined); throw e; }
      setProvisionando(null); await carregar(); onMudou?.();
    }
    catch (e) { setErro(e instanceof Error ? e.message : "Não provisionou."); }
    finally { setOcupado(false); }
  }
  const parar = (e: MouseEvent) => e.stopPropagation();
  const fechados = porColuna("fechado");

  const cartao = (p: Pagamento) => {
    const f = lerPagamento(p.formulario);
    const tipo = TIPO_PAG_DO[p.tipo_id ?? ""];
    const vence = venceEm(f);
    const hoje = hojeSP();
    const quando = agenda.get(p.id) ?? null;
    const col = colunaDoPagamento(p, quando);
    const agendado = (col === "provisionado" || col === "realizar") && !!quando;
    const atrasado = agendado ? quando! < hoje : !!vence && vence < hoje && p.aberta;
    const podeProvisionar = financeiro && p.aberta && (tipo === "pix" || tipo === "cartao") && (col === "novo" || col === "andamento");
    const editando = provisionando?.id === p.id;
    return (
      <div key={p.id} className="rel-card"
        style={{ marginBottom: 8, borderLeft: `3px solid ${atrasado ? "var(--err-ink)" : col === "realizar" ? "#E11D48" : "var(--line)"}`, overflow: "hidden" }}>
      <button type="button" onClick={() => setAberto(p.id)}
        style={{ display: "block", width: "100%", textAlign: "left", padding: 10, background: "transparent" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 6, fontSize: 11.5, color: "var(--ink3)" }}>
          <span>#{p.numero} · {tipo ? NOME_TIPO_PAG[tipo] : p.tipo_rotulo}</span>
          {p.pag_anexos > 0 && <span title="Tem anexo/comprovante">📎 {p.pag_anexos}</span>}
        </div>
        <div style={{ fontWeight: 700, fontSize: 14, margin: "2px 0" }}>{f ? dinheiro(valorDe(f), f.moeda) : "—"}</div>
        <div style={{ fontSize: 13, color: "var(--ink)", lineHeight: 1.3 }}>{p.titulo}</div>
        <div style={{ fontSize: 12, color: "var(--ink2)", marginTop: 2 }}>{deQue(p)}</div>
        <div style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 4 }}>
          {p.criado_por_nome?.split(" ")[0] ?? "—"} · {NOME_SETOR[p.de_setor as Setor] ?? p.de_setor} · {dataBr(p.criado_em)}
          {vence && <> · <span style={{ color: atrasado ? "var(--err-ink)" : undefined, fontWeight: atrasado ? 700 : undefined }}>até {dataBr(vence)}</span></>}
        </div>
        {p.pag_pago_em && <div style={{ fontSize: 11.5, color: "var(--green, #15803D)", marginTop: 2 }}>✓ pago em {dataBr(p.pag_pago_em)}{p.pag_feito_por_nome ? ` · ${p.pag_feito_por_nome.split(" ")[0]}` : ""}</div>}
        {p.pag_parcelas_abertas > 0 && <div style={{ fontSize: 11.5, color: "var(--ink3)" }}>{p.pag_parcelas_abertas} parcela(s) a pagar · {p.pag_parcelas_pagas} paga(s)</div>}
        {agendado && (() => { const x = selo(quando!); return <div style={{ fontSize: 12, fontWeight: 700, color: x.cor, marginTop: 4 }}>{x.txt}</div>; })()}
        {lig && tipo && LIGA_NO_CONTAS_PAGAR(tipo) && (vinc.has(p.numero)
          ? <div style={{ fontSize: 11.5, fontWeight: 600, color: "var(--green, #15803D)", marginTop: 3 }}>✓ No Contas a pagar</div>
          : (agendado || col === "pago") && <div style={{ fontSize: 11.5, fontWeight: 600, color: "#B45309", marginTop: 3 }}>Fora do Contas a pagar · abra para lançar</div>)}
      </button>
      {podeProvisionar && !editando && (
        <div style={{ padding: "0 10px 10px" }}>
          <button type="button" className="ap-mover" onClick={(e) => { parar(e); setProvisionando({ id: p.id, data: vence && vence >= hoje ? vence : hoje, d: { categoria_id: null, centro_custo_id: f?.centro_custo_id || null, conta_id: null } }); }}>
            Mover para provisionado →
          </button>
        </div>
      )}
      {editando && (
        <div style={{ padding: "0 10px 10px", display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <label style={{ fontSize: 12, color: "var(--ink2)" }}>Vai pagar em
            <input type="date" className="rel-input" style={{ marginLeft: 6, padding: "3px 6px", fontSize: 12.5, width: "auto" }}
              value={provisionando!.data} onChange={(e) => setProvisionando({ ...provisionando!, data: e.target.value })} />
          </label>
          {lig && f && LIGA_NO_CONTAS_PAGAR(f.tipo) && <lig.Campos valor={provisionando!.d} onChange={(d) => setProvisionando({ ...provisionando!, d })} />}
          {lig && tipo === "cartao" && <span style={{ fontSize: 11.5, color: "var(--ink3)" }}>Cartão entra no financeiro pela fatura, não no Contas a pagar.</span>}
          <button type="button" className="ap-mover ap-mover--ok" disabled={ocupado || !provisionando!.data} onClick={() => void provisionar(p, provisionando!.data, provisionando!.d)}>
            {ocupado ? "Salvando…" : "Provisionar"}
          </button>
          <button type="button" className="ap-mover ap-mover--sec" onClick={() => setProvisionando(null)}>Cancelar</button>
        </div>
      )}
      </div>
    );
  };

  return (
    <div>
      <style>{CSS}</style>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <input className="rel-input" style={{ maxWidth: 300 }} placeholder="Buscar nº, fornecedor, expedição, quem pediu" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span style={{ fontSize: 12.5, color: "var(--ink3)" }}>
          {financeiro ? "Conferiu? Mova para provisionado com a data em que vai pagar. Um dia antes, o card vai sozinho para Realizar pagamento." : "Clique no card para ver o pedido e o comprovante."}
        </span>
      </div>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13 }}>{erro}</p>}
      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${COLUNAS.length}, minmax(220px, 1fr))`, gap: 10, overflowX: "auto", alignItems: "start" }}>
          {COLUNAS.map((c) => {
            const itens = porColuna(c.id);
            const totalBrl = itens.reduce((s, p) => { const f = lerPagamento(p.formulario); return s + (f && f.moeda === "BRL" ? valorDe(f) : 0); }, 0);
            return (
              <section key={c.id} aria-label={c.nome}>
                <div style={{ background: c.cor, color: "#fff", borderRadius: 8, padding: "6px 10px", fontSize: 13, fontWeight: 600, display: "flex", justifyContent: "space-between" }}>
                  <span>{c.nome}</span><span>{itens.length}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink3)", margin: "4px 2px 8px" }}>{dinheiro(totalBrl, "BRL")}{c.id === "pago" ? " · 45 dias" : ""}</div>
                {itens.map(cartao)}
                {!itens.length && <p style={{ fontSize: 12.5, color: "var(--ink3)", textAlign: "center", padding: 8 }}>Nada aqui.</p>}
              </section>
            );
          })}
        </div>
      )}
      {fechados.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <button type="button" onClick={() => setVerFechados((v) => !v)} style={{ fontSize: 13, color: "var(--ink2)", textDecoration: "underline" }}>
            {verFechados ? "Esconder" : "Ver"} recusados e cancelados ({fechados.length})
          </button>
          {verFechados && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10, marginTop: 8 }}>{fechados.map(cartao)}</div>}
        </div>
      )}
      <SolicitacaoDetalhe id={aberto} onFechar={() => setAberto(null)} onMudou={() => { void carregar(); onMudou?.(); }} />
    </div>
  );
}
