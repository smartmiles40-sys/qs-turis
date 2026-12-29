// src/venda/SubirVenda.tsx
// -----------------------------------------------------------------------------
// SUBIR VENDA — UMA tela pra Closer, Relacionamento e Operacional (0214, Bruno
// 28/10/2026): "todos os setores têm que se conversar; preenchimento rápido
// porém assertivo". O Ops "sobe venda sem pipeline, só subir a venda".
//
// SPRINT FINAL (11/11/2026 — contrato em docs/SUBIR-VENDA-FINAL.md). Cinco passos:
//   1. Quem comprou — a pessoa (ficha única) + QUEM VAI JUNTO, com vínculo.
//      Vem pronto da pasta do cartão (o closer cadastra no cartão, ainda em
//      negociação — EditarQuemVai) e do contrato já enviado (venda_do_contrato);
//   2. O que vendeu — cartões do catálogo (TIPOS); o tipo do contrato já vem marcado;
//   3. Detalhes — campos de cada tipo + "Preencher pelo voucher" (IA) AQUI dentro.
//      EXPEDIÇÃO: BlocoExpedicao (vagas livres = vagas + quem já é desta venda);
//      venda SEM expedição: valor de cada pessoa (opcional);
//   4. Pagamento — valor de cada item e o pagamento em LINHAS (forma, valor, data,
//      parcelas; soma = total), condição especial, observações e a observação pro
//      Financeiro. Proposta anexada é OPCIONAL (nunca bloqueia);
//   5. Análise — extrato da análise pós-venda (0230) + quem participou da venda
//      (Marketing / SDR / Closer / Pós-venda, venda_blocos).
//
// Botões finais:
//   • Salvar           → venda_subir {acao:'salvar'} (em negociação não ocupa vaga);
//   • Reservar vaga    → venda_subir {acao:'reservar'} e, no closer, a pré-venda da
//                        0207 (marcarPreVenda: conta no Dashboard, Bitrix "Em emissão");
//   • Consolidar venda → confere as faltas aqui (mesma ideia da RPC), reserva se
//                        ainda estava em negociação e chama venda_consolidar; se o
//                        banco devolver `faltas`, mostra a lista e leva ao passo certo.
//   NUNCA chama marcarPreVenda em venda já consolidada.
//
// RASCUNHO DA TELA INTEIRA: tudo o que está na tela vai pro localStorage (por
// cartão/cliente) com espera de 1,5 s e, a cada gravação, junto da venda_subir
// (`rascunho` → qs_vendas.rascunho). Reabrir restaura; voltar entre passos nunca
// limpa nada. Os arquivos da proposta escolhidos e não enviados não entram no
// rascunho (o navegador não deixa guardar arquivo).
// TODO(sprint final): gravar qs_vendas.rascunho a cada 1,5 s precisa de uma RPC
// leve (ex.: venda_rascunho_salvar) — a qs_vendas não tem policy de escrita e
// chamar a venda_subir a cada tecla seria pesado. Até lá: localStorage + rascunho
// junto de cada Salvar/Reservar/Consolidar.
//
// Análise pós-venda (0230): ver src/venda/analise.ts e docs/ANALISE-POS-VENDA.md.
//
// 04/12 (Bruno: "ainda está confuso… tem que ser 100% antiburro"): A TELA ABRE GUIADA,
// numa etapa só, com UM botão:
//   • "Pix de entrada"  → o que vendeu + (expedição: turma, preço, quem vai) + valor/data
//                          do Pix. Expedição reserva a vaga; o resto salva a venda.
//   • "Consolidar"      → resumo, o resto do pagamento (o saldo já vem numa linha) e a
//                          lista do que falta, cada item clicável (leva ao campo certo).
//   (a etapa 2, o contrato, fica no cartão do closer ou no painel da venda de Ops/Rel: ContratoBloco.)
// A etapa vem da prop `etapa` ou, sem ela, do estado da venda. "Abrir a venda completa"
// mostra os 5 passos de antes (correções, voucher, aéreo com IATA…). Mesmas regras do banco.
// -----------------------------------------------------------------------------
import { statusDosContratos } from "./passosDaVenda";
import { enviosDoCartao, pagamentoLink } from "@/closer/contrato";
import { datasDaVenda, espelharVendaLigadaNoBitrix, gravarDataDaVenda, podeRevisarVenda } from "@/venda/apiExtra";
import { CampoDataVenda } from "@/closer/DataDaVenda";
import { dataVendaSugerida, problemaDataVenda } from "@/closer/dataVenda";
import { emailDaFichaSpin } from "@/clientes/visaoCruzada";
import { useEffect, useMemo, useRef, useState } from "react";
import { buscarOuCriarPessoa } from "@/clientes/cadastro";
import { Stepper } from "@/components/ui";
import { Aviso, Botao, Campo, Entrada, Etiqueta, Modal } from "@/rel/ui";
import { ORDEM_TIPOS_VENDA, TIPOS, camposDoTipo, datasDoTipo, tipoVendaBitrix, type TipoItem } from "@/propostas/lib";
import { brl, emPreVenda, espelharNoBitrix, nomeDoLead, responsaveisDoRel, type Negocio } from "@/closer/lib";
import {
  itemPrincipal, itemVendaVazio, itensDaPropostaAprovada, listarItensDaVenda, marcarPreVenda, nomeSugerido,
  salvarItensDaVenda, somaDosItens, type ItemVenda, type ResultadoPreVenda,
} from "@/closer/vendaItens";
import {
  cartoesParaLigar, consolidarVenda, datasDaViagem, fichaDoComprador, itemDoVoucher, itensDaVenda, lerValor, lerVoucher, listarExpedicoesParaVenda,
  montarPayload, mostrarValor, passageirosDosItens, pessoaVazia, salvarRascunhoNoBanco, subirVenda, temModeloNovo, usuariosAtivos,
  vendaDoContrato, vendaDoNegocio, vendaPorId, viajanteNovo, contratosDoCartao, copiarContratoParaFicha,
  type CartaoParaLigar, type ExpedicaoVaga, type OrigemVenda, type PessoaVenda, type ResultadoVenda, type Viajante,
} from "./api";
import { completarPessoa, faltaMotivoDoAjuste, faltaQuarto, normNome, restaurarViajantes, viajantesParaJson, type AcompFicha, type PaxJson } from "./vendaRegras";
import {
  conferirPagamento, linhaEmBranco, passoDaFalta, somaLinhas,
  ESTADOS_VENDA, PASSO, VERSAO_RASCUNHO, chaveRascunho, escolherRascunho, estadoDaVenda, faltasDoGeradoParaLancar, faltasParaConsolidar, faltasParaReservar, juntarPessoas,
  lerRascunho, linhaVazia, type PessoaDoPagamento, linhasDoBanco, linhasDoLegado, linhasParaPayload, pagamentoLegadoDasLinhas, pessoasQueOcupamVaga, primeiroPassoDasFaltas,
  problemaDaLinha, problemaParaSalvar, quemSaiu, tirarPessoas, vagasParaEstaVenda, vendaInternacional,
  contratoMaisNovo, dadosDoContrato, itemPeloContrato, pessoaComContrato,
  type EstadoVenda, type LinhaPagamento, type PaxAtivo, type RascunhoTela,
} from "./vendaFinal";
import QuemViaja from "./QuemViaja";
import { familiaDoNegocio } from "./familia";
import type { FamiliaDaVenda as Familia } from "./familiaRegras";
import { useQsAuth } from "@/contexts/QsAuthContext";
import DadosDaPessoaNaVenda from "./DadosDaPessoaNaVenda";
import BlocoExpedicao from "./BlocoExpedicao";
import CampoDoTipo from "./CampoDoTipo";
import TrechosAereo from "./TrechosAereo";
import EmissaoDoItem from "./EmissaoDoItem";
import { REGRAS_PADRAO, regraPara, textoDoItem, type RegraEmissao } from "@/lib/emissao";
import { carregarRegras } from "@/lib/emissaoRegras";
import { avisosDoAereo, dadosParaBanco, lerTrechos, precisaDeTrechos, problemasDoAereo } from "./iata";
import ExtratoAnalise from "./ExtratoAnalise";
import PagamentoLinhas from "./PagamentoLinhas";
import GerarPixVenda, { juntarPixNasLinhas, pixDoRef, type ContextoPix } from "./GerarPixVenda";
import { useComprovantesDoRef } from "./GerarComprovanteVenda";
import { supabase } from "@/lib/supabase";
import { avisoDoReceber, lancarNoReceber } from "./vendaReceber";
import CustoDoItem, { ResumoCusto, pedeCusto } from "./CustoDoItem";
import { linksDoRef, type LinkQs } from "./GerarLinkVenda";
import { juntarLinksNasLinhas } from "./juntarLinks";
import type { LinksDaVenda } from "./PagamentoLinhas";
import { taxaMpDaLinha, textoPagamentoMp, type Simulacao } from "./simuladorMp";
import PagamentoDoLinkMp from "./PagamentoDoLinkMp";
import BlocosDaVenda from "./BlocosDaVenda";
import { STATUS_ANALISE, abrirPedidoSem0230, analisarRascunho, analisarVendaGravada, type Analise } from "./analise";
import { anexarPropostas, desfazerAnexos, listarPropostasDaVenda, vincularPropostas, type PropostaAnexada } from "./propostaAnexo";
import { CampoPropostaVenda } from "./PropostasAnexadas";
import { celebrarNatal } from "@/natal/natal";

const PASSOS = ["Quem comprou", "O que vendeu", "Detalhes", "Pagamento", "Análise"] as const;
/** 01/12 (Bruno): "O que vendeu" só com 3 opções — Expedição, Pacote e Outros. Dentro de
 *  Outros a pessoa especifica (aéreo, hotel, seguro…): cada um segue sendo um item próprio,
 *  pra emissão/Relacionamento/Bitrix continuarem sabendo o que é. */
const OUTROS_TIPOS: TipoItem[] = ORDEM_TIPOS_VENDA.filter((t) => t !== "expedicao" && t !== "pacote");
const PASSO_ANALISE = PASSO.analise;

// localStorage pode não existir / estar cheio / bloqueado (aba anônima): nunca derruba a tela.
const lsLer = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsGravar = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* sem espaço: segue sem rede */ } };
const lsApagar = (k: string) => { try { localStorage.removeItem(k); } catch { /* idem */ } };
const horaBr = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export interface SubirVendaProps {
  origem: OrigemVenda;
  aberto: boolean;
  onFechar: () => void;
  onSalvo: (r: ResultadoPreVenda) => void;
  /** Closer: o cartão do pipeline (obrigatório pro closer). */
  negocio?: Negocio | null;
  /** Rel/Ops: a pessoa já conhecida (ficha). */
  cliente?: Partial<PessoaVenda> & { id?: string | null; nome: string };
  /** Rel: venda lançada de dentro de uma viagem. */
  viagemId?: string | null;
  /**
   * 30/11: abre/corrige uma venda EXISTENTE de qualquer origem (itens, pessoas, pagamentos,
   * estado) e re-salva a MESMA (venda_subir com venda_id). No closer vale a venda do cartão.
   */
  vendaId?: string | null;
  /** 04/12: abre guiada nesta etapa ("entrada" = Pix de entrada; "consolidar"). Sem ela, decide pelo estado da venda. */
  etapa?: "entrada" | "consolidar";
}

/** 04/12: a tela guiada (uma etapa, um botão) ou a completa (os 5 passos). */
type ModoTela = "entrada" | "consolidar" | "completo";
const hojeIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });

type Acao = "salvar" | "reservar" | "consolidar";

/** 26/11: tipos que herdam as datas da viagem ao entrar na venda. */
const HERDA_DATAS = new Set<TipoItem>(["seguro", "hospedagem", "aereo", "carro", "transfer"]);
/** Tipos em que o banco (venda_consolidar, 0369) exige data. */
const PRECISA_DATA = new Set<TipoItem>(["aereo", "pacote", "hospedagem", "passeio", "transfer", "trem", "carro", "cruzeiro"]);
/** Período da viagem: menor início e maior fim entre os itens que já têm data. */
function periodoDaViagem(itens: ItemVenda[]): { inicio: string; fim: string | null } | null {
  const ini = itens.map((i) => i.data_inicio).filter(Boolean).sort();
  if (!ini.length) return null;
  const fim = itens.map((i) => i.data_fim).filter(Boolean).sort();
  return { inicio: ini[0] as string, fim: (fim[fim.length - 1] as string) ?? null };
}

