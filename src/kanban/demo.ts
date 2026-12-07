// src/kanban/demo.ts
// -----------------------------------------------------------------------------
// DADOS FALSOS pro modo demonstração do Kanban (só `npm run dev` + ?kanbanDemo=1).
// Serve pra ver a tela sem as tabelas kb_* no banco. Nunca entra no build de
// produção: o api.ts só importa este arquivo atrás de `import.meta.env.DEV`.
// Nada aqui grava em lugar nenhum — tudo fica na memória da aba.
// -----------------------------------------------------------------------------
import type {
  CampoBitrixDisponivel, ExtrasDoLead, FiltrosQuadro, ItemLinhaDoTempo, KbCampo, KbCartao, KbEtapa, KbFunil,
  PaginaColuna, UsuarioQs,
} from "./tipos";
import type { CampoNovo } from "./api";

const agora = Date.now();
const haMin = (m: number) => new Date(agora - m * 60_000).toISOString();

const funis: KbFunil[] = [
  { id: "bx-25", bitrix_category_id: 25, nome: "Pré-Vendas - Comercial", setores: ["comercial"], ordem: 1, ativo: true, sincronizado_em: haMin(3), criado_em: haMin(9000) },
  { id: "bx-0", bitrix_category_id: 0, nome: "Comercial 1 - Se tu for eu vou", setores: ["comercial"], ordem: 2, ativo: true, sincronizado_em: haMin(3), criado_em: haMin(9000) },
  { id: "bx-3", bitrix_category_id: 3, nome: "Comercial 2 - Relacionamento", setores: ["relacionamento"], ordem: 5, ativo: true, sincronizado_em: haMin(3), criado_em: haMin(9000) },
];

const et = (funil: string, pre: string, nomes: [string, string][]): KbEtapa[] => [
  ...nomes.map(([nome, cor], i) => ({ id: `${pre}${i === 0 ? "NEW" : `ETAPA${i}`}`, funil_id: funil, nome, cor, ordem: (i + 1) * 10, semantica: "aberta" as const, ativo: true })),
  { id: `${pre}WON`, funil_id: funil, nome: "Negócio ganho", cor: "#7bd500", ordem: 900, semantica: "ganho", ativo: true },
  { id: `${pre}LOSE`, funil_id: funil, nome: "Negócio perdido", cor: "#ff5752", ordem: 910, semantica: "perdido", ativo: true },
];
const etapas: KbEtapa[] = [
  ...et("bx-25", "C25:", [["Novo lead", "#39a8ef"], ["Tentando contato", "#2fc6f6"], ["Em conversa", "#55d0e0"], ["Reunião agendada", "#ffa900"], ["Reunião realizada", "#c5a3ff"], ["Oportunidade futura", "#e2e3e5"]]),
  ...et("bx-0", "", [["Novo", "#39a8ef"], ["Em cotação", "#ffa900"], ["Em negociação", "#c5a3ff"], ["Contrato", "#2fc6f6"]]),
  ...et("bx-3", "C3:", [["Pós-venda", "#39a8ef"], ["Recompra", "#ffa900"], ["Indicação", "#c5a3ff"]]),
];

const usuarios: UsuarioQs[] = [
  { id: "u1", name: "Mariana Souza", role: "sdr", setores: ["comercial"] },
  { id: "u2", name: "Hugo Lima", role: "sdr", setores: ["comercial"] },
  { id: "u3", name: "Talita Ramos", role: "closer", setores: ["comercial"] },
  { id: "u4", name: "Admin (demonstração)", role: "admin", setores: null },
];

