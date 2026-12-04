// Prontidão da Área do Líder calculada NO NAVEGADOR (03/12/2026).
// O antigo (app/lider/actions.ts → buscarDadosLider, ~linhas 325–395) montava isto
// no servidor; o /api/portal agora manda o passageiro BRUTO (campos + requisitos +
// arquivos com descricao + arquivos_ref) e a `regra` da expedição. Aqui reproduzimos
// a MESMA montagem: avaliarProntidao + anexos por exigência + passaporte por pessoa.
import { avaliarProntidao, type ChecagemProntidao, type PaxRegra, type ReqRegra } from "@/expedicoes/lib/prontidao/regras";
import type { Prontidao, SaudePassageiro } from "@/expedicoes/lib/database";
import type {
  LiderArquivo, LiderDadosApi, LiderDiaRoteiroApi, LiderExpedicaoApi, LiderPaxBruto,
} from "../api";

export type { LiderArquivo };

/** Categoria de arquivo de cada tipo de requisito (pra mostrar o doc ao lado). */
const CATEGORIA_REQUISITO: Record<string, string> = {
  "Passaporte": "Documentos pessoais",
  "Ingresso Machu Picchu": "Bilhetes",
  "Ingresso Trem Machu Picchu": "Bilhetes",
  "Aéreo Internacional": "Aéreos",
  "Aéreo Doméstico": "Aéreos",
  "Voo Interno": "Aéreos",
  Seguro: "Seguros",
  Vacina: "Documentos pessoais",
};

export type LiderChecagem = ChecagemProntidao & { arquivos: LiderArquivo[] };
export type LiderPax = {
  id: string;
  nome_completo: string;
  tipo: string;
  status_reserva: string;
  cpf: string | null;
  passaporte: string | null;
  validade_passaporte: string | null;
  data_nascimento: string | null;
  email: string | null;
  telefone: string | null;
  contato_emergencia_nome: string | null;
  contato_emergencia_fone: string | null;
  restricoes_alimentares: string | null;
  condicoes_medicas: string | null;
  saude: SaudePassageiro | null;
  foto_url: string | null;
  grupo: string | null;
  quartos_alocados: { hotel: string | null; numero: string; tipo: string }[];
  companheiros_quarto: string[];
  acompanhante_nome: string | null;
  prontidao: Prontidao;
  checagens: LiderChecagem[];
  arquivos: LiderArquivo[];
};
export type LiderDiaRoteiro = LiderDiaRoteiroApi;
export type LiderGrupoRoteiro = { rotulo: string | null; dias: LiderDiaRoteiro[] };
export type LiderExpedicao = {
  id: string;
  codigo: string;
  nome: string;
  destino: string;
  data_embarque: string;
  data_retorno: string;
  status: string;
  grupo_rotulo: string | null;
  viagem_grupo: string | null;
  roteiro: LiderDiaRoteiro[];
  grupos: LiderGrupoRoteiro[];
  documentos: LiderArquivo[];
  passageiros: LiderPax[];
};
export type LiderDados = { nome: string; master: boolean; expedicoes: LiderExpedicao[] };

const semDescricao = (a: LiderArquivo & { descricao?: string | null }): LiderArquivo => ({
  id: a.id, nome: a.nome, mime: a.mime, categoria: a.categoria, tamanho: a.tamanho,
});

