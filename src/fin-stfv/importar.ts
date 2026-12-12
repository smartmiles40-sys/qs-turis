// src/fin-stfv/importar.ts
// -----------------------------------------------------------------------------
// "Importar › Por planilha" (Conta Azul): lê .xlsx/.csv, reconhece as colunas
// pelo nome, e grava lançamentos (uma linha = uma parcela) ou cadastros.
// Reimportar a mesma planilha não duplica: cada linha leva uma chave "imp:".
// -----------------------------------------------------------------------------
import { fin, ok, todos, type Cadastros, type TipoLanc } from "./db";
import { lerValor, r2, semAcento } from "./fmt";

export type Linha = Record<string, string>;

function celula(v: unknown): string {
  if (v == null) return "";
  if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  if (typeof v === "object") {
    const o = v as { text?: string; result?: unknown; richText?: { text: string }[] };
    if (o.richText) return o.richText.map((r) => r.text).join("");
    if (o.result instanceof Date) return celula(o.result);
    if (o.result != null) return String(o.result);
    if (o.text != null) return String(o.text);
    return "";
  }
  return String(v).trim();
}

/** Lê a 1ª aba (xlsx) ou o CSV; a linha de cabeçalho é a primeira com 3+ colunas preenchidas. */
export async function lerPlanilha(arq: File): Promise<{ colunas: string[]; linhas: Linha[] }> {
  let matriz: string[][] = [];
  if (/\.xlsx$/i.test(arq.name)) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await arq.arrayBuffer());
    const ws = wb.worksheets[0];
    ws?.eachRow({ includeEmpty: false }, (row) => {
      const vals = row.values as unknown[];
      matriz.push(vals.slice(1).map(celula));
    });
  } else {
    const buf = await arq.arrayBuffer();
    let texto = new TextDecoder("utf-8").decode(buf);
    if (texto.includes("�")) texto = new TextDecoder("windows-1252").decode(buf);
    const prim = texto.split(/\r?\n/)[0] ?? "";
    const sep = (prim.match(/;/g)?.length ?? 0) >= (prim.match(/,/g)?.length ?? 0) ? ";" : ",";
    matriz = parseCsv(texto.replace(/^﻿/, ""), sep);
  }
  const ini = matriz.findIndex((l) => l.filter((c) => c.trim()).length >= 3);
  if (ini < 0) return { colunas: [], linhas: [] };
  const colunas = matriz[ini].map((c, i) => c.trim() || `Coluna ${i + 1}`);
  const linhas = matriz.slice(ini + 1).filter((l) => l.some((c) => c.trim())).map((l) => Object.fromEntries(colunas.map((c, i) => [c, (l[i] ?? "").trim()])));
  return { colunas, linhas };
}
function parseCsv(t: string, sep: string): string[][] {
  const out: string[][] = []; let linha: string[] = []; let cel = ""; let q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cel += '"'; i++; } else q = false; } else cel += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { linha.push(cel); cel = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && t[i + 1] === "\n") i++; linha.push(cel); out.push(linha); linha = []; cel = ""; }
    else cel += ch;
  }
  if (cel || linha.length) { linha.push(cel); out.push(linha); }
  return out;
}

