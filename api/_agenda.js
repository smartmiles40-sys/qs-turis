// api/_agenda.js
// -----------------------------------------------------------------------------
// A AGENDA DO LADO DO SERVIDOR — o que a Glória precisa pra oferecer horário e
// pra marcar sozinha.
//
// Até aqui, agendar só existia no navegador (`src/lib/qs/closerAgenda.ts` e
// `src/lib/qs/meetings.ts`), com a sessão do SDR e a RLS dele por trás. A IA não
// tem sessão, não tem navegador e não tem RLS — então este arquivo refaz, em
// service_role, só o pedaço de que ela precisa. O que NÃO é dela continua onde
// estava: encaixe manual, remarcação, desfecho, SAL.
//
// TRÊS REGRAS QUE VALEM SÓ PRA ELA, e são de propósito mais apertadas que as do
// time (decisões do Bruno, 25/08):
//
//   1. Janela 11h–18h, de segunda a sexta. O time enxerga a grade inteira
//      (07h–22h) e continua enxergando; a IA não oferece 7h da manhã nem sábado.
//   2. Nada com menos de 3 horas de antecedência. Reunião marcada às 10h50 pras
//      11h vira no-show, e no-show custa mais caro que agenda vazia.
//   3. Sempre DUAS opções, nunca uma lista. É o funil que o time usa e que mais
//      agenda — e, como o horário sai daqui e volta por um id, ela não tem como
//      inventar um horário que não existe.
//
// FUSO: a função da Vercel roda em UTC. Toda a conta de "11h da manhã" é feita
// em horário de São Paulo com Intl, nunca com getHours() — que ali devolveria
// 8h. E o offset é DESCOBERTO, não escrito na mão: o Brasil pode voltar a ter
// horário de verão, e no dia em que voltar isto aqui continua certo.
// -----------------------------------------------------------------------------

import { rest, insert } from './_supabaseAdmin.js';
import { moverNegocioParaReuniao, passarNegocioPara, comentarNoNegocio, moverNovoLeadParaFollowUp } from './_bitrixLead.js';
import { googleConfigurado, motivoNaoConfigurado } from './_google.js';
import { executarAcaoAgenda } from './_googleAgenda.js';
import { enviarReuniaoDireto } from './_bitrixSaida.js';
import { ultimoDiaPermitido, menorData } from './_limiteAgendamento.js';

const TZ = 'America/Sao_Paulo';

/** A janela que a IA pode oferecer (hora cheia, em São Paulo). */
export const JANELA_IA = { primeira: 11, ultima: 17 };  // 17h é o último começo (termina 18h)
export const DURACAO_MIN = 60;
export const ANTECEDENCIA_MIN = 180;
/** Até onde ela procura horário livre. Duas semanas úteis é mais que suficiente. */
const DIAS_A_FRENTE = 14;
/** Segunda a sexta. Existe como constante porque o autoagendamento reusa. */
const DIAS_UTEIS = [1, 2, 3, 4, 5];

// ── QUEM MAIS USA ESTE ARQUIVO ──────────────────────────────────────────────
// Desde 08/09 não é só a Glória: o AUTOAGENDAMENTO (o cliente escolhe o próprio
// horário numa página pública, ver api/agendar.js) entra pela mesma porta —
// mesma janela, mesma antecedência, mesmo rodízio, mesma trava anti-choque.
//
// Foi decisão de desenho não escrever um segundo motor de agenda: dois motores
// divergem no primeiro ajuste, e o defeito só aparece quando dois clientes caem
// na mesma hora do mesmo especialista. O que muda entre os dois é só a ASSINATURA
// (quem marcou), e é isso que `origem` carrega.

/**
 * Quem marcou a reunião. Vira `scheduled_by`, o texto da nota, o motivo de
 * encerrar a cadência e o briefing da transferência — tudo o que o time vai LER
 * depois pra entender de onde aquela reunião veio.
 */
export const ORIGEM_GLORIA = {
  rotulo: 'Glória (IA)',
  frase: 'Agendada pela Glória (IA) no WhatsApp',
  quemAgendou: 'A Glória agendou esta reunião',
  tag: 'gloria',
};

export const ORIGEM_AUTOAGENDAMENTO = {
  rotulo: 'Autoagendamento (site)',
  frase: 'O próprio cliente escolheu este horário na página de agendamento',
  quemAgendou: 'O cliente marcou esta reunião sozinho pelo site',
  tag: 'autoagendamento',
};

const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

// ─── Fuso ────────────────────────────────────────────────────────────────────

const PARTES = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
});

/** Que horas são, em São Paulo, no instante `d`. */
export function emSP(d) {
  const p = {};
  for (const parte of PARTES.formatToParts(d)) {
    if (parte.type === 'weekday') continue;
    p[parte.type] = Number(parte.value);
  }
  // hour12:false devolve 24 pra meia-noite em algumas engines.
  if (p.hour === 24) p.hour = 0;
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return { ano: p.year, mes: p.month, dia: p.day, hora: p.hour, min: p.minute, diaSemana: dow };
}

/** Quanto São Paulo está deslocado do UTC naquele instante (em ms, negativo). */
function deslocamento(d) {
  const p = emSP(d);
  return Date.UTC(p.ano, p.mes - 1, p.dia, p.hora, p.min, 0) - Math.floor(d.getTime() / 60_000) * 60_000;
}

/** O instante em que dá `hora:min` do dia `ano-mes-dia` em São Paulo. */
export function instanteEmSP(ano, mes, dia, hora, min = 0) {
  const palpite = new Date(Date.UTC(ano, mes - 1, dia, hora, min));
  // Duas passadas: a primeira corrige o grosso, a segunda cobre a virada do
  // horário de verão (quando existir), em que o offset do palpite é o do dia
  // anterior.
  let d = new Date(palpite.getTime() - deslocamento(palpite));
  d = new Date(palpite.getTime() - deslocamento(d));
  return d;
}

