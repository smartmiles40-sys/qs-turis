// src/venda/familiaRegras.ts
// -----------------------------------------------------------------------------
// A FAMÍLIA DA VENDA (0351, Bruno 09/11/2026) — regras PURAS (sem banco, sem
// React), testadas em tests/venda/familiaRegras.test.ts.
//   "Quando sobe uma venda e a pessoa tem família, não tem lugar fácil de ver
//    que é uma família" → o cartão vira uma PASTA com todos que vão.
// O que mora aqui: rótulos (vínculo, Bitrix, contrato), o que falta de cada
// pessoa, o valor do titular (= o card PAI no Bitrix: total − filhos) e o
// resumo "Família · N pessoas". Os dados vêm de venda_familia (0351).
// Menor de idade e vínculos: os mesmos códigos de vendaRegras.ts (não duplica).
// -----------------------------------------------------------------------------
import { VINCULOS_VIAJANTE, rotuloVinculoDe } from "./vendaRegras.ts";

export interface PessoaFamilia {
  id: string;
  cliente_id: string;
  comprador: boolean;
  vinculo: string | null;
  /** 0445: de quem é o vínculo (id de outra pessoa desta venda); nulo/ausente = do titular. */
  vinculo_de?: string | null;
  vinculo_de_nome?: string | null;
  chave?: string | null;
  nome: string | null;
  cpf: string | null;
  nascimento: string | null;
  telefone: string | null;
  email: string | null;
  /** 0362: da ficha única (rel_clientes). Ausente = banco ainda sem a 0362. */
  passaporte?: string | null;
  passaporte_validade?: string | null;
  idade: number | null;
  menor: boolean | null;
  responsavel_cliente_id?: string | null;
  responsavel_nome: string | null;
  valor: number | null;
  aereo_incluso: boolean | null;
  itens?: number[];
  passageiro_id?: string | null;
  bitrix_deal_id: string | null;
  bitrix_status: string;
  bitrix_erro?: string | null;
  bitrix_em?: string | null;
  contrato_status: string | null;
  contrato_id?: string | null;
  removida_em: string | null;
}

export interface FamiliaDaVenda {
  negocio_id: string;
  venda_id: string;
  valor_total: number | null;
  data_ref: string | null;
  /** 0362: a venda tem expedição fora do Brasil → passaporte obrigatório pra consolidar. */
  internacional?: boolean;
  pessoas: PessoaFamilia[];
}

/** Os tons do <Etiqueta> (src/rel/ui.tsx). */
export type Tom = "aviso" | "erro" | "neutro" | "rel";

/**
 * "Filho(a)", "Cônjuge"… ("Titular" pro comprador).
 * 02/12 (0445): vínculo com OUTRA pessoa da venda → "Cônjuge de Ana" (nome pelo
 * vinculo_de_nome do banco ou, sem ele, procurando o vinculo_de em `todas`).
 */
export function rotuloVinculo(
  p: Pick<PessoaFamilia, "comprador" | "vinculo"> & Partial<Pick<PessoaFamilia, "vinculo_de" | "vinculo_de_nome">>,
  todas?: readonly Pick<PessoaFamilia, "id" | "nome">[] | null,
): string {
  if (p.comprador) return "Titular";
  if (!(p.vinculo && p.vinculo in VINCULOS_VIAJANTE)) return "Acompanhante";
  const de = p.vinculo_de ? (p.vinculo_de_nome ?? todas?.find((x) => x.id === p.vinculo_de)?.nome ?? null) : null;
  return rotuloVinculoDe(p.vinculo, de);
}

export const ativas = (ps: PessoaFamilia[] | null | undefined) => (ps ?? []).filter((p) => !p.removida_em);

/** É família quando tem mais de uma pessoa na venda (quem saiu não conta). */
export const ehFamilia = (f: Pick<FamiliaDaVenda, "pessoas"> | null | undefined) => ativas(f?.pessoas).length > 1;

/**
 * O que falta na ficha da pessoa pro Operacional e pro contrato.
 * 0362 (12/11): viagem internacional também pede passaporte + validade (e vencido conta como falta).
 * Só confere o passaporte quando o banco já manda o campo ("passaporte" in p).
 */
export function faltasDaPessoa(
  p: Pick<PessoaFamilia, "comprador" | "cpf" | "nascimento" | "vinculo" | "telefone" | "email"> & Partial<Pick<PessoaFamilia, "passaporte" | "passaporte_validade">>,
  internacional = false,
  hoje: string = new Date().toISOString().slice(0, 10),
): string[] {
  const f: string[] = [];
  if (!String(p.cpf ?? "").replace(/\D/g, "")) f.push("CPF");
  if (!p.nascimento) f.push("nascimento");
  if (!p.comprador && !p.vinculo) f.push("vínculo");
  if (p.comprador && !p.telefone && !p.email) f.push("contato");
  if (internacional && "passaporte" in p) {
    if (!String(p.passaporte ?? "").trim()) f.push("passaporte");
    else if (!p.passaporte_validade) f.push("validade do passaporte");
    else if (p.passaporte_validade.slice(0, 10) < hoje) f.push("passaporte vencido");
  }
  return f;
}

/**
 * Destino no Brasil? (mesma regra do banco: _destino_nacional, 0362). Fora disso,
 * a expedição é internacional e o passaporte vira obrigatório pra consolidar.
 */
