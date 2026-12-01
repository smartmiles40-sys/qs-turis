// src/components/sdr/instagram/IgConversa.tsx
// -----------------------------------------------------------------------------
// O MIOLO de uma conversa de Direct: mensagens + caixa de resposta.
//
// Saiu de dentro do InstagramDoLead (01/12) pra ser usado em dois lugares sem
// cópia: o modal da ficha do lead e a aba de Conversas (Direct ao lado do
// WhatsApp). Se fossem duas versões, cada correção viraria duas.
//
// Regra da Meta: só dá pra responder até 24 h depois da última mensagem do
// cliente, e não dá pra puxar conversa. Fora da janela a caixa de texto vira o
// botão "Abrir no Instagram".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authHeaders } from "@/lib/qs/waInbox";
import { urlDoInstagram } from "@/lib/instagram";

export interface ConversaIg {
  id: string;
  username: string | null;
  nome: string | null;
  ultima_entrada_em: string | null;
  ultima_mensagem_em: string | null;
  nao_lidas: number;
}
interface MsgIg { id: string; direcao: "entrada" | "saida"; texto: string | null; tipo: string; origem: string; status: string; erro: string | null; criado_em: string }

export const IG_JANELA_MS = 24 * 3_600_000;
export const IG_ROXO = "#8134AF";
export const IG_GRADIENTE = "linear-gradient(45deg,#F58529,#DD2A7B,#8134AF)";

const CAMPOS = "id,username,nome,ultima_entrada_em,ultima_mensagem_em,nao_lidas";

/** A conversa de Instagram deste lead (a mais recente). null = nenhuma DM ainda. */
export async function conversaIgDoLead(leadId: string): Promise<ConversaIg | null> {
  const { data, error } = await supabase
    .from("mkt_ig_conversas" as never)
    .select(CAMPOS)
    .eq("lead_id", leadId)
    .order("ultima_mensagem_em", { ascending: false, nullsFirst: false })
    .limit(1);
  if (error) { console.warn("[ig] conversa do lead:", error.message); return null; }
  return ((data ?? []) as unknown as ConversaIg[])[0] ?? null;
}

