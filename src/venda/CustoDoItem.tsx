// 23/12/2026 (Everton/Milena): custo de cada item da venda (pacote, outros, aéreo…) → lucro e margem.
// "valor da venda 50 mil, valor de custo 40 mil, e aí o lucro… e qual que é a margem" + observação
// para detalhar os custos (hotel, aéreo, passeio). O custo vai em qs_venda_itens.custo; o detalhe em dados.custo_obs.
import { useState } from "react";
import { lerValor, mostrarValor } from "./vendaRegras";
import { brl } from "@/closer/lib";

export const margemTxt = (valor: number, custo: number) => (valor > 0 ? `${((valor - custo) / valor * 100).toFixed(1).replace(".", ",")}%` : "—");

/** Item que precisa de custo para consolidar: tudo menos a expedição (custo da expedição é da operação). */
export const pedeCusto = (i: { tipo: string; valor: number | null }) => i.tipo !== "expedicao" && (i.valor ?? 0) > 0;

export default function CustoDoItem({ valor, custo, obs, onCusto, onObs }: {
  valor: number | null; custo: number | null; obs: string;
  onCusto: (c: number | null) => void; onObs: (t: string) => void;
}) {
  const [txt, setTxt] = useState(mostrarValor(custo));
  const [verObs, setVerObs] = useState(!!obs);
  const v = valor ?? 0;
  const temCusto = custo != null;
  const lucro = temCusto ? v - custo : null;
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr] gap-3 items-end">
        <label className="grid gap-1">
          <span className="text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>Custo (R$) *</span>
          <input className="rel-input" inputMode="decimal" placeholder="R$ 0,00" aria-label="Custo do item" value={txt}
            onChange={(e) => { setTxt(e.target.value); onCusto(lerValor(e.target.value)); }} />
        </label>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] pb-2" style={{ color: "var(--ink2)" }}>
          <span>Venda <b style={{ color: "var(--ink)" }}>{brl(v)}</b></span>
          <span>Lucro <b style={{ color: lucro == null ? "var(--ink3)" : lucro < 0 ? "var(--err-ink)" : "var(--green, #15803D)" }}>{lucro == null ? "—" : brl(lucro)}</b></span>
          <span>Margem <b style={{ color: lucro == null ? "var(--ink3)" : lucro < 0 ? "var(--err-ink)" : "var(--ink)" }}>{temCusto ? margemTxt(v, custo) : "—"}</b></span>
          {!verObs && <button type="button" className="underline text-[12.5px]" style={{ color: "var(--rel-ink)" }} onClick={() => setVerObs(true)}>+ detalhar os custos</button>}
        </div>
      </div>
      {verObs && (
        <label className="grid gap-1">
          <span className="text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>Custos detalhados (opcional)</span>
          <textarea className="rel-input" rows={3} placeholder={"Ex.: Hotel R$ 18.000 (fornecedor X) · Aéreo R$ 15.000 · Passeios R$ 7.000"}
            value={obs} onChange={(e) => onObs(e.target.value)} />
        </label>
      )}
    </div>
  );
}

/** Resumo da venda: total vendido × custo × lucro × margem (só dos itens com custo). */
export function ResumoCusto({ itens }: { itens: { tipo: string; valor: number | null; custo: number | null }[] }) {
  const comCusto = itens.filter((i) => i.tipo !== "expedicao");
  if (!comCusto.length) return null;
  const venda = comCusto.reduce((s, i) => s + (i.valor ?? 0), 0);
  const custo = comCusto.reduce((s, i) => s + (i.custo ?? 0), 0);
  const faltam = comCusto.filter(pedeCusto).filter((i) => i.custo == null).length;
  const lucro = venda - custo;
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] mt-2 pt-2 border-t" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}>
      <span>Custo total <b style={{ color: "var(--ink)" }}>{brl(custo)}</b></span>
      <span>Lucro <b style={{ color: lucro < 0 ? "var(--err-ink)" : "var(--green, #15803D)" }}>{brl(lucro)}</b></span>
      <span>Margem <b style={{ color: "var(--ink)" }}>{margemTxt(venda, custo)}</b></span>
      {faltam > 0 && <span style={{ color: "var(--warn-ink)" }}>Falta o custo de {faltam} item(ns)</span>}
    </div>
  );
}
