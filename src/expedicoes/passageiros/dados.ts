// src/expedicoes/passageiros/dados.ts
// Leitura e escrita da aba Passageiros (app antigo: passageiros/page.tsx + as
// server actions de expedicoes/actions.ts, grupo-actions, extensoes/passeios,
// mudar-expedicao e /api/arquivos/*). O que era vários updates soltos virou RPC
// (migrações 0166/0167); arquivos sobem direto pro Storage (policies da 0161).
import { supabase, lerTudo, lerPorIds, erroOuDados, traduzirErro } from "../lib/banco";
import { avaliarProntidao, type ResultadoProntidao } from "../lib/prontidao/regras";
import { comprimirImagem } from "../lib/comprimir-imagem";
import { MAX_UPLOAD_BYTES, MIME_ARQUIVO_PERMITIDOS, CAPACIDADE_QUARTO } from "../lib/constants";
import type {
  ArquivoRow, CategoriaArquivo, ExpedicaoRow, GrupoExpedicaoRow, InscricaoPendenteRow, PassageiroRequisitoRow, PassageiroRow,
  QuartoRow, AlocacaoQuartoRow, StatusRequisito,
} from "../lib/database";

export type DadosAba = {
  pax: PassageiroRow[];
  requisitos: PassageiroRequisitoRow[];
  arquivos: ArquivoRow[];
  quartos: QuartoRow[];
  alocacoes: AlocacaoQuartoRow[];
  grupos: GrupoExpedicaoRow[];
  /** foto_arquivo_id → URL assinada (1h) */
  fotos: Record<string, string>;
};

/**
 * 22/10 (leveza): cada leitura sai assim que tem o que precisa, em vez de esperar
 * o "degrau" inteiro: requisitos partem quando chegam os passageiros (sem esperar
 * quartos/arquivos), alocações quando chegam os quartos, e os arquivos de outra
 * expedição referenciados pelos PASSAGEIROS (foto/passaporte) + os links das fotos
 * correm em paralelo com os requisitos. Resultado igual ao de antes.
 */
export async function carregarAba(expId: string): Promise<DadosAba> {
  const pPax = lerTudo<PassageiroRow>("passageiros", (q) => q.eq("expedicao_id", expId));
  const pArquivos = lerTudo<ArquivoRow>("arquivos", (q) => q.eq("expedicao_id", expId));
  const pQuartos = lerTudo<QuartoRow>("quartos", (q) => q.eq("expedicao_id", expId));
  const pGrupos = lerTudo<GrupoExpedicaoRow>("grupos_expedicao", (q) => q.eq("expedicao_id", expId));
  const pRequisitos = pPax.then((pax) => lerPorIds<PassageiroRequisitoRow>("passageiro_requisitos", "passageiro_id", pax.map((p) => p.id)));
  const pAlocacoes = pQuartos.then((quartos) => lerPorIds<AlocacaoQuartoRow>("passageiro_quarto", "quarto_id", quartos.map((q) => q.id)));
  // Arquivos referenciados que moram em outra expedição (passaporte/foto propagam entre reservas).
  const faltandoEm = (ids: (string | null | undefined)[], conhecidos: Set<string>) =>
    [...new Set(ids.filter((x): x is string => !!x && !conhecidos.has(x)))];
  const pDosPax = Promise.all([pPax, pArquivos]).then(async ([pax, arquivos]) => {
    const faltando = faltandoEm(pax.flatMap((p) => [p.foto_arquivo_id, p.passaporte_arquivo_id]), new Set(arquivos.map((a) => a.id)));
    const extras = faltando.length ? await lerPorIds<ArquivoRow>("arquivos", "id", faltando) : [];
    const fotos = await urlsAssinadas([...arquivos, ...extras].filter((a) => pax.some((p) => p.foto_arquivo_id === a.id)));
    return { faltando, extras, fotos };
  });
  // Promise.all espera tudo e não deixa erro "solto" em nenhuma das promessas.
  const [pax, arquivos, quartos, grupos, requisitos, alocacoes, dosPax] = await Promise.all([pPax, pArquivos, pQuartos, pGrupos, pRequisitos, pAlocacoes, pDosPax]);
  const jaPedidos = new Set([...arquivos.map((a) => a.id), ...dosPax.faltando]);
  const faltandoReq = faltandoEm(requisitos.map((r) => r.arquivo_id), jaPedidos);
  const extrasReq = faltandoReq.length ? await lerPorIds<ArquivoRow>("arquivos", "id", faltandoReq) : [];
  arquivos.push(...dosPax.extras, ...extrasReq);
  return { pax, requisitos, arquivos, quartos, alocacoes, grupos: grupos.sort((a, b) => a.ordem - b.ordem), fotos: dosPax.fotos };
}

