// src/email/entrada.tsx
// Porta de entrada da Caixa de e-mail (18/12/2026). Leve: menus e App importam daqui.
//   #email  → caixa de e-mail da pessoa logada (cada um vê só o próprio)

import { useSyncExternalStore } from "react";

export const ITEM_EMAIL = "email";

export const ehHashDoEmail = () => /^#\/?email(\/|\?|$)/.test(window.location.hash);

const CHAVE_VOLTA = "qs_email_volta";

// Aberta pelo menu (18/12, pedido do usuário): o e-mail entra no lugar das telas,
// DENTRO da casca (menu lateral continua), sem trocar o endereço nem o setor.
// Clicar em qualquer outro item do menu fecha. #email direto continua em tela cheia.
let aberto = false;
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((f) => f());

export function abrirEmail() {
  if (!aberto) { aberto = true; avisar(); }
}

export function fecharEmail() {
  if (aberto) { aberto = false; avisar(); }
}

export function useEmailAberto(): boolean {
  return useSyncExternalStore((cb) => { ouvintes.add(cb); return () => { ouvintes.delete(cb); }; }, () => aberto);
}

export function voltarDoEmail() {
  if (aberto) { fecharEmail(); return; }
  let h = "";
  try { h = sessionStorage.getItem(CHAVE_VOLTA) ?? ""; } catch { /* nada */ }
  if (h && !/^#\/?email(\/|\?|$)/.test(h)) { window.location.hash = h; return; }
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Ícone do item no menu (envelope). */
export const ICONE_EMAIL = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" />
  </svg>
);
