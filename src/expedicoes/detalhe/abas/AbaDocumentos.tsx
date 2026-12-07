// src/expedicoes/detalhe/abas/AbaDocumentos.tsx
// Aba "Documentos" do cockpit (07/12): cadastro fácil + controle de documentação.
// O conteúdo mora em documentos/PainelDocumentos.tsx (a gaveta do topo usa o mesmo formulário).
import type { PropsAba } from "../ExpedicaoDetalhe";
import { useExp } from "../../contexto";
import PainelDocumentos from "../../documentos/PainelDocumentos";

export default function AbaDocumentos({ exp }: PropsAba) {
  const { ir } = useExp();
  const tela = exp.tipo === "pacote" ? "pacotes" : "expedicoes";
  return <PainelDocumentos exp={exp} onIrPassageiro={(paxId) => ir(tela, `${exp.id}/passageiros/prontidao/${paxId}`)} />;
}
