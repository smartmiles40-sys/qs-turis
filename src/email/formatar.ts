// src/email/formatar.ts — funções puras da caixa de e-mail (datas, assunto, citação, endereços).
import type { Endereco } from "./api";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/** Data curta da lista: hora se hoje, "12 dez" se este ano, "12/12/2025" se outro ano. */
export function dataCurta(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === agora.toDateString()) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  if (d.getFullYear() === agora.getFullYear()) return `${d.getDate()} ${MESES[d.getMonth()]}`;
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

/** Data completa do leitor: "12 de dez. de 2026, 14:05". */
export function dataLonga(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** "Re: assunto" sem empilhar "Re: Re:" (aceita RE/Res/Enc/Fwd na frente). */
export function assuntoComPrefixo(prefixo: "Re" | "Enc", assunto: string | null | undefined): string {
  const base = (assunto ?? "").trim();
  const re = prefixo === "Re" ? /^(re|res)\s*:\s*/i : /^(enc|fwd?|encaminhado)\s*:\s*/i;
  let limpo = base;
  while (re.test(limpo)) limpo = limpo.replace(re, "");
  return `${prefixo}: ${limpo || "(sem assunto)"}`;
}

/** Cita o texto original com "> " em cada linha. */
export function citar(texto: string, quando: string, nome: string): string {
  const linhas = (texto ?? "").replace(/\r\n/g, "\n").split("\n").map((l) => `> ${l}`);
  return `\n\nEm ${dataLonga(quando)}, ${nome} escreveu:\n${linhas.join("\n")}`;
}

/** Bloco do e-mail encaminhado. */
export function encaminhado(texto: string, d: { de: string; data: string; assunto: string; para: string }): string {
  return `\n\n---------- Mensagem encaminhada ----------\nDe: ${d.de}\nData: ${dataLonga(d.data)}\nAssunto: ${d.assunto}\nPara: ${d.para}\n\n${texto ?? ""}`;
}

/** HTML → texto simples (para citar quando só tem HTML). Usa DOMParser: não executa nada. */
export function htmlParaTexto(html: string): string {
  try {
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script,style,head").forEach((n) => n.remove());
    doc.querySelectorAll("br").forEach((n) => n.replaceWith("\n"));
    doc.querySelectorAll("p,div,tr,li,h1,h2,h3,h4").forEach((n) => n.append("\n"));
    return (doc.body?.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return "";
  }
}

export const nomeDe = (e: Endereco) => (e.nome && e.nome.trim() ? e.nome.trim() : e.email);
export const listaEnderecos = (l: Endereco[] | null | undefined) => (l ?? []).map((e) => (e.nome ? `${e.nome} <${e.email}>` : e.email)).join(", ");

/** "a@x.com, b@y.com; c@z.com" → ["a@x.com","b@y.com","c@z.com"]. Aceita "Nome <email>". */
export function separarEnderecos(s: string): string[] {
  return s.split(/[,;\n]/).map((p) => {
    const m = p.match(/<([^>]+)>/);
    return (m ? m[1] : p).trim();
  }).filter(Boolean);
}

export const emailValido = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

/** Junta endereços sem repetir e sem os que devem sair (o próprio e-mail). */
export function semRepetir(emails: string[], tirar: string[]): string[] {
  const fora = new Set(tirar.map((e) => e.toLowerCase()));
  const vistos = new Set<string>();
  const r: string[] = [];
  for (const e of emails) {
    const k = e.trim().toLowerCase();
    if (!k || fora.has(k) || vistos.has(k)) continue;
    vistos.add(k); r.push(e.trim());
  }
  return r;
}

export function tamanhoLegivel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** Monta o documento do iframe: <base target="_blank"> no topo pra todo link abrir fora. */
export function documentoSeguro(html: string): string {
  const topo = '<base target="_blank"><meta charset="utf-8"><style>body{font-family:Arial,Helvetica,sans-serif;font-size:14px;margin:12px;word-wrap:break-word}img{max-width:100%;height:auto}</style>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + topo);
  return `<!doctype html><html><head>${topo}</head><body>${html}</body></html>`;
}
