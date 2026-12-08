// src/expedicoes/rooming/origem.ts
// "QUEM DIVIDE COM QUEM — E DE ONDE VEM ISSO" (Bruno, 08/12/2026).
// O Ops via "Fulana divide com Beltrana" sem saber quem disse. A informação sai
// de 4 lugares, e cada pedido aqui guarda TODAS as fontes que apontam pro mesmo
// par/grupo:
//   • ops ......... conexão "viajam juntos" marcada no rooming (conexao_viagem_id);
//   • venda ....... par de quarto da venda (quarto_par_id);
//   • inscricao ... acompanhante que o viajante escreveu na inscrição
//                   (acompanhante_nome, + "Dividir só o quarto"/"quarto e cama");
//   • dividir_com . "Dividir quarto com" (inscrição, app do viajante ou venda —
//                   os três gravam no mesmo campo acompanhante_dividir_com).
// Quem mudou e quando vem de passageiros.rooming_origem (0511): por = usuário do
// QS; por nulo = sistema (o próprio viajante no formulário/app, ou importação).
// Função pura — testada em tests/expedicoes/roomingOrigem.test.ts.
import { nomesAcompanhante, normalizarNome } from "../lib/rooming/acompanhante";
import { candidatosPorNome, type PaxDivisao } from "./divisao";

export type TipoFonte = "ops" | "venda" | "inscricao" | "dividir_com";

export interface PaxOrigem extends PaxDivisao {
  rooming_origem?: Record<string, { por: string | null; em: string }> | null;
}

export interface Fonte<P extends PaxOrigem = PaxOrigem> {
  tipo: TipoFonte;
  /** Quem escreveu (inscrição/dividir com). Nulo em ops/venda (vale pro grupo). */
  autor: P | null;
  /** O texto exato que a pessoa escreveu. */
  texto: string | null;
  /** "Dividir só o quarto" / "Dividir quarto e cama" (inscrição). */
  detalhe: string | null;
  /** Usuário do QS que gravou; nulo = sistema/viajante. */
  por: string | null;
  /** Quando foi gravado; nulo = antes do registro (0511). */
  em: string | null;
}

export interface PedidoDivisao<P extends PaxOrigem = PaxOrigem> {
  chave: string;
  membros: P[];
  fontes: Fonte<P>[];
}

export interface PedidoSemPar<P extends PaxOrigem = PaxOrigem> {
  autor: P;
  nome: string;
  campo: "acompanhante_nome" | "acompanhante_dividir_com";
  motivo: "nao_achado" | "varios";
}

export const ROTULO_FONTE: Record<TipoFonte, string> = {
  ops: "Ops",
  venda: "Venda",
  inscricao: "Inscrição",
  dividir_com: "Inscrição/App",
};

/** Resposta que não é nome ("Não", "ninguém", "-"). */
const NAO_E_NOME = /^(n[aã]o|nao sei|ningu[eé]m|nenhum[a]?|sozinh[oa]|-+|\.+|x)$/i;

const ativo = (p: PaxDivisao) => p.status_reserva !== "Cancelado";
const porNome = (a: PaxDivisao, b: PaxDivisao) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR");

/** O registro (quem/quando) de um campo do passageiro, ou nulo. */
export function registroDe(p: PaxOrigem, campo: string): { por: string | null; em: string } | null {
  const r = p.rooming_origem?.[campo];
  return r && r.em ? { por: r.por ?? null, em: r.em } : null;
}

/** O registro mais recente do campo entre os membros (conexão/venda valem pro grupo). */
function registroDoGrupo(membros: PaxOrigem[], campo: string): { por: string | null; em: string | null } {
  let melhor: { por: string | null; em: string } | null = null;
  for (const m of membros) {
    const r = registroDe(m, campo);
    if (r && (!melhor || r.em > melhor.em)) melhor = r;
  }
  return { por: melhor?.por ?? null, em: melhor?.em ?? null };
}

