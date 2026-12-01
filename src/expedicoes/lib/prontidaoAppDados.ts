// src/expedicoes/lib/prontidaoAppDados.ts
// -----------------------------------------------------------------------------
// LEITURA DO "PRONTA PRO APP" (01/12). Primeiro tenta as funções da 0441
// (exp_prontidao_app / exp_prontidao_app_lista). Se a função ainda não existe no
// banco (migration não aplicada) ou o usuário não tem ops_tem_acesso (ex.: o
// Relacionamento, que só vê), cai pro cálculo local (lib/prontidaoApp.ts), lendo
// as mesmas tabelas com a sessão (RLS). A tela nunca quebra por falta da função.
// -----------------------------------------------------------------------------
import { supabase, lerTudo } from "./banco";
import { lembrar } from "./cache";
import { dataSP } from "./fase";
import { calcularProntidaoApp, fatosDasLinhas, ordenarPainelApp, type LinhasApp, type ProntidaoApp } from "./prontidaoApp";

/** Tabelas que mexem na conta (pra memória curta cair quando o realtime avisar). */
export const TABELAS_PRONTIDAO_APP = [
  "expedicoes", "passageiros", "passageiro_requisitos", "passageiro_quarto", "quartos", "roteiro_dias", "expedicao_voos",
  "expedicao_info", "expedicao_avisos", "checklist_itens", "roteiro_lider_dias", "grupos_expedicao",
] as const;

/** Depois do 1º erro "função não existe", não tenta a RPC de novo nesta sessão. */
let rpcIndisponivel = false;

const ehFaltaDeFuncao = (msg: string, code?: string) =>
  code === "PGRST202" || code === "42883" || /could not find the function|does not exist|schema cache/i.test(msg);

const PAX_COLS = "id, expedicao_id, tipo, grupo_id, valor_contratado_brl, saldo_brl, nome_completo, data_nascimento, cpf, passaporte, telefone, email, liberado_expedamigo, contato_emergencia_nome, contato_emergencia_fone, quarto_id";
const EXP_COLS = "id, codigo, nome, tipo, status, data_embarque, data_retorno, pax_planejados, responsavel_operacional_id, hospedagem_voucher_arquivo_id";

function emLotes<T>(xs: readonly T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}