/** "quinta-feira, 27/08 às 14:00" — do jeito que ela vai falar. */
export function porExtenso(d) {
  const p = emSP(d);
  const dd = String(p.dia).padStart(2, '0');
  const mm = String(p.mes).padStart(2, '0');
  return `${DIAS_SEMANA[p.diaSemana]}, ${dd}/${mm} às ${String(p.hora).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
}

/** "hoje" / "amanhã" / "quinta-feira" — o jeito humano de dizer o dia. */
export function comoOTimeFala(d, agora = new Date()) {
  const a = emSP(agora), p = emSP(d);
  const dias = Math.round(
    (Date.UTC(p.ano, p.mes - 1, p.dia) - Date.UTC(a.ano, a.mes - 1, a.dia)) / 86_400_000
  );
  const hora = `${String(p.hora).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`;
  const data = `${String(p.dia).padStart(2, '0')}/${String(p.mes).padStart(2, '0')}`;
  if (dias === 0) return `hoje (${data}) às ${hora}`;
  if (dias === 1) return `amanhã (${DIAS_SEMANA[p.diaSemana]}, ${data}) às ${hora}`;
  return `${DIAS_SEMANA[p.diaSemana]} (${data}) às ${hora}`;
}

// ─── Quem são os especialistas ───────────────────────────────────────────────

export async function closersAtivos() {
  const rows = await rest('qs_users?select=id,name,email&role=eq.closer&is_active=is.true&order=name');
  return Array.isArray(rows) ? rows : [];
}

/**
 * CLOSER DE RESERVA (Bruno, 05/10): o John é supervisor e tem um usuário de
 * closer pra poder atender, mas NÃO entra no rodízio do agendamento direto. Ele
 * só recebe quando a agenda dos outros closers está literalmente lotada — nenhum
 * horário livre na janela inteira que a página oferece.
 *
 * Quem é reserva mora em `qs_settings.agenda_closers_reserva` (lista de ids):
 * trocar o supervisor, ou pôr mais alguém de reserva, é editar a lista, sem
 * deploy. Leitura falhou = ninguém é reserva (todo mundo no rodízio, como era).
 */
async function idsDeReserva() {
  try {
    const rows = await rest('qs_settings?select=value&key=eq.agenda_closers_reserva&limit=1');
    const v = rows?.[0]?.value;
    const lista = Array.isArray(v) ? v : Array.isArray(v?.ids) ? v.ids : [];
    return new Set(lista.map(String));
  } catch {
    return new Set();
  }
}

/**
 * Os closers ativos separados em titulares (rodízio) e reservas. Se TODOS
 * estiverem marcados como reserva, viram titulares — agenda sem ninguém seria
 * pior do que ignorar a marcação.
 */
export async function closersPorPrioridade() {
  const [todos, reserva] = await Promise.all([closersAtivos(), idsDeReserva()]);
  const titulares = todos.filter((c) => !reserva.has(c.id));
  const reservas = todos.filter((c) => reserva.has(c.id));
  if (!titulares.length) return { todos, titulares: reservas, reservas: [] };
  return { todos, titulares, reservas };
}

// ─── RODÍZIO NOVO (0505, 08/12) — por enquanto só a IA de atendimento pede ───
//
// A IA marcava pela alternância antiga (gloria_ultimo_closer): a reunião dela
// não entrava na conta do mês (qs_rodizio_fila), não separava expedição de
// pacote, e oferecia horário de closer que não aceita agendamento ou fora do
// expediente dele. Com `fila`, a escolha é a MESMA do agendamento do SDR
// (closerAgenda.escolherEspecialista): só quem aceita agendamento, no
// expediente dele, na ordem da fila do mês. Glória e autoagendamento seguem
// como estavam (sem `fila`).

// Feriados nacionais (MM-DD fixos + móveis de 2027). Ninguém marca reunião neles.
//
// 30/12/2026: entrou o 12-31. A casa não trabalha na véspera do Ano Novo, mas
// ela não estava aqui — e o formulário vendeu duas ligações para 31/12 antes de
// alguém perceber. É fixo (todo ano), como o 12-25.
const FERIADOS = new Set(['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25', '12-31',
  '2027-02-08', '2027-02-09', '2027-03-26', '2027-05-27']);
export function ehFeriado(d) {
  const p = emSP(d);
  const md = `${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`;
  return FERIADOS.has(md) || FERIADOS.has(`${p.ano}-${md}`);
}

async function closersDoRodizioNovo() {
  const [{ todos, titulares, reservas }, cfg, exp] = await Promise.all([
    closersPorPrioridade(),
    rest('qs_closer_config?select=closer_id,is_bookable').catch(() => []),
    rest('qs_closer_availability?select=closer_id,weekday,start_time,end_time').catch(() => []),
  ]);
  const fora = new Set((Array.isArray(cfg) ? cfg : []).filter((c) => c.is_bookable === false).map((c) => c.closer_id));
  const ok = (c) => !fora.has(c.id);
  return { todos: todos.filter(ok), titulares: titulares.filter(ok), reservas: reservas.filter(ok), expediente: Array.isArray(exp) ? exp : [] };
}

const hhmm = (t) => { const [h, m] = String(t || '').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
/** O closer atende nesse horário (qs_closer_availability)? Sem expediente cadastrado = não restringe. */
function atendeNoHorario(expediente, closerId, inicio, fim) {
  const dele = expediente.filter((a) => a.closer_id === closerId);
  if (!dele.length) return true;
  const p = emSP(inicio);
  const ini = p.hora * 60 + p.min;
  const dur = Math.round((fim.getTime() - inicio.getTime()) / 60_000);
  return dele.some((a) => Number(a.weekday) === p.diaSemana && hhmm(a.start_time) <= ini && ini + dur <= hhmm(a.end_time));
}

/** Ordem da fila (= ordemDaFila do front): menos recebidos no mês; empate → quem não recebeu o último; depois nome. */
export async function ordemDoRodizio(fila, closers, agora = new Date()) {
  const p = emSP(agora);
  const inicioMes = instanteEmSP(p.ano, p.mes, 1, 0, 0).toISOString();
  const base = `qs_meetings?select=closer_id,created_at,aprovacao&rodizio_fila=eq.${fila}&reagendado_de=is.null`;
  const [doMes, antes] = await Promise.all([
    rest(`${base}&created_at=gte.${inicioMes}&order=created_at.asc&limit=1000`).catch(() => []),
    rest(`${base}&created_at=lt.${inicioMes}&or=(aprovacao.is.null,aprovacao.neq.recusada)&order=created_at.desc&limit=1`).catch(() => []),
  ]);
  const mes = (Array.isArray(doMes) ? doMes : []).filter((m) => (m.aprovacao || '') !== 'recusada');
  const ultimo = mes.length ? mes[mes.length - 1].closer_id : (Array.isArray(antes) && antes[0] ? antes[0].closer_id : null);
  const conta = (id) => mes.filter((m) => m.closer_id === id).length;
  return [...closers].sort((a, b) => conta(a.id) - conta(b.id)
    || Number(a.id === ultimo) - Number(b.id === ultimo)
    || String(a.name).localeCompare(String(b.name), 'pt-BR'));
}

async function duasOpcoesDoRodizio({ periodo, dia, agora, fila }) {
  const { todos, titulares, reservas, expediente } = await closersDoRodizioNovo();
  if (!todos.length) return { ok: false, motivo: 'sem_closer', opcoes: [] };
  const janelas = await ocupacao(agora, new Date(agora.getTime() + (DIAS_A_FRENTE + 1) * 86_400_000), todos);
  const filtroDe = (closerId) => (inicio, fim) => !ehFeriado(inicio) && atendeNoHorario(expediente, closerId, inicio, fim);
  const ordem = await ordemDoRodizio(fila, titulares, agora);
  const daVez = ordem[0] || null;
  const tentar = [...ordem];
  if (reservas.length) {
    let titularTemHorario = false;
    for (const c of titulares) {
      if ((await horariosLivres({ closerId: c.id, limite: 1, agora, janelas, filtro: filtroDe(c.id) })).length) { titularTemHorario = true; break; }
    }
    if (!titularTemHorario) tentar.push(...reservas);
  }
  for (const closer of tentar) {
    const livres = await horariosLivres({ closerId: closer.id, periodo, dia, limite: 2, agora, janelas, filtro: filtroDe(closer.id) });
    if (livres.length) {
      return {
        ok: true,
        closer: { id: closer.id, nome: closer.name, email: closer.email },
        opcoes: livres.map((d) => ({ id: `${closer.id}|${d.toISOString()}`, quando: comoOTimeFala(d, agora), especialista: closer.name })),
      };
    }
  }
  return { ok: false, motivo: 'sem_horario', opcoes: [] };
}

/**
 * De quem é a vez.
 *
 * ALTERNÂNCIA FIXA (decisão do Bruno, 25/08): um agendamento pra cada, na
 * ordem. O último a receber fica guardado em `qs_settings.gloria_ultimo_closer`
 * — se ficasse só na memória do processo, cada função serverless nova começaria
 * a contagem do zero e o primeiro da lista levaria tudo.
 *
 * A vez é uma PREFERÊNCIA, não uma promessa: se o da vez não tem horário livre
 * no período que a pessoa pediu, quem tem leva. Agenda vazia por causa de
 * rodízio seria trocar o cliente pela planilha.
 */
export async function deQuemEAVez(closers) {
  if (closers.length <= 1) return closers[0] || null;
  let ultimo = null;
  try {
    const rows = await rest('qs_settings?select=value&key=eq.gloria_ultimo_closer&limit=1');
    ultimo = rows?.[0]?.value ?? null;
    if (ultimo && typeof ultimo === 'object') ultimo = ultimo.closer_id ?? null;
  } catch { /* sem registro ainda: começa pelo primeiro */ }
  const i = closers.findIndex((c) => c.id === ultimo);
  return closers[(i + 1) % closers.length];
}

async function anotarAVez(closerId) {
  await rest('qs_settings', {
    method: 'POST',
    body: { key: 'gloria_ultimo_closer', value: closerId, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  }).catch((e) => console.warn('[agenda] não deu pra anotar a vez do closer:', e?.message));
}

// ─── O que ocupa a agenda ────────────────────────────────────────────────────

// ─── A AGENDA PESSOAL DO CLOSER (Google) ─────────────────────────────────────
//
// O QS sabia das reuniões DELE e dos bloqueios que alguém digitou aqui — e mais
// nada. Compromisso que só existia no Google Calendar (médico, almoço, a
// reunião interna de terça) não bloqueava horário nenhum, e o cliente marcava
// por cima. Era o último buraco do autoagendamento.
//
// Quem fala com o Google, desde 03/11/2026, é o próprio QS
// (api/_googleAgenda.js, ação 'ocupacao') — antes era o webhook do n8n que
// criava a sala do Meet. Mesma conta, mesma resposta.
//
// USA freeBusy DE PROPÓSITO, e não a listagem de eventos: a API de freeBusy
// devolve só intervalos ocupado/livre, sem título, sem convidado, sem
// descrição. A agenda pessoal de quem trabalha aqui não precisa passear pelo
// nosso servidor pra gente saber que às 15h tem alguém ocupado.
//
// FALHA ABERTA, sempre. Google fora do ar, token recusado, env faltando —
// tudo isso devolve "não sei" e a grade sai como saía antes. O
// contrário (grade vazia porque o Google não respondeu) seria trocar um
// problema raro por um prejuízo diário.

const FREEBUSY_TIMEOUT_MS = 4500;
const FREEBUSY_CACHE_MS = 60_000;
let freebusyCache = { chave: null, em: 0, janelas: null };

/**
 * O INTERRUPTOR — `qs_settings.autoagendamento.google_freebusy` (padrão ligado).
 *
 * Existe por um modo de falha concreto: basta um closer ter um evento de dia
 * inteiro na agenda pessoal (férias marcadas como "ocupado", um "fora do
 * escritório") pra o freeBusy devolver o dia todo ocupado e a grade nascer
 * VAZIA. Nesse dia não dá pra esperar deploy: é um UPDATE nesta chave e o
 * agendamento volta a andar só com o que o QS sabe.
 *
 *   update qs_settings
 *      set value = value || '{"google_freebusy": false}'::jsonb
 *    where key = 'autoagendamento';
 */
let ligadoCache = { em: 0, valor: true };

async function consultarGoogleLigado() {
  if (Date.now() - ligadoCache.em < FREEBUSY_CACHE_MS) return ligadoCache.valor;
  let valor = true;
  try {
    const rows = await rest("qs_settings?select=value&key=eq.autoagendamento&limit=1", { timeoutMs: 2000 });
    const cfg = rows?.[0]?.value;
    if (cfg && typeof cfg === 'object' && cfg.google_freebusy === false) valor = false;
  } catch {
    // Sem config legível, o padrão é consultar: o pior caso disso é falhar
    // aberto lá embaixo, que é o comportamento de antes desta feature.
  }
  ligadoCache = { em: Date.now(), valor };
  return valor;
}

/**
 * Os intervalos ocupados na agenda do Google de cada closer, no formato das
 * janelas daqui ({ closer_id, inicio, fim }).
 *
 * Devolve `[]` quando não dá pra saber — e isso é indistinguível de "ninguém
 * ocupado" de propósito: ver o comentário acima sobre falhar aberto.
 */
async function ocupacaoGoogle(closers, de, ate) {
  if (!googleConfigurado() || !Array.isArray(closers) || !closers.length) return [];
  if (!(await consultarGoogleLigado())) return [];

  const comEmail = closers.filter((c) => c.email && String(c.email).includes('@'));
  if (!comEmail.length) return [];

  // A chave arredonda o fim pra hora cheia: sem isso cada chamada teria um
  // `ate` diferente por milissegundos e o cache nunca valeria de nada.
  const chave = `${comEmail.map((c) => c.email).sort().join(',')}|${de.toISOString().slice(0, 13)}|${ate.toISOString().slice(0, 13)}`;
  if (freebusyCache.chave === chave && Date.now() - freebusyCache.em < FREEBUSY_CACHE_MS) {
    return freebusyCache.janelas;
  }

  try {
    // Prazo TOTAL (token + freeBusy) = FREEBUSY_TIMEOUT_MS: a grade não pode
    // esperar o Google mais do que isso.
    const resposta = await executarAcaoAgenda({
      acao: 'ocupacao',
      de: de.toISOString(),
      ate: ate.toISOString(),
      timezone: TZ,
      emails: comEmail.map((c) => c.email),
    }, { prazoMs: FREEBUSY_TIMEOUT_MS, timeoutMs: FREEBUSY_TIMEOUT_MS });
    if (!resposta || resposta.ok !== true || !resposta.ocupado) {
      if (resposta && resposta.ok === false) throw new Error(`${resposta.codigo ?? ''} ${resposta.erro ?? ''}`.trim());
      return [];
    }

    // AGENDA QUE O GOOGLE RECUSOU não é o mesmo que agenda vazia, e a diferença
    // é invisível: nos dois casos o closer aparece livre o dia inteiro. Se o
    // closer não compartilhou o livre/ocupado com a conta da operação, isto aqui
    // é a ÚNICA pista de que a checagem não está valendo pra ele.
    if (Array.isArray(resposta.avisos) && resposta.avisos.length) {
      console.warn('[agenda] o Google não deixou ler estas agendas:', resposta.avisos.join(' | '));
    }

    const porEmail = new Map(comEmail.map((c) => [String(c.email).toLowerCase(), c.id]));
    const janelas = [];
    for (const [email, intervalos] of Object.entries(resposta.ocupado)) {
      const closerId = porEmail.get(String(email).toLowerCase());
      if (!closerId || !Array.isArray(intervalos)) continue;
      for (const b of intervalos) {
        const inicio = new Date(b.inicio || b.start).getTime();
        const fim = new Date(b.fim || b.end).getTime();
        if (Number.isNaN(inicio) || Number.isNaN(fim) || fim <= inicio) continue;
        janelas.push({ closer_id: closerId, inicio, fim, google: true });
      }
    }
    freebusyCache = { chave, em: Date.now(), janelas };
    return janelas;
  } catch (e) {
    // Um aviso, nunca um erro: a grade tem que sair.
    console.warn('[agenda] agenda do Google indisponível (seguindo só com o QS):', e?.message || e);
    return [];
  }
}

/**
 * O que ocupa a agenda: reuniões do QS + bloqueios + (quando `closers` vem) a
 * agenda pessoal do Google de cada um deles.
 */
async function ocupacao(de, ate, closers = null) {
  const [reunioes, bloqueios, doGoogle] = await Promise.all([
    rest(
      // OCUPA A AGENDA TUDO QUE NÃO FOI DESMARCADO — não só 'agendada'.
      //
      // Estava `status=eq.agendada`, e isso era uma armadilha que se armava
      // sozinha: a tarefa que o próprio agendamento cria manda o SDR CONFIRMAR
      // a presença, e confirmar move a reunião pra 'confirmada'. A partir daí o
      // horário voltava a aparecer como livre na grade — e não era.
      //
      // Ninguém tinha visto porque o banco segura: a constraint EXCLUDE da 0027
      // recusa o INSERT (ela ignora só 'cancelada' e 'reagendada'). O sintoma
      // seria o cliente escolher um horário e levar "esse acabou de ser
      // preenchido", sempre, naquele slot. Medido em 08/09: 4 reuniões já estão
      // em 'confirmada' e 129 em 'arquivada'.
      //
      // A lista aqui é a MESMA da constraint, de propósito. Se um dia divergir,
      // volta o horário-fantasma.
      //
      // 28/09 (0096): a lista virou "o que OCUPA", não "o que libera" —
      // desistência (o cliente desistiu ANTES da reunião) prendia o horário.
      // Mesma lista em closerAgenda.ts (STATUS_QUE_OCUPA) e na 0096.
      'qs_meetings?select=closer_id,scheduled_at,ends_at,duration_min&status=in.(agendada,confirmada,realizada,aguardando_aprovacao)' +
      `&scheduled_at=gte.${de.toISOString()}&scheduled_at=lt.${ate.toISOString()}`
    ).catch(() => []),
    rest(
      'qs_closer_blocks?select=closer_id,starts_at,ends_at' +
      `&starts_at=lt.${ate.toISOString()}&ends_at=gt.${de.toISOString()}`
    ).catch(() => []),
    // Em paralelo com o banco: o Google e o Postgres nao esperam um pelo outro.
    // `closers` nulo = quem chamou nao quer consultar o Google (a Gloria em
    // conversa, onde 4 segundos de espera custam mais do que valem).
    ocupacaoGoogle(closers, de, ate),
  ]);

  const janelas = [];
  for (const m of Array.isArray(reunioes) ? reunioes : []) {
    const inicio = new Date(m.scheduled_at).getTime();
    const fim = m.ends_at ? new Date(m.ends_at).getTime() : inicio + (m.duration_min ?? 60) * 60_000;
    janelas.push({ closer_id: m.closer_id, inicio, fim });
  }
  for (const b of Array.isArray(bloqueios) ? bloqueios : []) {
    janelas.push({ closer_id: b.closer_id, inicio: new Date(b.starts_at).getTime(), fim: new Date(b.ends_at).getTime() });
  }
  for (const g of doGoogle) janelas.push(g);
  return janelas;
}

function estaLivre(janelas, closerId, inicio, fim) {
  return !janelas.some((j) => j.closer_id === closerId && inicio < j.fim && j.inicio < fim);
}

/** manhã = até 12h; tarde = 12h em diante. Nulo aceita qualquer um. */
function doPeriodo(d, periodo) {
  if (!periodo) return true;
  const h = emSP(d).hora;
  if (periodo === 'manha') return h < 12;
  if (periodo === 'tarde') return h >= 12;
  return true;
}

/**
 * Os horários livres de um closer, em ordem, a partir de agora.
 *
 * `dia` (YYYY-MM-DD em São Paulo) prende num dia só — é o que responde "e na
 * quinta, tem ?". Sem ele, varre os próximos dias úteis.
 */
export async function horariosLivres({ closerId, periodo = null, dia = null, limite = 6, agora = new Date(), janelas = null, regras = null, filtro = null } = {}) {
  const r = comRegras(regras);
  const de = new Date(agora.getTime());
  const ate = new Date(agora.getTime() + (r.diasAFrente + 1) * 86_400_000);
  const ocupado = janelas || (await ocupacao(de, ate));

  const cedoDemais = agora.getTime() + r.antecedenciaMin * 60_000;
  const achados = [];
  const hoje = emSP(agora);

  for (let salto = 0; salto <= r.diasAFrente && achados.length < limite; salto++) {
    const base = new Date(Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia) + salto * 86_400_000);
    const ano = base.getUTCFullYear(), mes = base.getUTCMonth() + 1, d = base.getUTCDate();
    const dow = base.getUTCDay();
    if (!r.dias.includes(dow)) continue;                     // fim de semana não (por padrão)
    if (dia && dia !== `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`) continue;

    for (let h = r.janela.primeira; h <= r.janela.ultima && achados.length < limite; h++) {
      const inicio = instanteEmSP(ano, mes, d, h, 0);
      const fim = new Date(inicio.getTime() + r.duracaoMin * 60_000);
      if (inicio.getTime() < cedoDemais) continue;
      if (!doPeriodo(inicio, periodo)) continue;
      if (!estaLivre(ocupado, closerId, inicio.getTime(), fim.getTime())) continue;
      if (filtro && !filtro(inicio, fim)) continue;
      achados.push(inicio);
    }
  }
  return achados;
}

// ─── As regras, num objeto só ────────────────────────────────────────────────

/**
 * As regras da agenda, com o padrão da Glória.
 *
 * Nasceu quando o autoagendamento precisou das MESMAS regras vindas de
 * `qs_settings` (pro Bruno mexer sem deploy). Em vez de duplicar a conta, ela
 * passou a ser parâmetro — e omitir o parâmetro devolve exatamente o
 * comportamento que a Glória sempre teve.
 */
export function comRegras(regras) {
  const r = regras || {};
  const j = r.janela || {};
  const primeira = Number.isFinite(Number(j.primeira)) ? Number(j.primeira) : JANELA_IA.primeira;
  const ultima = Number.isFinite(Number(j.ultima)) ? Number(j.ultima) : JANELA_IA.ultima;
  const dias = Array.isArray(r.dias) && r.dias.length
    ? r.dias.map(Number).filter((d) => d >= 0 && d <= 6)
    : DIAS_UTEIS;
  return {
    janela: { primeira: Math.min(primeira, ultima), ultima: Math.max(primeira, ultima) },
    dias,
    duracaoMin: Number.isFinite(Number(r.duracaoMin)) ? Number(r.duracaoMin) : DURACAO_MIN,
    antecedenciaMin: Number.isFinite(Number(r.antecedenciaMin)) ? Number(r.antecedenciaMin) : ANTECEDENCIA_MIN,
    diasAFrente: Number.isFinite(Number(r.diasAFrente)) ? Number(r.diasAFrente) : DIAS_A_FRENTE,
    // ULTIMO DIA (17/09): "so ate terca, dia 22". Uma DATA, nao um numero de
    // dias — "daqui a 5 dias" vira outro dia amanha, e o prazo de uma campanha
    // nao anda junto com o calendario. 'YYYY-MM-DD' em Sao Paulo; null = sem
    // prazo, que e como tudo funcionava antes.
    // 10/11 (Bruno): "só 3 dias úteis a frente" — vale o prazo da campanha OU o
    // limite de dias úteis, o que vier primeiro (ver _limiteAgendamento.js).
    ultimoDia: menorData(
      /^\d{4}-\d{2}-\d{2}$/.test(String(r.ultimoDia || '')) ? String(r.ultimoDia) : null,
      ultimoDiaPermitido(new Date(), r.diasUteis ?? undefined),
    ),
    // 0354: o N do link do Marketing (1..3) — o horarioValido reconfere com ele.
    diasUteis: r.diasUteis ?? null,
  };
}

/** O dia `ano-mes-dia` passou do prazo? (comparacao por texto, ISO ordena) */
export function depoisDoPrazo(regras, ano, mes, dia) {
  if (!regras.ultimoDia) return false;
  return `${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}` > regras.ultimoDia;
}

// ─── A GRADE QUE O CLIENTE VÊ (autoagendamento) ──────────────────────────────

/**
 * Todos os dias e horas em que EXISTE pelo menos um especialista livre.
 *
 * Diferente do `duasOpcoes` da Glória de propósito: numa conversa de WhatsApp
 * duas opções agendam mais que uma lista; numa PÁGINA, esconder a agenda faz a
 * pessoa fechar a aba. Então aqui a grade é aberta.
 *
 * O closer NÃO vai na resposta, e isso é segurança, não economia: a página é
 * pública. Quem escolhe o especialista é o servidor, na hora de marcar
 * (`escolherCloserLivre`), respeitando o mesmo rodízio da Glória. Assim ninguém
 * de fora consegue mapear a agenda de uma pessoa específica do time.
 *
 * Uma leitura só do banco cobre as duas semanas inteiras — 14 dias × 7 horas é
 * uma resposta pequena, e trocar de dia na tela vira instantâneo.
 */
/**
 * `maxDias`: os N primeiros dias QUE TÊM horário livre, COMEÇANDO AMANHÃ (Bruno,
 * 18/09: "3 dias para frente, sem contar o dia atual"). Dia sem horário não
 * gasta a cota. Sem `maxDias`, a grade de sempre (hoje incluso), como nas lives.
 */
export async function gradePublica({ agora = new Date(), regras = null, maxDias = null } = {}) {
  const r = comRegras(regras);
  const { todos, titulares, reservas } = await closersPorPrioridade();
  if (!todos.length) return { ok: false, motivo: 'sem_closer', dias: [] };

  const ate = new Date(agora.getTime() + (r.diasAFrente + 1) * 86_400_000);
  const ocupado = await ocupacao(agora, ate, todos);

  // Titulares primeiro. A reserva só aparece se eles não têm NENHUM horário na
  // janela inteira — misturar as duas agendas no mesmo dia daria reunião pro
  // supervisor enquanto um closer ainda tem hora livre.
  const dosTitulares = montarGrade(titulares, ocupado, r, agora, maxDias);
  if (dosTitulares.length || !reservas.length) {
    return { ok: dosTitulares.length > 0, motivo: dosTitulares.length ? null : 'sem_horario', dias: dosTitulares, reserva: false };
  }
  const daReserva = montarGrade(reservas, ocupado, r, agora, maxDias);
  return { ok: daReserva.length > 0, motivo: daReserva.length ? null : 'sem_horario', dias: daReserva, reserva: true };
}

function montarGrade(closers, ocupado, r, agora, maxDias) {
  const cedoDemais = agora.getTime() + r.antecedenciaMin * 60_000;
  const hoje = emSP(agora);

  const dias = [];
  for (let salto = 0; salto <= r.diasAFrente; salto++) {
    if (maxDias && dias.length >= maxDias) break;
    if (maxDias && salto === 0) continue;   // janela curta começa amanhã
    const base = new Date(Date.UTC(hoje.ano, hoje.mes - 1, hoje.dia) + salto * 86_400_000);
    const ano = base.getUTCFullYear(), mes = base.getUTCMonth() + 1, d = base.getUTCDate();
    if (!r.dias.includes(base.getUTCDay())) continue;
    if (depoisDoPrazo(r, ano, mes, d)) break;   // acabou o prazo desta campanha

    const horarios = [];
    for (let h = r.janela.primeira; h <= r.janela.ultima; h++) {
      const inicio = instanteEmSP(ano, mes, d, h, 0);
      const fim = new Date(inicio.getTime() + r.duracaoMin * 60_000);
      if (inicio.getTime() < cedoDemais) continue;
      if (!closers.some((c) => estaLivre(ocupado, c.id, inicio.getTime(), fim.getTime()))) continue;
      horarios.push({
        inicio: inicio.toISOString(),
        hora: `${String(h).padStart(2, '0')}:00`,
      });
    }
    if (!horarios.length) continue;

    dias.push({
      dia: `${ano}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      rotulo: DIAS_SEMANA[base.getUTCDay()],
      curto: DIAS_SEMANA[base.getUTCDay()].slice(0, 3),
      data: `${String(d).padStart(2, '0')}/${String(mes).padStart(2, '0')}`,
      hoje: salto === 0,
      horarios,
    });
  }

  return dias;
}

