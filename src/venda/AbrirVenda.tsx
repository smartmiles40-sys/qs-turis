// src/venda/AbrirVenda.tsx
// -----------------------------------------------------------------------------
// 30/11: abre uma venda que JÁ EXISTE (qualquer origem) na tela única de venda,
// pelo id — usado pela ficha do cliente, "Vendas com pendência" e "Vendas para
// revisar" (Ops). A prop `vendaId` da SubirVenda é da frente B (contrato comum);
// o cast abaixo só existe pra compilar antes de as duas frentes se juntarem —
// depois de juntar, pode virar <SubirVenda vendaId={vendaId} … /> direto.
// -----------------------------------------------------------------------------
import SubirVenda, { type SubirVendaProps } from "./SubirVenda";
import type { ResultadoPreVenda } from "@/closer/vendaItens";
import type { OrigemVenda } from "./api";

export default function AbrirVenda({ vendaId, origem, onFechar, onSalvo }: {
  vendaId: string;
  /** A área de quem abre (rel/ops) — a origem gravada da venda não muda. */
  origem: OrigemVenda;
  onFechar: () => void;
  onSalvo: (r: ResultadoPreVenda) => void;
}) {
  const props = { origem, aberto: true, onFechar, onSalvo, vendaId } as SubirVendaProps;
  return <SubirVenda key={vendaId} {...props} />;
}
