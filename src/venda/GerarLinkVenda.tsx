// src/venda/GerarLinkVenda.tsx
// -----------------------------------------------------------------------------
// LINK DE CARTÃO NO CARD (14/12/2026, Everton: "Pix, Pagar.me e Asaas — as três opções").
// O QS só PEDE o link e CONSULTA o status pela função link-qs do financeiro; as chaves
// da Pagar.me e do Asaas ficam só lá (igual ao Pix, src/venda/GerarPixVenda.tsx).
//   • Pagar.me: link de cartão, parcelado em até 12x.
//   • Asaas: SÓ RECORRENTE (15/12, Everton: "senão vão mandar Asaas parcelado em 12x"), com o nº de meses —
//     a função link-qs põe a data de fim na assinatura assim que o cliente paga a 1ª (não cobra a mais).
//   • Excluir / trocar link (cliente pediu 10x em vez de 12x): exclui no gateway e no QS.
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
  recorrencia_fim?: string | null; recorrencia_erro?: string | null;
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

/** 15/12: gerar direto (linha de pagamento do Lançar venda). */
export async function gerarLinkQs(p: { gateway: "pagarme" | "asaas"; valor: number; parcelas: number; ref: string; setor: string; cliente: string; cpf: string; descricao?: string }) {
  const r = await chamar({ acao: "gerar", modo: p.gateway === "asaas" ? "recorrente" : "parcelado", ...p });
  if (r.erro || !r.link) throw new Error(r.erro ?? "Não gerou o link.");
  return r.link;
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

export default function GerarLinkVenda({ refCard, setor, cliente, descricao, valorSugerido, links, onGerado, onExcluido, soLista }: {
  refCard: string;
  setor: "closer" | "rel" | "ops";
  cliente: string;
  descricao?: string;
  valorSugerido?: number;
  links: LinksDoRef;
  /** Link novo gerado (o Card grava como link de pagamento). */
  onGerado?: (l: LinkQs) => void;
  /** Link excluído (o Card limpa o link de pagamento, se era esse). */
  onExcluido?: (l: LinkQs) => void;
  /** 14/12 (depois do incidente do Asaas): no Card só a LISTA; gerar é no Lançar venda, com o CPF do cliente. */
  soLista?: boolean;
}) {
  const [gw, setGw] = useState<"pagarme" | "asaas">("pagarme");
  const [valor, setValor] = useState(valorSugerido ? valorSugerido.toFixed(2).replace(".", ",") : "");
  const [parcelas, setParcelas] = useState("12");
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState<string | null>(null);
  const recorrente = gw === "asaas";
  const max = recorrente ? 24 : 12;
  const min = recorrente ? 2 : 1;
  const nParc = Math.min(max, Math.max(min, Number(parcelas) || min));
  const vNum = valorDe(valor);

  function trocarGateway(g: "pagarme" | "asaas") {
    setGw(g);
    // Pagar.me: valor TOTAL em até 12x. Asaas: valor POR MÊS × nº de meses.
    const total = valorSugerido ?? 0;
    if (g === "asaas") { setParcelas("10"); setValor(total ? (total / 10).toFixed(2).replace(".", ",") : ""); }
    else { setParcelas("12"); setValor(total ? total.toFixed(2).replace(".", ",") : ""); }
  }

  async function gerar() {
    setErro(null);
    if (!(vNum >= 5)) { setErro("Informe o valor (mínimo R$ 5,00)."); return; }
    setGerando(true);
    const r = await chamar({ acao: "gerar", gateway: gw, modo: recorrente ? "recorrente" : "parcelado", valor: vNum, parcelas: nParc, ref: refCard, setor, cliente, descricao });
    setGerando(false);
    if (r.erro || !r.link) { setErro(r.erro ?? "Não gerou o link."); return; }
    links.setLista((l) => [r.link!, ...l]);
    onGerado?.(r.link);
  }
  async function excluir(l: LinkQs, trocar: boolean) {
    const txt = trocar
      ? `Excluir este link (${NOME_GW[l.gateway]}) e montar outro? O link atual para de funcionar na hora — avise o cliente para usar só o novo.`
      : `Excluir este link (${NOME_GW[l.gateway]})? Ele para de funcionar na hora, no ${NOME_GW[l.gateway]} e aqui.`;
    if (!window.confirm(txt)) return;
    setExcluindo(l.id); setErro(null);
    const r = await chamar({ acao: "cancelar", id: l.id });
    setExcluindo(null);
    if (r.erro) { setErro(r.erro); return; }
    onExcluido?.(l);
    void links.recarregar();
    if (trocar) {
      setGw(l.gateway);
      setParcelas(String(l.parcelas));
      setValor(Number(l.valor).toFixed(2).replace(".", ","));
      setErro(null);
    }
  }
  async function copiar(l: LinkQs) {
    try { await navigator.clipboard.writeText(l.url); setCopiado(l.id); setTimeout(() => setCopiado(null), 2500); } catch { /* sem permissão */ }
  }

  const visiveis = links.lista.filter((l) => l.status !== "cancelado" || links.lista.length <= 4);
  return (
    <div className="space-y-2">
      {soLista ? (
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
          O link de cartão (Pagar.me parcelado ou Asaas recorrente) é gerado em <b style={{ color: "var(--ink)" }}>Lançar venda → Pagamento</b>, na linha de Crédito, com o <b style={{ color: "var(--ink)" }}>CPF de quem compra</b>. Os links deste Card aparecem aqui.
        </p>
      ) : <>
      <div className="flex flex-wrap gap-2 items-end">
        <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>Tipo
          <select className="rel-input" value={gw} onChange={(e) => trocarGateway(e.target.value as "pagarme" | "asaas")}>
            <option value="pagarme">Pagar.me · parcelado no cartão</option>
            <option value="asaas">Asaas · recorrente mensal no cartão</option>
          </select>
        </label>
        <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>{recorrente ? "Valor por mês (R$)" : "Valor total (R$)"}
          <input className="rel-input" style={{ maxWidth: 140 }} inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d.,]/g, ""))} />
        </label>
        <label className="text-[12px] flex flex-col gap-1" style={{ color: "var(--ink3)" }}>{recorrente ? "Quantos meses" : "Até"}
          <select className="rel-input" value={String(nParc)} onChange={(e) => setParcelas(e.target.value)}>
            {Array.from({ length: max - min + 1 }, (_, i) => i + min).map((n) => <option key={n} value={String(n)}>{n}x</option>)}
          </select>
        </label>
        <Botao variante="primario" disabled={gerando} onClick={() => void gerar()}>{gerando ? "Gerando…" : "Gerar link"}</Botao>
      </div>
      {recorrente ? (
        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
          Cobra {vNum > 0 ? <b style={{ color: "var(--ink)" }}>{brl(vNum)}</b> : "o valor"} todo mês no cartão do cliente, <b style={{ color: "var(--ink)" }}>{nParc} vezes</b>{vNum > 0 ? <> (total {brl(vNum * nParc)})</> : null} e para sozinho na última (assinatura no CPF do cliente com o nº de meses).
        </p>
      ) : (
        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>O cliente escolhe de 1x até {nParc}x sem juros, no valor total.</p>
      )}
      </>}
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {visiveis.length > 0 && (
        <ul className="space-y-1.5">
          {visiveis.map((l) => (
            <li key={l.id} className="rounded-lg px-3 py-2 text-[13px] flex flex-wrap items-center gap-2" style={{ background: "var(--card2)", border: "1px solid var(--line)", opacity: l.status === "cancelado" ? 0.6 : 1 }}>
              <b style={{ color: "var(--ink)" }}>{NOME_GW[l.gateway]}</b>
              <span style={{ color: "var(--ink2)" }}>{l.modo === "recorrente" ? `${brl(Number(l.valor))}/mês · ${l.parcelas} meses` : `${brl(Number(l.valor))} · até ${l.parcelas}x`}</span>
              <Etiqueta tom={l.status === "pago" ? "rel" : l.status === "aberto" ? "neutro" : "erro"}>
                {l.status === "pago" ? `Pago${l.pagador_nome ? ` · ${l.pagador_nome}` : ""}` : l.status === "aberto" ? "Aguardando pagamento" : l.status === "cancelado" ? "Excluído" : "Expirado"}
              </Etiqueta>
              {l.modo === "recorrente" && l.status === "pago" && (
                <span className="text-[12px]" style={{ color: l.recorrencia_fim ? "var(--ink3)" : "var(--warn-ink)" }}>
                  {`${l.parcelas} cobranças e para`}
                </span>
              )}
              <span className="flex-1" />
              {l.status === "aberto" && <>
                <button type="button" className="underline text-[12px]" style={{ color: "var(--rel-ink)" }} onClick={() => void copiar(l)}>{copiado === l.id ? "copiado ✓" : "copiar link"}</button>
                <a className="underline text-[12px]" style={{ color: "var(--ink3)" }} href={l.url} target="_blank" rel="noreferrer">abrir</a>
                {!soLista && <button type="button" className="underline text-[12px]" style={{ color: "var(--ink2)" }} disabled={excluindo === l.id} onClick={() => void excluir(l, true)}>trocar link</button>}
                <button type="button" className="underline text-[12px]" style={{ color: "var(--danger)" }} disabled={excluindo === l.id} onClick={() => void excluir(l, false)}>{excluindo === l.id ? "excluindo…" : "excluir"}</button>
              </>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
