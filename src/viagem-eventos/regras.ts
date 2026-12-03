// src/viagem-eventos/regras.ts
// -----------------------------------------------------------------------------
// LINHA DO TEMPO DO VIAJANTE (0442, 01/12/2026) — regras puras, sem banco.
//
// O banco gera os eventos sozinho (gatilhos da 0442) e escreve o texto com as
// funções SQL _viagem_voo_rotulo / _viagem_voo_detalhe. As funções daqui são o
// ESPELHO dessas duas (mesmo texto, letra por letra — os testes em
// tests/viagens/viagemEventos.test.ts travam o formato) e mais o que a tela usa:
// ícone e rótulo do tipo, "para quem" e o reconhecimento do erro "tabela ainda
// não existe" (migration não aplicada → a tela mostra "em breve").
// -----------------------------------------------------------------------------

/** Um voo/trecho normalizado — o mesmo jsonb que os gatilhos guardam em dados.antes/depois. */
export interface VooNorm {
  companhia?: string | null;
  numero?: string | null;
  origem?: string | null;
  destino?: string | null;
  /** "dd/mm/aaaa hh:mm" (expedicao_voos já guarda assim; o Rel converte no fuso do trecho). */
  partida?: string | null;
  chegada?: string | null;
  localizador?: string | null;
  ponto_encontro?: string | null;
  /** Descrição livre do trecho (expedicao_voos.trecho / rel_viagem_trechos.descricao). */
  trecho?: string | null;
  /** "Voo", "Trem", "Transfer"… — usado quando não há companhia/número. */
  rotulo_tipo?: string | null;
  /** status_manual do Rel ('cancelado' | 'voado' | null). */
  status?: string | null;
}

const limpo = (s: string | null | undefined): string | null => {
  const t = (s ?? "").trim();
  return t ? t : null;
};
const juntar = (...p: (string | null)[]) => p.filter((x): x is string => !!x).join(" ");

/** "LATAM 246 (GRU → LIM)" — igual a _viagem_voo_rotulo. */
export function rotuloVoo(v: VooNorm): string {
  const nome = limpo(juntar(limpo(v.companhia), limpo(v.numero))) ?? limpo(v.trecho) ?? limpo(v.rotulo_tipo) ?? "Voo";
  const o = limpo(v.origem), d = limpo(v.destino);
  return o && d ? `${nome} (${o} → ${d})` : nome;
}

/**
 * O que mudou entre dois estados do voo, em português, na ordem Voo · Rota ·
 * Partida · Chegada · Localizador · Ponto de encontro, separado por "; ".
 * null quando nada que o viajante enxerga mudou. Igual a _viagem_voo_detalhe.
 */
export function detalheVoo(antes: VooNorm, depois: VooNorm): string | null {
  const partes: string[] = [];
  const mudou = (rot: string, a: string | null, d: string | null) => {
    if (a !== d) partes.push(`${rot}: ${a ?? "—"} → ${d ?? "—"}`);
  };
  mudou("Voo", limpo(juntar(limpo(antes.companhia), limpo(antes.numero))), limpo(juntar(limpo(depois.companhia), limpo(depois.numero))));
  const rota = (v: VooNorm) => {
    const o = limpo(v.origem), d = limpo(v.destino);
    return o || d ? `${o ?? "?"}–${d ?? "?"}` : null;
  };
  mudou("Rota", rota(antes), rota(depois));
  mudou("Partida", limpo(antes.partida), limpo(depois.partida));
  mudou("Chegada", limpo(antes.chegada), limpo(depois.chegada));
  mudou("Localizador", limpo(antes.localizador), limpo(depois.localizador));
  mudou("Ponto de encontro", limpo(antes.ponto_encontro), limpo(depois.ponto_encontro));
  return partes.length ? partes.join("; ") : null;
}