function quando(iso: string) {
  const d = new Date(iso);
  const hoje = new Date();
  const mesmoDia = d.toDateString() === hoje.toDateString();
  return mesmoDia
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** Quanto falta da janela de 24 h ("3 h 10 min"); null = fechada ou sem entrada. */
export function restanteJanelaIg(ultimaEntrada: string | null): string | null {
  if (!ultimaEntrada) return null;
  const falta = Date.parse(ultimaEntrada) + IG_JANELA_MS - Date.now();
  if (falta <= 0) return null;
  const h = Math.floor(falta / 3_600_000);
  const m = Math.floor((falta % 3_600_000) / 60_000);
  return h > 0 ? `${h} h ${m} min` : `${m} min`;
}

export function IgIcone({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="4" /><circle cx="17.5" cy="6.5" r="1" fill="currentColor" />
    </svg>
  );
}

export default function IgConversa({ leadId, conversaId = null, instagram, onMudou }: {
  /** Conversa do lead (a mais recente)… */
  leadId: string | null;
  /** …ou uma conversa específica (contato novo, ainda sem lead). */
  conversaId?: string | null;
  /** @ cadastrado no lead (sem o @). */
  instagram: string | null;
  /** Avisa quem abriu (selo de não lidas, lista) que algo mudou. */
  onMudou?: () => void;
}) {
  const [conv, setConv] = useState<ConversaIg | null>(null);
  const [msgs, setMsgs] = useState<MsgIg[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const fimRef = useRef<HTMLDivElement>(null);
  const marcouLida = useRef(false);
  // onMudou vem de fora e costuma ser uma função nova a cada render: guardar
  // numa ref evita recriar o carregar() (e o intervalo) toda hora.
  const avisar = useRef(onMudou);
  avisar.current = onMudou;

  const carregar = useCallback(async () => {
    let c: ConversaIg | null = null;
    if (conversaId) {
      const { data } = await supabase.from("mkt_ig_conversas" as never)
        .select(CAMPOS).eq("id", conversaId).limit(1);
      c = ((data ?? []) as unknown as ConversaIg[])[0] ?? null;
    } else if (leadId) c = await conversaIgDoLead(leadId);
    setConv(c);
    if (c) {
      const { data } = await supabase
        .from("mkt_ig_mensagens" as never)
        .select("id,direcao,texto,tipo,origem,status,erro,criado_em")
        .eq("conversa_id", c.id)
        .order("criado_em", { ascending: true })
        .limit(300);
      setMsgs((data ?? []) as unknown as MsgIg[]);
      if (c.nao_lidas > 0 && !marcouLida.current) {
        marcouLida.current = true;
        void fetch("/api/sdr-instagram", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ conversaId: c.id, acao: "lida" }) })
          .then(() => avisar.current?.()).catch(() => null);
      }
    } else setMsgs([]);
    setCarregando(false);
  }, [leadId, conversaId]);

  useEffect(() => {
    marcouLida.current = false;
    setCarregando(true); setErro(null); setTexto("");
    void carregar();
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void carregar(); }, 15_000);
    return () => window.clearInterval(id);
  }, [carregar]);

  useEffect(() => { fimRef.current?.scrollIntoView({ block: "end" }); }, [msgs.length]);

  const resta = restanteJanelaIg(conv?.ultima_entrada_em ?? null);
  const perfil = instagram || conv?.username || null;

  async function enviar() {
    const t = texto.trim();
    if (!t || enviando || !conv) return;
    setEnviando(true); setErro(null);
    try {
      const res = await fetch("/api/sdr-instagram", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ conversaId: conv.id, texto: t }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setErro(j?.error || "Não consegui enviar."); return; }
      setTexto("");
      await carregar();
      avisar.current?.();
    } catch {
      setErro("Sem conexão. Tente de novo.");
    } finally { setEnviando(false); }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto px-4 py-3" style={{ background: "var(--card2)" }}>
        {carregando && <div className="py-10 text-center text-sm" style={{ color: "var(--ink3)" }}>Carregando…</div>}
        {!carregando && !conv && (
          <div className="py-10 text-center text-sm" style={{ color: "var(--ink3)" }}>
            {perfil ? <>@{perfil} ainda não mandou DM pro seu Instagram do trabalho.</> : <>Cadastre o @ do lead pra conversa do Instagram aparecer aqui.</>}
            <div className="mt-2 text-[12.5px]">Pelo Instagram não dá pra puxar conversa pelo QS: mande a 1ª mensagem pelo app. Quando o cliente responder, a conversa cai aqui.</div>
          </div>
        )}
        {!carregando && conv && msgs.length === 0 && <div className="py-10 text-center text-sm" style={{ color: "var(--ink3)" }}>Nenhuma mensagem ainda.</div>}
        <div className="flex flex-col gap-2">
          {msgs.map((m) => {
            const minha = m.direcao === "saida";
            return (
              <div key={m.id} className={`flex ${minha ? "justify-end" : "justify-start"}`}>
                <div className="max-w-[80%] rounded-2xl px-3 py-2 text-[14px]"
                  style={minha
                    ? { background: IG_ROXO, color: "#fff", borderBottomRightRadius: 6 }
                    : { background: "var(--card)", color: "var(--ink)", border: "1px solid var(--line)", borderBottomLeftRadius: 6 }}>
                  <div className="whitespace-pre-wrap break-words">{m.texto || `[${m.tipo}]`}</div>
                  <div className="mt-1 text-right text-[11px]" style={{ opacity: 0.75 }}>
                    {m.origem === "automacao" ? "robô · " : m.origem === "eco" ? "pelo app · " : ""}{quando(m.criado_em)}
                    {m.status === "falha" && <span title={m.erro ?? undefined}> · não enviada</span>}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={fimRef} />
        </div>
      </div>

      <footer className="flex flex-col gap-2 px-4 py-3" style={{ borderTop: "1px solid var(--line)", background: "var(--card)" }}>
        {conv && resta && (
          <div className="text-[12px]" style={{ color: "var(--ink3)" }}>Dá pra responder por aqui por mais <b>{resta}</b> (regra da Meta: 24 h depois da última mensagem do cliente).</div>
        )}
        {conv && !resta && (
          <div className="rounded-lg px-3 py-2 text-[12.5px]" style={{ background: "var(--warn-bg)", color: "var(--warn-ink)" }}>
            Passou de 24 h desde a última mensagem do cliente: a Meta não deixa responder pelo QS. Responda pelo app do Instagram; quando o cliente escrever de novo, a conversa volta a abrir aqui.
          </div>
        )}
        {erro && <div className="text-[12.5px]" style={{ color: "var(--err-ink)" }}>{erro}</div>}
        {conv && resta ? (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void enviar(); }}>
            <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} maxLength={1000}
              placeholder="Escreva a resposta…" aria-label="Resposta no Instagram"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(); } }}
              className="min-h-[44px] flex-1 resize-none rounded-xl px-3 py-2 text-[14px]"
              style={{ background: "var(--card2)", color: "var(--ink)", border: "1px solid var(--line)" }} />
            <button type="submit" disabled={!texto.trim() || enviando} className="min-h-[44px] rounded-xl px-4 text-[14px] font-semibold text-white disabled:opacity-50"
              style={{ background: IG_ROXO }}>{enviando ? "Enviando…" : "Enviar"}</button>
          </form>
        ) : perfil ? (
          <a href={urlDoInstagram(perfil)} target="_blank" rel="noopener noreferrer"
            className="flex min-h-[44px] items-center justify-center rounded-xl text-[14px] font-semibold text-white" style={{ background: IG_ROXO }}>
            Abrir @{perfil} no Instagram
          </a>
        ) : null}
      </footer>
    </div>
  );
}