/**
 * De quem vai ser esta reunião — entre os que ESTÃO livres neste horário.
 *
 * O rodízio (`deQuemEAVez`) é preferência, não promessa: exatamente como na
 * Glória, se o da vez está ocupado nesse horário, quem está livre leva. O
 * cliente já escolheu a hora; recusar porque a fila apontava pra outra pessoa
 * seria perder a reunião pra manter a planilha bonita.
 *
 * Devolve null quando ninguém está livre — o horário foi preenchido entre a
 * hora em que a página carregou e o clique.
 *
 * A RESERVA (o supervisor) só entra se nenhum titular está livre neste horário
 * E os titulares não têm mais horário nenhum na grade — a mesma regra da
 * `gradePublica`. Titular ainda com hora livre em outro momento = 409, e a
 * pessoa escolhe outro horário com um closer.
 */
export async function escolherCloserLivre({ inicio, duracaoMin = DURACAO_MIN, agora = new Date(), regras = null, maxDias = null }) {
  const { todos, titulares, reservas } = await closersPorPrioridade();
  if (!todos.length) return null;

  const fim = new Date(inicio.getTime() + duracaoMin * 60_000);
  const janelas = await ocupacao(new Date(inicio.getTime() - 3_600_000), new Date(fim.getTime() + 3_600_000), todos);
  const daVez = await deQuemEAVez(titulares);
  const ordem = [daVez, ...titulares.filter((c) => c.id !== daVez?.id)].filter(Boolean);

  const titular = ordem.find((c) => estaLivre(janelas, c.id, inicio.getTime(), fim.getTime()));
  if (titular || !reservas.length) return titular || null;

  const grade = await gradePublica({ agora, regras: regras || { duracaoMin }, maxDias });
  if (!grade.reserva) return null;
  return reservas.find((c) => estaLivre(janelas, c.id, inicio.getTime(), fim.getTime())) || null;
}

