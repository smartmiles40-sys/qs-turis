// 24/12/2026: lê a tabela de taxas do Mercado Pago no Financeiro (função mp-taxas). Ver ./simuladorMp.
import { supabase } from "@/lib/supabase";
import type { TaxaMp } from "./simuladorMp";

const URL_TAXAS = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/mp-taxas";

let cache: TaxaMp[] | null = null;
export async function lerTaxasMp(): Promise<{ taxas?: TaxaMp[]; erro?: string }> {
  if (cache) return { taxas: cache };
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { erro: "Entre no Agente Pro de novo." };
  try {
    const r = await fetch(URL_TAXAS, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: "{}" });
    const j = (await r.json().catch(() => ({}))) as { taxas?: TaxaMp[]; erro?: string };
    if (!r.ok || !j.taxas) return { erro: j.erro ?? `Financeiro fora do ar (${r.status})` };
    cache = j.taxas;
    return { taxas: j.taxas };
  } catch (e) {
    return { erro: (e as Error).message };
  }
}

/** Simulação feita no Card (1º passo): guardada neste navegador para já vir pronta no "Lançar venda". */
export interface SimulacaoGuardada { liquido: number; parcelas: number }
const chave = (ref: string) => `qs:mp-sim:${ref}`;
export function guardarSimulacaoMp(ref: string, s: SimulacaoGuardada) {
  try { localStorage.setItem(chave(ref), JSON.stringify(s)); } catch { /* navegador sem armazenamento: segue sem guardar */ }
}
export function lerSimulacaoMp(ref: string | null | undefined): SimulacaoGuardada | null {
  if (!ref) return null;
  try {
    const j = JSON.parse(localStorage.getItem(chave(ref)) ?? "null") as SimulacaoGuardada | null;
    return j && j.liquido > 0 && j.parcelas >= 1 ? j : null;
  } catch { return null; }
}

// ── 24/12: o link colado → o pagamento dele (função mp-link, só leitura, sem dados de quem pagou) ──
const URL_LINK = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/mp-link";
export interface PagamentoMp { id: number; status: string; pago: boolean; valor: number; parcelas: number; taxa: number; liquido: number; data: string; forma?: string }
export interface SituacaoLinkMp { link: { valor: number; parcelas_max: number | null; titulo: string }; pagamento: PagamentoMp | null }
export async function verLinkMp(url: string): Promise<SituacaoLinkMp & { erro?: string } | { erro: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { erro: "Entre no Agente Pro de novo." };
  try {
    const r = await fetch(URL_LINK, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify({ acao: "ver", url }) });
    const j = (await r.json().catch(() => ({}))) as SituacaoLinkMp & { erro?: string };
    return r.ok ? j : { erro: j.erro ?? `Mercado Pago fora do ar (${r.status})` };
  } catch (e) {
    return { erro: (e as Error).message };
  }
}
export const ehLinkMp = (u: string | null | undefined) => /^https:\/\/([a-z0-9-]+\.)*(mercadopago\.com(\.br)?|mpago\.(la|li))\//i.test(u ?? "");
