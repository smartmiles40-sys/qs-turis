// pix-verificar (13/12/2026, v4): tela Pix do Financeiro - STFV (só membros). Usa a regra única de casamento.ts.
// POST {acao:"confirmar", pix_id, transacao_id}: escolha manual de um caso "conferir".
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { casar } from "./casamento.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data: membro } = await sb.rpc("stfv_membro");
  if (membro !== true) return json({ erro: "sem acesso" }, 403);
  const corpo = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (corpo.acao === "confirmar") {
    const { data: p } = await sb.from("stfv_pix_cobrancas").select("*").eq("id", corpo.pix_id).single();
    const c = p?.candidato as { transacao_id: string; data: string; pagador: string | null } | null;
    if (!p || !c || c.transacao_id !== String(corpo.transacao_id)) return json({ erro: "Pagamento não encontrado para este Pix." }, 400);
    const { error } = await sb.from("stfv_pix_cobrancas").update({ status: "recebido", identificado_por: "manual", recebido_em: c.data, transacao_banco_id: c.transacao_id, pagador_nome: c.pagador, candidato: null }).eq("id", p.id);
    if (error) return json({ erro: error.message }, 500);
    await sb.from("stfv_pix_cobrancas").update({ status: "pendente", candidato: null }).eq("status", "conferir").neq("id", p.id).contains("candidato", { transacao_id: c.transacao_id });
    return json({ ok: true });
  }
  try { return json(await casar(sb)); } catch (e) { return json({ erro: e instanceof Error ? e.message : String(e) }, 502); }
});
