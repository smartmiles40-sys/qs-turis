// App do viajante (Fase 4, 01/12/2026): lógica pura da API + o roteador com o
// banco trocado por um dublê (nada vai à rede).
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  validarRef, refsDaResposta, assinarToken, verificarToken, emitirPar, segredoValido,
  gerarCodigo6, codigoValido, tokenLinkValido, gerarTokenLink, codigoAcessoLinkValido, hashSegredo,
  cpfValido, normalizarIdentificador, variacoesTelefone, limparFicha, criarLimitador,
  validarPedidoUpload, montarCaminhoUpload, caminhoUploadValido, categoriaExp, nomeSeguro,
  ehFaltaDeContrato, resumoSeguro, corpoErro, statusDoErro, origensPermitidas, origemPermitida,
  ipDoPedido, bearer, primeiroNome,
  // @ts-expect-error — módulo JS das funções da Vercel, sem tipos
} from "../../api/_appViajante.js";

const SEG = "x".repeat(40);
const CLI = "11111111-1111-4111-8111-111111111111";
const CLI2 = "22222222-2222-4222-8222-222222222222";
const SID = "33333333-3333-4333-8333-333333333333";
const PAX = "44444444-4444-4444-8444-444444444444";
const EXP = "55555555-5555-4555-8555-555555555555";
const RELV = "66666666-6666-4666-8666-666666666666";

describe("ref", () => {
  test("aceita exp/rel com uuid e normaliza", () => {
    assert.deepEqual(validarRef(`EXP:${PAX.toUpperCase()}`), { tipo: "exp", id: PAX, sub: null, ref: `exp:${PAX}`, base: `exp:${PAX}` });
    assert.equal(validarRef(`rel:${RELV}`)?.tipo, "rel");
  });
  test("aceita a ref do personalizado com o viajante (0440: rel:<viagem>:<cliente>)", () => {
    assert.deepEqual(validarRef(`rel:${RELV}:${CLI.toUpperCase()}`), { tipo: "rel", id: RELV, sub: CLI, ref: `rel:${RELV}:${CLI}`, base: `rel:${RELV}` });
  });
  test("recusa lixo", () => {
    for (const r of [null, "", "exp:", `xyz:${PAX}`, `exp:${PAX}x`, `exp:${PAX};drop`, `exp:../${PAX}`, "exp:1", `exp: ${PAX}`,
      `exp:${PAX}:${CLI}`, `rel:${RELV}:`, `rel:${RELV}:nao-uuid`, `rel:${RELV}:${CLI}:${PAX}`])
      assert.equal(validarRef(r), null, String(r));
  });
  test("refsDaResposta acha ref em qualquer formato e ignora inválida", () => {
    const r = refsDaResposta({ viagens: [{ ref: `exp:${PAX}`, titulo: "A" }, { ref: "rel:nao-uuid" }], grupos: { rel: [{ ref: `REL:${RELV}` }] } });
    assert.deepEqual([...r].sort(), [`exp:${PAX}`, `rel:${RELV}`]);
    assert.equal(refsDaResposta(null).size, 0);
    assert.equal(refsDaResposta([{ ref: 123 }]).size, 0);
  });
});