export function calcularPedidos<P extends PaxOrigem>(passageiros: P[]): { pedidos: PedidoDivisao<P>[]; semPar: PedidoSemPar<P>[] } {
  const ativos = passageiros.filter(ativo).sort(porNome);
  const pedidos: PedidoDivisao<P>[] = [];
  const chaveDe = (ids: string[]) => [...ids].sort().join("+");

  // 1) Ligações certas: conexão (Ops) e par da venda — um pedido por grupo.
  const porCampo = (campo: "conexao_viagem_id" | "quarto_par_id", tipo: TipoFonte) => {
    const porToken = new Map<string, P[]>();
    for (const p of ativos) {
      const t = p[campo];
      if (!t) continue;
      const arr = porToken.get(t) ?? [];
      arr.push(p);
      porToken.set(t, arr);
    }
    for (const membros of porToken.values()) {
      if (membros.length < 2) continue;
      const chave = chaveDe(membros.map((m) => m.id));
      const fonte: Fonte<P> = { tipo, autor: null, texto: null, detalhe: null, ...registroDoGrupo(membros, campo) };
      const igual = pedidos.find((x) => x.chave === chave);
      if (igual) igual.fontes.push(fonte);
      else pedidos.push({ chave, membros: [...membros].sort(porNome), fontes: [fonte] });
    }
  };
  porCampo("conexao_viagem_id", "ops");
  porCampo("quarto_par_id", "venda");

  // 2) O que o viajante escreveu: liga o autor a quem o nome aponta (só 1 candidato).
  const semPar: PedidoSemPar<P>[] = [];
  const campos = [
    ["acompanhante_dividir_com", "dividir_com"],
    ["acompanhante_nome", "inscricao"],
  ] as const;
  for (const p of ativos) {
    for (const [campo, tipo] of campos) {
      const texto = (p[campo] ?? "").trim();
      if (!texto || NAO_E_NOME.test(normalizarNome(texto))) continue;
      const reg = registroDe(p, campo);
      for (const nome of nomesAcompanhante(texto)) {
        if (NAO_E_NOME.test(normalizarNome(nome))) continue;
        const cands = candidatosPorNome(nome, ativos, p.id) as P[];
        if (cands.length !== 1) {
          semPar.push({ autor: p, nome, campo, motivo: cands.length ? "varios" : "nao_achado" });
          continue;
        }
        const o = cands[0];
        const fonte: Fonte<P> = {
          tipo, autor: p, texto,
          detalhe: campo === "acompanhante_nome" ? (p.acompanhante_divide_quarto ?? "").trim() || null : null,
          por: reg?.por ?? null, em: reg?.em ?? null,
        };
        // Já existe um pedido com os dois (conexão de 3, o par ao contrário…)? Soma a fonte.
        const junto = pedidos.find((x) => x.membros.some((m) => m.id === p.id) && x.membros.some((m) => m.id === o.id));
        if (junto) {
          if (!junto.fontes.some((f) => f.tipo === tipo && f.autor?.id === p.id)) junto.fontes.push(fonte);
          continue;
        }
        pedidos.push({ chave: chaveDe([p.id, o.id]), membros: [p, o].sort(porNome), fontes: [fonte] });
      }
    }
  }

  pedidos.sort((a, b) => porNome(a.membros[0], b.membros[0]));
  return { pedidos, semPar };
}

/** "08/12/2026" (data local), ou nulo. */
export function dataCurta(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("pt-BR");
}

const primeiro = (n: string) => n.trim().split(/\s+/)[0] ?? n;

/**
 * A frase da fonte, pra tela. `nomeDe` traduz o id do usuário do QS em nome.
 *   ops        → "Marcado no rooming por Antônio em 08/12/2026"
 *   inscricao  → "Lucy escreveu na inscrição: “Silvana Sales” · Dividir só o quarto"
 *   dividir_com→ "Lucy pediu pra dividir com: “Silvana” (pelo próprio viajante, 07/12/2026)"
 */
export function fraseDaFonte(f: Fonte, nomeDe: (id: string) => string | null): string {
  const data = dataCurta(f.em);
  const quem = f.por ? nomeDe(f.por) ?? "alguém do QS" : null;
  const quando = (rotulo: string) => {
    if (!data) return " (antes do registro de quem/quando)";
    return quem ? ` — ${rotulo} ${quem} em ${data}` : ` — pelo sistema/viajante em ${data}`;
  };
  switch (f.tipo) {
    case "ops":
      return `Marcado como "viajam juntos" no rooming${quando("por")}`;
    case "venda":
      return `Par de quarto informado na venda${quando("por")}`;
    case "inscricao":
      return `${primeiro(f.autor?.nome_completo ?? "?")} escreveu como acompanhante: “${f.texto ?? ""}”${f.detalhe ? ` · ${f.detalhe}` : " · não disse se divide o quarto"}${quando("editado por")}`;
    case "dividir_com":
      return `${primeiro(f.autor?.nome_completo ?? "?")} pediu pra dividir o quarto com: “${f.texto ?? ""}”${quando("lançado por")}`;
  }
}
