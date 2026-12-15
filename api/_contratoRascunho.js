// api/_contratoRascunho.js
// -----------------------------------------------------------------------------
// RASCUNHO DO CONTRATO (0526, 15/12): o que foi digitado na tela do contrato e
// ainda não foi enviado. Um por contrato (cartão OU venda sem cartão; com
// venda_pessoa_id = o daquela pessoa). Não manda nada e não mexe em etapa.
//
// Banco sem a 0526 → `ligado: false`: a tela esconde o botão e o contrato segue
// como antes. Qualquer OUTRO erro sobe: melhor falhar do que mandar o contrato
// ignorando calado o que a pessoa salvou.
// -----------------------------------------------------------------------------
import { rest } from './_supabaseAdmin.js';
import { CAMPOS, LONGOS, filtroDosContratosDoDono, normalizarCampos } from './_contrato.js';

const TABELA = 'qs_contrato_rascunhos';
const semTabela = (e) => e?.status === 404 || /qs_contrato_rascunhos.*(does not exist|schema cache)|(find the table).*qs_contrato_rascunhos/i.test(String(e?.message || ''));

/** Só os campos do contrato, como foram digitados (rascunho pode estar incompleto). */
export function camposDoRascunho(entrada) {
  const c = {};
  for (const k of CAMPOS) c[k] = String(entrada?.[k] ?? '').slice(0, LONGOS[k] || 300);
  c.tipo = c.tipo === 'expedicao' ? 'expedicao' : 'pacote';
  return c;
}

/**
 * Rascunho + sugestão de agora → os campos da tela.
 *   • o que a pessoa mudou à mão fica como ela deixou;
 *   • o que ela NÃO mudou acompanha a venda/cadastro (valor novo, data de hoje);
 *     se a fonte sumiu (Bitrix fora do ar), fica o que estava no rascunho;
 *   • conflitos = ela mudou à mão E a venda/cadastro mudou depois (pra conferir).
 */
export function aplicarRascunho(sugestaoAgora, rascunho) {
  const agora = camposDoRascunho(sugestaoAgora);
  const dela = camposDoRascunho(rascunho?.campos);
  const antes = camposDoRascunho(rascunho?.sugestao);
  const [nAgora, nDela, nAntes] = [agora, dela, antes].map(normalizarCampos);
  const campos = {};
  const conflitos = [];
  for (const k of CAMPOS) {
    const mudouAMao = dela[k] !== antes[k];
    campos[k] = mudouAMao || !agora[k] ? dela[k] : agora[k];
    // A data da venda sugerida é sempre "hoje": mudar sozinha não é novidade.
    if (k !== 'data_venda' && mudouAMao && nAgora[k] && nAgora[k] !== nAntes[k] && nAgora[k] !== nDela[k]) conflitos.push(k);
  }
  return { campos, conflitos };
}

/** Os rascunhos do cartão/venda: { ligado, de(vendaPessoaId) }. */
export async function lerRascunhos(n) {
  let linhas;
  try {
    linhas = (await rest(`${TABELA}?select=venda_pessoa_id,campos,sugestao,salvo_em,salvo_por&${filtroDosContratosDoDono(n)}&limit=200`)) || [];
  } catch (e) {
    if (!semTabela(e)) throw e;
    return { ligado: false, de: () => null };
  }
  return { ligado: true, de: (vp) => linhas.find((r) => (r.venda_pessoa_id || null) === (vp || null)) || null };
}

const nomeDe = async (id) => (id ? (await rest(`qs_users?select=name&id=eq.${id}&limit=1`).catch(() => null))?.[0]?.name || null : null);

/** O que a prévia devolve pra tela (null = não tem rascunho). */
export async function rascunhoParaTela(r, sugestaoAgora) {
  if (!r) return null;
  return { ...aplicarRascunho(sugestaoAgora, r), salvoEm: r.salvo_em, salvoPor: await nomeDe(r.salvo_por) };
}

export async function salvarRascunho({ n, vendaPessoaId = null, campos, sugestao, userId }) {
  const salvoEm = new Date().toISOString();
  try {
    await rest(`${TABELA}?on_conflict=chave`, {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        ...(n.id ? { negocio_id: n.id } : { venda_id: n.venda_id }), venda_pessoa_id: vendaPessoaId,
        campos: camposDoRascunho(campos), sugestao: camposDoRascunho(sugestao), salvo_por: userId, salvo_em: salvoEm,
      },
    });
  } catch (e) {
    if (!semTabela(e)) throw e;
    return { status: 409, body: { error: 'O rascunho do contrato ainda não está ligado no banco (falta aplicar a 0526).' } };
  }
  return { status: 200, body: { ok: true, salvoEm } };
}

/** Apaga o rascunho DESTE contrato (cartão/venda + pessoa). Sem tabela = nada a apagar. */
export async function apagarRascunho(n, vendaPessoaId = null) {
  const vp = vendaPessoaId ? `venda_pessoa_id=eq.${vendaPessoaId}` : 'venda_pessoa_id=is.null';
  try {
    await rest(`${TABELA}?${filtroDosContratosDoDono(n)}&${vp}`, { method: 'DELETE', prefer: 'return=minimal' });
  } catch (e) {
    if (!semTabela(e)) throw e;
  }
}
