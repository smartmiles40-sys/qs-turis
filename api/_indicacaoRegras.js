// api/_indicacaoRegras.js — regras puras da indicação (teste: tests/leads/indicacao.test.ts)
export const FONTE_INDICACAO = 'Indicação';
const ABERTOS = new Set(['nao_iniciado', 'em_prospeccao']);

/** Quem pode registrar indicação: comercial (qualquer papel ativo menos espectador) ou Relacionamento/Operacional. */
export function podeRegistrar(u) {
  if (!u || u.is_active === false) return false;
  const s = Array.isArray(u.setores) ? u.setores : [];
  return ['admin', 'gestor', 'sdr', 'closer'].includes(u.role) || s.some((x) => ['comercial', 'relacionamento', 'operacional'].includes(x));
}
/** A ficha do cliente (sem lead) é do Relacionamento/Operacional e da gestão. */
export function podeNaFicha(u) {
  if (!podeRegistrar(u)) return false;
  const s = Array.isArray(u.setores) ? u.setores : [];
  return ['admin', 'gestor'].includes(u.role) || s.some((x) => ['relacionamento', 'operacional'].includes(x));
}
/**
 * O telefone indicado já está no QS? (leads do mais novo pro mais antigo)
 *   aberto → aproveita o mesmo lead (nunca dois SDRs na mesma pessoa);
 *   ganho  → já está com o especialista: só registra quem indicou;
 *   só perdido (ou nada) → nasce um lead novo.
 */
export function oQueFazer(leads) {
  const aberto = leads.find((l) => ABERTOS.has(l.status));
  if (aberto) return { acao: 'aproveitar', lead: aberto };
  const ganho = leads.find((l) => l.status === 'ganho');
  if (ganho) return { acao: 'registrar', lead: ganho };
  return { acao: 'criar', lead: null };
}
/** Já tem quem indicou? Pelo cadastro não troca o dono da indicação. */
export const jaTemIndicacao = (l) => Boolean(l?.indicado_por_nome || l?.indicado_por_lead_id || l?.indicado_por_cliente_id);
