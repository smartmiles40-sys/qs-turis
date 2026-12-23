// src/rel/clientes/ClienteFicha.tsx
// -----------------------------------------------------------------------------
// A FICHA DO CLIENTE — o lugar da pessoa no Relacionamento e no Operações
// (cadastro único, 0172/0173/0213).
//
// Redesenho de 29/10 (docs/ref/qs-redesign-ficha-solicitacoes.md, seção 3):
//   breadcrumb → cabeçalho (nome limpo + tags, chips, alertas, ações + "Mais
//   ações") → indicadores → duas colunas: [Pronta para embarcar? + abas] e a
//   lateral (Contato, Pessoas ligadas, Origem, LGPD, Observações).
// A aba ativa vai pra URL: #rel/cliente/<id>?aba=documentos (src/lib/hashQuery).
//
// Onde foi parar cada ação da ficha antiga (nenhuma sumiu):
//   Registrar contato ........ botão primário do cabeçalho (e aba Atendimento)
//   Pedir a outro setor ...... botão do cabeçalho (e estado vazio de Atendimento)
//   WhatsApp (abrir/mandar) .. botão do cabeçalho; Contato da lateral (wa.me/ligar); aba Atendimento
//   + Oportunidade de venda .. Mais ações › Vendas
//   Subir venda .............. Mais ações › Vendas
//   Pedir pagamento .......... Mais ações › Financeiro
//   Enviar ao Financeiro ..... Mais ações › Financeiro
//   Abrir chamado ............ Mais ações › Atendimento (e na lista de chamados)
//   Editar / Completar ....... Mais ações › Cadastro, "Preencher agora", "Registrar aceite" (LGPD)
//   + Adicionar familiar ..... Pessoas ligadas (lateral) e Mais ações › Cadastro
//   Endereço e quem viaja junto  card Endereço (Visão geral) e Pessoas ligadas › Quem viaja junto
//   Desarquivar / abrir a ficha que ficou  avisos no topo (iguais)
//   Divergências ficha × expedição  FilaDivergencias, logo abaixo dos indicadores (igual)
//   Status no Financeiro e Solicitações do cliente  aba Atendimento
//   De onde veio e onde aparece (0151)  Origem (lateral) + aba Histórico
//   Histórico da ficha ....... aba Histórico (linha do tempo completa)
//
// 30/10 — FICHA COMPLETA (Bruno: "TUDO que o cliente já passou, pra não pedir de
// novo"; inventário em docs/INVENTARIO-FICHA.md). Abas novas:
//   Contratos ....... todos, de qualquer origem (ficha/AbaContratos, 0228)
//   Saúde ........... declarado + laudos + RECEITAS com histórico (ficha/AbaSaude);
//                     a tela solta "Receitas" saiu do menu de Ops
//   Preferências .... emergência, alimentação, camiseta, voo… (ficha/AbaPreferencias)
//   Documentos ...... + todos os passaportes com o alerta de 6 meses (ficha/Passaportes)
//   Histórico ....... + idas, contratos, laudos, receitas, itens de venda
// e o modo "Preencher por telefone" (ficha/PreencherPorTelefone): salva campo a
// campo, auditado, com "Ficha X% completa · falta: …".
// -----------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import {
  carregarCliente, carregarFamilia, carregarHistorico, CANAIS_CONTATO, REGRAS_PADRAO, carregarRegras,
  listarContatos, metricaDoCliente, moeda, carregarLigacoes, formatarData,
  type LigacoesCliente, type Auditoria, type Cliente, type Contato, type Metrica, type RegrasCategorias,
} from "../lib/clientes";
import { linkBitrix, type Viagem } from "../lib/viagens";
import ViagensComAGente from "./ViagensComAGente";
import ArquivosDoCliente from "./ArquivosDoCliente";
import ContatoModal from "./ContatoModal";
import { categoriasDe } from "./KpisClientes";
import { Aviso, Botao, Etiqueta, Modal } from "../ui";
import ClienteForm from "./ClienteForm";
import PainelDaVenda from "@/venda/PainelDaVenda";
import { ListaPropostasAnexadas } from "@/venda/PropostasAnexadas";
import type { ResultadoPreVenda } from "@/closer/vendaItens";
import ModeloModal from "../atendimento/ModeloModal";
import DocumentosPainel from "../viagens/DocumentosPainel";
import ExpedicoesDaFicha, { type AbrirExpedicao, type EstadoIdas } from "./ExpedicoesDaFicha";
import ArquivosDasExpedicoes from "./ArquivosDasExpedicoes";
import LigacoesDoCliente from "./LigacoesDoCliente";
import FilaDivergencias from "@/clientes/FilaDivergencias";
import { idasDaFicha } from "@/clientes/cadastroUnico";
import { detalharIdas, faltaCadastroUnico, type IdaDetalhada } from "@/clientes/idasDetalhe";
import ChamadosDoCliente from "../chamados/ChamadosDoCliente";
import ChamadoModal from "../chamados/ChamadoModal";
import NovaOportunidade from "../vendas/NovaOportunidade";
import { EnviarFinanceiroModal, StatusNoFinanceiro } from "../../fin/EnviarFinanceiro";
import { HistoricoDeSolicitacoes } from "@/solicitacoes/PedirOutroSetor";
import NovaSolicitacao from "@/solicitacoes/NovaSolicitacao";
import { solicitacoesDe, type Solicitacao } from "@/solicitacoes/lib";
import { conversaPorTelefone, conversasDoCliente, duracao, horaCurta, type Conversa } from "../lib/whatsapp";
import ComprasDoCliente from "@/clientes/ComprasDoCliente";
import ExpedAmigoDoCliente from "@/clientes/ExpedAmigoDoCliente";
import AcessoAppDoPassageiro from "@/expedicoes/acessoApp/AcessoAppDoPassageiro";
import CadastroPessoa from "@/clientes/cadastro/CadastroPessoa";
import { lerPessoa, type Pessoa } from "@/clientes/cadastro";
import { nivelFidelidade } from "@/expedicoes/lib/fidelidade";
import { todasDoCliente } from "./viagensCliente";
import {
  Avatar, Btn, Card, EmptyState, FilterPill, Menu, StatCard, StatusChip, Timeline, parseClientName, type MenuGrupo,
} from "@/components/ui";
import { Icon } from "@/components/ui/icons";
import { gravarParamNoHash, lerParamDoHash } from "@/lib/hashQuery";
import ProntaParaEmbarcar from "./ficha/ProntaParaEmbarcar";
import VisaoGeral, { resumoEndereco } from "./ficha/VisaoGeral";
import LateralFicha from "./ficha/LateralFicha";
import { linhaDoTempo, proximaViagem, statusDaViagem, trilha, voltaParaAlerta } from "./ficha/dados";
import { ITENS_PEDIVEIS, pedirItem } from "./ficha/pedirACliente";
import AbaContratos, { type EstadoContratos } from "./ficha/AbaContratos";
import AbaSaude, { type EstadoLaudos } from "./ficha/AbaSaude";
import AbaPreferencias from "./ficha/AbaPreferencias";
import Passaportes from "./ficha/Passaportes";
import PreencherPorTelefone from "./ficha/PreencherPorTelefone";
import DocumentosViagem, { type EstadoDocsViagem } from "./ficha/DocumentosViagem";
import {
  auditoriaDasIdas, completudeProximaViagem, contratosDoCliente, decisoesDaPessoa, documentosDeViagem, estadoDoPerfil, eventosDaFichaCompleta,
  eventosDoHistoricoExtra, idasCompletas, laudosDoCliente, passaportesAntigosDaFicha, perfilEfetivo, uploadsDaPessoa,
  vendaItensDoCliente, ROTULO_PERFIL, type AuditoriaIda, type CampoPerfil, type DecisaoInscricao, type EstadoPerfil, type IdaCompleta,
  type UploadFicha, type VendaItemFicha,
} from "./ficha/fontes";
import type { PassaporteAntigo } from "./ficha/regras";
import ContextoDoComercial from "@/clientes/ContextoDoComercial";
import { linhaDoTempoDaPessoa } from "@/clientes/visaoCruzada";
import { eventosDaPessoa, type LinhaPessoa } from "@/clientes/visaoCruzadaRegras";
import { useQsAuth } from "@/contexts/QsAuthContext";
import AbrirVenda from "@/venda/AbrirVenda";
import IndicacoesDoCliente from "@/indicacao/IndicacoesDoCliente";
import { codigoDaVenda } from "@/venda/codigoVenda";
import { ROTULO_ESTADO, ROTULO_ORIGEM, TOM_ESTADO, podeSubirVendaRelOps, vendasDoCliente, type VendaDoCliente } from "@/venda/apiExtra";
import "./ficha/ficha.css";

