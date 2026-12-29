// contasimples-sync (13/12/2026): extrato da Conta Simples -> Conciliação do Financeiro - STFV, conciliando sozinho o que é certo.
// Quem chama: membro do financeiro (botão "Buscar da Conta Simples") ou a rotina a cada 15 min (header x-cron).
// SÓ LEITURA na Conta Simples. Chaves só nos Secrets (CONTASIMPLES_API_KEY / _SECRET).
//
// A Conta Simples manda o valor sempre positivo; o sentido vem do tipo (sinalContaSimples).
// Só entram movimentos concluídos (status 2); o rendimento do CDI vem com status 0 e também entra.
//   1) já lançado (baixa/transferência na Conta Simples com mesma data e valor, sem extrato ligado) -> só liga  [ja_lancado]
//   2) entrada vinda do Asaas -> liga à transferência do Asaas (se o Asaas lançou para outro banco, corrige
//      o destino para a Conta Simples); se ainda não existe, cria Asaas -> Conta Simples                     [transferencia]
//   3a) v6 (23/12): Pix gerado pelo Agente Pro -> pelos títulos DA VENDA (qs_refs = venda/Card/cliente):
//      o valor do Pix quita as parcelas em aberto da venda, da mais antiga para a mais nova, de todas as
//      pessoas da venda (um Pix do casal paga os dois)                                                      [venda]
//   3b) Pix recebido -> baixa na conta a receber: mesmo valor + nome de quem pagou (ou nomes do Pix gerado
//      pelo QS); mesma pessoa com várias parcelas iguais -> a mais antiga                                     [baixa]
//   4) rendimento do CDI -> receita "Rendimentos de Aplicações"                                               [rendimento]
//   5) Pix enviado -> baixa na conta a pagar: mesmo valor + nome do favorecido                               [pagamento]
//   resto (limite do cartão, etc.) -> fica pendente para a Milena, com o motivo.
// deno-lint-ignore-file no-explicit-any
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { casar, extratoContaSimples, sinalContaSimples, subtipo } from "./casamento.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const r2 = (n: number) => Math.round(n * 100) / 100;
const somaDias = (ymd: string, d: number) => new Date(Date.parse(ymd + "T12:00:00Z") + d * 86400_000).toISOString().slice(0, 10);
const dias = (a: string, b: string) => Math.abs(Date.parse(a + "T12:00:00Z") - Date.parse(b + "T12:00:00Z")) / 86400_000;
const diaBr = (iso: string) => new Date(Date.parse(iso) - 3 * 3600_000).toISOString().slice(0, 10);
const norm = (s: string) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ");
const PART = new Set(["DA", "DE", "DO", "DAS", "DOS", "E", "LTDA", "ME", "EIRELI", "SA"]);
const tokens = (s: string) => new Set(norm(s).split(/\s+/).filter((t) => t.length >= 3 && !PART.has(t)));
const comum = (a: string, b: string) => { const ta = tokens(a); let k = 0; for (const t of tokens(b)) if (ta.has(t)) k++; return k; };
const melhorNota = (nomes: string[], alvo: string) => Math.max(0, ...nomes.filter(Boolean).map((n) => comum(n, alvo)));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const cron = req.headers.get("x-cron");
  if (cron) {
    const { data } = await sb.from("stfv_config").select("valor").eq("chave", "cron_token").single();
    if (!data || data.valor !== cron) return json({ erro: "sem acesso" }, 403);
  } else {
    const u = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: membro } = await u.rpc("stfv_membro");
    if (membro !== true) return json({ erro: "sem acesso" }, 403);
  }
  const corpo = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  // 29/12 (Everton): reconhece os Pix do Agente Pro JUNTO com a leitura do extrato (antes só quando alguém abria a venda).
  // Roda ANTES da conciliação: o Pix reconhecido liga o extrato à venda (regra 3a). Falhar aqui não impede a leitura.
  let pix: unknown = null;
  if (!corpo.simular) { try { const r = await casar(sb); pix = { verificados: r.verificados, reconhecidos: r.recebidos.length, conferir: r.conferir }; } catch (e) { pix = { erro: e instanceof Error ? e.message : String(e) }; } }
  try { return json({ ...(await sincronizar(sb, corpo.desde ?? null, !!corpo.simular)), pix }); }
  catch (e) { return json({ erro: e instanceof Error ? e.message : String(e) }, 502); }
});

