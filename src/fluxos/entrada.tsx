// src/fluxos/entrada.tsx
// -----------------------------------------------------------------------------
// Porta de entrada dos Fluxos do QS (09/12/2026). Arquivo LEVE: os menus das
// áreas importam daqui só o item e o "abrir"; a tela vem sob demanda (App.tsx).
//
// Endereço:  #fluxos                 → visão geral
//            #fluxos/<setor>         → um setor
//            #fluxos/<setor>/<etapa> → etapa aberta (dá pra mandar o link)
// -----------------------------------------------------------------------------

import { ICONE_REPORTES_TI, ITEM_REPORTES_TI, abrirReportesTi } from "@/reporteTi/entrada";
import { ICONE_EMAIL, ITEM_EMAIL, abrirEmail } from "@/email/entrada";

export const ITEM_FLUXOS = "fluxos";

export const ehHashDosFluxos = () => /^#\/?fluxos(\/|\?|$)/.test(window.location.hash);

const CHAVE_VOLTA = "qs_fluxos_volta";

/** Abre os Fluxos lembrando de onde a pessoa veio (o "Voltar" leva pra lá). */
export function abrirFluxos(setor?: string) {
  try {
    if (!ehHashDosFluxos()) sessionStorage.setItem(CHAVE_VOLTA, window.location.hash);
  } catch { /* sem storage: volta pro início */ }
  window.location.hash = `#fluxos${setor ? `/${setor}` : ""}`;
}

export function voltarDosFluxos() {
  let h = "";
  try { h = sessionStorage.getItem(CHAVE_VOLTA) ?? ""; } catch { /* nada */ }
  if (h && !/^#\/?fluxos/.test(h)) { window.location.hash = h; return; }
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Ícone do item no menu (caixas ligadas por seta). */
export const ICONE_FLUXOS = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="3" width="7" height="5" rx="1" /><rect x="14" y="16" width="7" height="5" rx="1" /><path d="M6.5 8v4.5a2 2 0 0 0 2 2h9v1.5" />
  </svg>
);

/** O item pronto pro menu ("Como funciona" → "Fluxos do QS"). */
export const GRUPO_FLUXOS = { label: "Como funciona", items: [
  { id: ITEM_FLUXOS, label: "Fluxos do Agente Pro", icon: ICONE_FLUXOS },
  // Reportes ao TI (09/12/2026): o que foi reportado pelo botão direito e a situação.
  { id: ITEM_REPORTES_TI, label: "Pipeline de Tecnologia", icon: ICONE_REPORTES_TI },
  // Caixa de e-mail (18/12/2026): o e-mail de cada um, em #email. Fica aqui porque este
  // grupo já aparece no menu de TODAS as áreas.
  { id: ITEM_EMAIL, label: "Meu e-mail", icon: ICONE_EMAIL },
] };

/** Os itens do grupo "Como funciona": devolve true se tratou o clique. */
export function abrirItemComoFunciona(id: string): boolean {
  if (id === ITEM_FLUXOS) { abrirFluxos(); return true; }
  if (id === ITEM_REPORTES_TI) { abrirReportesTi(); return true; }
  if (id === ITEM_EMAIL) { abrirEmail(); return true; }
  return false;
}
