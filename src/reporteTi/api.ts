// src/reporteTi/api.ts
// -----------------------------------------------------------------------------
// PIPELINE DE TECNOLOGIA (Bruno, 09/12/2026). Nasceu como "Reportar para o TI"
// (0513) e virou pipeline (0514): Novo → Na fila → Em andamento → Em teste →
// Concluído (+ Descartado). Banco: qs_reportes_ti + bucket privado qs-reportes-ti
// (pasta = id de quem reportou). O sino avisa sozinho (gatilho no banco).
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";

export type SituacaoReporte = "aberto" | "na_fila" | "em_correcao" | "em_teste" | "corrigido" | "nao_e_erro";

/** Etapas da pipeline, na ordem das colunas. */
export const SITUACAO: Record<SituacaoReporte, { rotulo: string; cor: string; dica: string }> = {
  aberto: { rotulo: "Novo", cor: "#E5484D", dica: "Acabou de chegar, ninguém olhou ainda" },
  na_fila: { rotulo: "Na fila", cor: "#6E56CF", dica: "Entendido e priorizado, esperando a vez" },
  em_correcao: { rotulo: "Em andamento", cor: "#E8920B", dica: "Alguém do TI está fazendo" },
  em_teste: { rotulo: "Em teste", cor: "#0091FF", dica: "Pronto; quem pediu confere se funcionou" },
  corrigido: { rotulo: "Concluído", cor: "#12A18A", dica: "No ar e conferido" },
  nao_e_erro: { rotulo: "Descartado", cor: "#8B95A4", dica: "Não é erro ou não vai ser feito (com resposta)" },
};
export const ETAPAS = Object.keys(SITUACAO) as SituacaoReporte[];
export const ETAPAS_ABERTAS: SituacaoReporte[] = ["aberto", "na_fila", "em_correcao", "em_teste"];

export type TipoReporte = "erro" | "alteracao" | "nova";
export const TIPO: Record<TipoReporte, { rotulo: string; ico: string }> = {
  erro: { rotulo: "Erro", ico: "🐞" },
  alteracao: { rotulo: "Alteração", ico: "✏️" },
  nova: { rotulo: "Ideia nova", ico: "✨" },
};

export type Prioridade = "urgente" | "alta" | "normal" | "baixa";
export const PRIORIDADE: Record<Prioridade, { rotulo: string; cor: string; peso: number }> = {
  urgente: { rotulo: "Urgente", cor: "#E5484D", peso: 0 },
  alta: { rotulo: "Alta", cor: "#E8920B", peso: 1 },
  normal: { rotulo: "Normal", cor: "#8B95A4", peso: 2 },
  baixa: { rotulo: "Baixa", cor: "#B4BCC8", peso: 3 },
};

export interface Reporte {
  id: string;
  criado_por: string | null;
  titulo: string;
  observacao: string | null;
  print_path: string | null;
  url: string | null;
  area: string | null;
  navegador: string | null;
  tela_tamanho: string | null;
  situacao: SituacaoReporte;
  tipo: TipoReporte;
  prioridade: Prioridade;
  responsavel_id: string | null;
  retorno_autor: string | null;
  etapa_em: string;
  resposta: string | null;
  resolvido_em: string | null;
  criado_em: string;
  autor?: { name: string } | null;
  resolvedor?: { name: string } | null;
  responsavel?: { name: string } | null;
}

const BUCKET = "qs-reportes-ti";

export interface NovoReporte {
  titulo: string;
  observacao: string;
  print: Blob | null;
  area: string | null;
  url: string;
  tipo: TipoReporte;
  prioridade: Prioridade;
}

/** Sobe o print (se tiver) e cria a solicitação. Print que falhar não impede. */
export async function criarReporte(userId: string, n: NovoReporte): Promise<{ id: string; semPrint: boolean }> {
  let print_path: string | null = null;
  let semPrint = !n.print;
  if (n.print) {
    const caminho = `${userId}/${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID()}.jpg`;
    const up = await supabase.storage.from(BUCKET).upload(caminho, n.print, { contentType: "image/jpeg", upsert: false });
    if (up.error) semPrint = true; else print_path = caminho;
  }
  const { data, error } = await supabase.from("qs_reportes_ti").insert({
    criado_por: userId,
    titulo: n.titulo.trim(),
    observacao: n.observacao.trim() || null,
    print_path,
    url: n.url.slice(0, 1000),
    area: n.area,
    tipo: n.tipo,
    prioridade: n.prioridade,
    navegador: navigator.userAgent.slice(0, 300),
    tela_tamanho: `${window.innerWidth}×${window.innerHeight}`,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return { id: (data as { id: string }).id, semPrint };
}

export async function listarReportes(): Promise<Reporte[]> {
  const { data, error } = await supabase
    .from("qs_reportes_ti")
    .select("*, autor:qs_users!qs_reportes_ti_criado_por_fkey(name), resolvedor:qs_users!qs_reportes_ti_resolvido_por_fkey(name), responsavel:qs_users!qs_reportes_ti_responsavel_id_fkey(name)")
    .order("criado_em", { ascending: false })
    .limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as Reporte[];
}

/** TI: move de etapa (a resposta só muda se vier). */
export async function mudarSituacao(id: string, situacao: SituacaoReporte, resposta?: string | null): Promise<void> {
  const patch: Record<string, unknown> = { situacao };
  if (resposta !== undefined) patch.resposta = resposta?.trim() || null;
  const { error } = await supabase.from("qs_reportes_ti").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

/** TI: muda tipo, prioridade, responsável ou resposta. */
export async function mudarCampos(id: string, campos: Partial<Pick<Reporte, "tipo" | "prioridade" | "responsavel_id" | "resposta">>): Promise<void> {
  const { error } = await supabase.from("qs_reportes_ti").update(campos).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Quem pediu confere o que está Em teste: funcionou → Concluído; não → volta pra Em andamento. */
export async function confirmarTeste(id: string, ok: boolean, obs: string): Promise<void> {
  const { error } = await supabase.rpc("qs_reporte_confirmar", { p_id: id, p_ok: ok, p_obs: obs.trim() || null });
  if (error) throw new Error(error.message);
}

/** A pessoa é do TI? (lista qs_reportes_ti_equipe — Master, Everton e Luiz Victor em 09/12.) */
export async function souDoTi(): Promise<boolean> {
  const { data } = await supabase.rpc("qs_reporte_eh_ti");
  return data === true;
}

export async function equipeTi(): Promise<{ id: string; name: string }[]> {
  const { data } = await supabase.rpc("qs_reportes_ti_equipe_lista");
  return (data ?? []) as { id: string; name: string }[];
}

export async function linkDoPrint(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 30);
  return data?.signedUrl ?? null;
}
