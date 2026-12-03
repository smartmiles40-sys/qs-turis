// src/bolinha/BaixarBolinha.tsx
// -----------------------------------------------------------------------------
// 03/12 (Bruno): botão "Baixar a Bolinha" pra todo mundo logado (rodapé do menu
// lateral, junto do sino de Notificações — AppShell). Baixa o instalador do app
// do Windows (desktop/, publicado nas Releases do GitHub) e mostra os 3 passos.
//
// O link é o "latest" das Releases: toda versão nova publicada (npm run release
// em desktop/ + publicar a release) leva junto uma cópia com este nome fixo, e o
// botão continua certo sem mexer aqui. Não aparece dentro da própria bolinha
// (?bolinha=1) nem no celular (o app é só pra Windows).
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";

export const LINK_INSTALADOR_BOLINHA =
  "https://github.com/smartmiles40-sys/qs-turis/releases/latest/download/Bolinha-do-QS-Setup.exe";

function podeMostrar(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get("bolinha") === "1") return false;
    return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  } catch { return false; }
}

const ICONE = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="9" /><path d="M12 7.5v7" /><path d="M8.8 11.8 12 15l3.2-3.2" />
  </svg>
);

export default function BotaoBaixarBolinha() {
  const [aberto, setAberto] = useState(false);
  const [mostrar] = useState(podeMostrar);

  useEffect(() => {
    if (!aberto) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [aberto]);

  if (!mostrar) return null;

  return (
    <>
      <button type="button" className="qs-nav" onClick={() => setAberto(true)}
        title="Instalar a Bolinha do QS no computador (Windows): atalhos e avisos por cima de todas as janelas">
        {ICONE}<span className="qs-nav__label">Baixar a Bolinha</span>
        <span className="qs-nav__n">Windows</span>
      </button>
      {aberto && (
        <div role="dialog" aria-modal="true" aria-label="Baixar a Bolinha do QS"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4"
          style={{ background: "rgba(15,23,42,.45)" }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) setAberto(false); }}>
          <div className="rounded-xl shadow-xl border w-full" style={{ maxWidth: 440, background: "var(--card)", borderColor: "var(--line)", color: "var(--ink)" }}>
            <div className="flex items-center gap-2 px-5 py-4 border-b" style={{ borderColor: "var(--line)" }}>
              <span className="text-[15px] font-bold flex-1">Bolinha do QS no computador</span>
              <button type="button" onClick={() => setAberto(false)} aria-label="Fechar" className="text-[18px] leading-none px-1" style={{ color: "var(--ink2)" }}>×</button>
            </div>
            <div className="px-5 py-4 flex flex-col gap-4 text-[13px]" style={{ color: "var(--ink2)" }}>
              <p>Uma bolinha que fica por cima de todas as janelas do Windows, com os atalhos e os avisos do QS. Instala uma vez e se atualiza sozinha.</p>
              <a href={LINK_INSTALADOR_BOLINHA} download
                className="inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-[14px] font-semibold text-white"
                style={{ background: "var(--accent, #2563EB)" }}>
                {ICONE}Baixar o instalador (Windows)
              </a>
              <ol className="flex flex-col gap-2 list-decimal pl-5">
                <li>Abra o arquivo baixado <b>Bolinha-do-QS-Setup.exe</b> (dois cliques).</li>
                <li>O Windows vai avisar <b>"O Windows protegeu o computador"</b> (editor desconhecido): clique em <b>Mais informações</b>.</li>
                <li>Clique em <b>Executar assim mesmo</b>. Pronto: a bolinha aparece no canto da tela. Entre com o seu login do QS uma vez e ela guarda.</li>
              </ol>
              <p className="text-[12px]" style={{ color: "var(--muted)" }}>O aviso aparece porque o instalador não tem certificado digital pago. É esperado.</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
