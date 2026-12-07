// src/expedicoes/documentos/useDocumentos.ts
// Leitura da aba Documentos e da gaveta "Cadastrar documento": passageiros,
// requisitos e arquivos da expedição (a MESMA leitura da aba Passageiros —
// carregarAba, que já traz o passaporte guardado em outra expedição da pessoa),
// a prontidão de cada um e a matriz de controle. Recarrega sozinho (realtime).
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAoVivo } from "../ui";
import { carregarAba, prontidaoDe, type DadosAba } from "../passageiros/dados";
import { montarControleDocs, resumoControle, type ChecagemLite } from "../lib/documentos/controle";
import type { ExpedicaoRow } from "../lib/database";

export function useDocumentos(exp: ExpedicaoRow) {
  const [dados, setDados] = useState<DadosAba | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async () => {
    try { setDados(await carregarAba(exp.id)); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não foi possível carregar."); }
  }, [exp.id]);
  useEffect(() => { setDados(null); void carregar(); }, [carregar]);
  useAoVivo([
    { tabela: "passageiros", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "arquivos", filtro: `expedicao_id=eq.${exp.id}` },
    { tabela: "passageiro_requisitos" },
  ], () => void carregar(), 1500);

  const ativos = useMemo(() => (dados?.pax ?? []).filter((p) => p.status_reserva !== "Cancelado")
    .sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, "pt-BR")), [dados]);
  const controle = useMemo(() => {
    if (!dados) return null;
    // Controle = quem vai viajar (confirmado ou pré-reserva). Lead ainda pode receber documento no cadastro.
    const viajam = ativos.filter((p) => p.status_reserva === "Confirmado" || p.status_reserva === "Pré-reserva");
    const { resultado } = prontidaoDe(exp, viajam, dados.requisitos);
    const checagens = new Map<string, ChecagemLite[]>();
    for (const [id, r] of resultado) checagens.set(id, r.checagens);
    const m = montarControleDocs({ pax: viajam, checagens, arquivos: dados.arquivos });
    return { ...m, resumo: resumoControle(m.linhas) };
  }, [dados, ativos, exp]);

  return { dados, ativos, controle, erro, recarregar: carregar };
}
