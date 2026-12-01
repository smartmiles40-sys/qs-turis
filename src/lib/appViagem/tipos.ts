// src/lib/appViagem/tipos.ts
// -----------------------------------------------------------------------------
// APP DO VIAJANTE · Fase 1 — o CONTRATO que o banco devolve (migration 0440).
//   app_viagens_da_pessoa(p_cliente_id)  → ViagemNaLista[]
//   app_viagem(p_ref)                    → ViagemApp | null
//   app_ficha_salvar(p_ref, p_dados)     → RespostaFichaSalvar
// Doc com exemplos reais e o mapa campo → tabela: docs/app-viagem-contrato.md.
//
// Aqui também mora a regra PURA de "o que falta na ficha" (faltaNaFicha), espelho
// de _app_ficha() no banco — que por sua vez segue calcularCompletude()
// (src/rel/clientes/ficha/regras.ts). Se mudar um, mude os três.
// Só imports de tipo / nada de "@/" (o carregador dos testes não resolve alias).
// -----------------------------------------------------------------------------

/** Ref estável e OPACA pro app: 'exp:<passageiro_id>' | 'rel:<rel_viagem_id>:<cliente_id>' ('rel:<id>' = titular). */
export type RefViagem = string;
export type ModeloViagem = "exp" | "rel";
export type FaseViagem = "proxima" | "em_andamento" | "passada";
/** expedicao | pacote (de grupo/família, modelo exp) | personalizado (Rel). */
export type TipoViagem = "expedicao" | "pacote" | "personalizado" | (string & {});

/** Data pura "AAAA-MM-DD". */
export type DataISO = string;
/** Instante ISO com fuso (timestamptz). */
export type InstanteISO = string;

// ── app_viagens_da_pessoa ───────────────────────────────────────────────────

export interface ViagemNaLista {
  ref: RefViagem;
  modelo: ModeloViagem;
  titulo: string;
  destino: string | null;
  tipo: TipoViagem;
  codigo: string | null;
  data_embarque: DataISO | null;
  data_retorno: DataISO | null;
  turma: string | null;
  /** só exp: Confirmado | Pré-reserva */
  status_reserva: string | null;
  fase: FaseViagem;
}

// ── app_viagem ──────────────────────────────────────────────────────────────

export interface Cabecalho {
  titulo: string;
  destino: string | null;
  codigo: string | null;
  tipo: TipoViagem;
  /** só rel: tipo original da rel_viagens (pacote, aereo, hospedagem, outro…) */
  tipo_origem?: string | null;
  data_embarque: DataISO | null;
  /** já considera a extensão da pessoa (exp) */
  data_retorno: DataISO | null;
  fase: FaseViagem;
  dias_para_embarque: number | null;
  turma: { id: string | null; nome: string } | null;
  extensoes: { id: string; nome: string; descricao: string | null }[];
  status_reserva: string | null;
  aereo_incluso: boolean | null;
  total_viajantes: number;
  quarto_desejado: string | null;
}

export interface DiaRoteiro {
  dia: number;
  data: DataISO | null;
  titulo: string | null;
  descricao: string | null;
  cidade: string | null;
  refeicoes: string | null;
  hospedagem: string | null;
  extensao: { id: string; nome: string } | null;
}

export interface Voo {
  fonte: "expedicao" | "rel";
  /** grupo = voo da turma; meu = só da pessoa; extensao = da extensão contratada */
  escopo: "grupo" | "meu" | "extensao";
  tipo: string;
  trecho: string | null;
  companhia: string | null;
  numero: string | null;
  origem: string | null;
  destino: string | null;
  origem_codigo: string | null;
  destino_codigo: string | null;
  /** expedição guarda horário como texto livre ("26/03 23:55") */
  partida_texto: string | null;
  chegada_texto: string | null;
  /** Rel guarda instante com fuso */
  partida_em: InstanteISO | null;
  chegada_em: InstanteISO | null;
  localizador: string | null;
  assento: string | null;
  classe: string | null;
  bagagem: string | null;
  terminal_partida: string | null;
  terminal_chegada: string | null;
  checkin_abre_em: InstanteISO | null;
  observacoes: string | null;
  arquivo_id: string | null;
}

export interface Transfer {
  tipo: "transfer" | "trem" | (string & {});
  descricao: string | null;
  origem: string | null;
  destino: string | null;
  partida_em: InstanteISO | null;
  chegada_em: InstanteISO | null;
  companhia: string | null;
  numero: string | null;
  localizador: string | null;
  ponto_encontro: string | null;
  contato: string | null;
  endereco: string | null;
  observacoes: string | null;
}

export interface Passeio {
  nome: string | null;
  data: DataISO | null;
  horario: string | null;
  local: string | null;
  incluso: boolean | null;
  observacoes: string | null;
  arquivo_id: string | null;
}

