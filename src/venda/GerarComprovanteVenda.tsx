// src/venda/GerarComprovanteVenda.tsx
// -----------------------------------------------------------------------------
// COMPROVANTE DE PIX JÁ PAGO (16/12/2026, Bruno). Quando o passageiro pagou DIRETO
// na chave Pix antes de a gente gerar o QR, a linha de Pix (entrada / à vista) do
// Subir venda deixa ANEXAR O COMPROVANTE em vez de gerar o Pix (um ou o outro).
//
// O comprovante NÃO conta pago sozinho: sobe pro bucket venda-comprovantes, entra
// como "a conferir" (venda_comprovante_anexar) e o Financeiro confere. Conferido =
// conta como pago, somando no mesmo pagoNoQs do Pix/links (pelo qs_ref). Migration 0524.
// 21/12: enquanto está "a conferir", o vendedor pode excluir ou trocar (0542).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Botao, Etiqueta } from "@/rel/ui";
import { brl } from "./vendaFinal";

const BUCKET = "venda-comprovantes";

export interface ComprovanteVenda {
  id: string; qs_ref: string; venda_id: string | null; ordem: number; valor: number;
  cliente: string | null; arquivo_path: string; status: "a_conferir" | "conferido" | "recusado";
  obs: string | null; criado_em: string; conferido_em: string | null; recusa_motivo: string | null;
}

/** URL assinada (1 min) pra ver/baixar o comprovante no bucket privado. */
export async function urlComprovante(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
  return data?.signedUrl ?? null;
}

/**
 * 29/12 (Mariane/Milena: "depois que lança não aparece o anexo"): o comprovante fica preso ao ref de
 * quando foi anexado (ficha, viagem ou Card) e a venda reaberta procura pelo id da venda. Aqui busca em
 * TODOS os refs da venda (+ venda_id) e junta, sem repetir.
 */
export async function comprovantesDosRefs(refs: (string | null | undefined)[], vendaId?: string | null): Promise<ComprovanteVenda[]> {
  const unicos = [...new Set(refs.filter(Boolean) as string[])];
  const partes = await Promise.all([
    ...unicos.map(async (r) => {
      const { data } = await supabase.rpc("venda_comprovantes_do_ref", { p_ref: r });
      return Array.isArray(data) ? (data as ComprovanteVenda[]) : [];
    }),
    vendaId
      ? Promise.resolve(supabase.from("qs_venda_comprovantes").select("*").eq("venda_id", vendaId))
        .then(({ data }) => (data ?? []) as ComprovanteVenda[]).catch(() => [] as ComprovanteVenda[])
      : Promise.resolve([] as ComprovanteVenda[]),
  ]);
  const juntos = new Map<string, ComprovanteVenda>();
  for (const c of partes.flat()) juntos.set(c.id, c);
  return [...juntos.values()].sort((a, b) => b.criado_em.localeCompare(a.criado_em));
}

/** Comprovantes de um Card/venda; recarrega sob demanda (não há status externo pra pollar).
 *  `outros`: os demais refs da mesma venda (ficha, viagem, venda), pra achar o que foi anexado antes de lançar. */
export function useComprovantesDoRef(ref: string | null, outros: (string | null | undefined)[] = []) {
  const [lista, setLista] = useState<ComprovanteVenda[]>([]);
  const chave = [ref, ...outros].filter(Boolean).join("|");
  const recarregar = useCallback(async () => {
    const refs = chave ? chave.split("|") : [];
    if (!refs.length) { setLista([]); return; }
    setLista(await comprovantesDosRefs(refs));
  }, [chave]);
  useEffect(() => { setLista([]); void recarregar(); }, [recarregar]);
  // Conferido conta como pago (igual Pix/links). A_conferir e recusado não somam.
  const pago = Math.round(lista.filter((c) => c.status === "conferido").reduce((s, c) => s + Number(c.valor), 0) * 100) / 100;
  return { lista, pago, recarregar, setLista };
}
export type ComprovantesDoRef = ReturnType<typeof useComprovantesDoRef>;

/** Vendedor/gestão/Financeiro: exclui o comprovante enquanto não foi conferido (0542). */
export async function excluirComprovante(id: string): Promise<void> {
  const { error } = await supabase.rpc("venda_comprovante_excluir", { p_id: id });
  if (!error) return;
  const m = error.message;
  if (m.includes("ja-conferido")) throw new Error("O Financeiro já conferiu este comprovante. Para mudar, peça ao Financeiro.");
  if (m.includes("so-quem-anexou")) throw new Error("Só quem anexou (ou a gestão) pode excluir este comprovante.");
  if (m.includes("venda_comprovante_excluir")) throw new Error("Excluir comprovante ainda não foi liberado no banco (migration 0542).");
  throw new Error(m);
}

/** Financeiro: a fila de comprovantes a conferir. */
export async function comprovantesAConferir(): Promise<ComprovanteVenda[]> {
  const { data } = await supabase.rpc("venda_comprovantes_a_conferir");
  return Array.isArray(data) ? (data as ComprovanteVenda[]) : [];
}

/** Financeiro: conferir (conta como pago) ou recusar (volta pro vendedor). */
export async function conferirComprovante(id: string, decisao: "conferido" | "recusado", obs?: string): Promise<void> {
  const { error } = await supabase.rpc("venda_comprovante_conferir", { p_id: id, p_decisao: decisao, p_obs: obs ?? null });
  if (error) throw new Error(error.message);
}