async function urlsAssinadas(arqs: ArquivoRow[]): Promise<Record<string, string>> {
  if (!arqs.length) return {};
  const { data } = await supabase.storage.from("arquivos-expedicoes").createSignedUrls(arqs.map((a) => a.storage_path), 3600);
  const out: Record<string, string> = {};
  (data ?? []).forEach((d, i) => { if (d.signedUrl) out[arqs[i].id] = d.signedUrl; });
  return out;
}

export function prontidaoDe(exp: ExpedicaoRow, pax: PassageiroRow[], requisitos: PassageiroRequisitoRow[]) {
  const porPax = new Map<string, PassageiroRequisitoRow[]>();
  for (const r of requisitos) { const a = porPax.get(r.passageiro_id); if (a) a.push(r); else porPax.set(r.passageiro_id, [r]); }
  const out = new Map<string, ResultadoProntidao>();
  for (const p of pax) {
    if (p.status_reserva === "Cancelado") continue;
    out.set(p.id, avaliarProntidao({ passageiro: p, expedicao: exp, destino: exp.destino, requisitos: porPax.get(p.id) ?? [] }));
  }
  return { porPax, resultado: out };
}

/** Regra do app antigo (PassageirosTabela L790-799). 03/11: mora em lib/inscricaoPax.ts (lógica pura, testada). */
export { preencheuFormulario } from "../lib/inscricaoPax";

/** Inscrições do formulário público desta expedição (pendentes e recusadas) — pro selo no nome do passageiro. */
export async function lerInscricoesDaExpedicao(expId: string): Promise<InscricaoPendenteRow[]> {
  const { data, error } = await supabase.from("inscricoes_pendentes")
    .select("id,cpf,status,expedicao_id,nome_completo,created_at").eq("expedicao_id", expId).limit(1000);
  if (error) throw new Error(traduzirErro(error.message));
  return (data ?? []) as InscricaoPendenteRow[];
}

// ── Quartos ─────────────────────────────────────────────────────────────────
export type Trecho = { chave: string; hotel: string; checkIn: string; quartos: QuartoRow[] };

/** Trechos de hospedagem = hotel + check-in + check-out (+ extensão), em ordem de check-in. */
export function trechosDe(quartos: QuartoRow[]): Trecho[] {
  const m = new Map<string, Trecho>();
  for (const q of quartos) {
    const chave = `${(q.hotel_cidade ?? "").trim()}|${(q.check_in ?? "").slice(0, 10)}|${(q.check_out ?? "").slice(0, 10)}|${q.extensao_id ?? ""}`;
    const t = m.get(chave) ?? { chave, hotel: (q.hotel_cidade ?? "").trim() || "Hotel", checkIn: (q.check_in ?? "").slice(0, 10), quartos: [] };
    t.quartos.push(q);
    m.set(chave, t);
  }
  const lista = [...m.values()].sort((a, b) => (a.checkIn || "9999").localeCompare(b.checkIn || "9999"));
  for (const t of lista) t.quartos.sort((a, b) => a.numero.localeCompare(b.numero, "pt-BR", { numeric: true }));
  return lista;
}
export const capacidade = (tipo: string) => CAPACIDADE_QUARTO[tipo] ?? 1;

