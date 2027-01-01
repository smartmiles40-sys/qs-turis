// src/gestao/mapaVivoRegras.ts
// -----------------------------------------------------------------------------
// MAPA VIVO DA GESTÃO (Everton, 24/12/2026): "uma tela mostrando os fluxos se
// interligando … como se fosse algo em tempo real". Regras puras (testáveis):
//   - catálogo dos robôs (cada rotina do vercel.json e cada entrada de fora);
//   - status de cada robô a partir da batida (robo_batida:*, ver api/_rotinaPulso.js),
//     do pulso fino (rotina_pulso:*) ou do último evento numa tabela;
//   - de que canal veio cada lead (fonte do Bitrix + UTM + indicação).
// Os números saem de ./mapaVivoDados. Nada de número de negócio fixo aqui.
// -----------------------------------------------------------------------------

export type IdGrupo = "entrada" | "atendimento" | "agenda" | "venda" | "fin" | "ops" | "pos" | "mkt" | "vigia";
export type IdFonte = "instagram" | "whatsapp" | "site" | "trafego" | "indicacao" | "google" | "relogio" | "sistemas";
export type IdDestino = "card" | "wacliente" | "fin" | "portal" | "bitrix" | "meta" | "time" | "email";
export type IdEvento = "wa" | "ig" | "entrada" | "zapsign";

const MIN = 60_000;
const HORA = 60 * MIN;

export type Sinal =
  | { tipo: "batida"; id: string; cadaMs: number; toleranciaMs?: number; pulso?: string }
  | { tipo: "evento"; id: IdEvento; janelaMs: number }
  | { tipo: "fora"; onde: string }
  // 29/12: integração externa (Conta Simples, Santander, Asaas, Mercado Pago, Pix, WhatsApp), lida do vigia (api/_integracoesSaude.js).
  | { tipo: "integracao"; id: string };

export interface Robo { id: string; nome: string; grupo: IdGrupo; o_que: string; frequencia: string; sinal: Sinal }

const b = (id: string, cadaMs: number, extra: Partial<Extract<Sinal, { tipo: "batida" }>> = {}): Sinal => ({ tipo: "batida", id, cadaMs, ...extra });

export const GRUPOS: { id: IdGrupo; nome: string; o_que: string; noMapa: boolean }[] = [
  { id: "entrada", nome: "Entrada de leads", o_que: "Recebe de todo canal, marca a origem e cria o Card", noMapa: true },
  { id: "atendimento", nome: "Atendimento IA e SDR", o_que: "Abertura em 1 min, cadência, retomada e Kanban", noMapa: true },
  { id: "agenda", nome: "Agenda e reunião", o_que: "Meet, gravação, transcrição e aviso à Meta", noMapa: true },
  { id: "venda", nome: "Venda e contrato", o_que: "Card do closer, ZapSign e Bitrix", noMapa: true },
  { id: "fin", nome: "Financeiro", o_que: "Contas a receber, Pix no vencimento, conciliação, comissão", noMapa: true },
  { id: "ops", nome: "Operacional e viagem", o_que: "Expedições, passageiros e Portal do Viajante", noMapa: true },
  { id: "pos", nome: "Pós-venda", o_que: "Documentos com IA, vigia de voos, recompra, grupos", noMapa: true },
  { id: "mkt", nome: "Marketing", o_que: "Disparos, grupos, e-mail, fluxos e piloto do tráfego", noMapa: true },
  { id: "vigia", nome: "Vigia do sistema", o_que: "Alarmes da gestão e sino de avisos", noMapa: false },
];

