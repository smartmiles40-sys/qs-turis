// src/expedicoes/detalhe/abas/AbaLogistica.tsx
// -----------------------------------------------------------------------------
// ABA "LOGÍSTICA" DO COCKPIT.
// 08/12 (Bruno: "em logística tá tudo muito confuso… pode deixar somente a parte de
// rooming"): a aba virou SÓ o quadro de quartos (o antigo "Ajuste fino", agora
// chamado "Rooming"). Saíram o passo a passo (quem fica com quem → hotéis → gerar
// quartos), o painel de Conferência, o Roteiro do líder e as Divisões (G1/G2).
// Criar quartos e baixar o Excel ficam no próprio quadro (RoomingBoard).
// Links antigos (?secao=rooming|roteiro|divisoes) continuam caindo aqui.
// Não existe em pacote (o cockpit nem mostra a aba).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { useAoVivo, Carregando } from "../../ui";
import { carregarRooming, type DadosRooming } from "../../rooming/dados";
import RoomingBoard from "../../rooming/RoomingBoard";
import type { PropsAba } from "../ExpedicaoDetalhe";

export default function AbaLogistica({ exp, cockpit }: PropsAba) {
  const [dados, setDados] = useState<DadosRooming | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setDados(await carregarRooming(exp.id)); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao carregar o rooming"); }
  }, [exp.id]);
  useEffect(() => { setDados(null); void carregar(); }, [carregar]);
  useAoVivo([
    { tabela: "quartos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "extensoes", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "grupos_expedicao", filtro: `expedicao_id=eq.${exp.id}` },
  ], carregar, 500);
  // Sem expedicao_id no realtime: espera de 2 s (igual à aba Rooming antiga).
  useAoVivo([{ tabela: "passageiro_quarto" }, { tabela: "passageiro_extensao" }], carregar, 2000);

  // Mudou algo → o resumo do cockpit (faixa da viagem, matriz) também.
  const recarregar = useCallback(async () => { await carregar(); cockpit?.recarregarResumo(); }, [carregar, cockpit]);

  return (
    <section className="ck-card" aria-label="Rooming" id="ck-sec-rooming">
      <div className="ck-card__h">
        <h3 className="ck-h3">Rooming</h3>
        <span className="ck-nota">arraste o nome até o quarto · quem viaja junto se move junto · o sistema não deixa passar da capacidade</span>
      </div>
      {erro && !dados
        ? <p className="ck-vazio" style={{ color: "var(--danger)" }}>{erro}</p>
        : !dados
          ? <Carregando texto="Carregando rooming…" />
          : <RoomingBoard expId={exp.id} dados={dados} recarregar={recarregar} />}
    </section>
  );
}
