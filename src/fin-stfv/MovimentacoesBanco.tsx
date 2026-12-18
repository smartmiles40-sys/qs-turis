// src/fin-stfv/MovimentacoesBanco.tsx
// -----------------------------------------------------------------------------
// 18/12 (Milena): "Movimentações por banco" — mesma estrutura do Conta Azul
// (Contas financeiras › conta › Movimentações). Escolhe o banco e o mês e vê,
// dia a dia, o que está lançado no sistema ao lado do que mexeu no banco
// (extrato importado). Filtros: Tudo / Dias sem pendências / Dias com pendências.
// Regras em movBancoRegras.ts.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { fin, ok, todos } from "./db";
import { excluirLancamentos, excluirTransferencia, saldos } from "./api";
import { abertosParaConciliar, arquivar, desfazerConciliacao, janela, ultimoPeriodo, type LinhaBanco } from "./conciliacao";
import { Botao, MenuAcoes, Modal, Sel, useAviso, useCad, msgErro } from "./comp";
import type { ParcelaV, TipoLanc } from "./db";
import { LinhaConc } from "./ConciliacaoPage";
import LancamentoForm from "./LancamentoForm";
import { DetalheModal } from "./Janelas";
import { brl, dataBR, deYmd, hoje, nomeMes, somaDias, ymd } from "./fmt";
import { diaTemPendencia, montarDias, ROTULO_SITUACAO, type Dia, type MovSis, type Par, type Situacao } from "./movBancoRegras";

const CHAVE_CONTA = "stfv_mov_conta";
const SEMANA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
type Filtro = "tudo" | "ok" | "pend";
type Aba = "mov" | "pend";

const COR: Record<Situacao, { bg: string; ink: string }> = {
  conciliado: { bg: "var(--ok-bg, #E7F6EC)", ink: "var(--green, #15803D)" },
  pendente: { bg: "var(--warn-bg)", ink: "var(--warn-ink)" },
  so_sistema: { bg: "var(--warn-bg)", ink: "var(--warn-ink)" },
  sem_extrato: { bg: "var(--err-bg, #FDECEC)", ink: "var(--err-ink)" },
  arquivado: { bg: "var(--zebra, #F1F3F5)", ink: "var(--ink3)" },
};

interface Dados { dias: Dia[]; linhas: Record<string, LinhaBanco>; pendentesTotal: { n: number; valor: number }; ult: Awaited<ReturnType<typeof ultimoPeriodo>>; saldoAtual: number }

