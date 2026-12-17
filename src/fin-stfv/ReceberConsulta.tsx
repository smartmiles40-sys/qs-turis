// src/fin-stfv/ReceberConsulta.tsx
// -----------------------------------------------------------------------------
// Contas a receber SÓ DE CONSULTA (17/12/2026, Everton): para quem cuida dos
// recebimentos e não vê o resto do financeiro (papel "receber" em stfv_membros).
// A trava é o RLS do banco: este papel lê apenas lançamentos tipo "receber" e não
// grava nada neles. Baixa continua com o financeiro, pela Conciliação.
// -----------------------------------------------------------------------------
import { useEffect, useMemo, useState } from "react";
import { fin, numerar, todos, type ParcelaV } from "./db";
import { brl, brlR, dataBR, deYmd, hoje, nomeMes, periodoDoMes, r2, semAcento, type Periodo } from "./fmt";
import { Botao, CartaoTotal, PeriodoFiltro, SituacaoChip, msgErro, useIndices } from "./comp";
import { filtrar, porMes, resumir, type Aba } from "./receberRegras";
import { baixarCsv } from "./csv";

type AbaTela = Aba | "recebidas";
const ABAS: { id: AbaTela; nome: string }[] = [
  { id: "aberto", nome: "Tudo em aberto" }, { id: "atrasadas", nome: "Atrasadas" }, { id: "a_vencer", nome: "A vencer" }, { id: "recebidas", nome: "Recebidas" },
];
const rotMes = (m: string) => `${nomeMes(Number(m.slice(5, 7)) - 1)}/${m.slice(0, 4)}`;
const POR_VEZ = 200;