/** Põe o pax num quarto do trecho (tira dos outros quartos do MESMO trecho). Vazio = tira do trecho. */
export async function alocarNoTrecho(paxId: string, trecho: Trecho, quartoId: string | null) {
  const doTrecho = trecho.quartos.map((q) => q.id);
  const del = await supabase.from("passageiro_quarto").delete().eq("passageiro_id", paxId).in("quarto_id", doTrecho).select("passageiro_id, quarto_id");
  if (del.error) throw new Error(traduzirErro(del.error.message));
  if (!quartoId) return;
  const ins = await supabase.from("passageiro_quarto").insert({ passageiro_id: paxId, quarto_id: quartoId });
  if (ins.error) {
    // 08/12: o quarto novo foi recusado (cheio, "viajam juntos"…) — devolve o quarto que a pessoa tinha,
    // senão ela ficava sem quarto nenhum.
    const antes = (del.data ?? []) as { passageiro_id: string; quarto_id: string }[];
    if (antes.length) await supabase.from("passageiro_quarto").insert(antes);
    throw new Error(traduzirErro(ins.error.message));
  }
}

// ── Escrita (RPCs da 0166/0167) ─────────────────────────────────────────────
async function rpc<T = unknown>(nome: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(nome, args);
  if (error) throw new Error(traduzirErro(error.message));
  return data as T;
}

/** Salva campos do passageiro; os PESSOAIS vão pra todas as reservas da pessoa. */
export const atualizarPassageiro = (id: string, patch: Partial<PassageiroRow>) => rpc("exp_atualizar_passageiro", { p_id: id, p_patch: patch });
/** Aéreo próprio é da RESERVA (não propaga) e fica fora do exp_atualizar_passageiro: grava direto. */
export async function salvarAereoProprio(id: string, valor: boolean) {
  erroOuDados(await supabase.from("passageiros").update({ aereo_proprio: valor }).eq("id", id));
}
export const adicionarExistente = (expId: string, refId: string) => rpc<string>("exp_adicionar_existente", { p_expedicao: expId, p_ref: refId });
export const importarPassageiros = (expId: string, linhas: unknown[]) =>
  rpc<{ inseridos: number; ignorados: number }>("exp_importar_passageiros", { p_expedicao: expId, p_linhas: linhas });
export const moverPassageiro = (paxId: string, novaExp: string) => rpc("exp_mover_passageiro", { p_pax: paxId, p_nova: novaExp });
export const removerPassageiro = (paxId: string) => rpc<"apagado" | "avulso">("exp_remover_passageiro", { p_pax: paxId });
export const gerarRequisitos = (expId: string) => rpc<number>("exp_gerar_requisitos", { p_expedicao: expId });
export const espalharVacina = (cpf: string | null, cert: string | null) => rpc<number>("exp_espalhar_vacina", { p_cpf: cpf ?? "", p_cert: cert });
/** Vacina universal (0456): espelha arquivo/status/validade do slot "Vacina" salvo nas outras linhas da pessoa (menos Dispensado). */
export const propagarVacina = (reqId: string, campos: string[]) => campos.length ? rpc<number>("exp_propagar_vacina", { p_requisito: reqId, p_campos: campos }) : Promise.resolve(0);
// G1/G2: usa as funções da aba Divisões (src/expedicoes/divisoes/dados.ts — migração 0169).
export { ativarDivisao, removerDivisao, definirGrupoDoPax, souAdmin, usaDivisao } from "../divisoes/dados";

export async function criarPassageiro(row: Partial<PassageiroRow> & { expedicao_id: string; nome_completo: string }): Promise<string> {
  const { data, error } = await supabase.from("passageiros").insert(row).select("id").single();
  if (error) {
    if (/ux_passageiros_expedicao_cpf/.test(error.message)) throw new Error("Já existe um passageiro com este CPF nesta expedição.");
    throw new Error(traduzirErro(error.message));
  }
  return (data as { id: string }).id;
}

/** Atualiza um requisito de uma vez (o antigo mandava 1 campo por chamada). */
export async function salvarRequisito(id: string, patch: Partial<PassageiroRequisitoRow>) {
  const final: Partial<PassageiroRequisitoRow> = { ...patch };
  if (patch.status && (["Aprovado", "Reprovado", "Dispensado"] as StatusRequisito[]).includes(patch.status)) final.verificado_em = new Date().toISOString();
  erroOuDados(await supabase.from("passageiro_requisitos").update(final).eq("id", id));
}

