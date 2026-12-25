// mp-link (24/12/2026): o link do Mercado Pago que o vendedor colou na venda → o pagamento dele.
// "depois de pago, a API consegue retornar que aquele link foi pago?" (Everton). O link é criado à mão no
// Mercado Pago (Link de pagamento, taxa menor); aqui só LEMOS com o token da conta (MP_ACCESS_TOKEN).
//   {acao:"ver", url} → { link:{valor, parcelas_max, titulo}, pagamento: null | {status, pago, valor, parcelas, taxa, liquido, data, id} }
// Só devolve números (nada de nome, e-mail ou documento de quem pagou). Quem chama: usuário LOGADO no Agente Pro.
// deno-lint-ignore-file no-explicit-any
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const API = "https://api.mercadopago.com";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;
const HOSTS = /(^|\.)(mercadopago\.com(\.br)?|mpago\.(la|li))$/i;

/** Segue o link curto (mpago.la/…) até achar o pref_id do Mercado Pago. Só segue domínios do Mercado Pago. */
async function prefDoLink(url: string): Promise<string | null> {
  let atual = url.trim();
  for (let i = 0; i < 6; i++) {
    let u: URL;
    try { u = new URL(atual); } catch { return null; }
    if (u.protocol !== "https:" || !HOSTS.test(u.hostname)) return null;
    const direto = u.searchParams.get("pref_id") ?? u.searchParams.get("preference-id") ?? u.searchParams.get("preference_id");
    if (direto) return direto;
    const r = await fetch(u.toString(), { redirect: "manual", headers: { "User-Agent": "Mozilla/5.0" } });
    const loc = r.headers.get("location");
    if (loc) { atual = new URL(loc, u).toString(); continue; }
    const html = await r.text().catch(() => "");
    const m = /pref(?:erence)?[_-]?id["'=:\s]+["']?([0-9]+-[0-9a-f-]{20,})/i.exec(html) ?? /\b([0-9]{6,}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i.exec(html);
    return m ? m[1] : null;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const token = req.headers.get("x-qs-token") ?? "";
  if (!token) return json({ erro: "Entre no Agente Pro de novo." }, 401);
  const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${token}` } });
  if (!u.ok) return json({ erro: "Sessão do Agente Pro expirada. Atualize a página." }, 401);
  const tok = (Deno.env.get("MP_ACCESS_TOKEN") ?? "").trim();
  if (!tok) return json({ erro: "Mercado Pago não está ligado no Financeiro." }, 500);
  const h = { Authorization: `Bearer ${tok}` };

  const corpo = await req.json().catch(() => ({}));
  if (corpo.acao !== "ver") return json({ erro: "acao: ver" }, 400);
  const pref = await prefDoLink(String(corpo.url ?? ""));
  if (!pref) return json({ erro: "Não reconheci esse link como um link de pagamento do Mercado Pago." }, 400);

  // O link é desta conta? (a preferência só abre com o token do dono)
  const rp = await fetch(`${API}/checkout/preferences/${encodeURIComponent(pref)}`, { headers: h });
  if (!rp.ok) return json({ erro: "Esse link não é da conta do Mercado Pago da Se Tu For (ou foi apagado)." }, 404);
  const p = await rp.json();
  const valor = r2((p.items ?? []).reduce((s: number, i: any) => s + Number(i.unit_price ?? 0) * Number(i.quantity ?? 1), 0));
  const link = { valor, parcelas_max: p.payment_methods?.installments ?? null, titulo: (p.items?.[0]?.title ?? "").slice(0, 80) };

  const rm = await fetch(`${API}/merchant_orders/search?preference_id=${encodeURIComponent(pref)}`, { headers: h });
  const mo = rm.ok ? await rm.json() : { elements: [] };
  const ids: number[] = (mo.elements ?? []).flatMap((o: any) => (o.payments ?? []).map((x: any) => x.id)).filter(Boolean);
  const pagamentos = [];
  for (const id of ids.slice(0, 5)) {
    const r = await fetch(`${API}/v1/payments/${id}`, { headers: h });
    if (!r.ok) continue;
    const x = await r.json();
    // Taxa = valor − líquido que cai (os fee_details vêm todos como "collector" mesmo quando o juro é do cliente).
    const valorPg = Number(x.transaction_amount ?? 0);
    const liquido = Number(x.transaction_details?.net_received_amount ?? valorPg);
    pagamentos.push({
      id: x.id, status: x.status, pago: x.status === "approved", valor: valorPg, parcelas: x.installments ?? 1,
      taxa: r2(valorPg - liquido), liquido,
      data: (x.date_approved ?? x.date_created ?? "").slice(0, 10), forma: x.payment_type_id,
    });
  }
  const pago = pagamentos.find((x) => x.pago) ?? null;
  return json({ link, pagamento: pago ?? pagamentos[0] ?? null });
});
