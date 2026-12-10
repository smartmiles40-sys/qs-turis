// api/wa-calls.js
// -----------------------------------------------------------------------------
// Rota serverless (Vercel): a porta do QS voltada PRA META (não pro Chatwoot).
//
//   GET  /api/wa-calls   → handshake de verificação do webhook
//   POST /api/wa-calls   → eventos do campo `calls` (ligação pelo WhatsApp)
//
// -- POR QUE UMA ROTA NOVA, E NÃO UM RAMO DO wa-webhook ----------------------
//
// Duas razões, e as duas são impeditivas:
//
//   1. QUEM MANDA É OUTRO. O `wa-webhook` recebe do CHATWOOT (está escrito no
//      cabeçalho dele) e se autentica por `?secret=`. Aqui quem manda é a META,
//      que assina o corpo com HMAC — e conferir HMAC exige o corpo CRU, o que
//      obriga `bodyParser: false`. Ligar isso no wa-webhook quebraria o
//      caminho do Chatwoot, que depende do corpo já parseado.
//
//   2. O TELEFONE ESTÁ TOCANDO. O `wa-webhook` roda o vigia e a fila da Glória
//      de carona a cada hit, e o próprio arquivo avisa que "o caminho do
//      webhook não pode engordar (auditoria de 20/08)". Sinalização de chamada
//      é tempo real: não pode ficar atrás de uma ronda de vigia.
//
// Esta rota faz UMA coisa: confere a assinatura, grava o evento e responde.
// Sem carona, sem ida ao n8n, sem nada que possa demorar.
//
// -- O QUE ELA AINDA NÃO FAZ ------------------------------------------------
//
// Não atende. Atender exige devolver um SDP answer (camada 2) e ter WebRTC no
// navegador (camada 3). Esta é a camada 1: fazer o evento CHEGAR.
//
// -- CONFIGURAÇÃO NA META (segundo app, assinado na mesma WABA) --------------
//
// Callback URL:  https://qs.setuforeuvouviagens.com.br/api/wa-calls
// Verify token:  META_CALLS_VERIFY_TOKEN
// Campos:        calls  +  messages
//
// ⚠️ O `messages` entrou em 01/09 e o motivo é contraintuitivo: a RESPOSTA do
// cliente ao pedido de permissão de ligação (`call_permission_reply`) NÃO viaja
// no campo `calls`. Ela é uma mensagem interativa, e viaja no `messages`. Sem
// assinar `messages` aqui, o QS nunca fica sabendo que alguém autorizou — e
// "quem liberou pra gente ligar?" não tem resposta.
//
// Isso NÃO atrapalha o Chatwoot: cada app assinado na WABA recebe a sua própria
// cópia do webhook. O Chatwoot continua recebendo as mensagens pelo app dele.
// Do nosso lado, tudo que não for resposta de permissão é IGNORADO aqui — quem
// cuida de conversa é o wa-webhook, e duas portas gravando a mesma mensagem
// seria pior que não ter nenhuma.
//
// ⚠️ Assinar o APP na WABA não é automático na interface nova da Meta. WABA sem
// app assinado não entrega webhook NENHUM, e não avisa. Se nada chegar aqui,
// é o primeiro lugar pra olhar.
//
// Envs: META_CALLS_VERIFY_TOKEN + META_CALLS_APP_SECRET + SUPABASE_*
// -----------------------------------------------------------------------------

import crypto from 'node:crypto';
import { insert, rest } from './_supabaseAdmin.js';
import { findLeadByPhone } from './_wa.js';
import { processarMensagensDaMeta } from './_metaEntrada.js';
import { eventoDaConta } from './_metaConexao.js';
import { tratarAvisoDaMeta, registrarFalhas } from './_metaSaude.js';
import {
  gravarPermissao, lerRespostaDePermissao, permissaoPorLigacaoDoCliente,
  moverParaCadenciaDePermissao,
} from './_permissaoLigacao.js';
import { comSentry } from './_sentry.js';

// Sem isto o corpo chega parseado e a assinatura da Meta é inconferível: o HMAC
// é sobre os BYTES, e reserializar o JSON muda espaços e ordem de chaves.
export const config = { api: { bodyParser: false } };

