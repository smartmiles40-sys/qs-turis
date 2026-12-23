// src/venda/GerarPixVenda.tsx
// -----------------------------------------------------------------------------
// 13/12/2026 — GERAR PIX DA VENDA (Conta Simples, sem taxa). Igual para Closer,
// Relacionamento e Operacional: fica no "Pix de entrada" e em toda linha de Pix do
// pagamento (SubirVenda / PagamentoLinhas).
//
// Quem digita o valor é o vendedor. O QS só PEDE o Pix e CONSULTA a situação na função
// `pix-qs` do Financeiro - STFV (banco separado). A chave Pix da empresa NUNCA aparece
// na tela: o cliente paga pelo QR ou pelo "copia e cola", e o Financeiro reconhece o
// pagamento sozinho (valor + horário; empate → nome de quem pagou × nomes da venda).
// Se não der para saber, a Milena confere no Financeiro.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { svgDoQr } from "@/mkt/automacoes/qr";
import { Botao, Entrada } from "@/rel/ui";
import { brl } from "./vendaFinal";
import { lerValor } from "./vendaRegras";
import { MSG_SOBRENOME, codigoDaVenda, temNomeESobrenome } from "./codigoVenda";

const URL_PIX = "https://nymdzxjcucdjsxrmazzx.supabase.co/functions/v1/pix-qs";

export interface PixQs {
  id: string; txid: string; valor: number; status: "pendente" | "conferir" | "recebido" | "expirado" | "cancelado";
  identificado_por: string | null; recebido_em: string | null; pagador_nome: string | null; criado_em: string;
  copia_e_cola: string; cliente_nome: string | null; qs_ref: string | null;
}

/** De onde o Pix sai: a venda/Card e quem está nela (para o reconhecimento pelo nome). */
export interface ContextoPix {
  /** Card do closer, venda, ficha ou viagem: liga o Pix à venda. */
  ref: string | null;
  setor: "closer" | "rel" | "ops";
  cliente: string;
  /** Comprador + todos do "Quem vai" (quem pode ter feito o Pix). */
  pessoas: string[];
}

