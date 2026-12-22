// src/kanban/vendaPipeline.ts
// -----------------------------------------------------------------------------
// KANBAN COMO TELA PRINCIPAL DO CLOSER (18/12/2026, funil Comercial 1 = bx-0).
//
// O Pipeline do closer (qs_closer_negocios) continua sendo o motor: venda,
// família, Pix, contrato, comissão, Dashboard e o envio ao Bitrix leem dele.
// O Kanban vira a tela: o cartão mostra os selos da venda, abre o painel do
// Pipeline e, ao ARRASTAR, move o Pipeline (com as mesmas regras) — o Pipeline
// manda ao Bitrix e o Kanban acompanha. Antes, mover no Kanban não mudava o
// Pipeline e o próximo envio do Pipeline desfazia o que foi feito no Kanban.
//
// Regras de quem pode (decisão de 18/12): todos veem todos os cartões; só o
// closer dono do cartão (ou a gestão) move e lança a venda — closer_pode_mexer.
//
// Este arquivo é LÓGICA PURA + a leitura do resumo (0540). Testes em
// tests/kanban/vendaPipeline.test.ts (inclui conferência contra o servidor).
// -----------------------------------------------------------------------------
import type { Etapa } from "@/closer/lib";
import type { KbCartao, KbEtapa } from "./tipos";

/** O funil do Bitrix em que o Kanban trabalha junto com o Pipeline. */
export const FUNIL_DO_PIPELINE = "bx-0";

/** "Número do ID pai" do Bitrix: o card de uma pessoa da família aponta pro do titular. */
export const CAMPO_ID_PAI = "UF_CRM_1790891281841";

/** Resumo da venda de um cartão (kb_vendas_dos_cartoes, 0540). */
export interface VendaDoCartaoKb {
  deal_id: string;
  negocio_id: string;
  closer_id: string | null;
  closer_nome: string | null;
  etapa: Etapa;
  consolidada_em: string | null;
  pre_venda_em: string | null;
  proxima_acao: string | null;
  proxima_acao_em: string | null;
  tipo_venda: string | null;
  valor_previsto: number | null;
  pre_venda_valor: number | null;
  pessoas: number;
  contratos_total: number;
  contratos_assinados: number;
  /** Dono do cartão ou gestão: pode abrir o painel (a RLS do Pipeline deixa ler). */
  pode_ver: boolean;
  /** closer_pode_mexer: pode mover e lançar a venda. */
  pode_mexer: boolean;
}

const soDigitos = (v: unknown) => String(v ?? "").replace(/\D/g, "");

/**
 * O negócio do Bitrix do PRÓPRIO cartão. É nele que "Começar a venda" cria a venda.
 * 18/12: antes ia direto pro "ID pai" e a venda de uma cliente abriu (e foi criada)
 * no negócio antigo de outra pessoa que estava no campo "ID pai".
 */
export function dealDaVenda(c: Pick<KbCartao, "bitrix_deal_id" | "campos_bitrix">): string | null {
  const d = soDigitos(c.bitrix_deal_id);
  return d || null;
}

/** Os negócios onde a venda do cartão pode estar: o próprio e, se houver, o do "ID pai". */
export function dealsDoCartao(c: Pick<KbCartao, "bitrix_deal_id" | "campos_bitrix">): string[] {
  const proprio = dealDaVenda(c);
  const pai = soDigitos((c.campos_bitrix ?? {})[CAMPO_ID_PAI]);
  return [...new Set([proprio, pai].filter((d): d is string => !!d))];
}

/**
 * A venda do cartão: a do próprio negócio primeiro. Só sem ela vale a do "ID pai"
 * (pessoa da família cuja venda mora no cartão do titular).
 */
export function acharVenda<V>(c: Pick<KbCartao, "bitrix_deal_id" | "campos_bitrix">, vendas: Map<string, V>): V | undefined {
  for (const d of dealsDoCartao(c)) { const v = vendas.get(d); if (v) return v; }
  return undefined;
}

