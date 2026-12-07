// src/expedicoes/lib/documentos/controle.ts
// -----------------------------------------------------------------------------
// DOCUMENTOS DA EXPEDIÇÃO (07/12, pedido do Bruno: "um lugar fácil pra cadastrar
// as documentações e fazer o controle"). Regras PURAS (sem alias "@/", sem banco)
// pra rodar no node:test:
//   • o catálogo de "tipos de documento" que o time escolhe ao anexar (por
//     passageiro ou da expedição), com a pasta (categoria_arquivo) e o requisito
//     de prontidão que cada um alimenta;
//   • o palpite de tipo e de passageiro pelo NOME do arquivo (arrastar vários de uma vez);
//   • o plano do que gravar ao anexar — IGUAL ao que o sistema antigo fazia
//     (ProntidaoPaxDrawer): passaporte é 1 por PESSOA (passageiros.passaporte_arquivo_id),
//     a descrição "<tipo> — prontidão" é marcador funcional, aéreo/seguro/vacina com
//     anexo = Aprovado, vacina propaga por CPF (quem chama roda a RPC);
//   • a matriz de CONTROLE passageiros × documentos exigidos, a partir das checagens
//     da prontidão (lib/prontidao/regras.ts) — a mesma conta do semáforo.
// -----------------------------------------------------------------------------
import type { ArquivoRow, CategoriaArquivo, PassageiroRequisitoRow, StatusRequisito, TipoRequisito } from "../database";

/** Marcador do documento da Área do Líder (igual a constants.ts › MARCADOR_DOC_LIDER). */
export const MARCADOR_LIDER = "Documento do líder";

export type EscopoDoc = "pax" | "exp";

export interface TipoDoc {
  id: string;
  rotulo: string;
  escopo: EscopoDoc;
  categoria: CategoriaArquivo;
  /** Requisito de prontidão que o anexo resolve (passageiro_requisitos.tipo). */
  requisito?: TipoRequisito;
  /** Pede a validade junto (passaporte → validade_passaporte; o resto → requisito.validade). */
  validade?: boolean;
  /** O nome que o viajante vê no ExpedAmigo vem da descrição (Vouchers / Bilhetes do passageiro). */
  nomeNoPortal?: boolean;
  /** Teto de arquivos por pessoa (Ingresso Machu Picchu: 2). */
  max?: number;
  /** Frase curta embaixo do seletor. */
  dica?: string;
}

