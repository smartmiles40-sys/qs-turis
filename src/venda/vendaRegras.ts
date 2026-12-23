// src/venda/vendaRegras.ts
// -----------------------------------------------------------------------------
// Regras PURAS do "Subir venda" (sem banco, sem React) — testadas em
// tests/venda/vendaRegras.test.ts. Bruno 09/11/2026: "tudo digitado UMA vez só
// no QS e reaproveitado". Aqui mora:
//   • reabrir a venda sem perder nada: pagamento/condição/observações gravados
//     (qs_vendas) e os detalhes de cada viajante (valor, aéreo, quarto, divide
//     com, CPF, nascimento, e-mail, vínculo) — de `passageiros` (linhas do Ops,
//     o mais completo) e/ou do json do item (qs_venda_itens.passageiros);
//   • quem comprou: completar o que veio do lead com a ficha única (rel_clientes);
//   • preço de tabela do Operacional: com aéreo (preco_venda_brl) × só terrestre
//     (preco_sem_aereo_brl, 0220) e "o closer ajustou?".
// Nada aqui importa o supabase (os testes rodam no node puro).
// -----------------------------------------------------------------------------

/** Vínculo de quem viaja junto com o comprador (mesmos códigos de cad_acompanhantes, 0213). */
export type VinculoViajante = "" | "conjuge" | "filho" | "pai_mae" | "irmao" | "amigo" | "outro";
export const VINCULOS_VIAJANTE: Record<Exclude<VinculoViajante, "">, string> = {
  conjuge: "Cônjuge", filho: "Filho(a)", pai_mae: "Pai / Mãe", irmao: "Irmão(ã)", amigo: "Amigo(a)", outro: "Outro",
};
const VINCULOS_OK = new Set(Object.keys(VINCULOS_VIAJANTE));

// ── 02/12 (Bruno): vínculo com QUALQUER pessoa da venda, não só o titular ─────
// "Fecharam 3 casais: o casal 2 e o casal 3 são cônjuges entre si." Cada pessoa
// guarda `vinculo_de` = a CHAVE de outra pessoa da mesma lista ("" = o titular,
// como sempre foi). O banco traduz a chave pra linha de qs_venda_pessoas (0445).
export interface ComVinculoDe { chave: string; comprador?: boolean; removida?: boolean; vinculo_de?: string | null }

/** A chave de quem é o vínculo, se ainda vale (a pessoa existe, não é o titular, não saiu, não é ela mesma). "" = titular. */
export function vinculoDeValido(v: ComVinculoDe, lista: readonly ComVinculoDe[]): string {
  const de = v.vinculo_de ?? "";
  if (!de || de === v.chave || v.comprador) return "";
  const alvo = lista.find((x) => x.chave === de);
  return alvo && !alvo.comprador && !alvo.removida ? de : "";
}

/** Quem apontava pra alguém que saiu/sumiu volta pro titular. Mantém o mesmo objeto quando nada muda. */
export function limparVinculosDe<T extends ComVinculoDe>(lista: T[]): T[] {
  let mudou = false;
  const out = lista.map((v) => {
    const ok = vinculoDeValido(v, lista);
    if ((v.vinculo_de ?? "") === ok) return v;
    mudou = true;
    return { ...v, vinculo_de: ok };
  });
  return mudou ? out : lista;
}

const primeiroNome = (n: string | null | undefined) => (n ?? "").trim().split(/\s+/)[0] ?? "";

/** "Cônjuge" (do titular) · "Cônjuge de Ana" (de outra pessoa). Vínculo desconhecido = "Acompanhante". */
export function rotuloVinculoDe(vinculo: string | null | undefined, deNome?: string | null): string {
  const base = (VINCULOS_VIAJANTE as Record<string, string>)[vinculo ?? ""] ?? "Acompanhante";
  const n = primeiroNome(deNome);
  return n ? `${base} de ${n}` : base;
}

/** 02/12: o que a busca na hora (QS/Bitrix) traz além dos campos da tela — vai pra ficha, só no que está vazio (0445). */
export interface ExtrasPessoa {
  /** Contato do Bitrix escolhido na busca: a ficha nasce ligada a ele (não cria outro contato). */
  bitrix_contato_id?: string | null;
  rg?: string | null;
  endereco_cep?: string | null; endereco_rua?: string | null; endereco_numero?: string | null; endereco_complemento?: string | null;
  endereco_bairro?: string | null; endereco_cidade?: string | null; endereco_estado?: string | null;
}
/** Só os extras preenchidos (pro payload das RPCs). */
export function extrasParaPayload(e: ExtrasPessoa | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e ?? {})) if (v != null && String(v).trim()) out[k] = String(v).trim();
  return out;
}

