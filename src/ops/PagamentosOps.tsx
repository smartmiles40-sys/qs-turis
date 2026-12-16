// src/ops/PagamentosOps.tsx
// -----------------------------------------------------------------------------
// 15/12/2026 (Everton): "o time de operações sempre fica solicitando pagamentos
// via mensagem". Aqui o Operacional pede (um botão) e acompanha os pedidos no
// mesmo quadro que o Financeiro usa: Novo → Em andamento → Pago (com comprovante).
// -----------------------------------------------------------------------------
import { useState } from "react";
import { Botao } from "@/rel/ui";
import NovaSolicitacao from "@/solicitacoes/NovaSolicitacao";
import QuadroPagamentos from "@/solicitacoes/QuadroPagamentos";

export default function PagamentosOps() {
  const [pedindo, setPedindo] = useState(false);
  const [versao, setVersao] = useState(0);
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <Botao variante="primario" onClick={() => setPedindo(true)}>💸 Pedir pagamento ao Financeiro</Botao>
        <span style={{ fontSize: 13, color: "var(--ink2)" }}>
          Pix pra fornecedor, cartão da empresa ou provisão. Amarre na expedição: o custo entra no centro de custo dela.
          <b> Pedido por mensagem não entra na fila do Financeiro.</b>
        </span>
      </div>
      {aviso && <p role="status" style={{ fontSize: 13, color: "var(--green, #15803D)", marginBottom: 8 }}>{aviso}</p>}
      <QuadroPagamentos key={versao} deSetor="operacional" />
      <NovaSolicitacao aberto={pedindo} deSetor="operacional" soPagamento onFechar={() => setPedindo(false)}
        onCriada={() => { setPedindo(false); setVersao((v) => v + 1); setAviso("Pedido enviado ao Financeiro. Acompanhe aqui: quando for pago, o comprovante aparece no cartão."); }} />
    </div>
  );
}