let campos: KbCampo[] = [
  ...([
    ["valor", "Valor", "dinheiro", "Negócio", 1, true, true, true],
    ["responsavel", "Responsável", "usuario", "Negócio", 2, true, true, true],
    ["contato", "Contato", "texto", "Negócio", 3, true, true, false],
    ["telefone", "Telefone", "telefone", "Negócio", 4, false, true, false],
    ["email", "E-mail", "email", "Negócio", 5, false, true, false],
    ["fonte", "Fonte", "texto", "Negócio", 6, true, true, false],
    ["dias_na_coluna", "Dias na coluna", "numero", "Negócio", 7, true, false, false],
    ["criado_em", "Criado em", "data", "Negócio", 8, false, true, false],
    ["proxima_tarefa", "Próxima atividade (QS)", "texto", "QS", 9, true, true, false],
    ["temperatura", "Temperatura (QS)", "texto", "QS", 10, true, true, false],
  ] as const).map(([chave, rotulo, tipo, grupo, ordem, no_cartao, na_ficha, editavel]) => ({
    id: `c-${chave}`, funil_id: null, chave, rotulo, tipo, opcoes: [], grupo, ordem, no_cartao, na_ficha, obrigatorio: false,
    editavel, origem: "sistema" as const, ativo: true, criado_em: haMin(9000),
  })),
  { id: "c-dest", funil_id: "bx-25", chave: "UF_CRM_1700000001", rotulo: "Destino de interesse", tipo: "lista",
    opcoes: [{ id: "101", rotulo: "Japão" }, { id: "102", rotulo: "Islândia" }, { id: "103", rotulo: "Peru" }, { id: "104", rotulo: "Amazônia" }],
    grupo: "Viagem", ordem: 20, no_cartao: true, na_ficha: true, obrigatorio: false, editavel: true, origem: "bitrix", ativo: true, criado_em: haMin(9000) },
  { id: "c-pax", funil_id: "bx-25", chave: "UF_CRM_1700000002", rotulo: "Quantas pessoas", tipo: "numero", opcoes: [],
    grupo: "Viagem", ordem: 21, no_cartao: false, na_ficha: true, obrigatorio: false, editavel: true, origem: "bitrix", ativo: true, criado_em: haMin(9000) },
  { id: "c-obs", funil_id: null, chave: "qs_observacao", rotulo: "Observação interna", tipo: "texto_longo", opcoes: [],
    grupo: "QS", ordem: 30, no_cartao: false, na_ficha: true, obrigatorio: false, editavel: true, origem: "qs", ativo: true, criado_em: haMin(9000) },
];

const NOMES = ["Ana Paula Ribeiro", "Carlos Menezes", "Fernanda Alves", "João Pedro Castro", "Luciana Prado", "Marcos Vinícius", "Patrícia Gomes", "Rafael Teixeira", "Sílvia Nunes", "Tiago Moura", "Vera Lúcia", "Wagner Dias"];
const FONTES = ["Formulário LP Japão", "Instagram", "Indicação", "WhatsApp", "Tráfego Meta"];
let cartoes: KbCartao[] = [];
let n = 0;
for (const e of etapas) {
  const qtd = e.semantica === "aberta" ? (e.funil_id === "bx-25" ? [27, 9, 6, 4, 3, 2][(e.ordem / 10) - 1] ?? 3 : 4) : 3;
  for (let i = 0; i < qtd; i++) {
    n++;
    const deal = 98000 + n * 7;
    cartoes.push({
      id: `k${n}`, bitrix_deal_id: deal, funil_id: e.funil_id, etapa_id: e.id,
      titulo: n % 4 === 0 ? `Lua de mel ${NOMES[n % NOMES.length].split(" ")[0]}` : "",
      valor: n % 3 === 0 ? 0 : 8000 + (n * 1371) % 42000, moeda: "BRL",
      responsavel_bitrix_id: 10 + (n % 4), responsavel_id: usuarios[n % 4].id, responsavel_nome: null, contato_bitrix_id: 5000 + n,
      contato_nome: NOMES[n % NOMES.length], telefone: `+55 11 9${String(80000000 + n * 1234).slice(0, 8)}`,
      email: n % 2 ? `cliente${n}@exemplo.com` : null, fonte: FONTES[n % FONTES.length],
      lead_id: n % 2 ? `lead-${n}` : null, fechado: e.semantica !== "aberta",
      criado_em_bitrix: haMin(n < 4 ? n * 19 : n * 700), etapa_desde: haMin(n * 300), modificado_em_bitrix: haMin(n * 45),
      campos_bitrix: { UF_CRM_1700000001: String(101 + (n % 4)), UF_CRM_1700000002: 1 + (n % 4) },
      campos_qs: n % 5 === 0 ? { qs_observacao: "Prefere contato depois das 18h." } : {},
      bitrix_erro: n === 5 ? "Bitrix recusou: etapa obrigatória sem o campo Destino." : null,
      sincronizado_em: haMin(3), criado_em: haMin(n * 700),
    });
  }
}