/** Cria a instância de um requisito do catálogo sob demanda (o trigger normalmente já criou). */
export async function criarInstancia(paxId: string, tpl: { tipo: string; descricao: string; obrigatoriedade: string; bloqueia_embarque: boolean; observacoes?: string | null }): Promise<PassageiroRequisitoRow> {
  const { data: ja } = await supabase.from("passageiro_requisitos").select("*").eq("passageiro_id", paxId).eq("tipo", tpl.tipo).maybeSingle();
  if (ja) return ja as PassageiroRequisitoRow;
  return erroOuDados(await supabase.from("passageiro_requisitos").insert({
    passageiro_id: paxId, tipo: tpl.tipo, descricao: tpl.descricao, status: "Pendente",
    obrigatoriedade: tpl.obrigatoriedade, bloqueia_embarque: tpl.bloqueia_embarque, observacoes: tpl.observacoes ?? null,
  }).select("*").single()) as PassageiroRequisitoRow;
}

// ── Arquivos (antes /api/arquivos/*) ────────────────────────────────────────
function nomeSeguro(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

/** Sobe um arquivo do passageiro (imagem é comprimida) e cria a linha em `arquivos`. Devolve o id. */
export async function enviarArquivo(f: File, o: { expedicaoId: string; passageiroId: string; categoria: CategoriaArquivo; descricao?: string }): Promise<ArquivoRow> {
  const file = await comprimirImagem(f);
  if (file.size === 0) throw new Error("Arquivo vazio.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("Arquivo maior que 15 MB.");
  if (file.type && !(MIME_ARQUIVO_PERMITIDOS as readonly string[]).includes(file.type)) throw new Error("Tipo de arquivo não aceito (use PDF, imagem ou Office).");
  const path = `${o.expedicaoId}/passageiros/${o.passageiroId}/${nomeSeguro(o.categoria)}/${crypto.randomUUID()}-${nomeSeguro(f.name)}`;
  const up = await supabase.storage.from("arquivos-expedicoes").upload(path, file, { contentType: file.type || undefined });
  if (up.error) throw new Error(traduzirErro(up.error.message));
  const { data, error } = await supabase.from("arquivos").insert({
    expedicao_id: o.expedicaoId, passageiro_id: o.passageiroId, categoria: o.categoria, nome: f.name,
    descricao: o.descricao ?? null, mime: file.type || null, tamanho_bytes: file.size, storage_path: path,
  }).select("*").single();
  if (error) {
    await supabase.storage.from("arquivos-expedicoes").remove([path]);
    throw new Error(traduzirErro(error.message));
  }
  return data as ArquivoRow;
}

export async function apagarArquivo(a: ArquivoRow) {
  erroOuDados(await supabase.from("arquivos").delete().eq("id", a.id));
  await supabase.storage.from("arquivos-expedicoes").remove([a.storage_path]);
}

export async function urlArquivo(a: ArquivoRow, baixar = false): Promise<string> {
  const { data, error } = await supabase.storage.from("arquivos-expedicoes").createSignedUrl(a.storage_path, 300, baixar ? { download: a.nome } : undefined);
  if (error || !data) throw new Error(error?.message ?? "Não foi possível abrir o arquivo.");
  return data.signedUrl;
}

export async function arquivoPorId(id: string): Promise<ArquivoRow | null> {
  return erroOuDados(await supabase.from("arquivos").select("*").eq("id", id).maybeSingle()) as ArquivoRow | null;
}

// ── Extensões e passeios opcionais ──────────────────────────────────────────
export type ItemCompra = { id: string; titulo: string; detalhe: string | null; marcado: boolean };

export async function extensoesDoPax(expId: string, paxId: string): Promise<ItemCompra[]> {
  const [ext, marc] = await Promise.all([
    lerTudo<{ id: string; nome: string; descricao: string | null }>("extensoes", (q) => q.eq("expedicao_id", expId), "id, nome, descricao"),
    lerTudo<{ extensao_id: string }>("passageiro_extensao", (q) => q.eq("passageiro_id", paxId), "id, extensao_id"),
  ]);
  const set = new Set(marc.map((m) => m.extensao_id));
  return ext.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((e) => ({ id: e.id, titulo: e.nome, detalhe: e.descricao, marcado: set.has(e.id) }));
}

export async function marcarExtensao(paxId: string, extId: string, marcar: boolean) {
  if (marcar) erroOuDados(await supabase.from("passageiro_extensao").upsert({ passageiro_id: paxId, extensao_id: extId }, { onConflict: "passageiro_id,extensao_id", ignoreDuplicates: true }));
  else erroOuDados(await supabase.from("passageiro_extensao").delete().eq("passageiro_id", paxId).eq("extensao_id", extId));
  // 10/12 (0522): extensão com pacote personalizado → quem passou a contratar entra no pacote.
  if (marcar) await supabase.rpc("exp_extensao_sincronizar", { p_extensao: extId });
}

// ── Extensão → pacote personalizado (10/12, 0522) ───────────────────────────
export type ExtensaoDoPax = {
  id: string; nome: string; descricao: string | null; marcado: boolean;
  de: string | null; ate: string | null; viagemId: string | null; quantos: number;
};

export async function extensoesComPacote(expId: string, paxId: string): Promise<ExtensaoDoPax[]> {
  const ext = await lerTudo<{ id: string; nome: string; descricao: string | null; ordem: number }>("extensoes", (q) => q.eq("expedicao_id", expId), "id, nome, descricao, ordem");
  if (!ext.length) return [];
  const ids = ext.map((e) => e.id);
  const [marc, pac] = await Promise.all([
    lerTudo<{ extensao_id: string; passageiro_id: string }>("passageiro_extensao", (q) => q.in("extensao_id", ids), "id, extensao_id, passageiro_id"),
    lerTudo<{ extensao_id: string; viagem_id: string | null; data_inicio: string | null; data_fim: string | null }>("extensao_pacote", (q) => q.in("extensao_id", ids), "extensao_id, viagem_id, data_inicio, data_fim", "extensao_id"),
  ]);
  const pm = new Map(pac.map((p) => [p.extensao_id, p]));
  return ext.sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, "pt-BR")).map((e) => {
    const p = pm.get(e.id);
    const doExt = marc.filter((m) => m.extensao_id === e.id);
    return { id: e.id, nome: e.nome, descricao: e.descricao, marcado: doExt.some((m) => m.passageiro_id === paxId),
      de: p?.data_inicio ?? null, ate: p?.data_fim ?? null, viagemId: p?.viagem_id ?? null, quantos: doExt.length };
  });
}

