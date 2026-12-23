import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import path from "path";
import fs from "fs";
import { pathToFileURL } from "url";

// -----------------------------------------------------------------------------
// Ponte de /api no `vite dev`.
// Na Vercel, os arquivos em /api/*.js viram funções serverless. Em desenvolvimento
// o Vite não executa isso, então /api/chatapp-send daria 404. Este plugin importa
// o handler correspondente e o executa como middleware, com um shim de req/res no
// estilo Vercel (req.query e req.body já parseados, res.status().json()).
// -----------------------------------------------------------------------------
function devApiBridge(): Plugin {
  return {
    name: "dev-api-bridge",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith("/api/")) return next();

        const route = req.url.split("?")[0].replace(/^\/api\//, "").replace(/\/+$/, "");
        const file = path.resolve(__dirname, "api", `${route}.js`);
        if (!fs.existsSync(file)) return next();

        // Query string. A Vercel entrega isso pronto em req.query; sem esta linha
        // todo handler que lê req.query.acao recebe undefined e responde
        // "Ação desconhecida" só no local.
        (req as any).query = Object.fromEntries(
          new URL(req.url, "http://localhost").searchParams,
        );

        // Lê o corpo (JSON).
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const raw = Buffer.concat(chunks).toString("utf8");
        try {
          (req as any).body = raw ? JSON.parse(raw) : {};
        } catch {
          (req as any).body = raw;
        }

        // Shim das helpers que a Vercel adiciona no res.
        const anyRes = res as any;
        anyRes.status = (code: number) => {
          res.statusCode = code;
          return anyRes;
        };
        anyRes.json = (obj: unknown) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify(obj));
          return anyRes;
        };

        try {
          const mod = await import(pathToFileURL(file).href + `?t=${Date.now()}`);
          await mod.default(req, res);
        } catch (err) {
          console.error("[dev-api-bridge]", route, err);
          if (!res.writableEnded) {
            res.statusCode = 500;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ success: false, error: String((err as Error)?.message || err) }));
          }
        }
      });
    },
  };
}

// -----------------------------------------------------------------------------
// Versão do build (27/10/2026) — ver src/lib/versao.ts.
// O mesmo valor vai pra dentro do JS (`__QS_VERSAO__`) e pra `/version.json`.
// A aba aberta compara os dois a cada 5 min: diferente = saiu deploy.
// Commit da Vercel + hora do build: redeploy do mesmo commit (env nova) também
// conta como versão nova, que é o seguro.
// -----------------------------------------------------------------------------
const VERSAO_DO_BUILD = [
  (process.env.VERCEL_GIT_COMMIT_SHA || "local").slice(0, 12),
  Date.now().toString(36),
].join("-");

function versaoDoBuild(): Plugin {
  return {
    name: "qs-version-json",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ versao: VERSAO_DO_BUILD, geradoEm: new Date().toISOString() }),
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  // Carrega TODAS as env vars (inclusive as sem prefixo VITE_ e o .env.chatapp.local)
  // para dentro de process.env, para os handlers de /api enxergarem as CHATAPP_*.
  const env = {
    ...loadEnv(mode, process.cwd(), ""),
    ...loadEnv(mode, process.cwd(), "CHATAPP_"),
  };
  for (const [k, v] of Object.entries(env)) {
    if (!(k in process.env)) process.env[k] = v as string;
  }
  // .env.chatapp.local não é lido pelo loadEnv por padrão — carrega manualmente.
  const chatappLocal = path.resolve(process.cwd(), ".env.chatapp.local");
  if (fs.existsSync(chatappLocal)) {
    for (const line of fs.readFileSync(chatappLocal, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }

  return {
    plugins: [
      react(),
      devApiBridge(),
      versaoDoBuild(),
      // Source maps pro Sentry (só no build com SENTRY_AUTH_TOKEN, ou seja, na Vercel).
      // Os .map sobem pro Sentry e são apagados do dist — o público não vê o código.
      ...(command === "build" && process.env.SENTRY_AUTH_TOKEN
        ? [sentryVitePlugin({
            org: "se-tu-for-eu-vou-tecnologia",
            project: "qs-turis-frontend",
            authToken: process.env.SENTRY_AUTH_TOKEN,
            sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
            telemetry: false,
          })]
        : []),
    ],
    // Em dev fica vazio: sem build não há version.json e o vigia não liga.
    define: {
      __QS_VERSAO__: JSON.stringify(command === "build" ? VERSAO_DO_BUILD : ""),
    },
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: 3000,
    },
    build: {
      // "hidden": gera os .map pro Sentry sem apontar pra eles no JS servido.
      sourcemap: process.env.SENTRY_AUTH_TOKEN ? "hidden" : false,
      rollupOptions: {
        output: {
          // Separa as libs pesadas do código do app: carrega mais rápido e
          // o chunk do app fica pequeno (cache de vendor sobrevive a deploys).
          manualChunks: {
            react: ["react", "react-dom"],
            supabase: ["@supabase/supabase-js"],
          },
        },
      },
    },
  };
});
