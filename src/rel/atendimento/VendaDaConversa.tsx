// src/rel/atendimento/VendaDaConversa.tsx
// -----------------------------------------------------------------------------
// VENDA DE DENTRO DA CONVERSA (Everton, 15/12/2026): o Relacionamento sobe a
// venda sem sair do WhatsApp. Fica no painel à direita da conversa:
//   • o CPF do cliente — vem da FICHA (cadastro único, rel_clientes). Sem CPF,
//     digita aqui UMA vez e grava na ficha: a venda, o link de cartão, o
//     contrato e o pipeline leem dali (ninguém digita o CPF de novo);
//   • a venda em andamento desse cliente (Pix, link, contrato, lançar) ou
//   • "Nova venda" — o mesmo painel do Comercial (src/venda/PainelDaVenda).
// Conversa sem ficha: primeiro liga a uma ficha (a venda é sempre de alguém).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import PainelDaVenda from "@/venda/PainelDaVenda";
import { ROTULO_ESTADO } from "@/venda/apiExtra";
import JuntarFichas from "@/clientes/cadastro/JuntarFichas";
import { DocumentoDeOutraFicha, cpfValido, lerPessoa, mascaraCpf, salvarPessoa, soDigitos } from "@/clientes/cadastro/api";

type VendaAberta = { id: string; estado: string; valor_total: number | null; criado_em: string };

const brl = (v: number | null) => (v == null ? "" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));

export default function VendaDaConversa({ clienteId, nome, onLigarFicha }: {
  clienteId: string | null; nome: string; onLigarFicha: () => void;
}) {
  const [venda, setVenda] = useState<VendaAberta | null | undefined>(undefined);
  const [cpf, setCpf] = useState<string | null>(null); // null = carregando
  const [digitado, setDigitado] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [repetida, setRepetida] = useState(false);
  const [aberta, setAberta] = useState<{ vendaId: string | null; vez: number } | null>(null);

  const carregar = useCallback(async () => {
    if (!clienteId) { setVenda(null); setCpf(""); return; }
    const [{ data }, p] = await Promise.all([
      supabase.from("qs_vendas").select("id, estado, valor_total, criado_em")
        .eq("cliente_id", clienteId).eq("origem", "rel").in("estado", ["negociacao", "reservada"])
        .order("criado_em", { ascending: false }).limit(1),
      lerPessoa(clienteId).catch(() => null),
    ]);
    setVenda(((data ?? [])[0] as VendaAberta | undefined) ?? null);
    setCpf(soDigitos(p?.cpf ?? ""));
  }, [clienteId]);
  useEffect(() => { setVenda(undefined); setCpf(null); setDigitado(""); setErro(null); void carregar().catch(() => { setVenda(null); setCpf(""); }); }, [carregar]);

  async function gravarCpf() {
    if (!clienteId) return;
    const c = soDigitos(digitado);
    if (!cpfValido(c)) { setErro("CPF inválido. Confira os 11 números."); return; }
    setSalvando(true); setErro(null);
    try { await salvarPessoa(clienteId, { cpf: c }); setCpf(c); setDigitado(""); }
    catch (e) { if (e instanceof DocumentoDeOutraFicha) setRepetida(true); setErro((e as Error).message || "Não gravou o CPF."); }
    finally { setSalvando(false); }
  }

  const titulo = <h3 className="text-[12px] font-semibold uppercase tracking-wide mb-2" style={{ color: "var(--wa-meta)" }}>Venda deste cliente</h3>;
  const botao = "h-8 px-3 rounded-full text-[13px] font-semibold disabled:opacity-60";

  if (!clienteId) {
    return (
      <section className="px-4 py-3" style={{ borderBottom: "8px solid var(--wa-head)" }}>
        {titulo}
        <p className="text-[13px] mb-2" style={{ color: "var(--wa-meta)" }}>Pra subir venda, ligue esta conversa à ficha do cliente (a venda e o CPF ficam nela).</p>
        <button onClick={onLigarFicha} className={`${botao} wa-verde`}>Ligar a uma ficha</button>
      </section>
    );
  }

  return (
    <section className="px-4 py-3 space-y-2" style={{ borderBottom: "8px solid var(--wa-head)" }}>
      {titulo}
      {/* CPF: um lugar só (a ficha). */}
      <div className="text-[13px]" style={{ color: "var(--wa-txt)" }}>
        {cpf === null ? <span style={{ color: "var(--wa-meta)" }}>CPF…</span>
          : cpf ? <>CPF <b>{cpf.length === 11 ? mascaraCpf(cpf) : cpf}</b> <span style={{ color: "var(--wa-meta)" }}>· da ficha, vale pra venda e link</span></>
          : (
            <div className="space-y-1">
              <label htmlFor={`cpf-${clienteId}`} style={{ color: "var(--wa-meta)" }}>A ficha está <b style={{ color: "var(--warn-ink)" }}>sem CPF</b>. Preencha uma vez: vai pra ficha, venda e link.</label>
              <div className="flex gap-2">
                <input id={`cpf-${clienteId}`} inputMode="numeric" placeholder="000.000.000-00" value={digitado}
                  onChange={(e) => setDigitado(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void gravarCpf(); }}
                  className="flex-1 min-w-0 h-8 rounded-full border px-3 text-[13px]" style={{ borderColor: "var(--wa-line)", background: "var(--wa-list)", color: "var(--wa-txt)" }} />
                <button disabled={salvando || !digitado.trim()} onClick={() => void gravarCpf()} className={`${botao} wa-verde`}>{salvando ? "…" : "Gravar"}</button>
              </div>
            </div>
          )}
      </div>
      {venda === undefined && <div className="h-8 rounded-lg animate-pulse" style={{ background: "var(--wa-head)" }} />}
      {venda && (
        <button onClick={() => setAberta({ vendaId: venda.id, vez: Date.now() })}
          className="w-full text-left rounded-lg px-3 py-2 text-[13px]" style={{ background: "var(--wa-head)", color: "var(--wa-txt)" }}>
          <b>Continuar a venda</b> · {ROTULO_ESTADO[venda.estado as keyof typeof ROTULO_ESTADO] ?? venda.estado}{venda.valor_total ? ` · ${brl(venda.valor_total)}` : ""}
          <span className="block text-[12px]" style={{ color: "var(--wa-meta)" }}>Pix, link de cartão, contrato e lançar</span>
        </button>
      )}
      {venda !== undefined && (
        <button onClick={() => setAberta({ vendaId: null, vez: Date.now() })} className={`${botao} ${venda ? "border" : "wa-verde"}`}
          style={venda ? { borderColor: "var(--wa-line)", color: "var(--wa-txt)" } : undefined}>
          💼 {venda ? "Outra venda" : "Subir venda"}
        </button>
      )}
      {erro && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      {repetida && <JuntarFichas clienteId={clienteId} documento={{ cpf: soDigitos(digitado) }} onFechar={() => setRepetida(false)}
        onJuntou={() => { setRepetida(false); void gravarCpf().then(carregar).catch(() => undefined); }} />}
      {aberta && (
        <PainelDaVenda key={aberta.vez} vendaId={aberta.vendaId} origem="rel" cliente={{ id: clienteId, nome }}
          onFechar={() => { setAberta(null); void carregar().catch(() => undefined); }}
          onMudou={() => { void carregar().catch(() => undefined); }} />
      )}
    </section>
  );
}
