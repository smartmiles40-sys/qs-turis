// tests/ts-loader.mjs
// O projeto não tem vitest/jest e o Node daqui (20) não lê TypeScript sozinho.
// Este gancho transpila os .ts na hora com o `typescript` que já está no
// node_modules (só tira os tipos — não checa nada; quem checa é o `tsc -b`).
// Uso:  node --import ./tests/registrar-ts.mjs --test tests/expedicoes/*.test.ts
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import ts from "typescript";

// 03/12: resolve o atalho "@/..." do Vite/tsconfig (→ src/...) e import sem extensão
// (tenta .ts e /index.ts), pra poder testar módulos de src/ que usam o atalho.
const SRC = new URL("../src/", import.meta.url);
export async function resolve(specifier, context, nextResolve) {
  let alvo = null;
  if (specifier.startsWith("@/")) alvo = new URL(specifier.slice(2), SRC);
  else if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.endsWith(".ts")
    && !/\.[cm]?[jt]sx?$/.test(specifier)) alvo = new URL(specifier, context.parentURL);
  if (alvo) {
    for (const cand of [alvo.href, `${alvo.href}.ts`, `${alvo.href}/index.ts`]) {
      const u = new URL(cand);
      if (u.pathname.endsWith(".ts") && existsSync(u)) return { url: u.href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (!url.endsWith(".ts")) return nextLoad(url, context);
  const fonte = await readFile(new URL(url), "utf8");
  const { outputText } = ts.transpileModule(fonte, {
    fileName: new URL(url).pathname,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, verbatimModuleSyntax: true, sourceMap: false },
  });
  return { format: "module", source: outputText, shortCircuit: true };
}
