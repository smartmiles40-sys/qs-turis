// src/fin-stfv/fiscalMotor.ts
// -----------------------------------------------------------------------------
// MOTOR FISCAL (reforma 2027) — funções puras, sem banco e sem número de negócio.
// Tudo que é regra vem da tabela stfv_fis_regras (com vigência). Enquanto a base
// da antecipação estiver "pendente", o motor só SIMULA os dois cenários lado a lado:
//   • parcela inteira: antecipação = valor recebido × alíquota efetiva
//   • base líquida:    antecipação = valor recebido × margem prevista × alíquota efetiva
// Acerto no fornecimento (art. 10 §4º): definitivo = (preço total − repasses
// documentados) × alíquota efetiva; diferença = definitivo − antecipado.
// Nada daqui é número oficial até o dono liberar a regra.
// -----------------------------------------------------------------------------

export type SituacaoRegra = "definido" | "provisorio" | "pendente";
export interface Regra {
  chave: string;
  valor_num: number | null;
  valor_txt: string | null;
  vigencia_inicio: string; // AAAA-MM-DD
  vigencia_fim: string | null;
  situacao: SituacaoRegra;
  fonte: string | null;
}

/** Regra vigente para a chave na data (a de início mais recente que cobre a data). */
export function regraVigente(regras: Regra[], chave: string, data: string): Regra | null {
  let melhor: Regra | null = null;
  for (const r of regras) {
    if (r.chave !== chave) continue;
    if (r.vigencia_inicio > data) continue;
    if (r.vigencia_fim && r.vigencia_fim < data) continue;
    if (!melhor || r.vigencia_inicio > melhor.vigencia_inicio) melhor = r;
  }
  return melhor;
}

export interface Aliquota { cbs: number; ibs: number; reducao: number; efetiva: number; provisoria: boolean }

/** (CBS + IBS) × (1 − redução). Provisória se qualquer parâmetro não estiver "definido". */
export function aliquotaEfetiva(regras: Regra[], data: string): Aliquota | null {
  const cbs = regraVigente(regras, "cbs_aliquota", data);
  if (!cbs || cbs.valor_num == null) return null;
  const ibs = regraVigente(regras, "ibs_aliquota_teste", data);
  const red = regraVigente(regras, "reducao_agencia", data);
  const vCbs = Number(cbs.valor_num);
  const vIbs = Number(ibs?.valor_num ?? 0);
  const vRed = Number(red?.valor_num ?? 0);
  const provisoria = [cbs, ibs, red].some((r) => r && r.situacao !== "definido");
  return { cbs: vCbs, ibs: vIbs, reducao: vRed, efetiva: arred6((vCbs + vIbs) * (1 - vRed)), provisoria };
}

export interface Cenarios {
  parcelaInteira: number;
  baseLiquida: number | null; // null quando não há margem prevista
  exposicao: number | null;   // parcelaInteira − baseLiquida
}

/** Antecipação simulada sobre um valor recebido, nos dois cenários. */
export function cenariosAntecipacao(recebido: number, aliquota: number, margemPrevista: number | null): Cenarios {
  const parcelaInteira = arred2(recebido * aliquota);
  if (margemPrevista == null || !Number.isFinite(margemPrevista)) return { parcelaInteira, baseLiquida: null, exposicao: null };
  const m = Math.min(Math.max(margemPrevista, 0), 1);
  const baseLiquida = arred2(recebido * m * aliquota);
  return { parcelaInteira, baseLiquida, exposicao: arred2(parcelaInteira - baseLiquida) };
}

export interface Acerto { base: number; definitivo: number; antecipado: number; diferenca: number; sentido: "pagar" | "recuperar" | "zerado" }

/** Acerto no fornecimento: base real (preço − repasses documentados) contra o já antecipado. */
export function acertoFornecimento(p: { precoTotal: number; repassesDocumentados: number; aliquota: number; antecipado: number }): Acerto {
  const base = Math.max(arred2(p.precoTotal - p.repassesDocumentados), 0);
  const definitivo = arred2(base * p.aliquota);
  const diferenca = arred2(definitivo - p.antecipado);
  return { base, definitivo, antecipado: arred2(p.antecipado), diferenca, sentido: Math.abs(diferenca) < 0.005 ? "zerado" : diferenca > 0 ? "pagar" : "recuperar" };
}

export interface LinhaCarteira {
  centro_custo_id: string; nome: string; ativo: boolean;
  contratado: number; recebido: number; a_receber: number; recebido_regime_novo: number;
  repassado: number; repassado_dedutivel_com_lastro: number; repassado_dedutivel_sem_lastro: number; repassado_a_classificar: number;
  margem_prevista: number | null; versao_orcamento: number | null; data_fornecimento: string | null; regime: string;
}

/** Totais da carteira (para a linha de rodapé). */
export function totaisCarteira(linhas: LinhaCarteira[]) {
  const t = { contratado: 0, recebido: 0, a_receber: 0, recebido_regime_novo: 0, repassado: 0, com_lastro: 0, sem_lastro: 0, a_classificar: 0, sem_orcamento: 0 };
  for (const l of linhas) {
    t.contratado += Number(l.contratado); t.recebido += Number(l.recebido); t.a_receber += Number(l.a_receber);
    t.recebido_regime_novo += Number(l.recebido_regime_novo); t.repassado += Number(l.repassado);
    t.com_lastro += Number(l.repassado_dedutivel_com_lastro); t.sem_lastro += Number(l.repassado_dedutivel_sem_lastro);
    t.a_classificar += Number(l.repassado_a_classificar);
    if (l.margem_prevista == null) t.sem_orcamento += 1;
  }
  for (const k of Object.keys(t) as (keyof typeof t)[]) if (k !== "sem_orcamento") t[k] = arred2(t[k]);
  return t;
}

function arred2(n: number) { return Math.round((n + Number.EPSILON) * 100) / 100; }
function arred6(n: number) { return Math.round(n * 1e6) / 1e6; }
