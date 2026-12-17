// src/fin-stfv/acesso.ts
// -----------------------------------------------------------------------------
// FINANCEIRO - STFV (Everton, 10/12/2026): área financeira da empresa, só do dono.
// Endereço #financeiro-stfv, aberto pelo seletor de setor.
//
// Quem pode abrir: e-mail de login na lista abaixo. A lista guarda só o SHA-256
// do e-mail (o repositório é público — e-mail em texto aberto não entra aqui).
// Isto só esconde o menu/tela. Quando a área tiver dados, a trava de verdade é
// o banco próprio dela (login e RLS lá), não este arquivo.
// -----------------------------------------------------------------------------
import { useEffect, useState } from "react";

const PERMITIDOS = new Set<string>([
  "1ad916fc0eb70479b03ec8347d1c0b22de0e25237e4c80ff2ebd3bf64fac977b", // contas a receber (papel "receber": só recebimentos, travado no banco)
  "c19debc13b2035a0cd22d59f87db4bb5195e2393048c9cad99f9081302e404d6", // financeiro (Milena)
  "d1a11cd24108c386f7382bba1420302a3749935979ed10d90a89b6ae6fe912aa",
  "dba47911bf99a42d50309ee94ce13f503b4f2e918d4441f36a7b780989c5eda9",
]);

const cache = new Map<string, boolean>();

async function sha256(texto: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texto));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function podeAbrirFinStfv(email: string | null | undefined): Promise<boolean> {
  const e = (email ?? "").trim().toLowerCase();
  if (!e || !crypto?.subtle) return false;
  const salvo = cache.get(e);
  if (salvo !== undefined) return salvo;
  const ok = PERMITIDOS.has(await sha256(e));
  cache.set(e, ok);
  return ok;
}

/** false até conferir (o menu só aparece depois de confirmado). */
export function usePodeAbrirFinStfv(email: string | null | undefined): boolean {
  const [ok, setOk] = useState(() => cache.get((email ?? "").trim().toLowerCase()) ?? false);
  useEffect(() => {
    let vivo = true;
    void podeAbrirFinStfv(email).then((v) => { if (vivo) setOk(v); });
    return () => { vivo = false; };
  }, [email]);
  return ok;
}

/** Inclui o Kanban aberto por aqui (#kanban…?de=stfv): a casca continua a do financeiro. */
export const ehHashDoFinStfv = () => /^#\/?financeiro-stfv(\/|\?|$)/.test(window.location.hash)
  || /^#\/?kanban(\/[^?]*)?\?(.*&)?de=stfv(&|$)/.test(window.location.hash);
export function abrirFinStfv() { window.location.hash = "#financeiro-stfv"; }
/** Sai do #financeiro-stfv e avisa o App (replaceState não dispara hashchange sozinho). */
export function sairDoFinStfv() {
  history.replaceState(null, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}
