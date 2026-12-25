// mp-taxas (24/12/2026): tabela de taxas do Mercado Pago (Link de pagamento, parcelado vendedor) para o
// simulador da venda no Agente Pro. As taxas ficam só no banco do Financeiro (stfv_taxas_mercadopago);
// o código do QS é público e não guarda nenhuma. Quem chama: usuário LOGADO no Agente Pro (x-qs-token).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const token = req.headers.get("x-qs-token") ?? "";
  if (!token) return json({ erro: "Entre no Agente Pro de novo." }, 401);
  const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${token}` } });
  if (!u.ok) return json({ erro: "Sessão do Agente Pro expirada. Atualize a página." }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data, error } = await sb.from("stfv_taxas_mercadopago").select("parcelas, taxa_venda, taxa_parcelamento").order("parcelas");
  if (error) return json({ erro: "Tabela de taxas indisponível." }, 500);
  return json({ taxas: (data ?? []).map((t) => ({ parcelas: t.parcelas, taxa_venda: Number(t.taxa_venda), taxa_parcelamento: Number(t.taxa_parcelamento) })) });
});
