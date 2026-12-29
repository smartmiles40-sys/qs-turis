// cartao-virtual (Everton, 29/12/2026): a área pede, DENTRO DO CARD DA VENDA, um cartão virtual ao Financeiro
// para pagar fornecedor; o Financeiro cola o cartão gerado no banco; a área copia e usa. Fica registrado na venda
// qual cartão pagou o quê. Os dados ficam CRIPTOGRAFADOS (a chave só existe aqui, nunca no banco) e o banco apaga
// número, nome, validade e CVV 7 dias depois do pedido (cron stfv-pedidos-cartao-apagar); fica só o final.
//
// Áreas (x-qs-token, conferido no próprio Agente Pro):
//   {acao:"da_venda", qs_ref}                       -> pedidos da venda (sem os dados do cartão)
//   {acao:"pedir", qs_ref, qs_ref_nome?, setor, valor, fornecedor, finalidade?}
//   {acao:"ver", id}                                -> dados do cartão: só quem pediu, só liberado/usado, só até apagar
//   {acao:"copiou", id, campo}                      -> registra a cópia (numero|nome|validade|cvv)
//   {acao:"usei", id} · {acao:"cancelar", id}       -> só quem pediu (cancelar só enquanto aguarda)
// Financeiro (login do Financeiro, stfv_membro):
//   {acao:"liberar", id, numero, nome, validade, cvv} · {acao:"recusar", id, motivo}
// Servidor do Agente Pro (x-qs-servidor = QS_SERVIDOR_SECRET), a cada 5 min, para o aviso no sino:
//   {acao:"avisos"} -> pedidos liberados ou recusados pelo Financeiro nas últimas 24 h (sem dados do cartão)
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const txt = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const PUBLICO = "id, qs_ref, qs_ref_nome, qs_setor, qs_usuario, valor, fornecedor, finalidade, status, final, liberado_por, liberado_em, usado_por, usado_em, cancelado_por, cancelado_em, motivo, apagado_em, criado_em";
const CAMPOS_COPIA = new Set(["numero", "nome", "validade", "cvv"]);