export interface Hospedagem {
  fonte: "expedicao" | "rel";
  hotel: string | null;
  cidade: string | null;
  /** exp: data pura; rel: instante */
  check_in: string | null;
  check_out: string | null;
  endereco: string | null;
  localizador: string | null;
  quarto: { numero: string | null; tipo: string | null } | null;
  extensao: { id: string; nome: string } | null;
  divide_com: string[];
}

export interface Informacao { titulo: string | null; conteudo: string | null; arquivos: { id: string; label: string | null }[] }
export interface Aviso { tipo: string | null; titulo: string | null; conteudo: string | null }
export interface LinkUtil { label: string | null; url: string | null }

export type SituacaoPendencia = "ok" | "em_analise" | "refazer" | "pendente";
export interface Pendencia {
  id: string;
  tipo: string;
  descricao: string | null;
  status: string;
  situacao: SituacaoPendencia;
  obrigatoriedade: string | null;
  bloqueia_embarque: boolean;
  validade: DataISO | null;
  observacoes: string | null;
  arquivo_id: string | null;
}
export interface PendenciasResumo { total: number; ok: number; abertas: number; bloqueiam_embarque: number }

export interface Documento {
  id: string;
  fonte: "expedicao" | "rel";
  tipo: string | null;
  nome: string | null;
  descricao: string | null;
  mime: string | null;
  validade: DataISO | null;
  meu: boolean;
}

export interface Contato { nome: string | null; email: string | null; whatsapp: string | null }

export interface EventoViagem {
  id: string;
  tipo: string;
  titulo: string | null;
  detalhe: string | null;
  dados: Record<string, unknown>;
  criado_em: InstanteISO;
}

// ── ficha ───────────────────────────────────────────────────────────────────

export type SecaoFicha = "pessoais" | "documentos" | "endereco" | "viagem" | "saude";
export type ChaveFicha =
  | "nome" | "cpf" | "nascimento" | "telefone" | "email"
  | "passaporte" | "passaporte_validade" | "doc_passaporte"
  | "endereco" | "emergencia" | "camiseta" | "saude";

export interface ItemFicha { chave: ChaveFicha; rotulo: string; secao: SecaoFicha; ok: boolean; motivo?: string }

export type Saude = Partial<Record<CampoSaude, string>>;

export interface FichaPessoa {
  nome: string | null;
  cpf: string | null;
  rg: string | null;
  nascimento: DataISO | null;
  telefone: string | null;
  email: string | null;
  passaporte: string | null;
  passaporte_validade: DataISO | null;
  foto_passaporte_enviada: boolean;
  endereco: {
    cep: string | null; rua: string | null; numero: string | null; complemento: string | null;
    bairro: string | null; cidade: string | null; estado: string | null;
  };
}

export interface FichaPerfil {
  nome_passaporte: string | null;
  sexo: string | null;
  nacionalidade: string | null;
  contato_emergencia_nome: string | null;
  contato_emergencia_fone: string | null;
  contato_emergencia_vinculo: string | null;
  restricoes_alimentares: string | null;
  camiseta: string | null;
  profissao: string | null;
  instagram: string | null;
  pref_marcar_assento: boolean | null;
  pref_upgrade_classe: string | null;
  ja_viajou_internacional: boolean | null;
  paises_visitados: string | null;
  milhas: { programa: string; numero: string }[];
  saude: Saude;
}

export interface FichaViagem { quarto_desejado: string | null; dividir_quarto_com: string | null; condicoes_medicas: string | null }

export interface Ficha {
  cliente_id: string;
  pessoa: FichaPessoa;
  perfil: FichaPerfil;
  viagem: FichaViagem;
  exige_camiseta: boolean;
  itens: ItemFicha[];
  falta: ChaveFicha[];
  pct: number;
}

export interface ViagemApp {
  versao_contrato: 1;
  ref: RefViagem;
  modelo: ModeloViagem;
  viajante: { cliente_id: string; passageiro_id: string | null; nome: string | null };
  cabecalho: Cabecalho;
  roteiro: DiaRoteiro[];
  voos: Voo[];
  transfers: Transfer[];
  passeios: Passeio[];
  hospedagem: Hospedagem[];
  informacoes: Informacao[];
  avisos: Aviso[];
  links: LinkUtil[];
  pendencias: Pendencia[];
  pendencias_resumo: PendenciasResumo;
  documentos: Documento[];
  ficha: Ficha;
  viajam_junto: { nome: string; divide_quarto: boolean | null }[];
  contatos: { operacional: Contato | null; relacionamento: Contato | null };
  eventos: EventoViagem[];
}

// ── app_ficha_salvar ────────────────────────────────────────────────────────

