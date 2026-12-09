// Fluxo do COMERCIAL (SDR): do 1º contato do lead até a reunião com o closer.
// Ids começam com "sdr-".
import type { SetorFluxo } from "../tipos";

export const COMERCIAL: SetorFluxo = {
  id: "comercial",
  nome: "Lead e SDR",
  cor: "#0147FF",
  resumo: "Do primeiro contato até a reunião marcada: de onde o lead vem, quem fica com ele, IA, cadência, perda e agendamento.",
  blocos: [
    {
      nome: "Entrada do lead",
      etapas: [
        {
          id: "sdr-entrada-bitrix", titulo: "Lead chega pelo Bitrix", quem: "Bitrix", tela: "automático",
          oque: "Negócio novo, lista de LP ou formulário de live no Bitrix chama o QS, que lê nome, telefone, e-mail, Fonte, temperatura e UTMs.",
          regras: ["Sem a senha ou token do Bitrix, nada entra.", "As LPs de tráfego e live criam o negócio no Bitrix e voltam por aqui.", "Sem n8n desde 03/11."],
          proximos: [{ id: "sdr-porteiro", quando: "veio da linha 1935" }, { id: "sdr-dedupe" }],
          status: "no-ar", arquivos: ["api/bitrix-entrada.js", "api/_bitrixEntrada.js", "api/lead-inbound.js"],
        },
        {
          id: "sdr-entrada-site", titulo: "Formulário das páginas", quem: "Cliente", tela: "automático",
          oque: "O botão \"Falar no WhatsApp\" das páginas de pacote e do portal abre um formulário curto que cria o lead direto no QS.",
          regras: ["Nenhuma página escolhe SDR: quem distribui é o QS.", "Fonte no formato \"[Destino] - Orgânico|Tráfego\".", "Trava contra robô e limite por IP."],
          proximos: [{ id: "sdr-dedupe" }], status: "nao-testado", obs: "Nunca testado ponta a ponta com lead real.",
          arquivos: ["api/lead-site.js", "public/distribuidor.js"],
        },
        {
          id: "sdr-entrada-whatsapp", titulo: "Cliente escreve no WhatsApp", quem: "Cliente", tela: "Conversas",
          oque: "Mensagem de número desconhecido (oficial ou do SDR) faz o lead nascer na hora. Antes, o QS pergunta ao Bitrix se a pessoa já existe.",
          regras: ["Fica com: responsável no Bitrix → dono do número → rodízio.", "Já tem negócio no Bitrix: entra SEM cadência.", "Bitrix fora do ar: não cria (a Meta reenvia).", "Números do time nunca viram lead."],
          proximos: [{ id: "sdr-dedupe" }, { id: "sdr-ia", quando: "próximas mensagens" }],
          status: "no-ar", arquivos: ["api/_metaEntrada.js"],
        },
        {
          id: "sdr-entrada-agendar", titulo: "Cliente marca pela página", quem: "Cliente", tela: "página /agendar",
          oque: "O cliente escolhe sozinho um horário com o closer ou uma ligação de 5 min com o SDR. O lead nasce sem abrir negócio novo no Bitrix.",
          regras: ["Closer: 11h–18h, seg–sex, 3h de antecedência, até 14 dias.", "Ligação com SDR: 10h–18h30, de 30 em 30 min, com o SDR dono.", "Quem já tem reunião futura não marca outra."],
          proximos: [{ id: "sdr-auto-closer", quando: "com o closer" }, { id: "sdr-ligacao-marcada", quando: "ligação com SDR" }],
          status: "no-ar", arquivos: ["api/agendar.js", "api/_ligacaoSdr.js"],
        },
        {
          id: "sdr-entrada-resgate", titulo: "Lista de resgate", quem: "Bitrix", tela: "automático",
          oque: "A lista de resgate cria um card próprio na cadência de resgate, só no QS, mesmo que a pessoa já tenha outro card.",
          regras: ["O card antigo não é tocado."],
          proximos: [{ id: "sdr-cadencia" }],
          status: "parcial", obs: "A cadência \"Resgate — Base Fria\" está congelada mas a lista continua mandando leads (508 parados em 04/12).",
          arquivos: ["api/lead-inbound.js"],
        },
        {
          id: "sdr-porteiro", titulo: "Porteiro do 1935", quem: "Sistema", tela: "automático",
          oque: "Negócio aberto pela linha 1935 pra quem já tem negócio aberto ou ganho vai pra Perdido no Bitrix como \"Duplicado\" e o original recebe aviso.",
          regras: ["Ignora funis 33 (lives) e 21 (marketing).", "Bitrix falhou: deixa passar."],
          proximos: [{ id: "sdr-dedupe", quando: "não é duplicado" }],
          status: "no-ar", arquivos: ["api/_porteiroWhatsApp.js"],
        },
        {
          id: "sdr-dedupe", titulo: "Já existe esse lead?", quem: "Sistema", tela: "automático",
          oque: "Procura: mesmo ID do Bitrix (atualiza) → mesmo telefone sem Bitrix (adota) → mesmo e-mail/telefone nas últimas 24h (devolve o existente).",
          regras: ["Telefone comparado sem +55 e sem o 9º dígito.", "A volta do Bitrix só preenche o vazio (desde 08/12).", "Lead que já existia não recebe boas-vindas."],
          proximos: [{ id: "sdr-distribuicao", quando: "lead novo" }],
          status: "no-ar", arquivos: ["api/_leads.js"],
        },
      ],
    },
    {
      nome: "Quem fica com o lead",
      etapas: [
        {
          id: "sdr-distribuicao", titulo: "Sistema escolhe o SDR", quem: "Sistema", tela: "automático",
          oque: "Ordem: dono informado → carteira (telefone já é de um SDR) → reserva do distribuidor (30 dias) → rodízio: quem recebeu MENOS leads novos hoje daquele canal.",
          regras: ["Canais: live, tráfego, orgânico, outros.", "SDR afastado sai do rodízio.", "Retornos não contam na conta do dia."],
          proximos: [{ id: "sdr-cadencia" }, { id: "sdr-card-bitrix" }],
          status: "no-ar", arquivos: ["supabase/migrations/0099_distribuicao_equilibrada.sql", "api/_leads.js"],
        },
        {
          id: "sdr-cadencia", titulo: "Atividades da cadência", quem: "Sistema", tela: "Fila de hoje",
          oque: "O lead vira \"em prospecção\" e ganha as atividades de cada dia da cadência (ligação, WhatsApp, Instagram) pro SDR dono.",
          regras: ["Nada nasce fora do expediente: lead de 19:31 ou sábado vai pro próximo dia útil.", "Manhã = prioridade alta, tarde = média.", "Temperatura vem do Bitrix ou da Fonte."],
          proximos: [{ id: "sdr-boas-vindas" }, { id: "sdr-fila" }],
          status: "no-ar", arquivos: ["api/_leads.js"],
        },
        {
          id: "sdr-card-bitrix", titulo: "Negócio criado no Bitrix", quem: "Bitrix", tela: "selo \"card do Bitrix\" na ficha",
          oque: "Lead sem ID do Bitrix ganha contato e negócio no funil Pré-Vendas, coluna Novo Lead, com o SDR responsável. Falhou: tenta de novo.",
          regras: ["Procura antes de criar (telefone, ±48h).", "Tentativas em 5 min, 15 min, 1h, 3h, 12h; depois \"falhou\".", "Dono mudou no QS → muda no Bitrix enquanto estiver na Pré-Vendas."],
          proximos: [{ id: "sdr-fila" }], status: "no-ar", arquivos: ["api/_bitrixLead.js", "api/_leadCardBitrix.js"],
        },
        {
          id: "sdr-boas-vindas", titulo: "Vídeo de boas-vindas", quem: "Sistema", tela: "Configurações › Mensagem automática",
          oque: "Modelo com vídeo enviado pelo número oficial assim que o lead nasce.",
          regras: ["Não vai pra lead de LP, lead que já existia nem lista.", "Um envio por telefone; teto de 200/dia."],
          status: "desligado", obs: "Chave primeiro_contato_auto desligada desde 29/09: lead de LP não recebe mensagem automática, só a cadência.",
          arquivos: ["api/_primeiroContato.js"],
        },
        {
          id: "sdr-afastar", titulo: "Gestor afasta e redistribui", quem: "Gestor", tela: "Mesa (Controle do Comercial)",
          oque: "Afastar um SDR (folga, atestado) até uma data: sai do rodízio e os leads ainda NÃO atendidos são divididos entre os ativos.",
          regras: ["Leads em atendimento ficam com ele.", "Volta sozinho no dia seguinte ao fim."],
          proximos: [{ id: "sdr-distribuicao" }], status: "no-ar", arquivos: ["supabase/migrations/0416_afastar_so_nao_atendidos.sql"],
        },
      ],
    },
    {
      nome: "Atendimento: IA ou SDR",
      etapas: [
        {
          id: "sdr-ia", titulo: "IA responde no WhatsApp", quem: "IA", tela: "IA de Atendimento; bolha \"Nome - IA\" na conversa",
          oque: "Quando o cliente escreve no número do SDR, a IA espera 12 s e responde como o SDR, uma pergunta por vez, pra preencher a ficha SPIN (destino, produto, pessoas, momento, orçamento).",
          regras: ["Só com a chave geral e a do SDR ligadas, dentro do horário: só quando o time não está, seg–sex das 20h às 8h e sáb/dom o dia inteiro (09/12).", "Fica fora se o SDR falou nas últimas 2h.", "Não entra em lead ganho, de outra pessoa ou com reunião.", "Teto de 40 mensagens.", "Sem emoji e sem repetir pergunta."],
          proximos: [{ id: "sdr-ia-agenda", quando: "ficha completa" }, { id: "sdr-ia-devolve", quando: "não pode seguir" }],
          status: "no-ar", obs: "Ligada desde 08/12 nas 3 SDRs; ajustes de 09/12 ainda sem cliente real.",
          arquivos: ["api/_iaAtendVivo.js", "api/_iaAtend.js", "api/_iaHorario.js"],
        },
        {
          id: "sdr-ia-devolve", titulo: "IA devolve pro SDR", quem: "IA", tela: "Fila de hoje (tarefa) + conversa não lida",
          oque: "A IA marca a conversa como \"humano\" e cria tarefa de WhatsApp pro SDR.",
          regras: ["Quando: pediu pessoa, áudio sem transcrição, foto/arquivo, fora do horário, teto, erro da Meta.", "SDR que responde assume na hora."],
          proximos: [{ id: "sdr-contato" }], status: "no-ar",
        },
        {
          id: "sdr-ia-agenda", titulo: "IA marca a reunião", quem: "IA", tela: "automático (aparece na Agenda)",
          oque: "Com a ficha mínima e o e-mail, oferece DUAS opções de horário do closer da vez e marca. O link do Meet vai na confirmação pelo WhatsApp.",
          regras: ["11h–18h, seg–sex, 3h de antecedência.", "Não pede aprovação do gestor.", "O crédito vai pro SDR dono do lead."],
          proximos: [{ id: "sdr-reuniao-efeitos" }], status: "no-ar", arquivos: ["api/_agenda.js"],
        },
        {
          id: "sdr-fila", titulo: "SDR abre a Fila de hoje", quem: "SDR", tela: "Fila de hoje (1ª tela do SDR)",
          oque: "Atividades do dia (cadência, extras, confirmações, re-contatos) com o relógio do 1º contato, metas e as respostas do formulário da LP.",
          regras: ["Ganho ou perdido some (menos re-contato, confirmação e desfecho).", "Gestor filtra por SDR (\"Ver\")."],
          proximos: [{ id: "sdr-contato" }, { id: "sdr-sla" }], status: "no-ar", arquivos: ["src/components/sdr/tasks/TasksPanel.tsx"],
        },
        {
          id: "sdr-sla", titulo: "Quanto tempo o lead espera", quem: "Gestor", tela: "Fila de hoje (\"Lead esperando\") + Desempenho",
          oque: "Tempo entre a chegada e o 1º toque, em mediana e % dentro da meta, por SDR.",
          regras: ["Meta de 30 min.", "Só conta seg–sex no horário.", "Ligação marcada conta a partir da hora marcada."],
          status: "no-ar", arquivos: ["src/components/sdr/sla/SlaFilaHoje.tsx"],
        },
        {
          id: "sdr-contato", titulo: "SDR liga ou manda mensagem", quem: "SDR", tela: "Fila de hoje / Conversas",
          oque: "Webfone, ligação pelo WhatsApp oficial, WhatsApp pelo número do SDR ou \"Abrir Instagram\". Depois registra o resultado.",
          regras: ["WhatsApp pelo número do SDR conclui a tarefa sozinho.", "Resultado obrigatório: Agendou, Pediu retorno, Perdido, Não atendeu, Caixa postal, Nº errado, Desligou.", "DM no Instagram desligada (decisão: não conectar ainda)."],
          proximos: [{ id: "sdr-primeiro-contato" }, { id: "sdr-sem-resposta", quando: "não atendeu" }, { id: "sdr-perdido", quando: "perdido" }, { id: "sdr-agendar", quando: "agendou" }],
          status: "no-ar", arquivos: ["src/components/sdr/telefone", "api/_permissaoLigacao.js"],
        },
        {
          id: "sdr-primeiro-contato", titulo: "Card anda pra Follow-up 1", quem: "Bitrix", tela: "automático",
          oque: "Na 1ª atividade feita, o negócio sai de Novo Lead pra Follow-up 1, com comentário do robô (canal, desfecho, SDR).",
          regras: ["Nunca puxa pra trás.", "Atividade concluída no Bitrix também move."],
          status: "no-ar", arquivos: ["api/bitrix-sync.js"],
        },
        {
          id: "sdr-ligacao-marcada", titulo: "Ligação de 5 min marcada", quem: "Cliente", tela: "Fila de hoje (atividade extra)",
          oque: "Vira atividade extra no horário, o card sai de Novo Lead e o cliente recebe confirmação pelo WhatsApp do SDR.",
          regras: ["Duas ligações do mesmo SDR na mesma meia hora: o banco impede."],
          proximos: [{ id: "sdr-contato" }],
          status: "parcial", obs: "A mensagem depende do modelo ligacao_marcada aprovado na Meta de cada SDR.", arquivos: ["api/_ligacaoSdr.js"],
        },
      ],
    },
    {
      nome: "Sem resposta e perda",
      etapas: [
        {
          id: "sdr-sem-resposta", titulo: "Sem resposta: próximo FUP", quem: "Sistema", tela: "Fila de hoje",
          oque: "Não atendeu, caixa postal, pediu retorno ou desligou geram a próxima atividade no próximo dia útil.",
          regras: ["Passou de 5 tentativas: só AVISA o SDR (não perde sozinho)."],
          proximos: [{ id: "sdr-fim-cadencia", quando: "acabou a cadência" }],
          status: "no-ar",
        },
        {
          id: "sdr-fim-cadencia", titulo: "Cadência acabou", quem: "Sistema", tela: "automático (a cada 30 min)",
          oque: "Lead aberto sem atividade pendente: muda pra cadência de destino, é perdido automaticamente (\"Fim de cadência\") ou ganha uma nota.",
          regras: ["Cadência de destino congelada: o lead espera e ganha tarefa de revisão.", "Cadência SDR: perda em 1 dia."],
          proximos: [{ id: "sdr-perdido" }],
          status: "parcial", obs: "Risco: pode perder lead que está conversando (a resposta no WhatsApp fecha a última tarefa sem criar outra).",
          arquivos: ["api/cadencia-sweep.js"],
        },
        {
          id: "sdr-perdido", titulo: "Perdido", quem: "SDR", tela: "Fila de hoje / ficha do lead",
          oque: "Lead perdido com motivo, atividades encerradas e card em Leads perdidos no Bitrix.",
          regras: ["Motivo obrigatório.", "Pode agendar re-contato em N dias."],
          proximos: [{ id: "sdr-carteira" }],
          status: "no-ar",
        },
        {
          id: "sdr-carteira", titulo: "Resgate pela Carteira", quem: "SDR", tela: "Minha carteira",
          oque: "O SDR reinicia leads perdidos ou parados da carteira dele numa cadência de retrabalho.",
          regras: ["Retrabalho não feito no dia expira.", "Mesmo telefone volta pro mesmo SDR."],
          proximos: [{ id: "sdr-cadencia" }],
          status: "parcial", obs: "Revisão de 02/10 achou buracos (retrabalho órfão, sem teto de capacidade).",
        },
      ],
    },
    {
      nome: "Agendamento",
      etapas: [
        {
          id: "sdr-agendar", titulo: "SDR agenda a reunião", quem: "SDR", tela: "Fila de hoje › Ganho / Agendou",
          oque: "O SDR escolhe produto, dia e hora. O SISTEMA escolhe o closer; o SDR vê só \"Especialista 1, 2…\".",
          regras: ["Obrigatórios: e-mail, temperatura e ID do negócio no Bitrix.", "Aéreo vira cotação, não reunião.", "Rodízio 1 pra 1 por fila (Expedição ou Pacote): quem recebeu menos no mês."],
          proximos: [{ id: "sdr-indicacao", quando: "é indicação" }, { id: "sdr-aprovacao", quando: "fora do horário" }, { id: "sdr-reuniao-efeitos" }],
          status: "nao-testado", arquivos: ["src/lib/qs/closerAgenda.ts", "src/lib/qs/meetings.ts"],
        },
        {
          id: "sdr-indicacao", titulo: "Indicação → mesmo closer", quem: "Sistema", tela: "campo \"É indicação\" no agendamento",
          oque: "A reunião vai pro closer que vendeu pra quem indicou (se estiver livre). Senão, rodízio.",
          proximos: [{ id: "sdr-reuniao-efeitos" }], status: "nao-testado",
        },
        {
          id: "sdr-aprovacao", titulo: "Fora do horário: gestor aprova", quem: "Gestor", tela: "faixa amarela na Agenda",
          oque: "Reunião 1h+ fora de 09:00–19:30 ou no fim de semana vira pedido; o horário fica segurado até o gestor aprovar ou recusar.",
          regras: ["Pendente: nada acontece (sem Bitrix, sem Meet).", "Recusa libera o horário e avisa o SDR."],
          proximos: [{ id: "sdr-reuniao-efeitos", quando: "aprovou" }, { id: "sdr-agendar", quando: "recusou" }],
          status: "nao-testado",
        },
        {
          id: "sdr-auto-closer", titulo: "Cliente marca com o closer", quem: "Cliente", tela: "página /agendar",
          oque: "Reunião marcada pelo próprio cliente, com o mesmo motor da IA. O crédito vai pro SDR dono.",
          regras: ["Usa a alternância antiga de closer, não o rodízio 1 pra 1."],
          proximos: [{ id: "sdr-reuniao-efeitos" }], status: "no-ar", arquivos: ["api/agendar.js"],
        },
        {
          id: "sdr-reuniao-efeitos", titulo: "Reunião marcada: tudo dispara", quem: "Sistema", tela: "Agenda / Bitrix",
          oque: "Lead vira ganho, nascem \"Confirmar presença\" (SDR) e \"Registrar desfecho\" (closer), sala do Meet e convite por e-mail, o card vai pro funil Comercial › Reunião de Vendas e o lead passa ao closer.",
          regras: ["A reunião é gravada primeiro; falha no resto vira aviso e é reparada a cada 10 min.", "Pelo SDR não sai WhatsApp automático: confirmar é tarefa do SDR."],
          proximos: [{ id: "sdr-confirmar" }, { id: "clo-cartao-nasce" }],
          status: "no-ar", arquivos: ["src/lib/qs/meetings.ts", "api/_agenda.js"],
        },
        {
          id: "sdr-confirmar", titulo: "SDR confirma a presença", quem: "SDR", tela: "Fila de hoje (tarefa confirmar)",
          oque: "O SDR confirma o cliente pelo WhatsApp e remarca se precisar. Daqui pra frente a reunião é do closer.",
          regras: ["O SDR continua vendo o lead."],
          proximos: [{ id: "clo-agenda" }], status: "no-ar",
        },
      ],
    },
  ],
};
