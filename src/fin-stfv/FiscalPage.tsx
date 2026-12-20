// src/fin-stfv/FiscalPage.tsx
// -----------------------------------------------------------------------------
// FISCAL (reforma tributária, vigência 2027) — módulo do Financeiro - STFV, só do dono.
// 20/12/2026: CASCA. Ainda não lê nem grava dado nenhum: só organiza as telas que
// vão receber o motor de apuração (antecipação por parcela recebida + acerto no
// fornecimento da expedição, LC 214/2025 art. 10 §4º e arts. 288 a 291).
//
// Regra do Everton: nada fiscal entra no cálculo oficial sem ele liberar. Por isso
// esta tela não calcula imposto. A base e a alíquota oficiais dependem de definição
// que a lei não traz com clareza (ver "Regras e pendências").
// O repositório é público: nenhum número de negócio entra aqui.
// -----------------------------------------------------------------------------
import { useState } from "react";

type Aba = "carteira" | "apuracao" | "lastro" | "caixa" | "regras";

const ABAS: { id: Aba; nome: string }[] = [
  { id: "carteira", nome: "Carteira por expedição" },
  { id: "apuracao", nome: "Apuração do mês" },
  { id: "lastro", nome: "Pendências de lastro" },
  { id: "caixa", nome: "Caixa fiscal futuro" },
  { id: "regras", nome: "Regras e pendências" },
];

function EmConstrucao({ titulo, texto, itens }: { titulo: string; texto: string; itens: string[] }) {
  return (
    <div className="rel-card" style={{ padding: 20, display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <b style={{ fontSize: 15 }}>{titulo}</b>
        <span style={{ fontSize: 11.5, fontWeight: 700, padding: "2px 8px", borderRadius: 999, background: "var(--warn-bg, #FEF3C7)", color: "var(--warn-ink, #92400E)" }}>em construção</span>
      </div>
      <p style={{ fontSize: 13.5, color: "var(--ink2)", margin: 0 }}>{texto}</p>
      <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, color: "var(--ink2)", display: "grid", gap: 4 }}>
        {itens.map((i) => <li key={i}>{i}</li>)}
      </ul>
    </div>
  );
}

const PARAMETROS: { nome: string; valor: string; estado: string }[] = [
  { nome: "CBS padrão 2027", valor: "10,4% (referência 10,5% com 0,1% de IBS de teste)", estado: "Resolução do Senado nº 61/2026" },
  { nome: "Redução para agência de turismo", valor: "40% (mesma alíquota da hotelaria, art. 289 II)", estado: "a confirmar na prática e no emissor de nota" },
  { nome: "Base da antecipação (art. 10 §4º)", valor: "parcela inteira ou base líquida do art. 289", estado: "lei não define: decisão pendente" },
  { nome: "Dedução de repasse a fornecedor", valor: "exige documento de agenciamento", estado: "definição do documento (inclui guia estrangeiro) pendente" },
  { nome: "Data do fornecimento da expedição", valor: "a definir (ex.: último dia da viagem)", estado: "decisão pendente" },
  { nome: "Parcelas de 2027 de vendas de 2026", valor: "regime legado ou novo", estado: "pendente" },
  { nome: "Vendas e recebimentos a partir de 01/01/2027", valor: "regime novo, marcado na venda", estado: "regra de corte definida" },
];

export default function FiscalPage() {
  const [aba, setAba] = useState<Aba>("carteira");
  return (
    <>
      <div className="mvb-abas" role="tablist" style={{ marginTop: 0 }}>
        {ABAS.map((a) => (
          <button key={a.id} type="button" role="tab" data-on={aba === a.id ? "1" : undefined} onClick={() => setAba(a.id)}>{a.nome}</button>
        ))}
      </div>

      {aba === "carteira" && (
        <EmConstrucao titulo="Carteira por expedição"
          texto="Uma linha por expedição, ligada ao cálculo de expedição, às vendas, às parcelas e aos repasses."
          itens={["Contratado, recebido e a receber", "Repassado com lastro e sem lastro", "Margem prevista (foto do orçamento) × margem real parcial", "Antecipação recolhida e acerto previsto no fornecimento", "Exposição: diferença entre a base líquida e a parcela inteira"]} />
      )}
      {aba === "apuracao" && (
        <EmConstrucao titulo="Apuração do mês"
          texto="Todos os recebimentos do mês por canal (Pix, link, cartão, boleto) e por expedição, com base, alíquota usada e imposto."
          itens={["Total a recolher na apuração do período", "Fechamento do mês com trava", "Conciliação com o que o split payment já segregou", "Histórico de recálculos quando a regra mudar"]} />
      )}
      {aba === "lastro" && (
        <EmConstrucao titulo="Pendências de lastro"
          texto="Repasses a fornecedores pagos sem o documento que sustenta a dedução."
          itens={["Invoice, recibo e comprovante de pagamento ou de câmbio por repasse", "Tipo de cada saída (dedutível ou não)", "Quanto de imposto a mais cada pendência custa"]} />
      )}
      {aba === "caixa" && (
        <EmConstrucao titulo="Caixa fiscal futuro"
          texto="Imposto que vai vencer nos próximos meses (antecipações e acertos de fornecimento) contra os recebíveis previstos."
          itens={["Débito do acerto no fornecimento, mesmo com parcelas ainda a receber", "Cenário pela parcela inteira e cenário pela base líquida, lado a lado", "Reserva de contingência (decisão do dono)"]} />
      )}
      {aba === "regras" && (
        <div className="rel-card" style={{ padding: 20, display: "grid", gap: 12 }}>
          <p style={{ fontSize: 13.5, color: "var(--ink2)", margin: 0 }}>
            Parâmetros que o motor vai ler de uma tabela com vigência. Nada aqui calcula imposto oficial até o dono liberar.
          </p>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ textAlign: "left", color: "var(--ink3)" }}>
                  <th style={{ padding: "6px 8px" }}>Parâmetro</th><th style={{ padding: "6px 8px" }}>Valor ou questão</th><th style={{ padding: "6px 8px" }}>Situação</th>
                </tr>
              </thead>
              <tbody>
                {PARAMETROS.map((p) => (
                  <tr key={p.nome} style={{ borderTop: "1px solid var(--line, #E5E7EB)" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{p.nome}</td>
                    <td style={{ padding: "8px" }}>{p.valor}</td>
                    <td style={{ padding: "8px", color: "var(--ink2)" }}>{p.estado}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
