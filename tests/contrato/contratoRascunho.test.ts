// 0526 (15/12): rascunho do contrato. Regras puras (api/_contratoRascunho.js) e as ações
// rodando inteiras em api/closer.js com um banco DE MENTIRA — nada sai pra rede.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.SUPABASE_URL = "https://sb.exemplo";
process.env.SUPABASE_SERVICE_ROLE_KEY = "chave";
process.env.ZAPSIGN_API_TOKEN = "tk-zap";
process.env.ZAPSIGN_WEBHOOK_SECRET = "segredo-longo-123";
delete process.env.BITRIX_WEBHOOK_BASE;

import { aplicarRascunho, camposDoRascunho } from "../../api/_contratoRascunho.js";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = id(90), OUTRO = id(91), NEG = id(80), LEAD = id(81), VENDA = id(82);
const CLI = { carlos: id(1), ana: id(2) }, VP = { carlos: id(11), ana: id(12) };
const ficha = (cid: string, nome: string, cpf: string) => ({
  id: cid, nome, cpf, rg: "", nascimento: "1980-01-01", email: `${nome.split(" ")[0].toLowerCase()}@x.com`, telefone: "5585999990000", mesclado_em_id: null,
  endereco_rua: "Rua A", endereco_numero: "1", endereco_complemento: "", endereco_bairro: "Centro", endereco_cidade: "Fortaleza", endereco_estado: "CE", endereco_cep: "60000000",
});
const FICHAS = [ficha(CLI.carlos, "Carlos Silva", "11144477735"), ficha(CLI.ana, "Ana Silva", "52998224725")];
const pessoa = (vp: string, cli: string, o: object) => ({
  id: vp, cliente_id: cli, comprador: false, vinculo: "conjuge", menor: false, responsavel_cliente_id: null, valor: null, aereo_incluso: null, removida_em: null, bitrix_deal_id: null, ...o,
});

type Linha = { negocio_id?: string; venda_pessoa_id: string | null; campos: any; sugestao: any; salvo_em: string; salvo_por: string };
let db: { rascunhos: Linha[]; contratos: any[]; dono: string; valorAna: number; semTabela: boolean; quebrado: boolean; escritas: string[]; zap: any[]; zapFalha: boolean };
beforeEach(() => { db = { rascunhos: [], contratos: [], dono: U, valorAna: 10000, semTabela: false, quebrado: false, escritas: [], zap: [], zapFalha: false }; });

