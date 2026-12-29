// casamento.ts — regra única de reconhecimento dos Pix (usada por pix-verificar, pix-qs e contasimples-sync).
// A Conta Simples não repassa a identificação (txid) no extrato, então:
//   1) mesmo valor + pago depois de gerado (até 48 h) e só 1 Pix aguardando com esse valor -> "valor_horario"
//   2) empate -> nome de quem pagou × nomes da venda (cliente + todos do "Quem vai"); 1 só bate -> "valor_nome"
//   3) continua empatado -> "conferir" (alguém escolhe com um clique)
// Se um dia o txid vier no extrato, casa por ele ("identificacao").
// deno-lint-ignore-file no-explicit-any
const limpa = (s: string | undefined) => (s ?? "").replace(/[\s\u200B "']/g, "");
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z ]/g, " ");
const PARTICULAS = new Set(["DA", "DE", "DO", "DAS", "DOS", "E", "LTDA", "ME", "EIRELI"]);
const tokens = (s: string) => new Set(norm(s).split(/\s+/).filter((t) => t.length >= 3 && !PARTICULAS.has(t)));
function parecido(pagador: string | null, nomes: string[]): number {
  if (!pagador) return 0;
  const tp = tokens(pagador);
  let melhor = 0;
  for (const n of nomes) { let k = 0; for (const t of tokens(n)) if (tp.has(t)) k++; melhor = Math.max(melhor, k); }
  return melhor;
}
export const JANELA = 48 * 3600_000;
// A Conta Simples manda o valor sempre positivo (até o Pix ENVIADO); o sentido vem do tipo do movimento.
export const subtipo = (t: Record<string, any>) => String(t.transactionType?.subType ?? "");
export const ehPixRecebido = (t: Record<string, any>) => subtipo(t) === "PIX_IN" || (!subtipo(t) && /recebimento via pix/i.test(String(t.transactionType?.description ?? "")));
export function sinalContaSimples(t: Record<string, any>): 1 | -1 {
  const st = subtipo(t), d = String(t.transactionType?.description ?? "");
  if (/_IN$/.test(st)) return 1;
  if (/_OUT$/.test(st) || /enviad|pagamento|transfer[eê]ncia de limite|tarifa|d[eé]bito|saque|compra/i.test(d)) return -1;
  return 1;
}