export const ROBOS: Robo[] = [
  // Entrada de leads
  { id: "entrada-bitrix", nome: "Porteiro do Bitrix", grupo: "entrada", o_que: "Lead novo entra com rodízio de SDR e cadência", frequencia: "ao chegar", sinal: { tipo: "evento", id: "entrada", janelaMs: 6 * HORA } },
  { id: "entrada-wa", nome: "Nasce no WhatsApp", grupo: "entrada", o_que: "Número novo que escreve vira lead com origem", frequencia: "ao chegar", sinal: { tipo: "evento", id: "wa", janelaMs: 30 * MIN } },
  { id: "wa-meta", nome: "Conexão com o WhatsApp", grupo: "entrada", o_que: "A Meta entrega as mensagens de lead e cliente", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "whatsapp" } },
  { id: "entrada-ig", nome: "DMs do Instagram", grupo: "entrada", o_que: "DM e comentário caem na caixa e viram contato", frequencia: "ao chegar", sinal: { tipo: "evento", id: "ig", janelaMs: 24 * HORA } },
  { id: "lead-instagram", nome: "Instagram do lead", grupo: "entrada", o_que: "Busca o @ do Instagram de cada lead", frequencia: "a cada 10 min", sinal: b("lead-instagram", 10 * MIN) },
  { id: "leads-sem-card", nome: "Card que faltou", grupo: "entrada", o_que: "Lead que ficou sem card no Bitrix ganha o card", frequencia: "a cada 10 min", sinal: b("leads-sem-card", 10 * MIN) },
  // Atendimento
  { id: "ia-abertura", nome: "Abertura em 1 min", grupo: "atendimento", o_que: "Lead do formulário recebe a 1ª mensagem do SDR", frequencia: "a cada 1 min", sinal: b("ia-abertura", MIN) },
  { id: "kanban-sync", nome: "Sincronizador do Kanban", grupo: "atendimento", o_que: "Kanban do Agente Pro e Bitrix sempre iguais", frequencia: "a cada 2 min", sinal: b("kanban-sync", 2 * MIN) },
  { id: "cadencia-sweep", nome: "Varredor de cadência", grupo: "atendimento", o_que: "Fim da cadência: redireciona, perde ou cria revisão", frequencia: "a cada 30 min", sinal: b("cadencia-sweep", 30 * MIN) },
  { id: "oportunidade-futura", nome: "Oportunidade futura", grupo: "atendimento", o_que: "Devolve ao time a oportunidade que venceu", frequencia: "de hora em hora", sinal: b("oportunidade-futura", HORA) },
  { id: "disparos", nome: "Disparos do Comercial", grupo: "atendimento", o_que: "Rodada dos disparos em massa e conciliação", frequencia: "a cada 5 min", sinal: b("disparos", 5 * MIN) },
  { id: "ia-treino", nome: "Treinador da IA", grupo: "atendimento", o_que: "Relê o site e ajusta a voz de cada SDR", frequencia: "todo dia", sinal: b("ia-treino", 24 * HORA) },
  // Agenda
  { id: "agenda-reparo", nome: "Mecânico da agenda", grupo: "agenda", o_que: "Refaz Meet que falhou e reenvia reunião ao Bitrix", frequencia: "a cada 10 min", sinal: b("agenda-reparo", 10 * MIN) },
  { id: "meet-gravacoes", nome: "Gravador do Meet", grupo: "agenda", o_que: "Gravação e transcrição da reunião entram no Card", frequencia: "a cada 15 min", sinal: b("meet-gravacoes", 15 * MIN, { pulso: "meet-gravacoes" }) },
  { id: "meta-sal", nome: "Reunião → Meta", grupo: "agenda", o_que: "Reunião aceita vira conversão na Meta", frequencia: "a cada 10 min", sinal: b("meta-sal", 10 * MIN) },
  { id: "dashboard-sync", nome: "Reuniões no Dashboard", grupo: "agenda", o_que: "Manda as reuniões para o Dashboard", frequencia: "a cada 5 min", sinal: b("dashboard-sync", 5 * MIN, { pulso: "dashboard-sync" }) },
  // Venda
  { id: "closer-bitrix", nome: "Espelho do closer", grupo: "venda", o_que: "Card do closer no Bitrix e contratos do ZapSign", frequencia: "a cada 10 min", sinal: b("closer-bitrix", 10 * MIN) },
  { id: "zapsign", nome: "Contrato assinado", grupo: "venda", o_que: "ZapSign avisa e o Card marca o contrato", frequencia: "ao assinar", sinal: { tipo: "evento", id: "zapsign", janelaMs: 7 * 24 * HORA } },
  { id: "wa-bitrix-digest", nome: "Conversa do dia no Bitrix", grupo: "venda", o_que: "WhatsApp do dia vira comentário no card", frequencia: "todo dia", sinal: b("wa-bitrix-digest", 24 * HORA) },
  { id: "bitrix-catalogo", nome: "Catálogo do Bitrix", grupo: "venda", o_que: "Copia os campos do Bitrix", frequencia: "todo dia", sinal: b("bitrix-catalogo", 24 * HORA) },
  // Financeiro
  { id: "pix-agendado", nome: "Pix no vencimento", grupo: "fin", o_que: "Gera o Pix no dia e manda no WhatsApp", frequencia: "a cada 10 min", sinal: b("pix-agendado", 10 * MIN, { pulso: "pix-agendado" }) },
  { id: "fin-comissoes", nome: "Comissões", grupo: "fin", o_que: "Vendas e reuniões viram comissão", frequencia: "a cada 30 min", sinal: b("fin-comissoes", 30 * MIN, { pulso: "fin-comissoes" }) },
  { id: "venda-receber", nome: "Venda → Contas a receber", grupo: "fin", o_que: "Venda lançada vira título no Financeiro", frequencia: "ao lançar", sinal: { tipo: "fora", onde: "no Financeiro" } },
  { id: "conciliacao", nome: "Conta Simples", grupo: "fin", o_que: "Extrato entra sozinho (rotina a cada 15 min)", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "contasimples" } },
  { id: "santander", nome: "Santander", grupo: "fin", o_que: "Extrato entra sozinho e concilia pela venda (rotina a cada 30 min)", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "santander" } },
  { id: "santander-pix", nome: "Santander Pix", grupo: "fin", o_que: "Gera o QR Code da venda e confirma o pagamento na hora", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "santander_pix" } },
  { id: "pix-gerador", nome: "Gerador de Pix", grupo: "fin", o_que: "O time gera o Pix da venda pelo Agente Pro", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "pix" } },
  { id: "asaas", nome: "Asaas", grupo: "fin", o_que: "Link e boleto pagos dão baixa no Contas a receber", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "asaas" } },
  { id: "mp-link", nome: "Mercado Pago", grupo: "fin", o_que: "Link pago marca o Card e lança o pagamento", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "mercadopago" } },
  { id: "fin-servidor", nome: "Servidor do Financeiro", grupo: "fin", o_que: "Pix, links e Contas a receber respondem ao Agente Pro", frequencia: "vigia a cada 5 min", sinal: { tipo: "integracao", id: "financeiro" } },
  // Operacional
  { id: "exp-portal-sync", nome: "Portal do Viajante", grupo: "ops", o_que: "Expedição e passageiros no Portal", frequencia: "a cada 2 min", sinal: b("exp-portal-sync", 2 * MIN) },
  { id: "exp-espelho", nome: "Espelho das expedições", grupo: "ops", o_que: "Traz o sistema antigo de expedições", frequencia: "a cada 5 min", sinal: b("exp-espelho", 5 * MIN) },
  { id: "exp-sincronizar-todas", nome: "Passageiros do Bitrix", grupo: "ops", o_que: "Passageiros das expedições a partir do Bitrix", frequencia: "todo dia", sinal: b("exp-sincronizar-todas", 24 * HORA) },
  { id: "exp-atualizar-status", nome: "Relógio das expedições", grupo: "ops", o_que: "Avança o status das expedições pela data", frequencia: "todo dia", sinal: b("exp-atualizar-status", 24 * HORA) },
  // Pós-venda
  { id: "rel-viagens", nome: "Viagem nasce da venda", grupo: "pos", o_que: "Venda no Bitrix vira viagem no Relacionamento", frequencia: "a cada 30 min", sinal: b("rel-viagens", 30 * MIN) },
  { id: "rel-viagens-arquivos", nome: "Bilhetes do card", grupo: "pos", o_que: "Baixa os arquivos dos cards da viagem", frequencia: "a cada 5 min", sinal: b("rel-viagens-arquivos", 5 * MIN) },
  { id: "rel-bitrix-comentarios", nome: "Comentários do Bitrix", grupo: "pos", o_que: "Comentários do Bitrix na viagem e na ficha", frequencia: "a cada 3 min", sinal: b("rel-bitrix-comentarios", 3 * MIN) },
  { id: "rel-docs-ia", nome: "Conferente de documentos", grupo: "pos", o_que: "IA confere os documentos contra a ficha", frequencia: "a cada 2 h", sinal: b("rel-docs-ia", 2 * HORA, { pulso: "rel-docs-ia" }) },
  { id: "rel-viagem-ia", nome: "Revisor da viagem", grupo: "pos", o_que: "IA revisa aéreo, seguro e transfer dos próximos 90 dias", frequencia: "a cada 5 min", sinal: b("rel-viagem-ia", 5 * MIN) },
  { id: "email-reservas", nome: "Vigia de voos", grupo: "pos", o_que: "IA lê o e-mail de reservas e avisa mudança de voo", frequencia: "a cada 5 min", sinal: b("email-reservas", 5 * MIN) },
  { id: "email-caixas", nome: "Caixas de e-mail", grupo: "pos", o_que: "Copia os e-mails novos de cada pessoa do time", frequencia: "a cada 2 min", sinal: b("email-caixas", 2 * MIN) },
  { id: "disparos-rel", nome: "Disparos do Relacionamento", grupo: "pos", o_que: "Mensagens automáticas pelo número do Rel", frequencia: "a cada 5 min", sinal: b("disparos-rel", 5 * MIN) },
  { id: "rel-disparos", nome: "Automações do Rel", grupo: "pos", o_que: "Régua de mensagens antes e depois da viagem", frequencia: "todo dia", sinal: b("rel-disparos", 24 * HORA) },
  { id: "rel-grupos", nome: "Grupos da viagem", grupo: "pos", o_que: "Lê os grupos de WhatsApp e confere a conexão", frequencia: "a cada 5 min", sinal: b("rel-grupos", 5 * MIN) },
  { id: "rel-vendas", nome: "Recompra", grupo: "pos", o_que: "Voltou de viagem, aniversário, sem seguro: abre oportunidade", frequencia: "de hora em hora", sinal: b("rel-vendas", HORA) },
  // Marketing
  { id: "disparos-mkt", nome: "Disparos do Marketing", grupo: "mkt", o_que: "Disparos oficiais do Marketing", frequencia: "a cada 5 min", sinal: b("disparos-mkt", 5 * MIN) },
  { id: "mkt-grupos", nome: "Grupos de WhatsApp", grupo: "mkt", o_que: "Motor de envio nos grupos", frequencia: "a cada 1 min", sinal: b("mkt-grupos", MIN, { pulso: "mkt-grupos" }) },
  { id: "mkt-email", nome: "E-mail marketing", grupo: "mkt", o_que: "Motor de envio de e-mail", frequencia: "a cada 5 min", sinal: b("mkt-email", 5 * MIN) },
  { id: "mkt-automacoes", nome: "Fluxos automáticos", grupo: "mkt", o_que: "Acorda as esperas dos fluxos de WhatsApp e Instagram", frequencia: "a cada 1 min", sinal: b("mkt-automacoes", MIN) },
  { id: "mkt-trafego", nome: "Piloto do tráfego", grupo: "mkt", o_que: "Lê a Meta Ads e aplica as travas de verba", frequencia: "a cada 30 min", sinal: b("mkt-trafego", 30 * MIN, { pulso: "mkt-trafego" }) },
  { id: "mkt-drive", nome: "Drive do Marketing", grupo: "mkt", o_que: "Indexa o Drive do Marketing", frequencia: "de hora em hora", sinal: b("mkt-drive", HORA) },
  // Vigia
  { id: "qs-alertas", nome: "Sentinela", grupo: "vigia", o_que: "Alarmes da gestão (horário comercial)", frequencia: "a cada 15 min", sinal: b("qs-alertas", 15 * MIN, { toleranciaMs: 40 * HORA }) },
  { id: "avisos", nome: "Sino de avisos", grupo: "vigia", o_que: "Avisos de prazo, reunião e saúde dos números", frequencia: "a cada 5 min", sinal: b("avisos", 5 * MIN) },
];

