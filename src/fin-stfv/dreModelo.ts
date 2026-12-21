// src/fin-stfv/dreModelo.ts
// -----------------------------------------------------------------------------
// DRE em dois modelos (21/12/2026, pedido do Everton):
//
//  • COMPETÊNCIA — receita pelo MÊS DA VENDA (venda do QS), custo do serviço e
//    imposto ESTIMADOS pela margem média e pelo imposto médio de cada produto
//    (premissas), e despesas pelo mês de competência do lançamento. Os custos e
//    impostos lançados no Financeiro (linhas 02 e 03) NÃO entram aqui: quem faz o
//    papel deles é a premissa (senão contaria duas vezes). Ficam só como conferência.
//  • CAIXA — tudo pela data em que o dinheiro entrou ou saiu (baixas).
//
// Funções puras: a tela busca os dados e chama estas contas. Sem números de
// negócio aqui (o repositório é público): margens e impostos vêm do banco.
// -----------------------------------------------------------------------------

/** Produto da venda = tipo do item do QS (qs_venda_itens.tipo). */
export const PRODUTOS: Record<string, string> = {
  expedicao: "Expedição",
  pacote: "Pacote",
  aereo: "Aéreo",
  hospedagem: "Hospedagem",
  seguro: "Seguro",
  cruzeiro: "Cruzeiro",
  concierge: "Concierge",
  transfer: "Transfer",
  trem: "Trem",
  passeio: "Passeio",
  carro: "Carro",
  visto: "Visto",
  outro: "Outros",
  sem_produto: "Venda sem item",
};
export const rotuloProduto = (p: string) => PRODUTOS[p] ?? p;

export interface ItemVenda { tipo: string; valor: number | null }
export interface VendaDre { id: string; data: string; valor_total: number | null; itens: ItemVenda[] }
/** margem e imposto em fração (0,25 = 25%). null = ainda não definido. */
export interface Premissa { produto: string; margem: number | null; imposto: number | null }

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Reparte o valor da venda entre os produtos, na proporção do valor de cada item. */
export function repartirVenda(v: VendaDre): { produto: string; valor: number }[] {
  const itens = v.itens.filter((i) => (i.valor ?? 0) > 0);
  const somaItens = itens.reduce((s, i) => s + Number(i.valor), 0);
  const total = v.valor_total != null && v.valor_total > 0 ? Number(v.valor_total) : somaItens;
  if (!(total > 0)) return [];
  if (!(somaItens > 0)) {
    // Sem valor nos itens: tudo no primeiro produto que existir, senão "sem item".
    return [{ produto: v.itens[0]?.tipo ?? "sem_produto", valor: r2(total) }];
  }
  const porProduto: Record<string, number> = {};
  for (const i of itens) porProduto[i.tipo] = (porProduto[i.tipo] ?? 0) + (total * Number(i.valor)) / somaItens;
  return Object.entries(porProduto).map(([produto, valor]) => ({ produto, valor: r2(valor) }));
}

/** Receita por produto e por mês ("AAAA-MM"), pela data da venda. */
export function receitaPorProduto(vendas: VendaDre[], meses: string[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const v of vendas) {
    const i = meses.indexOf(v.data.slice(0, 7));
    if (i < 0) continue;
    for (const p of repartirVenda(v)) (out[p.produto] ??= meses.map(() => 0))[i] += p.valor;
  }
  return out;
}

export interface LinhaDre {
  id: string;
  nome: string;
  /** "grupo" = linha com valor; "total" = subtotal em negrito; "pct" = indicador em %. */
  tipo: "grupo" | "total" | "pct";
  valores: number[];
  /** Abre por produto/categoria. */
  detalhe?: { nome: string; valores: number[] }[];
  ajuda?: string;
  /** Linha "pct": ids do numerador e do denominador (pro total do período). */
  razao?: [string, string];
}

export interface Despesas {
  /** linha do DRE (04, 05, 06, 07) → categoria → valores por mês (receita +, despesa −). */
  linhas: Record<string, Record<string, number[]>>;
}

