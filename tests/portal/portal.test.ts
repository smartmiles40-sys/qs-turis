// Portal do Viajante no QS (03/12/2026): partes puras de api/_portal.js.
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/portal/*.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import {
  hashSenhaAcesso, conferemSenhaInicial, senhaNovaValida, conferirCredencial,
  assinarTokenAcesso, verificarTokenAcesso, assinarTokenInscricao, verificarTokenInscricao,
  assinarTicketUpload, verificarTicketUpload, TTL_ACESSO_MS, TTL_INSCRICAO_MS,
  unidadesAmigo, regrasDeVisibilidade, montarViagensAmigo, linhasDaPessoa, ordenarVoosCronologico,
  expedicoesDoLider, montarLider, ehMasterDe, MASTERS_RESERVA,
  validarDadosInscricao, essenciaisFaltando, patchPerfilVazios, agregarPerfil, montarValores,
  validarAnexo, caminhoAnexo, cpfValido, fmtCpf,
  // @ts-expect-error — módulo JS das funções da Vercel, sem tipos
} from "../../api/_portal.js";

const SEG = "segredo-de-teste-".repeat(3);
const CPF = "52998224725";

// ── Senha ───────────────────────────────────────────────────────────────────
test("hash da senha = sha256('expedamigo:senha:v1:<cpf>:<senha>') em hex (igual ao antigo)", () => {
  const esperado = createHash("sha256").update(`expedamigo:senha:v1:${CPF}:minhaSenha`).digest("hex");
  assert.equal(hashSenhaAcesso(CPF, "minhaSenha"), esperado);
  assert.match(hashSenhaAcesso(CPF, "x"), /^[0-9a-f]{64}$/);
  assert.notEqual(hashSenhaAcesso(CPF, "x"), hashSenhaAcesso("11144477735", "x"), "CPF entra no sal");
});

test("senha inicial por nascimento: ddmmaaaa ou aaaammdd, com ou sem máscara", () => {
  assert.equal(conferemSenhaInicial("15/03/1980", "1980-03-15"), true);
  assert.equal(conferemSenhaInicial("15031980", "1980-03-15T00:00:00Z"), true);
  assert.equal(conferemSenhaInicial("1980-03-15", "1980-03-15"), true);
  assert.equal(conferemSenhaInicial("16031980", "1980-03-15"), false);
  assert.equal(conferemSenhaInicial("150380", "1980-03-15"), false);
  assert.equal(conferemSenhaInicial("15031980", null), false);
});

test("senha nova: mínimo 6 caracteres", () => {
  assert.ok(senhaNovaValida("12345"));
  assert.ok(senhaNovaValida("      "));
  assert.equal(senhaNovaValida("123456"), null);
});

test("credencial: hash confere; provisória força troca; sem nada = não liberado", () => {
  const cred = { senha_hash: hashSenhaAcesso(CPF, "certa1"), senha_provisoria: null };
  assert.deepEqual(conferirCredencial(cred, CPF, "certa1"), { ok: true, precisaTrocar: false });
  assert.equal(conferirCredencial(cred, CPF, "errada").ok, false);
  assert.equal(conferirCredencial(cred, "11144477735", "certa1").ok, false, "hash de outro CPF não serve");
  assert.deepEqual(conferirCredencial({ senha_hash: null, senha_provisoria: "AB12cd" }, CPF, "AB12cd"), { ok: true, precisaTrocar: true });
  assert.equal(conferirCredencial({ senha_hash: null, senha_provisoria: "AB12cd" }, CPF, "ab12cd").ok, false);
  assert.match(conferirCredencial(null, CPF, "qualquer").erro, /não foi liberado/);
  assert.match(conferirCredencial(cred, CPF, "  ").erro, /Informe/);
  // A data de nascimento NÃO é senha do login (migration 0040 do antigo).
  assert.equal(conferirCredencial({ senha_hash: null, senha_provisoria: null }, CPF, "15031980").ok, false);
});

// ── Tokens ──────────────────────────────────────────────────────────────────
test("token de 1º acesso: mesmo formato do api/expedicoes.js (b64url(JSON{p,e}).hmac)", () => {
  const agora = 1_800_000_000_000;
  const t = assinarTokenAcesso(SEG, "pax-1", agora);
  const [b64, sig] = t.split(".");
  assert.deepEqual(JSON.parse(Buffer.from(b64, "base64url").toString()), { p: "pax-1", e: agora + TTL_ACESSO_MS });
  assert.equal(sig, createHmac("sha256", SEG).update(b64).digest("base64url"));
  assert.deepEqual(verificarTokenAcesso(SEG, t, agora + 1000), { passageiroId: "pax-1" });
  assert.equal(verificarTokenAcesso(SEG, t, agora + TTL_ACESSO_MS + 1), null, "expira em 30 dias");
  assert.equal(verificarTokenAcesso("outro-segredo", t, agora), null);
  assert.equal(verificarTokenAcesso(SEG, `${b64}.${sig.slice(0, -2)}xx`, agora), null);
  assert.equal(verificarTokenAcesso(SEG, "lixo", agora), null);
  assert.equal(verificarTokenAcesso(SEG, "", agora), null);
});

test("token de inscrição: carrega CPF (só dígitos) + expedição; 30 min", () => {
  const agora = 1_800_000_000_000;
  const t = assinarTokenInscricao(SEG, "529.982.247-25", "exp-9", agora);
  assert.deepEqual(verificarTokenInscricao(SEG, t, agora), { cpf: CPF, expedicaoId: "exp-9" });
  assert.equal(verificarTokenInscricao(SEG, t, agora + TTL_INSCRICAO_MS + 1), null);
  // Token de acesso não passa por token de inscrição (falta c/x).
  assert.equal(verificarTokenInscricao(SEG, assinarTokenAcesso(SEG, "p", agora), agora), null);
});

test("ticket do anexo só vale pro caminho que o servidor escolheu", () => {
  const t = assinarTicketUpload(SEG, "exp/inscricoes/a/b/c.jpg");
  assert.equal(verificarTicketUpload(SEG, t, "exp/inscricoes/a/b/c.jpg"), true);
  assert.equal(verificarTicketUpload(SEG, t, "exp/inscricoes/a/b/outro.jpg"), false);
  assert.equal(verificarTicketUpload(SEG, assinarTokenInscricao(SEG, CPF, "x"), "x"), false);
});

// ── /amigo: quem vê o quê ───────────────────────────────────────────────────
const HOJE = "2026-12-03";
const exp = (id: string, o: Record<string, unknown> = {}) => ({ id, codigo: id.toUpperCase(), nome: id, destino: "Peru", data_embarque: "2027-05-01", data_retorno: "2027-05-10", status: "Planejada", tipo: "expedicao", ...o });
const row = (id: string, expedicao_id: string, o: Record<string, unknown> = {}) => ({ id, expedicao_id, cpf: fmtCpf(CPF), status_reserva: "Confirmado", liberado_expedamigo: true, created_at: "2026-01-01", grupo_id: null, aereo_proprio: false, ...o });

test("linhas da pessoa: CPF por dígitos; pendente de aprovação não conta", () => {
  const pax = [row("a", "e1"), row("b", "e1", { pendente_aprovacao: true }), row("c", "e2", { cpf: "111.444.777-35" })];
  assert.deepEqual(linhasDaPessoa(pax, CPF).map((p: { id: string }) => p.id), ["a"]);
});

test("unidades: passageiro vê só as liberadas e não canceladas; linha mais recente", () => {
  const exps = [exp("e1"), exp("e2"), exp("e3", { status: "Cancelada" }), exp("e4")];
  const minhas = [
    row("velha", "e1", { created_at: "2025-01-01" }), row("nova", "e1", { created_at: "2026-02-01" }),
    row("x", "e2", { liberado_expedamigo: false }), row("y", "e3"),
    row("canc", "e4", { status_reserva: "Cancelado" }),
  ];
  const u = unidadesAmigo({ minhasRows: minhas, exps, ehMaster: false, hoje: HOJE });
  assert.deepEqual(u.map((x: { exp: { id: string }; row: { id: string } }) => [x.exp.id, x.row.id]), [["e1", "nova"]]);
});

test("unidades: master vê as em andamento/futuras (corte pelo retorno), menos as privadas", () => {
  const exps = [
    exp("futura"), exp("andando", { data_embarque: "2026-11-28", data_retorno: "2026-12-05" }),
    exp("passada", { data_embarque: "2026-10-01", data_retorno: "2026-10-10" }),
    exp("priv", { codigo: "JAPCOR-2026-09" }),
  ];
  const u = unidadesAmigo({ minhasRows: [], exps, ehMaster: true, hoje: HOJE });
  assert.deepEqual(u.map((x: { exp: { id: string }; row: null }) => x.exp.id).sort(), ["andando", "futura"]);
  assert.ok(u.every((x: { row: null }) => x.row === null));
});

test("voos: individual só do dono; quem tem voo próprio não vê os de grupo; aéreo próprio não vê grupo", () => {
  const voos = [
    { id: "g", expedicao_id: "e", passageiro_id: null, extensao_id: null, apenas_sem_extensao: false, grupo_id: null },
    { id: "meu", expedicao_id: "e", passageiro_id: "r1", extensao_id: null, apenas_sem_extensao: false, grupo_id: null },
    { id: "outro", expedicao_id: "e", passageiro_id: "r2", extensao_id: null, apenas_sem_extensao: false, grupo_id: null },
  ];
  const v1 = regrasDeVisibilidade({ row: { id: "r1" }, expedicaoId: "e", voos, contratacoes: [] });
  assert.deepEqual(voos.filter(v1.veVoo).map((v) => v.id), ["meu"]);
  const v3 = regrasDeVisibilidade({ row: { id: "r3" }, expedicaoId: "e", voos, contratacoes: [] });
  assert.deepEqual(voos.filter(v3.veVoo).map((v) => v.id), ["g"]);
  const aereo = regrasDeVisibilidade({ row: { id: "r3", aereo_proprio: true }, expedicaoId: "e", voos, contratacoes: [] });
  assert.deepEqual(voos.filter(aereo.veVoo).map((v) => v.id), []);
  const master = regrasDeVisibilidade({ row: null, expedicaoId: "e", voos, contratacoes: [] });
  assert.deepEqual(voos.filter(master.veVoo).map((v) => v.id), ["g"]);
});

test("voos/roteiro: extensão, 'só quem não estende' e grupo G1/G2", () => {
  const base = { expedicao_id: "e", passageiro_id: null };
  const voos = [
    { ...base, id: "todos", extensao_id: null, apenas_sem_extensao: false, grupo_id: null },
    { ...base, id: "ext", extensao_id: "x1", apenas_sem_extensao: false, grupo_id: null },
    { ...base, id: "volta-base", extensao_id: null, apenas_sem_extensao: true, grupo_id: null },
    { ...base, id: "g2", extensao_id: null, apenas_sem_extensao: false, grupo_id: "G2" },
  ];
  const estende = regrasDeVisibilidade({ row: { id: "r", grupo_id: "G1" }, expedicaoId: "e", voos, contratacoes: [{ passageiro_id: "r", extensao_id: "x1" }] });
  assert.deepEqual(voos.filter(estende.veVoo).map((v) => v.id), ["todos", "ext"]);
  const naoEstende = regrasDeVisibilidade({ row: { id: "r", grupo_id: "G2" }, expedicaoId: "e", voos, contratacoes: [] });
  assert.deepEqual(voos.filter(naoEstende.veVoo).map((v) => v.id), ["todos", "volta-base", "g2"]);
  assert.equal(estende.veSegmento(null, true), false);
  assert.equal(naoEstende.veSegmento("x1", false), false);
});

test("voos em ordem cronológica pela partida dd/mm/aaaa hh:mm", () => {
  const v = ordenarVoosCronologico([
    { partida: "10/05/2027 08:00", ordem: 1 }, { partida: "02/05/2027 22:10", ordem: 2 }, { partida: null, ordem: 0 },
  ]);
  assert.deepEqual(v.map((x: { ordem: number }) => x.ordem), [2, 1, 0]);
});

test("montar viagem: roteiro filtrado/ordenado, voucher só em voo individual, ingressos e inscrição incompleta", () => {
  const e = exp("e", { hospedagem_voucher_arquivo_id: "hosp" });
  const r = row("r", "e", { perfil_viajante: {} });
  const url = new Map([["hosp", "U-hosp"], ["vg", "U-vg"], ["vi", "U-vi"], ["mp", "U-mp"], ["seg", "U-seg"], ["foto", "U-foto"]]);
  const c = {
    links: [], quartos: [], alocacoes: [], infos: [], avisos: [], passeios: [], opcionais: [], compras: [], extensoes: [], contratacoes: [],
    roteiro: [
      { id: "d2", expedicao_id: "e", dia: 2, data: "2027-05-02", titulo: "Dia 2", extensao_id: null, apenas_sem_extensao: false },
      { id: "dx", expedicao_id: "e", dia: 9, data: "2027-05-09", titulo: "Extensão", extensao_id: "x1", apenas_sem_extensao: false },
      { id: "d1", expedicao_id: "e", dia: 1, data: "2027-05-01", titulo: "Dia 1", extensao_id: null, apenas_sem_extensao: false },
    ],
    fotos: [{ roteiro_dia_id: "d1", expedicao_id: "e", arquivo_id: "foto", legenda: "L", ordem: 0 }],
    voos: [
      { expedicao_id: "e", passageiro_id: null, arquivo_id: "vg", trecho: "Ida", partida: "01/05/2027 08:00", extensao_id: null, apenas_sem_extensao: false, grupo_id: null },
    ],
  };
  const arquivosPax = [
    { id: "mp", nome: "a.pdf", passageiro_id: "r", descricao: "Ingresso Machu Picchu — prontidão", categoria: "Bilhetes" },
    { id: "seg", nome: "s.pdf", passageiro_id: "r", descricao: null, categoria: "Seguros" },
  ];
  const [v] = montarViagensAmigo({ unidades: [{ exp: e, row: r }], c, arquivosPax, url, hoje: HOJE });
  assert.deepEqual(v.roteiro.map((d: { id: string }) => d.id), ["d1", "d2"]);
  assert.deepEqual(v.roteiro[0].fotos, [{ url: "U-foto", legenda: "L" }]);
  assert.equal(v.voos_grupo[0].voucher_url, null, "voucher de voo de grupo não aparece");
  assert.equal(v.hospedagem_voucher_url, "U-hosp");
  assert.deepEqual(v.ingressos_mp, [{ nome: "Ingresso Machu Picchu", url: "U-mp" }]);
  assert.deepEqual(v.seguros, [{ nome: "Seu seguro viagem", url: "U-seg" }]);
  assert.equal(v.inscricao_incompleta, true);
  const [m] = montarViagensAmigo({ unidades: [{ exp: e, row: null }], c, arquivosPax, url, hoje: HOJE });
  assert.equal(m.inscricao_incompleta, false, "master sem reserva não vê o aviso");
  assert.deepEqual(m.seguros, []);
});

test("ordem final: ativas por embarque; encerradas no fim, retorno desc", () => {
  const u = [
    { exp: exp("p1", { data_embarque: "2026-01-01", data_retorno: "2026-01-10" }), row: null },
    { exp: exp("f2", { data_embarque: "2027-06-01", data_retorno: "2027-06-10" }), row: null },
    { exp: exp("p2", { data_embarque: "2026-05-01", data_retorno: "2026-05-10" }), row: null },
    { exp: exp("f1", { data_embarque: "2027-02-01", data_retorno: "2027-02-10" }), row: null },
  ];
  const vazio = { links: [], quartos: [], alocacoes: [], roteiro: [], voos: [], passeios: [], infos: [], avisos: [], fotos: [], opcionais: [], compras: [], extensoes: [], contratacoes: [] };
  const v = montarViagensAmigo({ unidades: u, c: vazio, arquivosPax: [], url: new Map(), hoje: HOJE });
  assert.deepEqual(v.map((x: { id: string }) => x.id), ["f1", "f2", "p2", "p1"]);
});

// ── /lider ──────────────────────────────────────────────────────────────────
test("líder: master vê todas as expedições de grupo; líder só as que participa; pacote fica fora", () => {
  const exps = [exp("a"), exp("b"), exp("pac", { tipo: "pacote" })];
  assert.deepEqual(expedicoesDoLider({ minhasRows: [], exps, ehMaster: true }), ["a", "b"]);
  assert.deepEqual(expedicoesDoLider({ minhasRows: [{ expedicao_id: "b", tipo: "Líder" }, { expedicao_id: "pac", tipo: "Líder" }], exps, ehMaster: false }), ["b"]);
  assert.deepEqual(expedicoesDoLider({ minhasRows: [{ expedicao_id: "a", tipo: "Pagante" }], exps, ehMaster: false }), []);
});

test("masters: tabela manda; área 'lider' exige lider=true", () => {
  assert.equal(ehMasterDe(MASTERS_RESERVA, "46323253844", "portal"), true);
  assert.equal(ehMasterDe(MASTERS_RESERVA, "46323253844", "lider"), false);
  assert.equal(ehMasterDe(MASTERS_RESERVA, "01997549344", "lider"), true);
  assert.equal(ehMasterDe(MASTERS_RESERVA, CPF, "portal"), false);
});

test("montar líder: grupos só com G1+G2, líder primeiro, docs do líder, quarto e companheiros", () => {
  const e = exp("e");
  const pax = [
    { id: "p2", expedicao_id: "e", nome_completo: "Zé", tipo: "Pagante", status_reserva: "Confirmado", grupo_id: "g1", passaporte_arquivo_id: "pp" },
    { id: "p1", expedicao_id: "e", nome_completo: "Ana", tipo: "Líder", status_reserva: "Confirmado", grupo_id: "g2" },
    { id: "p3", expedicao_id: "e", nome_completo: "Bia", tipo: "Pagante", status_reserva: "Confirmado", grupo_id: null },
  ];
  const grupos = [{ id: "g1", expedicao_id: "e", nome: "G1" }, { id: "g2", expedicao_id: "e", nome: "G2" }];
  const arqs = [
    { id: "doc", expedicao_id: "e", passageiro_id: null, nome: "Manual", categoria: "Outros", descricao: "Documento do líder" },
    { id: "foto-exp", expedicao_id: "e", passageiro_id: null, nome: "x.jpg", categoria: "Outros", descricao: null },
    { id: "pp", expedicao_id: null, passageiro_id: null, nome: "pass.pdf", categoria: "Documentos pessoais" },
  ];
  const [x] = montarLider({
    expIds: ["e"], exps: [e], pax, reqs: [], arqs, grupos,
    quartos: [{ id: "q", numero: "101", tipo: "Duplo", hotel_cidade: "Cusco", check_in: "2027-05-01" }],
    alocacoes: [{ quarto_id: "q", passageiro_id: "p2" }, { quarto_id: "q", passageiro_id: "p3" }],
    roteiroLider: [{ expedicao_id: "e", dia: 1, ordem: 0, arquivo_ids: ["doc", "foto-exp"] }], fotoUrl: new Map(), hoje: HOJE,
  });
  assert.deepEqual(x.passageiros.map((p: { nome_completo: string }) => p.nome_completo), ["Ana", "Bia", "Zé"]);
  assert.deepEqual(x.passageiros.map((p: { grupo: string | null }) => p.grupo), ["G2", null, "G1"]);
  assert.deepEqual(x.documentos.map((d: { id: string }) => d.id), ["doc"]);
  assert.deepEqual(x.roteiro[0].vouchers.map((d: { id: string }) => d.id), ["doc"]);
  const ze = x.passageiros[2];
  assert.deepEqual(ze.companheiros_quarto, ["Bia"]);
  assert.deepEqual(ze.quartos_alocados, [{ hotel: "Cusco", numero: "101", tipo: "Duplo" }]);
  assert.deepEqual(ze.arquivos_ref.map((a: { id: string }) => a.id), ["pp"]);
  // Só G1 → sem divisão.
  const [y] = montarLider({ expIds: ["e"], exps: [e], pax, reqs: [], arqs: [], grupos: [grupos[0]], quartos: [], alocacoes: [], roteiroLider: [], fotoUrl: new Map(), hoje: HOJE });
  assert.ok(y.passageiros.every((p: { grupo: string | null }) => p.grupo === null));
});

// ── /inscricao ──────────────────────────────────────────────────────────────
const EXP = "6f1c8f2a-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const completo = {
  expedicao_id: EXP, cpf: "529.982.247-25", data_nascimento: "1980-03-15", nome_completo: "Maria", email: "m@x.com", telefone: "11999",
  endereco_cep: "01000", endereco_rua: "R", endereco_numero: "1", endereco_cidade: "SP", endereco_estado: "SP",
  contato_emergencia_nome: "J", contato_emergencia_fone: "11", contato_emergencia_vinculo: "Mãe", confirmou_veracidade: true,
  saude: { alergia: "não", "chave ruim!": "x" },
};

test("dados da inscrição: normaliza CPF/nascimento, barra expedição inválida e chave estranha de saúde", () => {
  const r = validarDadosInscricao(completo);
  assert.equal(r.ok, true);
  assert.equal(r.d.cpf, CPF);
  assert.deepEqual(r.d.saude, { alergia: "não" });
  assert.equal(r.d.possui_passaporte, null);
  assert.equal(validarDadosInscricao({ ...completo, expedicao_id: "x" }).ok, false);
  assert.equal(validarDadosInscricao({ ...completo, data_nascimento: "15/03/1980" }).ok, false);
  assert.deepEqual(essenciaisFaltando(r.d), []);
  assert.deepEqual(essenciaisFaltando({ ...r.d, email: "sem-arroba", telefone: " " }), ["e-mail válido", "telefone"]);
});

test("perfil global: só preenche vazio; saúde mescla (atual vence); perfil_viajante só na expedição inscrita", () => {
  const d = validarDadosInscricao({ ...completo, profissao: "Médica" }).d;
  const outra = { expedicao_id: "outra", email: "antigo@x.com", telefone: null, saude: { alergia: "sim" }, perfil_viajante: null };
  const p = patchPerfilVazios(outra, d, CPF, "pp", null);
  assert.equal(p.email, undefined, "não sobrescreve");
  assert.equal(p.telefone, "11999");
  assert.equal(p.passaporte_arquivo_id, "pp");
  assert.deepEqual(p.saude, { alergia: "sim" });
  assert.equal(p.perfil_viajante, undefined);
  const mesma = patchPerfilVazios({ ...outra, expedicao_id: EXP }, d, CPF, null, null);
  assert.equal(mesma.perfil_viajante.profissao, "Médica");
});

test("agregar + valores: mais recente não-vazio; 'o que te anima' volta em branco", () => {
  const linhas = [
    { created_at: "2025", email: "velho@x", telefone: "1", perfil_viajante: { profissao: "A", anima_expedicao: "x" } },
    { created_at: "2026", email: "novo@x", telefone: "", perfil_viajante: { profissao: "B" } },
  ];
  const ag = agregarPerfil(linhas);
  assert.equal(ag.email, "novo@x");
  assert.equal(ag.telefone, "1");
  const v = montarValores(ag, null, ag.perfil_viajante);
  assert.equal(v.profissao, "B");
  assert.equal(v.anima_expedicao, "");
});

test("anexos: tipos e tamanhos; caminho no formato do antigo", () => {
  assert.equal(validarAnexo({ tipo: "passaporte", mime: "application/pdf", tamanho: 1000, nome: "p.pdf" }).ok, true);
  assert.equal(validarAnexo({ tipo: "foto", mime: "application/pdf", tamanho: 1000, nome: "p.pdf" }).ok, false);
  assert.equal(validarAnexo({ tipo: "foto", mime: "image/jpeg", tamanho: 16 * 1024 * 1024, nome: "a.jpg" }).ok, false);
  assert.equal(validarAnexo({ tipo: "html", mime: "text/html", tamanho: 10, nome: "a" }).ok, false);
  assert.equal(caminhoAnexo(EXP, "certificado", "Cartão São.jpg", "u1", "u2"), `${EXP}/inscricoes/u1/Documentos_pessoais/u2-Cartao_Sao.jpg`);
});

test("CPF: dígito verificador", () => {
  assert.equal(cpfValido(CPF), true);
  assert.equal(cpfValido("52998224724"), false);
  assert.equal(cpfValido("11111111111"), false);
});
