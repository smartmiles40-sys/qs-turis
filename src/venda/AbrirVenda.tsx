// src/venda/AbrirVenda.tsx
// -----------------------------------------------------------------------------
// 30/11: abre uma venda que JÁ EXISTE (qualquer origem), pelo id — usado pela ficha
// do cliente, "Vendas com pendência" e "Vendas para revisar" (Ops).
// 07/12 (Bruno: "o mesmo processo que for feito por um seja para todos"): a venda de
// Operacional/Relacionamento abre no PAINEL DA VENDA (os mesmos 3 passos do closer +
// contrato + cancelar — src/venda/PainelDaVenda.tsx). Venda do closer continua abrindo
// a tela de correção (Subir venda) como antes — o painel dela é o cartão do pipeline.
// -----------------------------------------------------------------------------
import type { ResultadoPreVenda } from "@/closer/vendaItens";
import type { OrigemVenda } from "./api";
import PainelDaVenda from "./PainelDaVenda";

export default function AbrirVenda({ vendaId, origem, onFechar, onSalvo, onMudou }: {
  vendaId: string;
  /** A área de quem abre (rel/ops) — a origem gravada da venda não muda. */
  origem: OrigemVenda;
  onFechar: () => void;
  /** Venda do closer (tela de correção): salvou → normalmente fecha e mostra o aviso. */
  onSalvo: (r: ResultadoPreVenda) => void;
  /** Painel da venda (Ops/Rel): algo mudou e o painel continua aberto — a lista de fora recarrega. */
  onMudou?: (r?: ResultadoPreVenda) => void;
}) {
  return <PainelDaVenda key={vendaId} vendaId={vendaId} origem={origem} onFechar={onFechar} onMudou={onMudou} onSalvoVendaDoCloser={onSalvo} />;
}
