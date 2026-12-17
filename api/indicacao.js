// api/indicacao.js
// -----------------------------------------------------------------------------
// INDICAÇÃO DE CLIENTE (17/12/2026). POST, com a sessão do usuário:
//   { acao:'criar', quem:{ lead_id | cliente_id }, nome, telefone, observacao }
//      o cliente indicou alguém → lead novo, QUENTE, no rodízio dos SDRs.
//   { acao:'quem_indicou', lead_id, quem:{ lead_id?, cliente_id? }, nome }
//      o lead contou quem o indicou.
//   { acao:'encaminhar', conversa_id, quem?, quem_nome, nome, observacao }
//      a pessoa indicada escreveu pro WhatsApp do Relacionamento → vai pros SDRs.
//      O telefone sai da conversa, nunca da tela.
// Passa pelo createInboundLead: mesmo rodízio, carteira, cadência e card do
// Bitrix de qualquer lead novo. Roda no servidor porque o Relacionamento não
// enxerga leads (RLS) e o SDR não enxerga os leads dos outros.
// -----------------------------------------------------------------------------
import { rest, insert } from './_supabaseAdmin.js';
import { getSupabaseUserId, assertCanAccessLead, waKey } from './_wa.js';
import { createInboundLead, normPhone } from './_leads.js';
import { comentarNoNegocio } from './_bitrixLead.js';
import { FONTE_INDICACAO, podeRegistrar, podeNaFicha, oQueFazer, jaTemIndicacao } from './_indicacaoRegras.js';
import { comSentry } from './_sentry.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLS = 'id,full_name,phone,status,owner_id,bitrix_id,lead_score,cliente_id,indicado_por_nome,indicado_por_lead_id,indicado_por_cliente_id';
const um = async (caminho) => (await rest(`${caminho}&limit=1`))?.[0] ?? null;
const limpar = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const id = (v) => (UUID.test(String(v ?? '')) ? String(v) : null);

/** Quem indicou, dos dois lados: lead e ficha (um acha o outro). */
async function resolverQuem(quem) {
  const leadId = id(quem?.lead_id);
  const clienteId = id(quem?.cliente_id);
  if (leadId) {
    const l = await um(`qs_leads?select=id,full_name,phone,cliente_id&id=eq.${leadId}`);
    return l ? { lead_id: l.id, cliente_id: l.cliente_id ?? null, nome: l.full_name, phone: l.phone } : null;
  }
  if (clienteId) {
    const c = await um(`rel_clientes?select=id,nome,telefone&id=eq.${clienteId}`);
    if (!c) return null;
    const l = await um(`qs_leads?select=id&cliente_id=eq.${clienteId}&order=created_at.desc`);
    return { lead_id: l?.id ?? null, cliente_id: c.id, nome: c.nome, phone: c.telefone };
  }
  return null;
}

/** Já comprou ou viajou com a gente: cliente da casa fica com o Relacionamento (Bruno, 27/10). */
async function jaViajaComAGente(clienteId) {
  const ativa = 'status=eq.ativa&mesclada_em_id=is.null';
  if (await um(`rel_viagens?select=id&cliente_id=eq.${clienteId}&${ativa}`)) return true;
  const ids = ((await rest(`rel_viagem_passageiros?select=viagem_id&cliente_id=eq.${clienteId}&limit=50`)) ?? []).map((p) => p.viagem_id);
  return ids.length > 0 && Boolean(await um(`rel_viagens?select=id&id=in.(${ids.join(',')})&${ativa}`));
}

async function leadsDoTelefone(phone) {
  const chave = waKey(phone);
  if (!chave) return [];
  const r = await rest(`qs_leads?select=${COLS}&phone=ilike.*${encodeURIComponent(chave.slice(-8))}*&order=created_at.desc&limit=30`);
  return (r ?? []).filter((l) => waKey(l.phone) === chave);
}

