// src/fin-stfv/VisaoGeral.tsx — Início › Visão geral (mapa §1): a receber/a pagar e saldos.
import { useEffect, useState } from "react";
import type { ParcelaV } from "./db";
import { brl, hoje, periodoDoMes, somaDias } from "./fmt";
import { parcelasPorVencimento, saldos } from "./api";
import { CartaoTotal, msgErro, useCad } from "./comp";

export default function VisaoGeral({ ir }: { ir: (tela: string) => void }) {
  const cad = useCad();
  const [ps, setPs] = useState<ParcelaV[] | null>(null);
  const [sal, setSal] = useState<Record<string, number>>({});
  const [erro, setErro] = useState<string | null>(null);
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
