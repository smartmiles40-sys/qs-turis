// src/components/sdr/agenda/PedidosAprovacao.tsx
// -----------------------------------------------------------------------------
// AGENDAMENTOS FORA DO HORÁRIO ESPERANDO O GESTOR (Bruno, 04/12/2026; 0493).
//
// Faixa no topo da Agenda do comercial. O gestor vê todos os pedidos e aprova
// ou recusa (recusa pede o motivo — vai no aviso pro SDR). O SDR vê os dele,
// só pra saber que estão esperando. Some quando não há pedido.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { useQsAuth, coordena } from "@/contexts/QsAuthContext";
import { aprovarAgendamento, fetchAguardandoAprovacao, recusarAgendamento } from "@/lib/qs/meetings";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import type { Meeting } from "../types";

function quando(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", {
    weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
  });
}

export default function PedidosAprovacao({ onMudou }: { onMudou?: () => void }) {
  const { currentUser } = useQsAuth();
  const gestor = coordena(currentUser, "comercial");
  const [pedidos, setPedidos] = useState<Meeting[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [recusando, setRecusando] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");

  const carregar = useCallback(async () => {
    const lista = await fetchAguardandoAprovacao();
    setPedidos(gestor ? lista : lista.filter((m) => m.owner_id === currentUser?.id));
  }, [gestor, currentUser?.id]);

  useEffect(() => {
    void carregar();
    const t = setInterval(() => void carregar(), 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  async function aprovar(m: Meeting) {
    setOcupado(m.id);
    const r = await aprovarAgendamento(m, currentUser?.id ?? null);
    setOcupado(null);
    if (!r.ok) { notifyError(r.error); void carregar(); return; }
    notifySuccess("Aprovado — a reunião está marcada, o lead foi pro especialista e o SDR foi avisado.");
    void carregar();
    onMudou?.();
  }

  async function recusar(m: Meeting) {
    setOcupado(m.id);
    const r = await recusarAgendamento(m, currentUser?.id ?? null, motivo);
    setOcupado(null);
    if (!r.ok) { notifyError(r.error); return; }
    notifySuccess("Recusado — o horário foi liberado e o SDR foi avisado pra remarcar.");
    setRecusando(null);
    setMotivo("");
    void carregar();
    onMudou?.();
  }

  if (!pedidos.length) return null;

  return (
    <section className="rounded-xl border border-yellow-300 bg-yellow-50 p-4" aria-label="Agendamentos aguardando aprovação">
      <h2 className="text-sm font-semibold text-yellow-900">
        {gestor ? "Aprovar agendamentos fora do horário" : "Seus pedidos esperando o gestor"} ({pedidos.length})
      </h2>
      <p className="mt-0.5 text-xs text-yellow-800">
        {gestor
          ? "Marcados 1h ou mais fora do expediente ou no fim de semana. O horário está segurado até você responder."
          : "O horário está segurado. Você recebe um aviso quando o gestor responder."}
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {pedidos.map((m) => {
          const meta = m as unknown as Record<string, string | null | undefined>;
          return (
            <li key={m.id} className="rounded-lg border border-yellow-200 bg-white p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900">
                    {meta.lead_name ?? m.lead?.full_name ?? "Cliente"} · <span className="tabular">{quando(m.scheduled_at)}</span>
                  </p>
                  <p className="text-xs text-gray-600">
                    {meta.aprovacao_motivo ?? "Fora do horário"}
                    {gestor && <> · pedido por {meta.scheduled_by ?? "SDR"} · especialista: {meta.meeting_owner ?? "—"}</>}
                  </p>
                  {m.title && <p className="text-xs text-gray-500 truncate">{m.title}</p>}
                </div>
                {gestor && recusando !== m.id && (
                  <div className="flex shrink-0 gap-2">
                    <button type="button" className="ag-btn ag-btn--sm" disabled={ocupado === m.id}
                      onClick={() => { setRecusando(m.id); setMotivo(""); }}>
                      Recusar
                    </button>
                    <button type="button" className="ag-btn ag-btn--sm ag-btn--primary" disabled={ocupado === m.id}
                      onClick={() => void aprovar(m)}>
                      {ocupado === m.id ? "Aprovando…" : "Aprovar"}
                    </button>
                  </div>
                )}
              </div>
              {gestor && recusando === m.id && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <input
                    autoFocus
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    placeholder="Motivo (vai pro SDR) — ex.: remarcar pra segunda de manhã"
                    className="min-w-[240px] flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm"
                  />
                  <button type="button" className="ag-btn ag-btn--sm" onClick={() => setRecusando(null)}>Voltar</button>
                  <button type="button" className="ag-btn ag-btn--sm ag-btn--primary" disabled={ocupado === m.id}
                    onClick={() => void recusar(m)}>
                    Confirmar recusa
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
