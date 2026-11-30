// src/cancelamento/CancelamentosPage.tsx
// "Cancelamentos" (0433): o registro de todas as vendas canceladas, de qualquer
// área, e a fila do Financeiro para decidir o valor já pago (reembolso, multa,
// crédito). Aparece no Financeiro e no Operacional; quem pode decidir é o
// Financeiro/gestão (podeDecidir).
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Vazio } from "@/rel/ui";
import {
  brl, buscarPaxParaCancelar, dataBr, decidirCancelamentoFin, listarCancelamentos, ROTULO_AREA, ROTULO_DECISAO,
  type AreaCancelamento, type Cancelamento, type DecisaoFin, type PaxBusca,
} from "./api";
import CancelarVendaModal from "./CancelarVendaModal";

const dataHora = (s: string) =>
  new Date(s).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

export default function CancelamentosPage({ area, podeDecidir, onMudou, filtroInicial = "todos" }: {
  area: AreaCancelamento; podeDecidir: boolean; onMudou?: () => void; filtroInicial?: "todos" | "a_decidir";
}) {
  const [lista, setLista] = useState<Cancelamento[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todos" | "a_decidir">(filtroInicial);
  const [busca, setBusca] = useState("");

  const carregar = useCallback(() => {
    setErro(null);
    listarCancelamentos().then(setLista).catch((e) => setErro(e instanceof Error ? e.message : "Erro ao carregar"));
  }, []);
  useEffect(carregar, [carregar]);

  const aDecidir = (lista ?? []).filter((c) => c.fin_status === "a_decidir").length;
  const t = busca.trim().toLowerCase();
  const vistos = (lista ?? [])
    .filter((c) => filtro === "todos" || c.fin_status === "a_decidir")
    .filter((c) => !t || [c.titulo, c.motivo, c.criado_por_nome, ...c.pessoas.map((p) => `${p.nome} ${p.expedicao ?? ""}`)]
      .some((x) => (x ?? "").toLowerCase().includes(t)));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[18px] font-bold" style={{ color: "var(--ink)" }}>Cancelamentos</h1>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--ink3)" }}>
          Toda venda cancelada no QS, de qualquer área. O que já foi pago espera a decisão do Financeiro.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Botao variante={filtro === "todos" ? "primario" : "secundario"} onClick={() => setFiltro("todos")}>Todos</Botao>
        <Botao variante={filtro === "a_decidir" ? "primario" : "secundario"} onClick={() => setFiltro("a_decidir")}>
          Financeiro a decidir{aDecidir ? ` (${aDecidir})` : ""}
        </Botao>
        <div className="flex-1 min-w-[200px]">
          <Entrada placeholder="Buscar pessoa, expedição, motivo…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
      </div>

      <NovoCancelamento area={area} onFeito={() => { carregar(); onMudou?.(); }} />

      {erro && <Aviso tom="erro">{erro}</Aviso>}
      {!lista && !erro && <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>}
      {lista && vistos.length === 0 && (
        <Vazio titulo={filtro === "a_decidir" ? "Nada para o Financeiro decidir" : "Nenhum cancelamento"}
          texto="O botão “Cancelar venda” fica no passageiro da expedição, na viagem do Rel, no cartão do Closer e aqui no Financeiro." />
      )}

      <div className="space-y-2.5">
        {vistos.map((c) => (
          <CartaoCancelamento key={c.id} c={c} podeDecidir={podeDecidir} onMudou={() => { carregar(); onMudou?.(); }} />
        ))}
      </div>
    </div>
  );
}

