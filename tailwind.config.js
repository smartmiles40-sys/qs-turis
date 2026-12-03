/** @type {import('tailwindcss').Config} */

// Portal do Viajante (/amigo, /lider, /inscricao — 03/12/2026): as cores semânticas
// do app antigo (bg-card, text-muted-foreground, bg-critico-50…). As variáveis --pt-*
// só existem dentro de .portal-raiz (src/portal/tokens.css), então fora do portal
// essas classes não pintam nada — e nenhuma tela do QS as usa (conferido em 03/12).
const pt = (k) => `rgb(var(--pt-${k}) / <alpha-value>)`;
const rampa = (nome) => Object.fromEntries([50, 100, 300, 400, 500, 600, 700].map((n) => [n, pt(`${nome}-${n}`)]));
const coresPortal = {
  background: pt("background"),
  foreground: pt("foreground"),
  muted: { DEFAULT: pt("muted"), foreground: pt("muted-foreground") },
  border: pt("border"),
  input: pt("input"),
  ring: pt("ring"),
  card: { DEFAULT: pt("card"), foreground: pt("card-foreground") },
  primary: { DEFAULT: pt("primary"), foreground: pt("primary-foreground") },
  secondary: { DEFAULT: pt("secondary"), foreground: pt("secondary-foreground") },
  accent: { DEFAULT: pt("accent"), foreground: pt("accent-foreground") },
  destructive: { DEFAULT: pt("destructive"), foreground: pt("destructive-foreground") },
  editavel: rampa("editavel"),
  auto: rampa("auto"),
  vinculado: rampa("vinculado"),
  atencao: rampa("atencao"),
  critico: rampa("critico"),
  lista: rampa("lista"),
};

export default {
  content: ["./index.html", "./src/**/*.{ts,tsx,js,jsx}"],
  darkMode: "class",
  theme: {
    extend: {
      // Cores da marca (26/11): mudam com o tema via variáveis RGB do tokens.css.
      colors: {
        marca: "rgb(var(--marca-rgb) / <alpha-value>)",       // fundo/borda (texto branco por cima)
        "marca-tx": "rgb(var(--marca-tx-rgb) / <alpha-value>)", // texto/link em destaque
        ...coresPortal,
      },
      screens: {
        // breakpoint extra p/ celulares pequenos (iPhone SE ~375px)
        xs: "400px",
      },
    },
  },
  plugins: [],
};
