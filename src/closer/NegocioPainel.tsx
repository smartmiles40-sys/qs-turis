// src/closer/NegocioPainel.tsx
// -----------------------------------------------------------------------------
// O CARTÃO ABERTO do pipeline do closer: tudo do cliente numa tela só.
//
//   • dados do lead (e o botão pro detalhe completo);
//   • reuniões, propostas (vista? aprovada?), mensagens recentes do WhatsApp,
//     solicitações a outros setores;
//   • próxima ação + valor previsto, mover de etapa, perdido com motivo;
//   • histórico do cartão (o que o sistema moveu sozinho e quem mexeu);
//
// A VENDA, UM CAMINHO SÓ (Bruno, 27/10 — "tudo o mais simples"):
//   1. "Registrar venda" → itens por tipo (0207) e, no último passo, "Salvar e
//      marcar como venda": já conta no Dashboard (pré-venda pelo Bitrix).
//      Selo: "Venda registrada (falta fechar)". O "desfazer" fica num link
//      discreto no bloco.
//   2. "Fechar: pagamento e contrato" → a ficha de fechamento (já preenchida
//      com os itens) gera a viagem no Rel e o plano no Financeiro. Aqui também
//      ficam o PAGAMENTO (0181) e o CONTRATO (0180 — some se o ZapSign/Google
//      não estiverem ligados na Vercel). Selo: "Fechada".
//   0351: "Família / Quem vai" (FamiliaDaVenda) — a pasta com todos da venda.
//   Sprint final (11/11): "Quem vai" edita no próprio cartão, ainda em negociação
//   (venda_familia_salvar → espelhar no Bitrix). O Subir venda vira: Salvar ·
//   Reservar vaga (conta no Dashboard) · Consolidar venda.
// O Bitrix é automático (cron a cada 10 min); a tela só fala dele se falhar.
// 04/12 (Bruno: "olham pro card da venda e não sabem o que fazer"): a aba Fechamento
// mostra SÓ "Como subir a venda" — 1. Pix de entrada → 2. Contrato → 3. Consolidar —
// e o bloco do contrato. Quem vai, itens, link de pagamento e cadastro ficam recolhidos
// em "Mais detalhes da venda". O Subir venda abre guiado na etapa clicada.
// -----------------------------------------------------------------------------
import { codigoDaVenda } from "@/venda/codigoVenda";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useQsAuth, coordena } from "@/contexts/QsAuthContext";
import { notifyError, notifySuccess } from "@/lib/qs/notify";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Modal } from "@/rel/ui";
import { faltasParaFinalizar } from "@/venda/vendaFinal";
import DataDaVenda, { CampoDataVenda } from "./DataDaVenda";
import { dataVendaSugerida, problemaDataVenda } from "./dataVenda";
import { parcelasDoNegocio } from "@/clientes/visaoCruzada";
import type { ParcelaReal } from "@/clientes/visaoCruzadaRegras";
import { familiasDosNegocios } from "@/venda/familia";
import { ehFamilia, resumoContratosFamilia, type FamiliaDaVenda as PastaDaFamilia } from "@/venda/familiaRegras";
import { STATUS_PROPOSTA, TOM_PROPOSTA, type StatusProposta } from "@/propostas/lib";
import FichaFechamento from "./FichaFechamento";
import FichaFechamentoResumo from "./FichaFechamentoResumo";
import ContratoBloco from "./ContratoBloco";
import PagamentoBloco from "./PagamentoBloco";
import PedirPagarme from "./PedirPagarme";
import LinkMercadoPagoCard from "@/venda/LinkMercadoPagoCard";
import AvisoBitrix from "./AvisoBitrix";
import InfoDaVenda from "./InfoDaVenda";
// 28/10 (0214): a venda do closer usa a tela única de venda (src/venda/SubirVenda.tsx).
import SubirVenda from "@/venda/SubirVenda";
import { usePixDoRef } from "@/venda/GerarPixVenda";
import PixNoVencimento from "@/venda/PixNoVencimento";
import CartaoVirtualVenda from "@/cartao/CartaoVirtualVenda";
import GerarLinkVenda, { useLinksDoRef } from "@/venda/GerarLinkVenda";
import { useComprovantesDoRef } from "@/venda/GerarComprovanteVenda";
import { pagamentoLimpar, pagamentoLink, pagamentoPago } from "./contrato";
import { ListaPropostasAnexadas } from "@/venda/PropostasAnexadas";
import FamiliaDaVenda from "@/venda/FamiliaDaVenda";
import { consolidarVenda, temPixDeEntrada, vendaAtivaDoCartao } from "@/venda/api";
import { cancelarVendaUnico, mensagemCancelamento } from "@/cancelamento/api";
import { PROPOSTAS_NO_QS } from "@/propostas/disponivel";
import { SeloEmBreve } from "@/propostas/EmBreve";
import CadastroDoLead from "@/clientes/cadastro/CadastroDoLead";
import ReunioesDoCliente from "@/controle-comercial/ReunioesDoCliente";
import RespostasDoFormulario from "@/components/sdr/leads/RespostasDoFormulario";
import FichaSpin from "@/components/sdr/leads/FichaSpin";
import FaixaClienteDaCasa from "@/clientes/FaixaClienteDaCasa";
import { BotaoPedirOutroSetor } from "@/solicitacoes/PedirOutroSetor"; // ponte/pedidos: pedir a outro setor já amarrado ao lead
import { desfazerPreVenda, listarItensDaVenda, type ItemVenda } from "./vendaItens";
// 02/12 (Bruno): o cartão no formato "Perfil do cliente" (abas + passo a passo + jornada).
import { Abas, DeOndeVeio, HistoricoCompleto, Jornada, PassoAPasso, ResumoRapido, UltimasAtualizacoes, carregarExtras, iniciais, passosDoFechamento, type AbaPerfil, type ExtrasPerfil } from "./PerfilPartes";
import { dialViaWebphone, isWebphoneConfigured } from "@/lib/webphone";
import { dialViaSip } from "@/lib/sip";
import {
  ETAPAS, ETAPAS_COM_MOTIVO, NOME_ETAPA, brl, carregarNegocio, dataBr, dataHoraBr, emPreVenda, espelharNoBitrix, eventosDoNegocio, listarClosersAtivos, moverNegocio, salvarDataVenda,
  nomeDoLead, notaNoNegocio, salvarNegocio, seloDaVenda, trocarCloser, trocarSdr, listarSdrsEscolhiveis, type Etapa, type EventoNegocio, type Negocio,
} from "./lib";

/** "O que ele vai comprar" = Expedições (id do tipo de venda no Bitrix). */
const TIPO_EXPEDICAO = "69";

export interface LinksDoPainel {
  onAbrirLead: (leadId: string) => void;
  onNovaProposta: (leadId: string, nome: string) => void;
  onAbrirProposta: (id: string) => void;
  onAbrirSolicitacao: (id: string) => void;
}

interface PropostaLinha { id: string; numero: number; titulo: string | null; destino: string | null; status: StatusProposta; enviada_em: string | null; vista_em: string | null; visualizacoes: number | null; aprovada_em: string | null; aprovada_nome: string | null }
interface Mensagem { id: string; direction: string; content: string | null; sent_at: string | null; created_at: string }
interface Solicitacao { id: string; numero: number; titulo: string; status: string; para_setor: string; criado_em: string }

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
const Nada = ({ t }: { t: string }) => <p className="text-[13px]" style={{ color: "var(--ink3)" }}>{t}</p>;

