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