// ── Status ───────────────────────────────────────────────────────────────────
export type Estado = "ok" | "atencao" | "parado" | "aguardando" | "quieto" | "fora";
export interface Batida { em: string | null; status?: string | null; motivo?: string | null }
/** Uma integração como o vigia gravou (qs_settings 'integracoes_saude'). Só ok/falhou + horários, nada de dado. */
export interface IntegracaoLida {
  ok: boolean | null; erro?: string | null; desde?: string | null; falhas?: number;
  ultimo_ok?: string | null; visto_em?: string | null; nome?: string; impacto?: string;
}
export interface Leituras {
  batidas: Record<string, Batida>;
  pulsos: Record<string, Batida>;
  eventos: Partial<Record<IdEvento, string | null>>;
  integracoes?: Record<string, IntegracaoLida>;
  /** Quando o vigia rodou pela última vez. */
  integracoesEm?: string | null;
}

/** O vigia roda a cada 5 min; sem rodar há mais de 20 min, ninguém está olhando as integrações. */
export const VIGIA_ATRASADO_MS = 20 * MIN;
/** 2 falhas seguidas (~10 min) = parada (mesma regra do aviso no sino). */
export const FALHAS_PARADA = 2;

export interface IntegracaoFora { id: string; nome: string; impacto: string; desde: string | null; erro: string | null }
/** As integrações paradas agora (para a faixa vermelha do topo). */
export function integracoesFora(l: Leituras): IntegracaoFora[] {
  return Object.entries(l.integracoes ?? {})
    .filter(([, x]) => x && x.ok === false && (x.falhas ?? 0) >= FALHAS_PARADA)
    .map(([id, x]) => ({ id, nome: x.nome ?? id, impacto: x.impacto ?? "", desde: x.desde ?? null, erro: x.erro ?? null }));
}
export interface Situacao { estado: Estado; rotulo: string; ultima: string | null }