async function sincronizar(sb: any, desdePedido: string | null, simular: boolean) {
  const { data: contas } = await sb.from("stfv_contas").select("id, nome, ativa");
  const conta = (re: RegExp) => (contas ?? []).find((c: any) => c.ativa && re.test(c.nome));
  const cCS = conta(/^Conta Simples/i), cAsaas = conta(/^ASAAS/i);
  if (!cCS) throw new Error('Conta "Conta Simples" ativa não encontrada.');
  const { data: cats } = await sb.from("stfv_categorias").select("id, nome, tipo").eq("nome", "Rendimentos de Aplicações");
  const catRend = (cats ?? []).find((c: any) => c.tipo === "receita");

  const { data: ult } = await sb.from("stfv_extrato_bancario").select("data").eq("conta_id", cCS.id).like("fitid", "cs:%").order("data", { ascending: false }).limit(1).maybeSingle();
  const desde = desdePedido ?? (ult ? somaDias(ult.data, -3) : "2026-12-01");
  const trans = (await extratoContaSimples(new Date(desde + "T12:00:00Z"))).filter((t: any) => (Number(t.status) === 2 || (Number(t.status) === 0 && /CDI|RENTABILIDADE/i.test(String(t.transactionType?.description ?? "")))) && diaBr(String(t.transactionDate)) >= desde);
  const ids = trans.map((t: any) => String(t.id));
  const { data: pixs } = ids.length ? await sb.from("stfv_pix_cobrancas").select("id, transacao_banco_id, cliente_nome, pessoas, qs_ref, origem").in("transacao_banco_id", ids) : { data: [] };
  const pixDe = new Map((pixs ?? []).map((p: any) => [String(p.transacao_banco_id), p]));
  const linhas = trans.map((t: any) => {
    const nome = String(t.sourceDestinationName ?? "").trim(), tipoTxt = String(t.transactionType?.description ?? "Movimento");
    const pix = pixDe.get(String(t.id));
    return {
      conta_id: cCS.id, fitid: `cs:${t.id}`, data: diaBr(String(t.transactionDate)), valor: r2(sinalContaSimples(t) * Number(t.brlAmount)),
      descricao: [tipoTxt, nome, t.description].filter(Boolean).join(" · ").slice(0, 300),
      detalhe: { tipo: subtipo(t) || tipoTxt, nome: nome || null, descricao: t.description ?? null, quando: t.transactionDate,
        pix: pix ? { id: pix.id, cliente: pix.cliente_nome, pessoas: pix.pessoas ?? [], qs_ref: pix.qs_ref, origem: pix.origem } : null },
    };
  });
  if (simular) {
    const tipos: Record<string, { n: number; soma: number }> = {};
    for (const l of linhas) { const k = `${l.detalhe.tipo} ${l.valor > 0 ? "+" : "-"}`; tipos[k] ??= { n: 0, soma: 0 }; tipos[k].n++; tipos[k].soma = r2(tipos[k].soma + l.valor); }
    return { simulado: true, desde, movimentos: linhas.length, tipos };
  }
  if (linhas.length) {
    const { error } = await sb.from("stfv_extrato_bancario").upsert(linhas, { onConflict: "conta_id,fitid", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }

  const { data: pend } = await sb.from("stfv_extrato_bancario").select("*").eq("conta_id", cCS.id).eq("status", "pendente").like("fitid", "cs:%").order("data");
  if (!pend?.length) return fim(sb, { desde, lidos: linhas.length, pendentes: 0, feitos: {} });
  const d0 = somaDias(pend[0].data, -3), d1 = somaDias(pend.at(-1).data, 3);
  const { data: ligadas } = await sb.from("stfv_extrato_bancario").select("baixa_id, transferencia_id, conta_id").eq("status", "conciliado").or("baixa_id.not.is.null,transferencia_id.not.is.null").gte("data", somaDias(d0, -5));
  const usadasB = new Set((ligadas ?? []).filter((x: any) => x.conta_id === cCS.id).map((x: any) => x.baixa_id).filter(Boolean));
  const ligT = (ligadas ?? []).filter((x: any) => x.transferencia_id);
  const { data: baixas } = await sb.from("stfv_baixas").select("id, data, valor, juros, multa, desconto, extrato_id, stfv_parcelas(stfv_lancamentos(tipo))").eq("conta_id", cCS.id).gte("data", d0).lte("data", d1);
  const livresB = (baixas ?? []).filter((b: any) => !usadasB.has(b.id) && !b.extrato_id).map((b: any) => ({
    id: b.id, data: b.data, valor: r2((b.stfv_parcelas?.stfv_lancamentos?.tipo === "pagar" ? -1 : 1) * (Number(b.valor) + Number(b.juros ?? 0) + Number(b.multa ?? 0) - Number(b.desconto ?? 0))),
  }));
  const { data: transfs } = await sb.from("stfv_transferencias").select("id, data, valor, conta_origem_id, conta_destino_id").gte("data", d0).lte("data", d1);
  const ligadaNaCS = (tid: string) => ligT.some((x: any) => x.transferencia_id === tid && x.conta_id === cCS.id);
  const livresT = (transfs ?? []).filter((t: any) => (t.conta_origem_id === cCS.id || t.conta_destino_id === cCS.id) && !ligadaNaCS(t.id))
    .map((t: any) => ({ id: t.id, data: t.data, valor: r2((t.conta_origem_id === cCS.id ? -1 : 1) * Number(t.valor)) }));

  const feitos: Record<string, number> = {};
  const marcar = async (l: any, campos: Record<string, unknown>, auto: string) => {
    await sb.from("stfv_extrato_bancario").update({ ...campos, auto, ...(campos.status === "conciliado" ? { conciliado_em: new Date().toISOString() } : {}) }).eq("id", l.id);
    if (campos.status === "conciliado") feitos[auto] = (feitos[auto] ?? 0) + 1;
  };
  const nomesDe = async (pessoaIds: string[]) => {
    const u = [...new Set(pessoaIds.filter(Boolean))];
    const { data } = u.length ? await sb.from("stfv_pessoas").select("id, nome").in("id", u) : { data: [] };
    return new Map((data ?? []).map((p: any) => [p.id, p.nome]));
  };
  async function escolher(tipo: "receber" | "pagar", v: number, data: string, nomes: string[], janela: number) {
    const { data: cands } = await sb.from("stfv_v_parcelas").select("id, saldo, vencimento, conta_id, pessoa_id, descricao, forma_pagamento")
      .eq("tipo", tipo).in("situacao", ["aberto", "atrasado", "parcial"]).eq("desconsiderado", false)
      .gte("saldo", v - 0.005).lte("saldo", v + 0.005).gte("vencimento", somaDias(data, -janela)).lte("vencimento", somaDias(data, janela));
    const lista = cands ?? [];
    const nomeDe = await nomesDe(lista.map((c: any) => c.pessoa_id));
    const notas = lista.map((c: any) => ({ c, n: Math.max(melhorNota(nomes, nomeDe.get(c.pessoa_id) ?? ""), melhorNota(nomes, c.descricao ?? "")) }));
    const max = Math.max(0, ...notas.map((x) => x.n));
    const melhores = notas.filter((x) => x.n === max);
    if (max >= 2 && melhores.length === 1) return { esc: melhores[0].c, por: "valor + nome", lista };
    if (max >= 2 && melhores[0].c.pessoa_id && melhores.every((x) => x.c.pessoa_id === melhores[0].c.pessoa_id)) {
      return { esc: [...melhores].sort((a, b) => String(a.c.vencimento).localeCompare(String(b.c.vencimento)))[0].c, por: "valor + nome · parcela mais antiga em aberto", lista };
    }
    return { esc: null, por: "", lista };
  }

  /** v6: Pix do Agente Pro -> quita as parcelas em aberto da venda (todas as pessoas), da mais antiga para a mais nova.
   *  Devolve null quando a venda não tem título no financeiro ou o saldo em aberto é menor que o Pix (aí segue a regra antiga). */
  async function pelaVenda(l: any, ref: string, v: number): Promise<string | null> {
    const { data: lancs, error } = await sb.from("stfv_lancamentos").select("id").eq("tipo", "receber").contains("qs_refs", [ref])
      .or("qs_situacao.is.null,qs_situacao.neq.cancelado");
    if (error || !lancs?.length) return null; // sem o SQL F001 ainda, ou venda sem título
    const { data: abertas } = await sb.from("stfv_v_parcelas").select("id, saldo, vencimento, numero, forma_pagamento")
      .in("lancamento_id", lancs.map((x: any) => x.id)).in("situacao", ["aberto", "atrasado", "parcial"]).eq("desconsiderado", false)
      .order("vencimento").order("numero");
    const lista = (abertas ?? []).filter((p: any) => Number(p.saldo) > 0.004);
    const emAberto = r2(lista.reduce((s: number, p: any) => s + Number(p.saldo), 0));
    if (emAberto + 0.005 < v) return null;
    // se uma parcela tem exatamente o valor do Pix, é ela; senão, da mais antiga para a mais nova
    const exata = lista.find((p: any) => Math.abs(Number(p.saldo) - v) < 0.005);
    const ordem = exata ? [exata] : lista;
    let resta = r2(v);
    const feitas: string[] = [];
    for (const p of ordem) {
      if (resta <= 0.004) break;
      const pagar = r2(Math.min(resta, Number(p.saldo)));
      const { data: b, error: e } = await sb.from("stfv_baixas").insert({
        parcela_id: p.id, data: l.data, valor: pagar, conta_id: cCS.id, forma_pagamento: p.forma_pagamento ?? "Pix - Pagamento Instantâneo",
        observacao: "Conta Simples automático (pela venda do Agente Pro)", extrato_id: l.id,
      }).select("id").single();
      if (e) { if (feitas.length) await sb.from("stfv_baixas").delete().in("id", feitas); return null; }
      feitas.push(b.id);
      resta = r2(resta - pagar);
    }
    return feitas[0] ?? null;
  }

  for (const l of pend) {
    const v = Number(l.valor), tipo = String(l.detalhe?.tipo ?? ""), nome = String(l.detalhe?.nome ?? ""), pix = l.detalhe?.pix ?? null;
    const jb = livresB.findIndex((b: any) => b.data === l.data && Math.abs(b.valor - v) < 0.005);
    if (jb >= 0) { const b = livresB.splice(jb, 1)[0]; await marcar(l, { status: "conciliado", baixa_id: b.id }, "ja_lancado"); continue; }
    const jt = livresT.findIndex((t: any) => Math.abs(t.valor - v) < 0.005 && dias(t.data, l.data) <= 1);
    if (jt >= 0) { const t = livresT.splice(jt, 1)[0]; await marcar(l, { status: "conciliado", transferencia_id: t.id }, "ja_lancado"); continue; }

    if (v > 0 && /ASAAS/i.test(nome) && cAsaas) {
      const doAsaas = (transfs ?? []).find((t: any) => t.conta_origem_id === cAsaas.id && Math.abs(Number(t.valor) - v) < 0.005 && dias(t.data, l.data) <= 2
        && t.conta_destino_id !== cCS.id && !ligT.some((x: any) => x.transferencia_id === t.id && x.conta_id === t.conta_destino_id));
      if (doAsaas) {
        await sb.from("stfv_transferencias").update({ conta_destino_id: cCS.id, descricao: "Transferência Asaas → Conta Simples (automático)" }).eq("id", doAsaas.id);
        await marcar(l, { status: "conciliado", transferencia_id: doAsaas.id }, "transferencia");
        continue;
      }
      const { data: t, error } = await sb.from("stfv_transferencias").insert({ conta_origem_id: cAsaas.id, conta_destino_id: cCS.id, descricao: "Transferência Asaas → Conta Simples (automático)", data: l.data, valor: r2(v) }).select("id").single();
      if (error) { await marcar(l, {}, `conferir: ${error.message}`); continue; }
      (transfs ?? []).push({ id: t.id, data: l.data, valor: v, conta_origem_id: cAsaas.id, conta_destino_id: cCS.id });
      await marcar(l, { status: "conciliado", transferencia_id: t.id }, "transferencia");
      continue;
    }

    if (v > 0 && (tipo === "PIX_IN" || /recebimento via pix/i.test(tipo))) {
      if (pix?.qs_ref) {
        const b1 = await pelaVenda(l, String(pix.qs_ref), v);
        if (b1) { await marcar(l, { status: "conciliado", baixa_id: b1 }, "venda"); continue; }
      }
      const nomes = [nome, pix?.cliente ?? "", ...((pix?.pessoas ?? []) as string[])];
      const { esc, por, lista } = await escolher("receber", v, l.data, nomes, 60);
      if (!esc) {
        await marcar(l, { detalhe: { ...l.detalhe, sugestoes: lista.slice(0, 5).map((c: any) => c.id) } },
          pix ? `conferir: Pix gerado pelo QS, mas a conta a receber dessa venda ainda não está no financeiro`
            : lista.length ? `conferir: ${lista.length} contas a receber com esse valor, nome não confirma` : "conferir: nenhuma conta a receber em aberto com esse valor");
        continue;
      }
      const saldo = Number(esc.saldo);
      const { data: b, error } = await sb.from("stfv_baixas").insert({
        parcela_id: esc.id, data: l.data, valor: r2(Math.min(v, saldo)), juros: r2(Math.max(0, v - saldo)), conta_id: cCS.id,
        forma_pagamento: esc.forma_pagamento ?? "pix", observacao: `Conta Simples automático (${por})${pix ? " · Pix do QS" : ""}`,
      }).select("id").single();
      if (error) { await marcar(l, {}, `conferir: ${error.message}`); continue; }
      await marcar(l, { status: "conciliado", baixa_id: b.id }, "baixa");
      continue;
    }

    if (v > 0 && /RENTABILIDADE|RENDIMENTO|CDI/i.test(tipo + " " + (l.descricao ?? "")) && catRend) {
      const { data: lanc, error: e1 } = await sb.from("stfv_lancamentos").insert({
        tipo: "receber", pessoa_id: null, data_competencia: l.data, descricao: "Rentabilidade CDI - Conta Simples", valor: r2(v), categoria_id: catRend.id,
        origem: "Conta Simples automático", condicao: "avista", parcelas_total: 1,
      }).select("id").single();
      if (e1) { await marcar(l, {}, `conferir: ${e1.message}`); continue; }
      const { data: par } = await sb.from("stfv_parcelas").insert({ lancamento_id: lanc.id, numero: 1, vencimento: l.data, valor: r2(v), conta_id: cCS.id }).select("id").single();
      const { data: b } = await sb.from("stfv_baixas").insert({ parcela_id: par.id, data: l.data, valor: r2(v), conta_id: cCS.id, observacao: "Conta Simples automático (rendimento)" }).select("id").single();
      await marcar(l, { status: "conciliado", baixa_id: b.id }, "rendimento");
      continue;
    }

    if (v < 0 && tipo === "PIX_OUT") {
      const { esc, por, lista } = await escolher("pagar", -v, l.data, [nome], 10);
      if (!esc) {
        await marcar(l, { detalhe: { ...l.detalhe, sugestoes: lista.slice(0, 5).map((c: any) => c.id) } },
          lista.length ? `conferir: ${lista.length} contas a pagar com esse valor, nome não confirma` : "conferir: nenhuma conta a pagar em aberto com esse valor");
        continue;
      }
      const saldo = Number(esc.saldo);
      const { data: b, error } = await sb.from("stfv_baixas").insert({
        parcela_id: esc.id, data: l.data, valor: r2(Math.min(-v, saldo)), juros: r2(Math.max(0, -v - saldo)), conta_id: cCS.id,
        forma_pagamento: esc.forma_pagamento ?? "pix", observacao: `Conta Simples automático (${por})`,
      }).select("id").single();
      if (error) { await marcar(l, {}, `conferir: ${error.message}`); continue; }
      await marcar(l, { status: "conciliado", baixa_id: b.id }, "pagamento");
      continue;
    }

    if (/SECURED_CARD/i.test(tipo)) { await marcar(l, {}, "conferir: movimento de limite do cartão Conta Simples"); continue; }
    await marcar(l, {}, `conferir: movimento "${tipo}" fica para conferência`);
  }
  const { count } = await sb.from("stfv_extrato_bancario").select("id", { count: "exact", head: true }).eq("conta_id", cCS.id).eq("status", "pendente");
  return fim(sb, { desde, lidos: linhas.length, pendentes: count ?? 0, feitos });
}

async function fim(sb: any, r: Record<string, unknown>) {
  const valor = JSON.stringify({ em: new Date().toISOString(), ...r });
  const { data } = await sb.from("stfv_config").update({ valor }).eq("chave", "contasimples_ultima_sync").select("chave");
  if (!data?.length) await sb.from("stfv_config").insert({ chave: "contasimples_ultima_sync", valor });
  return r;
}
