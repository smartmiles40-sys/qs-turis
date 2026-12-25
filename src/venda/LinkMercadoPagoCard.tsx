// src/venda/LinkMercadoPagoCard.tsx
// -----------------------------------------------------------------------------
// 24/12/2026 (Everton): pacote, aéreo, passeio e outros — "primeiro a gente envia o link para o cliente
// pagar e depois a gente emite". No 1º passo do Card: abrir o Mercado Pago, criar o link, colar aqui.
// Sem cálculo (o Mercado Pago já faz na plataforma). Ao colar, o link é conferido (tem que ser da conta da
// Se Tu For); quando o cliente paga, o Card marca pago sozinho com o nº do pagamento do Mercado Pago —
// é ele que liga o dinheiro à venda ("toda entrada de pagamento precisa ter alguma venda ligada").
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { Aviso } from "@/rel/ui";
import { brl } from "./vendaFinal";
import type { SituacaoLinkMp } from "./taxasMp";
import { ColarLinkMp, SituacaoMp, useLinkMp } from "./PagamentoDoLinkMp";

/** Texto gravado no Card quando o pagamento cai: o nº do pagamento liga a entrada à venda. */
export const obsPagoMp = (p: NonNullable<SituacaoLinkMp["pagamento"]>) =>
  `Mercado Pago · pagamento nº ${p.id} · ${p.parcelas}x · pago ${brl(p.valor)} · taxa ${brl(p.taxa)} · líquido ${brl(p.liquido)}`;

export default function LinkMercadoPagoCard({ linkAtual, pago, onSalvarLink, onPago }: {
  linkAtual?: string | null;
  pago?: boolean;
  onSalvarLink: (url: string, obs: string) => Promise<void>;
  onPago?: (d: { data: string; valor: number; obs: string }) => Promise<void>;
}) {
  const mp = useLinkMp(linkAtual);
  const [trocando, setTrocando] = useState(false);
  const [marcado, setMarcado] = useState(false);

  // Pagou → marca o Card como pago (uma vez).
  const pg = mp.sit?.pagamento?.pago ? mp.sit.pagamento : null;
  useEffect(() => {
    if (!pg || pago || marcado || !onPago) return;
    setMarcado(true);
    void onPago({ data: pg.data, valor: pg.valor, obs: obsPagoMp(pg) }).catch((e: Error) => { mp.setErro(e.message); setMarcado(false); });
  }, [pg, pago, marcado, onPago, mp]);

  // 24/12 (Everton): "assim que o vendedor salva, tem que ficar registrado o link" → grava primeiro, confere depois.
  async function colar(url: string) {
    try { await onSalvarLink(url, "Link Mercado Pago colado no Card"); }
    catch (e) { mp.setErro((e as Error).message); return; }
    mp.setLink(url); setTrocando(false);
    await mp.buscar(url);
  }

  return (
    <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
      <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Link de cartão · Mercado Pago</p>
      {!mp.link || trocando ? (
        <>
          <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
            Abra o Mercado Pago → <b>Link de pagamento</b> → crie o link com o valor da venda, mande ao cliente e cole aqui <b>o mesmo link</b>.
            Quando o cliente pagar, o Card marca sozinho.
          </p>
          <ColarLinkMp onColar={colar} ocupado={mp.buscando} />
        </>
      ) : (
        <SituacaoMp link={mp.link} sit={mp.sit} buscando={mp.buscando} onBuscar={() => void mp.buscar(mp.link!)} onTrocar={pago ? undefined : () => setTrocando(true)} />
      )}
      {mp.erro && <Aviso tom="erro">{mp.erro}</Aviso>}
    </div>
  );
}
