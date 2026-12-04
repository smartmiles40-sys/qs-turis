// src/clientes/jornadaRegras.ts
// -----------------------------------------------------------------------------
// "O PROCESSO É UM SÓ" (Bruno, 03/12/2026): o que o SDR e o closer anotaram
// chega igual pro Relacionamento e pro Operacional. Aqui ficam só as contas
// puras do bloco "O que o Comercial sabe" (ContextoDoComercial.tsx): os tipos
// do que a 0460 devolve e como dizer cada coisa em português simples.
// Testes: tests/visao-cruzada/jornada.test.ts
// -----------------------------------------------------------------------------
import { dataCurta, type LeadComercial, type NotaComercial } from "./visaoCruzadaRegras.ts";

// ── Tipos (0460) ────────────────────────────────────────────────────────────

/** Informações da venda do cartão do closer (0451). */
export interface PreviaVenda { adultos?: number; criancas?: number; bebes?: number; destino?: string; ida?: string; volta?: string; obs?: string }
export interface PreferenciasCloser { gostos?: string; alergias?: string; restricoes?: string; ocasiao?: string; outras?: string }
export interface VendaDoLead {
  id: string; estado: string | null; total: number | null; consolidada_em: string | null;
  observacoes: string | null; condicao_obs: string | null;
  itens: { tipo: string; nome: string; valor: number | null; inicio: string | null; fim: string | null }[];
  pessoas: { nome: string; comprador: boolean; vinculo: string | null }[];
}
export interface NegocioJornada {
  id: string; etapa: string; closer: string | null; motivo_perda: string | null; atualizado_em: string;
  valor_previsto?: number | null; tipo_venda?: string | null; previa?: PreviaVenda | null;
  status_contrato?: string | null; contrato_assinado_em?: string | null;
  status_pagamento?: string | null; pago_em?: string | null;
  pre_venda_em?: string | null; consolidada_em?: string | null;
  proxima_acao?: string | null; proxima_acao_em?: string | null;
  preferencias?: PreferenciasCloser | null; propostas?: number; notas?: NotaComercial[];
  venda?: VendaDoLead | null;
}
export interface ConversaResumo { wa: number; wa_primeira: string | null; wa_ultima: string | null; ig: number }
export interface LeadJornada extends Omit<LeadComercial, "negocio"> {
  /** "esta_viagem" (lead da venda desta viagem) · "acompanhante" (a pessoa foi junto na compra de outro) · null */
  via?: string | null;
  comprador?: string | null;
  temperatura?: string | null;
  instagram?: string | null;
  interesse?: string | null;
  cidade?: string | null;
  spin?: Record<string, string> | null;
  conversa?: ConversaResumo | null;
  negocio: NegocioJornada | null;
}
export interface JornadaComercial { leads: LeadJornada[] }
export interface MensagemComercial { canal: "whatsapp" | "instagram" | string; cliente: boolean; texto: string; em: string; quem: string | null }

// ── SDR: ficha SPIN/BANT ────────────────────────────────────────────────────

/** Mesmos campos e rótulos da FichaSpin.tsx (a ficha do SDR), na mesma ordem. */
export const CAMPOS_SPIN: { k: string; rot: string }[] = [
  { k: "destino_interesse", rot: "Destino de interesse" },
  { k: "situacao", rot: "Situação" },
  { k: "problema", rot: "Problema" },
  { k: "implicacao", rot: "Implicação" },
  { k: "necessidade_solucao", rot: "Necessidade de solução" },
  { k: "orcamento", rot: "Orçamento" },
  { k: "decisor", rot: "Quem decide" },
  { k: "necessidade", rot: "O que espera da viagem" },
  { k: "momento", rot: "Momento" },
  { k: "pessoas", rot: "Pessoas" },
  { k: "email", rot: "E-mail" },
  { k: "temperatura", rot: "Temperatura" },
  { k: "observacoes", rot: "Observações" },
];

/** Só os campos preenchidos, na ordem da ficha. Campo desconhecido entra no fim (nada some). */
export function linhasSpin(spin: Record<string, unknown> | null | undefined): { rotulo: string; valor: string }[] {
  if (!spin || typeof spin !== "object") return [];
  const txt = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
  const conhecidos = new Set(CAMPOS_SPIN.map((c) => c.k));
  const fora = Object.keys(spin).filter((k) => !conhecidos.has(k) && txt(spin[k]));
  return [
    ...CAMPOS_SPIN.filter((c) => txt(spin[c.k])).map((c) => ({ rotulo: c.rot, valor: txt(spin[c.k]) })),
    ...fora.map((k) => ({ rotulo: k.replace(/_/g, " "), valor: txt(spin[k]) })),
  ];
}

/** Temperatura do lead: a do SDR (qs_leads) manda; senão a da ficha SPIN. */
export function temperaturaDoLead(l: Pick<LeadJornada, "temperatura" | "spin">): string | null {
  const t = (l.temperatura ?? "").trim() || (l.spin?.temperatura ?? "").trim();
  return t ? t.toLowerCase() : null;
}

