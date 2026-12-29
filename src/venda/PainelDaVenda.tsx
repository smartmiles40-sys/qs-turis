// src/venda/PainelDaVenda.tsx
// -----------------------------------------------------------------------------
// PAINEL DA VENDA (07/12 — Bruno: "Subir vendas tem que ser igual ao do comercial.
// O mesmo processo que for feito por um seja para todos"). O "cartão" da venda pra
// quem NÃO é closer (Operacional e Relacionamento): as mesmas peças da aba
// Fechamento do cartão do closer (src/closer/NegocioPainel.tsx):
//   • "Como subir a venda" — os MESMOS 3 passos (PassoAPasso + src/venda/passosDaVenda.ts):
//       1. Pix de entrada (abre o Subir venda na etapa "entrada"; expedição reserva a vaga)
//       2. Contrato (o MESMO ContratoBloco: um clique pra todo mundo que vai, ZapSign,
//          um por pessoa, menor assinado pelo responsável, modo manual)
//       3. Consolidar (Subir venda na etapa "consolidar" → Relacionamento + Financeiro)
//   • "Venda fechada" com o resumo da viagem e "Corrigir a venda";
//   • "Mais detalhes da venda" — quem vai, itens, abrir a venda completa e Cancelar venda
//     (o mesmo cancelamento único de todas as áreas, src/cancelamento).
// A venda de Ops/Rel NÃO entra no pipeline do closer, no Dashboard nem na comissão dele.
// Uso: <PainelDaVenda vendaId origem onFechar/> (modal). Venda nova: <PainelDaVenda
// vendaId={null} …/> abre direto o passo 1 (o Subir venda) e, salvo, cai no painel.
// -----------------------------------------------------------------------------
import { codigoDaVenda } from "./codigoVenda";
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Etiqueta, Modal } from "@/rel/ui";
import { garantirCartaoDaVenda } from "@/rel/lib/vendas";
import { useQsAuth } from "@/contexts/QsAuthContext";
import { TIPOS } from "@/propostas/lib";
import { brl, dataHoraBr } from "@/closer/lib";
import { nomeSugerido, type ResultadoPreVenda } from "@/closer/vendaItens";
import { PassoAPasso } from "@/closer/PerfilPartes";
import { usePixDoRef } from "./GerarPixVenda";
import PixNoVencimento from "./PixNoVencimento";
import GerarLinkVenda, { useLinksDoRef } from "./GerarLinkVenda";
import ContratoBloco from "@/closer/ContratoBloco";
import CartaoVirtualVenda from "@/cartao/CartaoVirtualVenda";
import FichaFechamentoResumo from "@/closer/FichaFechamentoResumo";
import { cancelarVendaUnico, mensagemCancelamento } from "@/cancelamento/api";
import SubirVenda, { type SubirVendaProps } from "./SubirVenda";
import type { OrigemVenda } from "./api";
import { ROTULO_ESTADO, ROTULO_ORIGEM, TOM_ESTADO, espelharCancelamentoNoBitrix, espelharVendaLigadaNoBitrix, podeSubirVendaRelOps } from "./apiExtra";
import { rotuloVinculo } from "./familiaRegras";
import { areaDoCancelamento, passosDaVenda, vendaEncerrada } from "./passosDaVenda";
import { carregarVendaDoPainel, type VendaDoPainel } from "./painelDaVendaApi";

type Etapa = "entrada" | "consolidar" | undefined;

export interface PainelDaVendaProps {
  /** A venda; null = venda NOVA (abre direto o passo 1 e, salva, mostra o painel). */
  vendaId: string | null;
  /** A área de quem abre (rel/ops) — a origem gravada da venda não muda. */
  origem: OrigemVenda;
  onFechar: () => void;
  /** Algo mudou (pra lista de fora recarregar). */
  onMudou?: (r?: ResultadoPreVenda) => void;
  /** Venda nova: a pessoa já conhecida (ficha) e/ou a viagem do Rel. */
  cliente?: SubirVendaProps["cliente"];
  viagemId?: string | null;
  /** Venda do CLOSER aberta por aqui (lista de vendas): abre a tela de correção como antes; salvou → isto. */
  onSalvoVendaDoCloser?: (r: ResultadoPreVenda) => void;
}

/**
 * Botão + painel, pra pendurar em qualquer tela de Ops/Rel (Subir venda do Ops, viagem do Rel).
 * Sem vendaId: venda NOVA — abre o passo 1 (Pix de entrada) e, salvo, mostra o painel com o
 * passo 2 (contrato) e o 3 (consolidar), igual o cartão do closer. `onSalvo` = algo mudou.
 */
