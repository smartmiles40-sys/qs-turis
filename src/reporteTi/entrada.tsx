// src/reporteTi/entrada.tsx
// Porta de entrada dos Reportes ao TI (09/12/2026). Leve: menus e App importam daqui.
//   #ti          → lista (admin: todos; os outros: os seus)
//   #ti/<id>     → um reporte aberto

export const ITEM_REPORTES_TI = "reportes-ti";

export const ehHashDoTi = () => /^#\/?ti(\/|\?|$)/.test(window.location.hash);

const CHAVE_VOLTA = "qs_ti_volta";

export function abrirReportesTi(id?: string) {
  try {
    if (!ehHashDoTi()) sessionStorage.setItem(CHAVE_VOLTA, window.location.hash);
  } catch { /* sem storage */ }
  window.location.hash = `#ti${id ? `/${id}` : ""}`;
}

export function voltarDosReportesTi() {
  let h = "";
  try { h = sessionStorage.getItem(CHAVE_VOLTA) ?? ""; } catch { /* nada */ }
  if (h && !/^#\/?ti(\/|\?|$)/.test(h)) { window.location.hash = h; return; }
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

export const ICONE_REPORTES_TI = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 9v4" /><path d="M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
  </svg>
);