function CartaoCancelamento({ c, podeDecidir, onMudou }: { c: Cancelamento; podeDecidir: boolean; onMudou: () => void }) {
  const [decisao, setDecisao] = useState<DecisaoFin | "">("");
  const [valor, setValor] = useState("");
  const [obs, setObs] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const precisaValor = decisao === "reembolso_parcial" || decisao === "reter_multa" || decisao === "credito";
  const numero = Number(valor.replace(/\./g, "").replace(",", ".")) || 0;

  const salvar = async () => {
    if (!decisao) return;
    setSalvando(true); setErro(null);
    try {
      await decidirCancelamentoFin(c.id, decisao, precisaValor ? numero : null, obs);
      onMudou();
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao salvar"); }
    finally { setSalvando(false); }
  };

  return (
    <div className="rel-card px-4 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[14px] font-bold" style={{ color: "var(--ink)" }}>{c.titulo ?? "Venda cancelada"}</p>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--ink3)" }}>
            {dataHora(c.criado_em)} · {ROTULO_AREA[c.area] ?? c.area}{c.criado_por_nome ? ` · ${c.criado_por_nome}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {c.valor_pago > 0 && <Etiqueta tom="neutro">pago {brl(c.valor_pago)}</Etiqueta>}
          {c.fin_status === "a_decidir" && <Etiqueta tom="aviso">Financeiro a decidir</Etiqueta>}
          {c.fin_status === "decidido" && c.fin_decisao && <Etiqueta tom="rel">{ROTULO_DECISAO[c.fin_decisao]}</Etiqueta>}
        </div>
      </div>

      <p className="text-[13px] mt-2" style={{ color: "var(--ink2)" }}><b>Motivo:</b> {c.motivo}</p>
      {c.pessoas.length > 0 && (
        <p className="text-[12.5px] mt-1" style={{ color: "var(--ink3)" }}>
          {c.pessoas.map((p) => `${p.nome}${p.expedicao ? ` (${p.expedicao})` : ""}${p.valor_pago > 0 ? ` — pago ${brl(p.valor_pago)}` : ""}`).join(" · ")}
        </p>
      )}
      {c.parcelas_canceladas > 0 && (
        <p className="text-[12.5px] mt-1" style={{ color: "var(--ink3)" }}>{c.parcelas_canceladas} parcela(s) a receber cancelada(s).</p>
      )}
      {c.fin_status === "decidido" && (
        <p className="text-[12.5px] mt-1" style={{ color: "var(--ink2)" }}>
          A devolver: <b>{brl(c.fin_valor_devolver)}</b>{c.fin_obs ? ` · ${c.fin_obs}` : ""}
        </p>
      )}

      {c.fin_status === "a_decidir" && podeDecidir && (
        <div className="mt-3 pt-3 border-t grid gap-2.5 sm:grid-cols-[1fr_160px]" style={{ borderColor: "var(--line)" }}>
          <Campo rotulo="Decisão do Financeiro">
            <select className="rel-input" value={decisao} onChange={(e) => setDecisao(e.target.value as DecisaoFin | "")}>
              <option value="">Escolha…</option>
              {(Object.keys(ROTULO_DECISAO) as DecisaoFin[]).map((d) => <option key={d} value={d}>{ROTULO_DECISAO[d]}</option>)}
            </select>
          </Campo>
          {precisaValor ? (
            <Campo rotulo={decisao === "reter_multa" ? "Multa retida (R$)" : decisao === "credito" ? "Crédito (R$)" : "Valor a devolver (R$)"}>
              <Entrada inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" />
            </Campo>
          ) : <div />}
          <div className="sm:col-span-2">
            <Campo rotulo="Observação (opcional)">
              <Entrada value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: Pix devolvido em 05/12" />
            </Campo>
          </div>
          {erro && <div className="sm:col-span-2"><Aviso tom="erro">{erro}</Aviso></div>}
          <div className="sm:col-span-2 flex justify-end">
            <Botao variante="primario" disabled={!decisao || salvando || (decisao === "reembolso_parcial" && numero <= 0)} onClick={salvar}>
              {salvando ? "Salvando…" : "Registrar decisão"}
            </Botao>
          </div>
        </div>
      )}
    </div>
  );
}

/** "Cancelar uma venda" daqui mesmo: busca o passageiro e abre a janela única. */
function NovoCancelamento({ area, onFeito }: { area: AreaCancelamento; onFeito: () => void }) {
  const [aberto, setAberto] = useState(false);
  const [termo, setTermo] = useState("");
  const [achados, setAchados] = useState<PaxBusca[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [alvo, setAlvo] = useState<string | null>(null);
  const [feito, setFeito] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto) return;
    const t = termo.trim();
    if (t.length < 3) { setAchados(null); return; }
    let vivo = true;
    const h = setTimeout(() => {
      buscarPaxParaCancelar(t).then((r) => vivo && setAchados(r)).catch((e) => vivo && setErro(e instanceof Error ? e.message : "Erro"));
    }, 300);
    return () => { vivo = false; clearTimeout(h); };
  }, [termo, aberto]);

  return (
    <div className="rel-card px-4 py-3">
      {feito && <div className="mb-2"><Aviso tom="ok">{feito}</Aviso></div>}
      {!aberto ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[13px]" style={{ color: "var(--ink2)" }}>Cliente desistiu? Cancele a venda por aqui ou na tela onde ela está.</span>
          <Botao variante="perigo" onClick={() => { setAberto(true); setFeito(null); }}>Cancelar uma venda</Botao>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex gap-2">
            <div className="flex-1"><Entrada autoFocus placeholder="Nome ou CPF do passageiro…" value={termo} onChange={(e) => setTermo(e.target.value)} /></div>
            <Botao variante="fantasma" onClick={() => { setAberto(false); setTermo(""); setAchados(null); }}>Fechar</Botao>
          </div>
          {erro && <Aviso tom="erro">{erro}</Aviso>}
          {achados && achados.length === 0 && <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Nenhum passageiro ativo com esse nome/CPF.</p>}
          {achados && achados.length > 0 && (
            <div className="rounded-lg border divide-y max-h-72 overflow-y-auto" style={{ borderColor: "var(--line)" }}>
              {achados.map((p) => (
                <button key={p.id} type="button" className="w-full text-left px-3 py-2 rel-linha" onClick={() => setAlvo(p.id)}>
                  <span className="block text-[13px] font-semibold" style={{ color: "var(--ink)" }}>{p.nome}</span>
                  <span className="block text-[12px]" style={{ color: "var(--ink3)" }}>
                    {p.expedicao}{p.embarque ? ` · ${dataBr(p.embarque)}` : ""} · {p.status}{p.bitrix_deal_id ? ` · Bitrix #${p.bitrix_deal_id}` : ""}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <CancelarVendaModal aberto={!!alvo} area={area} passageiros={alvo ? [alvo] : []}
        onFechar={() => setAlvo(null)}
        onFeito={(_r, msg) => { setAlvo(null); setAberto(false); setTermo(""); setAchados(null); setFeito(msg); onFeito(); }} />
    </div>
  );
}
