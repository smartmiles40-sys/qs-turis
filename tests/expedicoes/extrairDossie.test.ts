// "Extrair p/ Claude" (porte do 565d5fd): dossiê Markdown + ZIP sem compressão.
// Rodar: node --import ./tests/registrar-ts.mjs --test tests/expedicoes/extrairDossie.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { montarDossie, dt, dtHora, slug, type DadosDossie } from "../../src/expedicoes/extrair/dossie.ts";
import { crc32, montarZip } from "../../src/expedicoes/extrair/zip.ts";

const base = { created_at: "", updated_at: "" };
const exp = {
  ...base, id: "e1", codigo: "PER-2026-08", nome: "Peru Agosto", destino: "Peru", data_embarque: "2026-08-22", data_retorno: "2026-08-30",
  status: "Planejamento", pax_planejados: 20, tipo: "expedicao", hospedagem_voucher_arquivo_id: null, observacoes: null,
} as unknown as DadosDossie["exp"];
const pax = (id: string, nome: string, extra: Record<string, unknown> = {}) => ({
  ...base, id, expedicao_id: "e1", nome_completo: nome, tipo: "Pagante", status_reserva: "Confirmado", grupo_id: null,
  passaporte: "X1", validade_passaporte: "2030-01-01", data_nascimento: "1990-05-01", passaporte_arquivo_id: null, foto_arquivo_id: null,
  saude: null, observacoes: null, ...extra,
}) as unknown as DadosDossie["todosPax"][number];
const arq = (id: string, nome: string, extra: Record<string, unknown> = {}) => ({
  ...base, id, expedicao_id: "e1", passageiro_id: null, categoria: "Vouchers", nome, descricao: null, mime: "application/pdf", tamanho_bytes: 10, storage_path: `e1/${id}`, ...extra,
}) as unknown as DadosDossie["arquivos"][number];

function dados(extra: Partial<DadosDossie> = {}): DadosDossie {
  return {
    exp, todosPax: [pax("p1", "Ana Julia", { passaporte_arquivo_id: "pass1" }), pax("p2", "Bruno", { aereo_proprio: true }), pax("p3", "Cancelado", { status_reserva: "Cancelado" })],
    roteiro: [
      { ...base, id: "d1", expedicao_id: "e1", dia: 1, data: "2026-08-22", titulo: "Chegada", descricao: null, cidade: "Lima", refeicoes: null, hospedagem: "Hotel A", extensao_id: null, apenas_sem_extensao: false, ordem: 0 },
      { ...base, id: "d3", expedicao_id: "e1", dia: 3, data: "2026-08-24", titulo: "Cusco", descricao: null, cidade: "Cusco", refeicoes: null, hospedagem: null, extensao_id: null, apenas_sem_extensao: false, ordem: 1 },
    ],
    voos: [{ ...base, id: "v1", expedicao_id: "e1", trecho: "GRU → LIM", companhia: "LATAM", numero_voo: "LA8", origem: "GRU", destino: "LIM", partida: "2026-08-22T08:00", chegada: null, localizador: "ABC", observacoes: null, arquivo_id: "vv1", extensao_id: null, apenas_sem_extensao: false, grupo_id: null, passageiro_id: null, ordem: 0 }],
    passeios: [], info: [], opcionais: [], compras: [], extensoes: [], contratacoesExtensao: [], roteiroLider: [], quartos: [], alocacoes: [],
    requisitos: [], prontidao: new Map(),
    arquivos: [arq("vv1", "voo grupo.pdf"), arq("pass1", "passaporte ana.pdf", { passageiro_id: "p1", categoria: "Documentos pessoais", expedicao_id: "outra" }),
      arq("vp1", "transfer.pdf", { passageiro_id: "p1", descricao: "Transfer Cusco" })],
    fotosIds: [], grupos: [], marcadorDocLider: "Documento do líder", agora: new Date(2026, 11, 3, 10, 5),
    ...extra,
  };
}

test("formatação de datas", () => {
  assert.equal(dt("2026-08-22"), "22/08/2026 (sáb)");
  assert.equal(dt(null), "sem data");
  assert.equal(dtHora("2026-08-22T08:05"), "22/08/2026 08:05");
  assert.equal(dtHora("2026-08-22T11:05:00+00:00"), "22/08/2026 08:05");
  assert.equal(slug("Ana Júlia / ok!"), "Ana Julia ok");
});

test("dossiê da expedição: alertas, voos, cancelado fora, arquivos no ZIP", () => {
  const d = montarDossie(dados())!;
  assert.ok(d.markdown.includes("# Dossiê para conferência — Peru Agosto"));
  assert.ok(d.markdown.includes("Buraco no roteiro: nenhum dia entre 22/08/2026 (sáb) e 24/08/2026 (seg)."));
  assert.ok(d.markdown.includes("Voucher da HOSPEDAGEM (único da expedição) não anexado."));
  assert.ok(d.markdown.includes("Bruno: passaporte (foto/PDF) não anexado."));
  assert.ok(!d.markdown.includes("### Cancelado"));
  assert.ok(d.markdown.includes('(no portal: "Transfer Cusco")'));
  assert.ok(d.markdown.includes("**Compra o próprio aéreo**"));
  assert.deepEqual(d.arquivos.map((a) => a.caminho).sort(), [
    "expedicao/voos/voo grupo.pdf", "passageiros/Ana Julia/passaporte/passaporte ana.pdf", "passageiros/Ana Julia/vouchers/transfer.pdf",
  ]);
  assert.deepEqual(d.idsPessoais, ["pass1"]);
  assert.equal(d.nomeBase, "conferencia-PER-2026-08");
});

test("modo passageiro: quem compra o próprio aéreo não vê voo de grupo", () => {
  const bruno = montarDossie(dados({ passageiroId: "p2" }))!;
  assert.ok(bruno.markdown.includes("COMPROU O PRÓPRIO AÉREO"));
  assert.ok(!bruno.markdown.includes("GRU → LIM"));
  const ana = montarDossie(dados({ passageiroId: "p1" }))!;
  assert.ok(ana.markdown.includes("GRU → LIM"));
  assert.equal(ana.nomeBase, "conferencia-PER-2026-08-Ana-Julia");
  assert.equal(montarDossie(dados({ passageiroId: "nao-existe" })), null);
});

test("zip store: assinaturas, crc e tamanho", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const dadosA = new TextEncoder().encode("olá");
  const z = montarZip([{ caminho: "pasta/á.txt", dados: dadosA }, { caminho: "b.bin", dados: new Uint8Array([1, 2, 3]) }], new Date(2026, 0, 1));
  const v = new DataView(z.buffer);
  assert.equal(v.getUint32(0, true), 0x04034b50);
  const fim = z.length - 22;
  assert.equal(v.getUint32(fim, true), 0x06054b50);
  assert.equal(v.getUint16(fim + 10, true), 2);
  const inicioCentral = v.getUint32(fim + 16, true);
  assert.equal(v.getUint32(inicioCentral, true), 0x02014b50);
  assert.equal(v.getUint32(14, true), crc32(dadosA));
});
