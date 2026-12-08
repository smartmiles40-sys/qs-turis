// src/expedicoes/detalhe/abas/AbaFinanceiro.tsx
// Aba "Financeiro" do cockpit.
// 08/12 (Bruno: "em financeiro eu vou conectar depois, então pode deixar com tudo em
// 'Em breve'"): a tela de valores (src/expedicoes/valores/PainelValores.tsx) saiu
// da aba até o financeiro ser conectado. O código segue no repositório pra voltar.
import type { PropsAba } from "../ExpedicaoDetalhe";

const ITENS = [
  { t: "Valor de cada passageiro", s: "quanto cada um contratou e a condição de pagamento" },
  { t: "Pagamentos e saldo", s: "o que já entrou e o que falta, por passageiro" },
  { t: "Custos da expedição", s: "hotéis, passeios, aéreo e margem do grupo" },
];

export default function AbaFinanceiro(_props: PropsAba) {
  return (
    <section className="ck-card" aria-label="Financeiro">
      <div className="ck-card__h">
        <h3 className="ck-h3">Financeiro</h3>
        <span className="ck-tag ck-tag--neutral">Em breve</span>
      </div>
      {ITENS.map((i) => (
        <div key={i.t} className="ck-lin">
          <div className="ck-lin__tx">
            <span className="ck-lin__t">{i.t}</span>
            <span className="ck-lin__s">{i.s}</span>
          </div>
          <span className="ck-tag ck-tag--neutral">Em breve</span>
        </div>
      ))}
    </section>
  );
}