export function BotaoSubirVenda({ origem, cliente, viagemId, vendaId, rotulo = "Subir venda", variante = "secundario", onSalvo }: {
  origem: OrigemVenda;
  cliente?: SubirVendaProps["cliente"];
  viagemId?: string | null;
  /** Abre uma venda existente no painel. */
  vendaId?: string | null;
  rotulo?: string;
  variante?: "primario" | "secundario";
  onSalvo?: (r: ResultadoPreVenda) => void;
}) {
  const [aberto, setAberto] = useState(false);
  // A chave muda a cada abertura: "Subir venda" de novo começa uma venda nova (não reabre a última).
  const [vez, setVez] = useState(0);
  return (
    <>
      <Botao variante={variante} onClick={() => { setVez((x) => x + 1); setAberto(true); }}>💼 {rotulo}</Botao>
      {aberto && (
        <PainelDaVenda key={vez} vendaId={vendaId ?? null} origem={origem} cliente={cliente} viagemId={viagemId}
          onFechar={() => setAberto(false)} onMudou={(r) => { if (r) onSalvo?.(r); }} />
      )}
    </>
  );
}

function Bloco({ titulo, children, acao }: { titulo: string; children: React.ReactNode; acao?: React.ReactNode }) {
  return (
    <section className="rel-card p-4">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>{titulo}</h2>
        {acao}
      </div>
      {children}
    </section>
  );
}

