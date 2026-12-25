// src/venda/LinkMercadoPagoCard.tsx
// -----------------------------------------------------------------------------
// 24/12/2026 (Everton): pacote, aéreo, passeio e outros — "primeiro a gente envia o link para o cliente
// pagar e depois a gente emite". O link do Mercado Pago fica logo no 1º passo do Card:
//   1. quanto precisa receber + parcelas → quanto cobrar (simulador, sem juros para o cliente);
//   2. o vendedor cria o link no Mercado Pago (app ou site, em "Link de pagamento") com esse valor;
//   3. cola aqui O MESMO link que mandou ao cliente.
// O link é criado à mão porque o criado por sistema (API) paga a tabela do Checkout, bem mais cara.
// A simulação fica guardada neste navegador para já vir pronta no "Lançar venda".
// Rastreio (Everton, 24/12: "toda entrada de pagamento precisa ter alguma venda ligada"): ao salvar, o link é
// conferido no Mercado Pago (tem que ser da conta da Se Tu For); depois o Card consulta se foi pago e, quando
// foi, marca o Card como pago com o nº do pagamento do Mercado Pago — é ele que liga o dinheiro à venda.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Campo, Entrada } from "@/rel/ui";
import { brl } from "./vendaFinal";
import { lerValor, mostrarValor } from "./vendaRegras";
import { simular, textoDaLinha, type TaxaMp } from "./simuladorMp";
import { ehLinkMp, guardarSimulacaoMp, lerSimulacaoMp, lerTaxasMp, verLinkMp, type SituacaoLinkMp } from "./taxasMp";

const PAINEL_MP = "https://www.mercadopago.com.br/";
const pareceMp = (u: string) => /mercadopago\.com|mpago\.(la|li)/i.test(u);
const dataBr = (d: string) => d.split("-").reverse().join("/");
/** Texto gravado no Card quando o pagamento cai: o nº do pagamento é o que liga a entrada à venda. */
export const obsPagoMp = (p: NonNullable<SituacaoLinkMp["pagamento"]>) =>
  `Mercado Pago · pagamento nº ${p.id} · ${p.parcelas}x · pago ${brl(p.valor)} · taxa ${brl(p.taxa)} · líquido ${brl(p.liquido)}`;