/** "dd/mm/aaaa", "aaaa-mm-dd", número de série do Excel → "aaaa-mm-dd". */
export function lerData(s: string): string | null {
  const t = s.trim();
  if (!t) return null;
  // 12/12: data só vale se existir de verdade (31/02, 32/01, mês 13 → inválida) e entre 2000 e 2100.
  const valida = (a: number, m: number, d: number) => {
    if (a < 2000 || a > 2100 || m < 1 || m > 12 || d < 1) return null;
    if (d > new Date(Date.UTC(a, m, 0)).getUTCDate()) return null;
    return `${a}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return valida(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return valida(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  if (/^\d{5}(\.\d+)?$/.test(t)) { const d = new Date(Date.UTC(1899, 11, 30) + Number(t) * 86400000); return valida(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  return null;
}

// ── Campos e reconhecimento de colunas ───────────────────────────────────────
export interface Campo { id: string; rotulo: string; obrig?: boolean; nomes: string[] }
export const CAMPOS_LANC: Campo[] = [
  { id: "descricao", rotulo: "Descrição", obrig: true, nomes: ["descricao", "descrição", "historico", "resumo"] },
  { id: "valor", rotulo: "Valor (da parcela)", obrig: true, nomes: ["valor original", "valor da parcela", "valor total", "valor (r$)", "valor"] },
  { id: "vencimento", rotulo: "Data de vencimento", obrig: true, nomes: ["vencimento", "data de vencimento", "data vencimento"] },
  { id: "competencia", rotulo: "Data de competência", nomes: ["competencia", "competência", "data de competencia"] },
  { id: "pessoa", rotulo: "Fornecedor / Cliente", nomes: ["fornecedor", "cliente", "nome do fornecedor", "nome do cliente", "contato", "favorecido"] },
  { id: "categoria", rotulo: "Categoria", nomes: ["categoria", "categoria 1"] },
  { id: "centro", rotulo: "Centro de custo", nomes: ["centro de custo", "centro de custo 1", "centro"] },
  { id: "conta", rotulo: "Conta", nomes: ["conta bancaria", "conta financeira", "conta"] },
  { id: "forma", rotulo: "Forma de pagamento", nomes: ["forma de pagamento", "forma de recebimento", "forma"] },
  { id: "pagamento", rotulo: "Data do pagamento/recebimento", nomes: ["data de pagamento", "data do pagamento", "data de recebimento", "data do recebimento", "pagamento", "recebimento", "data da baixa", "baixa"] },
  { id: "valor_pago", rotulo: "Valor pago/recebido", nomes: ["valor pago", "valor recebido", "valor baixado"] },
  { id: "juros", rotulo: "Juros", nomes: ["juros"] },
  { id: "multa", rotulo: "Multa", nomes: ["multa"] },
  { id: "desconto", rotulo: "Desconto", nomes: ["desconto"] },
  { id: "situacao", rotulo: "Situação", nomes: ["situacao", "situação", "status"] },
  { id: "referencia", rotulo: "Código de referência", nomes: ["codigo de referencia", "código de referência", "referencia", "documento"] },
  { id: "observacoes", rotulo: "Observações", nomes: ["observacoes", "observações", "obs"] },
];
export const CAMPOS_PESSOA: Campo[] = [
  { id: "nome", rotulo: "Nome", obrig: true, nomes: ["nome", "razao social", "razão social", "nome fantasia"] },
  { id: "documento", rotulo: "CPF / CNPJ", nomes: ["cpf/cnpj", "cnpj/cpf", "cpf", "cnpj", "documento", "id estrangeiro"] },
  { id: "tipo_pessoa", rotulo: "Tipo de pessoa", nomes: ["tipo de pessoa", "tipo pessoa", "pessoa"] },
  { id: "emails", rotulo: "E-mail", nomes: ["e-mail", "email"] },
  { id: "telefone_comercial", rotulo: "Telefone comercial", nomes: ["telefone comercial", "telefone"] },
  { id: "celular", rotulo: "Celular", nomes: ["celular", "telefone celular"] },
  { id: "cep", rotulo: "CEP", nomes: ["cep"] },
  { id: "endereco", rotulo: "Endereço", nomes: ["endereco", "endereço", "logradouro", "rua"] },
  { id: "numero", rotulo: "Número", nomes: ["numero", "número"] },
  { id: "complemento", rotulo: "Complemento", nomes: ["complemento"] },
  { id: "bairro", rotulo: "Bairro", nomes: ["bairro"] },
  { id: "cidade", rotulo: "Cidade", nomes: ["cidade", "municipio", "município"] },
  { id: "estado", rotulo: "Estado", nomes: ["estado", "uf"] },
  { id: "observacoes", rotulo: "Observações", nomes: ["observacoes", "observações"] },
];

/** Casa cada campo com a coluna de nome mais parecido (igual > começa com > contém). */
export function reconhecer(colunas: string[], campos: Campo[]): Record<string, string> {
  const norm = (s: string) => semAcento(s).replace(/[^a-z0-9/ ()$]/g, " ").replace(/\s+/g, " ").trim();
  const usadas = new Set<string>();
  const out: Record<string, string> = {};
  for (const nivel of [0, 1, 2]) {
    for (const c of campos) {
      if (out[c.id]) continue;
      for (const nome of c.nomes) {
        const alvo = norm(nome);
        const col = colunas.find((k) => !usadas.has(k) && (nivel === 0 ? norm(k) === alvo : nivel === 1 ? norm(k).startsWith(alvo) : norm(k).includes(alvo)));
        if (col) { out[c.id] = col; usadas.add(col); break; }
      }
    }
  }
  return out;
}

// ── Importar lançamentos ─────────────────────────────────────────────────────
export interface Previa { ok: number; erros: { linha: number; motivo: string }[]; semCategoria: number; pessoasNovas: string[]; baixadas: number }
interface Pronta {
  chave: string; descricao: string; valor: number; vencimento: string; competencia: string; pessoa: string | null; categoria_id: string | null;
  centro_custo_id: string | null; conta_id: string | null; forma: string | null; pagamento: string | null; valor_pago: number; juros: number; multa: number; desconto: number;
  referencia: string | null; observacoes: string | null;
}
function hash(s: string): string { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }

export function prepararLancamentos(tipo: TipoLanc, linhas: Linha[], mapa: Record<string, string>, cad: Cadastros): { prontas: Pronta[]; previa: Previa } {
  const v = (l: Linha, campo: string) => (mapa[campo] ? (l[mapa[campo]] ?? "").trim() : "");
  const tipoCat = tipo === "pagar" ? "despesa" : "receita";
  const cats = new Map(cad.categorias.filter((c) => c.tipo === tipoCat && !c.eh_grupo).map((c) => [semAcento(c.nome), c.id]));
  const centros = new Map<string, string>();
  for (const c of cad.centros) { centros.set(semAcento(c.nome), c.id); if (c.codigo) centros.set(semAcento(`${c.codigo} ${c.nome}`), c.id); }
  const contas = new Map(cad.contas.map((c) => [semAcento(c.nome), c.id]));
  const pessoas = new Set(cad.pessoas.map((p) => semAcento(p.nome)));
  const previa: Previa = { ok: 0, erros: [], semCategoria: 0, pessoasNovas: [], baixadas: 0 };
  const novas = new Set<string>();
  const prontas: Pronta[] = [];
  linhas.forEach((l, i) => {
    const n = i + 2;
    const descricao = v(l, "descricao");
    const valor = Math.abs(lerValor(v(l, "valor")));
    const vencimento = lerData(v(l, "vencimento"));
    if (!descricao) return previa.erros.push({ linha: n, motivo: "sem descrição" });
    if (!valor) return previa.erros.push({ linha: n, motivo: "sem valor" });
    if (!vencimento) return previa.erros.push({ linha: n, motivo: "vencimento inválido" });
    const competencia = lerData(v(l, "competencia")) ?? vencimento;
    const pessoa = v(l, "pessoa") || null;
    if (pessoa && !pessoas.has(semAcento(pessoa)) && !novas.has(semAcento(pessoa))) { novas.add(semAcento(pessoa)); previa.pessoasNovas.push(pessoa); }
    const catNome = v(l, "categoria");
    const categoria_id = catNome ? cats.get(semAcento(catNome)) ?? null : null;
    if (!categoria_id) previa.semCategoria++;
    const situ = semAcento(v(l, "situacao"));
    if (v(l, "competencia") && !lerData(v(l, "competencia"))) return previa.erros.push({ linha: n, motivo: "competência inválida" });
    if (v(l, "pagamento") && !lerData(v(l, "pagamento"))) return previa.erros.push({ linha: n, motivo: "data de pagamento inválida" });
    let pagamento = lerData(v(l, "pagamento"));
    if (!pagamento && /^(pago|recebido|quitado|liquidado)/.test(situ)) pagamento = vencimento;
    const valorPago = pagamento ? Math.abs(lerValor(v(l, "valor_pago"))) || valor : 0;
    if (pagamento) previa.baixadas++;
    const centroNome = v(l, "centro");
    prontas.push({
      chave: `imp:${tipo}:${hash([descricao, vencimento, valor, pessoa ?? "", competencia].join("|"))}`,
      descricao, valor: r2(valor), vencimento, competencia, pessoa, categoria_id,
      centro_custo_id: centroNome ? centros.get(semAcento(centroNome)) ?? null : null,
      conta_id: v(l, "conta") ? contas.get(semAcento(v(l, "conta"))) ?? null : null,
      forma: v(l, "forma") || null, pagamento, valor_pago: r2(Math.min(valorPago, valor)),
      juros: Math.abs(lerValor(v(l, "juros"))), multa: Math.abs(lerValor(v(l, "multa"))), desconto: Math.abs(lerValor(v(l, "desconto"))),
      referencia: v(l, "referencia") || null, observacoes: v(l, "observacoes") || null,
    });
    previa.ok++;
  });
  return { prontas, previa };
}

export async function gravarLancamentos(tipo: TipoLanc, prontas: Pronta[], cad: Cadastros, progresso: (feito: number, total: number) => void): Promise<{ criados: number; repetidos: number; semConta: number }> {
  // Chaves já importadas antes
  const existentes = new Set((await todos<{ conta_azul_id: string }>((a, b) => fin.from("stfv_lancamentos").select("conta_azul_id").like("conta_azul_id", `imp:${tipo}:%`).order("id").range(a, b))).map((x) => x.conta_azul_id));
  const vistas = new Set<string>();
  const novas = prontas.filter((p) => { if (existentes.has(p.chave) || vistas.has(p.chave)) return false; vistas.add(p.chave); return true; });
  // Pessoas novas
  const porNome = new Map(cad.pessoas.map((p) => [semAcento(p.nome), p.id]));
  const criar = [...new Set(novas.map((p) => p.pessoa).filter((x): x is string => !!x && !porNome.has(semAcento(x))))];
  for (let i = 0; i < criar.length; i += 500) {
    const r = ok(await fin.from("stfv_pessoas").insert(criar.slice(i, i + 500).map((nome) => ({ nome, cliente: tipo === "receber", fornecedor: tipo === "pagar" }))).select("id, nome")) as { id: string; nome: string }[];
    r.forEach((p) => porNome.set(semAcento(p.nome), p.id));
  }
  let feito = 0, semConta = 0;
  for (let i = 0; i < novas.length; i += 400) {
    const lote = novas.slice(i, i + 400);
    const ls = ok(await fin.from("stfv_lancamentos").insert(lote.map((p) => ({
      tipo, pessoa_id: p.pessoa ? porNome.get(semAcento(p.pessoa)) ?? null : null, data_competencia: p.competencia, descricao: p.descricao, valor: p.valor,
      categoria_id: p.categoria_id, centro_custo_id: p.centro_custo_id, codigo_referencia: p.referencia, observacoes: p.observacoes,
      origem: "Importação (planilha)", condicao: "avista", parcelas_total: 1, conta_azul_id: p.chave,
    }))).select("id, conta_azul_id")) as { id: string; conta_azul_id: string }[];
    const idDe = new Map(ls.map((x) => [x.conta_azul_id, x.id]));
    // 12/12: se parcelas ou baixas falharem, desfaz os lançamentos do lote (nada fica pela metade).
    const desfaz = async (msg: string) => { await fin.from("stfv_lancamentos").delete().in("id", ls.map((x) => x.id)); throw new Error(`Importação parou no lote ${i / 400 + 1} (${feito} já importados): ${msg}`); };
    const rp = await fin.from("stfv_parcelas").insert(lote.map((p) => ({
      lancamento_id: idDe.get(p.chave), numero: 1, vencimento: p.vencimento, valor: p.valor, forma_pagamento: p.forma, conta_id: p.conta_id,
    }))).select("id, lancamento_id");
    if (rp.error) await desfaz(rp.error.message);
    const ps = rp.data as { id: string; lancamento_id: string }[];
    const parcDe = new Map(ps.map((x) => [x.lancamento_id, x.id]));
    const baixas = lote.filter((p) => p.pagamento).map((p) => {
      if (!p.conta_id) semConta++;
      return { parcela_id: parcDe.get(idDe.get(p.chave)!), data: p.pagamento, valor: p.valor_pago, juros: p.juros, multa: p.multa, desconto: p.desconto, conta_id: p.conta_id, forma_pagamento: p.forma };
    }).filter((b) => b.conta_id);
    if (baixas.length) { const rb = await fin.from("stfv_baixas").insert(baixas); if (rb.error) await desfaz(rb.error.message); }
    feito += lote.length;
    progresso(feito, novas.length);
  }
  return { criados: novas.length, repetidos: prontas.length - novas.length, semConta };
}

// ── Importar clientes/fornecedores ───────────────────────────────────────────
export async function gravarPessoas(papel: "cliente" | "fornecedor", linhas: Linha[], mapa: Record<string, string>, cad: Cadastros): Promise<{ criados: number; atualizados: number; erros: number }> {
  const v = (l: Linha, c: string) => (mapa[c] ? (l[mapa[c]] ?? "").trim() : "");
  const porDoc = new Map(cad.pessoas.filter((p) => p.documento).map((p) => [p.documento!.replace(/\D/g, ""), p]));
  const porNome = new Map(cad.pessoas.map((p) => [semAcento(p.nome), p]));
  let criados = 0, atualizados = 0, erros = 0;
  const inserir: Record<string, unknown>[] = [];
  const novosNomes = new Set<string>(), novosDocs = new Set<string>();
  for (const l of linhas) {
    const nome = v(l, "nome");
    if (!nome) { erros++; continue; }
    const doc = v(l, "documento");
    const dig = doc.replace(/\D/g, "");
    const tp = semAcento(v(l, "tipo_pessoa"));
    const dados: Record<string, unknown> = {
      nome, documento: doc || null, tipo_pessoa: tp.startsWith("j") || dig.length === 14 ? "J" : tp.startsWith("e") ? "E" : "F",
      emails: v(l, "emails") || null, telefone_comercial: v(l, "telefone_comercial") || null, celular: v(l, "celular") || null,
      cep: v(l, "cep") || null, endereco: v(l, "endereco") || null, numero: v(l, "numero") || null, complemento: v(l, "complemento") || null,
      bairro: v(l, "bairro") || null, cidade: v(l, "cidade") || null, estado: v(l, "estado") || null, observacoes: v(l, "observacoes") || null,
    };
    if (novosNomes.has(semAcento(nome)) || (dig && novosDocs.has(dig))) continue;
    const existe = (dig && porDoc.get(dig)) || porNome.get(semAcento(nome));
    if (existe) {
      const limpo = Object.fromEntries(Object.entries(dados).filter(([, x]) => x != null));
      ok(await fin.from("stfv_pessoas").update({ ...limpo, [papel]: true }).eq("id", existe.id));
      atualizados++;
    } else {
      inserir.push({ ...dados, [papel]: true });
      novosNomes.add(semAcento(nome)); if (dig) novosDocs.add(dig);
    }
  }
  for (let i = 0; i < inserir.length; i += 500) { ok(await fin.from("stfv_pessoas").insert(inserir.slice(i, i + 500))); criados += Math.min(500, inserir.length - i); }
  return { criados, atualizados, erros };
}
