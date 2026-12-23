// Fluxo de OPERAÇÕES (expedições, pacotes, portal e app do viajante).
// Da venda consolidada até a viagem acontecer. Ids começam com "ops-".
import type { SetorFluxo } from "../tipos";

export const OPS: SetorFluxo = {
  id: "operacoes",
  nome: "Operações",
  cor: "#B45309",
  resumo: "Da venda consolidada até a viagem: passageiros, quartos, líderes, documentos, portal e app do viajante.",
  blocos: [
    {
      nome: "A venda chega ao Ops",
      etapas: [
        {
          id: "ops-venda-vira-passageiro", titulo: "Venda do QS cria o passageiro", quem: "Sistema", tela: "automático (sai do Subir venda)",
          oque: "Quando a vaga é reservada numa venda de expedição, o QS cria o passageiro na expedição como \"venda nova\". Se a pessoa já estava lá (ficha, negócio do Bitrix ou CPF), reaproveita o cadastro.",
          regras: ["Tipo de quarto é obrigatório pra reservar vaga de expedição.", "Nasce como Vaga reservada (Pré-reserva); a vaga já fica presa, e vira Confirmado quando o Operacional revisa a venda.", "Quem estava cancelado e comprou de novo volta como Pré-reserva.", "Expedição lotada: a reserva é recusada.", "O nº do negócio do Bitrix vai junto pro passageiro.", "A ficha guarda qual preço da tabela valeu (padrão · fechamento em call · sem aéreo) e, quando o valor saiu da tabela, o MOTIVO escrito na venda pra aquela pessoa — é o que aparece em \"Condição especial\" nos Valores da expedição (23/12). Sem motivo escrito, continua o texto da condição especial da venda ou o rótulo \"Fechamento em call\". Quem já estava na expedição antes da venda mantém condição, pagamento e motivo que já tinha."],
          proximos: [{ id: "ops-fila-vendas-novas" }, { id: "ops-revisar-venda" }, { id: "ops-acesso-app-automatico", quando: "ao consolidar" }],
          status: "nao-testado", obs: "Migration 0496 aplicada; ninguém testou logado.",
          arquivos: ["supabase/migrations/0496_venda_qs_vira_passageiro.sql", "supabase/migrations/0545_motivo_da_condicao_na_ficha.sql", "src/venda/SubirVendaOps.tsx"],
        },
        {
          id: "ops-bitrix-sync", titulo: "Bitrix traz passageiros", quem: "Bitrix", tela: "Expedição › Passageiros › \"Atualizar do Bitrix\" (e automático às 9h)",
          oque: "O QS lê a coluna do Bitrix da expedição e cria ou atualiza os passageiros. Nessa sincronização o QS nunca escreve no Bitrix.",
          regras: ["Acha a pessoa por nº do negócio → venda do QS → CPF → contato → nome + nascimento; só preenche o que está vazio.", "Ninguém bate: cria passageiro Confirmado e põe na fila de vendas novas.", "Negócio sem contato ou nome é pulado.", "Automático só grava com EXP_BITRIX_AUTO_LIGADO=1."],
          proximos: [{ id: "ops-fila-vendas-novas", quando: "passageiro novo" }],
          status: "parcial", obs: "O botão manual funciona; o automático roda em modo seco (falta EXP_BITRIX_AUTO_LIGADO). Venda feita só no Bitrix não chega sozinha.",
          arquivos: ["api/_expBitrixSync.js", "api/expedicoes.js"],
        },
        {
          id: "ops-fila-vendas-novas", titulo: "Ops confere as vendas novas", quem: "Operações", tela: "Ops › Vendas novas › Novas vendas",
          oque: "Lista quem entrou numa expedição (venda do QS ou Bitrix) e ainda não foi conferido. \"Conferir\" só tira da fila; o passageiro continua na expedição.",
          regras: ["O número no menu soma as 3 abas (Novas vendas, Para revisar, Inscrições).", "Dá pra desfazer o Conferir.", "Botão de WhatsApp gera o link de acesso ao portal."],
          proximos: [{ id: "ops-acesso-portal-link", quando: "mandar o acesso" }, { id: "ops-cockpit" }],
          status: "no-ar", arquivos: ["src/ops/VendasNovas.tsx", "src/expedicoes/paginas/NovasVendas.tsx"],
        },
        {
          id: "ops-revisar-venda", titulo: "Ops revisa a venda", quem: "Operações", tela: "Ops › Vendas novas › Para revisar",
          oque: "O Ops vê todas as vendas (closer, Rel e Ops): quem vai, CPF, nascimento, passaporte, valores e se já está na expedição. Marca \"Revisado\" — e aí os passageiros daquela venda, que estavam como Vaga reservada (Pré-reserva), viram Confirmado e passam a contar no card de vendidos.",
          regras: ["Revisar CONFIRMA os passageiros da venda (Vaga reservada → Confirmado) e conta no card de vendidos. Desfazer a revisão não volta pra Pré-reserva.", "Um banner no topo do Operacional e o número no menu avisam quantas vendas faltam revisar, somando todas as origens (closer, Rel e Ops).", "Mostra em vermelho o que falta de cada pessoa.", "O atalho \"valor errado\" cai na aba Financeiro da expedição, que hoje é \"Em breve\"."],
          proximos: [{ id: "ops-cockpit" }],
          status: "nao-testado", obs: "Revisar→confirma: migration 0516 (não testada logada). Atalho de valor errado ainda leva pra tela vazia.",
          arquivos: ["src/ops/VendasParaRevisar.tsx", "src/ops/OpsApp.tsx", "src/ops/useVendasSemRevisao.ts", "supabase/migrations/0516_revisar_confirma_passageiro.sql"],
        },
        {
          id: "ops-acesso-app-automatico", titulo: "Venda consolidada libera o app", quem: "Sistema", tela: "automático (aparece no perfil do passageiro)",
          oque: "Quando a venda vira consolidada, cada pessoa ganha acesso ao app do viajante e fica liberada no ExpedAmigo (portal). Venda cancelada retira o acesso.",
          regras: ["Consolidar duas vezes não duplica.", "Pessoa removida da venda perde o acesso.", "Boas-vindas fica \"pendente\": hoje nada é enviado.", "O app nunca mostra valores.", "Erro aqui nunca trava consolidar ou cancelar."],
          proximos: [{ id: "ops-acesso-portal-link", quando: "Ops ainda manda o link" }, { id: "ops-sync-portal" }],
          status: "parcial", obs: "Nenhum envio automático. O app de celular NÃO existe ainda: o \"Copiar link de acesso\" dá 503 e agora manda usar o Portal do Viajante (23/12). Quem precisa dar acesso hoje usa o bloco do portal, logo acima.",
          arquivos: ["supabase/migrations/0487_app_acesso_venda_consolidada.sql", "src/expedicoes/acessoApp/AcessoAppDoPassageiro.tsx"],
        },
      ],
    },
    {
      nome: "Organizar a expedição",
      etapas: [
        {
          id: "ops-quadro", titulo: "Quadro de expedições", quem: "Operações", tela: "Ops › Expedições (Por expedição · Fases · Por ano · Tabela)",
          oque: "Por expedição: uma coluna por expedição (destino + temporada, ex.: Japão e China · mar e Japão e China · out separadas) com as turmas (G1, G2…), em ordem de saída no ano. Fases: Vendendo (+120 dias), Preparação (31–120), Embarque (até 30), Em viagem, Pós-viagem (60 dias).",
          regras: ["A fase sai sozinha das datas.", "Canceladas ficam num botão à parte.", "\"Fixar esta visão\" vale só neste navegador.", "Atalhos: Pronto pro app, Saúde, Resumo."],
          proximos: [{ id: "ops-cockpit" }], status: "nao-testado",
          arquivos: ["src/expedicoes/lista/central/CentralExpedicoes.tsx", "src/expedicoes/lib/quadroFases.ts"],
        },
        {
          id: "ops-pacotes", titulo: "Pacotes personalizados", quem: "Operações", tela: "Ops › Pacotes (Kanban · Fases · Lista) e Rel › Pacotes",
          oque: "Os pacotes personalizados vendidos pelo comercial, com a mesma ficha de viagem do Rel. Kanban (padrão): cada pacote na etapa da Esteira em que está — Sem data, Bastão, Revisão, D-30, D-7, D-3, Check-in, Em viagem, Retorno, Concluídos — com a situação da etapa, a linha das 8 etapas (verde feita, vermelha atrasada, cinza ainda não abriu) e tarefas atrasadas. O Ops só lê; quem edita é o Relacionamento.",
          regras: ["Só entra o que é \"Pacote de Viagens\" no Bitrix (aéreo, seguro e Outros ficam fora).", "Banco só deixa o Rel gravar.", "Kanban usa a mesma regra da Esteira: a coluna é a 1ª etapa não feita; atrasadas primeiro.", "Operações lê as etapas (0525) mas não conclui: concluir é na ficha da viagem, pelo Rel."],
          proximos: [{ id: "ops-eventos-viagem" }], status: "nao-testado", obs: "Kanban no ar desde 11/12; falta testar logado.",
          arquivos: ["src/expedicoes/lista/pacotes/PacotesPersonalizados.tsx", "src/expedicoes/lista/pacotes/KanbanPacotes.tsx", "supabase/migrations/0525_pacotes_kanban_ops_le_etapas.sql"],
        },
        {
          id: "ops-cockpit", titulo: "Painel da expedição", quem: "Operações", tela: "Expedição › Visão geral · Passageiros · Logística · Checklist · Financeiro · Arquivos · App do viajante · Histórico",
          oque: "Cabeçalho com fase, datas, líderes, responsáveis e botão \"Portal do líder\". Cada aba cuida de uma parte. Enxugado em 08/12.",
          regras: ["Logística = só Rooming.", "Financeiro = \"Em breve\".", "A aba Documentos saiu: documento vai no perfil do passageiro."],
          proximos: [{ id: "ops-cadastro" }, { id: "ops-passageiros-docs" }, { id: "ops-rooming" }, { id: "ops-checklist" }, { id: "ops-historico" }],
          status: "no-ar", arquivos: ["src/expedicoes/detalhe/ExpedicaoDetalhe.tsx"],
        },
        {
          id: "ops-historico", titulo: "Histórico: quem mexeu em quê", quem: "Sistema", tela: "Expedição › Histórico",
          oque: "Toda alteração na expedição fica registrada: quem fez, quando, em quê e o que mudou (de → para). Filtro por assunto e por pessoa, em páginas de 50.",
          regras: ["Cobre expedição, passageiros, documentos, Rooming (quartos e quem está em cada quarto), voos, avisos, informações, passeios, checklist e custos.", "Desde 11/12 grava o nome de quem mexeu pelo QS; antes disso aparece \"sem nome registrado\".", "Passageiro que mudou de expedição aparece nas duas.", "Dado de saúde só aparece pra quem pode ver saúde.", "A cópia automática do sistema antigo não entra."],
          status: "nao-testado", obs: "No ar desde 11/12; falta testar logado.", arquivos: ["src/expedicoes/detalhe/abas/AbaHistorico.tsx", "supabase/migrations/0524_historico_expedicoes.sql"],
        },
        {
          id: "ops-cadastro", titulo: "Datas, vagas e responsável", quem: "Operações", tela: "Expedição › Editar / Nova expedição",
          oque: "Ano, datas, vagas planejadas, cortesias, preço, responsável operacional e comercial. Ao criar, pede primeiro o ano.",
          regras: ["Vagas ocupadas = pagantes Pré-reserva ou Confirmado + fila.", "Pacote não tem checklist de grupo, rooming nem roteiro do líder."],
          proximos: [{ id: "ops-aviso-vagas" }, { id: "ops-lideres" }], status: "no-ar", arquivos: ["src/expedicoes/lista/FormExpedicao.tsx"],
        },
        {
          id: "ops-aviso-vagas", titulo: "Aviso: acima das vagas", quem: "Sistema", tela: "sininho do Operacional",
          oque: "A cada 5 min confere expedições que não embarcaram. Passou do limite de vagas → avisa na hora, quando o número muda e toda segunda.",
          regras: ["Só vale com limite cadastrado.", "Líder tem que estar como \"Líder\", não \"Pagante\"."],
          proximos: [{ id: "ops-lideres" }], status: "no-ar", arquivos: ["supabase/migrations/0490_avisos_vagas_acima.sql"],
        },
        {
          id: "ops-lideres", titulo: "Dois líderes com acesso", quem: "Líder", tela: "Expedição › Passageiros (tipo Líder) + Portal do líder",
          oque: "Toda expedição de grupo deve ter 2 líderes como passageiro tipo Líder. O líder entra na Área do Líder do portal com CPF e senha e vê os viajantes, até sem internet.",
          regras: ["Aviso de \"faltam líderes\" toda segunda; a 60 dias do embarque, um por expedição.", "Régua: líder com acesso = tem senha."],
          proximos: [{ id: "ops-acesso-portal-link" }, { id: "ops-pronto-app" }],
          status: "parcial", obs: "Controle no ar, mas em 08/12 15 de 20 expedições futuras não tinham líder.",
          arquivos: ["supabase/migrations/0491_avisos_lideres.sql", "supabase/migrations/0507_regua_lider_com_acesso.sql"],
        },
      ],
    },
    {
      nome: "Preparar os viajantes",
      etapas: [
        {
          id: "ops-inscricao", titulo: "Viajante preenche a inscrição", quem: "Cliente", tela: "Portal /inscricao → Ops › Vendas novas › Inscrições",
          oque: "O viajante preenche o formulário no portal. A inscrição chega pelo sync e Ops ou Rel aprova, recusa ou restaura. \"Quem falta responder\" mostra os pendentes.",
          regras: ["Filtro \"Só com alerta de saúde\".", "\"Preciso emitir receita\" vai pro menu Receitas ao aprovar."],
          proximos: [{ id: "ops-saude", quando: "alerta de saúde" }, { id: "ops-rooming", quando: "informou acompanhante" }],
          status: "no-ar", arquivos: ["src/expedicoes/paginas/Inscricoes.tsx"],
        },
        {
          id: "ops-passageiros-docs", titulo: "Ficha e documentos", quem: "Operações", tela: "Expedição › Passageiros",
          oque: "Uma linha por passageiro: Passaporte, Seguro, Formulário, Quarto, Pagamento, Passagem. As exigências nascem sozinhas pelo destino.",
          regras: ["Visto saiu da tabela em 08/12.", "Falta de documento aparece em amarelo, nunca vermelho.", "Divergência ficha × passageiro vai pra \"Arrumar cadastros\".", "Perfil único (10/12): em toda a área de Expedições, clicar numa pessoa abre o MESMO perfil (abas Passageiro, Prontidão, Saúde, Expedições, Cliente). A página completa, a gaveta de prontidão e o perfil do Clube de viajantes saíram.", "Relacionamento (10/12, 0521): vê Expedições só para leitura, mas sobe, renomeia, muda de pasta e apaga ARQUIVOS (da expedição e do passageiro). O resto continua só com Ops e Financeiro.", "Liberação individual (18/12, 0539): gestor/admin pode marcar uma pessoa de outro setor para EDITAR as Expedições como o Operacional, sem mudar o papel dela (qs_users.exp_edita). A primeira liberada foi uma pessoa do Relacionamento.", "Extensão da viagem (10/12, 0522): quando o passageiro não volta com o grupo (ex.: no último dia segue para um pacote personalizado), o Ops usa \"+ Estende a viagem\" no perfil. Cria a extensão nesta expedição e um pacote personalizado ligado, que aparece em Pacotes para o Relacionamento montar voos, hotel e vouchers. Quem estende ganha o selo \"↪ extensão\" na lista de passageiros e no Rooming; a ficha do pacote mostra de qual expedição veio.", "Coluna PASSAGEM (23/12): quando a venda do QS não diz se o aéreo está incluso, vale o campo \"Passagem Aérea\" do card do Bitrix. Se a pessoa tem MAIS DE UM card na janela da viagem (card repetido, negócio avulso), vale o da própria expedição, depois o do negócio dela, depois o de embarque mais perto — nessa ordem, sempre igual. Antes valia um card qualquer: um negócio solto dizendo \"Não inclusa\" pintava de vermelho quem comprou o aéreo com a gente."],
          proximos: [{ id: "ops-alertas-prazo" }, { id: "ops-saude" }, { id: "ops-pronto-app" }],
          status: "no-ar", arquivos: ["src/expedicoes/passageiros/MatrizPassageiros.tsx", "src/expedicoes/lib/cockpit/passagem.ts", "src/expedicoes/passageiros/aereoDados.ts"],
        },
        {
          id: "ops-saude", titulo: "Fila de saúde pro médico", quem: "Operações", tela: "Ops › Expedições › Saúde · médico",
          oque: "Quem declarou problema de saúde passa por: Inscrição com alerta → Declarou → Laudo → Receita a enviar → Liberado (ou Não apto). Tem lista de restrições alimentares pronta pro fornecedor.",
          regras: ["Veem: Operações, gestão do Rel e o papel médico.", "Nada é enviado daqui: só copia o texto."],
          proximos: [{ id: "ops-pronto-app" }], status: "no-ar", arquivos: ["src/expedicoes/paginas/Saude.tsx"],
        },
        {
          id: "ops-rooming", titulo: "Rooming: quem divide quarto", quem: "Operações", tela: "Expedição › Logística › Rooming",
          oque: "Quartos por hotel com uma vaga desenhada por lugar. O Ops clica na vaga livre e escolhe quem entra; quem pediu pra dividir aparece primeiro. Baixa Excel. Os quartos vêm agrupados por tipo (Single → Duplo → Twin → Triplo → Compartilhado) e, dentro do tipo, pelo número. No topo, uma linha \"Quem divide com quem\" resume os pedidos, abre a lista ao clicar e deixa o Ops TRAVAR duas pessoas na mão, sem depender de ninguém ter declarado nada (22/12).",
          regras: ["Cada um mostra \"divide com X · origem\" (Ops, Venda, Inscrição ou App).", "O banco barra quarto lotado, separar quem viaja junto, cancelado e 2 quartos no mesmo hotel.", "Quem sai da expedição sai do quarto sozinho.", "Clicar no nome (ou no \"divide com\") abre o perfil da pessoa ali mesmo, sem sair do Rooming (10/12).", "Ordem dos quartos: por tipo (Single → Duplo → Twin → Triplo → Compartilhado), depois pelo número; quando há divisão G1/G2, primeiro por grupo. Vale no board, no Excel e na conferência (17/12).", "A linha do topo marca em vermelho quem pediu pra ficar junto e está em quartos diferentes, e diz quantas pessoas estão sem sexo informado — sem esse dado o sistema não sugere par entre quem não se conhece (22/12).", "\"+ manter duas pessoas juntas\": o Ops escolhe duas e trava. Vira \"viajam juntos\", então puxar uma pro quarto leva a outra e o banco barra deixá-las separadas no mesmo hotel. \"Soltar\" desfaz. Serve pra quem nunca declarou acompanhante (22/12)."],
          proximos: [{ id: "ops-eventos-viagem", quando: "trocou quarto" }, { id: "ops-pronto-app" }],
          status: "nao-testado", obs: "Clique de alocar não testado com dado real. O campo sexo está vazio em toda a base (ninguém pergunta na inscrição), então a sugestão de par entre desconhecidos não roda.", arquivos: ["src/expedicoes/rooming/RoomingBoard.tsx", "src/expedicoes/rooming/calculos.ts", "src/expedicoes/rooming/PedidosResumo.tsx", "src/expedicoes/rooming/origem.ts"],
        },
        {
          id: "ops-checklist", titulo: "Checklist por fase", quem: "Operações", tela: "Expedição › Checklist (Timeline, Gráfico, Kanban)",
          oque: "Tarefas da expedição por fase, com setor, quem marcou e quando. Nasce do padrão; dá pra criar tarefa avulsa.",
          regras: ["Filtros Minhas tarefas e Atrasadas.", "Só o Ops edita o padrão."],
          proximos: [{ id: "ops-pronto-app" }], status: "no-ar", arquivos: ["src/expedicoes/detalhe/abas/AbaChecklist.tsx"],
        },
        {
          id: "ops-pronto-app", titulo: "Régua \"Pronto pro app\"", quem: "Sistema", tela: "selo no painel + atalho na lista",
          oque: "Percentual de prontidão: Montagem → Vendas → Documentos → Quartos → Voos → Roteiro → Pré-embarque → Em viagem → Pós-viagem. Cada item leva pra aba que resolve.",
          regras: ["Sem critério de valor (o app não mostra dinheiro).", "Pré-embarque a partir de 120 dias: contato de emergência, localizador, líder com acesso."],
          proximos: [{ id: "ops-app-aba" }], status: "no-ar", arquivos: ["src/expedicoes/lib/prontidaoApp.ts"],
        },
      ],
    },
    {
      nome: "Portal e app do viajante",
      etapas: [
        {
          id: "ops-app-aba", titulo: "Ops edita o que o viajante vê", quem: "Operações", tela: "Expedição › App do viajante",
          oque: "Prévia da tela do viajante com cada seção (roteiro, voos, voucher, passeios, avisos) marcada ✓ ½ ✗ e botão Editar. Mostra quem já entrou. No roteiro, as \"Fotos do dia\" aceitam arrastar a imagem do computador direto pra cima do bloco.",
          regras: ["A prévia só lê.", "O app não mostra valores.", "Fotos do dia: dá pra arrastar do computador ou usar \"Enviar fotos\". Arquivo que não é imagem fica de fora, com aviso (18/12)."],
          proximos: [{ id: "ops-eventos-viagem" }, { id: "ops-sync-portal" }],
          status: "parcial", obs: "Não testado logado; o \"app novo\" ainda não existe (só a API).",
          arquivos: ["src/expedicoes/detalhe/abas/AbaApp.tsx", "src/expedicoes/portal/RoteiroInline.tsx"],
        },
        {
          id: "ops-acesso-portal-link", titulo: "Mandar o link de acesso", quem: "Operações", tela: "Vendas novas / Acessos ao portal / perfil do passageiro / ficha do cliente (o Relacionamento também manda)",
          oque: "Um clique gera o link do portal (30 dias), libera o acesso e abre o WhatsApp com a mensagem pronta. O viajante cria a própria senha.",
          regras: ["Nada é enviado sozinho: alguém clica e manda.", "Sem telefone: copia a mensagem.", "Quem gera: Operações, Relacionamento (mesmo só lendo) e admin — a mesma regra do servidor. Até 23/12 o bloco \"ExpedAmigo (portal do viajante)\" no perfil do passageiro só aparecia pra admin, então o Relacionamento não achava o link.", "Só admin reseta a senha de quem já criou a dela.", "Precisa do CPF: é o login do portal."],
          proximos: [{ id: "ops-sync-portal" }, { id: "ops-viajante-portal" }],
          status: "no-ar", obs: "23/12: EXP_ESPELHO_LIGADO já saiu da Vercel (amigo-status responde espelho=false), então o modo validação não trava mais nada.", arquivos: ["api/_expAcesso.js", "src/expedicoes/passageiros/blocos.tsx"],
        },
        {
          id: "ops-sync-portal", titulo: "QS e portal trocam dados", quem: "Sistema", tela: "automático (a cada 2 min)",
          oque: "Tudo que muda nas expedições do QS vai pro portal (sistema-expedicoes.vercel.app) por /api/qs-sync. Na volta vem senha, primeiro acesso, inscrição e anexos.",
          regras: ["/amigo, /lider e /inscricao redirecionam pro portal.", "Só por API, com segredo.", "O que volta não entra de novo na fila."],
          proximos: [{ id: "ops-viajante-portal" }], status: "no-ar", arquivos: ["api/_expPortalSync.js", "supabase/migrations/0504_exp_portal_fila.sql"],
        },
        {
          id: "ops-viajante-portal", titulo: "Viajante usa o ExpedAmigo", quem: "Cliente", tela: "sistema-expedicoes.vercel.app/amigo e /lider",
          oque: "O viajante entra com CPF e senha e vê roteiro, voos, vouchers, informações e avisos. O líder vê passageiros, prontidão e documentos.",
          regras: ["Só vê quem está liberado e não cancelado."],
          proximos: [{ id: "ops-alertas-prazo" }, { id: "ops-em-viagem" }, { id: "ops-acessos-portal" }], status: "no-ar", arquivos: ["api/_portalCarga.js"],
        },
        {
          id: "ops-acessos-portal", titulo: "Log de acesso ao portal", quem: "Operações", tela: "Ops › Gestão › Acessos ao portal · Rel › Expedições › Acessos ao portal",
          oque: "Quem entrou no Portal do Viajante, quando, se abriu a viagem e se baixou PDF/voucher. Dá pra ver cada acesso ou por pessoa (último acesso, quantas entradas, quem foi liberado e nunca entrou), por período e por viagem.",
          regras: ["Os acessos chegam do portal pela troca automática (a cada 2 min).", "Só CPF, evento e hora: sem IP nem aparelho.", "O login não diz a viagem: no filtro por viagem conta pelo CPF de quem está nela.", "Páginas de 50: o banco manda só a página aberta (0516)."],
          status: "nao-testado", obs: "De volta ao menu em 09/12; falta testar logado.", arquivos: ["src/expedicoes/paginas/AcessosAmigo.tsx", "supabase/migrations/0516_acessos_portal_paginado.sql"],
        },
        {
          id: "ops-app-api", titulo: "API do app novo", quem: "Sistema", tela: "(o app de celular ainda não existe)",
          oque: "Login por código de 6 dígitos ou link, minhas viagens, ficha, linha do tempo e envio de documentos. Vale pra expedição e pacote.",
          regras: ["Sessão por aparelho, revogável.", "Não mostra valores."],
          proximos: [{ id: "ops-eventos-viagem" }],
          status: "desligado", obs: "API no ar, mas envio do código desligado (falta modelo Meta e Resend), falta APP_VIAJANTE_URL e o app não foi construído.",
          arquivos: ["api/app-viajante.js", "docs/app-viajante-api.md"],
        },
        {
          id: "ops-eventos-viagem", titulo: "Linha do tempo de atualizações", quem: "Sistema", tela: "Expedição › App do viajante › Atualizações",
          oque: "Mudança de voo, quarto, roteiro, aviso ou documento vira atualização sozinha (agrupada a cada 10 min). Ops ou Rel também publicam à mão.",
          regras: ["Se a mudança volta ao que era, a atualização some.", "Dá pra esconder do viajante.", "Ninguém recebe aviso no celular ainda."],
          status: "parcial", obs: "Só a API do app novo lê; o ExpedAmigo não mostra.", arquivos: ["src/viagem-eventos/AtualizacoesViajante.tsx"],
        },
      ],
    },
    {
      nome: "Embarque e viagem",
      etapas: [
        {
          id: "ops-alertas-prazo", titulo: "Avisos de prazo", quem: "Sistema", tela: "Expedições › Resumo + Rel › Minha rotina",
          oque: "Alertas por prazo antes do embarque. O Rel tem a rotina: Documentos (90 dias) → Revisão (60) → 30 → 7 → 3 → Check-in → Em viagem → Retorno.",
          regras: ["Passaporte sempre; cadastro, aéreo internacional e autorização de menor a 60 dias; vacina e seguro a 45; doméstico e RG a 30; contrato a 90.", "Check-in entra quando a janela abre (48h voo, 24h trem)."],
          proximos: [{ id: "ops-em-viagem" }], status: "no-ar", arquivos: ["src/expedicoes/lib/alertas/regras.ts", "src/rel/lib/etapasExpedicao.ts"],
        },
        {
          id: "ops-em-viagem", titulo: "Durante e depois da viagem", quem: "Operações", tela: "Quadro (Em viagem → Pós-viagem) + Checklist",
          oque: "A expedição muda de coluna sozinha pelas datas. A régua cobra as tarefas da semana e do pós-viagem. O Rel faz check-ins e o Retorno.",
          regras: ["Pós-viagem mostra quem voltou nos últimos 60 dias."],
          proximos: [{ id: "rel-em-viagem" }, { id: "rel-retorno" }], status: "no-ar", arquivos: ["src/expedicoes/lib/fase.ts"],
        },
      ],
    },
  ],
};
