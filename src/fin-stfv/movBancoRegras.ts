// src/fin-stfv/movBancoRegras.ts
// -----------------------------------------------------------------------------
// 18/12 (Milena): "Movimentações por banco", igual ao Conta Azul (Contas
// financeiras › conta › Movimentações). Dia a dia: o que está lançado no sistema
// ao lado do que mexeu no banco (extrato importado), para achar o dia em que o
// extrato não subiu ou o valor que não foi conciliado.
// Regras puras (sem banco de dados), para teste.
// -----------------------------------------------------------------------------

export interface MovSis {
  id: string; origem: "baixa" | "transf_saida" | "transf_entrada"; data: string; valor: number;
  descricao: string | null; categoria_id: string | null; pessoa_id: string | null; lancamento_id: string | null;
  tipo?: string | null;
}
export interface LinhaExt {
  id: string; data: string; valor: number; descricao: string | null;
  status: "pendente" | "conciliado" | "arquivado"; baixa_id: string | null; transferencia_id: string | null; auto?: string | null;
}

export type Situacao =
  | "conciliado"      // extrato ligado a lançamento(s) do sistema
  | "pendente"        // linha do extrato ainda sem conciliação
  | "arquivado"       // linha do extrato ignorada (arquivada)
  | "so_sistema"      // lançado no sistema, mas o banco (com extrato importado no dia) não mostra
  | "sem_extrato";    // lançado no sistema num dia sem extrato importado

export interface Par {
  chave: string;
  situacao: Situacao;
  automatico: boolean;
  sis: MovSis[];
  ext: LinhaExt | null;
  /** Diferença banco − sistema dentro do par (≠ 0 só em conciliado com juros/ajuste fora do sistema). */
  dif: number;
}
export interface Dia {
  data: string;
  pares: Par[];
  totalSis: number;
  totalBanco: number;
  temExtrato: boolean;
  pendencias: number;
  /** Motivos do dia ficar "com pendência" (texto curto para o selo). */
  motivos: string[];
  saldoSis: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Monta os dias do período [de, ate].
 * `movs` e `exts` podem vir de uma janela maior (para achar o par de um lançamento
 * conciliado com extrato de outro dia); só entram os dias do período.
 * `extratoDe`: id do movimento → id da linha do extrato (multi-baixa, stfv_baixas.extrato_id).
 * `saldoAntes`: saldo do sistema ao fim do dia anterior a `de`.
 */
export function montarDias(p: {
  de: string; ate: string; movs: MovSis[]; exts: LinhaExt[]; extratoDe: Record<string, string>; saldoAntes: number;
}): Dia[] {
  const movPorId = new Map(p.movs.map((m) => [m.id, m]));
  const usados = new Set<string>();
  const pares: { data: string; par: Par }[] = [];

  for (const e of p.exts) {
    const sis: MovSis[] = [];
    for (const id of [e.baixa_id, e.transferencia_id]) {
      const m = id ? movPorId.get(id) : undefined;
      if (m && !usados.has(m.id)) { sis.push(m); usados.add(m.id); }
    }
    for (const m of p.movs) if (!usados.has(m.id) && p.extratoDe[m.id] === e.id) { sis.push(m); usados.add(m.id); }
    const situacao: Situacao = e.status === "arquivado" ? "arquivado" : e.status === "pendente" ? "pendente" : "conciliado";
    const somaSis = r2(sis.reduce((s, m) => s + m.valor, 0));
    pares.push({ data: e.data, par: {
      chave: `e:${e.id}`, situacao, automatico: situacao === "conciliado" && !!e.auto && !e.auto.startsWith("conferir:"),
      sis, ext: e, dif: situacao === "conciliado" && sis.length ? r2(e.valor - somaSis) : 0,
    } });
  }

  const diasComExtrato = new Set(p.exts.map((e) => e.data));
  for (const m of p.movs) {
    if (usados.has(m.id)) continue;
    pares.push({ data: m.data, par: {
      chave: `m:${m.id}`, situacao: diasComExtrato.has(m.data) ? "so_sistema" : "sem_extrato", automatico: false, sis: [m], ext: null, dif: 0,
    } });
  }

  const porDia = new Map<string, Par[]>();
  for (const { data, par } of pares) {
    if (data < p.de || data > p.ate) continue;
    (porDia.get(data) ?? porDia.set(data, []).get(data)!).push(par);
  }

  // Saldo do sistema por dia: soma todos os lançamentos do período pela data deles.
  const somaSisDia = new Map<string, number>();
  for (const m of p.movs) if (m.data >= p.de && m.data <= p.ate) somaSisDia.set(m.data, (somaSisDia.get(m.data) ?? 0) + m.valor);

  let saldo = p.saldoAntes;
  return [...new Set([...porDia.keys(), ...somaSisDia.keys()])].sort().map((data) => {
    const ps = (porDia.get(data) ?? []).sort(ordemPar);
    const totalSis = r2(somaSisDia.get(data) ?? 0);
    saldo = r2(saldo + totalSis);
    const totalBanco = r2(ps.reduce((s, x) => s + (x.ext && x.ext.status !== "arquivado" ? x.ext.valor : 0), 0));
    const temExtrato = diasComExtrato.has(data);
    const n = (s: Situacao) => ps.filter((x) => x.situacao === s).length;
    const motivos: string[] = [];
    if (!temExtrato) motivos.push("Extrato não importado");
    if (n("pendente")) motivos.push(`${n("pendente")} do banco sem conciliar`);
    if (n("so_sistema")) motivos.push(`${n("so_sistema")} só no sistema`);
    return { data, pares: ps, totalSis, totalBanco, temExtrato, pendencias: n("pendente") + n("so_sistema") + n("sem_extrato"), motivos, saldoSis: saldo };
  });
}

const PESO: Record<Situacao, number> = { pendente: 0, so_sistema: 1, sem_extrato: 2, conciliado: 3, arquivado: 4 };
function ordemPar(a: Par, b: Par) {
  return PESO[a.situacao] - PESO[b.situacao] || valorPar(b) - valorPar(a);
}
const valorPar = (x: Par) => x.ext?.valor ?? x.sis.reduce((s, m) => s + m.valor, 0);

export const diaTemPendencia = (d: Dia) => d.motivos.length > 0;

export const ROTULO_SITUACAO: Record<Situacao, string> = {
  conciliado: "Conciliado", pendente: "Pendente", arquivado: "Ignorado", so_sistema: "Só no sistema", sem_extrato: "Sem extrato",
};
