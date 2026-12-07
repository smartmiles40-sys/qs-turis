// tests/kanban/_fake.ts
// Um "Supabase" de mentira (PostgREST mínimo, em memória) + um "Bitrix" de
// mentira, ligados no fetch global. Serve aos testes do api/kanban*.js e ao
// ensaio real (scripts/kanban-ensaio.mjs) — nada aqui fala com o banco de verdade.

type Linha = Record<string, unknown>;
export type Banco = Record<string, Linha[]>;

const PK: Record<string, string> = {
  kb_funis: "id", kb_etapas: "id", kb_cartoes: "id", kb_campos: "id", kb_eventos: "id", kb_sync_estado: "chave",
  qs_users: "id", qs_leads: "id", qs_settings: "key",
};

let seq = 0;
const uuid = () => {
  seq++;
  const h = seq.toString(16).padStart(12, "0");
  return `00000000-0000-4000-8000-${h}`;
};

function valorDoFiltro(v: string): unknown {
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null") return null;
  return v;
}

function casa(l: Linha, campo: string, expr: string): boolean {
  const [op, ...resto] = expr.split(".");
  const v = decodeURIComponent(resto.join("."));
  const atual = l[campo];
  switch (op) {
    case "eq": return String(atual) === String(valorDoFiltro(v)) || atual === valorDoFiltro(v);
    case "neq": return String(atual) !== v;
    case "gt": return typeof atual === "number" ? atual > Number(v) : String(atual) > v;
    case "lt": return typeof atual === "number" ? atual < Number(v) : String(atual) < v;
    case "is": return v === "null" ? atual === null || atual === undefined : atual === valorDoFiltro(v);
    case "ilike": return String(atual ?? "").toLowerCase() === v.toLowerCase();
    case "in": {
      const itens = v.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, ""));
      return itens.includes(String(atual));
    }
    default: throw new Error(`fake PostgREST: operador ${op} não suportado`);
  }
}

function filtrar(linhas: Linha[], params: URLSearchParams): Linha[] {
  let out = linhas;
  for (const [k, v] of params) {
    if (["select", "order", "limit", "on_conflict", "offset"].includes(k)) continue;
    if (k === "or") {
      const partes = v.replace(/^\(|\)$/g, "").split(",");
      out = out.filter((l) => partes.some((p) => { const [c, ...e] = p.split("."); return casa(l, c, e.join(".")); }));
      continue;
    }
    out = out.filter((l) => casa(l, k, v));
  }
  const ord = params.get("order");
  if (ord) {
    const [c, dir] = ord.split(".");
    out = [...out].sort((a, b) => (Number(a[c]) - Number(b[c])) * (dir === "desc" ? -1 : 1));
  }
  const lim = params.get("limit");
  if (lim) out = out.slice(0, Number(lim));
  return out;
}

function projetar(l: Linha, select: string | null): Linha {
  if (!select || select === "*") return { ...l };
  const o: Linha = {};
  for (const c of select.split(",")) o[c] = l[c];
  return o;
}

