// src/expedicoes/lib/appViajante/previaAmigo.ts
// Regras PURAS da prévia interna do ExpedAmigo (07/12): o que a rota amigo-previa
// conta sobre o passageiro e os avisos que a tela mostra em cima da prévia
// (ele ainda não vê esta viagem? já criou senha?). Sem "@/" — roda no node:test.

export type SituacaoPrevia = {
  /** passageiros.liberado_expedamigo: sem isso a viagem não aparece pra ele no portal. */
  liberado: boolean;
  status_reserva: string | null;
  expedicao_cancelada: boolean;
  tem_cpf: boolean;
  /** Já criou a senha (acesso_senhas.senha_hash) — senão só entra pelo link de 1º acesso. */
  tem_senha: boolean;
};

export type AvisoPrevia = { tom: "erro" | "aviso" | "ok"; texto: string };

export function avisosDaPrevia(s: SituacaoPrevia): AvisoPrevia[] {
  const out: AvisoPrevia[] = [];
  if (s.expedicao_cancelada) out.push({ tom: "erro", texto: "Expedição cancelada: ela não aparece no portal." });
  if (s.status_reserva === "Cancelado") out.push({ tom: "erro", texto: "Reserva cancelada: esta viagem não aparece pra ele no portal." });
  else if (!s.liberado) out.push({ tom: "aviso", texto: "Portal ainda NÃO liberado pra esta pessoa: hoje ela não vê esta viagem. A prévia mostra como vai ficar depois de liberar." });
  if (!s.tem_cpf) out.push({ tom: "aviso", texto: "Sem CPF na ficha: o login do portal é pelo CPF." });
  else if (!s.tem_senha) out.push({ tom: "aviso", texto: "Ainda não criou a senha: só entra pelo link de 1º acesso." });
  if (!out.length) out.push({ tom: "ok", texto: "Liberado e com senha: é exatamente isto que aparece quando ele entra no portal." });
  return out;
}