export default function PainelDaVenda({ vendaId: vendaInicial, origem, onFechar, onMudou, cliente, viagemId, onSalvoVendaDoCloser }: PainelDaVendaProps) {
  const { currentUser } = useQsAuth();
  const [vendaId, setVendaId] = useState<string | null>(vendaInicial);
  const [v, setV] = useState<VendaDoPainel | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tom: "ok" | "aviso" | "erro"; t: string } | null>(null);
  // Venda nova: o Subir venda abre já no passo 1 (igual o "Lançar o Pix de entrada" do closer).
  const [subindo, setSubindo] = useState<{ etapa: Etapa } | null>(vendaInicial ? null : { etapa: "entrada" });
  const [cancelando, setCancelando] = useState<{ motivo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [versaoContrato, setVersaoContrato] = useState(0);

  const carregar = useCallback(async () => {
    if (!vendaId) return;
    try {
      const x = await carregarVendaDoPainel(vendaId);
      if (!x) { setErro("Venda não encontrada (ou sem permissão pra ver)."); return; }
      setV(x); setErro(null);
      // 15/12: venda do Rel sempre aparece no pipeline (Card próprio ou o Card de onde nasceu) e o Card segue o estado.
      if (x.origem === "rel") void garantirCartaoDaVenda(x, currentUser?.id ?? null).catch(() => undefined);
    } catch (e) { setErro((e as Error).message); }
  }, [vendaId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void carregar(); }, [carregar]);

  const abrirVenda = (etapa?: Etapa) => setSubindo({ etapa });
  const irParaContrato = () => document.getElementById("bloco-contrato-venda")?.scrollIntoView({ behavior: "smooth", block: "start" });

  // 16/12: venda nova salva → o painel abre já rolado no contrato (o próximo passo).
  const [focoContrato, setFocoContrato] = useState(false);
  useEffect(() => {
    if (!focoContrato || !v || subindo) return;
    const t = setTimeout(() => { irParaContrato(); setFocoContrato(false); }, 350);
    return () => clearTimeout(t);
  }, [focoContrato, v, subindo]); // eslint-disable-line react-hooks/exhaustive-deps

  const pixVenda = usePixDoRef(v?.id ?? null);   // 13/12: Pix gerados nesta venda
  const linksVenda = useLinksDoRef(v?.id ?? null); // 14/12: links de cartão (Pagar.me/Asaas) desta venda
  // Venda nova: só o Subir venda, até salvar.
  if (!vendaId) {
    return subindo ? (
      <SubirVenda origem={origem} aberto cliente={cliente} viagemId={viagemId} etapa={subindo.etapa}
        onFechar={onFechar}
        onSalvo={(r) => {
          setSubindo(null);
          onMudou?.(r);
          if (r.vendaId) { setVendaId(r.vendaId); setFocoContrato(true); setAviso({ tom: r.tom, t: `${r.mensagem} Agora o passo 2: envie o contrato.` }); }
          else onFechar();
        }} />
    ) : null;
  }

  // Venda do closer: o painel dela é o cartão do pipeline — aqui só a tela de correção, como antes.
  if (v && v.origem === "closer") {
    return (
      <SubirVenda origem={origem} aberto vendaId={v.id} onFechar={onFechar}
        onSalvo={(r) => { if (onSalvoVendaDoCloser) onSalvoVendaDoCloser(r); else { onMudou?.(r); onFechar(); } }} />
    );
  }

  const encerrada = vendaEncerrada(v?.estado);
  const consolidada = v?.estado === "consolidada";
  const passos = v ? passosDaVenda(
    { vendaEstado: v.estado, temEntrada: v.temEntrada, statusContrato: v.statusContrato, pagoNoQs: pixVenda.pago + linksVenda.pago },
    { abrirEntrada: () => abrirVenda("entrada"), abrirConsolidar: () => abrirVenda("consolidar"), irParaContrato },
  ) : [];
  const podeCancelar = !!v && (v.estado === "reservada" || v.estado === "consolidada") && podeSubirVendaRelOps(currentUser);
  const totalItens = (v?.itens ?? []).reduce((s, i) => s + (Number(i.valor) || 0), 0);

  async function cancelar(motivo: string) {
    if (!v) return;
    setOcupado(true); setAviso(null);
    try {
      // 0433: o mesmo cancelamento de todas as áreas (fica registrado em Cancelamentos).
      const r = await cancelarVendaUnico({ passageiros: [], vendas: [v.id], viagens: [], motivo, area: areaDoCancelamento(origem) });
      // Venda ligada a um cartão do closer: o Bitrix acompanha agora.
      if (v.negocio_id && r.id) await espelharCancelamentoNoBitrix(r.id).catch(() => null);
      // 14/12: venda do Rel sem cartão → anota o cancelamento no negócio do Comercial 2.
      else if (!v.negocio_id && v.origem === "rel") await espelharVendaLigadaNoBitrix(v.id).catch(() => null);
      setAviso({ tom: r.valor_pago > 0 ? "aviso" : "ok", t: mensagemCancelamento(r) });
      onMudou?.();
      await carregar();
    } catch (e) { setAviso({ tom: "erro", t: (e as Error).message }); }
    finally { setOcupado(false); }
  }

  return (
    <>
      {/* Com o Subir venda (ou o cancelar) por cima, o painel some: um modal por vez, o Esc fecha só o de cima. */}
      <Modal aberto={!subindo && !cancelando} titulo={v ? `Venda — ${v.titular}` : "Venda"} onFechar={onFechar} largura={920}
        rodape={<Botao variante="fantasma" onClick={onFechar}>Fechar</Botao>}>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
        {!v && !erro && <p className="text-sm" style={{ color: "var(--ink3)" }}>Carregando…</p>}
        {v && (
          <div className="space-y-4">
            {/* ── Identificação ── */}
            <div className="flex flex-wrap items-center gap-2">
              <Etiqueta tom={TOM_ESTADO[v.estado ?? ""] ?? "neutro"}>{ROTULO_ESTADO[v.estado ?? ""] ?? v.estado ?? "—"}</Etiqueta>
              <span className="text-[13px]" style={{ color: "var(--ink2)" }}>
                <b style={{ color: "var(--ink)" }} title="Código da venda: vai nos links e acha a venda nas compras no cartão">Cód. {codigoDaVenda(v.id)}</b> · {ROTULO_ORIGEM[v.origem] ?? v.origem} · subida em {dataHoraBr(v.criado_em)}
                {v.valor_total ? <> · <b style={{ color: "var(--ink)" }}>{brl(v.valor_total)}</b></> : null}
                {v.telefone ? ` · ${v.telefone}` : ""}{v.email ? ` · ${v.email}` : ""}
              </span>
            </div>
            {/* 14/12: venda do Rel sem cartão vai pro Bitrix no funil Comercial 2 (Emissão / Venda Realizada). */}
            {!v.negocio_id && (v.origem === "rel" || v.origem === "ops") && (v.estado === "reservada" || v.estado === "consolidada") && (
              <p className="text-[12px] flex flex-wrap items-center gap-2" style={{ color: "var(--ink3)" }}>
                No Bitrix: {v.origem === "ops" ? <>funil Operações, etapa {v.estado === "consolidada" ? "Negócio ganho" : "Em Emissão"}</> : <>funil Comercial 2 - Relacionamento, etapa {v.estado === "consolidada" ? "Venda Realizada" : "Emissão"}</>}.
                <button type="button" className="underline" disabled={ocupado} onClick={async () => {
                  setOcupado(true);
                  const b = await espelharVendaLigadaNoBitrix(v.id).catch(() => null);
                  setOcupado(false);
                  setAviso(b?.ok ? { tom: "ok", t: "Bitrix atualizado." } : { tom: "erro", t: `Bitrix não atualizou${b?.mensagem ? `: ${b.mensagem}` : ""}.` });
                }}>Reenviar ao Bitrix</button>
              </p>
            )}
            {v.negocio_id && (
              <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Ligada a um cartão do closer: o contrato é o mesmo do cartão (os dois veem igual).</p>
            )}
            {aviso && <Aviso tom={aviso.tom}>{aviso.t}</Aviso>}

            {/* ── Os mesmos 3 passos do closer ── */}
            {!encerrada && <PassoAPasso passos={passos} pagamentos={{ contexto: { ref: v.id, setor: origem, cliente: v.titular, pessoas: [v.titular, ...v.pessoas.map((x) => x.nome ?? "")].filter(Boolean) }, total: Number(v.valor_total ?? 0) || totalItens, pix: pixVenda }}
              cartao={<div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
                <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Link de cartão · Pagar.me ou Asaas</p>
                <GerarLinkVenda cadastro={{ clienteId: v.cliente_id }} refCard={v.id} setor={origem} cliente={v.titular} descricao={v.itens.map((i) => i.nome).filter(Boolean).join(" + ") || undefined} valorSugerido={Number(v.valor_total ?? 0) || totalItens || undefined} links={linksVenda} />
              </div>} />}

            {/* 15/12 (0528): as parcelas em Pix que o QS cobra sozinho no dia do vencimento. */}
            <PixNoVencimento vendaId={v.id} setor={origem} versao={`${v.estado}:${v.consolidada_em ?? ""}`} />

            {/* 29/12: pagar fornecedor com cartão virtual pedido ao Financeiro (pacote/outros; expedição não). */}
            <CartaoVirtualVenda vendaId={v.id} nomeVenda={`Cód. ${codigoDaVenda(v.id)} · ${v.titular}`} setor={origem}
              podePedir={!encerrada && (!v.itens.length || v.itens.some((i) => i.tipo !== "expedicao"))} />

            {/* ── Passo 2: o mesmo bloco do contrato do cartão ── */}
            {(!encerrada || v.statusContrato) && (
              <div id="bloco-contrato-venda" className="scroll-mt-4">
                <ContratoBloco
                  venda={{ id: v.id, negocioId: v.negocio_id, titular: v.titular, encerrada, consolidada }}
                  versaoFamilia={versaoContrato}
                  onMudou={() => void carregar()}
                  onAdicionarQuemVai={() => abrirVenda(undefined)} />
              </div>
            )}

            {/* ── Venda fechada / cancelada ── */}
            {(consolidada || encerrada) && (
              <Bloco titulo={consolidada ? "Venda fechada" : "Venda cancelada"}
                acao={consolidada ? <Botao variante="secundario" onClick={() => abrirVenda(undefined)}>Corrigir a venda</Botao> : undefined}>
                {consolidada && v.viagem_id ? <FichaFechamentoResumo key={v.consolidada_em ?? ""} viagemId={v.viagem_id} />
                  : consolidada ? <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Consolidada em {dataHoraBr(v.consolidada_em)}.</p>
                  : <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Se o cliente voltou, abra a venda completa e use "Reabrir a venda".</p>}
              </Bloco>
            )}

            {/* ── O resto, recolhido (igual o cartão) ── */}
            <details className="rel-card p-0 group">
              <summary className="cursor-pointer select-none px-4 py-3 text-[13.5px] font-semibold flex items-center gap-2" style={{ color: "var(--ink2)" }}>
                <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
                Mais detalhes da venda <span className="font-normal" style={{ color: "var(--ink3)" }}>— quem vai, itens{podeCancelar ? ", cancelar" : ""}</span>
              </summary>
              <div className="space-y-4 p-4 pt-1">
                <Bloco titulo={`Quem vai (${v.pessoas.length || 1})`}
                  acao={!encerrada ? <Botao variante="secundario" onClick={() => abrirVenda(undefined)}>Editar quem vai</Botao> : undefined}>
                  {v.pessoas.length ? (
                    <ul className="space-y-1">
                      {v.pessoas.map((p) => (
                        <li key={p.id} className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                          <span className="flex-1 min-w-0 truncate">{p.nome ?? "Sem nome"}</span>
                          <Etiqueta tom={p.comprador ? "rel" : "neutro"}>{rotuloVinculo({ comprador: p.comprador, vinculo: p.vinculo })}</Etiqueta>
                          {p.menor && <Etiqueta tom="aviso">Menor</Etiqueta>}
                          {p.valor != null && <span style={{ color: "var(--ink2)" }}>{brl(p.valor)}</span>}
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Só o titular: {v.titular}.</p>}
                </Bloco>

                <Bloco titulo="A venda"
                  acao={!encerrada ? <Botao variante="secundario" onClick={() => abrirVenda(undefined)}>Abrir a venda completa</Botao> : undefined}>
                  {v.itens.length ? (
                    <ul className="space-y-1">
                      {v.itens.map((i) => (
                        <li key={i.k} className="flex flex-wrap gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                          <span className="flex-1 min-w-0 truncate"><span aria-hidden>{TIPOS[i.tipo]?.emoji ?? "•"}</span> {i.nome || nomeSugerido(i)}</span>
                          {i.status && i.status !== "vendido" && <Etiqueta tom="rel">{i.status}</Etiqueta>}
                          <span style={{ color: "var(--ink2)" }}>{brl(i.valor)}</span>
                        </li>
                      ))}
                      <li className="flex gap-2 text-[13px] font-bold pt-1 border-t" style={{ color: "var(--ink)", borderColor: "var(--line)" }}>
                        <span className="flex-1">Total</span><span>{brl(totalItens)}</span>
                      </li>
                    </ul>
                  ) : <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Nenhum item ainda. Comece pelo passo 1.</p>}
                  {podeCancelar && (
                    <div className="mt-3 pt-2 border-t flex flex-wrap items-center gap-2" style={{ borderColor: "var(--line)" }}>
                      <span className="text-[12px] flex-1 min-w-0" style={{ color: "var(--ink3)" }}>
                        O cliente desistiu? Cancelar libera a vaga e cancela o que falta receber.
                      </span>
                      <Botao variante="perigo" disabled={ocupado} onClick={() => setCancelando({ motivo: "" })}>Cancelar venda</Botao>
                    </div>
                  )}
                </Bloco>
              </div>
            </details>
          </div>
        )}
      </Modal>

      {subindo && v && (
        <SubirVenda origem={origem} aberto vendaId={v.id} etapa={subindo.etapa} onFechar={() => { setSubindo(null); void carregar(); }}
          onSalvo={(r) => { setSubindo(null); setAviso({ tom: r.tom, t: r.mensagem }); setVersaoContrato((x) => x + 1); onMudou?.(r); void carregar(); }} />
      )}

      <Modal aberto={cancelando !== null} titulo="Cancelar a venda" onFechar={() => setCancelando(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setCancelando(null)}>Voltar</Botao>
          <Botao variante="perigo" disabled={(cancelando?.motivo.trim().length ?? 0) < 3 || ocupado}
            onClick={() => { const m = cancelando?.motivo.trim() ?? ""; setCancelando(null); void cancelar(m); }}>Cancelar venda</Botao>
        </>}>
        <div className="space-y-3 text-[13px]" style={{ color: "var(--ink2)" }}>
          <p>Ao cancelar:</p>
          <ul className="list-disc pl-5 space-y-0.5">
            <li>a vaga na expedição volta (inclusive a que aguardava a troca do sistema);</li>
            <li>as parcelas a receber são canceladas no Financeiro (parcela já paga fica, com aviso);</li>
            {consolidada && <li>a viagem no Relacionamento é cancelada;</li>}
            {v?.negocio_id && <li>o cartão do closer ligado e o Bitrix são atualizados.</li>}
          </ul>
          <p>Nada é apagado: fica tudo no histórico. Se o cliente voltar, dá pra reabrir pela venda completa.</p>
          <label className="block font-semibold" style={{ color: "var(--ink2)" }} htmlFor="motivo-cancelar-venda-painel">Por que a venda foi cancelada? *</label>
          <textarea id="motivo-cancelar-venda-painel" className="rel-input" rows={3} value={cancelando?.motivo ?? ""}
            onChange={(e) => cancelando && setCancelando({ motivo: e.target.value })} placeholder="Ex.: cliente desistiu da viagem" />
        </div>
      </Modal>
    </>
  );
}
