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
    if (!contexto.ref) { setErro("Abra a venda a partir do Card ou da ficha do cliente para gerar o Pix."); return; }
    setGerando(true);
    const r = await chamar({ acao: "gerar", valor: valorOk, ref: contexto.ref, setor: contexto.setor, cliente: contexto.cliente, pessoas: contexto.pessoas, descricao });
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

/**
 * 13/12: atalho no passo 1 do "Como subir a venda" (Card do closer e painel da venda de Rel/Ops):
 * o closer digita o valor da entrada e gera o Pix ali mesmo, na reunião. Quando abrir o
 * "Lançar o Pix de entrada", o mesmo Pix já vem (valor e data preenchidos quando cair).
 */
export function PixDaEntrada({ contexto }: { contexto: ContextoPix }) {
  const [valor, setValor] = useState("");
  const [caiu, setCaiu] = useState(false);
  return (
    <div className="w-full pl-9 space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>
          Valor da entrada
          <Entrada inputMode="decimal" placeholder="R$ 0,00" value={valor} onChange={(e) => setValor(e.target.value)} style={{ width: 160 }} />
        </label>
      </div>
      <GerarPixVenda valor={lerValor(valor) ?? 0} contexto={contexto} descricao="Pix de entrada" onRecebido={() => setCaiu(true)} />
      {caiu && <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>Agora clique em <b>Lançar o Pix de entrada</b>: valor e data já vêm preenchidos.</p>}
    </div>
  );
}