/** O cartão é de uma pessoa da família (não do titular)? */
export const ehCardDeFamiliar = (c: Pick<KbCartao, "bitrix_deal_id" | "campos_bitrix">) =>
  !!soDigitos((c.campos_bitrix ?? {})[CAMPO_ID_PAI]) && soDigitos((c.campos_bitrix ?? {})[CAMPO_ID_PAI]) !== soDigitos(c.bitrix_deal_id);

// ── Coluna do Bitrix → etapa do Pipeline ────────────────────────────────────
// CÓPIA de NOMES_BITRIX / etapaParaColuna (api/_closerBitrixPlano.js). O teste
// confere as duas com os nomes reais das colunas — mudou lá, muda aqui.
const semAcento = (t: unknown) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const NOMES_BITRIX: [Etapa, RegExp[]][] = [
  ["aguardando_reuniao", [/aguardando\s+reuni/, /reuniao\s+de\s+venda/]],
  ["reagendamento", [/reagend/]],
  ["em_cotacao", [/em\s+cotac/, /cotac/]],
  ["em_negociacao", [/negocia/]],
  ["no_show", [/no.?show/]],
  ["oportunidade_futura", [/oportunidade\s+futura/]],
  ["aguardando_emissao", [/aguardando\s+emiss/, /em\s+emiss/, /gerar\s+pagamento/, /envio\s+de\s+contrato/]],
  ["venda_cancelada", [/venda\s+cancelada/, /cancelad/, /desist/]],
  ["perdido", [/perdid/]],
  ["venda_realizada", [/venda\s+realizada/]],
];

/** Etapa do Pipeline que corresponde a uma coluna do Kanban (null = não tem). */
export function etapaDaColuna(col: Pick<KbEtapa, "id" | "nome">): Etapa | null {
  const id = String(col.id);
  if (/(^|:)WON$/.test(id)) return "venda_realizada";
  if (/(^|:)LOSE$/.test(id)) return "perdido";
  const n = semAcento(col.nome);
  if (!n) return null;
  for (const [etapa, res] of NOMES_BITRIX) if (res.some((re) => re.test(n))) return etapa;
  return null;
}

// ── O que fazer ao soltar (mesmas regras do PipelinePage.soltar) ────────────
export type DecisaoSoltar =
  | { acao: "mover"; etapa: Etapa }
  | { acao: "motivo"; etapa: Etapa }
  | { acao: "forecast"; etapa: Etapa }
  | { acao: "abrir"; texto: string }
  | { acao: "aviso"; texto: string };

const ETAPAS_COM_MOTIVO: Etapa[] = ["perdido", "venda_cancelada"];
const ETAPAS_COM_FORECAST: Etapa[] = ["em_cotacao", "em_negociacao"];
const NOME: Record<Etapa, string> = {
  aguardando_reuniao: "Aguardando reunião", reagendamento: "Reagendamento", em_cotacao: "Em cotação",
  em_negociacao: "Em negociação", no_show: "No-show", oportunidade_futura: "Oportunidade futura",
  aguardando_emissao: "Aguardando emissão", venda_cancelada: "Venda cancelada", perdido: "Perdido",
  venda_realizada: "Venda realizada",
} as Record<Etapa, string>;

const emPreVenda = (v: Pick<VendaDoCartaoKb, "pre_venda_em" | "consolidada_em" | "etapa">) =>
  !!v.pre_venda_em && !v.consolidada_em && v.etapa !== "perdido" && v.etapa !== "venda_cancelada";

export const forecastCompleto = (v: Pick<VendaDoCartaoKb, "tipo_venda" | "valor_previsto" | "pre_venda_valor">) =>
  !!v.tipo_venda && Number(v.pre_venda_valor ?? v.valor_previsto ?? 0) > 0;

/**
 * Soltou o cartão (que TEM venda no Pipeline) numa coluna: o que acontece.
 * `podeMexer` = closer dono ou gestão (closer_pode_mexer).
 */
