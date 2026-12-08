// src/expedicoes/rooming/divisao.ts
// Passo 1 do rooming guiado (04/12): "Quem fica com quem", calculado sozinho.
// Função pura (sem banco, sem tela) — testada em tests/expedicoes/roomingDivisao.test.ts.
//
// Regras (o que é CERTO junta sozinho; o que é PALPITE só vira sugestão):
//   • Mesmo quarto, obrigatório: mesma conexão de viagem (conexao_viagem_id) ou
//     mesmo par da venda (quarto_par_id). Esses viram um "quarto sugerido".
//   • Acompanhante da inscrição que divide quarto: o nome é texto livre, então
//     NUNCA junta sozinho — vira sugestão "confirmar" (1 clique).
//   • Tipo do quarto: quarto_desejado (Single/Duplo/Twin/Triplo, normalizado do
//     texto da venda/app) ou, se faltar, o "Dividir quarto e cama" (Duplo) /
//     "Dividir só o quarto" (Twin) da inscrição. 3 juntos = Triplo; 4 = Compartilhado.
//   • Quem quer dividir e não tem par fica "Esperando par". Desconhecidos NUNCA
//     são juntados: só sugerimos par entre 2 pessoas do MESMO sexo (informado),
//     que pediram Twin/compartilhar — e só o humano confirma.
import { CAPACIDADE_QUARTO } from "../lib/constants";
import { normalizarNome, nomesAcompanhante } from "../lib/rooming/acompanhante";

/** Tipos que o Operacional escolhe no passo a passo. */
export const TIPOS_ESCOLHA = ["Single", "Duplo", "Twin", "Triplo"] as const;
export type TipoEscolha = (typeof TIPOS_ESCOLHA)[number];
export type TipoQuartoGerado = TipoEscolha | "Compartilhado";

export const capacidadeTipo = (t: string) => CAPACIDADE_QUARTO[t] ?? 1;

/** Frase curta de cada tipo, pra quem não é do ramo. */
export const EXPLICA_TIPO: Record<TipoQuartoGerado, string> = {
  Single: "sozinho(a)",
  Duplo: "1 cama de casal",
  Twin: "2 camas separadas",
  Triplo: "3 pessoas",
  Compartilhado: "4 pessoas",
};

/** O mínimo de passageiro que o cálculo usa (PassageiroRow serve). */
export interface PaxDivisao {
  id: string;
  nome_completo: string;
  status_reserva: string;
  tipo?: string | null;
  quarto_desejado?: string | null;
  quarto_par_id?: string | null;
  conexao_viagem_id?: string | null;
  acompanhante_nome?: string | null;
  acompanhante_divide_quarto?: string | null;
  acompanhante_dividir_com?: string | null;
  sexo?: string | null;
}

