// src/reporteTi/api.ts
// -----------------------------------------------------------------------------
// REPORTAR PARA O TI (Bruno, 09/12/2026). Banco: qs_reportes_ti (0513) + bucket
// privado qs-reportes-ti (pasta = id de quem reportou). O sino avisa sozinho
// (gatilho no banco): reporte novo → admins; corrigido → quem reportou.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";

export type SituacaoReporte = "aberto" | "em_correcao" | "corrigido" | "nao_e_erro";

export const SITUACAO: Record<SituacaoReporte, { rotulo: string; cor: string }> = {
  aberto: { rotulo: "Aberto", cor: "#E5484D" },
  em_correcao: { rotulo: "Em correção", cor: "#E8920B" },
  corrigido: { rotulo: "Corrigido", cor: "#12A18A" },
  nao_e_erro: { rotulo: "Não é erro", cor: "#8B95A4" },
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
  resposta: string | null;
  resolvido_em: string | null;
  criado_em: string;
  autor?: { name: string } | null;
  resolvedor?: { name: string } | null;
}

const BUCKET = "qs-reportes-ti";

export interface NovoReporte {
  titulo: string;
  observacao: string;
  print: Blob | null;
  area: string | null;
  url: string;
}

/** Sobe o print (se tiver) e cria o reporte. Print que falhar não impede o reporte. */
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
    navegador: navigator.userAgent.slice(0, 300),
    tela_tamanho: `${window.innerWidth}×${window.innerHeight}`,
  }).select("id").single();
  if (error) throw new Error(error.message);
  return { id: (data as { id: string }).id, semPrint };
}

export async function listarReportes(): Promise<Reporte[]> {
  const { data, error } = await supabase
    .from("qs_reportes_ti")
    .select("*, autor:qs_users!qs_reportes_ti_criado_por_fkey(name), resolvedor:qs_users!qs_reportes_ti_resolvido_por_fkey(name)")
    .order("criado_em", { ascending: false })
    .limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Reporte[];
}

export async function mudarSituacao(id: string, situacao: SituacaoReporte, resposta: string | null): Promise<void> {
  const { error } = await supabase.from("qs_reportes_ti").update({ situacao, resposta: resposta?.trim() || null }).eq("id", id);
  if (error) throw new Error(error.message);
}

/** A pessoa é do TI? (lista qs_reportes_ti_equipe — Master, Everton e Luiz Victor em 09/12.) */
export async function souDoTi(): Promise<boolean> {
  const { data } = await supabase.rpc("qs_reporte_eh_ti");
  return data === true;
}

export async function linkDoPrint(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 30);
  return data?.signedUrl ?? null;
}