const R = (x: unknown, s = 200) => ({ ok: s < 400, status: s, json: async () => x, text: async () => (x == null ? "" : JSON.stringify(x)) });
const param = (u: string, re: RegExp) => (u.match(re) || [])[1] || null;
(globalThis as { fetch: unknown }).fetch = async (url: string, init: { method?: string; body?: string } = {}) => {
  const method = init.method || "GET";
  let body: any = null;
  try { body = init.body ? JSON.parse(init.body) : null; } catch { /* pdf */ }
  if (url.endsWith("/auth/v1/user")) return R({ id: U });
  if (url.includes("/storage/v1/object/contratos/")) return R({ Key: "ok" });
  if (url.startsWith("https://api.zapsign.com.br/")) {
    db.zap.push(body);
    if (db.zapFalha) return R({ detail: "fora" }, 500);
    return R({ token: `aaaaaaaa-0000-4000-8000-${String(db.zap.length).padStart(12, "0")}`, open_id: 1, signers: body.signers.map((s: any) => ({ email: s.email, sign_url: "https://zap/x" })) }, 201);
  }
  const p = url.replace("https://sb.exemplo/rest/v1/", "");
  if (method !== "GET") db.escritas.push(`${method} ${p.split("?")[0]}`);
  if (p.startsWith("qs_contrato_rascunhos")) {
    if (db.semTabela) return R({ code: "PGRST205", message: "Could not find the table 'public.qs_contrato_rascunhos' in the schema cache" }, 404);
    if (db.quebrado) return R({ message: "banco caiu" }, 500);
    if (method === "POST") {
      assert.ok(p.includes("on_conflict=chave"));
      db.rascunhos = db.rascunhos.filter((r) => r.venda_pessoa_id !== body.venda_pessoa_id).concat(body);
      return R(null, 201);
    }
    assert.ok(p.includes(`negocio_id=eq.${NEG}`), "sempre filtrado pelo dono");
    if (method === "DELETE") {
      const vp = param(p, /venda_pessoa_id=eq\.([0-9a-f-]+)/);
      assert.ok(vp || p.includes("venda_pessoa_id=is.null"), "nunca apaga sem dizer de quem");
      db.rascunhos = db.rascunhos.filter((r) => r.venda_pessoa_id !== vp);
      return R(null);
    }
    return R(db.rascunhos);
  }
  if (p.startsWith("qs_users?select=id,name,role")) return R([{ id: U, name: "Closer Teste", role: "closer", setores: [], is_active: true }]);
  if (p.startsWith("qs_users?select=name")) return R([{ name: "Closer Teste" }]);
  if (p.startsWith("qs_closer_negocios?select=")) return R([{ id: NEG, lead_id: LEAD, closer_id: db.dono, etapa: "em_negociacao", ficha: null, valor_previsto: null, viagem_id: null, status_contrato: null }]);
  if (p.startsWith("qs_contrato_config")) return R([]);
  if (p.startsWith("qs_vendas?select=")) return R([{ id: VENDA, cliente_id: CLI.carlos, valor_total: 40000, pagamento: { forma: "pix", condicao: "avista" }, condicao_especial: false, condicao_obs: null, observacoes: null }]);
  if (p.startsWith("qs_venda_itens?")) return R([{ id: "i1", tipo: "pacote", nome: "Pacote Itália", data_inicio: "2027-05-01", data_fim: "2027-05-15", dados: { destino: "Itália" }, passageiros: [], valor: 40000, status: "ativo", ordem: 0 }]);
  if (p.startsWith("qs_venda_pessoas?select=")) return R([pessoa(VP.carlos, CLI.carlos, { comprador: true, vinculo: null }), pessoa(VP.ana, CLI.ana, { valor: db.valorAna })]);
  if (p.startsWith("passageiros?")) return R([]);
  if (p.startsWith("qs_leads?select=")) return R([{ id: LEAD, full_name: "Carlos Silva", email: "carlos@x.com", phone: "5585999990000", bitrix_id: null, cliente_id: CLI.carlos }]);
  if (p.startsWith("rel_clientes?select=")) {
    const ids = param(p, /id=in\.\(([^)]*)\)/)?.split(",") ?? [param(p, /[?&]id=eq\.([0-9a-f-]+)/)];
    return R(FICHAS.filter((f) => ids.includes(f.id)));
  }
  if (p.startsWith("rel_clientes?id=eq.") && method === "PATCH") return R(null);
  if (p.startsWith("qs_contratos?select=id,link_assinatura")) return R(db.contratos.slice(-1));
  if (p.startsWith("qs_contratos?select=")) return R([]);
  if (p === "qs_contratos" && method === "POST") { const k = { ...body, id: id(900 + db.contratos.length) }; db.contratos.push(k); return R([k], 201); }
  if (p.startsWith("qs_contratos?") && method === "PATCH") return R(null);
  if (p === "rpc/contrato_registrar_status") return R(body.p_status);
  throw new Error(`url inesperada ${method} ${url}`);
};

const { default: handler } = await import("../../api/closer.js");
async function chamar(corpo: Record<string, unknown>) {
  const out: { status: number; json: any } = { status: 0, json: null };
  const res = { status(s: number) { out.status = s; return this; }, json(j: unknown) { out.json = j; return out; }, setHeader() {} };
  await handler({ method: "POST", url: "/api/closer", query: {}, headers: { authorization: "Bearer jwt" }, body: { negocioId: NEG, ...corpo } } as never, res as never);
  return out;
}
const abrir = (vendaPessoaId?: string) => chamar({ acao: "contrato-previa", vendaPessoaId }).then((r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; });
async function salvar(mudancas: object, vendaPessoaId?: string) {
  const p = await abrir(vendaPessoaId);
  return chamar({ acao: "contrato-rascunho-salvar", vendaPessoaId, campos: { ...p.campos, ...mudancas }, previa: { campos: p.campos, origem: p.origem } });
}

// ── Regras puras ────────────────────────────────────────────────────────────
test("rascunho: o mudado à mão fica; o resto acompanha a venda; fonte vazia não apaga; conflito avisa", () => {
  const sugestao = { nome: "Ana", valor_total: "10.000,00", destino: "Itália", data_venda: "12/12/2026", rg: "1" };
  const campos = { ...sugestao, valor_total: "9.500,00", rg: "" };
  const r = aplicarRascunho({ ...sugestao, data_venda: "15/12/2026", destino: "" }, { campos, sugestao });
  assert.equal(r.campos.valor_total, "9.500,00");
  assert.equal(r.campos.rg, "", "campo apagado à mão continua vazio");
  assert.equal(r.campos.data_venda, "15/12/2026", "data de hoje acompanha");
  assert.equal(r.campos.destino, "Itália", "fonte sumiu: fica o do rascunho");
  assert.deepEqual(r.conflitos, []);
  assert.deepEqual(aplicarRascunho({ ...sugestao, valor_total: "11.000,00" }, { campos, sugestao }).conflitos, ["valor_total"]);
  assert.deepEqual(aplicarRascunho({ ...sugestao, valor_total: "9500" }, { campos, sugestao }).conflitos, [], "a venda chegou no mesmo valor");
});
test("rascunho: só campos conhecidos, com limite, sem mexer no que foi digitado", () => {
  const c = camposDoRascunho({ nome: " Ana  ", hack: "x", rg: "9".repeat(999), tipo: "outro" }) as Record<string, string>;
  assert.equal(c.nome, " Ana  ");
  assert.equal("hack" in c, false);
  assert.equal(c.rg.length, 300);
  assert.equal(c.tipo, "pacote");
});

