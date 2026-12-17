// src/kanban/logica.ts
// -----------------------------------------------------------------------------
// Contas e formatações do Kanban, SEM tela e SEM banco — por isso dá pra testar
// no Node puro (tests/kanban/logica.test.ts). Não use o atalho "@/" aqui: os
// testes rodam sem o Vite.
//
// Datas: o QS mostra tudo no horário de Brasília, mesmo se o computador estiver
// em outro fuso. Por isso as funções recebem o fuso (padrão America/Sao_Paulo).
// -----------------------------------------------------------------------------
import type {
  ExtrasDoLead, ItemLinhaDoTempo, KbCampo, KbCartao, KbEtapa, KbFunil, OpcaoCampo, TipoCampo,
} from "./tipos.ts";

export const FUSO = "America/Sao_Paulo";
const DIA_MS = 86_400_000;

// ── Dinheiro e números ───────────────────────────────────────────────────────
/** "R$ 1.234,56". Moeda desconhecida cai em BRL (o Bitrix às vezes manda vazio). */
export function formatarDinheiro(v: number | null | undefined, moeda = "BRL"): string {
  const n = Number(v ?? 0);
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda || "BRL" }).format(Number.isFinite(n) ? n : 0);
  } catch {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number.isFinite(n) ? n : 0);
  }
}

/** Campo de dinheiro do Bitrix vem como "1500|BRL" (ou número). Devolve só o número. */
export function numeroDoDinheiro(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).split("|")[0].trim();
  if (!s) return null;
  // aceita "1500.50" (Bitrix) e "1.500,50" (digitado pela pessoa)
  const limpo = /,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : null;
}

// ── Datas ────────────────────────────────────────────────────────────────────
/** Partes da data no fuso pedido (ano, mês, dia, hora, minuto). */
function partes(d: Date, fuso: string) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(d);
  const p = (t: string) => f.find((x) => x.type === t)?.value ?? "";
  return { ano: p("year"), mes: p("month"), dia: p("day"), hora: p("hour"), min: p("minute") };
}

/** 'YYYY-MM-DD' do dia no fuso — a "chave" pra agrupar por dia. */
export function chaveDoDia(iso: string | Date, fuso = FUSO): string {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const p = partes(d, fuso);
  return `${p.ano}-${p.mes}-${p.dia}`;
}

/** "05/12/2026". Data pura ("2026-12-05") não passa por fuso (senão vira o dia anterior). */
export function formatarData(v: string | null | undefined, fuso = FUSO): string {
  if (!v) return "";
  const soData = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (soData) return `${soData[3]}/${soData[2]}/${soData[1]}`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const p = partes(d, fuso);
  return `${p.dia}/${p.mes}/${p.ano}`;
}

/** "05/12/2026 14:30". */
export function formatarDataHora(v: string | null | undefined, fuso = FUSO): string {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const p = partes(d, fuso);
  return `${p.dia}/${p.mes}/${p.ano} ${p.hora}:${p.min}`;
}

/** "14:30" — a hora de um item da linha do tempo. */
export function formatarHora(v: string, fuso = FUSO): string {
  const p = partes(new Date(v), fuso);
  return `${p.hora}:${p.min}`;
}

/**
 * Igual ao Bitrix: hoje mostra "19 minutos atrás" / "3 horas atrás";
 * de outro dia mostra a data "05/12/2026".
 */
export function quandoFoiCriado(iso: string | null | undefined, agora: Date = new Date(), fuso = FUSO): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffMin = Math.floor((agora.getTime() - d.getTime()) / 60_000);
  if (chaveDoDia(d, fuso) === chaveDoDia(agora, fuso) && diffMin >= 0) {
    if (diffMin < 1) return "agora mesmo";
    if (diffMin < 60) return diffMin === 1 ? "1 minuto atrás" : `${diffMin} minutos atrás`;
    const h = Math.floor(diffMin / 60);
    return h === 1 ? "1 hora atrás" : `${h} horas atrás`;
  }
  return formatarData(iso, fuso);
}

/** Dias inteiros desde que o cartão entrou na coluna (null = não sabemos). */
export function diasNaColuna(etapaDesde: string | null | undefined, agora: Date = new Date()): number | null {
  if (!etapaDesde) return null;
  const t = new Date(etapaDesde).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((agora.getTime() - t) / DIA_MS));
}