/** Vão pra ficha ÚNICA da pessoa (rel_clientes) e valem pra todas as viagens. Vazio não apaga. */
export const CAMPOS_PESSOA = [
  "cpf", "rg", "nascimento", "telefone", "email", "passaporte", "passaporte_validade",
  "endereco_cep", "endereco_rua", "endereco_numero", "endereco_complemento", "endereco_bairro", "endereco_cidade", "endereco_estado",
] as const;
/** Perfil de viagem da pessoa (rel_clientes.perfil) + cópia na linha desta viagem. null/"" apaga. */
export const CAMPOS_PERFIL = [
  "nome_passaporte", "sexo", "nacionalidade", "contato_emergencia_nome", "contato_emergencia_fone", "contato_emergencia_vinculo",
  "restricoes_alimentares", "camiseta", "profissao", "instagram", "pref_marcar_assento", "pref_upgrade_classe",
  "ja_viajou_internacional", "paises_visitados", "milhas", "saude",
] as const;
/** Só desta viagem (passageiros / rel_viagem_passageiros). */
export const CAMPOS_VIAGEM = ["quarto_desejado", "dividir_quarto_com", "condicoes_medicas"] as const;
/** Chaves aceitas dentro de "saude" (= cad_campos_saude() no banco). */
export const CAMPOS_SAUDE = [
  "problema_saude", "problema_saude_qual", "medicamento_diario", "medicamento_diario_qual", "medicamento_refrigeracao",
  "alergia_medicamento", "alergia_medicamento_qual", "anafilaxia_emergencia", "alergia_alimentar", "alergia_alimentar_qual",
  "restricao_alimentar", "restricao_alimentar_qual", "limitacao_fisica", "limitacao_fisica_qual", "cirurgia_importante",
  "cirurgia_qual", "gravidez", "gravidez_semanas", "enjoo_transporte", "medo_altura", "ronca_cpap", "ronca_cpap_qual",
  "vacina_febre_amarela", "vacina_febre_amarela_arquivo_id",
] as const;
/** As perguntas de saúde que precisam de resposta (todas as Sim/Não menos gravidez) — = PERGUNTAS_OBRIGATORIAS. */
export const SAUDE_OBRIGATORIAS = [
  "problema_saude", "medicamento_diario", "alergia_medicamento", "anafilaxia_emergencia", "alergia_alimentar",
  "restricao_alimentar", "limitacao_fisica", "cirurgia_importante", "enjoo_transporte", "medo_altura", "ronca_cpap",
  "vacina_febre_amarela",
] as const;

export type CampoPessoa = (typeof CAMPOS_PESSOA)[number];
export type CampoPerfil = (typeof CAMPOS_PERFIL)[number];
export type CampoViagem = (typeof CAMPOS_VIAGEM)[number];
export type CampoSaude = (typeof CAMPOS_SAUDE)[number];

export type DadosFicha = Partial<
  Record<Exclude<CampoPessoa | CampoPerfil | CampoViagem, "saude" | "milhas" | "pref_marcar_assento" | "ja_viajou_internacional">, string | null>
> & {
  saude?: Partial<Record<CampoSaude, string | null>>;
  milhas?: { programa: string; numero: string }[] | null;
  pref_marcar_assento?: boolean | null;
  ja_viajou_internacional?: boolean | null;
};

export type MotivoRejeicao = "vazio_nao_apaga" | "valor_invalido" | "campo_nao_permitido";
export type RespostaFichaSalvar =
  | { ok: true; salvos: string[]; rejeitados: { campo: string; motivo: MotivoRejeicao }[]; ficha: Ficha }
  | { ok: false; erro: "viagem_nao_encontrada" | "dados_invalidos" };

// ── Regra pura: o que falta na ficha (espelho de _app_ficha) ───────────────

