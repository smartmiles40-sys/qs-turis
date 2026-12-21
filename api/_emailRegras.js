// api/_emailRegras.js — regras puras da caixa de e-mail (testáveis sem rede).

export const HOST_PADRAO = 'mail.agenciasetuforeuvou.com';
export const LIMITE_PRIMEIRA_LEITURA = 150;   // 1ª vez: só os mais recentes de cada pasta
export const LIMITE_ANEXOS_BYTES = 3 * 1024 * 1024;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export const limpo = (v) => String(v ?? '').trim();
export const emailValido = (v) => EMAIL.test(limpo(v));

/** Lista de endereços vinda da tela: só os válidos, sem repetir, no máximo 50. */
export function enderecos(lista) {
  const vistos = new Set();
  const saida = [];
  for (const bruto of Array.isArray(lista) ? lista : [lista]) {
    for (const parte of String(bruto ?? '').split(/[,;]/)) {
      const e = limpo(parte).toLowerCase();
      if (emailValido(e) && !vistos.has(e)) { vistos.add(e); saida.push(e); }
    }
  }
  return saida.slice(0, 50);
}

/** Acha as pastas Entrada/Enviados/Lixeira na lista do servidor (IMAP LIST). */
export function acharPastas(lista) {
  const itens = Array.isArray(lista) ? lista : [];
  const porUso = (uso) => itens.find((p) => p.specialUse === uso)?.path;
  const porNome = (nomes) => itens.find((p) => nomes.includes(String(p.path).toLowerCase()))?.path;
  return {
    entrada: 'INBOX',
    enviados: porUso('\\Sent') || porNome(['inbox.sent', 'sent', 'inbox.sent items', 'sent items', 'enviados', 'inbox.enviados']) || null,
    lixeira: porUso('\\Trash') || porNome(['inbox.trash', 'trash', 'lixeira', 'inbox.lixeira', 'deleted items']) || null,
  };
}

/** UIDs ainda não lidos pelo QS. O IMAP devolve o último mesmo quando "N:*" passa do fim. */
export function uidsNovos(uids, ultimo) {
  return [...new Set(uids.map(Number))].filter((u) => u > Number(ultimo || 0)).sort((a, b) => a - b);
}

/** 1ª leitura: fica só com os mais recentes. */
export function recorteInicial(uids, ultimo) {
  return Number(ultimo || 0) === 0 ? uids.slice(-LIMITE_PRIMEIRA_LEITURA) : uids;
}

export const pessoa = (a) => ({ nome: limpo(a?.name).slice(0, 200), email: limpo(a?.address).toLowerCase().slice(0, 320) });
export const pessoas = (campo) => (campo?.value ?? []).map(pessoa).filter((p) => p.email);

export function trecho(texto) {
  return limpo(String(texto ?? '').replace(/\s+/g, ' ')).slice(0, 200);
}

/** "Re: " sem repetir. */
export function assuntoResposta(assunto, prefixo = 'Re:') {
  const a = limpo(assunto);
  return new RegExp(`^${prefixo.replace(':', '')}\\s*:`, 'i').test(a) ? a : `${prefixo} ${a}`.trim();
}

/** Mensagem de erro do servidor de e-mail em palavras simples. */
export function erroAmigavel(e) {
  const t = String(e?.responseText || e?.response || e?.message || '');
  if (/auth|credential|invalid|LOGIN|535/i.test(t)) return 'A TurboCloud recusou o e-mail ou a senha. Use a senha do e-mail (não a do painel).';
  if (/timeout|ETIMEDOUT|ECONNREFUSED|ENOTFOUND/i.test(t)) return 'Não deu para falar com o servidor de e-mail agora. Tente de novo em instantes.';
  return `O servidor de e-mail respondeu com erro: ${t.slice(0, 160)}`;
}

export const ehErroDeSenha = (e) => /auth|credential|invalid|LOGIN|535/i.test(String(e?.responseText || e?.response || e?.message || ''));