/** Tempo curto desde a última mudança, pro rodapé do cartão: "12 min", "5 h", "3 d". */
export function tempoCurto(iso: string | null | undefined, agora: Date = new Date()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const min = Math.max(0, Math.floor((agora.getTime() - t) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 60) return `${d} d`;
  return `${Math.floor(d / 30)} m`;
}

// ── Linha do tempo agrupada por dia ──────────────────────────────────────────
const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

/** "Hoje", "Ontem" ou "sexta, 05/12/2026". */
export function rotuloDoDia(chave: string, agora: Date = new Date(), fuso = FUSO): string {
  const hoje = chaveDoDia(agora, fuso);
  if (chave === hoje) return "Hoje";
  // ontem = o dia (no fuso) de 24h antes de agora; com horário de verão ainda acerta o dia
  if (chave === chaveDoDia(new Date(agora.getTime() - DIA_MS), fuso)) return "Ontem";
  const [a, m, d] = chave.split("-").map(Number);
  // meio-dia UTC: o dia da semana não muda com fuso
  const semana = DIAS_SEMANA[new Date(Date.UTC(a, m - 1, d, 12)).getUTCDay()];
  return `${semana}, ${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${a}`;
}

export interface DiaDaLinha { chave: string; rotulo: string; itens: ItemLinhaDoTempo[] }

/** Agrupa a linha do tempo por dia, do mais novo pro mais antigo (como o Bitrix). */
export function agruparPorDia(itens: ItemLinhaDoTempo[], agora: Date = new Date(), fuso = FUSO): DiaDaLinha[] {
  const ordenados = [...itens].filter((i) => !Number.isNaN(new Date(i.quando).getTime()))
    .sort((a, b) => new Date(b.quando).getTime() - new Date(a.quando).getTime());
  const dias: DiaDaLinha[] = [];
  for (const it of ordenados) {
    const chave = chaveDoDia(it.quando, fuso);
    let dia = dias[dias.length - 1];
    if (!dia || dia.chave !== chave) {
      dia = { chave, rotulo: rotuloDoDia(chave, agora, fuso), itens: [] };
      dias.push(dia);
    }
    dia.itens.push(it);
  }
  return dias;
}

// ── Campos ───────────────────────────────────────────────────────────────────
/** Ordena pela "ordem" configurada; empate vai pelo rótulo. */
export function ordenarCampos<T extends Pick<KbCampo, "ordem" | "rotulo">>(campos: T[]): T[] {
  return [...campos].sort((a, b) => a.ordem - b.ordem || a.rotulo.localeCompare(b.rotulo, "pt-BR"));
}

/**
 * Os campos que valem pra um funil: ativos, globais (funil_id null) + os do funil.
 * Se o funil tem um campo com a mesma chave de um global, vale o do funil.
 */
export function camposDoFunil(campos: KbCampo[], funilId: string): KbCampo[] {
  const porChave = new Map<string, KbCampo>();
  for (const c of campos) {
    if (!c.ativo) continue;
    if (c.funil_id !== null && c.funil_id !== funilId) continue;
    const ja = porChave.get(c.chave);
    if (!ja || (ja.funil_id === null && c.funil_id !== null)) porChave.set(c.chave, c);
  }
  return ordenarCampos([...porChave.values()]);
}

/** Agrupa por "grupo", na ordem em que o primeiro campo de cada grupo aparece. */
export function agruparCampos(campos: KbCampo[]): { grupo: string; campos: KbCampo[] }[] {
  const grupos: { grupo: string; campos: KbCampo[] }[] = [];
  for (const c of ordenarCampos(campos)) {
    const nome = c.grupo?.trim() || "Geral";
    let g = grupos.find((x) => x.grupo === nome);
    if (!g) { g = { grupo: nome, campos: [] }; grupos.push(g); }
    g.campos.push(c);
  }
  return grupos;
}

/**
 * O valor CRU do campo num cartão, conforme a origem:
 * bitrix → campos_bitrix[chave]; qs → campos_qs[chave]; sistema → colunas do cartão.
 */
export function valorDoCampo(cartao: KbCartao, campo: Pick<KbCampo, "chave" | "origem">, extras?: ExtrasDoLead | null, agora: Date = new Date()): unknown {
  if (campo.origem === "bitrix") return cartao.campos_bitrix?.[campo.chave] ?? null;
  if (campo.origem === "qs") return cartao.campos_qs?.[campo.chave] ?? null;
  switch (campo.chave) {
    case "titulo": return cartao.titulo;
    case "valor": return cartao.valor;
    case "responsavel": return cartao.responsavel_id ?? cartao.responsavel_nome ?? null;
    case "contato": return cartao.contato_nome;
    case "telefone": return cartao.telefone;
    case "email": return cartao.email;
    case "fonte": return cartao.fonte;
    case "criado_em": return cartao.criado_em_bitrix ?? cartao.criado_em;
    case "dias_na_coluna": return diasNaColuna(cartao.etapa_desde, agora);
    case "proxima_tarefa": {
      const t = extras?.proxima_tarefa;
      return t ? `${formatarDataHora(t.quando)}${t.texto ? ` · ${t.texto}` : ""}` : null;
    }
    case "temperatura": return extras?.temperatura ?? null;
    default: return null;
  }
}

/** Sem valor: null, texto vazio ou lista vazia (false de um sim/não NÃO é vazio). */
export function ehVazio(v: unknown): boolean {
  return v == null || v === "" || (Array.isArray(v) && v.length === 0);
}

const SIM = new Set(["y", "1", "true", "sim", "s"]);
const NAO = new Set(["n", "0", "false", "nao", "não"]);

/** Converte o que o Bitrix/QS gravou em sim/não (null = vazio). */
export function simNao(v: unknown): boolean | null {
  if (v == null || v === "") return null;
  if (typeof v === "boolean") return v;
  const s = String(v).trim().toLowerCase();
  if (SIM.has(s)) return true;
  if (NAO.has(s)) return false;
  return null;
}

function rotuloDaOpcao(opcoes: OpcaoCampo[] | null | undefined, v: unknown): string {
  const o = (opcoes ?? []).find((x) => String(x.id) === String(v));
  return o ? o.rotulo : String(v);
}

/**
 * O valor pronto pra mostrar (texto). Vazio devolve "".
 * `usuarios`: id → nome, pros campos de pessoa.
 */
export function formatarCampo(
  campo: Pick<KbCampo, "tipo" | "opcoes"> & { origem?: KbCampo["origem"] },
  valor: unknown,
  ctx: { usuarios?: Map<string, string>; fuso?: string; moeda?: string } = {},
): string {
  if (valor == null || valor === "" || (Array.isArray(valor) && valor.length === 0)) return "";
  const fuso = ctx.fuso ?? FUSO;
  const tipo: TipoCampo = campo.tipo;
  // Campo simples que veio como lista (o Bitrix manda "múltiplo" às vezes): junta.
  if (Array.isArray(valor) && tipo !== "multipla") {
    return valor.map((v) => formatarCampo(campo, v, ctx)).filter(Boolean).join(", ");
  }
  switch (tipo) {
    case "numero": {
      const n = typeof valor === "number" ? valor : numeroDoDinheiro(valor);
      return n == null ? String(valor) : new Intl.NumberFormat("pt-BR").format(n);
    }
    case "dinheiro": {
      const n = numeroDoDinheiro(valor);
      const moeda = typeof valor === "string" && valor.includes("|") ? valor.split("|")[1] : ctx.moeda;
      return n == null ? String(valor) : formatarDinheiro(n, moeda || "BRL");
    }
    case "data": {
      const dia = campo.origem === "bitrix" ? diaDoBitrix(valor) : null;
      return dia ? formatarData(dia, fuso) : formatarData(String(valor), fuso);
    }
    case "data_hora": return formatarDataHora(String(valor), fuso);
    case "lista": return rotuloDaOpcao(campo.opcoes, valor);
    case "multipla": {
      const lista = Array.isArray(valor) ? valor : String(valor).split(",").map((s) => s.trim()).filter(Boolean);
      return lista.map((v) => rotuloDaOpcao(campo.opcoes, v)).join(", ");
    }
    case "sim_nao": {
      const b = simNao(valor);
      return b == null ? String(valor) : b ? "Sim" : "Não";
    }
    case "usuario": return ctx.usuarios?.get(String(valor)) ?? String(valor);
    default: return typeof valor === "object" ? JSON.stringify(valor) : String(valor);
  }
}

/**
 * O que a pessoa digitou → o valor que vai pra API (POST campo).
 * numero/dinheiro viram número; sim_nao vira boolean; multipla vira lista.
 */
export function valorParaEnviar(tipo: TipoCampo, entrada: unknown): unknown {
  if (entrada == null || entrada === "") return null;
  switch (tipo) {
    case "numero":
    case "dinheiro": return numeroDoDinheiro(entrada);
    case "sim_nao": return simNao(entrada);
    case "multipla": return Array.isArray(entrada) ? entrada.map(String) : String(entrada).split(",").map((s) => s.trim()).filter(Boolean);
    default: return typeof entrada === "string" ? entrada.trim() : entrada;
  }
}

/** Valor do campo → o texto que vai no <input> de edição. */
export function valorParaInput(tipo: TipoCampo, valor: unknown, fuso = FUSO, origem?: KbCampo["origem"]): string {
  if (valor == null || valor === "") return "";
  if (tipo === "data") {
    const dia = origem === "bitrix" ? diaDoBitrix(valor) : null;
    if (dia) return dia;
    const s = String(valor);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? "" : chaveDoDia(d, fuso);
  }
  if (tipo === "data_hora") {
    const d = new Date(String(valor));
    if (Number.isNaN(d.getTime())) return "";
    const p = partes(d, fuso);
    return `${p.ano}-${p.mes}-${p.dia}T${p.hora}:${p.min}`;
  }
  if (tipo === "dinheiro" || tipo === "numero") {
    const n = numeroDoDinheiro(valor);
    return n == null ? "" : String(n);
  }
  if (tipo === "sim_nao") { const b = simNao(valor); return b == null ? "" : b ? "sim" : "nao"; }
  if (Array.isArray(valor)) return valor.map(String).join(",");
  return String(valor);
}

/** Chave de um campo novo do QS a partir do rótulo: "Data da viagem" → "qs_data_da_viagem". */
export function chaveDoRotulo(rotulo: string): string {
  const base = rotulo.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return `qs_${base || "campo"}`;
}

// ── Funis ────────────────────────────────────────────────────────────────────
/** Funis que aparecem no quadro e no seletor: os descontinuados somem (0503). */
export function funisDoQuadro<T extends Pick<KbFunil, "descontinuado">>(funis: T[]): T[] {
  return funis.filter((f) => !f.descontinuado);
}

/**
 * Funil em que o Kanban abre pra um setor: primeiro os funis SÓ daquele setor
 * (ex.: Operacional → "Operações"), depois os compartilhados (ex.: "Vendas
 * Realizadas", que todo mundo vê), cada grupo pela `ordem`. Sem setor: o 1º.
 */
export function funilInicial<T extends Pick<KbFunil, "id" | "setores" | "ordem" | "descontinuado">>(funis: T[], setor: string | null): T | null {
  const vivos = funisDoQuadro(funis);
  if (!setor) return vivos[0] ?? null;
  const doSetor = vivos.filter((f) => (f.setores ?? []).includes(setor));
  const exclusivo = (f: T) => ((f.setores ?? []).length === 1 ? 0 : 1);
  return [...doSetor].sort((a, b) => exclusivo(a) - exclusivo(b) || a.ordem - b.ordem)[0] ?? vivos[0] ?? null;
}

/** Sugestão de nome pro próximo funil do grupo: "Expedições 2028" → "Expedições 2029". */
export function proximoNomeDeFunil(nomes: string[], base = "Expedições"): string {
  const anos = nomes.map((n) => /\b(20\d{2})\b/.exec(n)?.[1]).filter(Boolean).map(Number);
  const ano = anos.length ? Math.max(...anos) + 1 : new Date().getFullYear() + 1;
  return `${base} ${ano}`;
}

/** Colunas digitadas no modal (uma por linha) → lista limpa, sem repetidas. */
export function colunasDoTexto(txt: string): string[] {
  const vistas = new Set<string>();
  const out: string[] = [];
  for (const l of txt.split(/\r?\n/)) {
    const t = l.replace(/\s+/g, " ").trim();
    if (t && !vistas.has(t.toLowerCase())) { vistas.add(t.toLowerCase()); out.push(t); }
  }
  return out;
}

// ── Etapas e cores ───────────────────────────────────────────────────────────
/** Separa as colunas normais das zonas de ganho/perdido (ordem preservada). */
export function separarEtapas(etapas: KbEtapa[]): { abertas: KbEtapa[]; ganho: KbEtapa[]; perdido: KbEtapa[] } {
  const ord = [...etapas].filter((e) => e.ativo !== false).sort((a, b) => a.ordem - b.ordem);
  return {
    abertas: ord.filter((e) => e.semantica === "aberta"),
    ganho: ord.filter((e) => e.semantica === "ganho"),
    perdido: ord.filter((e) => e.semantica === "perdido"),
  };
}

/** Texto branco ou escuro, o que ler melhor sobre a cor da faixa da coluna. */
export function corDoTextoSobre(hex: string | null | undefined): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? "").trim());
  if (!m) return "#1f2937";
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  // luminância percebida (fórmula YIQ): acima de ~150 o fundo é claro
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#1f2937" : "#ffffff";
}

