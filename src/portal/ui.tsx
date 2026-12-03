// Peças de interface do portal (porte de components/ui e components/layout do app
// antigo, sem radix/cva/sonner/tailwind-merge — o QS não tem essas libs).
import * as React from "react";
import { Moon, Sun } from "./icones";

// ── cn: junta classes e, quando duas mexem na MESMA coisa, fica a última ─────
// (o antigo usava tailwind-merge: <Button className="h-11"> tem que ganhar do h-8.)
const TAMANHO_TEXTO = /^text-(xs|sm|base|lg|[2-9]?xl|\[\d+(\.\d+)?(px|rem|em)\])$/;
function grupo(cls: string): string {
  const i = cls.lastIndexOf(":");
  const variante = i >= 0 ? cls.slice(0, i + 1) : "";
  const u = (i >= 0 ? cls.slice(i + 1) : cls).replace(/^-/, "");
  if (TAMANHO_TEXTO.test(u)) return `${variante}text-size`;
  if (u.startsWith("text-")) return /^text-(left|center|right|justify)$/.test(u) ? `${variante}text-align` : `${variante}text-color`;
  if (u === "border" || /^border-\d/.test(u)) return `${variante}border-w`;
  if (/^border-(t|b|l|r|x|y)(-|$)/.test(u)) return `${variante}${u.split("-").slice(0, 2).join("-")}`;
  if (u.startsWith("border-")) return `${variante}border-color`;
  if (u === "rounded" || u.startsWith("rounded-")) return `${variante}rounded`;
  if (u === "shadow" || u.startsWith("shadow-")) return `${variante}shadow`;
  if (u.startsWith("font-")) return /^font-(thin|light|normal|medium|semibold|bold|extrabold|black)$/.test(u) ? `${variante}font-w` : `${variante}font-f`;
  const m = /^(min-h|min-w|max-h|max-w|h|w|size|px|py|pt|pb|pl|pr|p|mx|my|mt|mb|ml|mr|m|gap-x|gap-y|gap|leading|tracking|opacity|z|bg|inset|top|left|right|bottom)-/.exec(u);
  if (m) return `${variante}${m[1]}`;
  return cls;
}
export function cn(...xs: Array<string | false | null | undefined | 0>): string {
  const lista = xs.filter(Boolean).join(" ").split(/\s+/).filter(Boolean);
  const vistos = new Map<string, number>();
  const out: (string | null)[] = [];
  for (const c of lista) {
    const g = grupo(c);
    const ant = vistos.get(g);
    if (ant !== undefined) out[ant] = null;
    vistos.set(g, out.length);
    out.push(c);
  }
  return out.filter(Boolean).join(" ");
}

// ── Botão ───────────────────────────────────────────────────────────────────
const VARIANTES = {
  default: "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 hover:shadow",
  destructive: "bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90",
  outline: "border border-border bg-transparent hover:bg-accent hover:text-accent-foreground",
  secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
  ghost: "hover:bg-accent hover:text-accent-foreground",
  link: "text-primary underline-offset-4 hover:underline",
  brand: "bg-[var(--brand-lime)] text-[var(--brand-dark)] font-semibold shadow-sm hover:brightness-105 hover:shadow",
} as const;
const TAMANHOS = {
  default: "h-8 px-3.5 py-1 rounded-lg",
  sm: "h-7 px-2.5 text-xs rounded-md",
  lg: "h-10 px-5 rounded-xl",
  icon: "h-8 w-8",
} as const;
const BASE_BOTAO =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-[13px] font-medium transition-all active:translate-y-px disabled:pointer-events-none disabled:opacity-50 disabled:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1";

export function buttonVariants({ variant = "default", size = "default", className }: { variant?: keyof typeof VARIANTES; size?: keyof typeof TAMANHOS; className?: string } = {}) {
  return cn(BASE_BOTAO, VARIANTES[variant], TAMANHOS[size], className);
}
export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTES;
  size?: keyof typeof TAMANHOS;
};
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...props }, ref) => (
  <button ref={ref} className={buttonVariants({ variant, size, className })} {...props} />
));
Button.displayName = "Button";

