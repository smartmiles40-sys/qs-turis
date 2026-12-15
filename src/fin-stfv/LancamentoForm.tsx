// src/fin-stfv/LancamentoForm.tsx
// -----------------------------------------------------------------------------
// "Nova despesa" / "Nova receita" (Receita diversa) / "Editar lançamento".
// Campos e regras do Conta Azul (mapa §2.2 e §3.2).
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import type { Rateio, Recorrencia, TipoLanc } from "./db";
import { brl, dividir, hoje, lerValor, r2, somaDias, somaMeses, dataBR } from "./fmt";
import { ESCOPOS, FORMAS_PAGAMENTO, ROTULO_FREQ, criarLancamento, editarLancamento, lancamento, parcelasDoLancamento, rateiosDe, type EscopoSerie, type NovoLancamento } from "./api";
import { Botao, Campo, CategoriaSelect, CentroSelect, ContaSelect, Entrada, Modal, PessoaPicker, Sel, msgErro, useCad } from "./comp";
import { PessoaModal } from "./CadastrosPages";

const PRESETS: { id: string; rotulo: string; rec: Recorrencia }[] = [
  { id: "m12", rotulo: "Mensal: A cada 1 mês(es), 12 vez(es)", rec: { intervalo: 1, frequencia: "mes", ocorrencias: 12, dia_cobranca: null } },
  { id: "m10", rotulo: "Mensal: A cada 1 mês(es), 10 vez(es)", rec: { intervalo: 1, frequencia: "mes", ocorrencias: 10, dia_cobranca: null } },
  { id: "m3", rotulo: "Mensal: A cada 1 mês(es), 3 vez(es)", rec: { intervalo: 1, frequencia: "mes", ocorrencias: 3, dia_cobranca: null } },
];

interface Props {
  tipo: TipoLanc;
  /** id do lançamento quando é edição */
  editarId?: string | null;
  onFechar: () => void;
  onSalvo: (msg: string) => void;
}

interface LinhaRateio { categoria_id: string | null; centro_custo_id: string | null; valor: string; percentual: string }