/**
 * O PULSO: conta CADA batida da Meta nesta porta, inclusive as recusadas.
 *
 * Existe por causa dos 20 dias de silêncio (02/09 → 22/09) em que a caixa
 * oficial não gravou uma mensagem e NADA no sistema tinha como notar. De fora,
 * três causas muito diferentes parecem a mesma coisa:
 *
 *   • a Meta parou de chamar;
 *   • a Meta chama e nós recusamos (app secret trocado → 401 em tudo);
 *   • a Meta chama, aceitamos, e o evento é ignorado por formato.
 *
 * Contar antes de julgar é o que separa as três. Ver a 0086.
 *
 * NUNCA lança, e espera NO MÁXIMO 1,5s: o webhook tem que responder rápido, e
 * um contador de telemetria não pode ser motivo de retentativa da Meta.
 *
 * 14/10/2026: antes era "dispara e esquece". Na Vercel a função CONGELA assim
 * que a resposta sai, então o pedido ao banco ficava parado e só acordava na
 * próxima batida — já estourado ("PostgREST não respondeu em 10000ms" dezenas
 * de vezes por dia, sem o banco estar lento). Agora é esperado antes de responder.
 */
function pulso(resultado) {
  const gravar = rest('rpc/qs_wa_meta_pulso', {
    method: 'POST',
    body: { p_resultado: resultado },
    prefer: 'return=minimal',
  }).catch((e) => console.warn('[wa-calls] pulso nao gravado:', e?.message));
  return Promise.race([gravar, new Promise((ok) => setTimeout(ok, 1500))]);
}

/** Lê o corpo cru. Teto de 1 MB: SDP é texto, e o que passar disso não é nosso. */
async function corpoCru(req) {
  const partes = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > 1_000_000) throw new Error('corpo grande demais');
    partes.push(c);
  }
  return Buffer.concat(partes);
}

/**
 * HMAC-SHA256 do corpo com o app secret, comparado sem vazar tempo.
 *
 * Devolve o PORQUÊ junto com o veredito. Um 401 mudo aqui é indistinguível
 * entre "secret do app errado" e "corpo chegou vazio", e as duas coisas se
 * consertam em lugares opostos — foi o que custou a noite de 31/08.
 */
function assinaturaConfere(raw, cabecalho, segredo) {
  const recebida = String(cabecalho || '').trim();
  if (!recebida) return { ok: false, motivo: 'sem-cabecalho' };
  // A Meta manda `sha256=<hex>`. Tolerar o hex pelado não custa nada e evita um
  // 401 idiota se ela mudar o formato.
  const hexRecebido = (recebida.startsWith('sha256=') ? recebida.slice(7) : recebida).toLowerCase();
  const hexEsperado = crypto.createHmac('sha256', segredo).update(raw).digest('hex');
  if (hexRecebido.length !== hexEsperado.length) {
    return { ok: false, motivo: 'formato', hexRecebido, hexEsperado };
  }
  // Buffer.from(x, 'hex') PARA no primeiro caractere que não é hex, calado. Sem
  // conferir o tamanho depois, um cabeçalho lixo derruba a rota com RangeError
  // no timingSafeEqual — 500 em vez de 401, e a Meta entra em retentativa.
  const a = Buffer.from(hexRecebido, 'hex');
  const b = Buffer.from(hexEsperado, 'hex');
  if (a.length !== b.length || a.length === 0) return { ok: false, motivo: 'nao-e-hex', hexRecebido, hexEsperado };
  const ok = crypto.timingSafeEqual(a, b);
  return { ok, motivo: ok ? null : 'digest-diferente', hexRecebido, hexEsperado };
}

