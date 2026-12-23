// src/fin-stfv/ConciliacaoPage.tsx — Contas financeiras › Conciliação (mapa §5.3).
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ParcelaV } from "./db";
import { brl, dataBR, lerValor, r2, semAcento } from "./fmt";
import { saldos } from "./api";
import { buscarAbertos } from "./buscaConciliacao";
import { periodoDoOfx, ultimoPeriodo,
  AUTO_ROTULO, abertosParaConciliar, arquivar, buscarAsaas, ultimaSyncAsaas, type SyncAsaas, conciliarComNovo, conciliarComParcela, conciliarComTransferencia, desfazerConciliacao, importarExtrato, janela,
  lerOfx, linhasDoBanco, pendenciasPorConta, sugerir, type LinhaBanco,
  abertosDoTipo, conciliarComVarias, valorFinalItem, baixasParaJuntar, conciliarJuntando, type BaixaJa,
} from "./conciliacao";
import { Botao, Campo, CategoriaSelect, CentroSelect, ContaSelect, Entrada, PessoaPicker, Sel, msgErro, useAviso, useCad, useIndices } from "./comp";
import { PessoaModal } from "./CadastrosPages";

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

export default function ConciliacaoPage() {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const [pend, setPend] = useState<Record<string, number>>({});
  const [conta, setConta] = useState<string>("");
  const [aba, setAba] = useState<LinhaBanco["status"]>("pendente");
  const [tipo, setTipo] = useState<"todos" | "rec" | "pag">("todos");
  const [busca, setBusca] = useState("");
  const [linhas, setLinhas] = useState<LinhaBanco[] | null>(null);
  const [abertos, setAbertos] = useState<ParcelaV[]>([]);
  const [saldo, setSaldo] = useState(0);
  const [rodada, setRodada] = useState(0);
  const [importando, setImportando] = useState(false);
  const [lote, setLote] = useState(false);
  // 13/12: Asaas pela API
  const [asaasUlt, setAsaasUlt] = useState<SyncAsaas | null>(null);
  const [buscandoAsaas, setBuscandoAsaas] = useState(false);
  const ehAsaas = /^ASAAS/i.test(cad.contas.find((c) => c.id === conta)?.nome ?? "");
  useEffect(() => { if (ehAsaas) ultimaSyncAsaas().then(setAsaasUlt).catch(() => undefined); }, [ehAsaas, rodada]);
  async function puxarAsaas() {
    setBuscandoAsaas(true);
    try {
      const r = await buscarAsaas();
      const f = r.feitos ?? {};
      const feitos = Object.entries(f).map(([k, n]) => `${n} ${AUTO_ROTULO[k] ?? k}`).join(", ");
      recarregar(`Asaas: ${r.lidos ?? 0} movimento(s) lido(s)${feitos ? `; conciliado sozinho: ${feitos}` : ""}. ${r.pendentes ?? 0} para você conferir.`);
    } catch (e) { avisar(msgErro(e), true); } finally { setBuscandoAsaas(false); }
  }

  useEffect(() => {
    pendenciasPorConta().then((p) => {
      setPend(p);
      let pedida = ""; try { pedida = sessionStorage.getItem("stfv_conc_conta") ?? ""; sessionStorage.removeItem("stfv_conc_conta"); } catch { /* */ }
      setConta((c) => pedida || c || Object.entries(p).sort((a, b) => b[1] - a[1])[0]?.[0] || cad.contas[0]?.id || "");
    }).catch((e) => avisar(msgErro(e), true));
  }, [rodada, cad.contas, avisar]);
  useEffect(() => {
    if (!conta) return;
    let vivo = true; setLinhas(null);
    (async () => {
      const ls = await linhasDoBanco(conta, aba);
      const j = janela(ls);
      const [ab, s] = await Promise.all([aba === "pendente" && ls.length ? abertosParaConciliar(j.de, j.ate) : Promise.resolve([]), saldos()]);
      if (vivo) { setLinhas(ls); setAbertos(ab); setSaldo(s[conta] ?? 0); }
    })().catch((e) => { if (vivo) avisar(msgErro(e), true); });
    return () => { vivo = false; };
  }, [conta, aba, rodada, avisar]);
  const recarregar = useCallback((m?: string) => { setRodada((r) => r + 1); if (m) avisar(m); }, [avisar]);
  // 14/12 (Milena): sempre à vista o último período importado desta conta.
  const [ultPer, setUltPer] = useState<Awaited<ReturnType<typeof ultimoPeriodo>>>(null);
  useEffect(() => {
    if (!conta) return;
    let vivo = true;
    ultimoPeriodo(conta).then((u) => { if (vivo) setUltPer(u); }).catch(() => { if (vivo) setUltPer(null); });
    return () => { vivo = false; };
  }, [conta, rodada]);

  const visiveis = useMemo(() => (linhas ?? []).filter((l) => (tipo === "todos" || (tipo === "rec") === (l.valor > 0))
    && (!busca || semAcento(`${l.descricao ?? ""} ${brl(Math.abs(l.valor))}`).includes(semAcento(busca)))), [linhas, tipo, busca]);
  const pendenteValor = (aba === "pendente" ? linhas ?? [] : []).reduce((s, l) => s + l.valor, 0);
  // 12/12: só entram no lote as linhas cuja parcela sugerida é única E não é sugerida para outra linha (evita baixa dupla).
  const exatas = useMemo(() => {
    if (aba !== "pendente") return [];
    const cand = visiveis.map((l) => ({ l, s: sugerir(l, abertos) })).filter((x) => x.s.length === 1 && x.s[0].nivel === "Encontramos");
    const usos = new Map<string, number>();
    for (const x of visiveis) for (const sg of sugerir(x, abertos)) usos.set(sg.parcela.id, (usos.get(sg.parcela.id) ?? 0) + 1);
    return cand.filter((x) => usos.get(x.s[0].parcela.id) === 1);
  }, [aba, visiveis, abertos]);

  async function importar(arq: File | undefined) {
    if (!arq || !conta) return;
    setImportando(true);
    try {
      const txs = await lerOfx(arq);
      if (!txs.length) throw new Error("Não encontrei lançamentos nesse arquivo. Confira se é um extrato .OFX.");
      const per = await periodoDoOfx(arq).catch(() => null);
      const datas = txs.map((t) => t.data).sort();
      const de = per?.de ?? datas[0], ate = per?.ate ?? datas[datas.length - 1];
      const r = await importarExtrato(conta, txs);
      recarregar(`Extrato de ${dataBR(de)} a ${dataBR(ate)}: ${r.novas} lançamento(s) importado(s)${r.repetidas ? `; ${r.repetidas} já estavam importados` : ""}.`);
    } catch (e) { avisar(msgErro(e), true); } finally { setImportando(false); }
  }
  async function conciliarExatas() {
    setLote(true);
    let n = 0;
    try { for (const x of exatas) { await conciliarComParcela(x.l, x.s[0].parcela); n++; } recarregar(`${n} conciliação(ões) feita(s).`); }
    catch (e) { avisar(`${n} feitas; parou com erro: ${msgErro(e)}`, true); recarregar(); } finally { setLote(false); }
  }

  return (
    <div>
      <div className="stfv-barra">
        <Sel value={conta} onChange={(e) => setConta(e.target.value)} style={{ maxWidth: 320 }}>
          {cad.contas.filter((c) => c.ativa).map((c) => <option key={c.id} value={c.id}>{c.nome}{pend[c.id] ? ` · ${pend[c.id]} pendência(s)` : ""}</option>)}
        </Sel>
        <label className="qs-btn" style={{ cursor: importando ? "wait" : "pointer" }}>
          {importando ? "Importando…" : "Importar extrato (.OFX)"}
          <input type="file" accept=".ofx,.OFX,.xml,.XML" style={{ display: "none" }} disabled={importando} onChange={(e) => { void importar(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <span style={{ fontSize: 12.5, color: "var(--ink2)", background: "var(--card2)", border: "1px solid var(--line)", borderRadius: 8, padding: "4px 10px" }}>
          {ultPer
            ? <>Último período importado: <b>{dataBR(ultPer.de)} a {dataBR(ultPer.ate)}</b> · em {new Date(ultPer.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{ultPer.ateGeral > ultPer.ate ? <> · extrato no sistema até <b>{dataBR(ultPer.ateGeral)}</b></> : null}</>
            : "Nenhum extrato importado nesta conta ainda."}
        </span>
        {ehAsaas && (
          <>
            <Botao variante="primario" disabled={buscandoAsaas} onClick={puxarAsaas}>{buscandoAsaas ? "Buscando no Asaas…" : "Buscar do Asaas agora"}</Botao>
            <span style={{ fontSize: 12, color: "var(--ink3)" }}>
              Automático a cada 15 min (7h–22h){asaasUlt?.em ? ` · última: ${new Date(asaasUlt.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}
            </span>
          </>
        )}
        <span style={{ marginLeft: "auto", fontSize: 13, display: "flex", gap: 16 }}>
          <span>Saldo atual no sistema: <b>R$ {brl(saldo)}</b></span>
          {aba === "pendente" && <span>Valor pendente de conciliação: <b>R$ {brl(pendenteValor)}</b></span>}
        </span>
      </div>
      <div className="stfv-barra">
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={aba === "pendente"} onClick={() => setAba("pendente")}>Conciliações pendentes {pend[conta] ? <span className="qs-seg__n">{pend[conta]}</span> : null}</button>
          <button type="button" role="tab" aria-selected={aba === "conciliado"} onClick={() => setAba("conciliado")}>Conciliados</button>
          <button type="button" role="tab" aria-selected={aba === "arquivado"} onClick={() => setAba("arquivado")}>Arquivados</button>
        </div>
        <div className="qs-seg" role="tablist">
          <button type="button" role="tab" aria-selected={tipo === "todos"} onClick={() => setTipo("todos")}>Todos</button>
          <button type="button" role="tab" aria-selected={tipo === "rec"} onClick={() => setTipo("rec")}>Recebimentos</button>
          <button type="button" role="tab" aria-selected={tipo === "pag"} onClick={() => setTipo("pag")}>Pagamentos</button>
        </div>
        <input className="rel-input" style={{ maxWidth: 260 }} placeholder="Pesquise o lançamento bancário" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {exatas.length > 0 && <Botao variante="primario" disabled={lote} onClick={conciliarExatas}>{lote ? "Conciliando…" : `Conciliar os ${exatas.length} "Encontramos"`}</Botao>}
      </div>
      {linhas === null ? <p style={{ color: "var(--ink3)" }}>Carregando…</p>
        : !visiveis.length ? <p style={{ color: "var(--ink3)", padding: 20 }}>{aba === "pendente" ? (ehAsaas ? "Sem pendências no Asaas." : "Sem pendências. Importe o extrato .OFX do banco para conciliar.") : "Nada aqui."}</p>
        : visiveis.map((l) => <LinhaConc key={l.id} l={l} abertos={abertos} onFeito={recarregar} onErro={(m) => avisar(m, true)} />)}
      {aviso}
    </div>
  );
}

export function LinhaConc({ l, abertos, onFeito, onErro }: { l: LinhaBanco; abertos: ParcelaV[]; onFeito: (m: string) => void; onErro: (m: string) => void }) {
  const idx = useIndices();
  const cadL = useCad();
  /** 14/12 (Milena): cadastrar cliente/fornecedor direto daqui — 15/12: no formulário completo (CPF/CNPJ…), nome já preenchido. */
  const [cadastrando, setCadastrando] = useState<string | null>(null);
  const sug = useMemo(() => sugerir(l, abertos), [l, abertos]);
  const [aba, setAba] = useState<"sug" | "novo" | "transf" | "buscar" | "ja">(sug.length ? "sug" : "novo");
  const [desc, setDesc] = useState(l.descricao ?? "");
  const [cat, setCat] = useState<string | null>(null);
  const [pessoa, setPessoa] = useState<string | null>(null);
  const [centro, setCentro] = useState<string | null>(null);
  const [destino, setDestino] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const saida = l.valor < 0;
  const rodar = async (fn: () => Promise<void>, msg: string) => { setOcupado(true); try { await fn(); onFeito(msg); } catch (e) { onErro(msgErro(e)); } finally { setOcupado(false); } };
  const d = new Date(`${l.data}T12:00:00`);
  const ladoBanco = (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12, color: "var(--ink3)" }}>{dataBR(l.data)} · {DIAS[d.getDay()]}</div>
      <div style={{ fontSize: 17, fontWeight: 700, color: saida ? "var(--err-ink)" : "var(--ink)" }}>{saida ? "-" : "+"} R$ {brl(Math.abs(l.valor))}</div>
      <div style={{ fontSize: 13, color: "var(--ink2)", wordBreak: "break-word" }}>{l.descricao || "—"}</div>
      {l.auto && (l.auto.startsWith("conferir:")
        ? <div style={{ fontSize: 12, color: "var(--warn-ink)", marginTop: 4 }}>⚠ {l.auto.slice(9).trim()}</div>
        : <div style={{ fontSize: 12, color: "var(--green, #15803D)", marginTop: 4 }}>✓ {AUTO_ROTULO[l.auto] ?? l.auto}</div>)}
    </div>
  );
  if (l.status !== "pendente") {
    return (
      <div className="rel-card" style={{ padding: 12, marginBottom: 8, display: "flex", gap: 16, alignItems: "center", justifyContent: "space-between" }}>
        {ladoBanco}
        <div style={{ display: "flex", gap: 8 }}>
          {l.status === "conciliado"
            ? <Botao disabled={ocupado} onClick={() => { if (confirm("Desfazer a conciliação? A baixa/transferência criada por ela será apagada.")) void rodar(() => desfazerConciliacao(l), "Conciliação desfeita."); }}>Desfazer conciliação</Botao>
            : <Botao disabled={ocupado} onClick={() => rodar(() => arquivar(l, true), "Voltou para pendentes.")}>Voltar para pendentes</Botao>}
        </div>
      </div>
    );
  }
  return (
    <div className="rel-card" style={{ padding: 12, marginBottom: 10, display: "grid", gridTemplateColumns: "minmax(200px, 1fr) minmax(320px, 2fr)", gap: 16 }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 8 }}>
        <div><div style={{ fontSize: 11, fontWeight: 600, color: "var(--ink3)", marginBottom: 4 }}>LANÇAMENTO DO BANCO</div>{ladoBanco}</div>
        <div><Botao variante="fantasma" disabled={ocupado} onClick={() => rodar(() => arquivar(l), "Arquivado.")}>Arquivar</Botao></div>
      </div>
      <div style={{ borderLeft: "1px solid var(--line)", paddingLeft: 16 }}>
        <div className="qs-seg" role="tablist" style={{ marginBottom: 10 }}>
          <button type="button" role="tab" aria-selected={aba === "sug"} onClick={() => setAba("sug")}>Sugestões {sug.length ? <span className="qs-seg__n">{sug.length}</span> : null}</button>
          <button type="button" role="tab" aria-selected={aba === "novo"} onClick={() => setAba("novo")}>Novo lançamento</button>
          <button type="button" role="tab" aria-selected={aba === "transf"} onClick={() => setAba("transf")}>Nova transferência</button>
          <button type="button" role="tab" aria-selected={aba === "buscar"} onClick={() => setAba("buscar")}>Buscar lançamento</button>
          <button type="button" role="tab" aria-selected={aba === "ja"} onClick={() => setAba("ja")} title="Repasse (ex.: Pagar.me) de clientes que já estão baixados">Já baixados</button>
        </div>
        {aba === "sug" && (!sug.length ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Nenhum lançamento em aberto com o mesmo valor perto dessa data.</p> : sug.map((s) => (
          <div key={s.parcela.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
            <div style={{ fontSize: 13 }}>
              <span className="stfv-sit" style={{ background: s.nivel === "Encontramos" ? "var(--ok-bg, #E7F6EC)" : "var(--warn-bg)", color: s.nivel === "Encontramos" ? "var(--green, #15803D)" : "var(--warn-ink)", marginRight: 6 }}>{s.nivel}</span>
              <b>{s.parcela.descricao}</b> · venc. {dataBR(s.parcela.vencimento)} · R$ {brl(s.parcela.saldo)}{s.parcela.pessoa_id ? ` · ${idx.pessoa[s.parcela.pessoa_id]?.nome}` : ""}
            </div>
            <Botao variante="primario" disabled={ocupado} onClick={() => rodar(() => conciliarComParcela(l, s.parcela), "Conciliado.")}>Conciliar</Botao>
          </div>
        )))}
        {aba === "novo" && (
          <div style={{ display: "grid", gap: 8 }}>
            {/* 16/12 (Milena): campos com nome, 2 por linha (igual Conta Azul) — a descrição aparece inteira. */}
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Campo rotulo="Descrição *"><Entrada value={desc} onChange={(e) => setDesc(e.target.value)} /></Campo>
              <Campo rotulo="Categoria *"><CategoriaSelect tipo={saida ? "despesa" : "receita"} value={cat} onChange={setCat} /></Campo>
              <Campo rotulo={saida ? "Fornecedor" : "Cliente"}><PessoaPicker papel={saida ? "fornecedor" : "cliente"} value={pessoa} onChange={setPessoa}
                onNova={(nome) => setCadastrando(nome)} /></Campo>
              {cadastrando !== null && (
                <PessoaModal pessoa={null} papel={saida ? "fornecedor" : "cliente"} nomeInicial={cadastrando}
                  onFechar={() => setCadastrando(null)} onSalvo={() => undefined}
                  onCriada={(id) => { void cadL.recarregar().then(() => setPessoa(id)); }} />
              )}
              <Campo rotulo="Centro de custo"><CentroSelect value={centro} onChange={setCentro} /></Campo>
            </div>
            <div><Botao variante="primario" disabled={ocupado || !desc.trim() || !cat} onClick={() => rodar(() => conciliarComNovo(l, { descricao: desc.trim(), categoria_id: cat!, pessoa_id: pessoa, centro_custo_id: centro }), "Lançamento criado e conciliado.")}>Conciliar</Botao>
              <span style={{ fontSize: 12, color: "var(--ink3)", marginLeft: 8 }}>Cria a {saida ? "despesa já paga" : "receita já recebida"} na data do banco.</span></div>
          </div>
        )}
        {aba === "transf" && (
          <div style={{ display: "grid", gap: 8 }}>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
              <Campo rotulo="Descrição *"><Entrada value={desc} onChange={(e) => setDesc(e.target.value)} /></Campo>
              <ContaSelect value={destino} onChange={setDestino} vazio={saida ? "Conta de destino *" : "Conta de origem *"} />
            </div>
            <div><Botao variante="primario" disabled={ocupado || !desc.trim() || !destino || destino === l.conta_id} onClick={() => rodar(() => conciliarComTransferencia(l, destino!, desc.trim()), "Conciliado. Se a transferência já estava lançada, foi ligada a ela (sem duplicar).")}>Conciliar</Botao></div>
          </div>
        )}
        {aba === "buscar" && <BuscarVarios l={l} ocupado={ocupado} rodar={rodar} />}
        {aba === "ja" && <JuntarBaixados l={l} ocupado={ocupado} rodar={rodar} />}
      </div>
    </div>
  );
}

// ── 15/12 (Milena): Buscar lançamento = marcar VÁRIOS até bater com o banco (igual Conta Azul) ──────────
type SelItem = { valor: string; juros: string; multa: string; desconto: string };
function BuscarVarios({ l, ocupado, rodar }: { l: LinhaBanco; ocupado: boolean; rodar: (fn: () => Promise<void>, msg: string) => Promise<void> }) {
  const idx = useIndices();
  const saida = l.valor < 0;
  const [todosAbertos, setTodos] = useState<ParcelaV[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [marcados, setMarcados] = useState<Record<string, SelItem>>({});
  useEffect(() => { let vivo = true; abertosDoTipo(saida ? "pagar" : "receber").then((x) => { if (vivo) setTodos(x); }).catch((e) => { if (vivo) { setTodos([]); setErro(msgErro(e)); } }); return () => { vivo = false; }; }, [saida]);
  const banco = r2(Math.abs(l.valor));
  const nomeDe = (p: ParcelaV) => (p.pessoa_id ? idx.pessoa[p.pessoa_id]?.nome ?? "" : "");
  const escolhidos = (todosAbertos ?? []).filter((p) => marcados[p.id]);
  const itens = escolhidos.map((p) => ({ parcela: p, valor: lerValor(marcados[p.id].valor), juros: lerValor(marcados[p.id].juros), multa: lerValor(marcados[p.id].multa), desconto: lerValor(marcados[p.id].desconto) }));
  const total = r2(itens.reduce((s, i) => s + valorFinalItem(i), 0));
  const dif = r2(banco - total);
  const bate = itens.length > 0 && Math.abs(dif) < 0.005;
  // Busca: descrição, cliente/fornecedor ou valor, em TODAS as contas (17/12, Milena); regra em ./buscaConciliacao.
  const lista = useMemo(() => buscarAbertos((todosAbertos ?? []).filter((p) => !marcados[p.id]), { texto: q, contaId: l.conta_id, data: l.data, nomeDe }),
    [todosAbertos, q, marcados, idx, l.conta_id, l.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const outraConta = (p: ParcelaV) => (p.conta_id && p.conta_id !== l.conta_id ? idx.conta[p.conta_id]?.nome ?? "outra conta" : null);
  // 16/12 (Milena): vai marcando até preencher o valor do banco. Se o lançamento é maior do que falta, já vem
  // com "valor a baixar" = o que falta (baixa parcial) — dá pra mudar na tabela.
  function marcar(p: ParcelaV) {
    const falta = dif > 0.004 ? dif : 0;
    const valor = falta > 0 && p.saldo > falta + 0.004 ? falta : p.saldo;
    setMarcados((m) => ({ ...m, [p.id]: { valor: brl(valor), juros: "0,00", multa: "0,00", desconto: "0,00" } }));
  }
  function tirar(id: string) { setMarcados((m) => { const n = { ...m }; delete n[id]; return n; }); }
  const mudar = (id: string, k: keyof SelItem, v: string) => setMarcados((m) => ({ ...m, [id]: { ...m[id], [k]: v } }));
  const fmt = (id: string, k: keyof SelItem) => setMarcados((m) => ({ ...m, [id]: { ...m[id], [k]: brl(lerValor(m[id][k])) } }));
  const cel: React.CSSProperties = { padding: "4px 6px", fontSize: 12.5, verticalAlign: "middle" };
  const inp = (id: string, k: keyof SelItem) => (
    <input className="rel-input" inputMode="decimal" style={{ width: 92, textAlign: "right", padding: "4px 6px", fontSize: 12.5 }} aria-label={k}
      value={marcados[id][k]} onChange={(e) => mudar(id, k, e.target.value)} onBlur={() => fmt(id, k)} />
  );
  return (
    <div>
      <Entrada placeholder="Descrição, cliente/fornecedor ou valor" value={q} onChange={(e) => setQ(e.target.value)} />
      {erro && <p style={{ color: "var(--err-ink)", fontSize: 12.5 }}>{erro}</p>}
      {todosAbertos === null ? <p style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>Carregando lançamentos em aberto…</p> : (
        <div style={{ maxHeight: 260, overflowY: "auto", marginTop: 4 }}>
          {lista.map((p) => (
            <label key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" className="stfv-chk" checked={false} onChange={() => marcar(p)} />
              <span style={{ flex: 1, minWidth: 0 }}><b>{p.descricao}</b>{nomeDe(p) ? ` · ${nomeDe(p)}` : ""} · venc. {dataBR(p.vencimento)}{outraConta(p) ? <span style={{ color: "var(--warn-ink)" }}> · previsto em {outraConta(p)}</span> : null}</span>
              <span style={{ whiteSpace: "nowrap" }}>em aberto <b>R$ {brl(p.saldo)}</b></span>
            </label>
          ))}
          {!lista.length && <p style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>Nenhum lançamento em aberto com esse texto ou valor.</p>}
        </div>
      )}
      {escolhidos.length > 0 && (
        <div style={{ marginTop: 10, border: "1px solid var(--line)", borderRadius: 10, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr style={{ background: "var(--bg2, #F6F7F9)", fontSize: 11.5, color: "var(--ink3)", textAlign: "right" }}>
              <th style={{ ...cel, textAlign: "left" }}>Selecionados</th><th style={cel}>Valor a baixar</th><th style={cel}>Juros</th><th style={cel}>Multa</th><th style={cel}>Desconto</th><th style={cel}>Valor final</th><th style={cel} />
            </tr></thead>
            <tbody>
              {itens.map((i) => (
                <tr key={i.parcela.id} style={{ borderTop: "1px solid var(--line)" }}>
                  <td style={{ ...cel, minWidth: 180 }}>
                    <div style={{ fontWeight: 600 }}>{i.parcela.descricao}</div>
                    <div style={{ color: "var(--ink3)", fontSize: 11.5 }}>{nomeDe(i.parcela) ? `${nomeDe(i.parcela)} · ` : ""}venc. {dataBR(i.parcela.vencimento)} · em aberto R$ {brl(i.parcela.saldo)}{i.valor < i.parcela.saldo - 0.004 ? " · baixa parcial" : ""}{outraConta(i.parcela) ? ` · previsto em ${outraConta(i.parcela)}; a baixa sai na conta deste extrato` : ""}</div>
                  </td>
                  <td style={{ ...cel, textAlign: "right" }}>{inp(i.parcela.id, "valor")}</td>
                  <td style={{ ...cel, textAlign: "right" }}>{inp(i.parcela.id, "juros")}</td>
                  <td style={{ ...cel, textAlign: "right" }}>{inp(i.parcela.id, "multa")}</td>
                  <td style={{ ...cel, textAlign: "right" }}>{inp(i.parcela.id, "desconto")}</td>
                  <td style={{ ...cel, textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>R$ {brl(valorFinalItem(i))}</td>
                  <td style={cel}><button type="button" aria-label="Tirar da lista" title="Tirar da lista" onClick={() => tirar(i.parcela.id)} style={{ color: "var(--err-ink)" }}>✕</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16, marginTop: 10, fontSize: 13 }}>
        <span>Banco: <b>R$ {brl(banco)}</b></span>
        <span>Selecionado: <b>R$ {brl(total)}</b></span>
        <span>Diferença: <b style={{ color: bate ? "var(--green, #15803D)" : "var(--warn-ink)" }}>R$ {brl(dif)}</b></span>
        <span style={{ flex: 1 }} />
        <Botao variante="primario" disabled={ocupado || !bate}
          onClick={() => rodar(() => conciliarComVarias(l, itens), itens.length > 1 ? `Conciliado com ${itens.length} lançamentos.` : "Conciliado.")}>
          Conciliar{itens.length > 1 ? ` ${itens.length} lançamentos` : ""}
        </Botao>
      </div>
      {itens.length > 0 && !bate && (
        <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 4 }}>
          {dif > 0 ? `Faltam R$ ${brl(dif)}: marque mais lançamentos ou some juros/multa.` : `Passou R$ ${brl(-dif)}: diminua o valor a baixar (fica parcial) ou lance desconto.`}
        </p>
      )}
    </div>
  );
}

// ── 23/12 (Milena): "Já baixados" — o banco mostra UM valor (repasse da Pagar.me) de vários clientes que JÁ estão
// baixados (vieram do Conta Azul). Marca as baixas até bater; não baixa de novo, só liga. Sobrou = taxa do repasse.
function JuntarBaixados({ l, ocupado, rodar }: { l: LinhaBanco; ocupado: boolean; rodar: (fn: () => Promise<void>, msg: string) => Promise<void> }) {
  const idx = useIndices();
  const [lista, setLista] = useState<BaixaJa[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [marc, setMarc] = useState<Set<string>>(new Set());
  const [cat, setCat] = useState<string | null>(null);
  useEffect(() => { let vivo = true; baixasParaJuntar(l).then((x) => { if (vivo) setLista(x); }).catch((e) => { if (vivo) { setLista([]); setErro(msgErro(e)); } }); return () => { vivo = false; }; }, [l]);
  const banco = r2(Math.abs(l.valor));
  const nomeDe = (b: BaixaJa) => (b.pessoa_id ? idx.pessoa[b.pessoa_id]?.nome ?? "" : "");
  const escolhidas = (lista ?? []).filter((b) => marc.has(b.id));
  const soma = r2(escolhidas.reduce((s, b) => s + b.valor, 0));
  const dif = r2(soma - banco);
  const bate = escolhidas.length > 0 && Math.abs(dif) < 0.005;
  const comTaxa = escolhidas.length > 0 && dif > 0.004;
  const t = semAcento(q.trim().toLowerCase());
  const visiveis = (lista ?? []).filter((b) => !t || semAcento(`${b.descricao} ${nomeDe(b)} ${brl(b.valor)} ${dataBR(b.data)}`.toLowerCase()).includes(t));
  const alternar = (id: string) => setMarc((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const doDia = visiveis.filter((b) => b.data === l.data);
  return (
    <div>
      <p style={{ fontSize: 12.5, color: "var(--ink3)", margin: "0 0 6px" }}>
        Baixas que <b>já estão lançadas</b> nesta conta (até 15 dias antes). Marque as que formam este valor do banco: nada é baixado de novo, só fica ligado.
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <div style={{ flex: 1 }}><Entrada placeholder="Cliente, descrição, valor ou data" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {doDia.length > 0 && <Botao variante="secundario" disabled={ocupado} onClick={() => setMarc(new Set([...marc, ...doDia.map((b) => b.id)]))}>Marcar as do dia {dataBR(l.data)} ({doDia.length})</Botao>}
        {marc.size > 0 && <Botao variante="fantasma" disabled={ocupado} onClick={() => setMarc(new Set())}>Limpar</Botao>}
      </div>
      {erro && <p style={{ color: "var(--err-ink)", fontSize: 12.5 }}>{erro}</p>}
      {lista === null ? <p style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>Carregando baixas…</p> : (
        <div style={{ maxHeight: 300, overflowY: "auto", marginTop: 4 }}>
          {visiveis.map((b) => (
            <label key={b.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" className="stfv-chk" checked={marc.has(b.id)} onChange={() => alternar(b.id)} />
              <span style={{ flex: 1, minWidth: 0 }}><b>{nomeDe(b) || b.descricao}</b>{nomeDe(b) ? ` · ${b.descricao}` : ""} · baixado em {dataBR(b.data)}</span>
              <span style={{ whiteSpace: "nowrap" }}><b>R$ {brl(b.valor)}</b></span>
            </label>
          ))}
          {!visiveis.length && <p style={{ fontSize: 12.5, color: "var(--ink3)", marginTop: 6 }}>Nenhuma baixa solta nesta conta perto dessa data.</p>}
        </div>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 16, marginTop: 10, fontSize: 13 }}>
        <span>Banco: <b>R$ {brl(banco)}</b></span>
        <span>Marcadas ({escolhidas.length}): <b>R$ {brl(soma)}</b></span>
        <span>Diferença: <b style={{ color: bate ? "var(--green, #15803D)" : "var(--warn-ink)" }}>R$ {brl(r2(banco - soma))}</b></span>
        <span style={{ flex: 1 }} />
        <Botao variante="primario" disabled={ocupado || !(bate || (comTaxa && cat))}
          onClick={() => rodar(() => conciliarJuntando(l, escolhidas, comTaxa && cat ? { categoria_id: cat } : null), `Conciliado com ${escolhidas.length} baixa(s) já lançada(s)${comTaxa ? " + taxa do repasse" : ""}.`)}>
          Conciliar{escolhidas.length > 1 ? ` ${escolhidas.length} baixas` : ""}
        </Botao>
      </div>
      {comTaxa && (
        <div style={{ display: "grid", gap: 6, marginTop: 8, gridTemplateColumns: "minmax(240px, 360px)" }}>
          <p style={{ fontSize: 12.5, color: "var(--ink2)", margin: 0 }}>O banco veio R$ {brl(dif)} menor que as baixas: é a taxa do repasse? Escolha a categoria e ela entra como despesa já paga em {dataBR(l.data)}.</p>
          <Campo rotulo="Categoria da taxa *"><CategoriaSelect tipo={l.valor < 0 ? "receita" : "despesa"} value={cat} onChange={setCat} /></Campo>
        </div>
      )}
      {escolhidas.length > 0 && dif < -0.004 && <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 4 }}>Faltam R$ {brl(-dif)}: marque mais baixas.</p>}
    </div>
  );
}