// ── Criptografia: AES-GCM 256, chave derivada (HKDF) da chave de serviço do projeto. Vive 7 dias, então girar a
// chave de serviço só torna ilegível o que ainda não foi apagado — o Financeiro libera de novo.
let chave: Promise<CryptoKey> | null = null;
function chaveCartao() {
  chave ??= (async () => {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!), "HKDF", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("stfv-cartao-virtual"), info: new TextEncoder().encode("v1") },
      base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  })();
  return chave;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function cifrar(dados: object) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await chaveCartao(), new TextEncoder().encode(JSON.stringify(dados))));
  const tudo = new Uint8Array(iv.length + ct.length); tudo.set(iv); tudo.set(ct, iv.length);
  return `v1:${b64(tudo)}`;
}
async function decifrar(s: string) {
  const tudo = deB64(s.slice(3));
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: tudo.slice(0, 12) }, await chaveCartao(), tudo.slice(12));
  return JSON.parse(new TextDecoder().decode(pt)) as { numero: string; nome: string; validade: string; cvv: string };
}
async function mesmaSenha(a: string, b: string): Promise<boolean> {
  const h = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
function luhn(n: string) {
  let s = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    s += d;
  }
  return s % 10 === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const corpo = await req.json().catch(() => ({}));
  const log = (pedido_id: string, acao: string, quem: string) => sb.from("stfv_pedidos_cartao_log").insert({ pedido_id, acao, quem });
  const tokenQs = req.headers.get("x-qs-token") ?? "";

  // ───────────────────────── Servidor do Agente Pro (sino) ─────────────────────────
  const servidor = (req.headers.get("x-qs-servidor") ?? "").trim();
  if (servidor) {
    const segredo = (Deno.env.get("QS_SERVIDOR_SECRET") ?? "").trim();
    if (segredo.length < 32 || !(await mesmaSenha(servidor, segredo))) return json({ erro: "não autorizado" }, 401);
    if (corpo.acao !== "avisos") return json({ erro: "Ação desconhecida." }, 400);
    const desde = new Date(Date.now() - 24 * 3600_000).toISOString();
    const [lib, rec] = await Promise.all([
      sb.from("stfv_pedidos_cartao").select("id, qs_usuario, qs_setor, qs_ref, qs_ref_nome, valor, fornecedor, final, liberado_em").in("status", ["liberado", "usado"]).gte("liberado_em", desde).limit(200),
      sb.from("stfv_pedidos_cartao").select("id, qs_usuario, qs_setor, qs_ref, qs_ref_nome, valor, fornecedor, motivo, cancelado_por, cancelado_em").eq("status", "cancelado").gte("cancelado_em", desde).limit(200),
    ]);
    if (lib.error || rec.error) return json({ erro: (lib.error ?? rec.error)!.message }, 500);
    return json({
      liberados: lib.data ?? [],
      // Recusa do Financeiro (quem cancelou não foi quem pediu).
      recusados: (rec.data ?? []).filter((x) => x.cancelado_por !== x.qs_usuario).map(({ cancelado_por: _, ...x }) => x),
    });
  }

  // ───────────────────────── Financeiro ─────────────────────────
  if (!tokenQs) {
    const usr = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
    const { data: membro } = await usr.rpc("stfv_membro");
    if (membro !== true) return json({ erro: "sem acesso" }, 403);
    const { data: u } = await usr.auth.getUser();
    const quem = String(u.user?.email ?? "financeiro");
    const { data: p } = await sb.from("stfv_pedidos_cartao").select("id, status").eq("id", txt(corpo.id, 40)).maybeSingle();
    if (!p) return json({ erro: "Pedido não encontrado." }, 404);

    if (corpo.acao === "liberar") {
      if (p.status !== "aguardando" && p.status !== "liberado") return json({ erro: "Este pedido já foi usado ou cancelado." }, 400);
      const numero = String(corpo.numero ?? "").replace(/\D/g, "");
      if (numero.length < 13 || numero.length > 19 || !luhn(numero)) return json({ erro: "Número do cartão inválido: confira os dígitos." }, 400);
      const nome = txt(corpo.nome, 60).toUpperCase();
      if (nome.length < 3) return json({ erro: "Coloque o nome impresso no cartão." }, 400);
      const val = String(corpo.validade ?? "").replace(/\D/g, "");
      const mes = Number(val.slice(0, 2));
      if (!(val.length === 4 || val.length === 6) || mes < 1 || mes > 12) return json({ erro: "Validade no formato MM/AA." }, 400);
      const validade = `${val.slice(0, 2)}/${val.slice(-2)}`;
      const cvv = String(corpo.cvv ?? "").replace(/\D/g, "");
      if (cvv.length < 3 || cvv.length > 4) return json({ erro: "CVV tem 3 ou 4 números." }, 400);
      const { data, error } = await sb.from("stfv_pedidos_cartao").update({
        dados_cifrados: await cifrar({ numero, nome, validade, cvv }), final: numero.slice(-4), status: "liberado",
        liberado_por: quem, liberado_em: new Date().toISOString(), apagado_em: null,
      }).eq("id", p.id).select(PUBLICO).single();
      if (error) return json({ erro: error.message }, 500);
      await log(p.id, "liberado", quem);
      return json({ pedido: data });
    }
    if (corpo.acao === "recusar") {
      if (p.status === "usado") return json({ erro: "A área já usou este cartão." }, 400);
      const motivo = txt(corpo.motivo, 200);
      if (motivo.length < 3) return json({ erro: "Diga o motivo para a área." }, 400);
      const { data, error } = await sb.from("stfv_pedidos_cartao").update({ status: "cancelado", motivo, cancelado_por: quem, cancelado_em: new Date().toISOString(), dados_cifrados: null })
        .eq("id", p.id).select(PUBLICO).single();
      if (error) return json({ erro: error.message }, 500);
      await log(p.id, "cancelado", quem);
      return json({ pedido: data });
    }
    return json({ erro: "Ação desconhecida." }, 400);
  }

  // ───────────────────────── Áreas (Agente Pro) ─────────────────────────
  const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${tokenQs}` } });
  if (!u.ok) return json({ erro: "Sessão expirada. Atualize a página." }, 401);
  const email = String((await u.json())?.email ?? "");
  if (!email) return json({ erro: "Entre de novo." }, 401);

  if (corpo.acao === "da_venda") {
    const ref = txt(corpo.qs_ref, 100);
    if (!ref) return json({ erro: "Venda não informada." }, 400);
    const { data, error } = await sb.from("stfv_pedidos_cartao").select(PUBLICO).eq("qs_ref", ref).order("criado_em", { ascending: false }).limit(50);
    if (error) return json({ erro: error.message }, 500);
    return json({ pedidos: data ?? [], eu: email });
  }

  if (corpo.acao === "pedir") {
    const ref = txt(corpo.qs_ref, 100);
    if (!ref) return json({ erro: "Venda não informada." }, 400);
    const valor = Math.round(Number(corpo.valor) * 100) / 100;
    if (!(valor > 0) || valor > 1_000_000) return json({ erro: "Coloque o valor a pagar." }, 400);
    const fornecedor = txt(corpo.fornecedor, 120);
    if (fornecedor.length < 2) return json({ erro: "Coloque o fornecedor." }, 400);
    const { data, error } = await sb.from("stfv_pedidos_cartao").insert({
      qs_ref: ref, qs_ref_nome: txt(corpo.qs_ref_nome, 160) || null, qs_setor: txt(corpo.setor, 30) || null, qs_usuario: email,
      valor, fornecedor, finalidade: txt(corpo.finalidade, 200) || null,
    }).select(PUBLICO).single();
    if (error) return json({ erro: error.message }, 500);
    await log(data.id, "pedido", email);
    return json({ pedido: data });
  }

  const { data: p } = await sb.from("stfv_pedidos_cartao").select("id, status, qs_usuario, dados_cifrados").eq("id", txt(corpo.id, 40)).maybeSingle();
  if (!p) return json({ erro: "Pedido não encontrado." }, 404);
  if (p.qs_usuario !== email) return json({ erro: "Só quem pediu o cartão pode usar. Peça ao Financeiro se precisar." }, 403);

  if (corpo.acao === "ver") {
    if (p.status !== "liberado" && p.status !== "usado") return json({ erro: "O Financeiro ainda não liberou." }, 400);
    if (!p.dados_cifrados) return json({ erro: "Os dados deste cartão já foram apagados (7 dias)." }, 410);
    try { return json({ cartao: await decifrar(p.dados_cifrados) }); }
    catch { return json({ erro: "Não deu para abrir este cartão. Peça ao Financeiro para liberar de novo." }, 500); }
  }
  if (corpo.acao === "copiou") {
    const campo = txt(corpo.campo, 12);
    if (!CAMPOS_COPIA.has(campo)) return json({ erro: "Campo inválido." }, 400);
    await log(p.id, `copiou_${campo}`, email);
    return json({ ok: true });
  }
  if (corpo.acao === "usei") {
    if (p.status !== "liberado") return json({ erro: "Este cartão não está liberado." }, 400);
    const { data, error } = await sb.from("stfv_pedidos_cartao").update({ status: "usado", usado_por: email, usado_em: new Date().toISOString() }).eq("id", p.id).select(PUBLICO).single();
    if (error) return json({ erro: error.message }, 500);
    await log(p.id, "usado", email);
    return json({ pedido: data });
  }
  if (corpo.acao === "cancelar") {
    if (p.status !== "aguardando") return json({ erro: "O Financeiro já liberou: peça a ele para cancelar." }, 400);
    const { data, error } = await sb.from("stfv_pedidos_cartao").update({ status: "cancelado", cancelado_por: email, cancelado_em: new Date().toISOString() }).eq("id", p.id).select(PUBLICO).single();
    if (error) return json({ erro: error.message }, 500);
    await log(p.id, "cancelado", email);
    return json({ pedido: data });
  }
  return json({ erro: "Ação desconhecida." }, 400);
});