describe("token", () => {
  const base = { iss: "qs-app-viajante", aud: "app-viajante", sub: CLI, sid: SID, papel: "viajante", typ: "acesso" };
  test("segredo curto não serve", () => {
    assert.equal(segredoValido("curto"), false);
    assert.throws(() => assinarToken(base, "curto"));
  });
  test("assina e confere", () => {
    const agora = Date.now();
    const p = emitirPar({ clienteId: CLI, sid: SID, geracao: 3, segredo: SEG, agora });
    const a = verificarToken(p.acesso.token, SEG, { typ: "acesso", agora });
    assert.equal(a.ok, true);
    assert.equal(a.payload.sub, CLI);
    const r = verificarToken(p.renovar.token, SEG, { typ: "renovar", agora });
    assert.equal(r.payload.gen, 3);
  });
  test("token de renovar não vale como acesso (e vice-versa)", () => {
    const p = emitirPar({ clienteId: CLI, sid: SID, geracao: 1, segredo: SEG });
    assert.equal(verificarToken(p.renovar.token, SEG, { typ: "acesso" }).ok, false);
    assert.equal(verificarToken(p.acesso.token, SEG, { typ: "renovar" }).ok, false);
  });
  test("expira", () => {
    const agora = Date.now();
    const p = emitirPar({ clienteId: CLI, sid: SID, geracao: 1, segredo: SEG, agora, duracaoAcesso: 60 });
    assert.deepEqual(verificarToken(p.acesso.token, SEG, { typ: "acesso", agora: agora + 61_000 }), { ok: false, erro: "sessao-expirada" });
  });
  test("assinatura de outro segredo / adulterado / alg none", () => {
    const t = assinarToken({ ...base, exp: Math.floor(Date.now() / 1000) + 60 }, SEG);
    assert.equal(verificarToken(t, "y".repeat(40), { typ: "acesso" }).ok, false);
    const [h, c, s] = t.split(".");
    const outro = Buffer.from(JSON.stringify({ ...base, sub: CLI2, exp: 9e9 })).toString("base64url");
    assert.equal(verificarToken(`${h}.${outro}.${s}`, SEG, { typ: "acesso" }).ok, false);
    const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    assert.equal(verificarToken(`${none}.${c}.`, SEG, { typ: "acesso" }).ok, false);
    assert.equal(verificarToken(`${none}.${c}.${s}`, SEG, { typ: "acesso" }).ok, false);
  });
  test("emissor, audiência, papel e sub conferidos", () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    for (const mud of [{ iss: "outro" }, { aud: "outro" }, { papel: "admin" }, { sub: "nao-uuid" }, { sid: undefined }, { exp: "9999999999" }]) {
      const t = assinarToken({ ...base, exp, ...mud }, SEG);
      assert.equal(verificarToken(t, SEG, { typ: "acesso" }).ok, false, JSON.stringify(mud));
    }
  });
  test("lixo não estoura", () => {
    for (const t of [undefined, "", "a.b", "a.b.c", "x".repeat(5000), "e30.e30.e30"]) assert.equal(verificarToken(t, SEG, {}).ok, false);
  });
});

describe("código e link", () => {
  test("6 dígitos", () => {
    for (let i = 0; i < 200; i++) assert.ok(codigoValido(gerarCodigo6()));
    assert.equal(codigoValido("12345"), false);
    assert.equal(codigoValido("12345a"), false);
  });
  test("token de link 43 base64url", () => {
    assert.ok(tokenLinkValido(gerarTokenLink()));
    assert.equal(tokenLinkValido("abc"), false);
  });
  test("código /a/ do ExpedAmigo", () => {
    assert.ok(codigoAcessoLinkValido("abcdefgh23"));
    assert.equal(codigoAcessoLinkValido("abcdefgh2l"), false); // l é ambíguo, não existe no alfabeto
    assert.equal(codigoAcessoLinkValido("ABCDEFGH23"), false);
  });
  test("hash depende do segredo e do contexto", () => {
    const a = hashSegredo(SEG, `codigo:${CLI}`, "123456");
    assert.match(a, /^[0-9a-f]{64}$/);
    assert.notEqual(a, hashSegredo(SEG, `codigo:${CLI2}`, "123456"));
    assert.notEqual(a, hashSegredo("z".repeat(40), `codigo:${CLI}`, "123456"));
  });
});

