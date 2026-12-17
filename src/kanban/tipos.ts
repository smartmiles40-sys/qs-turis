// src/kanban/tipos.ts
// -----------------------------------------------------------------------------
// Tipos do Kanban igual ao Bitrix (07/12/2026). Espelham as tabelas kb_* da
// migration 0498 (supabase/migrations/0498_kanban_bitrix.sql) — se uma coluna
// mudar lá, muda aqui também. Contrato completo em docs/KANBAN.md.
// -----------------------------------------------------------------------------

/** Os setores do QS (mesmos ids de components/sdr/types → Setor). Repetido aqui
 *  pra este arquivo não depender do alias "@/" (os testes rodam no Node puro). */
export type SetorKb = "comercial" | "relacionamento" | "financeiro" | "operacional" | "marketing";

/** Funil = categoria de negócio do Bitrix ("Pré-Vendas - Comercial" = 25). */
export interface KbFunil {
  id: string; // 'bx-25', 'bx-0'…
  bitrix_category_id: number | null;
  nome: string;
  /** Quem vê o funil (admin vê todos). */
  setores: string[];
  ordem: number;
  ativo: boolean;
  /** Some do QS pra todo mundo (o admin ainda vê no Configurar). No Bitrix nada muda. (0503) */
  descontinuado?: boolean;
  /** Família do funil (ex.: 'expedicoes'): funil novo do mesmo grupo herda setores. (0503) */
  grupo?: string | null;
  /** Setores que podem criar/renomear/mover/apagar colunas e criar funis do mesmo grupo. (0503) */
  estrutura_setores?: string[];
  sincronizado_em: string | null;
  criado_em: string;
}

/** Aberta = coluna normal; ganho/perdido = as "zonas" de baixo do Bitrix. */
export type SemanticaEtapa = "aberta" | "ganho" | "perdido";

/** Coluna do quadro (= etapa do Bitrix). O id é o STATUS_ID do Bitrix. */
export interface KbEtapa {
  id: string; // 'C25:NEW', 'C25:WON', 'NEW'…
  funil_id: string;
  nome: string;
  cor: string | null; // '#RRGGBB' do Bitrix
  ordem: number;
  semantica: SemanticaEtapa;
  ativo: boolean;
}

/** Cartão = negócio do Bitrix. Só o servidor grava; o front só lê. */
export interface KbCartao {
  id: string;
  bitrix_deal_id: number | null;
  funil_id: string;
  etapa_id: string;
  titulo: string;
  valor: number;
  moeda: string;
  responsavel_bitrix_id: number | null;
  responsavel_id: string | null;
  /** Nome do responsável como está no Bitrix (0500) — vale quando não há usuário no QS. */
  responsavel_nome: string | null;
  contato_bitrix_id: number | null;
  contato_nome: string | null;
  telefone: string | null;
  email: string | null;
  fonte: string | null;
  lead_id: string | null;
  fechado: boolean;
  criado_em_bitrix: string | null;
  etapa_desde: string | null;
  modificado_em_bitrix: string | null;
  /** UF_CRM_* crus do Bitrix. */
  campos_bitrix: Record<string, unknown>;
  /** Valores dos campos criados no QS (chave = kb_campos.chave). */
  campos_qs: Record<string, unknown>;
  /** Última falha ao escrever no Bitrix (aparece no cartão). */
  bitrix_erro: string | null;
  sincronizado_em: string;
  criado_em: string;
}

export type TipoCampo =
  | "texto" | "texto_longo" | "numero" | "dinheiro" | "data" | "data_hora"
  | "lista" | "multipla" | "sim_nao" | "usuario" | "telefone" | "email" | "link";

export const TIPOS_DE_CAMPO: { id: TipoCampo; rotulo: string }[] = [
  { id: "texto", rotulo: "Texto" },
  { id: "texto_longo", rotulo: "Texto longo" },
  { id: "numero", rotulo: "Número" },
  { id: "dinheiro", rotulo: "Dinheiro (R$)" },
  { id: "data", rotulo: "Data" },
  { id: "data_hora", rotulo: "Data e hora" },
  { id: "lista", rotulo: "Lista (escolhe 1)" },
  { id: "multipla", rotulo: "Lista (escolhe vários)" },
  { id: "sim_nao", rotulo: "Sim / Não" },
  { id: "usuario", rotulo: "Pessoa do QS" },
  { id: "telefone", rotulo: "Telefone" },
  { id: "email", rotulo: "E-mail" },
  { id: "link", rotulo: "Link" },
];

export interface OpcaoCampo { id: string; rotulo: string }

/** De onde o valor do campo vem: sistema (colunas do cartão), bitrix (UF_CRM_*) ou qs (só no QS). */
export type OrigemCampo = "qs" | "bitrix" | "sistema";

export interface KbCampo {
  id: string;
  /** null = vale pra todos os funis. */
  funil_id: string | null;
  chave: string;
  rotulo: string;
  tipo: TipoCampo;
  opcoes: OpcaoCampo[];
  grupo: string;
  ordem: number;
  no_cartao: boolean;
  na_ficha: boolean;
  obrigatorio: boolean;
  editavel: boolean;
  origem: OrigemCampo;
  ativo: boolean;
  criado_em: string;
}

/** Tipos que a linha do tempo devolve (kb_eventos + o que o QS grava do lead). */
export type TipoItemLinha =
  | "entrada" | "whatsapp" | "ligacao" | "tarefa" | "nota" | "reuniao" | "etapa"
  | "comentario" | "campo" | "responsavel" | "closer" | "criado" | "atividade" | "sistema";

/** Uma linha de rpc('kb_linha_do_tempo'). */
export interface ItemLinhaDoTempo {
  quando: string;
  tipo: TipoItemLinha | string;
  titulo: string | null;
  texto: string | null;
  quem: string | null;
  origem: "qs" | "bitrix" | string | null;
  dados: Record<string, unknown> | null;
}

/** Pessoa do QS (pra responsável e avatar). */
export interface UsuarioQs { id: string; name: string; role: string; setores: string[] | null }

/** O que vem do lead ligado ao cartão (lead_id): próxima tarefa e temperatura. */
export interface ExtrasDoLead {
  proxima_tarefa: { quando: string; texto: string } | null;
  temperatura: string | null;
}

/** UF do Bitrix que dá pra trazer pra ficha (POST campos-bitrix). */
export interface CampoBitrixDisponivel { chave: string; rotulo: string; tipo: TipoCampo; opcoes: OpcaoCampo[] }

/** Filtros do topo do quadro. */
export interface FiltrosQuadro {
  busca: string;
  responsavelId: string | null; // null = todos
  /** "abertos" esconde as colunas de ganho/perdido (como o "Em andamento" do Bitrix). */
  situacao: "abertos" | "todos";
  /** Criado nos últimos N dias (null = qualquer data). */
  criadoDias: number | null;
  /** Mês da "Data da venda realizada": "AAAA-MM", "sem" (sem a data) ou null (todos). Só nos funis de venda. */
  mesVenda: string | null;
}

/** Página de uma coluna. */
export interface PaginaColuna { cartoes: KbCartao[]; total: number | null }