export const TIPOS_DOC: readonly TipoDoc[] = [
  // ── do passageiro ──
  { id: "passaporte", rotulo: "Passaporte", escopo: "pax", categoria: "Documentos pessoais", requisito: "Passaporte", validade: true, dica: "1 por pessoa: vale em todas as expedições dela." },
  { id: "rg", rotulo: "RG / identidade", escopo: "pax", categoria: "Documentos pessoais", requisito: "RG" },
  { id: "visto", rotulo: "Visto / ETIAS", escopo: "pax", categoria: "Vistos", requisito: "Visto", validade: true },
  { id: "vacina", rotulo: "Vacina (certificado)", escopo: "pax", categoria: "Documentos pessoais", requisito: "Vacina", validade: true, dica: "Vale pra todas as expedições da pessoa (menos onde está dispensada)." },
  { id: "seguro", rotulo: "Seguro viagem", escopo: "pax", categoria: "Seguros", requisito: "Seguro", validade: true, dica: "Aparece pro viajante no ExpedAmigo." },
  { id: "aereo-int", rotulo: "Aéreo internacional (bilhete)", escopo: "pax", categoria: "Aéreos", requisito: "Aéreo Internacional" },
  { id: "aereo-nac", rotulo: "Aéreo nacional (conexão no Brasil)", escopo: "pax", categoria: "Aéreos", requisito: "Aéreo Nacional" },
  { id: "aereo-dom", rotulo: "Aéreo doméstico (no destino)", escopo: "pax", categoria: "Aéreos", requisito: "Aéreo Doméstico" },
  { id: "voo-interno", rotulo: "Voo interno", escopo: "pax", categoria: "Aéreos", requisito: "Voo Interno" },
  { id: "cartao-embarque", rotulo: "Cartão de embarque", escopo: "pax", categoria: "Cartão de embarque", dica: "Aparece pro viajante no ExpedAmigo (bloco Voos)." },
  { id: "voucher-pax", rotulo: "Voucher do passageiro", escopo: "pax", categoria: "Vouchers", nomeNoPortal: true, dica: "Tudo da pasta Vouchers do passageiro aparece pra ele no ExpedAmigo." },
  { id: "ingresso-mp", rotulo: "Ingresso Machu Picchu", escopo: "pax", categoria: "Bilhetes", requisito: "Ingresso Machu Picchu", max: 2 },
  { id: "ingresso-trem", rotulo: "Ingresso do trem (Machu Picchu)", escopo: "pax", categoria: "Bilhetes", requisito: "Ingresso Trem Machu Picchu" },
  { id: "ingresso", rotulo: "Outro ingresso / bilhete", escopo: "pax", categoria: "Bilhetes", nomeNoPortal: true, dica: "Aparece pro viajante no ExpedAmigo com o nome que você der." },
  { id: "contrato", rotulo: "Contrato", escopo: "pax", categoria: "Contrato" },
  { id: "autorizacao", rotulo: "Autorização de menor", escopo: "pax", categoria: "Documentos pessoais", requisito: "Autorização de Menor" },
  { id: "outro-pax", rotulo: "Outro documento do passageiro", escopo: "pax", categoria: "Outros" },
  // ── da expedição (todo o grupo) ──
  { id: "exp-aereo", rotulo: "Aéreo do grupo", escopo: "exp", categoria: "Aéreos" },
  { id: "exp-hospedagem", rotulo: "Hospedagem / reserva de hotel", escopo: "exp", categoria: "Hospedagem" },
  { id: "exp-voucher", rotulo: "Voucher (uso interno)", escopo: "exp", categoria: "Vouchers" },
  { id: "exp-seguro", rotulo: "Seguro do grupo (apólice)", escopo: "exp", categoria: "Seguros" },
  { id: "exp-contrato", rotulo: "Contrato com fornecedor", escopo: "exp", categoria: "Contrato" },
  { id: "exp-lider", rotulo: "Documento do líder (Área do Líder)", escopo: "exp", categoria: "Outros", dica: "O líder vê na Área do Líder." },
  { id: "exp-outro", rotulo: "Outro documento da expedição", escopo: "exp", categoria: "Outros" },
];

const POR_ID = new Map(TIPOS_DOC.map((t) => [t.id, t]));
export const tipoDoc = (id: string | null | undefined): TipoDoc | null => (id ? POR_ID.get(id) ?? null : null);
export const tiposDoEscopo = (e: EscopoDoc) => TIPOS_DOC.filter((t) => t.escopo === e);

/** Tipo de documento que resolve um requisito da prontidão (pra clicar na célula da matriz). */
export function tipoDocDoRequisito(req: string): TipoDoc | null {
  if (req === "Contrato") return tipoDoc("contrato");
  return TIPOS_DOC.find((t) => t.escopo === "pax" && t.requisito === req) ?? null;
}

/** Tipo de documento de uma coluna da matriz (requisito ou coluna informativa). */
export function tipoDocDaColuna(coluna: string): TipoDoc | null {
  if (coluna === "Cartão de embarque") return tipoDoc("cartao-embarque");
  if (coluna === "Vouchers") return tipoDoc("voucher-pax");
  return tipoDocDoRequisito(coluna);
}

// ── Palpites pelo nome do arquivo ─────────────────────────────────────────────

