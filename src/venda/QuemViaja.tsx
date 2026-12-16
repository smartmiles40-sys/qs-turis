// src/venda/QuemViaja.tsx
// -----------------------------------------------------------------------------
// QUEM VIAJA numa venda SEM expedição (pacote, aéreo, hospedagem…) — 0351,
// Bruno 09/11/2026: "quando sobe uma venda e a pessoa tem família, não tem
// lugar fácil de ver que é uma família". A expedição já tinha a lista dela
// (BlocoExpedicao); aqui o resto ganha a mesma coisa: quem vai junto, o vínculo,
// os documentos (DadosDoViajante — o mesmo componente) e, opcional, o valor de
// cada um. Valor por pessoa é o que vira o card FILHO no Bitrix (cada card =
// 1 venda com o próprio valor); sem valor, tudo fica no titular.
// Vira qs_venda_pessoas pela venda_subir (viajantes com `item`).
//
// 02/12 (Bruno): o vínculo pode ser com QUALQUER pessoa da lista ("Cônjuge de Ana"),
// não só com o titular (CampoVinculo, 0445); e cada pessoa nova tem a busca na hora
// no QS e no Bitrix (BuscaNoCartao) — escolheu, os dados vêm preenchidos.
// -----------------------------------------------------------------------------
import { Botao, Campo, Entrada } from "@/rel/ui";
import { brl } from "@/closer/lib";
import { viajanteNovo } from "./api";
import { VINCULOS_VIAJANTE, lerValor, limparVinculosDe, sugestoesDaFicha, trocarPessoaNaLista, viajanteDaFicha, type AcompFicha, type Viajante, type VinculoViajante } from "./vendaRegras";
import DadosDoViajante from "./DadosDoViajante";
import CampoVinculo from "./CampoVinculo";
import { BuscaNoCartao } from "./BuscaPessoa";
import { acompanhanteDaSugestao } from "./buscaPessoaRegras";