/**
 * As DUAS opções que ela oferece — e o especialista de cada uma.
 *
 * Devolve no máximo duas, sempre do MESMO closer (dois horários de agendas
 * diferentes fariam a pessoa escolher um horário e cair com outra pessoa).
 * O id de cada opção carrega closer + horário: é ele que volta no `agendar`,
 * então o modelo não tem como inventar horário nem trocar de especialista no
 * meio do caminho.
 */
export async function duasOpcoes({ periodo = null, dia = null, agora = new Date(), fila = null } = {}) {
  if (fila === 'expedicao' || fila === 'pacote') return duasOpcoesDoRodizio({ periodo, dia, agora, fila });
  const { todos, titulares, reservas } = await closersPorPrioridade();
  if (!todos.length) return { ok: false, motivo: 'sem_closer', opcoes: [] };

  const janelas = await ocupacao(agora, new Date(agora.getTime() + (DIAS_A_FRENTE + 1) * 86_400_000), todos);
  const daVez = await deQuemEAVez(titulares);
  // O da vez primeiro; os outros são a rede de segurança de quando ele está cheio.
  const ordem = [daVez, ...titulares.filter((c) => c.id !== daVez?.id)].filter(Boolean);

  // A reserva (supervisor) só entra quando os titulares não têm horário NENHUM
  // nos próximos dias — não basta estarem cheios no período que a pessoa pediu.
  if (reservas.length) {
    let titularTemHorario = false;
    for (const c of titulares) {
      if ((await horariosLivres({ closerId: c.id, limite: 1, agora, janelas })).length) { titularTemHorario = true; break; }
    }
    if (!titularTemHorario) ordem.push(...reservas);
  }

  for (const closer of ordem) {
    const livres = await horariosLivres({ closerId: closer.id, periodo, dia, limite: 2, agora, janelas });
    if (livres.length) {
      return {
        ok: true,
        closer: { id: closer.id, nome: closer.name, email: closer.email },
        opcoes: livres.map((d) => ({
          id: `${closer.id}|${d.toISOString()}`,
          quando: comoOTimeFala(d, agora),
          especialista: closer.name,
        })),
      };
    }
  }

  return { ok: false, motivo: 'sem_horario', opcoes: [] };
}

