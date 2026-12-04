// src/expedicoes/rooming/conferencia.ts
// Rooming guiado (04/12): o PAINEL DE CONFERÊNCIA (pendências em frases simples)
// e o PLANO do passo 3 (quais quartos gerar em cada hotel). Funções puras —
// testadas em tests/expedicoes/roomingDivisao.test.ts.
//
// Pendência "bloqueia" = o Excel não sai enquanto existir. "aviso" = vale olhar,
// mas não trava. O banco (0497) também barra o que é erro de verdade
// (capacidade, conexão separada, extensão, cancelado) — aqui é pra pessoa VER.
import { chaveTrecho, quartoCancelado, type Rooming, type Trecho } from "./calculos";
import { capacidadeTipo, juntarNomes, normalizarTipo, tipoParaParte, type Divisao, type GrupoQuarto, type TipoQuartoGerado } from "./divisao";

export type NivelPendencia = "bloqueia" | "aviso";
export interface Pendencia {
  chave: string;
  nivel: NivelPendencia;
  texto: string;
  /** Onde resolve: 1 Quem fica com quem · 2 Hotéis · 3 Gerar · 4 Ajuste fino. */
  passo: 1 | 2 | 3 | 4;
}

/** Hotel do passo 2 — já com quartos no banco (existe) ou só planejado na tela. */
export interface HotelPlano {
  chave: string;
  hotel: string;
  check_in: string;
  check_out: string;
  extensao_id: string | null;
  /** true = este hotel NÃO segue a divisão padrão (o Operacional monta à mão). */
  manual: boolean;
  existe: boolean;
}

