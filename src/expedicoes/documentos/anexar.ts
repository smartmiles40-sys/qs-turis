// src/expedicoes/documentos/anexar.ts
// Sobe UM documento (Storage + linha em `arquivos`, pelo mesmo caminho do Drive) e
// aplica o plano da prontidão (lib/documentos/controle.ts › planoDoAnexo):
// passaporte na linha da pessoa, requisito com arquivo/status/validade, vacina
// espalhada pelas outras expedições do CPF. Tudo com a sessão do usuário — as
// policies (0160/0161) e as RPCs (0166/0456) decidem quem pode gravar.
import { enviarArquivo } from "../drive/arquivos";
import { requisitosDoDestino } from "../lib/prontidao/requisitos-destino";
import { camposVacinaAEspelhar } from "../lib/prontidao/vacina-regra";
import { descricaoDoAnexo, planoDoAnexo, type TipoDoc } from "../lib/documentos/controle";
import type { ArquivoRow, ExpedicaoRow, PassageiroRequisitoRow, PassageiroRow } from "../lib/database";
import { atualizarPassageiro, criarInstancia, espalharVacina, propagarVacina, salvarRequisito } from "../passageiros/dados";

export interface PedidoAnexo {
  exp: Pick<ExpedicaoRow, "id" | "destino">;
  pax: Pick<PassageiroRow, "id" | "cpf"> | null;
  tipo: TipoDoc;
  arquivo: File;
  /** Requisitos atuais do passageiro (pra achar a instância do tipo). */
  requisitos: readonly PassageiroRequisitoRow[];
  rotulo?: string | null;
  validade?: string | null;
  contratoAssinado?: boolean;
}

export interface ResultadoAnexo {
  arquivo: ArquivoRow;
  /** Aviso extra pro toast (ex.: o destino não pede este requisito). */
  aviso: string | null;
}

export async function anexarDocumento(p: PedidoAnexo): Promise<ResultadoAnexo> {
  const { exp, pax, tipo } = p;
  if (tipo.escopo === "pax" && !pax) throw new Error("Escolha o passageiro.");
  const arquivo = await enviarArquivo({
    expedicaoId: exp.id, passageiroId: tipo.escopo === "pax" ? pax!.id : null,
    categoria: tipo.categoria, descricao: descricaoDoAnexo(tipo, p.rotulo), arquivo: p.arquivo,
  });
  if (tipo.escopo !== "pax" || !pax) return { arquivo, aviso: null };

  let inst = tipo.requisito ? p.requisitos.find((r) => r.passageiro_id === pax.id && r.tipo === tipo.requisito) ?? null : null;
  const plano = planoDoAnexo({ tipo, inst, arquivoId: arquivo.id, validade: p.validade, contratoAssinado: p.contratoAssinado });

  if (plano.passageiro) await atualizarPassageiro(pax.id, plano.passageiro);
  let aviso: string | null = null;
  if (plano.requisito && tipo.requisito) {
    if (plano.criarInstancia) {
      const tpl = requisitosDoDestino(exp.destino).find((t) => t.tipo === tipo.requisito);
      if (tpl) inst = await criarInstancia(pax.id, tpl);
      else aviso = `${exp.destino} não pede "${tipo.requisito}" — o arquivo ficou na pasta ${tipo.categoria}, fora da prontidão.`;
    }
    if (inst) {
      await salvarRequisito(inst.id, plano.requisito);
      if (plano.vacina) {
        if (plano.requisito.arquivo_id) await espalharVacina(pax.cpf, plano.requisito.arquivo_id).catch(() => 0);
        await propagarVacina(inst.id, camposVacinaAEspelhar(plano.requisito)).catch(() => 0);
      }
    }
  }
  return { arquivo, aviso };
}