// ── Closer: Informações da venda ────────────────────────────────────────────

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "2 adultos, 1 criança" — vazio quando não tem ninguém contado. */
export function textoPax(p: PreviaVenda | null | undefined): string {
  if (!p) return "";
  const partes = [
    p.adultos ? plural(p.adultos, "adulto", "adultos") : "",
    p.criancas ? plural(p.criancas, "criança", "crianças") : "",
    p.bebes ? plural(p.bebes, "bebê", "bebês") : "",
  ].filter(Boolean);
  return partes.join(", ");
}

/** "10/09/2027 → 20/09/2027", "a partir de 10/09/2027", "" */
export function textoDatas(ida?: string | null, volta?: string | null): string {
  if (ida && volta) return `${dataCurta(ida)} → ${dataCurta(volta)}`;
  if (ida) return `a partir de ${dataCurta(ida)}`;
  if (volta) return `volta ${dataCurta(volta)}`;
  return "";
}

export const ROTULO_CONTRATO: Record<string, string> = {
  enviado: "enviado", visualizado: "o cliente abriu", assinado: "assinado", recusado: "recusado", cancelado: "cancelado",
};
export const ROTULO_PAGAMENTO: Record<string, string> = {
  enviado: "link enviado", parcial: "pago em parte", pago: "pago", cancelado: "cancelado",
};
export const ROTULO_ESTADO_VENDA: Record<string, string> = {
  negociacao: "em negociação", reservada: "vaga reservada", consolidada: "venda fechada", cancelada: "cancelada",
};
export const ROTULO_PREFERENCIA: Record<keyof PreferenciasCloser, string> = {
  gostos: "Gostos", alergias: "Alergias", restricoes: "Restrições", ocasiao: "Ocasião", outras: "Outras",
};

/** Preferências que o closer anotou (só as preenchidas). */
export function linhasPreferencias(p: PreferenciasCloser | null | undefined): { rotulo: string; valor: string }[] {
  if (!p) return [];
  return (Object.keys(ROTULO_PREFERENCIA) as (keyof PreferenciasCloser)[])
    .filter((k) => typeof p[k] === "string" && p[k]!.trim())
    .map((k) => ({ rotulo: ROTULO_PREFERENCIA[k], valor: p[k]!.trim() }));
}

/** As linhas "rótulo: valor" do que o closer acrescentou (só o que existe). */
export function linhasDoCloser(n: NegocioJornada | null | undefined, nomeTipo?: (id: string) => string | null): { rotulo: string; valor: string }[] {
  if (!n) return [];
  const out: { rotulo: string; valor: string }[] = [];
  const pv = n.previa ?? null;
  const destino = (pv?.destino ?? "").trim();
  if (destino) out.push({ rotulo: "Destino", valor: destino });
  const pax = textoPax(pv);
  if (pax) out.push({ rotulo: "Quem vai", valor: pax });
  const datas = textoDatas(pv?.ida, pv?.volta);
  if (datas) out.push({ rotulo: "Datas", valor: datas });
  const tipo = n.tipo_venda ? (nomeTipo?.(n.tipo_venda) ?? null) : null;
  if (n.valor_previsto != null && Number(n.valor_previsto) > 0) {
    out.push({ rotulo: "Valor previsto", valor: `${Number(n.valor_previsto).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}${tipo ? ` · ${tipo}` : ""}` });
  } else if (tipo) out.push({ rotulo: "Tipo de venda", valor: tipo });
  if (n.status_contrato) {
    out.push({ rotulo: "Contrato", valor: `${ROTULO_CONTRATO[n.status_contrato] ?? n.status_contrato}${n.status_contrato === "assinado" && n.contrato_assinado_em ? ` em ${dataCurta(n.contrato_assinado_em)}` : ""}` });
  }
  if (n.status_pagamento) {
    out.push({ rotulo: "Pagamento", valor: `${ROTULO_PAGAMENTO[n.status_pagamento] ?? n.status_pagamento}${n.status_pagamento === "pago" && n.pago_em ? ` em ${dataCurta(n.pago_em)}` : ""}` });
  }
  if (n.propostas) out.push({ rotulo: "Propostas", valor: plural(n.propostas, "proposta anexada", "propostas anexadas") });
  const obs = (pv?.obs ?? "").trim();
  if (obs) out.push({ rotulo: "Obs. do closer", valor: obs });
  return out;
}

/** "WhatsApp: 12 mensagens (23/11 a 30/11) · Direct: 3" — "" sem conversa. */
export function textoConversa(c: ConversaResumo | null | undefined): string {
  if (!c) return "";
  const partes: string[] = [];
  if (c.wa > 0) {
    const de = c.wa_primeira ? dataCurta(c.wa_primeira) : "";
    const ate = c.wa_ultima ? dataCurta(c.wa_ultima) : "";
    const periodo = de && ate ? (de === ate ? ` em ${de}` : ` de ${de} a ${ate}`) : "";
    partes.push(`WhatsApp: ${plural(c.wa, "mensagem", "mensagens")}${periodo}`);
  }
  if (c.ig > 0) partes.push(`Direct: ${plural(c.ig, "mensagem", "mensagens")}`);
  return partes.join(" · ");
}

/** Tem algo do SDR além do formulário/notas? (decide se o bloco "O que o SDR descobriu" aparece) */
export function temAlgoDoSdr(l: LeadJornada): boolean {
  return !!(temperaturaDoLead(l) || l.instagram || l.cidade || l.interesse || linhasSpin(l.spin).length);
}
