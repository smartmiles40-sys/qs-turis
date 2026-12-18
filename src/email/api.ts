// src/email/api.ts — caixa de e-mail (18/12/2026; api/email.js + SQL 0541)
// Leitura da lista direto na tabela qs_email_mensagens (RLS: só as do próprio usuário).
// Tudo que fala com o servidor de e-mail (conectar, enviar, sincronizar…) passa por /api/rel-email-reservas?caixa=1 (teto de funções da Vercel).
import { supabase } from "@/lib/supabase";

export type Pasta = "entrada" | "enviados" | "lixeira";
export interface Endereco { nome?: string | null; email: string }
export interface AnexoInfo { nome: string; tipo: string; tamanho: number }
export interface Conta { email: string; status: "ok" | "erro"; erro?: string; ultimo_sync?: string }

/** Linha leve da lista (sem o corpo). */
export interface MensagemResumo {
  id: string;
  pasta: Pasta;
  de_nome: string | null;
  de_email: string | null;
  para: Endereco[] | null;
  cc: Endereco[] | null;
  assunto: string | null;
  data: string;
  trecho: string | null;
  lido: boolean;
  tem_anexo: boolean;
  anexos: AnexoInfo[] | null;
  message_id: string | null;
}
export interface Corpo { corpo_html: string | null; corpo_texto: string | null }

export interface AnexoEnvio { nome: string; tipo: string; base64: string }
export interface NovoEmail {
  para: string[]; cc: string[]; assunto: string; texto: string; html?: string;
  responder_a?: string; anexos: AnexoEnvio[];
}

export const LIMITE_ANEXOS = 3 * 1024 * 1024;
export const POR_PAGINA = 50;
const COLUNAS = "id,pasta,de_nome,de_email,para,cc,assunto,data,trecho,lido,tem_anexo,anexos,message_id";
export const MSG_FALTA_SQL = "Falta rodar o SQL 0541 (caixa de e-mail) no Supabase.";

async function chamar<T>(corpo: Record<string, unknown>, falha = "O servidor de e-mail não respondeu. Tente de novo."): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const r = await fetch("/api/rel-email-reservas?caixa=1", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(corpo),
  });
  const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !j) throw new Error(j?.error || falha);
  return j;
}

export const buscarConta = () => chamar<{ conta: Conta | null }>({ acao: "conta" }).then((r) => r.conta);
export const conectar = (email: string, senha: string) =>
  chamar<{ conta: Conta }>({ acao: "conectar", email, senha }, "Não consegui conectar o e-mail.").then((r) => r.conta);
export const desconectar = () => chamar<{ ok: true }>({ acao: "desconectar" });
export const sincronizar = () => chamar<{ novos: number }>({ acao: "sincronizar" }, "Não consegui buscar e-mails novos.");
export const enviar = (e: NovoEmail) => chamar<{ ok: true }>({ acao: "enviar", ...e }, "O e-mail não foi enviado. Tente de novo.");
export const marcar = (ids: string[], lido: boolean) => chamar<{ ok: true }>({ acao: "marcar", ids, lido });
export const apagar = (ids: string[]) => chamar<{ ok: true }>({ acao: "apagar", ids }, "Não consegui apagar.");
export const baixarAnexo = (id: string, indice: number) =>
  chamar<AnexoEnvio>({ acao: "anexo", id, indice }, "Não consegui baixar o anexo.");

function erroDaTabela(e: { message?: string; code?: string }): Error {
  const m = e.message ?? "";
  if (e.code === "42P01" || e.code === "PGRST205" || /does not exist|não existe|could not find the table|relation/i.test(m)) return new Error(MSG_FALTA_SQL);
  return new Error("Os e-mails não carregaram. Tente de novo.");
}

/** Escapa caracteres que quebram o filtro .or() do PostgREST. */
const limparBusca = (s: string) => s.replace(/[,()*%\\"]/g, " ").trim();

export async function listar(pasta: Pasta, busca: string, pagina: number): Promise<MensagemResumo[]> {
  let q = supabase.from("qs_email_mensagens").select(COLUNAS).eq("pasta", pasta).order("data", { ascending: false });
  const b = limparBusca(busca);
  if (b) q = q.or(["assunto", "de_nome", "de_email", "trecho"].map((c) => `${c}.ilike."*${b}*"`).join(","));
  const { data, error } = await q.range(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA - 1);
  if (error) throw erroDaTabela(error);
  return (data ?? []) as unknown as MensagemResumo[];
}

export async function contarNaoLidos(): Promise<number> {
  const { count, error } = await supabase.from("qs_email_mensagens").select("id", { count: "exact", head: true }).eq("pasta", "entrada").eq("lido", false);
  if (error) return 0;
  return count ?? 0;
}

export async function buscarCorpo(id: string): Promise<Corpo> {
  const { data, error } = await supabase.from("qs_email_mensagens").select("corpo_html,corpo_texto").eq("id", id).maybeSingle();
  if (error) throw erroDaTabela(error);
  return (data as Corpo | null) ?? { corpo_html: null, corpo_texto: null };
}

/** Lê um arquivo do computador como base64 (sem o "data:…;base64,"). */
export function arquivoParaBase64(f: File): Promise<string> {
  return new Promise((ok, falhou) => {
    const r = new FileReader();
    r.onload = () => { const s = String(r.result ?? ""); ok(s.slice(s.indexOf(",") + 1)); };
    r.onerror = () => falhou(new Error(`Não consegui ler ${f.name}.`));
    r.readAsDataURL(f);
  });
}

/** Faz o navegador baixar um anexo que veio em base64. */
export function salvarBase64(a: AnexoEnvio) {
  const bin = atob(a.base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: a.tipo || "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url; link.download = a.nome || "anexo"; document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