describe("identificador", () => {
  test("CPF com dígito verificador", () => {
    assert.ok(cpfValido("529.982.247-25"));
    assert.equal(cpfValido("52998224724"), false);
    assert.equal(cpfValido("11111111111"), false);
  });
  test("exatamente um campo", () => {
    assert.deepEqual(normalizarIdentificador({ cpf: "529.982.247-25" }), { tipo: "cpf", valor: "52998224725" });
    assert.deepEqual(normalizarIdentificador({ email: " Ana@Exemplo.com " }), { tipo: "email", valor: "ana@exemplo.com" });
    assert.deepEqual(normalizarIdentificador({ telefone: "(11) 98888-7777" }), { tipo: "telefone", valor: "11988887777" });
    assert.equal(normalizarIdentificador({ cpf: "52998224725", email: "a@b.co" }), null);
    assert.equal(normalizarIdentificador({}), null);
    assert.equal(normalizarIdentificador({ cpf: "123" }), null);
    assert.equal(normalizarIdentificador({ email: "a*@b.com" }), null);
    assert.equal(normalizarIdentificador({ email: "semarroba" }), null);
    assert.equal(normalizarIdentificador({ telefone: "11 9888 abc" }), null);
  });
  test("variações de telefone", () => {
    const v = variacoesTelefone("5511988887777");
    for (const x of ["11988887777", "5511988887777", "1188887777", "551188887777"]) assert.ok(v.includes(x), x);
    assert.ok(variacoesTelefone("1188887777").includes("11988887777"));
  });
});

describe("lista branca da ficha", () => {
  test("aceita e normaliza", () => {
    const r = limparFicha({ passaporte: " fz123456 ", passaporte_validade: "2030-02-28", endereco_estado: "sp", endereco_cep: "01310-100", pref_marcar_assento: true, paises_visitados: " Peru, Chile ", email: null });
    assert.equal(r.ok, true);
    assert.deepEqual(r.dados, { passaporte: "FZ123456", passaporte_validade: "2030-02-28", endereco_estado: "SP", endereco_cep: "01310100", pref_marcar_assento: true, paises_visitados: "Peru, Chile", email: null });
  });
  test("usa os mesmos nomes da app_ficha_salvar (0440): pessoa, perfil, saúde, milhas e viagem", () => {
    const r = limparFicha({ nascimento: "1990-05-01", camiseta: "M", saude: { problema_saude: "nao", medicamento_diario: false },
      milhas: [{ programa: "Smiles", numero: "123" }], quarto_desejado: "Twin", dividir_quarto_com: "Ana", pref_upgrade_classe: "executiva" });
    assert.equal(r.ok, true);
    assert.equal(limparFicha({ data_nascimento: "1990-05-01" }).erro, "campo-nao-permitido");
    assert.equal(limparFicha({ saude: { "x-y": "1" } }).erro, "dados-invalidos");
    assert.equal(limparFicha({ saude: { a: { b: 1 } } }).erro, "dados-invalidos");
    assert.equal(limparFicha({ milhas: "Smiles" }).erro, "dados-invalidos");
  });
  test("recusa campo fora da lista sem ecoar valor", () => {
    const r = limparFicha({ cpf: "52998224725", nome_completo: "X", cliente_id: CLI, email: "a@b.co" });
    assert.equal(r.ok, false);
    assert.equal(r.erro, "campo-nao-permitido");
    assert.deepEqual(r.campos.sort(), ["cliente_id", "cpf", "nome_completo"]);
    assert.ok(!JSON.stringify(r).includes("52998224725"));
  });
  test("recusa valor inválido", () => {
    const r = limparFicha({ passaporte_validade: "2030-02-30", pref_marcar_assento: "sim", condicoes_medicas: "x".repeat(2000) });
    assert.equal(r.erro, "dados-invalidos");
    assert.deepEqual(r.campos.sort(), ["condicoes_medicas", "passaporte_validade", "pref_marcar_assento"]);
  });
  test("recusa __proto__ / vazio / array", () => {
    assert.equal(limparFicha(JSON.parse('{"__proto__": {"x": 1}}')).ok, false);
    assert.equal(limparFicha({}).ok, false);
    assert.equal(limparFicha([]).ok, false);
    assert.equal(limparFicha(null).ok, false);
  });
});

