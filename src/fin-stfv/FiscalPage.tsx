// src/fin-stfv/FiscalPage.tsx
// -----------------------------------------------------------------------------
// FISCAL (reforma tributária, vigência 2027) — módulo do Financeiro - STFV, só do dono.
// 20/12/2026: casca + Carteira por expedição (leitura via stfv_fis_carteira, só dono)
// e Regras lidas de stfv_fis_regras. Impostos aparecem só como SIMULAÇÃO dos dois
// cenários (fiscalMotor.ts) até a base da antecipação ser definida. Motor de apuração (antecipação por parcela recebida + acerto no
// fornecimento da expedição, LC 214/2025 art. 10 §4º e arts. 288 a 291).
//
// Regra do Everton: nada fiscal entra no cálculo oficial sem ele liberar. Por isso
// esta tela não calcula imposto. A base e a alíquota oficiais dependem de definição
// que a lei não traz com clareza (ver "Regras e pendências").
// O repositório é público: nenhum número de negócio entra aqui.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";
import { fin } from "./db";
import { brlR } from "./fmt";
import { aliquotaEfetiva, cenariosAntecipacao, totaisCarteira, type LinhaCarteira, type Regra } from "./fiscalMotor";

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

const ROTULO_REGRA: Record<string, string> = {
  cbs_aliquota: "CBS", ibs_aliquota_teste: "IBS (teste 2027)", reducao_agencia: "Redução para agência de turismo",
  base_antecipacao: "Base da antecipação (art. 10 §4º)", corte_regime_novo: "Corte do regime novo", data_fornecimento: "Data do fornecimento da expedição",
};
function valorRegra(r: Regra) {
  if (r.valor_num != null) return `${(Number(r.valor_num) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`;
  if (r.valor_txt) return /^\d{4}-\d{2}-\d{2}$/.test(r.valor_txt) ? r.valor_txt.split("-").reverse().join("/") : r.valor_txt;
  return "a definir";
}

