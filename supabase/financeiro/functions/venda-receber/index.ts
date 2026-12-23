// venda-receber (23/12/2026): a venda do Agente Pro vira Contas a receber no Financeiro - STFV, sozinha.
// "se a gente já tem o código da venda… já pode conciliar com base naquela venda" (Everton, 23/12).
//
// Quem chama: usuário LOGADO no Agente Pro (x-qs-token, conferido no próprio QS) logo depois de gravar a venda,
// ou o botão "Lançar no Contas a receber" da Conferência de vendas.
//   {acao:"lancar", venda_id, pessoas:[{nome,cpf}], expedicao:{id,nome}|null}
//   {acao:"cancelar", venda_id}
//   {acao:"situacao", venda_id}  v2 (23/12, Everton): SÓ a situação do cliente na venda (o que pagou, o que falta,
//        parcelas do recorrente) para o time ver na viagem sem pedir ao financeiro. Nada de conta, banco ou saldo.
//        Pix/boleto: pela baixa do título · Pagar.me pago = quitado · Asaas recorrente: meses pagos da assinatura.
// A venda e os pagamentos são lidos DO QS com o token de quem chamou (o valor que vale é o gravado, não o da tela).
//
// Regras:
//   - um título por pessoa (a linha diz de quem é: "Pessoa: Nome"; "todos" ou sem pessoa -> quem comprou);
//   - centro de custo = o da expedição (stfv_centro_expedicao; senão o centro com o nome da expedição, se for 1 só);
//   - competência = data da venda; categoria "Receitas de Vendas"; qs_situacao "a_conferir" (a Milena confere);
//   - qs_refs = venda, Card do closer, cliente, viagem: é por eles que a conciliação acha o título quando o Pix cai;
//   - gravou de novo e nada foi recebido -> refaz; já tem recebimento -> não mexe (avisa).
//   - cancelar -> parcelas em aberto ficam desconsideradas e o título vira "cancelado" (o que foi recebido fica).
// deno-lint-ignore-file no-explicit-any
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const QS_URL = "https://eabfjomrnucymduqnbci.supabase.co";
const QS_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVhYmZqb21ybnVjeW1kdXFuYmNpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTE2NzUsImV4cCI6MjA5ODU4NzY3NX0.ZB8ThSL_E4I2C8HWqSQWBy9KJ0cwJMOplECzZHV-i3w";
const ORIGEM = "Venda Agente Pro";
const CAT_VENDAS = "Receitas de Vendas";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-qs-token", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;
const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const digitos = (s: string) => (s ?? "").replace(/\D/g, "");
const diaBr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
function somaMeses(ymd: string, n: number): string {
  const [a, m, d] = ymd.split("-").map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ult = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(d, ult))).toISOString().slice(0, 10);
}
const RE_PESSOA = /^\s*Pessoa:\s*([^·]+?)\s*(?:·\s*|$)/;
const TODOS = "todos (um paga por todos)";
function pessoaDaLinha(obs: string | null): string {
  const m = RE_PESSOA.exec(obs ?? "");
  if (!m) return "";
  const n = m[1].trim();
  return norm(n) === norm(TODOS) ? "" : n;
}
// forma do QS -> forma do Financeiro + quantas cobranças (uma só ou uma por mês)
const FORMA: Record<string, { nome: string; mensal: boolean; pix?: boolean }> = {
  pix_entrada: { nome: "Pix - Pagamento Instantâneo", mensal: false, pix: true },
  pix: { nome: "Pix - Pagamento Instantâneo", mensal: true, pix: true },
  credito: { nome: "Cartão de Crédito", mensal: false },
  cartao: { nome: "Cartão de Crédito", mensal: false },
  link: { nome: "Cartão de Crédito via Link", mensal: false },
  credito_recorrente: { nome: "Cartão de Crédito", mensal: true },
  transferencia: { nome: "Transferência Bancária", mensal: true },
  boleto: { nome: "Boleto bancário", mensal: true },
  dinheiro: { nome: "Outros", mensal: false },
  outro: { nome: "Outros", mensal: true },
};