describe("limitador em memória", () => {
  test("segura e libera na janela seguinte", () => {
    const l = criarLimitador({ max: 2, janelaMs: 1000 });
    assert.ok(l.tentar("a", 0));
    assert.ok(l.tentar("a", 10));
    assert.equal(l.tentar("a", 20), false);
    assert.ok(l.tentar("b", 20));
    assert.ok(l.tentar("a", 1001));
  });
  test("não cresce sem limite", () => {
    const l = criarLimitador({ max: 1, janelaMs: 1e9, maxChaves: 10 });
    for (let i = 0; i < 100; i++) l.tentar(`k${i}`, i);
    assert.ok(l.tamanho() <= 10);
  });
});

describe("upload", () => {
  test("pedido", () => {
    assert.equal(validarPedidoUpload({ tipo: "passaporte", mime: "image/jpeg", tamanho: 1000 }).ext, "jpg");
    assert.equal(validarPedidoUpload({ tipo: "passaporte", mime: "text/html", tamanho: 1000 }).ok, false);
    assert.equal(validarPedidoUpload({ tipo: "contrato", mime: "application/pdf", tamanho: 1000 }).ok, false);
    assert.equal(validarPedidoUpload({ tipo: "foto", mime: "image/png", tamanho: 16 * 1024 * 1024 }).erro, "arquivo-grande");
    assert.equal(validarPedidoUpload({ tipo: "foto", mime: "image/png", tamanho: -1 }).ok, false);
  });
  test("caminho exp no formato do QS e só a pasta da própria ref", () => {
    const c = montarCaminhoUpload({ ref: `exp:${PAX}`, expedicaoId: EXP, tipo: "passaporte", ext: "jpg", nome: "Passaporte Ána.JPG" });
    assert.equal(c.bucket, "arquivos-expedicoes");
    assert.match(c.path, new RegExp(`^${EXP}/passageiros/${PAX}/Documentos_pessoais/[0-9a-f-]{36}-Passaporte_Ana\\.jpg$`));
    assert.ok(caminhoUploadValido({ ref: `exp:${PAX}`, expedicaoId: EXP, tipo: "passaporte", path: c.path }));
    // outra pasta / outro passageiro / travessia
    assert.equal(caminhoUploadValido({ ref: `exp:${PAX}`, expedicaoId: EXP, tipo: "visto", path: c.path }), false);
    assert.equal(caminhoUploadValido({ ref: `exp:${CLI2}`, expedicaoId: EXP, tipo: "passaporte", path: c.path }), false);
    assert.equal(caminhoUploadValido({ ref: `exp:${PAX}`, expedicaoId: EXP, tipo: "passaporte", path: `${EXP}/passageiros/${PAX}/Documentos_pessoais/../../x.jpg` }), false);
    assert.equal(categoriaExp("visto").categoria, "Vistos");
  });
  test("caminho rel na pasta do cliente da sessão", () => {
    const c = montarCaminhoUpload({ ref: `rel:${RELV}`, clienteId: CLI, tipo: "rg_cnh", ext: "pdf", nome: "x.pdf", agora: 1764600000000 });
    assert.equal(c.bucket, "rel-documentos");
    assert.ok(caminhoUploadValido({ ref: `rel:${RELV}`, clienteId: CLI, tipo: "rg_cnh", path: c.path }));
    assert.equal(caminhoUploadValido({ ref: `rel:${RELV}`, clienteId: CLI2, tipo: "rg_cnh", path: c.path }), false);
    assert.equal(caminhoUploadValido({ ref: `rel:${RELV}`, clienteId: CLI, tipo: "passaporte", path: c.path }), false);
  });
  test("nome seguro", () => {
    assert.equal(nomeSeguro("../../etc/passwd"), "etc_passwd");
    assert.equal(nomeSeguro(""), "arquivo");
  });
});

