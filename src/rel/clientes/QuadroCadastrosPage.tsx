// src/rel/clientes/QuadroCadastrosPage.tsx
// -----------------------------------------------------------------------------
// QUADRO DE CADASTROS (17/12/2026): quem já comprou, em "Dados incompletos" e
// "Dados completos". Não se arrasta: a coluna é calculada pelo banco (0536) a
// partir da ficha, então preencher o último dado é o que muda o cartão de lado.
// Busca e filtros vão no endereço: voltar da ficha traz o quadro como estava.
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui";
import { supabase } from "@/lib/supabase";
import { gravarParamNoHash, lerParamDoHash } from "@/lib/hashQuery";
import { hojeSP } from "../lib/viagens";
import { Aviso, Avatar, Botao, Entrada, Etiqueta } from "../ui";
import { ORDEM_FALTAS, QUANDO, lerQuando, rotuloFalta, textoEmbarque, urgente, type CartaoCadastro, type Quadro, type Quando } from "./quadroCadastros";

const LOTE = 60;

function Cartao({ c, hoje, onAbrir }: { c: CartaoCadastro; hoje: string; onAbrir: (id: string) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onAbrir(c.id)} className="rel-card rel-linha w-full text-left p-3 space-y-2">
        <span className="flex items-center gap-2.5">
          <Avatar nome={c.nome} tamanho={32} />
          <span className="min-w-0 flex-1">
            <b className="block truncate text-[13.5px]" style={{ color: "var(--ink)" }}>{c.nome}</b>
            <span className="block truncate text-[12px]" style={{ color: "var(--ink3)" }}>{c.viagem}</span>
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: urgente(c, hoje) ? "var(--err-ink)" : "var(--ink2)" }}>
          <span className={urgente(c, hoje) ? "font-semibold" : undefined}>{textoEmbarque(c, hoje)}</span>
          {c.comprador && <span style={{ color: "var(--ink3)" }}>· viaja com {c.comprador}</span>}
        </span>
        {c.faltando.length > 0 && (
          <span className="flex flex-wrap gap-1">
            <span className="sr-only">Falta: </span>
            {c.faltando.map((k) => <Etiqueta key={k} tom={k === "passaporte_vencido" ? "erro" : "aviso"}>{rotuloFalta(k)}</Etiqueta>)}
          </span>
        )}
      </button>
    </li>
  );
}

function Coluna({ titulo, cor, total, cartoes, vazio, hoje, carregando, onAbrir, onMais }: {
  titulo: string; cor: string; total: number; cartoes: CartaoCadastro[]; vazio: string; hoje: string; carregando: boolean;
  onAbrir: (id: string) => void; onMais: () => void;
}) {
  return (
    <section aria-label={titulo} className="rounded-2xl p-3 min-w-0" style={{ background: "var(--card2)", borderTop: `3px solid ${cor}` }}>
      <h2 className="flex items-center justify-between gap-2 px-1 mb-3 text-[14px] font-bold" style={{ color: "var(--ink)" }}>
        {titulo}<span className="tabular-nums text-[13px]" style={{ color: "var(--ink2)" }}>{total}</span>
      </h2>
      {cartoes.length === 0
        ? <p className="px-1 py-6 text-center text-[13px]" style={{ color: "var(--ink3)" }}>{carregando ? "Carregando…" : vazio}</p>
        : <ul className="space-y-2">{cartoes.map((c) => <Cartao key={c.id} c={c} hoje={hoje} onAbrir={onAbrir} />)}</ul>}
      {cartoes.length < total && (
        <div className="mt-3 text-center">
          <Botao onClick={onMais} disabled={carregando}>Mostrar mais ({total - cartoes.length})</Botao>
        </div>
      )}
    </section>
  );
}

export default function QuadroCadastrosPage({ onAbrir }: { onAbrir: (id: string) => void }) {
  const [busca, setBusca] = useState(() => lerParamDoHash("busca") ?? "");
  const [quando, setQuando] = useState<Quando>(() => lerQuando(lerParamDoHash("quando")));
  const [falta, setFalta] = useState(() => lerParamDoHash("falta") ?? "");
  const [limite, setLimite] = useState(LOTE);
  const [d, setD] = useState<Quadro | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const pedido = useRef(0); // resposta velha não passa por cima da nova

  const carregar = useCallback(async () => {
    const n = ++pedido.current;
    setCarregando(true);
    const { data, error } = await supabase.rpc("rel_quadro_cadastros", { p_busca: busca.trim() || null, p_quando: quando, p_falta: falta || null, p_limite: limite });
    if (n !== pedido.current) return;
    setCarregando(false);
    if (error) { setErro(/rel_quadro_cadastros|schema cache/.test(error.message) ? "Falta rodar o SQL 0536 no Supabase do QS." : error.message); return; }
    setErro(null); setD(data as Quadro);
  }, [busca, quando, falta, limite]);

  useEffect(() => {
    const t = setTimeout(() => void carregar(), 250);
    return () => clearTimeout(t);
  }, [carregar]);
  useEffect(() => {
    gravarParamNoHash("busca", busca.trim()); gravarParamNoHash("quando", quando === "frente" ? null : quando); gravarParamNoHash("falta", falta);
  }, [busca, quando, falta]);
  // Outra pessoa preencheu: o cartão muda de lado sem recarregar a página.
  useEffect(() => {
    const ver = () => { if (document.visibilityState === "visible") void carregar(); };
    const t = setInterval(ver, 60_000);
    window.addEventListener("focus", ver);
    return () => { clearInterval(t); window.removeEventListener("focus", ver); };
  }, [carregar]);

  const hoje = hojeSP();
  const filtrar = (f: () => void) => { setLimite(LOTE); f(); };

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <div>
        <h1 className="text-xl font-bold" style={{ color: "var(--ink)" }}>Cadastros</h1>
        <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Quem já comprou e o que falta na ficha. Preencheu tudo, o cartão passa sozinho para “Dados completos”.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Quais clientes" value={quando} onChange={(v) => filtrar(() => setQuando(lerQuando(v)))}
          options={QUANDO.map((o) => ({ ...o, count: d?.quando[o.value] }))} />
        <div className="flex-1 min-w-[200px]">
          <Entrada type="search" value={busca} onChange={(e) => filtrar(() => setBusca(e.target.value))} placeholder="Buscar por nome, viagem, CPF ou telefone" aria-label="Buscar cliente" />
        </div>
        <select className="rel-input" style={{ width: "auto" }} aria-label="Filtrar pelo que falta" value={falta} onChange={(e) => filtrar(() => setFalta(e.target.value))}>
          <option value="">Qualquer dado faltando</option>
          {ORDEM_FALTAS.map((k) => <option key={k} value={k}>{rotuloFalta(k)} ({d?.faltas[k] ?? 0})</option>)}
        </select>
      </div>
      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {(d || !erro) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          <Coluna titulo="Dados incompletos" cor="var(--warn-ink)" total={d?.incompletos_total ?? 0} cartoes={d?.incompletos ?? []} hoje={hoje} carregando={carregando}
            vazio="Ninguém com dado faltando aqui." onAbrir={onAbrir} onMais={() => setLimite((x) => x + LOTE)} />
          <Coluna titulo="Dados completos" cor="var(--rel)" total={d?.completos_total ?? 0} cartoes={d?.completos ?? []} hoje={hoje} carregando={carregando}
            vazio="Ninguém com o cadastro completo aqui ainda." onAbrir={onAbrir} onMais={() => setLimite((x) => x + LOTE)} />
        </div>
      )}
    </div>
  );
}