// ── Campo / rótulo ──────────────────────────────────────────────────────────
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input
    ref={ref}
    className={cn(
      "flex h-8 w-full rounded-md border border-input bg-background px-2.5 py-1 text-[13px] text-foreground",
      "placeholder:text-muted-foreground",
      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-0",
      "disabled:cursor-not-allowed disabled:opacity-50",
      className,
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Label = React.forwardRef<HTMLLabelElement, React.LabelHTMLAttributes<HTMLLabelElement>>(({ className, ...props }, ref) => (
  // eslint-disable-next-line jsx-a11y/label-has-associated-control
  <label ref={ref} className={cn("text-xs font-medium text-muted-foreground", className)} {...props} />
));
Label.displayName = "Label";

// ── Marca ───────────────────────────────────────────────────────────────────
// `tone` = tom do FUNDO: "dark" → logo off-white; "light" → logo teal.
export function Logo({ tone = "dark", className }: { tone?: "dark" | "light"; className?: string }) {
  const src = tone === "dark" ? "/portal/brand/logo-horizontal-off-white.svg" : "/portal/brand/logo-horizontal-dark-teal.svg";
  return <img src={src} alt="Se Tu For, Eu Vou — Viagens" className={className} />;
}
export function LogoMark({ tone = "dark", className }: { tone?: "dark" | "light"; className?: string }) {
  const src = tone === "dark" ? "/portal/brand/logo-circular-off-white.svg" : "/portal/brand/logo-circular-dark-teal.svg";
  return <img src={src} alt="Se Tu For, Eu Vou" className={className} />;
}

// ── Avatar / selo ───────────────────────────────────────────────────────────
export function Avatar({ nome, size = 28, className, src }: { nome: string | null | undefined; size?: number; className?: string; src?: string | null }) {
  if (src) {
    return <img src={src} alt={nome ?? ""} className={cn("inline-block shrink-0 rounded-full object-cover", className)} style={{ width: size, height: size }} />;
  }
  const iniciais = (nome ?? "?").split(" ").map((p) => p[0]).filter(Boolean).slice(0, 2).join("").toUpperCase();
  const cores = ["bg-editavel-100 text-editavel-600", "bg-vinculado-100 text-vinculado-600", "bg-atencao-100 text-atencao-600", "bg-lista-100 text-lista-600"];
  const idx = (nome ?? "").split("").reduce((a, c) => a + c.charCodeAt(0), 0) % cores.length;
  return (
    <div className={cn("inline-flex items-center justify-center rounded-full font-semibold", cores[idx], className)} style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {iniciais || "?"}
    </div>
  );
}

const SELOS = {
  default: "bg-secondary text-secondary-foreground",
  outline: "border border-border bg-transparent",
  editavel: "bg-editavel-100 text-editavel-600",
  auto: "bg-auto-100 text-auto-600",
  vinculado: "bg-vinculado-100 text-vinculado-600",
  atencao: "bg-atencao-100 text-atencao-600",
  critico: "bg-critico-100 text-critico-600",
  lista: "bg-lista-100 text-lista-600",
  success: "bg-vinculado-100 text-vinculado-600",
} as const;
export function Badge({ className, variant = "default", ...props }: React.HTMLAttributes<HTMLSpanElement> & { variant?: keyof typeof SELOS }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-none", SELOS[variant], className)} {...props} />;
}

// ── Tema claro/escuro do portal ─────────────────────────────────────────────
// Mesma chave do antigo ("theme" no localStorage), escopada ao portal: muda só a
// classe .dark do .portal-raiz (não mexe no tema do QS).
type Tema = "light" | "dark";
const TemaCtx = React.createContext<{ theme: Tema; setTheme: (t: Tema) => void; toggle: () => void }>({ theme: "light", setTheme: () => {}, toggle: () => {} });
const CHAVE_TEMA = "theme";

function temaInicial(): Tema {
  try {
    const s = localStorage.getItem(CHAVE_TEMA);
    if (s === "light" || s === "dark") return s;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function PortalRaiz({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<Tema>(temaInicial);
  const setTheme = React.useCallback((t: Tema) => {
    setThemeState(t);
    try { localStorage.setItem(CHAVE_TEMA, t); } catch { /* modo privado */ }
  }, []);
  const toggle = React.useCallback(() => setTheme(theme === "light" ? "dark" : "light"), [theme, setTheme]);
  React.useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", "#09282b");
  }, []);
  return (
    <TemaCtx.Provider value={{ theme, setTheme, toggle }}>
      <div className={cn("portal-raiz", theme === "dark" && "dark")} data-theme={theme}>
        {children}
        <Toaster />
      </div>
    </TemaCtx.Provider>
  );
}
export const useTheme = () => React.useContext(TemaCtx);

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, toggle } = useTheme();
  const escuro = theme === "dark";
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={escuro ? "Ativar modo claro" : "Ativar modo escuro"}
      title={escuro ? "Modo claro" : "Modo escuro"}
      className={cn(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-opacity hover:opacity-75",
        "border-[var(--portal-border)] bg-[var(--portal-panel)] text-[var(--portal-fg)]",
        className,
      )}
    >
      {escuro ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

// ── Avisos (toast) — mesma API do sonner que o antigo usava ─────────────────
type Aviso = { id: number; texto: string; tipo: "ok" | "erro" | "info" | "carregando" };
let seq = 0;
let avisos: Aviso[] = [];
const ouvintes = new Set<(a: Aviso[]) => void>();
const emitir = () => ouvintes.forEach((f) => f(avisos));
function tirar(id: number | string | undefined) {
  avisos = id === undefined ? [] : avisos.filter((a) => a.id !== Number(id));
  emitir();
}
function mostrar(texto: string, tipo: Aviso["tipo"], opts?: { id?: number | string; duration?: number }): number {
  const id = opts?.id !== undefined ? Number(opts.id) : ++seq;
  avisos = [...avisos.filter((a) => a.id !== id), { id, texto, tipo }].slice(-3);
  emitir();
  if (tipo !== "carregando") setTimeout(() => tirar(id), opts?.duration ?? (tipo === "erro" ? 5000 : 3500));
  return id;
}
type OptsAviso = { id?: number | string; duration?: number; description?: string };
const comDescricao = (t: string, o?: OptsAviso) => (o?.description ? `${t} — ${o.description}` : t);
export const toast = Object.assign((t: string, o?: OptsAviso) => mostrar(comDescricao(t, o), "info", o), {
  success: (t: string, o?: OptsAviso) => mostrar(comDescricao(t, o), "ok", o),
  error: (t: string, o?: OptsAviso) => mostrar(comDescricao(t, o), "erro", o),
  info: (t: string, o?: OptsAviso) => mostrar(comDescricao(t, o), "info", o),
  loading: (t: string, o?: OptsAviso) => mostrar(comDescricao(t, o), "carregando", o),
  dismiss: (id?: number | string) => tirar(id),
});

function Toaster() {
  const [lista, setLista] = React.useState<Aviso[]>(avisos);
  React.useEffect(() => {
    ouvintes.add(setLista);
    return () => { ouvintes.delete(setLista); };
  }, []);
  if (!lista.length) return null;
  return (
    <div className="portal-toasts" role="status" aria-live="polite">
      {lista.map((a) => (
        <div key={a.id} className="portal-toast" data-tipo={a.tipo} onClick={() => tirar(a.id)}>
          {a.texto}
        </div>
      ))}
    </div>
  );
}