/** Quem viaja numa expedição (o comprador e quem vai junto). */
export interface Viajante {
  chave: string;
  comprador: boolean;
  nome: string;
  telefone: string;
  cpf: string;
  email: string;
  nascimento: string;
  /** Vínculo com o comprador (prepara o contrato por pessoa: menor assina pelo pai/mãe). */
  vinculo: VinculoViajante;
  valor_contratado: string;
  valor_pago: string;
  aereo_incluso: boolean;
  /** 01/12 (0444): qual preço da tabela vale pra esta pessoa. Ausente (rascunho antigo) = pelo aéreo. */
  condicao?: CondicaoPreco;
  /** 22/12: por que o valor saiu da tabela. Obrigatório quando há ajuste; vai pro passageiros.condicao_obs. */
  condicao_obs?: string;
  quarto_desejado: string;
  /** "" = não divide · "v:<chave>" = outro viajante desta venda · "p:<id>" = quem já comprou · "t" = só o nome */
  divide: string;
  divide_nome: string;
  /** 0351: menor de idade — quem assina por ele(a): "" = o comprador · chave de outro viajante desta venda. */
  responsavel?: string;
  /** 0426: turma (grupos_expedicao) SÓ desta pessoa; "" / ausente = a mesma do item (item.dados.grupo_id). */
  grupo_id?: string;
  /** 30/11: passaporte e validade (yyyy-mm-dd) — opcionais na venda; quem coleta é o Relacionamento (0530). */
  passaporte?: string;
  passaporte_validade?: string;
  /** Ficha (rel_clientes) e linha de `passageiros`, quando já gravado. */
  cliente_id?: string | null;
  passageiro_id?: string | null;
  /** 02/12 (0445): de quem é o vínculo — chave de outra pessoa desta lista; "" / ausente = do titular. */
  vinculo_de?: string;
  /** 02/12: veio da busca na hora (contato do Bitrix, RG, endereço) — vai pra ficha. */
  extras?: ExtrasPessoa;
}

let seq = 0;
export const chaveViajante = () => `v${Date.now().toString(36)}${(seq++).toString(36)}`;

export const viajanteVazio = (comprador = false, nome = "", chave = chaveViajante()): Viajante => ({
  chave, comprador, nome, telefone: "", cpf: "", email: "", nascimento: "", vinculo: "", passaporte: "", passaporte_validade: "",
  valor_contratado: "", valor_pago: "", aereo_incluso: true, quarto_desejado: "", divide: "", divide_nome: "",
});