export const ROTULO_ESTADO: Record<Estado, string> = {
  ok: "Funcionando", atencao: "Atenção", parado: "Parado", aguardando: "Aguardando 1ª batida", quieto: "Sem movimento", fora: "",
};

export function situacao(r: Robo, l: Leituras, agora: number): Situacao {
  const s = r.sinal;
  if (s.tipo === "fora") return { estado: "fora", rotulo: s.onde, ultima: null };
  if (s.tipo === "integracao") {
    const x = l.integracoes?.[s.id];
    const tv = l.integracoesEm ? Date.parse(l.integracoesEm) : NaN;
    if (!x) return { estado: "aguardando", rotulo: ROTULO_ESTADO.aguardando, ultima: null };
    if (x.ok === false) {
      const parada = (x.falhas ?? 0) >= FALHAS_PARADA;
      return { estado: parada ? "parado" : "atencao", rotulo: parada ? "Falhou" : "Falhou 1 vez", ultima: x.ultimo_ok ?? null };
    }
    if (!Number.isFinite(tv) || agora - tv > VIGIA_ATRASADO_MS) return { estado: "atencao", rotulo: "Vigia sem rodar", ultima: x.visto_em ?? null };
    if (x.ok === true) return { estado: "ok", rotulo: ROTULO_ESTADO.ok, ultima: x.visto_em ?? null };
    return { estado: "quieto", rotulo: "Sem leitura agora", ultima: x.ultimo_ok ?? null };
  }
  if (s.tipo === "evento") {
    const em = l.eventos[s.id] ?? null;
    const t = em ? Date.parse(em) : NaN;
    if (!Number.isFinite(t)) return { estado: "quieto", rotulo: ROTULO_ESTADO.quieto, ultima: null };
    return { estado: agora - t <= s.janelaMs ? "ok" : "quieto", rotulo: ROTULO_ESTADO[agora - t <= s.janelaMs ? "ok" : "quieto"], ultima: em };
  }
  const bat = l.batidas[s.id];
  const pul = s.pulso ? l.pulsos[s.pulso] : undefined;
  // O mais recente entre a batida (rodou) e o pulso fino (rodou + desfecho).
  const tb = bat?.em ? Date.parse(bat.em) : NaN;
  const tp = pul?.em ? Date.parse(pul.em) : NaN;
  const usaPulso = Number.isFinite(tp) && (!Number.isFinite(tb) || tp >= tb);
  const ult = usaPulso ? pul! : bat;
  const t = usaPulso ? tp : tb;
  if (!ult || !Number.isFinite(t)) return { estado: "aguardando", rotulo: ROTULO_ESTADO.aguardando, ultima: null };
  const tol = s.toleranciaMs ?? Math.max(3 * s.cadaMs, s.cadaMs + 10 * MIN) + (s.cadaMs >= 24 * HORA ? 3 * HORA : 0);
  const idade = agora - t;
  let estado: Estado = "ok";
  if (idade > tol) estado = idade > Math.max(10 * s.cadaMs, tol * 2) ? "parado" : "atencao";
  else if (ult.status === "erro" || ult.status === "pulado") estado = "atencao";
  const rotulo = estado === "atencao" && ult.status === "pulado" ? "Pulando" : estado === "atencao" && ult.status === "erro" && idade <= tol ? "Com erro" : ROTULO_ESTADO[estado];
  return { estado, rotulo, ultima: ult.em ?? null };
}

