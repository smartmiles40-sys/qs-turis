// src/fin-stfv/CamposCp.tsx
// O que o Contas a pagar pede no pedido de pagamento: categoria, centro de custo
// (vem preenchido do pedido) e, ao pagar, a conta. Ver ligacaoSolicitacao.ts.
import { CategoriaSelect, CentroSelect, ContaSelect, Campo } from "./comp";
import type { DadosCp } from "@/solicitacoes/ligacaoContasPagar";

export default function Campos({ valor, onChange, conta }: { valor: DadosCp; onChange: (d: DadosCp) => void; conta?: boolean }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 8, width: "100%" }}>
      <Campo rotulo="Categoria (Contas a pagar) *"><CategoriaSelect tipo="despesa" value={valor.categoria_id} onChange={(v) => onChange({ ...valor, categoria_id: v })} semCriar /></Campo>
      <Campo rotulo="Centro de custo"><CentroSelect value={valor.centro_custo_id} onChange={(v) => onChange({ ...valor, centro_custo_id: v })} semCriar /></Campo>
      {conta && <Campo rotulo="Pago pela conta *"><ContaSelect value={valor.conta_id} onChange={(v) => onChange({ ...valor, conta_id: v })} /></Campo>}
    </div>
  );
}