// ── Valores ────────────────────────────────────────────────────────────────
/** "1.234,56" / "1234.56" / "1234" → número (ou null se vazio/inválido). */
export function lerValor(t: string | number | null | undefined): number | null {
  const s = String(t ?? "").trim().replace(/^R\$\s*/, "");
  if (!s) return null;
  const n = /^\d+\.\d{1,2}$/.test(s) ? Number(s) : Number(s.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}
export const mostrarValor = (v: number | null | undefined) => (v == null ? "" : String(v).replace(".", ","));
const num = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const txt = (v: unknown): string => (v == null ? "" : String(v));

// ── Preço do Operacional (0220) ────────────────────────────────────────────
/** 01/12 (Bruno, 0439): a expedição tem 3 preços (4 desde 16/12, 0529: sem aéreo + call), todos definidos pelo Operacional:
 *  padrão (preco_venda_brl) · fechamento em call / condição especial (preco_call_brl) ·
 *  sem aéreo (preco_sem_aereo_brl). O closer escolhe QUAL vale pra cada pessoa; o valor
 *  vem da tabela e só o Operacional ajusta (trava também no banco). */
export interface PrecosExpedicao { preco_venda_brl: number | null; preco_sem_aereo_brl?: number | null; preco_call_brl?: number | null; preco_sem_aereo_call_brl?: number | null }

/** = passageiros.condicao_pagamento. "expedamigo" só o Operacional define. */
export type CondicaoPreco = "padrao" | "especial" | "sem_aereo" | "sem_aereo_call" | "expedamigo";
const semAereo = (c: CondicaoPreco) => c === "sem_aereo" || c === "sem_aereo_call";
export const CONDICOES_VENDA: { id: Exclude<CondicaoPreco, "expedamigo">; rotulo: string; ajuda: string }[] = [
  { id: "padrao", rotulo: "Preço padrão", ajuda: "Com aéreo, o preço de tabela." },
  { id: "especial", rotulo: "Fechamento em call", ajuda: "Condição especial de quem fecha na call." },
  { id: "sem_aereo", rotulo: "Sem aéreo", ajuda: "Só a parte terrestre." },
  { id: "sem_aereo_call", rotulo: "Sem aéreo + call", ajuda: "Só a parte terrestre, fechando na call." },
];
export const ROTULO_CONDICAO: Record<CondicaoPreco, string> = {
  padrao: "Preço padrão", especial: "Fechamento em call", sem_aereo: "Sem aéreo", sem_aereo_call: "Sem aéreo + call", expedamigo: "ExpedAmigo",
};
const CONDS = new Set<string>(["padrao", "especial", "sem_aereo", "sem_aereo_call", "expedamigo"]);
export function lerCondicao(c: string | null | undefined, aereo: boolean): CondicaoPreco {
  return c && CONDS.has(c) ? (c as CondicaoPreco) : aereo ? "padrao" : "sem_aereo";
}
export const condicaoDe = (v: Pick<Viajante, "aereo_incluso" | "condicao">): CondicaoPreco => v.condicao ?? (v.aereo_incluso ? "padrao" : "sem_aereo");

/** Preço de tabela por pessoa na condição (true/false = padrão/sem aéreo, compat). null = o Ops não cadastrou. */
export function precoTabela(exp: PrecosExpedicao | null | undefined, cond: boolean | CondicaoPreco): number | null {
  if (!exp) return null;
  const c: CondicaoPreco = cond === true ? "padrao" : cond === false ? "sem_aereo" : cond;
  const v = c === "padrao" ? exp.preco_venda_brl : c === "sem_aereo" ? exp.preco_sem_aereo_brl : c === "sem_aereo_call" ? exp.preco_sem_aereo_call_brl : c === "especial" ? exp.preco_call_brl : null;
  return v == null || !(Number(v) > 0) ? null : Number(v);
}

/** A expedição tem algum preço cadastrado? */
export const temPreco = (exp: PrecosExpedicao | null | undefined) =>
  !!exp && [exp.preco_venda_brl, exp.preco_call_brl, exp.preco_sem_aereo_brl, exp.preco_sem_aereo_call_brl].some((x) => Number(x) > 0);

/** O valor saiu da tabela? (null = não dá pra comparar: sem tabela ou sem valor). */
export function valorAjustado(v: Pick<Viajante, "valor_contratado" | "aereo_incluso" | "condicao">, exp: PrecosExpedicao | null | undefined): boolean | null {
  const tab = precoTabela(exp, condicaoDe(v));
  const val = lerValor(v.valor_contratado);
  if (tab == null || val == null) return null;
  return Math.abs(tab - val) > 0.009;
}

/** 22/12: ajustou o valor fora da tabela → tem de escrever o motivo (vai pro condicao_obs).
 *  Quem ajusta é só o Operacional/gestor (mesma regra do gatilho zz_pax_preco_da_tabela, 0444). */
export function faltaMotivoDoAjuste(
  vs: Pick<Viajante, "nome" | "comprador" | "valor_contratado" | "aereo_incluso" | "condicao" | "condicao_obs">[],
  exp: PrecosExpedicao | null | undefined,
  nomeComprador: string,
): string | null {
  const v = vs.find((x) => valorAjustado(x, exp) === true && !String(x.condicao_obs ?? "").trim());
  if (!v) return null;
  const quem = v.comprador ? nomeComprador || "quem comprou" : v.nome.trim() || "quem viaja junto";
  return `Escreva por que o valor de ${quem} saiu da tabela (ex.: desconto de indicação, cortesia acordada).`;
}

/** Valor sugerido pra quem ainda não tem valor (ou está no preço da tabela antiga). */
export function sugerirValor(v: Viajante, exp: PrecosExpedicao | null | undefined, antes: boolean | CondicaoPreco = condicaoDe(v)): string {
  const novo = precoTabela(exp, condicaoDe(v));
  const atual = lerValor(v.valor_contratado);
  const antigo = precoTabela(exp, antes);
  // Só troca o que é "da tabela": vazio, ou igual à tabela de antes. Valor ajustado pelo Ops fica.
  // Se a tabela nova não existe, o valor da tabela antiga sai — enganaria.
  const daTabela = atual == null || (antigo != null && Math.abs(atual - antigo) < 0.01);
  if (!daTabela) return v.valor_contratado;
  return novo != null ? mostrarValor(novo) : "";
}

/** Escolhe o preço (padrão / em call / sem aéreo) e o valor acompanha a tabela. */
export function trocarCondicao(v: Viajante, cond: CondicaoPreco, exp: PrecosExpedicao | null | undefined): Viajante {
  const antes = condicaoDe(v);
  if (antes === cond && v.condicao) return v;
  const novo: Viajante = { ...v, condicao: cond, aereo_incluso: !semAereo(cond) };
  return { ...novo, valor_contratado: sugerirValor(novo, exp, antes) };
}

/** Compat: marca/desmarca "aéreo incluso" = padrão / sem aéreo. */
export function trocarAereo(v: Viajante, aereo: boolean, exp: PrecosExpedicao | null | undefined): Viajante {
  if (v.aereo_incluso === aereo) return v;
  return trocarCondicao(v, aereo ? "padrao" : "sem_aereo", exp);
}

// ── Pagamento gravado (qs_vendas.pagamento) → tela ─────────────────────────
export interface PagamentoVenda {
  forma: string;
  condicao: "avista" | "parcelado" | "entrada";
  entrada: string;
  entrada_data: string;
  parcelas: string;
  primeira_parcela: string;
  obs: string;
}
export const pagamentoVendaVazio = (): PagamentoVenda =>
  ({ forma: "", condicao: "avista", entrada: "", entrada_data: "", parcelas: "", primeira_parcela: "", obs: "" });

export function pagamentoDaVenda(j: unknown): PagamentoVenda {
  const p = pagamentoVendaVazio();
  if (!j || typeof j !== "object" || Array.isArray(j)) return p;
  const o = j as Record<string, unknown>;
  const cond = txt(o.condicao);
  return {
    forma: txt(o.forma),
    condicao: cond === "parcelado" || cond === "entrada" ? cond : "avista",
    entrada: mostrarValor(num(o.entrada)),
    entrada_data: txt(o.entrada_data).slice(0, 10),
    parcelas: cond === "avista" || num(o.parcelas) == null ? "" : String(num(o.parcelas)),
    primeira_parcela: txt(o.primeira_parcela).slice(0, 10),
    obs: txt(o.obs),
  };
}

// ── Quem comprou: completar com a ficha única ──────────────────────────────
export interface PessoaVenda {
  id?: string | null;
  nome: string;
  telefone: string;
  email: string;
  cpf: string;
  nascimento: string;
  passaporte: string;
  /** 30/11: validade do passaporte (yyyy-mm-dd). A venda_cliente_resolver completa a ficha (só o vazio). */
  passaporte_validade: string;
  /** 02/12: veio da busca na hora (contato do Bitrix, RG, endereço) — a ficha nasce ligada / completa o vazio (0445). */
  extras?: ExtrasPessoa;
}
export const pessoaVazia = (): PessoaVenda => ({ id: null, nome: "", telefone: "", email: "", cpf: "", nascimento: "", passaporte: "", passaporte_validade: "" });

/** Preenche SÓ o que está vazio (o que já veio do lead/cliente fica). Nunca apaga. */
export function completarPessoa(base: PessoaVenda, ficha: Partial<Record<keyof PessoaVenda, string | null | undefined>> | null | undefined): PessoaVenda {
  if (!ficha) return base;
  const r = { ...base };
  for (const k of ["nome", "telefone", "email", "cpf", "nascimento", "passaporte", "passaporte_validade"] as const) {
    const v = txt(ficha[k]).trim();
    if (!String(r[k] ?? "").trim() && v) r[k] = k === "nascimento" || k === "passaporte_validade" ? v.slice(0, 10) : v;
  }
  return r;
}

// ── Viajantes: tela ↔ json do item ─────────────────────────────────────────
/** Linha do json qs_venda_itens.passageiros (a venda_subir hoje só devolve nome/cliente_id/passageiro_id). */
export interface PaxJson {
  nome: string;
  cliente_id?: string | null;
  passageiro_id?: string | null;
  chave?: string;
  comprador?: boolean;
  telefone?: string | null;
  cpf?: string | null;
  email?: string | null;
  nascimento?: string | null;
  passaporte?: string | null;
  passaporte_validade?: string | null;
  vinculo?: string | null;
  valor_contratado?: number | null;
  valor_pago?: number | null;
  aereo_incluso?: boolean | null;
  condicao?: string | null;
  quarto_desejado?: string | null;
  divide?: string | null;
  divide_nome?: string | null;
  /** Mesmo uuid = mesmo quarto (passageiros.quarto_par_id) — vem quando a venda_subir passar a gravar o json completo. */
  quarto_par_id?: string | null;
  /** 0351: chave do viajante que responde pelo menor ("" / null = o comprador). */
  responsavel_chave?: string | null;
  /** 0426: turma da pessoa (a venda_subir grava a efetiva; a tela guarda só a que difere do item). */
  grupo_id?: string | null;
  /** 0445: chave de quem é o vínculo (null = titular). */
  vinculo_de_chave?: string | null;
}

/**
 * 04/12 (0496): tipo de quarto é obrigatório em cada pessoa da EXPEDIÇÃO — é ele que
 * monta o rooming do Operacional. Devolve a mensagem da 1ª pessoa sem quarto (ou null).
 * O banco confere de novo ao reservar ('quarto-obrigatorio:<nome>').
 */
export function faltaQuarto(vs: Pick<Viajante, "comprador" | "nome" | "quarto_desejado">[], nomeComprador: string): string | null {
  const sem = vs.find((v) => !String(v.quarto_desejado ?? "").trim());
  if (!sem) return null;
  const nome = ((sem.comprador ? nomeComprador : sem.nome) || "").trim();
  return `Escolha o tipo de quarto${nome ? ` de ${nome}` : ""} (Duplo, Twin, Triplo, Single ou Compartilhado) — é ele que monta o rooming do Operacional.`;
}

/** Viajantes da tela → o array `viajantes` que a venda_subir recebe (é com ele que o
 *  banco cria/atualiza a FICHA da pessoa em `passageiros`, item por item).
 *  Mora aqui, e não em api.ts, porque api.ts puxa o cliente do Supabase e não roda em teste. */
export function viajantesParaPayload(
  itens: { k: string; tipo: string }[],
  porItem: Record<string, Viajante[]>,
  nomeComprador: string,
) {
  return itens.flatMap((i, n) => (i.tipo !== "expedicao" && !(porItem[i.k]?.length)) ? [] : (porItem[i.k] ?? []).map((v) => ({
    chave: v.chave, item: n + 1, comprador: v.comprador,
    nome: v.comprador ? nomeComprador : v.nome, telefone: v.telefone || null, cpf: v.cpf || null,
    // email/cpf: a venda_subir já completa a ficha (só o vazio). nascimento/vinculo: a 0214
    // ainda ignora (SQL proposto em 09/11); vão no json do item enquanto isso.
    email: v.comprador ? null : v.email.trim() || null, nascimento: v.comprador ? null : v.nascimento || null,
    // 30/11: passaporte de quem vai junto (o do comprador vai em `cliente`). A venda_subir repassa pra ficha (0437).
    passaporte: v.comprador ? null : (v.passaporte ?? "").trim() || null,
    passaporte_validade: v.comprador ? null : v.passaporte_validade || null,
    vinculo: v.comprador ? null : v.vinculo || null, cliente_id: v.comprador ? null : v.cliente_id || null,
    // 02/12 (0445): de quem é o vínculo (chave de outra pessoa desta lista; null = titular) +
    // o que veio da busca na hora (contato do Bitrix, RG, endereço — a ficha só completa o vazio).
    vinculo_de_chave: v.comprador ? null : vinculoDeValido(v, porItem[i.k] ?? []) || null,
    ...(v.comprador ? {} : extrasParaPayload(v.extras)),
    valor_contratado: lerValor(v.valor_contratado), valor_pago: lerValor(v.valor_pago) ?? 0,
    aereo_incluso: i.tipo === "expedicao" ? v.aereo_incluso : null, quarto_desejado: v.quarto_desejado || null,
    // 0444: qual preço da tabela (padrão / em call / sem aéreo) — a venda_subir grava em condicao_pagamento.
    condicao: i.tipo === "expedicao" ? condicaoDe(v) : null,
    // 23/12 (0545): POR QUE o valor saiu da tabela. Faltava mandar: o motivo que a tela
    // exige desde 22/12 ficava só no rascunho e no json do item, e a ficha da pessoa
    // (passageiros.condicao_obs) acabava com o rótulo fixo "Fechamento em call".
    condicao_obs: i.tipo === "expedicao" ? (v.condicao_obs ?? "").trim() || null : null,
    divide_com_chave: v.divide.startsWith("v:") ? v.divide.slice(2) : null,
    divide_com_passageiro_id: v.divide.startsWith("p:") ? v.divide.slice(2) : null,
    divide_com_nome: v.divide === "t" ? v.divide_nome : null,
    responsavel_chave: v.comprador ? null : v.responsavel || null,
    // 0426: turma só desta pessoa (vazio = a do item, dados.grupo_id).
    grupo_id: i.tipo === "expedicao" ? v.grupo_id || null : null,
  })));
}

/** Viajantes da tela → json do item (guarda tudo: reabrir o rascunho não perde nada). */
export function viajantesParaJson(vs: Viajante[], nomeComprador: string): PaxJson[] {
  const vazio = (s: string) => (s.trim() ? s.trim() : null);
  return vs.map((v) => ({
    nome: (v.comprador ? nomeComprador : v.nome).trim(),
    cliente_id: v.cliente_id ?? null, passageiro_id: v.passageiro_id ?? null,
    chave: v.chave, comprador: v.comprador,
    telefone: vazio(v.telefone), cpf: vazio(v.cpf), email: vazio(v.email), nascimento: vazio(v.nascimento),
    passaporte: vazio(v.passaporte ?? ""), passaporte_validade: vazio(v.passaporte_validade ?? ""),
    vinculo: v.comprador ? null : v.vinculo || null,
    valor_contratado: lerValor(v.valor_contratado), valor_pago: lerValor(v.valor_pago),
    aereo_incluso: v.aereo_incluso, condicao: condicaoDe(v), condicao_obs: vazio(v.condicao_obs ?? ""), quarto_desejado: vazio(v.quarto_desejado),
    divide: v.divide || null, divide_nome: v.divide === "t" ? vazio(v.divide_nome) : null,
    responsavel_chave: v.comprador ? null : v.responsavel || null,
    grupo_id: v.grupo_id || null,
    vinculo_de_chave: v.comprador ? null : vinculoDeValido(v, vs) || null,
  }));
}

/** Linha de `passageiros` (Ops/Expedições) ligada ao item da venda (venda_item_id). */
export interface PaxLinha {
  id: string;
  cliente_id: string | null;
  nome_completo: string | null;
  telefone?: string | null;
  email?: string | null;
  cpf?: string | null;
  data_nascimento?: string | null;
  valor_contratado_brl?: number | string | null;
  valor_pago_brl?: number | string | null;
  aereo_incluso?: boolean | null;
  condicao_pagamento?: string | null;
  quarto_desejado?: string | null;
  quarto_par_id?: string | null;
  acompanhante_dividir_com?: string | null;
  status_reserva?: string | null;
  /** 0426: turma (grupos_expedicao). */
  grupo_id?: string | null;
}

/** Acompanhante da ficha do comprador (cad_ler_pessoa): o vínculo e os documentos. */
export interface AcompFicha {
  id: string; nome: string; vinculo?: string | null;
  cpf?: string | null; nascimento?: string | null; email?: string | null; telefone?: string | null;
  passaporte?: string | null; passaporte_validade?: string | null;
}

export const normNome = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export interface Restauro { viajantes: Viajante[]; /** Os valores por pessoa não estavam gravados: dividiu o total igual (conferir). */ dividiuIgual: boolean }

/**
 * Item de expedição já salvo → viajantes da tela, SEM perder detalhe.
 * Fontes, da mais completa pra menos: linhas de `passageiros` (quem tem acesso às
 * Expedições), o json do item (rascunho guarda tudo) e a ficha do comprador
 * (acompanhantes: CPF, nascimento, e-mail, vínculo). O comprador é quem tem a
 * marca no json, a ficha do comprador, ou o mesmo nome — só cai no "1º da lista"
 * se nada disso existir (venda antiga).
 */
export function restaurarViajantes(p: {
  item: { valor: number | null; passageiros: PaxJson[] | { nome: string }[]; dados?: Record<string, string> };
  linhas?: PaxLinha[];
  compradorClienteId?: string | null;
  nomeComprador?: string;
  acompanhantes?: AcompFicha[];
}): Restauro {
  const json = (p.item.passageiros ?? []) as PaxJson[];
  const linhas = (p.linhas ?? []).filter((l) => l.status_reserva !== "Cancelado");
  const acomps = p.acompanhantes ?? [];
  const usados = new Set<number>();
  const doJson = (pid?: string | null, cid?: string | null, nome?: string | null): PaxJson | undefined => {
    const n = normNome(nome);
    let i = json.findIndex((j, k) => !usados.has(k) && !!pid && j.passageiro_id === pid);
    if (i < 0) i = json.findIndex((j, k) => !usados.has(k) && !!cid && j.cliente_id === cid);
    if (i < 0) i = json.findIndex((j, k) => !usados.has(k) && !!n && normNome(j.nome) === n);
    if (i < 0) return undefined;
    usados.add(i);
    return json[i];
  };
  const daFicha = (cid?: string | null, nome?: string | null) =>
    acomps.find((a) => !!cid && a.id === cid) ?? acomps.find((a) => !!nome && normNome(a.nome) === normNome(nome));

  type Bruto = { j?: PaxJson; l?: PaxLinha };
  const brutos: Bruto[] = linhas.length
    ? [...linhas.map((l) => ({ l, j: doJson(l.id, l.cliente_id, l.nome_completo) })),
       // json com gente que não está nas linhas (rascunho novo ao lado de linha antiga) — não some ninguém
       ...json.filter((_, k) => !usados.has(k)).filter((j) => !j.passageiro_id).map((j) => ({ j }))]
    : json.filter((j) => (j?.nome ?? "").trim() || j?.comprador).map((j) => ({ j }));

  const vs: Viajante[] = brutos.map(({ j, l }) => {
    const nome = (l?.nome_completo ?? j?.nome ?? "").trim();
    const cid = l?.cliente_id ?? j?.cliente_id ?? null;
    const f = daFicha(cid, nome);
    const vin = txt(j?.vinculo ?? f?.vinculo);
    const valor = num(l?.valor_contratado_brl) ?? num(j?.valor_contratado);
    const pago = num(l?.valor_pago_brl) ?? num(j?.valor_pago);
    return {
      ...viajanteVazio(false, nome, j?.chave || chaveViajante()),
      telefone: txt(l?.telefone ?? j?.telefone ?? f?.telefone),
      cpf: txt(l?.cpf ?? j?.cpf ?? f?.cpf),
      email: txt(l?.email ?? j?.email ?? f?.email),
      nascimento: txt(l?.data_nascimento ?? j?.nascimento ?? f?.nascimento).slice(0, 10),
      passaporte: txt(j?.passaporte ?? f?.passaporte),
      passaporte_validade: txt(j?.passaporte_validade ?? f?.passaporte_validade).slice(0, 10),
      vinculo: (VINCULOS_OK.has(vin) ? vin : "") as VinculoViajante,
      valor_contratado: mostrarValor(valor),
      valor_pago: pago ? mostrarValor(pago) : "",
      aereo_incluso: (l?.aereo_incluso ?? j?.aereo_incluso) ?? true,
      condicao: lerCondicao(l?.condicao_pagamento ?? j?.condicao, (l?.aereo_incluso ?? j?.aereo_incluso) ?? true),
      quarto_desejado: txt(l?.quarto_desejado ?? j?.quarto_desejado),
      divide: txt(j?.divide), divide_nome: txt(j?.divide_nome),
      responsavel: txt(j?.responsavel_chave),
      vinculo_de: txt(j?.vinculo_de_chave),
      // 0426: turma própria só quando difere da do item (igual = "mesma da venda").
      grupo_id: (() => { const g = txt(l?.grupo_id ?? j?.grupo_id); return g && g !== txt(p.item.dados?.grupo_id) ? g : ""; })(),
      cliente_id: cid, passageiro_id: l?.id ?? j?.passageiro_id ?? null,
      // marca do comprador vinda do json (as outras regras logo abaixo)
      comprador: j?.comprador === true,
    };
  });

  // ── Quem é o comprador ──
  if (!vs.some((v) => v.comprador)) {
    let i = p.compradorClienteId ? vs.findIndex((v) => v.cliente_id === p.compradorClienteId) : -1;
    if (i < 0 && p.nomeComprador) i = vs.findIndex((v) => normNome(v.nome) === normNome(p.nomeComprador));
    if (i < 0 && vs.length) i = 0; // venda antiga, sem marca nenhuma
    if (i >= 0) vs[i] = { ...vs[i], comprador: true };
  }
  if (!vs.length) vs.push(viajanteVazio(true));
  for (const v of vs) if (v.comprador) { v.nome = ""; v.vinculo = ""; }
  vs.sort((a, b) => Number(b.comprador) - Number(a.comprador));
  const comp = vs.find((v) => v.comprador)!;
  if (!comp.quarto_desejado && p.item.dados?.quarto) comp.quarto_desejado = p.item.dados.quarto;

  // ── Quarto: quem divide com quem (linhas do Ops mandam; sem elas, o json gravado pela venda_subir) ──
  const quartos: PaxLinha[] = linhas.length ? linhas : json.filter((j) => j.passageiro_id && !j.divide).map((j) => ({
    id: j.passageiro_id!, cliente_id: j.cliente_id ?? null, nome_completo: j.nome,
    quarto_par_id: j.quarto_par_id ?? null, acompanhante_dividir_com: j.divide_nome ?? null,
  }));
  if (quartos.length) {
    const linhas = quartos;
    const porPax = new Map(vs.filter((v) => v.passageiro_id).map((v) => [v.passageiro_id!, v]));
    for (const l of linhas) {
      const v = porPax.get(l.id);
      if (!v || (v.divide && v.divide !== "t")) continue;
      const par = l.quarto_par_id ? linhas.find((o) => o.id !== l.id && o.quarto_par_id === l.quarto_par_id) : undefined;
      const outro = par ? porPax.get(par.id) : undefined;
      if (outro) { v.divide = `v:${outro.chave}`; v.divide_nome = ""; }
      else if (l.acompanhante_dividir_com?.trim()) {
        const mesmo = vs.find((o) => o !== v && normNome(o.comprador ? p.nomeComprador : o.nome) === normNome(l.acompanhante_dividir_com));
        if (mesmo) { v.divide = `v:${mesmo.chave}`; v.divide_nome = ""; }
        else { v.divide = "t"; v.divide_nome = l.acompanhante_dividir_com.trim(); }
      }
    }
  }
  // "v:<chave>" que aponta pra ninguém (chave perdida) vira "não divide".
  const chaves = new Set(vs.map((v) => v.chave));
  for (const v of vs) if (v.divide.startsWith("v:") && !chaves.has(v.divide.slice(2))) v.divide = "";
  for (const v of vs) if (v.responsavel && !chaves.has(v.responsavel)) v.responsavel = "";
  // 0445: "de quem" que aponta pra ninguém (ou pro comprador) volta pro titular.
  for (const v of vs) v.vinculo_de = vinculoDeValido(v, vs);

  // ── Valor por pessoa: só divide igual se NINGUÉM tem valor gravado ──
  let dividiuIgual = false;
  if (p.item.valor && vs.every((v) => !v.valor_contratado)) {
    const cada = Math.round((p.item.valor / vs.length) * 100) / 100;
    for (const v of vs) v.valor_contratado = mostrarValor(cada);
    dividiuIgual = vs.length > 1;
  }
  return { viajantes: vs, dividiuIgual };
}

/** Menor de idade na data de referência (embarque; sem data, hoje)? null = sem nascimento válido. */
export function menorDeIdade(nascimento: string, referencia?: string | null): boolean | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(nascimento ?? "");
  if (!m) return null;
  const ref = /^\d{4}-\d{2}-\d{2}/.test(referencia ?? "") ? referencia!.slice(0, 10) : new Date().toISOString().slice(0, 10);
  const [ra, rm, rd] = ref.split("-").map(Number);
  let idade = ra - Number(m[1]);
  if (rm < Number(m[2]) || (rm === Number(m[2]) && rd < Number(m[3]))) idade--;
  return idade < 18;
}