/** "dd/mm/aaaa hh:mm" de um instante no fuso "-03:00" do trecho (padrão Brasília). Igual a _viagem_ts_txt. */
export function instanteNoFuso(iso: string | null | undefined, fuso?: string | null): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  const m = /^([+-])(\d{2}):(\d{2})$/.exec((fuso ?? "").trim());
  const min = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -180;
  const d = new Date(t + min * 60_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

// ---------------------------------------------------------------- tipos -----

export type TipoEvento =
  | "manual" | "voo_criado" | "voo_alterado" | "voo_removido" | "voo_cancelado" | "voo_reativado"
  | "trecho_criado" | "trecho_alterado" | "trecho_removido" | "trecho_cancelado" | "trecho_reativado"
  | "quarto_definido" | "quarto_alterado" | "quarto_removido" | "requisito_status"
  | "aviso_publicado" | "aviso_atualizado" | "roteiro_alterado" | "info_nova" | "info_atualizada" | "datas_alteradas";

const META: Record<string, { icone: string; rotulo: string }> = {
  manual: { icone: "📣", rotulo: "Atualização do time" },
  voo_criado: { icone: "✈️", rotulo: "Voo novo" },
  voo_alterado: { icone: "✈️", rotulo: "Voo alterado" },
  voo_removido: { icone: "✈️", rotulo: "Voo removido" },
  voo_cancelado: { icone: "⛔", rotulo: "Voo cancelado" },
  voo_reativado: { icone: "✈️", rotulo: "Voo confirmado" },
  trecho_criado: { icone: "🧭", rotulo: "Item novo" },
  trecho_alterado: { icone: "🧭", rotulo: "Item alterado" },
  trecho_removido: { icone: "🧭", rotulo: "Item removido" },
  trecho_cancelado: { icone: "⛔", rotulo: "Item cancelado" },
  trecho_reativado: { icone: "🧭", rotulo: "Item confirmado" },
  quarto_definido: { icone: "🛏️", rotulo: "Quarto definido" },
  quarto_alterado: { icone: "🛏️", rotulo: "Quarto alterado" },
  quarto_removido: { icone: "🛏️", rotulo: "Quarto removido" },
  requisito_status: { icone: "📄", rotulo: "Documento" },
  aviso_publicado: { icone: "📌", rotulo: "Aviso novo" },
  aviso_atualizado: { icone: "📌", rotulo: "Aviso atualizado" },
  roteiro_alterado: { icone: "🗺️", rotulo: "Roteiro" },
  info_nova: { icone: "ℹ️", rotulo: "Informação nova" },
  info_atualizada: { icone: "ℹ️", rotulo: "Informação atualizada" },
  datas_alteradas: { icone: "📅", rotulo: "Datas" },
};

export function metaDoTipo(tipo: string): { icone: string; rotulo: string } {
  return META[tipo] ?? { icone: "•", rotulo: tipo.replace(/_/g, " ") };
}

// ------------------------------------------------------------ para quem -----

export interface EventoLinha {
  id: string;
  viagem_ref: string | null;
  expedicao_id: string | null;
  rel_viagem_id: string | null;
  passageiro_id: string | null;
  tipo: string;
  titulo: string;
  detalhe: string | null;
  dados: Record<string, unknown> | null;
  visivel_viajante: boolean;
  criado_em: string;
  criado_por: string | null;
}

/** "Todos", "Turma: G2" ou "Ana Souza" — de quem o evento é. */
export function paraQuem(e: Pick<EventoLinha, "passageiro_id" | "rel_viagem_id" | "dados">, nomes: {
  grupos?: Map<string, string>; passageiros?: Map<string, string>;
} = {}): string {
  if (e.passageiro_id) return nomes.passageiros?.get(e.passageiro_id) ?? "Um passageiro";
  const g = typeof e.dados?.grupo_id === "string" ? (e.dados.grupo_id as string) : null;
  if (g) return `Turma: ${nomes.grupos?.get(g) ?? "—"}`;
  if (e.rel_viagem_id) return "Toda a viagem";
  return "Todos";
}

/** Quem gerou: o banco sozinho (gatilho) ou alguém do time. */
export const ehAutomatico = (e: Pick<EventoLinha, "criado_por" | "dados">) => !e.criado_por && e.dados?.auto === true;

// ---------------------------------------------------- tabela inexistente -----

/** A migration 0442 ainda não foi aplicada (tabela/função não existe no banco)? */
export function semTabelaEventos(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!e) return false;
  if (["42P01", "42883", "PGRST200", "PGRST202", "PGRST205"].includes(e.code ?? "")) return true;
  return /viagem_eventos|does not exist|schema cache|could not find the (table|function)/i.test(e.message ?? "");
}

/** Valida o formulário "Publicar atualização". Devolve a mensagem de erro ou null. */
export function validarPublicacao(f: { titulo: string; para: "todos" | "turma" | "passageiro" | "alguns"; alvoId?: string | null; alvoIds?: readonly string[] }): string | null {
  if (!f.titulo.trim()) return "Escreva um título.";
  if (f.titulo.trim().length > 140) return "Título muito longo (máx. 140 caracteres).";
  // 03/12 (aba App do viajante): "alguns" = passageiros escolhidos (1 evento por passageiro).
  if (f.para === "alguns") return f.alvoIds && f.alvoIds.length ? null : "Escolha pelo menos um passageiro.";
  if (f.para !== "todos" && !f.alvoId) return f.para === "turma" ? "Escolha a turma." : "Escolha o passageiro.";
  return null;
}

/**
 * 03/12: leitura de uma atualização no app (viagem_eventos_lidos via ops_app_eventos_lidos, 0484).
 * Evento de um passageiro → "lido"/"não lido"; do grupo → "lido por 3 de 17".
 * `total` = quantos viajantes a atualização alcança (null = não sabe).
 */
export function rotuloLeitura(e: Pick<EventoLinha, "passageiro_id" | "visivel_viajante">, lidos: { lidos: number; passageiros: readonly string[] } | undefined,
  total: number | null): string | null {
  if (e.visivel_viajante === false) return null;
  if (e.passageiro_id) return lidos?.passageiros.includes(e.passageiro_id) ? "lido" : "não lido";
  const n = lidos?.lidos ?? 0;
  if (!n) return "ninguém leu ainda";
  return total ? `lido por ${Math.min(n, total)} de ${total}` : `lido por ${n}`;
}

/** "há 5 min", "hoje 14:02", "ontem 09:10", "28/11 18:40". */
export function quando(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  const min = Math.round((agora.getTime() - d.getTime()) / 60_000);
  if (min >= 0 && min < 1) return "agora";
  if (min >= 0 && min < 60) return `há ${min} min`;
  const p = (n: number) => String(n).padStart(2, "0");
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const dia = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  if (dia(d) === dia(agora)) return `hoje ${hm}`;
  const ontem = new Date(agora); ontem.setDate(agora.getDate() - 1);
  if (dia(d) === dia(ontem)) return `ontem ${hm}`;
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}${d.getFullYear() !== agora.getFullYear() ? `/${d.getFullYear()}` : ""} ${hm}`;
}
