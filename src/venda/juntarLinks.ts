// src/venda/juntarLinks.ts — regra pura (sem navegador), testada em tests/venda/juntarLinks.test.ts.
// 15/12 (Everton): "se já criei o link no passo 1, o Lançar venda já puxa; se não, crio ali mesmo".
import { linhaVazia, type LinhaPagamento } from "./vendaFinal";
import { lerValor } from "./vendaRegras";

/** O que a regra precisa de um link de cartão do QS (src/venda/GerarLinkVenda.tsx). */
export interface LinkGerado {
  id: string; gateway: "pagarme" | "asaas"; modo: "parcelado" | "recorrente";
  valor: number; parcelas: number; status: string; pago_em: string | null; criado_em: string;
  /** 16/12: até quando o cliente paga (vira a data da linha). */
  vencimento?: string | null;
}
export const marcaDoLink = (id: string) => `Link QS ${id}`;
const diaBr = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
const br = (v: number) => String(Math.round(v * 100) / 100).replace(".", ",");

/** A linha que um link vira: Pagar.me → Crédito (valor total, até N parcelas); Asaas → Crédito recorrente (mês × meses). */
export function linhaDoLink(k: LinkGerado): Pick<LinhaPagamento, "forma" | "valor" | "data" | "parcelas"> {
  const total = k.modo === "recorrente" ? Number(k.valor) * Number(k.parcelas) : Number(k.valor);
  return {
    forma: k.modo === "recorrente" ? "credito_recorrente" : "credito",
    valor: br(total),
    data: k.vencimento ? k.vencimento.slice(0, 10) : diaBr(k.pago_em ?? k.criado_em),
    parcelas: String(k.parcelas),
  };
}

/**
 * Põe os links gerados (abertos ou pagos; excluídos não) nas linhas de pagamento, sem repetir:
 * • linha que já tem a marca "Link QS <id>" → nada;
 * • linha digitada à mão com a mesma forma e o mesmo valor, sem marca → recebe a marca;
 * • senão entra linha nova, e a linha "do resto" (sem forma, sem data) desconta o valor.
 */
export function juntarLinksNasLinhas(atual: LinhaPagamento[], links: LinkGerado[]): LinhaPagamento[] {
  let l = atual.filter((x) => x.forma || x.valor.trim() || x.data);
  let somaNova = 0;
  for (const k of links) {
    if (k.status === "cancelado" || k.status === "expirado") continue;
    const marca = marcaDoLink(k.id);
    if (l.some((x) => x.obs.includes(marca))) continue;
    const dados = linhaDoLink(k);
    const v = lerValor(dados.valor) ?? 0;
    const aMao = l.findIndex((x) => x.forma === dados.forma && Math.abs((lerValor(x.valor) ?? -1) - v) < 0.005 && !x.obs.includes("Link QS"));
    if (aMao >= 0) {
      l = l.map((x, i) => (i === aMao ? { ...x, parcelas: x.parcelas || dados.parcelas, data: x.data || dados.data, obs: x.obs.trim() ? `${x.obs.trim()} · ${marca}` : marca } : x));
      continue;
    }
    somaNova += v;
    l = [...l, { ...linhaVazia(), ...dados, obs: marca }];
  }
  const resto = l.findIndex((x) => !x.forma && !x.data && (lerValor(x.valor) ?? 0) > 0);
  if (somaNova > 0 && resto >= 0) {
    const v = Math.round(((lerValor(l[resto].valor) ?? 0) - somaNova) * 100) / 100;
    l = v > 0 ? l.map((x, i) => (i === resto ? { ...x, valor: br(v) } : x)) : l.filter((_, i) => i !== resto);
  }
  return l.length ? l : [linhaVazia()];
}
