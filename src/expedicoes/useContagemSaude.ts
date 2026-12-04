// src/expedicoes/useContagemSaude.ts
// Selo do "Saúde · médico" (30/10): laudos ainda a fazer ou em andamento de quem
// embarca em até 45 dias. Mesma leitura da tela (lib/saudeFila.ts), só que 3 s
// depois de abrir (não disputa rede com a tela) e de novo quando um laudo muda ou
// a cada meia hora. Falha calada (sem acesso → 0).
//
// 03/12 (quadro por fase): o "Saúde · médico" saiu do menu e virou atalho no topo
// das Expedições. A MESMA leitura agora devolve também a conta por expedição, pro
// alerta vermelho do cartão — uma ida só pra tela inteira (sem N+1).
import { useCallback, useEffect, useRef, useState } from "react";
import { useAoVivo } from "./ui";
import { carregarFila, pendenteMedico } from "./lib/saudeFila";
import { dataSP } from "./lib/fase.ts";

export const DIAS_SELO_SAUDE = 45;

export interface SaudePendente {
  /** Laudos pendentes de quem embarca em até 45 dias (o número do selo). */
  total: number;
  /** expedicao_id → os mesmos laudos (mesmo corte dos 45 dias). */
  porExpedicao: ReadonlyMap<string, number>;
}

const VAZIO: SaudePendente = { total: 0, porExpedicao: new Map() };

export function useSaudePendente(ativo = true): SaudePendente {
  const [s, setS] = useState<SaudePendente>(VAZIO);
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; }; }, []);
  const contar = useCallback(async () => {
    if (!ativo) return;
    try {
      const { casos } = await carregarFila(dataSP(new Date()));
      const pend = casos.filter((c) => pendenteMedico(c) && (c.dias ?? 999) <= DIAS_SELO_SAUDE);
      const porExpedicao = new Map<string, number>();
      for (const c of pend) porExpedicao.set(c.exp.id, (porExpedicao.get(c.exp.id) ?? 0) + 1);
      if (vivo.current) setS({ total: pend.length, porExpedicao });
    } catch { /* sem acesso ou rede fora */ }
  }, [ativo]);
  useEffect(() => {
    const t = setTimeout(() => { void contar(); }, 3000);
    const i = setInterval(() => { void contar(); }, 30 * 60 * 1000);
    return () => { clearTimeout(t); clearInterval(i); };
  }, [contar]);
  useAoVivo([{ tabela: "cad_laudos_medicos" }], contar, 2000);
  return s;
}

/** Só o número do selo (compatível com quem já usava). */
export function useContagemSaude(): number {
  return useSaudePendente().total;
}
