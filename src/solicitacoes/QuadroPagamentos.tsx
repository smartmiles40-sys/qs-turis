// src/solicitacoes/QuadroPagamentos.tsx
// -----------------------------------------------------------------------------
// KANBAN DE SOLICITAÇÕES DE PAGAMENTO (Everton, 15/12/2026): "o time de
// operações fica pedindo pagamento por mensagem". O pedido é o mesmo de sempre
// (Pedir pagamento → Pix fornecedor, cartão da empresa, provisão, link — com a
// expedição/cliente amarrado, 0201); aqui ele vira um quadro:
//
//   Novo → Em andamento → Aguardando quem pediu → Provisionado → Pago / feito
//   (Recusado/cancelado fica recolhido embaixo)
//
// Clicar no cartão abre a solicitação (SolicitacaoDetalhe): ali o Financeiro
// assume, pede ajuste, marca PAGO com o comprovante ou provisiona — e quem pediu
// é avisado. O mesmo quadro aparece no Financeiro (todos) e no Operacional
// (só os pedidos do Operacional, pra acompanhar e ver o comprovante).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import SolicitacaoDetalhe from "./SolicitacaoDetalhe";
import { NOME_SETOR, type Setor } from "./lib";
import {
  NOME_TIPO_PAG, TIPO_PAG_DO, dataBr, dinheiro, lerPagamento, listarPagamentos, textoFinalidade, valorDe, venceEm, type Pagamento,
} from "./pagamento";

type Coluna = "novo" | "andamento" | "ajuste" | "provisionado" | "pago" | "fechado";
const COLUNAS: { id: Coluna; nome: string; cor: string }[] = [
  { id: "novo", nome: "Novo", cor: "#2563EB" },
  { id: "andamento", nome: "Em andamento", cor: "#0EA5E9" },
  { id: "ajuste", nome: "Aguardando quem pediu", cor: "#F59E0B" },
  { id: "provisionado", nome: "Provisionado", cor: "#8B5CF6" },
  { id: "pago", nome: "Pago / feito", cor: "#16A34A" },
];

export function colunaDoPagamento(p: Pick<Pagamento, "status" | "aguardando_quem" | "tipo_id">): Coluna {
  if (p.status === "nova") return "novo";
  if (p.status === "em_andamento") return "andamento";
  if (p.status === "aguardando") return p.aguardando_quem === "solicitante" ? "ajuste" : "andamento";
  if (p.status === "concluida") return TIPO_PAG_DO[p.tipo_id ?? ""] === "provisao" ? "provisionado" : "pago";
  return "fechado";
}

/** Pendentes pro Financeiro (a bolinha do menu): novo + em andamento. */
export async function contarPagamentosPendentes(): Promise<number> {
  const l = await listarPagamentos(1);
  return l.filter((p) => { const c = colunaDoPagamento(p); return c === "novo" || c === "andamento"; }).length;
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

  const carregar = useCallback(async () => {
    try { setLista(await listarPagamentos(45)); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não carregou."); setLista([]); }
  }, []);
  useEffect(() => { void carregar(); const t = setInterval(() => void carregar(), 60_000); return () => clearInterval(t); }, [carregar]);

  const filtrada = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return (lista ?? []).filter((p) => (!deSetor || p.de_setor === deSetor)
      && (!t || `${p.numero} ${p.titulo} ${deQue(p)} ${p.criado_por_nome ?? ""}`.toLowerCase().includes(t)));
  }, [lista, deSetor, busca]);
  const porColuna = (c: Coluna) => filtrada.filter((p) => colunaDoPagamento(p) === c);
  const fechados = porColuna("fechado");

  const cartao = (p: Pagamento) => {
    const f = lerPagamento(p.formulario);
    const tipo = TIPO_PAG_DO[p.tipo_id ?? ""];
    const vence = venceEm(f);
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const atrasado = !!vence && vence < hoje && p.aberta;
    return (
      <button key={p.id} type="button" onClick={() => setAberto(p.id)} className="rel-card"
        style={{ display: "block", width: "100%", textAlign: "left", padding: 10, marginBottom: 8, borderLeft: `3px solid ${atrasado ? "var(--err-ink)" : "var(--line)"}` }}>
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
      </button>
    );
  };

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <input className="rel-input" style={{ maxWidth: 300 }} placeholder="Buscar nº, fornecedor, expedição, quem pediu" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span style={{ fontSize: 12.5, color: "var(--ink3)" }}>Clique no cartão pra assumir, marcar pago com comprovante ou provisionar.</span>
      </div>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13 }}>{erro}</p>}
      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(220px, 1fr))", gap: 10, overflowX: "auto", alignItems: "start" }}>
          {COLUNAS.map((c) => {
            const itens = porColuna(c.id);
            const totalBrl = itens.reduce((s, p) => { const f = lerPagamento(p.formulario); return s + (f && f.moeda === "BRL" ? valorDe(f) : 0); }, 0);
            return (
              <section key={c.id} aria-label={c.nome}>
                <div style={{ background: c.cor, color: "#fff", borderRadius: 8, padding: "6px 10px", fontSize: 13, fontWeight: 600, display: "flex", justifyContent: "space-between" }}>
                  <span>{c.nome}</span><span>{itens.length}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--ink3)", margin: "4px 2px 8px" }}>{dinheiro(totalBrl, "BRL")}{c.id === "pago" || c.id === "provisionado" ? " · 45 dias" : ""}</div>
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
