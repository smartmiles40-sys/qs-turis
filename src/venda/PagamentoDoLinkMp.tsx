// src/venda/PagamentoDoLinkMp.tsx
// -----------------------------------------------------------------------------
// 24/12/2026 (Everton): "toda entrada de pagamento precisa ter alguma venda ligada".
// No "Registrar o pagamento", o 1º pagamento de pacote/aéreo/passeio/outros vem do link do Mercado Pago
// que está no Card: busca o pagamento real (valor, parcelas, taxa, líquido, dia) e lança com o nº do
// pagamento no texto da linha — é esse nº que o Financeiro usa para ligar o dinheiro do Mercado Pago à venda.
// Sem link no Card ou sem pagamento ainda, mostra o aviso e o simulador (children) como reserva.
// -----------------------------------------------------------------------------
import { useEffect, useState, type ReactNode } from "react";
import { Aviso, Botao } from "@/rel/ui";
import { brl } from "./vendaFinal";
import type { Simulacao } from "./simuladorMp";
import { ehLinkMp, verLinkMp, type SituacaoLinkMp } from "./taxasMp";

const dataBr = (d: string) => d.split("-").reverse().join("/");

/** O pagamento real do Mercado Pago no formato da simulação (o resto da venda já sabe usar). */
export function simulacaoDoPagamento(p: NonNullable<SituacaoLinkMp["pagamento"]>): Simulacao {
  const parcelas = Math.max(1, p.parcelas || 1);
  return {
    parcelas,
    taxaPct: p.valor > 0 ? Math.round((p.taxa / p.valor) * 10000) / 100 : 0,
    cobrar: p.valor,
    parcela: Math.round((p.valor / parcelas) * 100) / 100,
    taxa: p.taxa,
    liquido: p.liquido,
  };
}

export default function PagamentoDoLinkMp({ link, lancado, onLancar, children }: {
  link: string | null | undefined;
  /** A linha do 1º pagamento já tem este pagamento (nº no texto). */
  lancado?: boolean;
  onLancar: (sim: Simulacao, d: { id: number; data: string }) => string | null;
  /** Reserva: simulador manual, quando não há link no Card ou o cliente ainda não pagou. */
  children?: ReactNode;
}) {
  const [sit, setSit] = useState<SituacaoLinkMp | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [ok, setOk] = useState(false);
  const [manual, setManual] = useState(false);
  const temLink = !!link && ehLinkMp(link);

  async function buscar() {
    if (!link) return;
    setBuscando(true); setErro(null);
    const r = await verLinkMp(link);
    setBuscando(false);
    if ("link" in r && r.link) setSit(r); else setErro(r.erro ?? "Não consegui ler o link no Mercado Pago.");
  }
  useEffect(() => { if (temLink) void buscar(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link]);

  const p = sit?.pagamento?.pago ? sit.pagamento : null;

  if (!temLink) {
    return (
      <div className="space-y-2">
        <Aviso tom="aviso">Este Card não tem link do Mercado Pago. O certo é gerar o link no 1º passo do Card, mandar ao cliente e lançar quando ele pagar — assim o pagamento fica ligado à venda.</Aviso>
        {children}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-[12.5px] break-all" style={{ color: "var(--ink2)" }}>
        Link do Card: <a href={link!} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--rel-ink)" }}>{link}</a>
      </p>
      {buscando && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Buscando o pagamento no Mercado Pago…</p>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {p && (
        <div className="rounded-lg px-3 py-2 text-[13px] space-y-0.5" style={{ background: "var(--ok-bg)", color: "var(--ink)" }} role="status">
          <p><b>Cliente pagou em {dataBr(p.data)}</b>: <b className="text-[15px]">{brl(p.valor)}</b>{p.parcelas > 1 ? ` em ${p.parcelas}x` : " à vista"}</p>
          <p style={{ color: "var(--ink2)" }}>Taxa Mercado Pago {brl(p.taxa)} (vira custo) · líquido {brl(p.liquido)} · pagamento nº {p.id}</p>
        </div>
      )}
      {p && (
        <Botao variante="primario" disabled={lancado} onClick={() => {
          const e = onLancar(simulacaoDoPagamento(p), { id: p.id, data: p.data });
          setErro(e); setOk(!e);
        }}>{lancado ? "Pagamento lançado ✓" : "Lançar este pagamento"}</Botao>
      )}
      {ok && <Aviso tom="ok">Pagamento lançado com o nº do Mercado Pago. O custo da venda já inclui a taxa.</Aviso>}
      {sit && !p && (
        <>
          <Aviso tom="aviso">O link ({brl(sit.link.valor)}) ainda não foi pago. Só lance a venda depois que o cliente pagar.</Aviso>
          <Botao disabled={buscando} onClick={() => void buscar()}>{buscando ? "Buscando…" : "Buscar de novo"}</Botao>
        </>
      )}
      {(erro || (sit && !p)) && children && (
        manual ? children : <button type="button" className="text-[12px] underline" style={{ color: "var(--ink3)" }} onClick={() => setManual(true)}>Lançar à mão (sem o Mercado Pago confirmar)</button>
      )}
    </div>
  );
}