const atraso = <T,>(v: T, ms = 250) => new Promise<T>((r) => setTimeout(() => r(v), ms));

export const demoFunis = () => atraso(funis.map((f) => ({ ...f })));
export const demoEtapas = (funilId: string) => atraso(etapas.filter((e) => e.funil_id === funilId));
export const demoCampos = (funilId: string | null) =>
  atraso(funilId ? campos.filter((c) => c.ativo && (c.funil_id === null || c.funil_id === funilId)) : campos.map((c) => ({ ...c })));
export const demoUsuarios = () => atraso(usuarios);
export const demoCartao = (id: string) => atraso(cartoes.find((c) => c.id === id) ?? null);

export function demoColuna(funilId: string, etapaId: string, f: FiltrosQuadro, offset: number): Promise<PaginaColuna> {
  const t = f.busca.trim().toLowerCase();
  const lista = cartoes
    .filter((c) => c.funil_id === funilId && c.etapa_id === etapaId)
    .filter((c) => !f.responsavelId || c.responsavel_id === f.responsavelId)
    .filter((c) => !t || `${c.titulo} ${c.contato_nome} ${c.bitrix_deal_id}`.toLowerCase().includes(t))
    .sort((a, b) => (b.modificado_em_bitrix ?? "").localeCompare(a.modificado_em_bitrix ?? ""));
  return atraso({ cartoes: lista.slice(offset, offset + 20), total: lista.length });
}

export function demoExtras(ids: string[]): Promise<Map<string, ExtrasDoLead>> {
  const m = new Map<string, ExtrasDoLead>();
  ids.forEach((id, i) => m.set(id, {
    proxima_tarefa: i % 2 ? { quando: new Date(agora + (i + 1) * 3_600_000).toISOString(), texto: "Ligar de novo" } : null,
    temperatura: ["Quente", "Morno", "Frio"][i % 3],
  }));
  return atraso(m, 100);
}

export function demoLinha(cartaoId: string): Promise<ItemLinhaDoTempo[]> {
  const c = cartoes.find((x) => x.id === cartaoId);
  const itens: ItemLinhaDoTempo[] = [
    { quando: haMin(12), tipo: "whatsapp", titulo: "WhatsApp recebido", texto: "Oi! Queria saber as datas do Japão em outubro.", quem: c?.contato_nome ?? null, origem: "qs", dados: null },
    { quando: haMin(40), tipo: "etapa", titulo: "Mudou de coluna", texto: "Tentando contato → Em conversa", quem: "Mariana Souza", origem: "qs", dados: null },
    { quando: haMin(95), tipo: "ligacao", titulo: "Ligação feita (3 min)", texto: null, quem: "Mariana Souza", origem: "qs", dados: null },
    { quando: haMin(60 * 26), tipo: "comentario", titulo: "Comentário", texto: "Cliente pediu orçamento pra 2 adultos.", quem: "Hugo Lima", origem: "bitrix", dados: null },
    { quando: haMin(60 * 27), tipo: "tarefa", titulo: "Tarefa concluída", texto: "1º contato", quem: "Hugo Lima", origem: "qs", dados: null },
    { quando: haMin(60 * 75), tipo: "entrada", titulo: "Entrou pelo formulário", texto: "LP Japão 2027", quem: null, origem: "qs", dados: null },
    { quando: haMin(60 * 76), tipo: "criado", titulo: "Negócio criado", texto: null, quem: null, origem: "bitrix", dados: null },
  ];
  return atraso(itens);
}

