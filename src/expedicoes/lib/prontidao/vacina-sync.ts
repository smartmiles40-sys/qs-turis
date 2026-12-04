/**
 * Vacina é UNIVERSAL da pessoa: o Certificado de Febre Amarela (arquivo + validade +
 * aprovação) vale para TODAS as expedições dela. O requisito "Vacina", porém, é uma
 * instância POR expedição (`passageiro_requisitos`), porque um destino pode DISPENSAR
 * a vacina.
 *
 * Este módulo concilia os dois espalhando o estado da vacina da pessoa (por CPF) para o
 * slot "Vacina" de TODAS as linhas dela:
 *  - "Dispensado" é decisão POR DESTINO (não exige ali) → NUNCA é tocado nem propagado.
 *  - Modo HERANÇA (`sobrescrever:false`): só preenche slot ainda sem arquivo (ex.: nova
 *    expedição recém-semeada herda o certificado/validade/aprovação da pessoa).
 *  - Modo ESPELHO (`sobrescrever:true`): mexeu numa, vale em todas (anexar/aprovar/definir
 *    validade numa expedição reflete nas demais).
 *
 * O banco tem a MESMA regra (migração 0456): `_exp_espalhar_vacina` (herança, usada pelos
 * gatilhos) e `exp_propagar_vacina` (espelho, chamada pela tela de prontidão).
 */
import { formatarCpf } from "@/expedicoes/lib/cpf";

// Aceita o client de service-role (admin) ou o de sessão (ssr) — ambos com schema
// não-tipado aqui; a query é simples e validada em runtime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Cliente = any;

export { camposVacinaAEspelhar, estadoCanonicoVacina, planoPropagacaoVacina } from "./vacina-regra";
export type { PatchVacina, ReqVacina } from "./vacina-regra";
import { estadoCanonicoVacina, planoPropagacaoVacina, type PatchVacina, type ReqVacina } from "./vacina-regra";

async function idsDaPessoa(sb: Cliente, cpf: string | null | undefined): Promise<string[]> {
  const digitos = (cpf ?? "").replace(/\D/g, "");
  if (digitos.length !== 11) return [];
  // A coluna `cpf` é gravada ora como dígitos, ora formatada (000.000.000-00).
  const variantes = [...new Set([digitos, formatarCpf(digitos)])];
  const { data: pxs } = await sb.from("passageiros").select("id").in("cpf", variantes);
  return ((pxs ?? []) as { id: string }[]).map((p) => p.id);
}

async function vacinaDaPessoa(sb: Cliente, ids: string[]): Promise<ReqVacina[]> {
  if (!ids.length) return [];
  const { data } = await sb
    .from("passageiro_requisitos")
    .select("id, arquivo_id, status, validade")
    .in("passageiro_id", ids)
    .eq("tipo", "Vacina");
  return (data ?? []) as ReqVacina[];
}

/**
 * Propaga o estado da vacina (arquivo/status/validade) para as linhas da pessoa.
 * `patch` traz só os campos a espelhar. "Dispensado" nunca é propagado nem sobrescrito.
 */
export async function propagarVacinaPessoa(
  sb: Cliente,
  cpf: string | null | undefined,
  patch: PatchVacina,
  opts: { sobrescrever: boolean; exceto?: string | null },
): Promise<{ atualizados: number }> {
  const reqs = await vacinaDaPessoa(sb, await idsDaPessoa(sb, cpf));
  let atualizados = 0;
  for (const { id, upd } of planoPropagacaoVacina(reqs, patch, opts)) {
    const { error } = await sb.from("passageiro_requisitos").update(upd).eq("id", id);
    if (!error) atualizados++;
  }
  return { atualizados };
}

/**
 * HERANÇA: preenche os slots "Vacina" VAZIOS da pessoa com o estado canônico dela
 * (certificado + validade + aprovação). Usado após semear requisitos de uma nova
 * expedição / incluir passageiro. Nunca sobrescreve decisão já tomada.
 */
export async function espalharCertificadoVacina(
  sb: Cliente,
  cpf: string | null | undefined,
  certIdPreferido?: string | null,
): Promise<{ atualizados: number; certId: string | null }> {
  const ids = await idsDaPessoa(sb, cpf);
  const reqs = await vacinaDaPessoa(sb, ids);
  if (!reqs.length) return { atualizados: 0, certId: null };

  // Certificado canônico: o preferido (recém-anexado), senão o de qualquer slot, senão o
  // arquivo solto "Febre Amarela" vinculado a alguma linha dela.
  let certId = certIdPreferido ?? reqs.find((r) => r.arquivo_id)?.arquivo_id ?? null;
  if (!certId) {
    const { data: arqs } = await sb
      .from("arquivos")
      .select("id")
      .in("passageiro_id", ids)
      .ilike("descricao", "%Febre Amarela%")
      .order("created_at", { ascending: false })
      .limit(1);
    certId = ((arqs ?? []) as { id: string }[])[0]?.id ?? null;
  }
  if (!certId) return { atualizados: 0, certId: null };

  const { validade, status } = estadoCanonicoVacina(reqs);
  const patch: PatchVacina = { arquivo_id: certId, status };
  if (validade) patch.validade = validade;
  let atualizados = 0;
  for (const { id, upd } of planoPropagacaoVacina(reqs, patch, { sobrescrever: false })) {
    const { error } = await sb.from("passageiro_requisitos").update(upd).eq("id", id);
    if (!error) atualizados++;
  }
  return { atualizados, certId };
}
