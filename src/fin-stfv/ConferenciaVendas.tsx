// src/fin-stfv/ConferenciaVendas.tsx
// -----------------------------------------------------------------------------
// Financeiro › Conferência de vendas (Everton, 15/12/2026): toda venda nova do
// Comercial, do Relacionamento e do Operacional passa pela Milena — o valor
// declarado bate com o total? os links/Pix gerados estão certos? o dinheiro
// caiu? Ela marca "Conferido" ou "Divergência" (com o motivo).
//
// Lê a venda do QS (qs_vendas + qs_venda_pagamentos + rel_clientes, que o
// financeiro já enxerga pelo RLS) e cruza com os links/Pix do banco do
// Financeiro (stfv_links_qs / stfv_pix_cobrancas, pelo qs_ref). A marcação fica
// SÓ no banco do Financeiro (stfv_conferencia_vendas).
// 23/12: a venda já entra no Contas a receber ao ser gravada (venda-receber, "a conferir");
// "Conferido" marca os títulos da venda como conferidos. Venda sem título: botão "Lançar".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import "@/kanban/kanban.css";
import { corDoTextoSobre } from "@/kanban/logica";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import { ROTULO_ORIGEM } from "@/venda/apiExtra";
import { ROTULO_FORMA, type FormaLinha } from "@/venda/vendaFinal";
import { conferirComprovante, urlComprovante } from "@/venda/GerarComprovanteVenda";
import type { OrigemVenda } from "@/venda/api";
import { fin, ok } from "./db";
import { brlR, dataBR, r2, semAcento, somaDias, hoje } from "./fmt";
import { cronogramaCompleto } from "./cronogramaVenda";
import { ROTULO_CONTRATO, situacaoDoContrato, type ContratoQs, type PessoaVenda, type SituacaoContrato } from "./contratoConferencia";
import { Botao, Campo, Entrada, Modal, msgErro, useAviso } from "./comp";
import { dadosDaVendaGravada, lancarNoReceber } from "@/venda/vendaReceber";
import { margemTxt } from "@/venda/CustoDoItem";

interface VendaQs {
  id: string; origem: string; estado: string; valor_total: number | null; criado_em: string;
  reservada_em: string | null; consolidada_em: string | null; negocio_id: string | null; cliente_id: string | null; viagem_id: string | null;
}
interface LinhaPg { venda_id: string; ordem: number; forma: string; valor: number; data: string | null; parcelas: number | null; obs: string | null }
interface LinkFin { id: string; gateway: string; valor: number; parcelas: number | null; url: string | null; status: string; pago_em: string | null; pago_valor: number | null; qs_ref: string | null; criado_em: string; cliente_cpf: string | null; vencimento: string | null; pagador_tipo?: string | null; cliente_nome?: string | null }
interface PixFin { id: string; valor: number; status: string; recebido_em: string | null; copia_e_cola: string; qs_ref: string | null; criado_em: string }
/** 18/12: comprovante de Pix pago direto na chave, anexado pelo vendedor no Subir venda (QS, 0524). */
interface CompQs { id: string; qs_ref: string; venda_id: string | null; ordem: number; valor: number; status: "a_conferir" | "conferido" | "recusado"; arquivo_path: string; criado_em: string; recusa_motivo: string | null }
interface Conf { venda_id: string; status: "conferido" | "divergencia"; motivo: string | null; por_email: string | null; em: string }

interface Linha {
  v: VendaQs; cliente: string; linhas: LinhaPg[]; links: LinkFin[]; pix: PixFin[]; conf: Conf | null;
  /** Comprovantes anexados (conferido soma no recebido; a conferir não vira atraso). */
  comps: CompQs[]; compAConferir: number;
  total: number; declarado: number; recebido: number;
  /** 16/12: o que já venceu (data da linha de pagamento < hoje) e não caiu pelo QS. */
  atraso: number; atrasoDesde: string | null;
  /** O próximo vencimento ainda não pago (link/Pix programado para daqui a 30, 40 dias…). */
  proximo: { data: string; valor: number } | null;
  /** Linhas com data muito antes da venda (ano digitado errado): não viram atraso, viram aviso. */
  datasEstranhas: number;
  /** 24/12: só o PRIMEIRO pagamento de cada linha (o resto o Asaas cobra sozinho): é ele que decide a etapa. */
  inicial: { total: number; falta: number; atraso: number; atrasoDesde: string | null; proximo: { data: string; valor: number } | null };
  /** Coluna manual para onde a Milena moveu o card (sem = regra automática). */
  posicao: string | null;
  /** 19/12: contrato por pessoa (assinados/total). null = não deu para ler os contratos. */
  contrato: SituacaoContrato | null;
  /** 23/12: títulos no Contas a receber desta venda (null = SQL F001 ainda não rodou). */
  titulos: number | null;
  /** 23/12: custo dos itens (fora expedição) → lucro e margem; obs = custos detalhados. null = não deu para ler. */
  custo: { venda: number; custo: number; semCusto: number; itens: { nome: string; valor: number; custo: number | null; obs: string }[] } | null;
}

const ESTADOS = ["reservada", "consolidada"];

async function emLotes<T>(ids: string[], ler: (lote: string[]) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const lote = ids.slice(i, i + 150);
    if (!lote.length) continue;
    out.push(...ok(await ler(lote)));
  }
  return out;
}

