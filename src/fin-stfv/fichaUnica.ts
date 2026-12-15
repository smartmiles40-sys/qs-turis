// src/fin-stfv/fichaUnica.ts
// -----------------------------------------------------------------------------
// CLIENTE DO FINANCEIRO = FICHA ÚNICA DO QS (Everton, 15/12/2026): "para todo o
// sistema, todos os módulos, o cadastro do cliente precisa ser o mesmo… o CPF
// como chave única".
//
// A ficha única (rel_clientes, cadastro 0213) é a fonte: nome, CPF, nascimento,
// passaporte, e-mail, telefone, endereço e quem viaja junto — a mesma que o
// Relacionamento, o Operacional, o SDR e o Closer usam. O cliente do Financeiro
// (stfv_pessoas, que os lançamentos usam) fica LIGADO a ela pelo CPF e recebe uma
// cópia desses dados: o que muda na ficha aparece aqui. Os dados que só o
// Financeiro usa (inscrição, contato de cobrança, observações) continuam aqui.
// -----------------------------------------------------------------------------
import { supabase } from "@/lib/supabase";
import { buscarOuCriarPessoa, type Pessoa as Ficha } from "@/clientes/cadastro";
import { fin, ok, todos, type Pessoa } from "./db";

export const soDigitosCpf = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
export const ehCpf = (s: string | null | undefined) => soDigitosCpf(s).length === 11;

type CamposFicha = Pick<Ficha, "nome" | "cpf" | "nascimento" | "email" | "telefone" | "endereco_cep" | "endereco_rua" | "endereco_numero"
  | "endereco_complemento" | "endereco_bairro" | "endereco_cidade" | "endereco_estado">;

/** O que da ficha vai pro cliente do Financeiro (a ficha manda; campo vazio na ficha não apaga o daqui). */
export function camposDaFicha(f: CamposFicha, atual: Partial<Pessoa>): Partial<Pessoa> {
  const v = (novo: string | null | undefined, velho: string | null | undefined) => (novo && novo.trim() ? novo : velho ?? null);
  return {
    nome: v(f.nome, atual.nome) ?? "",
    documento: v(f.cpf, atual.documento),
    nascimento: v(f.nascimento, atual.nascimento),
    emails: v(f.email, atual.emails),
    celular: v(f.telefone, atual.celular),
    cep: v(f.endereco_cep, atual.cep),
    endereco: v(f.endereco_rua, atual.endereco),
    numero: v(f.endereco_numero, atual.numero),
    complemento: v(f.endereco_complemento, atual.complemento),
    bairro: v(f.endereco_bairro, atual.bairro),
    cidade: v(f.endereco_cidade, atual.cidade),
    estado: v(f.endereco_estado, atual.estado),
  };
}

const CHAVES = ["nome", "documento", "nascimento", "emails", "celular", "cep", "endereco", "numero", "complemento", "bairro", "cidade", "estado"] as const;
export const mudou = (a: Partial<Pessoa>, b: Partial<Pessoa>) => CHAVES.some((k) => (a[k] ?? null) !== (b[k] ?? null));

/** A ficha única deste CPF (sem criar). */
export async function fichaDoCpf(cpf: string): Promise<string | null> {
  if (!ehCpf(cpf)) return null;
  const r = await buscarOuCriarPessoa({ cpf: soDigitosCpf(cpf) }, { criar: false });
  return r?.id ?? null;
}

/** Garante a ficha única deste cliente (procura pelo CPF; não achou, cria com o que o Financeiro tem). */
export async function garantirFicha(p: Partial<Pessoa>): Promise<string | null> {
  if (!ehCpf(p.documento) || !p.nome?.trim()) return null;
  const tel = soDigitosCpf(p.celular || p.telefone_comercial);
  const r = await buscarOuCriarPessoa({
    cpf: soDigitosCpf(p.documento), nome: p.nome.trim(),
    email: (p.emails ?? "").split(/[,;\s]+/).find((e) => e.includes("@")) ?? null,
    telefone: tel.length >= 10 ? tel : null,
  }, { criar: true });
  return r?.id ?? null;
}

/** Outro cliente do Financeiro com o mesmo CPF/CNPJ (a chave única). */
export async function outroComMesmoDocumento(doc: string, menosId?: string): Promise<{ id: string; nome: string } | null> {
  const d = soDigitosCpf(doc);
  if (d.length !== 11 && d.length !== 14) return null;
  let q = fin.from("stfv_pessoas").select("id,nome").eq("documento", d).limit(1);
  if (menosId) q = q.neq("id", menosId);
  const r = ok(await q) as { id: string; nome: string }[];
  return r[0] ?? null;
}

/**
 * Passa a ficha única por cima de TODOS os clientes do Financeiro que têm CPF.
 * Devolve quantos estão ligados a uma ficha e quantos foram atualizados.
 */
export async function sincronizarClientesComFichas(): Promise<{ comCpf: number; ligados: number; atualizados: number }> {
  const pessoas = await todos<Pessoa>((de, ate) => fin.from("stfv_pessoas").select("*").eq("cliente", true).range(de, ate));
  const comCpf = pessoas.filter((p) => ehCpf(p.documento));
  const cpfs = [...new Set(comCpf.map((p) => soDigitosCpf(p.documento)))];
  const fichas = new Map<string, CamposFicha>();
  for (let i = 0; i < cpfs.length; i += 150) {
    const { data, error } = await supabase.from("rel_clientes")
      .select("nome,cpf,nascimento,email,telefone,endereco_cep,endereco_rua,endereco_numero,endereco_complemento,endereco_bairro,endereco_cidade,endereco_estado")
      .in("cpf", cpfs.slice(i, i + 150)).is("mesclado_em_id", null);
    if (error) throw new Error(error.message);
    for (const f of (data ?? []) as CamposFicha[]) if (f.cpf) fichas.set(f.cpf, f);
  }
  let ligados = 0, atualizados = 0;
  for (const p of comCpf) {
    const f = fichas.get(soDigitosCpf(p.documento));
    if (!f) continue;
    ligados++;
    const novo = camposDaFicha(f, p);
    if (!mudou(novo, p)) continue;
    ok(await fin.from("stfv_pessoas").update({ ...novo, atualizado_em: new Date().toISOString() }).eq("id", p.id).select("id"));
    atualizados++;
  }
  return { comCpf: comCpf.length, ligados, atualizados };
}
