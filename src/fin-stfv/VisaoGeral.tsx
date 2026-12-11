// src/fin-stfv/VisaoGeral.tsx — Início › Visão geral (mapa §1): a receber/a pagar e saldos.
import { useEffect, useState } from "react";
import type { ParcelaV } from "./db";
import { brl, hoje, periodoDoMes, somaDias } from "./fmt";
import { baixasNoPeriodo, parcelasPorIds, parcelasPorVencimento, saldos } from "./api";
import { mesesEntre } from "./relatorios";
import { somaMeses } from "./fmt";
import { CartaoTotal, msgErro, useCad } from "./comp";

export default function VisaoGeral({ ir }: { ir: (tela: string) => void }) {
  const cad = useCad();
  const [ps, setPs] = useState<ParcelaV[] | null>(null);
  const [sal, setSal] = useState<Record<string, number>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [meses, setMeses] = useState<{ m: string; rec: number; pag: number }[] | null>(null);
  useEffect(() => {
    const de = somaMeses(hoje(), -5).slice(0, 7) + "-01";
    const fim = periodoDoMes(hoje()).ate;
    baixasNoPeriodo(de, fim).then(async (bx) => {
      const ps = new Map((await parcelasPorIds([...new Set(bx.map((b) => b.parcela_id))])).map((p) => [p.id, p]));
      const out = mesesEntre(de, fim).map((m) => ({ m, rec: 0, pag: 0 }));
      for (const b of bx) {
        const p = ps.get(b.parcela_id); const i = out.findIndex((x) => x.m === b.data.slice(0, 7));
        if (!p || i < 0) continue;
        const v = b.valor + b.juros + b.multa - b.desconto;
        if (p.tipo === "receber") out[i].rec += v; else out[i].pag += v;
      }
      setMeses(out);
    }).catch(() => setMeses([]));
  }, []);
  useEffect(() => {
    const m = periodoDoMes(hoje());
    Promise.all([parcelasPorVencimento(null, somaDias(hoje(), -365), m.ate), saldos()])
      .then(([a, b]) => { setPs(a); setSal(b); }).catch((e) => setErro(msgErro(e)));
  }, []);
  const h = hoje();
  const m = periodoDoMes(h);
  const soma = (tipo: "pagar" | "receber", f: (p: ParcelaV) => boolean) => (ps ?? []).filter((p) => p.tipo === tipo && p.situacao !== "desconsiderado" && f(p)).reduce((s, p) => s + p.saldo, 0);
  const bloco = (tipo: "pagar" | "receber") => (
    <div className="rel-card" style={{ padding: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <b style={{ fontSize: 15 }}>{tipo === "receber" ? "A receber" : "A pagar"}</b>
        <button type="button" style={{ color: "var(--rel-ink)", fontSize: 13, fontWeight: 600 }} onClick={() => ir(tipo)}>Ver tudo ›</button>
      </div>
      <div className="stfv-cards" style={{ marginBottom: 0 }}>
        <CartaoTotal rotulo="Vencidos (R$)" valor={soma(tipo, (p) => p.saldo > 0 && p.vencimento < h)} cor="verm" />
        <CartaoTotal rotulo="Vencem hoje (R$)" valor={soma(tipo, (p) => p.saldo > 0 && p.vencimento === h)} cor="verm" />
        <CartaoTotal rotulo="Restante do mês (R$)" valor={soma(tipo, (p) => p.saldo > 0 && p.vencimento > h && p.vencimento <= m.ate)} cor="azul" />
      </div>
    </div>
  );
  const total = cad.contas.filter((c) => c.ativa).reduce((s, c) => s + (sal[c.id] ?? 0), 0);
  return (
    <div style={{ display: "grid", gap: 14 }}>
      {erro && <p role="alert" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      {ps === null && !erro ? <p style={{ color: "var(--ink3)" }}>Carregando…</p> : (
        <>
          <div style={{ display: "grid", gap: 14, gridTemplateColumns: "repeat(auto-fit, minmax(380px, 1fr))" }}>{bloco("receber")}{bloco("pagar")}</div>
          {meses && meses.length > 0 && (() => {
            const max = Math.max(1, ...meses.map((x) => Math.max(x.rec, x.pag)));
            const MES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
            return (
              <div className="rel-card" style={{ padding: 16 }}>
                <b style={{ fontSize: 15 }}>Recebimentos × pagamentos (realizado, últimos 6 meses)</b>
                <div style={{ display: "flex", gap: 14, alignItems: "flex-end", height: 150, marginTop: 12 }}>
                  {meses.map((x) => (
                    <div key={x.m} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%" }}>
                      <div style={{ flex: 1, display: "flex", gap: 3, alignItems: "flex-end", width: "100%" }} title={`Recebido R$ ${brl(x.rec)} · Pago R$ ${brl(x.pag)}`}>
                        <div style={{ flex: 1, height: `${(x.rec / max) * 100}%`, background: "var(--green, #15803D)", borderRadius: "3px 3px 0 0" }} />
                        <div style={{ flex: 1, height: `${(x.pag / max) * 100}%`, background: "var(--err-ink)", borderRadius: "3px 3px 0 0" }} />
                      </div>
                      <span style={{ fontSize: 11.5, color: "var(--ink3)" }}>{MES[Number(x.m.slice(5, 7)) - 1]}</span>
                      <span style={{ fontSize: 11, fontWeight: 600, color: x.rec - x.pag < 0 ? "var(--err-ink)" : "var(--green, #15803D)" }}>{brl(x.rec - x.pag)}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
          <div className="rel-card" style={{ padding: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <b style={{ fontSize: 15 }}>Contas financeiras</b>
              <span style={{ fontSize: 13 }}>Saldo total: <b>R$ {brl(total)}</b></span>
            </div>
            <table className="stfv-tab">
              <tbody>
                {cad.contas.filter((c) => c.ativa).map((c) => (
                  <tr key={c.id}><td>{c.nome}</td><td className="num" style={{ fontWeight: 600, color: (sal[c.id] ?? 0) < 0 ? "var(--err-ink)" : undefined }}>R$ {brl(sal[c.id] ?? 0)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