/** Lê o extrato da Conta Simples (só leitura) de `desde` até amanhã. */
export async function extratoContaSimples(desde: Date): Promise<Record<string, unknown>[]> {
  const key = limpa(Deno.env.get("CONTASIMPLES_API_KEY")), secret = limpa(Deno.env.get("CONTASIMPLES_API_SECRET"));
  if (!key || !secret) throw new Error("Faltam as chaves da Conta Simples");
  const base = "https://api.contasimples.com";
  const tk = await fetch(`${base}/oauth/v1/access-token`, { method: "POST", headers: { Authorization: "Basic " + btoa(`${key}:${secret}`), "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=client_credentials" });
  if (!tk.ok) throw new Error(`Conta Simples recusou o acesso (${tk.status})`);
  const token = (await tk.json()).access_token;
  const ate = new Date(Date.now() - 3 * 3600_000 + 86400_000);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const trans: Record<string, unknown>[] = [];
  let cursor: string | undefined, pags = 0;
  do {
    const q = new URLSearchParams({ startDate: fmt(desde), endDate: fmt(ate), limit: "50", sorting: "transactionDate:ASC" });
    if (cursor) q.set("nextPageStartKey", cursor);
    const r = await fetch(`${base}/statements/v1/banking?${q}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!r.ok) throw new Error(`Extrato da Conta Simples falhou (${r.status})`);
    const j = await r.json();
    trans.push(...(j.transactions ?? []));
    cursor = j.nextPageStartKey; pags++;
  } while (cursor && pags < 20);
  return trans;
}

/** Roda o casamento com o cliente `sb` (membro ou service role). Devolve o resumo. */
export async function casar(sb: any): Promise<{ verificados: number; recebidos: unknown[]; conferir: number }> {
  // 29/12: NÃO expira antes de ler o extrato. Com a Conta Simples fora do ar (23–29/12, chave recusada), o Pix
  // pago virava "expirado" sem nunca ter sido conferido e não era mais reconhecido. Agora só expira depois da leitura.
  const limite = new Date(Date.now() - JANELA).toISOString();
  const { data: abertos, error } = await sb.from("stfv_pix_cobrancas").select("*").in("status", ["pendente", "conferir"]).order("criado_em");
  if (error) throw new Error(error.message);
  await sb.from("stfv_config").update({ valor: new Date().toISOString(), atualizado_em: new Date().toISOString() }).eq("chave", "pix_ultima_verificacao");
  if (!abertos?.length) return { verificados: 0, recebidos: [], conferir: 0 };
  // (a leitura do extrato abaixo lança erro se a Conta Simples estiver fora: aí nada expira)
  const { data: jaUsadas } = await sb.from("stfv_pix_cobrancas").select("transacao_banco_id").eq("status", "recebido").gte("recebido_em", new Date(Date.now() - 7 * 86400_000).toISOString());
  const usados = new Set((jaUsadas ?? []).map((x: any) => String(x.transacao_banco_id)));
  const desde = new Date(Math.min(...abertos.map((p: any) => new Date(p.criado_em).getTime())) - 86400_000);
  const trans = await extratoContaSimples(desde);
  const entradas = trans.filter((t) => ehPixRecebido(t) && Number(t.brlAmount) > 0 && Number(t.status) !== 1 && !usados.has(String(t.id)))
    .sort((a, b) => String(a.transactionDate).localeCompare(String(b.transactionDate)));
  const livres = new Map<string, any>(abertos.map((p: any) => [p.id, { ...p, status: "pendente", candidato: null }]));
  const recebidos: unknown[] = [];
  for (const t of entradas) {
    const quando = new Date(String(t.transactionDate)).getTime();
    const pagador = (t.sourceDestinationName as string | undefined) ?? null;
    const txt = JSON.stringify(t).toUpperCase();
    const pend = [...livres.values()].filter((p) => p.status === "pendente");
    let escolhido = pend.find((p) => txt.includes(String(p.txid).toUpperCase()));
    let por = "identificacao";
    if (!escolhido) {
      const cand = pend.filter((p) => Math.abs(Number(p.valor) - Number(t.brlAmount)) < 0.005 && quando >= new Date(p.criado_em).getTime() - 10 * 60_000 && quando <= new Date(p.criado_em).getTime() + JANELA);
      if (cand.length === 1) { escolhido = cand[0]; por = "valor_horario"; }
      else if (cand.length > 1) {
        const notas = cand.map((p) => ({ p, n: parecido(pagador, [p.cliente_nome ?? "", ...(p.pessoas ?? [])].filter(Boolean)) }));
        const max = Math.max(...notas.map((x) => x.n));
        const melhores = notas.filter((x) => x.n === max);
        if (max > 0 && melhores.length === 1) { escolhido = melhores[0].p; por = "valor_nome"; }
        else {
          const candidato = { transacao_id: String(t.id), data: t.transactionDate, valor: t.brlAmount, pagador };
          for (const x of (max > 0 ? melhores : notas)) { x.p.status = "conferir"; x.p.candidato = candidato; }
          continue;
        }
      }
    }
    if (!escolhido) continue;
    escolhido.status = "recebido";
    const { error: e2 } = await sb.from("stfv_pix_cobrancas").update({
      status: "recebido", identificado_por: por, recebido_em: t.transactionDate, transacao_banco_id: String(t.id), pagador_nome: pagador, candidato: null,
      detalhe_banco: { transactionType: t.transactionType, description: t.description ?? null, notes: t.notes ?? null, sourceDestinationName: pagador, transactionDate: t.transactionDate, brlAmount: t.brlAmount },
    }).eq("id", escolhido.id);
    if (!e2) recebidos.push({ txid: escolhido.txid, por, pagador });
  }
  let conferir = 0;
  for (const p of livres.values()) {
    if (p.status === "conferir") { conferir++; await sb.from("stfv_pix_cobrancas").update({ status: "conferir", candidato: p.candidato }).eq("id", p.id); }
    else if (p.status === "pendente") await sb.from("stfv_pix_cobrancas").update({ status: "pendente", candidato: null }).eq("id", p.id).eq("status", "conferir");
  }
  // Extrato lido com sucesso: agora sim, o que passou de 48 h sem pagamento expira.
  await sb.from("stfv_pix_cobrancas").update({ status: "expirado" }).eq("status", "pendente").lt("criado_em", limite);
  return { verificados: abertos.length, recebidos, conferir };
}

// Pix "copia e cola" (BR Code do Banco Central)
const campo = (id: string, v: string) => `${id}${String(v.length).padStart(2, "0")}${v}`;
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) { crc ^= s.charCodeAt(i) << 8; for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff; }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
export function brCode(d: { chave: string; nome: string; cidade: string; valor: number; txid: string; mensagem?: string }): string {
  const txid = d.txid.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***";
  const nome = semAcento(d.nome).toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 25);
  const cidade = semAcento(d.cidade).toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 15);
  let conta = campo("00", "br.gov.bcb.pix") + campo("01", d.chave.trim());
  const msg = semAcento(d.mensagem ?? "").replace(/[^A-Za-z0-9 .\-/]/g, "");
  if (msg) conta += campo("02", msg.slice(0, Math.max(0, 99 - conta.length - 4)));
  const corpo = campo("00", "01") + campo("26", conta) + campo("52", "0000") + campo("53", "986") + campo("54", d.valor.toFixed(2)) + campo("58", "BR") + campo("59", nome) + campo("60", cidade) + campo("62", campo("05", txid)) + "6304";
  return corpo + crc16(corpo);
}
export function novoTxid(prefixo = "STFV"): string {
  const alf = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const r = crypto.getRandomValues(new Uint8Array(6));
  return prefixo + Array.from(r, (x) => alf[x % alf.length]).join("");
}
