// src/fin-stfv/Anexos.tsx — anexos do lançamento (Storage privado "stfv-anexos", só membros).
import { useEffect, useState } from "react";
import { fin, ok } from "./db";
import { Botao, msgErro } from "./comp";

interface Anexo { id: string; nome: string; caminho: string; tamanho: number | null; criado_em: string }
const kb = (n: number | null) => (n == null ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function Anexos({ lancamentoId }: { lancamentoId: string }) {
  const [lista, setLista] = useState<Anexo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [rodada, setRodada] = useState(0);
  useEffect(() => {
    fin.from("stfv_anexos").select("*").eq("lancamento_id", lancamentoId).order("criado_em")
      .then((r) => { try { setLista(ok(r) as Anexo[]); } catch (e) { setErro(msgErro(e)); } });
  }, [lancamentoId, rodada]);

  async function enviar(arqs: FileList | null) {
    if (!arqs?.length) return;
    setEnviando(true); setErro(null);
    try {
      for (const a of Array.from(arqs)) {
        if (a.size > 20 * 1048576) throw new Error(`"${a.name}" passa de 20 MB.`);
        const caminho = `${lancamentoId}/${crypto.randomUUID()}-${a.name.replace(/[^\w.\-]+/g, "_")}`;
        const up = await fin.storage.from("stfv-anexos").upload(caminho, a, { contentType: a.type || undefined });
        if (up.error) throw up.error;
        ok(await fin.from("stfv_anexos").insert({ lancamento_id: lancamentoId, nome: a.name, caminho, tamanho: a.size }));
      }
      setRodada((r) => r + 1);
    } catch (e) { setErro(msgErro(e)); } finally { setEnviando(false); }
  }
  async function abrir(a: Anexo) {
    const r = await fin.storage.from("stfv-anexos").createSignedUrl(a.caminho, 120);
    if (r.error) return setErro(r.error.message);
    window.open(r.data.signedUrl, "_blank", "noopener");
  }
  async function excluir(a: Anexo) {
    if (!confirm(`Excluir o anexo "${a.nome}"?`)) return;
    try {
      const r = await fin.storage.from("stfv-anexos").remove([a.caminho]);
      if (r.error) throw r.error;
      ok(await fin.from("stfv_anexos").delete().eq("id", a.id));
      setRodada((x) => x + 1);
    } catch (e) { setErro(msgErro(e)); }
  }
  return (
    <div>
      <div className="stfv-sec" style={{ display: "flex", alignItems: "center", gap: 10 }}>
        Anexos
        <label className="qs-btn qs-btn--sm" style={{ cursor: enviando ? "wait" : "pointer", fontWeight: 500 }}>
          {enviando ? "Enviando…" : "Inserir anexos"}
          <input type="file" multiple style={{ display: "none" }} disabled={enviando} onChange={(e) => { void enviar(e.target.files); e.target.value = ""; }} />
        </label>
      </div>
      {erro && <p role="alert" style={{ color: "var(--err-ink)", fontSize: 13 }}>{erro}</p>}
      {lista === null ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Carregando…</p> : !lista.length ? <p style={{ fontSize: 13, color: "var(--ink3)" }}>Nenhum anexo.</p> : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {lista.map((a) => (
            <li key={a.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", fontSize: 13 }}>
              <button type="button" style={{ color: "var(--rel-ink)", fontWeight: 600, textAlign: "left" }} onClick={() => abrir(a)}>{a.nome}</button>
              <span style={{ color: "var(--ink3)", fontSize: 11.5 }}>{kb(a.tamanho)}</span>
              <Botao variante="fantasma" onClick={() => excluir(a)} aria-label={`Excluir ${a.nome}`}>Excluir</Botao>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