export default function SubirVenda({ origem, aberto, onFechar, onSalvo, negocio, cliente, viagemId, vendaId: vendaIdProp = null, etapa }: SubirVendaProps) {
  const { currentUser } = useQsAuth();
  /** 22/12: o gatilho zz_pax_preco_da_tabela (0444) libera ops_tem_acesso() OR qs_is_manager().
   *  A tela olhava a ROTA (origem === "ops"), então quem é do Operacional perdia o campo ao abrir
   *  a mesma venda pelo Kanban do closer. Agora olha a PESSOA, igual ao banco. */
  const podeAjustarPreco = podeRevisarVenda(currentUser);
  const [passo, setPasso] = useState(0);
  // 04/12: null = ainda decidindo (decide quando termina de carregar).
  const [modo, setModo] = useState<ModoTela | null>(null);
  /** 04/12: na etapa 1, mostra "quem comprou" só se faltava ao abrir (decidido uma vez: não some no meio da digitação). */
  const [pedirComprador, setPedirComprador] = useState(false);
  const [pessoa, setPessoa] = useState<PessoaVenda>(pessoaVazia);
  const [itens, setItens] = useState<ItemVenda[]>([]);
  /** 26/11: família da ficha do comprador (sugestão de um toque no passo 1). */
  const [acompsFicha, setAcompsFicha] = useState<AcompFicha[]>([]);
  // 24/11: regras de emissão futura (trem-bala abre 3 meses antes…)
  const [regrasEmissao, setRegrasEmissao] = useState<RegraEmissao[]>(REGRAS_PADRAO);
  useEffect(() => { carregarRegras().then(setRegrasEmissao).catch(() => {}); }, []);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [viajantes, setViajantes] = useState<Record<string, Viajante[]>>({});
  // Quem vai junto (sem o comprador): passo 1. Sem expedição, é a lista que vai pra venda_subir (item "pivô").
  const [outros, setOutros] = useState<Viajante[]>([]);
  const [linhas, setLinhas] = useState<LinhaPagamento[]>(() => [linhaVazia()]);
  const [obsFin, setObsFin] = useState("");
  const [especial, setEspecial] = useState(false);
  const [especialObs, setEspecialObs] = useState("");
  const [obs, setObs] = useState("");
  // 27/11 (0423): quem cuida da viagem no Relacionamento ("" = fila sem dono do Rel).
  const [relResp, setRelResp] = useState("");
  const [responsaveisRel, setResponsaveisRel] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => { if (aberto && responsaveisRel === null) responsaveisDoRel().then(setResponsaveisRel).catch(() => setResponsaveisRel([])); }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps
  const [expedicoes, setExpedicoes] = useState<ExpedicaoVaga[] | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [lendoVoucher, setLendoVoucher] = useState(false);
  const [salvando, setSalvando] = useState<Acao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [info, setInfo] = useState<{ tom: "ok" | "aviso"; t: string; lista?: string[] } | null>(null);
  const [faltas, setFaltas] = useState<string[] | null>(null);
  const [verOutros, setVerOutros] = useState(false);
  /** De onde vieram as faltas da caixa vermelha (o título muda). */
  const [faltasDe, setFaltasDe] = useState<"reservar" | "consolidar">("consolidar");
  const arquivo = useRef<HTMLInputElement>(null);
  // Venda gravada: id, estado (negociação/reservada/consolidada) e se o banco já tem o modelo da sprint final.
  const [vendaId, setVendaId] = useState<string | null>(null);
  // 0537 (17/12): Rel/Ops também confirmam a data da venda realizada (o closer confirma no cartão, 0533).
  const [diaVenda, setDiaVenda] = useState("");
  const [diaVendaGravado, setDiaVendaGravado] = useState<string | null>(null);
  const [estado, setEstado] = useState<EstadoVenda>("negociacao");
  const [modeloNovo, setModeloNovo] = useState(false);
  // Rascunho: só grava depois de carregar (senão a tela vazia apagaria o rascunho bom).
  const [pronto, setPronto] = useState(false);
  const [restaurado, setRestaurado] = useState<{ de: "aparelho" | "banco"; em: string } | null>(null);
  const [recarga, setRecarga] = useState(0);
  const ignorarRascunho = useRef(false);
  // Análise pós-venda (passo 5)
  const [analise, setAnalise] = useState<Analise | null>(null);
  const [analisando, setAnalisando] = useState(false);
  const [erroAnalise, setErroAnalise] = useState<string | null>(null);
  // Proposta enviada ao cliente (0295, agora OPCIONAL): as já anexadas no cartão + as escolhidas agora
  const [propostasJa, setPropostasJa] = useState<PropostaAnexada[]>([]);
  const [propostasNovas, setPropostasNovas] = useState<File[]>([]);
  // Campos de quem comprou que vieram da ficha única (só pra avisar "já veio preenchido").
  const [daFicha, setDaFicha] = useState<string[]>([]);
  // 30/11: Ops/Rel — quem vendeu e, opcional, o cartão do closer a que a venda se liga.
  const [vendedorId, setVendedorId] = useState("");
  const [usuarios, setUsuarios] = useState<{ id: string; name: string }[] | null>(null);
  const [cartaoLigado, setCartaoLigado] = useState<CartaoParaLigar | null>(null);
  const [buscaCartao, setBuscaCartao] = useState("");
  const [cartoesAchados, setCartoesAchados] = useState<CartaoParaLigar[] | null>(null);
  // 30/11: datas da viagem do Rel (venda de dentro dela) — período inicial dos itens que herdam datas.
  const [periodoViagemRel, setPeriodoViagemRel] = useState<{ inicio: string; fim: string | null } | null>(null);
  // 30/11: quem já está ativo em cada expedição (exp_passageiros_ativos) — não conta contra a vaga.
  const [ativosPorExp, setAtivosPorExp] = useState<Record<string, PaxAtivo[]>>({});
  // 30/11: a pasta do cartão (closer) — passaporte de quem foi editado no cartão também vale na conferência.
  const [pasta, setPasta] = useState<Familia | null>(null);
  // 02/12 (Bruno): o que veio do CONTRATO enviado (RG, endereço, o que trocou e a forma de pagamento escrita nele).
  const [doContrato, setDoContrato] = useState<{ rg: string; endereco: string; mudou: string[]; forma_pagamento: string } | null>(null);

  const ehCloser = origem === "closer" && !!negocio;
  /** 30/11: Rel/Ops abrindo uma venda existente pelo id. */
  const abrirPorId = !ehCloser && !!vendaIdProp;
  const jaPreVenda = negocio ? emPreVenda(negocio) : false;
  const consolidada = estado === "consolidada";
  const cancelada = estado === "cancelada";
  const pessoaTravada = !ehCloser && !!cliente?.id;
  const chaveLocal = chaveRascunho({ origem, negocioId: ehCloser ? negocio!.id : null, clienteId: cliente?.id ?? null, viagemId, vendaId: abrirPorId ? vendaIdProp : null });
  /** O cartão do closer que acompanha no Bitrix: o do closer, ou o ligado pelo Ops/Rel. */
  const negocioBitrix = ehCloser ? negocio!.id : cartaoLigado?.id ?? null;
  /** 13/12: a que os Pix gerados no QS ficam ligados (Card do closer; venda/ficha/viagem no Rel/Ops). */
  // 16/12 (Everton: "operações também sobe venda e gera link… mesmo padrão para todos os setores"): no
  // "Subir uma venda" do Operacional a venda começa sem ficha; assim que o cliente é escolhido, o Pix e o link
  // ficam ligados à ficha dele (o Financeiro acha pela venda/cliente na Conferência de vendas).
  const pixRef = ehCloser ? negocio!.id : vendaIdProp ?? cliente?.id ?? viagemId ?? vendaId ?? pessoa.id ?? null;
  // 16/12: comprovantes de Pix pago direto na chave (anexados nas linhas de Pix), presos a este ref.
  const comprovantesDaVenda = useComprovantesDoRef(pixRef, ehCloser ? [] : [vendaIdProp, cliente?.id, viagemId, vendaId, pessoa.id]);
  // 13/12 (Everton: "o mais automático possível"): os Pix que já caíram entram sozinhos nas linhas de
  // pagamento (valor + data + identificação), uma vez ao abrir. Ninguém digita de novo.
  const pixPuxados = useRef<string | null>(null);   // o ref já puxado (se o cliente mudar, puxa o do novo)
  // 15/12: os links de cartão (Pagar.me/Asaas) gerados no Card também entram sozinhos (abertos ou pagos).
  const [linksGerados, setLinksGerados] = useState<LinkQs[]>([]);
  useEffect(() => {
    if (!aberto) { pixPuxados.current = null; return; }
    if (modo === null || !pixRef || pixPuxados.current === pixRef) return;
    pixPuxados.current = pixRef;
    void pixDoRef(pixRef).then((lista) => {
      const caiu = lista.filter((p) => p.status === "recebido" && p.recebido_em).reverse();   // mais antigo primeiro
      if (caiu.length) setLinhas((atual) => juntarPixNasLinhas(atual, caiu));
    }).catch(() => undefined)
      .then(() => linksDoRef(pixRef))
      .then((lks) => {
        if (!lks) return;
        setLinksGerados(lks);
        const valem = lks.filter((k) => k.status === "aberto" || k.status === "pago").reverse();
        if (valem.length) setLinhas((atual) => juntarLinksNasLinhas(atual, valem));
      }).catch(() => undefined);
  }, [aberto, modo, pixRef]);
  // 16/12: cliente novo digitado (nome + CPF) e ainda sem ficha → acha/cria a ficha única pelo CPF, para o
  // Pix e o link já nascerem ligados a ela (mesmo padrão nos 3 setores). A venda salva usa a mesma ficha.
  const cpfDigitos = (pessoa.cpf ?? "").replace(/\D/g, "");
  useEffect(() => {
    if (!aberto || ehCloser || pixRef || cpfDigitos.length !== 11 || !pessoa.nome.trim()) return;
    const t = setTimeout(() => {
      void buscarOuCriarPessoa({ cpf: cpfDigitos, nome: pessoa.nome.trim(), email: pessoa.email || null, telefone: pessoa.telefone || null }, { criar: true })
        .then((r) => { if (r?.id) setPessoa((p) => (p.id || (p.cpf ?? "").replace(/\D/g, "") !== cpfDigitos ? p : { ...p, id: r.id })); })
        .catch(() => undefined);
    }, 900);
    return () => clearTimeout(t);
  }, [aberto, ehCloser, pixRef, cpfDigitos, pessoa.nome]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!aberto || ehCloser || usuarios !== null) return;
    usuariosAtivos().then(setUsuarios).catch(() => setUsuarios([]));
  }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (ehCloser) return;
    const q = buscaCartao.trim();
    if (q.length < 3) { setCartoesAchados(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => { void cartoesParaLigar(q).then((l) => vivo && setCartoesAchados(l)); }, 400);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [buscaCartao]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Abrir: traz TUDO o que já foi digitado (Bruno 09/11: "digitar uma vez só") ──
  //   • closer: itens salvos (ou a proposta aprovada) + a venda gravada (qs_vendas:
  //     linhas de pagamento, condição especial, observações, estado) — reabrir não zera nada;
  //   • quem comprou: lead + ficha única (rel_clientes) + contrato enviado, só no vazio;
  //   • quem vai: pasta do cartão (venda_familia) + lista da expedição/item + contrato;
  //   • por cima de tudo, o rascunho da tela (aparelho ou banco), se for mais novo.
  useEffect(() => {
    if (!aberto) return;
    let vivo = true;
    setCarregando(true); setPronto(false); setErro(null); setInfo(null); setFaltas(null); setPasso(0); setVerOutros(false); setModo(null);
    setLinhas([linhaVazia()]); setObsFin(""); setEspecial(false); setEspecialObs(""); setObs(""); setRelResp("");
    setAnalise(null); setErroAnalise(null); setRestaurado(null);
    setPropostasJa([]); setPropostasNovas([]); setDaFicha([]); setOutros([]); setVendaId(null); setAcompsFicha([]); setDiaVenda(""); setDiaVendaGravado(null);
    setVendedorId(""); setCartaoLigado(null); setBuscaCartao(""); setPeriodoViagemRel(null); setAtivosPorExp({}); setPasta(null); setDoContrato(null);
    if (ehCloser) listarPropostasDaVenda({ negocioId: negocio!.id }).then((l) => vivo && setPropostasJa(l)).catch(() => undefined);
    else if (abrirPorId) listarPropostasDaVenda({ negocioId: null, vendaId: vendaIdProp }).then((l) => vivo && setPropostasJa(l)).catch(() => undefined);
    const base = pessoaVazia();
    if (negocio?.lead) Object.assign(base, { nome: nomeDoLead(negocio.lead), telefone: negocio.lead.phone ?? "", email: negocio.lead.email ?? "" });
    if (cliente) Object.assign(base, Object.fromEntries(Object.entries(cliente).map(([k, v]) => [k, v ?? ""])), { id: cliente.id ?? null });
    setPessoa(base);
    (async () => {
      let lista: ItemVenda[] = [];
      const avisos: string[] = [];
      // 30/11: Rel/Ops abrem QUALQUER venda pelo id (vendaPorId) — antes só o closer recarregava a venda salva.
      const [venda, novo, contrato, contratosK] = await Promise.all([
        ehCloser ? vendaDoNegocio(negocio!.id).catch(() => null) : abrirPorId ? vendaPorId(vendaIdProp!) : Promise.resolve(null),
        temModeloNovo(),
        ehCloser ? vendaDoContrato(negocio!.id).catch(() => null) : Promise.resolve(null),
        // 02/12: os campos do contrato como o closer digitou/corrigiu (qs_contratos.campos — RLS: o closer do cartão e a gestão).
        ehCloser ? contratosDoCartao(negocio!.id).catch(() => []) : Promise.resolve([]),
      ]);
      if (abrirPorId && !venda) throw new Error("Venda não encontrada (ou você não tem acesso a ela).");
      /** O cartão da venda: o do closer, ou o que a venda aberta pelo id já tem. */
      const negocioDaVenda = ehCloser ? negocio!.id : venda?.negocio_id ?? null;
      if (ehCloser) {
        lista = await listarItensDaVenda(negocio!.id);
        if (!lista.length) {
          const p = await itensDaPropostaAprovada(negocio!.lead_id).catch(() => null);
          if (p) { lista = p.itens; avisos.push(`Já trouxe os itens da ${p.origem}. Confira e ajuste o que mudou.`); }
        }
      } else if (venda) {
        lista = negocioDaVenda ? await listarItensDaVenda(negocioDaVenda) : await itensDaVenda(venda.id);
      }
      // 30/11 (Rel dentro de uma viagem): o período da viagem vira o inicial dos itens que herdam datas.
      const idViagem = viagemId ?? venda?.viagem_id ?? null;
      const datasRel = idViagem ? await datasDaViagem(idViagem).catch(() => null) : null;
      // Ficha única de quem comprou: a da venda gravada → a ligada ao lead → a do cliente aberto.
      const ficha = await fichaDoComprador({ clienteId: venda?.cliente_id ?? cliente?.id ?? null, leadId: negocio?.lead_id ?? null });
      let pessoaFinal = completarPessoa(base, ficha);
      // 03/12 ("o processo é um só"): lead sem e-mail → o e-mail que o SDR anotou na ficha SPIN (só o vazio).
      if (ehCloser && !String(pessoaFinal.email ?? "").trim()) {
        pessoaFinal = completarPessoa(pessoaFinal, { email: await emailDaFichaSpin(negocio!.lead_id) });
      }
      // Contrato enviado: completa quem comprou (só o vazio).
      const doContrato = contrato?.pessoas ?? [];
      const compContrato = doContrato.find((x) => x.comprador);
      if (compContrato) pessoaFinal = completarPessoa(pessoaFinal, compContrato);
      // Venda aberta pelo id: a ficha de quem comprou é a da venda (re-salvar não cria outra).
      if (abrirPorId && !pessoaFinal.id && venda?.cliente_id) pessoaFinal = { ...pessoaFinal, id: venda.cliente_id };
      const veio = (["telefone", "email", "cpf", "nascimento", "passaporte", "passaporte_validade"] as const)
        .filter((k) => !String(base[k] ?? "").trim() && String(pessoaFinal[k] ?? "").trim());
      // Viajantes: o mais completo que der pra ler.
      const exps = lista.filter((i) => i.tipo === "expedicao");
      const linhasPax = await passageirosDosItens(exps.map((i) => i.id).filter((x): x is string => !!x));
      const acomps: AcompFicha[] = ficha?.acompanhantes ?? [];
      let dividiu = false;
      const vjs: Record<string, Viajante[]> = Object.fromEntries(exps.map((i) => {
        const r = restaurarViajantes({
          item: i, linhas: i.id ? linhasPax[i.id] : [], compradorClienteId: venda?.cliente_id ?? ficha?.id ?? null,
          nomeComprador: pessoaFinal.nome, acompanhantes: acomps,
        });
        dividiu ||= r.dividiuIgual;
        return [i.k, r.viajantes];
      }));
      // 0351: quem viaja nos itens que não são expedição (o json do item guarda a lista com chave).
      const comLista = lista.find((i) => i.tipo !== "expedicao" && (i.passageiros as PaxJson[]).some((x) => x?.chave));
      let vOutros = comLista && !exps.length
        ? restaurarViajantes({ item: { ...comLista, valor: null }, compradorClienteId: venda?.cliente_id ?? ficha?.id ?? null, nomeComprador: pessoaFinal.nome, acompanhantes: acomps }).viajantes
        : [];
      // A pasta do cartão (venda_familia): quem o closer cadastrou em "Quem vai" + quem assina pelo menor.
      const fam = negocioDaVenda ? await familiaDoNegocio(negocioDaVenda).catch(() => null) : null;
      if (fam) {
        const resp = new Map(fam.pessoas.filter((x) => x.responsavel_cliente_id && !x.comprador).map((x) => [x.cliente_id, x.responsavel_cliente_id as string]));
        const porFicha = (vs: Viajante[]) => vs.map((v) => {
          const r = v.cliente_id ? resp.get(v.cliente_id) : undefined;
          const chave = r ? vs.find((o) => !o.comprador && o.cliente_id === r)?.chave : undefined;
          return !v.responsavel && chave ? { ...v, responsavel: chave } : v;
        });
        for (const k of Object.keys(vjs)) vjs[k] = porFicha(vjs[k]);
        vOutros = porFicha(vOutros);
      }
      // "Quem vai" do passo 1: contrato (base) ← pasta do cartão ← lista do item ← lista da expedição (a mais completa manda).
      const doContratoVs: Viajante[] = doContrato.filter((x) => !x.comprador).map((x) => ({
        ...viajanteNovo(false, x.nome), cpf: x.cpf, nascimento: x.nascimento, email: x.email, telefone: x.telefone, vinculo: x.vinculo,
        // 02/12: o valor que saiu no contrato desta pessoa já chega na venda.
        valor_contratado: x.valor ? mostrarValor(x.valor) : "",
      }));
      const pastaAtiva = (fam?.pessoas ?? []).filter((x) => !x.comprador && !x.removida_em && x.nome);
      const daPastaBruta: Viajante[] = pastaAtiva.map((x) => ({
        ...viajanteNovo(false, x.nome ?? ""), cliente_id: x.cliente_id, cpf: x.cpf ?? "", nascimento: (x.nascimento ?? "").slice(0, 10),
        email: x.email ?? "", telefone: x.telefone ?? "", vinculo: (x.vinculo ?? "") as Viajante["vinculo"],
        passaporte: x.passaporte ?? "", passaporte_validade: (x.passaporte_validade ?? "").slice(0, 10),
      }));
      // 02/12 (0445): "Cônjuge de Ana" do cartão → a chave da Ana nesta lista (o banco guarda o id da linha).
      const daPasta = daPastaBruta.map((v, n) => {
        const de = pastaAtiva[n].vinculo_de;
        const k = de ? pastaAtiva.findIndex((o) => o.id === de) : -1;
        return k >= 0 && k !== n ? { ...v, vinculo_de: daPastaBruta[k].chave } : v;
      });
      // O titular da pasta: passaporte editado no cartão completa quem comprou (só o vazio).
      const titularPasta = fam?.pessoas.find((x) => x.comprador && !x.removida_em);
      if (titularPasta) pessoaFinal = completarPessoa(pessoaFinal, { passaporte: titularPasta.passaporte, passaporte_validade: titularPasta.passaporte_validade });
      // 02/12 (Bruno): o contrato do TITULAR manda no que foi corrigido nele (nome, CPF, nascimento,
      // e-mail, telefone). Contrato mais novo que a venda gravada (ou venda ainda não gravada) =
      // troca o que veio do lead/ficha; mais velho = só completa o vazio. Nunca troca por vazio.
      const dc = dadosDoContrato(contratosK, titularPasta?.id ?? null);
      const sobrescrever = !!dc && contratoMaisNovo(dc.criado_em, venda?.atualizado_em ?? null);
      const comContrato = pessoaComContrato(pessoaFinal, dc?.pessoa, sobrescrever);
      pessoaFinal = comContrato.pessoa;
      let quemVai = juntarPessoas(daPasta, doContratoVs, true);
      // Contrato de menor (o pai/mãe assina): o "viajante menor" escrito no contrato entra em "Quem vai".
      const menorK = dc?.menor ? { ...viajanteNovo(false, dc.menor.nome), nascimento: dc.menor.nascimento, vinculo: "filho" as Viajante["vinculo"] } : null;
      if (menorK) {
        const antes = quemVai.length;
        quemVai = juntarPessoas([menorK], quemVai, true);
        if (quemVai.length > antes) avisos.push(`O contrato tem ${dc!.menor!.nome} como viajante menor de idade: já entrou em "Quem vai". Confira se o responsável (${pessoaFinal.nome || "quem assinou"}) também viaja.`);
        for (const k of Object.keys(vjs)) vjs[k] = juntarPessoas([menorK], vjs[k], true);
      }
      quemVai = juntarPessoas(vOutros, quemVai, true);
      const exp1 = exps[0] ? vjs[exps[0].k] ?? [] : [];
      quemVai = juntarPessoas(exp1, quemVai, true);
      // Venda sem expedição: a lista do item manda nas chaves (é ela que vai pra venda_subir).
      const outrosFinal = quemVai.filter((v) => !v.comprador);

      // O que vendeu: o tipo do contrato já vem marcado (só se ainda não tem nada).
      // 02/12: contrato de PACOTE também (antes só expedição/aéreo) + ida/volta, destino e o que inclui.
      const tipoDoContrato = contrato?.tipo ?? dc?.tipo ?? null;
      if (!lista.length && tipoDoContrato) {
        const it = itemVendaVazio(tipoDoContrato);
        if (tipoDoContrato === "expedicao" && contrato?.expedicao_id) it.dados = { ...it.dados, expedicao_id: contrato.expedicao_id };
        if (dc) {
          const doK = itemPeloContrato(dc, tipoDoContrato);
          it.data_inicio = doK.data_inicio; it.data_fim = doK.data_fim; it.dados = { ...it.dados, ...doK.dados };
        }
        const valorK = contrato?.valor ?? dc?.valor ?? null;
        if (tipoDoContrato !== "expedicao" && valorK) it.valor = valorK;
        lista = [it];
        if (tipoDoContrato === "expedicao") vjs[it.k] = [viajanteNovo(true), ...outrosFinal.map((v) => ({ ...v }))];
      }
      if (contrato && (doContrato.length || contrato.tipo)) {
        avisos.push(`Trouxe do contrato enviado: ${[doContrato.length ? `${doContrato.length} pessoa(s)` : "", contrato.tipo ? TIPOS[contrato.tipo].rotulo : ""].filter(Boolean).join(" e ")}. Confira.`);
      }
      if (comContrato.mudou.length) {
        const nomes: Record<string, string> = { nome: "nome", telefone: "telefone", email: "e-mail", cpf: "CPF", nascimento: "nascimento" };
        avisos.push(`Dados de quem comprou que vieram do contrato: ${comContrato.mudou.map((k) => nomes[k] ?? k).join(", ")}.`);
      }

      // Pagamento em linhas: as gravadas → o `pagamento` antigo convertido → 1 linha vazia.
      const totalGravado = somaDosItens(lista);
      const linhasIni = venda?.pagamentos?.length ? linhasDoBanco(venda.pagamentos)
        : venda ? linhasDoLegado(venda.pagamento, totalGravado) : [linhaVazia()];
      const est = estadoDaVenda(venda?.estado, { consolidada: !!negocio?.consolidada_em, preVenda: jaPreVenda });

      if (venda && est === "cancelada") avisos.push("Esta venda está CANCELADA. Pra vender de novo, use \"Reabrir a venda\": ela volta pra negociação com tudo o que estava.");
      else if (venda) avisos.push(`Esta venda já está gravada (${ESTADOS_VENDA[est].rotulo.toLowerCase()}): tudo veio como estava. Mude só o que precisar.`);
      if (dividiu) avisos.push("O valor de cada viajante não estava guardado: dividi o total da expedição igualmente. Confira o valor de cada um.");
      if (!vivo) return;

      setModeloNovo(novo);
      setAcompsFicha(acomps);
      setEstado(est);
      setVendaId(venda?.id ?? null);
      if (!ehCloser && venda?.id) {
        void datasDaVenda(venda.id).then((d) => {
          if (!vivo || !d) return;
          setDiaVendaGravado(d.data_venda_realizada?.slice(0, 10) ?? null);
          setDiaVenda(dataVendaSugerida({ data_venda_realizada: d.data_venda_realizada, pre_venda_em: d.reservada_em, consolidada_em: d.consolidada_em }));
        });
      }
      setPasta(fam);
      setPeriodoViagemRel(datasRel);
      if (!ehCloser) {
        // Quem vendeu: o gravado; venda nova = quem está lançando (dá pra trocar).
        setVendedorId(venda ? venda.vendedor_id ?? "" : currentUser?.id ?? "");
        if (venda?.negocio_id) setCartaoLigado({ id: venda.negocio_id, nome: "cartão do closer já ligado a esta venda", closer: null, etapa: null });
      }
      // 0368: com a venda gravada, a lista de vagas diz quantos ocupados já são dela (inclusive na fila do espelho).
      if (venda?.id) void listarExpedicoesParaVenda(venda.id).then((l) => vivo && setExpedicoes(l)).catch(() => undefined);
      setPessoa(pessoaFinal);
      setDaFicha(veio.filter((k) => !comContrato.mudou.includes(k)));
      setDoContrato(dc ? { rg: dc.rg, endereco: dc.endereco, mudou: comContrato.mudou, forma_pagamento: dc.forma_pagamento } : null);
      if (venda) {
        setEspecial(venda.condicao_especial); setEspecialObs(venda.condicao_obs); setObs(venda.observacoes);
        setObsFin(venda.obs_financeiro || venda.pagamento.obs || "");
        setRelResp(venda.rel_responsavel_id ?? "");
      } else if (origem === "rel" && currentUser?.id && (await responsaveisDoRel().catch(() => [])).some((u) => u.id === currentUser.id)) {
        // 30/11: venda nova lançada pelo Relacionamento — "Quem vai cuidar" já vem com quem está lançando.
        setRelResp(currentUser.id);
      }
      setLinhas(linhasIni);
      setItens(lista);
      setValores(Object.fromEntries(lista.map((i) => [i.k, mostrarValor(i.valor)])));
      setViajantes(vjs);
      setOutros(outrosFinal);

      // Rascunho da tela: o do aparelho (não gravado) ou o do banco, se for mais novo que a venda gravada.
      const pick = ignorarRascunho.current ? null
        : escolherRascunho(lerRascunho(lsLer(chaveLocal)), lerRascunho(venda?.rascunho), venda?.atualizado_em);
      ignorarRascunho.current = false;
      if (pick) {
        const r = pick.r;
        // 02/12: contrato enviado DEPOIS do rascunho → o que foi corrigido nele vale por cima (nunca com vazio).
        setPessoa(pessoaTravada ? pessoaFinal
          : dc && contratoMaisNovo(dc.criado_em, r.salvo_em) ? pessoaComContrato(r.pessoa, dc.pessoa, true).pessoa : r.pessoa);
        setItens(r.itens as ItemVenda[]);
        setValores(r.valores); setViajantes(r.viajantes); setOutros(r.outros.filter((v) => !v.comprador));
        setLinhas(r.linhas.length ? r.linhas : [linhaVazia()]);
        setEspecial(r.especial); setEspecialObs(r.especialObs); setObs(r.obs); setObsFin(r.obsFin);
        if (r.relResp !== undefined) setRelResp(r.relResp);
        setPasso(r.passo);
        setRestaurado({ de: pick.de, em: r.salvo_em });
      }
      if (avisos.length) setInfo({ tom: dividiu ? "aviso" : "ok", t: avisos[0], lista: avisos.slice(1) });
      setPronto(true);
    })().catch((e) => vivo && setErro((e as Error).message)).finally(() => vivo && setCarregando(false));
    listarExpedicoesParaVenda().then((l) => vivo && setExpedicoes(l)).catch((e) => vivo && (setExpedicoes([]), setErro((e as Error).message)));
    return () => { vivo = false; };
  }, [aberto, negocio?.id, vendaIdProp, recarga]); // eslint-disable-line react-hooks/exhaustive-deps

  const tiposMarcados = useMemo(() => new Set(itens.map((i) => i.tipo)), [itens]);
  // Valor final de cada item: expedição = soma de quem viaja; o resto = o que foi digitado.
  const comValores = itens.map((i) => ({ ...i, valor: i.tipo === "expedicao" ? i.valor : lerValor(valores[i.k] ?? "") }));
  const total = somaDosItens(comValores);
  /** "Aéreo", ou "Aéreo 2" quando a venda tem mais de um do mesmo tipo. */
  const rotuloDoItem = (i: ItemVenda) => {
    const mesmos = itens.filter((x) => x.tipo === i.tipo);
    return `${TIPOS[i.tipo].rotulo}${mesmos.length > 1 ? ` ${mesmos.indexOf(i) + 1}` : ""}`;
  };
  /** 11/11: aéreo sem código IATA (bloqueia só o Consolidar) e código fora da lista (só confere). */
  const problemasIata = itens.filter((i) => precisaDeTrechos(i)).flatMap((i) => {
    const r = i.tipo === "aereo" ? rotuloDoItem(i) : `${rotuloDoItem(i)} — aéreo`;
    return problemasDoAereo(lerTrechos(i.dados), r);
  });
  const avisosIata = itens.filter((i) => precisaDeTrechos(i)).flatMap((i) => avisosDoAereo(lerTrechos(i.dados), i.tipo === "aereo" ? rotuloDoItem(i) : `${rotuloDoItem(i)} — aéreo`));
  const principal = itemPrincipal(comValores);
  // 0351: venda sem expedição → "Quem vai" vale pra venda toda e vai no 1º item que não é expedição.
  const temExpedicao = itens.some((i) => i.tipo === "expedicao");
  const pivo = temExpedicao ? null : itens.find((i) => i.tipo !== "expedicao") ?? null;
  const acompOutros = outros.filter((v) => !v.comprador);
  const dataViagem = itens.map((i) => i.data_inicio).filter(Boolean).sort()[0] ?? null;
  // 30/11: internacional = expedição fora do Brasil OU aéreo com aeroporto fora do Brasil (ou a pasta do cartão diz que é).
  const internacional = !!pasta?.internacional || vendaInternacional({
    destinosExpedicao: itens.filter((i) => i.tipo === "expedicao").map((i) => {
      const e = expedicoes?.find((x) => x.id === i.dados.expedicao_id);
      return e ? e.destino || e.nome : null;
    }),
    aeroportos: itens.filter((i) => precisaDeTrechos(i)).flatMap((i) => lerTrechos(i.dados).flatMap((t) => [t.origem_codigo, t.destino_codigo])),
  });
  const temExpedicaoNaVenda = itens.some((i) => i.tipo === "expedicao");

  // ── 04/12: tela guiada — Pix de entrada / Consolidar ──
  /** A linha do Pix de entrada (a 1ª com essa forma), se já existe. */
  // 24/12 (Everton): Pix de entrada só na expedição; pacote, aéreo, passeio e outros pagam o 1º pelo link do Mercado Pago.
  // 24/12: link do Mercado Pago do Card, lido de novo do banco ao abrir (o "negocio" recebido pode estar velho).
  const [linkMpCard, setLinkMpCard] = useState<string | null>(negocio?.pagamento_link ?? null);
  useEffect(() => {
    if (!aberto || !negocio?.id) return;
    void supabase.from("qs_closer_negocios").select("pagamento_link").eq("id", negocio.id).maybeSingle()
      .then(({ data }) => setLinkMpCard((data as { pagamento_link: string | null } | null)?.pagamento_link ?? negocio.pagamento_link ?? null));
  }, [aberto, negocio?.id, negocio?.pagamento_link]);
  const formaEntrada: "pix_entrada" | "credito" = temExpedicaoNaVenda || !itens.length ? "pix_entrada" : "credito";
  const linhaEntrada = linhas.find((l) => l.forma === formaEntrada) ?? null;
  const valorEntrada = linhaEntrada ? lerValor(linhaEntrada.valor) ?? 0 : 0;
  const entradaLancada = valorEntrada > 0 && !!linhaEntrada?.data;
  /** Muda (ou cria) a linha do Pix de entrada: aproveita a 1ª linha em branco; senão entra na frente. */
  function mudarEntrada(p: Partial<LinhaPagamento>) {
    setErro(null);
    setLinhas((ls) => {
      const pix = formaEntrada === "pix_entrada";
      const i = ls.findIndex((l) => l.forma === formaEntrada);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, ...p, parcelas: pix ? "1" : (p.parcelas ?? l.parcelas) } : l));
      const nova: LinhaPagamento = { ...linhaVazia(), forma: formaEntrada, data: hojeIso(), obs: pix ? "Entrada" : "", ...p, parcelas: pix ? "1" : (p.parcelas ?? "1") };
      const b = ls.findIndex(linhaEmBranco);
      return b >= 0 ? ls.map((l, j) => (j === b ? { ...nova, chave: l.chave } : l)) : [nova, ...ls];
    });
  }
  // Decide a etapa quando a venda termina de carregar.
  useEffect(() => {
    if (!aberto || carregando || !pronto || modo !== null) return;
    setPedirComprador(!pessoaTravada && (!ehCloser || pessoa.nome.trim().length < 3 || (!pessoa.telefone.trim() && !pessoa.email.trim() && !pessoa.cpf.trim())));
    if (cancelada || consolidada) { setModo("completo"); return; }
    if (etapa) { setModo(etapa); return; }
    setModo(estado === "negociacao" && !entradaLancada ? "entrada" : "consolidar");
  }, [aberto, carregando, pronto, modo]); // eslint-disable-line react-hooks/exhaustive-deps
  // Consolidar: o saldo (total − o que já está lançado) já vem numa linha pra escolher a forma.
  useEffect(() => {
    if (modo !== "consolidar" || total <= 0) return;
    const saldo = Math.round((total - somaLinhas(linhas)) * 100) / 100;
    if (saldo <= 0) return;
    setLinhas((ls) => {
      const b = ls.findIndex(linhaEmBranco);
      const nova = { ...linhaVazia(), valor: mostrarValor(saldo) };
      return b >= 0 ? ls.map((l, j) => (j === b ? { ...nova, chave: l.chave } : l)) : [...ls, nova];
    });
  }, [modo]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Etapa 1: confere o essencial e reserva (expedição) ou salva a venda com a entrada. */
  function confirmarEntrada() {
    if (!itens.length) { setErro("Toque no que o cliente comprou: Expedição, Pacote ou Outros."); return; }
    const oQue = formaEntrada === "pix_entrada" ? "o Pix de entrada" : "o pagamento do link do Mercado Pago";
    if (!linhaEntrada || valorEntrada <= 0) { setErro(formaEntrada === "pix_entrada" ? "Coloque o valor do Pix de entrada." : "Cole o link do Mercado Pago. Quando o cliente pagar, o pagamento entra sozinho."); return; }
    if (formaEntrada === "credito" && !/pagamento nº \d+/.test(linhaEntrada.obs ?? "")) { setErro("O Mercado Pago ainda não confirmou o pagamento deste link. Lance depois que o cliente pagar."); return; }
    if (!linhaEntrada.data) { setErro(`Coloque o dia em que ${oQue} caiu.`); return; }
    if (total > 0 && valorEntrada > total + 0.009) { setErro(`O valor de ${oQue} (${brl(valorEntrada)}) é maior que o total da venda (${brl(total)}).`); return; }
    void executar(temExpedicaoNaVenda && estado === "negociacao" ? "reservar" : "salvar");
  }
  /** Leva pro passo certo da tela completa (a falta clicada). */
  function corrigirNaTelaCompleta(f?: string) {
    const destino = f ? passoDaFalta(f) : PASSO.quem;
    setModo("completo");
    setPasso(destino);
    if (destino === PASSO_ANALISE) void rodarAnalise();
  }
  /** O que falta pra consolidar, ao vivo. */
  const faltasAoVivo = modo === "consolidar" ? faltasParaConsolidar({
    comprador: pessoa, acompanhantes: todosAcompanhantes(), total, linhas, pessoasPagamento: pessoasDoPagamento(),
    itens: itens.map((i) => ({
      tipo: i.tipo, rotulo: rotuloDoItem(i), expedicaoEscolhida: i.tipo === "expedicao" ? !!i.dados.expedicao_id : undefined,
      trechos: precisaDeTrechos(i) ? lerTrechos(i.dados) : null,
    })),
  }).concat(itens.filter((i) => PRECISA_DATA.has(i.tipo) && !i.data_inicio).map((i) => `${rotuloDoItem(i)}: falta a data.`)) : [];
  const pagamentoBate = conferirPagamento(linhas, total).bate;

  // ── Rascunho: guarda a tela inteira 1,5 s depois da última mudança ──
  function montarRascunho(): RascunhoTela {
    return {
      v: VERSAO_RASCUNHO, salvo_em: new Date().toISOString(), passo: Math.min(passo, PASSO.pagamento),
      pessoa, itens, valores, viajantes, outros, linhas, especial, especialObs, obs, obsFin, relResp,
    };
  }
  // Foto da tela logo depois de abrir: só guarda rascunho quando a pessoa MUDA algo (senão
  // todo reabrir mostraria "voltei com o que você preenchia" sem ninguém ter digitado nada).
  const fotoAoAbrir = useRef("");
  useEffect(() => { if (!pronto) fotoAoAbrir.current = ""; }, [pronto]);
  useEffect(() => {
    if (!aberto || carregando || !pronto) return;
    const { salvo_em: _s, ...sem } = montarRascunho();
    const agora = JSON.stringify(sem);
    if (!fotoAoAbrir.current) { fotoAoAbrir.current = agora; return; }
    if (agora === fotoAoAbrir.current) return;
    const t = window.setTimeout(() => {
      const r = montarRascunho();
      lsGravar(chaveLocal, JSON.stringify(r));
      // Closer com o banco novo (0357): o rascunho também vai pro qs_vendas.rascunho —
      // sobrevive a trocar de computador. Falha aqui nunca atrapalha (o aparelho já guardou).
      if (ehCloser && modeloNovo && negocio?.id) void salvarRascunhoNoBanco(negocio.id, r).catch(() => undefined);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [aberto, carregando, pronto, passo, pessoa, itens, valores, viajantes, outros, linhas, especial, especialObs, obs, obsFin, relResp]); // eslint-disable-line react-hooks/exhaustive-deps

  function descartarRascunho() {
    if (!window.confirm("Descartar o que estava preenchido e voltar pro que está gravado?")) return;
    lsApagar(chaveLocal);
    ignorarRascunho.current = true;
    setRecarga((n) => n + 1);
  }

  // Item que nasceu antes da viagem ter data (ex.: marcou Seguro e depois escolheu a
  // expedição) completa sozinho quando a data aparece. Só preenche o vazio.
  // 30/11: venda de dentro de uma viagem do Rel — sem item com data ainda, vale o período da viagem.
  const periodo = periodoDaViagem(itens) ?? periodoViagemRel;
  useEffect(() => {
    if (!periodo) return;
    if (!itens.some((i) => HERDA_DATAS.has(i.tipo) && !i.data_inicio)) return;
    setItens((l) => l.map((i) => (HERDA_DATAS.has(i.tipo) && !i.data_inicio
      ? { ...i, data_inicio: periodo.inicio, data_fim: i.data_fim || (i.tipo === "transfer" ? "" : periodo.fim ?? "") } : i)));
  }, [periodo?.inicio, periodo?.fim]); // eslint-disable-line react-hooks/exhaustive-deps

  const mudarItem = (k: string, p: Partial<ItemVenda>) => setItens((l) => l.map((i) => (i.k === k ? { ...i, ...p } : i)));
  const mudarDado = (k: string, chave: string, v: string) => setItens((l) => l.map((i) => (i.k === k ? { ...i, dados: { ...i.dados, [chave]: v } } : i)));
  // 24/12 (Everton): Mercado Pago em pacote/outros — "o valor da venda tem que ser o total que o cliente pagou" e
  // "a taxa do mercado pago entra como custo". Sobe o item de maior valor pelo acréscimo e soma a taxa no custo dele.
  // A taxa já somada fica só no custo ("Inclui taxa Mercado Pago R$ X"): é de lá que sai a anterior, para não somar duas vezes.
  const aplicarMercadoPago = (_acrescimo: number, sim: Simulacao, _taxaAnterior: number): string | null => {
    const alvos = itens.filter((i) => i.tipo !== "expedicao");
    if (!alvos.length) return "Esta venda só tem expedição: o Mercado Pago é para pacote e outros produtos.";
    const vl = (i: ItemVenda) => lerValor(valores[i.k] ?? "") ?? 0;
    const alvo = alvos.reduce((a, b) => (vl(b) > vl(a) ? b : a));
    const nome = alvo.nome.trim() || nomeSugerido(alvo);
    if (alvo.custo == null) return `Coloque antes o custo de "${nome}" (no item, lá em cima): a taxa do Mercado Pago entra somada nele.`;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const mAnt = /Inclui taxa Mercado Pago R\$\s*([\d.]+,\d{2})/.exec(alvo.dados.custo_obs ?? "");
    const taxaAnterior = mAnt ? Number(mAnt[1].replace(/\./g, "").replace(",", ".")) : 0;
    const acrescimo = r2(sim.taxa - taxaAnterior);
    const novoValor = r2(vl(alvo) + acrescimo);
    if (novoValor <= 0) return `O valor de "${nome}" ficaria zerado. Confira o valor da linha e o líquido.`;
    setValores((v) => ({ ...v, [alvo.k]: mostrarValor(novoValor) }));
    const nota = `Inclui taxa Mercado Pago ${brl(sim.taxa)}`;
    setItens((l) => l.map((i) => {
      if (i.k !== alvo.k) return i;
      const antes = (i.dados.custo_obs ?? "").replace(/\s*·?\s*Inclui taxa Mercado Pago [^·]*/g, "").trim();
      return { ...i, custo: r2((i.custo ?? 0) - taxaAnterior + sim.taxa), dados: { ...i.dados, custo_obs: antes ? `${antes} · ${nota}` : nota } };
    }));
    return null;
  };

  /** Quem sai do passo 1 sai também da lista da expedição (e a vaga volta ao salvar). */
  function mudarOutros(novos: Viajante[]) {
    const saiu = quemSaiu(outros, novos);
    setOutros(novos.filter((v) => !v.comprador));
    if (saiu.length) setViajantes((m) => Object.fromEntries(Object.entries(m).map(([k, vs]) => [k, tirarPessoas(vs, saiu)])));
  }
  /** Quem sai da expedição sai também do passo 1. */
  function mudarViajantesExp(k: string, novos: Viajante[]) {
    const saiu = quemSaiu(viajantes[k] ?? [], novos);
    setViajantes((m) => ({ ...m, [k]: novos }));
    if (saiu.length) setOutros((o) => tirarPessoas(o, saiu));
  }

  function adicionar(t: TipoItem) {
    const novo = itemVendaVazio(t);
    // 26/11: seguro, hotel, aéreo, carro e transfer já nascem com as datas da viagem
    // (as dos itens que já têm data — expedição, pacote…). O vendedor só ajusta.
    const p = periodoDaViagem(itens) ?? periodoViagemRel;
    if (HERDA_DATAS.has(t) && p) { novo.data_inicio = p.inicio; if (t !== "transfer") novo.data_fim = p.fim ?? ""; }
    setItens((l) => [...l, novo]);
    // Expedição nova já nasce com quem vai (passo 1): ninguém digita de novo.
    if (t === "expedicao") setViajantes((v) => ({ ...v, [novo.k]: [viajanteNovo(true), ...outros.map((o) => ({ ...o }))] }));
  }
  function alternarTipo(t: TipoItem) {
    setErro(null);
    if (!tiposMarcados.has(t)) { adicionar(t); return; }
    const doTipo = itens.filter((i) => i.tipo === t);
    if (doTipo.some((i) => i.status && i.status !== "vendido")) { setErro(`${TIPOS[t].rotulo}: já tem item emitido — esse não sai por aqui.`); return; }
    const temDados = doTipo.some((i) => i.nome || Object.values(i.dados).some(Boolean) || valores[i.k]);
    if (temDados && !window.confirm(`Tirar ${TIPOS[t].rotulo} da venda? O que você preencheu nele se perde.`)) return;
    setItens((l) => l.filter((i) => i.tipo !== t));
  }

  // ── Voucher (frente ia-voucher) — agora dentro de Detalhes ──
  async function usarVoucher(f: File | undefined) {
    if (!f) return;
    setLendoVoucher(true); setErro(null);
    try {
      const r = await lerVoucher(f);
      const novos = r.itens.map(itemDoVoucher);
      if (!novos.length && !r.pessoas.length) { setInfo({ tom: "aviso", t: "A IA não achou nada pra preencher nesse arquivo. Siga no manual." }); return; }
      setItens((l) => [...l, ...novos]);
      setValores((v) => ({ ...v, ...Object.fromEntries(novos.map((i) => [i.k, mostrarValor(i.valor)])) }));
      setViajantes((v) => ({ ...v, ...Object.fromEntries(novos.filter((i) => i.tipo === "expedicao").map((i) => [i.k, restaurarViajantes({ item: i, nomeComprador: pessoa.nome }).viajantes])) }));
      const p0 = r.pessoas[0];
      if (p0 && !pessoaTravada) setPessoa((p) => ({ ...p, nome: p.nome || p0.nome, cpf: p.cpf || p0.cpf || "", passaporte: p.passaporte || p0.passaporte || "", nascimento: p.nascimento || p0.nascimento || "" }));
      // 11/11: trecho em que a IA não devolveu código IATA (cidade/país) fica pendente pro closer corrigir.
      const pendIata = novos.filter((i) => precisaDeTrechos(i)).flatMap((i) => problemasDoAereo(lerTrechos(i.dados), `${TIPOS[i.tipo].rotulo} (voucher)`));
      const avisosV = [...pendIata, ...r.avisos];
      setInfo({ tom: avisosV.length ? "aviso" : "ok", t: `O voucher preencheu ${novos.length} item(ns)${r.pessoas.length ? ` e ${r.pessoas.length} pessoa(s)` : ""}. Confira antes de salvar.`, lista: avisosV });
    } catch (e) {
      setInfo({ tom: "aviso", t: `Não deu pra ler o voucher (${(e as Error).message}). Siga no manual — nada se perdeu.` });
    } finally {
      setLendoVoucher(false);
      if (arquivo.current) arquivo.current.value = "";
    }
  }

  // ── Conferências de cada passo (assertivo, mas só o essencial) ──
  function conferir(ate: number): string | null {
    if (ate >= 0 && pessoa.nome.trim().length < 3) return "Escreva o nome completo de quem comprou.";
    if (ate >= 0 && !pessoaTravada && !pessoa.telefone.trim() && !pessoa.email.trim() && !pessoa.cpf.trim())
      return "Coloque pelo menos WhatsApp, e-mail ou CPF — é assim que o QS acha a ficha do cliente.";
    if (ate >= 0 && !pessoaTravada && pessoa.cpf.trim() && pessoa.cpf.replace(/\D/g, "").length !== 11)
      return "CPF de quem comprou: são 11 números (ou deixe em branco).";
    if (ate >= 0 && acompOutros.some((v) => v.nome.trim().length < 3)) return "Quem vai junto: escreva o nome de cada pessoa (ou tire quem não vai).";
    if (ate >= 0 && acompOutros.some((v) => v.cpf.trim() && v.cpf.replace(/\D/g, "").length !== 11)) return "CPF de quem vai junto: são 11 números (ou deixe em branco).";
    if (ate >= 1 && !itens.length) return "Toque em pelo menos um cartão: o que o cliente comprou?";
    if (ate >= 2) {
      const errado = itens.find((i) => i.data_inicio && i.data_fim && i.data_fim < i.data_inicio);
      if (errado) return `${TIPOS[errado.tipo].rotulo}: a segunda data está antes da primeira.`;
      // O banco (venda_consolidar) exige data nestes tipos: avisa AGORA, não no fim com a vaga já reservada.
      const semData = itens.find((i) => PRECISA_DATA.has(i.tipo) && !i.data_inicio);
      if (semData) return `${rotuloDoItem(semData)}: coloque a data (é ela que entra no calendário do Relacionamento).`;
      for (const i of itens.filter((x) => x.tipo === "expedicao")) {
        const exp = expedicoes?.find((e) => e.id === i.dados.expedicao_id);
        if (!exp) return "Escolha qual expedição foi vendida.";
        const vs = viajantes[i.k] ?? [];
        // Vagas livres pra ESTA venda = vagas da expedição + quem já é desta venda (reabrir não trava).
        const livres = vagasParaEstaVenda(exp.vagas, vs, exp.desta_venda);
        // 30/11: quem já é passageiro ativo desta expedição (mesma ficha) não precisa de vaga nova.
        const precisam = pessoasQueOcupamVaga(vs, ativosPorExp[exp.id] ?? [], pessoa.id || null, vendaId);
        if (precisam > livres) return `${exp.nome}: só ${livres} vaga(s) pra esta venda. Peça pro Operacional abrir vaga.`;
        if (vs.some((v) => !v.comprador && v.nome.trim().length < 3)) return "Escreva o nome de quem viaja junto.";
        if (vs.some((v) => !lerValor(v.valor_contratado))) return "Coloque o valor que cada pessoa paga na expedição.";
        if (vs.some((v) => v.valor_pago.trim() && lerValor(v.valor_pago) == null)) return "Valor pago que não entendi. Use só números, ex.: 2.500,00";
        const semMotivo = faltaMotivoDoAjuste(vs, exp, pessoa.nome);   // 22/12: desconto precisa de justificativa
        if (semMotivo) return `${exp.nome}: ${semMotivo}`;
        const semQuarto = faltaQuarto(vs, pessoa.nome);   // 04/12 (0496): alimenta o rooming
        if (semQuarto) return `${exp.nome}: ${semQuarto}`;
        if (vs.some((v) => v.divide === "t" && !v.divide_nome.trim())) return "Escreva o nome de quem divide o quarto.";
        if (vs.some((v) => !v.comprador && v.cpf.trim() && v.cpf.replace(/\D/g, "").length !== 11)) return "CPF de quem viaja junto: são 11 números (ou deixe em branco).";
      }
      if (pivo && acompOutros.some((v) => v.valor_contratado.trim() && lerValor(v.valor_contratado) == null)) return "Valor de acompanhante que não entendi. Use só números, ex.: 2.500,00";
    }
    if (ate >= 3) {
      const ruim = itens.find((i) => i.tipo !== "expedicao" && (valores[i.k] ?? "").trim() && lerValor(valores[i.k]) == null);
      if (ruim) return `Valor que não entendi em ${TIPOS[ruim.tipo].rotulo}. Use só números, ex.: 12.500,00`;
      if (total <= 0) return "Coloque o valor de pelo menos um item (o total não pode ficar zerado).";
      for (const [n, l] of linhas.entries()) { const p = problemaDaLinha(l, n + 1); if (p) return p; }
      if (especial && especialObs.trim().length < 3) return "Condição especial: escreva qual é (ex.: ExpedAmigo, 10% off pago no Pix).";
      // Proposta anexada: OPCIONAL (sprint final, decisão 6) — nunca bloqueia.
    }
    return null;
  }

  /** Troca de passo SEM perder nada: leva quem vai (passo 1) pra expedição e traz de volta o que mudou lá. */
  function irPara(destino: number) {
    if (passo === 0 && destino > 0 && outros.length) {
      setViajantes((m) => Object.fromEntries(Object.entries(m).map(([k, vs]) => [k, juntarPessoas(outros, vs, true)])));
    }
    if (passo === 2 && destino !== 2) {
      const exp1 = itens.find((i) => i.tipo === "expedicao");
      if (exp1) setOutros((o) => juntarPessoas(viajantes[exp1.k] ?? [], o, true).filter((v) => !v.comprador));
    }
    setPasso(destino);
    if (destino === PASSO_ANALISE) void rodarAnalise();
  }

  function avancar() {
    const e = conferir(passo);
    setErro(e);
    if (e) return;
    irPara(Math.min(passo + 1, PASSOS.length - 1));
  }

  /** Itens como vão pro banco (expedição leva quem viaja COM todos os detalhes — reabrir não perde nada; o resto, o comprador se vier vazio). */
  function itensFinais(): ItemVenda[] {
    return comValores.map((i) => (i.tipo === "expedicao"
      ? { ...i, passageiros: viajantesParaJson(viajantes[i.k] ?? [], pessoa.nome) }
      // 0351: o item "pivô" guarda quem vai (reabrir não perde a família).
      : pivo && i.k === pivo.k && acompOutros.length
        ? { ...i, passageiros: viajantesParaJson(outrosComComprador(), pessoa.nome) }
        : { ...i, passageiros: i.passageiros.length && !(i.passageiros as PaxJson[]).some((x) => x?.chave) ? i.passageiros : [{ nome: pessoa.nome }] }));
  }
  /** "Quem vai" sempre com o comprador na frente (a venda_subir conta ele como titular). */
  function outrosComComprador(): Viajante[] {
    return [viajanteNovo(true), ...acompOutros];
  }
  /** Viajantes por item como vão pra venda_subir (expedição + o pivô dos outros itens). */
  function viajantesFinais(): Record<string, Viajante[]> {
    return pivo && acompOutros.length ? { ...viajantes, [pivo.k]: outrosComComprador() } : viajantes;
  }
  /** Todos que vão junto (sem o comprador), pra conferir as faltas: expedições + passo 1, sem repetir. */
  function todosAcompanhantes(): Viajante[] {
    let todos = acompOutros;
    for (const i of itens.filter((x) => x.tipo === "expedicao")) todos = juntarPessoas(viajantes[i.k] ?? [], todos, true);
    return todos.filter((v) => !v.comprador);
  }

  /** 22/12: quem está na venda, com o valor de cada um — pro "de quem é este pagamento". */
  function pessoasDoPagamento(): PessoaDoPagamento[] {
    const exp = itens.find((i) => i.tipo === "expedicao");
    const doComprador = exp ? (viajantes[exp.k] ?? []).find((v) => v.comprador) : outros.find((v) => v.comprador);
    // 22/12: o CPF vai junto — o link de cartão sai no nome e no CPF de QUEM paga a linha.
    const lista: PessoaDoPagamento[] = [{ nome: pessoa.nome.trim(), valor: doComprador ? lerValor(doComprador.valor_contratado) : null, cpf: pessoa.cpf ?? "" }];
    for (const v of todosAcompanhantes()) {
      const nome = v.nome.trim();
      if (nome && !lista.some((x) => normNome(x.nome) === normNome(nome))) lista.push({ nome, valor: lerValor(v.valor_contratado), cpf: v.cpf ?? "" });
    }
    return lista.filter((x) => x.nome);
  }

  /** A família como a análise espera: o comprador + quem vai junto, com os itens (ordem 1..n) onde cada um está. */
  function pessoasParaAnalise(final: ItemVenda[]) {
    const vjs = viajantesFinais();
    const todos = [viajanteNovo(true), ...todosAcompanhantes()];
    return todos.map((v) => {
      const itensDela = final.flatMap((i, n) => {
        const lista = vjs[i.k] ?? [];
        const esta = v.comprador ? true : lista.some((x) => !x.comprador && (x.chave === v.chave || (!!x.cliente_id && x.cliente_id === v.cliente_id) || x.nome.trim().toLowerCase() === v.nome.trim().toLowerCase()));
        return esta ? [n + 1] : [];
      });
      return {
        chave: v.chave, nome: v.comprador ? pessoa.nome : v.nome, vinculo: v.comprador ? null : v.vinculo || null,
        cpf: (v.comprador ? pessoa.cpf : v.cpf).replace(/\D/g, "") || null, nascimento: (v.comprador ? pessoa.nascimento : v.nascimento) || null,
        comprador: v.comprador, responsavel: v.comprador ? null : v.responsavel || null, itens: itensDela,
      };
    });
  }

  // ── 5. Análise pós-venda: a pessoa aguarda o extrato antes de concluir ──
  async function rodarAnalise() {
    setAnalisando(true); setErroAnalise(null);
    try {
      const final = itensFinais();
      const vjs = final.filter((i) => i.tipo === "expedicao").flatMap((i) => (viajantes[i.k] ?? []).map((v) => ({
        nome: v.comprador ? pessoa.nome : v.nome, valor_contratado: lerValor(v.valor_contratado), valor_pago: lerValor(v.valor_pago) ?? 0,
      })));
      const leg = pagamentoLegadoDasLinhas(linhas, obsFin);
      setAnalise(await analisarRascunho({
        origem, negocio_id: ehCloser ? negocio!.id : null, cliente_id: pessoa.id || null, viagem_id: viagemId ?? null,
        cliente: { nome: pessoa.nome },
        itens: final.map((i) => ({ tipo: i.tipo, nome: i.nome.trim() || nomeSugerido(i), data_inicio: i.data_inicio || null, data_fim: i.data_fim || null, dados: dadosParaBanco(i.dados), passageiros: i.passageiros.map((x) => ({ nome: x.nome })), valor: i.valor, custo: i.custo, status: i.status ?? "vendido" })),
        viajantes: vjs,
        pagamento: { forma: leg.forma, condicao: leg.condicao, entrada: lerValor(leg.entrada), entrada_data: leg.entrada_data || null, parcelas: Number(leg.parcelas) || null },
        total,
        // Sprint final: a análise confere soma × total e a família (vínculo, CPF, nascimento, pessoa sem item).
        pagamentos: linhasParaPayload(linhas).map(({ forma, valor, data, parcelas, obs }) => ({ forma, valor, data, parcelas, obs })),
        pessoas: pessoasParaAnalise(final),
      }));
    } catch (e) {
      setAnalise(null);
      setErroAnalise(`${(e as Error).message} Dá pra salvar mesmo assim — a análise roda de novo no painel "Vendas com pendência".`);
    } finally {
      setAnalisando(false);
    }
  }

  /** Depois de gravar: guarda a análise na venda e abre a solicitação pro Rel se falta algo. Nunca derruba a venda. */
  async function guardarAnalise(id: string): Promise<string> {
    try {
      const a = await analisarVendaGravada(id, "subir_venda", analise);
      const sol = a.solicitacao;
      const rot = STATUS_ANALISE[a.status]?.rotulo ?? a.status;
      if (a.gravado === false && a.falta0230 && (a.contagens.falta + a.contagens.divergente + a.contagens.extra) > 0) {
        const n = await abrirPedidoSem0230(origem, a, { cliente_id: pessoa.id || null, viagem_id: viagemId ?? null, nome: pessoa.nome }).catch(() => null);
        return ` Análise: ${rot}.${n ? ` Solicitação nº ${n} aberta pro Relacionamento com o que falta emitir.` : ""}`;
      }
      if (sol?.nova) return ` Análise: ${rot} — solicitação nº ${sol.numero} aberta pro Relacionamento com ${a.contagens.falta} emissão(ões) pendente(s).`;
      if (sol) return ` Análise: ${rot} — atualizada no pedido nº ${sol.numero}.`;
      if (origem === "rel" && a.status !== "tudo_emitido") return ` Análise: ${rot} — ficou em "Vendas com pendência".`;
      return ` Análise: ${rot}.${a.gravado === false && a.aviso ? ` ${a.aviso}` : ""}`;
    } catch (e) {
      return ` A análise pós-venda não rodou agora (${(e as Error).message}); reanalise no painel "Vendas com pendência".`;
    }
  }

  /** Grava a venda inteira (venda_subir) com as propostas novas; se a venda falhar, os anexos somem. */
  async function gravarVenda(acao: "salvar" | "reservar"): Promise<{ r: ResultadoVenda; aviso: string }> {
    const final = itensFinais();
    const novosIds = propostasNovas.length
      ? await anexarPropostas(propostasNovas, { negocioId: ehCloser ? negocio!.id : null, clienteId: pessoa.id || null })
      : [];
    let r: ResultadoVenda;
    try {
      r = await subirVenda(montarPayload({
        // 30/11: Ops/Rel podem ligar a venda a um cartão do closer (0437: vira venda do cartão, inclusive no Bitrix).
        origem, negocio_id: negocioBitrix, viagem_id: viagemId ?? null,
        cliente: pessoa, itens: final, viajantes: viajantesFinais(),
        pagamento: pagamentoLegadoDasLinhas(linhas, obsFin), pagamentos: linhasParaPayload(linhas), obs_financeiro: obsFin,
        condicao_especial: especial, condicao_obs: especialObs, observacoes: obs,
        acao, rascunho: montarRascunho(), venda_id: vendaId,
        rel_responsavel_id: relResp || null,
        // 0437: quem vendeu (o closer é o dono do cartão; Ops/Rel escolhem).
        ...(ehCloser ? {} : { vendedor_id: vendedorId || null }),
      }, nomeSugerido));
    } catch (e) {
      await desfazerAnexos(novosIds).catch(() => undefined); // venda não gravou: não deixa a proposta solta
      throw e;
    }
    let aviso = "";
    // 02/12: RG e endereço (e o que mais o contrato tiver) vão pra ficha de quem comprou — só o
    // que estiver VAZIO lá. Importa quando o lead não tinha ficha: ela nasce agora, no venda_subir.
    if (ehCloser && r.venda_id) void copiarContratoParaFicha(negocio!.id).catch(() => undefined);
    // 07/12: venda de Ops/Rel tem contrato próprio (painel da venda) — mesma regra: só completa o vazio da ficha.
    else if (r.venda_id) void copiarContratoParaFicha({ vendaId: r.venda_id }).catch(() => undefined);
    if (r.venda_id) {
      setVendaId(r.venda_id);
      const ids = [...novosIds, ...propostasJa.filter((a) => !a.venda_id).map((a) => a.id)];
      if (ids.length) await vincularPropostas(ids, r.venda_id).catch((e) => { aviso = ` Atenção: a proposta anexada não ficou amarrada na venda (${(e as Error).message}).`; });
    }
    setPropostasNovas([]);
    void listarPropostasDaVenda({ negocioId: ehCloser ? negocio!.id : null, vendaId: r.venda_id }).then(setPropostasJa).catch(() => undefined);
    // 0368: agora que a venda existe, a lista de vagas conta quem já é dela.
    if (r.venda_id && r.venda_id !== vendaId) void listarExpedicoesParaVenda(r.venda_id).then(setExpedicoes).catch(() => undefined);
    if (r.estado) setEstado(estadoDaVenda(r.estado));
    // 23/12: a venda vira Contas a receber no Financeiro - STFV (um título por pessoa, centro da expedição).
    // Em negociação o Financeiro ignora; gravou de novo sem nada recebido, ele refaz.
    if (r.venda_id) {
      const expItem = final.find((i) => i.tipo === "expedicao" && i.dados.expedicao_id);
      const expV = expItem ? expedicoes?.find((x) => x.id === expItem.dados.expedicao_id) : undefined;
      const rec = await lancarNoReceber(r.venda_id, {
        pessoas: pessoasDoPagamento(),
        expedicao: expItem ? { id: String(expItem.dados.expedicao_id), nome: expV?.nome ?? "" } : null,
      });
      aviso += avisoDoReceber(rec);
    }
    lsApagar(chaveLocal); // está no banco (com o rascunho junto)
    const pax = (r.passageiros ? ` ${r.passageiros} passageiro(s) na expedição (o Operacional confirma).` : "")
      + ((r.pessoas ?? 0) > 1 ? ` Família: ${r.pessoas} pessoas na pasta da venda (cada uma ganha o card dela no Bitrix).` : "")
      + (r.familia_erro ? ` Atenção: a venda gravou, mas a lista da família não (${r.familia_erro}). Abra e salve de novo.` : "");
    return { r, aviso: pax + aviso };
  }

  /** 30/11: o MÍNIMO que o banco exige pra "Salvar" (a conferência completa é do Reservar/Consolidar). */
  function problemaMinimo(): string | null {
    const acomps = [...acompOutros, ...itens.filter((i) => i.tipo === "expedicao").flatMap((i) => (viajantes[i.k] ?? []).filter((v) => !v.comprador))];
    return problemaParaSalvar({
      nomeComprador: pessoa.nome, acompanhantes: acomps, total, linhas,
      itens: itens.map((i) => ({
        tipo: i.tipo, rotulo: rotuloDoItem(i), expedicaoEscolhida: i.tipo === "expedicao" ? !!i.dados.expedicao_id : undefined,
        data_inicio: i.data_inicio, data_fim: i.data_fim,
      })),
    });
  }

  /** 14/12 (Everton): closer só lança com tudo GERADO (contrato enviado, Pix/link gerado). Lê o Card na hora. */
  async function faltasDoGeradoAgora(): Promise<string[]> {
    // 21/12 (Everton): Rel/Ops — "nenhuma venda de expedição pode ficar sem contrato". Enviado basta; assinado não precisa.
    if (!ehCloser) {
      if (!temExpedicaoNaVenda) return [];
      const aviso = "Contrato: venda de expedição precisa do contrato enviado antes de lançar (não precisa estar assinado). Envie pelo bloco Contrato da venda.";
      if (!vendaId && !cartaoLigado?.id) return ["Contrato: venda de expedição precisa do contrato enviado antes de lançar. Primeiro confirme o 1º pagamento (reserva a vaga), depois envie o contrato pelo painel da venda e volte para lançar."];
      try {
        const envios = await enviosDoCartao(cartaoLigado?.id ? { negocioId: cartaoLigado.id } : { vendaId });
        const st = statusDosContratos(envios);
        return st && ["enviado", "visualizado", "assinado"].includes(st) ? [] : [aviso];
      } catch {
        return []; // banco fora do ar não trava a venda
      }
    }
    if (!negocio?.id) return [];
    const [{ data: c }, pix, lks] = await Promise.all([
      supabase.from("qs_closer_negocios").select("status_contrato, pagamento_link, pagamento_solicitacao_id").eq("id", negocio.id).maybeSingle(),
      pixDoRef(negocio.id).catch(() => null),
      linksDoRef(negocio.id).catch(() => [] as { status: string }[]),
    ]);
    const card = (c ?? negocio) as { status_contrato: string | null; pagamento_link: string | null; pagamento_solicitacao_id: string | null };
    return faltasDoGeradoParaLancar({
      linhas,
      statusContrato: card.status_contrato,
      // sem resposta do Pix (fora do ar) não trava a venda
      temPixGerado: pix === null || pix.some((p) => p.status !== "cancelado" && p.status !== "expirado"),
      temComprovante: comprovantesDaVenda.lista.some((c) => c.status !== "recusado"),
      temLinkOuPedido: !!card.pagamento_link || !!card.pagamento_solicitacao_id || lks.some((l) => l.status !== "cancelado" && l.status !== "expirado"),
    });
  }

  /**
   * Bitrix de um cartão ligado pelo Ops/Rel. O api/closer.js (espelhar) recusa Rel/Ops (403),
   * então AQUI não chama: o banco (0437) marca o cartão como "pendente" e o cron/endpoint leva
   * pro Bitrix. TODO(junção): quando o endpoint aceitar Rel/Ops, chamar espelharNoBitrix(cartaoLigado.id) aqui.
   */
  async function espelharLigado(id: string): Promise<string> {
    if (ehCloser) return "";
    // 14/12: venda do Rel SEM cartão também vai pro Bitrix (funil Comercial 2 — api/_relVendaBitrix.js).
    // 16/12 (Everton): a do Operacional sem cartão também, no funil Operações (senão não entra no Dashboard).
    const relSemCartao = !cartaoLigado && (origem === "rel" || origem === "ops");
    if (!cartaoLigado && !relSemCartao) return "";
    const b = await espelharVendaLigadaNoBitrix(id).catch(() => null);
    if (relSemCartao) return b?.ok ? "" : ` Bitrix não atualizou agora${b?.mensagem ? ` (${b.mensagem})` : ""}; use "Reenviar ao Bitrix" na venda.`;
    return b?.ok ? " O cartão do closer ligado foi atualizado no Bitrix." : ` Bitrix não atualizou agora${b?.mensagem ? ` (${b.mensagem})` : ""}; ele tenta de novo sozinho.`;
  }

  async function executar(pedido: Acao) {
    let acao: Acao = pedido;
    // 04/12 (Bruno): "toda vez que colocarmos o pagamento do Pix, já deve reservar a vaga". Expedição
    // ainda em negociação com o Pix de entrada lançado → o Salvar reserva sozinho. Se faltar algo
    // pra reservar, salva assim mesmo e diz o que falta (não trava quem só quer guardar).
    let semReserva: string | null = null;
    if (acao === "salvar" && estado === "negociacao" && temExpedicaoNaVenda && entradaLancada) {
      const e = conferir(2);
      const f = e ? [e] : faltasParaReservar({
        temExpedicao: true,
        expedicaoEscolhida: itens.filter((i) => i.tipo === "expedicao").every((i) => !!i.dados.expedicao_id),
        linhas, total,
      });
      if (f.length) semReserva = f[0]; else acao = "reservar";
    }
    // 30/11: Salvar só confere o mínimo do banco; Reservar/Consolidar, tudo (e leva ao passo que falta).
    if (acao === "salvar") {
      const e = problemaMinimo();
      if (e) { setErro(e); return; }
    } else if (acao === "reservar") {
      // 01/12 (Bruno): reservar = só expedição e só o essencial — quem vai, o valor de cada
      // um e a entrada com data. CPF, nascimento e o pagamento fechando ficam pro Consolidar.
      const e = conferir(2);
      if (e) {
        setErro(e);
        const ondeFalta = [0, 1, 2].find((s) => conferir(s) !== null);
        if (ondeFalta != null && ondeFalta !== passo) irPara(ondeFalta);
        return;
      }
      const f = faltasParaReservar({
        temExpedicao: temExpedicaoNaVenda,
        expedicaoEscolhida: itens.filter((i) => i.tipo === "expedicao").every((i) => !!i.dados.expedicao_id),
        linhas, total,
      });
      if (f.length) { setFaltasDe("reservar"); setFaltas(f); setErro(null); if (passo !== PASSO.pagamento) irPara(PASSO.pagamento); return; }
    } else {
      const e = conferir(3);
      if (e) {
        setErro(e);
        const ondeFalta = [0, 1, 2, 3].find((s) => conferir(s) !== null);
        if (ondeFalta != null && ondeFalta !== passo) irPara(ondeFalta);
        return;
      }
    }
    // 0537: Rel/Ops — virou venda (ou já é), a data da venda realizada é obrigatória, igual ao Comercial.
    const contaComoVenda = !ehCloser && (acao !== "salvar" || estado !== "negociacao");
    const problemaDia = contaComoVenda ? problemaDataVenda(diaVenda) : null;
    if (problemaDia) { setErro(problemaDia); return; }
    const reconsolidar = acao === "consolidar" && consolidada;
    setErro(null); setFaltas(null); setSalvando(acao);
    /** Grava a data antes de ir pro Bitrix (devolve aviso, nunca trava a venda já salva). */
    const gravarDia = async (id: string, sempre = false): Promise<string> => {
      if (!contaComoVenda || !id || (!sempre && diaVenda === diaVendaGravado)) return "";
      const a = await gravarDataDaVenda(id, diaVenda);
      if (!a) setDiaVendaGravado(diaVenda);
      return a ?? "";
    };
    let idFinal: string | undefined = vendaId ?? undefined;
    const fim = (x: ResultadoPreVenda) => onSalvo({ ...x, acao, vendaId: idFinal });
    try {
      // ── Consolidar: confere tudo ANTES de gravar qualquer coisa ──
      if (acao === "consolidar") {
        const f = faltasParaConsolidar({
          comprador: pessoa, acompanhantes: todosAcompanhantes(), total, linhas, pessoasPagamento: pessoasDoPagamento(),
          itens: itens.map((i) => ({
            tipo: i.tipo, rotulo: rotuloDoItem(i), expedicaoEscolhida: i.tipo === "expedicao" ? !!i.dados.expedicao_id : undefined,
            // 11/11: aéreo só com código IATA em cada trecho (src/venda/iata.ts) — bloqueia o consolidar.
            trechos: precisaDeTrechos(i) ? lerTrechos(i.dados) : null,
          })),
        });
        // 23/12 (Everton/Milena): sem custo não dá pra saber a margem — obrigatório em todo item que não é expedição.
        for (const i of comValores) if (pedeCusto(i) && i.custo == null) f.push(`${rotuloDoItem(i)}: falta o custo (para calcular lucro e margem).`);
        // 16/12 (0530): passaporte não trava a venda — quem coleta é o Relacionamento, depois.
        if (f.length) { setFaltasDe("consolidar"); setFaltas(f); irPara(primeiroPassoDasFaltas(f)); return; }
        // 14/12: contrato enviado + Pix/link gerado (só na 1ª vez; corrigir venda já lançada não trava).
        if (!reconsolidar) {
          const g = await faltasDoGeradoAgora();
          if (g.length) { setFaltasDe("consolidar"); setFaltas(g); return; }
        }
        // 26/11 (Bruno): "tem que subir com a maior parte emitida". O que só abre depois
        // (regra de emissão, ex. trem-bala) não conta contra; o resto que ficou pra
        // depois, se for a maioria, pede confirmação. Toda pendência vai pra rotina do Rel.
        const emitiveis = itens.filter((i) => !["expedicao", "concierge", "visto"].includes(i.tipo));
        const depois = emitiveis.filter((i) => i.dados.emite_depois === "sim");
        const semRegra = depois.filter((i) => regraPara(regrasEmissao, i.tipo, textoDoItem(i.nome, i.dados))?.abre_dias == null);
        if (!reconsolidar && emitiveis.length && semRegra.length * 2 > emitiveis.length) {
          const ok = window.confirm(`A maior parte desta venda ainda não foi emitida (${depois.length} de ${emitiveis.length}: ${depois.map(rotuloDoItem).join(", ")}).

A regra é subir a venda com a maior parte já emitida. Consolidar mesmo assim? Cada pendência aparece na rotina do Relacionamento como "Emissão" até ser feita.`);
          if (!ok) return;
        }
        if (!modeloNovo) {
          setErro("Consolidar pela tela ainda não está ligado no banco (falta aplicar as migrations 0356–0358). Use \"Reservar vaga\" e depois \"Fechar a venda\" no cartão.");
          return;
        }
      }

      // ── Closer em banco antigo, ainda em negociação: "Salvar" só guarda os itens (não ocupa vaga) ──
      if (acao === "salvar" && ehCloser && !modeloNovo && estado === "negociacao" && !jaPreVenda) {
        await salvarItensDaVenda(negocio!.id, itensFinais());
        lsApagar(chaveLocal);
        fim({ tom: problemasIata.length ? "aviso" : "ok", mensagem: `Venda salva (${brl(total)}), ainda em negociação: não ocupa vaga nem conta no Dashboard. Quando o 1º pagamento cair, registre na venda: a vaga reserva sozinha. Ou use "Lançar venda".${problemasIata.length ? ` Atenção: ${problemasIata.length} pendência(s) no aéreo (código IATA dos aeroportos).` : ""}` });
        return;
      }

      const eraNegociacao = estado === "negociacao";
      const gravada = await gravarVenda(acao === "salvar" ? "salvar" : eraNegociacao ? "reservar" : "salvar");
      const r = gravada.r;
      idFinal = r.venda_id || idFinal;
      const aviso = gravada.aviso + (semReserva ? ` A vaga ainda NÃO foi reservada: ${semReserva}` : "") + (await gravarDia(r.venda_id));

      // ── Pré-venda (Dashboard + Bitrix "Em emissão"): ao reservar; NUNCA em venda consolidada ──
      let pv: ResultadoPreVenda | null = null;
      if (ehCloser && principal && !consolidada) {
        const mudou = jaPreVenda && (Math.abs(Number(negocio!.pre_venda_valor ?? 0) - total) > 0.009 || negocio!.pre_venda_tipo !== principal.tipo);
        const reservou = acao !== "salvar" && eraNegociacao;
        if (reservou || (acao === "salvar" && estado === "reservada" && mudou)) {
          pv = await marcarPreVenda(negocio!.id, { tipo: principal.tipo, valor: total })
            .catch((err: Error) => ({ tom: "aviso" as const, mensagem: `A venda gravou, mas o Dashboard não foi avisado agora (${err.message}). O QS tenta de novo sozinho.` }));
        }
      }
      if (acao !== "salvar" && eraNegociacao) setEstado("reservada");

      if (acao === "consolidar") {
        // Idempotente: em venda já consolidada refaz Financeiro/Rel com o que mudou (e quem entrou/saiu).
        const c = await consolidarVenda(r.venda_id);
        if (!c.ok) {
          setFaltasDe("consolidar"); setFaltas(c.faltas);
          setInfo({ tom: "aviso", t: `A venda foi salva${eraNegociacao ? " e a vaga ficou reservada" : ""}, mas ainda não dá pra ${reconsolidar ? "atualizar o Financeiro e o Relacionamento" : "consolidar"}. Complete o que falta e tente de novo.` });
          irPara(primeiroPassoDasFaltas(c.faltas));
          return;
        }
        setEstado("consolidada");
        // A viagem do Relacionamento pode ter nascido agora: leva a data pra ela também.
        const avisoDia = await gravarDia(r.venda_id, true);
        // Consolidou: o cartão (e os filhos da família) andam no Bitrix agora. Erro aparece; o cartão tem "Tentar agora".
        let bx = "";
        if (ehCloser) {
          const b = await espelharNoBitrix(negocio!.id).catch((err: Error) => ({ ok: false, status: "erro", mensagem: err.message }));
          if (b && !b.ok && b.status === "erro") bx = ` Gravado no QS, mas o Bitrix recusou: ${b.mensagem ?? "sem motivo"}. Use "Tentar agora" no cartão (o QS também tenta sozinho).`;
        } else bx = await espelharLigado(r.venda_id);
        const an = await guardarAnalise(r.venda_id);
        if (!reconsolidar) celebrarNatal(); // Clima de Natal: chuva de estrelinhas (no-op fora de dezembro)
        // 0425: avisos que não barram (ex.: item sem valor entrou como incluso R$ 0).
        const avc = c.avisos.length ? ` Confira: ${c.avisos.join(" ")}` : "";
        const dono = relResp ? responsaveisRel?.find((u) => u.id === relResp)?.name : null;
        const rel = dono ? ` Quem cuida no Relacionamento: ${dono}.` : " A viagem entra na fila sem dono do Relacionamento.";
        const cabeca = reconsolidar
          ? `Alterações salvas e Financeiro/Relacionamento atualizados. ${brl(r.total)}.`
          : `Venda consolidada! ${brl(r.total)} — a viagem nasce no Relacionamento e as contas a receber no Financeiro.${rel}`;
        fim({ tom: bx || avc || avisoDia || pv?.tom === "aviso" ? "aviso" : "ok", mensagem: `${cabeca}${aviso}${avisoDia}${an}${avc}${pv && pv.tom === "aviso" ? ` ${pv.mensagem}` : ""}${bx}` });
        return;
      }

      const an = acao === "reservar" || consolidada ? await guardarAnalise(r.venda_id) : "";
      const bxl = acao === "reservar" ? await espelharLigado(r.venda_id) : "";
      if (acao === "reservar") celebrarNatal(); // reservou a vaga = virou venda
      // Salvar/Reservar NÃO bloqueiam por IATA: só avisam (o Consolidar bloqueia).
      const semIata = problemasIata.length ? ` Atenção: ${problemasIata.length} pendência(s) no aéreo (código IATA dos aeroportos) — corrija antes de consolidar.` : "";
      const reservouTxt = temExpedicaoNaVenda ? "Vaga reservada" : "Marcada como venda";
      if (pv) { fim({ tom: semIata || bxl ? "aviso" : pv.tom, mensagem: `${acao === "reservar" ? `${reservouTxt}. ` : ""}${pv.mensagem}${aviso}${an}${semIata}${bxl}` }); return; }
      const qual = acao === "reservar" ? `${reservouTxt}: a venda já conta como venda.` : consolidada ? "Alterações salvas na venda consolidada." : `Venda salva (${ESTADOS_VENDA[estado].rotulo.toLowerCase()}).`;
      fim({ tom: semIata || bxl ? "aviso" : "ok", mensagem: `${qual} ${r.itens} item(ns), ${brl(r.total)}.${aviso}${an}${semIata}${bxl}` });
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setSalvando(null);
    }
  }

  /** 30/11: venda cancelada aberta na tela → "Reabrir a venda": salva (volta pra negociação) e recarrega. */
  async function reabrir() {
    const e = problemaMinimo();
    if (e) { setErro(e); return; }
    if (!window.confirm("Reabrir esta venda? Ela volta pra \"Em negociação\" com tudo o que estava (não ocupa vaga até reservar de novo).")) return;
    setErro(null); setSalvando("salvar");
    try {
      await gravarVenda("salvar");
      ignorarRascunho.current = true;
      setRecarga((n) => n + 1);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setSalvando(null);
    }
  }

  const ultimo = passo === PASSOS.length - 1;
  const ocupado = salvando !== null;
  const cartoesDoTipo = (
    <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {([
                ["expedicao", "🧭", "Expedição", "Grupo com data marcada — o valor já vem da tabela do Operacional."],
                ["pacote", "🧳", "Pacote", "Viagem montada sob medida (com ou sem aéreo)."],
                ["outros", "📌", "Outros", "Aéreo, hotel, seguro, passeio, transfer… você especifica."],
              ] as const).map(([k, emoji, rotulo, ajuda]) => {
                const on = k === "outros" ? verOutros || itens.some((i) => OUTROS_TIPOS.includes(i.tipo)) : tiposMarcados.has(k);
                return (
                  <button key={k} type="button" aria-pressed={on}
                    onClick={() => (k === "outros" ? setVerOutros((x) => !x || itens.some((i) => OUTROS_TIPOS.includes(i.tipo))) : alternarTipo(k))}
                    className="text-left rounded-xl px-4 py-4 transition-colors min-h-[104px]"
                    style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)" }}>
                    <span className="flex items-center gap-2">
                      <span className="text-[26px] leading-none" aria-hidden>{emoji}</span>
                      <span className="text-[16px] font-bold flex-1" style={{ color: "var(--ink)" }}>{rotulo}</span>
                      {on && <span className="text-[14px] font-bold" style={{ color: "var(--rel-ink)" }} aria-hidden>✓</span>}
                    </span>
                    <span className="block text-[12.5px] mt-2 leading-snug" style={{ color: "var(--ink3)" }}>{ajuda}</span>
                  </button>
                );
              })}
            </div>
            {(verOutros || itens.some((i) => OUTROS_TIPOS.includes(i.tipo))) && (
              <div className="mt-4 rel-card p-4">
                <p className="text-[13.5px] font-bold mb-2" style={{ color: "var(--ink)" }}>Outros: o que foi vendido? <span className="font-normal" style={{ color: "var(--ink3)" }}>Marque tudo o que entrou.</span></p>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {OUTROS_TIPOS.map((t) => {
                const on = tiposMarcados.has(t);
                return (
                  <button key={t} type="button" aria-pressed={on} onClick={() => alternarTipo(t)}
                    className="text-left rounded-xl px-3 py-2.5 transition-colors min-h-[72px]"
                    style={{ border: `2px solid ${on ? "var(--rel)" : "var(--line)"}`, background: on ? "var(--rel-soft)" : "var(--card)" }}>
                    <span className="flex items-center gap-2">
                      <span className="text-[22px] leading-none" aria-hidden>{TIPOS[t].emoji}</span>
                      <span className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>{TIPOS[t].rotulo}</span>
                      {on && <span className="text-[13px] font-bold" style={{ color: "var(--rel-ink)" }} aria-hidden>✓</span>}
                    </span>
                    {TIPOS[t].ajuda && <span className="block text-[12px] mt-1.5 leading-snug" style={{ color: "var(--ink3)" }}>{TIPOS[t].ajuda}</span>}
                  </button>
                );
              })}
            </div>
              </div>
            )}
    </>
  );
  const campoRel = (
              <Campo rotulo="Quem vai cuidar no Relacionamento" dica="Essa pessoa vira a dona da viagem quando a venda consolidar. Sem ninguém, a viagem cai na fila sem dono do Rel.">
                <select className="rel-input" value={relResp} disabled={responsaveisRel === null} onChange={(e) => setRelResp(e.target.value)}>
                  <option value="">{responsaveisRel === null ? "Carregando…" : "Ninguém ainda (fila sem dono do Rel)"}</option>
                  {relResp && responsaveisRel && !responsaveisRel.some((u) => u.id === relResp) && <option value={relResp}>Responsável já escolhido</option>}
                  {(responsaveisRel ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </Campo>
  );
  const campoVendedor = (
                <Campo rotulo="Quem vendeu" dica="Quem fechou com o cliente. Vale pra comissão e pro Dashboard.">
                  <select className="rel-input" value={vendedorId} disabled={usuarios === null} onChange={(e) => setVendedorId(e.target.value)}>
                    <option value="">{usuarios === null ? "Carregando…" : "Escolha quem vendeu…"}</option>
                    {vendedorId && usuarios && !usuarios.some((u) => u.id === vendedorId) && <option value={vendedorId}>Vendedor já escolhido</option>}
                    {(usuarios ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Campo>
  );
  const guiada = modo === "entrada" || modo === "consolidar";
  /** 13/12: o "Gerar Pix" (Conta Simples) liga o Pix a este Card/venda e a quem está nela. Igual para os 3 setores. */
  const contextoPix: ContextoPix = {
    ref: pixRef,
    setor: origem,
    cliente: pessoa.nome.trim(),
    pessoas: [pessoa.nome, ...todosAcompanhantes().map((v) => v.nome)].map((x) => x.trim()).filter(Boolean),
  };
  const linksDaVenda: LinksDaVenda | undefined = pixRef ? {
    ref: pixRef, setor: origem, cliente: pessoa.nome.trim(), cpf: pessoa.cpf ?? "", lista: linksGerados,
    produto: itens.map((i) => {
      if (i.tipo !== "expedicao") return rotuloDoItem(i);
      const e = expedicoes?.find((x) => x.id === i.dados.expedicao_id);
      return e ? `Expedição ${e.nome}` : "Expedição";
    }).join(" + "),
    onNovo: (k) => setLinksGerados((l) => [k, ...l]),
    onAtualizado: (k) => setLinksGerados((l) => l.map((x) => (x.id === k.id ? k : x))),
    clienteId: pessoa.id ?? null, onCpf: (c) => setPessoa((p) => ({ ...p, cpf: c })),
  } : undefined;
  const titulo = `${modo === "entrada" ? "Registrar o pagamento" : modo === "consolidar" ? "Lançar venda" : "Subir venda"}${pessoa.nome ? ` — ${pessoa.nome}` : ""}`;
  return (
    <Modal aberto={aberto} titulo={titulo} onFechar={onFechar} largura={880}
      rodape={guiada ? <>
        <Botao variante="fantasma" onClick={onFechar} disabled={ocupado} title="Nada se perde: o que você preencheu fica guardado">Fechar</Botao>
        <Botao variante="fantasma" onClick={() => corrigirNaTelaCompleta()} disabled={ocupado || carregando}
          title="Os 5 passos completos: voucher, aéreo, dados de cada pessoa, condição especial…">Abrir a venda completa</Botao>
        {/* 16/12 (Everton): "o contrato tem que ser logo após selecionar a expedição". Ops/Rel: guarda a venda
            (sem exigir o pagamento) e cai no painel já no contrato — gera, manda por e-mail (ZapSign) e dá o link. */}
        {modo === "entrada" && !ehCloser && itens.length > 0 && (
          <Botao variante="secundario" onClick={() => void executar("salvar")} disabled={ocupado || carregando}
            title="Guarda a venda e abre o contrato: o cliente recebe por e-mail e você copia o link de assinatura.">
            {salvando === "salvar" ? "Salvando…" : "Salvar e enviar o contrato"}
          </Botao>
        )}
        {modo === "entrada" ? (
          <Botao variante="primario" onClick={confirmarEntrada} disabled={ocupado || carregando}>
            {salvando ? "Gravando…" : temExpedicaoNaVenda && estado === "negociacao" ? "Confirmar pagamento e reservar a vaga" : "Confirmar pagamento"}
          </Botao>
        ) : (
          <Botao variante="primario" onClick={() => void executar("consolidar")} disabled={ocupado || carregando}
            title="Gera a viagem no Relacionamento e as contas no Financeiro.">
            {salvando === "consolidar" ? "Lançando…" : "Lançar venda"}
          </Botao>
        )}
      </> : <>
        {modo === "completo" && !cancelada && !consolidada && (
          <Botao variante="fantasma" onClick={() => { setErro(null); setFaltas(null); setModo(estado === "negociacao" && !entradaLancada ? "entrada" : "consolidar"); }} disabled={ocupado}
            title="Volta pra tela simples: uma etapa e um botão">← Passo a passo</Botao>
        )}
        {passo > 0 ? <Botao variante="fantasma" onClick={() => { setErro(null); irPara(passo - 1); }} disabled={ocupado}>← Voltar</Botao>
          : <Botao variante="fantasma" onClick={onFechar} disabled={ocupado} title="Nada se perde: o que você preencheu fica guardado">Fechar</Botao>}
        {!ultimo && <Botao variante="secundario" onClick={avancar} disabled={carregando}>Continuar →</Botao>}
        {ultimo && !cancelada && (
          <Botao variante="fantasma" onClick={() => void rodarAnalise()} disabled={analisando || ocupado} title="Roda a conferência de novo">Reanalisar</Botao>
        )}
        {/* 30/11: venda cancelada → só "Reabrir a venda" (volta pra negociação e recarrega). */}
        {cancelada && !carregando && (
          <Botao variante="primario" onClick={() => void reabrir()} disabled={ocupado}
            title="Volta a venda pra Em negociação com tudo o que estava">{salvando ? "Reabrindo…" : "Reabrir a venda"}</Botao>
        )}
        {/* 30/11: Salvar / Reservar / Consolidar à vista em TODOS os passos. */}
        {!cancelada && !consolidada && (
          <Botao variante={estado === "negociacao" ? "fantasma" : "secundario"} onClick={() => void executar("salvar")} disabled={ocupado || carregando}
            title={estado === "negociacao" ? "Guarda tudo. Expedição com o Pix de entrada lançado já reserva a vaga." : "Grava as mudanças"}>
            {salvando === "salvar" ? "Salvando…" : "Salvar"}
          </Botao>
        )}
        {/* 04/12: o botão "Reservar vaga" saiu — o Pix de entrada lançado reserva a vaga ao salvar. */}
        {!cancelada && !consolidada && (
          <Botao variante="primario" onClick={() => void executar("consolidar")} disabled={ocupado || analisando || carregando}
            title="Só com tudo preenchido: pessoas com vínculo, itens, detalhes e pagamento que fecha com o total. Gera a viagem no Relacionamento e as contas no Financeiro.">
            {salvando === "consolidar" ? "Consolidando…" : analise && analise.status !== "tudo_emitido" ? "Lançar com pendência" : "Lançar venda"}
          </Botao>
        )}
        {/* 30/11: venda consolidada — mudar (inclusive gente que entra/sai) SEMPRE reconsolida (idempotente). */}
        {consolidada && (
          <Botao variante="primario" onClick={() => void executar("consolidar")} disabled={ocupado || analisando || carregando}
            title="Grava as mudanças e refaz o que a venda gera: viagem no Relacionamento e contas no Financeiro (parcela já paga não é refeita).">
            {salvando === "consolidar" ? "Salvando…" : "Salvar e atualizar Financeiro/Rel"}
          </Botao>
        )}
      </>}>
      {!guiada && <div className="mb-4"><Stepper steps={PASSOS} current={passo} /></div>}
      <input ref={arquivo} type="file" accept=".pdf,image/*" className="hidden" onChange={(e) => void usarVoucher(e.target.files?.[0])} />

      {carregando ? <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p> : <>
        {!ehCloser && !cancelada && (
          <div className="mb-3 max-w-sm"><CampoDataVenda valor={diaVenda} onValor={setDiaVenda} /></div>
        )}
        {(vendaId || estado !== "negociacao") && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: "var(--ink3)" }}>
            <Etiqueta tom={ESTADOS_VENDA[estado].tom}>{ESTADOS_VENDA[estado].rotulo}</Etiqueta>
            {estado === "negociacao" && <span>Ainda não ocupa vaga nem conta como venda.</span>}
            {estado === "reservada" && <span>{temExpedicaoNaVenda ? "A vaga está ocupada e já conta como venda." : "Já conta como venda."} Falta consolidar.</span>}
            {cancelada && <span>Venda cancelada: pra vender de novo, "Reabrir a venda".</span>}
          </div>
        )}
        {restaurado && (
          <div className="mb-3">
            <Aviso tom="ok">
              Voltei com o que você estava preenchendo ({restaurado.de === "aparelho" ? "guardado neste aparelho" : "guardado na venda"} em {horaBr(restaurado.em)}).{" "}
              <button type="button" className="underline font-semibold" onClick={descartarRascunho}>Descartar e usar o que está gravado</button>
            </Aviso>
          </div>
        )}
        {info && (
          <div className="mb-3">
            <Aviso tom={info.tom}>
              {info.t}
              {info.lista && info.lista.length > 0 && <ul className="list-disc pl-5 mt-1">{info.lista.map((a) => <li key={a}>{a}</li>)}</ul>}
            </Aviso>
          </div>
        )}
        {faltas && faltas.length > 0 && (
          <div className="mb-3">
            <Aviso tom="erro">
              <b>{faltasDe === "reservar" ? "Pra reservar a vaga, falta:" : "Pra consolidar, falta:"}</b>
              <ul className="list-disc pl-5 mt-1">
                {faltas.map((f) => (
                  <li key={f}>
                    {/* 04/12: cada falta leva ao campo certo (na tela completa). */}
                    <button type="button" className="text-left underline" onClick={() => corrigirNaTelaCompleta(f)}>{f}</button>
                  </li>
                ))}
              </ul>
            </Aviso>
          </div>
        )}

        {modo === null && <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>}

        {/* ══ 04/12 · ETAPA 1: PIX DE ENTRADA ══ */}
        {modo === "entrada" && (
          <div className="space-y-4">
            <GuiaEtapas atual={1} />
            {/* Quem comprou: só aparece quando falta (Rel/Ops com cliente novo, ou lead sem nome completo/contato). */}
            {pedirComprador && (
              <DadosDaPessoaNaVenda pessoa={pessoa} onMudar={setPessoa} travada={false} daFicha={daFicha} internacional={false} doContrato={null} />
            )}
            <section className="space-y-2.5">
              <TituloGuia n="A">O que o cliente comprou?</TituloGuia>
              {cartoesDoTipo}
            </section>
            {itens.length > 0 && (
              <section className="space-y-3">
                <TituloGuia n="B">{temExpedicaoNaVenda ? "Qual turma, qual preço e quem vai" : "Valor da venda"}</TituloGuia>
                {itens.map((i) => (i.tipo === "expedicao" ? (
                  <div key={i.k} className="rel-card p-4">
                    <BlocoExpedicao item={i} viajantes={viajantes[i.k] ?? []} expedicoes={expedicoes} carregandoExp={expedicoes === null}
                      nomeComprador={pessoa.nome} podeAbrirVaga={origem === "ops"} podeAjustarPreco={podeAjustarPreco}
                      vendaId={vendaId} compradorClienteId={pessoa.id || null} internacional={internacional}
                      onAtivos={(id, l) => setAtivosPorExp((m) => ({ ...m, [id]: l }))}
                      onItem={(p) => mudarItem(i.k, p)} onViajantes={(v) => mudarViajantesExp(i.k, v)} />
                  </div>
                ) : (
                  <div key={i.k} className="rel-card p-4 grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-3 items-end">
                    <Campo rotulo={`${TIPOS[i.tipo].emoji} ${rotuloDoItem(i)} — o que é`} dica={`Em branco, fica "${nomeSugerido(i)}".`}>
                      <Entrada value={i.nome} placeholder={TIPOS[i.tipo].exemploNome} onChange={(e) => mudarItem(i.k, { nome: e.target.value })} />
                    </Campo>
                    <Campo rotulo="Valor (R$) *">
                      <Entrada inputMode="decimal" placeholder="R$ 0,00" value={valores[i.k] ?? ""} onChange={(e) => setValores((v) => ({ ...v, [i.k]: e.target.value }))} />
                    </Campo>
                    {/* 23/12: custo → lucro e margem (obrigatório para consolidar) + custos detalhados */}
                    <div className="sm:col-span-2">
                      <CustoDoItem valor={lerValor(valores[i.k] ?? "")} custo={i.custo} obs={i.dados.custo_obs ?? ""}
                        onCusto={(c) => mudarItem(i.k, { custo: c })} onObs={(t) => mudarDado(i.k, "custo_obs", t)} />
                    </div>
                  </div>
                )))}
                {total > 0 && (
                  <p className="text-[14px] font-bold text-right" style={{ color: "var(--ink)" }}>Total da venda: <span style={{ color: "var(--rel-ink)" }}>{brl(total)}</span></p>
                )}
                {total > 0 && <ResumoCusto itens={comValores} />}
              </section>
            )}
            {itens.length > 0 && (
              <section className="rel-card p-4 space-y-3" style={{ borderColor: entradaLancada ? "var(--ok)" : "var(--rel)" }}>
                <TituloGuia n="C">{formaEntrada === "pix_entrada" ? "1º pagamento" : "1º pagamento · link do Mercado Pago"}</TituloGuia>
                {formaEntrada === "credito" && (
                  <>
                    <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
                      Pacote, aéreo, passeio e outros: o cliente paga pelo link do Mercado Pago (o mesmo do Card) e só depois a gente emite.
                      Cole o link: quando o cliente pagar, valor, parcelas, dia e taxa entram sozinhos.
                    </p>
                    <PagamentoDoLinkMp link={linkMpCard} lancado={/pagamento nº \d+/.test(linhaEntrada?.obs ?? "")}
                      onLancar={(sim, d) => {
                        const antes = taxaMpDaLinha(linhaEntrada?.obs);
                        const erroMp = aplicarMercadoPago(Math.round((sim.taxa - antes) * 100) / 100, sim, antes);
                        if (erroMp) return erroMp;
                        mudarEntrada({ valor: mostrarValor(sim.cobrar), parcelas: String(sim.parcelas), obs: textoPagamentoMp(d.id), data: d.data });
                        return null;
                      }}
                      onSalvarLink={negocio?.id ? async (url) => { await pagamentoLink(negocio.id, url, "Link Mercado Pago colado no lançamento"); setLinkMpCard(url); } : undefined} />
                  </>
                )}
                {formaEntrada === "pix_entrada" && <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Campo rotulo="Valor da entrada *">
                    <Entrada inputMode="decimal" placeholder="R$ 0,00" value={linhaEntrada?.valor ?? ""} onChange={(e) => mudarEntrada({ valor: e.target.value })} />
                  </Campo>
                  <Campo rotulo="Dia que caiu * (o Pix preenche sozinho)">
                    <Entrada type="date" value={linhaEntrada?.data ?? ""} onChange={(e) => mudarEntrada({ data: e.target.value })} />
                  </Campo>
                </div>
                <GerarPixVenda valor={valorEntrada} contexto={contextoPix} descricao="Pix de entrada"
                  onRecebido={(dia, v) => mudarEntrada({ ...(linhaEntrada?.data ? {} : { data: dia }), ...(valorEntrada > 0 ? {} : { valor: String(v).replace(".", ",") }) })} />
                </>}
                {total > 0 && valorEntrada > 0 && valorEntrada < total - 0.009 && (
                  <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Falta receber {brl(total - valorEntrada)} — isso você combina na etapa 3 (Lançar venda).</p>
                )}
                {!ehCloser && campoVendedor}
              </section>
            )}
          </div>
        )}

        {/* ══ 04/12 · ETAPA 3: CONSOLIDAR ══ */}
        {modo === "consolidar" && (
          <div className="space-y-4">
            <GuiaEtapas atual={3} />
            <section className="rel-card p-4">
              <TituloGuia n="A">A venda</TituloGuia>
              <ul className="space-y-1 mt-2">
                {comValores.map((i) => (
                  <li key={i.k} className="flex gap-2 text-[13.5px]" style={{ color: "var(--ink)" }}>
                    <span className="flex-1 min-w-0 truncate"><span aria-hidden>{TIPOS[i.tipo].emoji}</span> {i.nome.trim() || nomeSugerido(i)}</span>
                    <span>{brl(i.valor)}</span>
                  </li>
                ))}
                <li className="flex gap-2 text-[14px] font-bold pt-1 border-t" style={{ color: "var(--ink)", borderColor: "var(--line)" }}>
                  <span className="flex-1">Total</span><span>{brl(total)}</span>
                </li>
              </ul>
              <ResumoCusto itens={comValores} />
              {entradaLancada && (
                <p className="text-[12.5px] mt-1" style={{ color: "var(--ok)" }}>✓ Pix de entrada de {brl(valorEntrada)} lançado.</p>
              )}
            </section>
            <section className="rel-card p-4 space-y-3">
              <TituloGuia n="B">Como o cliente paga o resto?</TituloGuia>
              <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>
                O que falta já veio numa linha: escolha a forma, as parcelas e a data da 1ª. Precisa dividir (parte no Pix, parte no cartão)? Adicione outra linha.
              </p>
              {doContrato?.forma_pagamento && (
                <p className="text-[12.5px] rounded-lg px-3 py-2" style={{ background: "var(--rel-soft)", color: "var(--ink2)" }}>
                  <b>No contrato está:</b> {doContrato.forma_pagamento}
                </p>
              )}
              <PagamentoLinhas linhas={linhas} total={total} onLinhas={setLinhas} pessoas={pessoasDoPagamento()} pix={contextoPix} links={linksDaVenda} comprovantes={comprovantesDaVenda} onMercadoPago={aplicarMercadoPago} temExpedicao={temExpedicaoNaVenda} linkMp={linkMpCard} />
            </section>
            <section className="rel-card p-4 space-y-3">
              <TituloGuia n="C">Antes de consolidar</TituloGuia>
              {faltasAoVivo.length ? (
                <div>
                  <p className="text-[13px] font-semibold mb-1" style={{ color: "var(--err-ink)" }}>Ainda falta ({faltasAoVivo.length}) — clique pra resolver:</p>
                  <ul className="space-y-1">
                    {faltasAoVivo.map((f) => (
                      <li key={f}>
                        <button type="button" className="w-full text-left text-[13px] rounded-lg px-3 py-1.5 rel-linha" style={{ background: "var(--err-bg)", color: "var(--err-ink)" }}
                          onClick={() => corrigirNaTelaCompleta(f)}>✗ {f} <span className="underline font-semibold">resolver →</span></button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-[13.5px] font-semibold" style={{ color: "var(--ok)" }}>✓ Tudo preenchido{pagamentoBate ? " e o pagamento fecha com o total" : ""}. É só consolidar.</p>
              )}
              {campoRel}
              <Campo rotulo="Recado pro Financeiro (opcional)" dica="Ex.: parte no cartão da mãe, Pix do sinal já caiu.">
                <textarea className="rel-input" rows={2} value={obsFin} onChange={(e) => setObsFin(e.target.value)} />
              </Campo>
            </section>
          </div>
        )}

        {/* ── 1. Quem comprou + quem vai junto ── */}
        {modo === "completo" && passo === 0 && (
          <div className="space-y-4">
            {internacional && (
              <Aviso>Viagem <b>internacional</b>: o passaporte de cada um quem pede é o <b>Relacionamento</b>, depois da venda. Se você já tiver, pode preencher.</Aviso>
            )}
            <DadosDaPessoaNaVenda pessoa={pessoa} onMudar={setPessoa} travada={pessoaTravada} daFicha={daFicha} internacional={internacional}
              doContrato={doContrato} />
            <QuemViaja modo="pessoas" daFicha={acompsFicha} viajantes={outros} nomeComprador={pessoa.nome} dataViagem={dataViagem} totalVenda={total} onViajantes={mudarOutros}
              internacional={internacional} />
          </div>
        )}

        {/* ── 2. O que vendeu ── */}
        {modo === "completo" && passo === 1 && (
          <>
            <p className="text-[14px] mb-3" style={{ color: "var(--ink)" }}>
              <b>O que o cliente comprou?</b> <span style={{ color: "var(--ink2)" }}>Toque no que entrou na venda — pode ser mais de um.</span>
            </p>
            {cartoesDoTipo}
          </>
        )}

        {/* ── 3. Detalhes (com o voucher/IA aqui dentro) ── */}
        {modo === "completo" && passo === 2 && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 rel-card p-3">
              <span className="text-[13px] flex-1 min-w-[200px]" style={{ color: "var(--ink2)" }}>
                <b>Tem o voucher, bilhete ou reserva?</b> Mande o PDF ou a foto e a IA preenche os detalhes pra você conferir.
              </span>
              <Botao onClick={() => arquivo.current?.click()} disabled={lendoVoucher}>{lendoVoucher ? "Lendo o voucher…" : "📄 Preencher pelo voucher"}</Botao>
            </div>
            <p className="text-[13px]" style={{ color: "var(--ink2)" }}>
              Preencha o que você já sabe. Na <b>expedição</b>, escolha a data e o valor de cada pessoa; no resto, o que faltar o Relacionamento completa na emissão.
            </p>
            {itens.map((i) => {
              const tinfo = TIPOS[i.tipo];
              const [d1, d2] = datasDoTipo(i.tipo, "venda");
              const emitido = i.status && i.status !== "vendido";
              const mesmos = itens.filter((x) => x.tipo === i.tipo);
              return (
                <section key={i.k} className="rel-card p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <span className="text-[20px]" aria-hidden>{tinfo.emoji}</span>
                    <h3 className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>
                      {tinfo.rotulo}{mesmos.length > 1 ? ` ${mesmos.indexOf(i) + 1}` : ""}
                    </h3>
                    {emitido && <Etiqueta tom="rel">{i.status}</Etiqueta>}
                    {!emitido && <Botao variante="fantasma" onClick={() => {
                      // 30/11: item com dados pede confirmação (o que foi preenchido se perde).
                      const temDados = !!i.nome.trim() || Object.values(i.dados).some(Boolean) || !!(valores[i.k] ?? "").trim()
                        || (i.tipo === "expedicao" && (viajantes[i.k] ?? []).some((v) => !v.comprador || !!v.valor_contratado.trim()));
                      if (temDados && !window.confirm(`Tirar ${rotuloDoItem(i)} da venda? O que você preencheu nele se perde.`)) return;
                      setItens((l) => l.filter((x) => x.k !== i.k));
                    }}>Tirar</Botao>}
                  </div>
                  {i.tipo === "expedicao" ? (
                    <BlocoExpedicao item={i} viajantes={viajantes[i.k] ?? []} expedicoes={expedicoes} carregandoExp={expedicoes === null}
                      nomeComprador={pessoa.nome} podeAbrirVaga={origem === "ops"} podeAjustarPreco={podeAjustarPreco}
                      vendaId={vendaId} compradorClienteId={pessoa.id || null} internacional={internacional}
                      onAtivos={(id, l) => setAtivosPorExp((m) => ({ ...m, [id]: l }))}
                      onItem={(p) => mudarItem(i.k, p)} onViajantes={(v) => mudarViajantesExp(i.k, v)} />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <Campo rotulo="Nome do item" dica={`Em branco, fica "${nomeSugerido(i)}".`}>
                          <Entrada value={i.nome} placeholder={tinfo.exemploNome} onChange={(e) => mudarItem(i.k, { nome: e.target.value })} />
                        </Campo>
                      </div>
                      {d1 && <Campo rotulo={d1}><Entrada type="date" value={i.data_inicio} onChange={(e) => mudarItem(i.k, { data_inicio: e.target.value })} /></Campo>}
                      {d2 && <Campo rotulo={d2}><Entrada type="date" value={i.data_fim} onChange={(e) => mudarItem(i.k, { data_fim: e.target.value })} /></Campo>}
                      {camposDoTipo(i.tipo, "venda").filter((c) => !(i.tipo === "aereo" && c.chave === "voos")).map((c) => (
                        <CampoDoTipo key={c.chave} c={c} valor={i.dados[c.chave] ?? ""} onMudar={(v) => mudarDado(i.k, c.chave, v)} />
                      ))}
                      {/* 11/11: com aéreo, os trechos SÓ com código IATA (o texto livre "voos" saiu da tela). */}
                      {(i.tipo === "pacote" || i.tipo === "outro") && (
                        <label className="sm:col-span-2 flex items-center gap-2 text-[13px]" style={{ color: "var(--ink2)" }}>
                          <input type="checkbox" checked={precisaDeTrechos(i)} onChange={(e) => mudarDado(i.k, "aereo_incluso", e.target.checked ? "sim" : "")} />
                          <span><b>Inclui aéreo</b> (passagens) — aí os voos entram com o código IATA de cada aeroporto</span>
                        </label>
                      )}
                      {precisaDeTrechos(i) && (
                        <TrechosAereo dados={i.dados} dataIda={i.data_inicio} dataVolta={i.data_fim}
                          onDados={(d) => mudarItem(i.k, { dados: d })} />
                      )}
                      <Campo rotulo="Fornecedor / operadora (interno)" dica="Opcional. O cliente não vê.">
                        <Entrada value={i.fornecedor} onChange={(e) => mudarItem(i.k, { fornecedor: e.target.value })} />
                      </Campo>
                      {!emitido && i.tipo !== "concierge" && (
                        <EmissaoDoItem tipo={i.tipo} nome={i.nome} uso={i.data_inicio} dados={i.dados} regras={regrasEmissao}
                          onDados={(d) => mudarItem(i.k, { dados: d })} />
                      )}
                      {i.tipo === "pacote" && (
                        <div className="sm:col-span-2 flex flex-wrap items-center gap-2 text-[12.5px]" style={{ color: "var(--ink2)" }}>
                          <span>O pacote tem <b>trem-bala, ingresso ou passeio</b> que só emite depois? Lance separado pra ele entrar na emissão futura:</span>
                          {(["trem", "passeio"] as TipoItem[]).map((t) => (
                            <button key={t} type="button" className="font-semibold underline" style={{ color: "var(--rel-ink)" }}
                              onClick={() => setItens((l) => { const j = l.findIndex((x) => x.k === i.k); const c = [...l]; const n = itemVendaVazio(t); c.splice(j + 1, 0, { ...n, data_inicio: i.data_inicio, dados: t === "trem" ? n.dados : { ...n.dados, emite_depois: "sim" } }); return c; })}>
                              + {TIPOS[t].emoji} {TIPOS[t].rotulo}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {i.tipo !== "expedicao" && (
                    <button type="button" className="mt-3 text-[12.5px] font-semibold" style={{ color: "var(--rel-ink)" }}
                      onClick={() => setItens((l) => { const j = l.findIndex((x) => x.k === i.k); const c = [...l]; c.splice(j + 1, 0, itemVendaVazio(i.tipo)); return c; })}>
                      + Outro {tinfo.rotulo.toLowerCase()} nesta venda
                    </button>
                  )}
                </section>
              );
            })}
            {/* Venda sem expedição: o valor de cada pessoa (opcional) — quem vai se muda no passo 1. */}
            {pivo && (
              <QuemViaja modo="valores" viajantes={outros} nomeComprador={pessoa.nome} dataViagem={dataViagem} totalVenda={total} onViajantes={mudarOutros} />
            )}
          </div>
        )}

        {/* ── 4. Pagamento ── */}
        {modo === "completo" && passo === 3 && (
          <div className="space-y-4">
            <div className="rel-card p-4">
              <p className="text-[14px] font-bold mb-1" style={{ color: "var(--ink)" }}>Quanto o cliente pagou em cada item?</p>
              <p className="text-[12.5px] mb-3" style={{ color: "var(--ink3)" }}>Preço de venda em reais. Item "incluso" pode ficar 0. A expedição soma o valor de cada pessoa.</p>
              <ul className="space-y-2">
                {comValores.map((i) => (
                  <li key={i.k} className="grid grid-cols-[1fr_150px] sm:grid-cols-[1fr_180px_150px] gap-2 items-center">
                    <span className="text-[13.5px] min-w-0 truncate" style={{ color: "var(--ink)" }}>
                      <span aria-hidden>{TIPOS[i.tipo].emoji}</span> {i.nome.trim() || nomeSugerido(i)}
                    </span>
                    <span className="hidden sm:block text-[12px] truncate" style={{ color: "var(--ink3)" }}>{tipoVendaBitrix(i.tipo).nome}</span>
                    {i.tipo === "expedicao"
                      ? <span className="text-[13.5px] font-semibold text-right pr-2" style={{ color: "var(--ink)" }}>{brl(i.valor)}</span>
                      : <Entrada inputMode="decimal" aria-label={`Valor de ${i.nome || TIPOS[i.tipo].rotulo}`} placeholder="R$ 0,00"
                          value={valores[i.k] ?? ""} onChange={(e) => setValores((v) => ({ ...v, [i.k]: e.target.value }))} />}
                    {/* 23/12: custo → lucro e margem (obrigatório para consolidar) + custos detalhados */}
                    {i.tipo !== "expedicao" && (
                      <div className="col-span-full pl-6 pb-2">
                        <CustoDoItem valor={i.valor} custo={i.custo} obs={i.dados.custo_obs ?? ""}
                          onCusto={(c) => mudarItem(i.k, { custo: c })} onObs={(t) => mudarDado(i.k, "custo_obs", t)} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex items-center gap-2 mt-3 pt-3 border-t" style={{ borderColor: "var(--line)" }}>
                <span className="text-[14px] font-bold flex-1" style={{ color: "var(--ink)" }}>Total da venda</span>
                <span className="text-[18px] font-bold" style={{ color: total > 0 ? "var(--rel-ink)" : "var(--ink3)" }}>{brl(total)}</span>
              </div>
              <ResumoCusto itens={comValores} />
              {ehCloser && principal && total > 0 && (
                <p className="text-[12px] mt-1" style={{ color: "var(--ink3)" }}>No Dashboard/Bitrix entra como <b>{tipoVendaBitrix(principal.tipo).nome}</b> (o item de maior valor).</p>
              )}
            </div>

            <div className="rel-card p-4 space-y-3">
              <div>
                <p className="text-[14px] font-bold" style={{ color: "var(--ink)" }}>Como vai pagar?</p>
                <p className="text-[12.5px]" style={{ color: "var(--ink3)" }}>Uma linha pra cada forma (ex.: entrada no Pix + resto no cartão em 10x). A soma tem que dar o total pra consolidar.</p>
              </div>
              {/* 02/12: a forma de pagamento escrita no contrato, pra lançar nas linhas sem reabrir o contrato. */}
              {doContrato?.forma_pagamento && (
                <p className="text-[12.5px] rounded-lg px-3 py-2" style={{ background: "var(--rel-soft)", color: "var(--ink2)" }}>
                  <b>No contrato está:</b> {doContrato.forma_pagamento}
                </p>
              )}
              <PagamentoLinhas linhas={linhas} total={total} onLinhas={setLinhas} pessoas={pessoasDoPagamento()} pix={contextoPix} links={linksDaVenda} comprovantes={comprovantesDaVenda} onMercadoPago={aplicarMercadoPago} temExpedicao={temExpedicaoNaVenda} linkMp={linkMpCard} />
              <Campo rotulo="Observação para o Financeiro" dica="Ex.: boleto todo dia 10, parte no cartão da mãe, Pix do sinal já caiu.">
                <textarea className="rel-input" rows={2} value={obsFin} onChange={(e) => setObsFin(e.target.value)} />
              </Campo>
            </div>

            <div className="rel-card p-4 grid grid-cols-1 gap-3">
              <label className="flex items-center gap-2 text-[13.5px] font-semibold cursor-pointer" style={{ color: "var(--ink)" }}>
                <input type="checkbox" checked={especial} onChange={(e) => setEspecial(e.target.checked)} />
                Condição especial (ExpedAmigo, desconto, cortesia parcial…)
              </label>
              {especial && (
                <Campo rotulo="Qual condição? *"><Entrada value={especialObs} onChange={(e) => setEspecialObs(e.target.value)} placeholder="Ex.: ExpedAmigo — indicou a Ana, 5% off" /></Campo>
              )}
              {campoRel}
              {/* 30/11: Ops/Rel — quem vendeu (comissão) e, opcional, o cartão do closer desta venda. */}
              {!ehCloser && campoVendedor}
              {!ehCloser && (
                <Campo rotulo="Ligar a um cartão do closer (opcional)"
                  dica="Se este cliente tem um cartão aberto com um closer, ligue: a venda passa a contar nele (e no Bitrix dele) e não fica duplicada.">
                  {cartaoLigado ? (
                    <div className="flex flex-wrap items-center gap-2 text-[13px]" style={{ color: "var(--ink)" }}>
                      <Etiqueta tom="rel">Ligada</Etiqueta>
                      <span className="flex-1 min-w-0">{cartaoLigado.nome}{cartaoLigado.closer ? ` — closer ${cartaoLigado.closer}` : ""}</span>
                      {/* Venda já gravada com cartão: não desliga por aqui (o banco recusaria). */}
                      {!(vendaId && cartaoLigado.closer === null) && (
                        <Botao variante="fantasma" onClick={() => setCartaoLigado(null)}>Desligar</Botao>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Entrada value={buscaCartao} placeholder="Nome do cliente no cartão (mín. 3 letras)" onChange={(e) => setBuscaCartao(e.target.value)} />
                      {cartoesAchados && cartoesAchados.length === 0 && (
                        <p className="text-[12px]" style={{ color: "var(--ink3)" }}>Nenhum cartão aberto com esse nome (ou você não tem acesso aos cartões).</p>
                      )}
                      {cartoesAchados && cartoesAchados.length > 0 && (
                        <ul className="rounded-lg divide-y" style={{ border: "1px solid var(--line)", borderColor: "var(--line)" }}>
                          {cartoesAchados.map((c) => (
                            <li key={c.id}>
                              <button type="button" className="w-full text-left px-3 py-1.5 text-[13px] rel-linha" style={{ color: "var(--ink)" }}
                                onClick={() => { setCartaoLigado(c); setBuscaCartao(""); setCartoesAchados(null); }}>
                                {c.nome}{c.closer ? ` — ${c.closer}` : ""}{c.etapa ? ` · ${c.etapa.replace(/_/g, " ")}` : ""}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </Campo>
              )}
              <Campo rotulo="Observações pra quem vem depois" dica="Relacionamento e Operacional leem.">
                <textarea className="rel-input" rows={2} value={obs} onChange={(e) => setObs(e.target.value)} />
              </Campo>
            </div>

            <CampoPropostaVenda jaAnexadas={propostasJa} novos={propostasNovas} obrigatorio={false} onNovos={(f) => { setPropostasNovas(f); setErro(null); }} />
          </div>
        )}

        {/* ── 5. Análise ── */}
        {modo === "completo" && passo === PASSO_ANALISE && (
          <div className="space-y-3">
            {(problemasIata.length > 0 || avisosIata.length > 0) && (
              <Aviso tom={problemasIata.length ? "erro" : "aviso"}>
                <b>Aéreo — código IATA dos aeroportos:</b>{problemasIata.length ? " dá pra salvar e reservar, mas a venda só consolida com isso corrigido (passo Detalhes)." : ""}
                <ul className="list-disc pl-5 mt-1">{[...problemasIata, ...avisosIata].map((p) => <li key={p}>{p}</li>)}</ul>
              </Aviso>
            )}
            {analisando ? (
              <div className="rel-card p-6 text-center" role="status" aria-live="polite">
                <p className="text-[15px] font-bold" style={{ color: "var(--ink)" }}>Revisando a venda…</p>
                <p className="text-[13px] mt-1" style={{ color: "var(--ink3)" }}>Cruzando a proposta apresentada com o que já foi emitido e olhando os riscos. Leva alguns segundos.</p>
              </div>
            ) : analise ? (
              <>
                <ExtratoAnalise status={analise.status} base={analise.base} contagens={analise.contagens} linhas={analise.linhas} riscos={analise.riscos}
                  resumo={analise.resumo} proposta={analise.proposta} ia={analise.ia} />
                {analise.status !== "tudo_emitido" && (
                  <Aviso>
                    Dá pra seguir assim.{" "}
                    {origem === "rel"
                      ? <>A venda fica em <b>Vendas com pendência</b> com este extrato pra você emitir.</>
                      : <>Ao reservar ou consolidar, abre uma <b>solicitação pro Relacionamento</b> com {analise.contagens.falta ? <>as <b>{analise.contagens.falta}</b> emissão(ões) que faltam</> : "as divergências"} — e a venda fica com o status <b>{STATUS_ANALISE[analise.status]?.rotulo}</b> até tudo bater.</>}
                    {" "}Se algo está errado na venda, volte e corrija antes.
                  </Aviso>
                )}
              </>
            ) : erroAnalise ? <Aviso>{erroAnalise}</Aviso> : null}
            <BlocosDaVenda vendaId={vendaId} />
            <div className="rel-card p-3 text-[12.5px] space-y-1" style={{ color: "var(--ink2)" }}>
              <p><b>Salvar</b>: guarda tudo{estado === "negociacao" ? " — ainda não ocupa vaga nem conta como venda" : ""}.</p>
              {estado === "negociacao" && temExpedicaoNaVenda && <p><b>Pix de entrada</b> (expedição): lançou o Pix e salvou, a vaga fica reservada — o Operacional vê como vaga reservada —{ehCloser ? " e o valor já entra no Dashboard (Bitrix em Em emissão)" : ""}.</p>}
              {!consolidada && <p><b>Lançar venda</b>: só com tudo preenchido (pessoas com vínculo, itens, detalhes e pagamento que fecha com o total). Gera a viagem no Relacionamento e as contas no Financeiro.</p>}
              {consolidada && <p><b>Salvar e atualizar Financeiro/Rel</b>: grava o que mudou (inclusive quem entrou ou saiu) e refaz a viagem e as contas a receber.</p>}
            </div>
          </div>
        )}
        {erro && <div className="mt-4"><Aviso tom="erro">{erro}</Aviso></div>}
      </>}
    </Modal>
  );
}

// 07/12: o BotaoSubirVenda (Ops/Rel) mudou pra src/venda/PainelDaVenda.tsx — a venda nova
// cai no painel da venda (os mesmos 3 passos do closer), não fecha depois do passo 1.

/** 04/12: em que etapa a venda está (1 Pix de entrada · 2 Contrato · 3 Consolidar).
 *  07/12 (Bruno: "o mesmo processo pra todos"): Ops/Rel também têm o contrato (painel da venda). */
function GuiaEtapas({ atual }: { atual: 1 | 3 }) {
  const etapas = ["1º pagamento", "Contrato", "Lançar venda"];
  const idx = atual === 1 ? 0 : etapas.length - 1;
  return (
    <ol className="flex flex-wrap items-center gap-2 text-[12.5px]" aria-label="Etapas da venda">
      {etapas.map((e, i) => (
        <li key={e} className="flex items-center gap-2">
          <span className="rounded-full px-2.5 py-1 font-semibold"
            style={i === idx ? { background: "var(--rel)", color: "#fff" } : { background: "var(--card2)", color: "var(--ink3)" }}
            aria-current={i === idx ? "step" : undefined}>
            {i + 1}. {e}
          </span>
          {i < etapas.length - 1 && <span aria-hidden style={{ color: "var(--ink3)" }}>›</span>}
        </li>
      ))}
    </ol>
  );
}

function TituloGuia({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <h3 className="flex items-center gap-2 text-[15px] font-bold" style={{ color: "var(--ink)" }}>
      <span aria-hidden className="w-6 h-6 rounded-full flex items-center justify-center text-[12px]" style={{ background: "var(--rel-soft)", color: "var(--rel-ink)" }}>{n}</span>
      {children}
    </h3>
  );
}
