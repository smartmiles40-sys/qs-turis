// src/closer/PerfilPartes.tsx
// -----------------------------------------------------------------------------
// PERFIL DO CLIENTE (closer) — 02/12 (Bruno: "fiz um HTML pros closers se
// ambientarem melhor; deixa isso dentro do que já temos"). As peças NOVAS do
// cartão aberto, no formato do modelo dele (QS · Perfil do cliente (Closer).html):
//   • resumo rápido (5 quadrinhos), passo a passo do fechamento (4 passos),
//     jornada do lead, "de onde veio" e o histórico completo com filtros.
// Tudo é LEITURA do que já existe (cartão, lead, reunião, contrato, venda) —
// nenhuma coluna nova. Os blocos que já existiam (pagamento, contrato, quem vai,
// cadastro, reuniões…) continuam os mesmos, só mudaram de lugar (NegocioPainel).
// -----------------------------------------------------------------------------
import { useMemo, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import { Botao, Entrada } from "@/rel/ui";
import { NOME_ETAPA, brl, dataBr, dataHoraBr, type Etapa, type EventoNegocio, type Negocio } from "./lib";

// ── Dados extras do perfil (lead + reunião + 1ª mensagem) ────────────────────
export interface ExtrasPerfil {
  sdr: string | null;
  fonte: string | null;
  segmento: string | null;
  campanha: string | null;
  chegou_em: string | null;
  primeira_msg_em: string | null;
  reuniao: { titulo: string | null; marcada_em: string | null; quando: string | null; status: string | null; realizada_em: string | null; sal: boolean | null; dono: string | null; marcou: string | null } | null;
  /** 1ª proposta anexada ao cartão/lead (Subir venda → "Proposta enviada ao cliente"). */
  proposta_anexada_em: string | null;
}

export async function carregarExtras(leadId: string, meetingId: string | null, negocioId: string): Promise<ExtrasPerfil> {
  const [l, r, m, pa] = await Promise.all([
    supabase.from("qs_leads").select("source, segment, utm_campaign, arrived_at, created_at, owner:qs_users!qs_leads_owner_id_fkey(name)").eq("id", leadId).maybeSingle(),
    meetingId
      ? supabase.from("qs_meetings").select("title, created_at, scheduled_at, status, realizada_em, sal, meeting_owner, scheduled_by").eq("id", meetingId).maybeSingle()
      : supabase.from("qs_meetings").select("title, created_at, scheduled_at, status, realizada_em, sal, meeting_owner, scheduled_by").eq("lead_id", leadId).order("scheduled_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("qs_wa_messages").select("created_at").eq("lead_id", leadId).is("deleted_at", null).order("created_at", { ascending: true }).limit(1).maybeSingle(),
    supabase.from("qs_venda_propostas").select("criado_em").or(`negocio_id.eq.${negocioId},lead_id.eq.${leadId}`).order("criado_em", { ascending: true }).limit(1).maybeSingle(),
  ]);
  const lead = (l.data ?? null) as null | { source: string | null; segment: string | null; utm_campaign: string | null; arrived_at: string | null; created_at: string | null; owner: { name: string } | { name: string }[] | null };
  const dono = Array.isArray(lead?.owner) ? lead?.owner[0] : lead?.owner;
  const re = (r.data ?? null) as null | { title: string | null; created_at: string | null; scheduled_at: string | null; status: string | null; realizada_em: string | null; sal: boolean | null; meeting_owner: string | null; scheduled_by: string | null };
  return {
    sdr: dono?.name ?? null,
    fonte: lead?.source ?? null,
    segmento: lead?.segment ?? null,
    campanha: lead?.utm_campaign ?? null,
    chegou_em: lead?.arrived_at ?? lead?.created_at ?? null,
    primeira_msg_em: (m.data as { created_at: string } | null)?.created_at ?? null,
    reuniao: re ? { titulo: re.title, marcada_em: re.created_at, quando: re.scheduled_at, status: re.status, realizada_em: re.realizada_em, sal: re.sal, dono: re.meeting_owner, marcou: re.scheduled_by } : null,
    proposta_anexada_em: (pa.data as { criado_em: string } | null)?.criado_em ?? null,
  };
}

const primeiroNome = (s?: string | null) => (s ?? "").trim().split(/\s+/)[0] || "";
export const iniciais = (s: string) => s.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "?";
const diasDesde = (iso?: string | null) => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : null);
const reuniaoFeita = (e: ExtrasPerfil) => !!e.reuniao && (!!e.reuniao.realizada_em || e.reuniao.status === "realizada");

// ── Resumo rápido ────────────────────────────────────────────────────────────
function Kpi({ rotulo, valor, detalhe, tom }: { rotulo: string; valor: ReactNode; detalhe?: ReactNode; tom?: "aviso" | "apagado" }) {
  return (
    <div className="rel-card px-4 py-3 flex flex-col gap-0.5 min-w-0"
      style={tom === "aviso" ? { borderColor: "var(--warn-line)" } : undefined}>
      <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{rotulo}</span>
      <b className="text-[14px] font-semibold truncate" title={typeof valor === "string" ? valor : undefined}
        style={{ color: tom === "aviso" ? "var(--warn-ink)" : tom === "apagado" ? "var(--ink3)" : "var(--ink)" }}>{valor}</b>
      {detalhe && <span className="text-[12px] truncate" style={{ color: "var(--ink3)" }}>{detalhe}</span>}
    </div>
  );
}

export function ResumoRapido({ n, extras }: { n: Negocio; extras: ExtrasPerfil | null }) {
  const interesse = n.ficha?.destino?.trim() || extras?.reuniao?.titulo?.trim() || extras?.segmento?.trim() || null;
  const prox = n.proxima_acao_em ? new Date(n.proxima_acao_em) : null;
  const atrasado = !!prox && prox.getTime() < Date.now();
  const dias = diasDesde(n.criado_em);
  const origem = extras?.fonte?.trim() || extras?.segmento?.trim() || null;
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
      <Kpi rotulo="Interesse" valor={interesse ?? "Não informado"} tom={interesse ? undefined : "apagado"}
        detalhe={extras?.reuniao?.titulo && interesse !== extras.reuniao.titulo ? `Reunião: ${extras.reuniao.titulo}` : undefined} />
      <Kpi rotulo="Valor previsto" valor={n.valor_previsto != null ? brl(n.valor_previsto) : "Ainda não definido"}
        tom={n.valor_previsto != null ? undefined : "apagado"} detalhe={n.valor_previsto == null ? "Coloque em Informações da venda" : undefined} />
      <Kpi rotulo="Próximo contato" tom={!prox || atrasado ? "aviso" : undefined}
        valor={prox ? dataHoraBr(n.proxima_acao_em) : "Não marcado"}
        detalhe={!prox ? "Marque ao lado, em Próximo contato" : atrasado ? "Já passou — remarque" : n.proxima_acao || undefined} />
      <Kpi rotulo="No closer há" valor={dias == null ? "—" : dias === 0 ? "Hoje" : `${dias} dia${dias > 1 ? "s" : ""}`}
        detalhe={extras && reuniaoFeita(extras) ? `Reunião feita em ${dataBr(extras.reuniao!.realizada_em ?? extras.reuniao!.quando)}` : `Etapa desde ${dataBr(n.etapa_em)}`} />
      <Kpi rotulo="Origem" valor={origem ?? "Não identificada"} tom={origem ? undefined : "apagado"} detalhe={extras?.campanha || undefined} />
    </div>
  );
}