export function normalizar(s: string | null | undefined): string {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Ordem importa: o mais específico primeiro (cartão de embarque antes de "aéreo", trem antes de Machu Picchu). */
const PALPITES: [RegExp, string][] = [
  [/cart(a|ao)o?[\s._-]*de[\s._-]*embarque|boarding|check[\s._-]?in/, "cartao-embarque"],
  [/passaport|passport/, "passaporte"],
  [/autoriza/, "autorizacao"],
  [/vacina|febre|yellow|civp/, "vacina"],
  [/\bvisto\b|\bvisa\b|e-?visa|etias/, "visto"],
  [/seguro|apolice|insurance|assist(ance|encia)?\b|assist[\s._-]?card/, "seguro"],
  [/\btrem\b|train|peru[\s._-]?rail|inca[\s._-]?rail/, "ingresso-trem"],
  [/machu/, "ingresso-mp"],
  [/(aereo|voo|bilhete|passagem)[\s._-]*(nacional|conexao)/, "aereo-nac"],
  [/(aereo|voo)[\s._-]*domestico/, "aereo-dom"],
  [/voo[\s._-]*interno/, "voo-interno"],
  [/e-?ticket|bilhete[\s._-]*aereo|aereo|passagem|itinerar|localizador|\bvoo\b|flight/, "aereo-int"],
  [/voucher/, "voucher-pax"],
  [/ingresso|ticket|entrada/, "ingresso"],
  [/contrato|contract/, "contrato"],
  [/\brg\b|identidade|\bcnh\b/, "rg"],
];
const PALPITES_EXP: [RegExp, string][] = [
  [/lider|manual/, "exp-lider"],
  [/hotel|hospedagem|rooming|reserva/, "exp-hospedagem"],
  [/seguro|apolice/, "exp-seguro"],
  [/contrato|contract/, "exp-contrato"],
  [/e-?ticket|bilhete|aereo|passagem|\bvoo\b|flight/, "exp-aereo"],
  [/voucher/, "exp-voucher"],
];

/** Palpite do tipo pelo nome do arquivo ("passaporte_maria.pdf" → passaporte). Null = sem palpite. */
export function adivinharTipo(nomeArquivo: string, escopo: EscopoDoc): string | null {
  const n = normalizar(nomeArquivo).replace(/\.[a-z0-9]{2,5}$/, "").replace(/_/g, " ");
  for (const [re, id] of escopo === "pax" ? PALPITES : PALPITES_EXP) if (re.test(n)) return id;
  return null;
}

const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "del"]);
const tokens = (s: string) => normalizar(s).split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !PARTICULAS.has(t));

export type PaxPalpite = { id: string; nome_completo: string; cpf?: string | null };

/**
 * Palpite do passageiro pelo nome do arquivo: CPF no nome (11 dígitos) ganha direto;
 * senão conta os pedaços do nome da pessoa que aparecem no arquivo. Só devolve quando
 * há UM melhor, com o 1º nome + mais um pedaço (ou o nome inteiro, se ele tem um só).
 */
export function adivinharPassageiro(nomeArquivo: string, pax: readonly PaxPalpite[]): string | null {
  const digitos = nomeArquivo.replace(/\D+/g, " ").split(" ").filter((d) => d.length === 11);
  if (digitos.length) {
    const porCpf = pax.filter((p) => digitos.includes(String(p.cpf ?? "").replace(/\D/g, "")));
    if (porCpf.length === 1) return porCpf[0].id;
  }
  const doArquivo = new Set(tokens(nomeArquivo));
  let melhor: { id: string; pontos: number } | null = null;
  let empate = false;
  for (const p of pax) {
    const t = tokens(p.nome_completo);
    if (!t.length || !doArquivo.has(t[0])) continue;
    const pontos = t.filter((x) => doArquivo.has(x)).length;
    if (pontos < Math.min(2, t.length)) continue;
    if (!melhor || pontos > melhor.pontos) { melhor = { id: p.id, pontos }; empate = false; }
    else if (pontos === melhor.pontos) empate = true;
  }
  return melhor && !empate ? melhor.id : null;
}

// ── O que gravar ao anexar ────────────────────────────────────────────────────

/** Aéreos, vacina e seguro: no drawer antigo, anexar + salvar = Aprovado. */
const APROVA_COM_ANEXO = new Set<string>(["Aéreo Internacional", "Aéreo Nacional", "Aéreo Doméstico", "Voo Interno", "Vacina", "Seguro"]);
/** Vários arquivos por pessoa: o 1º vira o comprovante (arquivo_id) e os outros ficam na pasta. */
const VARIOS_POR_PESSOA = new Set<string>(["Aéreo Internacional", "Aéreo Nacional", "Aéreo Doméstico", "Voo Interno", "Ingresso Machu Picchu", "Ingresso Trem Machu Picchu"]);

