// src/rh/entrada.ts
// Porta de entrada do RH (22/12/2026, Everton): "inclui um menu de RH… pelo menos
// já deixa o nome". Área em estruturação: por enquanto só a página com o que
// vamos desenhar. Leve: o AppShell e o App importam daqui.
//   #rh → página do RH (só administrador por enquanto)

export const ehHashDoRh = () => /^#\/?rh(\/|\?|$)/.test(window.location.hash);

const CHAVE_VOLTA = "qs_rh_volta";

export function abrirRh() {
  try { if (!ehHashDoRh()) sessionStorage.setItem(CHAVE_VOLTA, window.location.hash); } catch { /* sem storage */ }
  window.location.hash = "#rh";
}

export function voltarDoRh() {
  let h = "";
  try { h = sessionStorage.getItem(CHAVE_VOLTA) ?? ""; } catch { /* nada */ }
  if (h && !/^#\/?rh(\/|\?|$)/.test(h)) { window.location.hash = h; return; }
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