// ── Passo a passo do fechamento ──────────────────────────────────────────────
export interface Passo { titulo: string; texto: string; estado: string; feito: boolean; tom?: "ok" | "aviso" | "neutro"; botao?: { rotulo: string; onClick: () => void; primario?: boolean }; alerta?: string }

export function passosDoFechamento(p: {
  n: Negocio; temItens: boolean; vendaEstado: string | null;
  abrirVenda: () => void; irPara: (id: string) => void;
}): Passo[] {
  const { n, temItens, vendaEstado, abrirVenda, irPara } = p;
  const pago = n.status_pagamento === "pago";
  const linkOk = !!n.pagamento_link || pago || n.status_pagamento === "parcial" || n.status_pagamento === "enviado";
  const contratoOk = n.status_contrato === "assinado";
  const contratoFoi = n.status_contrato === "enviado" || n.status_contrato === "visualizado";
  const reservou = vendaEstado === "reservada" || vendaEstado === "consolidada" || !!n.pre_venda_em || !!n.consolidada_em;
  const subiu = !!n.consolidada_em || vendaEstado === "consolidada";
  return [
    {
      titulo: "Link de pagamento", texto: "Valor, entrada e parcelas. Você cola o link ou pede ao Financeiro.",
      estado: pago ? "Pago" : n.status_pagamento === "parcial" ? "Pago em parte" : linkOk ? "Link criado" : "Não gerado",
      feito: linkOk, tom: pago ? "ok" : linkOk ? "neutro" : undefined,
      botao: temItens || linkOk ? { rotulo: linkOk ? "Ver pagamento" : "Gerar link", onClick: () => irPara("bloco-pagamento"), primario: !linkOk }
        : { rotulo: "Registrar a venda", onClick: abrirVenda, primario: true },
      alerta: !temItens && !linkOk ? "Primeiro registre o que vendeu (abre a venda): o pagamento usa o valor dela." : undefined,
    },
    {
      titulo: "Contrato", texto: "Gerado pelo modelo e enviado no ZapSign (ou mandado por fora e marcado aqui).",
      estado: contratoOk ? "Assinado" : n.status_contrato === "visualizado" ? "Cliente abriu" : contratoFoi ? "Enviado" : n.status_contrato === "recusado" ? "Recusado" : "Não enviado",
      feito: contratoOk || contratoFoi, tom: contratoOk ? "ok" : n.status_contrato === "recusado" ? "aviso" : contratoFoi ? "neutro" : undefined,
      botao: { rotulo: contratoOk || contratoFoi ? "Ver contrato" : "Enviar contrato", onClick: () => irPara("bloco-contrato") },
    },
    {
      titulo: "Reservar vaga", texto: "Escolhe a expedição e a turma. Já conta no Dashboard.",
      estado: reservou ? "Vaga reservada" : "Sem vaga", feito: reservou, tom: reservou ? "ok" : undefined,
      botao: reservou ? undefined : { rotulo: "Reservar vaga", onClick: abrirVenda },
    },
    {
      titulo: "Subir venda", texto: "Produto, quem vai e como paga. Consolidar manda pro Relacionamento e pro Financeiro.",
      estado: subiu ? "Consolidada" : "Pendente", feito: subiu, tom: subiu ? "ok" : undefined,
      botao: { rotulo: subiu ? "Corrigir a venda" : "Subir venda", onClick: abrirVenda },
    },
  ];
}