describe("erros e http", () => {
  test("falta de contrato vira 503", () => {
    assert.ok(ehFaltaDeContrato({ status: 404, details: { code: "PGRST202", message: "Could not find the function" } }));
    assert.ok(ehFaltaDeContrato({ details: { code: "42P01" } }));
    assert.equal(ehFaltaDeContrato({ details: { code: "23505" } }), false);
    assert.equal(statusDoErro("em-preparacao"), 503);
  });
  test("resumo seguro não leva mensagem do banco", () => {
    const r = resumoSeguro({ status: 400, message: "Failing row contains (52998224725, FZ123456)", details: { code: "23514" } });
    assert.equal(r, "http=400 code=23514");
  });
  test("corpo de erro padronizado", () => {
    assert.deepEqual(corpoErro("nao-encontrado", undefined, { campos: [] }), { ok: false, erro: "nao-encontrado", mensagem: "Não encontrado.", campos: [] });
  });
  test("CORS", () => {
    const p = origensPermitidas({ APP_VIAJANTE_ORIGENS: "https://app.exemplo.com/, https://b.com", VERCEL_ENV: "production" });
    assert.ok(origemPermitida("https://app.exemplo.com", p));
    assert.ok(origemPermitida("capacitor://localhost", p));
    assert.equal(origemPermitida("http://localhost:5173", p), false);
    assert.equal(origemPermitida("https://mal.com", p), false);
    assert.equal(origemPermitida("null", p), false);
  });
  test("ip / bearer / nome", () => {
    assert.equal(ipDoPedido({ "x-forwarded-for": "1.1.1.1, 2.2.2.2" }), "1.1.1.1");
    assert.equal(ipDoPedido({ "x-vercel-forwarded-for": "3.3.3.3", "x-forwarded-for": "1.1.1.1" }), "3.3.3.3");
    assert.equal(bearer({ authorization: "Bearer abc.def.ghi" }), "abc.def.ghi");
    assert.equal(bearer({ authorization: "Basic x" }), "");
    assert.equal(primeiroNome("  Maria  da Silva"), "Maria");
  });
});