/** Cria (ou reaproveita) a extensão, marca o passageiro e garante o pacote personalizado ligado. */
export async function estenderViagem(o: { paxId: string; extensaoId?: string | null; nome?: string; de?: string | null; ate?: string | null; descricao?: string | null }) {
  const { data, error } = await supabase.rpc("exp_extensao_estender", {
    p_pax: o.paxId, p_extensao: o.extensaoId ?? null, p_nome: o.nome ?? null,
    p_de: o.de || null, p_ate: o.ate || null, p_descricao: o.descricao ?? null,
  });
  if (error) throw new Error(traduzirErro(error.message));
  return data as { extensao_id: string; viagem_id: string; sem_cliente: boolean };
}

/** Quem está em alguma extensão desta expedição (selo na lista/Rooming). paxId → nomes das extensões. */
export async function extensoesPorPax(expId: string): Promise<Map<string, string[]>> {
  const ext = await lerTudo<{ id: string; nome: string }>("extensoes", (q) => q.eq("expedicao_id", expId), "id, nome");
  const m = new Map<string, string[]>();
  if (!ext.length) return m;
  const nome = new Map(ext.map((e) => [e.id, e.nome]));
  const marc = await lerTudo<{ extensao_id: string; passageiro_id: string }>("passageiro_extensao", (q) => q.in("extensao_id", ext.map((e) => e.id)), "id, extensao_id, passageiro_id");
  for (const x of marc) m.set(x.passageiro_id, [...(m.get(x.passageiro_id) ?? []), nome.get(x.extensao_id) ?? "extensão"]);
  return m;
}