const SITUACAO: Record<ComprovanteVenda["status"], { t: string; tom: "rel" | "aviso" | "erro" }> = {
  conferido: { t: "Conferido pelo Financeiro ✓", tom: "rel" },
  a_conferir: { t: "Aguardando o Financeiro conferir", tom: "aviso" },
  recusado: { t: "Recusado pelo Financeiro", tom: "erro" },
};

/** De onde o comprovante sai (igual ao ContextoPix). */
export interface ContextoComprovante { ref: string | null; cliente: string }

/**
 * Bloco "Anexar comprovante" de UMA linha de pagamento (Pix entrada / à vista).
 * Mostra o comprovante desta linha (ordem) se já houver; senão, deixa anexar.
 */
export default function AnexarComprovante({ valor, ordem, contexto, comps }: {
  valor: number;
  ordem: number;
  contexto: ContextoComprovante;
  comps: ComprovantesDoRef;
}) {
  const [subindo, setSubindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState(false);
  const [excluindo, setExcluindo] = useState<"nao" | "confirmar" | "sim">("nao");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const valorOk = Math.round(valor * 100) / 100;
  const atual = comps.lista.find((c) => c.ordem === ordem && c.status !== "recusado")
    ?? comps.lista.find((c) => c.ordem === ordem);

  async function anexar(file: File) {
    setErro(null);
    if (!contexto.ref) { setErro("Abra a venda a partir do Card ou da ficha do cliente pra anexar o comprovante."); return; }
    if (!(valorOk > 0)) { setErro("Coloque o valor da linha primeiro."); return; }
    if (file.size > 10 * 1024 * 1024) { setErro("Arquivo muito grande (máximo 10 MB)."); return; }
    setSubindo(true);
    try {
      const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
      const path = `${contexto.ref}/${ordem}-${Date.now()}.${ext}`;
      const up = await supabase.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || undefined });
      if (up.error) throw new Error(up.error.message);
      const { error } = await supabase.rpc("venda_comprovante_anexar", {
        p_ref: contexto.ref, p_ordem: ordem, p_valor: valorOk, p_cliente: contexto.cliente, p_path: path, p_obs: null,
      });
      if (error) throw new Error(error.message);
      await comps.recarregar();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setSubindo(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  /** Tira o comprovante desta linha (só antes de o Financeiro conferir). Trocar = excluir e abrir o anexo. */
  async function excluir(id: string, depois?: "trocar") {
    setErro(null);
    setExcluindo("sim");
    try {
      await excluirComprovante(id);
      await comps.recarregar();
      if (depois === "trocar") inputRef.current?.click();
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setExcluindo("nao");
    }
  }

  async function abrir(path: string) {
    setAbrindo(true);
    const url = await urlComprovante(path);
    setAbrindo(false);
    if (url) window.open(url, "_blank", "noreferrer");
    else setErro("Não deu pra abrir o comprovante.");
  }

  if (atual && atual.status !== "recusado") {
    const s = SITUACAO[atual.status];
    return (
      <div className="mt-2 rounded-lg px-3 py-2 text-[12.5px] flex flex-wrap items-center gap-2" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
        <span aria-hidden>📎</span>
        <b>Comprovante anexado · {brl(Number(atual.valor))}</b>
        <Etiqueta tom={s.tom}>{s.t}</Etiqueta>
        <span className="flex-1" />
        <button type="button" className="underline" disabled={abrindo} onClick={() => void abrir(atual.arquivo_path)}>{abrindo ? "abrindo…" : "ver comprovante"}</button>
        {atual.status === "a_conferir" && excluindo === "nao" && (
          <>
            <button type="button" className="underline" onClick={() => void excluir(atual.id, "trocar")}
              title="Exclui este comprovante e já abre para anexar o certo">trocar</button>
            <button type="button" className="underline" style={{ color: "var(--err-ink)" }} onClick={() => setExcluindo("confirmar")}>excluir</button>
          </>
        )}
        {excluindo === "confirmar" && (
          <span className="flex items-center gap-2">
            <span>Excluir este comprovante?</span>
            <button type="button" className="font-semibold underline" style={{ color: "var(--err-ink)" }} onClick={() => void excluir(atual.id)}>sim, excluir</button>
            <button type="button" className="underline" onClick={() => setExcluindo("nao")}>não</button>
          </span>
        )}
        {excluindo === "sim" && <span>excluindo…</span>}
        {atual.status === "conferido" && <span className="w-full text-[11.5px]" style={{ color: "var(--ink3)" }}>Já conferido. Para mudar, peça ao Financeiro.</span>}
        {erro && <span className="w-full text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</span>}
        <input ref={inputRef} type="file" accept="image/*,application/pdf" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void anexar(f); }} />
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-1">
      {atual?.status === "recusado" && (
        <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>
          O Financeiro recusou o comprovante anterior{atual.recusa_motivo ? `: ${atual.recusa_motivo}` : "."} Anexe o correto.
        </p>
      )}
      <input ref={inputRef} type="file" accept="image/*,application/pdf" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void anexar(f); }} />
      <Botao variante="secundario" disabled={subindo || !(valorOk > 0)} onClick={() => inputRef.current?.click()}
        title="Suba o comprovante do pagamento (Pix na chave ou transferência). O Financeiro confere antes de contar como pago.">
        {subindo ? "Enviando…" : valorOk > 0 ? `Anexar comprovante de ${brl(valorOk)}` : "Anexar comprovante (coloque o valor)"}
      </Botao>
      <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Foto ou PDF do comprovante. Entra como “a conferir”: o Financeiro valida antes de contar como pago.</p>
      {erro && <p className="text-[12px]" style={{ color: "var(--err-ink)" }}>{erro}</p>}
    </div>
  );
}
