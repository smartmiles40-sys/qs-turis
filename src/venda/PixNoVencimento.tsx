// src/venda/PixNoVencimento.tsx
// -----------------------------------------------------------------------------
// 15/12/2026 (0528) — O QS manda o Pix pro cliente no dia do vencimento, às 9h, e um
// lembrete no dia seguinte. As parcelas vêm do Financeiro (nascem ao lançar a venda):
// aqui só se escolhe quais o QS cobra sozinho. Enquanto o envio está desligado, o bloco
// não aparece — não promete o que ainda não acontece.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao } from "@/rel/ui";
import { brl } from "./vendaFinal";
import { apiPixAgendado, type AgendaPix, type ParcelaLivre, type PixAgendado } from "./pixAgendadoApi";

const dia = (d: string) => d.split("-").reverse().join("/");
const quando = (iso: string | null) => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) : "";

function situacao(a: PixAgendado): { texto: string; cor: string } {
  switch (a.status) {
    case "agendado": return { texto: "agendado, sai às 9h", cor: "var(--ink2)" };
    case "enviando": return { texto: "enviando agora", cor: "var(--ink2)" };
    case "enviado": return { texto: `enviado ${quando(a.enviado_em)}${a.lembrete_em ? ` · lembrete ${quando(a.lembrete_em)}` : ""} · aguardando pagamento`, cor: "var(--ink2)" };
    case "pago": return { texto: `pago ${quando(a.pago_em)}`, cor: "var(--ok)" };
    case "pausado": return { texto: "pausado", cor: "var(--warn-ink)" };
    case "vencido": return { texto: "não pagou no prazo", cor: "var(--err-ink)" };
    case "falhou": return { texto: "não enviado", cor: "var(--err-ink)" };
  }
}

export default function PixNoVencimento({ negocioId, vendaId, setor, versao }: {
  negocioId?: string; vendaId?: string; setor: "closer" | "rel" | "ops";
  /** Muda quando a venda muda: relê as parcelas. */
  versao?: string | number;
}) {
  const [agenda, setAgenda] = useState<AgendaPix | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const carregar = useCallback(() => apiPixAgendado<AgendaPix>({ acao: "listar", negocioId, vendaId }), [negocioId, vendaId]);
  useEffect(() => {
    let vivo = true;
    setAgenda(null);
    carregar().then((a) => { if (vivo) setAgenda(a); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [carregar, versao]);

  async function fazer(corpo: Record<string, unknown>) {
    setOcupado(true); setErro(null); setConfirmar(null);
    try { setAgenda(await apiPixAgendado<AgendaPix>(corpo)); }
    catch (e) {
      setErro((e as Error).message);
      await carregar().then(setAgenda).catch(() => undefined);
    } finally { setOcupado(false); }
  }
  const agendar = (parcelas: ParcelaLivre[]) => fazer({ acao: "agendar", negocioId, vendaId, setor, parcelas });

  if (!agenda || (!agenda.itens.length && !agenda.livres.length)) return null;
  return (
    <section className="rel-card p-4 space-y-2" aria-label="Pix no dia do vencimento">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-[240px]">
          <h2 className="text-[14px] font-semibold" style={{ color: "var(--ink)" }}>Pix no dia do vencimento{agenda.teste ? " (em teste)" : ""}</h2>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>
            Às 9h do dia, o cliente recebe o Pix pelo WhatsApp do Relacionamento. Se não pagar, recebe um lembrete no dia seguinte.
          </p>
        </div>
        {agenda.livres.length > 1 && <Botao variante="primario" disabled={ocupado} onClick={() => void agendar(agenda.livres)}>Agendar as {agenda.livres.length} parcelas</Botao>}
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <ul className="rounded-xl" style={{ border: "1px solid var(--line)" }}>
        {agenda.itens.map((a) => {
          const s = situacao(a);
          const cancela = ["agendado", "pausado", "falhou", "enviado"].includes(a.status);
          return (
            <li key={a.id} className="px-3 py-2 border-b last:border-b-0 text-[13px]" style={{ borderColor: "var(--line)" }}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="w-[84px]" style={{ color: "var(--ink2)" }}>{dia(a.vencimento)}</span>
                <b className="min-w-[96px]" style={{ color: "var(--ink)" }}>{brl(a.valor)}</b>
                <span className="flex-1 min-w-[160px]" style={{ color: s.cor }}>{s.texto}</span>
                {a.status === "agendado" && <Botao variante="fantasma" disabled={ocupado} onClick={() => void fazer({ acao: "pausar", id: a.id })}>Pausar</Botao>}
                {a.pode_retomar && <Botao variante="fantasma" disabled={ocupado} onClick={() => void fazer({ acao: "retomar", id: a.id })}>Retomar</Botao>}
                {cancela && (confirmar === a.id
                  ? <><Botao variante="secundario" disabled={ocupado} onClick={() => void fazer({ acao: "cancelar", id: a.id })}>Sim, cancelar</Botao>
                      <Botao variante="fantasma" disabled={ocupado} onClick={() => setConfirmar(null)}>Não</Botao></>
                  : <Botao variante="fantasma" disabled={ocupado} onClick={() => setConfirmar(a.id)}>Cancelar</Botao>)}
              </div>
              {a.motivo && a.status !== "agendado" && <p className="text-[12.5px] pt-0.5" style={{ color: "var(--ink3)" }}>{a.motivo}</p>}
              {confirmar === a.id && a.status === "enviado" && <p className="text-[12.5px] pt-0.5" style={{ color: "var(--ink3)" }}>O cliente já recebeu. Cancelar fecha o link e não manda o lembrete.</p>}
            </li>
          );
        })}
        {agenda.livres.map((p) => (
          <li key={`${p.vencimento}-${p.valor}`} className="px-3 py-2 border-b last:border-b-0 text-[13px] flex flex-wrap items-center gap-x-3 gap-y-1" style={{ borderColor: "var(--line)" }}>
            <span className="w-[84px]" style={{ color: "var(--ink2)" }}>{dia(p.vencimento)}</span>
            <b className="min-w-[96px]" style={{ color: "var(--ink)" }}>{brl(p.valor)}</b>
            <span className="flex-1 min-w-[160px]" style={{ color: "var(--ink3)" }}>sem envio automático</span>
            <Botao variante="secundario" disabled={ocupado} onClick={() => void agendar([p])}>Enviar no vencimento</Botao>
          </li>
        ))}
      </ul>
    </section>
  );
}
