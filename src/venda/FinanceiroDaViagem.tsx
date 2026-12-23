// 23/12/2026 (Everton): aba "Financeiro" da viagem — o time vê a SITUAÇÃO DO CLIENTE nos pagamentos
// (pagou só a entrada? quitou? quanto falta no recorrente?) sem pedir ao financeiro. Só vendas lançadas
// pelo Agente Pro. Nada de conta, banco, saldo ou extrato: só o que o cliente pagou e o que falta.
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Aviso } from "@/rel/ui";
import { brl } from "./vendaFinal";
import { codigoDaVenda } from "./codigoVenda";
import { situacaoDaVenda, type SituacaoParcela, type SituacaoVenda } from "./vendaReceber";

const STATUS: Record<NonNullable<SituacaoVenda["status"]>, { t: string; cor: string; fundo: string }> = {
  quitado: { t: "Quitado", cor: "#15803D", fundo: "#E7F6EC" },
  entrada_paga: { t: "Pagou parte · tem parcelas a vencer", cor: "#1D4ED8", fundo: "#E8EFFE" },
  em_aberto: { t: "Nada pago ainda", cor: "#92400E", fundo: "#FEF3C7" },
  em_atraso: { t: "Tem parcela em atraso", cor: "#B91C1C", fundo: "#FEE2E2" },
  sem_pagamento: { t: "Sem pagamento lançado", cor: "#475569", fundo: "#F1F5F9" },
};
const PARC: Record<SituacaoParcela, { t: string; cor: string }> = {
  pago: { t: "Pago", cor: "#15803D" }, aberto: { t: "A vencer", cor: "#475569" }, atrasado: { t: "Em atraso", cor: "#B91C1C" },
};
const dia = (d: string) => d.split("-").reverse().join("/");

interface VendaDaViagem { id: string; estado: string; negocio_id: string | null; criado_em: string }

export default function FinanceiroDaViagem({ viagemId }: { viagemId: string }) {
  const [vendas, setVendas] = useState<VendaDaViagem[] | null>(null);
  const [sit, setSit] = useState<Record<string, SituacaoVenda>>({});
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    (async () => {
      // a venda pode estar ligada à viagem direto ou pelos itens
      const [a, b] = await Promise.all([
        supabase.from("qs_vendas").select("id,estado,negocio_id,criado_em").eq("viagem_id", viagemId),
        supabase.from("qs_venda_itens").select("venda_id").eq("viagem_id", viagemId).not("venda_id", "is", null),
      ]);
      if (a.error) throw new Error(a.error.message);
      const extras = [...new Set(((b.data ?? []) as { venda_id: string }[]).map((x) => x.venda_id))].filter((id) => !(a.data ?? []).some((v) => v.id === id));
      const c = extras.length ? await supabase.from("qs_vendas").select("id,estado,negocio_id,criado_em").in("id", extras) : { data: [] };
      const lista = [...(a.data ?? []), ...(c.data ?? [])].filter((v) => v.estado === "reservada" || v.estado === "consolidada") as VendaDaViagem[];
      if (!vivo) return;
      setVendas(lista);
      const res = await Promise.all(lista.map(async (v) => [v.id, await situacaoDaVenda(v.id)] as const));
      if (vivo) setSit(Object.fromEntries(res));
    })().catch((e) => vivo && (setVendas([]), setErro((e as Error).message)));
    return () => { vivo = false; };
  }, [viagemId]);

  if (erro) return <Aviso tom="erro">{erro}</Aviso>;
  if (vendas === null) return <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando a situação dos pagamentos…</p>;
  if (!vendas.length) return <Aviso tom="aviso">Esta viagem não tem venda lançada pelo Agente Pro. Vendas antigas: consulte o financeiro.</Aviso>;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[12.5px] m-0" style={{ color: "var(--ink3)" }}>
        Situação do cliente nos pagamentos, atualizada sozinha: Pix pela conciliação, cartão Pagar.me pago = quitado, recorrente Asaas pelos meses pagos.
      </p>
      {vendas.map((v) => {
        const s = sit[v.id];
        if (!s) return <div key={v.id} className="rel-card p-4 text-[13px]" style={{ color: "var(--ink3)" }}>Venda {codigoDaVenda(v.negocio_id ?? v.id)} · consultando…</div>;
        if (s.erro) return <Aviso key={v.id} tom="aviso">Venda {codigoDaVenda(v.negocio_id ?? v.id)}: {s.erro}</Aviso>;
        if (!s.acompanhado) return <Aviso key={v.id} tom="aviso">Venda {codigoDaVenda(v.negocio_id ?? v.id)} ainda não está no acompanhamento automático (venda anterior ou ainda não lançada no Financeiro). Consulte o financeiro.</Aviso>;
        const st = STATUS[s.status ?? "sem_pagamento"];
        return (
          <section key={v.id} className="rel-card p-4">
            <div className="flex flex-wrap items-center gap-3 mb-3">
              <b className="text-[14px]" style={{ color: "var(--ink)" }}>Venda {codigoDaVenda(v.negocio_id ?? v.id)}</b>
              <span className="text-[12.5px] font-semibold px-2 py-0.5 rounded-full" style={{ color: st.cor, background: st.fundo }}>{st.t}</span>
              <span className="flex-1" />
              <span className="text-[13px]" style={{ color: "var(--ink2)" }}>Total <b>{brl(s.total ?? 0)}</b> · Pago <b style={{ color: "#15803D" }}>{brl(s.pago ?? 0)}</b> · Falta <b>{brl(s.aberto ?? 0)}</b>{(s.atrasado ?? 0) > 0 && <> · <b style={{ color: "#B91C1C" }}>{brl(s.atrasado ?? 0)} em atraso</b></>}</span>
            </div>
            {(s.linhas ?? []).map((l, i) => (
              <div key={i} className="mb-3">
                <p className="text-[13px] font-semibold mb-1" style={{ color: "var(--ink)" }}>{l.forma}{l.pessoa ? ` · ${l.pessoa}` : ""} · {brl(l.total)}{l.parcelas.length > 1 ? ` em ${l.parcelas.length}x` : ""}</p>
                <table className="w-full text-[12.5px]" style={{ borderCollapse: "collapse" }}>
                  <tbody>
                    {l.parcelas.map((p) => (
                      <tr key={p.n} style={{ borderTop: "1px solid var(--line)" }}>
                        <td className="py-1 pr-2" style={{ width: 60, color: "var(--ink3)" }}>{l.parcelas.length > 1 ? `${p.n}/${l.parcelas.length}` : "única"}</td>
                        <td className="py-1 pr-2" style={{ width: 110 }}>{dia(p.vencimento)}</td>
                        <td className="py-1 pr-2 text-right" style={{ width: 120 }}>{brl(p.valor)}</td>
                        <td className="py-1 pl-3 font-semibold" style={{ color: PARC[p.situacao].cor }}>{PARC[p.situacao].t}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