export function decidirSoltar(v: VendaDoCartaoKb, col: Pick<KbEtapa, "id" | "nome">): DecisaoSoltar {
  if (!v.pode_mexer) {
    return { acao: "aviso", texto: `Este cliente está com ${v.closer_nome || "outro closer"}. Só ${v.closer_nome || "o closer dele"} ou a gestão movem o cartão.` };
  }
  const etapa = etapaDaColuna(col);
  if (!etapa) {
    return { acao: "aviso", texto: `A coluna “${col.nome}” não existe no Pipeline do closer. O cartão fica onde estava.` };
  }
  if (etapa === v.etapa) return { acao: "mover", etapa };
  if (etapa === "aguardando_emissao" && !v.consolidada_em) {
    return { acao: "abrir", texto: emPreVenda(v)
      ? "Pra ir pra Em Emissão, feche a venda no painel: Pix de entrada, contrato e Consolidar."
      : "Pra ir pra Em Emissão, registre a venda no painel (Registrar venda)." };
  }
  if (etapa === "venda_realizada" && v.consolidada_em) {
    return { acao: "abrir", texto: "Pra finalizar, use “Revisar e finalizar venda” no painel: confere se o contrato foi assinado e se o 1º pagamento caiu." };
  }
  if ((etapa === "venda_realizada" || etapa === "venda_cancelada") && !v.consolidada_em) {
    return { acao: "aviso", texto: `${NOME[etapa]} vale só pra venda fechada. Abra a venda: "Registrar venda" e depois "Fechar a venda".` };
  }
  if (ETAPAS_COM_MOTIVO.includes(etapa)) return { acao: "motivo", etapa };
  if (ETAPAS_COM_FORECAST.includes(etapa) && !forecastCompleto(v)) return { acao: "forecast", etapa };
  return { acao: "mover", etapa };
}

// ── Selos no cartão ──────────────────────────────────────────────────────────
export interface SeloKb { texto: string; tom: "verde" | "amarelo" | "azul" | "neutro" }

/** Os selos do cartão, na ordem em que aparecem. */
export function selosDaVenda(v: VendaDoCartaoKb, agora = new Date()): SeloKb[] {
  const s: SeloKb[] = [];
  const fechadaOuPerdida = v.etapa === "perdido" || v.etapa === "venda_cancelada";
  if (!fechadaOuPerdida) {
    if (v.consolidada_em) s.push({ texto: "Fechada", tom: "verde" });
    else if (emPreVenda(v)) s.push({ texto: "Venda registrada · falta fechar", tom: "amarelo" });
  }
  if (v.pessoas > 1) s.push({ texto: `Família · ${v.pessoas} pessoas`, tom: "azul" });
  if (v.contratos_total > 0) {
    s.push({ texto: `Contratos ${v.contratos_assinados}/${v.contratos_total} assinados`, tom: v.contratos_assinados === v.contratos_total ? "verde" : "amarelo" });
  }
  if (v.proxima_acao && !v.consolidada_em && !fechadaOuPerdida) {
    s.push({ texto: `Próxima ação: ${v.proxima_acao}${v.proxima_acao_em ? ` · ${quando(v.proxima_acao_em, agora)}` : ""}`, tom: "neutro" });
  }
  return s;
}

/** "hoje", "amanhã", "ontem" ou "dd/mm" (fuso de São Paulo). */
export function quando(iso: string, agora = new Date()): string {
  const dia = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
  const alvo = dia(new Date(iso));
  const hoje = dia(agora);
  const amanha = dia(new Date(agora.getTime() + 86_400_000));
  const ontem = dia(new Date(agora.getTime() - 86_400_000));
  if (alvo === hoje) return "hoje";
  if (alvo === amanha) return "amanhã";
  if (alvo === ontem) return "ontem";
  return `${alvo.slice(8, 10)}/${alvo.slice(5, 7)}`;
}

/** Texto do botão da ficha: "Lançar Venda" só enquanto a venda não fechou. */
export function botaoDaVenda(v: Pick<VendaDoCartaoKb, "consolidada_em" | "etapa">): { texto: string; detalhes: boolean; dica?: string } {
  if (v.consolidada_em) return { texto: "Ver detalhes da venda", detalhes: true, dica: "O que foi vendido, pagamentos (Pix e links pagos ou não) e contrato" };
  if (v.etapa === "perdido" || v.etapa === "venda_cancelada") return { texto: "Ver a venda", detalhes: true };
  return { texto: "Lançar Venda", detalhes: false };
}
