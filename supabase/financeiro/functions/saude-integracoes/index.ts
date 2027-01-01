// saude-integracoes (29/12/2026): o Agente Pro pergunta, a cada 5 min, se as integrações do Financeiro respondem.
// Por quê: a Conta Simples recusou a chave em 24/12 e ninguém soube por 5 dias (Pix pago não era reconhecido).
// Quem chama: SÓ o servidor do Agente Pro (cabeçalho x-qs-servidor = secret QS_SERVIDOR_SECRET, o mesmo do pix-qs).
// O que faz: testa se cada serviço ACEITA a chave (sem ler extrato, saldo ou cliente) e devolve SÓ ok/falhou + horário.
//   contasimples -> pede o token de acesso (o mesmo passo que falhou em 24/12)
//   asaas        -> consulta 1 cliente (só o código de resposta é usado)
//   mercadopago  -> /users/me (só o código de resposta é usado)
//   pix          -> chave Pix configurada no Financeiro
//   santander    -> (01/01/2027) token do extrato (mTLS) + a rotina santander-sync rodou na última 1h15
//   santander_pix-> token do Pix Santander (é por ele que o Agente Pro gera e reconhece o Pix)
// 01/01/2027 (Everton: "integrações que não podem falhar"): além da chave, confere se a ROTINA está rodando.
//   Conta Simples e Asaas rodam a cada 15 min; sem rodar há mais de 45 min (das 7h45 às 23h) = falhou.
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
const MIN = 60_000;

/** A rotina rodou a tempo? Só cobra no horário das rotinas (7h às 23h de Brasília, com folga de 45 min na largada). */
function rotinaEmDia(item: Item, ultimaEm: string | null, maxMin: number, nome: string, agora = Date.now()): Item {
  if (item.ok !== true) return item;
  const d = new Date(agora - 3 * 60 * MIN), h = d.getUTCHours() + d.getUTCMinutes() / 60;
  if (h < 7.75 || h >= 23) return item;
  const t = ultimaEm ? Date.parse(ultimaEm) : NaN;
  if (!Number.isFinite(t)) return { ...item, ok: false, erro: `${nome}: rotina nunca rodou` };
  if (agora - t > maxMin * MIN) {
    const b = new Date(t - 3 * 60 * MIN);
    return { ...item, ok: false, erro: `${nome}: rotina parada desde ${String(b.getUTCHours()).padStart(2, "0")}h${String(b.getUTCMinutes()).padStart(2, "0")}` };
  }
  return item;
}

/** Santander: só pede o token (mTLS). Nunca lê saldo nem extrato aqui. */
async function testeSantander(qual: "extrato" | "pix", T: number): Promise<Item> {
  const id = Deno.env.get("SANTANDER_CLIENT_ID") ?? "", secret = Deno.env.get("SANTANDER_CLIENT_SECRET") ?? "";
  const cert = Deno.env.get("SANTANDER_CERT_PEM") ?? "", key = Deno.env.get("SANTANDER_KEY_PEM") ?? "";
  if (!id || !secret || !cert || !key) return { ok: false, erro: "faltam as credenciais do Santander" };
  const nome = qual === "pix" ? "Santander Pix" : "Santander";
  let client: { close(): void } | null = null;
  try {
    // deno-lint-ignore no-explicit-any
    client = (Deno as any).createHttpClient({ cert, key, certChain: cert, privateKey: key });
    const form = new URLSearchParams({ client_id: id, client_secret: secret, grant_type: "client_credentials" });
    const url = qual === "pix" ? "https://trust-pix.santander.com.br/oauth/token?grant_type=client_credentials" : "https://trust-open.api.santander.com.br/auth/oauth/v2/token";
    return await teste(() => fetch(url, { method: "POST", client, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form, signal: AbortSignal.timeout(T) } as RequestInit), nome);
  } catch (_e) {
    return { ok: false, erro: `${nome}: certificado não carregou` };
  } finally {
    try { client?.close(); } catch { /* */ }
  }
}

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

  const [contasimples0, asaas0, mercadopago, cfg, santander0, santander_pix] = await Promise.all([
    csKey && csSecret
      ? teste(() => fetch("https://api.contasimples.com/oauth/v1/access-token", { method: "POST", headers: { Authorization: "Basic " + btoa(`${csKey}:${csSecret}`), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials", signal: AbortSignal.timeout(T) }), "Conta Simples")
      : Promise.resolve<Item>({ ok: false, erro: "faltam as chaves da Conta Simples" }),
    asaasKey
      ? teste(() => fetch("https://api.asaas.com/v3/customers?limit=1", { headers: { access_token: asaasKey, "User-Agent": "stfv-financeiro", Accept: "application/json" }, signal: AbortSignal.timeout(T) }), "Asaas")
      : Promise.resolve<Item>({ ok: false, erro: "falta a chave do Asaas" }),
    mpTok
      ? teste(() => fetch("https://api.mercadopago.com/users/me", { headers: { Authorization: `Bearer ${mpTok}` }, signal: AbortSignal.timeout(T) }), "Mercado Pago")
      : Promise.resolve<Item>({ ok: false, erro: "falta o token do Mercado Pago" }),
    sb.from("stfv_config").select("chave, valor").in("chave", ["pix_chave", "pix_banco", "contasimples_ultima_sync", "asaas_ultima_sync", "santander_ultima_sync", "santander_sync"]),
    testeSantander("extrato", T),
    testeSantander("pix", T),
  ]);
  const c = Object.fromEntries((cfg.data ?? []).map((r: { chave: string; valor: string }) => [r.chave, r.valor]));
  const em = (v: string | undefined) => { try { return v ? (JSON.parse(v)?.em ?? null) : null; } catch { return null; } };
  const contasimples = rotinaEmDia(contasimples0, em(c.contasimples_ultima_sync), 45, "Conta Simples");
  const asaas = rotinaEmDia(asaas0, em(c.asaas_ultima_sync), 45, "Asaas");
  // rotina do Santander roda a cada 30 min; só cobra se estiver ligada
  const santander = c.santander_sync === "ligado" ? rotinaEmDia(santander0, em(c.santander_ultima_sync), 75, "Santander") : santander0;
  contasimples.ultimo_ok = em(c.contasimples_ultima_sync);
  asaas.ultimo_ok = em(c.asaas_ultima_sync);
  santander.ultimo_ok = em(c.santander_ultima_sync);
  const pix: Item = cfg.error ? { ok: false, erro: "Financeiro sem leitura da configuração do Pix" } : c.pix_chave ? { ok: true } : { ok: false, erro: "chave Pix não configurada" };

  return json({ em: new Date().toISOString(), itens: { contasimples, asaas, mercadopago, pix, santander, santander_pix } });
});
