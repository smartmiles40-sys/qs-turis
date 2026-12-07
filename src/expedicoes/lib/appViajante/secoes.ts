// src/expedicoes/lib/appViajante/secoes.ts
// -----------------------------------------------------------------------------
// ABA "APP DO VIAJANTE" DO COCKPIT (03/12/2026) — lógica PURA (sem React, sem
// banco, sem alias "@/") pra rodar no node:test.
//
// O app do viajante mostra: roteiro dia a dia, voos, hospedagem/quarto, informações
// e avisos, documentos/vouchers, checklist do viajante (ficha + requisitos) e as
// atualizações. Aqui cada SEÇÃO do app ganha:
//   · status (✓ ok / ½ parcial / ✗ falta / — neutro), reaproveitando os itens da régua
//     "Pronta pro app" (exp_prontidao_app, 0441 — ou o espelho lib/prontidaoApp.ts);
//   · as ações "Editar" que levam ao editor QUE JÁ EXISTE daquela parte (gaveta com
//     a etapa do antigo ExpedAmigo, outra aba do cockpit ou a ficha do passageiro).
// E a situação de acesso de cada passageiro (ops_app_acessos, 0484).
// -----------------------------------------------------------------------------
import type { ItemApp, ProntidaoApp } from "../prontidaoApp";

/** Etapas do editor do antigo ExpedAmigo (detalhe/abas/AbaPortal.tsx), abertas numa gaveta. */
export type EtapaEditor = "acesso" | "roteiro" | "voos" | "hospedagem" | "passeios" | "info" | "avisos" | "lider";

export type IdSecaoApp = "roteiro" | "voos" | "hospedagem" | "info" | "documentos" | "checklist" | "acesso" | "atualizacoes";

export type StatusSecao = "ok" | "parcial" | "falta" | "neutro";

export type AcaoSecao =
  | { tipo: "gaveta"; rotulo: string; etapa: EtapaEditor }
  | { tipo: "aba"; rotulo: string; aba: "passageiros" | "documentos" | "logistica" | "arquivos"; secao: string | null }
  /** Abre a ficha/perfil do passageiro escolhido no "ver como" (ou a aba Passageiros se nenhum). */
  | { tipo: "passageiro"; rotulo: string }
  /** Rola até o compositor de atualizações, na própria aba. */
  | { tipo: "atualizacoes"; rotulo: string };

export interface SecaoApp {
  id: IdSecaoApp;
  rotulo: string;
  /** O que o viajante vê nessa parte do app. */
  descricao: string;
  status: StatusSecao;
  /** 0..100 (null quando neutro). */
  pct: number | null;
  /** Linha curta ao lado do status ("10/10 dias", "3 publicadas"). */
  resumo: string;
  /** Frases do que falta (itens não ok da régua). */
  faltas: string[];
  acoes: AcaoSecao[];
}

/** Itens da régua 0441 que pertencem a cada seção do app. */
export const ITENS_DA_SECAO: Readonly<Record<IdSecaoApp, readonly string[]>> = {
  roteiro: ["r_dias", "r_texto"],
  voos: ["f_voos", "f_dados", "p_localizador"],
  hospedagem: ["q_quartos", "q_dados", "q_alocados", "q_hosp", "q_voucher"],
  info: ["r_info", "r_avisos"],
  documentos: [],
  checklist: ["v_ficha", "p_emerg", "d_req", "d_aprov", "d_problema"],
  acesso: ["v_acesso"],
  atualizacoes: [],
};

export const SIMBOLO_STATUS: Record<StatusSecao, string> = { ok: "✓", parcial: "½", falta: "✗", neutro: "—" };
export const ROTULO_STATUS: Record<StatusSecao, string> = { ok: "completo", parcial: "em parte", falta: "falta", neutro: "opcional" };

/** Todos os itens (das etapas que contam) da régua, por id. */
export function itensPorId(p: Pick<ProntidaoApp, "etapas"> | null | undefined): Map<string, ItemApp> {
  const m = new Map<string, ItemApp>();
  for (const e of p?.etapas ?? []) {
    if (!e.aplicavel) continue;
    for (const i of e.itens) m.set(i.id, i);
  }
  return m;
}

