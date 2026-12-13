// src/venda/PagamentoLinhas.tsx
// -----------------------------------------------------------------------------
// PAGAMENTO EM LINHAS (sprint final, 11/11/2026 — docs/SUBIR-VENDA-FINAL.md):
// cada linha = forma, valor, data e nº de parcelas. Embaixo, "Soma R$ X = Total
// R$ Y ✓" ou a diferença em vermelho. Regras puras: ./vendaFinal.
//
// 01/12 (Bruno): só 6 formas — Pix entrada, Pix, Crédito, Crédito recorrente, Link de
// pagamento, Transferência bancária — em BOTÕES à vista (o select escondia). "Outra forma
// de pagamento" virou botão grande (o link de texto ninguém via). Tudo isto vai pro
// Financeiro (Vendas reservadas / contas a receber), com o que cada forma pede.
// -----------------------------------------------------------------------------
import { useEffect } from "react";
import { Botao, Campo, Entrada } from "@/rel/ui";
import {
  AJUDA_FORMA, FORMAS_LINHA, ROTULO_FORMA, brl, conferirPagamento, formaLegada, linhaVazia, problemaDaLinha,
  type FormaNova, type LinhaPagamento,
} from "./vendaFinal";
import { lerValor } from "./vendaRegras";
import GerarPixVenda, { type ContextoPix } from "./GerarPixVenda";