// 23/10 (cadastro único): a ficha é O lugar da pessoa — tudo que estava espalhado
// (Clube de viajantes, Clientes & compras, Acessos ExpedAmigo, passageiro) virou aba.
type Aba = "geral" | "viagens" | "compras" | "documentos" | "contratos" | "saude" | "preferencias" | "expedamigo" | "atendimento" | "comercial" | "historico";
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: "geral", rotulo: "Visão geral" },
  { id: "viagens", rotulo: "Viagens" },
  { id: "compras", rotulo: "Compras" },
  { id: "documentos", rotulo: "Documentos" },
  // 30/10 (ficha completa): todos os contratos, a saúde (com laudos e receitas) e os dados de viagem
  { id: "contratos", rotulo: "Contratos" },
  { id: "saude", rotulo: "Saúde" },
  { id: "preferencias", rotulo: "Preferências" },
  { id: "expedamigo", rotulo: "ExpedAmigo" },
  // Atendimento: WhatsApp/contatos/chamados só pro Relacionamento (0173); as
  // solicitações e o status no Financeiro, pros dois setores.
  { id: "atendimento", rotulo: "Atendimento" },
  // 03/12 (Bruno: "o processo é um só"): tudo o que o SDR e o closer anotaram, só leitura (0460).
  { id: "comercial", rotulo: "Comercial" },
  // 0213: Operações também edita a ficha — e vê o histórico de quem mudou o quê.
  { id: "historico", rotulo: "Histórico" },
];
const quandoCurto = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const ehAba = (x: string | null): x is Aba => !!x && ABAS.some((a) => a.id === x);
/** Link antigo (?aba=resumo) cai na Visão geral. */
const abaDaUrl = (): Aba => { const a = lerParamDoHash("aba"); return a === "resumo" ? "geral" : ehAba(a) ? a : "geral"; };

// Nomes amigáveis dos campos, pro histórico ler como gente.
const CAMPOS: Record<string, string> = {
  nome: "nome", cpf: "CPF", passaporte: "passaporte", passaporte_validade: "validade do passaporte",
  nascimento: "nascimento", telefone: "telefone", email: "e-mail", titular_id: "família",
  parentesco: "parentesco", bitrix_contato_id: "ID do Bitrix", observacoes: "observações",
  lgpd_consentimento_em: "consentimento LGPD", mesclado_em_id: "junção",
  endereco_cep: "CEP", endereco_rua: "rua", endereco_numero: "número", endereco_complemento: "complemento",
  endereco_bairro: "bairro", endereco_cidade: "cidade", endereco_estado: "UF",
};

/** 0228: o que mudou dentro de rel_clientes.perfil (dados de viagem/saúde). */
function mudancasPerfil(antes: unknown, depois: unknown): string[] {
  const a = (antes && typeof antes === "object" ? antes : {}) as Record<string, unknown>;
  const d = (depois && typeof depois === "object" ? depois : {}) as Record<string, unknown>;
  return (Object.keys(ROTULO_PERFIL) as CampoPerfil[])
    .filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(d[k] ?? null))
    .map((k) => ROTULO_PERFIL[k].toLowerCase());
}

function mudancas(a: Auditoria): string {
  if (a.acao === "INSERT") return "criou a ficha";
  if (a.acao === "JUNTAR") return `juntou a ficha repetida de ${(a.antes?.nome as string) ?? "outra pessoa"} nesta`;
  if (a.acao === "DELETE") return "apagou a ficha";
  const antes = a.antes ?? {};
  const depois = a.depois ?? {};
  const campos = Object.keys(CAMPOS).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(depois[k]));
  const perfil = mudancasPerfil(antes.perfil, depois.perfil);
  if (!campos.length && !perfil.length) return "salvou sem mudanças";
  if (campos.includes("mesclado_em_id")) return "juntou esta ficha a outra";
  return `alterou ${[...campos.map((k) => CAMPOS[k]), ...perfil].join(", ")}`;
}

function Secao({ titulo, acao, children }: { titulo: string; acao?: ReactNode; children: ReactNode }) {
  return <Card title={titulo} action={acao}>{children}</Card>;
}

