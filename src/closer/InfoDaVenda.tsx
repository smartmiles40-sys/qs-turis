// src/closer/InfoDaVenda.tsx
// -----------------------------------------------------------------------------
// "INFORMAÇÕES DA VENDA" no cartão do closer (0451, 02/12).
//
// Bruno: "colocar para os closers colocarem informações da venda, de uma forma
// rápida e fácil — quantidade de pax, valor da venda (pacote, aéreo e etc) —
// sem ter que fechar a venda, algo para ir atualizando conforme eles forem
// tendo as informações daquele cliente".
//
// Salva SOZINHO (1 s depois de parar de digitar) — não tem botão. Tipo e valor
// são os mesmos do forecast (0450): vão pro Bitrix pelo espelho. Pax, destino,
// datas e observação ficam em qs_closer_negocios.previa e a ficha de
// fechamento já abre com eles.
// -----------------------------------------------------------------------------
import { useEffect, useRef, useState } from "react";
import { Campo, Entrada } from "@/rel/ui";
import { TIPOS_DE_VENDA, valorNumerico } from "@/components/sdr/agenda/DesfechoVenda";
import { brl, paxDaPrevia, salvarPrevia, type Negocio, type Previa } from "./lib";

type Estado = "parado" | "salvando" | "salvo" | "erro";

const valorParaTexto = (v: number | null | undefined) =>
  v != null && Number(v) > 0 ? Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 2 }) : "";

function Contador({ rotulo, dica, valor, onMudar, desligado }: { rotulo: string; dica: string; valor: number; onMudar: (n: number) => void; desligado?: boolean }) {
  const bt = "w-9 h-9 rounded-lg border text-[18px] font-semibold leading-none disabled:opacity-40";
  return (
    <div className="flex flex-col items-center gap-1 min-w-0">
      <span className="text-[12px] font-semibold" style={{ color: "var(--ink2)" }}>{rotulo}</span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={bt} style={{ borderColor: "var(--line)", color: "var(--ink2)" }} aria-label={`Menos ${rotulo.toLowerCase()}`}
          disabled={desligado || valor <= 0} onClick={() => onMudar(valor - 1)}>−</button>
        <span className="w-7 text-center text-[17px] font-bold tabular-nums" style={{ color: "var(--ink)" }} aria-live="polite">{valor}</span>
        <button type="button" className={bt} style={{ borderColor: "var(--line)", color: "var(--ink2)" }} aria-label={`Mais ${rotulo.toLowerCase()}`}
          disabled={desligado || valor >= 99} onClick={() => onMudar(valor + 1)}>+</button>
      </div>
      <span className="text-[11px]" style={{ color: "var(--ink3)" }}>{dica}</span>
    </div>
  );
}

