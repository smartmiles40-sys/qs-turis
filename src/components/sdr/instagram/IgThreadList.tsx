// src/components/sdr/instagram/IgThreadList.tsx
// -----------------------------------------------------------------------------
// Lista de Directs na aba de Conversas (01/12), ao lado do WhatsApp.
//
// O recorte de QUEM aparece vem da RLS (0430/0431): a SDR vê o Instagram do
// trabalho DELA + as conversas amarradas aos leads dela; a gestão vê o time.
// Conversa da conta da AGÊNCIA sem lead é do Marketing (tela própria) e fica
// de fora — mesma regra da faixa da Fila (IgPendentesFila).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { shortWhen } from "@/lib/qs/waInbox";
import { WaAvatar, WaLinhaEsqueleto } from "../wa/WaBits";
import { IG_JANELA_MS } from "./IgConversa";

export interface IgThread {
  id: string;
  lead_id: string | null;
  username: string | null;
  nome: string | null;
  nao_lidas: number;
  ultima_previa: string | null;
  ultima_entrada_em: string | null;
  ultima_mensagem_em: string | null;
  qs_leads: { full_name: string | null; owner_id: string | null; instagram: string | null; status: string | null } | null;
  mkt_ig_contas: { dono_id: string | null; username: string | null } | null;
}

export function igTitulo(t: IgThread): string {
  return t.qs_leads?.full_name || t.nome || (t.username ? `@${t.username}` : "Contato do Instagram");
}

/** Dono da conversa: o dono do lead, ou a dona da conta (contato novo). */
export const igDono = (t: IgThread) => t.qs_leads?.owner_id ?? t.mkt_ig_contas?.dono_id ?? null;

export const igJanelaAberta = (t: IgThread) =>
  !!t.ultima_entrada_em && Date.parse(t.ultima_entrada_em) + IG_JANELA_MS > Date.now();

/** O cliente falou por último (ou tem não lida) — o "esperando resposta" do Direct. */
export const igEsperando = (t: IgThread) =>
  (t.nao_lidas || 0) > 0 ||
  (!!t.ultima_entrada_em && Date.parse(t.ultima_entrada_em) >= (Date.parse(t.ultima_mensagem_em || "") || 0) - 1000);

export async function listarIgThreads(): Promise<IgThread[]> {
  const { data, error } = await supabase
    .from("mkt_ig_conversas" as never)
    .select("id,lead_id,username,nome,nao_lidas,ultima_previa,ultima_entrada_em,ultima_mensagem_em,qs_leads(full_name,owner_id,instagram,status),mkt_ig_contas(dono_id,username)")
    .order("ultima_mensagem_em", { ascending: false, nullsFirst: false })
    .limit(300);
  if (error) { console.warn("[ig] conversas:", error.message); return []; }
  return ((data ?? []) as unknown as IgThread[]).filter((t) => t.lead_id || t.mkt_ig_contas?.dono_id);
}

const IG_COLS = "id,lead_id,username,nome,nao_lidas,ultima_previa,ultima_entrada_em,ultima_mensagem_em,qs_leads(full_name,owner_id,instagram,status),mkt_ig_contas(dono_id,username)";

/** Uma conversa só (a aberta na tela) — pra não recarregar a lista inteira (09/12). */
export async function buscarIgPorId(id: string): Promise<IgThread | null> {
  const { data, error } = await supabase.from("mkt_ig_conversas" as never).select(IG_COLS).eq("id", id).limit(1);
  if (error) { console.warn("[ig] conversa:", error.message); return null; }
  return ((data ?? []) as unknown as IgThread[])[0] ?? null;
}

/** O Direct mais recente deste lead (botão "Direct" na conversa de WhatsApp). */
export async function buscarIgDoLead(leadId: string): Promise<IgThread | null> {
  const { data, error } = await supabase.from("mkt_ig_conversas" as never).select(IG_COLS).eq("lead_id", leadId)
    .order("ultima_mensagem_em", { ascending: false, nullsFirst: false }).limit(1);
  if (error) { console.warn("[ig] do lead:", error.message); return null; }
  return ((data ?? []) as unknown as IgThread[])[0] ?? null;
}

