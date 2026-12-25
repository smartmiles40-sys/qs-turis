// src/venda/PagamentoDoLinkMp.tsx
// -----------------------------------------------------------------------------
// 24/12/2026 (Everton): "toda entrada de pagamento precisa ter alguma venda ligada" e "o que precisa apenas
// é que o link seja colado ali para, assim que o cliente pagar, a API retornar que foi pago".
// Sem cálculo: o vendedor cria o link no Mercado Pago, cola aqui; o sistema lê o pagamento real
// (valor, parcelas, taxa, líquido, dia) e lança com o nº do pagamento — é ele que liga o dinheiro à venda.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { Aviso, Botao, Campo, Entrada } from "@/rel/ui";
import { brl } from "./vendaFinal";
import type { Simulacao } from "./simuladorMp";
import { ehLinkMp, verLinkMp, type SituacaoLinkMp } from "./taxasMp";

export const PAINEL_MP = "https://www.mercadopago.com.br/";
export const dataBr = (d: string) => d.split("-").reverse().join("/");

/** O pagamento real do Mercado Pago no formato que o resto da venda já usa. */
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

/** Campo do link + abrir Mercado Pago + situação do pagamento. Usado no Card e na venda. */
export function useLinkMp(inicial: string | null | undefined) {
  const [link, setLink] = useState<string | null>(inicial && ehLinkMp(inicial) ? inicial : null);
  const [sit, setSit] = useState<SituacaoLinkMp | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [buscando, setBuscando] = useState(false);
  async function buscar(url: string): Promise<SituacaoLinkMp | null> {
    setBuscando(true); setErro(null);
    const r = await verLinkMp(url);
    setBuscando(false);
    if ("link" in r && r.link) { setSit(r); setLink(url); return r; }
    setErro(r.erro ?? "Não consegui ler o link no Mercado Pago.");
    return null;
  }
  useEffect(() => { if (inicial && ehLinkMp(inicial)) { setLink(inicial); void buscar(inicial); } // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inicial]);
  return { link, setLink, sit, setSit, erro, setErro, buscando, buscar };
}

export function ColarLinkMp({ onColar, ocupado, rotulo = "Link do Mercado Pago que você mandou ao cliente" }: { onColar: (url: string) => void | Promise<void>; ocupado?: boolean; rotulo?: string }) {
  const [url, setUrl] = useState("");
  const u = url.trim();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[220px]">
          <Campo rotulo={rotulo}>
            <Entrada value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mpago.la/…" />
          </Campo>
        </div>
        <Botao variante="primario" disabled={ocupado || !ehLinkMp(u)} onClick={() => void onColar(u)}>{ocupado ? "Salvando…" : "Salvar link"}</Botao>
        <Botao onClick={() => window.open(PAINEL_MP, "_blank", "noopener")}>Abrir Mercado Pago ↗</Botao>
      </div>
      {u && !ehLinkMp(u) && <p className="text-[12px]" style={{ color: "var(--warn-ink)" }}>Esse link não é do Mercado Pago (mpago.la ou mercadopago.com.br).</p>}
    </div>
  );
}

export function SituacaoMp({ link, sit, buscando, onBuscar, onTrocar }: { link: string; sit: SituacaoLinkMp | null; buscando: boolean; onBuscar: () => void; onTrocar?: () => void }) {
  const p = sit?.pagamento?.pago ? sit.pagamento : null;
  return (
    <div className="space-y-2">
      <p className="text-[12.5px] break-all" style={{ color: "var(--ink2)" }}>
        Link: <a href={link} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--rel-ink)" }}>{link}</a>
        {onTrocar && <> · <button type="button" className="underline" style={{ color: "var(--ink3)" }} onClick={onTrocar}>trocar</button></>}
      </p>
      {buscando && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Buscando no Mercado Pago…</p>}
      {p ? (
        <div className="rounded-lg px-3 py-2 text-[13px] space-y-0.5" style={{ background: "var(--ok-bg)", color: "var(--ink)" }} role="status">
          <p><b>Pago em {dataBr(p.data)}</b>: <b className="text-[15px]">{brl(p.valor)}</b>{p.parcelas > 1 ? ` em ${p.parcelas}x` : " à vista"}</p>
          <p style={{ color: "var(--ink2)" }}>Taxa Mercado Pago {brl(p.taxa)} (vira custo) · líquido {brl(p.liquido)} · pagamento nº {p.id}</p>
        </div>
      ) : sit ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[13px]" style={{ color: "var(--ink2)" }} role="status">
            Link de {brl(sit.link.valor)}{sit.link.parcelas_max ? ` até ${sit.link.parcelas_max}x` : ""} · <b>aguardando o cliente pagar</b>
            {sit.pagamento && sit.pagamento.status !== "approved" ? ` (última tentativa: ${sit.pagamento.status})` : ""}
          </p>
          <Botao disabled={buscando} onClick={onBuscar}>{buscando ? "Conferindo…" : "Ver se o cliente pagou"}</Botao>
        </div>
      ) : null}
    </div>
  );
}

/** No lançamento da venda: lê o pagamento do link e lança com o nº do Mercado Pago. */
export default function PagamentoDoLinkMp({ link: inicial, lancado, onLancar, onSalvarLink }: {
  link: string | null | undefined;
  /** A linha já tem este pagamento (nº no texto). */
  lancado?: boolean;
  onLancar: (sim: Simulacao, d: { id: number; data: string }) => string | null;
  /** Grava no Card o link colado aqui (quando a venda tem Card). */
  onSalvarLink?: (url: string) => Promise<void>;
}) {
  const mp = useLinkMp(inicial);
  const [trocando, setTrocando] = useState(false);
  const [ok, setOk] = useState(false);
  const p = mp.sit?.pagamento?.pago ? mp.sit.pagamento : null;

  // 24/12 (Everton): "tem que ser automático" → pagou, lança sozinho (valor, parcelas, dia, taxa no custo, nº).
  const [tentado, setTentado] = useState<number | null>(null);
  useEffect(() => {
    if (!p || lancado || trocando || tentado === p.id) return;
    setTentado(p.id);
    const e = onLancar(simulacaoDoPagamento(p), { id: p.id, data: p.data });
    mp.setErro(e); setOk(!e);
  }, [p, lancado, trocando, tentado, onLancar, mp]);

  // Grava no Card primeiro (o link fica registrado mesmo se o Mercado Pago demorar), confere depois.
  async function colar(url: string) {
    if (onSalvarLink) { try { await onSalvarLink(url); } catch (e) { mp.setErro((e as Error).message); return; } }
    mp.setLink(url); setTrocando(false);
    await mp.buscar(url);
  }

  return (
    <div className="space-y-2">
      {!mp.link || trocando ? <ColarLinkMp onColar={colar} ocupado={mp.buscando} /> : (
        <SituacaoMp link={mp.link} sit={mp.sit} buscando={mp.buscando} onBuscar={() => void mp.buscar(mp.link!)} onTrocar={() => setTrocando(true)} />
      )}
      {mp.erro && <Aviso tom="erro">{mp.erro}</Aviso>}
      {p && mp.erro && !lancado && <Botao onClick={() => setTentado(null)}>Lançar de novo</Botao>}
      {(ok || lancado) && p && !trocando && <Aviso tom="ok">Pagamento lançado sozinho com o nº do Mercado Pago. A taxa entrou no custo da venda.</Aviso>}
      {mp.sit && !p && !trocando && <Aviso tom="aviso">O cliente ainda não pagou este link. Lance depois que ele pagar.</Aviso>}
    </div>
  );
}