const soma = (xs: number[][], n: number) => Array.from({ length: n }, (_, i) => xs.reduce((s, x) => s + (x[i] ?? 0), 0));
const somaCats = (cats: Record<string, number[]> | undefined, n: number) => soma(Object.values(cats ?? {}), n);
const pctDe = (a: number[], b: number[]) => a.map((v, i) => (b[i] ? v / b[i] : 0));

/**
 * DRE por competência. Receita da venda do mês; imposto e custo pela premissa
 * do produto; despesas pelo mês de competência (linhas 04 a 07 do plano de contas).
 */
export function dreCompetencia(args: {
  meses: string[];
  receita: Record<string, number[]>;
  premissas: Premissa[];
  despesas: Despesas;
  nomeCategoria: (id: string) => string;
}): { linhas: LinhaDre[]; semPremissa: string[]; receitaSemPremissa: number[] } {
  const n = args.meses.length;
  const prem = Object.fromEntries(args.premissas.map((p) => [p.produto, p]));
  const produtos = Object.keys(args.receita).sort((a, b) => sum(args.receita[b]) - sum(args.receita[a]));
  const semPremissa = produtos.filter((p) => prem[p]?.margem == null || prem[p]?.imposto == null);
  const receitaSemPremissa = soma(semPremissa.map((p) => args.receita[p]), n);

  const rb = soma(produtos.map((p) => args.receita[p]), n);
  const impPorProd = produtos.map((p) => ({ nome: rotuloProduto(p), valores: args.receita[p].map((v) => -r2(v * (prem[p]?.imposto ?? 0))) }));
  const imp = soma(impPorProd.map((x) => x.valores), n);
  const rl = rb.map((v, i) => v + imp[i]);
  const csvPorProd = produtos.map((p) => ({
    nome: rotuloProduto(p),
    valores: args.receita[p].map((v) => (prem[p]?.margem == null ? 0 : -r2(v * (1 - Number(prem[p].margem))))),
  }));
  const csv = soma(csvPorProd.map((x) => x.valores), n);
  const lb = rl.map((v, i) => v + csv[i]);

  const det = (linha: string) => Object.entries(args.despesas.linhas[linha] ?? {})
    .map(([k, valores]) => ({ nome: k === "_sem" ? "Sem categoria" : args.nomeCategoria(k), valores }))
    .sort((a, b) => Math.abs(sum(b.valores)) - Math.abs(sum(a.valores)));
  const op = somaCats(args.despesas.linhas["04"], n);
  const ro = lb.map((v, i) => v + op[i]);
  const fin = somaCats(args.despesas.linhas["05"], n);
  const nop = somaCats(args.despesas.linhas["06"], n);
  const ll = ro.map((v, i) => v + fin[i] + nop[i]);
  const inv = somaCats(args.despesas.linhas["07"], n);
  const fim = ll.map((v, i) => v + inv[i]);

  const linhas: LinhaDre[] = [
    { id: "rb", nome: "Receita bruta de vendas", tipo: "grupo", valores: rb, ajuda: "Vendas do QS pelo mês da venda.",
      detalhe: produtos.map((p) => ({ nome: rotuloProduto(p), valores: args.receita[p] })) },
    { id: "imp", nome: "(−) Impostos sobre vendas (imposto médio)", tipo: "grupo", valores: imp, detalhe: impPorProd },
    { id: "rl", nome: "Receita líquida", tipo: "total", valores: rl },
    { id: "csv", nome: "(−) Custo dos serviços vendidos (pela margem média)", tipo: "grupo", valores: csv, detalhe: csvPorProd },
    { id: "lb", nome: "Lucro bruto", tipo: "total", valores: lb },
    { id: "mb", nome: "Margem bruta", tipo: "pct", valores: pctDe(lb, rb), razao: ["lb", "rb"] },
    { id: "op", nome: "(−) Despesas operacionais", tipo: "grupo", valores: op, detalhe: det("04") },
    { id: "ro", nome: "Resultado operacional", tipo: "total", valores: ro },
    { id: "fin", nome: "(±) Resultado financeiro", tipo: "grupo", valores: fin, detalhe: det("05") },
    { id: "nop", nome: "(±) Outras receitas e despesas", tipo: "grupo", valores: nop, detalhe: det("06") },
    { id: "ll", nome: "Lucro líquido", tipo: "total", valores: ll },
    { id: "ml", nome: "Margem líquida", tipo: "pct", valores: pctDe(ll, rb), razao: ["ll", "rb"] },
    { id: "inv", nome: "(−) Investimentos e empréstimos", tipo: "grupo", valores: inv, detalhe: det("07") },
    { id: "fim", nome: "Resultado final", tipo: "total", valores: fim },
  ];
  return { linhas, semPremissa, receitaSemPremissa };
}

