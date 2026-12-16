// src/venda/Pagador.tsx
// -----------------------------------------------------------------------------
// QUEM PAGA O LINK: PESSOA FÍSICA (CPF) OU EMPRESA (CNPJ) — 16/12/2026, Everton:
// "faz o PF/PJ em todos os módulos". Vale para o link de pagamento (Pagar.me) e o
// crédito recorrente (Asaas) no Lançar venda (Closer, Relacionamento, Operacional) e
// no painel da venda. PF = CPF da ficha do cliente (como antes). PJ = CNPJ + razão
// social: o link sai no nome da empresa e o Asaas cria o cliente PJ pelo CNPJ.
// O CNPJ fica no próprio link (Financeiro); o próximo link da venda já vem com ele.
// A razão social é preenchida pela consulta pública de CNPJ (BrasilAPI) e pode ser editada.
// -----------------------------------------------------------------------------
import { useState } from "react";

export type Pagador = { tipo: "PF" } | { tipo: "PJ"; cnpj: string; razao: string };
export const PAGADOR_PF: Pagador = { tipo: "PF" };

export const soDigitosDoc = (x: string) => x.replace(/\D/g, "");
export function cnpjValido(c: string) {
  if (!/^\d{14}$/.test(c) || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (n: number) => {
    const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0; for (let i = 0; i < n; i++) s += Number(c[i]) * p[i];
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
export const mascaraCnpj = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");

/** O que falta para gerar o link como PJ (null = pronto). */
export function problemaPj(p: Pagador): string | null {
  if (p.tipo !== "PJ") return null;
  if (!cnpjValido(soDigitosDoc(p.cnpj))) return "Empresa (PJ): digite um CNPJ válido (14 números).";
  if (!p.razao.trim()) return "Empresa (PJ): falta a razão social.";
  return null;
}

/** Campos para mandar ao link-qs. */
export const camposDoPagador = (p: Pagador) =>
  p.tipo === "PJ" ? { tipo: "PJ", cnpj: soDigitosDoc(p.cnpj), razao: p.razao.trim() } : { tipo: "PF" };

/** O próximo link da venda já vem com a empresa do último link PJ gerado. */
export function pagadorDosLinks(lista: { pagador_tipo?: string | null; pagador_cnpj?: string | null; cliente_nome: string | null; status: string }[]): Pagador {
  const pj = lista.find((l) => l.pagador_tipo === "PJ" && l.pagador_cnpj && l.status !== "cancelado");
  return pj ? { tipo: "PJ", cnpj: pj.pagador_cnpj!, razao: pj.cliente_nome ?? "" } : PAGADOR_PF;
}

async function razaoDoCnpj(cnpj: string): Promise<string | null> {
  try {
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`);
    if (!r.ok) return null;
    const j = await r.json();
    return String(j?.razao_social ?? "").trim() || null;
  } catch { return null; }
}

/** Escolha PF/PJ. Em PF mostra o CPF do cliente (vem da ficha); em PJ pede CNPJ + razão social. */
export default function EscolhaPagador({ valor, onMudar, cpfCliente, compacto }: {
  valor: Pagador; onMudar: (p: Pagador) => void; cpfCliente?: string; compacto?: boolean;
}) {
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const pj = valor.tipo === "PJ";
  async function mudarCnpj(txt: string) {
    const c = soDigitosDoc(txt).slice(0, 14);
    const atual = valor.tipo === "PJ" ? valor : { tipo: "PJ" as const, cnpj: "", razao: "" };
    onMudar({ ...atual, cnpj: c });
    setAviso(null);
    if (c.length === 14) {
      if (!cnpjValido(c)) { setAviso("CNPJ inválido: confira os números."); return; }
      if (atual.razao.trim()) return;
      setBuscando(true);
      const r = await razaoDoCnpj(c);
      setBuscando(false);
      if (r) onMudar({ tipo: "PJ", cnpj: c, razao: r });
      else setAviso("Não achei a razão social desse CNPJ: digite ela.");
    }
  }
  const botao = (on: boolean) => ({
    className: "rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold transition-colors",
    style: on ? { background: "var(--rel-soft)", color: "var(--rel-ink)", border: "1px solid var(--rel-ink)" } : { background: "var(--card2)", color: "var(--ink2)", border: "1px solid var(--line)" },
  });
  return (
    <div className={compacto ? "space-y-1.5" : "rounded-xl p-3 space-y-2"} style={compacto ? undefined : { border: "1px solid var(--line)" }}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-bold" style={{ color: "var(--ink)" }}>O link sai no nome de</span>
        <div role="radiogroup" aria-label="Pessoa física ou empresa" className="flex gap-1.5">
          <button type="button" role="radio" aria-checked={!pj} {...botao(!pj)} onClick={() => { setAviso(null); onMudar(PAGADOR_PF); }}>Pessoa física (CPF)</button>
          <button type="button" role="radio" aria-checked={pj} {...botao(pj)} onClick={() => { if (!pj) onMudar({ tipo: "PJ", cnpj: "", razao: "" }); }}>Empresa (CNPJ)</button>
        </div>
        {!pj && cpfCliente && soDigitosDoc(cpfCliente).length === 11 && (
          <span className="text-[12px]" style={{ color: "var(--ink3)" }}>CPF do cliente: {soDigitosDoc(cpfCliente).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")}</span>
        )}
      </div>
      {valor.tipo === "PJ" && (
        <div className="flex flex-wrap gap-2 items-end">
          <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>CNPJ *
            <input className="rel-input" style={{ maxWidth: 190 }} inputMode="numeric" placeholder="00.000.000/0000-00"
              value={valor.cnpj.length === 14 ? mascaraCnpj(valor.cnpj) : valor.cnpj} onChange={(e) => void mudarCnpj(e.target.value)} />
          </label>
          <label className="text-[12px] flex flex-col gap-1 flex-1" style={{ color: "var(--ink3)", minWidth: 220 }}>Razão social *{buscando ? " (buscando…)" : ""}
            <input className="rel-input" value={valor.razao} onChange={(e) => onMudar({ ...valor, razao: e.target.value })} placeholder="Nome da empresa" />
          </label>
        </div>
      )}
      {aviso && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{aviso}</p>}
      {pj && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>O Pagar.me e o Asaas recebem o nome da empresa com o código da venda. A venda e os passageiros continuam na ficha do cliente.</p>}
    </div>
  );
}