async function carregarTudo(desde: string): Promise<Linha[]> {
  const { data: vs, error } = await supabase.from("qs_vendas")
    .select("id,origem,estado,valor_total,criado_em,reservada_em,consolidada_em,negocio_id,cliente_id,viagem_id")
    .in("estado", ESTADOS).gte("criado_em", `${desde}T00:00:00-03:00`).order("criado_em", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  const vendas = (vs ?? []) as VendaQs[];
  if (!vendas.length) return [];
  const ids = vendas.map((v) => v.id);
  const clientes = [...new Set(vendas.map((v) => v.cliente_id).filter(Boolean) as string[])];
  // 29/12: + viagem (venda lançada pelo Rel a partir da viagem): o Pix/link/comprovante pode estar preso a ela.
  const refs = [...new Set([...ids, ...clientes, ...vendas.flatMap((v) => [v.negocio_id, v.viagem_id]).filter(Boolean) as string[]])];

  const negocios = vendas.map((v) => v.negocio_id).filter(Boolean) as string[];
  const [pgs, cls, links, pix, confs, poss, comps, pessoas, contratos, tits] = await Promise.all([
    emLotes<LinhaPg>(ids, (l) => supabase.from("qs_venda_pagamentos").select("venda_id,ordem,forma,valor,data,parcelas,obs").in("venda_id", l)).catch(() => [] as LinhaPg[]),
    emLotes<{ id: string; nome: string }>(clientes, (l) => supabase.from("rel_clientes").select("id,nome").in("id", l)).catch(() => [] as { id: string; nome: string }[]),
    emLotes<LinkFin>(refs, (l) => fin.from("stfv_links_qs").select("id,gateway,valor,parcelas,url,status,pago_em,pago_valor,qs_ref,criado_em,cliente_cpf,vencimento,pagador_tipo,cliente_nome").in("qs_ref", l)),
    emLotes<PixFin>(refs, (l) => fin.rpc("stfv_conferencia_pix", { p_refs: l })),
    emLotes<Conf>(ids, (l) => fin.from("stfv_conferencia_vendas").select("venda_id,status,motivo,por_email,em").in("venda_id", l)),
    emLotes<{ venda_id: string; coluna_id: string }>(ids, (l) => fin.from("stfv_conferencia_posicao").select("venda_id,coluna_id").in("venda_id", l)).catch(() => []),
    // 29/12: comprovante pelo ref de quando foi anexado OU pela venda já ligada.
    Promise.all([
      emLotes<CompQs>(refs, (l) => supabase.from("qs_venda_comprovantes").select("id,qs_ref,venda_id,ordem,valor,status,arquivo_path,criado_em,recusa_motivo").in("qs_ref", l)),
      emLotes<CompQs>(ids, (l) => supabase.from("qs_venda_comprovantes").select("id,qs_ref,venda_id,ordem,valor,status,arquivo_path,criado_em,recusa_motivo").in("venda_id", l)),
    ]).then(([a, b]) => [...new Map([...a, ...b].map((c) => [c.id, c])).values()]).catch(() => [] as CompQs[]),
    emLotes<PessoaVenda>(ids, (l) => supabase.from("qs_venda_pessoas").select("id,venda_id,cliente_id,comprador,removida_em").in("venda_id", l)).catch(() => null),
    Promise.all([
      emLotes<ContratoQs>(ids, (l) => supabase.from("qs_contratos").select("venda_id,negocio_id,venda_pessoa_id,status,criado_em").in("venda_id", l)),
      emLotes<ContratoQs>(negocios, (l) => supabase.from("qs_contratos").select("venda_id,negocio_id,venda_pessoa_id,status,criado_em").in("negocio_id", l)),
    ]).then(([a, b]) => [...a, ...b]).catch(() => null),
    emLotes<{ qs_venda_id: string }>(ids, (l) => fin.from("stfv_lancamentos").select("qs_venda_id").in("qs_venda_id", l)).catch(() => null),
  ]);
  type ItemQs = { venda_id: string; tipo: string; nome: string; valor: number | null; custo: number | null; dados: { custo_obs?: string } | null };
  const itensQs = await emLotes<ItemQs>(ids, (l) => supabase.from("qs_venda_itens").select("venda_id,tipo,nome,valor,custo,dados").in("venda_id", l).neq("tipo", "expedicao")).catch(() => null);
  const nTit = new Map<string, number>();
  for (const t of tits ?? []) nTit.set(t.qs_venda_id, (nTit.get(t.qs_venda_id) ?? 0) + 1);
  // Nome de quem viaja junto (as pessoas da venda que não são o cliente principal).
  const outros = [...new Set((pessoas ?? []).map((p) => p.cliente_id).filter((id) => !clientes.includes(id)))];
  if (outros.length) cls.push(...await emLotes<{ id: string; nome: string }>(outros, (l) => supabase.from("rel_clientes").select("id,nome").in("id", l)).catch(() => []));
  const posicao = new Map(poss.map((p) => [p.venda_id, p.coluna_id]));
  const nome = new Map(cls.map((c) => [c.id, c.nome]));
  const conf = new Map(confs.map((c) => [c.venda_id, c]));
  return vendas.map((v) => {
    const minhas = new Set([v.id, v.negocio_id, v.cliente_id, v.viagem_id].filter(Boolean) as string[]);
    const lk = links.filter((x) => x.qs_ref && minhas.has(x.qs_ref)).map((x) => ({ ...x, valor: Number(x.valor), pago_valor: x.pago_valor != null ? Number(x.pago_valor) : null }));
    const px = pix.filter((x) => x.qs_ref && minhas.has(x.qs_ref)).map((x) => ({ ...x, valor: Number(x.valor) }));
    const ln = pgs.filter((p) => p.venda_id === v.id).map((p) => ({ ...p, valor: Number(p.valor) || 0 })).sort((a, b) => a.ordem - b.ordem);
    const cp = comps.filter((x) => minhas.has(x.qs_ref) || x.venda_id === v.id).map((x) => ({ ...x, valor: Number(x.valor) })).sort((a, b) => a.ordem - b.ordem);
    const compAConferir = r2(cp.filter((x) => x.status === "a_conferir").reduce((s, x) => s + x.valor, 0));
    // 24/12: link recorrente ainda aberto já soma o que foi pago (pago_valor acumula mês a mês).
    const recebido = r2(lk.reduce((s, x) => s + (x.status === "pago" ? (x.pago_valor ?? x.valor) : x.status === "aberto" ? Math.max(0, x.pago_valor ?? 0) : 0), 0)
      + px.filter((x) => x.status === "recebido").reduce((s, x) => s + x.valor, 0)
      + cp.filter((x) => x.status === "conferido").reduce((s, x) => s + x.valor, 0));
    return {
      v, cliente: (v.cliente_id && nome.get(v.cliente_id)) || "—", linhas: ln, links: lk, pix: px, conf: conf.get(v.id) ?? null,
      comps: cp, compAConferir,
      total: r2(Number(v.valor_total) || 0), declarado: r2(ln.reduce((s, p) => s + p.valor, 0)), recebido,
      ...cronogramaCompleto(ln, r2(recebido + compAConferir), hoje(), {
        inicioVenda: v.criado_em,
        vencLink: new Map(lk.filter((k) => k.vencimento).map((k) => [k.id, k.vencimento!.slice(0, 10)])),
      }),
      posicao: posicao.get(v.id) ?? null,
      contrato: pessoas && contratos ? comNomes(situacaoDoContrato(v, pessoas, contratos), nome) : null,
      titulos: tits ? nTit.get(v.id) ?? 0 : null,
      custo: (() => {
        if (!itensQs) return null;
        const its = itensQs.filter((i) => i.venda_id === v.id);
        if (!its.length) return null;
        const lista = its.map((i) => ({ nome: i.nome, valor: Number(i.valor) || 0, custo: i.custo == null ? null : Number(i.custo), obs: i.dados?.custo_obs ?? "" }));
        return { venda: r2(lista.reduce((s, i) => s + i.valor, 0)), custo: r2(lista.reduce((s, i) => s + (i.custo ?? 0), 0)),
          semCusto: lista.filter((i) => i.custo == null && i.valor > 0).length, itens: lista };
      })(),
    };
  });
}

const comNomes = (sc: SituacaoContrato, nome: Map<string, string>): SituacaoContrato =>
  ({ ...sc, pessoas: sc.pessoas.map((p) => ({ ...p, nome: nome.get(p.clienteId) ?? "—" })) });

/** Bolinha do menu: vendas dos últimos 30 dias sem conferência. */
export async function contarVendasAConferir(): Promise<number> {
  const l = await carregarTudo(somaDias(hoje(), -30));
  return l.filter((x) => consolidada(x) && !x.conf).length;
}

const ROT_LINK: Record<string, string> = { aberto: "Aguardando pagamento", pago: "Pago", cancelado: "Cancelado", expirado: "Expirado" };
const ROT_PIX: Record<string, string> = { pendente: "Aguardando", conferir: "Conferir", recebido: "Recebido", expirado: "Expirado", cancelado: "Cancelado" };
const corStatus = (s: string) => (s === "pago" || s === "recebido" ? "var(--green, #15803D)" : s === "cancelado" || s === "expirado" ? "var(--ink3)" : "#B45309");

function Sinal({ okk, texto }: { okk: boolean | null; texto: string }) {
  const cor = okk === null ? "var(--ink3)" : okk ? "var(--green, #15803D)" : "var(--err-ink)";
  return <span style={{ fontSize: 12.5, color: cor, whiteSpace: "nowrap" }}>{okk === null ? "○" : okk ? "✓" : "✕"} {texto}</span>;
}

function copiar(t: string, avisar: (m: string) => void) {
  void navigator.clipboard.writeText(t).then(() => avisar("Copiado."));
}

// ── Kanban (Everton, 24/12, 4ª volta): o PROCESSO de conferência e validação ───────────────────────
// Só venda CONSOLIDADA entra no quadro (pré-venda/reserva fica na aba "Reservas", só para consulta).
//   1) Pendente · conferência do Financeiro   → ainda não conferida (o Financeiro clica em Conferido)
//   Depois do Conferido, a venda anda sozinha, nesta prioridade (pagamento antes do contrato):
//   2) Divergência · aguardando correção      → marcada com problema (manual, manda sobre tudo)
//   3) Em atraso                              → o PRIMEIRO pagamento venceu e não caiu
//   4) Aguardando pagamento · no prazo        → o primeiro pagamento ainda não venceu
//   5) Contrato pendente                      → primeiro pagamento ok, falta alguém assinar
//   6) Venda finalizada                       → primeiro pagamento ok e todos os contratos assinados
// "Primeiro pagamento" = a entrada / 1ª parcela / link de cada linha de pagamento; da 2ª parcela em diante
// quem cobra é o Asaas (Everton, 24/12). Venda sem linha pelo QS (só transferência): vale ter recebido algo.
// As colunas ficam em stfv_conferencia_colunas (nome, cor e ordem editáveis; dá pra criar colunas manuais).
// Os códigos de regra são os do banco (CHECK): "pago_conferir" = Pendente de conferência e
// "conferida" = Venda finalizada; "sem_cobranca" saiu do processo (vira aviso no cartão).
type Regra = "sem_cobranca" | "aguardando" | "atraso" | "pago_conferir" | "contrato_pendente" | "conferida" | "divergencia" | "manual";
interface ColunaCfg { id: string; nome: string; cor: string; ordem: number; regra: Regra; ativa: boolean }
const DICA: Record<Regra, string> = {
  pago_conferir: "Venda consolidada que o Financeiro ainda não conferiu: valor, links/Pix, comprovantes e contrato. Clique em Conferido (ou Divergência).",
  divergencia: "Marcada com problema (valor, link, pagamento, contrato): o setor corrige e o Financeiro confere de novo.",
  atraso: "Conferida, mas o primeiro pagamento (entrada/1ª parcela) venceu e não caiu: cobrar o cliente.",
  aguardando: "Conferida, o primeiro pagamento (entrada/1ª parcela) ainda não venceu: o cliente paga na data combinada.",
  contrato_pendente: "Primeiro pagamento feito, mas falta assinar o contrato de alguém da venda (menor de idade: pelo responsável).",
  conferida: "Primeiro pagamento feito e o contrato de todas as pessoas assinado: venda finalizada. As parcelas seguintes o Asaas cobra sozinho.",
  sem_cobranca: "Coluna antiga (não usada mais).",
  manual: "Coluna criada por vocês: entra a venda conferida que for arrastada pra cá.",
};
const PADRAO: ColunaCfg[] = [
  { id: "pago_conferir", nome: "Pendente · conferência do Financeiro", cor: "#7C3AED", ordem: 10, regra: "pago_conferir", ativa: true },
  { id: "divergencia", nome: "Divergência · aguardando correção", cor: "#DC2626", ordem: 20, regra: "divergencia", ativa: true },
  { id: "aguardando", nome: "Aguardando pagamento · no prazo", cor: "#2563EB", ordem: 30, regra: "aguardando", ativa: true },
  { id: "atraso", nome: "Em atraso · cobrar", cor: "#EA580C", ordem: 40, regra: "atraso", ativa: true },
  { id: "contrato_pendente", nome: "Contrato pendente", cor: "#CA8A04", ordem: 50, regra: "contrato_pendente", ativa: true },
  { id: "conferida", nome: "Venda finalizada", cor: "#16A34A", ordem: 60, regra: "conferida", ativa: true },
];
/** Colunas gravadas antes de 24/12 (com "Sem link/Pix gerado"): passam para o processo novo, mantendo as manuais. */
function migrarColunas(salvas: ColunaCfg[]): ColunaCfg[] {
  const manuais = salvas.filter((c) => c.regra === "manual");
  if (salvas.some((c) => c.regra === "sem_cobranca")) return [...PADRAO, ...manuais.map((c, i) => ({ ...c, ordem: 100 + i * 10 }))];
  const faltam = PADRAO.filter((p) => !salvas.some((c) => c.regra === p.regra));
  return [...salvas.filter((c) => c.regra !== "sem_cobranca"), ...faltam];
}
const abertoCob = (x: Linha) => x.links.filter((l) => l.status === "aberto").length + x.pix.filter((p) => p.status === "pendente" || p.status === "conferir").length;
const pago = (x: Pick<Linha, "total" | "recebido">) => x.total > 0 && x.recebido >= x.total - 0.01;
const consolidada = (x: Pick<Linha, "v">) => x.v.estado === "consolidada";
/** A etapa automática da venda (null = pré-venda: fora do quadro). */
export function regraDe(x: Pick<Linha, "v" | "conf" | "recebido" | "total" | "inicial"> & { compAConferir?: number; contrato?: SituacaoContrato | null }): Exclude<Regra, "manual" | "sem_cobranca"> | null {
  if (!consolidada(x)) return null;
  if (x.conf?.status === "divergencia") return "divergencia";
  if (!x.conf) return "pago_conferir";
  // Primeiro pagamento antes do contrato; o resto das parcelas o Asaas cobra.
  if (x.inicial.atraso > 0) return "atraso";
  if (x.inicial.falta > 0) return "aguardando";
  if (x.inicial.total === 0 && !(x.recebido + (x.compAConferir ?? 0) > 0) && !pago(x)) return "aguardando";
  if (x.contrato?.pendente) return "contrato_pendente";
  return "conferida";
}
function colunaDe(x: Linha, cols: ColunaCfg[]): string | null {
  const r = regraDe(x);
  if (!r) return null;
  // Conferida e fora de divergência: a coluna manual para onde a Milena moveu vale sobre a regra.
  if (x.conf?.status === "conferido" && x.posicao && cols.some((c) => c.id === x.posicao && c.ativa && c.regra === "manual")) return x.posicao;
  return cols.find((c) => c.regra === r && c.ativa)?.id ?? cols.find((c) => c.ativa)?.id ?? r;
}
const falta = (x: Linha) => Math.max(0, r2(x.total - x.recebido));
const valorBate = (x: Linha) => x.total > 0 && Math.abs(x.declarado - x.total) < 0.01;
const ORIGENS: { id: string; nome: string }[] = [{ id: "", nome: "Todas as áreas" }, { id: "closer", nome: "Comercial" }, { id: "rel", nome: "Relacionamento" }, { id: "ops", nome: "Operacional" }];
const nomeOrigem = (o: string) => ORIGENS.find((x) => x.id === o)?.nome ?? ROTULO_ORIGEM[o] ?? o;

function Etq({ cor, children }: { cor: string; children: React.ReactNode }) {
  return <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 6px", borderRadius: 6, color: cor, background: `color-mix(in srgb, ${cor} 12%, transparent)` }}>{children}</span>;
}

export default function ConferenciaVendas({ onMudou, podeEditarColunas = true }: { onMudou?: () => void; podeEditarColunas?: boolean }) {
  const [aviso, avisar] = useAviso();
  const [desde, setDesde] = useState(() => somaDias(hoje(), -30));
  const [lista, setLista] = useState<Linha[] | null>(null);
  const [filtro, setFiltro] = useState<string>("todos");
  const [cols, setCols] = useState<ColunaCfg[]>(PADRAO);
  const [editando, setEditando] = useState<ColunaCfg[] | null>(null);
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [origem, setOrigem] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<string | null>(null);
  const [vendaAberta, setVendaAberta] = useState<VendaQs | null>(null);
  const [divergindo, setDivergindo] = useState<Linha | null>(null);
  const [motivo, setMotivo] = useState("");
  const [salvando, setSalvando] = useState(false);

  const carregarCols = useCallback(async () => {
    const { data } = await fin.from("stfv_conferencia_colunas").select("id,nome,cor,ordem,regra,ativa").order("ordem");
    if (data?.length) {
      setCols(migrarColunas(data as ColunaCfg[]));
    }
  }, []);
  const carregar = useCallback(async () => {
    try { setLista(await carregarTudo(desde)); } catch (e) { avisar(msgErro(e), true); setLista([]); }
  }, [desde, avisar]);
  useEffect(() => { void carregarCols(); }, [carregarCols]);
  const ativas = useMemo(() => cols.filter((c) => c.ativa).sort((a, b) => a.ordem - b.ordem), [cols]);
  const FILTROS = useMemo(() => [
    ...ativas.map((c) => ({ id: c.id, nome: c.nome, teste: (x: Linha) => colunaDe(x, cols) === c.id })),
    { id: "todos", nome: "Todas", teste: (x: Linha) => consolidada(x) },
    { id: "reservas", nome: "Reservas (pré-venda)", teste: (x: Linha) => !consolidada(x) },
  ], [ativas, cols]);
  useEffect(() => { void carregar(); }, [carregar]);

  const base = useMemo(() => {
    const t = semAcento(busca.trim());
    return (lista ?? []).filter((x) => (!origem || x.v.origem === origem) && (!t || semAcento(`${x.cliente} ${nomeOrigem(x.v.origem)}`).includes(t)));
  }, [lista, busca, origem]);
  const filtrada = useMemo(() => base.filter((FILTROS.find((f) => f.id === filtro) ?? FILTROS[FILTROS.length - 1]).teste), [base, filtro, FILTROS]);

  /** Mover o card (24/12): Pendente desfaz a conferência; Divergência pede o motivo; as etapas depois do
   *  Conferido conferem a venda (se ainda não foi) e a regra decide a coluna; coluna manual guarda a posição. */
  async function mover(l: Linha, colunaId: string) {
    const c = cols.find((k) => k.id === colunaId);
    if (!c || !consolidada(l)) return;
    if (c.regra === "divergencia") { setMotivo(""); setDivergindo(l); return; }
    if (c.regra === "pago_conferir") return void marcar(l, null);
    try {
      const { data } = await fin.auth.getUser();
      if (c.regra === "manual") {
        if (l.conf?.status !== "conferido") { avisar("Confira a venda (Conferido) antes de mover para uma coluna manual.", true); return; }
        ok(await fin.from("stfv_conferencia_posicao").upsert({ venda_id: l.v.id, coluna_id: c.id, por_email: data.user?.email ?? null, em: new Date().toISOString() }).select("venda_id"));
        await carregar(); onMudou?.(); return;
      }
      ok(await fin.from("stfv_conferencia_posicao").delete().eq("venda_id", l.v.id).select("venda_id"));
      if (l.conf?.status !== "conferido") return void marcar(l, "conferido", undefined, c.id);
      const r = regraDe(l);
      if (r && r !== c.regra) avisar(`Pela situação da venda, ela fica em “${cols.find((k) => k.regra === r)?.nome ?? r}”.`);
      await carregar(); onMudou?.();
    } catch (e) { avisar(msgErro(e), true); }
  }

  async function salvarColunas(lista: ColunaCfg[]) {
    try {
      if (lista.some((c) => !c.nome.trim())) { avisar("Toda coluna precisa de um nome.", true); return; }
      const ids = new Set(lista.map((c) => c.id));
      const sumiram = cols.filter((c) => c.regra === "manual" && !ids.has(c.id)).map((c) => c.id);
      if (sumiram.length) ok(await fin.from("stfv_conferencia_colunas").delete().in("id", sumiram).select("id"));
      ok(await fin.from("stfv_conferencia_colunas").upsert(lista.map((c, i) => ({
        id: c.id.startsWith("novo_") ? `col_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}` : c.id, nome: c.nome.trim(), cor: c.cor, ordem: (i + 1) * 10, regra: c.regra, ativa: c.ativa,
      }))).select("id"));
      setEditando(null); avisar("Colunas salvas."); await carregarCols(); await carregar();
    } catch (e) { avisar(msgErro(e), true); }
  }
  const x = aberta ? (lista ?? []).find((l) => l.v.id === aberta) ?? null : null;

  /** 18/12: conferir/recusar o comprovante do Pix pago na chave (função do QS, 0524). */
  async function decidirComprovante(c: CompQs, decisao: "conferido" | "recusado") {
    let motivo: string | undefined;
    if (decisao === "recusado") {
      const m = window.prompt("Por que recusar o comprovante? (o vendedor vê o motivo)");
      if (m === null) return;
      motivo = m.trim() || "Comprovante não confere.";
    }
    setSalvando(true);
    try {
      await conferirComprovante(c.id, decisao, motivo);
      avisar(decisao === "conferido" ? "Comprovante conferido: conta como recebido." : "Comprovante recusado: voltou para o vendedor.");
      await carregar(); onMudou?.();
    } catch (e) {
      const m = msgErro(e);
      avisar(/sem-permissao/.test(m) ? "Seu usuário do QS não tem o setor Financeiro para conferir comprovante." : m, true);
    } finally { setSalvando(false); }
  }

  async function lancarReceber(l: Linha) {
    setSalvando(true);
    try {
      const r = await lancarNoReceber(l.v.id, await dadosDaVendaGravada(l.v.id, l.v.cliente_id));
      if (r.erro) throw new Error(r.erro);
      avisar(r.pulado ?? `No Contas a receber: ${r.titulos} título(s)${r.sem_centro ? " · escolha o centro de custo (expedição sem centro ligado)" : ""}.`, !!r.pulado);
      await carregar(); onMudou?.();
    } catch (e) { avisar(msgErro(e), true); } finally { setSalvando(false); }
  }

  async function marcar(l: Linha, status: "conferido" | "divergencia" | null, mot?: string, alvo?: string) {
    setSalvando(true);
    try {
      if (status === null) {
        ok(await fin.from("stfv_conferencia_vendas").delete().eq("venda_id", l.v.id).select("venda_id"));
      } else {
        const { data } = await fin.auth.getUser();
        ok(await fin.from("stfv_conferencia_vendas").upsert({
          venda_id: l.v.id, status, motivo: mot?.trim() || null, por_email: data.user?.email ?? null, em: new Date().toISOString(),
          checagens: { total: l.total, declarado: l.declarado, recebido: l.recebido, links: l.links.length, pix: l.pix.length },
        }).select("venda_id"));
      }
      // 23/12: os títulos da venda no Contas a receber acompanham a conferência.
      await fin.from("stfv_lancamentos").update({ qs_situacao: status === "conferido" ? "conferido" : "a_conferir" })
        .eq("qs_venda_id", l.v.id).neq("qs_situacao", "cancelado").then(() => undefined, () => undefined);
      const depois = status === "conferido" ? regraDe({ ...l, conf: { venda_id: l.v.id, status, motivo: null, por_email: null, em: "" } }) : null;
      const nomeDepois = depois ? cols.find((k) => k.regra === depois && k.ativa)?.nome : null;
      avisar(status === "conferido"
        ? `Venda conferida${nomeDepois ? `: foi para “${nomeDepois}”` : ""}.${alvo && depois && cols.find((k) => k.id === alvo)?.regra !== depois ? " (A coluna vem da situação da venda.)" : ""}`
        : status === "divergencia" ? "Divergência registrada." : "Voltou para conferência.");
      await fin.from("stfv_conferencia_posicao").delete().eq("venda_id", l.v.id).then(() => undefined, () => undefined);
      setDivergindo(null); setMotivo("");
      await carregar(); onMudou?.();
    } catch (e) { avisar(msgErro(e), true); } finally { setSalvando(false); }
  }

  const cartao = (l: Linha) => {
    const cor = cols.find((c) => c.id === colunaDe(l, cols))?.cor ?? "#94A3B8";
    const pend = abertoCob(l);
    const nCob = l.links.length + l.pix.length;
    return (
      <button key={l.v.id} type="button" className="kb-cartao" style={{ borderLeftColor: cor, textAlign: "left", opacity: arrastando === l.v.id ? 0.5 : 1 }} onClick={() => setAberta(l.v.id)}
        draggable={consolidada(l)} onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.v.id); setArrastando(l.v.id); }} onDragEnd={() => setArrastando(null)}>
        <span className="kb-cartao__t">{l.cliente}</span>
        <span className="kb-cartao__valor">{brlR(l.total)}</span>
        <span className="kb-cartao__quando">{nomeOrigem(l.v.origem)} · {l.v.estado === "consolidada" ? "Consolidada" : "Reservada"} · {dataBR(l.v.criado_em.slice(0, 10))}</span>
        <span style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {l.conf?.status === "conferido" && <Etq cor="#15803D">✓ Conferida</Etq>}
          {l.inicial.atraso > 0 && <Etq cor="#C2410C">1º pagamento em atraso desde {dataBR(l.inicial.atrasoDesde)} · {brlR(l.inicial.atraso)}</Etq>}
          {l.inicial.atraso <= 0 && l.inicial.proximo && <Etq cor="#1D4ED8">1º pagamento até {dataBR(l.inicial.proximo.data)} · {brlR(l.inicial.proximo.valor)}</Etq>}
          {l.inicial.falta <= 0 && l.atraso > 0 && <Etq cor="#9A3412">Parcela seguinte em atraso (Asaas cobra) · {brlR(l.atraso)}</Etq>}
          {l.inicial.falta <= 0 && l.atraso <= 0 && l.proximo && !pago(l) && <Etq cor="#475569">Próxima parcela {dataBR(l.proximo.data)} · {brlR(l.proximo.valor)}</Etq>}
          {l.contrato && (l.contrato.pendente
            ? <Etq cor="#A16207">Contrato: {l.contrato.assinados}/{l.contrato.total} assinado{l.contrato.total > 1 ? "s" : ""}</Etq>
            : <Etq cor="#15803D">✓ Contrato assinado{l.contrato.total > 1 ? ` (${l.contrato.total})` : ""}</Etq>)}
          {l.compAConferir > 0 && <Etq cor="#7C3AED">Comprovante anexado: conferir · {brlR(l.compAConferir)}</Etq>}
          {l.datasEstranhas > 0 && <Etq cor="#B91C1C">Data do pagamento antes da venda: conferir</Etq>}
          {!valorBate(l) && <Etq cor="#DC2626">Valor não bate</Etq>}
          {pend > 0 && <Etq cor="#B45309">{pend} link/Pix aguardando pagamento</Etq>}
          {pend === 0 && l.recebido > 0 && !l.conf && <Etq cor="#7C3AED">Links/Pix pagos: conferir</Etq>}
          {!nCob && !pago(l) && <Etq cor="#475569">Falta link/Pix</Etq>}
        </span>
        <span className="kb-cartao__campo"><span>Recebido pelo QS</span><span>{brlR(l.recebido)} de {brlR(l.total)}</span></span>
        {nCob > 0 && <span className="kb-cartao__campo"><span>Cobranças</span><span>{l.links.length} link · {l.pix.length} Pix</span></span>}
        {l.conf?.motivo && <span className="kb-cartao__campo"><span>Motivo</span><span>{l.conf.motivo}</span></span>}
        <span className="kb-cartao__pe">
          <span className="kb-cartao__ativ">{l.conf ? "Ver conferência" : "Conferir"}</span>
          {l.conf && <span className="kb-cartao__tempo">{dataBR(l.conf.em.slice(0, 10))}</span>}
        </span>
      </button>
    );
  };

  return (
    <div>
      {aviso}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 10 }}>
        {podeEditarColunas && <Botao variante="secundario" onClick={() => setEditando(cols.map((c) => ({ ...c })).sort((a, b) => a.ordem - b.ordem))}>✎ Editar colunas</Botao>}
        <div className="kb-seg" role="group" aria-label="Filtro">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filtro === f.id} onClick={() => setFiltro(f.id)}>
              {f.nome} ({base.filter(f.teste).length})
            </button>
          ))}
        </div>
        <select className="kb-sel" value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="Área">
          {ORIGENS.map((o) => <option key={o.id} value={o.id}>{o.nome}</option>)}
        </select>
        <input className="kb-in kb-busca" placeholder="Buscar cliente" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <label style={{ display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12.5, color: "var(--ink2)" }}>
          Vendas desde <input type="date" className="kb-in" value={desde} onChange={(e) => e.target.value && setDesde(e.target.value)} />
        </label>
      </div>

      {lista === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div className="kb-quadro" style={{ padding: "4px 0 12px", minHeight: 460 }}>
          {filtro === "reservas" && (
            <section aria-label="Reservas (pré-venda)" className="kb-col">
              <div className="kb-col__cab" title="Pré-venda: o vendedor lançou o Pix de entrada e reservou a vaga, mas ainda não consolidou. A conferência começa quando ele consolidar.">
                <div className="kb-faixa" style={{ background: "#94A3B8", color: corDoTextoSobre("#94A3B8") }}>
                  <span className="kb-faixa__nome">Reserva · aguardando o vendedor consolidar</span>
                  <span className="kb-faixa__n">{filtrada.length}</span>
                </div>
              </div>
              <div className="kb-col__soma">{brlR(filtrada.reduce((s, l) => s + l.total, 0))}</div>
              <div className="kb-col__lista">
                {!filtrada.length && <div className="kb-col__vazia">Nenhuma reserva</div>}
                {filtrada.map(cartao)}
              </div>
            </section>
          )}
          {filtro !== "reservas" && ativas.map((c) => {
            const col = filtrada.filter((l) => colunaDe(l, cols) === c.id);
            // Aguardando: o que falta receber; em atraso: o atrasado; as outras: o total das vendas.
            const soma = col.reduce((s, l) => s + (c.regra === "aguardando" ? (l.inicial.total ? l.inicial.falta : falta(l)) : c.regra === "atraso" ? l.inicial.atraso : l.total), 0);
            return (
              <section key={c.id} aria-label={`Coluna ${c.nome}`} className="kb-col"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); const l = (lista ?? []).find((k) => k.v.id === id); setArrastando(null); if (l && colunaDe(l, cols) !== c.id) void mover(l, c.id); }}>
                <div className="kb-col__cab" title={DICA[c.regra]}>
                  <div className="kb-faixa" style={{ background: c.cor, color: corDoTextoSobre(c.cor) }}>
                    <span className="kb-faixa__nome">{c.nome}</span>
                    <span className="kb-faixa__n">{col.length}</span>
                  </div>
                </div>
                <div className="kb-col__soma">{brlR(soma)}</div>
                <div className="kb-col__lista">
                  {!col.length && <div className="kb-col__vazia">Nenhuma venda</div>}
                  {col.map(cartao)}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {x && (
        <Modal aberto titulo={`${x.cliente} · ${brlR(x.total)}`} onFechar={() => setAberta(null)} largura={760}
          rodape={!consolidada(x) ? <>
            <Botao variante="secundario" onClick={() => setVendaAberta(x.v)}>Abrir venda (contrato e links)</Botao>
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 12.5, color: "var(--ink2)" }}>Pré-venda: a conferência abre quando o vendedor consolidar.</span>
          </> : <>
            <Botao variante="secundario" onClick={() => setVendaAberta(x.v)}>Abrir venda (contrato e links)</Botao>
            <select className="kb-sel" aria-label="Mover para a coluna" value="" onChange={(e) => { const id = e.target.value; if (id) { setAberta(null); void mover(x, id); } }}>
              <option value="">Mover para…</option>
              {ativas.filter((c) => c.id !== colunaDe(x, cols)).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
            <div style={{ flex: 1 }} />
            {x.conf && <Botao variante="secundario" disabled={salvando} onClick={() => void marcar(x, null)}>Voltar para conferência</Botao>}
            {x.conf?.status !== "divergencia" && <Botao variante="secundario" disabled={salvando} onClick={() => { setMotivo(""); setDivergindo(x); }}>Divergência</Botao>}
            {x.conf?.status !== "conferido" && <Botao variante="primario" disabled={salvando} onClick={() => void marcar(x, "conferido")}>Conferido</Botao>}
          </>}>
          <div style={{ display: "grid", gap: 14 }}>
            <p style={{ margin: 0, fontSize: 13, color: "var(--ink2)" }}>{nomeOrigem(x.v.origem)} · {x.v.estado === "consolidada" ? "Consolidada" : "Reservada"} · subida em {dataBR(x.v.criado_em.slice(0, 10))}</p>
            <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
              <Sinal okk={valorBate(x)} texto={valorBate(x) ? "Valor declarado bate com o total" : `Declarado ${brlR(x.declarado)} · diferença ${brlR(r2(x.total - x.declarado))}`} />
              <Sinal okk={x.links.length + x.pix.length ? true : null} texto={x.links.length + x.pix.length ? `${x.links.length} link · ${x.pix.length} Pix` : "Sem link/Pix pelo QS"} />
              <Sinal okk={x.recebido > 0 ? true : null} texto={`Recebido ${brlR(x.recebido)}`} />
              {x.titulos !== null && <Sinal okk={x.titulos > 0 ? true : false} texto={x.titulos > 0 ? `No Contas a receber · ${x.titulos} título(s)` : "Fora do Contas a receber"} />}
              {x.titulos === 0 && <Botao variante="secundario" disabled={salvando} onClick={() => void lancarReceber(x)}>Lançar no Contas a receber</Botao>}
              {x.atraso > 0 ? <Sinal okk={false} texto={`${brlR(x.atraso)} em atraso desde ${dataBR(x.atrasoDesde)}`} />
                : x.proximo && !pago(x) ? <Sinal okk={null} texto={`Próximo vencimento ${dataBR(x.proximo.data)} · ${brlR(x.proximo.valor)}`} /> : null}
            </div>
            {x.custo && (
              <div style={{ border: "1px solid var(--line)", borderRadius: 10, padding: "8px 12px", fontSize: 13 }}>
                <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
                  <span>Pago pelo cliente <b>{brlR(x.recebido)}</b></span>
                  <span>Vendido (sem expedição) <b>{brlR(x.custo.venda)}</b></span>
                  <span>Custo <b>{brlR(x.custo.custo)}</b></span>
                  <span>Lucro <b style={{ color: x.custo.venda - x.custo.custo < 0 ? "var(--err-ink)" : "var(--green, #15803D)" }}>{brlR(r2(x.custo.venda - x.custo.custo))}</b></span>
                  <span>Margem <b>{margemTxt(x.custo.venda, x.custo.custo)}</b></span>
                  {x.custo.semCusto > 0 && <span style={{ color: "var(--warn-ink)" }}>{x.custo.semCusto} item(ns) sem custo</span>}
                </div>
                {x.custo.itens.filter((i) => i.obs.trim()).map((i, n) => (
                  <p key={n} style={{ margin: "6px 0 0", color: "var(--ink2)", whiteSpace: "pre-wrap" }}><b>{i.nome}:</b> {i.obs}</p>
                ))}
              </div>
            )}
            {x.conf && (
              <p style={{ fontSize: 13, margin: 0, color: x.conf.status === "divergencia" ? "var(--err-ink)" : "var(--green, #15803D)" }}>
                {x.conf.status === "divergencia" ? "Divergência" : "Conferida"} em {dataBR(x.conf.em.slice(0, 10))}{x.conf.por_email ? ` por ${x.conf.por_email.split("@")[0]}` : ""}{x.conf.motivo ? `: ${x.conf.motivo}` : ""}
              </p>
            )}
            <section>
              <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Como o vendedor declarou o pagamento</h4>
              {!x.linhas.length ? <p style={{ fontSize: 13, color: "var(--ink3)", margin: 0 }}>Nenhuma linha de pagamento declarada.</p> : (
                <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
                  <thead><tr style={{ color: "var(--ink3)", textAlign: "left" }}><th>Forma</th><th>Data</th><th>Parcelas</th><th style={{ textAlign: "right" }}>Valor</th><th>Obs.</th></tr></thead>
                  <tbody>
                    {x.linhas.map((pg) => (
                      <tr key={pg.ordem} style={{ borderTop: "1px solid var(--line)" }}>
                        <td>{ROTULO_FORMA[pg.forma as FormaLinha] ?? pg.forma}</td><td>{dataBR(pg.data)}</td><td>{pg.parcelas ?? 1}x</td>
                        <td style={{ textAlign: "right" }}>{brlR(pg.valor)}</td><td style={{ color: "var(--ink2)" }}>{pg.obs ?? ""}</td>
                      </tr>
                    ))}
                    <tr style={{ borderTop: "1px solid var(--line)", fontWeight: 600 }}>
                      <td colSpan={3}>Soma declarada · total da venda {brlR(x.total)}</td>
                      <td style={{ textAlign: "right", color: valorBate(x) ? undefined : "var(--err-ink)" }}>{brlR(x.declarado)}</td><td />
                    </tr>
                  </tbody>
                </table>
              )}
            </section>
            {x.contrato && (
              <section>
                <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Contrato ({x.contrato.assinados}/{x.contrato.total} assinado{x.contrato.total > 1 ? "s" : ""})</h4>
                <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "var(--ink2)" }}>Um contrato por pessoa da venda (menor de idade: assina o responsável). Enviado e acompanhado pelo vendedor no QS.</p>
                <table className="stfv-tab" style={{ fontSize: 13 }}>
                  <tbody>{x.contrato.pessoas.map((p, i) => (
                    <tr key={p.pessoaId || i}>
                      <td>{p.nome}{p.comprador ? <span style={{ fontSize: 11.5, color: "var(--ink3)" }}> · titular</span> : null}</td>
                      <td style={{ textAlign: "right", fontWeight: 600, color: p.status === "assinado" ? "var(--green, #15803D)" : p.status === "sem_contrato" || p.status === "recusado" ? "var(--err-ink)" : "#B45309" }}>{ROTULO_CONTRATO[p.status]}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </section>
            )}
            {x.comps.length > 0 && (
              <section>
                <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Comprovantes anexados pelo vendedor</h4>
                <p style={{ margin: "0 0 6px", fontSize: 12.5, color: "var(--ink2)" }}>Pix pago direto na chave. Abra o comprovante e confira no banco: conferido conta como recebido; recusado volta para o vendedor com o motivo.</p>
                <div style={{ display: "grid", gap: 6 }}>
                  {x.comps.map((c) => (
                    <div key={c.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                      <span style={{ minWidth: 120 }}>Pagamento {c.ordem}</span>
                      <span style={{ fontWeight: 600 }}>{brlR(c.valor)}</span>
                      <span style={{ color: c.status === "conferido" ? "var(--green, #15803D)" : c.status === "recusado" ? "var(--err-ink)" : "#B45309" }}>
                        {c.status === "conferido" ? "Conferido" : c.status === "recusado" ? `Recusado${c.recusa_motivo ? `: ${c.recusa_motivo}` : ""}` : "A conferir"} · anexado em {dataBR(c.criado_em.slice(0, 10))}
                      </span>
                      <button type="button" style={{ textDecoration: "underline", color: "var(--ink2)" }}
                        onClick={() => void urlComprovante(c.arquivo_path).then((u) => (u ? window.open(u, "_blank", "noopener") : avisar("Não consegui abrir o arquivo.", true)))}>Ver comprovante</button>
                      {c.status === "a_conferir" && <>
                        <Botao variante="primario" disabled={salvando} onClick={() => void decidirComprovante(c, "conferido")}>Conferir</Botao>
                        <Botao variante="secundario" disabled={salvando} onClick={() => void decidirComprovante(c, "recusado")}>Recusar</Botao>
                      </>}
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section>
              <h4 style={{ margin: "0 0 6px", fontSize: 13 }}>Links e Pix gerados pelo QS</h4>
              {!(x.links.length + x.pix.length) ? <p style={{ fontSize: 13, color: "var(--ink3)", margin: 0 }}>Nenhum link ou Pix gerado pelo QS para esta venda.{x.comps.length ? "" : " Se o cliente pagou por fora (transferência, link manual), confira no extrato."}</p> : (
                <div style={{ display: "grid", gap: 6 }}>
                  {x.links.map((l) => (
                    <div key={l.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                      <span style={{ minWidth: 120 }}>Link {l.gateway === "asaas" ? "Asaas" : l.gateway === "pagarme" ? "Pagar.me" : l.gateway}</span>
                      <span style={{ fontWeight: 600 }}>{brlR(l.valor)}{(l.parcelas ?? 1) > 1 ? ` em ${l.parcelas}x` : ""}</span>
                      <span style={{ color: corStatus(l.status) }}>{ROT_LINK[l.status] ?? l.status}{l.pago_em ? ` em ${dataBR(l.pago_em.slice(0, 10))}` : ""}{l.pago_valor != null && l.status === "pago" ? ` · ${brlR(l.pago_valor)}` : ""}</span>
                      {l.vencimento && <span style={{ color: l.status === "aberto" && l.vencimento < hoje() ? "var(--err-ink)" : "var(--ink2)" }}>{l.status === "aberto" && l.vencimento < hoje() ? `venceu ${dataBR(l.vencimento)} · em atraso` : `paga até ${dataBR(l.vencimento)}`}</span>}
                      <span style={{ color: "var(--ink3)" }}>{l.pagador_tipo === "PJ" ? `PJ · ${l.cliente_nome ?? "empresa"} (CNPJ)` : l.cliente_cpf ? "CPF travado" : "sem CPF"}</span>
                      {l.url && <button type="button" onClick={() => copiar(l.url!, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar link</button>}
                    </div>
                  ))}
                  {x.pix.map((pp) => (
                    <div key={pp.id} style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", alignItems: "center", fontSize: 13 }}>
                      <span style={{ minWidth: 120 }}>Pix</span>
                      <span style={{ fontWeight: 600 }}>{brlR(pp.valor)}</span>
                      <span style={{ color: corStatus(pp.status) }}>{ROT_PIX[pp.status] ?? pp.status}{pp.recebido_em ? ` em ${dataBR(pp.recebido_em.slice(0, 10))}` : ""}</span>
                      {pp.status !== "recebido" && <button type="button" onClick={() => copiar(pp.copia_e_cola, avisar)} style={{ textDecoration: "underline", color: "var(--ink2)" }}>Copiar Pix</button>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </Modal>
      )}

      {editando && (
        <Modal aberto titulo="Editar colunas" onFechar={() => setEditando(null)} largura={720}
          rodape={<>
            <Botao variante="secundario" onClick={() => setEditando([...editando, { id: `novo_${Date.now()}`, nome: "Nova coluna", cor: "#0EA5E9", ordem: 999, regra: "manual", ativa: true }])}>+ Nova coluna</Botao>
            <div style={{ flex: 1 }} />
            <Botao variante="secundario" onClick={() => setEditando(null)}>Cancelar</Botao>
            <Botao variante="primario" onClick={() => void salvarColunas(editando)}>Salvar colunas</Botao>
          </>}>
          <p style={{ margin: "0 0 10px", fontSize: 12.5, color: "var(--ink2)" }}>
            Mude o nome, a cor e a ordem. As colunas automáticas seguem o processo: Pendente de conferência → (Conferido) → Em atraso / Aguardando pagamento → Contrato pendente → Venda finalizada; a Divergência manda sobre todas. As novas são manuais: recebem a venda conferida que for arrastada até elas.
          </p>
          <div style={{ display: "grid", gap: 6 }}>
            {editando.map((c, i) => (
              <div key={c.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: 8, border: "1px solid var(--line)", borderRadius: 10, opacity: c.ativa ? 1 : 0.55 }}>
                <input type="color" value={c.cor} aria-label="Cor" onChange={(e) => setEditando(editando.map((k) => (k.id === c.id ? { ...k, cor: e.target.value } : k)))} style={{ width: 34, height: 30, border: 0, background: "none" }} />
                <input className="kb-in" style={{ flex: 1, minWidth: 180 }} value={c.nome} aria-label="Nome da coluna" onChange={(e) => setEditando(editando.map((k) => (k.id === c.id ? { ...k, nome: e.target.value } : k)))} />
                <span style={{ fontSize: 11.5, color: "var(--ink3)", minWidth: 120 }} title={DICA[c.regra]}>{c.regra === "manual" ? "manual" : "automática"}</span>
                <button type="button" disabled={i === 0} onClick={() => { const n = [...editando]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; setEditando(n); }} aria-label="Subir">↑</button>
                <button type="button" disabled={i === editando.length - 1} onClick={() => { const n = [...editando]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; setEditando(n); }} aria-label="Descer">↓</button>
                {c.regra === "manual"
                  ? <button type="button" onClick={() => setEditando(editando.filter((k) => k.id !== c.id))} style={{ textDecoration: "underline", color: "var(--err-ink)" }}>excluir</button>
                  : <button type="button" onClick={() => setEditando(editando.map((k) => (k.id === c.id ? { ...k, ativa: !k.ativa } : k)))} style={{ textDecoration: "underline", color: "var(--ink2)" }}>{c.ativa ? "esconder" : "mostrar"}</button>}
              </div>
            ))}
          </div>
        </Modal>
      )}
      {divergindo && (
        <Modal aberto titulo={`Divergência · ${divergindo.cliente}`} onFechar={() => setDivergindo(null)}
          rodape={<>
            <Botao variante="secundario" onClick={() => setDivergindo(null)}>Cancelar</Botao>
            <Botao variante="primario" disabled={salvando || motivo.trim().length < 3} onClick={() => void marcar(divergindo, "divergencia", motivo)}>Registrar divergência</Botao>
          </>}>
          <Campo rotulo="O que está errado?">
            <Entrada autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: link de R$ 5.000, venda de R$ 5.500; Pix não caiu" />
          </Campo>
        </Modal>
      )}
      {vendaAberta && (
        <PainelDaVenda vendaId={vendaAberta.id} origem={(vendaAberta.origem as OrigemVenda) ?? "rel"}
          onFechar={() => { setVendaAberta(null); void carregar(); }} onMudou={() => void carregar()} />
      )}
    </div>
  );
}