// ── Roteador com o banco num dublê ──────────────────────────────────────────
describe("roteador api/app-viajante.js", () => {
  const fetchOriginal = globalThis.fetch;
  const envOriginal = { ...process.env };
  type Resp = { status: number; body: unknown };
  let rotas: Array<[RegExp, (url: string, init: RequestInit) => Resp]> = [];
  let chamadas: string[] = [];

  beforeEach(() => {
    process.env.SUPABASE_URL = "https://db.teste";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
    process.env.APP_VIAJANTE_SEGREDO = SEG;
    delete process.env.SENTRY_DSN;
    rotas = [[/rpc\/qs_lp_rate_bump/, () => ({ status: 200, body: true })]];
    chamadas = [];
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      chamadas.push(`${init.method || "GET"} ${url}`);
      const r = rotas.find(([re]) => re.test(url));
      const resp = r ? r[1](url, init) : { status: 404, body: { code: "PGRST205", message: "Could not find the table" } };
      return new Response(JSON.stringify(resp.body), { status: resp.status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = fetchOriginal;
    process.env = { ...envOriginal };
  });

  function chamar(handler: (req: unknown, res: unknown) => Promise<unknown>, { method = "GET", query = {}, body = undefined as unknown, headers = {} as Record<string, string> }) {
    return new Promise<{ status: number; body: any; headers: Record<string, string> }>((resolve) => {
      const h: Record<string, string> = {};
      const res = {
        statusCode: 200,
        setHeader(k: string, v: string) { h[k.toLowerCase()] = v; },
        status(c: number) { this.statusCode = c; return this; },
        json(b: unknown) { resolve({ status: this.statusCode, body: b, headers: h }); return this; },
        end() { resolve({ status: this.statusCode, body: null, headers: h }); return this; },
      };
      handler({ method, query, body, headers }, res);
    });
  }
  async function carregar() {
    // @ts-expect-error — módulo JS
    return (await import("../../api/app-viajante.js")).default;
  }
  const tokenDe = (sub = CLI) => emitirPar({ clienteId: sub, sid: SID, geracao: 1, segredo: SEG }).acesso.token;
  const sessaoOk = (): [RegExp, () => Resp] => [/app_viajante_sessoes\?select/, () => ({ status: 200, body: [{ id: SID, cliente_id: CLI, papel: "viajante", revogada_em: null }] })];

  test("sem token → 401 padronizado", async () => {
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "minhas-viagens" } });
    assert.equal(r.status, 401);
    assert.equal(r.body.erro, "nao-autenticado");
  });

  test("sem segredo → 503 nao-configurado (status continua respondendo)", async () => {
    delete process.env.APP_VIAJANTE_SEGREDO;
    const h = await carregar();
    assert.equal((await chamar(h, { query: { acao: "minhas-viagens" } })).body.erro, "nao-configurado");
    const s = await chamar(h, { query: { acao: "status" } });
    assert.deepEqual([s.status, s.body.configurado], [200, false]);
  });

  test("RPC da 0440 ainda não existe → 503 em-preparacao", async () => {
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 404, body: { code: "PGRST202", message: "Could not find the function public.app_viagens_da_pessoa" } })]);
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "minhas-viagens" }, headers: { authorization: `Bearer ${tokenDe()}` } });
    assert.equal(r.status, 503);
    assert.equal(r.body.erro, "em-preparacao");
  });

  test("ref de outra pessoa → 404 e app_viagem nem é chamada", async () => {
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 200, body: [{ ref: `exp:${PAX}` }] })], [/rpc\/app_viagem$/, () => ({ status: 200, body: { segredo: 1 } })]);
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "viagem", ref: `rel:${RELV}` }, headers: { authorization: `Bearer ${tokenDe()}` } });
    assert.equal(r.status, 404);
    assert.ok(!chamadas.some((c) => /rpc\/app_viagem$/.test(c)));
    const ok = await chamar(h, { query: { acao: "viagem", ref: `exp:${PAX}` }, headers: { authorization: `Bearer ${tokenDe()}` } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.viagem, { segredo: 1 });
  });

  test("sessão revogada ou de outro cliente → 401", async () => {
    rotas.push([/app_viajante_sessoes\?select/, () => ({ status: 200, body: [{ id: SID, cliente_id: CLI, papel: "viajante", revogada_em: "2026-12-01T00:00:00Z" }] })]);
    const h = await carregar();
    assert.equal((await chamar(h, { query: { acao: "minhas-viagens" }, headers: { authorization: `Bearer ${tokenDe()}` } })).body.erro, "sessao-encerrada");
  });

  test("ficha-salvar recusa campo fora da lista antes de ir ao banco", async () => {
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 200, body: [{ ref: `exp:${PAX}` }] })]);
    const h = await carregar();
    const r = await chamar(h, { method: "POST", query: { acao: "ficha-salvar" }, body: { ref: `exp:${PAX}`, dados: { cpf: "52998224725" } }, headers: { authorization: `Bearer ${tokenDe()}` } });
    assert.equal(r.status, 400);
    assert.equal(r.body.erro, "campo-nao-permitido");
    assert.ok(!chamadas.some((c) => /app_ficha_salvar/.test(c)));
  });

  test("viagem do personalizado com a ref de 3 partes (0440) passa na checagem de dono", async () => {
    const ref = `rel:${RELV}:${CLI}`;
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 200, body: [{ ref }] })], [/rpc\/app_viagem$/, () => ({ status: 200, body: { ok: 1 } })]);
    const h = await carregar();
    assert.equal((await chamar(h, { query: { acao: "viagem", ref }, headers: { authorization: `Bearer ${tokenDe()}` } })).status, 200);
  });

  test("marcar-lido usa a RPC da 0442 com os ids (e todos: true lê os eventos)", async () => {
    const EV = "77777777-7777-4777-8777-777777777777";
    const corpos: unknown[] = [];
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 200, body: [{ ref: `exp:${PAX}` }] })],
      [/rpc\/app_viagem_eventos_marcar_lidos/, (_u, init) => { corpos.push(JSON.parse(String(init.body))); return { status: 200, body: 1 }; }],
      [/rpc\/app_viagem_eventos$/, () => ({ status: 200, body: { ok: true, eventos: [{ id: EV }, { id: "lixo" }] } })]);
    const h = await carregar();
    const auth = { authorization: `Bearer ${tokenDe()}` };
    const r = await chamar(h, { method: "POST", query: { acao: "marcar-lido" }, body: { ref: `exp:${PAX}`, ids: [EV] }, headers: auth });
    assert.deepEqual([r.status, r.body.marcados], [200, 1]);
    const t = await chamar(h, { method: "POST", query: { acao: "marcar-lido" }, body: { ref: `exp:${PAX}`, todos: true }, headers: auth });
    assert.equal(t.status, 200);
    assert.deepEqual(corpos, [{ p_ref: `exp:${PAX}`, p_ids: [EV] }, { p_ref: `exp:${PAX}`, p_ids: [EV] }]);
    const ruim = await chamar(h, { method: "POST", query: { acao: "marcar-lido" }, body: { ref: `exp:${PAX}`, ids: ["x"] }, headers: auth });
    assert.equal(ruim.status, 400);
  });

  test("entrar responde igual com ou sem cadastro e não devolve código em produção", async () => {
    process.env.VERCEL_ENV = "production";
    process.env.APP_VIAJANTE_CODIGO_NA_RESPOSTA = "1";
    rotas.push([/rel_clientes\?/, () => ({ status: 200, body: [] })]);
    const h = await carregar();
    const sem = await chamar(h, { method: "POST", query: { acao: "entrar" }, body: { cpf: "52998224725" } });
    rotas = [[/rpc\/qs_lp_rate_bump/, () => ({ status: 200, body: true })],
      [/rel_clientes\?/, () => ({ status: 200, body: [{ id: CLI, nome: "Ana", telefone: "11988887777", email: null }] })],
      [/app_cliente_acessos/, () => ({ status: 200, body: [] })],
      [/app_viajante_codigos/, () => ({ status: 201, body: null })]];
    const com = await chamar(h, { method: "POST", query: { acao: "entrar" }, body: { cpf: "52998224725" } });
    assert.equal(sem.status, 200);
    assert.deepEqual(sem.body, com.body);
    assert.equal(com.body.teste, undefined);
  });

  test("muitas tentativas → 429", async () => {
    rotas = [[/rpc\/qs_lp_rate_bump/, () => ({ status: 200, body: false })]];
    const h = await carregar();
    const r = await chamar(h, { method: "POST", query: { acao: "confirmar" }, body: { cpf: "52998224725", codigo: "123456" } });
    assert.equal(r.status, 429);
  });

  test("origem fora da lista → 403; OPTIONS da origem certa → 204", async () => {
    process.env.APP_VIAJANTE_ORIGENS = "https://app.exemplo.com";
    const h = await carregar();
    assert.equal((await chamar(h, { method: "OPTIONS", query: { acao: "status" }, headers: { origin: "https://mal.com" } })).status, 403);
    const ok = await chamar(h, { method: "OPTIONS", query: { acao: "status" }, headers: { origin: "https://app.exemplo.com" } });
    assert.equal(ok.status, 204);
    assert.equal(ok.headers["access-control-allow-origin"], "https://app.exemplo.com");
  });

  test("erro do banco não vaza mensagem", async () => {
    rotas.push(sessaoOk(), [/rpc\/app_viagens_da_pessoa/, () => ({ status: 400, body: { code: "23514", message: "Failing row contains (52998224725)" } })]);
    const h = await carregar();
    const r = await chamar(h, { query: { acao: "minhas-viagens" }, headers: { authorization: `Bearer ${tokenDe()}` } });
    assert.equal(r.status, 500);
    assert.ok(!JSON.stringify(r.body).includes("52998224725"));
  });
});