export default function MovimentacoesBanco() {
  const cad = useCad();
  const [aviso, avisar] = useAviso();
  const contasLista = useMemo(() => [...cad.contas].sort((a, b) => Number(b.ativa) - Number(a.ativa) || a.ordem - b.ordem || a.nome.localeCompare(b.nome)), [cad.contas]);
  const [contaId, setContaId] = useState<string>(() => {
    try { return sessionStorage.getItem(CHAVE_CONTA) ?? ""; } catch { return ""; }
  });
  const [mes, setMes] = useState(() => hoje().slice(0, 7));
  const [aba, setAba] = useState<Aba>("mov");
  const [filtro, setFiltro] = useState<Filtro>("tudo");
  const [dados, setDados] = useState<Dados | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  const [rodada, setRodada] = useState(0);
  const [conc, setConc] = useState<{ l: LinhaBanco; abertos: ParcelaV[] | null } | null>(null);
  const [detalhe, setDetalhe] = useState<string | null>(null);
  const [editar, setEditar] = useState<{ id: string; tipo: TipoLanc } | null>(null);
  const recarregar = (msg?: string) => { if (msg) avisar(msg); setRodada((n) => n + 1); };
  const rodar = async (fn: () => Promise<unknown>, msg: string) => { try { await fn(); recarregar(msg); } catch (e) { avisar(msgErro(e), true); } };

  useEffect(() => {
    if (contaId || !contasLista.length) return;
    setContaId((contasLista.find((c) => c.padrao && c.ativa) ?? contasLista.find((c) => c.ativa) ?? contasLista[0]).id);
  }, [contaId, contasLista]);
  useEffect(() => { try { if (contaId) sessionStorage.setItem(CHAVE_CONTA, contaId); } catch { /* */ } }, [contaId]);

  const conta = cad.contas.find((c) => c.id === contaId);
  const de = `${mes}-01`;
  const ate = ymd(new Date(deYmd(de).getFullYear(), deYmd(de).getMonth() + 1, 0));

  useEffect(() => {
    if (!conta) return;
    let vivo = true;
    setCarregando(true);
    (async () => {
      // Janela ±10 dias para achar o par de um lançamento conciliado com o extrato de outro dia.
      const jDe = somaDias(de, -10), jAte = somaDias(ate, 10);
      const [movs, exts, sal, ult, pend, depois] = await Promise.all([
        todos<MovSis>((a, b) => fin.from("stfv_v_movimentos").select("id, origem, tipo, data, valor, descricao, categoria_id, pessoa_id, lancamento_id")
          .eq("conta_id", conta.id).gte("data", jDe).lte("data", jAte).order("data").order("id").range(a, b)),
        todos<LinhaBanco>((a, b) => fin.from("stfv_extrato_bancario").select("*")
          .eq("conta_id", conta.id).gte("data", jDe).lte("data", jAte).order("data").order("id").range(a, b)),
        saldos(),
        ultimoPeriodo(conta.id),
        todos<{ valor: number }>((a, b) => fin.from("stfv_extrato_bancario").select("valor").eq("conta_id", conta.id).eq("status", "pendente").order("id").range(a, b)),
        // Saldo no começo do mês = saldo de hoje − tudo o que entrou/saiu do 1º dia do mês em diante.
        todos<{ valor: number; data: string }>((a, b) => fin.from("stfv_v_movimentos").select("valor, data").eq("conta_id", conta.id).gte("data", de).order("id").range(a, b)),
      ]);
      const ms = movs.map((m) => ({ ...m, valor: Number(m.valor) }));
      const es = exts.map((e) => ({ ...e, valor: Number(e.valor) }));
      const extratoDe: Record<string, string> = {};
      const idsBaixa = ms.filter((m) => m.origem === "baixa").map((m) => m.id);
      for (let i = 0; i < idsBaixa.length; i += 200) {
        const r = ok(await fin.from("stfv_baixas").select("id, extrato_id").in("id", idsBaixa.slice(i, i + 200)).not("extrato_id", "is", null)) as { id: string; extrato_id: string }[];
        for (const x of r) extratoDe[x.id] = x.extrato_id;
      }
      const saldoAtual = sal[conta.id] ?? Number(conta.saldo_inicial);
      const desdeInicial = (d: string) => !conta.saldo_inicial_data || d >= conta.saldo_inicial_data;
      const saldoAntes = saldoAtual - depois.filter((x) => desdeInicial(x.data)).reduce((s, x) => s + Number(x.valor), 0);
      const dias = montarDias({ de, ate, movs: ms, exts: es, extratoDe, saldoAntes });
      if (vivo) setDados({ dias, ult, linhas: Object.fromEntries(es.map((e) => [e.id, e])), saldoAtual, pendentesTotal: { n: pend.length, valor: pend.reduce((s, x) => s + Number(x.valor), 0) } });
    })().catch((e) => avisar(msgErro(e), true)).finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [conta, de, ate, avisar, rodada]);

  const dias = dados?.dias ?? [];
  const comPend = dias.filter(diaTemPendencia);
  const filtroEf: Filtro = aba === "pend" ? "pend" : filtro;
  const visiveis = (filtroEf === "ok" ? dias.filter((d) => !diaTemPendencia(d)) : filtroEf === "pend" ? comPend : dias).slice().reverse();
  const mover = (n: number) => { const d = deYmd(de); setMes(ymd(new Date(d.getFullYear(), d.getMonth() + n, 1)).slice(0, 7)); };
  const irConc = () => { try { sessionStorage.setItem("stfv_conc_conta", contaId); } catch { /* */ } window.location.hash = "#financeiro-stfv/conciliacao"; };
  const nomeCat = (id: string | null) => (id ? cad.categorias.find((c) => c.id === id)?.nome ?? "" : "");
  const nomePessoa = (id: string | null) => (id ? cad.pessoas.find((p) => p.id === id)?.nome ?? "" : "");

  async function abrirConciliar(id: string) {
    const l = dados?.linhas[id];
    if (!l) return;
    setConc({ l, abertos: null });
    try { const j = janela([l]); const ab = await abertosParaConciliar(j.de, j.ate); setConc((c) => (c && c.l.id === l.id ? { ...c, abertos: ab } : c)); }
    catch (e) { avisar(msgErro(e), true); setConc(null); }
  }
  /** Ações da linha: as do lançamento do sistema (m) e, na 1ª linha do par, as do extrato. */
  const acoes = (p: Par, m: MovSis | undefined, primeira: boolean) => {
    const itens: { rotulo: string; onClick: () => void; perigo?: boolean }[] = [];
    const l = p.ext ? dados?.linhas[p.ext.id] : undefined;
    if (primeira && l) {
      if (l.status === "pendente") {
        itens.push({ rotulo: "Conciliar", onClick: () => void abrirConciliar(l.id) });
        itens.push({ rotulo: "Ignorar (arquivar)", onClick: () => void rodar(() => arquivar(l), "Linha do banco ignorada.") });
      } else if (l.status === "conciliado") {
        itens.push({ rotulo: "Desfazer conciliação", perigo: true, onClick: () => { if (confirm("Desfazer a conciliação? A baixa/transferência criada por ela será apagada e a linha do banco volta para pendente.")) void rodar(() => desfazerConciliacao(l), "Conciliação desfeita."); } });
      } else {
        itens.push({ rotulo: "Voltar para pendentes", onClick: () => void rodar(() => arquivar(l, true), "Voltou para pendentes.") });
      }
    }
    if (m) {
      const nome = p.sis.length > 1 ? ` · ${(m.descricao ?? "").slice(0, 28)}` : "";
      if (m.origem === "baixa" && m.lancamento_id) {
        const tipo: TipoLanc = m.tipo === "pagar" ? "pagar" : "receber";
        itens.push({ rotulo: `Ver detalhes${nome}`, onClick: () => setDetalhe(m.lancamento_id) });
        itens.push({ rotulo: `Editar lançamento${nome}`, onClick: () => setEditar({ id: m.lancamento_id!, tipo }) });
        if (!p.ext) {
          itens.push({ rotulo: `Voltar para em aberto${nome}`, onClick: () => { if (confirm(`Apagar este ${tipo === "pagar" ? "pagamento" : "recebimento"} (R$ ${brl(m.valor)})? O lançamento continua, só volta para em aberto.`)) void rodar(async () => ok(await fin.from("stfv_baixas").delete().eq("id", m.id)), "Voltou para em aberto."); } });
          itens.push({ rotulo: `Excluir lançamento${nome}`, perigo: true, onClick: () => { if (confirm(`Excluir o lançamento "${m.descricao ?? ""}" inteiro (todas as parcelas)?`)) void rodar(() => excluirLancamentos([m.lancamento_id!]), "Lançamento excluído."); } });
        }
      } else if (m.origem !== "baixa" && !p.ext) {
        itens.push({ rotulo: `Excluir transferência${nome}`, perigo: true, onClick: () => { if (confirm("Excluir esta transferência (sai das duas contas)?")) void rodar(() => excluirTransferencia(m.id), "Transferência excluída."); } });
      }
    }
    return itens;
  };

  return (
    <div>
      <style>{CSS}</style>
      <div className="stfv-barra" style={{ flexWrap: "wrap", gap: 10 }}>
        <Sel value={contaId} onChange={(e) => { setContaId(e.target.value); setAbertos({}); }} style={{ maxWidth: 320 }}>
          {contasLista.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.ativa ? "" : " (inativa)"}</option>)}
        </Sel>
        <div className="mvb-mes">
          <button type="button" onClick={() => mover(-1)} aria-label="Mês anterior">‹</button>
          <b>{nomeMes(deYmd(de).getMonth())} de {deYmd(de).getFullYear()}</b>
          <button type="button" onClick={() => mover(1)} aria-label="Próximo mês">›</button>
        </div>
        {mes !== hoje().slice(0, 7) && <Botao onClick={() => setMes(hoje().slice(0, 7))}>Mês atual</Botao>}
      </div>

      {conta && (
        <div className="mvb-topo rel-card">
          <div>
            <span>Último lançamento importado</span>
            <b>{dados?.ult ? dataBR(dados.ult.ateGeral) : "Nenhum extrato importado"}</b>
            {dados?.ult && <small>importado em {new Date(dados.ult.em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</small>}
          </div>
          <div>
            <span>Saldo no sistema</span>
            <b style={{ color: (dados?.saldoAtual ?? 0) < 0 ? "var(--err-ink)" : undefined }}>R$ {brl(dados?.saldoAtual ?? 0)}</b>
          </div>
          <div>
            <span>Valor pendente de conciliação</span>
            <b>R$ {brl(dados?.pendentesTotal.valor ?? 0)}</b>
            <small>{dados?.pendentesTotal.n ?? 0} lançamento(s) do banco</small>
          </div>
        </div>
      )}

      <div className="mvb-abas">
        <button type="button" data-on={aba === "pend" ? "1" : undefined} onClick={() => setAba("pend")}>
          Conciliações pendentes {dados?.pendentesTotal.n ? <i>{dados.pendentesTotal.n}</i> : null}
        </button>
        <button type="button" data-on={aba === "mov" ? "1" : undefined} onClick={() => setAba("mov")}>Movimentações</button>
      </div>

      {aba === "mov" && <div className="mvb-filtros">
        {([["tudo", "Tudo", dias.length], ["ok", "Dias sem pendências", dias.length - comPend.length], ["pend", "Dias com pendências", comPend.length]] as const).map(([id, rot, n]) => (
          <button key={id} type="button" className="stfv-card" data-on={filtro === id ? "1" : undefined} onClick={() => setFiltro(id)}>
            <span>{rot}</span><b style={{ color: id === "pend" && n ? "var(--warn-ink)" : undefined }}>{n}</b>
          </button>
        ))}
      </div>}
      {aba === "pend" && <p style={{ fontSize: 13, color: "var(--ink2)", margin: "0 0 10px" }}>Só os dias com pendência neste mês. Use <b>Ações › Conciliar</b> na linha do banco. <button type="button" style={{ color: "var(--rel-ink)", fontWeight: 600 }} onClick={irConc}>Abrir a Conciliação bancária completa (importar .OFX)</button></p>}

      {carregando && !dados ? <p style={{ color: "var(--ink3)" }}>Carregando…</p>
        : !visiveis.length ? <div className="rel-card" style={{ padding: 24, color: "var(--ink3)", textAlign: "center" }}>
            {dias.length ? "Nenhum dia neste filtro." : "Nenhuma movimentação neste mês, nem no sistema nem no extrato."}</div>
        : (
          <div className="mvb-dias" style={{ opacity: carregando ? 0.6 : 1 }}>
            {visiveis.map((d) => {
              const pend = diaTemPendencia(d);
              const aberto = abertos[d.data] ?? pend;
              const dif = Math.round((d.totalBanco - d.totalSis) * 100) / 100;
              return (
                <section key={d.data} className="rel-card mvb-dia">
                  <button type="button" className="mvb-cab" onClick={() => setAbertos((a) => ({ ...a, [d.data]: !aberto }))}>
                    <span className="mvb-seta">{aberto ? "▾" : "▸"}</span>
                    <span className="mvb-data"><b>{dataBR(d.data)}</b> <small>{SEMANA[deYmd(d.data).getDay()]}</small></span>
                    {pend
                      ? <span className="stfv-sit" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>{d.motivos.join(" · ")}</span>
                      : <span className="stfv-sit" style={{ background: COR.conciliado.bg, color: COR.conciliado.ink }}>Sem pendências</span>}
                    <span className="mvb-tot">
                      <span><small>Sistema</small> {brl(d.totalSis)}</span>
                      <span><small>Banco</small> {d.temExtrato ? brl(d.totalBanco) : "—"}</span>
                      {d.temExtrato && Math.abs(dif) >= 0.01 && <span style={{ color: "var(--warn-ink)" }}><small>Diferença</small> {brl(dif)}</span>}
                      <span><small>Saldo sistema</small> <b style={{ color: d.saldoSis < 0 ? "var(--err-ink)" : undefined }}>{brl(d.saldoSis)}</b></span>
                    </span>
                  </button>
                  {aberto && (
                    <table className="stfv-tab mvb-tab">
                      <thead><tr><th style={{ width: "40%" }}>Lançado no sistema</th><th className="num">Valor</th><th style={{ width: 130 }}>Conciliação</th><th style={{ width: "30%" }}>Movimentado no banco</th><th className="num">Valor</th><th style={{ width: 60 }} /></tr></thead>
                      <tbody>{d.pares.map((p) => <LinhaPar key={p.chave} p={p} cat={nomeCat} pessoa={nomePessoa} acoes={acoes} />)}</tbody>
                    </table>
                  )}
                </section>
              );
            })}
          </div>
        )}
      <p style={{ fontSize: 12, color: "var(--ink3)", marginTop: 10 }}>
        "Banco" é a soma das linhas do extrato importado no dia (o extrato .OFX não traz o saldo do banco dia a dia; o saldo mostrado é o do sistema).
        "Sem extrato" = o sistema tem lançamento num dia em que nenhum extrato foi importado.
      </p>
      {conc && (
        <Modal aberto titulo="Conciliar lançamento do banco" largura={980} onFechar={() => setConc(null)}>
          {conc.abertos === null ? <p style={{ color: "var(--ink3)" }}>Carregando sugestões…</p>
            : <LinhaConc l={conc.l} abertos={conc.abertos} onFeito={(m) => { setConc(null); recarregar(m); }} onErro={(m) => avisar(m, true)} />}
        </Modal>
      )}
      {detalhe && <DetalheModal lancId={detalhe} onFechar={() => setDetalhe(null)} onMudou={(m) => recarregar(m)}
        onEditar={(id, tipo) => { setDetalhe(null); setEditar({ id, tipo }); }} onClonar={() => avisar("Para clonar, use Contas a pagar/receber.")} />}
      {editar && <LancamentoForm tipo={editar.tipo} editarId={editar.id} onFechar={() => setEditar(null)} onSalvo={(m) => { setEditar(null); recarregar(m); }} />}
      {aviso}
    </div>
  );
}

type Acoes = (p: Par, m: MovSis | undefined, primeira: boolean) => { rotulo: string; onClick: () => void; perigo?: boolean }[];
function LinhaPar({ p, cat, pessoa, acoes }: { p: Par; cat: (id: string | null) => string; pessoa: (id: string | null) => string; acoes: Acoes }) {
  const cor = COR[p.situacao];
  const rot = p.situacao === "conciliado" ? (p.automatico ? "Conciliado automático" : "Conciliado") : ROTULO_SITUACAO[p.situacao];
  const linhas = Math.max(1, p.sis.length);
  return (
    <>
      {Array.from({ length: linhas }, (_, i) => {
        const m = p.sis[i];
        return (
          <tr key={i}>
            <td>{m ? <>
              <div style={{ fontWeight: 500 }}>{m.descricao || (m.origem === "baixa" ? "Lançamento" : "Transferência")}</div>
              <small style={{ color: "var(--ink3)" }}>{[m.origem !== "baixa" ? "Transferência" : cat(m.categoria_id), pessoa(m.pessoa_id)].filter(Boolean).join(" · ")}</small>
            </> : <span style={{ color: "var(--ink3)" }}>— nada lançado no sistema</span>}</td>
            <td className="num" style={{ color: m && m.valor < 0 ? "var(--err-ink)" : undefined }}>{m ? brl(m.valor) : ""}</td>
            {i === 0 && <td rowSpan={linhas}><span className="stfv-sit" style={{ background: cor.bg, color: cor.ink }}>{rot}</span>
              {Math.abs(p.dif) >= 0.01 && <div style={{ fontSize: 11, color: "var(--warn-ink)", marginTop: 4 }}>dif. {brl(p.dif)}</div>}</td>}
            {i === 0 && <td rowSpan={linhas}>{p.ext ? <>
              <div>{p.ext.descricao || "—"}</div>
              {p.ext.data !== (m?.data ?? p.ext.data) && <small style={{ color: "var(--ink3)" }}>no banco em {dataBR(p.ext.data)}</small>}
            </> : <span style={{ color: "var(--ink3)" }}>{p.situacao === "sem_extrato" ? "— extrato do dia não importado" : "— não aparece no extrato"}</span>}</td>}
            {i === 0 && <td rowSpan={linhas} className="num" style={{ color: p.ext && p.ext.valor < 0 ? "var(--err-ink)" : undefined }}>{p.ext ? brl(p.ext.valor) : ""}</td>}
            <td>{(() => { const it = acoes(p, m, i === 0); return it.length ? <MenuAcoes itens={it} /> : null; })()}</td>
          </tr>
        );
      })}
    </>
  );
}

const CSS = `
.mvb-mes { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--line, #E5E7EB); border-radius: 8px; padding: 2px 4px; background: var(--card); }
.mvb-mes button { width: 28px; height: 28px; border-radius: 6px; font-size: 18px; color: var(--ink2); }
.mvb-mes button:hover { background: var(--rel-soft); }
.mvb-mes b { min-width: 150px; text-align: center; font-size: 14px; }
.mvb-topo { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin: 12px 0; padding: 0; }
.mvb-topo > div { padding: 14px 18px; display: flex; flex-direction: column; gap: 2px; }
.mvb-topo > div + div { border-left: 1px solid var(--line, #E5E7EB); }
.mvb-topo span { font-size: 12px; color: var(--ink3); }
.mvb-topo b { font-size: 18px; font-variant-numeric: tabular-nums; }
.mvb-topo small { font-size: 11.5px; color: var(--ink3); }
.mvb-filtros { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.mvb-dias { display: flex; flex-direction: column; gap: 10px; }
.mvb-dia { padding: 0; overflow-x: auto; }
.mvb-cab { width: 100%; display: flex; align-items: center; gap: 12px; padding: 12px 16px; text-align: left; flex-wrap: wrap; }
.mvb-cab:hover { background: var(--hover, #F8F9FA); }
.mvb-seta { color: var(--ink3); width: 12px; }
.mvb-data b { font-size: 14px; }
.mvb-data small { color: var(--ink3); margin-left: 4px; }
.mvb-tot { margin-left: auto; display: flex; gap: 18px; font-size: 13px; font-variant-numeric: tabular-nums; flex-wrap: wrap; }
.mvb-tot small { color: var(--ink3); margin-right: 4px; font-size: 11.5px; }
.mvb-tab { min-width: 820px; border-top: 1px solid var(--grade, #E9ECEF); }
@media (max-width: 760px) { .mvb-topo, .mvb-filtros { grid-template-columns: 1fr; } .mvb-topo > div + div { border-left: none; border-top: 1px solid var(--line, #E5E7EB); } }
`;
