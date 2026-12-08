// src/expedicoes/rooming/PedidosDivisao.tsx
// Painel "Quem divide com quem" no topo do Rooming (Bruno, 08/12/2026): cada par/
// grupo que deve ficar junto, se já está no mesmo quarto, e DE ONDE VEM a
// informação (Ops, venda, inscrição, app) com o texto exato e quem/quando.
// A lógica é pura, em origem.ts.
import { useMemo, useState } from "react";
import { Selo } from "../ui";
import type { PassageiroRow } from "../lib/database";
import { calcularPedidos, fraseDaFonte, ROTULO_FONTE, type PedidoDivisao, type TipoFonte } from "./origem";
import type { Rooming } from "./calculos";
import { primeiroNome } from "./calculos";

const COR_FONTE: Record<TipoFonte, { fundo: string; texto: string }> = {
  ops: { fundo: "#DBEAFE", texto: "#1D4ED8" },
  venda: { fundo: "#DCFCE7", texto: "#15803D" },
  inscricao: { fundo: "#FEF3C7", texto: "#B45309" },
  dividir_com: { fundo: "#FCE7F3", texto: "#BE185D" },
};

type Situacao = "juntos" | "separados" | "a_alocar" | "sem_quartos";

/** Os membros estão no mesmo quarto em todos os hotéis onde vão juntos? */
function situacaoDoPedido(p: PedidoDivisao<PassageiroRow>, r: Rooming): Situacao {
  if (!r.trechos.length) return "sem_quartos";
  let algumFalta = false;
  for (const t of r.trechos) {
    const relevantes = new Set(r.paxRelevantes(t).map((x) => x.id));
    const aqui = p.membros.filter((m) => relevantes.has(m.id));
    if (aqui.length < 2) continue;
    const quartos = new Set<string>();
    for (const m of aqui) {
      const q = r.quartoDoPaxNoTrecho(m.id, t);
      if (q) quartos.add(q); else algumFalta = true;
    }
    if (quartos.size > 1) return "separados";
  }
  return algumFalta ? "a_alocar" : "juntos";
}

const SELO_SITUACAO: Record<Situacao, { tom: "ok" | "erro" | "aviso" | "neutro"; texto: string }> = {
  juntos: { tom: "ok", texto: "no mesmo quarto" },
  separados: { tom: "erro", texto: "em quartos diferentes" },
  a_alocar: { tom: "aviso", texto: "falta alocar" },
  sem_quartos: { tom: "neutro", texto: "sem quartos ainda" },
};

export default function PedidosDivisao({ r, nomesUsuarios }: { r: Rooming; nomesUsuarios?: Record<string, string> }) {
  const [aberto, setAberto] = useState(true);
  const { pedidos, semPar } = useMemo(() => calcularPedidos(r.paxAtivos), [r.paxAtivos]);
  const nomeDe = (id: string) => nomesUsuarios?.[id] ?? null;
  if (!pedidos.length && !semPar.length) return null;

  const situacoes = pedidos.map((p) => situacaoDoPedido(p, r));
  const separados = situacoes.filter((s) => s === "separados").length;

  return (
    <section className="rounded-xl overflow-hidden" style={{ border: "1px solid var(--line)", background: "var(--card)" }}>
      <button type="button" onClick={() => setAberto((a) => !a)} aria-expanded={aberto}
        className="w-full flex items-center gap-2 px-3 py-2 text-left" style={{ background: "var(--card2)" }}>
        <span className="font-bold text-[13px] flex-1" style={{ color: "var(--ink)" }}>
          Quem divide com quem <span className="font-normal" style={{ color: "var(--ink3)" }}>· {pedidos.length} pedido(s){semPar.length ? ` · ${semPar.length} sem par` : ""}</span>
        </span>
        {separados > 0 && <Selo tom="erro">{separados} em quartos diferentes</Selo>}
        <span className="text-[12px]" style={{ color: "var(--ink3)" }}>{aberto ? "Recolher" : "Ver"}</span>
      </button>
      {aberto && (
        <div className="divide-y" style={{ borderColor: "var(--line)" }}>
          {pedidos.map((p, i) => {
            const s = SELO_SITUACAO[situacoes[i]];
            const cor = r.conexaoByPax.get(p.membros[0].id)?.cor;
            return (
              <div key={p.chave} className="px-3 py-2.5" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-center gap-2 flex-wrap">
                  {cor && <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: cor }} />}
                  <span className="text-[13px] font-semibold" style={{ color: "var(--ink)" }} title={p.membros.map((m) => m.nome_completo).join(" + ")}>
                    {p.membros.map((m) => primeiroNome(m.nome_completo)).join(" + ")}
                  </span>
                  <Selo tom={s.tom}>{s.texto}</Selo>
                </div>
                <ul className="mt-1 space-y-0.5">
                  {p.fontes.map((f, j) => (
                    <li key={j} className="flex items-start gap-1.5 text-[11.5px]" style={{ color: "var(--ink2)" }}>
                      <span className="inline-flex items-center rounded-full px-1.5 py-px text-[10px] font-bold flex-shrink-0 mt-px"
                        style={{ background: COR_FONTE[f.tipo].fundo, color: COR_FONTE[f.tipo].texto }}>{ROTULO_FONTE[f.tipo]}</span>
                      <span>{fraseDaFonte(f, nomeDe)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {semPar.length > 0 && (
            <div className="px-3 py-2.5">
              <p className="text-[11.5px] font-bold mb-1" style={{ color: "var(--ink3)" }}>Pediram alguém que não achamos nesta expedição</p>
              <ul className="space-y-0.5">
                {semPar.map((x, i) => (
                  <li key={i} className="text-[11.5px]" style={{ color: "var(--ink2)" }}>
                    <b>{primeiroNome(x.autor.nome_completo)}</b> escreveu “{x.nome}”
                    {x.campo === "acompanhante_nome" ? " como acompanhante (inscrição)" : " em dividir o quarto com (inscrição/app)"}
                    {x.motivo === "varios" ? " — mais de uma pessoa tem esse nome" : " — ninguém com esse nome na expedição"}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