const ddmm = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}` : "?";
};

/** Nome do hotel pra frase; se houver 2 com o mesmo nome, põe a data do check-in. */
export function rotuloHotel(t: { hotel_cidade: string | null; check_in: string | null }, todos: { hotel_cidade: string | null }[]): string {
  const nome = (t.hotel_cidade ?? "").trim() || "hotel sem nome";
  const repetido = todos.filter((o) => ((o.hotel_cidade ?? "").trim() || "hotel sem nome") === nome).length > 1;
  return repetido ? `${nome} (entrada ${ddmm(t.check_in)})` : nome;
}

const nomeCurto = (n: string) => {
  const p = n.trim().split(/\s+/);
  return p.length > 1 ? `${p[0]} ${p[p.length - 1]}` : p[0] ?? n;
};

export interface Conferencia {
  pendencias: Pendencia[];
  avisos: Pendencia[];
  total: number;
  /** Pessoas com quarto em TODOS os hotéis que valem pra elas. */
  comQuarto: number;
  completo: boolean;
}

export function calcularConferencia(r: Rooming, d: Divisao, hoteisSemQuarto: HotelPlano[] = []): Conferencia {
  const pend: Pendencia[] = [];
  const avisos: Pendencia[] = [];
  const add = (nivel: NivelPendencia, chave: string, texto: string, passo: Pendencia["passo"]) =>
    (nivel === "bloqueia" ? pend : avisos).push({ chave, nivel, texto, passo });

  const ativos = d.ativos;
  const rot = (t: Trecho) => rotuloHotel(t, r.trechos);

  // --- hotéis ---
  if (r.trechos.length === 0 && hoteisSemQuarto.length === 0) add("bloqueia", "sem-hotel", "Nenhum hotel cadastrado ainda.", 2);
  for (const h of hoteisSemQuarto) {
    add("bloqueia", `hotel-vazio-${h.chave}`, `O hotel ${h.hotel || "sem nome"} ainda não tem quartos.`, h.manual ? 4 : 3);
  }
  for (const t of r.trechos) if (!t.check_in || !t.check_out) add("aviso", `datas-${t.key}`, `O hotel ${rot(t)} está sem data de entrada ou saída.`, 4);

  // --- quem está sem quarto em cada hotel ---
  const faltandoPorPax = new Map<string, Trecho[]>();
  const relevantesPorPax = new Map<string, number>();
  for (const t of r.trechos) {
    for (const p of r.paxRelevantes(t)) {
      relevantesPorPax.set(p.id, (relevantesPorPax.get(p.id) ?? 0) + 1);
      if (!r.quartoDoPaxNoTrecho(p.id, t)) (faltandoPorPax.get(p.id) ?? faltandoPorPax.set(p.id, []).get(p.id)!).push(t);
    }
  }
  let comQuarto = 0;
  for (const p of ativos) {
    const rel = relevantesPorPax.get(p.id) ?? 0;
    const falta = faltandoPorPax.get(p.id) ?? [];
    if (rel > 0 && falta.length === 0) { comQuarto++; continue; }
    if (rel === 0) continue; // sem hotel ainda: já tem a pendência "Nenhum hotel"
    if (falta.length === rel) add("bloqueia", `sem-${p.id}`, `${p.nome_completo} ainda não tem quarto.`, 3);
    else for (const t of falta) add("bloqueia", `sem-${p.id}-${t.key}`, `${p.nome_completo} ainda não tem quarto no hotel ${rot(t)}.`, 4);
  }
  const incompleto = (g: GrupoQuarto) => g.membros.some((m) => (faltandoPorPax.get(m.id) ?? []).length > 0 || !relevantesPorPax.get(m.id));

  // --- passo 1 (só conta quem ainda não está acomodado) ---
  const semTipo = d.faltaTipo.filter(incompleto);
  const nSemTipo = semTipo.reduce((s, g) => s + g.membros.length, 0);
  if (nSemTipo > 0) add("bloqueia", "sem-tipo", `${nSemTipo} ${nSemTipo === 1 ? "pessoa está" : "pessoas estão"} sem tipo de quarto.`, 1);
  for (const g of d.esperando.filter(incompleto)) {
    const nomes = juntarNomes(g.membros.map((m) => m.nome_completo));
    add("bloqueia", `esperando-${g.chave}`, g.membros.length === 1
      ? `${nomes} quer dividir quarto e ainda não tem par.`
      : `${nomes} pediram quarto ${g.tipo} e ainda falta ${g.faltam === 1 ? "1 pessoa" : `${g.faltam} pessoas`}.`, 1);
  }
  for (const g of d.conflitos.filter(incompleto)) {
    add("bloqueia", `conflito-${g.chave}`, `${juntarNomes(g.membros.map((m) => nomeCurto(m.nome_completo)))}: ${g.explicacao}`, 1);
  }
  for (const s of d.sugestoesAcompanhante) {
    add("aviso", `acomp-${s.chave}`, `Confira: ${nomeCurto(s.de.nome_completo)} disse na inscrição que divide o quarto com "${s.nomeEscrito}".`, 1);
  }

  // --- quartos ---
  const paxById = r.paxById;
  for (const t of r.trechos) {
    const rel = new Set(r.paxRelevantes(t).map((p) => p.id));
    for (const q of r.quartosOrdenados(t)) {
      if (quartoCancelado(q)) continue;
      const ids = r.ocupantesPorQuarto.get(q.id) ?? [];
      const pessoas = ids.map((id) => paxById.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
      const canc = pessoas.filter((p) => p.status_reserva === "Cancelado");
      const vivos = pessoas.filter((p) => p.status_reserva !== "Cancelado");
      const onde = `quarto ${q.numero} do hotel ${rot(t)}`;
      for (const p of canc) add("bloqueia", `canc-${p.id}-${q.id}`, `${p.nome_completo} está com a reserva cancelada e ainda ocupa o ${onde}.`, 4);
      for (const p of vivos) if (!rel.has(p.id)) add("bloqueia", `ext-${p.id}-${q.id}`, `${p.nome_completo} está no ${onde}, mas não contratou essa extensão.`, 4);
      const cap = capacidadeTipo(q.tipo);
      if (vivos.length === 0) add("aviso", `vazio-${q.id}`, `O ${onde} está vazio (não entra no Excel).`, 4);
      else if (vivos.length > cap) add("bloqueia", `cheio-${q.id}`, `O ${onde} é ${q.tipo} (cabem ${cap}) e tem ${vivos.length} pessoas.`, 4);
      else if (vivos.length < cap) add("bloqueia", `meio-${q.id}`, `O quarto ${q.numero} do hotel ${rot(t)} é ${q.tipo} e tem ${vivos.length === 1 ? "1 pessoa" : `${vivos.length} pessoas`}.`, 4);
      if (vivos.length > 1) for (const p of vivos) {
        if (normalizarTipo(p.quarto_desejado) === "Single") add("bloqueia", `single-${p.id}-${q.id}`, `${p.nome_completo} pediu quarto Single e está dividindo o ${onde}.`, 4);
      }
    }
  }

  // --- quem viaja junto e ficou separado (conexão ou par da venda) ---
  for (const g of d.grupos) {
    if (g.membros.length < 2) continue;
    for (const t of r.trechos) {
      const quartos = new Set<string>();
      for (const m of g.membros) { const q = r.quartoDoPaxNoTrecho(m.id, t); if (q) quartos.add(q); }
      if (quartos.size > 1) {
        add("bloqueia", `separados-${g.chave}-${t.key}`,
          `${juntarNomes(g.membros.map((m) => nomeCurto(m.nome_completo)))} viajam juntos e estão separados no hotel ${rot(t)}.`, 4);
      }
    }
  }

  const completo = pend.length === 0 && ativos.length > 0 && r.trechos.length > 0;
  return { pendencias: pend, avisos, total: ativos.length, comQuarto, completo };
}

// ---------------------------------------------------------------------------
// Passo 3: o que gerar
// ---------------------------------------------------------------------------
export interface QuartoPlano { tipo: TipoQuartoGerado; pax: string[]; nomes: string[] }
export interface PlanoHotel { hotel: HotelPlano; quartos: QuartoPlano[]; jaMontados: number; pessoas: number }
export interface PlanoGeracao {
  hoteis: PlanoHotel[];
  /** Grupos (≥2) que viram "viajam juntas" no banco ao gerar. */
  grupos: string[][];
  totalQuartos: number;
}

export function chaveHotelPlano(h: Pick<HotelPlano, "hotel" | "check_in" | "check_out" | "extensao_id">): string {
  return chaveTrecho({ hotel_cidade: h.hotel, check_in: h.check_in, check_out: h.check_out, extensao_id: h.extensao_id });
}

/**
 * Para cada hotel que segue a divisão padrão: um quarto por grupo PRONTO cujos
 * membros (que valem pro hotel) ainda não têm quarto nele. Nunca mexe em quem
 * já tem quarto — se só parte do grupo tem, fica pro ajuste fino (vira pendência).
 */
export function planejarGeracao(r: Rooming, d: Divisao, hoteis: HotelPlano[], contratantes: Map<string, Set<string>>): PlanoGeracao {
  const usados = new Set<string>();
  const planos: PlanoHotel[] = hoteis.map((h) => {
    const trecho = r.trechos.find((t) => t.key === h.chave) ?? null;
    const vale = (id: string) => !h.extensao_id || (contratantes.get(h.extensao_id)?.has(id) ?? false);
    const pessoas = d.ativos.filter((p) => vale(p.id)).length;
    if (h.manual) return { hotel: h, quartos: [], jaMontados: 0, pessoas };
    const quartos: QuartoPlano[] = [];
    let jaMontados = 0;
    for (const g of d.prontos) {
      if (!g.tipo) continue;
      const membros = g.membros.filter((m) => vale(m.id));
      if (membros.length === 0) continue;
      if (trecho && membros.some((m) => r.quartoDoPaxNoTrecho(m.id, trecho))) { jaMontados++; continue; }
      quartos.push({ tipo: tipoParaParte(g.tipo, membros.length), pax: membros.map((m) => m.id), nomes: membros.map((m) => m.nome_completo) });
      if (g.membros.length >= 2) usados.add(g.chave);
    }
    return { hotel: h, quartos, jaMontados, pessoas };
  });
  const grupos = d.prontos.filter((g) => usados.has(g.chave)).map((g) => g.membros.map((m) => m.id));
  return { hoteis: planos, grupos, totalQuartos: planos.reduce((s, p) => s + p.quartos.length, 0) };
}

/** "8 Duplo · 3 Twin · 1 Single" */
export function resumoTipos(quartos: QuartoPlano[]): string {
  const ordem: TipoQuartoGerado[] = ["Duplo", "Twin", "Triplo", "Compartilhado", "Single"];
  const n = new Map<string, number>();
  for (const q of quartos) n.set(q.tipo, (n.get(q.tipo) ?? 0) + 1);
  return ordem.filter((t) => n.get(t)).map((t) => `${n.get(t)} ${t}`).join(" · ");
}
