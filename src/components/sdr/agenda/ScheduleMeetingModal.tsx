// src/components/sdr/agenda/ScheduleMeetingModal.tsx
// -----------------------------------------------------------------------------
// O modal de agendar / remarcar. Casca em volta do SlotPicker: escolhe o lead,
// dá título e anotações, e grava pelo serviço central (lib/qs/meetings.ts) — que
// é quem cria a atividade de confirmação e avisa o Bitrix.
// -----------------------------------------------------------------------------

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useQsAuth, coordena } from "@/contexts/QsAuthContext";
import { notifySuccess, notifyError } from "@/lib/qs/notify";
import { createMeeting, reagendarReuniao, gerarSalaMeet, salvarEmailDoLead, avisarBitrixDaSala, transferirLeadProCloser, vincularCardAoBitrix, somenteDigitos } from "@/lib/qs/meetings";
import { fetchAllRows } from "@/lib/qs/queries";
import CampoBitrixId from "./CampoBitrixId";
import TemperaturaSdrPicker from "./TemperaturaSdrPicker";
import { normalizeTemperature, type LeadTemperature } from "@/lib/leadScore";
import SlotPicker, { type SlotSelection } from "./SlotPicker";
import { escolherEspecialista, precisaAprovacao, closerFixoLivre, filaDoProduto, type FilaRodizio } from "@/lib/qs/closerAgenda";
import CampoIndicacao, { salvarIndicacaoNoLead, type Indicacao } from "./CampoIndicacao";
import ProdutoGanhoPicker from "../produto/ProdutoGanhoPicker";
import { ESCOLHA_VAZIA, ROTA_PADRAO, problemaDaEscolha, tituloDoProduto, type EscolhaProduto, type ExpedicaoAVenda, type ProdutoTipo, type Rota } from "@/lib/qs/produtoGanho";
import { fetchRotas } from "@/lib/qs/produtoGanhoDados";
import type { Lead, Meeting, MeetingTipo } from "../types";

/**
 * Tamanho mínimo do resumo pro especialista.
 *
 * Não é burocracia: o especialista nunca falou com esse cliente e o que ele
 * sabe é o que está escrito aqui. O piso existe pra "ok" e "vai ver na
 * conversa" não passarem — não pra medir texto.
 */
const RESUMO_MINIMO = 20;

/** Barra grosseiramente o que nem chega a parecer e-mail (o Google recusa o resto). */
function emailValido(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

const inputClass =
  "w-full px-3 py-2 rounded-lg border border-gray-200 bg-gray-50 text-sm text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-marca/20 focus:border-marca transition-colors";
const labelClass = "block text-xs font-medium text-gray-700 mb-1";

function leadLabel(l: Lead): string {
  const name = l.full_name || [l.first_name, l.last_name].filter(Boolean).join(" ") || "Sem nome";
  return l.company_name ? `${name} — ${l.company_name}` : name;
}

interface ScheduleMeetingModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: (meeting: Meeting) => void;
  /** Lead já definido (fluxo vindo do lead / do Ganho). */
  lead?: Lead | null;
  /** Pré-seleção vinda do clique numa célula do calendário. */
  initialCloserId?: string | null;
  initialDate?: Date | null;
  /** Preenchido = modo REMARCAR. */
  reschedule?: Meeting | null;
}

