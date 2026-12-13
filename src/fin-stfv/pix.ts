// src/fin-stfv/pix.ts
// -----------------------------------------------------------------------------
// Pix "copia e cola" no padrão do Banco Central (BR Code / EMV, Pix estático com
// valor e identificação). Gerado aqui, sem intermediário e sem taxa: o dinheiro
// cai direto na conta da chave. A identificação (txid) vai dentro do Pix para
// amarrar o pagamento à venda. Teste em 13/12/2026 com a Conta Simples.
// -----------------------------------------------------------------------------
import { fin, ok } from "./db";

const campo = (id: string, valor: string) => `${id}${String(valor.length).padStart(2, "0")}${valor}`;
const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido no fim do BR Code. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export interface DadosPix { chave: string; nome: string; cidade: string; valor: number; txid: string; mensagem?: string }

/** Monta o "copia e cola". txid: só letras e números, até 25. Mensagem: aparece para quem recebe (quando o banco mostra). */
export function brCode(d: DadosPix): string {
  const txid = d.txid.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  const nome = semAcento(d.nome).toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 25);
  const cidade = semAcento(d.cidade).toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 15);
  let conta = campo("00", "br.gov.bcb.pix") + campo("01", d.chave.trim());
  const msg = semAcento(d.mensagem ?? "").replace(/[^A-Za-z0-9 .\-/]/g, "");
  if (msg) conta += campo("02", msg.slice(0, Math.max(0, 99 - conta.length - 4)));
  const corpo = campo("00", "01") + campo("26", conta) + campo("52", "0000") + campo("53", "986")
    + campo("54", d.valor.toFixed(2)) + campo("58", "BR") + campo("59", nome) + campo("60", cidade)
    + campo("62", campo("05", txid)) + "6304";
  return corpo + crc16(corpo);
}

/** Identificação curta e única: STFV + 6 letras/números (sem 0/O/1/I para não confundir). */
export function novoTxid(prefixo = "STFV"): string {
  const alf = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(6));
  return prefixo + Array.from(r, (x) => alf[x % alf.length]).join("");
}

export async function configPix(): Promise<{ chave: string; nome: string; cidade: string }> {
  const linhas = ok(await fin.from("stfv_config").select("chave, valor").in("chave", ["pix_chave", "pix_nome", "pix_cidade"])) as { chave: string; valor: string }[];
  const m = Object.fromEntries(linhas.map((l) => [l.chave, l.valor]));
  return { chave: m.pix_chave ?? "", nome: m.pix_nome ?? "", cidade: m.pix_cidade ?? "" };
}

export interface PixCobranca {
  id: string; txid: string; valor: number; descricao: string | null; copia_e_cola: string; status: "pendente" | "conferir" | "recebido" | "expirado" | "cancelado";
  identificado_por: string | null; recebido_em: string | null; detalhe_banco: Record<string, unknown> | null; criado_em: string;
  cliente_nome: string | null; pagador_nome: string | null;
  candidato: { transacao_id: string; data: string; valor: number; pagador: string | null } | null;
}
/** Já existe Pix aguardando pagamento com o mesmo valor? (aviso ao gerar: valor repetido pode precisar de conferência). */
export async function pendentesMesmoValor(valor: number): Promise<number> {
  const r = ok(await fin.from("stfv_pix_cobrancas").select("id").eq("status", "pendente").eq("valor", valor)) as { id: string }[];
  return r.length;
}
export async function confirmarPix(pixId: string, transacaoId: string) {
  const { error } = await fin.functions.invoke("pix-verificar", { body: { acao: "confirmar", pix_id: pixId, transacao_id: transacaoId } });
  if (error) throw new Error(error.message);
}
export async function listarPix(): Promise<PixCobranca[]> {
  return (ok(await fin.from("stfv_pix_cobrancas").select("*").order("criado_em", { ascending: false }).limit(50)) as PixCobranca[]).map((p) => ({ ...p, valor: Number(p.valor) }));
}
export async function criarPix(valor: number, descricao: string, cliente = ""): Promise<PixCobranca> {
  const cfg = await configPix();
  if (!cfg.chave) throw new Error("Chave Pix não configurada.");
  const txid = novoTxid();
  const copia = brCode({ ...cfg, valor, txid, mensagem: `${txid} ${descricao}`.trim() });
  return ok(await fin.from("stfv_pix_cobrancas").insert({ txid, valor, descricao: descricao || null, cliente_nome: cliente.trim() || null, copia_e_cola: copia }).select("*").single()) as PixCobranca;
}
export async function verificarPix(): Promise<{ verificados: number; recebidos: { txid: string; por: string }[] }> {
  const { data, error } = await fin.functions.invoke("pix-verificar", { body: {} });
  if (error) {
    let msg = error.message;
    try { const ctx = (error as { context?: Response }).context; if (ctx) msg = (await ctx.json()).erro ?? msg; } catch { /* */ }
    throw new Error(msg);
  }
  return data;
}
