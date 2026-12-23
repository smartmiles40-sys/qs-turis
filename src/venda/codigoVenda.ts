// src/venda/codigoVenda.ts — 16/12/2026 (Everton): "o mais importante é o Card da venda".
// O CÓDIGO DA VENDA = os 8 primeiros caracteres do id do Card (closer) ou da venda (Rel/Ops),
// em maiúsculas. É o mesmo que vai no link da Pagar.me/Asaas, aparece no Card e na venda,
// e acha a venda nas compras no cartão.
/** 23/12 (Everton): Pix e link só com NOME E SOBRENOME (2+ palavras de 2+ letras) — identifica o pagamento no banco/gateway. */
export const temNomeESobrenome = (n: string) => n.trim().split(/\s+/).filter((w) => w.replace(/[^A-Za-zÀ-ÿ]/g, "").length >= 2).length >= 2;
export const MSG_SOBRENOME = "Coloque o nome E o sobrenome do cliente (em Quem comprou) antes de gerar: é o que identifica o pagamento.";
export const codigoDaVenda = (id: string) => id.replace(/[^0-9a-z]/gi, "").slice(0, 8).toUpperCase();
/** É um código de venda digitado (8 letras/números de 0-9 e A-F)? */
export const pareceCodigo = (t: string) => /^[0-9a-f]{8}$/i.test(t.trim().replace(/^#/, ""));
/** Faixa de ids (uuid) que começam com esse código — para buscar no banco sem função nova. */
export function faixaDoCodigo(t: string): [string, string] {
  const c = t.trim().replace(/^#/, "").toLowerCase();
  return [`${c}-0000-0000-0000-000000000000`, `${c}-ffff-ffff-ffff-ffffffffffff`];
}