// Simula o servidor: mover/comentar/campo/criar só mexem na memória da aba.
export async function demoApi(acao: string, corpo: Record<string, unknown>): Promise<Record<string, unknown>> {
  await atraso(null, 400);
  const c = cartoes.find((x) => x.id === corpo.cartao_id);
  if (acao === "mover" && c) {
    // pra ver o "volta o cartão" funcionando: mover o cartão k7 sempre falha
    if (c.id === "k7") return Promise.reject(new Error("Bitrix recusou a mudança (demonstração)."));
    const e = etapas.find((x) => x.id === corpo.etapa_id)!;
    Object.assign(c, { etapa_id: e.id, funil_id: e.funil_id, etapa_desde: new Date().toISOString(), modificado_em_bitrix: new Date().toISOString(), fechado: e.semantica !== "aberta" });
    return { ok: true, cartao: c };
  }
  if (acao === "campo" && c) {
    const chave = String(corpo.chave);
    const campo = campos.find((x) => x.chave === chave);
    if (campo?.origem === "bitrix") c.campos_bitrix = { ...c.campos_bitrix, [chave]: corpo.valor };
    else if (campo?.origem === "qs") c.campos_qs = { ...c.campos_qs, [chave]: corpo.valor };
    else if (chave === "valor") c.valor = Number(corpo.valor) || 0;
    else if (chave === "responsavel") c.responsavel_id = (corpo.valor as string) || null;
    else if (chave === "titulo") c.titulo = String(corpo.valor ?? "");
    return { ok: true, cartao: c };
  }
  if (acao === "criar") {
    n++;
    const novo: KbCartao = { ...cartoes[0], id: `k${n}`, bitrix_deal_id: 99000 + n, funil_id: String(corpo.funil_id), etapa_id: String(corpo.etapa_id),
      titulo: String(corpo.titulo ?? ""), valor: Number(corpo.valor) || 0, contato_nome: (corpo.contato_nome as string) || null,
      telefone: (corpo.telefone as string) || null, email: (corpo.email as string) || null, lead_id: null, campos_qs: {},
      criado_em_bitrix: new Date().toISOString(), modificado_em_bitrix: new Date().toISOString(), etapa_desde: new Date().toISOString(), bitrix_erro: null };
    cartoes = [novo, ...cartoes];
    return { ok: true, cartao: novo };
  }
  if (acao === "campos-bitrix") {
    const lista: CampoBitrixDisponivel[] = [
      { chave: "UF_CRM_1700000001", rotulo: "Destino de interesse", tipo: "lista", opcoes: [{ id: "101", rotulo: "Japão" }] },
      { chave: "UF_CRM_1700000003", rotulo: "Data prevista da viagem", tipo: "data", opcoes: [] },
      { chave: "UF_CRM_1700000004", rotulo: "Já viajou com a gente?", tipo: "sim_nao", opcoes: [] },
    ];
    return { ok: true, campos: lista };
  }
  return { ok: true };
}

export const demoStatus = () => atraso({ ok: true, importacao: { feita: 1840, total: 2310, fase: "histórico" }, ultimo_sync: haMin(4) });
export async function demoSetores(funilId: string, setores: string[]) { const f = funis.find((x) => x.id === funilId); if (f) f.setores = setores; }
export async function demoCriarCampo(c: CampoNovo): Promise<KbCampo> {
  const novo: KbCampo = { ...c, id: `c-${Math.random().toString(36).slice(2, 8)}`, criado_em: new Date().toISOString() };
  campos = [...campos, novo];
  return novo;
}
export async function demoAtualizarCampo(id: string, patch: Partial<CampoNovo>) {
  campos = campos.map((c) => (c.id === id ? { ...c, ...patch } : c));
}