const semAcento = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Texto do tipo de quarto (venda: "Duplo (casal)", "Twin (2 camas)", "Compartilhado
 * com outro viajante"; app do viajante: texto livre) → tipo do rooming.
 * "Compartilhado com outro viajante" = quer dividir com alguém → Twin.
 * Não reconhecido → null (aparece em "Falta saber o tipo de quarto").
 */
export function normalizarTipo(texto: string | null | undefined): TipoEscolha | null {
  const t = semAcento(texto);
  if (!t) return null;
  if (/\b(single|individual|sozinh[oa]|solo)\b/.test(t)) return "Single";
  if (/\btripl[oa]\b|\b3 camas\b|\btres camas\b/.test(t)) return "Triplo";
  if (/\btwin\b|\b2 camas\b|\bduas camas\b|\bsolteiro\b|so o quarto|compartilh|dividir com outr/.test(t)) return "Twin";
  if (/\bdupl[oa]\b|\bcasal\b|quarto e cama|\bdouble\b|\bqueen\b|\bking\b/.test(t)) return "Duplo";
  return null;
}

/** "Dividir quarto e cama" → Duplo · "Dividir só o quarto" → Twin · resto → null. */
export function tipoDoAcompanhante(divide: string | null | undefined): TipoEscolha | null {
  const t = semAcento(divide);
  if (!t) return null;
  if (t.includes("cama")) return "Duplo";
  if (t.includes("quarto")) return "Twin";
  return null;
}

/** O que a pessoa pediu: quarto_desejado manda; senão, o que disse na inscrição. */
export const tipoPedido = (p: PaxDivisao): TipoEscolha | null =>
  normalizarTipo(p.quarto_desejado) ?? tipoDoAcompanhante(p.acompanhante_divide_quarto);

/** F/M a partir do que estiver gravado ("F", "Feminino", "m"…). */
export function sexoDe(p: PaxDivisao): "F" | "M" | null {
  const s = semAcento(p.sexo);
  if (s === "f" || s.startsWith("fem") || s === "mulher") return "F";
  if (s === "m" || s.startsWith("masc") || s === "homem") return "M";
  return null;
}

export const ativo = (p: PaxDivisao) => p.status_reserva !== "Cancelado";

export type SituacaoGrupo =
  | "pronto"       // sabe com quem fica e o tipo do quarto
  | "falta_tipo"   // ninguém disse o tipo de quarto
  | "esperando"    // quer dividir e ainda falta gente
  | "conflito"     // pedidos que não batem (ex.: Duplo × Twin, Single junto de alguém)
  | "grande";      // mais de 4 pessoas ligadas — não existe quarto assim

export type OrigemLigacao = "conexao" | "venda";

export interface GrupoQuarto {
  /** Chave estável: ids dos membros em ordem. */
  chave: string;
  membros: PaxDivisao[];
  situacao: SituacaoGrupo;
  /** Tipo do quarto quando dá pra saber (pronto/esperando). */
  tipo: TipoQuartoGerado | null;
  /** Esperando: quantas pessoas ainda faltam pra encher o quarto. */
  faltam: number;
  /** Por que estão juntos (pra mostrar na tela). */
  origens: OrigemLigacao[];
  /** Frase simples do que falta resolver (vazio quando pronto). */
  explicacao: string;
}

export interface SugestaoAcompanhante {
  chave: string;
  /** Quem escreveu o nome na inscrição. */
  de: PaxDivisao;
  /** Quem achamos que é (1 candidato só). */
  para: PaxDivisao;
  nomeEscrito: string;
  tipo: TipoEscolha | null;
}

export interface SugestaoPar {
  chave: string;
  a: PaxDivisao;
  b: PaxDivisao;
  sexo: "F" | "M";
}

export interface Divisao {
  ativos: PaxDivisao[];
  grupos: GrupoQuarto[];
  /** Grupos por situação (atalhos pra tela). */
  prontos: GrupoQuarto[];
  faltaTipo: GrupoQuarto[];
  esperando: GrupoQuarto[];
  conflitos: GrupoQuarto[];
  grupoDoPax: Map<string, GrupoQuarto>;
  sugestoesAcompanhante: SugestaoAcompanhante[];
  sugestoesPar: SugestaoPar[];
  /** Pessoas (não grupos) já resolvidas no passo 1. */
  pessoasProntas: number;
}

const porNome = (a: PaxDivisao, b: PaxDivisao) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR") || a.id.localeCompare(b.id);

const STOP = new Set(["de", "da", "do", "das", "dos", "e", "di", "del", "la", "van", "von"]);
const tokens = (s: string) => normalizarNome(s).split(" ").filter((t) => t.length >= 2 && !STOP.has(t));

/** Candidatos (ativos, ≠ autor) cujo nome bate com o nome escrito. */
export function candidatosPorNome(nome: string, ativos: PaxDivisao[], autorId: string): PaxDivisao[] {
  const alvo = normalizarNome(nome);
  const tk = tokens(nome);
  if (!alvo || tk.length === 0) return [];
  return ativos.filter((o) => {
    if (o.id === autorId) return false;
    const n = normalizarNome(o.nome_completo);
    if (n === alvo) return true;
    const otk = new Set(tokens(o.nome_completo));
    const comuns = tk.filter((t) => otk.has(t)).length;
    // nome com 2+ palavras: precisa de 2 em comum; 1 palavra só (ex.: "Isabella"): essa palavra
    return comuns >= Math.min(2, tk.length) && (tk.length > 1 || otk.has(tk[0]));
  });
}

/** Tipo do quarto pra N pessoas que vão juntas (N ≥ 2). */
function tipoParaGrupo(n: number, pedidos: (TipoEscolha | null)[]): { tipo: TipoQuartoGerado | null; situacao: SituacaoGrupo; explicacao: string } {
  const pedidosSemNulo = [...new Set(pedidos.filter((t): t is TipoEscolha => !!t))];
  if (n > 4) return { tipo: null, situacao: "grande", explicacao: `São ${n} pessoas ligadas e nenhum quarto comporta mais de 4. Separe o grupo.` };
  if (pedidosSemNulo.includes("Single")) {
    return { tipo: null, situacao: "conflito", explicacao: "Alguém aqui pediu quarto Single, mas está ligado a outras pessoas. Escolha o tipo ou separe." };
  }
  if (n === 4) return { tipo: "Compartilhado", situacao: "pronto", explicacao: "" };
  if (n === 3) return { tipo: "Triplo", situacao: "pronto", explicacao: "" };
  // n === 2
  const semTriplo = pedidosSemNulo.filter((t) => t !== "Triplo");
  if (pedidosSemNulo.includes("Triplo") && semTriplo.length === 0) {
    return { tipo: "Triplo", situacao: "esperando", explicacao: "Pediram quarto Triplo e falta 1 pessoa." };
  }
  if (semTriplo.length === 0) return { tipo: null, situacao: "falta_tipo", explicacao: "Ninguém disse se é cama de casal (Duplo) ou 2 camas (Twin)." };
  if (semTriplo.length > 1) return { tipo: null, situacao: "conflito", explicacao: "Um pediu Duplo e o outro pediu Twin. Escolha um." };
  return { tipo: semTriplo[0], situacao: "pronto", explicacao: "" };
}

export function calcularDivisao(passageiros: PaxDivisao[], opcoes: { ignorarSugestoes?: Set<string> } = {}): Divisao {
  const ativos = passageiros.filter(ativo).sort(porNome);
  const ignorar = opcoes.ignorarSugestoes ?? new Set<string>();

  // --- união das ligações CERTAS (conexão + par da venda) ---
  const pai = new Map<string, string>(ativos.map((p) => [p.id, p.id]));
  const achar = (x: string): string => { let r = x; while (pai.get(r) !== r) r = pai.get(r)!; let y = x; while (pai.get(y) !== r) { const n = pai.get(y)!; pai.set(y, r); y = n; } return r; };
  const unir = (a: string, b: string) => { const ra = achar(a), rb = achar(b); if (ra !== rb) pai.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  const origemPorRaiz = new Map<string, Set<OrigemLigacao>>();
  const ligar = (campo: "conexao_viagem_id" | "quarto_par_id", origem: OrigemLigacao) => {
    const porToken = new Map<string, string[]>();
    for (const p of ativos) {
      const t = p[campo];
      if (!t) continue;
      const arr = porToken.get(t) ?? [];
      arr.push(p.id);
      porToken.set(t, arr);
    }
    for (const ids of porToken.values()) {
      if (ids.length < 2) continue;
      for (const id of ids.slice(1)) unir(ids[0], id);
      (origemPorRaiz.get(ids[0]) ?? origemPorRaiz.set(ids[0], new Set()).get(ids[0])!).add(origem);
    }
  };
  ligar("conexao_viagem_id", "conexao");
  ligar("quarto_par_id", "venda");

  const membrosPorRaiz = new Map<string, PaxDivisao[]>();
  for (const p of ativos) {
    const r = achar(p.id);
    const arr = membrosPorRaiz.get(r) ?? [];
    arr.push(p);
    membrosPorRaiz.set(r, arr);
  }
  const origensDe = (membros: PaxDivisao[]) => {
    const s = new Set<OrigemLigacao>();
    for (const m of membros) for (const o of origemPorRaiz.get(m.id) ?? []) s.add(o);
    return [...s].sort();
  };

  const grupos: GrupoQuarto[] = [];
  for (const membros of membrosPorRaiz.values()) {
    membros.sort(porNome);
    const chave = membros.map((m) => m.id).sort().join("+");
    const pedidos = membros.map(tipoPedido);
    let g: GrupoQuarto;
    if (membros.length === 1) {
      const t = pedidos[0];
      if (!t) g = { chave, membros, situacao: "falta_tipo", tipo: null, faltam: 0, origens: [], explicacao: "Ainda não sabemos o tipo de quarto." };
      else if (t === "Single") g = { chave, membros, situacao: "pronto", tipo: "Single", faltam: 0, origens: [], explicacao: "" };
      else {
        const faltam = capacidadeTipo(t) - 1;
        g = { chave, membros, situacao: "esperando", tipo: t, faltam, origens: [],
          explicacao: t === "Duplo" ? "Pediu cama de casal, mas ninguém da viagem está ligado a ele(a)." : `Quer dividir quarto ${t} e ainda não tem com quem.` };
      }
    } else {
      const r = tipoParaGrupo(membros.length, pedidos);
      g = { chave, membros, situacao: r.situacao, tipo: r.tipo, faltam: r.situacao === "esperando" && r.tipo ? capacidadeTipo(r.tipo) - membros.length : 0,
        origens: origensDe(membros), explicacao: r.explicacao };
    }
    grupos.push(g);
  }
  grupos.sort((a, b) => porNome(a.membros[0], b.membros[0]));
  const grupoDoPax = new Map<string, GrupoQuarto>();
  for (const g of grupos) for (const m of g.membros) grupoDoPax.set(m.id, g);

  // --- acompanhante da inscrição: só SUGESTÃO (nome é texto livre) ---
  const sugestoesAcompanhante: SugestaoAcompanhante[] = [];
  const vistas = new Set<string>();
  for (const p of ativos) {
    const tipoInsc = tipoDoAcompanhante(p.acompanhante_divide_quarto);
    if (!tipoInsc) continue; // não disse que divide o quarto
    const nomes = [...nomesAcompanhante(p.acompanhante_dividir_com), ...nomesAcompanhante(p.acompanhante_nome)];
    for (const nome of nomes) {
      const cands = candidatosPorNome(nome, ativos, p.id);
      if (cands.length !== 1) continue; // 0 ou vários: não arriscamos
      const o = cands[0];
      if (grupoDoPax.get(o.id) === grupoDoPax.get(p.id)) continue; // já estão juntos
      const chave = [p.id, o.id].sort().join("~");
      if (vistas.has(chave) || ignorar.has(chave)) continue;
      vistas.add(chave);
      sugestoesAcompanhante.push({ chave, de: p, para: o, nomeEscrito: nome, tipo: normalizarTipo(p.quarto_desejado) ?? tipoInsc });
    }
  }

  // --- par entre desconhecidos: só sugestão, só mesmo sexo informado, só Twin ---
  const sozinhosTwin = grupos
    .filter((g) => g.situacao === "esperando" && g.membros.length === 1 && g.tipo === "Twin")
    .map((g) => g.membros[0])
    .filter((p) => !sugestoesAcompanhante.some((s) => s.de.id === p.id || s.para.id === p.id));
  const sugestoesPar: SugestaoPar[] = [];
  for (const sexo of ["F", "M"] as const) {
    const fila = sozinhosTwin.filter((p) => sexoDe(p) === sexo);
    const usados = new Set<string>();
    for (let i = 0; i < fila.length; i++) {
      if (usados.has(fila[i].id)) continue;
      for (let j = i + 1; j < fila.length; j++) {
        if (usados.has(fila[j].id)) continue;
        const chave = [fila[i].id, fila[j].id].sort().join("~");
        if (ignorar.has(chave)) continue;
        sugestoesPar.push({ chave, a: fila[i], b: fila[j], sexo });
        usados.add(fila[i].id); usados.add(fila[j].id);
        break;
      }
    }
  }

  const prontos = grupos.filter((g) => g.situacao === "pronto");
  return {
    ativos, grupos, prontos,
    faltaTipo: grupos.filter((g) => g.situacao === "falta_tipo"),
    esperando: grupos.filter((g) => g.situacao === "esperando"),
    conflitos: grupos.filter((g) => g.situacao === "conflito" || g.situacao === "grande"),
    grupoDoPax, sugestoesAcompanhante, sugestoesPar,
    pessoasProntas: prontos.reduce((s, g) => s + g.membros.length, 0),
  };
}

/** Tipo do quarto quando só parte do grupo vai (hotel de extensão). */
export function tipoParaParte(tipo: TipoQuartoGerado, n: number): TipoQuartoGerado {
  if (n === capacidadeTipo(tipo)) return tipo;
  if (n <= 1) return "Single";
  if (n === 2) return tipo === "Duplo" ? "Duplo" : "Twin";
  if (n === 3) return "Triplo";
  return "Compartilhado";
}

/** "Ana", "Ana e João", "Ana, João e Pedro". */
export function juntarNomes(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}