function Bolinha({ n, feito, atual }: { n: ReactNode; feito: boolean; atual?: boolean }) {
  return (
    <span aria-hidden className="flex-none w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-bold"
      style={feito ? { background: "var(--ok)", color: "#fff" }
        : { border: `2px solid ${atual ? "var(--ink)" : "var(--line)"}`, color: atual ? "var(--ink)" : "var(--ink3)" }}>
      {feito ? "✓" : n}
    </span>
  );
}

export function PassoAPasso({ passos }: { passos: Passo[] }) {
  const feitos = passos.filter((p) => p.feito).length;
  const atual = passos.findIndex((p) => !p.feito);
  return (
    <section className="rel-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div>
          <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Passo a passo do fechamento</h2>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Faça na ordem. O que já está feito fica marcado sozinho.</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-[120px] h-1.5 rounded-full" style={{ background: "var(--card2)" }}>
            <div className="h-full rounded-full" style={{ width: `${(feitos / passos.length) * 100}%`, background: "var(--ok)" }} />
          </div>
          <span className="text-[13px]" style={{ color: "var(--ink3)" }}>{feitos} de {passos.length}</span>
        </div>
      </div>
      {passos.map((p, i) => (
        <div key={p.titulo} className="flex flex-wrap items-center gap-3 py-3 border-t" style={{ borderColor: "var(--line)" }}>
          <Bolinha n={i + 1} feito={p.feito} atual={i === atual} />
          <div className="flex-1 min-w-[220px] flex flex-col">
            <b className="text-[14px] font-semibold" style={{ color: "var(--ink)" }}>{p.titulo}</b>
            <span className="text-[13px]" style={{ color: "var(--ink3)" }}>{p.texto}</span>
            {p.alerta && <span className="text-[12px]" style={{ color: "var(--warn-ink)" }}>{p.alerta}</span>}
          </div>
          <span className="text-[12px] font-medium rounded-full px-2.5 py-0.5 whitespace-nowrap"
            style={p.tom === "ok" ? { background: "var(--ok-bg)", color: "var(--ok)" }
              : p.tom === "aviso" ? { background: "var(--warn-bg)", color: "var(--warn-ink)" }
              : { background: "var(--card2)", color: "var(--ink2)" }}>{p.estado}</span>
          {p.botao && <Botao variante={p.botao.primario && i === atual ? "primario" : "secundario"} onClick={p.botao.onClick}>{p.botao.rotulo}</Botao>}
        </div>
      ))}
    </section>
  );
}