export default function IgThreadList({ threads, carregando, selecionada, onPick }: {
  threads: IgThread[];
  carregando: boolean;
  selecionada: string | null;
  onPick: (t: IgThread) => void;
}) {
  const [busca, setBusca] = useState("");
  const [soNaoLidas, setSoNaoLidas] = useState(false);

  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase().replace(/^@/, "");
    return threads.filter((t) => {
      if (soNaoLidas && !(t.nao_lidas > 0)) return false;
      if (!q) return true;
      return [igTitulo(t), t.username, t.nome].some((s) => (s ?? "").toLowerCase().includes(q));
    });
  }, [threads, busca, soNaoLidas]);

  return (
    <div className="h-full flex flex-col min-h-0" style={{ background: "var(--card)" }}>
      <div className="shrink-0 p-3 space-y-2" style={{ borderBottom: "1px solid var(--line)" }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome ou @"
          aria-label="Buscar conversa do Instagram"
          className="w-full h-9 rounded-lg px-3 text-[13px]"
          style={{ background: "var(--card2)", color: "var(--ink)", border: "1px solid var(--line)" }} />
        <label className="flex items-center gap-2 text-[12.5px] cursor-pointer select-none" style={{ color: "var(--ink2)" }}>
          <input type="checkbox" checked={soNaoLidas} onChange={(e) => setSoNaoLidas(e.target.checked)} />
          Só as não lidas
        </label>
      </div>

      <div className="flex-1 overflow-y-auto">
        {carregando && threads.length === 0 && (
          <>{[0, 1, 2, 3].map((i) => <WaLinhaEsqueleto key={i} />)}</>
        )}
        {!carregando && visiveis.length === 0 && (
          <div className="px-6 py-10 text-center text-[13px]" style={{ color: "var(--ink3)" }}>
            {threads.length === 0
              ? <>Nenhum Direct ainda. Conecte o seu Instagram do trabalho no menu do seu nome (canto de cima) — quando um cliente mandar mensagem, ela aparece aqui.</>
              : <>Nada com esse filtro.</>}
          </div>
        )}
        {visiveis.map((t) => {
          const ativa = t.id === selecionada;
          const naoLidas = t.nao_lidas > 0;
          return (
            <button key={t.id} type="button" onClick={() => onPick(t)}
              className="wa-row-btn w-full text-left flex items-center gap-3 px-3 py-2.5"
              style={{
                background: ativa ? "var(--card2)" : undefined,
                borderLeft: `3px solid ${ativa ? "#8134AF" : naoLidas ? "#DD2A7B" : "transparent"}`,
                borderBottom: "1px solid var(--line)",
              }}>
              <WaAvatar nome={igTitulo(t)} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={`truncate text-[14px] ${naoLidas ? "font-bold" : "font-semibold"}`} style={{ color: "var(--ink)" }}>
                    {igTitulo(t)}
                  </span>
                  <span className="ml-auto shrink-0 text-[11px] tabular-nums" style={{ color: naoLidas ? "#DD2A7B" : "var(--ink3)" }}>
                    {shortWhen(t.ultima_mensagem_em)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="truncate text-[12.5px]" style={{ color: "var(--ink3)" }}>
                    {t.ultima_previa || (t.username ? `@${t.username}` : "")}
                  </span>
                  {naoLidas && (
                    <span className="ml-auto shrink-0 grid place-items-center min-w-[18px] h-[18px] px-1 rounded-full text-[10.5px] font-bold text-white"
                      style={{ background: "#DD2A7B" }}>{t.nao_lidas}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[11px]" style={{ color: "var(--ink3)" }}>
                  {t.username && <span className="truncate">@{t.username}</span>}
                  {!t.lead_id && <span className="shrink-0 font-semibold" style={{ color: "var(--orange)" }}>sem lead</span>}
                  {!igJanelaAberta(t) && <span className="shrink-0">· janela fechada</span>}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Carrega e mantém a lista viva (60 s com a aba visível + ao voltar o foco). */
export function useIgThreads() {
  const [threads, setThreads] = useState<IgThread[]>([]);
  const [carregando, setCarregando] = useState(true);
  const recarregar = useCallback(async () => {
    setThreads(await listarIgThreads());
    setCarregando(false);
  }, []);
  useEffect(() => {
    void recarregar();
    const aoVoltar = () => { if (!document.hidden) void recarregar(); };
    document.addEventListener("visibilitychange", aoVoltar);
    window.addEventListener("focus", aoVoltar);
    const id = window.setInterval(aoVoltar, 30_000);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", aoVoltar);
      window.removeEventListener("focus", aoVoltar);
    };
  }, [recarregar]);
  const naoLidas = threads.filter((t) => t.nao_lidas > 0).length;
  return { threads, carregando, recarregar, naoLidas };
}
