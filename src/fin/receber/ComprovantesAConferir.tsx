// src/fin/receber/ComprovantesAConferir.tsx
// -----------------------------------------------------------------------------
// COMPROVANTES A CONFERIR (16/12/2026). Pix pago direto na chave, anexado no Subir
// venda. O Financeiro vê o comprovante e CONFERE (conta como pago) ou RECUSA (volta
// pro vendedor com o motivo). Migration 0524; funções em @/venda/GerarComprovanteVenda.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Etiqueta } from "../ui";
import {
  comprovantesAConferir, conferirComprovante, urlComprovante, type ComprovanteVenda,
} from "@/venda/GerarComprovanteVenda";

const brl = (v: number | null | undefined) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

export default function ComprovantesAConferir({ onMudou }: { onMudou?: () => void }) {
  const [lista, setLista] = useState<ComprovanteVenda[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try { setLista(await comprovantesAConferir()); } catch (e) { setErro((e as Error).message); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function decidir(c: ComprovanteVenda, decisao: "conferido" | "recusado") {
    let motivo: string | undefined;
    if (decisao === "recusado") {
      const m = window.prompt("Por que recusar o comprovante? (o vendedor vê o motivo)");
      if (m === null) return;
      motivo = m.trim() || "Comprovante não confere.";
    }
    setOcupado(c.id); setErro(null);
    try {
      await conferirComprovante(c.id, decisao, motivo);
      await carregar();
      onMudou?.();
    } catch (e) {
      setErro(/sem-permissao/.test((e as Error).message) ? "Só o Financeiro confere comprovante." : (e as Error).message);
    } finally { setOcupado(null); }
  }

  async function abrir(c: ComprovanteVenda) {
    setAbrindo(c.id);
    const url = await urlComprovante(c.arquivo_path);
    setAbrindo(null);
    if (url) window.open(url, "_blank", "noreferrer");
    else setErro("Não deu pra abrir o comprovante.");
  }

  if (!lista.length && !erro) return null;

  return (
    <div className="rel-card p-4 space-y-3">
      <div className="flex items-center gap-2">
        <h2 className="text-[15px] font-bold flex-1" style={{ color: "var(--ink)" }}>Comprovantes a conferir</h2>
        <Etiqueta tom="aviso">{lista.length}</Etiqueta>
      </div>
      <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
        Pix pago direto na chave, anexado no Subir venda. Confira o comprovante: conferido conta como pago; recusado volta pro vendedor.
      </p>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      <ul className="space-y-1.5">
        {lista.map((c) => (
          <li key={c.id} className="rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-[13px]" style={{ background: "var(--card2)", border: "1px solid var(--line)" }}>
            <b style={{ color: "var(--ink)" }}>{brl(Number(c.valor))}</b>
            <span style={{ color: "var(--ink2)" }}>{c.cliente ?? "cliente não informado"}</span>
            <span className="text-[12px]" style={{ color: "var(--ink3)" }}>Pagamento {c.ordem} · anexado {hora(c.criado_em)}</span>
            <button type="button" className="underline text-[12px]" style={{ color: "var(--rel-ink)" }} disabled={abrindo === c.id} onClick={() => void abrir(c)}>
              {abrindo === c.id ? "abrindo…" : "ver comprovante"}
            </button>
            <span className="flex-1" />
            <Botao variante="fantasma" disabled={ocupado === c.id} onClick={() => void decidir(c, "recusado")}>Recusar</Botao>
            <Botao variante="primario" disabled={ocupado === c.id} onClick={() => void decidir(c, "conferido")}>{ocupado === c.id ? "…" : "Conferir (conta como pago)"}</Botao>
          </li>
        ))}
      </ul>
    </div>
  );
}