/** `arquivos.descricao` do anexo novo (marcadores funcionais — ver CLAUDE.md do antigo). */
export function descricaoDoAnexo(t: TipoDoc, rotuloLivre?: string | null): string | null {
  if (t.requisito) return `${t.requisito} — prontidão`;
  if (t.id === "exp-lider") return MARCADOR_LIDER;
  if (t.nomeNoPortal) {
    const r = String(rotuloLivre ?? "").trim();
    // "Ingresso Machu Picchu…" é marcador do requisito: um ingresso avulso não pode começar assim.
    if (t.id === "ingresso" && /^ingresso (trem )?machu picchu/i.test(r)) return `Bilhete: ${r}`;
    return r ? r.slice(0, 160) : null;
  }
  return null;
}

type ReqAtual = Pick<PassageiroRequisitoRow, "status" | "arquivo_id" | "validade"> | null | undefined;

export interface PlanoAnexo {
  /** Patch na linha do passageiro (exp_atualizar_passageiro: campos pessoais propagam entre as reservas). */
  passageiro: Record<string, unknown> | null;
  /** Patch no requisito (passageiro_requisitos) — null = não mexe. */
  requisito: Partial<Pick<PassageiroRequisitoRow, "arquivo_id" | "status" | "validade">> | null;
  /** Requisito ainda não existe pra este passageiro: criar a instância antes. */
  criarInstancia: boolean;
  /** Vacina: depois de gravar, espalhar/propagar pelas outras expedições da pessoa (RPCs 0456). */
  vacina: boolean;
}

/**
 * O que gravar depois que o arquivo subiu. Espelha o ProntidaoPaxDrawer:
 *  - Passaporte: anexo vai em passageiros.passaporte_arquivo_id (1 por pessoa) + validade, se veio;
 *  - Contrato: marca contrato_assinado se o time disse que é o assinado;
 *  - Aéreos/Seguro/Vacina: anexo = Aprovado (menos se estava Dispensado: aí só guarda o arquivo);
 *  - Visto/RG/Autorização: anexo = "Enviado" (alguém confere e aprova na prontidão);
 *  - vários por pessoa (aéreos, ingressos): o 1º arquivo vira o comprovante; os seguintes só entram na pasta.
 */
export function planoDoAnexo(o: { tipo: TipoDoc; inst: ReqAtual; arquivoId: string; validade?: string | null; contratoAssinado?: boolean }): PlanoAnexo {
  const { tipo, inst, arquivoId } = o;
  const validade = o.validade && /^\d{4}-\d{2}-\d{2}$/.test(o.validade) ? o.validade : null;
  if (tipo.requisito === "Passaporte") {
    return { passageiro: { passaporte_arquivo_id: arquivoId, ...(validade ? { validade_passaporte: validade } : {}) }, requisito: null, criarInstancia: false, vacina: false };
  }
  if (tipo.id === "contrato") {
    return { passageiro: o.contratoAssinado ? { contrato_assinado: true } : null, requisito: null, criarInstancia: false, vacina: false };
  }
  const req = tipo.requisito;
  if (!req) return { passageiro: null, requisito: null, criarInstancia: false, vacina: false };

  const atual: StatusRequisito = (inst?.status as StatusRequisito) ?? "Pendente";
  const patch: PlanoAnexo["requisito"] = {};
  if (!VARIOS_POR_PESSOA.has(req) || !inst?.arquivo_id) patch.arquivo_id = arquivoId;
  if (atual !== "Dispensado") {
    if (APROVA_COM_ANEXO.has(req)) { if (atual !== "Aprovado") patch.status = "Aprovado"; }
    else if (atual === "Pendente" || atual === "Reprovado" || atual === "Vencido") patch.status = "Enviado";
  }
  if (validade && tipo.validade) patch.validade = validade;
  return { passageiro: null, requisito: Object.keys(patch).length ? patch : null, criarInstancia: !inst, vacina: req === "Vacina" };
}

