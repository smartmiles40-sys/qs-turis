// src/venda/buscaPessoaRegras.ts
// -----------------------------------------------------------------------------
// 02/12 (Bruno): BUSCA NA HORA no QS e no Bitrix. O vendedor digita nome, CPF ou
// telefone e escolhe a pessoa: os campos vêm preenchidos. O servidor procura
// (POST /api/closer {acao:'buscar-pessoa'} → api/_buscaPessoa.js); aqui mora o
// tipo da sugestão e as regras PURAS de como ela vira dados da tela
// (testadas em tests/venda/vinculoDe.test.ts). Componente: ./BuscaPessoa.tsx.
// -----------------------------------------------------------------------------
import type { ExtrasPessoa } from "./vendaRegras.ts";

export interface SugestaoPessoa {
  origem: "qs" | "bitrix";
  /** Ficha do QS (rel_clientes) — só quando veio do QS. */
  cliente_id: string | null;
  bitrix_contato_id: string | null;
  nome: string;
  telefone: string;
  email: string;
  cpf: string;
  nascimento: string;
  rg: string;
  passaporte: string;
  passaporte_validade: string;
  endereco: { cep: string; rua: string; numero: string; complemento: string; bairro: string; cidade: string; estado: string };
}
export interface ResultadoBusca { qs: SugestaoPessoa[]; bitrix: SugestaoPessoa[]; bitrixErro?: string }

/** Mínimo pra buscar: 3 letras de nome ou 8 dígitos (telefone/CPF). */
export function termoBuscavel(t: string): boolean {
  const s = t.trim();
  if (/^[\d\s().+-]+$/.test(s)) return s.replace(/\D/g, "").length >= 8;
  return s.replace(/[^\p{L}]/gu, "").length >= 3;
}

/** "***.456.789-**" — o CPF na lista de sugestões não aparece inteiro. */
export const cpfMascarado = (c: string) => (c.replace(/\D/g, "").length === 11 ? `***.${c.replace(/\D/g, "").slice(3, 6)}.${c.replace(/\D/g, "").slice(6, 9)}-**` : "");
/** "final 4321". */
export const foneFinal = (t: string) => (t.replace(/\D/g, "").length >= 8 ? `final ${t.replace(/\D/g, "").slice(-4)}` : "");

/** Linha curta da sugestão: "nasc. 12/03/1985 · CPF ***.456.789-** · final 4321". */
export function detalheDaSugestao(s: SugestaoPessoa): string {
  const nasc = /^\d{4}-\d{2}-\d{2}$/.test(s.nascimento) ? `nasc. ${s.nascimento.split("-").reverse().join("/")}` : "";
  return [nasc, s.cpf ? `CPF ${cpfMascarado(s.cpf)}` : "", foneFinal(s.telefone), s.email ? s.email.replace(/^(.).*(@.*)$/, "$1…$2") : ""].filter(Boolean).join(" · ");
}

/** O que vai pra ficha além dos campos da tela (contato do Bitrix, RG, endereço). */
export function extrasDaSugestao(s: SugestaoPessoa): ExtrasPessoa {
  const e = s.endereco;
  return {
    // Do QS a ficha já existe (cliente_id manda); o contato só importa pra quem ainda não tem ficha.
    bitrix_contato_id: s.origem === "bitrix" ? s.bitrix_contato_id : null,
    rg: s.rg || null,
    ...(e.rua || e.cidade || e.cep ? {
      endereco_cep: e.cep || null, endereco_rua: e.rua || null, endereco_numero: e.numero || null, endereco_complemento: e.complemento || null,
      endereco_bairro: e.bairro || null, endereco_cidade: e.cidade || null, endereco_estado: e.estado || null,
    } : {}),
  };
}

/** Sugestão → o que muda no acompanhante (Viajante / PessoaQuemVai): campos + ficha + extras. */
export function acompanhanteDaSugestao(s: SugestaoPessoa): Partial<CamposDaPessoa> & { cliente_id: string | null; extras: ExtrasPessoa } {
  return { ...camposDaSugestao(s), cliente_id: s.origem === "qs" ? s.cliente_id : null, extras: extrasDaSugestao(s) };
}

export type CamposDaPessoa ={ nome: string; telefone: string; email: string; cpf: string; nascimento: string; passaporte: string; passaporte_validade: string };

/**
 * Os campos da tela que a sugestão preenche — SÓ os que vieram com valor (o que veio
 * vazio não apaga o que já estava digitado). Quem chama junta com o que tem
 * ({ ...atual, ...camposDaSugestao(s) }) e cuida da ficha: do QS, a ficha é a dela
 * (cliente_id); do Bitrix, ficha nova (ou a que o banco achar pelo CPF/telefone/contato).
 */
export function camposDaSugestao(s: SugestaoPessoa): Partial<CamposDaPessoa> {
  const out: Partial<CamposDaPessoa> = {};
  for (const k of ["nome", "telefone", "email", "cpf", "nascimento", "passaporte", "passaporte_validade"] as const) {
    const v = String(s[k] ?? "").trim();
    if (v) out[k] = k === "nascimento" || k === "passaporte_validade" ? v.slice(0, 10) : v;
  }
  return out;
}