const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`);
const th: React.CSSProperties = { padding: "6px 8px", whiteSpace: "nowrap", textAlign: "right" };
const td: React.CSSProperties = { padding: "7px 8px", textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" };

function Carteira({ regras, semBase }: { regras: Regra[] | null; semBase: boolean }) {
  const [linhas, setLinhas] = useState<LinhaCarteira[] | null>(null);
  const [erro, setErro] = useState("");
  const [inativas, setInativas] = useState(false);
  useEffect(() => {
    if (semBase) return;
    fin.rpc("stfv_fis_carteira").then(({ data, error }) => { if (error) setErro(error.message); else setLinhas((data ?? []) as LinhaCarteira[]); });
  }, [semBase]);

  if (semBase || /stfv_fis_carteira|does not exist|schema cache/i.test(erro)) {
    return <EmConstrucao titulo="Carteira por expedição" texto="A base do Fiscal ainda não foi criada no banco do financeiro. Rode o SQL da base fiscal no SQL Editor e recarregue."
      itens={["Contratado, recebido e a receber por expedição", "Repassado com lastro, sem lastro e a classificar", "Simulação da antecipação nos dois cenários"]} />;
  }
  if (erro) return <div className="rel-card" style={{ padding: 20, color: "#B91C1C" }}>Não foi possível carregar a carteira: {erro}</div>;
  if (!linhas) return <div className="rel-card" style={{ padding: 20, color: "var(--ink3)" }}>Carregando carteira…</div>;

  const visiveis = inativas ? linhas : linhas.filter((l) => l.ativo);
  const t = totaisCarteira(visiveis);
  const aliq = regras ? aliquotaEfetiva(regras, "2027-01-01") : null;

  return (
    <div className="rel-card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
        <p style={{ fontSize: 13, color: "var(--ink2)", margin: 0, maxWidth: 760 }}>
          Valores do financeiro por centro de custo de expedição (rateios respeitados). A antecipação é <b>simulação</b> sobre o recebido no regime novo,
          com alíquota efetiva {aliq ? `de ${pct(aliq.efetiva)}${aliq.provisoria ? " (provisória)" : ""}` : "ainda não cadastrada"}. Não é número oficial.
        </p>
        <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
          <input type="checkbox" checked={inativas} onChange={(e) => setInativas(e.target.checked)} /> mostrar expedições inativas
        </label>
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ color: "var(--ink3)" }}>
              <th style={{ ...th, textAlign: "left" }}>Expedição</th>
              <th style={th}>Contratado</th><th style={th}>Recebido</th><th style={th}>A receber</th>
              <th style={th}>Repassado</th><th style={th}>Com lastro</th><th style={th}>Sem lastro</th><th style={th}>A classificar</th>
              <th style={th}>Margem prevista</th><th style={th}>Recebido 2027+</th>
              <th style={th}>Simul. parcela inteira</th><th style={th}>Simul. base líquida</th>
            </tr>
          </thead>
          <tbody>
            {visiveis.map((l) => {
              const c = aliq ? cenariosAntecipacao(Number(l.recebido_regime_novo), aliq.efetiva, l.margem_prevista == null ? null : Number(l.margem_prevista)) : null;
              return (
                <tr key={l.centro_custo_id} style={{ borderTop: "1px solid var(--line, #E5E7EB)", opacity: l.ativo ? 1 : 0.6 }}>
                  <td style={{ ...td, textAlign: "left", fontWeight: 600 }}>{l.nome}</td>
                  <td style={td}>{brlR(l.contratado)}</td>
                  <td style={td}>{brlR(l.recebido)}</td>
                  <td style={{ ...td, color: Number(l.a_receber) < 0 ? "#B91C1C" : undefined }}>{brlR(l.a_receber)}</td>
                  <td style={td}>{brlR(l.repassado)}</td>
                  <td style={td}>{brlR(l.repassado_dedutivel_com_lastro)}</td>
                  <td style={td}>{brlR(l.repassado_dedutivel_sem_lastro)}</td>
                  <td style={td}>{brlR(l.repassado_a_classificar)}</td>
                  <td style={td}>{l.margem_prevista == null ? <span style={{ color: "var(--ink3)" }}>sem orçamento</span> : `${pct(Number(l.margem_prevista))} · v${l.versao_orcamento}`}</td>
                  <td style={td}>{brlR(l.recebido_regime_novo)}</td>
                  <td style={td}>{c ? brlR(c.parcelaInteira) : "—"}</td>
                  <td style={td}>{c?.baseLiquida != null ? brlR(c.baseLiquida) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr style={{ borderTop: "2px solid var(--line, #E5E7EB)", fontWeight: 700 }}>
              <td style={{ ...td, textAlign: "left" }}>Total ({visiveis.length})</td>
              <td style={td}>{brlR(t.contratado)}</td><td style={td}>{brlR(t.recebido)}</td><td style={td}>{brlR(t.a_receber)}</td>
              <td style={td}>{brlR(t.repassado)}</td><td style={td}>{brlR(t.com_lastro)}</td><td style={td}>{brlR(t.sem_lastro)}</td><td style={td}>{brlR(t.a_classificar)}</td>
              <td style={td}>{t.sem_orcamento ? `${t.sem_orcamento} sem orçamento` : ""}</td>
              <td style={td}>{brlR(t.recebido_regime_novo)}</td><td style={td}></td><td style={td}></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

export default function FiscalPage() {
  const [aba, setAba] = useState<Aba>("carteira");
  const [regras, setRegras] = useState<Regra[] | null>(null);
  const [semBase, setSemBase] = useState(false);
  useEffect(() => {
    fin.from("stfv_fis_regras").select("chave,valor_num,valor_txt,vigencia_inicio,vigencia_fim,situacao,fonte").order("chave").order("vigencia_inicio")
      .then(({ data, error }) => { if (error) { setSemBase(true); setRegras([]); } else setRegras((data ?? []) as Regra[]); });
  }, []);
  return (
    <>
      <div className="mvb-abas" role="tablist" style={{ marginTop: 0 }}>
        {ABAS.map((a) => (
          <button key={a.id} type="button" role="tab" data-on={aba === a.id ? "1" : undefined} onClick={() => setAba(a.id)}>{a.nome}</button>
        ))}
      </div>

      {aba === "carteira" && <Carteira regras={regras} semBase={semBase} />}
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
                {(regras && regras.length ? regras.map((r) => ({ nome: ROTULO_REGRA[r.chave] ?? r.chave, valor: valorRegra(r), estado: `${r.situacao}${r.fonte ? " · " + r.fonte : ""} · desde ${r.vigencia_inicio.split("-").reverse().join("/")}` })) : PARAMETROS).map((p) => (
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
