// Cliente do /api/portal (substitui as server actions do app antigo) + os tipos
// que a API devolve (iguais aos do app antigo: app/amigo/actions.ts, app/lider/actions.ts,
// app/inscricao/actions.ts e lib/inscricao/core.ts).
import type { SaudePassageiro, TipoRequisito, StatusRequisito, Obrigatoriedade } from "@/expedicoes/lib/database";

export type Resultado<T> = ({ ok: true } & T) | { ok: false; error: string; status?: number };

/** POST/GET em /api/portal?acao=… — nunca lança: erro de rede vira { ok:false }. */
export async function chamarPortal<T>(acao: string, body?: unknown): Promise<Resultado<T>> {
  try {
    const r = await fetch(`/api/portal?acao=${encodeURIComponent(acao)}`, body === undefined
      ? { method: "GET", cache: "no-store" }
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const j = await r.json().catch(() => null);
    if (!j || typeof j !== "object") return { ok: false, error: "Não foi possível falar com o servidor. Tente de novo.", status: r.status };
    if (!r.ok || j.ok === false) return { ok: false, error: String(j.error || "Não foi possível concluir agora."), status: r.status };
    return j as { ok: true } & T;
  } catch {
    return { ok: false, error: "Sem conexão. Confira a internet e tente de novo." };
  }
}

// ── /amigo ──────────────────────────────────────────────────────────────────
export type AmigoVoo = { voo_interno_necessario: boolean; companhia: string | null; localizador: string | null };
export type AmigoLink = { label: string; url: string };
export type AmigoQuarto = { numero: string; tipo: string; hotel_cidade: string | null; check_in: string | null; check_out: string | null };
export type AmigoFoto = { url: string; legenda: string | null };
export type AmigoPasseioOpcional = {
  titulo: string | null; descricao: string | null; foto_url: string | null; whatsapp_url: string | null;
  /** 'opcional' substitui o dia inteiro; 'adicional' só marca "adquirido". */
  tipo: string;
  comprou: boolean;
};
export type AmigoRoteiroDia = {
  id: string; dia: number; data: string | null; titulo: string; descricao: string | null; cidade: string | null;
  refeicoes: string | null; hospedagem: string | null; fotos: AmigoFoto[]; passeios_opcionais: AmigoPasseioOpcional[];
};
export type AmigoAviso = { tipo: string; titulo: string; conteudo: string };
export type AmigoVooGrupo = {
  trecho: string; companhia: string | null; numero_voo: string | null; origem: string | null; destino: string | null;
  partida: string | null; chegada: string | null; localizador: string | null; observacoes: string | null; voucher_url: string | null;
};
export type AmigoPasseio = { nome: string; data: string | null; horario: string | null; local: string | null; incluso: boolean; observacoes: string | null; voucher_url: string | null };
export type AmigoInfoPdf = { url: string; label: string };
export type AmigoInfo = { titulo: string; conteudo: string; pdfs: AmigoInfoPdf[] };
export type AmigoIngresso = { nome: string; url: string };
export type AmigoExtensao = { nome: string; descricao: string | null; hospedagem_voucher_url: string | null };
export type AmigoExpedicao = {
  id: string; nome: string; destino: string; data_embarque: string; data_retorno: string;
  tipo: "expedicao" | "pacote"; status: string;
  voo: AmigoVoo; links: AmigoLink[]; quartos: AmigoQuarto[]; hospedagem_voucher_url: string | null;
  roteiro: AmigoRoteiroDia[]; voos_grupo: AmigoVooGrupo[]; passeios: AmigoPasseio[]; info: AmigoInfo[]; avisos: AmigoAviso[];
  ingressos_mp: AmigoIngresso[]; ingressos_trem: AmigoIngresso[]; ingressos_gerais: AmigoIngresso[];
  seguros: AmigoIngresso[]; vouchers_voo: AmigoIngresso[]; cartoes_embarque: AmigoIngresso[];
  extensoes_contratadas: AmigoExtensao[];
  inscricao_incompleta: boolean;
};
export type AmigoDados = { nome: string; primeiro_nome: string; expedicoes: AmigoExpedicao[] };
export type EventoAmigo = "download_pdf" | "viagem_aberta" | "download_voucher";

export const entrarExpedAmigo = (cpf: string, senha: string, registrarLogin = true) =>
  chamarPortal<{ dados: AmigoDados; precisaTrocar: boolean }>("entrar-amigo", { cpf, senha, registrar: registrarLogin });
export const definirSenha = (cpf: string, senhaAtual: string, novaSenha: string) =>
  chamarPortal<object>("senha", { cpf, senhaAtual, novaSenha });
/** Log do portal (best-effort: nunca atrapalha o clique). */
export function registrarAcessoExpedamigo(cpf: string, senha: string, evento: EventoAmigo, expedicaoId?: string | null) {
  void chamarPortal<object>("registrar", { cpf, senha, evento, expedicao_id: expedicaoId ?? null });
}
export const gerarTokenInscricao = (cpf: string, senha: string, expedicaoId: string) =>
  chamarPortal<{ token: string }>("token-inscricao", { cpf, senha, expedicao_id: expedicaoId });
export const carregarAcessoPorToken = (t: string) =>
  chamarPortal<{ nome: string; expedicaoNome: string | null; temCpf: boolean; jaTemSenha: boolean }>("acesso-carregar", { t });
export const definirSenhaPorTokenAcesso = (t: string, senha: string, cpf?: string) =>
  chamarPortal<{ cpf: string }>("acesso-definir", { t, senha, cpf });

// ── /lider ──────────────────────────────────────────────────────────────────
export type LiderArquivo = { id: string; nome: string; mime: string | null; categoria: string; tamanho: number | null };
export type LiderRequisito = {
  id: string; tipo: TipoRequisito; descricao: string | null; status: StatusRequisito; obrigatoriedade: Obrigatoriedade;
  bloqueia_embarque: boolean; validade: string | null; arquivo_id: string | null;
};
/** Passageiro como a API manda (a prontidão é calculada no navegador — ver lider/prontidao.ts). */
export type LiderPaxBruto = {
  id: string; nome_completo: string; tipo: string; status_reserva: string;
  cpf: string | null; passaporte: string | null; validade_passaporte: string | null; passaporte_arquivo_id: string | null;
  contrato_assinado: boolean | null; data_nascimento: string | null; email: string | null; telefone: string | null;
  endereco_cidade: string | null; contato_emergencia_nome: string | null; contato_emergencia_fone: string | null;
  restricoes_alimentares: string | null; condicoes_medicas: string | null; saude: SaudePassageiro | null;
  foto_url: string | null; grupo: string | null;
  quartos_alocados: { hotel: string | null; numero: string; tipo: string }[];
  companheiros_quarto: string[];
  acompanhante_nome: string | null;
  requisitos: LiderRequisito[];
  /** Arquivos fichados nesta linha (com descricao, pra separar por exigência). */
  arquivos: (LiderArquivo & { descricao: string | null })[];
  /** Arquivos citados por id (passaporte/evidência) que podem estar em outra linha da pessoa. */
  arquivos_ref: LiderArquivo[];
};
export type LiderDiaRoteiroApi = {
  id: string; expedicao_id: string; dia: number; data: string | null; fase: string | null; local: string | null;
  programacao: string | null; lideres_ativos: string | null; pax: string | null; observacoes: string | null;
  alerta_nivel: string | null; alerta_texto: string | null; alerta_acao: string | null; alerta_responsavel: string | null;
  ordem: number; arquivo_ids: string[] | null; vouchers: LiderArquivo[];
};
export type LiderExpedicaoApi = {
  id: string; codigo: string; nome: string; destino: string; data_embarque: string; data_retorno: string; status: string;
  grupo_rotulo: string | null; viagem_grupo: string | null;
  roteiro: LiderDiaRoteiroApi[];
  grupos: { rotulo: string | null; dias: LiderDiaRoteiroApi[] }[];
  documentos: LiderArquivo[];
  passageiros: LiderPaxBruto[];
  /** O que a regra de prontidão lê da expedição. */
  regra: { data_embarque: string; data_retorno: string; status: string };
};
export type LiderDadosApi = { nome: string; master: boolean; expedicoes: LiderExpedicaoApi[] };

export const buscarDadosLider = (cpf: string, senha: string) =>
  chamarPortal<{ dados: LiderDadosApi; precisaTrocar: boolean }>("entrar-lider", { cpf, senha });
export const linkAssinadoLider = (cpf: string, senha: string, arquivoId: string, download = false) =>
  chamarPortal<{ url: string }>("link-lider", { cpf, senha, arquivo_id: arquivoId, download });

// ── /inscricao ──────────────────────────────────────────────────────────────
export type ExpedicaoOpcao = { id: string; nome: string; destino: string; data_embarque: string };
export type ValoresInscricao = {
  nome_completo: string; email: string; telefone: string;
  passaporte: string; validade_passaporte: string;
  endereco_cep: string; endereco_rua: string; endereco_numero: string;
  endereco_complemento: string; endereco_bairro: string; endereco_cidade: string; endereco_estado: string;
  contato_emergencia_nome: string; contato_emergencia_fone: string; contato_emergencia_vinculo: string;
  paises_visitados: string;
  ja_viajou_internacional: boolean | null;
  pref_marcar_assento: boolean | null; pref_upgrade_classe: string | null;
  acompanhante_nome: string; acompanhante_divide_quarto: string | null;
  acompanhante_vinculo: string; acompanhante_dividir_com: string;
  saude: SaudePassageiro;
  profissao: string; instagram: string; camiseta: string; musica: string;
  descricao_grupo: string; anima_expedicao: string; significado: string;
};
export type Identificacao =
  | { ok: false; error: string }
  | { ok: true; existe: false }
  | { ok: true; existe: true; conflito: true }
  | { ok: true; existe: true; conflito: false; temos: string[]; temPassaporteAnexo: boolean; valores: ValoresInscricao; fotoUrl: string | null };
export type IdentificacaoToken =
  | { ok: false; error: string }
  | { ok: true; cpf: string; expedicaoId: string; existe: boolean; temos: string[]; temPassaporteAnexo: boolean; valores: ValoresInscricao | null; dataNascimento: string | null; fotoUrl: string | null };
export type TipoAnexo = "passaporte" | "foto" | "certificado";
export type AnexoEnviado = { path: string; ticket: string; nome: string; mime: string; tamanho: number };

export async function listExpedicoesInscricao(): Promise<ExpedicaoOpcao[]> {
  const r = await chamarPortal<{ expedicoes: ExpedicaoOpcao[] }>("inscricao-expedicoes");
  return r.ok ? r.expedicoes : [];
}
export const identificarInscricao = (expedicaoId: string, cpf: string, nascimento: string) =>
  chamarPortal<object>("inscricao-identificar", { expedicao_id: expedicaoId, cpf, nascimento }) as Promise<Identificacao>;
export const identificarPorToken = (t: string) => chamarPortal<object>("inscricao-token", { t }) as Promise<IdentificacaoToken>;

/**
 * Sobe UM anexo direto no Storage (URL assinada; não passa pela função da Vercel,
 * que corta em 4,5 MB) e devolve o recibo que o envio do formulário leva junto.
 */
export async function subirAnexoInscricao(expedicaoId: string, tipo: TipoAnexo, file: File): Promise<{ ok: true; anexo: AnexoEnviado } | { ok: false; error: string }> {
  const mime = file.type || "application/octet-stream";
  const pedido = await chamarPortal<{ path: string; url: string; ticket: string; cabecalhos: Record<string, string> }>("inscricao-upload", {
    expedicao_id: expedicaoId, tipo, mime, tamanho: file.size, nome: file.name,
  });
  if (!pedido.ok) return pedido;
  try {
    const r = await fetch(pedido.url, { method: "PUT", headers: pedido.cabecalhos, body: file });
    if (!r.ok) return { ok: false, error: "Falha ao enviar o arquivo. Tente de novo." };
  } catch {
    return { ok: false, error: "Falha de rede ao enviar o arquivo. Confira a internet e tente de novo." };
  }
  return { ok: true, anexo: { path: pedido.path, ticket: pedido.ticket, nome: file.name, mime, tamanho: file.size } };
}

export const enviarInscricao = (dados: unknown, anexos: Partial<Record<TipoAnexo, AnexoEnviado>>, tokenPortal?: string | null) =>
  chamarPortal<{ completou: boolean }>("inscricao-enviar", { dados, anexos, t: tokenPortal || undefined });