export default function NegocioPainel({ id, onVoltar, links, abrirRegistrar = false }: {
  id: string; onVoltar: () => void; links: LinksDoPainel;
  /** Kanban › "Lançar Venda" (18/12): já abre o Registrar venda assim que o cartão carrega. */
  abrirRegistrar?: boolean;
}) {
  const [n, setN] = useState<Negocio | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ tom: "ok" | "aviso" | "erro"; t: string } | null>(null);
  const [propostas, setPropostas] = useState<PropostaLinha[]>([]);
  const [msgs, setMsgs] = useState<Mensagem[]>([]);
  const [sols, setSols] = useState<Solicitacao[]>([]);
  const [eventos, setEventos] = useState<EventoNegocio[]>([]);
  const [prox, setProx] = useState({ acao: "", em: "", valor: "", tipo: "" });
  const [fichaAberta, setFichaAberta] = useState(false);
  // 0207: venda por itens + pré-venda
  const [itensVenda, setItensVenda] = useState<ItemVenda[]>([]);
  const [registrarAberto, setRegistrarAberto] = useState(false);
  // 04/12: em que etapa o Subir venda abre (undefined = a tela decide pelo estado da venda).
  const [etapaVenda, setEtapaVenda] = useState<"entrada" | "consolidar" | undefined>(undefined);
  const [temEntrada, setTemEntrada] = useState(false);
  // 0295: recarrega a lista de propostas anexadas depois de subir a venda
  const [versaoAnexos, setVersaoAnexos] = useState(0);
  // 12/11: muda quando a família (quem vai) muda — o bloco do contrato relê quem recebe.
  const [versaoFamilia, setVersaoFamilia] = useState(0);
  // 02/12: quem vai mudou pelo bloco do contrato ("Adicionar quem vai junto") → o bloco "Quem vai" relê.
  const [versaoQuemVai, setVersaoQuemVai] = useState(0);
  // Motivo pedido ao mover pra Perdido ou Venda cancelada.
  const [perdendo, setPerdendo] = useState<{ etapa: Etapa; motivo: string } | null>(null);
  // 0367: a venda (qs_vendas) que ainda vale neste cartão + a janela "Cancelar venda".
  const [vendaAtiva, setVendaAtiva] = useState<{ id: string; estado: string } | null>(null);
  const [cancelando, setCancelando] = useState<{ motivo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // 0334: trocar o responsável (gestor: qualquer cartão; closer: o próprio).
  const { currentUser } = useQsAuth();
  const [trocando, setTrocando] = useState(false);
  const [trocandoSdr, setTrocandoSdr] = useState(false);
  // 02/12: perfil do cliente — aba aberta + dados extras (SDR, origem, reunião, 1ª mensagem).
  const [aba, setAba] = useState<AbaPerfil>("fechamento");
  const [extras, setExtras] = useState<ExtrasPerfil | null>(null);

  const carregar = useCallback(async () => {
    try {
      const neg = await carregarNegocio(id);
      if (!neg) { setErro("Cartão não encontrado (ou é de outro closer)."); return; }
      setN(neg);
      setProx({
        acao: neg.proxima_acao ?? "",
        em: neg.proxima_acao_em ? new Date(neg.proxima_acao_em).toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16).replace(" ", "T") : "",
        valor: neg.valor_previsto != null ? String(neg.valor_previsto) : "",
        tipo: neg.tipo_venda ?? "",
      });
      const lead = neg.lead_id;
      const { data: s } = await supabase.from("qs_solicitacoes").select("id, numero, titulo, status, para_setor, criado_em").eq("lead_id", lead).order("criado_em", { ascending: false }).limit(20);
      const solList = (s ?? []) as Solicitacao[];
      setSols(solList);
      const ids = solList.map((x) => x.id);
      let qp = supabase.from("qs_propostas").select("id, numero, titulo, destino, status, enviada_em, vista_em, visualizacoes, aprovada_em, aprovada_nome").order("criado_em", { ascending: false }).limit(20);
      qp = ids.length ? qp.or(`lead_id.eq.${lead},solicitacao_id.in.(${ids.join(",")})`) : qp.eq("lead_id", lead);
      // As reuniões (com Meet, convidados, desfecho e gravação) carregam no <ReunioesDoCliente>.
      const [p, m, ev] = await Promise.all([
        qp,
        supabase.from("qs_wa_messages").select("id, direction, content, sent_at, created_at").eq("lead_id", lead).is("deleted_at", null).order("created_at", { ascending: false }).limit(8),
        eventosDoNegocio(id),
      ]);
      setExtras(await carregarExtras(lead, neg.meeting_id, id, neg.sdr_id).catch(() => null));
      setItensVenda(await listarItensDaVenda(id).catch(() => []));
      const va = await vendaAtivaDoCartao(id).catch(() => null);
      setVendaAtiva(va);
      setTemEntrada(va ? await temPixDeEntrada(va.id).catch(() => false) : false);
      setPropostas((p.data ?? []) as PropostaLinha[]);
      setMsgs((m.data ?? []) as Mensagem[]);
      setEventos(ev);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [id]);
  useEffect(() => { void carregar(); }, [carregar]);

  async function rodar(f: () => Promise<void>, ok?: string) {
    setOcupado(true);
    setAviso(null);
    try { await f(); if (ok) setAviso({ tom: "ok", t: ok }); await carregar(); }
    catch (e) { setAviso({ tom: "erro", t: (e as Error).message }); }
    finally { setOcupado(false); }
  }

  // 13/12: pagamentos gerados no Card (Pix Conta Simples) — marcam sozinhos quando caem.
  const pixCard = usePixDoRef(n?.id ?? null);
  // 14/12: links de cartão (Pagar.me/Asaas) gerados no Card — pago conta como 1º pagamento.
  const linksCard = useLinksDoRef(n?.id ?? null);
  // 16/12: comprovantes de Pix pago direto na chave — conferido pelo Financeiro conta como 1º pagamento.
  const comprovantesCard = useComprovantesDoRef(n?.id ?? null);
  // 14/12 (Everton): FINALIZAR a venda = contrato assinado + 1º pagamento confirmado, revisado no botão.
  const [fin, setFin] = useState<{ parcelasPagas: number; familia: { assinados: number; total: number } | null } | null>(null);
  const [revisando, setRevisando] = useState(false);
  // 17/12 (0533): data da venda realizada, obrigatória pra finalizar. null = ainda não mexeu (vale a sugerida).
  const [diaVenda, setDiaVenda] = useState<string | null>(null);
  useEffect(() => {
    if (!n?.id || !n.consolidada_em) { setFin(null); return; }
    let vivo = true;
    void Promise.all([
      parcelasDoNegocio(n.id).catch(() => [] as ParcelaReal[]),
      familiasDosNegocios([n.id]).catch(() => new Map()),
    ]).then(([ps, fams]) => {
      if (!vivo) return;
      const fam = (fams as Map<string, PastaDaFamilia>).get(n.id);
      const rc = fam && ehFamilia(fam) ? resumoContratosFamilia(fam) : null;
      setFin({ parcelasPagas: (ps ?? []).filter((p) => p.status === "pago").length, familia: rc && rc.total > 0 ? { assinados: rc.assinados, total: rc.total } : null });
    });
    return () => { vivo = false; };
  }, [n?.id, n?.consolidada_em, n?.status_contrato, n?.status_pagamento, versaoFamilia]);
  // Kanban › "Lançar Venda": abre o Registrar venda uma vez, sem o segundo clique.
  const jaAbriuRegistrar = useRef(false);
  useEffect(() => {
    if (!abrirRegistrar || !n || jaAbriuRegistrar.current) return;
    jaAbriuRegistrar.current = true;
    setEtapaVenda(undefined);
    setRegistrarAberto(true);
  }, [abrirRegistrar, n]);
  if (erro) return <div className="space-y-3"><Botao onClick={onVoltar}>← Voltar ao pipeline</Botao><Aviso tom="erro">{erro}</Aviso></div>;
  if (!n) return <p className="text-sm" style={{ color: "var(--ink3)" }}>Carregando…</p>;
  const nome = nomeDoLead(n.lead);
  const consolidada = !!n.consolidada_em;
  const encerrado = n.etapa === "perdido" || n.etapa === "venda_cancelada";
  const faltasFinalizar = faltasParaFinalizar({
    consolidada, statusContrato: n.status_contrato, contratosFamilia: fin?.familia ?? null,
    pagoNoQs: pixCard.pago + linksCard.pago + comprovantesCard.pago, parcelasPagasNoFinanceiro: fin?.parcelasPagas ?? 0, marcadoPago: n.status_pagamento === "pago",
  });
  const aFinalizar = consolidada && n.etapa === "aguardando_emissao";
  const preVenda = emPreVenda(n);
  const selo = seloDaVenda(n);
  const gestao = coordena(currentUser, "comercial");
  const podeTrocar = gestao || (!!currentUser?.id && n.closer_id === currentUser.id);
  // 0367: cancelar a venda = mesma regra do banco (closer dono do cartão ou gestão). Venda só em negociação não ocupa nada.
  const vendaQueVale = vendaAtiva && vendaAtiva.estado !== "negociacao" ? vendaAtiva : null;
  const podeCancelarVenda = !!vendaQueVale && (gestao || (!!currentUser?.id && n.closer_id === currentUser.id && currentUser.role === "closer"));
  /** Venda registrada (pré-venda) ou fechada: daí em diante aparecem pagamento e contrato. */
  const vendaRegistrada = preVenda || consolidada;
  async function rodarPreVenda(f: () => Promise<{ tom: "ok" | "aviso"; mensagem: string }>) {
    setOcupado(true);
    setAviso(null);
    try { const r = await f(); setAviso({ tom: r.tom, t: r.mensagem }); await carregar(); }
    catch (e) { setAviso({ tom: "erro", t: (e as Error).message }); }
    finally { setOcupado(false); }
  }
  /**
   * 30/11: quem vai mudou no cartão. Venda consolidada → reconsolida na hora (idempotente:
   * refaz viagem/contas com quem entrou ou saiu), igual ao "Salvar e atualizar" do Subir venda.
   */
  async function reconsolidarSePreciso(r: { tom: "ok" | "aviso"; t: string }) {
    const venda = vendaAtiva;
    if (!venda || venda.estado !== "consolidada") { setAviso({ tom: r.tom, t: r.t }); await carregar(); return; }
    setOcupado(true);
    try {
      const c = await consolidarVenda(venda.id);
      if (!c.ok) setAviso({ tom: "aviso", t: `${r.t} Mas o Financeiro/Relacionamento não foram atualizados: ${c.faltas.join(" ")} Complete e use "Salvar e atualizar Financeiro/Rel" na venda.` });
      else {
        await espelharNoBitrix(n!.id).catch(() => null);
        setAviso({ tom: r.tom, t: `${r.t} Financeiro e Relacionamento atualizados.${c.avisos.length ? ` Confira: ${c.avisos.join(" ")}` : ""}` });
      }
    } catch (e) {
      setAviso({ tom: "aviso", t: `${r.t} Mas não deu pra atualizar o Financeiro/Relacionamento agora (${(e as Error).message}). Abra a venda e use "Salvar e atualizar Financeiro/Rel".` });
    } finally {
      setOcupado(false);
      await carregar();
    }
  }
  /** Move no QS e manda pro Bitrix na hora (se falhar, o cron reenvia). */
  const moverEEspelhar = async (et: Etapa, motivo?: string) => {
    await moverNegocio(n.id, et, motivo);
    const r = await espelharNoBitrix(n.id).catch(() => null);
    if (r && !r.ok && r.status === "erro") throw new Error(`Movido no QS, mas o Bitrix recusou: ${r.mensagem}`);
  };
  const diaDaVenda = diaVenda ?? dataVendaSugerida(n);
  /** 0533: a data vai antes da etapa, pra subir pro Bitrix no mesmo envio. */
  const finalizarVenda = async () => { await salvarDataVenda(n.id, diaDaVenda); await moverEEspelhar("venda_realizada"); };
  const corrigirDataVenda = async (dia: string) => {
    await salvarDataVenda(n.id, dia);
    const r = await espelharNoBitrix(n.id).catch(() => null);
    if (r && !r.ok && r.status === "erro") throw new Error(`A data foi salva no QS, mas o Bitrix recusou: ${r.mensagem}`);
  };
  /** Trocar a etapa (o seletor do topo) — mesmas regras do antigo bloco "Etapa". */
  function mudarEtapa(et: Etapa) {
    if (!n) return;
    if (et === n.etapa) return;
    if (et === "aguardando_emissao" && !consolidada) { abrirVenda("consolidar"); return; }
    // 30/11: cancelar venda = um processo só (botão "Cancelar venda", src/cancelamento) — o seletor aponta pra ele.
    if (et === "venda_cancelada" && vendaQueVale) {
      setAviso({ tom: "aviso", t: 'Pra cancelar a venda use o botão "Cancelar venda" (no bloco "A venda"): ele libera a vaga, tira da comissão e avisa Financeiro, Relacionamento e Bitrix — e o cartão vai sozinho pra "Venda cancelada".' });
      if (podeCancelarVenda) setCancelando({ motivo: "" });
      return;
    }
    if (et === "venda_cancelada" && !consolidada) {
      setAviso({ tom: "erro", t: 'Este cartão não tem venda reservada ou consolidada pra cancelar. Se o cliente desistiu antes de fechar, use "Perdido".' });
      return;
    }
    if (et === "venda_realizada" && consolidada) {
      if (faltasFinalizar.length) { setAviso({ tom: "aviso", t: `Pra finalizar falta: ${faltasFinalizar.join(" ")}` }); return; }
      setRevisando(true);
      return;
    }
    if (et === "venda_realizada" && !consolidada) {
      setAviso({ tom: "erro", t: `${NOME_ETAPA[et]} vale só pra venda fechada. Primeiro registre a venda, depois consolide.` });
      return;
    }
    if (ETAPAS_COM_MOTIVO.includes(et)) { setPerdendo({ etapa: et, motivo: "" }); return; }
    void rodar(() => moverEEspelhar(et), `Movido para ${NOME_ETAPA[et]}.`);
  }
  /** Ligar (mesmo caminho da ficha do lead): pergunta antes; webfone, senão o softphone. */
  async function ligar() {
    const fone = n?.lead?.phone;
    if (!fone) return;
    if (!window.confirm(`Ligar agora para ${nome} (${fone})? O telefone do cliente vai tocar.`)) return;
    if (await isWebphoneConfigured()) {
      notifySuccess("Ligando pelo webfone…");
      const r = await dialViaWebphone(fone, { leadName: nome, leadId: n!.lead_id, ownerId: currentUser?.id ?? null });
      if (!r.ok) notifyError(r.error || "Webfone indisponível.");
      return;
    }
    const r = await dialViaSip(fone);
    if (r.ok) notifySuccess("Discando no softphone… registre o que conversaram no histórico.");
    else notifyError(r.error || "Não deu pra abrir o softphone.");
  }
  const irPara = (alvo: string) => document.getElementById(alvo)?.scrollIntoView({ behavior: "smooth", block: "start" });
  const mostraPagamento = !!(vendaRegistrada || (!encerrado && itensVenda.length > 0) || n.status_pagamento || n.status_contrato);
  function abrirVenda(e?: "entrada" | "consolidar") { setEtapaVenda(e); setRegistrarAberto(true); }
  const totalDoCard = Number(n.valor_previsto ?? 0) || 0;
  // 24/12 (Everton): só a expedição usa Pix de entrada / Pagar.me direto; o resto sai pelo link do Mercado Pago.
  // "O que ele vai comprar" = Expedições (id 69 do Bitrix). Sem escolha ainda, vale o Mercado Pago.
  const ehExpedicao = n.tipo_venda === TIPO_EXPEDICAO;
  const passos = passosDoFechamento({
    n, vendaEstado: vendaAtiva?.estado ?? null, temEntrada, pagoNoQs: pixCard.pago + comprovantesCard.pago,
    abrirEntrada: () => abrirVenda("entrada"), abrirConsolidar: () => abrirVenda("consolidar"), irPara,
  });
  const propostaEnviadaEm = extras?.proposta_anexada_em
    ?? propostas.map((p) => p.enviada_em).filter((x): x is string => !!x).sort()[0] ?? null;

  return (
    <div className="max-w-[1320px] flex flex-col gap-5">
      {/* ── Barra superior (02/12, modelo do Bruno) ── */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="text-[13px]" style={{ color: "var(--ink2)" }} onClick={onVoltar}>← Pipeline comercial</button>
        <div className="flex flex-wrap gap-2">
          {n.lead?.phone && <Botao variante="secundario" disabled={ocupado} onClick={() => void ligar()}>📞 Ligar</Botao>}
          <Botao variante="secundario" onClick={() => links.onAbrirLead(n.lead_id)} title="Abre a ficha do lead, onde fica a conversa">💬 WhatsApp</Botao>
          {n.lead?.bitrix_id && (
            <a className="qs-tam inline-flex items-center justify-center px-3.5 rounded-lg text-[13px] font-semibold hover:opacity-90" style={{ background: "var(--card)", border: "1px solid var(--line)", color: "var(--ink)" }}
              href={`https://agenciasetuforeuvou.bitrix24.com.br/crm/deal/details/${n.lead.bitrix_id}/`} target="_blank" rel="noreferrer">Abrir no Bitrix ↗</a>
          )}
        </div>
      </div>

      {/* ── Identificação ── */}
      <div className="flex items-center gap-4">
        <div aria-hidden className="flex-none w-14 h-14 rounded-full flex items-center justify-center text-[18px] font-semibold" style={{ background: "var(--card2)", color: "var(--ink)" }}>{iniciais(nome)}</div>
        <div className="flex flex-col gap-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Celular (04/11): o nome inteiro, quebrando linha se precisar. */}
            <h1 className="text-[24px] font-bold leading-tight break-words" style={{ color: "var(--ink)" }}>{nome}</h1>
            <select aria-label="Etapa da negociação" value={n.etapa} disabled={ocupado} onChange={(e) => mudarEtapa(e.target.value as Etapa)}
              className="h-[30px] rounded-full px-2.5 text-[13px] font-semibold"
              style={encerrado ? { border: "1px solid var(--err-line)", background: "var(--err-bg)", color: "var(--err-ink)" }
                : { border: "1px solid var(--rel)", background: "var(--rel-soft)", color: "var(--rel-ink)" }}>
              {ETAPAS.map((e) => <option key={e.id} value={e.id}>{e.rotulo}</option>)}
            </select>
            {selo && <Etiqueta tom={selo.tom}>{selo.t}</Etiqueta>}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[13px]" style={{ color: "var(--ink2)" }}>
            <span>{n.lead?.phone || "sem telefone"}</span>
            <span>{n.lead?.email || "sem e-mail"}</span>
            <span>Closer <b className="font-medium" style={{ color: "var(--ink)" }}>{n.closer?.name ?? "ninguém"}</b>
              {podeTrocar && <> · <button type="button" className="underline" disabled={ocupado} onClick={() => setTrocando(true)}>trocar</button></>}
            </span>
            {/* 0515: o SDR do cartão é o que conta na comissão; o closer corrige aqui quando entrou errado. */}
            {(extras?.sdr || n.sdr_id !== undefined) && (
              <span>SDR <b className="font-medium" style={{ color: extras?.sdr ? "var(--ink)" : "var(--ink3)" }}>{extras?.sdr ?? "sem SDR"}</b>
                {podeTrocar && n.sdr_id !== undefined && <> · <button type="button" className="underline" disabled={ocupado} onClick={() => setTrocandoSdr(true)}>trocar</button></>}
              </span>
            )}
            <span title="Código da venda: vai nos links e acha a venda nas compras no cartão">Cód. da venda <b className="font-medium" style={{ color: "var(--ink)" }}>{codigoDaVenda(n.id)}</b></span>
            <span>{n.lead?.bitrix_id ? <>Bitrix nº <b className="font-medium" style={{ color: "var(--ink)" }}>{n.lead.bitrix_id}</b></> : "Sem card no Bitrix"}</span>
          </div>
        </div>
      </div>

      {/* ── Resumo rápido ── */}
      <ResumoRapido n={n} extras={extras} />

      {aviso && <Aviso tom={aviso.tom}>{aviso.t}</Aviso>}
      {/* Só aparece quando o Bitrix está pendente/com erro (src/closer/AvisoBitrix.tsx). */}
      <AvisoBitrix n={n} ocupado={ocupado} rodar={rodar} />
      {n.bitrix_status === "sem_card" && (
        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Este cliente não tem card no Bitrix: fica só no QS (o Dashboard não vê).</p>
      )}
      {/* Visão cruzada (0381): viagens, chamado/oportunidade do Rel, parcela vencida. Some quando não há nada. */}
      <FaixaClienteDaCasa leadId={n.lead_id} />

      {/* ── Abas ── */}
      <Abas aba={aba} onAba={setAba} feitos={passos.filter((p) => p.feito).length} total={passos.length} />

      {/* ============ FECHAMENTO ============ */}
      {aba === "fechamento" && (
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          {aFinalizar && (
            <section className="rel-card p-4" id="bloco-finalizar">
              <div className="flex flex-wrap items-center gap-2 mb-2">
                <h2 className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>Finalizar a venda</h2>
                <Etiqueta tom={faltasFinalizar.length ? "aviso" : "rel"}>{faltasFinalizar.length ? "Falta completar" : "Pronta pra finalizar"}</Etiqueta>
              </div>
              <p className="text-[13px] mb-2" style={{ color: "var(--ink2)" }}>
                A venda já foi lançada (conta no Dashboard e no Bitrix). Vai pra <b>Venda realizada</b> quando o cliente assinar o contrato e o 1º pagamento cair.
              </p>
              <ul className="text-[13px] space-y-1 mb-3">
                {([
                  ["Contrato assinado", !faltasFinalizar.some((f) => f.startsWith("Contrato"))],
                  ["1º pagamento confirmado", !faltasFinalizar.some((f) => f.startsWith("1º pagamento"))],
                ] as const).map(([t, ok]) => (
                  <li key={t} style={{ color: ok ? "var(--ink)" : "var(--ink3)" }}>{ok ? "✓" : "○"} {t}</li>
                ))}
              </ul>
              {faltasFinalizar.length > 0 && <p className="text-[12px] mb-2" style={{ color: "var(--ink3)" }}>{faltasFinalizar.join(" ")}</p>}
              <Botao variante="primario" disabled={ocupado || faltasFinalizar.length > 0} onClick={() => setRevisando(true)}>Revisar e finalizar venda</Botao>
            </section>
          )}
          <Modal aberto={revisando} titulo="Revisar e finalizar a venda" onFechar={() => setRevisando(false)}
            rodape={<>
              <Botao variante="fantasma" onClick={() => setRevisando(false)}>Voltar</Botao>
              <Botao variante="primario" disabled={ocupado || faltasFinalizar.length > 0 || !!problemaDataVenda(diaDaVenda)}
                onClick={() => { setRevisando(false); void rodar(finalizarVenda, "Venda finalizada: foi pra Venda realizada."); }}>
                Finalizar venda
              </Botao>
            </>}>
            <dl className="text-[13px] grid grid-cols-[150px_1fr] gap-y-1.5">
              <dt style={{ color: "var(--ink3)" }}>Cliente</dt><dd style={{ color: "var(--ink)" }}>{nome}</dd>
              <dt style={{ color: "var(--ink3)" }}>Valor da venda</dt><dd style={{ color: "var(--ink)" }}>{brl(totalDoCard)}</dd>
              <dt style={{ color: "var(--ink3)" }}>Contrato</dt><dd style={{ color: "var(--ink)" }}>{fin?.familia ? `${fin.familia.assinados} de ${fin.familia.total} assinados` : n.status_contrato === "assinado" ? "Assinado" : (n.status_contrato ?? "Não enviado")}</dd>
              <dt style={{ color: "var(--ink3)" }}>Pix e links pagos</dt><dd style={{ color: "var(--ink)" }}>{brl(pixCard.pago + linksCard.pago)}</dd>
              <dt style={{ color: "var(--ink3)" }}>Parcelas pagas</dt><dd style={{ color: "var(--ink)" }}>{fin?.parcelasPagas ?? 0} no Financeiro{n.status_pagamento === "pago" ? " · marcado como pago" : ""}</dd>
              <dt style={{ color: "var(--ink3)" }}>Closer</dt><dd style={{ color: "var(--ink)" }}>{n.closer?.name ?? "—"}</dd>
            </dl>
            <div className="mt-3"><CampoDataVenda valor={diaDaVenda} onValor={setDiaVenda} /></div>
            {faltasFinalizar.length > 0 && <div className="mt-3"><Aviso tom="aviso">{faltasFinalizar.join(" ")}</Aviso></div>}
          </Modal>
          {consolidada && n.etapa === "venda_realizada" && (
            <DataDaVenda key={`${n.id}:${n.data_venda_realizada ?? ""}`} negocio={n} ocupado={ocupado} podeEditar={podeTrocar}
              onSalvar={(dia) => void rodar(() => corrigirDataVenda(dia), "Data da venda salva.")} />
          )}
          {!encerrado && <PassoAPasso passos={passos} cartaoPrimeiro={!ehExpedicao} pagamentos={{ contexto: { ref: n.id, setor: "closer", cliente: nome, pessoas: [nome] }, total: totalDoCard, pix: pixCard }}
            cartao={ehExpedicao ? (<div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
              <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Link de cartão · Pagar.me ou Asaas</p>
              <GerarLinkVenda cadastro={{ leadId: n.lead_id }} refCard={n.id} setor="closer" cliente={nome} descricao={[n.tipo_venda ? n.tipo_venda.charAt(0).toUpperCase() + n.tipo_venda.slice(1) : "", n.previa?.destino ?? ""].filter(Boolean).join(" ") || undefined} valorSugerido={totalDoCard || undefined} links={linksCard}
                onGerado={(l) => { void pagamentoLink(n.id, l.url, `Link ${l.gateway === "pagarme" ? "Pagar.me" : "Asaas"} gerado no QS`).catch(() => null).finally(() => void carregar()); }}
                onExcluido={(l) => { if (n.pagamento_link === l.url && n.status_pagamento !== "pago") void pagamentoLimpar(n.id, "Link excluído no QS").catch(() => null).finally(() => void carregar()); }} />
            </div>) : (
              // 24/12 (Everton): pacote, aéreo, passeio e outros → link do Mercado Pago primeiro (o cliente paga, depois emite).
              // Pagar.me fora da expedição só com aprovação do Financeiro.
              <div className="space-y-2">
                <LinkMercadoPagoCard linkAtual={n.pagamento_link} pago={n.status_pagamento === "pago"}
                  onSalvarLink={async (url, obs) => { await pagamentoLink(n.id, url, obs); await carregar(); }}
                  onPago={async (d) => { await pagamentoPago(n.id, d); await carregar(); }} />
                {linksCard.lista.length > 0 && (
                  <div className="rounded-xl p-3 space-y-2" style={{ border: "1px solid var(--line)" }}>
                    <p className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink3)" }}>Links Pagar.me / Asaas já gerados</p>
                    <GerarLinkVenda cadastro={{ leadId: n.lead_id }} refCard={n.id} setor="closer" cliente={nome} valorSugerido={totalDoCard || undefined} links={linksCard} soLista
                      onExcluido={(l) => { if (n.pagamento_link === l.url && n.status_pagamento !== "pago") void pagamentoLimpar(n.id, "Link excluído no QS").catch(() => null).finally(() => void carregar()); }} />
                  </div>
                )}
                <PedirPagarme negocioId={n.id} valorSugerido={totalDoCard || undefined} />
              </div>
            )} />}

          {/* 15/12 (0528): as parcelas em Pix que o QS cobra sozinho no dia. Aparece depois de lançar a venda. */}
          {vendaRegistrada && <PixNoVencimento negocioId={n.id} setor="closer" versao={`${n.etapa}:${n.consolidada_em ?? ""}`} />}

          {/* 29/12: pagar fornecedor com cartão virtual pedido ao Financeiro (pacote/outros; expedição não). Ref = o Card, como os links e o Pix. */}
          <CartaoVirtualVenda vendaId={n.id} nomeVenda={`Cód. ${codigoDaVenda(n.id)} · ${nome}`} setor="closer"
            podePedir={!encerrado && (!itensVenda.length || itensVenda.some((i) => i.tipo !== "expedicao"))} />

          {/* 30/11: o pagamento (Solicitar pagamento / link) também em negociação, quando já há itens na venda. */}
          {mostraPagamento && (
            <div id="bloco-pagamento" className="scroll-mt-4">
              <PagamentoBloco negocio={n} semPedidoAoFinanceiro onMudou={() => void carregar()} onAbrirSolicitacao={links.onAbrirSolicitacao} cliente={nome} valorSugerido={totalDoCard || undefined} />
            </div>
          )}

          {/* Contrato à parte da venda (29/10): sempre no cartão, antes ou depois de consolidar; sem ZapSign, modo manual. */}
          {(!encerrado || n.status_contrato) && (
            <div id="bloco-contrato" className="scroll-mt-4">
              <ContratoBloco negocio={n} versaoFamilia={versaoFamilia + versaoAnexos} onMudou={() => void carregar()}
                onQuemVaiMudou={() => setVersaoQuemVai((v) => v + 1)} />
            </div>
          )}

          {/* ── Venda fechada / encerrado ── */}
          {(consolidada || encerrado) && (
            <Bloco titulo={consolidada ? "Venda fechada" : NOME_ETAPA[n.etapa]}
              acao={encerrado ? undefined
                // 30/11: venda que veio do Subir venda corrige SÓ por lá.
                : vendaAtiva ? <Botao variante="secundario" onClick={() => abrirVenda()}>Corrigir a venda</Botao>
                : <Botao variante="secundario" onClick={() => setFichaAberta(true)}>Corrigir fechamento</Botao>}>
              {consolidada && n.viagem_id ? (
                <FichaFechamentoResumo key={n.consolidada_em ?? ""} viagemId={n.viagem_id} />
              ) : (
                <Nada t={`${n.motivo_perda ? `Motivo: ${n.motivo_perda}. ` : ""}Mova de volta pra uma etapa aberta se o cliente voltou.`} />
              )}
            </Bloco>
          )}

          {/* 14/12 (Everton): acabou o "Mais detalhes da venda" recolhido — itens e quem vai editam no Subir venda;
              o resto fica à vista: cadastro junto do contrato, cancelar junto da venda. */}
          {!encerrado && !consolidada && (preVenda || podeCancelarVenda) && (
            <Bloco titulo="Venda em andamento" acao={<Botao variante="secundario" disabled={ocupado} onClick={() => abrirVenda()}>Editar venda</Botao>}>
              {preVenda ? (
                <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
                  Registrada em {dataHoraBr(n.pre_venda_em)} — já conta no Dashboard. Falta fechar o pagamento e o contrato.
                  {/* 30/11: um caminho só pra desistir — "Cancelar venda" (src/cancelamento). O "desfazer" fica só pra venda antiga, sem registro novo. */}
                  {!vendaQueVale && <>{" "}
                    <button type="button" className="underline text-[12px]" style={{ color: "var(--ink3)" }} disabled={ocupado} onClick={() => {
                      if (!window.confirm("Desfazer a venda registrada? Ela deixa de contar no Dashboard e o negócio volta pra etapa atual no Bitrix. Os itens ficam salvos.")) return;
                      void rodarPreVenda(() => desfazerPreVenda(n.id));
                    }}>desfazer</button>
                  </>}
                </p>
              ) : !consolidada && itensVenda.length ? (
                <p className="text-[12.5px]" style={{ color: "var(--ink2)" }}>
                  Em negociação: ainda não conta como venda. Lance o Pix de entrada (passo 1) — a vaga reserva sozinha — ou consolide direto.
                </p>
              ) : null}
              {podeCancelarVenda && (
                <div className="mt-3 pt-2 border-t flex flex-wrap items-center gap-2" style={{ borderColor: "var(--line)" }}>
                  <span className="text-[12px] flex-1 min-w-0" style={{ color: "var(--ink3)" }}>
                    O cliente desistiu? Cancelar libera a vaga e tira a venda da comissão.
                  </span>
                  <Botao variante="perigo" disabled={ocupado} onClick={() => setCancelando({ motivo: "" })}>Cancelar venda</Botao>
                </div>
              )}
            </Bloco>
          )}
          {consolidada && !encerrado && podeCancelarVenda && (
            <div className="rel-card p-4">
              {podeCancelarVenda && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[12px] flex-1 min-w-0" style={{ color: "var(--ink3)" }}>
                    O cliente desistiu? Cancelar libera a vaga e tira a venda da comissão.
                  </span>
                  <Botao variante="perigo" disabled={ocupado} onClick={() => setCancelando({ motivo: "" })}>Cancelar venda</Botao>
                </div>
              )}
            </div>
          )}
          <Bloco titulo="Quem vai e cadastro">
            <p className="text-[12.5px] mb-2" style={{ color: "var(--ink3)" }}>Os dados de quem viaja vão para o contrato, Operacional, Financeiro e Relacionamento. Preenche uma vez.</p>
            <CadastroDoLead leadId={n.lead_id} modo="cartao" />
            <div className="mt-4">
          {/* ── 12/11: QUEM VAI = a base comum do cartão (0351 → dados de todos à vista) ── */}
          {/* 30/11: regra única — entra/sai gente também depois de consolidada (aqui e no Subir venda), sempre reconsolidando. */}
          <FamiliaDaVenda negocioId={n.id} leadId={n.lead_id} versao={versaoAnexos + versaoQuemVai} nomeTitular={nome} podeEditar={!encerrado}
            onMudou={(r) => { setVersaoFamilia((v) => v + 1); void reconsolidarSePreciso(r); }}
            onDadosMudaram={() => setVersaoFamilia((v) => v + 1)} />
            </div>
          </Bloco>
        </div>

        {/* ── Direita ── */}
        <div className="space-y-5 min-w-0">
          {/* 0451: o closer vai juntando pax, valor, tipo, destino e datas sem fechar a venda (salva sozinho). */}
          <InfoDaVenda n={n} travado={!!n.consolidada_em || ["perdido", "venda_cancelada", "venda_realizada"].includes(n.etapa)}
            onSalvou={() => void carregarNegocio(n.id).then((x) => { if (x) setN((v) => (v ? { ...v, valor_previsto: x.valor_previsto, tipo_venda: x.tipo_venda, previa: x.previa, bitrix_status: x.bitrix_status } : x)); }).catch(() => {})} />

          <section className="rel-card p-4 flex flex-col gap-3" style={{ borderColor: !n.proxima_acao_em ? "var(--warn-line)" : undefined }}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[12px] font-semibold uppercase tracking-wider" style={{ color: "var(--ink)" }}>Próximo contato</h2>
              {!n.proxima_acao_em && <Etiqueta tom="aviso">Sem data</Etiqueta>}
            </div>
            <Campo rotulo="O que vou fazer"><Entrada value={prox.acao} onChange={(e) => setProx({ ...prox, acao: e.target.value })} placeholder="Ex.: ligar para apresentar as duas expedições" /></Campo>
            {/* 02/12: tipo e valor saíram daqui → "Informações da venda" (acima), que salva sozinho. */}
            <Campo rotulo="Quando"><Entrada type="datetime-local" value={prox.em} onChange={(e) => setProx({ ...prox, em: e.target.value })} /></Campo>
            <Botao variante="primario" disabled={ocupado} onClick={() => void rodar(() => salvarNegocio(n.id, {
              proxima_acao: prox.acao,
              proxima_acao_em: prox.em ? new Date(`${prox.em}:00-03:00`).toISOString() : null,
            }), "Salvo.")}>Salvar e lembrar</Botao>
            <p className="text-[12px]" style={{ color: "var(--ink3)" }}>
              A etapa anda sozinha com a reunião (reagendou, no-show, realizada) e com a proposta enviada. Desde {dataBr(n.etapa_em)} em {NOME_ETAPA[n.etapa]}.
            </p>
          </section>

          <Jornada n={n} extras={extras} propostaEnviadaEm={propostaEnviadaEm} />

          <UltimasAtualizacoes eventos={eventos} ocupado={ocupado} onVerTudo={() => setAba("historico")}
            onAnotar={(t) => rodar(async () => { await notaNoNegocio(n.id, t); })} />
        </div>
      </div>
      )}

      {/* ============ INFORMAÇÕES DA NEGOCIAÇÃO ============ */}
      {aba === "info" && (
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-5 items-start">
        <div className="space-y-5 min-w-0">
          {/* O que o cliente respondeu na LP (some sozinho quando não há resposta). */}
          <RespostasDoFormulario leadId={n.lead_id} variante="ficha" />
          {/* A ficha SPIN/BANT que o SDR (ou a IA) montou antes da reunião. */}
          <FichaSpin leadId={n.lead_id} variante="ficha" />

          {/* ── Mensagens ── */}
          <Bloco titulo="Conversa no WhatsApp" acao={<Botao variante="fantasma" onClick={() => links.onAbrirLead(n.lead_id)}>Abrir conversa completa</Botao>}>
            {!msgs.length ? <Nada t="Nenhuma mensagem registrada no QS." /> : (
              <ul className="space-y-1.5">
                {[...msgs].reverse().map((m) => (
                  <li key={m.id} className={`text-[13px] rounded-xl px-3 py-1.5 max-w-[85%] ${m.direction === "out" || m.direction === "outgoing" ? "ml-auto" : ""}`}
                    style={{ background: m.direction === "out" || m.direction === "outgoing" ? "var(--rel-soft)" : "var(--card2)", color: "var(--ink)" }}>
                    <span className="block whitespace-pre-wrap break-words">{(m.content || "[mídia]").slice(0, 280)}</span>
                    <span className="block text-[11px] mt-0.5" style={{ color: "var(--ink3)" }}>{dataHoraBr(m.sent_at ?? m.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>

          {/* ── 0295: a proposta enviada ao cliente, anexada ao registrar a venda ── */}
          <Bloco titulo="Proposta enviada ao cliente">
            <ListaPropostasAnexadas negocioId={n.id} mostrarVazio versao={versaoAnexos} />
          </Bloco>

          {/* ── Propostas montadas no QS (geração "Em breve": só aparecem as que já existem) ── */}
          {(PROPOSTAS_NO_QS || propostas.length > 0) && (
          <Bloco titulo="Propostas do QS" acao={PROPOSTAS_NO_QS ? <Botao onClick={() => links.onNovaProposta(n.lead_id, nome)}>+ Nova proposta</Botao> : <SeloEmBreve />}>
            {!propostas.length ? <Nada t="Nenhuma proposta ligada a este cliente." /> : (
              <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
                {propostas.map((p) => (
                  <li key={p.id}>
                    <button className="w-full text-left py-2 flex flex-wrap items-center gap-2 rel-linha rounded px-1" onClick={() => links.onAbrirProposta(p.id)}>
                      <span className="text-[13px] font-semibold flex-1 min-w-0 truncate" style={{ color: "var(--ink)" }}>
                        nº {p.numero} · {p.titulo || p.destino || "Proposta"}
                      </span>
                      <Etiqueta tom={TOM_PROPOSTA[p.status]}>{STATUS_PROPOSTA[p.status]}</Etiqueta>
                      <span className="text-[12px] w-full" style={{ color: "var(--ink3)" }}>
                        {p.enviada_em ? `enviada ${dataBr(p.enviada_em)}` : "não enviada"}
                        {p.vista_em ? ` · cliente viu ${p.visualizacoes ?? 1}x (1ª em ${dataBr(p.vista_em)})` : p.enviada_em ? " · cliente ainda não abriu" : ""}
                        {p.aprovada_em ? ` · aprovada ${dataBr(p.aprovada_em)}${p.aprovada_nome ? ` por ${p.aprovada_nome}` : ""}` : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
          )}
        </div>

        <div className="space-y-5 min-w-0">
          <DeOndeVeio extras={extras} />

          {/* ── Reuniões ── */}
          <Bloco titulo="Reuniões (Google Meet)">
            <ReunioesDoCliente leadId={n.lead_id} />
          </Bloco>

          {/* ── Solicitações ── */}
          <Bloco titulo="Pedidos a outros setores"
            acao={<BotaoPedirOutroSetor deSetor="comercial" alvo={{ leadId: n.lead_id, viagemId: n.viagem_id ?? null, sobre: nome }} onCriada={() => void carregar()} />}>
            {!sols.length ? <Nada t="Nenhum pedido. Use para pedir cotação de aéreo, dúvida ao Operacional ou ao Financeiro." /> : (
              <ul className="space-y-1">
                {sols.map((s) => (
                  <li key={s.id}>
                    <button className="w-full text-left flex gap-2 text-[13px] rel-linha rounded px-1 py-1" onClick={() => links.onAbrirSolicitacao(s.id)} style={{ color: "var(--ink)" }}>
                      <span className="flex-1 min-w-0 truncate">nº {s.numero} · {s.titulo}</span>
                      <Etiqueta>{s.status.replace(/_/g, " ")}</Etiqueta>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Bloco>
        </div>
      </div>
      )}

      {/* ============ HISTÓRICO ============ */}
      {aba === "historico" && (
        <HistoricoCompleto eventos={eventos} ocupado={ocupado} onAnotar={(t) => rodar(async () => { await notaNoNegocio(n.id, t); })} />
      )}

      {registrarAberto && (
        <SubirVenda origem="closer" negocio={n} aberto={registrarAberto} etapa={etapaVenda} onFechar={() => { setRegistrarAberto(false); void carregar(); }}
          onSalvo={(r) => { setRegistrarAberto(false); setAviso({ tom: r.tom, t: r.mensagem }); setVersaoAnexos((v) => v + 1); void carregar(); }} />
      )}

      {fichaAberta && (
        <FichaFechamento negocio={n} aberto={fichaAberta} onFechar={() => setFichaAberta(false)}
          onCorrigirVenda={encerrado ? undefined : () => { setFichaAberta(false); abrirVenda(); }}
          onConsolidado={(msg) => { setFichaAberta(false); setAviso({ tom: msg.includes("Bitrix atualizado") ? "ok" : "aviso", t: msg }); void carregar(); }} />
      )}

      <Modal aberto={perdendo !== null} titulo={perdendo?.etapa === "venda_cancelada" ? "Cancelar a venda" : "Marcar como perdido"} onFechar={() => setPerdendo(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setPerdendo(null)}>Cancelar</Botao>
          <Botao variante="perigo" disabled={!perdendo?.motivo.trim() || ocupado}
            onClick={() => {
              if (!perdendo) return;
              const { etapa, motivo } = perdendo;
              setPerdendo(null);
              void rodar(() => moverEEspelhar(etapa, motivo),
                `Movido para ${NOME_ETAPA[etapa]}.${vendaQueVale ? " A venda foi cancelada junto: a vaga voltou e ela saiu da comissão." : ""}`);
            }}>{perdendo?.etapa === "venda_cancelada" ? "Cancelar venda" : "Marcar perdido"}</Botao>
        </>}>
        <label className="block text-[13px] font-semibold mb-1" style={{ color: "var(--ink2)" }} htmlFor="motivo-perda-painel">{perdendo?.etapa === "venda_cancelada" ? "Por que a venda foi cancelada?" : "Por que não fechou?"}</label>
        <textarea id="motivo-perda-painel" className="rel-input" rows={3} value={perdendo?.motivo ?? ""} onChange={(e) => perdendo && setPerdendo({ ...perdendo, motivo: e.target.value })} />
        {vendaQueVale && (
          <Aviso tom="aviso">
            Este cartão tem uma venda {vendaQueVale.estado === "consolidada" ? "consolidada" : "com vaga reservada"}. Ao confirmar, a venda é
            cancelada junto: a vaga volta, sai da comissão e as parcelas a receber são canceladas no Financeiro.
          </Aviso>
        )}
      </Modal>

      <Modal aberto={cancelando !== null} titulo="Cancelar a venda" onFechar={() => setCancelando(null)}
        rodape={<>
          <Botao variante="fantasma" onClick={() => setCancelando(null)}>Voltar</Botao>
          <Botao variante="perigo" disabled={(cancelando?.motivo.trim().length ?? 0) < 3 || ocupado || !vendaQueVale}
            onClick={() => {
              if (!cancelando || !vendaQueVale) return;
              const motivo = cancelando.motivo.trim();
              const vendaId = vendaQueVale.id;
              setCancelando(null);
              void rodarPreVenda(async () => {
                // 0433: o mesmo cancelamento de todas as áreas (fica registrado em Cancelamentos).
                const r = await cancelarVendaUnico({ passageiros: [], vendas: [vendaId], viagens: [], motivo, area: "closer" });
                // O Bitrix acompanha agora (se falhar, o cron reenvia: o cartão ficou "pendente").
                await espelharNoBitrix(n.id).catch(() => null);
                return { tom: r.valor_pago > 0 ? "aviso" : "ok", mensagem: mensagemCancelamento(r) };
              });
            }}>Cancelar venda</Botao>
        </>}>
        <div className="space-y-3 text-[13px]" style={{ color: "var(--ink2)" }}>
          <p>Ao cancelar:</p>
          <ul className="list-disc pl-5 space-y-0.5">
            <li>a vaga na expedição volta (inclusive a que aguardava a troca do sistema);</li>
            <li>a venda deixa de contar na comissão;</li>
            <li>as parcelas a receber são canceladas no Financeiro (parcela já paga fica, com aviso);</li>
            {vendaQueVale?.estado === "consolidada" && <li>a viagem no Relacionamento é cancelada e o cartão vai para "Venda cancelada";</li>}
            <li>o Bitrix é atualizado.</li>
          </ul>
          <p>Nada é apagado: fica tudo no histórico. Se o cliente voltar, dá pra reabrir pelo "Registrar venda".</p>
          <label className="block font-semibold" style={{ color: "var(--ink2)" }} htmlFor="motivo-cancelar-venda">Por que a venda foi cancelada? *</label>
          <textarea id="motivo-cancelar-venda" className="rel-input" rows={3} value={cancelando?.motivo ?? ""}
            onChange={(e) => cancelando && setCancelando({ motivo: e.target.value })} placeholder="Ex.: cliente desistiu da viagem" />
        </div>
      </Modal>
      {trocandoSdr && (
        <TrocarSdr atual={n.sdr_id ?? null} atualNome={extras?.sdr ?? null} onFechar={() => setTrocandoSdr(false)}
          onTrocar={async (sdrId, nomeNovo, motivo) => {
            const avisoBitrix = await trocarSdr(n.id, sdrId, motivo);   // erro aparece dentro da janela
            setTrocandoSdr(false);
            const ok = sdrId ? `SDR do cartão agora é ${nomeNovo} (QS e Bitrix). A comissão segue esse nome.` : "Cartão ficou sem SDR (no Bitrix: Não se aplica).";
            setAviso(avisoBitrix ? { tom: "aviso", t: `${ok.replace(/ \(QS e Bitrix\)| \(no Bitrix: Não se aplica\)/, "")} ${avisoBitrix}` } : { tom: "ok", t: ok });
            await carregar();
          }} />
      )}
      {trocando && (
        <TrocarResponsavel atual={n.closer_id} atualNome={n.closer?.name ?? null} onFechar={() => setTrocando(false)}
          onTrocar={async (closerId, nomeNovo, motivo) => {
            await trocarCloser(n.id, closerId, motivo);   // erro aparece dentro da janela
            setTrocando(false);
            setAviso({ tom: "ok", t: `Cartão passado pra ${nomeNovo}.` });
            await carregar();
          }} />
      )}
    </div>
  );
}

/** 0515: escolhe o SDR que leva o crédito da venda (ou "sem SDR"). Fica no histórico. */
const SEM_SDR = "__sem__";
function TrocarSdr({ atual, atualNome, onFechar, onTrocar }: {
  atual: string | null; atualNome: string | null; onFechar: () => void;
  onTrocar: (sdrId: string | null, nome: string, motivo: string | null) => Promise<void>;
}) {
  const [sdrs, setSdrs] = useState<{ id: string; name: string; is_active: boolean }[] | null>(null);
  const [para, setPara] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    listarSdrsEscolhiveis().then((l) => setSdrs(l.filter((x) => x.id !== atual))).catch((e) => { setSdrs([]); setErro((e as Error).message); });
  }, [atual]);
  const escolhido = para === SEM_SDR ? { id: null, name: "sem SDR" } : sdrs?.find((x) => x.id === para) ?? null;
  async function salvar() {
    if (!escolhido) return;
    setOcupado(true); setErro(null);
    try { await onTrocar(escolhido.id, escolhido.name, motivo.trim() || null); }
    catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  return (
    <Modal aberto titulo="Trocar SDR" onFechar={onFechar}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao>
        <Botao variante="primario" disabled={!escolhido || ocupado} onClick={() => void salvar()}>{ocupado ? "Salvando…" : "Salvar"}</Botao>
      </>}>
      <div className="space-y-3">
        <p className="text-[13px]" style={{ color: "var(--ink2)" }}>
          Hoje o SDR deste cartão é <b>{atualNome ?? "ninguém"}</b>. É esse nome que leva o crédito da venda na comissão e no fechamento. Fica registrado quem trocou.
        </p>
        <Campo rotulo="SDR da venda">
          <select className="rel-input" value={para} onChange={(e) => setPara(e.target.value)} autoFocus>
            <option value="">{sdrs === null ? "Carregando…" : "Escolha o SDR…"}</option>
            {(sdrs ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}{x.is_active ? "" : " (inativo)"}</option>)}
            {atual !== null && <option value={SEM_SDR}>Sem SDR (o cliente veio direto pra mim)</option>}
          </select>
        </Campo>
        <Campo rotulo="Motivo (opcional)" dica="Ex.: quem conversou com o cliente foi a Mariana; marquei a reunião por ela.">
          <Entrada value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </Campo>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}

/** Escolhe o novo closer do cartão. O lead vai junto se estava com o closer antigo; fica no histórico. */
function TrocarResponsavel({ atual, atualNome, onFechar, onTrocar }: {
  atual: string | null; atualNome: string | null; onFechar: () => void;
  onTrocar: (closerId: string, nome: string, motivo: string | null) => Promise<void>;
}) {
  const [closers, setClosers] = useState<{ id: string; name: string }[] | null>(null);
  const [para, setPara] = useState("");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    listarClosersAtivos().then((l) => setClosers(l.filter((c) => c.id !== atual))).catch((e) => { setClosers([]); setErro((e as Error).message); });
  }, [atual]);
  const escolhido = closers?.find((c) => c.id === para);
  async function salvar() {
    if (!escolhido) return;
    setOcupado(true); setErro(null);
    try { await onTrocar(escolhido.id, escolhido.name, motivo.trim() || null); }
    catch (e) { setErro((e as Error).message); } finally { setOcupado(false); }
  }
  return (
    <Modal aberto titulo="Trocar responsável" onFechar={onFechar}
      rodape={<>
        <Botao variante="fantasma" onClick={onFechar}>Cancelar</Botao>
        <Botao variante="primario" disabled={!escolhido || ocupado} onClick={() => void salvar()}>{ocupado ? "Passando…" : escolhido ? `Passar pra ${escolhido.name}` : "Passar"}</Botao>
      </>}>
      <div className="space-y-3">
        <p className="text-[13px]" style={{ color: "var(--ink2)" }}>
          Hoje está com <b>{atualNome ?? "ninguém"}</b>. O cartão (e o lead, se estava com {atualNome ?? "ele"}) passa pro closer escolhido, com o histórico todo. Fica registrado quem trocou.
        </p>
        <Campo rotulo="Passar para">
          <select className="rel-input" value={para} onChange={(e) => setPara(e.target.value)} autoFocus>
            <option value="">{closers === null ? "Carregando…" : "Escolha o closer…"}</option>
            {(closers ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Campo>
        <Campo rotulo="Motivo (opcional)" dica="Ex.: a venda foi do Bruno; férias; redistribuição.">
          <Entrada value={motivo} onChange={(e) => setMotivo(e.target.value)} />
        </Campo>
        {erro && <Aviso tom="erro">{erro}</Aviso>}
      </div>
    </Modal>
  );
}
