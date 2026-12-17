// src/rel/clientes/quadroCadastros.ts
// Regras puras do Quadro de cadastros (0536). Quem decide o que falta é o banco
// (rel_quadro_cadastros); aqui ficam só os rótulos e o texto do cartão.

export type Quando = "frente" | "sem_data" | "todos";
export interface CartaoCadastro {
  id: string; nome: string; comprou: boolean; intl: boolean | null;
  viagem_id: string; viagem: string; embarque: string | null;
  /** nome de quem comprou, quando a pessoa é acompanhante nesta viagem */
  comprador: string | null;
  quando: "frente" | "sem_data" | "passada"; faltando: string[];
}
export interface Quadro {
  quando: Record<Quando, number>; faltas: Record<string, number>;
  incompletos_total: number; completos_total: number;
  incompletos: CartaoCadastro[]; completos: CartaoCadastro[];
}

export const FALTA: Record<string, string> = {
  nome: "Nome completo", cpf: "CPF", nascimento: "Nascimento", telefone: "Telefone", email: "E-mail", endereco: "Endereço",
  passaporte: "Passaporte", passaporte_validade: "Validade do passaporte", passaporte_vencido: "Passaporte vence antes da volta",
};
export const ORDEM_FALTAS = Object.keys(FALTA);
export const rotuloFalta = (k: string) => FALTA[k] ?? k;

export const QUANDO: { value: Quando; label: string }[] = [
  { value: "frente", label: "Viagem pela frente" }, { value: "sem_data", label: "Sem data" }, { value: "todos", label: "Todos que compraram" },
];
export const lerQuando = (v: string | null): Quando => (v === "sem_data" || v === "todos" ? v : "frente");

const dia = (d: string) => Math.round(Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / 86_400_000);

/** "embarca em 12 dias", "embarca hoje", "em viagem", "viajou em 03/2025", "sem data de embarque". */
export function textoEmbarque(c: Pick<CartaoCadastro, "embarque" | "quando">, hoje: string): string {
  if (!c.embarque) return "sem data de embarque";
  const n = dia(c.embarque) - dia(hoje);
  if (n === 0) return "embarca hoje";
  if (n === 1) return "embarca amanhã";
  if (n > 1) return `embarca em ${n} dias`;
  if (c.quando === "frente") return "em viagem";
  return `viajou em ${c.embarque.slice(5, 7)}/${c.embarque.slice(0, 4)}`;
}
/** Embarque em até 30 dias com dado faltando pede atenção. */
export const urgente = (c: Pick<CartaoCadastro, "embarque" | "quando" | "faltando">, hoje: string) =>
  c.quando === "frente" && c.faltando.length > 0 && !!c.embarque && dia(c.embarque) - dia(hoje) <= 30;