export default function InfoDaVenda({ n, onSalvou, travado }: { n: Negocio; onSalvou?: () => void; travado?: boolean }) {
  const [p, setP] = useState<Previa>(() => ({ ...(n.previa ?? {}) }));
  const [tipo, setTipo] = useState(n.tipo_venda ?? "");
  const [valor, setValor] = useState(valorParaTexto(n.valor_previsto));
  const [estado, setEstado] = useState<Estado>("parado");
  const [erro, setErro] = useState<string | null>(null);
  const salvo = useRef({ tipo: n.tipo_venda ?? "", valor: n.valor_previsto != null ? Number(n.valor_previsto) : null });
  const timer = useRef<number | null>(null);
  const pendente = useRef(false);
  const atual = useRef({ p, tipo, valor });
  atual.current = { p, tipo, valor };

  // Trocou de cartão: recomeça com o que está no banco.
  useEffect(() => {
    setP({ ...(n.previa ?? {}) }); setTipo(n.tipo_venda ?? ""); setValor(valorParaTexto(n.valor_previsto));
    salvo.current = { tipo: n.tipo_venda ?? "", valor: n.valor_previsto != null ? Number(n.valor_previsto) : null };
    setEstado("parado"); setErro(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n.id]);

  async function salvarAgora() {
    if (timer.current) { window.clearTimeout(timer.current); timer.current = null; }
    if (!pendente.current) return;
    pendente.current = false;
    const { p: pv, tipo: tp, valor: vl } = atual.current;
    const vNum = valorNumerico(vl);
    const extra: { valor?: number | null; tipo?: string | null } = {};
    if (tp !== salvo.current.tipo) extra.tipo = tp || null;
    if ((vNum ?? null) !== salvo.current.valor) extra.valor = vNum;
    // Campo vazio vai como "" (o banco apaga a chave).
    const envio: Record<string, unknown> = {};
    for (const k of ["adultos", "criancas", "bebes", "destino", "ida", "volta", "obs"] as const) envio[k] = pv[k] ?? "";
    setEstado("salvando"); setErro(null);
    try {
      await salvarPrevia(n.id, envio as Previa, extra);
      if (extra.tipo !== undefined) salvo.current.tipo = tp;
      if (extra.valor !== undefined) salvo.current.valor = vNum;
      setEstado("salvo");
      onSalvou?.();
    } catch (e) {
      pendente.current = true;
      setEstado("erro"); setErro(e instanceof Error ? e.message : "Não salvou.");
    }
  }
  const agendar = () => {
    pendente.current = true;
    setEstado("parado");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void salvarAgora(), 1000);
  };
  // Saiu do cartão no meio da digitação: salva o que tinha.
  useEffect(() => () => { if (pendente.current) void salvarAgora(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const muda = <K extends keyof Previa>(k: K, v: Previa[K]) => { setP((x) => ({ ...x, [k]: v })); agendar(); };
  const pax = paxDaPrevia(p);
  const vNum = valorNumerico(valor);
  const porPessoa = vNum && pax > 0 ? vNum / pax : null;

  return (
    <section className="rel-card p-4 flex flex-col gap-3" aria-label="Informações da venda"
      style={!tipo || !vNum ? { borderColor: "var(--warn-line)" } : undefined}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink)" }}>Informações da venda</h2>
        <span className="text-[12px]" role="status" style={{ color: estado === "erro" ? "var(--err-ink)" : "var(--ink3)" }}>
          {estado === "salvando" ? "Salvando…" : estado === "salvo" ? "✓ Salvo" : estado === "erro" ? "Não salvou" : "Salva sozinho"}
        </span>
      </div>
      <p className="text-[12px] -mt-1.5" style={{ color: "var(--ink3)" }}>
        Vá preenchendo conforme o cliente for contando. Não fecha a venda. Tipo e valor também vão pro card no Bitrix.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <Campo rotulo="O que ele vai comprar">
          <select className="rel-input" value={tipo} disabled={travado} onChange={(e) => { setTipo(e.target.value); agendar(); }}
            style={!tipo ? { borderColor: "var(--warn-line)" } : undefined}>
            <option value="">Escolha…</option>
            {TIPOS_DE_VENDA.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Valor da venda (R$)" dica={porPessoa ? `≈ ${brl(porPessoa)} por pessoa` : "O total que você espera fechar."}>
          <Entrada inputMode="decimal" placeholder="Ex.: 32.000" value={valor} disabled={travado}
            onChange={(e) => { setValor(e.target.value.replace(/[^\d.,]/g, "")); agendar(); }} onBlur={() => void salvarAgora()}
            style={!vNum ? { borderColor: "var(--warn-line)" } : undefined} />
        </Campo>
      </div>

      <div className="rounded-xl px-2 py-3 grid grid-cols-3 gap-1" style={{ background: "var(--card2)" }}>
        <Contador rotulo="Adultos" dica="12+ anos" valor={p.adultos ?? 0} desligado={travado} onMudar={(v) => muda("adultos", v)} />
        <Contador rotulo="Crianças" dica="2 a 11" valor={p.criancas ?? 0} desligado={travado} onMudar={(v) => muda("criancas", v)} />
        <Contador rotulo="Bebês" dica="até 2" valor={p.bebes ?? 0} desligado={travado} onMudar={(v) => muda("bebes", v)} />
      </div>
      {pax > 0 && <p className="text-[12.5px] -mt-1 text-center" style={{ color: "var(--ink2)" }}><b>{pax}</b> {pax === 1 ? "passageiro" : "passageiros"}</p>}

      <Campo rotulo="Destino">
        <Entrada placeholder="Ex.: Japão, Disney, Lisboa…" maxLength={200} value={p.destino ?? ""} disabled={travado}
          onChange={(e) => muda("destino", e.target.value)} onBlur={() => void salvarAgora()} />
      </Campo>
      <div className="grid grid-cols-2 gap-2.5">
        <Campo rotulo="Ida (prevista)"><Entrada type="date" value={p.ida ?? ""} disabled={travado} onChange={(e) => muda("ida", e.target.value)} /></Campo>
        <Campo rotulo="Volta (prevista)"><Entrada type="date" value={p.volta ?? ""} min={p.ida || undefined} disabled={travado} onChange={(e) => muda("volta", e.target.value)} /></Campo>
      </div>
      <Campo rotulo="Anotações da venda">
        <textarea className="rel-input" rows={2} maxLength={2000} placeholder="Ex.: quer hotel perto do parque; orçamento até 40 mil; decide com a esposa." value={p.obs ?? ""} disabled={travado}
          onChange={(e) => muda("obs", e.target.value)} onBlur={() => void salvarAgora()} />
      </Campo>
      {erro && <p className="text-[12.5px]" role="alert" style={{ color: "var(--err-ink)" }}>{erro} Vou tentar de novo na próxima mudança.</p>}
    </section>
  );
}