type Linha = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Cálculo local pra várias expedições de uma vez (poucas leituras, filtradas pelos ids). */
async function calcularLocal(exps: LinhasApp["exp"][]): Promise<ProntidaoApp[]> {
  if (!exps.length) return [];
  const hoje = dataSP(new Date());
  const ids = exps.map((e) => e.id);
  const daExp = (q: any) => q.in("expedicao_id", ids); // eslint-disable-line @typescript-eslint/no-explicit-any
  const [grupos, pax, quartos, roteiro, voos, info, avisos, checklist, lider] = await Promise.all([
    lerTudo<Linha>("grupos_expedicao", daExp, "id, expedicao_id"),
    lerTudo<Linha>("passageiros", (q) => daExp(q).in("status_reserva", ["Confirmado", "Pré-reserva"]), PAX_COLS),
    lerTudo<Linha>("quartos", daExp, "id, expedicao_id, hotel_cidade, check_in, check_out"),
    lerTudo<Linha>("roteiro_dias", daExp, "id, expedicao_id, dia, extensao_id, titulo, descricao, hospedagem"),
    lerTudo<Linha>("expedicao_voos", (q) => daExp(q).is("passageiro_id", null), "id, expedicao_id, companhia, numero_voo, origem, destino, partida, localizador"),
    lerTudo<Linha>("expedicao_info", daExp, "id, expedicao_id"),
    lerTudo<Linha>("expedicao_avisos", daExp, "id, expedicao_id"),
    lerTudo<Linha>("checklist_itens", daExp, "id, expedicao_id, status, prazo, etapa"),
    lerTudo<Linha>("roteiro_lider_dias", daExp, "id, expedicao_id"),
  ]);
  const paxIds = pax.map((p) => p.id as string);
  const reqs: Linha[] = [];
  const comQuarto = new Set<string>();
  await Promise.all(emLotes(paxIds, 150).map(async (lote) => {
    const [r, pq] = await Promise.all([
      lerTudo<Linha>("passageiro_requisitos", (q) => q.in("passageiro_id", lote), "id, passageiro_id, obrigatoriedade, status"),
      lerTudo<Linha>("passageiro_quarto", (q) => q.in("passageiro_id", lote), "id, passageiro_id"),
    ]);
    reqs.push(...r);
    for (const x of pq) comQuarto.add(x.passageiro_id);
  }));
  const por = (xs: Linha[]) => {
    const m = new Map<string, Linha[]>();
    for (const x of xs) { const k = x.expedicao_id as string; const a = m.get(k); if (a) a.push(x); else m.set(k, [x]); }
    return m;
  };
  const mPax = por(pax), mQ = por(quartos), mR = por(roteiro), mV = por(voos), mI = por(info), mA = por(avisos), mC = por(checklist), mL = por(lider), mG = por(grupos);
  const expDoPax = new Map(pax.map((p) => [p.id as string, p.expedicao_id as string]));
  const mReq = new Map<string, Linha[]>();
  for (const r of reqs) { const k = expDoPax.get(r.passageiro_id); if (!k) continue; const a = mReq.get(k); if (a) a.push(r); else mReq.set(k, [r]); }

  return exps.map((exp) => {
    const linhas: LinhasApp = {
      exp,
      grupos: mG.get(exp.id)?.length ?? 0,
      pax: (mPax.get(exp.id) ?? []) as LinhasApp["pax"],
      requisitos: (mReq.get(exp.id) ?? []) as LinhasApp["requisitos"],
      paxComQuarto: comQuarto,
      quartos: (mQ.get(exp.id) ?? []) as LinhasApp["quartos"],
      roteiro: (mR.get(exp.id) ?? []) as LinhasApp["roteiro"],
      voos: (mV.get(exp.id) ?? []) as LinhasApp["voos"],
      info: mI.get(exp.id)?.length ?? 0,
      avisos: mA.get(exp.id)?.length ?? 0,
      checklist: (mC.get(exp.id) ?? []) as LinhasApp["checklist"],
      roteiroLider: mL.get(exp.id)?.length ?? 0,
    };
    return calcularProntidaoApp(fatosDasLinhas(linhas, hoje), hoje);
  });
}

/** Prontidão de UMA expedição (bloco do cockpit). */
export async function carregarProntidaoApp(expedicaoId: string): Promise<ProntidaoApp | null> {
  if (!rpcIndisponivel) {
    const { data, error } = await supabase.rpc("exp_prontidao_app", { p_expedicao_id: expedicaoId });
    if (!error && data) return data as ProntidaoApp;
    if (error && ehFaltaDeFuncao(error.message, error.code)) rpcIndisponivel = true;
  }
  const { data: e, error } = await supabase.from("expedicoes").select(EXP_COLS).eq("id", expedicaoId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!e) return null;
  const [r] = await calcularLocal([e as LinhasApp["exp"]]);
  return r ?? null;
}

/** Futuras ou em andamento (retorno >= hoje, ou sem data), menos canceladas — expedições E pacotes. */
export function carregarProntidaoAppLista(): Promise<ProntidaoApp[]> {
  return lembrar("prontidao-app-lista", TABELAS_PRONTIDAO_APP, async () => {
    if (!rpcIndisponivel) {
      const { data, error } = await supabase.rpc("exp_prontidao_app_lista");
      if (!error && Array.isArray(data)) return ordenarPainelApp(data as ProntidaoApp[]);
      if (error && ehFaltaDeFuncao(error.message, error.code)) rpcIndisponivel = true;
    }
    const hoje = dataSP(new Date());
    const exps = await lerTudo<LinhasApp["exp"]>("expedicoes", (q) => q.neq("status", "Cancelada"), EXP_COLS);
    const futuras = exps.filter((e) => !e.data_embarque || (e.data_retorno ?? e.data_embarque) >= hoje);
    return ordenarPainelApp(await calcularLocal(futuras));
  });
}