/**
 * DRE na visão caixa: o que entrou e saiu pela data do pagamento, nas mesmas
 * linhas do plano de contas (01 a 07). Recebe os totais por linha → categoria.
 */
export function dreCaixa(args: {
  meses: string[];
  linhas: Record<string, Record<string, number[]>>;
  nomeCategoria: (id: string) => string;
}): LinhaDre[] {
  const n = args.meses.length;
  const det = (linha: string) => Object.entries(args.linhas[linha] ?? {})
    .map(([k, valores]) => ({ nome: k === "_sem" ? "Sem categoria" : args.nomeCategoria(k), valores }))
    .sort((a, b) => Math.abs(sum(b.valores)) - Math.abs(sum(a.valores)));
  const t = (l: string) => somaCats(args.linhas[l], n);
  const rec = t("01"), ded = t("02"), cus = t("03"), op = t("04"), fin = t("05"), nop = t("06"), inv = t("07");
  const rl = rec.map((v, i) => v + ded[i]);
  const lb = rl.map((v, i) => v + cus[i]);
  const ro = lb.map((v, i) => v + op[i]);
  const ll = ro.map((v, i) => v + fin[i] + nop[i]);
  const fim = ll.map((v, i) => v + inv[i]);
  return [
    { id: "rec", nome: "Recebimentos de vendas", tipo: "grupo", valores: rec, detalhe: det("01"), ajuda: "O que entrou na conta no mês." },
    { id: "ded", nome: "(−) Impostos e deduções pagos", tipo: "grupo", valores: ded, detalhe: det("02") },
    { id: "rl", nome: "Recebimento líquido", tipo: "total", valores: rl },
    { id: "cus", nome: "(−) Pagamentos a fornecedores (custo dos serviços)", tipo: "grupo", valores: cus, detalhe: det("03") },
    { id: "lb", nome: "Sobra bruta de caixa", tipo: "total", valores: lb },
    { id: "mb", nome: "Margem bruta (caixa)", tipo: "pct", valores: pctDe(lb, rec), razao: ["lb", "rec"] },
    { id: "op", nome: "(−) Despesas operacionais pagas", tipo: "grupo", valores: op, detalhe: det("04") },
    { id: "ro", nome: "Resultado operacional de caixa", tipo: "total", valores: ro },
    { id: "fin", nome: "(±) Resultado financeiro", tipo: "grupo", valores: fin, detalhe: det("05") },
    { id: "nop", nome: "(±) Outras entradas e saídas", tipo: "grupo", valores: nop, detalhe: det("06") },
    { id: "ll", nome: "Resultado líquido de caixa", tipo: "total", valores: ll },
    { id: "ml", nome: "Margem líquida (caixa)", tipo: "pct", valores: pctDe(ll, rec), razao: ["ll", "rec"] },
    { id: "inv", nome: "(−) Investimentos e empréstimos", tipo: "grupo", valores: inv, detalhe: det("07") },
    { id: "fim", nome: "Geração de caixa do mês", tipo: "total", valores: fim },
  ];
}

function sum(a: number[]): number { return a.reduce((s, v) => s + v, 0); }