export default function LinkMercadoPagoCard({ refCard, valorSugerido, linkAtual, pago, onSalvarLink, onPago }: {
  refCard: string;
  valorSugerido?: number;
  /** Link que já está no Card (o que foi mandado ao cliente). */
  linkAtual?: string | null;
  /** Grava o link no Card (com o texto da simulação para o Financeiro). */
  onSalvarLink: (url: string, obs: string) => Promise<void>;
  /** O Card já está marcado como pago. */
  pago?: boolean;
  /** O Mercado Pago confirmou o pagamento do link → marca o Card como pago. */
  onPago?: (d: { data: string; valor: number; obs: string }) => Promise<void>;
}) {
  const salvo = lerSimulacaoMp(refCard);
  const [taxas, setTaxas] = useState<TaxaMp[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [liquido, setLiquido] = useState(() => mostrarValor(salvo?.liquido ?? (valorSugerido && valorSugerido > 0 ? valorSugerido : null)));
  const [parcelas, setParcelas] = useState(salvo?.parcelas ?? 6);
  const [link, setLink] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [situacao, setSituacao] = useState<SituacaoLinkMp | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [erroLink, setErroLink] = useState<string | null>(null);

  async function conferir(url: string) {
    setConferindo(true); setErroLink(null);
    const r = await verLinkMp(url);
    setConferindo(false);
    if ("link" in r && r.link) {
      setSituacao(r);
      if (r.pagamento?.pago && !pago && onPago) {
        try { await onPago({ data: r.pagamento.data, valor: r.pagamento.valor, obs: obsPagoMp(r.pagamento) }); }
        catch (e) { setErroLink((e as Error).message); }
      }
    } else setErroLink(r.erro ?? "Não consegui conferir o link.");
  }
  // Link já no Card: confere sozinho ao abrir.
  useEffect(() => { if (linkAtual && ehLinkMp(linkAtual)) void conferir(linkAtual); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkAtual]);

  useEffect(() => { void lerTaxasMp().then((r) => (r.taxas ? setTaxas(r.taxas) : setErro(r.erro ?? "Não carregou as taxas."))); }, []);
  const max = taxas?.length ? Math.max(...taxas.map((t) => t.parcelas)) : 12;
  const s = useMemo(() => (taxas ? simular(lerValor(liquido) ?? 0, parcelas, taxas) : null), [taxas, liquido, parcelas]);
  useEffect(() => { if (s) guardarSimulacaoMp(refCard, { liquido: lerValor(liquido) ?? 0, parcelas }); }, [s, refCard, liquido, parcelas]);

  async function salvar() {
    const url = link.trim();
    if (!s || !/^https?:\/\//i.test(url)) return;
    setOcupado(true); setErro(null);
    try {
      // Só entra link da conta da Se Tu For: é o que garante o rastreio do pagamento até a venda.
      const r = await verLinkMp(url);
      if (!("link" in r) || !r.link) throw new Error(r.erro ?? "Não consegui conferir o link no Mercado Pago.");
      const dif = Math.abs(r.link.valor - s.cobrar) > 0.01;
      await onSalvarLink(url, textoDaLinha(s));
      setSituacao(r);
      setOk(dif
        ? `Link salvo, mas atenção: o link está com ${brl(r.link.valor)} e a simulação dá ${brl(s.cobrar)}. Se errou, crie outro link e cole de novo.`
        : "Link conferido no Mercado Pago e salvo no Card. Quando o cliente pagar, o Card marca sozinho.");
      setLink("");
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
      <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Link de cartão · Mercado Pago (sem juros para o cliente)</p>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Preciso receber (líquido)">
          <Entrada inputMode="decimal" placeholder="0,00" value={liquido} onChange={(e) => { setLiquido(e.target.value); setOk(null); }} />
        </Campo>
        <Campo rotulo="Parcelas do cliente">
          <select className="rel-input" value={parcelas} onChange={(e) => { setParcelas(Number(e.target.value)); setOk(null); }} aria-label="Parcelas do cliente">
            {Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? "À vista" : `Até ${n}x`}</option>)}
          </select>
        </Campo>
      </div>
      {!taxas && !erro && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Carregando as taxas…</p>}
      {s && (
        <div className="rounded-lg px-3 py-2 text-[13px] space-y-0.5" style={{ background: "var(--rel-soft)", color: "var(--ink)" }} role="status">
          <p>Cobrar do cliente: <b className="text-[15px]">{brl(s.cobrar)}</b>{s.parcelas > 1 ? <> · <b>{s.parcelas}x de {brl(s.parcela)}</b> sem juros</> : " à vista"}</p>
          <p style={{ color: "var(--ink2)" }}>Taxa Mercado Pago {String(s.taxaPct).replace(".", ",")}%: {brl(s.taxa)} · cai na conta {brl(s.liquido)}, na hora</p>
        </div>
      )}
      {s && (
        <ol className="text-[12.5px] space-y-1 list-decimal pl-5" style={{ color: "var(--ink2)" }}>
          <li>Copie o valor e abra o Mercado Pago (app ou site) → <b>Link de pagamento</b> → criar link de <b>{brl(s.cobrar)}</b>{s.parcelas > 1 ? <>, parcelas <b>até {s.parcelas}x</b></> : null}.</li>
          <li>Mande o link ao cliente e cole aqui embaixo <b>o mesmo link</b>.</li>
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao disabled={!s} onClick={() => { if (s) { void navigator.clipboard?.writeText(mostrarValor(s.cobrar)); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
          {copiado ? "Copiado ✓" : "Copiar valor"}
        </Botao>
        <Botao onClick={() => window.open(PAINEL_MP, "_blank", "noopener")}>Abrir Mercado Pago ↗</Botao>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[220px]">
          <Campo rotulo="Link que você mandou ao cliente">
            <Entrada value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://mpago.la/…" />
          </Campo>
        </div>
        <Botao variante="primario" disabled={ocupado || !s || !/^https?:\/\//i.test(link.trim())} onClick={() => void salvar()}>{ocupado ? "Salvando…" : "Salvar link"}</Botao>
      </div>
      {link.trim() && /^https?:\/\//i.test(link.trim()) && !pareceMp(link) && (
        <p className="text-[12px]" style={{ color: "var(--warn-ink)" }}>Esse link não parece do Mercado Pago. Confira antes de salvar.</p>
      )}
      {linkAtual && (
        <div className="rounded-lg px-3 py-2 text-[12.5px] space-y-1" style={{ border: "1px solid var(--line)" }}>
          <p className="break-all" style={{ color: "var(--ink2)" }}>
            Link no Card: <a href={linkAtual} target="_blank" rel="noreferrer" className="underline" style={{ color: "var(--rel-ink)" }}>{linkAtual}</a>
          </p>
          {situacao?.pagamento?.pago ? (
            <p className="rounded px-2 py-1" style={{ background: "var(--ok-bg)", color: "var(--ink)" }} role="status">
              <b>Pago em {dataBr(situacao.pagamento.data)}</b>: {brl(situacao.pagamento.valor)} em {situacao.pagamento.parcelas}x · taxa {brl(situacao.pagamento.taxa)} · líquido {brl(situacao.pagamento.liquido)} · nº {situacao.pagamento.id}
            </p>
          ) : situacao ? (
            <p style={{ color: "var(--ink2)" }} role="status">
              Link de {brl(situacao.link.valor)}{situacao.link.parcelas_max ? ` até ${situacao.link.parcelas_max}x` : ""} · <b>aguardando o cliente pagar</b>
              {situacao.pagamento && situacao.pagamento.status !== "approved" ? ` (última tentativa: ${situacao.pagamento.status})` : ""}
            </p>
          ) : null}
          {!situacao?.pagamento?.pago && ehLinkMp(linkAtual) && (
            <Botao disabled={conferindo} onClick={() => void conferir(linkAtual)}>{conferindo ? "Conferindo…" : "Ver se o cliente pagou"}</Botao>
          )}
          {erroLink && <Aviso tom="erro">{erroLink}</Aviso>}
        </div>
      )}
      {ok && <Aviso tom="ok">{ok}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
    </div>
  );
}