// ── As ações inteiras ───────────────────────────────────────────────────────
test("salva incompleto, volta igual ao reabrir, e não toca em mais nada", async () => {
  const s = await salvar({ roteiro: "Dia 1: Roma", cpf: "", nome: "" });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.deepEqual(db.escritas, ["POST qs_contrato_rascunhos"], "não envia, não muda etapa, não grava cadastro");
  assert.equal(db.zap.length, 0);
  const p = await abrir();
  assert.equal(p.rascunho.campos.roteiro, "Dia 1: Roma");
  assert.equal(p.rascunho.campos.cpf, "");
  assert.equal(p.rascunho.campos.nome, "");
  assert.equal(p.rascunho.salvoPor, "Closer Teste");
  assert.equal(p.campos.nome, "Carlos Silva", "a sugestão original continua disponível");
});
test("um rascunho por pessoa; salvar de novo troca; descartar apaga só o dela", async () => {
  await salvar({ roteiro: "cartão" });
  await salvar({ roteiro: "ana 1" }, VP.ana);
  await salvar({ roteiro: "ana 2" }, VP.ana);
  assert.equal(db.rascunhos.length, 2);
  assert.equal((await abrir(VP.ana)).rascunho.campos.roteiro, "ana 2");
  assert.equal((await abrir(VP.carlos)).rascunho, null);
  const fam = await chamar({ acao: "contrato-familia" });
  assert.deepEqual(fam.json.pessoas.map((x: any) => Boolean(x.rascunho_em)), [false, true]);
  assert.equal((await chamar({ acao: "contrato-rascunho-descartar", vendaPessoaId: VP.ana })).status, 200);
  assert.equal((await abrir(VP.ana)).rascunho, null);
  assert.equal((await abrir()).rascunho.campos.roteiro, "cartão");
});
test("cartão de outro closer: não lê, não salva, não apaga", async () => {
  await salvar({ roteiro: "x" });
  db.dono = OUTRO;
  for (const acao of ["contrato-previa", "contrato-rascunho-salvar", "contrato-rascunho-descartar"]) {
    assert.equal((await chamar({ acao, campos: {}, previa: { campos: {} } })).status, 403, acao);
  }
  assert.equal(db.rascunhos.length, 1);
});
test("enviou: o rascunho some. ZapSign falhou: o rascunho fica", async () => {
  await salvar({ roteiro: "x" }, VP.ana);
  const p = await abrir(VP.ana);
  const envio = { acao: "contrato-enviar", vendaPessoaId: VP.ana, campos: p.rascunho.campos, previa: { campos: p.campos, origem: p.origem } };
  db.zapFalha = true;
  assert.equal((await chamar(envio)).json.ok, false);
  assert.equal(db.rascunhos.length, 1);
  db.zapFalha = false;
  assert.equal((await chamar(envio)).json.ok, true);
  assert.equal(db.rascunhos.length, 0);
});
test("enviar para todos usa o rascunho de quem tem; se a venda mudou depois, não manda essa pessoa", async () => {
  await salvar({ valor_total: "9.500,00" }, VP.ana);
  db.valorAna = 12000;
  const r = await chamar({ acao: "contrato-enviar", vendaPessoaIds: [VP.ana] });
  const por = Object.fromEntries(r.json.resultados.map((x: any) => [x.vendaPessoaId, x]));
  assert.equal(por[VP.carlos].resultado, "enviado");
  assert.equal(por[VP.ana].resultado, "erro");
  assert.match(por[VP.ana].motivo, /mudou depois do rascunho/);
  assert.equal(db.rascunhos.length, 1);

  db.valorAna = 10000;
  await chamar({ acao: "contrato-enviar", vendaPessoaIds: [VP.ana] });
  assert.equal(db.contratos.find((k) => k.venda_pessoa_id === VP.ana).campos.valor_total, "9.500,00");
  assert.equal(db.rascunhos.length, 0);
});
test("banco sem a 0526: contrato segue como antes, sem botão; salvar explica", async () => {
  db.semTabela = true;
  const p = await abrir();
  assert.equal(p.rascunhoLigado, false);
  assert.equal(p.rascunho, null);
  const s = await salvar({});
  assert.equal(s.status, 409);
  assert.match(s.json.error, /0526/);
  assert.equal((await chamar({ acao: "contrato-enviar", vendaPessoaIds: [VP.ana] })).json.ok, true);
});
test("erro ao ler o rascunho NÃO vira envio sem ele", async () => {
  db.quebrado = true;
  assert.equal((await chamar({ acao: "contrato-enviar", vendaPessoaIds: [VP.ana] })).status, 500);
  assert.equal(db.zap.length, 0);
});