export async function passeiosDoPax(expId: string, paxId: string): Promise<ItemCompra[]> {
  const [ps, dias, comp] = await Promise.all([
    lerTudo<{ id: string; titulo: string | null; roteiro_dia_id: string }>("passeios_opcionais", (q) => q.eq("expedicao_id", expId), "id, titulo, roteiro_dia_id"),
    lerTudo<{ id: string; dia: number; titulo: string | null }>("roteiro_dias", (q) => q.eq("expedicao_id", expId), "id, dia, titulo"),
    lerTudo<{ passeio_opcional_id: string }>("passeio_opcional_compras", (q) => q.eq("passageiro_id", paxId), "id, passeio_opcional_id"),
  ]);
  const dia = new Map(dias.map((d) => [d.id, d]));
  const set = new Set(comp.map((c) => c.passeio_opcional_id));
  return ps
    .map((p) => ({ p, d: dia.get(p.roteiro_dia_id) }))
    .sort((a, b) => (a.d?.dia ?? 0) - (b.d?.dia ?? 0) || (a.p.titulo ?? "").localeCompare(b.p.titulo ?? "", "pt-BR"))
    .map(({ p, d }) => ({ id: p.id, titulo: p.titulo || "Passeio opcional", detalhe: d ? `Dia ${d.dia}${d.titulo ? ` · ${d.titulo}` : ""}` : null, marcado: set.has(p.id) }));
}

export async function marcarPasseio(paxId: string, passeioId: string, marcar: boolean) {
  if (marcar) erroOuDados(await supabase.from("passeio_opcional_compras").upsert({ passageiro_id: paxId, passeio_opcional_id: passeioId }, { onConflict: "passageiro_id,passeio_opcional_id", ignoreDuplicates: true }));
  else erroOuDados(await supabase.from("passeio_opcional_compras").delete().eq("passageiro_id", paxId).eq("passeio_opcional_id", passeioId));
}

// ── Integrações (rota /api/expedicoes do QS) ────────────────────────────────

/** POST /api/expedicoes?acao=… com o token da sessão. Devolve o JSON ou lança o erro em português. */
export async function chamarRotaExpedicoes<T = Record<string, unknown>>(acao: string, corpo: Record<string, unknown> = {}): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sessão expirada. Entre de novo.");
  const res = await fetch(`/api/expedicoes?acao=${encodeURIComponent(acao)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify(corpo),
  });
  let json: (T & { ok?: boolean; error?: string }) | null = null;
  try { json = await res.json(); } catch { /* resposta vazia */ }
  if (!res.ok || !json?.ok) throw new Error(json?.error || `Falha (${res.status})`);
  return json;
}

export type ResultadoSyncBitrix = {
  coluna: string; negocios: number; criados: number; atualizados: number; limite?: boolean;
  sem_grupo: { deal: string; nome: string }[]; erros: { deal: string; erro: string }[];
  /** 05/11: avulsos que entraram pelo nº do negócio (já somados em "criados") e negócios pulados (sem contato/sem nome). */
  anexados?: number; pulados?: { deal: string; nome: string; motivo: string }[];
};

/**
 * "Atualizar do Bitrix" (app antigo: bitrix-sync-actions.ts, que passava pelo n8n).
 * Agora o servidor do QS fala direto com o Bitrix: puxa os negócios da coluna desta
 * expedição e já devolve quantos passageiros criou/atualizou.
 */
export const sincronizarDoBitrix = (expId: string) =>
  chamarRotaExpedicoes<ResultadoSyncBitrix>("sincronizar-bitrix", { expedicao_id: expId });

/** Frase curta pro aviso da tela. */
export function resumoSyncBitrix(r: ResultadoSyncBitrix): string {
  const partes = [`${r.negocios} negócio(s) na coluna do Bitrix`, `${r.criados} novo(s)`, `${r.atualizados} conferido(s)`];
  if (r.sem_grupo?.length) {
    const nomes = r.sem_grupo.slice(0, 5).map((x) => x.nome || x.deal).join(", ");
    partes.push(`${r.sem_grupo.length} sem grupo definido (a coluna é de mais de uma expedição — adicione pela tela): ${nomes}${r.sem_grupo.length > 5 ? "…" : ""}`);
  }
  if (r.anexados) partes.push(`${r.anexados} estava(m) avulso(s) e entrou(aram) na expedição`);
  if (r.pulados?.length) partes.push(`${r.pulados.length} negócio(s) sem contato/nome no Bitrix (pulados)`);
  if (r.erros?.length) partes.push(`${r.erros.length} com erro`);
  if (r.limite) partes.push("parou em 500 negócios");
  return partes.join(" · ");
}
