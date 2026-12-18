// src/closer/estilo.ts
// Estilo da Área do Closer (era um const dentro do CloserApp). Separado em 18/12/2026
// pro Kanban abrir o painel da venda (NegocioPainel) com a mesma cara, sem baixar a área inteira.
import { REL_CSS } from "@/rel/ui";

/** Cor do Closer: violeta (#6D28D9 com texto branco = 7:1, WCAG AA). */
export const CLOSER_CSS = `${REL_CSS}
:root { --rel: #6D28D9; --rel-hover: #5B21B6; --rel-ink: #5B21B6; --rel-soft: #F1EBFD; --closer: #6D28D9; }
html.dark { --rel-ink: #C4B5FD; --rel-soft: rgba(167, 139, 250, .16); }
.rel-input:focus, .rel-input:focus-visible { box-shadow: 0 0 0 3px rgba(109, 40, 217, .25); }
/* Celular (04/11): o botão do WhatsApp e a bolinha de avisos ficam por cima do
   fim da tela ("Anotar", "Salvar" do cartão). Folga no fim da rolagem; fora o
   WhatsApp, que cuida da própria altura. Só abaixo de 768 px. */
@media (max-width: 767px) {
  .qs-area-conteudo:not(:has(.qs-closer-wa)) { padding-bottom: calc(150px + env(safe-area-inset-bottom)); }
}
`;