/** Receitas (0223) ainda a enviar — contador da aba Saúde. */
const receitasAbertas = (idas: IdaCompleta[]) => idas.filter((i) => i.receita_pendente && !i.receita_enviada_em
  && (i.expedicao?.data_embarque ?? "9999") >= new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" })).length;

const dataBR = (d: string | null | undefined) => (d ? new Date(d).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "");

export default function ClienteFicha({ id, onAbrir, onVoltar, onAbrirConversa, onAbrirViagem, onAbrirExpedicao, setor = "relacionamento" }: {
  id: string; onAbrir: (id: string) => void; onVoltar: () => void; onAbrirConversa?: (conversaId: string) => void;
  /** Sem ela (Operações sem acesso ao Rel), as viagens aparecem mas não abrem. */
  onAbrirViagem?: (viagemId: string) => void;
  /** Quem está vendo: Operações não vê WhatsApp/contatos/chamados do Relacionamento (0173). */
  setor?: "relacionamento" | "operacional";
  /** Cadastro único (0172): abre a expedição/passageiro no módulo de Expedições. */
  onAbrirExpedicao?: AbrirExpedicao;
}) {
  const [c, setC] = useState<Cliente | null>(null);
  const { currentUser } = useQsAuth();
  // 30/11: o banco (venda_subir) recusa quem não é do Rel/Ops/gestão — nem mostra o botão.
  const podeVender = podeSubirVendaRelOps(currentUser);
  const [abrindoVenda, setAbrindoVenda] = useState<string | null>(null);
  const [aba, setAbaEstado] = useState<Aba>(abaDaUrl);
  const ehRel = setor === "relacionamento";
  const [titular, setTitular] = useState<Cliente | null>(null);
  const [familia, setFamilia] = useState<Cliente[]>([]);
  const [historico, setHistorico] = useState<Auditoria[]>([]);
  const [usuarios, setUsuarios] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [novoFamiliar, setNovoFamiliar] = useState(false);
  const [viajaJunto, setViajaJunto] = useState(false);
  const [conversas, setConversas] = useState<Conversa[]>([]);
  const [mandarModelo, setMandarModelo] = useState(false);
  const [novoChamado, setNovoChamado] = useState(false);
  // Financeiro (0127): mandar o cliente pra lá e acompanhar o status.
  const [enviarFin, setEnviarFin] = useState(false);
  const [pedirSetor, setPedirSetor] = useState<null | "geral" | "pagamento">(null);
  const [oportunidade, setOportunidade] = useState(false);
  const [subirVenda, setSubirVenda] = useState(false);
  const [avisoVenda, setAvisoVenda] = useState<ResultadoPreVenda | null>(null);
  const [versaoAnexos, setVersaoAnexos] = useState(0); // 0295: recarrega as propostas anexadas
  const [sinalPedidos, setSinalPedidos] = useState(0);
  const [sinalFin, setSinalFin] = useState(0);
  const [versaoChamados, setVersaoChamados] = useState(0);
  const [metrica, setMetrica] = useState<Metrica | null>(null);
  const [erroMetrica, setErroMetrica] = useState<string | null>(null);
  const [regras, setRegras] = useState<RegrasCategorias>(REGRAS_PADRAO);
  const [contatos, setContatos] = useState<Contato[]>([]);
  const [novoContato, setNovoContato] = useState(false);
  // 0151: o que mais está ligado a esta pessoa (lead, grupos, Financeiro…).
  const [ligacoes, setLigacoes] = useState<LigacoesCliente | null>(null);
  // 0172 (cadastro único): as idas da pessoa nas expedições, ao vivo. ativo=false = 0172 ainda não aplicada.
  const [estadoIdas, setEstadoIdas] = useState<EstadoIdas | null>(null);
  // cópias de 13/10 (rel_documentos) cujo arquivo original aparece em "Arquivos das expedições"
  const [copiasEscondidas, setCopiasEscondidas] = useState<Set<string>>(new Set());
  // 0213: endereço + quem viaja junto (undefined = carregando; null = cadastro único fora do ar)
  const [pessoa, setPessoa] = useState<Pessoa | null | undefined>(undefined);
  const [viagensRel, setViagensRel] = useState<Viagem[]>([]);
  const [solicitacoes, setSolicitacoes] = useState<Solicitacao[]>([]);
  const [detalheProx, setDetalheProx] = useState<IdaDetalhada | null>(null);
  const [pedidos, setPedidos] = useState<Record<string, "pedindo" | "pedido" | undefined>>({});
  const [erroPedido, setErroPedido] = useState<string | null>(null);
  // 30/10 (ficha completa)
  // undefined = carregando (o "Preencher por telefone" só abre depois que idas, perfil e pessoa chegam)
  const [idasCE, setIdasCE] = useState<IdaCompleta[] | undefined>(undefined);
  const [erroIdasC, setErroIdasC] = useState<string | null>(null);
  const [perfilE, setPerfilE] = useState<EstadoPerfil | undefined>(undefined);
  const [docsViagem, setDocsViagem] = useState<EstadoDocsViagem | null>(null);
  const [passAntigos, setPassAntigos] = useState<PassaporteAntigo[] | null>(null);
  const [auditIdas, setAuditIdas] = useState<{ lista: AuditoriaIda[]; temMais: boolean }>({ lista: [], temMais: false });
  const [uploads, setUploads] = useState<UploadFicha[]>([]);
  const [decisoes, setDecisoes] = useState<DecisaoInscricao[]>([]);
  // "Carregar mais" do Histórico: quantas linhas de cada auditoria (ficha e idas) puxar
  const [limHist, setLimHist] = useState(200);
  const limHistRef = useRef(limHist);
  limHistRef.current = limHist;
  const [contratos, setContratos] = useState<EstadoContratos | null>(null);
  const [laudos, setLaudos] = useState<EstadoLaudos | null>(null);
  const [vendaItens, setVendaItens] = useState<VendaItemFicha[]>([]);
  const [telefone, setTelefone] = useState(false);
  // Visão cruzada (0383): o que o Comercial fez com a pessoa entra na linha do tempo. [] = RPC ausente → linha antiga.
  const [linhaPessoa, setLinhaPessoa] = useState<LinhaPessoa[]>([]);

  const setAba = useCallback((a: Aba) => {
    setAbaEstado(a);
    gravarParamNoHash("aba", a === "geral" ? null : a);
  }, []);

  const carregar = useCallback(async () => {
    try {
      const cli = await carregarCliente(id);
      if (!cli) { setErro("Ficha não encontrada."); return; }
      setC(cli);
      setErro(null);
      const idTitular = cli.titular_id ?? cli.id;
      if (setor === "relacionamento") conversasDoCliente(cli.id).then(setConversas).catch(() => setConversas([]));
      setErroMetrica(null);
      metricaDoCliente(cli.id).then(setMetrica)
        .catch((e) => { setMetrica(null); setErroMetrica(e instanceof Error ? e.message : "erro desconhecido"); });
      listarContatos(cli.id).then(setContatos).catch(() => setContatos([]));
      carregarLigacoes(cli.id).then(setLigacoes).catch(() => setLigacoes(null));
      linhaDoTempoDaPessoa(cli.id, 300).then((l) => setLinhaPessoa(l ?? [])).catch(() => setLinhaPessoa([]));
      lerPessoa(cli.id).then((p) => setPessoa(p)).catch(() => setPessoa(null)); // CadastroInativo ou erro: o card avisa
      todasDoCliente(cli.id).then(setViagensRel).catch(() => setViagensRel([]));
      // 30/10 (ficha completa): idas com tudo → contratos; perfil de viagem (0228); laudos; itens de venda
      idasCompletas(cli.id)
        .then((ic) => {
          setIdasCE(ic); setErroIdasC(null);
          contratosDoCliente(cli.id, ic).then(setContratos)
            .catch((e) => setContratos({ lista: [], rpcAtiva: true, erro: e instanceof Error ? e.message : "erro" }));
          const ids = ic.map((i) => i.id);
          auditoriaDasIdas(ids, limHistRef.current).then(setAuditIdas).catch(() => setAuditIdas({ lista: [], temMais: false }));
          uploadsDaPessoa(cli.id, ids).then(setUploads).catch(() => setUploads([]));
        })
        .catch((e) => {
          setIdasCE((x) => x ?? []); setErroIdasC(e instanceof Error ? e.message : (e as { message?: string })?.message ?? "erro desconhecido");
          setContratos({ lista: [], rpcAtiva: true, erro: "as viagens não carregaram" });
        });
      estadoDoPerfil(cli.id).then(setPerfilE);
      documentosDeViagem(cli.id).then(setDocsViagem).catch((e) => setDocsViagem({ ativo: true, lista: [], erro: e instanceof Error ? e.message : "erro" }));
      passaportesAntigosDaFicha(cli.id).then(setPassAntigos).catch(() => setPassAntigos([]));
      decisoesDaPessoa(cli.cpf).then(setDecisoes).catch(() => setDecisoes([]));
      laudosDoCliente(cli.id).then(setLaudos).catch(() => setLaudos({ ativo: true, lista: [], erro: "não carregou" }));
      vendaItensDoCliente(cli.id).then(setVendaItens).catch(() => setVendaItens([]));
      idasDaFicha(cli.id)
        .then((idas) => setEstadoIdas({ ativo: true, idas }))
        .catch((e) => setEstadoIdas(faltaCadastroUnico(e)
          ? { ativo: false, idas: [] }
          : { ativo: true, idas: [], erro: e instanceof Error ? e.message : (e as { message?: string })?.message ?? "erro desconhecido" }));
      const [tit, fam, hist] = await Promise.all([
        cli.titular_id ? carregarCliente(cli.titular_id) : Promise.resolve(null),
        carregarFamilia(idTitular),
        carregarHistorico(cli.id, limHistRef.current),
      ]);
      setTitular(tit);
      setFamilia(fam.filter((m) => m.id !== cli.id));
      setHistorico(hist);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não consegui abrir a ficha.");
    }
  }, [id, setor]);

  useEffect(() => { setC(null); void carregar(); }, [carregar]);

  // Solicitações sobre a pessoa (indicador + linha do tempo); recarrega quando alguém pede algo.
  useEffect(() => {
    solicitacoesDe({ clienteId: id }, 300).then(setSolicitacoes).catch(() => setSolicitacoes([]));
  }, [id, sinalPedidos]);

  // Voltar/avançar do navegador com outra ?aba= na mesma ficha.
  useEffect(() => {
    const onHash = () => setAbaEstado(abaDaUrl());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // a seção Documentos recarrega quando "pessoas" muda: só muda se mudar nome/id
  const pessoasDoc = useMemo(() => (c ? [{ id: c.id, nome: c.nome }] : []), [c?.id, c?.nome]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { carregarRegras().then((r) => setRegras(r.regras)).catch(() => undefined); }, []);

  useEffect(() => {
    supabase.from("qs_users").select("id, name").then(({ data }) => {
      setUsuarios(Object.fromEntries((data ?? []).map((u: { id: string; name: string }) => [u.id, u.name])));
    });
  }, []);

  const idas = estadoIdas?.idas ?? [];
  const proxima = useMemo(() => proximaViagem(idas, viagensRel), [idas, viagensRel]);

  // Prontidão (regras do Operações) só da ida da próxima viagem: Contrato, Pagamento, Aéreo, Seguro…
  const idProxIda = proxima?.idaExp?.id ?? null;
  useEffect(() => {
    if (!proxima?.idaExp) { setDetalheProx(null); return; }
    let vivo = true;
    detalharIdas([proxima.idaExp]).then((d) => { if (vivo) setDetalheProx(d[0] ?? null); }).catch(() => { if (vivo) setDetalheProx(null); });
    return () => { vivo = false; };
  }, [idProxIda]); // eslint-disable-line react-hooks/exhaustive-deps

  const idasC = useMemo(() => idasCE ?? [], [idasCE]);
  const perfil = perfilE?.estado === "ok" ? perfilE.perfil : null;
  const extras = useMemo(() => [
    ...eventosDaFichaCompleta({ idas: idasC, contratos: contratos?.lista ?? [], laudos: laudos?.lista ?? [], vendaItens, usuarios }),
    ...eventosDoHistoricoExtra({ idas: idasC, auditoria: auditIdas.lista, uploads, decisoes, usuarios }),
    // 0383: só os tipos que a ficha ainda não monta sozinha (WhatsApp/ligações/notas/tarefas do Comercial, eventos…)
    ...eventosDaPessoa(linhaPessoa, quandoCurto),
  ], [idasC, contratos, laudos, vendaItens, usuarios, auditIdas, uploads, decisoes, linhaPessoa]);
  const timeline = useMemo(() => linhaDoTempo({ historico, mudancas, usuarios, contatos, solicitacoes, ligacoes, viagens: viagensRel, extras }),
    [historico, usuarios, contatos, solicitacoes, ligacoes, viagensRel, extras]);
  const pe = useMemo(() => perfilEfetivo(perfil, idasC), [perfil, idasC]);
  const voltaRef = useMemo(() => voltaParaAlerta(estadoIdas?.idas ?? [], viagensRel), [estadoIdas, viagensRel]);

  /** "Carregar mais" do Histórico: puxa mais auditoria da ficha e das idas. */
  async function carregarMaisHistorico() {
    const novo = limHist + 300;
    setLimHist(novo);
    const [hist, aud] = await Promise.all([carregarHistorico(id, novo), auditoriaDasIdas(idasC.map((i) => i.id), novo)]);
    setHistorico(hist); setAuditIdas(aud);
  }
  const recarregarPerfil = () => { setPerfilE(undefined); void estadoDoPerfil(id).then(setPerfilE); };

  if (erro) return <div className="fc"><Aviso tom="erro">{erro}</Aviso></div>;
  if (!c) return (
    <div className="fc" aria-busy="true" aria-label="Carregando a ficha">
      <div className="qs-card2" style={{ display: "flex", gap: 16, alignItems: "center" }}>
        <span className="fc-esq" style={{ width: 56, height: 56, borderRadius: "50%" }} />
        <span style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8 }}>
          <span className="fc-esq" style={{ height: 18, width: "45%" }} />
          <span className="fc-esq" style={{ height: 12, width: "30%" }} />
        </span>
      </div>
      <div className="qs-stats">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="qs-stat fc-esq" style={{ height: 88 }} />)}</div>
    </div>
  );

  const { name: nome, tags } = parseClientName(c.nome);
  const bloqueado = !!c.mesclado_em_id;
  const ehTitular = !c.titular_id;
  const fone = c.telefone ?? "";
  const semFoto: boolean | null = metrica ? metrica.faltando.includes("doc_passaporte") : null;
  // 30/10 (revisão): UM cálculo de completude — card "Cadastro", checklist, faixa e telefone usam o mesmo
  // (passaporte vencido / fora dos 6 meses não conta como ok; foto do passaporte = "pedir à cliente")
  const compViagem = completudeProximaViagem(c, pessoa ?? null, pe, semFoto, voltaRef);
  const nFaltando = compViagem.falta.length;
  const pct = compViagem.pct;
  const itemValidade = compViagem.itens.find((i) => i.chave === "passaporte_validade");
  // o "Preencher por telefone" só abre com tudo carregado (senão fotografa a ficha pela metade)
  const prontoTelefone = pessoa !== undefined && perfilE !== undefined && idasCE !== undefined;
  const abrirTelefone = () => { if (prontoTelefone) setTelefone(true); };
  const nExpedicoes = idas.filter((i) => i.status_reserva !== "Cancelado" && i.status_reserva !== "Lead").length;
  const cats = categoriasDe(regras);
  const cat = metrica && metrica.categoria !== "sem_categoria" ? cats.find((x) => x.id === metrica.categoria) : null;
  const leadDesde = [...(ligacoes?.leads ?? [])].map((l) => l.criado_em).sort()[0] ?? null;
  const abertas = solicitacoes.filter((s) => s.aberta);
  const atrasadas = abertas.filter((s) => s.vencida).length;
  const endereco = resumoEndereco(pessoa ?? null);
  const status = statusDaViagem(proxima, detalheProx, nFaltando, ligacoes);
  const etapas = trilha(proxima, status, detalheProx);
  const nCompras = (metrica?.viagens_compradas ?? 0) + (metrica?.compras_avulsas ?? 0);
  const nViagens = idas.length + viagensRel.length;
  const nuncaContato = metrica ? metrica.ultimo_contato_em == null : false;

  // 16/11 (Bruno): WhatsApp na ficha abre a CONVERSA no QS (mesmo com a janela
  // de 24h fechada — lá dentro tem o "Mandar modelo"). A tela de modelo só abre
  // quando o cliente nunca conversou com a gente por esse número.
  const abrirWhatsApp = async () => {
    if (ehRel) {
      const doRel = conversas.filter((x) => x.setor !== "financeiro");
      const cv = doRel.find((x) => x.janela_aberta) ?? doRel[0] ?? (fone ? await conversaPorTelefone(fone).catch(() => null) : null);
      if (cv && onAbrirConversa) onAbrirConversa(cv.id);
      else if (fone) setMandarModelo(true);
      return;
    }
    if (fone) window.open(`https://wa.me/${fone.replace(/\D/g, "").length <= 11 ? "55" : ""}${fone.replace(/\D/g, "")}`, "_blank", "noopener");
  };

  async function pedir(chave: string) {
    const item = ITENS_PEDIVEIS[chave];
    if (!item || !c) return;
    setErroPedido(null);
    setPedidos((p) => ({ ...p, [chave]: "pedindo" }));
    try {
      await pedirItem({ clienteId: c.id, nome, deSetor: setor, item });
      setPedidos((p) => ({ ...p, [chave]: "pedido" }));
      setSinalPedidos((n) => n + 1);
    } catch (e) {
      setPedidos((p) => ({ ...p, [chave]: undefined }));
      setErroPedido(e instanceof Error ? e.message : "Não consegui criar o pedido.");
    }
  }
  const estadoPedido = (chave: string): "nao" | "pedindo" | "pedido" => pedidos[chave] ?? "nao";

  const menu: MenuGrupo[] = [
    { titulo: "Vendas", itens: [
      ...(ehRel ? [{ rotulo: "Nova oportunidade de venda", onClick: () => setOportunidade(true) }] : []),
      ...(podeVender ? [{ rotulo: "Subir venda", onClick: () => { setAvisoVenda(null); setSubirVenda(true); } }] : []),
    ] },
    { titulo: "Financeiro", itens: [
      { rotulo: "Pedir pagamento", onClick: () => setPedirSetor("pagamento") },
      ...(ehRel ? [{ rotulo: "Enviar ao Financeiro", onClick: () => setEnviarFin(true) }] : []),
    ] },
    { titulo: "Atendimento", itens: ehRel ? [{ rotulo: "Abrir chamado", onClick: () => setNovoChamado(true) }] : [] },
    { titulo: "Cadastro", itens: [
      { rotulo: "Editar ficha", onClick: () => setEditando(true) },
      ...(ehTitular ? [{ rotulo: "Adicionar familiar", onClick: () => setNovoFamiliar(true) }] : []),
    ] },
  ];

  // Documentos da aba: slots (faltando = borda tracejada) + o painel de sempre embaixo.
  const slots: { chave: string; rotulo: string; sub: string; ok: boolean }[] = [
    { chave: "doc_passaporte", rotulo: "Foto do passaporte", ok: semFoto !== true, sub: semFoto === true ? "Faltando" : semFoto === null ? "não deu pra conferir" : "Enviada" },
    { chave: "cpf", rotulo: "CPF", ok: !!c.cpf, sub: c.cpf ? "Número cadastrado" : "Faltando" },
    { chave: "passaporte", rotulo: "Nº do passaporte", ok: !!c.passaporte, sub: c.passaporte ? c.passaporte : "Faltando" },
    { chave: "passaporte_validade", rotulo: "Validade do passaporte", ok: !!itemValidade?.ok,
      sub: c.passaporte_validade ? `${formatarData(c.passaporte_validade)}${itemValidade?.motivo ? ` · ${itemValidade.motivo}` : ""}` : "Faltando" },
    { chave: "nascimento", rotulo: "Data de nascimento", ok: !!c.nascimento, sub: c.nascimento ? formatarData(c.nascimento) : "Faltando" },
    { chave: "contrato", rotulo: "Contrato", ok: status[0].tom === "ok", sub: status[0].texto === "—" ? "sem viagem com contrato" : status[0].texto },
  ];
  const statusTom = (t: string) => (t === "ok" ? "qs-tone-ok" : t === "warn" ? "qs-tone-warn" : t === "danger" ? "qs-tone-danger" : "");

  return (
    <div className="fc">
      <nav className="fc-crumb" aria-label="Navegação">
        <button type="button" onClick={onVoltar}>Clientes</button>
        <span aria-hidden>/</span>
        <span aria-current="page">{nome}</span>
      </nav>

      {c.mesclado_em_id && (
        <Aviso>
          Esta ficha era repetida e foi juntada a outra.{" "}
          <button className="underline font-semibold" onClick={() => onAbrir(c.mesclado_em_id!)}>Abrir a ficha que ficou</button>
        </Aviso>
      )}

      {c.arquivado_em && ehRel && (
        <Aviso>
          Ficha arquivada — não conta como cliente{c.arquivado_motivo ? <> ({c.arquivado_motivo})</> : null}. Ela não aparece na lista nem nos KPIs.{" "}
          <button className="underline font-semibold" onClick={async () => {
            const { error } = await supabase.from("rel_clientes").update({ arquivado_em: null, arquivado_motivo: null }).eq("id", c.id);
            if (error) alert(`Não consegui desarquivar: ${error.message}`); else window.location.reload();
          }}>Desarquivar</button>
        </Aviso>
      )}

      {/* Cabeçalho */}
      <section className="fc-head" aria-label="Cliente">
        <div className="fc-head__id">
          <Avatar name={c.nome} size={56} />
          <div className="fc-head__tx">
            <div className="fc-head__nome">
              <h1 className="fc-h1">{nome}</h1>
              {tags.map((t) => <StatusChip key={t}>{t}</StatusChip>)}
            </div>
            <div className="fc-linha">
              {cat && <StatusChip icon={<span className="fc-dot" style={{ background: cat.cor }} aria-hidden />}>{cat.nome}</StatusChip>}
              {nExpedicoes > 0 && <StatusChip>Clube {nivelFidelidade(nExpedicoes).tier} · {nExpedicoes} viage{nExpedicoes === 1 ? "m" : "ns"}</StatusChip>}
              {c.titular_id && titular && <StatusChip>{c.parentesco ? `${({ conjuge: "Cônjuge", filho: "Filho(a)", pai_mae: "Pai / Mãe", irmao: "Irmão(ã)", neto: "Neto(a)", amigo: "Amigo(a)", outro: "Família" } as const)[c.parentesco]} de ${parseClientName(titular.nome).name.split(" ")[0]}` : "Família"}</StatusChip>}
              <StatusChip>{leadDesde ? `Lead desde ${dataBR(leadDesde)}` : `Ficha desde ${dataBR(c.criado_em)}`}</StatusChip>
            </div>
            {(!c.lgpd_consentimento_em || nuncaContato) && (
              <div className="fc-linha">
                {!c.lgpd_consentimento_em && <StatusChip tone="warn" icon={Icon.alerta}>Sem consentimento LGPD</StatusChip>}
                {nuncaContato && <StatusChip tone="warn">Nunca teve contato</StatusChip>}
              </div>
            )}
          </div>
        </div>
        {!bloqueado && (
          <div className="fc-head__acts">
            {fone && <Btn icon={Icon.chat} onClick={() => void abrirWhatsApp()}>WhatsApp</Btn>}
            <Btn onClick={abrirTelefone} disabled={!prontoTelefone} title={!prontoTelefone ? "Carregando a ficha…" : undefined}>Preencher por telefone</Btn>
            <Btn onClick={() => setPedirSetor("geral")}>Pedir a outro setor</Btn>
            {ehRel && <Btn variant="primary" onClick={() => setNovoContato(true)}>Registrar contato</Btn>}
            <Menu rotulo="Mais ações" grupos={menu} />
          </div>
        )}
      </section>

      {/* Indicadores */}
      <section className="qs-stats" aria-label="Indicadores do cliente">
        <StatCard label="LTV" value={metrica ? moeda(metrica.valor_total) : "—"}
          sub={metrica ? `${nCompras} compra${nCompras === 1 ? "" : "s"}` : erroMetrica ? "não carregou" : "carregando…"} />
        <StatCard label="Próximo embarque" value={proxima ? formatarData(proxima.ida) : metrica?.proximo_embarque ? formatarData(metrica.proximo_embarque) : "—"}
          sub={proxima ? [proxima.nome, proxima.grupo].filter(Boolean).join(" · ") : "nenhuma viagem à frente"}
          onClick={proxima ? () => setAba("viagens") : undefined} />
        <StatCard label="Cadastro" value={`${pct}%`} tone={pct < 100 ? "warn" : "ok"}
          sub={nFaltando ? `${nFaltando} dado${nFaltando > 1 ? "s" : ""} faltando` : "completo"} />
        <StatCard label="Solicitações abertas" value={abertas.length} tone={atrasadas ? "danger" : "default"}
          sub={abertas.length === 0 ? "nenhuma pendente com outro setor" : atrasadas ? `${atrasadas} atrasada${atrasadas > 1 ? "s" : ""}` : "em andamento"}
          onClick={() => setAba("atendimento")} />
        <StatCard label="Último contato" value={!metrica ? "—" : metrica.ultimo_contato_em ? dataBR(metrica.ultimo_contato_em) : "Nunca"}
          tone={nuncaContato ? "warn" : "default"}
          sub={!metrica ? "" : metrica.dias_sem_contato == null ? "registre o primeiro contato" : metrica.dias_sem_contato === 0 ? "hoje" : `${metrica.dias_sem_contato} dias sem contato`}
          onClick={ehRel && !bloqueado ? () => setNovoContato(true) : undefined} />
      </section>

      {!bloqueado && compViagem.falta.length > 0 && (
        <div className="fc-tel__faixa" role="status">
          <span className="fc-tel__pct">
            <strong className="qs-num">Ficha {compViagem.pct}% completa pra próxima viagem</strong>
            <span className="fc-bloco__s"> · falta: {compViagem.falta.map((f) => (f.motivo ? `${f.rotulo} (${f.motivo.toLowerCase()})` : f.rotulo)).join(", ")}</span>
          </span>
          <Btn size="sm" variant="primary" onClick={abrirTelefone} disabled={!prontoTelefone}>Preencher por telefone</Btn>
        </div>
      )}
      {perfilE?.estado === "erro" && (
        <Aviso tom="erro">O perfil de viagem (emergência, saúde, preferências) não carregou: {perfilE.erro}.{" "}
          <button type="button" className="underline font-semibold" onClick={recarregarPerfil}>Tentar de novo</button></Aviso>
      )}
      {erroIdasC && (
        <Aviso tom="erro">As viagens da pessoa não carregaram ({erroIdasC}).{" "}
          <button type="button" className="underline font-semibold" onClick={() => void carregar()}>Tentar de novo</button></Aviso>
      )}

      {erroMetrica && <Aviso tom="erro">Categoria, LTV e cadastro não carregaram ({erroMetrica}).</Aviso>}
      {avisoVenda && (
        <div role="status" onClick={() => setAvisoVenda(null)}><Aviso tom={avisoVenda.tom}>{avisoVenda.mensagem}</Aviso></div>
      )}

      {/* 0172: o que está diferente entre a ficha e as expedições (some quando não há nada) */}
      {!bloqueado && (
        <FilaDivergencias clienteId={c.id} onAbrirCliente={onAbrir}
          onAbrirPassageiro={onAbrirExpedicao ? (exp, tipo, pax) => onAbrirExpedicao(exp, tipo, pax) : undefined}
          onMudou={() => void carregar()} />
      )}

      <div className="fc-cols">
        <main className="fc-main">
          <ProntaParaEmbarcar c={c} nome={nome} semFoto={semFoto} endereco={endereco} deSetor={setor} bloqueado={bloqueado} comp={compViagem}
            onPreencher={abrirTelefone} onPedido={() => setSinalPedidos((n) => n + 1)} />

          <div className="fc-abas" role="tablist" aria-label="Seções da ficha">
            {ABAS.map((a) => (
              <FilterPill key={a.id} role="tab" active={aba === a.id} controls="fc-painel" onClick={() => setAba(a.id)}
                count={a.id === "viagens" ? nViagens : a.id === "compras" ? nCompras : a.id === "documentos" ? nFaltando : a.id === "atendimento" ? abertas.length
                  : a.id === "contratos" ? (contratos ? contratos.lista.length : null) : a.id === "saude" ? receitasAbertas(idasC) || null : null}
                countTone={a.id === "documentos" ? "warn" : a.id === "atendimento" && atrasadas ? "danger" : a.id === "saude" ? "warn" : undefined}>
                {a.rotulo}
              </FilterPill>
            ))}
          </div>

          <div id="fc-painel" role="tabpanel" aria-label={ABAS.find((a) => a.id === aba)?.rotulo} className="fc-main">
            {erroPedido && <Aviso tom="erro">{erroPedido}</Aviso>}

            {aba === "geral" && (
              <VisaoGeral c={c} pessoa={pessoa} semFoto={semFoto} bloqueado={bloqueado} proxima={proxima} etapas={etapas} timeline={timeline}
                pedirEndereco={() => void pedir("endereco")} pedindoEndereco={estadoPedido("endereco")}
                onIrAba={setAba} onMudou={() => void carregar()} />
            )}

            {aba === "viagens" && <>
              {proxima && (
                <Card title="Próxima viagem" action={proxima.viagem?.bitrix_deal_id
                  ? <a className="fc-link" href={linkBitrix(proxima.viagem.bitrix_deal_id)} target="_blank" rel="noreferrer">Abrir no Bitrix</a>
                  : proxima.viagem && onAbrirViagem ? <button type="button" className="fc-link fc-link--btn" onClick={() => onAbrirViagem(proxima.viagem!.id)}>Abrir viagem</button> : undefined}>
                  <div className="fc-viagem">
                    <span className="fc-viagem__n">{proxima.nome}</span>
                    <span className="fc-viagem__s">
                      {[proxima.grupo, `${formatarData(proxima.ida)}${proxima.volta ? ` a ${formatarData(proxima.volta)}` : ""}`, proxima.viagem?.valor ? moeda(proxima.viagem.valor) : proxima.idaExp?.valor_contratado_brl ? moeda(proxima.idaExp.valor_contratado_brl) : null].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                  <div className="fc-status">
                    {status.map((s) => (
                      <div key={s.rotulo} className="fc-status__i">
                        <span className="fc-status__l">{s.rotulo}</span>
                        <span className={`fc-status__v ${statusTom(s.tom)}`}>{s.texto}</span>
                      </div>
                    ))}
                  </div>
                  {/* ENCAIXAR: <ContratoDoCliente clienteId={c.id} /> — contrato por cliente (componente feito à parte) */}
                </Card>
              )}
              <ExpedicoesDaFicha clienteId={c.id} estado={estadoIdas} onAbrirExpedicao={onAbrirExpedicao} />
              <ViagensComAGente clienteId={c.id} onAbrirViagem={onAbrirViagem ?? (() => undefined)} metrica={metrica} cats={cats}
                onAbrirExpedicao={onAbrirExpedicao ? (exp, tipo) => onAbrirExpedicao(exp, tipo) : undefined} />
            </>}

            {aba === "compras" && <>
              {/* 30/11: as vendas do QS desta pessoa (titular ou viajante) — "Abrir" leva pra tela única de venda */}
              <Secao titulo="Vendas deste cliente">
                <VendasDoClienteLista clienteId={c.id} versao={versaoAnexos} podeAbrir={podeVender} onAbrir={(id) => { setAvisoVenda(null); setAbrindoVenda(id); }} />
              </Secao>
              <Secao titulo="Indicações"><IndicacoesDoCliente clienteId={c.id} nome={c.nome} /></Secao>
              <ComprasDoCliente cliente={c} />
              {/* 0295: a proposta enviada ao cliente, anexada ao registrar cada venda */}
              <Secao titulo="Propostas anexadas nas vendas"><ListaPropostasAnexadas clienteId={c.id} mostrarVazio versao={versaoAnexos} /></Secao>
            </>}

            {aba === "documentos" && <>
              <Passaportes c={c} idas={idasC} voltaProxima={voltaRef} antigos={passAntigos} docsViagem={docsViagem?.lista ?? []} usuarios={usuarios}
                onPreencher={!bloqueado && prontoTelefone ? abrirTelefone : undefined} />
              <DocumentosViagem clienteId={c.id} estado={docsViagem} idas={idasC} bloqueado={bloqueado} voltaProxima={voltaRef}
                onMudou={() => { void documentosDeViagem(c.id).then(setDocsViagem); }} />
              <section className="fc-slots" aria-label="Documentos da pessoa">
                {slots.map((s) => {
                  const pedivel = !s.ok && !bloqueado && ITENS_PEDIVEIS[s.chave];
                  const st = estadoPedido(s.chave);
                  return (
                    <div key={s.chave} className={`fc-slot${s.ok ? "" : " fc-slot--falta"}`}>
                      <span className="fc-slot__l">{s.rotulo}</span>
                      <span className="fc-slot__s">{s.sub}</span>
                      {pedivel && (
                        <span><Btn size="sm" disabled={st !== "nao"} onClick={() => void pedir(s.chave)}>
                          {st === "pedido" ? "Pedido ✓" : st === "pedindo" ? "Pedindo…" : "Pedir à cliente"}
                        </Btn></span>
                      )}
                    </div>
                  );
                })}
              </section>
              <DocumentosPainel pessoas={pessoasDoc} clienteId={c.id} esconder={copiasEscondidas} />
              {estadoIdas?.ativo && estadoIdas.idas.length > 0 && <ArquivosDasExpedicoes idas={estadoIdas.idas} onCopias={setCopiasEscondidas} />}
              <ArquivosDoCliente clienteId={c.id} bloqueado={bloqueado} />
            </>}

            {aba === "contratos" && <AbaContratos r={contratos} onAbrirExpedicao={onAbrirExpedicao} />}

            {aba === "saude" && (
              <AbaSaude laudos={laudos} pe={pe} idas={idasC} bloqueado={bloqueado} usuarios={usuarios}
                onPreencher={abrirTelefone} onMudou={() => void carregar()} onAbrirExpedicao={onAbrirExpedicao} />
            )}

            {aba === "preferencias" && (
              <AbaPreferencias clienteId={c.id} pe={pe} idas={idasC} perfilAtivo={perfil !== null} bloqueado={bloqueado}
                onPreencher={abrirTelefone} onMudou={() => void carregar()} />
            )}

            {aba === "expedamigo" && (
              <div className="space-y-4">
                {/* 23/12: o Portal do Viajante primeiro — é o acesso que funciona hoje; o app de
                    celular ainda não está no ar e sua mensagem aponta pro bloco de cima. */}
                <ExpedAmigoDoCliente nome={c.nome} cpf={c.cpf} telefone={c.telefone} idas={idas} onMudou={() => void carregar()} />
                {/* 0487: acesso ao app do viajante (nasce na venda consolidada) */}
                <AcessoAppDoPassageiro clienteId={c.id} nome={c.nome} somenteLeitura={bloqueado} />
              </div>
            )}

            {aba === "atendimento" && <>
              {solicitacoes.length === 0 && (!ehRel || (conversas.length === 0 && contatos.length === 0)) && (
                <Card as="div">
                  <EmptyState title="Nenhum atendimento aberto"
                    description="Chamados e pedidos a outros setores sobre esta pessoa aparecem aqui, com prazo e responsável."
                    action={!bloqueado ? <Btn onClick={() => setPedirSetor("geral")}>Pedir a outro setor</Btn> : undefined} />
                </Card>
              )}
              <HistoricoDeSolicitacoes clienteId={c.id} recarregar={sinalPedidos} links={{ onAbrirViagem, onAbrirConversa, onAbrirCliente: onAbrir }} />
              <StatusNoFinanceiro alvo={{ clienteId: c.id }} recarregar={sinalFin} />

              {ehRel && <>
                {/* WhatsApp do Relacionamento (Fase 2) */}
                <Secao
                  titulo="WhatsApp"
                  acao={!bloqueado && c.telefone ? (
                    <Botao variante="fantasma" style={{ color: "var(--rel-ink)" }} onClick={() => void abrirWhatsApp()}>{conversas.length ? "Abrir conversa" : "Mandar mensagem"}</Botao>
                  ) : undefined}
                >
                  {!c.telefone && conversas.length === 0 ? (
                    <p className="fc-p">Sem telefone na ficha.</p>
                  ) : conversas.length === 0 ? (
                    <p className="fc-p">Nenhuma conversa ainda pelo WhatsApp do Relacionamento.</p>
                  ) : conversas.map((cv) => (
                    <button key={cv.id} onClick={() => onAbrirConversa?.(cv.id)} className="rel-linha w-full flex items-center gap-3 p-2 -mx-2 rounded-lg text-left">
                      <span className="flex-1 min-w-0">
                        <span className="block text-[13px] truncate" style={{ color: "var(--ink)" }}>{cv.ultima_mensagem || "—"}</span>
                        <span className="block text-[11px]" style={{ color: "var(--ink3)" }}>
                          {horaCurta(cv.atualizado_em)} · {cv.estado === "resolvida" ? "resolvida" : cv.aguardando_desde ? `esperando há ${duracao(cv.minutos_esperando)}` : "em andamento"}
                          {cv.atendente_nome ? ` · ${cv.atendente_nome.split(" ")[0]}` : ""}
                        </span>
                      </span>
                      {cv.nao_lidas > 0 && <Etiqueta tom="rel">{cv.nao_lidas}</Etiqueta>}
                    </button>
                  ))}
                </Secao>

                <Secao titulo="Contatos registrados" acao={!bloqueado ? (
                  <Botao variante="fantasma" style={{ color: "var(--rel-ink)" }} onClick={() => setNovoContato(true)}>+ Registrar</Botao>
                ) : undefined}>
                  {contatos.length === 0 ? (
                    <p className="fc-p">Nenhum contato registrado à mão. Conversa pelo WhatsApp do Relacionamento e chamado já contam sozinhos.</p>
                  ) : (
                    <ol className="space-y-1.5 py-1">
                      {contatos.map((k) => (
                        <li key={k.id} className="text-[13px]" style={{ color: "var(--ink)" }}>
                          <b>{CANAIS_CONTATO[k.canal]}</b>
                          <span style={{ color: "var(--ink3)" }}> · {new Date(k.feito_em).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}{k.autor_id && usuarios[k.autor_id] ? ` · ${usuarios[k.autor_id].split(" ")[0]}` : ""}</span>
                          {k.resumo && <span className="block text-[12px]" style={{ color: "var(--ink2)" }}>{k.resumo}</span>}
                        </li>
                      ))}
                    </ol>
                  )}
                </Secao>
                <ChamadosDoCliente key={versaoChamados} clienteId={c.id} />
              </>}
            </>}

            {aba === "comercial" && (
              <ContextoDoComercial clienteId={c.id} seVazio={
                <Card as="div">
                  <EmptyState title="Nada do Comercial ligado a esta pessoa"
                    description="Quando ela passar por um SDR ou closer (ou viajar na compra de alguém que passou), a ficha SPIN, as conversas, a reunião e o que o closer anotou aparecem aqui." />
                </Card>
              } />
            )}

            {aba === "historico" && <>
              <Card title="Histórico completo" action={<span className="qs-num qs-tone-subtle" style={{ fontSize: 13 }}>{timeline.length} evento{timeline.length === 1 ? "" : "s"}</span>}>
                <Timeline items={timeline} empty="Sem registros." />
                {(historico.length >= limHist || auditIdas.temMais) && (
                  <div className="fc-acoes" style={{ marginTop: 10 }}>
                    <Btn size="sm" onClick={() => void carregarMaisHistorico()}>Carregar mais</Btn>
                  </div>
                )}
              </Card>
              {ligacoes && <div id="fc-onde-aparece"><LigacoesDoCliente l={ligacoes} /></div>}
            </>}
          </div>
        </main>

        <LateralFicha c={c} titular={titular} familia={familia} acompanhantes={pessoa ? pessoa.acompanhantes : null}
          ligacoes={ligacoes} metrica={metrica} ehRel={ehRel}
          onAbrir={onAbrir} onAdicionarFamiliar={() => setNovoFamiliar(true)} onViajaJunto={() => setViajaJunto(true)}
          onEnviarTermo={() => setMandarModelo(true)} onWhatsApp={ehRel ? () => void abrirWhatsApp() : undefined} onEditar={() => setEditando(true)}
          onVerOndeAparece={() => { setAba("historico"); setTimeout(() => document.getElementById("fc-onde-aparece")?.scrollIntoView({ behavior: "smooth" }), 50); }}
          onMudou={() => void carregar()} />
      </div>

      {/* 30/10: monta só quando abre — começa sempre com os dados da ficha recarregados */}
      {telefone && prontoTelefone && (
        <PreencherPorTelefone aberto c={c} pessoa={pessoa ?? null} perfil={perfil} perfilErro={perfilE?.estado === "erro" ? perfilE.erro : null}
          idas={idasC} semFoto={semFoto} voltaReferencia={voltaRef}
          onFechar={(mudou) => { setTelefone(false); if (mudou) void carregar(); }} />
      )}
      <ClienteForm
        aberto={editando}
        cliente={c}
        onFechar={() => setEditando(false)}
        onSalvo={() => { setEditando(false); void carregar(); }}
        onAbrirFicha={(x) => { setEditando(false); onAbrir(x); }}
      />
      <ContatoModal
        aberto={novoContato}
        clienteId={c.id}
        nome={nome}
        onFechar={() => setNovoContato(false)}
        onSalvo={() => { setNovoContato(false); void carregar(); }}
      />
      <EnviarFinanceiroModal aberto={enviarFin} origem="relacionamento" alvo={{ clienteId: c.id, telefone: c.telefone }} nome={nome}
        onFechar={() => setEnviarFin(false)} onEnviado={() => { setEnviarFin(false); setSinalFin((n) => n + 1); }} />
      <ChamadoModal
        aberto={novoChamado}
        inicial={{ clienteId: c.id }}
        onFechar={() => setNovoChamado(false)}
        onSalvo={() => { setNovoChamado(false); setVersaoChamados((v) => v + 1); }}
      />
      <ModeloModal
        aberto={mandarModelo}
        alvo={{ clienteId: c.id }}
        nomeCliente={nome}
        onFechar={() => setMandarModelo(false)}
        onEnviado={(cid) => { setMandarModelo(false); if (cid) onAbrirConversa?.(cid); else void carregar(); }}
      />
      <ClienteForm
        aberto={novoFamiliar}
        titular={c}
        onFechar={() => setNovoFamiliar(false)}
        onSalvo={() => { setNovoFamiliar(false); void carregar(); }}
        onAbrirFicha={(x) => { setNovoFamiliar(false); onAbrir(x); }}
      />
      <NovaSolicitacao aberto={pedirSetor !== null} deSetor={setor} alvo={{ clienteId: c.id, sobre: nome }} soPagamento={pedirSetor === "pagamento"}
        onFechar={() => setPedirSetor(null)} onCriada={() => { setPedirSetor(null); setSinalPedidos((n) => n + 1); }} />
      {ehRel && (
        <NovaOportunidade aberto={oportunidade} onFechar={() => setOportunidade(false)} cliente={{ id: c.id, nome: c.nome }} origem="manual"
          onCriada={() => { setOportunidade(false); setAvisoVenda({ tom: "ok", mensagem: "Oportunidade criada no Pipeline de vendas do Relacionamento." }); }} />
      )}
      {/* 07/12: venda nova → passo 1 (Pix de entrada) e, salvo, o painel da venda (contrato + consolidar), igual o closer. */}
      {subirVenda && (
        <PainelDaVenda vendaId={null} origem={ehRel ? "rel" : "ops"}
          cliente={{ id: c.id, nome: c.nome, telefone: c.telefone ?? "", email: c.email ?? "" }}
          onFechar={() => setSubirVenda(false)} onMudou={() => setVersaoAnexos((v) => v + 1)} />
      )}
      {abrindoVenda && (
        <AbrirVenda vendaId={abrindoVenda} origem={ehRel ? "rel" : "ops"} onFechar={() => setAbrindoVenda(null)}
          onMudou={() => setVersaoAnexos((v) => v + 1)}
          onSalvo={(r) => { setAbrindoVenda(null); setAvisoVenda(r); setVersaoAnexos((v) => v + 1); }} />
      )}
      {/* "Quem viaja junto" (cad_acompanhantes, 0213) — o mesmo cadastro que SDR, Closer e Ops preenchem */}
      <Modal aberto={viajaJunto} titulo={`Quem viaja junto com ${nome.split(" ")[0]}`} onFechar={() => { setViajaJunto(false); void carregar(); }} largura={640}>
        {viajaJunto && <CadastroPessoa clienteId={c.id} secoes={["acompanhantes"]} embutido onMudou={(p) => setPessoa(p)} />}
      </Modal>
    </div>
  );
}