async function qs(token: string, caminho: string) {
  const r = await fetch(`${QS_URL}/rest/v1/${caminho}`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!r.ok) throw new Error(`Agente Pro recusou a leitura da venda (${r.status})`);
  return await r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ erro: "use POST" }, 405);
  const token = req.headers.get("x-qs-token") ?? "";
  if (!token) return json({ erro: "Entre no Agente Pro de novo." }, 401);
  const u = await fetch(`${QS_URL}/auth/v1/user`, { headers: { apikey: QS_ANON, Authorization: `Bearer ${token}` } });
  if (!u.ok) return json({ erro: "Sessão do Agente Pro expirada. Atualize a página." }, 401);
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const corpo = await req.json().catch(() => ({}));
  const vendaId = String(corpo.venda_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(vendaId)) return json({ erro: "Venda inválida." }, 400);
  try {
    // Só segue se quem chamou ENXERGA a venda no QS (RLS do QS decide).
    const [venda] = await qs(token, `qs_vendas?id=eq.${vendaId}&select=*`);
    if (!venda) return json({ erro: "Venda não encontrada para este usuário." }, 403);
    if (corpo.acao === "situacao") {
      const pags = await qs(token, `qs_venda_pagamentos?venda_id=eq.${vendaId}&select=*&order=ordem`);
      return json(await situacao(sb, venda, pags));
    }
    if (corpo.acao === "cancelar" || venda.estado === "cancelada") return json(await cancelar(sb, vendaId));
    if (corpo.acao !== "lancar") return json({ erro: "Ação desconhecida." }, 400);
    if (venda.estado === "negociacao") return json({ ok: true, pulado: "Venda ainda em negociação: entra no Contas a receber quando reservar." });
    const pags = await qs(token, `qs_venda_pagamentos?venda_id=eq.${vendaId}&select=*&order=ordem`);
    return json(await lancar(sb, venda, pags, corpo));
  } catch (e) {
    return json({ erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});

async function titulosDa(sb: any, vendaId: string) {
  const { data, error } = await sb.from("stfv_lancamentos").select("id, qs_situacao").eq("qs_venda_id", vendaId);
  if (error) throw new Error(error.message.includes("qs_venda_id") ? "Falta rodar o SQL F001 no banco do Financeiro." : error.message);
  const ids = (data ?? []).map((l: any) => l.id);
  const { data: pars } = ids.length ? await sb.from("stfv_parcelas").select("id, lancamento_id, desconsiderado").in("lancamento_id", ids) : { data: [] };
  const pids = (pars ?? []).map((p: any) => p.id);
  const { data: bx } = pids.length ? await sb.from("stfv_baixas").select("parcela_id").in("parcela_id", pids) : { data: [] };
  return { lancs: data ?? [], pars: pars ?? [], pagas: new Set((bx ?? []).map((b: any) => b.parcela_id)) };
}

async function cancelar(sb: any, vendaId: string) {
  const { lancs, pars, pagas } = await titulosDa(sb, vendaId);
  if (!lancs.length) return { ok: true, cancelados: 0 };
  const abertas = pars.filter((p: any) => !pagas.has(p.id) && !p.desconsiderado).map((p: any) => p.id);
  if (abertas.length) await sb.from("stfv_parcelas").update({ desconsiderado: true }).in("id", abertas);
  await sb.from("stfv_lancamentos").update({ qs_situacao: "cancelado", atualizado_em: new Date().toISOString() }).in("id", lancs.map((l: any) => l.id));
  return { ok: true, cancelados: lancs.length, parcelas_desconsideradas: abertas.length, recebido_fica: pagas.size };
}

async function pessoaDe(sb: any, nome: string, cpf: string): Promise<string | null> {
  const d = digitos(cpf);
  if (d.length === 11) {
    const fmt = `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    const { data } = await sb.from("stfv_pessoas").select("id").in("documento", [d, fmt]).limit(1);
    if (data?.[0]) return data[0].id;
  }
  if (!nome.trim()) return null;
  const { data: porNome } = await sb.from("stfv_pessoas").select("id, documento").ilike("nome", nome.trim()).limit(2);
  if (porNome?.length === 1 && (!d || !porNome[0].documento)) return porNome[0].id;
  const { data: nova, error } = await sb.from("stfv_pessoas").insert({
    tipo_pessoa: "F", nome: nome.trim(), documento: d.length === 11 ? d : null, cliente: true, fornecedor: false, transportadora: false,
    contatos: [], ativo: true, observacoes: "Criada pela venda do Agente Pro",
  }).select("id").single();
  if (error) throw new Error(`Cliente ${nome}: ${error.message}`);
  return nova.id;
}

async function centroDa(sb: any, exp: { id?: string; nome?: string } | null): Promise<string | null> {
  if (!exp?.id) return null;
  const { data: m } = await sb.from("stfv_centro_expedicao").select("centro_custo_id").eq("expedicao_id", exp.id).maybeSingle();
  if (m?.centro_custo_id) return m.centro_custo_id;
  const alvo = norm(exp.nome ?? "");
  if (!alvo) return null;
  const { data: cs } = await sb.from("stfv_centros_custo").select("id, nome").eq("ativo", true);
  const batem = (cs ?? []).filter((c: any) => { const n = norm(c.nome).replace(/^expedicao\s*-\s*/, ""); return n === alvo || norm(c.nome) === alvo; });
  return batem.length === 1 ? batem[0].id : null;
}

async function lancar(sb: any, venda: any, pags: any[], corpo: any) {
  const { lancs, pars, pagas } = await titulosDa(sb, venda.id);
  if (pagas.size) return { ok: true, pulado: "Já tem recebimento nesta venda no Financeiro: os títulos não foram refeitos. Ajuste no Contas a receber." };
  if (lancs.some((l: any) => l.qs_situacao === "conferido")) return { ok: true, pulado: "O financeiro já conferiu esta venda: os títulos não foram refeitos. Ajuste no Contas a receber." };
  const linhas = (pags ?? []).filter((p: any) => Number(p.valor) > 0);
  if (!linhas.length) return { ok: true, pulado: "Venda sem pagamentos." };

  const pessoas: { nome: string; cpf: string }[] = (Array.isArray(corpo.pessoas) ? corpo.pessoas : [])
    .map((p: any) => ({ nome: String(p?.nome ?? "").trim().slice(0, 160), cpf: String(p?.cpf ?? "") })).filter((p: any) => p.nome);
  if (!pessoas.length) return { ok: false, erro: "Falta quem comprou." };
  const comprador = pessoas[0];
  const acha = (n: string) => (n ? pessoas.find((p) => norm(p.nome) === norm(n)) : undefined) ?? (n ? { nome: n, cpf: "" } : comprador);

  const { data: cats } = await sb.from("stfv_categorias").select("id").eq("nome", CAT_VENDAS).eq("tipo", "receita").limit(1);
  const categoria = cats?.[0]?.id ?? null;
  const { data: contas } = await sb.from("stfv_contas").select("id, nome, ativa");
  const contaPix = (contas ?? []).find((c: any) => c.ativa && /^Conta Simples/i.test(c.nome))?.id ?? null;
  const exp = corpo.expedicao && typeof corpo.expedicao === "object" ? { id: String(corpo.expedicao.id ?? ""), nome: String(corpo.expedicao.nome ?? "") } : null;
  const centro = await centroDa(sb, exp);
  const competencia = venda.data_venda_realizada ?? diaBr(venda.reservada_em ?? venda.criado_em);
  const refs = [...new Set([venda.id, venda.negocio_id, venda.cliente_id, venda.viagem_id].filter(Boolean).map(String))];

  // agrupa as cobranças por pessoa
  const porPessoa = new Map<string, { pessoa: { nome: string; cpf: string }; itens: { venc: string; valor: number; forma: string; pix: boolean }[] }>();
  for (const l of linhas) {
    const p = acha(pessoaDaLinha(l.obs));
    const k = norm(p.nome);
    if (!porPessoa.has(k)) porPessoa.set(k, { pessoa: p, itens: [] });
    const f = FORMA[l.forma] ?? { nome: "Outros", mensal: true };
    const n = f.mensal ? Math.max(1, Number(l.parcelas) || 1) : 1;
    const total = r2(Number(l.valor)), cada = Math.floor((total / n) * 100) / 100;
    const d0 = l.data ?? competencia;
    for (let i = 0; i < n; i++) porPessoa.get(k)!.itens.push({ venc: somaMeses(d0, i), valor: i === n - 1 ? r2(total - cada * (n - 1)) : cada, forma: f.nome, pix: !!f.pix });
  }

  // gravou de novo, nada recebido: refaz do zero
  if (lancs.length) {
    await sb.from("stfv_parcelas").delete().in("id", pars.map((p: any) => p.id));
    await sb.from("stfv_lancamentos").delete().in("id", lancs.map((l: any) => l.id));
  }
  const criados: string[] = [];
  try {
    for (const { pessoa, itens } of porPessoa.values()) {
      itens.sort((a, b) => a.venc.localeCompare(b.venc));
      const valor = r2(itens.reduce((s, x) => s + x.valor, 0));
      const { data: lanc, error } = await sb.from("stfv_lancamentos").insert({
        tipo: "receber", pessoa_id: await pessoaDe(sb, pessoa.nome, pessoa.cpf), data_competencia: competencia,
        descricao: ["Venda", pessoa.nome, exp?.nome].filter(Boolean).join(" · ").slice(0, 300), valor, categoria_id: categoria, centro_custo_id: centro,
        codigo_referencia: `VENDA-${venda.id.slice(0, 8).toUpperCase()}`, origem: ORIGEM, condicao: itens.length > 1 ? "parcelado" : "avista",
        parcelas_total: itens.length, qs_venda_id: venda.id, qs_refs: refs, qs_situacao: "a_conferir",
        observacoes: centro ? null : "Centro de custo: escolher (expedição sem centro ligado)",
      }).select("id").single();
      if (error) throw new Error(error.message);
      criados.push(lanc.id);
      const { error: e2 } = await sb.from("stfv_parcelas").insert(itens.map((x, i) => ({
        lancamento_id: lanc.id, numero: i + 1, vencimento: x.venc, valor: x.valor, forma_pagamento: x.forma, conta_id: x.pix ? contaPix : null,
      })));
      if (e2) throw new Error(e2.message);
    }
  } catch (e) {
    if (criados.length) { await sb.from("stfv_parcelas").delete().in("lancamento_id", criados); await sb.from("stfv_lancamentos").delete().in("id", criados); }
    throw e;
  }
  return { ok: true, titulos: criados.length, refeito: lancs.length > 0, sem_centro: !centro };
}

// ── v2: situação do cliente (só pagamentos do cliente; nada de conta/banco) ──────────────────────────────
const ROTULO: Record<string, string> = {
  pix_entrada: "Pix (entrada)", pix: "Pix", credito: "Cartão (Pagar.me)", cartao: "Cartão", link: "Cartão (link)",
  credito_recorrente: "Cartão recorrente (Asaas)", transferencia: "Transferência", boleto: "Boleto", dinheiro: "Dinheiro", outro: "Outro",
};
async function situacao(sb: any, venda: any, pags: any[]) {
  const hoje = diaBr(new Date().toISOString());
  if (venda.estado === "cancelada") return { ok: true, cancelada: true, linhas: [] };
  const { data: lancs, error } = await sb.from("stfv_lancamentos").select("id").eq("qs_venda_id", venda.id).neq("qs_situacao", "cancelado");
  if (error) throw new Error(error.message);
  const ids = (lancs ?? []).map((l: any) => l.id);
  const { data: pars } = ids.length ? await sb.from("stfv_v_parcelas").select("id, vencimento, valor, saldo, forma_pagamento, desconsiderado").in("lancamento_id", ids) : { data: [] };
  const livres = (pars ?? []).filter((p: any) => !p.desconsiderado).map((p: any) => ({ ...p, valor: Number(p.valor), saldo: Number(p.saldo), usado: false }));
  const refs = [...new Set([venda.id, venda.negocio_id, venda.cliente_id, venda.viagem_id].filter(Boolean).map(String))];
  const { data: lks } = await sb.from("stfv_links_qs").select("gateway, valor, parcelas, status, pago_valor").in("qs_ref", refs).neq("status", "cancelado");
  const links = (lks ?? []).map((l: any) => ({ ...l, valor: Number(l.valor), pago_valor: Number(l.pago_valor ?? 0), usado: false }));
  const competencia = venda.data_venda_realizada ?? diaBr(venda.reservada_em ?? venda.criado_em);
  const sit = (venc: string, pago: boolean) => (pago ? "pago" : venc < hoje ? "atrasado" : "aberto");
  const linhas = [];
  for (const l of (pags ?? []).filter((p: any) => Number(p.valor) > 0)) {
    const f = FORMA[l.forma] ?? { nome: "Outros", mensal: true };
    const n = f.mensal ? Math.max(1, Number(l.parcelas) || 1) : 1;
    const total = r2(Number(l.valor)), cada = Math.floor((total / n) * 100) / 100;
    const d0 = l.data ?? competencia;
    // cartão avulso (Pagar.me): link pago desse valor = cliente quitou
    let cartaoPago = false, mesesPagos = 0;
    if (["credito", "cartao", "link"].includes(l.forma)) {
      const k = links.find((x: any) => !x.usado && x.gateway === "pagarme" && x.status === "pago" && Math.abs(x.valor - total) < 1);
      if (k) { k.usado = true; cartaoPago = true; }
    }
    if (l.forma === "credito_recorrente") {
      const k = links.find((x: any) => !x.usado && x.gateway === "asaas" && Number(x.parcelas) === n && Math.abs(x.valor - cada) < 1);
      if (k) { k.usado = true; mesesPagos = k.valor > 0 ? Math.round(k.pago_valor / k.valor) : 0; }
    }
    const parcelas = [];
    for (let i = 0; i < n; i++) {
      const venc = somaMeses(d0, i), valor = i === n - 1 ? r2(total - cada * (n - 1)) : cada;
      const fin = livres.find((p: any) => !p.usado && p.vencimento === venc && Math.abs(p.valor - valor) < 0.02 && p.forma_pagamento === f.nome);
      if (fin) fin.usado = true;
      const pago = cartaoPago || i < mesesPagos || (!!fin && fin.saldo <= 0.004);
      parcelas.push({ n: i + 1, vencimento: venc, valor, situacao: sit(venc, pago) });
    }
    linhas.push({ pessoa: pessoaDaLinha(l.obs) || null, forma: ROTULO[l.forma] ?? l.forma, total, parcelas });
  }
  const todas = linhas.flatMap((x) => x.parcelas);
  const soma = (q: (p: any) => boolean) => r2(todas.filter(q).reduce((s, p) => s + p.valor, 0));
  const pago = soma((p) => p.situacao === "pago"), atrasado = soma((p) => p.situacao === "atrasado"), aberto = soma((p) => p.situacao !== "pago");
  const status = !todas.length ? "sem_pagamento" : aberto <= 0.004 ? "quitado" : atrasado > 0 ? "em_atraso" : pago > 0 ? "entrada_paga" : "em_aberto";
  return { ok: true, acompanhado: ids.length > 0 || links.length > 0, status, total: r2(pago + aberto), pago, aberto, atrasado, linhas };
}
