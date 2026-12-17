// src/kanban/entrada.ts
// -----------------------------------------------------------------------------
// Porta de entrada do Kanban (07/12/2026). Arquivo LEVE de propósito: os menus
// das áreas importam daqui só o item "Kanban" e o "abrir", sem baixar a tela
// (que vem sob demanda pelo App.tsx).
//
// Endereço:  #kanban                 → 1º funil do setor de quem abriu
//            #kanban/<funil_id>      → um funil (ex.: #kanban/bx-25)
//            …?de=rel&cartao=<uuid>  → de onde veio (pro "Voltar") e ficha aberta
// -----------------------------------------------------------------------------
import type { SetorKb } from "./tipos";

/** De qual área a pessoa abriu o Kanban (o "Voltar" leva pra lá). */
export type OrigemKanban = "sdr" | "closer" | "rel" | "fin" | "ops" | "mkt" | "stfv";

/** Id do item no menu das áreas. */
export const ITEM_KANBAN = "kanban";

export const ehHashDoKanban = () => /^#\/?kanban(\/|\?|$)/.test(window.location.hash);

const SETOR_DA_ORIGEM: Record<OrigemKanban, SetorKb> = {
  sdr: "comercial", closer: "comercial", rel: "relacionamento", fin: "financeiro", ops: "operacional", mkt: "marketing",
  stfv: "financeiro", // Financeiro - STFV (17/12): mesmos funis do setor Financeiro
};
export const setorDaOrigem = (o: OrigemKanban | null): SetorKb | null => (o ? SETOR_DA_ORIGEM[o] : null);

export function origemValida(v: string | null): OrigemKanban | null {
  return v && v in SETOR_DA_ORIGEM ? (v as OrigemKanban) : null;
}

/** Abre o Kanban vindo de uma área (abre no 1º funil do setor dela). */
export function abrirKanban(origem: OrigemKanban, funilId?: string) {
  window.location.hash = `#kanban${funilId ? `/${encodeURIComponent(funilId)}` : ""}?de=${origem}`;
}

/** Volta pra área de onde veio. O Comercial do SDR não tem endereço: limpa o hash. */
export function voltarDoKanban(origem: OrigemKanban | null) {
  const destino: Record<OrigemKanban, string> = { sdr: "", closer: "#closer", rel: "#rel", fin: "#fin", ops: "#ops", mkt: "#mkt", stfv: "#financeiro-stfv" };
  const h = origem ? destino[origem] : "";
  if (h) { window.location.hash = h; return; }
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Ícone do item no menu (colunas de um quadro). */
export const ICONE_KANBAN = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <rect x="3" y="3" width="5" height="18" rx="1" /><rect x="10" y="3" width="5" height="12" rx="1" /><rect x="17" y="3" width="4" height="8" rx="1" />
  </svg>
);