/** Status a partir de itens da régua: nenhum → neutro; todos ok → ok; nada feito → falta; senão parcial. */
export function statusDeItens(itens: readonly Pick<ItemApp, "ok" | "parcial" | "peso" | "falta">[]): { status: StatusSecao; pct: number | null; faltas: string[] } {
  if (!itens.length) return { status: "neutro", pct: null, faltas: [] };
  const peso = itens.reduce((s, i) => s + (i.peso || 1), 0);
  const feito = itens.reduce((s, i) => s + Math.max(0, Math.min(1, i.parcial)) * (i.peso || 1), 0);
  const pct = Math.round((feito / peso) * 100);
  const faltas = itens.filter((i) => !i.ok && i.falta).map((i) => i.falta as string);
  const status: StatusSecao = itens.every((i) => i.ok) ? "ok" : feito <= 0 ? "falta" : "parcial";
  return { status, pct: status === "ok" ? 100 : pct, faltas };
}

/** O que a prévia (app_viagem) já diz sobre documentos e atualizações. */
export interface ContagemPrevia {
  /** Arquivos da EXPEDIÇÃO que o app lista (vouchers, roteiro em PDF…). */
  docsExpedicao: number;
  /** Arquivos do próprio viajante (fonte rel/passageiro). */
  docsDoViajante: number;
  /** Comprovantes de pagamento que o app lista (podem mostrar valor). */
  comprovantes: number;
}

