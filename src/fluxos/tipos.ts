// src/fluxos/tipos.ts
// -----------------------------------------------------------------------------
// FLUXOS DO QS (09/12/2026) — o mapa de tudo que existe no QS, do 1º contato do
// lead até a última conversa depois da viagem. Os dados moram em ./dados/*.ts,
// um arquivo por setor. REGRA: mudou o QS → muda o fluxo no MESMO commit e
// escreve uma linha em ./dados/mudancas.ts.
// -----------------------------------------------------------------------------

/** Quem faz a etapa. Cada um tem uma cor no desenho. */
export type Quem =
  | "Cliente" | "Sistema" | "IA" | "Bitrix"
  | "SDR" | "Closer" | "Gestor"
  | "Financeiro" | "Operações" | "Líder"
  | "Relacionamento" | "Marketing" | "Todos";

/** Situação de cada etapa no QS de hoje. */
export type Status = "no-ar" | "parcial" | "nao-testado" | "desligado";

export interface Proximo {
  /** id da etapa seguinte. Pode ser de outro setor (o desenho vira um "vai para"). */
  id: string;
  /** Quando vai pra ela (curto: "respondeu", "sem resposta 3 dias"). */
  quando?: string;
}

export interface Etapa {
  /** Único no QS inteiro (vale entre setores). */
  id: string;
  titulo: string;
  quem: Quem;
  /** Onde a pessoa vê isso no QS ("automático" quando ninguém vê). */
  tela: string;
  /** O que acontece, em 1–2 frases. */
  oque: string;
  /** As regras que importam (prazos, condições, travas). */
  regras?: string[];
  proximos?: Proximo[];
  status: Status;
  /** Por que não está 100% (quando o status não é "no-ar"). */
  obs?: string;
  /** Pra quem mexe no código: onde está. */
  arquivos?: string[];
}

export interface Bloco {
  /** Subtítulo dentro do setor (ex.: "Entrada", "Venda"). */
  nome: string;
  etapas: Etapa[];
}

export interface SetorFluxo {
  id: string;
  nome: string;
  cor: string;
  /** Uma frase: do que esse setor cuida. */
  resumo: string;
  blocos: Bloco[];
}

export interface Mudanca {
  /** dd/mm/aaaa */
  data: string;
  setor: string;
  texto: string;
  commit?: string;
}