/** Teto de arquivos (Ingresso Machu Picchu: 2 por pessoa). Devolve a mensagem de bloqueio ou null. */
export function passouDoTeto(t: TipoDoc, jaTem: number, novos: number): string | null {
  if (t.max == null || jaTem + novos <= t.max) return null;
  return `${t.rotulo}: no máximo ${t.max} arquivo${t.max === 1 ? "" : "s"} por pessoa (já tem ${jaTem}).`;
}

// ── Matriz de controle ────────────────────────────────────────────────────────

/** O que a matriz lê de cada checagem da prontidão (ChecagemProntidao em regras.ts). */
export type ChecagemLite = { tipo: string; semaforo: "ok" | "atencao" | "bloqueio" | "na"; detalhe: string; bloqueia_embarque: boolean };

export type EstadoDoc = "ok" | "dispensado" | "falta" | "validade" | "na";

export interface CelulaDoc {
  coluna: string;
  estado: EstadoDoc;
  /** Bloqueia o embarque (semáforo vermelho)? */
  grave: boolean;
  texto: string;
  /** Arquivos desse documento já anexados pra pessoa. */
  arquivos: number;
}

export interface LinhaDoc {
  paxId: string;
  nome: string;
  celulas: Record<string, CelulaDoc>;
  faltas: number;
  validades: number;
}

/** Colunas que não são documento (Dados Pessoais = cadastro; Pagamento = financeiro). */
const FORA_DA_MATRIZ = new Set(["Dados Pessoais", "Pagamento"]);
/** Colunas informativas (o que o viajante recebe no app), sem semáforo. */
export const COLUNAS_INFO: readonly { coluna: string; categoria: CategoriaArquivo }[] = [
  { coluna: "Cartão de embarque", categoria: "Cartão de embarque" },
  { coluna: "Vouchers", categoria: "Vouchers" },
];

const ROTULO_COLUNA: Record<string, string> = {
  "Aéreo Internacional": "Aéreo int.", "Aéreo Nacional": "Aéreo nac.", "Aéreo Doméstico": "Aéreo dom.",
  "Ingresso Machu Picchu": "Ingresso MP", "Ingresso Trem Machu Picchu": "Trem MP", "Autorização de Menor": "Autoriz. menor",
  "Cartão de embarque": "Cartão emb.",
};
export const rotuloColuna = (c: string) => ROTULO_COLUNA[c] ?? c;

export function estadoDaChecagem(c: ChecagemLite): { estado: EstadoDoc; grave: boolean } {
  if (c.semaforo === "na") return { estado: "na", grave: false };
  if (c.semaforo === "ok") return { estado: /^dispensad/i.test(c.detalhe) ? "dispensado" : "ok", grave: false };
  const grave = c.semaforo === "bloqueio";
  if (/venc|reprovad/i.test(c.detalhe) && !/falta anexar/i.test(c.detalhe)) return { estado: "validade", grave };
  return { estado: "falta", grave };
}

type ArqLite = Pick<ArquivoRow, "id" | "passageiro_id" | "categoria" | "descricao">;
type PaxLite = { id: string; nome_completo: string; passaporte_arquivo_id?: string | null };

/**
 * Arquivos daquele documento da pessoa (pela pasta + marcador "<tipo> — prontidão").
 * Passaporte = o anexo único da pessoa (pode morar em outra expedição: vem em `arquivos` se foi lido).
 */
export function arquivosDaCelula<A extends ArqLite>(coluna: string, pax: PaxLite, arquivos: readonly A[]): A[] {
  if (coluna === "Passaporte") return arquivos.filter((a) => !!pax.passaporte_arquivo_id && a.id === pax.passaporte_arquivo_id);
  const info = COLUNAS_INFO.find((c) => c.coluna === coluna);
  const doPax = arquivos.filter((a) => a.passageiro_id === pax.id);
  if (info) return doPax.filter((a) => a.categoria === info.categoria);
  if (coluna === "Contrato") return doPax.filter((a) => a.categoria === "Contrato");
  const t = tipoDocDoRequisito(coluna);
  if (!t) return [];
  return doPax.filter((a) => a.categoria === t.categoria && (a.descricao ?? "").startsWith(coluna));
}

