// src/fin/cartoes/pecas.tsx
// -----------------------------------------------------------------------------
// Peças das telas de CARTÕES (06/11/2026): barra do limite, formulário do gasto
// (novo, edição ou vindo de um pedido da Central) e utilidades de texto.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { MOEDAS, buscarExpedicoes, lerPagamento, oQueCartao, textoExpedicao, type ExpedicaoAchada, type Pagamento } from "@/solicitacoes/pagamento";
import { Aviso, Botao, Campo, Entrada, Modal } from "../ui";
import {
  ACEITA_ARQUIVO, NOME_SETOR_PEDIDO, NOME_TIPO, anexar, concluirPedido, salvarLancamento,
  type Cadastro, type Cartao, type LancForm, type Lancamento, type Pessoa, type SetorPedido,
} from "./api";
import { IOF_PADRAO, STATUS_QUE_OCUPAM, estouraLimite, faixaDoUso, lerNumero, mesCurto, paraReais, parcelasDaCompra, type StatusLanc } from "./contas";

export const hojeIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
export const brl = (v: number | null | undefined) => Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export function moeda(v: number | null | undefined, m: string) {
  try { return Number(v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: m || "BRL" }); } catch { return `${m} ${Number(v ?? 0).toFixed(2)}`; }
}
export const dataBr = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");
export const nomeCartao = (c: { apelido: string; final: string }) => `${c.apelido} •••• ${c.final}`;

/** Quem configura (cadastra cartão e limite): admin ou gestor do Financeiro — igual a fin_pode_configurar (0126). */
export function podeConfigurarFin(u: { role?: string | null; setores?: string[] | null } | null | undefined): boolean {
  return !!u && (u.role === "admin" || (u.role === "gestor" && (u.setores ?? []).includes("financeiro")));
}

