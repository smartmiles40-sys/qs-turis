// api/_leadDonoBitrix.js
// -----------------------------------------------------------------------------
// 02/12 (Bruno: "Transferência deve mudar sim"). O banco (0449) carimba
// qs_leads.bitrix_dono_pendente_em quando o dono (SDR) do lead muda. Esta rodada
// (dentro do cron de 10 min de /api/leads-sem-card?acao=retentar) troca o
// ASSIGNED_BY_ID do card no Bitrix:
//   • só se o card ainda está na Pré-Vendas (funil 25) — no Comercial (funil 0)
//     o responsável é o closer e quem cuida é o espelho do cartão;
//   • SDR sem par no Bitrix (qs_settings.bitrix_usuarios / e-mail) → fica o
//     aviso em bitrix_dono_erro e sai da fila (não adianta tentar de novo);
//   • Bitrix fora do ar → continua na fila pra próxima rodada.
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';
import { bx, bitrixConfigurado, comentarNoNegocio, responsavelNoBitrix } from './_bitrixLead.js';

const LOTE = 30;
const FUNIL_PRE_VENDAS = '25';

async function fechar(leadId, erro = null) {
  await rest(`qs_leads?id=eq.${encodeURIComponent(leadId)}`, {
    method: 'PATCH', prefer: 'return=minimal',
    body: { bitrix_dono_pendente_em: null, bitrix_dono_erro: erro },
  });
}

/** Uma rodada. `seco` = só conta a fila, sem mexer em nada. */
export async function rodadaDonoNoBitrix({ seco = false } = {}) {
  const fila = await rest(
    `qs_leads?select=id,bitrix_id,owner_id,owner:qs_users!qs_leads_owner_id_fkey(name)` +
    `&bitrix_dono_pendente_em=not.is.null&order=bitrix_dono_pendente_em.asc&limit=${LOTE}`,
  ) || [];
  const r = { fila: fila.length, trocados: 0, ja_certo: 0, fora_da_pre_vendas: 0, sem_par: 0, falhas: 0 };
  if (seco || !fila.length || !bitrixConfigurado()) return r;

  for (const l of fila) {
    try {
      const dealId = Number(l.bitrix_id);
      if (!dealId || !l.owner_id) { await fechar(l.id); continue; }
      const deal = await bx('crm.deal.get', { id: dealId }, 6_000);
      if (!deal) { await fechar(l.id, 'Card não encontrado no Bitrix.'); r.falhas++; continue; }
      if (String(deal.CATEGORY_ID ?? '') !== FUNIL_PRE_VENDAS) { await fechar(l.id); r.fora_da_pre_vendas++; continue; }
      const alvo = await responsavelNoBitrix(l.owner_id);
      const nome = (Array.isArray(l.owner) ? l.owner[0] : l.owner)?.name || 'o novo SDR';
      if (!alvo) {
        await fechar(l.id, `${nome} não tem usuário casado no Bitrix (mesmo e-mail ou lista qs_settings.bitrix_usuarios). O responsável lá não mudou.`);
        r.sem_par++; continue;
      }
      if (String(deal.ASSIGNED_BY_ID ?? '') === String(alvo)) { await fechar(l.id); r.ja_certo++; continue; }
      await bx('crm.deal.update', { id: dealId, fields: { ASSIGNED_BY_ID: Number(alvo) }, params: { REGISTER_SONET_EVENT: 'Y' } }, 6_000);
      await comentarNoNegocio(dealId, `👤 QS Turis: lead transferido — o responsável agora é ${nome}.`, 6_000).catch(() => {});
      await fechar(l.id);
      r.trocados++;
    } catch (e) {
      // Fica na fila (bitrix_dono_pendente_em continua): a próxima rodada tenta de novo.
      r.falhas++;
      await rest(`qs_leads?id=eq.${encodeURIComponent(l.id)}`, {
        method: 'PATCH', prefer: 'return=minimal',
        body: { bitrix_dono_erro: `Bitrix recusou a troca: ${String(e?.message || e).slice(0, 200)}` },
      }).catch(() => {});
    }
  }
  return r;
}
