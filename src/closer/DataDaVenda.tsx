// src/closer/DataDaVenda.tsx — 17/12/2026: a data da venda depois de finalizada (ver, preencher e corrigir).
import { useState } from "react";
import { Botao, Campo, Entrada, Etiqueta } from "@/rel/ui";
import { dataVendaSugerida, diaSp, problemaDataVenda, type CartaoComData } from "./dataVenda";

export function CampoDataVenda({ valor, onValor }: { valor: string; onValor: (dia: string) => void }) {
  return (
    <Campo rotulo="Data da venda realizada *" erro={problemaDataVenda(valor)}
      dica="O dia em que o cliente fechou. É por ela que o Financeiro separa as vendas do mês.">
      <Entrada type="date" value={valor} max={diaSp(Date.now())} required onChange={(e) => onValor(e.target.value)} />
    </Campo>
  );
}

export default function DataDaVenda({ negocio, ocupado, podeEditar, onSalvar }: {
  negocio: CartaoComData; ocupado: boolean; podeEditar: boolean; onSalvar: (dia: string) => void;
}) {
  const [dia, setDia] = useState(() => dataVendaSugerida(negocio));
  const gravada = negocio.data_venda_realizada?.slice(0, 10) ?? null;
  return (
    <section className="rel-card p-4">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <h2 className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>Data da venda</h2>
        <Etiqueta tom={gravada ? "rel" : "aviso"}>{gravada ? gravada.split("-").reverse().join("/") : "Falta confirmar"}</Etiqueta>
      </div>
      {podeEditar && (
        <div className="space-y-2">
          <CampoDataVenda valor={dia} onValor={setDia} />
          <Botao disabled={ocupado || dia === gravada || !!problemaDataVenda(dia)} onClick={() => onSalvar(dia)}>{gravada ? "Corrigir a data" : "Confirmar a data"}</Botao>
        </div>
      )}
    </section>
  );
}
