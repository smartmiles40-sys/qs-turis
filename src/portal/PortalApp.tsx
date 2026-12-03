// Portal do Viajante dentro do QS (03/12/2026): /amigo, /amigo/acesso, /lider,
// /inscricao e /primeiro-acesso. Público (sem login do Supabase): a identidade é
// CPF + senha conferidos no /api/portal. Carregado sob demanda pelo App.tsx.
import { lazy, Suspense, useEffect } from "react";
import { PortalRaiz } from "./ui";
import type { RotaPortal } from "./rota";
import "./portal.css";

const Amigo = lazy(() => import("./amigo/Amigo"));
const AcessoAmigo = lazy(() => import("./amigo/AcessoAmigo"));
const Lider = lazy(() => import("./lider/Lider"));
const Inscricao = lazy(() => import("./inscricao/Inscricao"));

const CABECA: Record<RotaPortal, { titulo: string; manifest: string | null; apple: string | null; descricao: string }> = {
  amigo: { titulo: "ExpedAmigo — Se Tu For, Eu Vou", manifest: "/portal/amigo.webmanifest", apple: "ExpedAmigo", descricao: "Roteiro dia a dia, vouchers, informações do destino e avisos. Acesse com seu CPF e senha." },
  acesso: { titulo: "ExpedAmigo — Se Tu For, Eu Vou", manifest: "/portal/amigo.webmanifest", apple: "ExpedAmigo", descricao: "Crie sua senha do Portal do Viajante." },
  lider: { titulo: "Área do Líder — Se Tu For, Eu Vou", manifest: "/portal/lider.webmanifest", apple: "Líder", descricao: "Expedições, passageiros, prontidão e documentos — na palma da mão, mesmo offline." },
  inscricao: { titulo: "Inscrição — Se Tu For, Eu Vou", manifest: null, apple: null, descricao: "Formulário de inscrição da expedição." },
};

function meta(nome: string, conteudo: string, attr: "name" | "property" = "name") {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${nome}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, nome);
    document.head.appendChild(el);
  }
  el.setAttribute("content", conteudo);
}

/** Troca título, manifest (atalho instalável abre direto no portal) e metas do iOS. */
function useCabeca(rota: RotaPortal) {
  useEffect(() => {
    const c = CABECA[rota];
    document.title = c.titulo;
    meta("description", c.descricao);
    meta("theme-color", "#09282b");
    const link = document.head.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (c.manifest) {
      if (link) link.href = c.manifest;
      else {
        const l = document.createElement("link");
        l.rel = "manifest";
        l.href = c.manifest;
        document.head.appendChild(l);
      }
    } else if (link) link.remove();
    if (c.apple) {
      meta("apple-mobile-web-app-capable", "yes");
      meta("mobile-web-app-capable", "yes");
      meta("apple-mobile-web-app-title", c.apple);
      meta("apple-mobile-web-app-status-bar-style", "black-translucent");
    }
    const icone = document.head.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (icone) icone.href = "/portal/icons/icon-192.png";
  }, [rota]);
}

export default function PortalApp({ rota }: { rota: RotaPortal | "primeiro-acesso" }) {
  // /primeiro-acesso no antigo era a troca de senha provisória dos FUNCIONÁRIOS
  // (login interno). No QS a equipe entra pelo login do QS; o viajante cai no /amigo.
  const r: RotaPortal = rota === "primeiro-acesso" ? "amigo" : rota;
  useEffect(() => {
    if (rota === "primeiro-acesso") window.history.replaceState(null, "", "/amigo");
  }, [rota]);
  // O portal tem o próprio claro/escuro e escala: desliga o tema e o zoom de 0.9 do QS
  // (index.html/index.css), senão "html.dark .bg-white" e o zoom vazam pra cá.
  useEffect(() => {
    const h = document.documentElement;
    h.classList.remove("dark");
    h.classList.add("portal-ativo");
    h.style.colorScheme = "light";
    h.style.setProperty("--qs-zoom", "1");
    h.style.setProperty("--qs-zoom-icone", "1");
  }, []);
  useCabeca(r);
  return (
    <PortalRaiz>
      <Suspense fallback={<div className="min-h-screen bg-[var(--portal-bg)]" />}>
        {r === "amigo" ? <Amigo /> : r === "acesso" ? <AcessoAmigo /> : r === "lider" ? <Lider /> : <Inscricao />}
      </Suspense>
    </PortalRaiz>
  );
}