export function haQuanto(iso: string | null, agora: number): string {
  if (!iso) return "—";
  const ms = agora - Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  if (ms < 60_000) return `há ${Math.max(1, Math.round(ms / 1000))} s`;
  if (ms < HORA) return `há ${Math.round(ms / MIN)} min`;
  if (ms < 48 * HORA) return `há ${Math.round(ms / HORA)} h`;
  return `há ${Math.round(ms / (24 * HORA))} dias`;
}

// ── De onde veio o lead ──────────────────────────────────────────────────────
export interface LeadOrigem { segment: string | null; utm_source: string | null; utm_medium: string | null; indicado_por_lead_id: string | null }
export function canalDoLead(l: LeadOrigem): Exclude<IdFonte, "relogio"> {
  const seg = (l.segment ?? "").toLowerCase();
  const src = (l.utm_source ?? "").toLowerCase();
  const med = (l.utm_medium ?? "").toLowerCase();
  if (l.indicado_por_lead_id || /indica/.test(seg)) return "indicacao";
  if (/google|gclid/.test(src) || /google/.test(seg)) return "google";
  if (/tr[aá]fego/.test(seg) || /facebook|^fb|meta|^ig_ads/.test(src) || /paid|cpc|cpm/.test(med)) return "trafego";
  if (/whatsapp/.test(seg) || /whatsapp|^wa$/.test(src)) return "whatsapp";
  if (/instagram|\binsta\b|\bbio\b|direct|\blive\b/.test(seg) || /instagram|^ig$/.test(src)) return "instagram";
  if (/org[aâ]nico|site|\blp\b|formul|autoagend/.test(seg) || src) return "site";
  return "sistemas";
}

// ── Linhas do mapa ───────────────────────────────────────────────────────────
export const LIGACOES: [IdFonte, IdGrupo][] = [
  ["instagram", "entrada"], ["whatsapp", "entrada"], ["whatsapp", "atendimento"], ["site", "entrada"], ["trafego", "entrada"],
  ["indicacao", "entrada"], ["google", "entrada"], ["relogio", "atendimento"], ["relogio", "fin"], ["relogio", "pos"], ["relogio", "mkt"],
  ["sistemas", "venda"], ["sistemas", "fin"], ["sistemas", "ops"], ["sistemas", "agenda"],
];
export const SAIDAS: [IdGrupo, IdDestino][] = [
  ["entrada", "card"], ["entrada", "bitrix"], ["atendimento", "wacliente"], ["atendimento", "card"], ["agenda", "bitrix"], ["agenda", "meta"],
  ["venda", "fin"], ["venda", "card"], ["fin", "fin"], ["fin", "wacliente"], ["fin", "time"], ["ops", "portal"], ["pos", "wacliente"],
  ["pos", "portal"], ["pos", "time"], ["mkt", "wacliente"], ["mkt", "email"], ["mkt", "meta"],
];