async function chamar(corpo: Record<string, unknown>): Promise<{ pix?: PixQs | PixQs[]; erro?: string }> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { erro: "Entre no QS de novo." };
  try {
    const r = await fetch(URL_PIX, { method: "POST", headers: { "Content-Type": "application/json", "x-qs-token": token }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { erro: j.erro ?? `Falha ao falar com o Financeiro (${r.status}).` };
    return j;
  } catch {
    return { erro: "Sem conexão com o Financeiro. Tente de novo." };
  }
}

const hora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const diaBr = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

export default function GerarPixVenda({ valor, contexto, descricao, onRecebido }: {
  valor: number;
  contexto: ContextoPix;
  descricao?: string;
  /** Quando o Pix cai: data (aaaa-mm-dd, horário de Brasília) e valor. */
  onRecebido?: (dia: string, valor: number) => void;
}) {
  const [pix, setPix] = useState<PixQs | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [aberto, setAberto] = useState(true);
  const avisado = useRef<string | null>(null);
  const valorOk = Math.round(valor * 100) / 100;

  // Ao abrir: o último Pix deste Card/venda com esse mesmo valor (não gera em dobro).
  useEffect(() => {
    if (!contexto.ref) return;
    let vivo = true;
    chamar({ acao: "status", ref: contexto.ref }).then((r) => {
      if (!vivo || !Array.isArray(r.pix)) return;
      const vivos = r.pix.filter((p) => p.status !== "expirado" && p.status !== "cancelado");
      // Valor ainda vazio (ex.: Pix gerado no Card, venda aberta depois): pega o último deste Card.
      const mesmo = valorOk > 0 ? vivos.find((p) => Math.abs(Number(p.valor) - valorOk) < 0.005) : vivos[0];
      if (mesmo) setPix(mesmo);
    });
    return () => { vivo = false; };
    // só ao abrir / trocar de venda
  }, [contexto.ref]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pix aguardando: confere a cada 30 s.
  const atualizar = useCallback(async () => {
    if (!pix) return;
    const r = await chamar({ acao: "status", ids: [pix.id] });
    if (Array.isArray(r.pix) && r.pix[0]) setPix(r.pix[0]);
  }, [pix]);
  useEffect(() => {
    if (!pix || (pix.status !== "pendente" && pix.status !== "conferir")) return;
    const t = setInterval(atualizar, 30_000);
    return () => clearInterval(t);
  }, [pix, atualizar]);

  // Caiu: avisa a tela (preenche a data) uma vez só.
  useEffect(() => {
    if (pix?.status === "recebido" && pix.recebido_em && avisado.current !== pix.id) {
      avisado.current = pix.id;
      onRecebido?.(diaBr(pix.recebido_em), Number(pix.valor));
    }
  }, [pix, onRecebido]);

  async function gerar() {
    setErro(null);
    if (!(valorOk > 0)) { setErro("Coloque o valor primeiro."); return; }
    if (!contexto.ref) { setErro("Escolha o cliente da venda primeiro (ou abra a venda pelo Card/ficha) para gerar o Pix."); return; }
    if (!temNomeESobrenome(contexto.cliente)) { setErro(MSG_SOBRENOME); return; }
    setGerando(true);
    const r = await chamar({ acao: "gerar", valor: valorOk, ref: contexto.ref, setor: contexto.setor, cliente: contexto.cliente, pessoas: contexto.pessoas, descricao, codigo: codigoDaVenda(contexto.ref) });
    setGerando(false);
    if (r.erro || !r.pix || Array.isArray(r.pix)) { setErro(r.erro ?? "Não deu para gerar o Pix."); return; }
    setPix(r.pix); setAberto(true); setCopiado(false);
  }

  async function copiar() {
    if (!pix) return;
    try { await navigator.clipboard.writeText(pix.copia_e_cola); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
    catch { setErro("Não deu para copiar. Selecione o código e copie."); }
  }

  const qr = useMemo(() => (pix ? svgDoQr(pix.copia_e_cola) : ""), [pix]);
  const outroValor = pix && Math.abs(Number(pix.valor) - valorOk) >= 0.005 && valorOk > 0;

  if (pix?.status === "recebido") {
    return (
      <div className="rounded-lg px-3 py-2 text-[13px] font-semibold" role="status" style={{ background: "var(--rel-soft)", color: "var(--ok)" }}>
        ✓ Pix de {brl(Number(pix.valor))} recebido{pix.recebido_em ? ` em ${hora(pix.recebido_em)}` : ""}{pix.pagador_nome ? ` · pago por ${pix.pagador_nome}` : ""}
        {outroValor && <Botao variante="fantasma" className="ml-2" onClick={gerar} disabled={gerando}>Gerar outro Pix de {brl(valorOk)}</Botao>}
      </div>
    );
  }

  if (!pix || outroValor) {
    return (
      <div className="space-y-1">
        <Botao variante="secundario" onClick={gerar} disabled={gerando || !(valorOk > 0)}
          title="Gera o QR Code e o Pix copia e cola com esse valor. O Financeiro reconhece o pagamento sozinho.">
          {gerando ? "Gerando…" : valorOk > 0 ? `Gerar Pix de ${brl(valorOk)}` : "Gerar Pix (coloque o valor)"}
        </Botao>
        {outroValor && <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Já existe um Pix de {brl(Number(pix!.valor))} aguardando. O valor mudou: gere um novo.</p>}
        {erro && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)", background: "var(--card2)" }}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-bold flex-1" style={{ color: "var(--ink)" }}>Pix de {brl(Number(pix.valor))}</span>
        <span className="text-[12px] font-semibold" style={{ color: pix.status === "conferir" ? "var(--err-ink)" : "var(--ink3)" }}>
          {pix.status === "pendente" ? "⏳ Aguardando pagamento" : pix.status === "conferir" ? "Financeiro conferindo" : "Expirado"}
        </span>
        <Botao variante="fantasma" onClick={() => setAberto((a) => !a)}>{aberto ? "Esconder QR" : "Mostrar QR"}</Botao>
      </div>
      {aberto && pix.status !== "expirado" && (
        <div className="flex flex-col sm:flex-row gap-3 items-start">
          <div className="w-40 h-40 shrink-0 rounded-lg overflow-hidden bg-white" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: qr }} />
          <div className="flex-1 min-w-0 space-y-2">
            <Botao variante="primario" onClick={copiar}>{copiado ? "✓ Copiado" : "Copiar Pix copia e cola"}</Botao>
            <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
              Mande o QR ou o copia e cola para o cliente. Quando cair, aparece aqui sozinho (confere a cada 30 s). Vale 48 h.
            </p>
            <Botao variante="fantasma" onClick={atualizar}>Já pagou? Conferir agora</Botao>
          </div>
        </div>
      )}
      {pix.status === "expirado" && <Botao variante="secundario" onClick={gerar} disabled={gerando}>Gerar novo Pix de {brl(valorOk || Number(pix.valor))}</Botao>}
      {erro && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
    </div>
  );
}

/** Todos os Pix gerados no QS para este Card/venda (mais novo primeiro). */
export async function pixDoRef(ref: string): Promise<PixQs[]> {
  const r = await chamar({ acao: "status", ref });
  return Array.isArray(r.pix) ? r.pix : [];
}

/** Os Pix do Card/venda, conferindo a cada 30 s enquanto algum aguarda pagamento. */
export function usePixDoRef(ref: string | null) {
  const [lista, setLista] = useState<PixQs[]>([]);
  const [carregou, setCarregou] = useState(false);
  const recarregar = useCallback(async () => {
    if (!ref) return;
    const l = await pixDoRef(ref);
    setLista(l); setCarregou(true);
  }, [ref]);
  useEffect(() => { setLista([]); setCarregou(false); void recarregar(); }, [recarregar]);
  const aguardando = lista.some((p) => p.status === "pendente" || p.status === "conferir");
  useEffect(() => {
    if (!aguardando) return;
    const t = setInterval(() => void recarregar(), 30_000);
    return () => clearInterval(t);
  }, [aguardando, recarregar]);
  const pago = Math.round(lista.filter((p) => p.status === "recebido").reduce((s, p) => s + Number(p.valor), 0) * 100) / 100;
  return { lista, pago, carregou, recarregar, setLista };
}
export type PixDoRef = ReturnType<typeof usePixDoRef>;

function QrDoPix({ pix }: { pix: PixQs }) {
  const [copiado, setCopiado] = useState(false);
  const qr = useMemo(() => svgDoQr(pix.copia_e_cola), [pix.copia_e_cola]);
  async function copiar() {
    try { await navigator.clipboard.writeText(pix.copia_e_cola); setCopiado(true); setTimeout(() => setCopiado(false), 2500); } catch { /* sem permissão */ }
  }
  return (
    <div className="flex flex-col sm:flex-row gap-3 items-start pt-2">
      <div className="w-36 h-36 shrink-0 rounded-lg overflow-hidden bg-white" aria-label="QR Code do Pix" dangerouslySetInnerHTML={{ __html: qr }} />
      <div className="flex-1 min-w-0 space-y-2">
        <Botao variante="primario" onClick={copiar}>{copiado ? "✓ Copiado" : "Copiar Pix copia e cola"}</Botao>
        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Mande o QR ou o copia e cola para o cliente. Quando cair, marca sozinho. Vale 48 h.</p>
      </div>
    </div>
  );
}

const SITUACAO: Record<PixQs["status"], { icone: string; texto: string; cor: string }> = {
  recebido: { icone: "✓", texto: "pago", cor: "var(--ok)" },
  pendente: { icone: "⏳", texto: "aguardando", cor: "var(--ink2)" },
  conferir: { icone: "⏳", texto: "Financeiro conferindo", cor: "var(--warn-ink)" },
  expirado: { icone: "–", texto: "expirou sem pagamento", cor: "var(--ink3)" },
  cancelado: { icone: "–", texto: "cancelado", cor: "var(--ink3)" },
};

/**
 * 13/12 (Everton): PAGAMENTOS do Card — todos os pagamentos num lugar só, em qualquer forma,
 * somando sozinho. Fase 1: Pix (Conta Simples). Cartão (Pagar.me / Asaas) entra na fase 2.
 * Fica no passo 1 do "Como subir a venda" (Card do closer e painel da venda de Rel/Ops).
 */
export function PagamentosDoCard({ contexto, total, pix }: { contexto: ContextoPix; total: number; pix: PixDoRef }) {
  const [valor, setValor] = useState("");
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<string | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const visiveis = pix.lista.filter((p) => p.status !== "cancelado" && !(p.status === "expirado" && pix.lista.length > 3));
  const falta = total > 0 ? Math.max(0, Math.round((total - pix.pago) * 100) / 100) : 0;

  async function gerar() {
    setErro(null);
    const v = lerValor(valor) ?? 0;
    if (!(v > 0)) { setErro("Digite o valor do Pix."); return; }
    if (!contexto.ref) { setErro("Card sem identificação."); return; }
    if (!temNomeESobrenome(contexto.cliente)) { setErro(MSG_SOBRENOME); return; }
    setGerando(true);
    const r = await chamar({ acao: "gerar", valor: v, ref: contexto.ref, setor: contexto.setor, cliente: contexto.cliente, pessoas: contexto.pessoas, descricao: "Pagamento", codigo: codigoDaVenda(contexto.ref) });
    setGerando(false);
    if (r.erro || !r.pix || Array.isArray(r.pix)) { setErro(r.erro ?? "Não deu para gerar o Pix."); return; }
    const novo = r.pix;
    pix.setLista((l) => [novo, ...l]); setAberto(novo.id); setValor("");
  }
  async function conferirAgora() { setConferindo(true); await pix.recarregar(); setConferindo(false); }

  return (
    <div className="w-full sm:pl-9 space-y-2">
      <div className="rounded-xl" style={{ border: "1px solid var(--line)" }}>
        <div className="flex items-center gap-2 px-3 py-2 border-b" style={{ borderColor: "var(--line)" }}>
          <span className="text-[12px] font-semibold uppercase tracking-wider flex-1" style={{ color: "var(--ink3)" }}>Pagamentos</span>
          {total > 0 && <span className="text-[12.5px]" style={{ color: "var(--ink2)" }}>Total da venda <b style={{ color: "var(--ink)" }}>{brl(total)}</b></span>}
        </div>
        {visiveis.length === 0 && (
          <p className="px-3 py-2 text-[12.5px]" style={{ color: "var(--ink3)" }}>{pix.carregou ? "Nenhum pagamento ainda." : "Carregando…"}</p>
        )}
        {visiveis.map((p) => {
          const st = SITUACAO[p.status];
          const espera = p.status === "pendente" || p.status === "conferir";
          return (
            <div key={p.id} className="px-3 py-2 border-b last:border-b-0" style={{ borderColor: "var(--line)" }}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                <span aria-hidden className="w-4 text-center font-bold" style={{ color: st.cor }}>{st.icone}</span>
                <span className="w-12" style={{ color: "var(--ink2)" }}>Pix</span>
                <b className="min-w-[90px]" style={{ color: "var(--ink)" }}>{brl(Number(p.valor))}</b>
                <span className="flex-1 min-w-[160px]" style={{ color: st.cor }}>
                  {p.status === "recebido" && p.recebido_em ? `pago ${hora(p.recebido_em)}${p.pagador_nome ? ` · ${p.pagador_nome}` : ""}` : `${st.texto} · gerado ${hora(p.criado_em)}`}
                </span>
                {espera && <Botao variante="fantasma" onClick={() => setAberto((a) => (a === p.id ? null : p.id))}>{aberto === p.id ? "Esconder QR" : "Ver QR"}</Botao>}
              </div>
              {espera && aberto === p.id && <QrDoPix pix={p} />}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-[13px] font-semibold rounded-b-xl" style={{ background: "var(--card2)" }}>
          <span style={{ color: pix.pago > 0 ? "var(--ok)" : "var(--ink2)" }}>Pago {brl(pix.pago)}{total > 0 ? ` (${Math.round((pix.pago / total) * 100)}%)` : ""}</span>
          {total > 0 && <span style={{ color: falta > 0 ? "var(--ink)" : "var(--ok)" }}>{falta > 0 ? `Falta ${brl(falta)}` : "✓ Tudo pago"}</span>}
          {pix.lista.some((p) => p.status === "pendente" || p.status === "conferir") && (
            <Botao variante="fantasma" className="ml-auto" onClick={conferirAgora} disabled={conferindo}>{conferindo ? "Conferindo…" : "Já pagou? Conferir agora"}</Botao>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>
          Valor do Pix
          <Entrada inputMode="decimal" placeholder={falta > 0 ? brl(falta) : "R$ 0,00"} value={valor} onChange={(e) => setValor(e.target.value)} style={{ width: 160 }}
            onKeyDown={(e) => { if (e.key === "Enter") void gerar(); }} />
        </label>
        <button type="button" onClick={gerar} disabled={gerando}
          className="rounded-xl px-6 py-3 text-[15px] font-extrabold tracking-wide text-white transition-opacity disabled:opacity-60 hover:opacity-90"
          style={{ background: "#16A34A", boxShadow: "0 2px 6px rgba(22,163,74,.35)" }}>
          {gerando ? "GERANDO…" : "GERAR PIX"}
        </button>
        <span className="text-[12px] pb-2" style={{ color: "var(--ink3)" }}>Cartão? Gere o link logo abaixo (com o CPF do titular).</span>
      </div>
      {erro && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
    </div>
  );
}

export { juntarPixNasLinhas } from "./juntarPix";
