// api/_etapaRealizada.js
// -----------------------------------------------------------------------------
// 02/12 (Bruno): reunião REALIZADA de EXPEDIÇÃO vai pra "Em Negociação"; o resto
// (pacote, aéreo, outros…) vai pra "Em cotação". A MESMA regra está no gatilho do
// banco (0448, qs_meetings_cria_negocio) — se mudar aqui, mudar lá.
// "69" = opção "Expedições" do campo "Tipo de venda" (UF_CRM_1743296167520).
// -----------------------------------------------------------------------------
export const TIPO_VENDA_EXPEDICAO = '69';

/** A reunião é de expedição? Aceita a linha de qs_meetings (ou parte dela). */
export function reuniaoEhExpedicao(m = {}) {
  // 0450: o tipo que o closer marcou no desfecho manda (cliente trocou de produto).
  const tipo = String(m.venda_tipo ?? '').trim();
  if (tipo) return tipo === TIPO_VENDA_EXPEDICAO;
  return String(m.produto ?? '') === 'expedicao' || !!m.expedicao_id;
}
