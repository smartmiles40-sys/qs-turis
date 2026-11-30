// src/contexts/ThemeContext.tsx
// -----------------------------------------------------------------------------
// Tema claro / escuro (Modo Noturno) — global, por dispositivo.
//
// 30/11/2026 (Bruno: "coloca pra ficar responsivo a parte de modo claro e modo
// escuro"): o padrão agora é AUTOMÁTICO — segue o aparelho (prefers-color-scheme)
// e troca sozinho quando o celular/PC muda de claro pra escuro, sem recarregar.
// No menu dá pra fixar: Automático → Claro → Escuro → Automático.
//
// A escolha vive em localStorage ("qs_tema": "auto" | "light" | "dark"). A chave
// antiga "qs_theme" (só claro/escuro) é ignorada de propósito: todo mundo volta
// pro automático uma vez.
//
// O tema é aplicado como classe no <html> (`html.dark`), então TODO o CSS reage
// por um único seletor. Anti-flash: index.html aplica a classe ANTES do React
// montar (script inline) com a mesma regra.
// -----------------------------------------------------------------------------

import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from "react";

export type Theme = "light" | "dark";
export type Preferencia = "auto" | Theme;
export const THEME_KEY = "qs_tema";

const MQ = "(prefers-color-scheme: dark)";
const sistemaEscuro = () => typeof window !== "undefined" && !!window.matchMedia?.(MQ).matches;

function lerPreferencia(): Preferencia {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch { /* localStorage pode falhar em modo restrito */ }
  return "auto";
}

const efetivo = (p: Preferencia): Theme => (p === "auto" ? (sistemaEscuro() ? "dark" : "light") : p);

/** Aplica a classe no <html> e ajusta o color-scheme nativo (scrollbars/inputs). */
function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (root.classList.contains("qs-bolinha")) return; // a bolinha é sempre clara
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

interface ThemeContextType {
  theme: Theme;
  isDark: boolean;
  preferencia: Preferencia;
  /** Automático → Claro → Escuro → Automático. */
  toggleTheme: () => void;
  setTheme: (t: Preferencia) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: "light",
  isDark: false,
  preferencia: "auto",
  toggleTheme: () => {},
  setTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preferencia, setPref] = useState<Preferencia>(lerPreferencia);
  const [theme, setThemeState] = useState<Theme>(() => efetivo(lerPreferencia()));

  const setTheme = useCallback((p: Preferencia) => {
    setPref(p);
    const t = efetivo(p);
    setThemeState(t);
    applyTheme(t);
    try { localStorage.setItem(THEME_KEY, p); } catch { /* ignora */ }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(preferencia === "auto" ? "light" : preferencia === "light" ? "dark" : "auto");
  }, [preferencia, setTheme]);

  // No automático, acompanha o aparelho ao vivo (anoiteceu, o celular escureceu → o QS também).
  useEffect(() => {
    if (preferencia !== "auto" || !window.matchMedia) return;
    const mq = window.matchMedia(MQ);
    const on = () => { const t: Theme = mq.matches ? "dark" : "light"; setThemeState(t); applyTheme(t); };
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, [preferencia]);

  // Garante consistência caso o estado inicial e o <html> divirjam (StrictMode).
  useEffect(() => { applyTheme(theme); }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === "dark", preferencia, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
