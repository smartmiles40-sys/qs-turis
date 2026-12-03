// Detecção das telas do Portal do Viajante pelo endereço (fica fora do PortalApp
// pra o App.tsx decidir sem baixar o portal inteiro).
export type RotaPortal = "amigo" | "acesso" | "lider" | "inscricao";

/** Qual tela do portal este endereço abre (null = não é do portal). */
export function rotaDoPortal(pathname: string): RotaPortal | "primeiro-acesso" | null {
  const p = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (p === "/amigo") return "amigo";
  if (p === "/amigo/acesso") return "acesso";
  if (p === "/lider") return "lider";
  if (p === "/inscricao") return "inscricao";
  if (p === "/primeiro-acesso") return "primeiro-acesso";
  return null;
}