export interface EntradaSecoes {
  prontidao: Pick<ProntidaoApp, "etapas"> | null;
  pacote: boolean;
  /** null = prévia ainda não carregou / sem a 0484. */
  previa: ContagemPrevia | null;
  /** Atualizações visíveis pro viajante publicadas na expedição (null = não sabe). */
  atualizacoes: number | null;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** As seções do app, na ordem em que o viajante as encontra. */
export function montarSecoes(e: EntradaSecoes): SecaoApp[] {
  const porId = itensPorId(e.prontidao);
  const daRegua = (id: IdSecaoApp) => statusDeItens(ITENS_DA_SECAO[id].map((k) => porId.get(k)).filter((x): x is ItemApp => Boolean(x)));
  const detalhe = (k: string) => porId.get(k)?.detalhe ?? null;
  const out: SecaoApp[] = [];

  const rot = daRegua("roteiro");
  out.push({
    id: "roteiro", rotulo: "Roteiro dia a dia", descricao: "Dias com título, descrição, cidade, refeições e passeios.",
    ...rot, resumo: detalhe("r_dias") ?? "—",
    acoes: [{ tipo: "gaveta", rotulo: "Editar roteiro", etapa: "roteiro" }, { tipo: "gaveta", rotulo: "Passeios e ingressos", etapa: "passeios" }],
  });

  const voo = daRegua("voos");
  out.push({
    id: "voos", rotulo: "Voos", descricao: "Voos do grupo (e os voos próprios de quem comprou aéreo à parte).",
    ...voo, resumo: detalhe("f_voos") != null ? plural(Number(detalhe("f_voos")) || 0, "voo do grupo", "voos do grupo") : "—",
    acoes: [{ tipo: "gaveta", rotulo: "Editar voos do grupo", etapa: "voos" }, { tipo: "passageiro", rotulo: "Voo próprio (perfil do passageiro)" }],
  });

  const hosp = daRegua("hospedagem");
  out.push({
    id: "hospedagem", rotulo: e.pacote ? "Hospedagem" : "Hospedagem e quarto",
    descricao: e.pacote ? "Hotel de cada dia e o voucher da hospedagem." : "Hotel, datas, número/tipo do quarto e com quem divide.",
    ...hosp, resumo: e.pacote ? (detalhe("q_hosp") ?? "—") : detalhe("q_alocados") ? `${detalhe("q_alocados")} alocados` : (detalhe("q_quartos") != null ? plural(Number(detalhe("q_quartos")) || 0, "quarto", "quartos") : "—"),
    acoes: e.pacote
      ? [{ tipo: "gaveta", rotulo: "Hospedagem nos dias", etapa: "roteiro" }, { tipo: "gaveta", rotulo: "Voucher e extensões", etapa: "hospedagem" }]
      : [{ tipo: "aba", rotulo: "Editar quartos (rooming)", aba: "logistica", secao: "rooming" }, { tipo: "gaveta", rotulo: "Voucher e extensões", etapa: "hospedagem" }],
  });

  const inf = daRegua("info");
  out.push({
    id: "info", rotulo: "Informações e avisos", descricao: "Clima, moeda, tomada, documentos exigidos; avisos e boas práticas.",
    ...inf, resumo: `${plural(Number(detalhe("r_info") ?? 0) || 0, "informação", "informações")} · ${plural(Number(detalhe("r_avisos") ?? 0) || 0, "aviso", "avisos")}`,
    acoes: [{ tipo: "gaveta", rotulo: "Editar informações", etapa: "info" }, { tipo: "gaveta", rotulo: "Editar avisos", etapa: "avisos" }],
  });

  // Documentos: a régua não mede — conta pelo que a prévia lista.
  const p = e.previa;
  const doc: Pick<SecaoApp, "status" | "pct" | "faltas" | "resumo"> = !p
    ? { status: "neutro", pct: null, faltas: [], resumo: "—" }
    : p.docsExpedicao > 0
      ? { status: "ok", pct: 100, faltas: [], resumo: `${plural(p.docsExpedicao, "arquivo do grupo", "arquivos do grupo")} · ${p.docsDoViajante} do viajante` }
      : { status: "parcial", pct: 50, faltas: ["Nenhum voucher/arquivo do grupo aparece pro viajante"], resumo: `${p.docsDoViajante} do viajante` };
  if (p && p.comprovantes > 0) doc.faltas = [...doc.faltas, `O app lista ${plural(p.comprovantes, "comprovante de pagamento", "comprovantes de pagamento")} — pode mostrar valor`];
  out.push({
    id: "documentos", rotulo: "Documentos e vouchers", descricao: "Vouchers, bilhetes e arquivos que o viajante baixa.",
    ...doc,
    acoes: [{ tipo: "aba", rotulo: "Cadastrar documentos", aba: "documentos", secao: null }, { tipo: "aba", rotulo: "Arquivos da expedição", aba: "arquivos", secao: null }, { tipo: "passageiro", rotulo: "Documentos do passageiro" }],
  });

  const ck = daRegua("checklist");
  out.push({
    id: "checklist", rotulo: "Checklist do viajante", descricao: "Ficha (dados, emergência, saúde) e documentos que cada um precisa entregar.",
    ...ck, resumo: detalhe("v_ficha") ? `${detalhe("v_ficha")} fichas completas` : "—",
    acoes: [{ tipo: "passageiro", rotulo: "Ficha do passageiro" }, { tipo: "aba", rotulo: "Todos os passageiros", aba: "passageiros", secao: null }],
  });

  const ac = daRegua("acesso");
  out.push({
    id: "acesso", rotulo: "Acesso ao app", descricao: "Quem já pode entrar no app (liberação do portal).",
    ...ac, resumo: detalhe("v_acesso") ? `${detalhe("v_acesso")} liberados` : "—",
    acoes: [{ tipo: "gaveta", rotulo: "Liberar acesso", etapa: "acesso" }],
  });

  const n = e.atualizacoes;
  out.push({
    id: "atualizacoes", rotulo: "Atualizações da viagem", descricao: "Mudanças de voo, quarto, roteiro e recados do time (opcional).",
    status: "neutro", pct: null, faltas: [], resumo: n == null ? "—" : n === 0 ? "nenhuma ainda" : plural(n, "publicada", "publicadas"),
    acoes: [{ tipo: "atualizacoes", rotulo: "Publicar atualização" }],
  });
  return out;
}

/** Resumo do topo: quantas seções completas e as frases do que falta (na ordem do app). */
export function resumoSecoes(secoes: readonly SecaoApp[]): { completas: number; contam: number; faltas: { secao: IdSecaoApp; texto: string }[] } {
  const contam = secoes.filter((s) => s.status !== "neutro");
  return {
    completas: contam.filter((s) => s.status === "ok").length,
    contam: contam.length,
    faltas: secoes.flatMap((s) => s.faltas.map((t) => ({ secao: s.id, texto: t }))),
  };
}

// ── Acesso de cada passageiro (ops_app_acessos, 0484) ──────────────────────────

export interface AcessoPax {
  passageiro_id: string;
  tem_ficha: boolean;
  liberado_expedamigo: boolean;
  app_sessoes_ativas: number;
  app_primeiro_acesso: string | null;
  app_ultimo_acesso: string | null;
  amigo_eventos: number;
  amigo_ultimo_acesso: string | null;
}

export type TomAcesso = "ok" | "info" | "warn" | "neutro";

/** "hoje", "ontem", "há 3 dias", "há 2 meses" (dias pelo relógio de quem chama). */
export function quandoRelativo(iso: string | null | undefined, agora: Date): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const dias = Math.floor((agora.getTime() - t) / 86_400_000);
  if (dias <= 0) return "hoje";
  if (dias === 1) return "ontem";
  if (dias < 45) return `há ${dias} dias`;
  const meses = Math.round(dias / 30);
  return `há ${meses} ${meses === 1 ? "mês" : "meses"}`;
}