/** Um passageiro bruto → o LiderPax que a tela usa (com prontidão e anexos por exigência). */
export function montarPaxLider(p: LiderPaxBruto, exp: LiderExpedicaoApi): LiderPax {
  // id -> QUALQUER arquivo conhecido (da linha ou citado por id em outra linha da pessoa).
  const arqById = new Map<string, LiderArquivo>();
  for (const a of p.arquivos_ref ?? []) arqById.set(a.id, semDescricao(a));
  for (const a of p.arquivos ?? []) arqById.set(a.id, semDescricao(a));

  const reqs = p.requisitos ?? [];
  const passageiro: PaxRegra = {
    id: p.id,
    tipo: p.tipo as PaxRegra["tipo"],
    cpf: p.cpf,
    data_nascimento: p.data_nascimento,
    nome_completo: p.nome_completo,
    passaporte: p.passaporte,
    validade_passaporte: p.validade_passaporte,
    passaporte_arquivo_id: p.passaporte_arquivo_id,
    contrato_assinado: p.contrato_assinado ?? false,
  };
  const res = avaliarProntidao({ passageiro, expedicao: exp.regra, destino: exp.destino, requisitos: reqs as ReqRegra[] });
  const arquivosPax = p.arquivos ?? [];

  // tipo -> arquivo_id da PRÓPRIA instância de requisito (a evidência pode estar
  // fichada em outra linha da pessoa; aí não entra em arquivosPax desta linha).
  const arqIdPorTipo = new Map<string, string>();
  for (const r of reqs) if (r.arquivo_id) arqIdPorTipo.set(r.tipo, r.arquivo_id);

  const checagens: LiderChecagem[] = res.checagens.map((c) => {
    const cat = CATEGORIA_REQUISITO[c.tipo];
    // Vários tipos dividem a mesma categoria: separa pela descrição "<tipo> — prontidão".
    let lista = cat
      ? arquivosPax.filter((a) => a.categoria === cat && (a.descricao ?? "").startsWith(c.tipo)).map(semDescricao)
      : [];
    const instArqId = arqIdPorTipo.get(c.tipo);
    if (instArqId) {
      const ia = arqById.get(instArqId);
      if (ia && !lista.some((a) => a.id === ia.id)) lista = [ia, ...lista];
    }
    // Passaporte é anexo POR PESSOA (passaporte_arquivo_id propaga entre as linhas).
    if (c.tipo === "Passaporte" && p.passaporte_arquivo_id) {
      const pp = arqById.get(p.passaporte_arquivo_id);
      if (pp && !lista.some((a) => a.id === pp.id)) lista = [pp, ...lista];
    }
    return { ...c, arquivos: lista };
  });

  const arquivos = (() => {
    const base = arquivosPax.map(semDescricao);
    if (p.passaporte_arquivo_id) {
      const pp = arqById.get(p.passaporte_arquivo_id);
      if (pp && !base.some((a) => a.id === pp.id)) return [pp, ...base];
    }
    return base;
  })();

  return {
    id: p.id,
    nome_completo: p.nome_completo,
    tipo: p.tipo,
    status_reserva: p.status_reserva,
    cpf: p.cpf,
    passaporte: p.passaporte,
    validade_passaporte: p.validade_passaporte,
    data_nascimento: p.data_nascimento,
    email: p.email,
    telefone: p.telefone,
    contato_emergencia_nome: p.contato_emergencia_nome,
    contato_emergencia_fone: p.contato_emergencia_fone,
    restricoes_alimentares: p.restricoes_alimentares,
    condicoes_medicas: p.condicoes_medicas,
    saude: p.saude ?? null,
    foto_url: p.foto_url,
    grupo: p.grupo,
    quartos_alocados: p.quartos_alocados ?? [],
    companheiros_quarto: p.companheiros_quarto ?? [],
    acompanhante_nome: p.acompanhante_nome,
    prontidao: res.prontidao,
    checagens,
    arquivos,
  };
}

/** Converte a resposta do /api/portal (entrar-lider) no formato que a tela usa. */
export function converterDadosLider(d: LiderDadosApi): LiderDados {
  return {
    nome: d.nome,
    master: d.master,
    expedicoes: (d.expedicoes ?? []).map((e) => ({
      id: e.id,
      codigo: e.codigo,
      nome: e.nome,
      destino: e.destino,
      data_embarque: e.data_embarque,
      data_retorno: e.data_retorno,
      status: e.status,
      grupo_rotulo: e.grupo_rotulo,
      viagem_grupo: e.viagem_grupo,
      roteiro: e.roteiro ?? [],
      grupos: e.grupos ?? [],
      documentos: e.documentos ?? [],
      passageiros: (e.passageiros ?? []).map((p) => montarPaxLider(p, e)),
    })),
  };
}
