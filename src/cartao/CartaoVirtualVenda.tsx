// src/cartao/CartaoVirtualVenda.tsx
// -----------------------------------------------------------------------------
// PAGAR FORNECEDOR COM CARTÃO, DENTRO DO CARD DA VENDA (Everton, 29/12/2026):
// "muitas vezes usa cartão e não sabe qual cartão usou e para qual venda foi".
// A área pede (valor, fornecedor, para quê) → o Financeiro cola o cartão virtual
// em Financeiro › Pedidos de cartão → aqui aparece com botões de copiar → a área
// clica em "Já usei". Cada cópia fica registrada. Os dados somem 7 dias depois do
// pedido; na venda fica o final do cartão. Fala com a função `cartao-virtual`.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Aviso, Botao, Campo, Entrada, Etiqueta } from "@/rel/ui";

const URL_CV = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/cartao-virtual";

export interface PedidoCartao {
  id: string; qs_ref: string; qs_ref_nome: string | null; qs_setor: string | null; qs_usuario: string;
  valor: number; fornecedor: string; finalidade: string | null;
  status: "aguardando" | "liberado" | "usado" | "cancelado"; final: string | null;
  liberado_por: string | null; liberado_em: string | null; usado_por: string | null; usado_em: string | null;
  cancelado_por: string | null; cancelado_em: string | null; motivo: string | null; apagado_em: string | null; criado_em: string;
}
interface DadosCartao { numero: string; nome: string; validade: string; cvv: string }

async function chamar<T>(corpo: Record<string, unknown>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Entre de novo.");
  const r = await fetch(URL_CV, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.erro) throw new Error(j.erro ?? `Falha ao falar com o Financeiro (${r.status}).`);
  return j as T;
}

