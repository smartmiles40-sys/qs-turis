// src/ops/VendasNovas.tsx
// -----------------------------------------------------------------------------
// VENDAS NOVAS (03/12, menu enxuto do Operacional). Uma tela só, com abas, pro que
// antes eram três itens soltos no menu — tudo "venda que chegou e o Operacional
// precisa olhar":
//   · Novas vendas  (#ops/novas-vendas)   — quem a sync do Bitrix pôs numa expedição
//   · Para revisar  (#ops/revisar-vendas) — vendas dos closers sem revisão do Ops
//   · Inscrições    (#ops/inscricoes)     — formulário público aguardando decisão
// Cada aba É a rota antiga (link salvo continua abrindo, já na aba certa); as
// telas são as mesmas de antes, só ganharam esta barra em cima. A bolinha do menu
// é a soma das três.
// -----------------------------------------------------------------------------
import type { ReactNode } from "react";

export const ABAS_VENDAS = ["novas-vendas", "revisar-vendas", "inscricoes"] as const;
export type AbaVendas = (typeof ABAS_VENDAS)[number];

const META: Record<AbaVendas, { rotulo: string; dica: string }> = {
  "novas-vendas": { rotulo: "Novas vendas", dica: "Quem a sincronização do Bitrix colocou numa expedição e ninguém conferiu ainda." },
  "revisar-vendas": { rotulo: "Para revisar", dica: "Vendas dos closers ainda sem a revisão do Operacional." },
  inscricoes: { rotulo: "Inscrições", dica: "Inscrições do formulário público esperando aprovação." },
};

/** Aba que a entrada "Vendas novas" do menu abre: a primeira com pendência; sem nenhuma, Novas vendas. */
export function abaInicialVendas(contagens: Record<AbaVendas, number>): AbaVendas {
  return ABAS_VENDAS.find((a) => contagens[a] > 0) ?? "novas-vendas";
}

export default function VendasNovas({ aba, contagens, onAba, children }: {
  aba: AbaVendas;
  contagens: Record<AbaVendas, number>;
  onAba: (a: AbaVendas) => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <div>
        <div role="tablist" aria-label="Vendas novas" className="flex flex-wrap gap-1.5 p-1 rounded-xl w-fit max-w-full"
          style={{ background: "var(--card2)", border: "1px solid var(--line)" }}>
          {ABAS_VENDAS.map((a) => {
            const ativa = a === aba;
            const n = contagens[a];
            return (
              <button key={a} type="button" role="tab" aria-selected={ativa} onClick={() => onAba(a)}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-[13px] font-semibold"
                style={ativa ? { background: "var(--card)", color: "var(--rel-ink)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" } : { color: "var(--ink2)" }}>
                {META[a].rotulo}
                {n > 0 && (
                  <span className="text-[11px] font-bold rounded-full px-1.5 tabular-nums" style={{ background: "var(--rel)", color: "#fff", minWidth: 18, textAlign: "center" }}>{n}</span>
                )}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[12.5px]" style={{ color: "var(--ink3)" }}>{META[aba].dica}</p>
      </div>
      <div role="tabpanel">{children}</div>
    </div>
  );
}
