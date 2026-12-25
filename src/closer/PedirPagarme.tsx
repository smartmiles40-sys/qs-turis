// src/closer/PedirPagarme.tsx — 24/12/2026 (Everton): fora da expedição, link Pagar.me só com aprovação do
// Financeiro. O vendedor pede aqui (vira solicitação na Central, "Gerar link de pagamento"); se o Financeiro
// aprovar, ele gera e cola o link na resolução, e o link aparece no Card sozinho (fluxo que já existe).
import { useState } from "react";
import { Aviso, Botao, Campo, Entrada } from "@/rel/ui";
import { pedirLinkAoFinanceiro } from "./contrato";
import { lerValor } from "@/venda/vendaRegras";

export default function PedirPagarme({ negocioId, valorSugerido }: { negocioId: string; valorSugerido?: number }) {
  const [aberto, setAberto] = useState(false);
  const [valor, setValor] = useState(valorSugerido && valorSugerido > 0 ? String(valorSugerido).replace(".", ",") : "");
  const [parcelas, setParcelas] = useState("");
  const [motivo, setMotivo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [ok, setOk] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const v = lerValor(valor) ?? 0;

  async function pedir() {
    setOcupado(true); setErro(null);
    try {
      await pedirLinkAoFinanceiro(negocioId, {
        modalidade: "outro", valor: v, parcelas: parcelas ? Number(parcelas) : null,
        obs: `Pedido de link Pagar.me (precisa da aprovação do Financeiro). Motivo: ${motivo.trim()}`,
      });
      setOk("Pedido enviado ao Financeiro. Se ele aprovar, o link aparece aqui no Card.");
      setAberto(false);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setOcupado(false);
    }
  }

  if (!aberto) {
    return (
      <div className="space-y-1.5">
        <Botao variante="fantasma" onClick={() => { setAberto(true); setOk(null); }}>Precisa de link Pagar.me? Pedir aprovação ao Financeiro</Botao>
        {ok && <Aviso tom="ok">{ok}</Aviso>}
      </div>
    );
  }
  return (
    <div className="rounded-lg p-3 space-y-2" style={{ background: "var(--card2)" }}>
      <p className="text-[13px] font-semibold" style={{ color: "var(--ink)" }}>Pedir link Pagar.me ao Financeiro</p>
      <div className="grid grid-cols-2 gap-2">
        <Campo rotulo="Valor (R$)"><Entrada inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Campo>
        <Campo rotulo="Parcelas"><Entrada type="number" min={1} max={12} value={parcelas} onChange={(e) => setParcelas(e.target.value)} placeholder="Ex.: 10" /></Campo>
      </div>
      <Campo rotulo="Por que não dá pelo Mercado Pago?">
        <Entrada value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: cliente quer 12x no cartão da empresa" />
      </Campo>
      <div className="flex gap-2">
        <Botao variante="primario" disabled={ocupado || !(v > 0) || !motivo.trim()} onClick={() => void pedir()}>{ocupado ? "Enviando…" : "Enviar pedido"}</Botao>
        <Botao variante="fantasma" onClick={() => setAberto(false)}>Cancelar</Botao>
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
    </div>
  );
}