/** 30/11: as vendas do QS da pessoa (qs_vendas como titular + qs_venda_pessoas como viajante). */
function VendasDoClienteLista({ clienteId, versao, podeAbrir, onAbrir }: {
  clienteId: string; versao: number; podeAbrir: boolean; onAbrir: (vendaId: string) => void;
}) {
  const [lista, setLista] = useState<VendaDoCliente[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    vendasDoCliente(clienteId)
      .then((l) => { if (vivo) { setLista(l); setErro(null); } })
      .catch((e) => { if (vivo) { setLista([]); setErro(e instanceof Error ? e.message : "Não carregou."); } });
    return () => { vivo = false; };
  }, [clienteId, versao]);
  if (lista === null) return <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Carregando…</p>;
  if (erro) return <Aviso tom="erro">As vendas não carregaram ({erro}).</Aviso>;
  if (!lista.length) return <p className="text-[13px]" style={{ color: "var(--ink3)" }}>Nenhuma venda registrada no QS para esta pessoa.</p>;
  return (
    <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
      {lista.map((v) => {
        const quando = v.consolidada_em ?? v.reservada_em ?? v.criado_em;
        return (
          <li key={v.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="flex-1 min-w-[180px] text-[13px]" style={{ color: "var(--ink)" }}>
              <b>{moeda(Number(v.valor_total) || 0)}</b>
              <span style={{ color: "var(--ink3)" }}> · {ROTULO_ORIGEM[v.origem] ?? v.origem} · {dataBR(quando)}{v.comoViajante ? " · viaja nesta venda (outro titular)" : ""}</span>
            </span>
            <span className="text-[12.5px]" style={{ color: "var(--ink2)" }} title="Código da venda: vai nos links e acha a venda nas compras no cartão">Cód. <b style={{ color: "var(--ink)" }}>{codigoDaVenda(v.negocio_id ?? v.id)}</b></span>
            <Etiqueta tom={TOM_ESTADO[v.estado ?? ""] ?? "neutro"}>{ROTULO_ESTADO[v.estado ?? ""] ?? v.estado ?? "—"}</Etiqueta>
            {podeAbrir && v.estado !== "cancelada" && <Botao variante="fantasma" onClick={() => onAbrir(v.id)}>Abrir</Botao>}
          </li>
        );
      })}
    </ul>
  );
}
