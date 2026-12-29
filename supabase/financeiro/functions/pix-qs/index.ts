// pix-qs (13/12/2026): o QS (Comercial, Relacionamento, Operacional) gera e acompanha Pix SEM acesso ao financeiro.
// Quem chama:
//   - usuário LOGADO no QS (cabeçalho x-qs-token, conferido no próprio QS), ou
//   - o SERVIDOR do QS (cabeçalho x-qs-servidor = secret QS_SERVIDOR_SECRET, 16/12/2026) — Pix no dia do vencimento.
// Só duas ações, para os dois:
//   {acao:"gerar", valor, ref, setor, cliente, pessoas[], descricao, chave?, codigo?} -> cria o Pix (QR + copia e cola)
//        chave: se a mesma chave vier de novo, devolve o MESMO Pix (não cria outro).
//        v8 (23/12, Everton): cliente com NOME E SOBRENOME obrigatório (usuário do QS) e a mensagem do Pix leva
//        o código da venda + nome e sobrenome ("pra gente cruzar isso no sistema").
//   {acao:"status", ids?[], ref?}                                            -> situação dos Pix desse Card/venda
// O status roda o casamento com o extrato da Conta Simples no máximo 1x a cada 45 s (para todos).
// Chaves da Conta Simples e extrato ficam SÓ aqui (financeiro). O QS nunca vê saldo nem extrato.
// 29/12: casamento.ts só expira Pix depois de ler o extrato (Conta Simples fora do ar não "perde" Pix pago).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { brCode, casar, novoTxid } from "./casamento.ts";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const CAMPOS = "id, txid, valor, status, identificado_por, recebido_em, pagador_nome, criado_em, copia_e_cola, cliente_nome, qs_ref";
/** Nome e sobrenome: pelo menos duas palavras de 2+ letras. */
const palavras = (n: string) => n.trim().split(/\s+/).filter((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 2);

/** Compara a senha do servidor sem vazar tempo (compara os hashes). */
async function mesmaSenha(a: string, b: string): Promise<boolean> {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);

  let email: string;
  const servidor = req.headers.get("x-qs-servidor");
  if (servidor !== null) {
    // Servidor do QS: secret precisa existir (e ser longo) e bater. Errado, vazio ou sem secret -> 401.
    const segredo = (Deno.env.get("QS_SERVIDOR_SECRET") ?? "").trim();
    const veio = servidor.trim();
    if (segredo.length < 32 || !veio || !(await mesmaSenha(veio, segredo))) return json({ erro: "Servidor do QS não autorizado." }, 401);
    email = "servidor-qs";
  } else {
    const tokenQs = req.headers.get("x-qs-token") ?? "";
    if (!tokenQs) return json({ erro: "Entre no QS de novo." }, 401);
    const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${tokenQs}` } });
    if (!u.ok) return json({ erro: "Sessão do QS expirada. Atualize a página." }, 401);
    const usuario = await u.json();
    email = String(usuario?.email ?? "");
  }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const corpo = await req.json().catch(() => ({}));

  if (corpo.acao === "gerar") {
    const chave = corpo.chave == null ? "" : String(corpo.chave).trim().slice(0, 200);
    const jaFeito = async () => {
      const { data } = await sb.from("stfv_pix_cobrancas").select(CAMPOS).eq("origem", "qs").eq("qs_chave", chave).limit(1);
      return data?.[0] ?? null;
    };
    if (chave) { const antes = await jaFeito(); if (antes) return json({ pix: antes }); }
    const valor = Math.round(Number(corpo.valor) * 100) / 100;
    if (!(valor > 0) || valor > 1_000_000) return json({ erro: "Valor inválido." }, 400);
    const ref = String(corpo.ref ?? "").slice(0, 100);
    if (!ref) return json({ erro: "Falta o Card/venda." }, 400);
    const cliente = String(corpo.cliente ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    const nomes = palavras(cliente);
    if (servidor === null && nomes.length < 2) return json({ erro: "Coloque o NOME E SOBRENOME do cliente antes de gerar o Pix (é o que identifica o pagamento)." }, 400);
    const { data: cfgRows } = await sb.from("stfv_config").select("chave, valor").in("chave", ["pix_chave", "pix_nome", "pix_cidade"]);
    const cfg = Object.fromEntries((cfgRows ?? []).map((r: { chave: string; valor: string }) => [r.chave, r.valor]));
    if (!cfg.pix_chave) return json({ erro: "Pix não configurado no financeiro." }, 500);
    const pessoas = Array.isArray(corpo.pessoas) ? corpo.pessoas.map((x: unknown) => String(x).slice(0, 120)).filter(Boolean).slice(0, 20) : [];
    const txid = novoTxid();
    const codigo = String(corpo.codigo ?? "").replace(/[^0-9A-Za-z]/g, "").slice(0, 12).toUpperCase() || ref.replace(/[^0-9A-Za-z]/g, "").slice(0, 8).toUpperCase();
    const nomeCurto = nomes.length >= 2 ? `${nomes[0]} ${nomes[nomes.length - 1]}` : (nomes[0] ?? "");
    const copia = brCode({ chave: cfg.pix_chave, nome: cfg.pix_nome, cidade: cfg.pix_cidade, valor, txid, mensagem: `${txid} Venda ${codigo} ${nomeCurto}`.trim() });
    const { data, error } = await sb.from("stfv_pix_cobrancas").insert({
      txid, valor, descricao: [String(corpo.descricao ?? "").slice(0, 80), `Venda ${codigo}`].filter(Boolean).join(" · ").slice(0, 120) || null,
      cliente_nome: cliente || null, pessoas, copia_e_cola: copia,
      origem: "qs", qs_ref: ref, qs_setor: String(corpo.setor ?? "").slice(0, 30) || null, qs_usuario: email, criado_por: null,
      qs_chave: chave || null,
    }).select(CAMPOS).single();
    if (error) {
      // Duas chamadas ao mesmo tempo com a mesma chave: a segunda devolve o Pix da primeira.
      if (chave && error.code === "23505") { const outro = await jaFeito(); if (outro) return json({ pix: outro }); }
      return json({ erro: error.message }, 500);
    }
    return json({ pix: data });
  }

  if (corpo.acao === "status") {
    const ids: string[] = Array.isArray(corpo.ids) ? corpo.ids.map(String).slice(0, 50) : [];
    const ref = corpo.ref ? String(corpo.ref) : null;
    if (!ids.length && !ref) return json({ erro: "Informe os Pix ou o Card." }, 400);
    const { data: ult } = await sb.from("stfv_config").select("valor").eq("chave", "pix_ultima_verificacao").single();
    if (!ult || Date.now() - new Date(ult.valor).getTime() > 45_000) { try { await casar(sb); } catch (_e) { /* extrato fora do ar: devolve o último estado */ } }
    let q = sb.from("stfv_pix_cobrancas").select(CAMPOS).eq("origem", "qs").order("criado_em", { ascending: false }).limit(50);
    q = ids.length ? q.in("id", ids) : q.eq("qs_ref", ref);
    const { data, error } = await q;
    if (error) return json({ erro: error.message }, 500);
    return json({ pix: data });
  }
  return json({ erro: "Ação desconhecida." }, 400);
});
