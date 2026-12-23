// link-qs v16 (23/12/2026, Everton): PF exige NOME E SOBRENOME do cliente ("pra gente poder identificar") e, se o
//   cliente do Asaas já existia só com o primeiro nome, o nome é completado. O código da venda já vai no link/assinatura.
// v15 (16/12/2026): Asaas — a 1ª cobrança vence na DATA COMBINADA (vencimento), não em 2 dias; as
//   seguintes seguem mês a mês a partir dela. v14: o QS gera e acompanha LINKS DE CARTÃO no CPF do titular OU no CNPJ da empresa (PF/PJ).
// TRAVA: esta função só lê/mexe no que ELA criou, pelo id guardado em stfv_links_qs.externo_id. Nunca busca por filtro
// (o Asaas IGNORA ?paymentLink= e devolveu a conta inteira — v7 alterou a assinatura de outra cliente).
//   {acao:"gerar", gateway, valor, parcelas, ref, setor, cliente, cpf, descricao, vencimento?, codigo?, tipo?, cnpj?, razao?}
//      tipo "PJ" (16/12, Everton): o link sai no CNPJ da empresa — cnpj (14 números, com dígito conferido) e razao
//                 (razão social) obrigatórios; o nome no link/assinatura é a razão social. Sem tipo = PF (CPF), como antes.
//      Pagar.me → payment link (valor total, 1x até Nx sem juros)
//      Asaas    → cliente pelo CPF/CNPJ (confere o documento devolvido) + ASSINATURA mensal com maxPayments = N meses;
//                 o link é a fatura da 1ª cobrança (invoiceUrl). Para sozinho na N-ésima.
//      vencimento (16/12): a data combinada com o cliente (AAAA-MM-DD). Só fica guardada: depois dela, sem
//                 pagamento, o Financeiro vê o link "em atraso". Não muda nada no gateway.
//      16/12 (Everton): o link sai IDENTIFICADO — "Cliente · o que comprou · código da venda" (descricao = produto,
//                 codigo = código curto do Card/venda) no nome e no item do Pagar.me e na descrição da assinatura do Asaas.
//   {acao:"status", ref}   -> links desse Card/venda (confere no gateway pelo id próprio)
//   {acao:"cancelar", id}  -> exclui (Pagar.me: cancela o link; Asaas: apaga a assinatura SE nada foi pago)
//   x-cron                 -> rotina 10 min: confere os abertos (só pelos ids próprios) e, no Asaas, mantém a
//                             1ª cobrança SEMPRE válida (14/12, Everton: "o primeiro link sem data"): se vence em
//                             até 1 dia e não foi paga, empurra o vencimento +3 dias. Mesmo link. Para após 30 dias.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const CAMPOS = "id, gateway, modo, valor, parcelas, url, status, pago_em, pago_valor, pagador_nome, cliente_nome, descricao, qs_ref, criado_em, recorrencia_fim, recorrencia_erro, vencimento, pagador_tipo, pagador_cnpj";
/** Nome e sobrenome: pelo menos duas palavras de 2+ letras. */
const palavras = (n: string) => n.trim().split(/\s+/).filter((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 2);

async function pagarme(caminho: string, init: RequestInit = {}) {
  const k = Deno.env.get("PAGARME_SECRET_KEY") ?? "";
  const r = await fetch(`https://api.pagar.me/core/v5${caminho}`, {
    ...init, headers: { Authorization: "Basic " + btoa(k + ":"), "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const t = await r.text();
  let j: any = null; try { j = t ? JSON.parse(t) : null; } catch { /* texto */ }
  if (r.status === 401 || r.status === 403) throw new Error("A Pagar.me recusou: a chave da API não tem permissão pra isso. Avise o Financeiro.");
  if (!r.ok) throw new Error(`Pagar.me: ${j?.message ?? (t.slice(0, 200) || r.status)}`);
  return j;
}
async function asaas(caminho: string, init: RequestInit = {}) {
  const r = await fetch(`https://api.asaas.com/v3${caminho}`, {
    ...init, headers: { access_token: Deno.env.get("ASAAS_API_KEY") ?? "", "Content-Type": "application/json", "User-Agent": "stfv-financeiro", ...(init.headers ?? {}) },
  });
  const t = await r.text();
  let j: any = null; try { j = t ? JSON.parse(t) : null; } catch { /* texto */ }
  if (!r.ok) throw new Error(`Asaas: ${j?.errors?.[0]?.description ?? t.slice(0, 200) ?? r.status}`);
  return j;
}
const cent = (v: number) => Math.round(v * 100);
const soDigitos = (x: unknown) => String(x ?? "").replace(/\D/g, "");
function cpfValido(c: string) {
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n: number) => { let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}
function cnpjValido(c: string) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (n: number) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
const hojeMais = (dias: number) => new Date(Date.now() - 3 * 3600_000 + dias * 86400_000).toISOString().slice(0, 10);

/** "Cliente · produto · CÓDIGO" em até 64 caracteres (limite do Pagar.me): encurta o produto, depois o nome. */
function rotuloDoLink(cliente: string, produto: string, codigo: string): string {
  const fim = ` · ${codigo}`;
  let p = ` · ${produto || "Viagem Se Tu For"}`;
  let t = cliente + p + fim;
  if (t.length > 64) {
    const sobra = 64 - cliente.length - fim.length;
    p = sobra > 8 ? p.slice(0, sobra - 1) + "…" : "";
    t = cliente + p + fim;
  }
  if (t.length > 64) t = cliente.slice(0, 64 - fim.length - 1) + "…" + fim;
  return t;
}

async function gerarPagarme(valor: number, parcelas: number, nome: string, item: string) {
  const j = await pagarme("/paymentlinks", {
    method: "POST",
    body: JSON.stringify({
      name: nome.slice(0, 64), type: "order", is_building: false, max_paid_sessions: 1,
      payment_settings: {
        accepted_payment_methods: ["credit_card"],
        credit_card_settings: { operation_type: "auth_and_capture", installments: Array.from({ length: parcelas }, (_, i) => ({ number: i + 1, total: cent(valor) })) },
      },
      cart_settings: { items: [{ name: item.slice(0, 64) || "Viagem", amount: cent(valor), default_quantity: 1 }] },
    }),
  });
  if (!j?.url || !j?.id) throw new Error("Pagar.me não devolveu o link.");
  return { url: String(j.url), id: String(j.id), cliente: null as string | null };
}

/** Cliente do Asaas pelo CPF/CNPJ — SÓ aceita o que tem exatamente esse documento; senão cria.
 *  v16: se o cadastro do Asaas tem menos nomes que o do QS (ex.: só o primeiro nome), completa o nome. */
async function clienteAsaas(doc: string, nome: string) {
  const r = await asaas(`/customers?cpfCnpj=${doc}&limit=10`);
  const certo = (r?.data ?? []).find((c: any) => soDigitos(c.cpfCnpj) === doc && !c.deleted);
  if (certo) {
    if (palavras(String(certo.name ?? "")).length < palavras(nome).length) {
      await asaas(`/customers/${certo.id}`, { method: "PUT", body: JSON.stringify({ name: nome.slice(0, 100) }) }).catch(() => null);
    }
    return String(certo.id);
  }
  const novo = await asaas("/customers", { method: "POST", body: JSON.stringify({ name: nome.slice(0, 100) || "Cliente", cpfCnpj: doc, notificationDisabled: true }) });
  if (!novo?.id || soDigitos(novo.cpfCnpj) !== doc) throw new Error(`Asaas não criou o cliente com esse ${doc.length === 14 ? "CNPJ" : "CPF"}.`);
  return String(novo.id);
}

async function gerarAsaas(valor: number, meses: number, doc: string, nome: string, descricao: string, ref: string, vencimento: string | null) {
  // 16/12 (Everton): "no QS a gente colocou para pagar em janeiro" — a 1ª vence na data combinada (mín. daqui a 2 dias).
  const primeira = vencimento && vencimento > hojeMais(2) ? vencimento : hojeMais(2);
  const cliente = await clienteAsaas(doc, nome);
  const sub = await asaas("/subscriptions", {
    method: "POST",
    body: JSON.stringify({
      customer: cliente, billingType: "CREDIT_CARD", value: valor, cycle: "MONTHLY", nextDueDate: primeira, maxPayments: meses,
      description: `${descricao ? descricao.slice(0, 200) + " · " : ""}Se Tu For · ${meses}x de R$ ${valor.toFixed(2).replace(".", ",")} (QS)`, externalReference: ref,
    }),
  });
  if (!sub?.id) throw new Error("Asaas não criou a assinatura.");
  const ok = String(sub.customer) === cliente && Math.abs(Number(sub.value) - valor) < 0.005 && Number(sub.maxPayments) === meses;
  if (!ok) { await asaas(`/subscriptions/${sub.id}`, { method: "DELETE" }).catch(() => null); throw new Error("Asaas criou a assinatura diferente do pedido — desfeita. Avise o Financeiro."); }
  let pg: any = null;
  for (let i = 0; i < 3 && !pg; i++) {
    const l = await asaas(`/subscriptions/${sub.id}/payments?limit=10`);
    pg = (l?.data ?? []).find((p: any) => String(p.subscription) === String(sub.id)) ?? null;
    if (!pg) await new Promise((r) => setTimeout(r, 1200));
  }
  if (!pg?.invoiceUrl) { await asaas(`/subscriptions/${sub.id}`, { method: "DELETE" }).catch(() => null); throw new Error("Asaas não devolveu a fatura da 1ª cobrança — desfeito. Tente de novo."); }
  return { url: String(pg.invoiceUrl), id: String(sub.id), cliente };
}

/** Asaas: a 1ª cobrança da assinatura criada pelo QS nunca vence enquanto o link está aberto (até 30 dias). */
async function manterPrimeiraValida(l: any): Promise<string | null> {
  if (l.gateway !== "asaas" || !String(l.externo_id).startsWith("sub_")) return null;
  // 30 dias contados da data combinada (ou da criação, se não tiver data).
  const base = Math.max(new Date(l.criado_em).getTime(), l.vencimento ? new Date(`${l.vencimento}T12:00:00-03:00`).getTime() : 0);
  if (Date.now() - base > 30 * 86400_000) return "link aberto há mais de 30 dias: o vencimento não é mais empurrado";
  const r = await asaas(`/subscriptions/${l.externo_id}/payments?limit=10`);
  const minhas = (r?.data ?? []).filter((p: any) => String(p.subscription) === String(l.externo_id))
    .sort((a: any, b: any) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const primeira = minhas[0];
  if (!primeira || !["PENDING", "OVERDUE"].includes(primeira.status)) return null;
  if (String(primeira.dueDate) > hojeMais(1)) return null;
  const nova = hojeMais(3);
  await asaas(`/payments/${primeira.id}`, { method: "PUT", body: JSON.stringify({ dueDate: nova }) });
  return null;
}

/** Confere no gateway — SÓ pelo id próprio. */
async function conferir(l: any): Promise<Record<string, unknown> | null> {
  if (l.gateway === "pagarme") {
    const j = await pagarme(`/paymentlinks/${l.externo_id}`);
    if (String(j?.id) !== String(l.externo_id)) return null;
    if (Number(j?.total_paid_sessions ?? 0) > 0) return { status: "pago", pago_em: l.pago_em ?? new Date().toISOString(), pago_valor: l.valor };
    if (j?.status === "cancelled") return { status: "cancelado" };
    if (j?.status === "expired") return { status: "expirado" };
    return null;
  }
  if (!String(l.externo_id).startsWith("sub_")) return null;
  const r = await asaas(`/subscriptions/${l.externo_id}/payments?limit=100`);
  const cobr = (r?.data ?? []).filter((p: any) => String(p.subscription) === String(l.externo_id));
  const pagos = cobr.filter((p: any) => ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(p.status));
  if (!pagos.length) return null;
  return { status: "pago", pago_em: l.pago_em ?? new Date().toISOString(), pago_valor: pagos.reduce((s: number, p: any) => s + Number(p.value ?? 0), 0), pagador_nome: l.cliente_nome };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const cron = req.headers.get("x-cron");
  if (cron) {
    const { data: cfg } = await sb.from("stfv_config").select("valor").eq("chave", "cron_token").single();
    if (!cfg || cfg.valor !== cron) return json({ erro: "sem acesso" }, 403);
    const desde = new Date(Date.now() - 90 * 86400_000).toISOString();
    const { data: ls } = await sb.from("stfv_links_qs").select("*").eq("status", "aberto").gte("criado_em", desde).limit(200);
    const out = { conferidos: 0, mudaram: 0, erros: 0 };
    for (const l of ls ?? []) {
      out.conferidos++;
      let mud: Record<string, unknown> | null = null;
      try { mud = await conferir(l); } catch { out.erros++; }
      if (mud) out.mudaram++;
      if (!mud) {
        try { const aviso = await manterPrimeiraValida(l); if (aviso && aviso !== l.recorrencia_erro) mud = { recorrencia_erro: aviso }; } catch { out.erros++; }
      }
      await sb.from("stfv_links_qs").update({ ...(mud ?? {}), verificado_em: new Date().toISOString() }).eq("id", l.id);
    }
    return json(out);
  }
  const tokenQs = req.headers.get("x-qs-token") ?? "";
  if (!tokenQs) return json({ erro: "Entre no QS de novo." }, 401);
  const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${tokenQs}` } });
  if (!u.ok) return json({ erro: "Sessão do QS expirada. Atualize a página." }, 401);
  const email = String((await u.json())?.email ?? "");
  const corpo = await req.json().catch(() => ({}));

  try {
    if (corpo.acao === "gerar") {
      const gateway = corpo.gateway === "asaas" ? "asaas" : corpo.gateway === "pagarme" ? "pagarme" : null;
      if (!gateway) return json({ erro: "Escolha Pagar.me ou Asaas." }, 400);
      const modo = gateway === "asaas" ? "recorrente" : "parcelado";
      const valor = Math.round(Number(corpo.valor) * 100) / 100;
      if (!(valor >= 5) || valor > 1_000_000) return json({ erro: "Valor inválido (mínimo R$ 5,00)." }, 400);
      const parcelas = Math.min(gateway === "pagarme" ? 12 : 24, Math.max(1, Math.floor(Number(corpo.parcelas) || 1)));
      if (gateway === "asaas" && parcelas < 2) return json({ erro: "Recorrente: informe em quantos meses (2 a 24)." }, 400);
      const ref = String(corpo.ref ?? "").slice(0, 100);
      if (!ref) return json({ erro: "Falta o Card/venda." }, 400);
      const pj = corpo.tipo === "PJ";
      let cliente: string, doc: string;
      if (pj) {
        doc = soDigitos(corpo.cnpj);
        if (!cnpjValido(doc)) return json({ erro: "CNPJ inválido. Confira os 14 números da empresa." }, 400);
        cliente = String(corpo.razao ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
        if (!cliente) return json({ erro: "Falta a razão social da empresa." }, 400);
      } else {
        cliente = String(corpo.cliente ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
        if (!cliente) return json({ erro: "Falta o nome do cliente." }, 400);
        if (palavras(cliente).length < 2) return json({ erro: "Coloque o NOME E SOBRENOME de quem paga antes de gerar o link (é o que identifica o pagamento no Asaas/Pagar.me)." }, 400);
        doc = soDigitos(corpo.cpf);
        if (!cpfValido(doc)) return json({ erro: "CPF do cliente inválido. Preencha o CPF do titular antes de gerar o link (ou escolha Empresa / CNPJ)." }, 400);
      }
      const descricao = String(corpo.descricao ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
      const vencimentoTxt = String(corpo.vencimento ?? "").slice(0, 10);
      const vencimento = /^\d{4}-\d{2}-\d{2}$/.test(vencimentoTxt) ? vencimentoTxt : null;
      const codigo = String(corpo.codigo ?? "").replace(/[^0-9A-Za-z]/g, "").slice(0, 12).toUpperCase() || ref.replace(/[^0-9A-Za-z]/g, "").slice(0, 8).toUpperCase();
      const rotulo = rotuloDoLink(cliente, descricao, codigo);
      const g = gateway === "pagarme"
        ? await gerarPagarme(valor, parcelas, rotulo, rotulo)
        : await gerarAsaas(valor, parcelas, doc, cliente, `${cliente}${descricao ? ` · ${descricao}` : ""} · Venda ${codigo}`, ref, vencimento);
      const { data, error } = await sb.from("stfv_links_qs").insert({
        gateway, modo, valor, parcelas, url: g.url, externo_id: g.id, cliente_nome: cliente, cliente_cpf: doc, asaas_cliente_id: g.cliente,
        assinatura_id: gateway === "asaas" ? g.id : null, descricao: rotulo, vencimento,
        pagador_tipo: pj ? "PJ" : "PF", pagador_cnpj: pj ? doc : null,
        qs_ref: ref, qs_setor: String(corpo.setor ?? "").slice(0, 30) || null, qs_usuario: email,
      }).select(CAMPOS).single();
      if (error) return json({ erro: error.message }, 500);
      return json({ link: data });
    }

    if (corpo.acao === "status") {
      const ref = String(corpo.ref ?? "");
      if (!ref) return json({ erro: "Informe o Card." }, 400);
      const { data: ls } = await sb.from("stfv_links_qs").select("*").eq("qs_ref", ref).order("criado_em", { ascending: false }).limit(30);
      const agora = Date.now();
      for (const l of ls ?? []) {
        if (l.status !== "aberto") continue;
        if (l.verificado_em && agora - new Date(l.verificado_em).getTime() < 60_000) continue;
        let mud: Record<string, unknown> | null = null;
        try { mud = await conferir(l); } catch { /* gateway fora */ }
        await sb.from("stfv_links_qs").update({ ...(mud ?? {}), verificado_em: new Date().toISOString() }).eq("id", l.id);
      }
      const { data } = await sb.from("stfv_links_qs").select(CAMPOS).eq("qs_ref", ref).order("criado_em", { ascending: false }).limit(30);
      return json({ links: data ?? [] });
    }

    if (corpo.acao === "cancelar") {
      const { data: l } = await sb.from("stfv_links_qs").select("*").eq("id", String(corpo.id ?? "")).maybeSingle();
      if (!l) return json({ erro: "Link não encontrado." }, 404);
      if (l.status !== "aberto") return json({ erro: "Esse link não está mais aberto." }, 400);
      if (l.gateway === "pagarme") await pagarme(`/paymentlinks/${l.externo_id}/cancel`, { method: "PATCH" });
      else if (String(l.externo_id).startsWith("sub_")) {
        const r = await asaas(`/subscriptions/${l.externo_id}/payments?limit=100`);
        const minhas = (r?.data ?? []).filter((p: any) => String(p.subscription) === String(l.externo_id));
        if (minhas.some((p: any) => ["CONFIRMED", "RECEIVED", "RECEIVED_IN_CASH"].includes(p.status))) return json({ erro: "O cliente já pagou: não dá pra excluir. Fale com o Financeiro." }, 400);
        await asaas(`/subscriptions/${l.externo_id}`, { method: "DELETE" });
      } else await asaas(`/paymentLinks/${l.externo_id}`, { method: "DELETE" });
      const { data } = await sb.from("stfv_links_qs").update({ status: "cancelado" }).eq("id", l.id).select(CAMPOS).single();
      return json({ link: data });
    }
    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    return json({ erro: String((e as Error).message ?? e).slice(0, 300) }, 502);
  }
});