/**
 * 26/11: família que já está na ficha do comprador e ainda NÃO está em "Quem vai"
 * (por ficha ou por nome) — vira sugestão de um toque, sem redigitar nada.
 */
export function sugestoesDaFicha(acomps: readonly AcompFicha[], ja: readonly Viajante[]): AcompFicha[] {
  const ids = new Set(ja.map((v) => v.cliente_id).filter(Boolean));
  const nomes = new Set(ja.map((v) => normNome(v.nome)).filter(Boolean));
  return acomps.filter((a) => a.nome && !ids.has(a.id) && !nomes.has(normNome(a.nome)));
}

/**
 * 02/12: escolheu alguém na busca (QS/Bitrix) pro cartão `chave`. Cartão ainda sem ficha
 * (ou a mesma ficha): só preenche. Cartão que já era OUTRA pessoa (tinha ficha/passageiro):
 * vira pessoa nova com chave nova (o banco não confunde com a antiga, que sai da venda) e
 * quem apontava pra antiga (divide quarto, responsável, "de quem") passa a apontar pra nova.
 */
export function trocarPessoaNaLista(lista: Viajante[], chave: string, novo: Partial<Viajante>): Viajante[] {
  const v = lista.find((x) => x.chave === chave);
  if (!v) return lista;
  const eraAlguem = !!(v.cliente_id || v.passageiro_id || v.extras?.bitrix_contato_id);
  const mesma = !eraAlguem || (!!novo.cliente_id && novo.cliente_id === v.cliente_id);
  if (mesma) return lista.map((x) => (x.chave === chave ? { ...x, ...novo } : x));
  const nova = chaveViajante();
  // Os documentos da pessoa antiga não podem ficar na nova.
  const limpo = { nome: "", telefone: "", cpf: "", email: "", nascimento: "", passaporte: "", passaporte_validade: "", cliente_id: null, extras: undefined };
  return lista.map((x) => (x.chave === chave
    ? { ...x, ...limpo, ...novo, chave: nova, passageiro_id: null }
    : {
      ...x, divide: x.divide === `v:${chave}` ? `v:${nova}` : x.divide,
      responsavel: x.responsavel === chave ? nova : x.responsavel,
      vinculo_de: x.vinculo_de === chave ? nova : x.vinculo_de,
    }));
}

/** Acompanhante da ficha → viajante da venda (documentos já vêm junto). */
export function viajanteDaFicha(a: AcompFicha, base: Viajante): Viajante {
  const vin = String(a.vinculo ?? "").trim().toLowerCase();
  return {
    ...base, nome: a.nome, cliente_id: a.id, cpf: a.cpf ?? "", nascimento: (a.nascimento ?? "").slice(0, 10),
    email: a.email ?? "", telefone: a.telefone ?? "", vinculo: (VINCULOS_OK.has(vin) ? vin : "") as VinculoViajante,
    passaporte: a.passaporte ?? "", passaporte_validade: (a.passaporte_validade ?? "").slice(0, 10),
  };
}
