// src/fin/cartoes/GastosPage.tsx
// -----------------------------------------------------------------------------
// GASTOS NOS CARTÕES (30/11/2026): a lista dos lançamentos (0331/0333) com
// filtro por cartão, status e período. "Novo gasto" e "Editar" usam o
// ModalLancamento (pecas.tsx), que já confere o limite e anexa o comprovante.
// Faturas e conciliação ficam pra depois (as funções já existem em api.ts).
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from "react";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Vazio } from "../ui";
import { NOME_STATUS, listarLancamentos, mudarStatus, type Lancamento } from "./api";
import type { StatusLanc } from "./contas";
import { ModalLancamento, baixarCsv, brl, dataBr, moeda, nomeCartao, rascunhoDe, rascunhoVazio, type Rascunho } from "./pecas";
import { useCadastros } from "./useCadastros";

const primeiroDoMes = () => {
  const d = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  return `${d.slice(0, 7)}-01`;
};

const TOM: Record<StatusLanc, "neutro" | "rel" | "aviso" | "erro"> = {
  provisionado: "aviso", realizado: "rel", conciliado: "neutro", cancelado: "erro", estornado: "erro",
};

export default function GastosPage({ cartaoInicial }: { cartaoInicial?: string | null }) {
  const { cartoes, centros, categorias, pessoas, erro: erroCad } = useCadastros();
  const [cartao, setCartao] = useState(cartaoInicial ?? "");
  const [status, setStatus] = useState<StatusLanc | "">("");
  const [de, setDe] = useState(primeiroDoMes);
  const [ate, setAte] = useState("");
  const [lista, setLista] = useState<Lancamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [modal, setModal] = useState<{ editando: Lancamento | null; inicial: Rascunho } | null>(null);

  useEffect(() => { setCartao(cartaoInicial ?? ""); }, [cartaoInicial]);

  const carregar = useCallback(async () => {
    try { setLista(await listarLancamentos({ cartao: cartao || undefined, status, de: de || undefined, ate: ate || undefined })); setErro(null); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não carregou os gastos."); setLista([]); }
  }, [cartao, status, de, ate]);
  useEffect(() => { void carregar(); }, [carregar]);

  const total = useMemo(() => (lista ?? []).filter((l) => l.status !== "cancelado" && l.status !== "estornado").reduce((a, l) => a + l.valor_brl, 0), [lista]);

  async function trocarStatus(l: Lancamento, s: StatusLanc) {
    let motivo: string | undefined;
    if (s === "cancelado" || s === "estornado") {
      const m = window.prompt(`Motivo (${NOME_STATUS[s].toLowerCase()}):`);
      if (!m?.trim()) return;
      motivo = m.trim();
    }
    try { await mudarStatus(l.id, s, motivo); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Não mudou o status."); }
  }

  function exportar() {
    const linhas = [["Data", "Cartão", "Descrição", "Fornecedor", "Moeda", "Valor moeda", "Valor R$", "Parcelas", "Centro de custo", "Categoria", "Expedição", "Status"]];
    for (const l of lista ?? []) linhas.push([dataBr(l.data_compra), nomeCartao({ apelido: l.cartao_apelido, final: l.cartao_final }), l.descricao, l.fornecedor ?? "",
      l.moeda, String(l.valor_moeda).replace(".", ","), String(l.valor_brl).replace(".", ","), String(l.parcelas), l.centro_custo_nome ?? "", l.categoria_nome ?? "", l.expedicao_nome ?? "", NOME_STATUS[l.status]]);
    baixarCsv(`gastos-cartoes-${de || "inicio"}.csv`, linhas.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\n"));
  }

  const ativos = cartoes.filter((c) => c.ativo);

  return (
    <div className="max-w-[1150px] space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[200px]">
          <h1 className="text-xl font-bold" style={{ color: "var(--ink)" }}>Gastos nos cartões</h1>
          <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Toda compra feita nos cartões da empresa, com parcelas e o limite conferido na hora.</p>
        </div>
        <Botao onClick={exportar} disabled={!lista?.length}>Exportar CSV</Botao>
        <Botao variante="primario" disabled={!ativos.length} onClick={() => setModal({ editando: null, inicial: { ...rascunhoVazio(), ...(cartao ? { cartao_id: cartao } : {}) } as Rascunho })}>Novo gasto</Botao>
      </div>

      {(erro || erroCad) && <Aviso tom="erro">{erro || erroCad}</Aviso>}
      {aviso && <Aviso>{aviso}</Aviso>}

      <div className="rel-card p-3 grid gap-3 sm:grid-cols-4">
        <Campo rotulo="Cartão">
          <select className="rel-input" value={cartao} onChange={(e) => setCartao(e.target.value)}>
            <option value="">Todos</option>
            {cartoes.map((c) => <option key={c.id} value={c.id}>{nomeCartao(c)}{c.ativo ? "" : " (inativo)"}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Status">
          <select className="rel-input" value={status} onChange={(e) => setStatus(e.target.value as StatusLanc | "")}>
            <option value="">Todos</option>
            {(Object.keys(NOME_STATUS) as StatusLanc[]).map((s) => <option key={s} value={s}>{NOME_STATUS[s]}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Compras de"><Entrada type="date" value={de} onChange={(e) => setDe(e.target.value)} /></Campo>
        <Campo rotulo="Até"><Entrada type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></Campo>
      </div>

      {lista === null ? (
        <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>
      ) : !lista.length ? (
        <Vazio titulo="Nenhum gasto nesse filtro" texto={ativos.length ? "Registre a compra em “Novo gasto”." : "Cadastre um cartão primeiro, na tela Cartões."} />
      ) : (
        <>
          <p className="text-[13px] tabular-nums" style={{ color: "var(--ink2)" }}>{lista.length} gasto{lista.length === 1 ? "" : "s"} · <b>{brl(total)}</b> (sem cancelados/estornados)</p>
          <div className="rel-card overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left" style={{ color: "var(--ink3)" }}>
                  <th className="p-2.5">Data</th><th className="p-2.5">Cartão</th><th className="p-2.5">Descrição</th>
                  <th className="p-2.5 text-right">Valor</th><th className="p-2.5">Centro</th><th className="p-2.5">Status</th><th className="p-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {lista.map((l) => (
                  <tr key={l.id} style={{ borderTop: "1px solid var(--line)" }}>
                    <td className="p-2.5 tabular-nums whitespace-nowrap">{dataBr(l.data_compra)}</td>
                    <td className="p-2.5 whitespace-nowrap">{l.cartao_apelido} •••• {l.cartao_final}</td>
                    <td className="p-2.5">
                      <span style={{ color: "var(--ink)" }}>{l.descricao}</span>
                      <span className="block text-[12px]" style={{ color: "var(--ink3)" }}>
                        {[l.fornecedor, l.expedicao_nome, l.parcelas > 1 ? `${l.parcelas}x` : null, l.solicitacao_numero ? `pedido #${l.solicitacao_numero}` : null, l.anexos ? `${l.anexos} anexo${l.anexos === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className="p-2.5 text-right tabular-nums whitespace-nowrap">
                      {brl(l.valor_brl)}
                      {l.moeda !== "BRL" && <span className="block text-[12px]" style={{ color: "var(--ink3)" }}>{moeda(l.valor_moeda, l.moeda)}</span>}
                    </td>
                    <td className="p-2.5">{l.centro_custo_nome ?? "—"}</td>
                    <td className="p-2.5"><Etiqueta tom={TOM[l.status]}>{NOME_STATUS[l.status]}</Etiqueta></td>
                    <td className="p-2.5 whitespace-nowrap text-right">
                      <select className="rel-input !w-auto !py-1 text-[12px] mr-1.5" value="" aria-label="Mudar status"
                        onChange={(e) => { if (e.target.value) void trocarStatus(l, e.target.value as StatusLanc); }}>
                        <option value="">Mudar…</option>
                        {(Object.keys(NOME_STATUS) as StatusLanc[]).filter((s) => s !== l.status).map((s) => <option key={s} value={s}>{NOME_STATUS[s]}</option>)}
                      </select>
                      <Botao onClick={() => setModal({ editando: l, inicial: rascunhoDe(l) })}>Editar</Botao>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {modal && (
        <ModalLancamento aberto editando={modal.editando} inicial={modal.inicial} titulo={modal.editando ? "Editar gasto" : "Novo gasto"}
          cartoes={ativos} centros={centros} categorias={categorias} pessoas={pessoas}
          onFechar={() => setModal(null)}
          onSalvo={(_id, av) => { setModal(null); setAviso(av ?? null); void carregar(); }} />
      )}
    </div>
  );
}