export default function ReceberConsulta() {
  const idx = useIndices();
  const h = hoje();
  const [abertas, setAbertas] = useState<ParcelaV[] | null>(null);
  const [recebidas, setRecebidas] = useState<ParcelaV[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aba, setAba] = useState<AbaTela>("aberto");
  const [mes, setMes] = useState("");
  const [busca, setBusca] = useState("");
  const [periodo, setPeriodo] = useState<Periodo>(() => periodoDoMes(h));
  const [mostrar, setMostrar] = useState(POR_VEZ);

  useEffect(() => {
    let vivo = true;
    todos<ParcelaV>((a, b) => fin.from("stfv_v_parcelas").select("*").eq("tipo", "receber").in("situacao", ["aberto", "atrasado", "parcial"])
      .order("vencimento").order("id").range(a, b))
      .then((l) => { if (vivo) setAbertas(l.map(numerar)); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, []);
  useEffect(() => {
    if (aba !== "recebidas") return;
    let vivo = true; setRecebidas(null);
    todos<ParcelaV>((a, b) => fin.from("stfv_v_parcelas").select("*").eq("tipo", "receber").gt("pago", 0).gte("ultima_baixa", periodo.de).lte("ultima_baixa", periodo.ate)
      .order("ultima_baixa", { ascending: false }).order("id").range(a, b))
      .then((l) => { if (vivo) setRecebidas(l.map(numerar)); }).catch((e) => { if (vivo) setErro(msgErro(e)); });
    return () => { vivo = false; };
  }, [aba, periodo]);
  useEffect(() => { setMostrar(POR_VEZ); }, [aba, mes, busca, periodo]);

  const comNome = useMemo(() => (l: ParcelaV[]) => l.map((p) => ({ ...p, cliente: (p.pessoa_id && idx.pessoa[p.pessoa_id]?.nome) || "Sem cliente" })), [idx]);
  const itens = useMemo(() => comNome(abertas ?? []), [abertas, comNome]);
  const tot = useMemo(() => resumir(itens, h), [itens, h]);
  const meses = useMemo(() => porMes(itens), [itens]);
  const ehRec = aba === "recebidas";
  const lista = useMemo(() => {
    if (aba !== "recebidas") return filtrar(itens, { aba, mes, busca }, h);
    const ws = semAcento(busca.trim()).split(/\s+/).filter(Boolean);
    return comNome(recebidas ?? []).filter((p) => ws.every((w) => semAcento(`${p.cliente} ${p.descricao}`).includes(w)));
  }, [aba, itens, recebidas, comNome, mes, busca, h]);
  const soma = r2(lista.reduce((s, p) => s + (ehRec ? p.pago : p.saldo), 0));
  const carregando = ehRec ? recebidas === null : abertas === null;
  const parc = (p: ParcelaV) => (p.parcelas_total > 1 ? `${p.numero}/${p.parcelas_total}` : p.serie_total && p.serie_total > 1 ? `${p.serie_n}/${p.serie_total}` : "");
  const atraso = (p: ParcelaV) => Math.round((deYmd(h).getTime() - deYmd(p.vencimento).getTime()) / 86400000);

  function exportar() {
    baixarCsv(`contas-a-receber-${h}.csv`, ["Cliente", "Descrição", "Parcela", "Vencimento", "Forma", "Valor", "Recebido", "Em aberto", "Último recebimento"],
      lista.map((p) => [p.cliente, p.descricao, parc(p).replace("/", " de "), dataBR(p.vencimento), p.forma_pagamento ?? "", brl(p.valor), brl(p.pago), brl(p.saldo), p.ultima_baixa ? dataBR(p.ultima_baixa) : ""]));
  }

  if (erro) return <p role="alert" style={{ color: "var(--err-ink)" }}>Não carregou: {erro}</p>;
  const abrir = (a: AbaTela, m = "") => { setAba(a); setMes(m); };
  return (
    <div>
      <div className="stfv-cards">
        <CartaoTotal rotulo="Atrasado" valor={tot.atrasado} cor="verm" ativo={aba === "atrasadas"} onClick={() => abrir("atrasadas")} />
        <CartaoTotal rotulo={`Ainda vence em ${nomeMes(Number(h.slice(5, 7)) - 1)}`} valor={tot.esteMes} cor="azul" ativo={aba === "a_vencer" && mes === h.slice(0, 7)} onClick={() => abrir("a_vencer", h.slice(0, 7))} />
        <CartaoTotal rotulo="Próximos meses" valor={tot.depois} cor="azul" />
        <CartaoTotal rotulo="Total a receber" valor={tot.total} cor="verde" ativo={aba === "aberto" && !mes} onClick={() => abrir("aberto")} />
      </div>
      <div className="stfv-barra">
        <div className="qs-seg" role="tablist">
          {ABAS.map((a) => <button key={a.id} type="button" role="tab" aria-selected={aba === a.id} onClick={() => abrir(a.id)}>{a.nome}</button>)}
        </div>
        {ehRec ? <PeriodoFiltro rotulo="Recebido em" valor={periodo} onChange={setPeriodo} /> : (
          <select className="rel-input" style={{ maxWidth: 260 }} aria-label="Mês de vencimento" value={mes} onChange={(e) => setMes(e.target.value)}>
            <option value="">Todos os meses</option>
            {meses.map((m) => <option key={m.mes} value={m.mes}>{rotMes(m.mes)} · {brlR(m.total)} ({m.n})</option>)}
          </select>
        )}
        <input className="rel-input" style={{ maxWidth: 280 }} placeholder="Buscar cliente ou descrição" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <span style={{ marginLeft: "auto" }}><Botao variante="fantasma" onClick={exportar} disabled={!lista.length}>Exportar</Botao></span>
      </div>
      {carregando ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <div className="rel-card" style={{ overflow: "auto" }}>
          <table className="stfv-tab">
            <thead><tr><th>Vencimento</th><th>Cliente</th><th>Descrição</th><th>Forma</th><th>Situação</th><th className="num">Valor</th><th className="num">{ehRec ? "Recebido" : "Em aberto"}</th></tr></thead>
            <tbody>
              {!lista.length && <tr><td colSpan={7} style={{ color: "var(--ink3)" }}>Nenhuma parcela encontrada.</td></tr>}
              {lista.slice(0, mostrar).map((p) => {
                const tarde = !ehRec && p.vencimento < h;
                return (
                  <tr key={p.id} className={tarde ? "atrasado" : undefined}>
                    <td style={{ whiteSpace: "nowrap" }}>{dataBR(p.vencimento)}{ehRec && p.ultima_baixa && <div style={{ fontSize: 12, color: "var(--ink3)" }}>recebido em {dataBR(p.ultima_baixa)}</div>}</td>
                    <td><b style={{ fontWeight: 600 }}>{p.cliente}</b></td>
                    <td>{parc(p) && <span style={{ color: "var(--ink3)" }}>{parc(p)} · </span>}{p.descricao}</td>
                    <td>{p.forma_pagamento ?? "—"}</td>
                    <td><SituacaoChip s={p.situacao} tipo="receber" />{tarde && <div style={{ fontSize: 12, color: "var(--err-ink)" }}>{atraso(p)} dia{atraso(p) === 1 ? "" : "s"} de atraso</div>}</td>
                    <td className="num">{brl(p.valor)}</td>
                    <td className="num"><b style={{ fontWeight: 600 }}>{brl(ehRec ? p.pago : p.saldo)}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="stfv-rod"><span>{lista.length} parcela{lista.length === 1 ? "" : "s"}</span><span>{ehRec ? "Recebido" : "Em aberto"}: <b>{brlR(soma)}</b></span></div>
        </div>
      )}
      {lista.length > mostrar && <p style={{ textAlign: "center", marginTop: 10 }}><Botao onClick={() => setMostrar((n) => n + POR_VEZ)}>Mostrar mais ({lista.length - mostrar})</Botao></p>}
    </div>
  );
}