/**
 * Situação de acesso de um passageiro. Sem a 0484 (a = undefined) usa só a
 * liberação do portal (passageiros.liberado_expedamigo).
 */
export function situacaoAcesso(a: AcessoPax | undefined, liberado: boolean, agora: Date): { tom: TomAcesso; texto: string } {
  if (a) {
    if (a.app_sessoes_ativas > 0) return { tom: "ok", texto: `No app · ${quandoRelativo(a.app_ultimo_acesso, agora)}` };
    if (a.app_primeiro_acesso) return { tom: "info", texto: `Saiu do app · ${quandoRelativo(a.app_ultimo_acesso, agora)}` };
    if (a.amigo_ultimo_acesso) return { tom: "info", texto: `Entrou no portal · ${quandoRelativo(a.amigo_ultimo_acesso, agora)}` };
    if (a.liberado_expedamigo || liberado) return { tom: "warn", texto: "Liberado, nunca entrou" };
    if (!a.tem_ficha) return { tom: "neutro", texto: "Sem ficha de cliente" };
    return { tom: "neutro", texto: "Sem acesso" };
  }
  return liberado ? { tom: "warn", texto: "Liberado" } : { tom: "neutro", texto: "Sem acesso" };
}

/** Quem aparece no app: Confirmado ou Pré-reserva (mesma regra da 0441). Líder primeiro, depois por nome. */
export function paxDoApp<P extends { status_reserva: string | null; nome_completo: string | null; tipo?: string | null }>(pax: readonly P[]): P[] {
  return pax
    .filter((p) => p.status_reserva === "Confirmado" || p.status_reserva === "Pré-reserva")
    .sort((a, b) => Number(b.tipo === "Líder") - Number(a.tipo === "Líder") || (a.nome_completo ?? "").localeCompare(b.nome_completo ?? "", "pt-BR"));
}

/** Conta o que a prévia lista em documentos (sem tipar o jsonb inteiro). */
export function contarDocsPrevia(docs: readonly { fonte?: string | null; meu?: boolean | null; tipo?: string | null }[] | null | undefined): ContagemPrevia {
  const l = docs ?? [];
  return {
    docsExpedicao: l.filter((d) => d.fonte === "expedicao" && !d.meu).length,
    docsDoViajante: l.filter((d) => !(d.fonte === "expedicao" && !d.meu)).length,
    comprovantes: l.filter((d) => /comprovante/i.test(d.tipo ?? "")).length,
  };
}

/** ?secao=app-voos / docs-lider (links da régua e do painel) → etapa do editor a abrir. */
export function etapaDaSecao(secao: string | null | undefined): EtapaEditor | null {
  if (!secao) return null;
  if (secao === "docs-lider") return "lider";
  const m = secao.match(/^app-(acesso|roteiro|voos|hospedagem|passeios|info|avisos)$/);
  return m ? (m[1] as EtapaEditor) : null;
}