export function lerOpcao(id) {
  const [closerId, iso] = String(id || '').split('|');
  const quando = new Date(iso);
  if (!closerId || Number.isNaN(quando.getTime())) return null;
  return { closerId, quando };
}

// ─── Marcar ──────────────────────────────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function emailValido(e) {
  return EMAIL_RE.test(String(e || '').trim());
}

/**
 * Onde encaixar a cobrança de confirmar presença.
 *
 * Versão enxuta da conta que a tela faz: 24h antes, empurrada pra dentro do
 * expediente (`qs_settings.work_hours`) e nunca depois da própria reunião. Não
 * vale a pena reimplementar aqui o `nextWorkMoment` inteiro do front — o que
 * não pode acontecer é a tarefa nascer às 3h da manhã de um domingo.
 */
async function momentoDaConfirmacao(reuniaoEm, agora = new Date()) {
  let alvo = new Date(reuniaoEm.getTime() - 24 * 3_600_000);
  if (alvo.getTime() < agora.getTime()) alvo = new Date(agora.getTime());

  let expediente = null;
  try {
    const rows = await rest("qs_settings?select=value&key=eq.work_hours&limit=1");
    expediente = rows?.[0]?.value ?? null;
  } catch { /* sem config: cai no padrão de baixo */ }

  for (let i = 0; i < 7; i++) {
    const p = emSP(alvo);
    const dia = expediente?.[String(p.diaSemana)] ?? { start: '09:30', end: '19:30', enabled: p.diaSemana >= 1 && p.diaSemana <= 5 };
    if (dia.enabled !== false) {
      const [hi, mi] = String(dia.start || '09:30').split(':').map(Number);
      const [hf, mf] = String(dia.end || '19:30').split(':').map(Number);
      const abre = instanteEmSP(p.ano, p.mes, p.dia, hi, mi);
      const fecha = instanteEmSP(p.ano, p.mes, p.dia, hf, mf);
      if (alvo.getTime() < abre.getTime()) alvo = abre;
      if (alvo.getTime() <= fecha.getTime()) break;
    }
    // Dia fechado ou já passou do expediente: tenta a abertura do dia seguinte.
    const amanha = new Date(Date.UTC(p.ano, p.mes - 1, p.dia) + 86_400_000);
    alvo = instanteEmSP(amanha.getUTCFullYear(), amanha.getUTCMonth() + 1, amanha.getUTCDate(), 9, 30);
  }

  // Nunca depois da reunião: aí a cobrança não serve pra nada.
  if (alvo.getTime() >= reuniaoEm.getTime()) alvo = new Date(reuniaoEm.getTime() - 3_600_000);
  if (alvo.getTime() < agora.getTime()) alvo = new Date(agora.getTime());
  return alvo;
}

async function criarTarefa(row) {
  try {
    await insert('qs_tasks', row, { returning: false });
  } catch (e) {
    console.warn('[agenda] tarefa não criada:', e?.message);
  }
}

/**
 * Reunião marcada = prospecção encerrada.
 *
 * Mesma regra do agendamento pela tela (`encerrarProspeccao`): o lead vira
 * ganho e as atividades de cadência que sobraram são encerradas — MENOS as da
 * própria reunião (tag `meeting:<id>`), que são justamente o trabalho que ela
 * cria.
 */
