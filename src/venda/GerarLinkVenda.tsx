// src/venda/GerarLinkVenda.tsx
// -----------------------------------------------------------------------------
// LINK DE CARTÃO NO CARD (14/12/2026, Everton: "Pix, Pagar.me e Asaas — as três opções").
// O QS só PEDE o link e CONSULTA o status pela função link-qs do financeiro; as chaves
// da Pagar.me e do Asaas ficam só lá (igual ao Pix, src/venda/GerarPixVenda.tsx).
//   • Pagar.me: link de cartão, parcelado em até 12x.
//   • Asaas: link de cartão parcelado (até 21x) ou RECORRENTE (assinatura mensal).
// O link pago conta como 1º pagamento no "Revisar e finalizar venda".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Aviso, Botao, Etiqueta } from "@/rel/ui";

const URL_LINK = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/link-qs";

export interface LinkQs {
  id: string; gateway: "pagarme" | "asaas"; modo: "parcelado" | "recorrente"; valor: number; parcelas: number; url: string;
  status: "aberto" | "pago" | "cancelado" | "expirado"; pago_em: string | null; pago_valor: number | null; pagador_nome: string | null;
  cliente_nome: string | null; descricao: string | null; qs_ref: string; criado_em: string;
}

async function chamar(corpo: Record<string, unknown>): Promise<{ link?: LinkQs; links?: LinkQs[]; erro?: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { erro: "Entre no QS de novo." };
  try {
    const r = await fetch(URL_LINK, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { erro: j.erro ?? `Falha ao falar com o Financeiro (${r.status}).` };
    return j;
  } catch {
    return { erro: "Sem conexão com o Financeiro. Tente de novo." };
  }
}

/** Os links de um Card/venda (uma consulta). */
export async function linksDoRef(ref: string): Promise<LinkQs[]> {
  const r = await chamar({ acao: "status", ref });
  return Array.isArray(r.links) ? r.links : [];
}

/** Links do Card/venda; confere a cada 60 s enquanto algum está aberto. */
export function useLinksDoRef(ref: string | null) {
  const [lista, setLista] = useState<LinkQs[]>([]);
  const recarregar = useCallback(async () => {
    if (!ref) return;
    const r = await chamar({ acao: "status", ref });
    if (Array.isArray(r.links)) setLista(r.links);
  }, [ref]);
  useEffect(() => { setLista([]); void recarregar(); }, [recarregar]);
  const aberto = lista.some((l) => l.status === "aberto");
  useEffect(() => {
    if (!aberto) return;
    const t = setInterval(() => { if (!document.hidden) void recarregar(); }, 60_000);
    return () => clearInterval(t);
  }, [aberto, recarregar]);
  const pago = Math.round(lista.filter((l) => l.status === "pago").reduce((s, l) => s + Number(l.pago_valor ?? l.valor), 0) * 100) / 100;
  return { lista, pago, recarregar, setLista };
}
export type LinksDoRef = ReturnType<typeof useLinksDoRef>;

const NOME_GW = { pagarme: "Pagar.me", asaas: "Asaas" } as const;
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const valorDe = (t: string) => { const n = Number(t.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : 0; };

export default function GerarLinkVenda({ refCard, setor, cliente, descricao, valorSugerido, links, onGerado }: {
  refCard: string;
  setor: "closer" | "rel" | "ops";
  cliente: string;
  descricao?: string;
  valorSugerido?: number;
  links: LinksDoRef;
  /** Link novo gerado (o Card grava como link de pagamento). */
  onGerado?: (l: LinkQs) => void;
}) {
  const [gw, setGw] = useState<"pagarme" | "asaas">("pagarme");
  const [modo, setModo] = useState<"parcelado" | "recorrente">("parcelado");
  const [valor, setValor] = useState(valorSugerido ? valorSugerido.toFixed(2).replace(".", ",") : "");
  const [parcelas, setParcelas] = useState("12");
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  const max = gw === "pagarme" ? 12 : 21;

  async function gerar() {
    setErro(null);
    const v = valorDe(valor);
    if (!(v >= 5)) { setErro("Informe o valor (mínimo R$ 5,00)."); return; }
    setGerando(true);
    const r = await chamar({ acao: "gerar", gateway: gw, modo: gw === "asaas" ? modo : "parcelado", valor: v, parcelas: Math.min(max, Number(parcelas) || 1), ref: refCard, setor, cliente, descricao });
    setGerando(false);
    if (r.erro || !r.link) { setErro(r.erro ?? "Não gerou o link."); return; }
    links.setLista((l) => [r.link!, ...l]);
    onGerado?.(r.link);
  }
  async function cancelar(id: string) {
    const r = await chamar({ acao: "cancelar", id });
    if (r.erro) { setErro(r.erro); return; }
    void links.recarregar();
  }
  async function copiar(l: LinkQs) {
    try { await navigator.clipboard.writeText(l.url); setCopiado(l.id); setTimeout(() => setCopiado(null), 2500); } catch { /* sem permissão */ }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>Gateway
          <select className="rel-input" value={gw} onChange={(e) => { const g = e.target.value as "pagarme" | "asaas"; setGw(g); if (g === "pagarme") setModo("parcelado"); }}>
            <option value="pagarme">Pagar.me (cartão)</option>
            <option value="asaas">Asaas (cartão)</option>
          </select>
        </label>
        {gw === "asaas" && (
          <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>Tipo
            <select className="rel-input" value={modo} onChange={(e) => setModo(e.target.value as "parcelado" | "recorrente")}>
              <option value="parcelado">Parcelado</option>
              <option value="recorrente">Recorrente (mensal)</option>
            </select>
          </label>
        )}
        <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>{modo === "recorrente" && gw === "asaas" ? "Valor por mês (R$)" : "Valor total (R$)"}
          <input className="rel-input" style={{ maxWidth: 140 }} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d.,]/g, ""))} />
        </label>
        {!(modo === "recorrente" && gw === "asaas") && (
          <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>Até
            <select className="rel-input" value={parcelas} onChange={(e) => setParcelas(e.target.value)}>
              {Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n} value={String(n)}>{n}x</option>)}
            </select>
          </label>
        )}
        <Botao variante="primario" disabled={gerando} onClick={() => void gerar()}>{gerando ? "Gerando…" : "Gerar link"}</Botao>
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {links.lista.length > 0 && (
        <ul className="space-y-1.5">
          {links.lista.map((l) => (
            <li key={l.id} className="rounded-lg px-3 py-2 text-[13px] flex flex-wrap items-center gap-2" style={{ background: "var(--card2)", border: "1px solid var(--line)" }}>
              <b style={{ color: "var(--ink)" }}>{NOME_GW[l.gateway]}</b>
              <span style={{ color: "var(--ink2)" }}>{brl(Number(l.valor))}{l.modo === "recorrente" ? "/mês" : l.parcelas > 1 ? ` · até ${l.parcelas}x` : " · à vista"}</span>
              <Etiqueta tom={l.status === "pago" ? "rel" : l.status === "aberto" ? "neutro" : "erro"}>
                {l.status === "pago" ? `Pago${l.pagador_nome ? ` · ${l.pagador_nome}` : ""}` : l.status === "aberto" ? "Aguardando pagamento" : l.status === "cancelado" ? "Cancelado" : "Expirado"}
              </Etiqueta>
              <span className="flex-1" />
              {l.status === "aberto" && <>
                <button type="button" className="underline text-[12px]" style={{ color: "var(--rel-ink)" }} onClick={() => void copiar(l)}>{copiado === l.id ? "copiado ✓" : "copiar link"}</button>
                <a className="underline text-[12px]" style={{ color: "var(--ink3)" }} href={l.url} target="_blank" rel="noreferrer">abrir</a>
                <button type="button" className="underline text-[12px]" style={{ color: "var(--ink3)" }} onClick={() => void cancelar(l.id)}>cancelar</button>
              </>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