const brl = (v: number) => Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const quando = (d: string | null) => (d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
const diaApaga = (criado: string) => new Date(new Date(criado).getTime() + 7 * 86400_000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
const pessoa = (email: string | null) => (email ? email.split("@")[0].replace(/[._]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "—");
const valorDe = (s: string) => {
  const t = s.trim().replace(/[^\d.,]/g, "");
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : 0;
};
const numeroBonito = (n: string) => n.replace(/(\d{4})(?=\d)/g, "$1 ");

export const ROTULO_PEDIDO: Record<PedidoCartao["status"], { t: string; tom: "neutro" | "rel" | "erro" | "aviso" }> = {
  aguardando: { t: "Aguardando o Financeiro", tom: "aviso" }, liberado: { t: "Liberado", tom: "rel" },
  usado: { t: "Usado", tom: "neutro" }, cancelado: { t: "Cancelado", tom: "erro" },
};

interface Props {
  vendaId: string;
  /** "Cód. XXXX · Cliente" — o Financeiro vê assim na fila. */
  nomeVenda: string;
  setor: string;
  /** Mostra o formulário de pedir (venda de pacote/outros). Pedidos que já existem aparecem sempre. */
  podePedir: boolean;
}

export default function CartaoVirtualVenda({ vendaId, nomeVenda, setor, podePedir }: Props) {
  const [pedidos, setPedidos] = useState<PedidoCartao[] | null>(null);
  const [eu, setEu] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [form, setForm] = useState<{ valor: string; fornecedor: string; finalidade: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [abertos, setAbertos] = useState<Record<string, DadosCartao>>({});
  const [copiado, setCopiado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await chamar<{ pedidos: PedidoCartao[]; eu: string }>({ acao: "da_venda", qs_ref: vendaId });
      setPedidos(r.pedidos.map((p) => ({ ...p, valor: Number(p.valor) }))); setEu(r.eu);
    } catch (e) { setErro((e as Error).message); setPedidos([]); }
  }, [vendaId]);
  useEffect(() => { void carregar(); }, [carregar]);
  // Enquanto o Financeiro não libera, confere de novo a cada 20 s.
  const esperando = !!pedidos?.some((p) => p.status === "aguardando");
  useEffect(() => {
    if (!esperando) return;
    const t = setInterval(() => void carregar(), 20_000);
    return () => clearInterval(t);
  }, [esperando, carregar]);

  if (!pedidos) return null;
  if (!podePedir && !pedidos.length) return null;

  async function pedir() {
    if (!form) return;
    setOcupado(true); setErro(null);
    try {
      await chamar({ acao: "pedir", qs_ref: vendaId, qs_ref_nome: nomeVenda, setor, valor: valorDe(form.valor), fornecedor: form.fornecedor, finalidade: form.finalidade });
      setForm(null); await carregar();
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  async function acao(id: string, a: "usei" | "cancelar") {
    setOcupado(true); setErro(null);
    try {
      await chamar({ acao: a, id });
      if (a === "usei") setAbertos(({ [id]: _, ...resto }) => resto);
      await carregar();
    } catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  async function mostrar(id: string) {
    setOcupado(true); setErro(null);
    try { const r = await chamar<{ cartao: DadosCartao }>({ acao: "ver", id }); setAbertos((a) => ({ ...a, [id]: r.cartao })); }
    catch (e) { setErro((e as Error).message); }
    finally { setOcupado(false); }
  }
  async function copiar(id: string, campo: keyof DadosCartao, valor: string) {
    try { await navigator.clipboard.writeText(valor); } catch { setErro("O navegador não deixou copiar. Selecione e copie à mão."); return; }
    setCopiado(`${id}:${campo}`); setTimeout(() => setCopiado(null), 1500);
    void chamar({ acao: "copiou", id, campo }).catch(() => undefined);
  }

  const temAberto = pedidos.some((p) => p.status === "aguardando" || (p.status === "liberado" && !p.apagado_em));
  const BotaoCopiar = ({ id, campo, valor, rotulo = "Copiar" }: { id: string; campo: keyof DadosCartao; valor: string; rotulo?: string }) => (
    <button type="button" onClick={() => void copiar(id, campo, valor)}
      className="text-[12px] font-semibold rounded-md px-2.5 py-1" style={{ background: "rgba(255,255,255,.16)", color: "#fff" }}>
      {copiado === `${id}:${campo}` ? "Copiado ✓" : rotulo}
    </button>
  );

  return (
    <section className="rel-card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>💳 Pagar fornecedor com cartão</h2>
        {podePedir && temAberto && !form && <Botao variante="secundario" onClick={() => setForm({ valor: "", fornecedor: "", finalidade: "" })}>Pedir outro cartão</Botao>}
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}

      {pedidos.map((p) => {
        const meu = p.qs_usuario === eu;
        const dados = abertos[p.id];
        return (
          <div key={p.id} className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
            <div className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--ink2)" }}>
              <Etiqueta tom={ROTULO_PEDIDO[p.status].tom}>{ROTULO_PEDIDO[p.status].t}</Etiqueta>
              {p.final && <b style={{ color: "var(--ink)" }}>Cartão virtual •••• {p.final}</b>}
              <span><b style={{ color: "var(--ink)" }}>{brl(p.valor)}</b> · {p.fornecedor}{p.finalidade ? ` · ${p.finalidade}` : ""}</span>
            </div>
            <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
              Pedido por {pessoa(p.qs_usuario)} em {quando(p.criado_em)}
              {p.liberado_em && <> · liberado por {pessoa(p.liberado_por)} em {quando(p.liberado_em)}</>}
              {p.usado_em && <> · usado em {quando(p.usado_em)}</>}
              {p.cancelado_em && <> · cancelado por {pessoa(p.cancelado_por)}{p.motivo ? `: ${p.motivo}` : ""}</>}
              {p.apagado_em && <> · dados apagados em {quando(p.apagado_em)}</>}
            </p>

            {p.status === "aguardando" && (
              <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
                O Financeiro recebeu na fila "Pedidos de cartão". Quando liberar, o cartão aparece aqui.
                {meu && <> <button type="button" className="underline" disabled={ocupado} onClick={() => void acao(p.id, "cancelar")}>Cancelar pedido</button></>}
              </p>
            )}

            {(p.status === "liberado" || p.status === "usado") && !p.apagado_em && meu && !dados && (
              <Botao variante="primario" disabled={ocupado} onClick={() => void mostrar(p.id)}>Mostrar o cartão para copiar</Botao>
            )}
            {(p.status === "liberado" || p.status === "usado") && !p.apagado_em && !meu && (
              <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Só {pessoa(p.qs_usuario)}, que pediu, vê os dados deste cartão.</p>
            )}

            {dados && (
              <div className="rounded-xl p-4 space-y-3" style={{ background: "linear-gradient(135deg,#1e2a4a,#3b2f8f)", color: "#fff", maxWidth: 440 }}>
                <div className="flex items-end gap-2">
                  <div className="flex-1"><p className="text-[10.5px] uppercase tracking-wider opacity-70">Número</p>
                    <p className="font-mono text-[17px] tracking-wider">{numeroBonito(dados.numero)}</p></div>
                  <BotaoCopiar id={p.id} campo="numero" valor={dados.numero} />
                </div>
                <div className="flex items-end gap-2">
                  <div className="flex-1"><p className="text-[10.5px] uppercase tracking-wider opacity-70">Nome no cartão</p>
                    <p className="font-mono text-[14px]">{dados.nome}</p></div>
                  <BotaoCopiar id={p.id} campo="nome" valor={dados.nome} />
                </div>
                <div className="flex items-end gap-4 flex-wrap">
                  <div><p className="text-[10.5px] uppercase tracking-wider opacity-70">Validade</p><p className="font-mono text-[14px]">{dados.validade}</p></div>
                  <div className="flex-1"><p className="text-[10.5px] uppercase tracking-wider opacity-70">CVV</p><p className="font-mono text-[14px]">{dados.cvv}</p></div>
                  <BotaoCopiar id={p.id} campo="validade" valor={dados.validade} rotulo="Copiar validade" />
                  <BotaoCopiar id={p.id} campo="cvv" valor={dados.cvv} rotulo="Copiar CVV" />
                </div>
              </div>
            )}
            {p.status === "liberado" && meu && (
              <div className="flex flex-wrap items-center gap-3">
                <Botao variante="secundario" disabled={ocupado} onClick={() => void acao(p.id, "usei")}>Já usei este cartão</Botao>
                {dados && <button type="button" className="text-[12px] underline" style={{ color: "var(--ink3)" }} onClick={() => setAbertos(({ [p.id]: _, ...r }) => r)}>Esconder</button>}
              </div>
            )}
            {(p.status === "liberado" || p.status === "usado") && !p.apagado_em && (
              <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Cada cópia fica registrada (quem e quando). Os dados somem em {diaApaga(p.criado_em)}; depois fica só o final {p.final}.</p>
            )}
          </div>
        );
      })}

      {podePedir && (form || !temAberto) && (() => {
        const f = form ?? { valor: "", fornecedor: "", finalidade: "" };
        const set = (x: Partial<typeof f>) => setForm({ ...f, ...x });
        return (
          <div className="space-y-3">
            <p className="text-[13px]" style={{ color: "var(--ink2)" }}>Precisa pagar hotel, passeio ou aéreo desta venda? Peça um cartão virtual ao Financeiro.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <Campo rotulo="Valor a pagar *"><Entrada inputMode="decimal" value={f.valor} placeholder="R$ 0,00" onChange={(e) => set({ valor: e.target.value })} /></Campo>
              <Campo rotulo="Fornecedor *"><Entrada value={f.fornecedor} placeholder="Ex.: Hotel, operadora, cia aérea" onChange={(e) => set({ fornecedor: e.target.value })} /></Campo>
              <Campo rotulo="Para quê"><Entrada value={f.finalidade} placeholder="Ex.: 3 diárias · 2 pessoas" onChange={(e) => set({ finalidade: e.target.value })} /></Campo>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Botao variante="primario" disabled={ocupado || !(valorDe(f.valor) > 0) || f.fornecedor.trim().length < 2} onClick={() => void pedir()}>
                {ocupado ? "Enviando…" : "Pedir cartão ao Financeiro"}
              </Botao>
              {form && temAberto && <Botao variante="fantasma" onClick={() => setForm(null)}>Cancelar</Botao>}
              <span className="text-[12px]" style={{ color: "var(--ink3)" }}>O Financeiro recebe na hora, na fila "Pedidos de cartão".</span>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