async function encerrarProspeccao(leadId, meetingId, origem = ORIGEM_GLORIA) {
  try {
    await rest(
      `qs_leads?id=eq.${encodeURIComponent(leadId)}&status=not.in.(ganho,perdido)`,
      { method: 'PATCH', prefer: 'return=minimal', body: { status: 'ganho' } }
    );
  } catch (e) {
    console.warn('[agenda] lead não virou ganho:', e?.message);
  }
  try {
    const pendentes = await rest(
      `qs_tasks?select=id,tags&lead_id=eq.${encodeURIComponent(leadId)}&status=eq.pendente`
    );
    const daCadencia = (Array.isArray(pendentes) ? pendentes : [])
      .filter((t) => !(t.tags || []).some((g) => String(g).startsWith('meeting:')))
      .map((t) => t.id);
    for (const id of daCadencia) {
      await rest(`qs_tasks?id=eq.${id}`, {
        method: 'PATCH', prefer: 'return=minimal',
        body: { status: 'ignorada', skip_reason: `Reunião agendada (${origem.rotulo}) — cadência encerrada` },
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('[agenda] atividades de prospecção seguem abertas:', e?.message);
  }
}

/**
 * O lead passa a ser do especialista.
 *
 * NÃO dá pra usar a `qs_transferir_lead` aqui, e isso custou uma prova pra
 * descobrir: a função é `security definer` mas começa com `auth.uid() is null
 * → 'Sessão inválida'`. Ela foi escrita pra tela, onde sempre existe alguém
 * logado. A Glória não tem sessão nenhuma, então a chamada volta 42501 e o
 * lead ficaria com o SDR mesmo depois da reunião marcada.
 *
 * Então aqui se faz, com service_role, exatamente as três coisas que ela faz —
 * dono, atividades em aberto e histórico. Se um dia ela mudar, este trecho
 * precisa mudar junto (é o preço de não ter uma versão de servidor dela).
 */
async function transferirProCloser(lead, closer, origem = ORIGEM_GLORIA) {
  if (lead.owner_id === closer.id) return true;
  try {
    await rest(`qs_leads?id=eq.${encodeURIComponent(lead.id)}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { owner_id: closer.id, updated_at: new Date().toISOString() },
    });
    // As atividades em aberto vão junto, senão o novo dono recebe um lead sem
    // nada pra fazer e o antigo fica com tarefa de lead que não é mais dele.
    await rest(
      `qs_tasks?lead_id=eq.${encodeURIComponent(lead.id)}&status=in.(pendente,atrasada)`,
      { method: 'PATCH', prefer: 'return=minimal', body: { owner_id: closer.id } }
    ).catch((e) => console.warn('[agenda] tarefas não seguiram o lead:', e?.message));
    await insert('qs_handovers', {
      lead_id: lead.id,
      from_user_id: lead.owner_id ?? closer.id,
      to_user_id: closer.id,
      briefing: `Reunião agendada · ${origem.rotulo} — atendimento passa pro especialista ${closer.name}`,
    }, { returning: false }).catch((e) => console.warn('[agenda] handover não registrado:', e?.message));
    return true;
  } catch (e) {
    console.warn('[agenda] transferência pro closer falhou:', e?.message);
    return false;
  }
}

/**
 * A sala do Meet, pelo mesmo motor que a tela usa (api/_googleAgenda.js —
 * desde 03/11/2026 direto na Calendar API, sem o webhook do n8n).
 *
 * Aqui NÃO passa por `/api/agenda-meet` de propósito: aquela rota exige o JWT
 * de um SDR logado, e a Glória não tem sessão nenhuma.
 */
// Exportada (27/10) pro reparo automático (api/agenda-reparo.js) tentar de novo
// pelo MESMO caminho. Idempotente: o id do evento no Google é derivado do
// meeting_id (idEvento, idêntico ao do n8n), então o reenvio cai no 409 e
// devolve a MESMA sala — inclusive das reuniões criadas pelo n8n.
export async function criarSalaDoMeet(meeting, convidados, origem = ORIGEM_GLORIA) {
  if (!googleConfigurado()) return { ok: false, erro: motivoNaoConfigurado() };

  const inicio = new Date(meeting.scheduled_at);
  const fim = meeting.ends_at ? new Date(meeting.ends_at) : new Date(inicio.getTime() + (meeting.duration_min ?? 60) * 60_000);

  // Quem chama (gloria-agendar, agendar, agenda-reparo) tem maxDuration 60 s;
  // 20 s de prazo total é o mesmo teto que o fetch ao n8n tinha.
  const resposta = await executarAcaoAgenda({
    acao: 'criar',
    meeting_id: meeting.id,
    inicio: inicio.toISOString(),
    fim: fim.toISOString(),
    timezone: TZ,
    titulo: meeting.title || `Reunião · ${meeting.lead_name || 'cliente'}`,
    descricao: `${origem.frase}.\nCliente ${meeting.lead_name || ''}`.trim(),
    convidados: (convidados || []).filter(Boolean),
  }, { prazoMs: 20_000, timeoutMs: 10_000 });
  if (!resposta || resposta.ok !== true) {
    return { ok: false, erro: `${resposta?.codigo ?? ''} ${resposta?.erro ?? ''}`.trim() || 'falha no Google' };
  }
  return { ok: true, link: resposta.meet_link || null, eventId: resposta.event_id || null, htmlLink: resposta.html_link || null };
}

/**
 * Manda a reunião pro card do Bitrix e DEVOLVE o que aconteceu. É um
 * `crm.deal.update` no negócio que o lead já aponta (nunca cria card) + um
 * comentário, e grava o resultado de volta na reunião (bitrix_synced /
 * bitrix_error). Até 03/11 isso era o webhook `qs-reuniao` do n8n; agora é
 * direto no Bitrix (api/_bitrixSaida.js), com a mesma lógica.
 *
 * Separada do `avisarBitrix` em 27/10 pro reparo automático usar o MESMO
 * payload — dois montadores divergem no primeiro campo novo.
 */
export async function enviarReuniaoAoBitrix(meeting, lead, { timeoutMs = 8_000 } = {}) {
  if (!lead?.bitrix_id) return { ok: false, erro: 'lead sem bitrix_id' };
  try {
    return await enviarReuniaoDireto({
      lead_id: meeting.lead_id,
      meeting_id: meeting.id,
      bitrix_id: lead.bitrix_id,
      full_name: meeting.lead_name,
      title: meeting.title,
      scheduled_at: meeting.scheduled_at,
      duration_min: meeting.duration_min,
      location: meeting.location,
      meeting_link: meeting.meeting_link,
      notes: meeting.notes,
      scheduled_by: meeting.scheduled_by,
      meeting_owner: meeting.meeting_owner,
      client_email: meeting.client_email,
      booking_date: meeting.booking_date,
    }, { timeoutMs });
  } catch (e) {
    return { ok: false, erro: e?.name === 'AbortError' ? `o Bitrix não respondeu em ${Math.round(timeoutMs / 1000)}s` : (e?.message || 'falha ao falar com o Bitrix') };
  }
}

/** Avisa o Bitrix, best-effort. O QS é a fonte da verdade; o card é espelho. */
async function avisarBitrix(meeting, lead) {
  if (!lead?.bitrix_id) return;
  const r = await enviarReuniaoAoBitrix(meeting, lead);
  // Falhou: o cron api/agenda-reparo.js tenta de novo (bitrix_synced segue falso).
  if (!r.ok) console.warn('[agenda] Bitrix não avisado:', r.erro);
}

/**
 * O card do Bitrix chegou DEPOIS da reunião (18/09, agenda do closer nas LPs).
 *
 * O formulário orgânico do site manda o lead pro n8n, que abre o negócio na
 * Pré-Vendas — e, sendo quente ou morno, a pessoa já marca com o closer ali
 * mesmo, em segundos. A reunião nasce no QS SEM bitrix_id (o card ainda não
 * existe), então `marcarReuniao` não tem o que avisar nem mover. Minutos depois
 * o Bitrix manda o lead pro /api/lead-inbound, que ADOTA o card do QS pelo
 * telefone. É nesse instante que o card precisa receber o que perdeu: o aviso
 * da reunião e a mudança de funil. Sem isto ele fica em "Novo Lead" com a
 * reunião já marcada, e uma SDR liga pra oferecer uma reunião que já existe.
 *
 * Best-effort: falhar aqui deixa o card onde o n8n pôs, como era antes.
 */
export async function alcancarCardAdotado(lead) {
  if (!lead?.id || !lead?.bitrix_id) return { ok: false, motivo: 'sem-bitrix' };
  const desde = new Date(Date.now() - 60 * 60_000).toISOString();
  const rows = await rest(
    `qs_meetings?select=*&lead_id=eq.${encodeURIComponent(lead.id)}` +
    `&origem=eq.autoagendamento&status=not.in.(cancelada,reagendada)` +
    `&scheduled_at=gte.${encodeURIComponent(desde)}&order=scheduled_at.asc&limit=1`
  );
  const meeting = rows?.[0];
  if (!meeting) return await alcancarLigacaoSdr(lead);

  await avisarBitrix(meeting, lead);
  const cfg = await rest('qs_settings?select=value&key=eq.bitrix_reuniao&limit=1');
  const mv = await moverNegocioParaReuniao(lead.bitrix_id, cfg?.[0]?.value ?? null);
  return { ok: true, meeting_id: meeting.id, movido: !!mv?.movido, motivo: mv?.motivo };
}

/**
 * O mesmo, para a LIGAÇÃO COM O SDR (18/09, formulário das LPs de tráfego).
 *
 * Todo lead do tráfego marca uma ligação de 5 min com um SDR logo depois do
 * formulário. O card nasce pelo n8n na Pré-Vendas — que é o lugar certo, então
 * aqui não se move nada —, mas nasce no nome de quem o n8n/Bitrix escolheu, e
 * a ligação é de OUTRO SDR (o que estava livre no horário). Sem isto o card
 * fica com um e a ligação com outro, e os dois tratam o mesmo cliente.
 */
async function alcancarLigacaoSdr(lead) {
  const rows = await rest(
    `qs_ligacoes_sdr?select=id,sdr_id,inicio&lead_id=eq.${encodeURIComponent(lead.id)}` +
    `&status=eq.marcada&order=inicio.asc&limit=1`
  );
  const lig = rows?.[0];
  if (!lig) return { ok: false, motivo: 'sem-reuniao-nem-ligacao' };

  const passou = await passarNegocioPara(lead.bitrix_id, lig.sdr_id);
  await comentarNoNegocio(
    lead.bitrix_id,
    `📞 O cliente marcou uma ligação com o SDR pelo formulário da LP: ${porExtenso(new Date(lig.inicio))}.`
  );
  // 23/11: ligação marcada = 1º contato. O card não fica em "Novo Lead"
  // esperando o horário (só anda se ainda estiver lá).
  const mv = await moverNovoLeadParaFollowUp(lead.bitrix_id);
  if (mv.ok) {
    await rest(`qs_leads?id=eq.${encodeURIComponent(lead.id)}`, {
      method: 'PATCH', prefer: 'return=minimal', body: { bitrix_status_synced: 'primeiro-contato' },
    }).catch(() => {});
  }
  return { ok: true, ligacao_id: lig.id, passado: passou.passado, motivo: passou.motivo, movido: mv.code };
}

/**
 * Quem leva o crédito do agendamento: o SDR RESPONSÁVEL pelo lead no QS.
 *
 * Ninguém do time clicou nada aqui (foi o cliente, na página pública), então o
 * crédito é de quem trabalha o lead — é isso que o Bruno mede no "Quem fez o
 * agendamento?" do Bitrix e na Agenda de cada SDR.
 *
 * A ESCADA, e o motivo de cada degrau:
 *
 * 1. O dono do lead, quando é SDR de verdade. É o caso normal: o rodízio do
 *    banco (`trg_qs_assign_owner`) já sorteou quando o lead nasceu, então dá um
 *    agendamento para cada SDR na ordem, sem um segundo rodízio aqui.
 *
 * 2. O ÚLTIMO SDR que teve o lead, pelo histórico de handover. Existe porque
 *    marcar reunião TRANSFERE o lead pro closer: quem já agendou uma vez está
 *    com o lead no nome do closer, e o degrau 1 devolvia o CLOSER como "SDR" —
 *    exatamente o que apareceu no teste de 09/09 (card 43793 saiu com "Talita
 *    Carvalho", que é closer). Conferido no banco: dos 210 leads que hoje estão
 *    com closer, TODOS os 210 têm SDR no histórico. Então este degrau resolve o
 *    caso inteiro, não uma parte dele.
 *
 * 3. Nada disso: fica com o closer, como era antes, mas marcado `ehSdr: false`
 *    — e aí o campo do Bitrix sai VAZIO em vez de contar closer como SDR. Medir
 *    errado é pior do que medir menos.
 */
export async function quemLevaOCredito(lead, closer) {
  const doCloser = { id: closer.id, name: closer.name, ehSdr: false };
  try {
    let dono = null;
    if (lead.owner_id) {
      const r = await rest(`qs_users?select=id,name,role&id=eq.${encodeURIComponent(lead.owner_id)}&limit=1`);
      dono = r?.[0] || null;
      if (dono?.role === 'sdr') return { id: dono.id, name: dono.name, ehSdr: true };
    }

    const hist = await rest(
      `qs_handovers?select=from_user_id,created_at&lead_id=eq.${encodeURIComponent(lead.id)}` +
      '&order=created_at.desc&limit=20'
    );
    const ids = [...new Set((hist || []).map((h) => h.from_user_id).filter(Boolean))];
    if (ids.length) {
      const gente = await rest(`qs_users?select=id,name,role&id=in.(${ids.join(',')})`);
      const porId = new Map((gente || []).map((u) => [u.id, u]));
      // Na ordem do histórico (mais recente primeiro): o SDR que mexeu no lead
      // por último é o dono da conversa que virou esta reunião.
      for (const h of hist) {
        const u = porId.get(h.from_user_id);
        if (u?.role === 'sdr') return { id: u.id, name: u.name, ehSdr: true };
      }
    }

    // Dono que não é SDR (coordenação, gestão) segue valendo pra Agenda e pro
    // `scheduled_by` — só não conta como SDR na medição.
    if (dono?.name && dono.id !== closer.id) return { id: dono.id, name: dono.name, ehSdr: false };
  } catch (e) {
    console.warn('[agenda] não deu pra achar o SDR do lead (crédito fica com o closer):', e?.message);
  }
  return doCloser;
}

/**
 * Marca a reunião. É o único lugar do servidor que escreve em `qs_meetings`.
 *
 * ORDEM, e ela não é negociável: a linha no banco vem PRIMEIRO. O horário fica
 * reservado (a constraint EXCLUDE da 0027 é quem garante que dois não caem em
 * cima) mesmo que o Google, o Bitrix e as tarefas falhem depois. O contrário —
 * Google primeiro — produziria sala órfã sem reserva, e foi por isso que a tela
 * já faz nesta ordem.
 *
 * Tudo o que vem depois da reserva é best-effort e devolve AVISO, nunca erro:
 * uma reunião marcada sem link do Meet é um problema pequeno; um cliente que
 * escolheu horário e não foi marcado é o problema grande.
 */
export async function marcarReuniao({ lead, opcao, email = null, titulo = null, resumo = null, origem = ORIGEM_GLORIA, regras = null, produto = null, temperatura = null, fila = null }) {
  const r = comRegras(regras);
  const closers = await closersAtivos();
  const closer = closers.find((c) => c.id === opcao.closerId);
  if (!closer) return { ok: false, motivo: 'closer_desconhecido' };

  const inicio = opcao.quando;
  const fim = new Date(inicio.getTime() + r.duracaoMin * 60_000);
  const agora = new Date();

  if (inicio.getTime() < agora.getTime() + r.antecedenciaMin * 60_000) {
    return { ok: false, motivo: 'cedo_demais' };
  }

  // Última conferência antes de gravar. Não é a trava (a trava é a constraint),
  // é o que permite devolver "esse acabou de ser preenchido" em vez de um erro
  // de Postgres.
  const janelas = await ocupacao(new Date(inicio.getTime() - 3_600_000), new Date(fim.getTime() + 3_600_000), [closer]);
  if (!estaLivre(janelas, closer.id, inicio.getTime(), fim.getTime())) {
    return { ok: false, motivo: 'horario_ocupado' };
  }

  const emailLimpo = emailValido(email) ? String(email).trim() : null;
  const nome = lead.full_name || lead.first_name || 'cliente';

  // ── QUEM LEVA O CRÉDITO DO AGENDAMENTO ────────────────────────────────────
  // A convenção do QS (medida em 153 reuniões): `owner_id` é o SDR QUE AGENDOU
  // e `scheduled_by` é o NOME dele; o closer mora em `closer_id`/`meeting_owner`.
  //
  // Aqui estava gravando o CLOSER nos dois, e isso custava duas coisas: o SDR
  // não via a reunião em lugar nenhum (a Agenda e o sino filtram por owner_id) e
  // o "Quem fez o agendamento?" do Bitrix não casava com ninguém, porque lá o
  // casamento é pelo NOME da pessoa — e "Autoagendamento (site)" não é o nome de
  // ninguém.
  //
  // O SDR sai do dono do lead, que o rodízio do banco já sorteou quando o lead
  // nasceu (trigger trg_qs_assign_owner). Ou seja: um agendamento para cada SDR,
  // na ordem, sem precisar de um segundo rodízio aqui — que divergiria do
  // primeiro no primeiro ajuste.
  //
  // Cai pro closer só quando não sobrou SDR nenhum pra creditar — ver
  // `quemLevaOCredito`, que é onde mora a regra.
  const sdrCredito = await quemLevaOCredito(lead, closer);

  // 08/12: com fila, a reunião entra na conta do rodízio (tela Rodízio), como a do SDR.
  let rodizio = null;
  if (fila === 'expedicao' || fila === 'pacote') {
    const { titulares } = await closersDoRodizioNovo();
    const daVez = (await ordemDoRodizio(fila, titulares, agora))[0] || null;
    rodizio = {
      rodizio_fila: fila,
      rodizio_da_vez: daVez?.id ?? null,
      rodizio_motivo: !daVez || daVez.id === closer.id ? 'Era a vez' : `${daVez.name} não tinha horário livre no que o cliente pediu (IA de atendimento)`,
    };
  }

  const row = {
    lead_id: lead.id,
    lead_name: nome,
    owner_id: sdrCredito.id,
    closer_id: closer.id,
    title: titulo || `Reunião · ${nome}`,
    scheduled_at: inicio.toISOString(),
    duration_min: r.duracaoMin,
    location: 'Google Meet',
    status: 'agendada',
    // O NOME de quem agendou, como em toda reunião do QS. A origem mora na
    // coluna `origem` (0078) — antes ela ocupava este campo e era por isso que
    // o SDR sumia do agendamento.
    scheduled_by: sdrCredito.name,
    origem: origem.tag,
    meeting_owner: closer.name,
    client_email: emailLimpo,
    booking_date: (() => { const p = emSP(agora); return `${p.ano}-${String(p.mes).padStart(2, '0')}-${String(p.dia).padStart(2, '0')}`; })(),
    tipo: 'primeira',
    // IA de atendimento (02/12): o produto alimenta o forecast do closer (0450)
    // e a temperatura diz a ele quem atender primeiro, como no agendamento do SDR.
    ...(produto ? { produto } : {}),
    ...(temperatura ? { temperatura_sdr: temperatura } : {}),
    ...(rodizio || {}),
    notes: [
      `${origem.frase} · Especialista: ${closer.name}`,
      emailLimpo ? `E-mail: ${emailLimpo}` : 'SEM E-MAIL — o cliente não quis passar, o convite do Google não vai pra ele',
      resumo || null,
    ].filter(Boolean).join(' · ').slice(0, 2000),
  };

  let meeting;
  try {
    const criadas = await insert('qs_meetings', row);
    meeting = Array.isArray(criadas) ? criadas[0] : criadas;
  } catch (e) {
    const msg = String(e?.message || '');
    if (e?.status === 409 || /23P01|exclusion|no_overlap/i.test(msg)) {
      return { ok: false, motivo: 'horario_ocupado' };
    }
    console.error('[agenda] reunião NÃO gravada:', msg);
    return { ok: false, motivo: 'falha_ao_gravar', erro: msg };
  }
  if (!meeting?.id) return { ok: false, motivo: 'falha_ao_gravar' };

  // ── Daqui pra baixo o horário JÁ está reservado. Nada abaixo derruba isso. ──
  const avisos = [];

  if (emailLimpo) {
    await rest(`qs_leads?id=eq.${encodeURIComponent(lead.id)}`, {
      method: 'PATCH', prefer: 'return=minimal', body: { email: emailLimpo },
    }).catch((e) => console.warn('[agenda] e-mail não gravado no lead:', e?.message));
  } else {
    avisos.push('sem e-mail do cliente');
  }

  const tag = `meeting:${meeting.id}`;
  const quando = porExtenso(inicio);
  const marcaOrigem = origem.tag && origem.tag !== 'gloria' ? origem.tag : 'gloria';

  // CONFIRMAR PRESENÇA É DO SDR, não do closer (decisão do Bruno, 25/08).
  //
  // Quem conversou com a pessoa foi ele, e era o buraco do desenho anterior: a
  // Glória marcava, o lead passava pro closer e o SDR não ficava sabendo de
  // nada — o lead só sumia da fila dele. Pior, ela promete na conversa que
  // "ele vai te chamar por aqui", e não havia ninguém do outro lado dessa
  // promessa.
  //
  // Ele continua enxergando o lead depois da transferência: `qs_owns_lead`
  // (0050) inclui quem passou o lead adiante, e o handover é gravado logo
  // abaixo com ele como `from_user_id`.
  await encerrarProspeccao(lead.id, meeting.id, origem);

  // O lead passa a ser do especialista — mesma regra do agendamento pela tela.
  if (!(await transferirProCloser(lead, closer, origem))) {
    avisos.push('o lead não passou pro especialista');
  }

  // ── AS TAREFAS NASCEM DEPOIS DA TRANSFERÊNCIA, E A ORDEM É O CONSERTO ──────
  // Elas eram criadas ANTES, e o `transferirProCloser` — que arrasta toda
  // tarefa aberta do lead pro novo dono — engolia a de confirmar presença no
  // mesmo segundo. Resultado: a decisão de 25/08 ("confirmar presença é do
  // SDR") nunca valeu na prática; a cobrança caía no closer, calada. Vale pra
  // Glória desde agosto, não só pro autoagendamento — medido em 08/09, com a
  // tarefa nascendo pra Victor Hugo e terminando com a Talita.
  //
  // Criando depois, elas não estão abertas na hora do arrasto e ficam com o
  // dono certo. Nada mais depende desta ordem: a reunião já está gravada e o
  // horário já está reservado desde o INSERT lá em cima.
  const sdr = sdrCredito.id;
  await criarTarefa({
    lead_id: lead.id,
    owner_id: sdr,
    channel_type: 'whatsapp',
    priority: 'alta',
    scheduled_at: (await momentoDaConfirmacao(inicio, agora)).toISOString(),
    status: 'pendente',
    is_extra: true,
    notes:
      `${origem.quemAgendou}: ${quando}, ${nome} com ${closer.name}. ` +
      `Confirme a presença com o cliente. Se ele não confirmar, remarque pela Agenda.`,
    tags: ['reuniao', 'confirmar', marcaOrigem, tag],
  });
  await criarTarefa({
    lead_id: lead.id,
    owner_id: closer.id,
    channel_type: 'pesquisa',
    priority: 'alta',
    scheduled_at: new Date(fim.getTime() + 5 * 60_000).toISOString(),
    status: 'pendente',
    is_extra: true,
    notes: `Registre o desfecho da reunião com ${nome} (${quando}): realizada, no-show ou reagendada — e o SAL. Abra Reuniões → o card da reunião.`,
    tags: ['reuniao', 'desfecho', tag],
  });

  const sala = await criarSalaDoMeet(meeting, [closer.email, emailLimpo], origem);
  if (sala.ok) {
    const patch = { calendar_error: null, updated_at: new Date().toISOString() };
    if (sala.link) patch.meeting_link = sala.link;
    if (sala.eventId) patch.calendar_event_id = sala.eventId;
    if (sala.htmlLink) patch.calendar_html_link = sala.htmlLink;
    await rest(`qs_meetings?id=eq.${meeting.id}`, { method: 'PATCH', prefer: 'return=minimal', body: patch }).catch(() => {});
    meeting.meeting_link = sala.link || null;
  } else {
    avisos.push(`sem link do Meet (${sala.erro})`);
    await rest(`qs_meetings?id=eq.${meeting.id}`, {
      method: 'PATCH', prefer: 'return=minimal',
      body: { calendar_error: String(sala.erro).slice(0, 300) },
    }).catch(() => {});
  }

  await avisarBitrix(meeting, lead);

  // ── O CARD SAI DA PRÉ-VENDA E VAI PRO COMERCIAL ───────────────────────────
  // Reunião marcada encerra a prospecção no QS (o lead vira "ganho"); no Bitrix
  // o equivalente é sair do funil de Pré-Vendas e entrar no funil comercial, na
  // coluna de reunião. Sem isso o card fica parado numa coluna de follow-up que
  // ninguém mais vai tocar, e o comercial descobre a reunião pelo Google
  // Calendar — ou não descobre.
  //
  // Best-effort e configurável: sem `qs_settings.bitrix_reuniao` não move nada.
  if (lead.bitrix_id) {
    try {
      const rows = await rest('qs_settings?select=value&key=eq.bitrix_reuniao&limit=1');
      const destino = rows?.[0]?.value ?? null;
      const mv = await moverNegocioParaReuniao(lead.bitrix_id, destino);
      if (mv.movido) {
        console.log(`[agenda] negócio ${lead.bitrix_id} movido para ${mv.etapa} (funil ${mv.categoria})`);
      } else if (mv.motivo !== 'sem-destino-configurado' && mv.motivo !== 'sem-bitrix') {
        avisos.push(`o card do Bitrix não mudou de coluna (${mv.motivo})`);
      }
    } catch (e) {
      console.warn('[agenda] não deu pra mover o card do Bitrix:', e?.message);
    }
  }

  // A reserva não mexe na vez: se anotasse o supervisor como último, a roda dos
  // titulares recomeçaria do primeiro da lista em vez de seguir a ordem.
  if (!(await idsDeReserva()).has(closer.id)) await anotarAVez(closer.id);

  return {
    ok: true,
    meeting_id: meeting.id,
    quando: comoOTimeFala(inicio),
    quando_extenso: quando,
    // ISO ao lado do texto de gente: quem embute o agendamento (os formulários
    // de live) precisa preencher um campo de DATA no Bitrix, e "quinta-feira,
    // 11 de setembro às 18h" não entra em campo de data. Os dois saem porque a
    // tela mostra o texto e a integração usa o ISO — derivar um do outro do
    // lado de fora seria reimplementar o nosso formatador em outro repo.
    quando_iso: inicio.toISOString(),
    especialista: closer.name,
    // O SDR que leva o crédito, pelo NOME — é por nome que o Bitrix casa o
    // "Quem fez o agendamento?" (lista de opções, não texto livre).
    //
    // Só sai quando é SDR de verdade: esse campo é o que o Bruno usa pra medir
    // agendamento por SDR, e closer ali dentro estraga a conta. Vazio o card
    // avisa que faltou; com o nome errado, ninguém descobre.
    sdr: sdrCredito.ehSdr ? sdrCredito.name : null,
    link: meeting.meeting_link || null,
    avisos,
  };
}