export default function LancamentoForm({ tipo, editarId, onFechar, onSalvo }: Props) {
  const cad = useCad();
  const ehPagar = tipo === "pagar";
  const contaPadrao = cad.contas.find((c) => c.padrao)?.id ?? null;
  const [carregando, setCarregando] = useState(!!editarId);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [temBaixa, setTemBaixa] = useState(false);
  const [ehSerie, setEhSerie] = useState(false);
  const [perguntaEscopo, setPerguntaEscopo] = useState(false);
  const [escopo, setEscopo] = useState<EscopoSerie>("atual");

  const [pessoa, setPessoa] = useState<string | null>(null);
  const [competencia, setCompetencia] = useState(hoje());
  const [descricao, setDescricao] = useState("");
  const [valor, setValor] = useState("0,00");
  const [usaRateio, setUsaRateio] = useState(false);
  const [rateios, setRateios] = useState<LinhaRateio[]>([{ categoria_id: null, centro_custo_id: null, valor: "", percentual: "100,00" }]);
  const [categoria, setCategoria] = useState<string | null>(null);
  const [centro, setCentro] = useState<string | null>(null);
  const [codigo, setCodigo] = useState("");
  const [usaNsu, setUsaNsu] = useState(false);
  const [nsu, setNsu] = useState("");
  const [repetir, setRepetir] = useState(false);
  const [parcelas, setParcelas] = useState("avista");
  const [vencimento, setVencimento] = useState(hoje());
  const [intervalo, setIntervalo] = useState("30");
  const [forma, setForma] = useState<string>("");
  const [conta, setConta] = useState<string | null>(contaPadrao);
  const [pago, setPago] = useState(false);
  const [agendado, setAgendado] = useState(false);
  const [preset, setPreset] = useState("m12");
  const [rec, setRec] = useState<Recorrencia>(PRESETS[0].rec);
  const [personalizar, setPersonalizar] = useState(false);
  const [obs, setObs] = useState("");

  const nParc = parcelas === "avista" ? 1 : Number(parcelas);
  const valorN = lerValor(valor);

  // Ao trocar para parcelado, 1º vencimento passa a +1 mês (padrão do Conta Azul).
  useEffect(() => {
    if (editarId) return;
    if (parcelas !== "avista" && Number(parcelas) >= 2) setVencimento((v) => (v === hoje() ? somaMeses(hoje(), 1) : v));
    if (parcelas === "avista") setVencimento((v) => (v === somaMeses(hoje(), 1) ? hoje() : v));
  }, [parcelas, editarId]);
  useEffect(() => { if (!editarId && repetir) setVencimento(somaMeses(hoje(), 1)); }, [repetir, editarId]);

  // Carregar para edição
  useEffect(() => {
    if (!editarId) return;
    let vivo = true;
    (async () => {
      try {
        const [l, ps] = await Promise.all([lancamento(editarId), parcelasDoLancamento(editarId)]);
        const rs = l.rateio ? await rateiosDe(editarId) : [];
        if (!vivo) return;
        setPessoa(l.pessoa_id); setCompetencia(l.data_competencia); setDescricao(l.descricao); setValor(brl(l.valor));
        setCategoria(l.categoria_id); setCentro(l.centro_custo_id); setCodigo(l.codigo_referencia ?? ""); setObs(l.observacoes ?? "");
        setUsaNsu(!!l.nsu); setNsu(l.nsu ?? "");
        if (rs.length) { setUsaRateio(true); setRateios(rs.map((r) => ({ categoria_id: r.categoria_id, centro_custo_id: r.centro_custo_id, valor: brl(r.valor), percentual: brl(r.percentual) }))); }
        setParcelas(l.condicao === "parcelado" ? String(l.parcelas_total) : "avista");
        setIntervalo(String(l.intervalo_dias ?? 30));
        const p0 = ps[0];
        if (p0) { setVencimento(p0.vencimento); setForma(p0.forma_pagamento ?? ""); setConta(p0.conta_id); setAgendado(p0.agendado); }
        setTemBaixa(ps.some((p) => p.pago > 0));
        setPago(l.condicao !== "parcelado" && ps.length === 1 && ps[0].situacao === "pago");
        setEhSerie(l.condicao === "recorrente" && !!l.serie_id);
      } catch (e) { setErro(msgErro(e)); } finally { if (vivo) setCarregando(false); }
    })();
    return () => { vivo = false; };
  }, [editarId]);

  // Rateio: valor ↔ porcentagem
  const mudarRateio = (i: number, campo: keyof LinhaRateio, v: string | null) => {
    setRateios((rs) => rs.map((r, j) => {
      if (j !== i) return r;
      const novo = { ...r, [campo]: v };
      if (campo === "valor" && valorN > 0) novo.percentual = brl((lerValor(v ?? "") / valorN) * 100);
      if (campo === "percentual") novo.valor = brl((lerValor(v ?? "") / 100) * valorN);
      return novo;
    }));
  };
  useEffect(() => {
    if (!usaRateio) return;
    setRateios((rs) => rs.map((r) => ({ ...r, valor: brl((lerValor(r.percentual) / 100) * valorN) })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valorN, usaRateio]);

  const previa = useMemo(() => {
    if (repetir || nParc < 2) return [];
    return dividir(valorN, nParc).map((v, i) => ({ n: i + 1, venc: somaDias(vencimento, i * (Number(intervalo) || 30)), v }));
  }, [repetir, nParc, valorN, vencimento, intervalo]);

  function validar(): string | null {
    if (!competencia) return "Informe a data de competência.";
    if (!descricao.trim()) return "Informe a descrição.";
    if (valorN <= 0) return "Informe o valor.";
    if (usaRateio) {
      if (rateios.some((r) => !r.categoria_id)) return "Escolha a categoria de cada linha do rateio.";
      const soma = r2(rateios.reduce((s, r) => s + lerValor(r.valor), 0));
      if (soma !== r2(valorN)) return `A soma do rateio (R$ ${brl(soma)}) precisa ser igual ao valor (R$ ${brl(valorN)}).`;
    } else if (!categoria) return "Escolha a categoria.";
    if (!vencimento) return "Informe o vencimento.";
    if (pago && !conta) return `Escolha a conta de ${ehPagar ? "pagamento" : "recebimento"}.`;
    if (repetir && (rec.ocorrencias < 1 || rec.intervalo < 1)) return "Confira a configuração de repetição.";
    return null;
  }

  function montar(): NovoLancamento {
    const rs: Rateio[] | null = usaRateio ? rateios.map((r) => ({ categoria_id: r.categoria_id!, centro_custo_id: r.centro_custo_id, valor: lerValor(r.valor), percentual: lerValor(r.percentual) })) : null;
    return {
      tipo, pessoa_id: pessoa, data_competencia: competencia, descricao, valor: valorN,
      categoria_id: categoria, centro_custo_id: centro, codigo_referencia: codigo || null, rateios: rs,
      observacoes: obs || null, nsu: !ehPagar && usaNsu ? nsu || null : null,
      condicao: repetir ? "recorrente" : nParc >= 1 && parcelas !== "avista" ? "parcelado" : "avista",
      parcelas: nParc, vencimento, intervalo_dias: Number(intervalo) || 30, recorrencia: repetir ? rec : null,
      forma_pagamento: forma || null, conta_id: conta, pago: parcelas === "avista" && !repetir && pago, agendado: ehPagar && agendado,
    };
  }

  async function salvar(depois: "fechar" | "clonar" | "nova", escopoEscolhido?: EscopoSerie) {
    const v = validar();
    if (v) { setErro(v); return; }
    if (editarId && ehSerie && !escopoEscolhido) { setPerguntaEscopo(true); return; }
    setErro(null); setSalvando(true);
    try {
      if (editarId) {
        const { tipo: _t, recorrencia: _r, ...resto } = montar();
        await editarLancamento({ ...resto, id: editarId }, escopoEscolhido ?? "atual");
        onSalvo("Lançamento atualizado.");
        onFechar();
        return;
      }
      const ids = await criarLancamento(montar());
      const msg = ids.length > 1 ? `${ids.length} lançamentos criados.` : `${ehPagar ? "Despesa" : "Receita"} salva.`;
      onSalvo(msg);
      if (depois === "fechar") onFechar();
      else if (depois === "nova") {
        setPessoa(null); setDescricao(""); setValor("0,00"); setCategoria(null); setCentro(null); setCodigo(""); setObs(""); setNsu(""); setUsaNsu(false);
        setUsaRateio(false); setRepetir(false); setParcelas("avista"); setVencimento(hoje()); setPago(false); setAgendado(false);
      }
      // "clonar": mantém tudo preenchido para lançar outro igual
    } catch (e) { setErro(msgErro(e)); } finally { setSalvando(false); }
  }

  // 15/12 (Milena): "+ Cadastrar" abre o formulário completo (CPF/CNPJ, contato, endereço) com o nome já preenchido.
  const [cadastrando, setCadastrando] = useState<string | null>(null);
  function novaPessoa(nome: string) { setCadastrando(nome); }

  const titulo = editarId ? "Editar lançamento" : ehPagar ? "Nova despesa" : "Nova receita";
  const rotuloConta = ehPagar ? "Conta de pagamento" : "Conta de recebimento";
  const travado = !!editarId && temBaixa;

  return (
    <Modal aberto titulo={titulo} onFechar={onFechar} largura={900}
      rodape={carregando ? undefined : (
        <>
          <Botao variante="fantasma" onClick={onFechar} disabled={salvando}>Voltar</Botao>
          {!editarId && <Botao onClick={() => salvar("clonar")} disabled={salvando}>Salvar e clonar</Botao>}
          {!editarId && <Botao onClick={() => salvar("nova")} disabled={salvando}>Salvar e nova em branco</Botao>}
          <Botao variante="primario" onClick={() => salvar("fechar")} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</Botao>
        </>
      )}>
      {carregando ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div style={{ display: "grid", gap: 4 }}>
          {erro && <div role="alert" style={{ background: "var(--err-bg)", color: "var(--err-ink)", border: "1px solid var(--err-line)", borderRadius: 10, padding: "8px 12px", fontSize: 13, marginBottom: 6 }}>{erro}</div>}
          {travado && <div style={{ background: "var(--warn-bg)", color: "var(--warn-ink)", borderRadius: 10, padding: "8px 12px", fontSize: 12.5 }}>Este lançamento tem baixa: valor e parcelamento ficam travados. Para mudar, volte as parcelas para em aberto.</div>}

          <div className="stfv-sec">Informações do lançamento</div>
          <div className="stfv-grid">
            <Campo rotulo={ehPagar ? "Fornecedor" : "Cliente"}>
              <PessoaPicker papel={ehPagar ? "fornecedor" : "cliente"} value={pessoa} onChange={setPessoa} onNova={novaPessoa} />
              {cadastrando !== null && (
                <PessoaModal pessoa={null} papel={ehPagar ? "fornecedor" : "cliente"} nomeInicial={cadastrando}
                  onFechar={() => setCadastrando(null)} onSalvo={() => undefined}
                  onCriada={(id) => { void cad.recarregar().then(() => setPessoa(id)); }} />
              )}
            </Campo>
            <Campo rotulo="Data de competência *"><Entrada type="date" value={competencia} onChange={(e) => setCompetencia(e.target.value)} /></Campo>
            <Campo rotulo="Descrição *"><Entrada value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
            <Campo rotulo="Valor *"><Entrada inputMode="decimal" value={valor} disabled={travado} onFocus={(e) => e.target.select()} onChange={(e) => setValor(e.target.value)} onBlur={() => setValor(brl(valorN))} /></Campo>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "10px 0 4px" }}>
            <input type="checkbox" className="stfv-chk" checked={usaRateio} onChange={(e) => setUsaRateio(e.target.checked)} /> Habilitar rateio
          </label>
          <div className="stfv-grid">
            <Campo rotulo="Categoria *"><CategoriaSelect tipo={ehPagar ? "despesa" : "receita"} value={categoria} onChange={setCategoria} disabled={usaRateio} /></Campo>
            <Campo rotulo="Centro de custo"><CentroSelect value={centro} onChange={setCentro} disabled={usaRateio} /></Campo>
            <Campo rotulo="Código de referência"><Entrada value={codigo} onChange={(e) => setCodigo(e.target.value)} /></Campo>
          </div>

          {usaRateio && (
            <div style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 12, marginTop: 8 }}>
              <div className="stfv-sec" style={{ marginTop: 0 }}>Informar categoria e centro de custo</div>
              {rateios.map((r, i) => (
                <div key={i} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 2fr auto", gap: 8, alignItems: "end", marginBottom: 8 }}>
                  <Campo rotulo="Categoria *"><CategoriaSelect tipo={ehPagar ? "despesa" : "receita"} value={r.categoria_id} onChange={(v) => mudarRateio(i, "categoria_id", v)} /></Campo>
                  <Campo rotulo="Valor total *"><Entrada inputMode="decimal" value={r.valor} onChange={(e) => mudarRateio(i, "valor", e.target.value)} /></Campo>
                  <Campo rotulo="Porcentagem *"><Entrada inputMode="decimal" value={r.percentual} onChange={(e) => mudarRateio(i, "percentual", e.target.value)} /></Campo>
                  <Campo rotulo="Centro de custo"><CentroSelect value={r.centro_custo_id} onChange={(v) => mudarRateio(i, "centro_custo_id", v)} /></Campo>
                  <Botao variante="fantasma" aria-label="Remover linha" disabled={rateios.length === 1} onClick={() => setRateios((rs) => rs.filter((_, j) => j !== i))}>✕</Botao>
                </div>
              ))}
              <Botao variante="fantasma" onClick={() => setRateios((rs) => [...rs, { categoria_id: null, centro_custo_id: null, valor: "0,00", percentual: "0,00" }])}>+ Adicionar categoria</Botao>
              <span style={{ fontSize: 12, color: "var(--ink3)", marginLeft: 12 }}>
                Soma: R$ {brl(rateios.reduce((s, r) => s + lerValor(r.valor), 0))} de R$ {brl(valorN)}
              </span>
            </div>
          )}

          {!ehPagar && (
            <>
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "10px 0 4px" }}>
                <input type="checkbox" className="stfv-chk" checked={usaNsu} onChange={(e) => setUsaNsu(e.target.checked)} /> Informar NSU?
              </label>
              {usaNsu && <div className="stfv-grid"><Campo rotulo="NSU" dica="Número da transação de cartão."><Entrada value={nsu} onChange={(e) => setNsu(e.target.value)} /></Campo></div>}
            </>
          )}

          {!editarId && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, margin: "12px 0 4px" }}>
              <input type="checkbox" className="stfv-chk" checked={repetir} onChange={(e) => setRepetir(e.target.checked)} /> Repetir lançamento?
            </label>
          )}

          <div className="stfv-sec">{repetir ? "Configurações de repetição" : "Condição de pagamento"}</div>
          {repetir ? (
            <div className="stfv-grid">
              <Campo rotulo="Configurações de repetição *">
                <Sel value={personalizar ? "custom" : preset} onChange={(e) => {
                  if (e.target.value === "custom") { setPersonalizar(true); return; }
                  setPersonalizar(false); setPreset(e.target.value);
                  const p = PRESETS.find((x) => x.id === e.target.value)!; setRec({ ...p.rec, dia_cobranca: rec.dia_cobranca });
                }}>
                  {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.rotulo}</option>)}
                  <option value="custom">{personalizar ? `${ROTULO_FREQ[rec.frequencia]}: a cada ${rec.intervalo}, ${rec.ocorrencias} vez(es)` : "Personalizar…"}</option>
                </Sel>
              </Campo>
              {personalizar && (
                <>
                  <Campo rotulo="Repetir a cada *"><Entrada type="number" min={1} value={rec.intervalo} onChange={(e) => setRec({ ...rec, intervalo: Math.max(1, Number(e.target.value) || 1) })} /></Campo>
                  <Campo rotulo="Frequência *">
                    <Sel value={rec.frequencia} onChange={(e) => setRec({ ...rec, frequencia: e.target.value as Recorrencia["frequencia"] })}>
                      {(Object.keys(ROTULO_FREQ) as Recorrencia["frequencia"][]).map((f) => <option key={f} value={f}>{ROTULO_FREQ[f]}</option>)}
                    </Sel>
                  </Campo>
                  <Campo rotulo="Término: após N ocorrências *"><Entrada type="number" min={1} max={360} value={rec.ocorrencias} onChange={(e) => setRec({ ...rec, ocorrencias: Math.max(1, Number(e.target.value) || 1) })} /></Campo>
                </>
              )}
              {rec.frequencia === "mes" && (
                <Campo rotulo="Cobrar sempre no">
                  <Sel value={rec.dia_cobranca == null ? "" : String(rec.dia_cobranca)} onChange={(e) => setRec({ ...rec, dia_cobranca: e.target.value === "" ? null : Number(e.target.value) })}>
                    <option value="">Mesmo dia do 1º vencimento ({Number(vencimento.slice(8, 10)) || "—"})</option>
                    {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}º dia do mês</option>)}
                    <option value={0}>Último dia do mês</option>
                  </Sel>
                </Campo>
              )}
              <Campo rotulo="1º vencimento *"><Entrada type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} /></Campo>
              <Campo rotulo="Forma de pagamento"><FormaSelect value={forma} onChange={setForma} /></Campo>
              <Campo rotulo={rotuloConta}><ContaSelect value={conta} onChange={setConta} /></Campo>
            </div>
          ) : (
            <div className="stfv-grid">
              <Campo rotulo="Parcelamento *">
                <Sel value={parcelas} onChange={(e) => { setParcelas(e.target.value); if (e.target.value !== "avista") setPago(false); }} disabled={travado || ehSerie}>
                  <option value="avista">À vista</option>
                  {Array.from({ length: 60 }, (_, i) => <option key={i + 1} value={String(i + 1)}>{i + 1}x</option>)}
                </Sel>
              </Campo>
              <Campo rotulo={nParc >= 2 ? "1º Vencimento *" : "Vencimento *"}><Entrada type="date" value={vencimento} disabled={travado && nParc >= 2} onChange={(e) => setVencimento(e.target.value)} /></Campo>
              {nParc >= 2 && <Campo rotulo="Intervalo entre parcelas (dias) *"><Entrada type="number" min={1} value={intervalo} disabled={travado} onChange={(e) => setIntervalo(e.target.value)} /></Campo>}
              <Campo rotulo="Forma de pagamento"><FormaSelect value={forma} onChange={setForma} /></Campo>
              <Campo rotulo={rotuloConta + (pago ? " *" : "")}><ContaSelect value={conta} onChange={setConta} /></Campo>
              {parcelas === "avista" && !travado && (
                <div style={{ display: "flex", gap: 18, alignItems: "center", paddingTop: 20 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                    <input type="checkbox" className="stfv-chk" checked={pago} onChange={(e) => { setPago(e.target.checked); if (e.target.checked) setAgendado(false); }} /> {ehPagar ? "Pago" : "Recebido"}
                  </label>
                  {ehPagar && !pago && (
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                      <input type="checkbox" className="stfv-chk" checked={agendado} onChange={(e) => setAgendado(e.target.checked)} /> Agendado
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          {previa.length > 0 && (
            <div style={{ marginTop: 10, border: "1px solid var(--line)", borderRadius: 12, overflow: "hidden" }}>
              <table className="stfv-tab">
                <thead><tr><th>Parcela</th><th>Vencimento</th><th className="num">Valor (R$)</th></tr></thead>
                <tbody>{previa.map((p) => <tr key={p.n}><td>{p.n}/{nParc}</td><td>{dataBR(p.venc)}</td><td className="num">{brl(p.v)}</td></tr>)}</tbody>
              </table>
            </div>
          )}

          <div className="stfv-sec">Observações</div>
          <textarea className="rel-input" rows={3} placeholder="Descreva observações relevantes sobre esse lançamento financeiro" value={obs} onChange={(e) => setObs(e.target.value)} />
          <p style={{ fontSize: 11.5, color: "var(--ink3)", marginTop: 6 }}>Anexos: depois de salvar, abra o lançamento (Ver detalhes) e use "Inserir anexos".</p>
        </div>
      )}

      <Modal aberto={perguntaEscopo} titulo="Edição de lançamento recorrente" onFechar={() => setPerguntaEscopo(false)} largura={520}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setPerguntaEscopo(false)}>Cancelar</Botao>
          <Botao variante="primario" onClick={() => { setPerguntaEscopo(false); void salvar("fechar", escopo); }}>Confirmar</Botao>
        </>}>
        <p style={{ fontSize: 13.5, marginBottom: 10 }}>As alterações neste lançamento devem ser refletidas:</p>
        {ESCOPOS.map((o) => (
          <label key={o.id} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13.5, padding: "6px 0" }}>
            <input type="radio" name="escopo" checked={escopo === o.id} onChange={() => setEscopo(o.id)} style={{ marginTop: 3 }} /> {o.rotulo}
          </label>
        ))}
      </Modal>
    </Modal>
  );
}

export function FormaSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Sel value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Selecione</option>
      {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{f}</option>)}
    </Sel>
  );
}
