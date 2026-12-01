// src/fin/receber/VendasReservadas.tsx
// -----------------------------------------------------------------------------
// 30/11: VENDAS RESERVADAS, AINDA SEM CONTAS A RECEBER (fin_vendas_reservadas,
// 0437). A venda "Reservar vaga" já ocupa a vaga e conta no Dashboard, mas as
// parcelas só nascem quando ela é CONSOLIDADA. Aqui o Financeiro vê o que vem
// por aí: cliente, origem, total, os pagamentos previstos e a observação que o
// vendedor deixou pro Financeiro. Só leitura. Some quando não há nenhuma.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { Aviso, Botao, Etiqueta } from "../ui";
import { ROTULO_FORMA } from "@/venda/vendaFinal";
import { AVISO_0437, ROTULO_ORIGEM, vendasReservadasFin, type PagamentoPrevisto, type VendaReservadaFin } from "@/venda/apiExtra";

// 01/12 (0438): Pix entrada, Pix, Crédito, Crédito recorrente, Link de pagamento, Transferência bancária.
const FORMA: Record<string, string> = { ...ROTULO_FORMA };
const brl = (v: number | null | undefined) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBr = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "—");

function textoPagamento(p: PagamentoPrevisto): string {
  const partes = [
    p.forma ? FORMA[p.forma] ?? p.forma : null,
    p.valor != null ? brl(p.valor) : null,
    p.parcelas && p.parcelas > 1 ? `${p.parcelas}x` : null,
    p.data ? `em ${dataBr(p.data)}` : null,
    p.obs || null,
    // 01/12: o que o Financeiro precisa fazer com esta linha.
    p.forma === "link" ? "👉 criar o link de pagamento" : p.forma === "credito_recorrente" ? "👉 cadastrar a recorrência no cartão" : null,
  ].filter(Boolean);
  return partes.join(" · ") || "—";
}

export default function VendasReservadas({ versao = 0 }: { versao?: number }) {
  const [lista, setLista] = useState<VendaReservadaFin[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(true);

  useEffect(() => {
    let vivo = true;
    vendasReservadasFin()
      .then((l) => { if (vivo) { setLista(l); setErro(null); } })
      .catch((e) => { if (vivo) { setLista([]); setErro(e instanceof Error ? e.message : "Não carregou."); } });
    return () => { vivo = false; };
  }, [versao]);

  if (lista === null) return null;
  if (erro) return <Aviso tom={erro === AVISO_0437 ? "aviso" : "erro"}>Vendas reservadas: {erro}</Aviso>;
  if (!lista.length) return null;
  const total = lista.reduce((s, v) => s + v.total, 0);

  return (
    <section className="rel-card p-4 space-y-3" aria-label="Vendas reservadas, ainda sem contas a receber">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>
          Vendas reservadas (ainda sem contas a receber) <span style={{ color: "var(--ink3)" }}>· {lista.length} · {brl(total)}</span>
        </h2>
        <Botao variante="fantasma" onClick={() => setAberto((x) => !x)}>{aberto ? "Recolher" : "Abrir"}</Botao>
      </div>
      {aberto && <>
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
          A vaga já está garantida, mas as parcelas só aparecem aqui embaixo quando a venda for consolidada. Use para se preparar: o que cada cliente combinou pagar e o recado de quem vendeu.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]" style={{ color: "var(--ink)" }}>
            <thead>
              <tr className="text-left text-[12px]" style={{ color: "var(--ink3)" }}>
                <th className="px-3 py-2 font-semibold">Reservada em</th>
                <th className="px-3 py-2 font-semibold">Cliente</th>
                <th className="px-3 py-2 font-semibold">Origem</th>
                <th className="px-3 py-2 font-semibold text-right">Total</th>
                <th className="px-3 py-2 font-semibold">Pagamentos previstos</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((v) => (
                <tr key={v.venda_id} className="border-t align-top" style={{ borderColor: "var(--line)" }}>
                  <td className="px-3 py-2 whitespace-nowrap">{dataBr(v.reservada_em)}</td>
                  <td className="px-3 py-2">
                    <span className="font-semibold">{v.cliente_nome ?? "—"}</span>
                    {v.expedicao && <span className="block text-[11px]" style={{ color: "var(--ink3)" }}>{v.expedicao}</span>}
                    {v.obs_financeiro && <span className="block text-[12px] mt-0.5" style={{ color: "var(--ink2)" }}>Recado pro Financeiro: {v.obs_financeiro}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap"><Etiqueta>{ROTULO_ORIGEM[v.origem] ?? v.origem}</Etiqueta></td>
                  <td className="px-3 py-2 text-right whitespace-nowrap font-semibold">{brl(v.total)}</td>
                  <td className="px-3 py-2">
                    {v.pagamentos.length
                      ? v.pagamentos.map((p, k) => <span key={k} className="block">{textoPagamento(p)}</span>)
                      : <span style={{ color: "var(--ink3)" }}>não informado</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>}
    </section>
  );
}