/** Quantos arquivos daquele documento a pessoa tem (passaporte conta pelo id na linha, mesmo sem a linha do arquivo). */
export function arquivosDoDocumento(coluna: string, pax: PaxLite, arquivos: readonly ArqLite[]): number {
  if (coluna === "Passaporte") return pax.passaporte_arquivo_id ? 1 : 0;
  return arquivosDaCelula(coluna, pax, arquivos).length;
}

/**
 * Matriz passageiros × documentos. As colunas seguem a ordem do catálogo do destino
 * (a das checagens), tirando o que não é documento, + Cartão de embarque e Vouchers.
 */
export function montarControleDocs(o: {
  pax: readonly PaxLite[];
  checagens: ReadonlyMap<string, readonly ChecagemLite[]>;
  arquivos: readonly ArqLite[];
}): { colunas: string[]; linhas: LinhaDoc[] } {
  const colunas: string[] = [];
  for (const p of o.pax) {
    for (const c of o.checagens.get(p.id) ?? []) if (!FORA_DA_MATRIZ.has(c.tipo) && !colunas.includes(c.tipo)) colunas.push(c.tipo);
  }
  for (const c of COLUNAS_INFO) colunas.push(c.coluna);
  const linhas: LinhaDoc[] = o.pax.map((p) => {
    const porTipo = new Map((o.checagens.get(p.id) ?? []).map((c) => [c.tipo, c]));
    const celulas: Record<string, CelulaDoc> = {};
    let faltas = 0; let validades = 0;
    for (const col of colunas) {
      const n = arquivosDoDocumento(col, p, o.arquivos);
      const ch = porTipo.get(col);
      if (COLUNAS_INFO.some((c) => c.coluna === col)) {
        celulas[col] = { coluna: col, estado: n ? "ok" : "na", grave: false, texto: n ? `${n} arquivo${n > 1 ? "s" : ""}` : "nenhum", arquivos: n };
        continue;
      }
      if (!ch) { celulas[col] = { coluna: col, estado: "na", grave: false, texto: "Não se aplica", arquivos: n }; continue; }
      const { estado, grave } = estadoDaChecagem(ch);
      if (estado === "falta") faltas++;
      if (estado === "validade") validades++;
      celulas[col] = { coluna: col, estado, grave, texto: ch.detalhe || estado, arquivos: n };
    }
    return { paxId: p.id, nome: p.nome_completo, celulas, faltas, validades };
  });
  return { colunas, linhas };
}

export interface ResumoDocs { pax: number; completos: number; faltas: number; validades: number; porColuna: Record<string, number> }

export function resumoControle(linhas: readonly LinhaDoc[]): ResumoDocs {
  const porColuna: Record<string, number> = {};
  let faltas = 0; let validades = 0; let completos = 0;
  for (const l of linhas) {
    faltas += l.faltas; validades += l.validades;
    if (!l.faltas && !l.validades) completos++;
    for (const c of Object.values(l.celulas)) if (c.estado === "falta" || c.estado === "validade") porColuna[c.coluna] = (porColuna[c.coluna] ?? 0) + 1;
  }
  return { pax: linhas.length, completos, faltas, validades, porColuna };
}

export type FiltroDocs = "todos" | "pendentes" | "completos";

export function filtrarControle(linhas: readonly LinhaDoc[], filtro: FiltroDocs, busca = "", coluna: string | null = null): LinhaDoc[] {
  const b = normalizar(busca).trim();
  return linhas.filter((l) => {
    if (b && !normalizar(l.nome).includes(b)) return false;
    const pend = l.faltas + l.validades > 0;
    if (filtro === "pendentes" && !pend) return false;
    if (filtro === "completos" && pend) return false;
    if (coluna) { const c = l.celulas[coluna]; if (!c || (c.estado !== "falta" && c.estado !== "validade")) return false; }
    return true;
  });
}
