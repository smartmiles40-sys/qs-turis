// src/expedicoes/extrair/carregar.ts
// Lê tudo o que o dossiê "Extrair p/ Claude" precisa (só LEITURA, com a sessão do
// usuário — o RLS de leitura das Expedições decide) e chama o montador puro.
// No antigo era a server action extrair-actions.ts + os fetchers de lib/data.
import { lerExpedicao, lerPorIds, lerTudo } from "../lib/banco";
import { MARCADOR_DOC_LIDER } from "../lib/constants";
import type {
  AlocacaoQuartoRow, ArquivoRow, ExpedicaoInfoRow, ExpedicaoPasseioRow, ExpedicaoVooRow, ExtensaoRow, GrupoExpedicaoRow,
  PassageiroExtensaoRow, PassageiroRequisitoRow, PassageiroRow, PasseioOpcionalCompraRow, PasseioOpcionalRow, QuartoRow,
  RoteiroDiaFotoRow, RoteiroDiaRow, RoteiroLiderDiaRow,
} from "../lib/database";
import { prontidaoDe } from "../passageiros/dados";
import { montarDossie, type DossieClaude } from "./dossie";

const porOrdem = <T extends { ordem?: number | null }>(l: T[], extra?: (a: T, b: T) => number) =>
  l.sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0) || (extra ? extra(a, b) : 0));

export async function carregarDossie(expedicaoId: string, passageiroId?: string | null): Promise<DossieClaude | null> {
  const doExp = <T,>(tabela: string) => lerTudo<T>(tabela, (q) => q.eq("expedicao_id", expedicaoId));
  const [exp, todosPax, roteiro, voos, passeios, info, opcionais, extensoes, roteiroLider, quartos, arquivosExp, grupos, fotos] = await Promise.all([
    lerExpedicao(expedicaoId),
    doExp<PassageiroRow>("passageiros"),
    doExp<RoteiroDiaRow>("roteiro_dias"),
    doExp<ExpedicaoVooRow>("expedicao_voos"),
    doExp<ExpedicaoPasseioRow>("expedicao_passeios"),
    doExp<ExpedicaoInfoRow>("expedicao_info"),
    doExp<PasseioOpcionalRow>("passeios_opcionais"),
    doExp<ExtensaoRow>("extensoes"),
    doExp<RoteiroLiderDiaRow>("roteiro_lider_dias"),
    doExp<QuartoRow>("quartos"),
    doExp<ArquivoRow>("arquivos"),
    doExp<GrupoExpedicaoRow>("grupos_expedicao"),
    doExp<RoteiroDiaFotoRow>("roteiro_dia_fotos"),
  ]);
  if (!exp) return null;
  const paxIds = todosPax.map((p) => p.id);
  const [requisitos, compras, contratacoes, alocacoes] = await Promise.all([
    lerPorIds<PassageiroRequisitoRow>("passageiro_requisitos", "passageiro_id", paxIds),
    lerPorIds<PasseioOpcionalCompraRow>("passeio_opcional_compras", "passageiro_id", paxIds),
    lerPorIds<PassageiroExtensaoRow>("passageiro_extensao", "passageiro_id", paxIds),
    lerPorIds<AlocacaoQuartoRow>("passageiro_quarto", "quarto_id", quartos.map((q) => q.id)),
  ]);

  // Arquivos citados por id que moram em OUTRA expedição (passaporte/vacina são por pessoa).
  const conhecidos = new Set(arquivosExp.map((a) => a.id));
  const citados = [
    ...todosPax.map((p) => p.passaporte_arquivo_id), ...requisitos.map((r) => r.arquivo_id),
    ...voos.map((v) => v.arquivo_id), ...passeios.map((p) => p.arquivo_id), ...info.flatMap((i) => [i.arquivo_id, i.arquivo_id_2]),
    exp.hospedagem_voucher_arquivo_id, ...extensoes.map((e) => e.hospedagem_voucher_arquivo_id),
    ...roteiroLider.flatMap((r) => r.arquivo_ids ?? []),
  ];
  const faltando = [...new Set(citados.filter((x): x is string => !!x && !conhecidos.has(x)))];
  const extras = faltando.length ? await lerPorIds<ArquivoRow>("arquivos", "id", faltando) : [];

  const ativos = todosPax.filter((p) => p.status_reserva !== "Cancelado");
  const { resultado } = prontidaoDe(exp, ativos, requisitos);

  return montarDossie({
    exp, todosPax, passageiroId,
    roteiro: porOrdem(roteiro, (a, b) => a.dia - b.dia),
    voos: porOrdem(voos, (a, b) => (a.partida ?? "").localeCompare(b.partida ?? "")),
    passeios: porOrdem(passeios, (a, b) => (a.data ?? "").localeCompare(b.data ?? "")),
    info: porOrdem(info),
    opcionais: porOrdem(opcionais),
    compras, extensoes: porOrdem(extensoes), contratacoesExtensao: contratacoes,
    roteiroLider: porOrdem(roteiroLider, (a, b) => a.dia - b.dia),
    quartos, alocacoes, requisitos, prontidao: resultado,
    arquivos: [...arquivosExp, ...extras],
    fotosIds: fotos.map((f) => f.arquivo_id),
    grupos: porOrdem(grupos),
    marcadorDocLider: MARCADOR_DOC_LIDER,
    agora: new Date(),
  });
}
