// src/venda/BuscaPessoa.tsx
// -----------------------------------------------------------------------------
// 02/12 (Bruno): "Já é cliente? Procure" — busca na hora por nome, CPF ou
// telefone, primeiro nas fichas do QS, depois nos contatos do Bitrix. Escolheu,
// a tela preenche os campos (quem chama decide como, com camposDaSugestao /
// extrasDaSugestao de ./buscaPessoaRegras). Espera 300 ms depois da última tecla e só
// procura com 3 letras ou 8 dígitos. Usado no Subir venda (quem comprou e quem
// vai junto: QuemViaja, BlocoExpedicao) e no "Quem vai" do cartão (EditarQuemVai).
// -----------------------------------------------------------------------------
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { detalheDaSugestao, termoBuscavel, type ResultadoBusca, type SugestaoPessoa } from "./buscaPessoaRegras";

async function buscarPessoa(termo: string): Promise<ResultadoBusca> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error("Sessão expirada. Entre de novo.");
  const r = await fetch("/api/closer?acao=buscar-pessoa", {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ acao: "buscar-pessoa", termo }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `A busca falhou (HTTP ${r.status}).`);
  const o = j as Partial<ResultadoBusca>;
  return { qs: o.qs ?? [], bitrix: o.bitrix ?? [], bitrixErro: o.bitrixErro };
}

