// src/expedicoes/prontoApp/SeloApp.tsx — selo "App 72%" na cor do nível (01/12).
// Também o hook da lista (Central de Expedições, Pacotes e o painel Pronto pro app).
import { useCallback, useEffect, useState } from "react";
import { useAoVivo } from "../ui";
import { COR_NIVEL_APP, ROTULO_NIVEL_APP, type ProntidaoApp } from "../lib/prontidaoApp";
import { carregarProntidaoAppLista } from "../lib/prontidaoAppDados";
import { esquecer } from "../lib/cache";
import "./prontoApp.css";

export function SeloApp({ p, curto = false }: { p: Pick<ProntidaoApp, "pct" | "nivel" | "abre_vazio" | "vazios"> | null | undefined; curto?: boolean }) {
  if (!p) return null;
  const cor = COR_NIVEL_APP[p.nivel];
  const titulo = `Pronta pro app: ${p.pct}% (${ROTULO_NIVEL_APP[p.nivel]})${p.abre_vazio ? ` · o app abriria sem ${p.vazios.join(", ")}` : ""}`;
  return (
    <span className="pa-selo" style={{ background: cor.bg, color: cor.fg }} title={titulo} aria-label={titulo}>
      <span className="pa-selo__p" aria-hidden />
      {curto ? `${p.pct}%` : `App ${p.pct}%`}
    </span>
  );
}

/** Lista de todas as futuras (RPC 0441 ou cálculo local). Recarrega com o realtime das tabelas principais. */
export function useProntidaoAppLista() {
  const [lista, setLista] = useState<ProntidaoApp[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const carregar = useCallback(async (fresco = false) => {
    if (fresco) esquecer("expedicoes");
    try { setLista(await carregarProntidaoAppLista()); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao calcular o Pronto pro app"); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);
  useAoVivo([{ tabela: "expedicoes" }, { tabela: "passageiros" }, { tabela: "roteiro_dias" }, { tabela: "expedicao_voos" },
    { tabela: "expedicao_info" }, { tabela: "expedicao_avisos" }, { tabela: "quartos" }], () => void carregar(), 1500);
  return { lista, erro, recarregar: () => void carregar(true) };
}
