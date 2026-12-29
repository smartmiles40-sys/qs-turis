// src/gestao/mapaVivoDados.ts — leituras do Mapa vivo (./mapaVivoRegras). Cada leitura falha sozinha:
// o que não carregar aparece como "—" e o resto do painel segue.
import { supabase } from "@/lib/supabase";
import { canalDoLead, type IdFonte, type Leituras, type LeadOrigem, type Batida, type IntegracaoLida } from "./mapaVivoRegras";

export interface Jornada {
  leads: number | null; canalTop: string | null;
  mensagens: number | null;
  reunioes: number | null; realizadas: number | null;
  vendas: number | null; contratos: number | null;
  pagos: number | null;
  emViagem: number | null;
  recompras: number | null;
}
export interface DadosMapa {
  leituras: Leituras;
  fontes: Partial<Record<IdFonte, number>>;
  porMinuto: number[];
  acoesHora: number | null;
  jornada: Jornada;
  lidoEm: number;
}

const inicioDoDia = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };
const hojeIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

async function contar(tabela: string, filtro: (q: any) => any): Promise<number | null> { // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    const { count, error } = await filtro(supabase.from(tabela).select("*", { count: "exact", head: true }));
    return error ? null : count ?? 0;
  } catch { return null; }
}
async function ultimo(tabela: string, coluna: string): Promise<string | null> {
  try {
    const { data, error } = await supabase.from(tabela).select(coluna).not(coluna, "is", null).order(coluna, { ascending: false }).limit(1).maybeSingle();
    return error || !data ? null : ((data as unknown as Record<string, string | null>)[coluna] ?? null);
  } catch { return null; }
}

const NOME_CANAL: Record<string, string> = { instagram: "Instagram", whatsapp: "WhatsApp", site: "site e LPs", trafego: "tráfego", indicacao: "indicação", google: "Google", sistemas: "Bitrix e outros" };

