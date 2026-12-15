// src/closer/contratoFamiliaTela.ts
// -----------------------------------------------------------------------------
// 02/12 (Bruno): "hoje não dá pra mandar o contrato pra mais de uma pessoa de uma vez".
// Regras PURAS da tela "Contratos — um por pessoa" (ContratoBloco), testadas em
// tests/contrato/contratoFamiliaTela.test.ts:
//   • quemRecebeAgora   — quem vai no "Enviar contrato para todos (N)": marcado (o
//                         comprador sempre), sem dado faltando e sem contrato vivo;
//   • comFaltaDeDado    — quem ainda não pode receber (motivo à vista, corrige e reenvia);
//   • resumoDoEnvio     — o resultado por pessoa numa frase (enviado / falta dado / erro);
//   • rotuloEnviarTodos — o texto do botão.
//   • copiarDadosDaViagem — 15/12: "Copiar de…" (o contrato de uma pessoa → o de outra).
// Reenviar é seguro: o servidor pula quem já tem contrato vivo (decidirEnvio, 0352).
// -----------------------------------------------------------------------------

/**
 * 15/12: o que vale pra família toda. FICAM DE FORA, sempre: os dados de quem assina (nome, CPF,
 * RG, nascimento, endereço, e-mail, telefone), a linha do viajante menor e o VALOR — são de cada um.
 */
export const CAMPOS_DA_VIAGEM = ["tipo", "expedicao", "destino", "tipo_pacote", "inclusos", "nao_inclusos", "ida", "volta",
  "passagem", "seguro", "forma_pagamento", "vendedor", "data_venda", "roteiro"] as const;

/**
 * Copia os dados da viagem de `de` pra `para`. Campo vazio na origem não apaga o que já tem aqui.
 * `manter` = campos que não devem vir (ex.: aéreo que a venda define por pessoa).
 * → os campos novos e quais mudaram de verdade.
 */
export function copiarDadosDaViagem<C extends object>(de: Partial<C>, para: C, manter: readonly string[] = []): { campos: C; mudou: string[] } {
  const campos = { ...para } as Record<string, unknown>;
  const origem = de as Record<string, unknown>;
  const mudou: string[] = [];
  for (const k of CAMPOS_DA_VIAGEM) {
    const v = String(origem[k] ?? "");
    if (manter.includes(k) || !v.trim() || v === campos[k]) continue;
    campos[k] = v;
    mudou.push(k);
  }
  return { campos: campos as C, mudou };
}

export interface PessoaParaEnvio {
  venda_pessoa_id: string;
  nome: string | null;
  comprador: boolean;
  bloqueios: string[];
  ativo: unknown | null;
}
export type ResultadoDoEnvio = "enviado" | "pulado" | "bloqueado" | "erro" | "adiado";

/** Quem recebe no próximo clique: marcado (comprador sempre), sem bloqueio e sem contrato vivo. */
export function quemRecebeAgora<P extends PessoaParaEnvio>(pessoas: P[], desmarcados: ReadonlySet<string>): P[] {
  return pessoas.filter((p) => (p.comprador || !desmarcados.has(p.venda_pessoa_id)) && p.bloqueios.length === 0 && !p.ativo);
}

/** Quem ainda NÃO pode receber por falta de dado (e não tem contrato vivo). */
export function comFaltaDeDado<P extends PessoaParaEnvio>(pessoas: P[]): P[] {
  return pessoas.filter((p) => p.bloqueios.length > 0 && !p.ativo);
}

const primeiro = (n: string | null | undefined) => String(n || "").trim().split(/\s+/)[0] || "viajante";
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** O resultado do "Enviar para todos" numa frase + o tom do aviso. */
export function resumoDoEnvio(resultados: { nome: string | null; resultado: ResultadoDoEnvio }[]): { tom: "ok" | "aviso" | "erro"; texto: string } {
  const de = (r: ResultadoDoEnvio) => resultados.filter((x) => x.resultado === r);
  const env = de("enviado"), bloq = de("bloqueado"), erro = de("erro"), adiado = de("adiado"), pulado = de("pulado");
  const partes: string[] = [];
  if (env.length) partes.push(`${plural(env.length, "contrato enviado", "contratos enviados")} pelo ZapSign (${env.map((x) => primeiro(x.nome)).join(", ")}) — cada um recebe o seu por e-mail`);
  if (bloq.length) partes.push(`${plural(bloq.length, "pessoa ficou", "pessoas ficaram")} de fora por falta de dado (${bloq.map((x) => primeiro(x.nome)).join(", ")}): complete e clique de novo`);
  if (erro.length) partes.push(`${plural(erro.length, "falhou", "falharam")} (${erro.map((x) => primeiro(x.nome)).join(", ")})`);
  if (adiado.length) partes.push(`${plural(adiado.length, "ficou", "ficaram")} pra depois por tempo (${adiado.map((x) => primeiro(x.nome)).join(", ")}): clique de novo`);
  if (!partes.length && pulado.length) partes.push("Todos já tinham contrato — ninguém recebeu de novo");
  if (!partes.length) return { tom: "aviso", texto: "Ninguém foi enviado." };
  const texto = `${partes.join(". ")}.${(bloq.length || erro.length || adiado.length) && env.length ? " Quem já recebeu não recebe de novo." : ""}`;
  return { tom: erro.length ? "erro" : bloq.length || adiado.length || !env.length ? "aviso" : "ok", texto };
}

/** Texto do botão grande. */
export function rotuloEnviarTodos(n: number, ocupado: boolean): string {
  if (ocupado) return "Gerando e enviando… (pode levar 1 min)";
  return n ? `Enviar contrato para todos (${n})` : "Ninguém a enviar agora";
}