const nota = (leadId, autor, body) => insert('qs_notes', { lead_id: leadId, author_id: autor, body, tags: ['indicacao'] }, { returning: false })
  .catch((e) => console.warn('[indicacao] nota:', e?.message));
const comentar = (dealId, texto) => (dealId ? Promise.resolve(comentarNoNegocio(dealId, texto)).catch(() => null) : null);
const mudarLead = (leadId, body) => rest(`qs_leads?id=eq.${leadId}`, { method: 'PATCH', body, prefer: 'return=minimal' });

async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Use POST' }); }
  const userId = await getSupabaseUserId(req.headers.authorization);
  if (!userId) return res.status(401).json({ error: 'Sua sessão venceu. Entre de novo no QS.' });
  const user = await um(`qs_users?select=id,name,role,setores,is_active&id=eq.${encodeURIComponent(userId)}`);
  if (!podeRegistrar(user)) return res.status(403).json({ error: 'Seu acesso não permite registrar indicação.' });

  let b = req.body || {};
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } }

  try {
    // Sem a 0535 nada é criado: lead sem o nome de quem indicou seria indicação perdida.
    try { await rest('qs_leads?select=indicado_por_cliente_id&limit=1'); } catch {
      return res.status(503).json({ error: 'Falta rodar o SQL 0535 (indicação) no Supabase do QS.' });
    }
    const carimbo = (q, nome) => ({
      indicado_por_lead_id: q?.lead_id ?? null, indicado_por_cliente_id: q?.cliente_id ?? null,
      indicado_por_nome: nome, indicado_em: new Date().toISOString(), indicado_registrado_por: user.id,
    });

    if (b.acao === 'quem_indicou') {
      const leadId = id(b.lead_id);
      if (!leadId) return res.status(400).json({ error: 'Qual lead?' });
      const acesso = await assertCanAccessLead(userId, leadId);
      if (!acesso.ok) return res.status(403).json({ error: 'Você não tem acesso a este lead.' });
      const quem = await resolverQuem(b.quem);
      const nome = limpar(quem?.nome || b.nome, 120);
      if (nome.length < 2) return res.status(400).json({ error: 'Escreva o nome de quem indicou.' });
      const lead = await um(`qs_leads?select=${COLS}&id=eq.${leadId}`);
      if (quem && (quem.lead_id === leadId || (quem.cliente_id && quem.cliente_id === lead.cliente_id))) {
        return res.status(400).json({ error: 'A pessoa não pode indicar a si mesma.' });
      }
      const aberto = ['nao_iniciado', 'em_prospeccao'].includes(lead.status);
      await mudarLead(leadId, { ...carimbo(quem, nome), ...(aberto ? { lead_score: 'Quente' } : {}) });
      const antes = lead.indicado_por_nome && lead.indicado_por_nome !== nome ? ` (antes: ${lead.indicado_por_nome})` : '';
      await Promise.all([nota(leadId, user.id, `🤝 Indicação de ${nome}${antes}.`), comentar(lead.bitrix_id, `🤝 Indicação de ${nome}.`)]);
      return res.status(200).json({ ok: true, nome, quente: aberto });
    }

    if (b.acao === 'criar' || b.acao === 'encaminhar') {
      let conversa = null;
      if (b.acao === 'encaminhar') {
        if (!podeNaFicha(user)) return res.status(403).json({ error: 'Seu acesso não permite enviar esta conversa para os SDRs.' });
        const cid = id(b.conversa_id);
        conversa = cid ? await um(`rel_wa_conversas?select=id,telefone,nome_contato,cliente_id,setor&id=eq.${cid}`) : null;
        if (!conversa) return res.status(400).json({ error: 'Não achei esta conversa.' });
        if (conversa.setor === 'financeiro') return res.status(400).json({ error: 'Esta conversa está com o Financeiro. Peça para devolverem ao Relacionamento antes.' });
        if (conversa.cliente_id && await jaViajaComAGente(conversa.cliente_id)) {
          return res.status(409).json({ error: 'Esta pessoa já é cliente, com viagem comprada. Cliente da casa fica com o Relacionamento: use o Pipeline de vendas.' });
        }
      } else if (id(b.quem?.lead_id)) {
        const acesso = await assertCanAccessLead(userId, id(b.quem.lead_id));
        if (!acesso.ok) return res.status(403).json({ error: 'Você não tem acesso a esta conversa.' });
      } else if (!podeNaFicha(user)) return res.status(403).json({ error: 'Seu acesso não permite registrar indicação por esta ficha.' });
      const quem = await resolverQuem(b.quem);
      if (!quem && !conversa) return res.status(400).json({ error: 'Não achei quem está indicando.' });
      const por = limpar(quem?.nome || (conversa && b.quem_nome), 120) || (conversa ? '' : 'cliente');
      if (por.length < 2) return res.status(400).json({ error: 'Escreva o nome de quem indicou.' });
      const nome = limpar(b.nome, 120);
      const phone = normPhone(conversa ? conversa.telefone : b.telefone);
      const obs = limpar(b.observacao, 500);
      if (nome.length < 2) return res.status(400).json({ error: 'Escreva o nome de quem foi indicado.' });
      if (!phone || phone.length < 10 || phone.length > 15) {
        return res.status(400).json({ error: conversa ? 'Esta conversa não tem um número identificado, então não dá para criar o lead.' : 'Confira o WhatsApp: precisa do DDD e do número.' });
      }
      if (conversa && quem?.cliente_id && quem.cliente_id === conversa.cliente_id) return res.status(400).json({ error: 'A pessoa não pode indicar a si mesma.' });
      if (quem?.phone && waKey(quem.phone) === waKey(phone)) return res.status(400).json({ error: conversa ? 'Quem indicou tem o mesmo telefone desta conversa. Escolha outra pessoa.' : 'Este é o telefone de quem está indicando. Coloque o da pessoa indicada.' });

      const texto = `🤝 Indicação de ${por}.${conversa ? '\nEscreveu para o WhatsApp do Relacionamento, que passou para os SDRs.' : ''}${obs ? `\nObservação: ${obs}` : ''}\nRegistrada por ${limpar(user.name, 80) || 'equipe'}.`;
      let plano = oQueFazer(await leadsDoTelefone(phone));
      let lead = plano.lead;
      if (plano.acao === 'criar') {
        const r = await createInboundLead(
          { full_name: nome, first_name: nome.split(' ')[0], last_name: nome.split(' ').slice(1).join(' ') || null,
            phone, segment: FONTE_INDICACAO, source: 'manual', lead_score: 'Quente' },
          { indicacao: { ...carimbo(quem, por), ...(conversa?.cliente_id ? { cliente_id: conversa.cliente_id } : {}) } },
        );
        lead = r.lead;
        if (r.deduped) plano = { ...oQueFazer([lead]), lead };  // dois cliques ao mesmo tempo
      }
      const novo = plano.acao === 'criar';
      const outra = !novo && jaTemIndicacao(lead) ? lead.indicado_por_nome || 'outra pessoa' : null;
      if (!novo) {
        await mudarLead(lead.id, { ...(outra ? {} : carimbo(quem, por)), ...(plano.acao === 'aproveitar' ? { lead_score: 'Quente' } : {}) });
      }
      await Promise.all([nota(lead.id, user.id, texto), comentar(lead.bitrix_id, texto)]);
      const dono = lead.owner_id ? await um(`qs_users?select=name&id=eq.${lead.owner_id}`).catch(() => null) : null;
      return res.status(200).json({
        ok: true, lead_id: lead.id, novo, situacao: plano.acao, sdr: dono?.name ?? null,
        ja_indicado_por: outra, sem_card: novo && !lead.bitrix_id,
      });
    }
    return res.status(400).json({ error: 'Ação desconhecida.' });
  } catch (e) {
    console.error('[indicacao]', e?.message);
    return res.status(500).json({ error: 'Não consegui salvar a indicação. Tente de novo.' });
  }
}
export default comSentry(handler);
