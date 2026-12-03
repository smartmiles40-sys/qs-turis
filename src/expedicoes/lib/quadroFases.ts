// src/expedicoes/lib/quadroFases.ts
// -----------------------------------------------------------------------------
// QUADRO POR FASE (Bruno, 03/12): a primeira tela do Operacional mostra as
// expedições em COLUNAS, da esquerda pra direita na ordem da vida da viagem:
//
//   Vendendo | Preparação | Embarque ≤30d | Em viagem | Pós-viagem
//
// A fase é a MESMA de lib/fase.ts (calculada pelas datas, LIMITES_FASE) — aqui só
// se distribui e se ordena. Dentro de cada coluna: embarque mais próximo em cima
// (sem data por último). Pós-viagem: quem voltou mais recente em cima e, por
// padrão, só quem voltou nos últimos JANELA_POS_VIAGEM_DIAS ("ver todas" abre o
// resto). Canceladas ficam fora das colunas (lista à parte).
//
// Serve as Expedições (Central) e os Pacotes. Lógica PURA (sem React, sem banco,
// sem alias "@/") pra rodar no node:test — tests/expedicoes/quadroFases.test.ts.
// -----------------------------------------------------------------------------
import { LIMITES_FASE, infoFase, type Fase, type InfoFase } from "./fase.ts";

/** Ordem das colunas (esquerda → direita). Diferente de ORDEM_FASES (que põe "em viagem" primeiro nas listas). */
export const COLUNAS_QUADRO: readonly Fase[] = ["vendendo", "preparacao", "embarque", "em_viagem", "concluida"];

/** Pós-viagem mostra, por padrão, só quem voltou nestes últimos dias. */
export const JANELA_POS_VIAGEM_DIAS = 60;

export interface TituloColuna { titulo: string; dica: string }

export const TITULO_COLUNA: Record<Fase, TituloColuna> = {
  vendendo: { titulo: "Vendendo", dica: `mais de ${LIMITES_FASE.preparacao} dias` },
  preparacao: { titulo: "Preparação", dica: `${LIMITES_FASE.embarque + 1} a ${LIMITES_FASE.preparacao} dias` },
  embarque: { titulo: `Embarque ≤${LIMITES_FASE.embarque}d`, dica: "documentos e prontidão" },
  em_viagem: { titulo: "Em viagem", dica: "fora agora" },
  concluida: { titulo: "Pós-viagem", dica: `voltaram nos últimos ${JANELA_POS_VIAGEM_DIAS} dias` },
};

/** O que o quadro precisa saber de cada item (expedição ou pacote). */
export interface DadosQuadro {
  inicio: string | null | undefined;
  fim: string | null | undefined;
  cancelada: boolean;
  /** Desempate estável (nome/código). */
  nome?: string;
}

export interface ColunaQuadro<T> {
  fase: Fase;
  /** Itens visíveis, já ordenados. */
  itens: T[];
  /** Total da coluna (inclui os escondidos pela janela do pós-viagem). */
  total: number;
  /** Quantos ficaram escondidos (só o pós-viagem esconde). */
  escondidos: number;
}

export interface Quadro<T> {
  colunas: ColunaQuadro<T>[];
  canceladas: T[];
}

/**
 * Distribui os itens nas 5 colunas e ordena cada uma.
 * `verTodasPos` = true mostra o pós-viagem inteiro (botão "ver todas").
 */
export function distribuirPorFase<T>(
  itens: readonly T[],
  ler: (t: T) => DadosQuadro,
  hoje: string,
  opcoes: { verTodasPos?: boolean; janelaPos?: number } = {},
): Quadro<T> {
  const janela = opcoes.janelaPos ?? JANELA_POS_VIAGEM_DIAS;
  type Lido = { t: T; d: DadosQuadro; inf: InfoFase };
  const porFase = new Map<Fase, Lido[]>(COLUNAS_QUADRO.map((f) => [f, []]));
  const canceladas: Lido[] = [];
  for (const t of itens) {
    const d = ler(t);
    const inf = infoFase(d.inicio || null, d.fim || null, hoje);
    if (d.cancelada) canceladas.push({ t, d, inf });
    else porFase.get(inf.fase)!.push({ t, d, inf });
  }
  const nome = (a: Lido, b: Lido) => (a.d.nome ?? "").localeCompare(b.d.nome ?? "", "pt-BR", { numeric: true });
  /** Embarque mais próximo primeiro; sem data por último. */
  const porEmbarque = (a: Lido, b: Lido) => (a.d.inicio || "9999").localeCompare(b.d.inicio || "9999") || nome(a, b);
  /** Voltou mais recente primeiro. */
  const porVolta = (a: Lido, b: Lido) => (b.d.fim || b.d.inicio || "").localeCompare(a.d.fim || a.d.inicio || "") || nome(a, b);

  const colunas = COLUNAS_QUADRO.map((fase): ColunaQuadro<T> => {
    const ls = porFase.get(fase)!;
    if (fase !== "concluida") return { fase, itens: ls.sort(porEmbarque).map((l) => l.t), total: ls.length, escondidos: 0 };
    ls.sort(porVolta);
    const visiveis = opcoes.verTodasPos ? ls : ls.filter((l) => l.inf.diasParaFim >= -janela);
    return { fase, itens: visiveis.map((l) => l.t), total: ls.length, escondidos: ls.length - visiveis.length };
  });
  return { colunas, canceladas: canceladas.sort(porEmbarque).map((l) => l.t) };
}

/**
 * Contagem curta do cartão: "embarca em 12 dias", "dia 3 de 10", "voltou há 5 dias".
 * Usa só o InfoFase (lib/fase.ts).
 */
export function contagemDaFase(inf: InfoFase, temData: boolean): string {
  if (!temData) return "sem data";
  if (inf.fase === "em_viagem") return `dia ${inf.diaDaViagem} de ${inf.totalDias}`;
  if (inf.fase === "concluida") {
    const d = -inf.diasParaFim;
    return d === 1 ? "voltou ontem" : `voltou há ${d} dias`;
  }
  const d = inf.diasParaInicio;
  if (d === 0) return "embarca hoje";
  if (d === 1) return "embarca amanhã";
  return `embarca em ${d} dias`;
}

export type TomAlerta = "erro" | "aviso";
export interface AlertaCartao { tom: TomAlerta; texto: string }

/**
 * O que falta / o que está errado, numa linha (só para quem ainda não voltou).
 *  - vagas acima do limite: confirmados > vagas (overbooking);
 *  - tarefas do checklist com prazo vencido;
 *  - laudos médicos ainda a fazer.
 */
export function alertasDoCartao(x: {
  fase: Fase; cancelada: boolean;
  confirmados: number; vagas: number | null | undefined;
  checklistAtrasadas?: number; saudePendente?: number;
}): AlertaCartao[] {
  if (x.cancelada || x.fase === "concluida") return [];
  const out: AlertaCartao[] = [];
  const vagas = x.vagas ?? 0;
  if (vagas > 0 && x.confirmados > vagas) out.push({ tom: "erro", texto: `${x.confirmados - vagas} acima das vagas` });
  const atr = x.checklistAtrasadas ?? 0;
  if (atr > 0) out.push({ tom: "erro", texto: `${atr} tarefa${atr > 1 ? "s" : ""} atrasada${atr > 1 ? "s" : ""}` });
  const sau = x.saudePendente ?? 0;
  if (sau > 0) out.push({ tom: "erro", texto: `${sau} laudo${sau > 1 ? "s" : ""} pendente${sau > 1 ? "s" : ""}` });
  return out;
}