async function handler(req, res) {
  // ── Handshake: a Meta chama uma vez, ao salvar a URL ──────────────────────
  if (req.method === 'GET') {
    const token = String(process.env.META_CALLS_VERIFY_TOKEN || '').trim();
    const q = req.query || {};
    if (token && q['hub.mode'] === 'subscribe' && String(q['hub.verify_token']) === token) {
      // O handshake ACEITO era o único caminho silencioso desta rota — e um
      // caminho silencioso que devolve 200 é indistinguível, no log, de "não
      // chegou nada". Uma linha aqui separa as duas coisas.
      console.log('[wa-calls] handshake aceito');
      await pulso('handshake');
      res.setHeader('Content-Type', 'text/plain');
      return res.status(200).send(String(q['hub.challenge'] ?? ''));
    }
    // 403 é o que a Meta espera quando o token não bate — e o log diz qual dos
    // dois lados está faltando, que é a única dúvida real nessa hora.
    console.warn(`[wa-calls] handshake recusado (token no servidor: ${token ? 'sim' : 'NAO'})`);
    await pulso('handshake-recusado');
    return res.status(403).send('forbidden');
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Use GET ou POST' });
  }

  const segredo = String(process.env.META_CALLS_APP_SECRET || '').trim();
  if (!segredo) {
    console.error('[wa-calls] META_CALLS_APP_SECRET ausente — rota desligada');
    await pulso('sem-app-secret');
    return res.status(503).json({ error: 'Webhook de chamadas nao configurado' });
  }

  let raw;
  try {
    raw = await corpoCru(req);
  } catch (e) {
    console.warn('[wa-calls] corpo ilegivel:', e?.message);
    await pulso('corpo-invalido');
    return res.status(400).json({ error: 'corpo invalido' });
  }

  // ── REDE DE SEGURANÇA: O RUNTIME PODE TER BEBIDO O STREAM PRIMEIRO ─────────
  //
  // `bodyParser: false` é o jeito documentado de manter o corpo cru numa função
  // Node da Vercel. Mas se por qualquer razão ele não valer (mudança de
  // runtime, a rota servida por outro caminho), o parser lê o stream ANTES do
  // handler e o `for await` acima devolve ZERO byte — e aí o HMAC é calculado
  // sobre nada e o 401 é garantido, com o app secret certíssimo.
  //
  // Reserializar o `req.body` recupera os mesmos bytes na esmagadora maioria
  // dos casos (o JSON da Meta não tem espaço sobrando e o JSON.parse preserva a
  // ordem das chaves). Não é a fonte da verdade — é o plano B, e ele se anuncia
  // no log pra ninguém depurar o mistério errado.
  let deOnde = 'stream';
  if (!raw.length && req.body != null) {
    raw = Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body), 'utf8');
    deOnde = 'req.body (stream ja consumido)';
  }

  const conf = assinaturaConfere(raw, req.headers['x-hub-signature-256'], segredo);
  if (!conf.ok) {
    // O digest NÃO é segredo (a Meta manda o dela no cabeçalho, aberto). Os 12
    // primeiros caracteres dos dois lados dizem, de um olhar, se é secret
    // trocado (digests diferentes) ou corpo vazio (tamanho 0 acima).
    console.warn(
      `[wa-calls] assinatura nao confere — motivo: ${conf.motivo}, corpo: ${raw.length}b de ${deOnde}, ` +
      `esperado ${String(conf.hexEsperado || '').slice(0, 12)}…, recebido ${String(conf.hexRecebido || '').slice(0, 12)}…`
    );
    await pulso('assinatura-invalida');
    return res.status(401).json({ error: 'assinatura invalida' });
  }
  if (deOnde !== 'stream') console.warn(`[wa-calls] assinatura OK, mas o corpo veio do ${deOnde}`);

  let body;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    await pulso('json-invalido');
    return res.status(400).json({ error: 'json invalido' });
  }

  // ── Extração BEST-EFFORT ─────────────────────────────────────────────────
  // Os nomes de campo abaixo não foram conferidos contra um evento real — até
  // agora nenhum chegou. Por isso o `payload` cru vai junto em toda linha: se
  // eu errei um nome, o dado continua aqui e o conserto é uma migration, não
  // "liga de novo pra eu ver".
  const eventos = [];
  // As respostas de permissão que vierem no campo `messages`. Ficam separadas
  // dos eventos de chamada porque não são chamada: são o "sim, pode me ligar".
  const permissoes = [];
  // Que campos vieram neste hit. Existe pra UMA pergunta que custou meia tarde
  // de log: "a Meta está mesmo entregando `messages` aqui?". Sem isto, um
  // webhook de mensagem que não é permissão passa e não deixa rastro nenhum —
  // e "não chegou nada" fica indistinguível de "chegou e foi ignorado".
  const camposVistos = [];
  // As mensagens em si (0084): até 21/09 eram descartadas aqui — ver
  // _metaEntrada.js. Ecos e histórico só existem com Coexistence.
  const mensagensMeta = [];
  // Coexistence: offboarded/reconnected chegam no campo account_update.
  const eventosDeConta = [];
  const avisosDeSaude = [];
  const falhasDeSaude = [];
  for (const entry of Array.isArray(body?.entry) ? body.entry : []) {
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      // ── CAMPO `messages`: só a resposta de permissão nos interessa ─────────
      // Tudo o mais (texto, áudio, status de entrega) é assunto do wa-webhook,
      // que recebe pelo Chatwoot. Gravar aqui também duplicaria a conversa.
      if (ch?.field) camposVistos.push(ch.field);
      if (ch?.field === 'account_update') {
        console.log(`[wa-calls] account_update da conta ${entry?.id}: ${JSON.stringify(ch.value || {}).slice(0, 400)}`);
        eventosDeConta.push({ wabaId: entry?.id, value: ch.value || {} });
        avisosDeSaude.push({ field: ch.field, wabaId: entry?.id, value: ch.value || {} });
        continue;
      }
      // Saúde do número (0519): qualidade/limite, modelo pausado, categoria trocada.
      if (ch?.field === 'phone_number_quality_update' || ch?.field === 'message_template_status_update'
          || ch?.field === 'template_category_update') {
        console.log(`[wa-calls] ${ch.field} da conta ${entry?.id}: ${JSON.stringify(ch.value || {}).slice(0, 400)}`);
        avisosDeSaude.push({ field: ch.field, wabaId: entry?.id, value: ch.value || {} });
        continue;
      }
      if (ch?.field === 'smb_message_echoes' || ch?.field === 'history') {
        mensagensMeta.push(ch);
        continue;
      }
      if (ch?.field === 'messages') {
        mensagensMeta.push(ch);
        // Falhas com código que pesa (0519): contadas por número pro alerta de cansaço.
        for (const st of Array.isArray(ch.value?.statuses) ? ch.value.statuses : []) {
          if (String(st?.status || '').toLowerCase() !== 'failed') continue;
          falhasDeSaude.push({ phoneId: ch.value?.metadata?.phone_number_id || null, codigo: st?.errors?.[0]?.code, wamid: st?.id || null });
        }
        for (const m of Array.isArray(ch.value?.messages) ? ch.value.messages : []) {
          const p = lerRespostaDePermissao(m);
          if (p) permissoes.push(p);
        }
        continue;
      }
      if (ch?.field !== 'calls') continue;
      const value = ch.value || {};
      const lista = Array.isArray(value.calls) ? value.calls : [];

      // ── `statuses`: a OUTRA lista, que só aparece na ligação de saída ──────
      // RINGING / ACCEPTED / REJECTED vêm num array separado, com outro formato
      // (`recipient_id` no lugar de `to`). Sem tratar aqui, o "o cliente está
      // tocando" cairia como evento desconhecido — e é justamente o que a tela
      // do SDR precisa mostrar enquanto ninguém atende.
      for (const st of Array.isArray(value.statuses) ? value.statuses : []) {
        eventos.push({
          payload: { ...value, statuses: [st] },
          call_id: st.id ?? null,
          evento: st.status ?? null,          // RINGING | ACCEPTED | REJECTED
          direcao: 'BUSINESS_INITIATED',
          para: st.recipient_id ?? null,
          de: value?.metadata?.display_phone_number ?? null,
        });
      }

      // Evento sem lista de chamadas ainda vale registro: é assim que se
      // descobre um formato diferente do esperado, em vez de descartar calado.
      if (!lista.length) { if (!Array.isArray(value.statuses) || !value.statuses.length) eventos.push({ payload: value }); continue; }
      for (const c of lista) {
        eventos.push({
          payload: { ...value, calls: [c] },
          call_id: c.id ?? c.call_id ?? null,
          evento: c.event ?? c.status ?? null,
          direcao: c.direction ?? null,
          de: c.from ?? null,
          para: c.to ?? value?.metadata?.display_phone_number ?? null,
          sdp: c.session?.sdp ?? c.sdp ?? null,
          sdp_tipo: c.session?.sdp_type ?? null,
        });
      }
    }
  }

  // ── AS MENSAGENS ENTRAM NO QS (0084) ─────────────────────────────────────
  // Antes de tudo e fora de qualquer early-return: é o que o time mais precisa
  // ver (o cliente respondeu). Nunca derruba o resto — permissão e ligação
  // continuam sendo tratadas abaixo mesmo se isto falhar.
  for (const e of eventosDeConta) {
    try { await eventoDaConta(e.wabaId, e.value); }
    catch (err) { console.error('[wa-calls] account_update falhou:', err?.message); }
  }
  for (const a of avisosDeSaude) await tratarAvisoDaMeta(a.field, a.wabaId, a.value);
  if (falhasDeSaude.length) {
    try { await registrarFalhas(falhasDeSaude); }
    catch (err) { console.warn('[wa-calls] falhas de saúde não registradas:', err?.message); }
  }

  let mensagens = null;
  let pulsoPendente = null;
  if (mensagensMeta.length) {
    try {
      mensagens = await processarMensagensDaMeta(mensagensMeta);
      const soma = Object.values(mensagens).reduce((a, b) => a + b, 0);
      if (soma) console.log(`[wa-calls] mensagens da Meta: ${JSON.stringify(mensagens)}`);
      // O pulso distingue "a Meta entregou e nós GRAVAMOS" de "a Meta entregou
      // e nós ignoramos por formato" — as duas responderiam 200 e, sem isto,
      // seriam a mesma linha no log.
      await pulso(soma ? 'gravado' : 'ignorado');
    } catch (e) {
      console.error('[wa-calls] mensagens da Meta falharam:', e?.message);
      mensagens = { pendentes: 1 };
      await pulso('erro-ao-gravar');
    }
  } else if (camposVistos.length) {
    // Chegou evento que não é mensagem (calls, statuses): também é sinal de
    // vida da Meta, e é ele que impede o vigia de gritar num dia em que só
    // houve ligação e nenhuma conversa.
    // Começa já, mas só é ESPERADO na hora de responder: uma ligação chegando
    // não pode ficar 1,5s atrás de um contador.
    pulsoPendente = pulso('recibo');
  }

  // ── "PODE ME LIGAR" — o evento que a fila inteira estava esperando ────────
  // Vem antes dos eventos de chamada porque a resposta de permissão chega
  // sozinha, sem chamada nenhuma junto: se saíssemos pelo caminho do "sem
  // evento de chamada" logo abaixo, ela seria descartada como corpo estranho.
  let permissoesGravadas = 0;
  for (const p of permissoes) {
    const { de, cru, ...campos } = p;
    let lead = null;
    try { lead = de ? await findLeadByPhone(de) : null; }
    catch (e) { console.warn('[wa-calls] permissao: lead nao resolvido:', e?.message); }

    await gravarPermissao(de, { ...campos, lead_id: lead?.id ?? null, cru });
    permissoesGravadas++;

    // A CADÊNCIA DE QUEM LIBEROU. Só quando autorizou (recusa não muda fila) e
    // só se o gestor configurou a cadência — sem config, isto não faz nada.
    if (campos.resposta === 'accept' && lead) {
      try {
        const m = await moverParaCadenciaDePermissao(lead);
        console.log(`[wa-calls] permissao de ${String(de).slice(-4)}: ${campos.status} — cadencia: ${m.movido ? `movido (${m.tarefas} atividades)` : m.motivo}`);
      } catch (e) { console.warn('[wa-calls] cadencia de permissao falhou:', e?.message); }
    } else {
      console.log(`[wa-calls] permissao de ${String(de).slice(-4)}: ${campos.resposta} (${campos.status})`);
    }
  }

  if (!eventos.length) {
    if (permissoesGravadas) {
      console.log(`[wa-calls] ${permissoesGravadas} permissao(oes) — campos: ${camposVistos.join(', ') || 'nenhum'}`);
      await pulsoPendente;
      return res.status(200).json({ ok: true, gravados: 0, permissoes: permissoesGravadas });
    }

    // ── MENSAGEM COMUM NÃO ENTRA AQUI ────────────────────────────────────────
    // Assinar `messages` (01/09, pra receber o `call_permission_reply`) fez esta
    // rota passar a receber TODA mensagem da empresa — centenas por dia. O
    // registro de "corpo estranho" abaixo copiava o payload INTEIRO em
    // qs_wa_calls, então cada conversa do comercial viraria uma linha numa
    // tabela de sinalização de chamada: a tabela cresceria sem teto e o texto
    // das conversas ficaria duplicado num lugar com outra regra de acesso.
    //
    // `messages` sem resposta de permissão é o caso NORMAL e esperado — quem
    // cuida de conversa é o wa-webhook. Sai calado.
    if (camposVistos.length && camposVistos.every((c) => ['messages', 'smb_message_echoes', 'history'].includes(c))) {
      await pulsoPendente;
      // 30/10: o banco não gravou alguma mensagem (lento/fora). Responder 200 faz
      // a Meta dar por entregue e a mensagem some (foi o que houve em 29/10). Com
      // 503 a Meta reenvia o MESMO corpo (backoff, até ~7 dias) — e regravar é
      // seguro: tudo é idempotente pelo wamid. Só neste ramo (sem ligação nem
      // permissão no corpo), pra nada de chamada ser reprocessado.
      if (mensagens?.pendentes > 0) {
        console.warn(`[wa-calls] ${mensagens.pendentes} mensagem(ns) não gravada(s) — 503 pra Meta reenviar`);
        return res.status(503).json({ ok: false, mensagens });
      }
      return res.status(200).json({ ok: true, gravados: 0, mensagens });
    }

    // Campo que não é `calls` nem `messages`: aí sim vale registrar o corpo, que
    // é como se descobre um formato novo em vez de descartar calado.
    console.warn(`[wa-calls] corpo sem evento — campos: ${camposVistos.join(', ') || 'nenhum'}`);
    try {
      await insert('qs_wa_calls', { payload: body, evento: 'desconhecido' }, { returning: false });
    } catch (e) { console.warn('[wa-calls] evento desconhecido nao gravado:', e?.message); }
    await pulsoPendente;
    return res.status(200).json({ ok: true, gravados: 0, motivo: 'sem-evento-de-chamada' });
  }

  let gravados = 0;
  for (const ev of eventos) {
    // O dono do telefone, quando existe. Chamada de número desconhecido NÃO é
    // descartada: `lead_id` fica nulo e a RLS deixa ver assim mesmo — esconder
    // até saber de quem é seria o mesmo que não atender.
    // De quem é o telefone do CLIENTE muda com a direção: na ligação que ele
    // faz, é o `de`; na que nós fazemos, é o `para` — e o `de` é a empresa.
    // Procurar sempre pelo `de` amarraria toda ligação de saída no lead errado
    // (ou em nenhum), e a RLS esconderia a chamada de quem a fez.
    const foneDoCliente = String(ev.direcao || '').toUpperCase() === 'BUSINESS_INITIATED'
      ? ev.para
      : ev.de;
    let leadId = null;
    try {
      if (foneDoCliente) leadId = (await findLeadByPhone(foneDoCliente))?.id ?? null;
    } catch (e) { console.warn('[wa-calls] lead nao resolvido:', e?.message); }

    try {
      await insert('qs_wa_calls', { ...ev, lead_id: leadId }, { returning: false });
      gravados++;
    } catch (e) {
      console.error('[wa-calls] evento nao gravado:', e?.message);
    }

    // ── A SEGUNDA FONTE DE PERMISSÃO: O CLIENTE LIGOU PRA GENTE ──────────────
    // Com `callback_permission_status: ENABLED` — que é como o número está
    // configurado — quem liga pra empresa autoriza a empresa a ligar de volta.
    // É a permissão MAIS BARATA que existe: ninguém precisou pedir nada, e o
    // lead que liga é justamente o mais quente da fila.
    //
    // Só no `connect` de propósito: o `terminate` da mesma chamada regravaria a
    // mesma linha com validade nova a cada evento, esticando a permissão sem
    // que a Meta tenha esticado nada.
    if (String(ev.direcao || '').toUpperCase() === 'USER_INITIATED'
        && String(ev.evento || '').toLowerCase() === 'connect'
        && foneDoCliente) {
      const p = permissaoPorLigacaoDoCliente(foneDoCliente);
      const { de, ...campos } = p;
      try { await gravarPermissao(de, { ...campos, lead_id: leadId }); }
      catch (e) { console.warn('[wa-calls] permissao por ligacao nao gravada:', e?.message); }
    }
  }

  console.log(`[wa-calls] ${gravados} evento(s) [${camposVistos.join(', ')}]: ${eventos.map((e) => e.evento || '?').join(', ')}`);
  // 200 sempre que a assinatura conferiu: webhook que recebe erro entra em
  // retentativa e a Meta pode suspender a inscrição. O que falhou está no log.
  await pulsoPendente;
  return res.status(200).json({ ok: true, gravados });
}

export default comSentry(handler);
