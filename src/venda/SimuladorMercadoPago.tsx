// src/venda/SimuladorMercadoPago.tsx — 24/12/2026: na linha "Link de pagamento", para pacote/outros pelo Mercado Pago.
// O vendedor diz quanto precisa receber e em quantas vezes; o simulador mostra quanto cobrar e,
// em "Usar na venda", sobe o valor do item (o cliente paga com o acréscimo), soma a taxa no custo
// e preenche a linha. O link o vendedor cria no Mercado Pago com esse valor, limitado às parcelas.
import { useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Campo, Entrada } from "@/rel/ui";
import { brl } from "./vendaFinal";
import { lerValor, mostrarValor } from "./vendaRegras";
import { simular, textoDaLinha, type Simulacao, type TaxaMp } from "./simuladorMp";
import { lerSimulacaoMp, lerTaxasMp } from "./taxasMp";

export default function SimuladorMercadoPago({ valorDaLinha, onUsar, refSimulacao, registrar }: {
  /** Valor atual da linha: é o líquido sugerido (o que falta receber). */
  valorDaLinha: number;
  /** Aplica na venda. Devolve um erro (texto) quando não deu. */
  onUsar: (s: Simulacao) => string | null;
  /** 24/12: Card onde o vendedor já simulou no 1º passo: começa com aquele líquido e aquelas parcelas. */
  refSimulacao?: string;
  /** 24/12 (Everton: "usa na venda e copiar o quê?"): o cliente JÁ pagou pelo link do Card — aqui só lança o
   *  pagamento na venda (sem "Copiar valor" e sem falar em criar link). */
  registrar?: boolean;
}) {
  const doCard = lerSimulacaoMp(refSimulacao);
  const [taxas, setTaxas] = useState<TaxaMp[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [liquido, setLiquido] = useState(() => mostrarValor(doCard?.liquido ?? (valorDaLinha > 0 ? valorDaLinha : null)));
  const [parcelas, setParcelas] = useState(doCard?.parcelas ?? 6);
  const [feito, setFeito] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => { void lerTaxasMp().then((r) => (r.taxas ? setTaxas(r.taxas) : setErro(r.erro ?? "Não carregou as taxas."))); }, []);
  const max = taxas?.length ? Math.max(...taxas.map((t) => t.parcelas)) : 12;
  const s = useMemo(() => (taxas ? simular(lerValor(liquido) ?? 0, parcelas, taxas) : null), [taxas, liquido, parcelas]);

  function usar() {
    if (!s) return;
    const problema = onUsar(s);
    if (problema) { setErro(problema); setFeito(null); return; }
    setErro(null);
    setFeito(registrar
      ? `Lançado: o cliente pagou ${brl(s.cobrar)} (venda) e a taxa de ${brl(s.taxa)} entrou no custo. Agora coloque o dia em que ele pagou e clique em Confirmar pagamento.`
      : `Pronto: venda em ${brl(s.cobrar)} e taxa de ${brl(s.taxa)} somada ao custo. Se o link ainda não foi mandado, crie no Mercado Pago com ${brl(s.cobrar)}, até ${s.parcelas}x.`);
  }

  return (
    <div className="mt-2 rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)", background: "var(--card2)" }}>
      <p className="text-[13px] font-bold" style={{ color: "var(--ink)" }}>{registrar ? "O que o cliente pagou no link" : "Simulador Mercado Pago (sem juros para o cliente)"}</p>
      {registrar && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Já vem com o que foi simulado no Card. Confira se é o mesmo do link que o cliente pagou.</p>}
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo={registrar ? "Líquido combinado" : "Preciso receber (líquido)"}>
          <Entrada inputMode="decimal" placeholder="0,00" value={liquido} onChange={(e) => { setLiquido(e.target.value); setFeito(null); }} />
        </Campo>
        <Campo rotulo={registrar ? "Parcelas do link" : "Parcelas do cliente"}>
          <select className="rel-input" value={parcelas} onChange={(e) => { setParcelas(Number(e.target.value)); setFeito(null); }} aria-label="Parcelas do cliente">
            {Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === 1 ? "À vista" : `${n}x`}</option>)}
          </select>
        </Campo>
      </div>
      {!taxas && !erro && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Carregando as taxas…</p>}
      {s && (
        <div className="rounded-lg px-3 py-2 text-[13px] space-y-0.5" style={{ background: "var(--rel-soft)", color: "var(--ink)" }} role="status">
          <p>{registrar ? "Cliente pagou" : "Cobrar do cliente"}: <b className="text-[15px]">{brl(s.cobrar)}</b>{s.parcelas > 1 ? <> · <b>{s.parcelas}x de {brl(s.parcela)}</b> sem juros</> : " à vista"}</p>
          <p style={{ color: "var(--ink2)" }}>Taxa Mercado Pago {String(s.taxaPct).replace(".", ",")}%: {brl(s.taxa)} (vira custo) · cai na conta {brl(s.liquido)}, na hora</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Botao variante="primario" disabled={!s} onClick={usar}>{registrar ? "Lançar este pagamento" : "Usar na venda"}</Botao>
        {!registrar && <Botao disabled={!s} onClick={() => { if (s) { void navigator.clipboard?.writeText(mostrarValor(s.cobrar)); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } }}>
          {copiado ? "Copiado ✓" : "Copiar valor"}
        </Botao>}
      </div>
      {feito && <Aviso tom="ok">{feito}</Aviso>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {s && !feito && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>{textoDaLinha(s)}</p>}
    </div>
  );
}
