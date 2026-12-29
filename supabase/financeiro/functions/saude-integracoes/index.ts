// saude-integracoes (29/12/2026): o Agente Pro pergunta, a cada 5 min, se as integrações do Financeiro respondem.
// Por quê: a Conta Simples recusou a chave em 24/12 e ninguém soube por 5 dias (Pix pago não era reconhecido).
// Quem chama: SÓ o servidor do Agente Pro (cabeçalho x-qs-servidor = secret QS_SERVIDOR_SECRET, o mesmo do pix-qs).
// O que faz: testa se cada serviço ACEITA a chave (sem ler extrato, saldo ou cliente) e devolve SÓ ok/falhou + horário.
//   contasimples -> pede o token de acesso (o mesmo passo que falhou em 24/12)
//   asaas        -> consulta 1 cliente (só o código de resposta é usado)
//   mercadopago  -> /users/me (só o código de resposta é usado)
//   pix          -> chave Pix configurada no Financeiro
// Nunca devolve valor, nome, saldo ou extrato.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
const limpa = (s: string | undefined) => (s ?? "").replace(/[\s\u200B"']/g, "");

async function mesmaSenha(a: string, b: string): Promise<boolean> {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

type Item = { ok: boolean | null; erro?: string | null; ultimo_ok?: string | null };

async function teste(fn: () => Promise<Response>, nome: string): Promise<Item> {
  try {
    const r = await fn();
    await r.body?.cancel().catch(() => undefined);
    if (r.ok) return { ok: true };
    if (r.status === 401 || r.status === 403) return { ok: false, erro: `${nome} recusou a chave (${r.status})` };
    if (r.status === 429) return { ok: null, erro: `${nome} limitou as consultas (429)` };
    return { ok: false, erro: `${nome} respondeu ${r.status}` };
  } catch (_e) {
    return { ok: false, erro: `${nome} não respondeu` };
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const segredo = (Deno.env.get("QS_SERVIDOR_SECRET") ?? "").trim();
  const veio = (req.headers.get("x-qs-servidor") ?? "").trim();
  if (segredo.length < 32 || !veio || !(await mesmaSenha(veio, segredo))) return json({ erro: "não autorizado" }, 401);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const T = 10_000;
  const csKey = limpa(Deno.env.get("CONTASIMPLES_API_KEY")), csSecret = limpa(Deno.env.get("CONTASIMPLES_API_SECRET"));
  const asaasKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();
  const mpTok = (Deno.env.get("MP_ACCESS_TOKEN") ?? "").trim();

  const [contasimples, asaas, mercadopago, cfg] = await Promise.all([
    csKey && csSecret
      ? teste(() => fetch("https://api.contasimples.com/oauth/v1/access-token", { method: "POST", headers: { Authorization: "Basic " + btoa(`${csKey}:${csSecret}`), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials", signal: AbortSignal.timeout(T) }), "Conta Simples")
      : Promise.resolve<Item>({ ok: false, erro: "faltam as chaves da Conta Simples" }),
    asaasKey
      ? teste(() => fetch("https://api.asaas.com/v3/customers?limit=1", { headers: { access_token: asaasKey, "User-Agent": "stfv-financeiro", Accept: "application/json" }, signal: AbortSignal.timeout(T) }), "Asaas")
      : Promise.resolve<Item>({ ok: false, erro: "falta a chave do Asaas" }),
    mpTok
      ? teste(() => fetch("https://api.mercadopago.com/users/me", { headers: { Authorization: `Bearer ${mpTok}` }, signal: AbortSignal.timeout(T) }), "Mercado Pago")
      : Promise.resolve<Item>({ ok: false, erro: "falta o token do Mercado Pago" }),
    sb.from("stfv_config").select("chave, valor").in("chave", ["pix_chave", "contasimples_ultima_sync", "asaas_ultima_sync"]),
  ]);
  const c = Object.fromEntries((cfg.data ?? []).map((r: { chave: string; valor: string }) => [r.chave, r.valor]));
  const em = (v: string | undefined) => { try { return v ? (JSON.parse(v)?.em ?? null) : null; } catch { return null; } };
  contasimples.ultimo_ok = em(c.contasimples_ultima_sync);
  asaas.ultimo_ok = em(c.asaas_ultima_sync);
  const pix: Item = cfg.error ? { ok: false, erro: "Financeiro sem leitura da configuração do Pix" } : c.pix_chave ? { ok: true } : { ok: false, erro: "chave Pix não configurada" };

  return json({ em: new Date().toISOString(), itens: { contasimples, asaas, mercadopago, pix } });
});