export default function PagamentoLinhas({ linhas, total, onLinhas, pix }: {
  linhas: LinhaPagamento[];
  total: number;
  onLinhas: (l: LinhaPagamento[]) => void;
  /** 13/12: com isto, toda linha de Pix ganha o "Gerar Pix" (QR + copia e cola, Conta Simples). */
  pix?: ContextoPix;
}) {
  const lista = linhas.length ? linhas : [linhaVazia()];
  const c = conferirPagamento(lista, total);
  const mudar = (chave: string, p: Partial<LinhaPagamento>) => onLinhas(lista.map((l) => (l.chave === chave ? { ...l, ...p } : l)));
  const tirar = (chave: string) => onLinhas(lista.length > 1 ? lista.filter((l) => l.chave !== chave) : [linhaVazia()]);
  // 26/11: a 1ª linha já nasce com o total da venda (antes vinha vazia); o vendedor só
  // escolhe a forma e a data — ou ajusta o valor e adiciona as outras linhas.
  const unicaVazia = lista.length === 1 && !lista[0].valor.trim();
  useEffect(() => {
    if (unicaVazia && total > 0) onLinhas([{ ...lista[0], valor: String(Math.round(total * 100) / 100).replace(".", ",") }]);
  }, [unicaVazia, total]); // eslint-disable-line react-hooks/exhaustive-deps
  // Nova linha já vem com o que falta pra fechar o total (a pessoa só ajusta).
  const adicionar = () => onLinhas([...lista, { ...linhaVazia(), valor: c.diferenca > 0 ? String(c.diferenca).replace(".", ",") : "" }]);
  const escolher = (chave: string, f: FormaNova) => mudar(chave, f === "pix_entrada" ? { forma: f, parcelas: "1" } : { forma: f });

  return (
    <div className="space-y-3">
      {lista.map((l, n) => {
        const prob = problemaDaLinha(l, n + 1);
        const entrada = l.forma === "pix_entrada";
        return (
          <div key={l.chave} className="rounded-xl p-3" style={{ border: `1px solid ${prob ? "var(--red, #dc2626)" : "var(--line)"}` }}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[13px] font-bold flex-1" style={{ color: "var(--ink)" }}>Pagamento {n + 1}</span>
              {(lista.length > 1 || l.valor || l.forma) && <Botao variante="fantasma" onClick={() => tirar(l.chave)}>Tirar</Botao>}
            </div>
            <div role="radiogroup" aria-label={`Forma do pagamento ${n + 1}`} className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mb-2">
              {(Object.keys(FORMAS_LINHA) as FormaNova[]).map((f) => {
                const on = l.forma === f;
                return (
                  <button key={f} type="button" role="radio" aria-checked={on} onClick={() => escolher(l.chave, f)}
                    className="rounded-lg px-2.5 py-2 text-[13px] font-semibold text-left transition-colors"
                    style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)", color: "var(--ink)" }}>
                    {on && <span aria-hidden>✓ </span>}{FORMAS_LINHA[f]}
                  </button>
                );
              })}
            </div>
            {l.forma && formaLegada(l.forma) && (
              <p className="text-[12px] mb-2" style={{ color: "var(--err-ink)" }}>Estava como "{ROTULO_FORMA[l.forma]}" — escolha uma das formas acima.</p>
            )}
            {l.forma && !formaLegada(l.forma) && (
              <p className="text-[12px] mb-2" style={{ color: "var(--ink3)" }}>{AJUDA_FORMA[l.forma]}</p>
            )}
            <div className={`grid gap-2 ${entrada ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3"}`}>
              <Campo rotulo="Valor (R$)">
                <Entrada inputMode="decimal" placeholder="0,00" value={l.valor} onChange={(e) => mudar(l.chave, { valor: e.target.value })} />
              </Campo>
              <Campo rotulo={entrada ? "Data da entrada" : Number(l.parcelas) > 1 ? "1ª parcela em" : "Data"}>
                <Entrada type="date" value={l.data} onChange={(e) => mudar(l.chave, { data: e.target.value })} />
              </Campo>
              {!entrada && (
                <Campo rotulo="Parcelas">
                  <Entrada type="number" min={1} max={48} value={l.parcelas} onChange={(e) => mudar(l.chave, { parcelas: e.target.value })} />
                </Campo>
              )}
              <div className={entrada ? "col-span-2" : "col-span-2 sm:col-span-3"}>
                <Entrada value={l.obs} placeholder="Detalhe pro Financeiro (opcional): ex.: cartão da mãe, sinal já caiu" aria-label={`Detalhe do pagamento ${n + 1}`}
                  onChange={(e) => mudar(l.chave, { obs: e.target.value })} />
              </div>
            </div>
            {pix && (l.forma === "pix" || l.forma === "pix_entrada") && (
              <div className="mt-2">
                <GerarPixVenda valor={lerValor(l.valor) ?? 0} contexto={pix} descricao={`Pagamento ${n + 1}`}
                  onRecebido={(dia) => { if (!l.data) mudar(l.chave, { data: dia }); }} />
              </div>
            )}
            {prob && <p className="text-[12px] mt-1.5" style={{ color: "var(--err-ink)" }}>{prob}</p>}
          </div>
        );
      })}
      <button type="button" onClick={adicionar}
        className="w-full rounded-xl py-3 text-[14px] font-bold transition-colors"
        style={{ border: "2px dashed var(--rel)", background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
        + Outra forma de pagamento{c.diferenca > 0 && c.soma > 0 ? ` (faltam ${brl(c.diferenca)})` : ""}
      </button>
      <div className="rounded-lg px-3 py-2 text-[13.5px] font-semibold" role="status"
        style={{ background: c.bate ? "var(--rel-soft)" : "var(--card2)", color: c.bate ? "var(--rel-ink)" : c.soma > 0 ? "var(--err-ink)" : "var(--ink2)" }}>
        {c.bate
          ? <>Soma {brl(c.soma)} = Total {brl(c.total)} ✓</>
          : c.total <= 0
            ? <>Coloque o valor dos itens acima: o total ainda está zerado.</>
            : <>Soma {brl(c.soma)} ≠ Total {brl(c.total)} — {c.diferenca > 0 ? `faltam ${brl(c.diferenca)}` : `passou ${brl(-c.diferenca)}`}</>}
      </div>
    </div>
  );
}