export default function ScheduleMeetingModal({
  open,
  onClose,
  onSaved,
  lead,
  initialCloserId,
  initialDate,
  reschedule,
}: ScheduleMeetingModalProps) {
  const { currentUser } = useQsAuth();
  const isManager = coordena(currentUser, "comercial");
  const remarcando = !!reschedule;
  // SDR NÃO ESCOLHE O ESPECIALISTA (Bruno, 02/12/2026): quem não é gestor nem
  // closer agenda na agenda do TIME e o sistema define quem atende. Ao remarcar,
  // fica o mesmo especialista (sem o nome na tela); reunião antiga sem closer
  // cai no automático.
  // INDICAÇÃO (04/12/2026, 0493): a reunião vai pro especialista de quem indicou.
  const [indicacao, setIndicacao] = useState<Indicacao | null>(null);
  const closerDaIndicacao = !remarcando ? indicacao?.closerId ?? null : null;
  const modoEspecialista: "automatico" | "oculto" | undefined =
    isManager || currentUser?.role === "closer"
      ? undefined
      : (remarcando && reschedule?.closer_id) || closerDaIndicacao
        ? "oculto"
        : "automatico";
  const semNome = !!modoEspecialista;
  // FORA DO HORÁRIO (04/12/2026, 0493): SDR marcando 1h+ fora da janela ou no
  // fim de semana vira PEDIDO pro gestor. Gestor e closer marcam direto.
  const pedeAprovacao = !isManager && currentUser?.role !== "closer";

  const [leads, setLeads] = useState<Lead[]>([]);
  const [leadId, setLeadId] = useState<string>(lead?.id ?? reschedule?.lead_id ?? "");
  const [leadSearch, setLeadSearch] = useState<string>(lead ? leadLabel(lead) : "");
  const [leadListOpen, setLeadListOpen] = useState(false);

  const [pick, setPick] = useState<SlotSelection | null>(null);
  const [motivoPedido, setMotivoPedido] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    if (!pick || !pedeAprovacao) { setMotivoPedido(null); return; }
    void precisaAprovacao(pick.start).then((m) => { if (vivo) setMotivoPedido(m); });
    return () => { vivo = false; };
  }, [pick, pedeAprovacao]);
  // Produto (Bruno, 06/11): Aéreo · Pacote · Expedição · Outros. Monta o título.
  const [produtoEsc, setProdutoEsc] = useState<EscolhaProduto>(ESCOLHA_VAZIA);
  const [expedicoesAVenda, setExpedicoesAVenda] = useState<ExpedicaoAVenda[]>([]);
  const [rotasProduto, setRotasProduto] = useState<Record<ProdutoTipo, Rota>>(ROTA_PADRAO);
  useEffect(() => { void fetchRotas().then(setRotasProduto); }, []);
  const [notes, setNotes] = useState("");
  // Primeira call ou retomada (migration 0054). Retomada é a 2ª/3ª conversa de
  // um pacote: ocupa a agenda igual, mas não conta como reunião realizada nem
  // pede SAL — foi assim que o indicador do closer parou de inflar.
  const [tipo, setTipo] = useState<MeetingTipo>("primeira");
  const [link, setLink] = useState("");
  // E-mail pra onde vai o convite do Google. Vem do cadastro quando existe; o
  // SDR completa quando não — e o que ele digitar volta pro cadastro do lead.
  const [email, setEmail] = useState("");
  // Temperatura do SDR (05/11): obrigatória na 1ª reunião. Vem marcada com a
  // última que o SDR deu pro lead, se já deu.
  const [temperaturaSdr, setTemperaturaSdr] = useState<LeadTemperature | "">("");
  // Sala do Meet criada automaticamente. Desligar libera o campo de link manual
  // (reunião por Zoom/Teams, ou a sala fixa do especialista).
  const [gerarMeet, setGerarMeet] = useState(true);
  // O ID do negócio no Bitrix, quando o lead ainda não tem (ver CampoBitrixId).
  const [bitrixId, setBitrixId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // SDR RESPONSÁVEL (Bruno, 27/10). Quando a gestão ou a conta Master marca, a
  // reunião fica no nome do SDR escolhido aqui: é ele quem confirma, quem pode
  // remarcar (junto com o closer) e quem aparece como "agendou" no Bitrix.
  const [sdrs, setSdrs] = useState<{ id: string; name: string }[]>([]);
  const [sdrResp, setSdrResp] = useState("");

  // Reset a cada abertura: modal reaproveitado não pode herdar o lead anterior.
  useEffect(() => {
    if (!open) return;
    setLeadId(lead?.id ?? reschedule?.lead_id ?? "");
    setLeadSearch(lead ? leadLabel(lead) : "");
    setPick(null);
    setProdutoEsc(ESCOLHA_VAZIA);
    setNotes("");
    setLink(reschedule?.meeting_link ?? "");
    setEmail(lead?.email ?? "");
    setTemperaturaSdr(normalizeTemperature(lead?.temperatura_sdr) ?? "");
    setGerarMeet(true);
    setBitrixId("");
    setSdrResp("");
    setError(null);
  }, [open, lead, reschedule]);

  useEffect(() => {
    if (!open || !isManager || remarcando) return;
    void (async () => {
      const { data } = await supabase
        .from("qs_users")
        .select("id, name")
        .eq("role", "sdr")
        .eq("is_active", true)
        .order("name");
      setSdrs((data as { id: string; name: string }[]) ?? []);
    })();
  }, [open, isManager, remarcando]);

  // Lista de leads só é necessária quando o lead NÃO veio pronto.
  useEffect(() => {
    if (!open || lead || remarcando) return;
    // Paginado (27/10): a base passa de 5 mil e o PostgREST corta em 1.000 —
    // sem isso o lead que ordena depois do corte não aparecia na busca.
    void (async () => {
      try {
        const rows = await fetchAllRows<Lead>((from, to) =>
          supabase
            .from("qs_leads")
            .select("id, full_name, first_name, last_name, company_name, phone, email, bitrix_id, cadence_id, owner_id")
            .order("full_name")
            .order("id")
            .range(from, to) as unknown as PromiseLike<{ data: Lead[] | null; error: { message?: string } | null }>
        );
        setLeads(rows);
      } catch {
        setLeads([]);
      }
    })();
  }, [open, lead, remarcando]);

  // O link da sala do closer entra sozinho quando o SDR não digitou nada — mas
  // só no modo manual: com a sala automática ligada, quem manda é o Meet novo.
  useEffect(() => {
    if (!gerarMeet && pick?.link && !link.trim()) setLink(pick.link);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, gerarMeet]);

  const selectedLead = lead ?? leads.find((l) => l.id === leadId) ?? null;
  // Lead já vinculado a um negócio do Bitrix não vê o campo — pedir de novo o
  // que o sistema já sabe é como se ensina o time a preencher qualquer coisa.
  const leadJaTemBitrix = !!somenteDigitos(selectedLead?.bitrix_id);

  // Escolheu o lead na lista: o e-mail do cadastro entra sozinho. Só preenche
  // campo vazio — não apaga o que o SDR já tiver digitado.
  useEffect(() => {
    if (selectedLead?.email && !email.trim()) setEmail(selectedLead.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLead?.id]);

  // O SDR responsável começa como o dono do lead, quando o dono é SDR.
  useEffect(() => {
    const dono = selectedLead?.owner_id;
    if (dono && sdrs.some((s) => s.id === dono)) setSdrResp(dono);
  }, [selectedLead?.owner_id, sdrs]);

  if (!open) return null;

  async function handleSave() {
    if (!pick) {
      setError(semNome ? "Escolha um horário livre na agenda." : "Escolha um horário livre na agenda do closer.");
      return;
    }
    setSaving(true);
    setError(null);

    // Automático: quem atende é decidido de novo AGORA, com a agenda fresca — a
    // escolha feita no clique pode ter envelhecido enquanto o SDR preenchia o resto.
    let especialista = { closerId: pick.closerId, closerName: pick.closerName };
    // RODÍZIO (0505): só a 1ª reunião que o SDR agenda entra na fila (expedição
    // ou pacote). Remarcação segue com o mesmo especialista e não conta.
    let rodizio: { fila: FilaRodizio; daVezId: string | null; motivo: string } | null = null;
    // Fora do horário: o motivo é conferido de novo aqui (não confia no efeito).
    const pedido = pedeAprovacao ? await precisaAprovacao(pick.start) : null;
    if (pedido && remarcando) {
      setSaving(false);
      setError(`${pedido}: remarcação nesse horário só pelo gestor. Peça a ele ou escolha um horário dentro do expediente.`);
      return;
    }
    if (closerDaIndicacao) {
      const livre = await closerFixoLivre(closerDaIndicacao, pick.start, pick.durationMin);
      if (!livre.ok) {
        setSaving(false);
        setError(livre.error);
        setPick(null);
        return;
      }
      especialista = { closerId: closerDaIndicacao, closerName: indicacao?.closerNome ?? pick.closerName };
    } else if (modoEspecialista === "automatico") {
      const fila = !remarcando && tipo === "primeira" ? filaDoProduto(produtoEsc.tipo) : undefined;
      const e = await escolherEspecialista(pick.start, pick.durationMin, { ignoreMeetingId: reschedule?.id, fila });
      if (!e.ok) {
        setSaving(false);
        setError(e.error);
        setPick(null);
        return;
      }
      especialista = { closerId: e.especialista.id, closerName: e.especialista.name };
      rodizio = e.rodizio;
    }

    if (remarcando && reschedule) {
      // Reagendar NÃO move mais a mesma linha: nasce uma reunião nova apontando
      // pra antiga (reagendado_de). É o que separa reagendamento de no-show na
      // métrica e o que permite contar quantas vezes o lead remarcou.
      const res = await reagendarReuniao({
        meeting: reschedule,
        scheduledAt: pick.start,
        durationMin: pick.durationMin,
        closerId: especialista.closerId,
        closerNome: especialista.closerName,
        por: currentUser?.name ?? null,
      });
      setSaving(false);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      notifySuccess("Reunião reagendada — a antiga fica no histórico e o convite do Google mudou de horário.");
      onSaved(res.meeting);
      onClose();
      return;
    }

    if (!leadId) {
      setError("Selecione o lead da reunião.");
      setSaving(false);
      return;
    }

    if (isManager && !sdrResp) {
      setError("Escolha o SDR responsável pela reunião. É ele quem confirma e quem pode remarcar.");
      setSaving(false);
      return;
    }
    const responsavel = isManager
      ? { id: sdrResp, nome: sdrs.find((s) => s.id === sdrResp)?.name ?? null }
      : { id: currentUser?.id ?? null, nome: currentUser?.name ?? null };

    // O PRODUTO é obrigatório (Bruno, 17/08). Sem ele o card do closer chega
    // com "Reunião — Fulano", que não diz o que vai ser vendido: ele abre a
    // call às cegas e o campo do Bitrix fica em branco pra sempre. Medido em
    // 18/08: 5 das 12 reuniões futuras estavam assim.
    // O RESUMO é obrigatório (Bruno, 19/08). O especialista entra na call sem
    // ter falado com o cliente uma única vez; o que ele sabe é o que a SDR
    // escreveu aqui. Deixar opcional era garantir que viria vazio na correria.
    if (notes.trim().length < RESUMO_MINIMO) {
      setError(`Escreva o resumo pro especialista — o que o cliente quer, o que já foi conversado e o que ficou pendente. Pelo menos ${RESUMO_MINIMO} caracteres.`);
      setSaving(false);
      return;
    }

    // Produto pelo seletor (06/11): o título sai dele.
    const problemaProduto = problemaDaEscolha(produtoEsc);
    if (problemaProduto) {
      setError(problemaProduto);
      setSaving(false);
      return;
    }
    const tituloProduto = tituloDoProduto(produtoEsc, expedicoesAVenda);

    // E-MAIL OBRIGATÓRIO (Bruno, 04/11). A coluna "Reunião de Vendas" do
    // Bitrix exige "E-mail do cliente", e o Dashboard conta o agendamento pelo
    // card completo. Lead que chega pelo WhatsApp não tem e-mail em lugar
    // nenhum (nem no contato do Bitrix: 27 de 30 numa amostra de 04/11) —
    // então quem garante o dado é a SDR, aqui, na hora de marcar.
    const emailLimpo = email.trim();
    if (!emailLimpo) {
      setError("Preencha o e-mail do cliente. Sem ele o card não fica completo no Bitrix e o agendamento não conta no Dashboard.");
      setSaving(false);
      return;
    }
    if (!emailValido(emailLimpo)) {
      setError("O e-mail do lead não parece válido — o Google recusaria o convite.");
      setSaving(false);
      return;
    }

    // TEMPERATURA DO SDR (Bruno, 05/11): a leitura de quem conversou, pro
    // closer saber quem atender primeiro. Retomada é do closer: não pede.
    if (tipo === "primeira" && !temperaturaSdr) {
      setError("Escolha a temperatura do SDR (Quente, Morno ou Frio). É por ela que o closer sabe quem atender primeiro.");
      setSaving(false);
      return;
    }

    // O ID DO BITRIX (Bruno, 01/09). Sem ele a reunião nasce órfã: fica gravada
    // no QS e o card do negócio nunca se mexe — foi o que aconteceu com a
    // Beatrice Bessa. O `createMeeting` recusa de qualquer jeito; a checagem
    // aqui existe pra dizer isso ANTES, com o campo do lado pra preencher.
    // Digitar o ID é declarar que ESTE card é o do negócio. A reunião nasce
    // sempre aqui; se outro card estava com o id, o vínculo vem pra cá.
    let avisoDeTroca: string | null = null;

    if (!leadJaTemBitrix) {
      const idLimpo = somenteDigitos(bitrixId);
      if (!idLimpo) {
        setError("Preencha o ID do negócio no Bitrix — só os números, sem o #.");
        setSaving(false);
        return;
      }
      const r = await vincularCardAoBitrix(leadId, idLimpo);
      if (!r.ok) {
        setError(r.error);
        setSaving(false);
        return;
      }
      if (r.vinculo.moveuDe) {
        avisoDeTroca =
          `O negócio ${idLimpo} estava em outro card` +
          (r.vinculo.moveuDe.nome ? ` ("${r.vinculo.moveuDe.nome}")` : "") +
          " e passou para este. Os dois cards ficaram com uma nota registrando a mudança.";
      }
    }

    const res = await createMeeting({
      lead_id: leadId,
      lead_name: selectedLead?.full_name ?? null,
      lead_bitrix_id: selectedLead?.bitrix_id ?? somenteDigitos(bitrixId) ?? null,
      lead_email: emailLimpo || selectedLead?.email || null,
      cadence_id: selectedLead?.cadence_id ?? null,
      owner_id: responsavel.id,
      owner_name: responsavel.nome,
      closer_id: especialista.closerId,
      closer_name: especialista.closerName,
      title: tituloProduto || `Reunião — ${selectedLead?.full_name ?? "cliente"}`,
      produto: produtoEsc.tipo,
        desfecho_sdr: "agendou",
      expedicao_id: produtoEsc.tipo === "expedicao" ? produtoEsc.expedicaoId : null,
      scheduled_at: pick.start,
      duration_min: pick.durationMin,
      location: gerarMeet ? "Google Meet" : link.trim() ? "Online" : null,
      meeting_link: gerarMeet ? null : link,
      notes,
      tipo,
      temperatura_sdr: tipo === "primeira" ? temperaturaSdr || null : null,
      aguardandoAprovacao: pedido,
      rodizio,
    });

    if (!res.ok) {
      setSaving(false);
      setError(res.error);
      if (res.conflict) setPick(null); // força escolher outro horário
      return;
    }

    void salvarIndicacaoNoLead(leadId, indicacao);

    // PEDIDO fora do horário: o horário ficou segurado; sala, Bitrix e a
    // passagem do lead pro especialista só acontecem quando o gestor aprovar.
    if (res.pendente) {
      if (emailLimpo && emailLimpo !== selectedLead?.email) void salvarEmailDoLead(leadId, emailLimpo);
      setSaving(false);
      notifySuccess(`${pedido}: pedido enviado ao gestor. O horário fica segurado e você recebe um aviso quando ele responder.`);
      onSaved(res.meeting);
      onClose();
      return;
    }

    // Trocou de card? Quem agendou PRECISA saber — senão vai procurar a reunião
    // no card que abriu e não vai achar.
    if (avisoDeTroca) notifySuccess(avisoDeTroca);

    // Daqui pra baixo a reunião JÁ está gravada: nada pode virar "não agendou".
    // O e-mail volta pro cadastro do lead pra vir pronto no próximo agendamento.
    if (emailLimpo && emailLimpo !== selectedLead?.email) {
      void salvarEmailDoLead(leadId, emailLimpo);
    }

    const sala = await gerarSalaMeet(res.meeting, { linkManual: gerarMeet ? null : link });
    setSaving(false);

    // O primeiro aviso ao Bitrix saiu antes de a sala existir; este completa o
    // card com o link.
    if (sala.link) {
      avisarBitrixDaSala(res.meeting, {
        bitrix_id: selectedLead?.bitrix_id,
        lead_name: selectedLead?.full_name,
        link: sala.link,
      });
    }

    if (sala.aviso) notifyError(sala.aviso);

    // Agendou → o lead (e a conversa de WhatsApp dele) passa pro especialista.
    // POR ÚLTIMO de propósito: depois da transferência o SDR perde a posse e a
    // RLS recusaria qualquer gravação dele neste lead.
    await transferirLeadProCloser(leadId, especialista.closerId, especialista.closerName);

    notifySuccess(
      sala.link
        ? `Reunião agendada${semNome ? "" : ` com ${especialista.closerName}`} e sala do Meet criada${emailLimpo ? " — convite enviado ao cliente" : ""}.`
        : `Reunião agendada${semNome ? "" : ` com ${especialista.closerName}`}. A atividade de confirmação já está na sua fila.`
    );
    onSaved(sala.link ? { ...res.meeting, meeting_link: sala.link } : res.meeting);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => !saving && onClose()} />
      <div className="relative bg-white rounded-xl border border-gray-100 w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100 sticky top-0 bg-white z-10">
          <div>
            <h2 className="text-base font-bold text-gray-900">
              {remarcando ? "Remarcar reunião" : "Agendar reunião"}
            </h2>
            <p className="text-xs text-gray-500">
              {remarcando
                ? "O novo horário substitui o atual e a confirmação é reposicionada."
                : semNome
                  ? "Escolha o horário na agenda do time — o sistema define quem atende."
                  : "Só aparecem horários realmente livres na agenda do closer."}
            </p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100" aria-label="Fechar">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="text-gray-400">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Lead */}
          {remarcando ? (
            <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2">
              <p className="text-xs text-gray-500">Lead</p>
              <p className="text-sm font-semibold text-gray-800">
                {reschedule?.lead_name ?? reschedule?.lead?.full_name ?? "—"}
              </p>
            </div>
          ) : lead ? (
            <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2">
              <p className="text-xs text-gray-500">Lead</p>
              <p className="text-sm font-semibold text-gray-800">{leadLabel(lead)}</p>
            </div>
          ) : (
            <div className="relative">
              <label className={labelClass}>Lead</label>
              <input
                type="text"
                value={leadSearch}
                onChange={(e) => { setLeadSearch(e.target.value); setLeadId(""); setLeadListOpen(true); }}
                onFocus={() => setLeadListOpen(true)}
                onBlur={() => setTimeout(() => setLeadListOpen(false), 150)}
                placeholder="Digite o nome, empresa ou telefone do lead..."
                className={inputClass}
                autoComplete="off"
              />
              {leadListOpen && leadSearch && !leadId && (() => {
                const q = leadSearch.toLowerCase();
                const matches = leads.filter(
                  (l) =>
                    l.full_name?.toLowerCase().includes(q) ||
                    l.company_name?.toLowerCase().includes(q) ||
                    l.email?.toLowerCase().includes(q) ||
                    l.phone?.includes(leadSearch)
                );
                return (
                  <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-48 overflow-y-auto">
                    {matches.slice(0, 10).map((l) => (
                      <button
                        type="button"
                        key={l.id}
                        onClick={() => { setLeadId(l.id); setLeadSearch(leadLabel(l)); }}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-50 last:border-0"
                      >
                        <span className="font-medium text-gray-900">{l.full_name || "Sem nome"}</span>
                        {l.company_name && <span className="text-gray-400"> · {l.company_name}</span>}
                      </button>
                    ))}
                    {matches.length === 0 && (
                      <p className="px-3 py-2 text-xs text-gray-400">Nenhum lead encontrado.</p>
                    )}
                  </div>
                );
              })()}

              {/* Confirmação de que o lead veio mesmo da base — e o que ela já
                  sabe sobre ele. Sem isto, digitar um nome parecido e não
                  selecionar da lista parecia ter funcionado. */}
              {selectedLead && (
                <div className="mt-1.5 flex items-start gap-2 rounded-lg bg-green-50 border border-green-100 px-2.5 py-2">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
                       strokeLinecap="round" strokeLinejoin="round" className="text-green-600 mt-0.5 shrink-0">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                  <p className="text-[11px] text-green-800 leading-relaxed min-w-0">
                    Lead do QS
                    {selectedLead.phone && <> · {selectedLead.phone}</>}
                    {selectedLead.email
                      ? <> · e-mail no cadastro</>
                      : <> · <span className="font-semibold">sem e-mail cadastrado</span>, preencha abaixo</>}
                  </p>
                </div>
              )}
            </div>
          )}

          {isManager && !remarcando && (
            <div>
              <label className={labelClass}>SDR responsável</label>
              <select
                value={sdrResp}
                onChange={(e) => setSdrResp(e.target.value)}
                disabled={saving}
                className={inputClass}
              >
                <option value="">Escolha o SDR…</option>
                {sdrs.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-gray-500">
                A reunião fica no nome dele: ele confirma, pode remarcar e aparece como quem agendou no Bitrix.
              </p>
            </div>
          )}

          {/* Closer + horário */}
          {!remarcando && (
            <CampoIndicacao
              value={indicacao}
              onChange={(v) => { setIndicacao(v); setPick(null); }}
              leadAtualId={leadId || null}
            />
          )}

          <SlotPicker
            key={closerDaIndicacao ?? "time"}
            value={pick}
            onChange={setPick}
            ignoreMeetingId={reschedule?.id}
            initialCloserId={closerDaIndicacao ?? initialCloserId ?? reschedule?.closer_id ?? null}
            initialDate={initialDate ?? (reschedule ? new Date(reschedule.scheduled_at) : null)}
            allowManual={isManager}
            modoEspecialista={modoEspecialista}
          />

          {motivoPedido && (
            <div className="rounded-lg border border-yellow-300 bg-yellow-50 px-3 py-2 text-xs text-yellow-900">
              <strong>{motivoPedido}.</strong>{" "}
              {remarcando
                ? "Remarcação nesse horário só pelo gestor — escolha um horário dentro do expediente ou peça a ele."
                : "Esse agendamento vai pro gestor aprovar. O horário fica segurado e você recebe um aviso com a resposta."}
            </div>
          )}

          {!remarcando && (
            <>
              {/* Sem o negócio do Bitrix a reunião nasce órfã: fica no QS e o
                  card nunca se mexe. Só aparece quando o lead não tem vínculo. */}
              <CampoBitrixId
                value={bitrixId}
                onChange={setBitrixId}
                jaVinculado={leadJaTemBitrix || !leadId}
                disabled={saving}
                className={inputClass}
                labelClassName={labelClass}
              />

              {/* E-mail do cliente: obrigatório (04/11). Vai pro convite do
                  Google, pro campo "E-mail do cliente" do card no Bitrix (que a
                  coluna Reunião de Vendas exige) e fica salvo no lead. */}
              <div>
                <label className={labelClass}>
                  E-mail do cliente <span className="text-red-500">*</span>{" "}
                  {selectedLead?.email && <span className="text-green-600 font-normal">· veio do cadastro</span>}
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="cliente@email.com"
                  className={inputClass}
                  autoComplete="off"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  {email.trim()
                    ? "O convite do Google vai pra este e-mail, ele entra no card do Bitrix e fica salvo no lead."
                    : "Obrigatório: peça o e-mail ao cliente. Ele vai pro card do Bitrix e conta o agendamento no Dashboard."}
                </p>
              </div>

              {tipo === "primeira" && (
                <TemperaturaSdrPicker
                  value={temperaturaSdr}
                  onChange={setTemperaturaSdr}
                  disabled={saving}
                  labelClassName={labelClass}
                />
              )}

              {/* Produto pelo seletor (06/11) — Aéreo · Pacote · Expedição · Outros.
                  Aqui só aparecem os produtos que viram reunião: aéreo é cotação
                  (spec 06/11), registrada pelo "Ganho / Agendou" da fila. */}
              <div>
                <ProdutoGanhoPicker
                  value={produtoEsc}
                  onChange={setProdutoEsc}
                  onExpedicoes={setExpedicoesAVenda}
                  rotas={rotasProduto}
                  soRotaReuniao
                  disabled={saving}
                  cor="#0147FF"
                  labelClassName={labelClass}
                  inputClassName={inputClass}
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Vai pro card do Bitrix e pro convite do Google — é o que o especialista
                  lê pra saber do que se trata antes de entrar na reunião.
                </p>
              </div>

              {/* Sala do Meet */}
              <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2.5">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gerarMeet}
                    onChange={(e) => setGerarMeet(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-marca"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-gray-800">Criar sala do Google Meet</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5">
                      O link é gerado ao agendar e o convite vai pro especialista e pro cliente.
                    </span>
                  </span>
                </label>
              </div>

              {!gerarMeet && (
                <div>
                  <label className={labelClass}>Link da reunião</label>
                  <input
                    type="text"
                    value={link}
                    onChange={(e) => setLink(e.target.value)}
                    placeholder="https://meet.google.com/..."
                    className={inputClass}
                  />
                </div>
              )}
              <div>
                <label className={labelClass}>Tipo da reunião</label>
                <div className="flex gap-1.5">
                  {([
                    { v: "primeira" as const, rotulo: "Primeira conversa" },
                    { v: "retomada" as const, rotulo: "Retomada" },
                  ]).map((op) => (
                    <button
                      key={op.v}
                      type="button"
                      onClick={() => setTipo(op.v)}
                      className={`flex-1 py-2 rounded-lg text-sm font-semibold border transition-colors ${
                        tipo === op.v
                          ? "border-marca bg-marca text-white"
                          : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                      }`}
                    >
                      {op.rotulo}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-gray-400">
                  {tipo === "retomada"
                    ? "Continuação da negociação (pacote costuma levar 3 calls). Ocupa a agenda, mas não conta como reunião realizada e não pede SAL."
                    : "A call que qualifica o lead — conta no indicador e pede SAL no desfecho."}
                </p>
              </div>

              <div>
                <label className={labelClass}>
                  Resumo pro especialista <span className="font-normal text-gray-400">· obrigatório</span>
                </label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                  placeholder="O que o cliente quer, o que já foi conversado, orçamento, o que ficou pendente…"
                  className={`${inputClass} resize-none`}
                />
                <p className="mt-1 text-[11px] text-gray-400">
                  {notes.trim().length < RESUMO_MINIMO
                    ? `Faltam ${RESUMO_MINIMO - notes.trim().length} caracteres — é o único contexto que o especialista tem antes da call.`
                    : "Isso aparece no card do especialista antes da reunião."}
                </p>
              </div>
            </>
          )}

          {error && (
            <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 px-5 py-4 border-t border-gray-100 sticky bottom-0 bg-white">
          <button
            onClick={onClose}
            disabled={saving}
            className="qs-tam px-4 py-2 rounded-lg border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            disabled={saving || !pick || (!remarcando && !leadId)}
            className="qs-tam px-4 py-2 rounded-lg bg-marca text-sm font-semibold text-white hover:bg-marca/90 disabled:opacity-50"
          >
            {saving ? "Salvando..." : remarcando ? "Remarcar" : "Agendar"}
          </button>
        </div>
      </div>
    </div>
  );
}