/** Baixa um CSV (com BOM pro Excel abrir os acentos). */
export function baixarCsv(nome: string, csv: string) {
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ── Barra do limite ─────────────────────────────────────────────────────────
// Realizado em cor cheia, provisionado em listras; marca nos 80%. Laranja só
// quando passa de 80% (atenção); vermelho quando estourou.
export function BarraLimite({ limite, realizado, provisionado, compacta }: { limite: number | null; realizado: number; provisionado: number; compacta?: boolean }) {
  if (limite === null || !(limite > 0)) {
    return <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Sem limite (débito)</p>;
  }
  const usado = realizado + provisionado;
  const pct = (usado / limite) * 100;
  const faixa = faixaDoUso(pct);
  const cor = faixa === "estourado" ? "var(--err-ink)" : faixa === "atencao" ? "var(--warn-ink)" : "var(--rel)";
  const wR = Math.min(100, (realizado / limite) * 100);
  const wP = Math.min(100 - wR, (provisionado / limite) * 100);
  return (
    <div>
      <div className="relative w-full rounded-full overflow-hidden" style={{ height: compacta ? 8 : 12, background: "var(--card2)", border: "1px solid var(--line)" }}
        role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={`Limite usado: ${Math.round(pct)}%`}>
        <div className="absolute inset-y-0 left-0" style={{ width: `${wR}%`, background: cor }} />
        <div className="absolute inset-y-0" style={{ left: `${wR}%`, width: `${wP}%`, background: `repeating-linear-gradient(45deg, ${cor} 0 4px, transparent 4px 8px)`, opacity: 0.7 }} />
        <div className="absolute inset-y-0" style={{ left: "80%", width: 2, background: "var(--ink3)", opacity: 0.6 }} title="80%" />
      </div>
      {!compacta && (
        <div className="flex justify-between text-[11px] mt-1 tabular-nums" style={{ color: "var(--ink3)" }}>
          <span>0</span>
          <span style={{ marginLeft: "auto", marginRight: "16%" }}>80%</span>
          <span>100%</span>
        </div>
      )}
      <p className="text-[12px] mt-1 tabular-nums" style={{ color: faixa === "ok" ? "var(--ink2)" : cor, fontWeight: faixa === "ok" ? 400 : 600 }}>
        {Math.round(pct)}% usado{faixa === "estourado" ? " · ESTOUROU" : faixa === "atencao" ? " · perto do limite" : ""}
      </p>
    </div>
  );
}

// ── Formulário do gasto ─────────────────────────────────────────────────────
export interface Rascunho {
  cartao_id: string; data_compra: string; descricao: string; fornecedor: string; moeda: string; valor: string; cambio: string; iof: string;
  parcelas: string; centro_custo_id: string; categoria_id: string; expedicao_id: string; expedicao_nome: string;
  pedido_por_id: string; pedido_setor: string; solicitacao_id: string; status: StatusLanc; estouro_motivo: string; obs: string;
}

export function rascunhoVazio(): Rascunho {
  return {
    cartao_id: "", data_compra: hojeIso(), descricao: "", fornecedor: "", moeda: "BRL", valor: "", cambio: "", iof: String(IOF_PADRAO).replace(".", ","),
    parcelas: "1", centro_custo_id: "", categoria_id: "", expedicao_id: "", expedicao_nome: "",
    pedido_por_id: "", pedido_setor: "", solicitacao_id: "", status: "realizado", estouro_motivo: "", obs: "",
  };
}

export function rascunhoDe(l: Lancamento): Rascunho {
  const n = (x: number) => String(x).replace(".", ",");
  return {
    cartao_id: l.cartao_id, data_compra: l.data_compra, descricao: l.descricao, fornecedor: l.fornecedor ?? "", moeda: l.moeda,
    valor: n(l.valor_moeda), cambio: l.moeda === "BRL" ? "" : n(l.cambio), iof: l.moeda === "BRL" ? String(IOF_PADRAO).replace(".", ",") : n(l.iof_pct),
    parcelas: String(l.parcelas), centro_custo_id: l.centro_custo_id, categoria_id: l.categoria_id ?? "", expedicao_id: l.expedicao_id ?? "", expedicao_nome: l.expedicao_nome ?? "",
    pedido_por_id: l.pedido_por_id ?? "", pedido_setor: l.pedido_setor ?? "", solicitacao_id: l.solicitacao_id ?? "", status: l.status,
    estouro_motivo: l.estouro_motivo ?? "", obs: l.obs ?? "",
  };
}

/** Setor de quem pediu → centro de custo sugerido. */
const CENTRO_DO_SETOR: Record<string, string> = { comercial: "comercial", relacionamento: "relacionamento", operacional: "operacional", financeiro: "financeiro", marketing: "marketing" };
/** "O que comprar" do pedido de cartão → categoria sugerida. */
const CATEGORIA_DO_O_QUE: Record<string, string> = { Assento: "aéreo", "Emissão": "aéreo", Bagagem: "aéreo", Hospedagem: "hospedagem", Taxa: "taxas e tarifas" };

/** Um pedido da Central (Pagamento no cartão / Provisionar) vira rascunho de gasto já amarrado. */
export function rascunhoDoPedido(p: Pagamento, centros: Cadastro[], categorias: Cadastro[]): Rascunho {
  const f = lerPagamento(p.formulario);
  const r = rascunhoVazio();
  const acha = (lista: Cadastro[], nome: string | undefined) => (nome ? lista.find((x) => x.ativo && x.nome.toLowerCase() === nome)?.id ?? "" : "");
  const setor = f?.vinculo === "finalidade" && f.finalidade === "marketing" ? "marketing" : p.de_setor;
  r.solicitacao_id = p.id;
  r.pedido_por_id = p.criado_por ?? "";
  r.pedido_setor = (NOME_SETOR_PEDIDO as Record<string, string>)[setor] ? setor : "";
  r.centro_custo_id = acha(centros, CENTRO_DO_SETOR[setor]);
  r.expedicao_id = p.expedicao_id ?? "";
  r.expedicao_nome = f?.vinculo === "expedicao" ? f.expedicao_nome : (p.expedicao_id ? p.sobre_nome?.replace(/^Expedição /, "") ?? "" : "");
  if (f) {
    r.moeda = f.moeda || "BRL";
    r.valor = f.valor;
    r.fornecedor = f.fornecedor;
    if (f.tipo === "cartao") {
      r.descricao = oQueCartao(f) || p.titulo;
      r.categoria_id = acha(categorias, CATEGORIA_DO_O_QUE[f.o_que]);
      r.status = "realizado";
    } else {
      r.descricao = f.para_que || p.titulo;
      r.parcelas = String(Math.min(48, Math.max(1, Number(f.parcelas) || 1)));
      r.status = "provisionado";
      // provisão: o valor do formulário é POR parcela
      const v = lerNumero(f.valor) * (Number(f.parcelas) || 1);
      if (Number.isFinite(v)) r.valor = String(Math.round(v * 100) / 100).replace(".", ",");
    }
    if (f.obs) r.obs = f.obs;
  }
  if (!r.descricao) r.descricao = p.titulo;
  r.descricao = r.descricao.slice(0, 200);
  return r;
}

export function ModalLancamento({ aberto, titulo, editando, inicial, cartoes, centros, categorias, pessoas, pedido, onFechar, onSalvo }: {
  aberto: boolean;
  titulo?: string;
  /** O gasto que está sendo editado (null = novo). */
  editando: Lancamento | null;
  inicial: Rascunho;
  cartoes: Cartao[];
  centros: Cadastro[];
  categorias: Cadastro[];
  pessoas: Pessoa[];
  /** O pedido da Central que originou o gasto (pra oferecer "concluir o pedido"). */
  pedido?: { id: string; numero: number; aberto: boolean } | null;
  onFechar: () => void;
  /** `aviso` = o gasto salvou, mas algo depois (anexo, concluir o pedido) falhou. */
  onSalvo: (id: string, aviso?: string) => void;
}) {
  const [r, setR] = useState<Rascunho>(inicial);
  const [erro, setErro] = useState<string | null>(null);
  const [pedeMotivo, setPedeMotivo] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [arquivos, setArquivos] = useState<File[]>([]);
  const [concluir, setConcluir] = useState(true);
  const [busca, setBusca] = useState("");
  const [achadas, setAchadas] = useState<ExpedicaoAchada[]>([]);
  useEffect(() => { if (aberto) { setR(inicial); setErro(null); setPedeMotivo(false); setArquivos([]); setConcluir(true); setBusca(""); setAchadas([]); } }, [aberto, inicial]);

  useEffect(() => {
    if (!aberto || busca.trim().length < 2) { setAchadas([]); return; }
    const t = setTimeout(() => { buscarExpedicoes(busca).then(setAchadas).catch(() => setAchadas([])); }, 300);
    return () => clearTimeout(t);
  }, [busca, aberto]);

  const muda = <K extends keyof Rascunho>(k: K, v: Rascunho[K]) => setR((x) => ({ ...x, [k]: v }));
  const ativos = cartoes.filter((c) => c.ativo || c.id === r.cartao_id);
  const cartao = cartoes.find((c) => c.id === r.cartao_id) ?? null;
  const debito = cartao?.tipo === "debito";
  const estrangeira = r.moeda !== "BRL";
  const valor = lerNumero(r.valor);
  const cambio = estrangeira ? lerNumero(r.cambio) : 1;
  const iof = estrangeira ? lerNumero(r.iof || "0") : 0;
  const emReais = paraReais(valor, cambio, iof);
  const nParc = debito ? 1 : Math.max(1, Math.min(48, Math.floor(Number(r.parcelas) || 1)));
  const fech = cartao ? (cartao.fechamento_dia ?? null) : null;
  const venc = cartao ? (cartao.vencimento_dia ?? null) : null;
  const previa = useMemo(() => (cartao && !debito && fech && venc && r.data_compra && emReais > 0 ? parcelasDaCompra(r.data_compra, emReais, nParc, fech, venc) : []),
    [cartao, debito, fech, venc, r.data_compra, emReais, nParc]);

  // Disponível pra ESTE gasto (na edição, o que ele já ocupava volta pro disponível).
  const ocupaAgora = STATUS_QUE_OCUPAM.includes(r.status);
  const jaOcupava = editando && editando.cartao_id === r.cartao_id && STATUS_QUE_OCUPAM.includes(editando.status) ? editando.valor_brl : 0;
  const disponivel = cartao?.disponivel === null || cartao?.disponivel === undefined ? null : cartao.disponivel + jaOcupava;
  const estoura = !!cartao && !debito && ocupaAgora && emReais > 0 && estouraLimite(disponivel, emReais);
  const pctDepois = cartao?.limite_total ? ((cartao.limite_total - (disponivel ?? 0) + (emReais > 0 ? emReais : 0)) / cartao.limite_total) * 100 : null;
  const precisaMotivo = estoura || pedeMotivo;

  function falta(): string | null {
    if (!r.cartao_id) return "Escolha o cartão.";
    if (!r.data_compra) return "Diga a data da compra.";
    if (r.descricao.trim().length < 2) return "Escreva a descrição.";
    if (!(valor > 0)) return "Diga o valor (maior que zero).";
    if (estrangeira && !(cambio > 0)) return "Diga o câmbio (quantos reais vale 1 unidade da moeda).";
    if (estrangeira && !(iof >= 0 && iof <= 20)) return "IOF entre 0 e 20%.";
    if (!r.centro_custo_id) return "Escolha o centro de custo.";
    if (precisaMotivo && r.estouro_motivo.trim().length < 3) return "Passa do limite disponível: diga o motivo pra lançar mesmo assim.";
    return null;
  }

  async function salvar() {
    const f = falta();
    if (f) { setErro(f); return; }
    setOcupado(true); setErro(null);
    try {
      const linha: LancForm = {
        cartao_id: r.cartao_id, data_compra: r.data_compra, descricao: r.descricao.trim(), fornecedor: r.fornecedor.trim() || null,
        moeda: r.moeda, valor_moeda: Math.round(valor * 100) / 100, cambio: estrangeira ? cambio : 1, iof_pct: estrangeira ? iof : 0, parcelas: nParc,
        centro_custo_id: r.centro_custo_id, categoria_id: r.categoria_id || null, expedicao_id: r.expedicao_id || null,
        pedido_por_id: r.pedido_por_id || null, pedido_setor: (r.pedido_setor || null) as SetorPedido | null, solicitacao_id: r.solicitacao_id || null,
        status: r.status, status_motivo: editando?.status_motivo ?? null, estouro_motivo: r.estouro_motivo.trim() || null, obs: r.obs.trim() || null,
      };
      const id = await salvarLancamento(editando?.id ?? null, linha);
      const problemas: string[] = [];
      for (const a of arquivos) { try { await anexar({ lancamento: id }, a); } catch (e) { problemas.push(e instanceof Error ? e.message : a.name); } }
      if (pedido?.aberto && concluir && r.solicitacao_id) {
        try { await concluirPedido(id); } catch (e) { problemas.push(`Gasto salvo, mas o pedido não foi concluído: ${e instanceof Error ? e.message : ""}`); }
      }
      onSalvo(id, problemas.length ? problemas.join(" · ") : undefined);
    } catch (e) {
      const m = e instanceof Error ? e.message : "Não salvou.";
      if (m.startsWith("LIMITE:")) { setPedeMotivo(true); setErro(m.replace(/^LIMITE:\s*/, "")); } else setErro(m);
    } finally { setOcupado(false); }
  }

  const dicaParcelas = previa.length
    ? `${nParc}x de ${brl(previa[previa.length - 1].valor)}${previa[0].valor !== previa[previa.length - 1].valor ? ` (1ª de ${brl(previa[0].valor)})` : ""} · 1ª na fatura de ${mesCurto(previa[0].competencia)}, vence ${dataBr(previa[0].vencimento)}`
    : debito ? "Débito sai na hora: sem fatura e sem parcelas." : "";

  return (
    <Modal aberto={aberto} titulo={titulo ?? (editando ? "Editar gasto no cartão" : "Novo gasto no cartão")} onFechar={onFechar} largura={680}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao>
        <Botao variante="primario" disabled={ocupado} onClick={() => void salvar()}>{ocupado ? "Salvando…" : precisaMotivo ? "Lançar mesmo assim" : r.status === "provisionado" ? "Provisionar" : "Salvar gasto"}</Botao>
      </>}>
      <div className="space-y-3">
        {pedido && <Aviso tom="ok">Amarrado ao pedido <b>#{pedido.numero}</b> da Central: quem pediu, para quê e a expedição já vieram preenchidos.</Aviso>}

        <div className="grid sm:grid-cols-2 gap-3">
          <Campo rotulo="Cartão *" dica={cartao ? (cartao.disponivel === null ? `${NOME_TIPO[cartao.tipo]} · sem limite` : `Disponível: ${brl(disponivel)} de ${brl(cartao.limite_total)}`) : undefined}>
            <select className="rel-input" value={r.cartao_id} onChange={(e) => muda("cartao_id", e.target.value)}>
              <option value="">Escolha…</option>
              {ativos.map((c) => <option key={c.id} value={c.id}>{nomeCartao(c)} · {NOME_TIPO[c.tipo]}{c.pai_apelido ? ` (do ${c.pai_apelido})` : ""}{!c.ativo ? " · desativado" : ""}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Situação *">
            <div className="flex gap-1.5" role="radiogroup" aria-label="Situação">
              {(editando?.status === "conciliado" ? (["conciliado"] as StatusLanc[]) : (["provisionado", "realizado"] as StatusLanc[])).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={r.status === s} onClick={() => muda("status", s)}
                  className="flex-1 rounded-lg h-[38px] text-[13px] border"
                  style={r.status === s ? { background: "var(--rel-soft)", color: "var(--rel-ink)", borderColor: "var(--rel)", fontWeight: 600 } : { borderColor: "var(--line)", color: "var(--ink2)" }}>
                  {s === "provisionado" ? "Provisionado (vou gastar)" : s === "realizado" ? "Realizado (comprei)" : "Conciliado"}
                </button>
              ))}
            </div>
          </Campo>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <Campo rotulo="Descrição *"><Entrada value={r.descricao} maxLength={200} onChange={(e) => muda("descricao", e.target.value)} placeholder="Ex.: assentos do grupo Japão" /></Campo>
          <Campo rotulo="Fornecedor / site"><Entrada value={r.fornecedor} maxLength={120} onChange={(e) => muda("fornecedor", e.target.value)} placeholder="Ex.: LATAM, Booking, Meta" /></Campo>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Campo rotulo={r.status === "provisionado" ? "Data prevista *" : "Data da compra *"}><Entrada type="date" value={r.data_compra} onChange={(e) => muda("data_compra", e.target.value)} /></Campo>
          <Campo rotulo="Moeda">
            <select className="rel-input" value={r.moeda} onChange={(e) => muda("moeda", e.target.value)}>
              {MOEDAS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </Campo>
          <Campo rotulo={`Valor total (${r.moeda}) *`}><Entrada inputMode="decimal" value={r.valor} onChange={(e) => muda("valor", e.target.value)} placeholder="0,00" /></Campo>
          <Campo rotulo="Parcelas" dica={debito ? "Débito: à vista" : undefined}>
            <Entrada type="number" min={1} max={48} disabled={debito} value={debito ? "1" : r.parcelas} onChange={(e) => muda("parcelas", e.target.value)} />
          </Campo>
        </div>

        {estrangeira && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <Campo rotulo={`Câmbio (R$ por 1 ${r.moeda}) *`}><Entrada inputMode="decimal" value={r.cambio} onChange={(e) => muda("cambio", e.target.value)} placeholder="Ex.: 5,4321" /></Campo>
            <Campo rotulo="IOF (%)"><Entrada inputMode="decimal" value={r.iof} onChange={(e) => muda("iof", e.target.value)} /></Campo>
            <div className="col-span-2 sm:col-span-1 self-end pb-2 text-[13px]" style={{ color: "var(--ink)" }}>
              = <b className="tabular-nums">{emReais > 0 ? brl(emReais) : "—"}</b> <span style={{ color: "var(--ink3)" }}>em reais</span>
            </div>
          </div>
        )}
        {dicaParcelas && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>{dicaParcelas}</p>}

        {cartao && !debito && emReais > 0 && ocupaAgora && (estoura ? (
          <Aviso tom="erro">
            <b>Passa do limite.</b> Disponível no {cartao.apelido}: {brl(Math.max(0, disponivel ?? 0))}; este gasto: {brl(emReais)}.
            Só lance se tiver certeza — e diga o motivo abaixo.
          </Aviso>
        ) : pctDepois !== null && pctDepois >= 80 ? (
          <Aviso>Depois deste gasto o cartão fica com {Math.round(pctDepois)}% do limite usado.</Aviso>
        ) : null)}
        {precisaMotivo && (
          <Campo rotulo="Motivo para passar do limite *">
            <Entrada value={r.estouro_motivo} maxLength={500} onChange={(e) => muda("estouro_motivo", e.target.value)} placeholder="Ex.: aprovado pelo Bruno; limite vai ser liberado com o pagamento da fatura dia 17" />
          </Campo>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          <Campo rotulo="Centro de custo *">
            <select className="rel-input" value={r.centro_custo_id} onChange={(e) => muda("centro_custo_id", e.target.value)}>
              <option value="">Escolha…</option>
              {centros.filter((c) => c.ativo || c.id === r.centro_custo_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Categoria">
            <select className="rel-input" value={r.categoria_id} onChange={(e) => muda("categoria_id", e.target.value)}>
              <option value="">—</option>
              {categorias.filter((c) => c.ativo || c.id === r.categoria_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Campo>
        </div>

        <Campo rotulo="Expedição (opcional)" dica="Pra ver o custo por viagem.">
          {r.expedicao_id ? (
            <div className="flex items-center gap-2">
              <span className="text-[13.5px] font-semibold" style={{ color: "var(--ink)" }}>{r.expedicao_nome || "Expedição escolhida"}</span>
              <Botao variante="fantasma" onClick={() => setR((x) => ({ ...x, expedicao_id: "", expedicao_nome: "" }))}>Trocar</Botao>
            </div>
          ) : (
            <div>
              <Entrada value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Digite o nome, código ou destino" />
              {achadas.length > 0 && (
                <ul className="mt-1 rel-card max-h-44 overflow-y-auto text-[13px]">
                  {achadas.map((x) => (
                    <li key={x.id}><button type="button" className="w-full text-left px-3 py-1.5 rel-linha" style={{ color: "var(--ink)" }}
                      onClick={() => { setR((y) => ({ ...y, expedicao_id: x.id, expedicao_nome: x.nome })); setBusca(""); }}>{textoExpedicao(x)}</button></li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Campo>

        <div className="grid sm:grid-cols-2 gap-3">
          <Campo rotulo="Quem pediu (opcional)">
            <select className="rel-input" value={r.pedido_por_id} onChange={(e) => muda("pedido_por_id", e.target.value)}>
              <option value="">—</option>
              {pessoas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Setor que pediu">
            <select className="rel-input" value={r.pedido_setor} onChange={(e) => muda("pedido_setor", e.target.value)}>
              <option value="">—</option>
              {(Object.entries(NOME_SETOR_PEDIDO) as [SetorPedido, string][]).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
          </Campo>
        </div>

        <Campo rotulo="Observação"><Entrada value={r.obs} maxLength={1000} onChange={(e) => muda("obs", e.target.value)} /></Campo>

        <Campo rotulo="Comprovante (PDF ou foto)" dica={arquivos.length ? arquivos.map((a) => a.name).join(", ") : "Opcional — dá pra anexar depois também."}>
          <input type="file" multiple accept={ACEITA_ARQUIVO} className="text-[13px]" style={{ color: "var(--ink2)" }}
            onChange={(e) => setArquivos(Array.from(e.target.files ?? []))} />
        </Campo>

        {pedido?.aberto && (
          <label className="flex items-start gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
            <input type="checkbox" className="mt-0.5" checked={concluir} onChange={(e) => setConcluir(e.target.checked)} />
            <span>Concluir o pedido #{pedido.numero} ao salvar <span style={{ color: "var(--ink3)" }}>(quem pediu recebe o aviso com o cartão, o valor e o centro de custo)</span></span>
          </label>
        )}

        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