/** Cor da faixa: a do Bitrix, ou um cinza quando a etapa não tem cor. */
export const corDaEtapa = (e: Pick<KbEtapa, "cor" | "semantica">) =>
  e.cor && /^#?[0-9a-f]{6}$/i.test(e.cor) ? (e.cor.startsWith("#") ? e.cor : `#${e.cor}`)
    : e.semantica === "ganho" ? "#16a34a" : e.semantica === "perdido" ? "#dc2626" : "#94a3b8";

// ── Busca ────────────────────────────────────────────────────────────────────
/**
 * Filtro "or" do PostgREST pra busca do topo: título, contato, telefone, e-mail e,
 * se for só número, também o ID do negócio no Bitrix. O valor vai entre aspas
 * (ponto e dois-pontos são especiais no PostgREST); aspas, vírgula, parênteses
 * e curingas digitados saem do termo.
 */
export function filtroDeBusca(termo: string): string | null {
  const t = termo.replace(/[",()*%\\]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const partesOr = [`titulo.ilike."*${t}*"`, `contato_nome.ilike."*${t}*"`, `email.ilike."*${t}*"`];
  const digitos = t.replace(/\D/g, "");
  if (digitos.length >= 4) partesOr.push(`telefone.ilike."*${digitos}*"`);
  if (/^#?\d+$/.test(t)) partesOr.push(`bitrix_deal_id.eq.${t.replace("#", "")}`);
  return partesOr.join(",");
}

/** Soma do valor dos cartões carregados (a coluna mostra "≥" quando tem mais). */
export function somaDosCartoes(cartoes: Pick<KbCartao, "valor">[]): number {
  return cartoes.reduce((s, c) => s + (Number(c.valor) || 0), 0);
}

/** Link do negócio no Bitrix. */
export const linkDoBitrix = (dealId: number | string) =>
  `https://agenciasetuforeuvou.bitrix24.com.br/crm/deal/details/${dealId}/`;

/** Título do cartão como o Bitrix mostra quando não tem título próprio. */
export function tituloDoCartao(c: Pick<KbCartao, "titulo" | "bitrix_deal_id">): string {
  const t = (c.titulo ?? "").trim();
  if (t) return t;
  return c.bitrix_deal_id ? `Negociação #${c.bitrix_deal_id}` : "Negócio sem título";
}

// ── Mês da venda (17/12/2026) ────────────────────────────────────────────────
// No funil "Vendas Realizadas" o Financeiro confere por mês da VENDA, não por
// quando o card subiu: venda fechada dia 30 e lançada dia 1º é do mês anterior.

/** "Data da venda realizada" do Bitrix (UF de data, igual em todos os funis). */
export const CAMPO_DATA_VENDA = "UF_CRM_1767827179708";
/** Funis em que o quadro filtra por mês da venda (e abre no mês atual). */
export const FUNIS_POR_MES_DE_VENDA = ["bx-39"];
export const ehFunilPorMesDeVenda = (funilId: string | null) => !!funilId && FUNIS_POR_MES_DE_VENDA.includes(funilId);
/** Filtro de mês: "AAAA-MM", "sem" (cards sem a data) ou null (todos). */
export const SEM_DATA_VENDA = "sem";

/**
 * Data de um campo de data do Bitrix → "AAAA-MM-DD". O Bitrix manda
 * "2026-12-09T03:00:00+03:00" (meia-noite no fuso do servidor dele): o dia é o
 * que está escrito, sem converter fuso (convertendo vira 08/12).
 */
export function diaDoBitrix(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "").trim());
  return m ? m[1] : null;
}

/** "AAAA-MM" de hoje no horário de Brasília. */
export function mesAtual(agora: Date = new Date(), fuso = FUSO): string {
  return chaveDoDia(agora, fuso).slice(0, 7);
}

/** ["AAAA-MM-01", 1º dia do mês seguinte) — pra filtrar o texto da data. */
export function intervaloDoMes(mes: string): [string, string] | null {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  if (!m) return null;
  const ano = Number(m[1]); const n = Number(m[2]);
  if (n < 1 || n > 12) return null;
  const prox = n === 12 ? `${ano + 1}-01` : `${ano}-${String(n + 1).padStart(2, "0")}`;
  return [`${mes}-01`, `${prox}-01`];
}

const NOMES_MES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const MESES_DO_ANO = NOMES_MES.map((nome, i) => ({ id: String(i + 1).padStart(2, "0"), nome }));
/** "Dezembro de 2026". */
export function rotuloDoMes(mes: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  return m ? `${NOMES_MES[Number(m[2]) - 1]} de ${m[1]}` : mes;
}
/** Anos do seletor: de 2025 até o ano que vem (venda lançada adiantada aparece). */
export function anosDoFiltro(agora: Date = new Date(), desde = 2025): number[] {
  const fim = Number(mesAtual(agora).slice(0, 4)) + 1;
  const r: number[] = [];
  for (let a = fim; a >= desde; a--) r.push(a);
  return r;
}