export async function carregarMapa(): Promise<DadosMapa> {
  const dia = inicioDoDia();
  const hora = new Date(Date.now() - 60 * 60_000).toISOString();
  const hoje = hojeIso();

  const [settings, leads, msgsHora, entradasHora, ig, zap, entradaUlt, ...n] = await Promise.all([
    supabase.from("qs_settings").select("key,value,updated_at").or("key.like.robo_batida:*,key.like.rotina_pulso:*,key.eq.wa_meta_pulso,key.eq.integracoes_saude").then((r) => r, () => null),
    supabase.from("qs_leads").select("segment,utm_source,utm_medium,indicado_por_lead_id").gte("created_at", new Date(Date.now() - 86_400_000).toISOString()).limit(5000).then((r) => r, () => null),
    supabase.from("qs_wa_messages").select("created_at").gte("created_at", hora).limit(5000).then((r) => r, () => null),
    supabase.from("qs_lead_entradas").select("chegou_em").gte("chegou_em", hora).limit(2000).then((r) => r, () => null),
    ultimo("mkt_ig_conversas", "ultima_entrada_em"),
    ultimo("qs_contrato_webhooks", "recebido_em"),
    ultimo("qs_lead_entradas", "chegou_em"),
    contar("qs_lead_entradas", (q) => q.gte("chegou_em", dia)),
    contar("qs_wa_messages", (q) => q.eq("direction", "out").gte("created_at", dia)),
    contar("qs_meetings", (q) => q.gte("scheduled_at", dia).lt("scheduled_at", new Date(new Date(dia).getTime() + 86_400_000).toISOString()).neq("status", "cancelada")),
    contar("qs_meetings", (q) => q.eq("status", "realizada").gte("scheduled_at", dia)),
    contar("qs_closer_negocios", (q) => q.gte("consolidada_em", dia)),
    contar("qs_closer_negocios", (q) => q.gte("contrato_enviado_em", dia)),
    contar("qs_closer_negocios", (q) => q.gte("pago_em", dia)),
    contar("rel_viagens", (q) => q.eq("status", "ativa").lte("data_embarque", hoje).gte("data_retorno", hoje)),
    contar("rel_oportunidades", (q) => q.gte("criado_em", dia)),
    contar("qs_disparo_envios", (q) => q.gte("enviado_em", hora)),
    contar("qs_closer_negocio_eventos", (q) => q.gte("criado_em", hora)),
  ]);
  const [entradasDia, msgsOut, reunioes, realizadas, vendas, contratos, pagos, emViagem, recompras, disparosHora, eventosHora] = n;

  // Batidas e pulsos
  const batidas: Record<string, Batida> = {};
  const pulsos: Record<string, Batida> = {};
  let wa: string | null = null;
  let integracoes: Record<string, IntegracaoLida> = {};
  let integracoesEm: string | null = null;
  for (const row of (settings && !settings.error ? settings.data ?? [] : []) as { key: string; value: Record<string, string | null> | null; updated_at: string | null }[]) {
    const v = row.value ?? {};
    if (row.key === "integracoes_saude") {
      const val = row.value as unknown as { em?: string; itens?: Record<string, IntegracaoLida> } | null;
      integracoes = val?.itens ?? {};
      integracoesEm = val?.em ?? row.updated_at;
    } else if (row.key === "wa_meta_pulso") wa = v.ultimo_valido_em ?? v.ultimo_em ?? null;
    else if (row.key.startsWith("robo_batida:")) batidas[row.key.slice(12)] = { em: v.em ?? row.updated_at, status: v.status };
    else if (row.key.startsWith("rotina_pulso:")) pulsos[row.key.slice(13)] = { em: v.em ?? row.updated_at, status: v.status, motivo: v.motivo };
  }

  // De onde vieram os leads de hoje
  const fontes: Partial<Record<IdFonte, number>> = {};
  const lista = (leads && !leads.error ? leads.data ?? [] : []) as LeadOrigem[];
  for (const l of lista) { const c = canalDoLead(l); fontes[c] = (fontes[c] ?? 0) + 1; }
  const agora = Date.now();
  fontes.relogio = Object.values(batidas).filter((x) => x.em && agora - Date.parse(x.em) < 60 * 60_000).length;
  const top = Object.entries(fontes).filter(([k]) => k !== "relogio").sort((a, b2) => (b2[1] ?? 0) - (a[1] ?? 0))[0];
  const canalTop = top && lista.length ? `24 h: ${Math.round(((top[1] ?? 0) / lista.length) * 100)}% ${NOME_CANAL[top[0]] ?? top[0]}` : null;

  // Batimento: movimento por minuto na última hora (mensagens + leads)
  const porMinuto = Array.from({ length: 60 }, () => 0);
  const marcar = (iso: string | null) => {
    if (!iso) return;
    const k = 59 - Math.floor((agora - Date.parse(iso)) / 60_000);
    if (k >= 0 && k < 60) porMinuto[k] += 1;
  };
  const msgs = (msgsHora && !msgsHora.error ? msgsHora.data ?? [] : []) as { created_at: string }[];
  const ents = (entradasHora && !entradasHora.error ? entradasHora.data ?? [] : []) as { chegou_em: string }[];
  msgs.forEach((m) => marcar(m.created_at));
  Object.values(batidas).forEach((x) => marcar(x.em));
  ents.forEach((e) => marcar(e.chegou_em));
  const partes = [msgsHora && !msgsHora.error ? msgs.length : null, entradasHora && !entradasHora.error ? ents.length : null, disparosHora, eventosHora];
  const acoesHora = partes.every((p) => p == null) ? null : partes.reduce<number>((s, p) => s + (p ?? 0), 0);

  return {
    leituras: { batidas, pulsos, eventos: { wa, ig, zapsign: zap, entrada: entradaUlt }, integracoes, integracoesEm },
    fontes, porMinuto, acoesHora,
    jornada: {
      leads: entradasDia ?? (leads && !leads.error ? lista.length : null), canalTop,
      mensagens: msgsOut, reunioes, realizadas, vendas, contratos, pagos, emViagem, recompras,
    },
    lidoEm: agora,
  };
}