export default function QuemViaja({ viajantes, nomeComprador, dataViagem, totalVenda, onViajantes, modo = "tudo", daFicha = [], internacional = false }: {
  /** 30/11: viagem internacional → avisa que o passaporte é com o Relacionamento. */
  internacional?: boolean;
  viajantes: Viajante[];
  nomeComprador: string;
  dataViagem?: string | null;
  totalVenda: number;
  onViajantes: (v: Viajante[]) => void;
  /**
   * Sprint final (11/11): "pessoas" = passo 1 (quem vai, com vínculo à vista, sem valor);
   * "valores" = passo 3 de venda sem expedição (só o valor de cada um, opcional);
   * "tudo" = como era (pessoas + valor).
   */
  modo?: "tudo" | "pessoas" | "valores";
  /** 26/11: família cadastrada na ficha do comprador (vira botão de um toque). */
  daFicha?: readonly AcompFicha[];
}) {
  const lista = viajantes.some((v) => v.comprador) ? viajantes : [viajanteNovo(true), ...viajantes];
  const mudar = (chave: string, p: Partial<Viajante>) => onViajantes(lista.map((v) => (v.chave === chave ? { ...v, ...p } : v)));
  // 0445: quem era "de" quem saiu volta pro titular (limparVinculosDe).
  const tirar = (chave: string) => onViajantes(limparVinculosDe(lista.filter((x) => x.chave !== chave)
    .map((x) => ({ ...x, responsavel: x.responsavel === chave ? "" : x.responsavel }))));
  const acomp = lista.filter((v) => !v.comprador);
  const sugestoes = sugestoesDaFicha(daFicha, lista);
  const somaAcomp = Math.round(acomp.reduce((s, v) => s + (lerValor(v.valor_contratado) ?? 0), 0) * 100) / 100;
  const titular = Math.max(Math.round((totalVenda - somaAcomp) * 100) / 100, 0);

  if (modo === "valores") {
    if (!acomp.length) return null;
    return (
      <section className="rel-card p-4 space-y-2">
        <h3 className="text-[14px] font-bold" style={{ color: "var(--ink)" }}>👨‍👩‍👧 Valor de cada pessoa (opcional)</h3>
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Vira o valor do card de cada um no Bitrix. Sem valor, tudo fica no titular. Quem vai você muda no passo 1.</p>
        <p className="text-[13px]" style={{ color: "var(--ink)" }}><b>{nomeComprador || "Quem comprou"}</b> (titular){totalVenda > 0 ? <> — fica com {brl(titular)}</> : null}</p>
        {acomp.map((v) => (
          <div key={v.chave} className="grid grid-cols-[1fr_160px] gap-2 items-center">
            <span className="text-[13.5px] truncate" style={{ color: "var(--ink)" }}>{v.nome || "Sem nome"}</span>
            <Entrada inputMode="decimal" placeholder="R$ 0,00" aria-label={`Valor de ${v.nome || "acompanhante"}`} value={v.valor_contratado}
              onChange={(e) => mudar(v.chave, { valor_contratado: e.target.value })} />
          </div>
        ))}
        {somaAcomp > totalVenda + 0.009 && (
          <p className="text-[12.5px]" style={{ color: "var(--err-ink)" }}>Os valores dos acompanhantes ({brl(somaAcomp)}) passam do total da venda ({brl(totalVenda)}).</p>
        )}
      </section>
    );
  }

  return (
    <section className="rel-card p-4 space-y-3">
      <div>
        <h3 className="text-[14px] font-bold" style={{ color: "var(--ink)" }}>👨‍👩‍👧 Quem viaja</h3>
        <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
          Vai mais alguém nesta venda (cônjuge, filhos, amigos)? Coloque aqui: o Operacional recebe os dados de cada um, cada
          pessoa ganha o card dela no Bitrix (ligado ao do cliente) e o contrato sai por pessoa.
          {modo === "pessoas" ? " O valor de cada um você coloca nos próximos passos." : " Valor de cada um é opcional — sem valor, tudo fica no titular."}
        </p>
      </div>
      {sugestoes.length > 0 && (
        <div className="rounded-xl p-3 space-y-2" style={{ border: "1px dashed var(--line)" }}>
          <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Já cadastrados na ficha do cliente — toque em quem vai junto:</p>
          <div className="flex flex-wrap gap-2">
            {sugestoes.map((a) => (
              <button key={a.id} type="button" className="rounded-full px-3 py-1.5 text-[13px] font-semibold"
                style={{ border: "1px solid var(--rel)", background: "var(--rel-soft)", color: "var(--ink)" }}
                onClick={() => onViajantes([...lista, viajanteDaFicha(a, viajanteNovo(false))])}>
                + {a.nome}{a.vinculo && VINCULOS_VIAJANTE[a.vinculo as Exclude<VinculoViajante, "">] ? ` (${VINCULOS_VIAJANTE[a.vinculo as Exclude<VinculoViajante, "">]})` : ""}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* Todos que vão, à vista: o titular também aparece como pessoa da viagem. */}
      <div className="rounded-xl px-3 py-2.5 flex flex-wrap items-center gap-2" style={{ border: "1px solid var(--line)", background: "var(--card2)" }}>
        <span className="text-[13.5px] font-bold flex-1 min-w-0" style={{ color: "var(--ink)" }}>1. {nomeComprador || "Quem comprou"}</span>
        <span className="text-[12px]" style={{ color: "var(--ink3)" }}>titular · dados acima{acomp.length > 0 && totalVenda > 0 ? <> · fica com {brl(titular)}</> : null}</span>
      </div>
      <p className="text-[12.5px] font-semibold" style={{ color: "var(--ink2)" }}>
        {acomp.length ? `Vão ${acomp.length + 1} pessoas nesta viagem.` : "Por enquanto só o titular vai."}
      </p>
      {acomp.map((v, n) => (
        <div key={v.chave} className="rounded-xl p-3" style={{ border: "1px solid var(--line)" }}>
          <div className="flex items-center gap-2 mb-2">
            <span className="text-[13.5px] font-bold flex-1" style={{ color: "var(--ink)" }}>{n + 2}. {v.nome.trim() || "Acompanhante"}</span>
            <Botao variante="fantasma" onClick={() => tirar(v.chave)}>Tirar</Botao>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <BuscaNoCartao temNome={!!v.nome.trim()} clienteId={v.cliente_id} bitrixContatoId={v.extras?.bitrix_contato_id}
              ocultarClientes={lista.filter((x) => x.chave !== v.chave).map((x) => x.cliente_id)}
              onEscolher={(s) => onViajantes(trocarPessoaNaLista(lista, v.chave, acompanhanteDaSugestao(s)))} />
            <Campo rotulo="Nome completo *"><Entrada value={v.nome} onChange={(e) => mudar(v.chave, { nome: e.target.value })} /></Campo>
            <Campo rotulo="WhatsApp" dica="Ajuda a achar a ficha dela."><Entrada inputMode="tel" value={v.telefone} onChange={(e) => mudar(v.chave, { telefone: e.target.value })} /></Campo>
            {modo === "pessoas" ? (
              <CampoVinculo obrigatorio marcarFalta vinculo={v.vinculo} vinculoDe={v.vinculo_de ?? ""} titular={nomeComprador}
                outros={acomp.filter((x) => x.chave !== v.chave)} onMudar={(p) => mudar(v.chave, p)} />
            ) : (
              <Campo rotulo="Valor desta pessoa (opcional)" dica="Vira o valor do card dela no Bitrix; sai do valor do titular.">
                <Entrada inputMode="decimal" placeholder="R$ 0,00" value={v.valor_contratado} onChange={(e) => mudar(v.chave, { valor_contratado: e.target.value })} />
              </Campo>
            )}
            <DadosDoViajante v={v} viajantes={lista} nomeComprador={nomeComprador} dataViagem={dataViagem} onMudar={(p) => mudar(v.chave, p)}
              semVinculo={modo === "pessoas"} internacional={internacional} />
          </div>
        </div>
      ))}
      {/* 01/12 (Bruno): o link de texto ninguém via — agora é um botão grande. */}
      <button type="button" onClick={() => onViajantes([...lista, viajanteNovo(false)])}
        className="w-full rounded-xl py-3 text-[14px] font-bold transition-colors"
        style={{ border: "2px dashed var(--rel)", background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
        {acomp.length ? "+ Adicionar mais alguém que viaja junto" : "+ Vai acompanhado? Adicionar quem viaja junto"}
      </button>
      {somaAcomp > totalVenda + 0.009 && (
        <p className="text-[12.5px]" style={{ color: "var(--err-ink)" }}>Os valores dos acompanhantes ({brl(somaAcomp)}) passam do total da venda ({brl(totalVenda)}).</p>
      )}
    </section>
  );
}