const tem = (v: unknown) => typeof v === "string" ? v.trim() !== "" : v != null;
const dois = (n: number) => String(n).padStart(2, "0");
const diasNoMes = (a: number, m: number) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** "AAAA-MM-DD" + n meses sem estourar o fim do mês (igual somarMeses de regras.ts e ao `+ interval` do Postgres). */
export function somarMesesISO(iso: string, n: number): string {
  const [a, m, d] = iso.slice(0, 10).split("-").map(Number);
  const total = a * 12 + (m - 1) + n;
  const na = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${na}-${dois(nm)}-${dois(Math.min(d, diasNoMes(na, nm)))}`;
}

/** Hoje em São Paulo ("AAAA-MM-DD"). */
export const hojeSP = (d: Date = new Date()) => d.toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export interface EntradaFalta {
  pessoa: Pick<FichaPessoa, "nome" | "cpf" | "nascimento" | "telefone" | "email" | "passaporte" | "passaporte_validade" | "foto_passaporte_enviada">
    & { endereco: Pick<FichaPessoa["endereco"], "cep" | "rua" | "cidade"> };
  perfil: Pick<FichaPerfil, "contato_emergencia_nome" | "contato_emergencia_fone" | "camiseta"> & { saude: Saude | null | undefined };
  /** camiseta só é cobrada em expedição (não em pacote nem personalizado) */
  exigeCamiseta: boolean;
  /** volta DESTA viagem (regra dos 6 meses) */
  volta: DataISO | null;
}

/** Motivo do passaporte não servir, ou null se serve / não tem validade. */
export function motivoValidade(validade: DataISO | null | undefined, volta: DataISO | null | undefined, hoje: string = hojeSP()): string | null {
  if (!validade) return null;
  const v = validade.slice(0, 10);
  if (v < hoje) return "Vencido";
  const temViagem = !!volta && volta.slice(0, 10) >= hoje;
  const base = temViagem ? volta!.slice(0, 10) : hoje;
  if (v < somarMesesISO(base, 6)) return temViagem ? "Vence menos de 6 meses depois da volta da viagem" : "Vence em menos de 6 meses";
  return null;
}

export const saudeRespondida = (s: Saude | null | undefined) => SAUDE_OBRIGATORIAS.every((k) => tem(s?.[k]));

/** Os itens da ficha na MESMA ordem e com as MESMAS chaves do banco. */
export function itensDaFicha(e: EntradaFalta, hoje: string = hojeSP()): ItemFicha[] {
  const p = e.pessoa;
  const motivo = motivoValidade(p.passaporte_validade, e.volta, hoje);
  const itens: ItemFicha[] = [
    { chave: "nome", rotulo: "nome completo", secao: "pessoais", ok: (p.nome ?? "").trim().split(/\s+/).filter(Boolean).length >= 2 },
    { chave: "cpf", rotulo: "CPF", secao: "pessoais", ok: tem(p.cpf) },
    { chave: "nascimento", rotulo: "nascimento", secao: "pessoais", ok: tem(p.nascimento) },
    { chave: "telefone", rotulo: "telefone", secao: "pessoais", ok: tem(p.telefone) },
    { chave: "email", rotulo: "e-mail", secao: "pessoais", ok: tem(p.email) },
    { chave: "passaporte", rotulo: "passaporte", secao: "documentos", ok: tem(p.passaporte) },
    {
      chave: "passaporte_validade", rotulo: "validade do passaporte", secao: "documentos",
      ok: tem(p.passaporte_validade) && motivo === null, ...(motivo ? { motivo } : {}),
    },
    { chave: "doc_passaporte", rotulo: "foto do passaporte", secao: "documentos", ok: !!p.foto_passaporte_enviada },
    { chave: "endereco", rotulo: "endereço", secao: "endereco", ok: tem(p.endereco.cep) && tem(p.endereco.rua) && tem(p.endereco.cidade) },
    { chave: "emergencia", rotulo: "contato de emergência", secao: "viagem", ok: tem(e.perfil.contato_emergencia_nome) && tem(e.perfil.contato_emergencia_fone) },
  ];
  if (e.exigeCamiseta) itens.push({ chave: "camiseta", rotulo: "tamanho de camiseta", secao: "viagem", ok: tem(e.perfil.camiseta) });
  itens.push({ chave: "saude", rotulo: "questionário de saúde", secao: "saude", ok: saudeRespondida(e.perfil.saude) });
  return itens;
}

/** O que ainda falta (chaves) — o app usa pra mostrar o "complete sua ficha". */
export function faltaNaFicha(e: EntradaFalta, hoje: string = hojeSP()): ChaveFicha[] {
  return itensDaFicha(e, hoje).filter((i) => !i.ok).map((i) => i.chave);
}

/** % preenchido (arredondado, igual ao banco). */
export function pctFicha(e: EntradaFalta, hoje: string = hojeSP()): number {
  const itens = itensDaFicha(e, hoje);
  return itens.length ? Math.round((100 * itens.filter((i) => i.ok).length) / itens.length) : 100;
}

/** Atalho: recalcula a falta a partir da Ficha que o banco devolveu (ex.: depois de editar localmente). */
export function faltaDaFichaApp(f: Ficha, volta: DataISO | null, hoje: string = hojeSP()): ChaveFicha[] {
  return faltaNaFicha({ pessoa: f.pessoa, perfil: f.perfil, exigeCamiseta: f.exige_camiseta, volta }, hoje);
}

/** Separa um rascunho do app nos 3 destinos (pra UI avisar "isso vale pra todas as suas viagens"). */
export function destinoDoCampo(campo: string): "pessoa" | "perfil" | "viagem" | null {
  if ((CAMPOS_PESSOA as readonly string[]).includes(campo)) return "pessoa";
  if ((CAMPOS_PERFIL as readonly string[]).includes(campo)) return "perfil";
  if ((CAMPOS_VIAGEM as readonly string[]).includes(campo)) return "viagem";
  return null;
}