// ── Jornada do lead ──────────────────────────────────────────────────────────
export function Jornada({ n, extras, propostaEnviadaEm }: { n: Negocio; extras: ExtrasPerfil | null; propostaEnviadaEm: string | null }) {
  const re = extras?.reuniao ?? null;
  const etapas: { t: string; feito: boolean; det: string }[] = [
    { t: "Entrou em contato", feito: !!(extras?.primeira_msg_em || extras?.chegou_em),
      det: extras?.primeira_msg_em ? `${dataHoraBr(extras.primeira_msg_em)} · WhatsApp` : extras?.chegou_em ? dataHoraBr(extras.chegou_em) : "—" },
    { t: "Reunião agendada", feito: !!re, det: re ? `${dataHoraBr(re.quando)}${re.marcou ? ` · por ${primeiroNome(re.marcou)}` : ""}` : "Ainda não" },
    { t: "Reunião feita", feito: !!extras && reuniaoFeita(extras),
      det: extras && reuniaoFeita(extras) ? `${dataHoraBr(re!.realizada_em ?? re!.quando)}${re!.dono ? ` · com ${primeiroNome(re!.dono)}` : ""}${re!.sal ? " · lead aceito" : ""}` : re?.status === "no_show" ? "No-show" : "Ainda não" },
    { t: "Proposta enviada", feito: !!propostaEnviadaEm, det: propostaEnviadaEm ? dataHoraBr(propostaEnviadaEm) : "Ainda não" },
    { t: "Contrato assinado", feito: n.status_contrato === "assinado", det: n.contrato_assinado_em ? dataHoraBr(n.contrato_assinado_em) : n.status_contrato ? "Enviado, falta assinar" : "Não assinado" },
    { t: "Pagamento recebido", feito: n.status_pagamento === "pago", det: n.pago_em ? dataHoraBr(n.pago_em) : n.status_pagamento === "parcial" ? "Pago em parte" : "Não recebido" },
    { t: "Venda consolidada", feito: !!n.consolidada_em, det: n.consolidada_em ? `${dataHoraBr(n.consolidada_em)} · vai pra emissão` : "Depois de subir a venda" },
  ];
  const proximo = etapas.findIndex((e) => !e.feito);
  return (
    <section className="rel-card p-4">
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Jornada do lead</h2>
        <span className="text-[12px]" style={{ color: "var(--ink3)" }}>Atualiza sozinha</span>
      </div>
      <ol className="flex flex-col gap-3">
        {etapas.map((e, i) => (
          <li key={e.t} className="flex gap-3">
            <span aria-hidden className="flex-none w-6 h-6 rounded-full flex items-center justify-center text-[12px] font-bold"
              style={e.feito ? { background: "var(--ok)", color: "#fff" } : { border: `2px solid ${i === proximo ? "var(--warn-ink)" : "var(--line)"}` }}>
              {e.feito ? "✓" : ""}
            </span>
            <div className="flex flex-col min-w-0">
              <span className="text-[13.5px]" style={{ color: e.feito || i === proximo ? "var(--ink)" : "var(--ink3)", fontWeight: e.feito || i === proximo ? 500 : 400 }}>{e.t}</span>
              <span className="text-[12px]" style={{ color: i === proximo ? "var(--warn-ink)" : "var(--ink3)" }}>{e.det}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ── De onde veio ─────────────────────────────────────────────────────────────
export function DeOndeVeio({ extras }: { extras: ExtrasPerfil | null }) {
  const linhas: [string, string | null][] = [
    ["Canal", extras?.fonte ?? null],
    ["Fonte (Bitrix)", extras?.segmento ?? null],
    ["Campanha / anúncio", extras?.campanha ?? null],
    ["Chegou em", extras?.chegou_em ? dataHoraBr(extras.chegou_em) : null],
    ["Primeira mensagem", extras?.primeira_msg_em ? dataHoraBr(extras.primeira_msg_em) : null],
    ["Atendida pela SDR", extras?.sdr ?? null],
  ];
  return (
    <section className="rel-card p-4">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider mb-3" style={{ color: "var(--ink3)" }}>De onde veio</h2>
      <dl className="flex flex-col gap-2 text-[13px]">
        {linhas.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3">
            <dt style={{ color: "var(--ink3)" }}>{k}</dt>
            <dd className="text-right" style={{ color: v ? "var(--ink)" : "var(--ink3)" }}>{v || "Não identificado"}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

// ── Histórico ────────────────────────────────────────────────────────────────
type Filtro = "tudo" | "etapa" | "contrato" | "nota" | "sistema";
const FILTROS: { id: Filtro; rotulo: string }[] = [
  { id: "tudo", rotulo: "Tudo" }, { id: "etapa", rotulo: "Etapa" }, { id: "contrato", rotulo: "Contrato e venda" },
  { id: "nota", rotulo: "Anotações" }, { id: "sistema", rotulo: "Sistema e Bitrix" },
];
function grupoDoEvento(e: EventoNegocio): Exclude<Filtro, "tudo"> {
  if (e.tipo === "nota") return "nota";
  if (e.tipo === "contrato" || e.tipo === "pre_venda" || e.tipo === "itens") return "contrato";
  if (e.tipo === "bitrix" || e.tipo === "automatico") return e.para_etapa && e.tipo === "automatico" ? "etapa" : "sistema";
  return "etapa";
}
const ROTULO_GRUPO: Record<Exclude<Filtro, "tudo">, string> = { etapa: "Etapa", contrato: "Contrato e venda", nota: "Anotação", sistema: "Sistema" };
export function textoDoEvento(e: EventoNegocio) {
  const mov = e.para_etapa && e.tipo !== "criado"
    ? `${e.de_etapa ? `${NOME_ETAPA[e.de_etapa as Etapa] ?? e.de_etapa} → ` : ""}${NOME_ETAPA[e.para_etapa as Etapa] ?? e.para_etapa}. `
    : e.tipo === "criado" ? "Cartão criado. " : "";
  return `${mov}${e.texto ?? ""}`.trim();
}

export function UltimasAtualizacoes({ eventos, onVerTudo, onAnotar, ocupado }: {
  eventos: EventoNegocio[]; onVerTudo: () => void; onAnotar: (t: string) => Promise<void>; ocupado: boolean;
}) {
  const [nota, setNota] = useState("");
  return (
    <section className="rel-card p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Últimas atualizações</h2>
        <Botao variante="fantasma" onClick={onVerTudo}>Ver tudo</Botao>
      </div>
      <div className="flex gap-2">
        <Entrada value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Anotar algo…" aria-label="Anotação" />
        <Botao disabled={!nota.trim() || ocupado} onClick={() => void onAnotar(nota).then(() => setNota(""))}>Anotar</Botao>
      </div>
      <ul className="flex flex-col gap-3">
        {eventos.slice(0, 4).map((e) => (
          <li key={e.id} className="flex gap-2.5 text-[13px]">
            <span aria-hidden className="flex-none w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold" style={{ background: "var(--card2)", color: "var(--ink2)" }}>
              {e.autor?.name ? iniciais(e.autor.name) : "QS"}
            </span>
            <div className="min-w-0">
              <span style={{ color: "var(--ink3)" }}><b className="font-medium" style={{ color: "var(--ink)" }}>{primeiroNome(e.autor?.name) || "Sistema"}</b> · {dataHoraBr(e.criado_em)}</span>
              <span className="block break-words" style={{ color: "var(--ink)" }}>{textoDoEvento(e) || "—"}</span>
            </div>
          </li>
        ))}
        {!eventos.length && <li className="text-[13px]" style={{ color: "var(--ink3)" }}>Nada registrado ainda.</li>}
      </ul>
    </section>
  );
}

export function HistoricoCompleto({ eventos, onAnotar, ocupado }: { eventos: EventoNegocio[]; onAnotar: (t: string) => Promise<void>; ocupado: boolean }) {
  const [filtro, setFiltro] = useState<Filtro>("tudo");
  const [nota, setNota] = useState("");
  const lista = useMemo(() => (filtro === "tudo" ? eventos : eventos.filter((e) => grupoDoEvento(e) === filtro)), [eventos, filtro]);
  return (
    <section className="rel-card p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Tudo que aconteceu com este cliente</h2>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Cada mudança fica registrada com quem fez e quando (últimas 50).</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filtrar histórico">
          {FILTROS.map((f) => (
            <button key={f.id} type="button" onClick={() => setFiltro(f.id)} aria-pressed={filtro === f.id}
              className="rounded-full px-3 py-1 text-[12px] font-medium"
              style={filtro === f.id ? { background: "var(--ink)", color: "var(--card)" } : { background: "var(--card2)", color: "var(--ink2)" }}>
              {f.rotulo}
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-2">
        <Entrada value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Anotar algo…" aria-label="Nova anotação" />
        <Botao variante="primario" disabled={!nota.trim() || ocupado} onClick={() => void onAnotar(nota).then(() => setNota(""))}>Anotar</Botao>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[13.5px] min-w-[620px]" style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr className="text-left text-[12px]" style={{ color: "var(--ink3)" }}>
              {["Quando", "Quem", "Tipo", "O que mudou"].map((h) => <th key={h} className="px-3 py-2 font-semibold border-b" style={{ borderColor: "var(--line)" }}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {lista.map((e) => {
              const g = grupoDoEvento(e);
              return (
                <tr key={e.id}>
                  <td className="px-3 py-2.5 border-b whitespace-nowrap" style={{ borderColor: "var(--line)", color: "var(--ink2)" }}>{dataHoraBr(e.criado_em)}</td>
                  <td className="px-3 py-2.5 border-b" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>{e.autor?.name ? primeiroNome(e.autor.name) : "Sistema"}</td>
                  <td className="px-3 py-2.5 border-b" style={{ borderColor: "var(--line)" }}>
                    <span className="rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap"
                      style={g === "sistema" && /erro|recus|falh|não conseg/i.test(e.texto ?? "") ? { background: "var(--err-bg)", color: "var(--err-ink)" }
                        : g === "contrato" ? { background: "var(--ok-bg)", color: "var(--ok)" }
                        : g === "etapa" ? { background: "var(--rel-soft)", color: "var(--rel-ink)" }
                        : { background: "var(--card2)", color: "var(--ink2)" }}>{ROTULO_GRUPO[g]}</span>
                  </td>
                  <td className="px-3 py-2.5 border-b break-words" style={{ borderColor: "var(--line)", color: "var(--ink)" }}>{textoDoEvento(e) || "—"}</td>
                </tr>
              );
            })}
            {!lista.length && <tr><td colSpan={4} className="px-3 py-4 text-[13px]" style={{ color: "var(--ink3)" }}>Nada neste filtro.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ── Abas ─────────────────────────────────────────────────────────────────────
export type AbaPerfil = "fechamento" | "info" | "historico";
export function Abas({ aba, onAba, feitos, total }: { aba: AbaPerfil; onAba: (a: AbaPerfil) => void; feitos: number; total: number }) {
  const itens: { id: AbaPerfil; rotulo: ReactNode }[] = [
    { id: "fechamento", rotulo: <>Fechamento <span className="rounded-full px-1.5 text-[11.5px]" style={{ background: "var(--card2)", color: "var(--ink2)" }}>{feitos}/{total}</span></> },
    { id: "info", rotulo: "Informações da negociação" },
    { id: "historico", rotulo: "Histórico completo" },
  ];
  return (
    <div role="tablist" className="flex flex-wrap gap-x-7 border-b" style={{ borderColor: "var(--line)" }}>
      {itens.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={aba === t.id} onClick={() => onAba(t.id)}
          className="h-11 inline-flex items-center gap-2 text-[14px] -mb-px"
          style={{ borderBottom: `2px solid ${aba === t.id ? "var(--ink)" : "transparent"}`, color: aba === t.id ? "var(--ink)" : "var(--ink3)", fontWeight: aba === t.id ? 600 : 500 }}>
          {t.rotulo}
        </button>
      ))}
    </div>
  );
}