export function destinoNacional(texto: string | null | undefined): boolean {
  const t = String(texto ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return /(brasil|amazon|pantanal|noronha|jalapao|chapada|lencois|bonito|gramado|nordeste|bahia|rio de janeiro|foz do iguacu|serra gaucha|manaus|alter do chao)/.test(t);
}

/** "Fulano: falta o passaporte" — só o que é do passaporte (o resto a tela já confere). */
export function faltasDePassaporte(f: Pick<FamiliaDaVenda, "pessoas">, internacional: boolean, hoje?: string): string[] {
  if (!internacional) return [];
  return ativas(f.pessoas).flatMap((p) =>
    faltasDaPessoa(p, true, hoje).filter((x) => x.includes("passaporte"))
      .map((x) => `${(p.nome ?? "Pessoa sem nome").trim()}: ${x === "passaporte vencido" ? "passaporte vencido" : `falta ${x === "passaporte" ? "o passaporte (viagem internacional)" : "a validade do passaporte"}`} — preencha em "Quem vai" no cartão.`));
}

/** Valor do titular = card PAI no Bitrix: total − filhos com valor (null = não separado: o total fica no titular). */
export function valorDoTitular(f: Pick<FamiliaDaVenda, "valor_total" | "pessoas">): number | null {
  const filhos = ativas(f.pessoas).filter((p) => !p.comprador).reduce((s, p) => s + (Number(p.valor) > 0 ? Number(p.valor) : 0), 0);
  if (!(filhos > 0)) return null;
  return Math.max(Math.round((Number(f.valor_total ?? 0) - filhos) * 100) / 100, 0);
}

/** Situação do card da pessoa no Bitrix (o titular é o card do lead). */
export function situacaoBitrix(p: Pick<PessoaFamilia, "comprador" | "bitrix_status" | "bitrix_deal_id" | "removida_em">): { t: string; tom: Tom } {
  if (p.comprador) return { t: "Card do cliente (pai)", tom: "neutro" };
  switch (p.bitrix_status) {
    case "ok": return { t: p.bitrix_deal_id ? `Card ${p.bitrix_deal_id} criado` : "Card criado", tom: "rel" };
    case "erro": return { t: "Bitrix: erro", tom: "erro" };
    case "removida": return { t: "Saiu — avisar no Bitrix", tom: "aviso" };
    case "removida_avisada": return { t: `Saiu — card ${p.bitrix_deal_id ?? ""} ficou (avisado)`, tom: "aviso" };
    case "pendente": return { t: p.bitrix_deal_id ? "Bitrix: atualizando" : "Bitrix: card a criar", tom: "aviso" };
    default: return { t: p.removida_em ? "Saiu da venda" : "Bitrix: —", tom: "neutro" };
  }
}

/** Contrato da pessoa (0352: um contrato por pessoa; qs_venda_pessoas.contrato_status). */
export function situacaoContrato(p: Pick<PessoaFamilia, "contrato_status" | "menor" | "responsavel_nome">): string {
  const st: Record<string, string> = {
    pendente: "a enviar", gerando: "gerando", enviado: "enviado", visualizado: "visto", assinado: "assinado", recusado: "recusado", cancelado: "cancelado", erro: "erro",
  };
  const base = p.contrato_status ? st[p.contrato_status] ?? p.contrato_status : "ainda não enviado";
  return p.menor ? `${base} · assina: ${p.responsavel_nome ?? "o titular"}` : base;
}

/**
 * "contratos 2/4 assinados" no quadro (0352) — a mesma regra do servidor
 * (api/_contratoFamilia.js resumoDosContratos) e do banco (contrato_resumo_cartao):
 * conta quem já recebeu contrato (enviado/visto/assinado/recusado). Vazio = nenhum saiu.
 */
export function resumoContratosFamilia(f: Pick<FamiliaDaVenda, "pessoas"> | null | undefined): { total: number; assinados: number; texto: string } {
  const st = ativas(f?.pessoas).map((p) => p.contrato_status);
  const assinados = st.filter((s) => s === "assinado").length;
  const total = st.filter((s) => s === "enviado" || s === "visualizado" || s === "assinado" || s === "recusado").length;
  return { total, assinados, texto: total ? `contratos ${assinados}/${total} assinado${total === 1 ? "" : "s"}` : "" };
}

/** "Família · 4 pessoas" + quantos menores e quantas fichas incompletas. */
export function resumoFamilia(f: (Pick<FamiliaDaVenda, "pessoas"> & Partial<Pick<FamiliaDaVenda, "internacional">>) | null | undefined): { n: number; menores: number; incompletas: number; texto: string } {
  const ps = ativas(f?.pessoas);
  const menores = ps.filter((p) => p.menor).length;
  const incompletas = ps.filter((p) => faltasDaPessoa(p, !!f?.internacional).length > 0).length;
  return { n: ps.length, menores, incompletas, texto: `Família · ${ps.length} pessoa${ps.length === 1 ? "" : "s"}` };
}

/** "Maria (filho(a), 12 anos)" — a linha curta da pasta no quadro. */
export function linhaCurta(p: PessoaFamilia): string {
  // 0445: "cônjuge de Ana" — só o vínculo em minúscula, o nome fica como é.
  const rot = rotuloVinculo(p);
  const vin = rot.replace(/^\S+/, (w) => w.toLowerCase());
  const extra = [vin, p.idade != null ? `${p.idade} ano${p.idade === 1 ? "" : "s"}` : ""].filter(Boolean).join(", ");
  return `${(p.nome ?? "Sem nome").trim()}${extra ? ` (${extra})` : ""}`;
}