export function criarSupabase(banco: Banco) {
  const chamadas: { method: string; path: string; body?: unknown }[] = [];
  async function responder(url: URL, init: RequestInit) {
    const method = (init.method || "GET").toUpperCase();
    const tabela = url.pathname.replace(/^\/rest\/v1\//, "");
    const params = url.searchParams;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    chamadas.push({ method, path: `${tabela}?${params.toString()}`, body });
    const prefer = String((init.headers as Record<string, string>)?.Prefer || "");
    banco[tabela] ||= [];
    const linhas = banco[tabela];
    if (method === "GET") return filtrar(linhas, params).map((l) => projetar(l, params.get("select")));
    if (method === "PATCH") {
      const alvo = filtrar(linhas, params);
      for (const l of alvo) Object.assign(l, body);
      return prefer.includes("return=representation") ? alvo.map((l) => ({ ...l })) : null;
    }
    if (method === "POST") {
      const lista: Linha[] = Array.isArray(body) ? body : [body];
      const conflito = params.get("on_conflict") || PK[tabela] || "id";
      const out: Linha[] = [];
      for (const nova of lista) {
        const chaveConf = nova[conflito];
        const existe = chaveConf !== undefined && chaveConf !== null ? linhas.find((l) => String(l[conflito]) === String(chaveConf)) : undefined;
        if (existe) {
          if (prefer.includes("ignore-duplicates")) continue;
          if (prefer.includes("merge-duplicates")) { Object.assign(existe, nova); out.push(existe); continue; }
          const err = new Error("duplicate key");
          throw Object.assign(err, { status: 409 });
        }
        const linha = { ...nova };
        const pk = PK[tabela] || "id";
        if (linha[pk] === undefined) linha[pk] = uuid();
        if (tabela === "kb_cartoes") { linha.campos_qs ??= {}; linha.campos_bitrix ??= {}; }
        linhas.push(linha);
        out.push(linha);
      }
      return prefer.includes("return=representation") ? out.map((l) => ({ ...l })) : null;
    }
    throw new Error(`fake PostgREST: método ${method}`);
  }
  return { chamadas, responder };
}

const ESCRITA_BITRIX = /\.(add|update|delete|set|bind|unbind)$/i;

/**
 * Liga o fetch global: Supabase (SUPABASE_URL) → banco em memória; auth/v1/user
 * → usuário pelo token; Bitrix → `bitrix(metodo, params)` (ou o Bitrix REAL se
 * `bitrixReal` = base do webhook, SÓ métodos de leitura — escrita estoura).
 */
export function ligarFetch(o: {
  banco: Banco;
  usuarios?: Record<string, string>;            // token → id do qs_users
  bitrix?: (metodo: string, params: Record<string, unknown>) => unknown;
  bitrixReal?: string;
}) {
  const sb = criarSupabase(o.banco);
  const bx: { metodo: string; params: Record<string, unknown> }[] = [];
  const original = globalThis.fetch;
  process.env.SUPABASE_URL = "https://sb.teste";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "chave-teste";
  if (!o.bitrixReal) process.env.BITRIX_WEBHOOK_BASE = "https://bx.teste/rest/1/x";
  else process.env.BITRIX_WEBHOOK_BASE = o.bitrixReal;
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (entrada: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(entrada instanceof Request ? entrada.url : entrada));
    if (url.host === "sb.teste") {
      if (url.pathname === "/auth/v1/user") {
        const tok = String((init.headers as Record<string, string>)?.Authorization || "").replace(/^Bearer\s+/i, "");
        const id = o.usuarios?.[tok];
        return id ? json({ id }) : json({ msg: "jwt" }, 401);
      }
      try { return json(await sb.responder(url, init)); }
      catch (e) { return json({ message: (e as Error).message }, (e as { status?: number }).status || 400); }
    }
    const metodo = url.pathname.split("/").pop()!.replace(/\.json$/, "");
    const params = init.body ? JSON.parse(String(init.body)) : {};
    if (ESCRITA_BITRIX.test(metodo)) {
      if (o.bitrixReal) throw new Error(`BLOQUEADO: escrita no Bitrix real (${metodo})`);
    }
    if (metodo === "batch") {
      for (const c of Object.values(params.cmd || {})) {
        const m = String(c).split("?")[0];
        if (ESCRITA_BITRIX.test(m) && o.bitrixReal) throw new Error(`BLOQUEADO: escrita no Bitrix real (${m})`);
      }
    }
    bx.push({ metodo, params });
    if (o.bitrixReal) return original(entrada, init);
    try {
      const r = await o.bitrix!(metodo, params);
      return json({ result: r });
    } catch (e) {
      return json({ error: "ERRO", error_description: (e as Error).message }, 400);
    }
  }) as typeof fetch;
  return { sb, bx, desligar: () => { globalThis.fetch = original; } };
}
