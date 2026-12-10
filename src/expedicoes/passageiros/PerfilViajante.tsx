// src/expedicoes/passageiros/PerfilViajante.tsx
// O PERFIL ÚNICO da pessoa dentro de Expedições (Bruno, 10/12: "só ter como abrir
// 1 tipo de perfil dentro da parte de expedições, pra ter somente 1 comunicação").
// Antes eram 4: a gaveta do passageiro (EditarPassageiro), a "página completa"
// (PerfilPax), a gaveta de prontidão e o perfil do Clube de viajantes (PessoaGaveta).
// Agora todo lugar abre ESTA gaveta: lista de passageiros, matriz, prontidão,
// Rooming da Logística, Clube de viajantes, avisos, novas vendas, saúde, Rel…
// Ela carrega sozinha o que falta (expedição, dados da aba, base de pessoas), então
// abre por cima da tela em que se está, sem levar a pessoa pra outro lugar.
// A aba "Expedições" troca de reserva aqui mesmo (mesma gaveta, outra viagem).
import { useCallback, useEffect, useMemo, useState } from "react";
import { useExp } from "../contexto";
import { Carregando, Gaveta } from "../ui";
import { Botao } from "@/rel/ui";
import { lerExpedicao, lerPorIds } from "../lib/banco";
import { construirPosicoesFidelidade } from "../lib/fidelidade";
import { listPessoas, type PessoaAgregada } from "../lib/pessoas";
import { esquecer } from "../lib/cache";
import type { ExpedicaoRow, PassageiroRow } from "../lib/database";
import { carregarAba, prontidaoDe, souAdmin, type DadosAba } from "./dados";
import EditarPassageiro, { type AbaPerfil } from "./EditarPassageiro";

type Props = {
  paxId: string;
  /** Expedição da reserva, se quem abre já tem (economiza uma leitura). */
  exp?: ExpedicaoRow;
  /** Dados da aba Passageiros dessa expedição, se quem abre já tem. */
  dados?: DadosAba | null;
  abaInicial?: AbaPerfil;
  onFechar: () => void;
  /** Algo mudou (salvou, cancelou, removeu…): quem abriu recarrega a tela dele. */
  onMudou?: () => void;
};

export default function PerfilViajante({ paxId, exp: expDado, dados: dadosDados, abaInicial = "dados", onFechar, onMudou }: Props) {
  const { avisar } = useExp();
  // Reserva aberta agora (muda quando se troca de expedição pela aba "Expedições").
  const [alvo, setAlvo] = useState<{ paxId: string; expId: string | null }>({ paxId, expId: expDado?.id ?? null });
  useEffect(() => { setAlvo({ paxId, expId: expDado?.id ?? null }); }, [paxId, expDado?.id]);

  const [exp, setExp] = useState<ExpedicaoRow | null>(expDado ?? null);
  const [dados, setDados] = useState<DadosAba | null>(null);
  const [pessoas, setPessoas] = useState<PessoaAgregada[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Dados de quem abriu só valem enquanto estamos na expedição deles.
  const dadosProntos = dadosDados && expDado && alvo.expId === expDado.id ? dadosDados : null;

  const carregar = useCallback(async () => {
    try {
      const expId = alvo.expId;
      if (!expId) {
        const [linha] = await lerPorIds<PassageiroRow>("passageiros", "id", [alvo.paxId]);
        if (!linha) { setErro("Essa pessoa não está mais em nenhuma expedição."); return; }
        // Achou a expedição: a próxima rodada (expId mudou) carrega o resto.
        setAlvo((a) => ({ ...a, expId: linha.expedicao_id }));
        return;
      }
      const [e, d] = await Promise.all([
        expDado && expDado.id === expId ? Promise.resolve(expDado) : lerExpedicao(expId!),
        dadosProntos ? Promise.resolve(dadosProntos) : carregarAba(expId!),
      ]);
      if (!e) { setErro("Expedição não encontrada."); return; }
      setExp(e); setDados(d); setErro(null);
    } catch (er) { setErro(er instanceof Error ? er.message : "Erro ao abrir o perfil"); }
  }, [alvo.expId, alvo.paxId, expDado, dadosProntos]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { souAdmin().then(setAdmin).catch(() => setAdmin(false)); }, []);
  const carregarPessoas = useCallback((fresco = false) => {
    if (fresco) esquecer("passageiros");
    listPessoas().then(setPessoas).catch(() => setPessoas([]));
  }, []);
  useEffect(() => { carregarPessoas(); }, [carregarPessoas]);

  const mudou = useCallback(() => { void carregar(); carregarPessoas(true); onMudou?.(); }, [carregar, carregarPessoas, onMudou]);

  const pax = dados?.pax.find((p) => p.id === alvo.paxId);
  const resultado = useMemo(() => (exp && dados && pax ? prontidaoDe(exp, dados.pax, dados.requisitos).resultado.get(pax.id) : undefined), [exp, dados, pax]);
  const posicao = useMemo(() => (pessoas && exp && pax ? construirPosicoesFidelidade(pessoas, exp.id)[pax.id] : undefined), [pessoas, exp, pax]);
  const pessoa = useMemo(() => pessoas?.find((p) => p.idsPassageiros.includes(alvo.paxId)) ?? null, [pessoas, alvo.paxId]);

  if (erro || (dados && !pax)) {
    return (
      <Gaveta aberta titulo="Perfil" onFechar={onFechar} rodape={<Botao onClick={onFechar}>Fechar</Botao>}>
        <p className="text-[13px]" style={{ color: "var(--ink2)" }}>{erro ?? "Essa pessoa não está mais nesta expedição."}</p>
      </Gaveta>
    );
  }
  if (!exp || !dados || !pax) {
    return <Gaveta aberta titulo="Abrindo perfil…" onFechar={onFechar}><Carregando /></Gaveta>;
  }
  return (
    <EditarPassageiro key={pax.id} exp={exp} pax={pax} dados={dados} resultado={resultado} posicao={posicao} admin={admin}
      abaInicial={abaInicial} pessoa={pessoa}
      abrirReserva={(expId, outroPax) => { setDados(null); setExp(null); setAlvo({ expId, paxId: outroPax }); }}
      onFechar={onFechar} onMudou={mudou}
      onMovido={(nova) => { avisar("Passageiro movido de expedição"); setDados(null); setExp(null); setAlvo({ expId: nova, paxId: alvo.paxId }); onMudou?.(); }} />
  );
}