export default function BuscaPessoa({ onEscolher, rotulo = "Já é cliente? Procure no QS e no Bitrix", ocultarClientes = [] }: {
  onEscolher: (s: SugestaoPessoa) => void;
  rotulo?: string;
  /** Fichas que já estão na venda (não aparecem de novo). */
  ocultarClientes?: readonly (string | null | undefined)[];
}) {
  const [termo, setTermo] = useState("");
  const [res, setRes] = useState<ResultadoBusca | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const pedido = useRef(0);

  useEffect(() => {
    const t = termo.trim();
    if (!termoBuscavel(t)) { setRes(null); setErro(null); setCarregando(false); return; }
    const n = ++pedido.current;
    setCarregando(true);
    const timer = setTimeout(() => {
      buscarPessoa(t)
        .then((r) => { if (n === pedido.current) { setRes(r); setErro(null); } })
        .catch((e: Error) => { if (n === pedido.current) { setRes(null); setErro(e.message); } })
        .finally(() => { if (n === pedido.current) setCarregando(false); });
    }, 300);
    return () => clearTimeout(timer);
  }, [termo]);

  const ocultos = new Set(ocultarClientes.filter(Boolean));
  const qs = (res?.qs ?? []).filter((s) => !s.cliente_id || !ocultos.has(s.cliente_id));
  const bitrix = res?.bitrix ?? [];
  const escolher = (s: SugestaoPessoa) => { onEscolher(s); setTermo(""); setRes(null); setAberto(false); };

  const item = (s: SugestaoPessoa) => (
    <li key={`${s.origem}:${s.cliente_id ?? s.bitrix_contato_id}`}>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => escolher(s)}
        className="w-full text-left px-3 py-2 rounded-lg flex items-start gap-2 hover:opacity-90"
        style={{ background: "var(--card)", border: "1px solid var(--line)" }}>
        <span className="shrink-0 text-[11px] font-bold rounded-full px-2 py-0.5 mt-0.5"
          style={s.origem === "qs" ? { background: "var(--rel-soft)", color: "var(--rel-ink)" } : { background: "var(--card2)", color: "var(--ink2)", border: "1px solid var(--line)" }}>
          {s.origem === "qs" ? "QS" : "Bitrix"}
        </span>
        <span className="min-w-0">
          <span className="block text-[13.5px] font-semibold truncate" style={{ color: "var(--ink)" }}>{s.nome || "Sem nome"}</span>
          <span className="block text-[12px]" style={{ color: "var(--ink3)" }}>{detalheDaSugestao(s) || "sem documentos"}</span>
        </span>
      </button>
    </li>
  );

  const mostrar = aberto && termoBuscavel(termo);
  return (
    <div className="sm:col-span-2 relative">
      <span className="block text-xs font-semibold mb-1.5" style={{ color: "var(--ink2)" }}>{rotulo}</span>
      <input className="rel-input" value={termo} placeholder="Nome, CPF ou telefone…" autoComplete="off" aria-label={rotulo}
        onChange={(e) => { setTermo(e.target.value); setAberto(true); }}
        onFocus={() => setAberto(true)} onBlur={() => setAberto(false)}
        onKeyDown={(e) => { if (e.key === "Escape") setAberto(false); }} />
      {!termo.trim() && (
        <span className="block text-[11.5px] mt-1" style={{ color: "var(--ink3)" }}>Escolhendo alguém daqui, os dados já vêm preenchidos. Se não achar, preencha à mão abaixo.</span>
      )}
      {mostrar && (
        <div className="mt-1 rounded-xl p-2 space-y-2 absolute left-0 right-0 z-20 max-h-[320px] overflow-auto"
          style={{ background: "var(--card2)", border: "1px solid var(--line)", boxShadow: "0 8px 24px rgba(0,0,0,.12)" }}>
          {carregando && <p className="text-[12.5px] px-1" style={{ color: "var(--ink3)" }}>Procurando…</p>}
          {erro && <p className="text-[12.5px] px-1" style={{ color: "var(--err-ink)" }}>{erro}</p>}
          {!carregando && res && (
            <>
              {qs.length > 0 && (
                <div>
                  <p className="text-[11.5px] font-semibold px-1 mb-1" style={{ color: "var(--ink3)" }}>Já cadastrados no QS</p>
                  <ul className="space-y-1">{qs.map(item)}</ul>
                </div>
              )}
              {bitrix.length > 0 && (
                <div>
                  <p className="text-[11.5px] font-semibold px-1 mb-1" style={{ color: "var(--ink3)" }}>Contatos do Bitrix (ainda sem ficha no QS)</p>
                  <ul className="space-y-1">{bitrix.map(item)}</ul>
                </div>
              )}
              {res.bitrixErro && <p className="text-[12px] px-1" style={{ color: "var(--ink3)" }}>Bitrix: {res.bitrixErro}</p>}
              {!qs.length && !bitrix.length && (
                <p className="text-[12.5px] px-1" style={{ color: "var(--ink3)" }}>Ninguém encontrado. Preencha os dados à mão abaixo.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Etiqueta "veio do QS / do Bitrix" depois de escolher (fica no cartão da pessoa). */
export function OrigemDaPessoa({ clienteId, bitrixContatoId }: { clienteId?: string | null; bitrixContatoId?: string | null }) {
  if (!clienteId && !bitrixContatoId) return null;
  return (
    <span className="text-[11.5px] font-semibold rounded-full px-2 py-0.5"
      style={clienteId ? { background: "var(--rel-soft)", color: "var(--rel-ink)" } : { background: "var(--card2)", color: "var(--ink2)", border: "1px solid var(--line)" }}>
      {clienteId ? "Ficha do QS" : `Do Bitrix (contato ${bitrixContatoId}) — a ficha nasce ligada`}
    </span>
  );
}

/**
 * A busca dentro do cartão de uma pessoa: aberta enquanto o cartão está sem nome;
 * com nome, mostra de onde veio e um link "procurar no QS / Bitrix".
 */
export function BuscaNoCartao({ temNome, clienteId, bitrixContatoId, onEscolher, ocultarClientes }: {
  temNome: boolean;
  clienteId?: string | null;
  bitrixContatoId?: string | null;
  onEscolher: (s: SugestaoPessoa) => void;
  ocultarClientes?: readonly (string | null | undefined)[];
}) {
  const [abrir, setAbrir] = useState(false);
  if (!temNome || abrir) {
    return <BuscaPessoa ocultarClientes={ocultarClientes} onEscolher={(s) => { onEscolher(s); setAbrir(false); }} />;
  }
  return (
    <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
      <OrigemDaPessoa clienteId={clienteId} bitrixContatoId={bitrixContatoId} />
      <button type="button" className="text-[12.5px] font-semibold underline" style={{ color: "var(--rel-ink)" }} onClick={() => setAbrir(true)}>
        Procurar no QS / Bitrix
      </button>
    </div>
  );
}
