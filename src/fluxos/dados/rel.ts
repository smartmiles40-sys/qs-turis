// Fluxo do RELACIONAMENTO (pós-venda), MARKETING e ferramentas de APOIO.
// Ids começam com "rel-", "mkt-" e "apo-".
import type { SetorFluxo } from "../tipos";

export const REL: SetorFluxo = {
  id: "relacionamento",
  nome: "Relacionamento",
  cor: "#0E7C6A",
  resumo: "Depois da venda: a viagem nasce, o Rel revisa, acompanha antes, durante e depois, atende no WhatsApp e puxa a recompra.",
  blocos: [
    {
      nome: "A viagem nasce",
      etapas: [
        {
          id: "rel-venda-vira-viagem", titulo: "Venda vira viagem", quem: "Sistema", tela: "automático (Viagens recebe o cartão)",
          oque: "A cada 30 min o QS lê o Bitrix: toda venda vira uma viagem do Rel ligada à ficha do cliente. Venda consolidada no QS também cria ou atualiza.",
          regras: ["Venda subida no QS só vira viagem quando é LANÇADA (consolidada): salva ou reservada ainda não aparece em Viagens.", "Painel e Calendário são só de pacote; venda só de aéreo fica em Viagens › Aéreo (e em Check-ins, quando tem voo).", "Conta como venda: \"Em emissão\" ou \"Ganho\" nos funis Comercial 1, Comercial 2, Operações, Pós-venda e Vendas Realizadas.", "Desistência/perdido → viagem cancelada.", "Negócio com \"ID pai\" é acompanhante.", "Cliente achado por CPF → contato → telefone.", "Dono vem de \"quem cuida no Relacionamento\"; sem ele, cai em \"sem dono\"."],
          proximos: [{ id: "rel-classificar" }, { id: "rel-arquivos-bitrix", quando: "card com anexos" }],
          status: "no-ar", arquivos: ["api/rel-viagens.js", "supabase/migrations/0423_venda_dono_do_rel.sql"],
        },
        {
          id: "rel-arquivos-bitrix", titulo: "Bilhetes do Bitrix viram documentos", quem: "Sistema", tela: "aba Arquivos da viagem",
          oque: "Bilhete, voucher e seguro anexados nos cards do Bitrix são baixados e guardados como documentos do cliente (a cada 5 min).",
          regras: ["O mesmo arquivo nunca entra duas vezes."],
          proximos: [{ id: "rel-revisao-ia" }], status: "no-ar", arquivos: ["api/_relBitrixArquivos.js"],
        },
        {
          id: "rel-classificar", titulo: "Classificar o tipo de serviço", quem: "Relacionamento", tela: "Viagens (\"para classificar\") e seletor no card",
          oque: "O tipo vendido decide quanto acompanhamento a viagem recebe. Sem tipo, o time classifica.",
          regras: ["Completo (pacote, aéreo, cruzeiro): esteira inteira.", "Leve (hotel, passeio): Revisão e D-3.", "Nenhum (seguro, concierge): fora da esteira.", "Expedição: cadência própria do grupo."],
          proximos: [{ id: "rel-bastao", quando: "completo/leve" }, { id: "rel-rotina", quando: "expedição" }],
          status: "no-ar", arquivos: ["src/rel/viagens/SeletorServico.tsx", "src/rel/lib/etapas.ts"],
        },
        {
          id: "rel-revisao-ia", titulo: "IA confere viagem e documentos", quem: "IA", tela: "card da viagem (Revisão da IA)",
          oque: "A IA lê bilhetes e vouchers e cruza com a venda (mesma viagem, voos, transfer, o que falta). Confere passaporte e RG contra a ficha.",
          regras: ["Viagem: a cada 5 min, quem embarca em até 90 dias e ganhou arquivo novo.", "Documentos: a cada 2h.", "A IA aponta; quem corrige é o time."],
          proximos: [{ id: "rel-revisao-venda" }], status: "no-ar", arquivos: ["api/rel-viagem-ia.js", "api/rel-docs-ia.js"],
        },
      ],
    },
    {
      nome: "Esteira antes do embarque",
      etapas: [
        {
          id: "rel-bastao", titulo: "Passagem de bastão", quem: "Relacionamento", tela: "Minha rotina + topo do card",
          oque: "Reunião Comercial × Rel sobre o que foi vendido e prometido, e a mensagem de boas-vindas do Rel ao cliente.",
          regras: ["Prazo: venda + 2 dias.", "A mensagem de apresentação NÃO é automática: o envio é manual."],
          proximos: [{ id: "rel-revisao-venda" }],
          status: "parcial", obs: "Tudo manual; quase nenhuma etapa da esteira concluída até 24/11.", arquivos: ["src/rel/viagens/EtapasViagem.tsx"],
        },
        {
          id: "rel-revisao-venda", titulo: "Revisão da venda emitida", quem: "Relacionamento", tela: "Minha rotina + card da viagem",
          oque: "Conferir proposta × emitido: nomes iguais ao passaporte, voos, hotéis, transfers, seguro e dados pessoais.",
          regras: ["Prazo: venda + 5 dias."],
          proximos: [{ id: "rel-checagens" }], status: "no-ar",
        },
        {
          id: "rel-emissao-futura", titulo: "Emissões que abrem depois", quem: "Relacionamento", tela: "aba Emissão futura + Minha rotina",
          oque: "Itens que só podem ser emitidos perto da data (ex.: trem-bala, 90 dias antes) viram atividade no dia certo.",
          regras: ["Aguardando → aberta → urgente (7 dias) → vencida.", "Regras editáveis só pela gestão."],
          proximos: [{ id: "rel-checagens" }], status: "no-ar", arquivos: ["src/rel/viagens/EmissaoFutura.tsx"],
        },
        {
          id: "rel-checagens", titulo: "Checagens D-30, D-7, D-3", quem: "Relacionamento", tela: "Minha rotina + card da viagem",
          oque: "Três conferências antes do embarque (\"mudou algo na reserva?\"). No D-7 vão as informações finais ao cliente.",
          regras: ["Viagem leve só tem o D-3."],
          proximos: [{ id: "rel-checkin" }], status: "no-ar",
        },
        {
          id: "rel-alteracao-voo", titulo: "IA lê alterações de voo", quem: "IA", tela: "Viagens › Alterações de voo",
          oque: "A IA lê a caixa reservas@ a cada 5 min, acha a viagem e propõe a correção. Alguém do Rel confere e aplica.",
          regras: ["A IA nunca muda sozinha.", "Anexo PDF não é lido."],
          proximos: [{ id: "rel-checagens" }],
          status: "desligado", obs: "Faltam RESERVAS_IMAP_USER e RESERVAS_IMAP_SENHA na Vercel.", arquivos: ["api/rel-email-reservas.js"],
        },
        {
          id: "rel-checkin", titulo: "Check-in de todos os voos", quem: "Relacionamento", tela: "Minha rotina + Check-ins",
          oque: "O time faz o check-in de cada voo e manda os cartões de embarque. A etapa fecha sozinha no último voo.",
          regras: ["Entra no dia quando a janela abre (48h voo, 24h trem).", "Check-in feito no Expedições aparece no Rel e vice-versa."],
          proximos: [{ id: "rel-em-viagem" }], status: "nao-testado", arquivos: ["src/rel/viagens/RotinaRel.tsx"],
        },
        {
          id: "rel-rotina", titulo: "Minha rotina: fila do dia", quem: "Relacionamento", tela: "Minha rotina (topo do Rel)",
          oque: "Fila única do time: check-ins → emissões → solicitações → expedições (D-90 até Retorno) → pacotes. Ação em 1 clique.",
          regras: ["\"Depois →\" e \"Falei com o cliente, aguardando\" (volta na data).", "Fila do time todo, sem distribuição por pessoa."],
          status: "nao-testado", obs: "\"Só as minhas\" fica vazio enquanto as viagens não têm dono.", arquivos: ["src/rel/lib/rotina.ts"],
        },
        {
          id: "rel-quadro-cadastros", titulo: "Quadro de cadastros", quem: "Relacionamento", tela: "Cadastros (menu, em Carteira)",
          oque: "Todos que já compraram, em duas colunas: Dados incompletos e Dados completos. Cada cartão mostra o que falta e abre a ficha pra preencher.",
          regras: [
            "Ninguém arrasta: preencheu o último dado, o cartão passa sozinho pra completos; apagou, volta.",
            "Todos: nome completo, CPF e nascimento. Quem comprou: também telefone, e-mail e endereço.",
            "CPF é a chave da pessoa, passaporte é a segunda. CPF que já está em outra ficha: mostra as duas e junta com um clique. CPF diferente nunca junta (0538).",
            "Passaporte e validade só em viagem internacional; validade que acaba antes da volta conta como falta.",
            "Acompanhante tem cartão próprio e não precisa de telefone, e-mail nem endereço.",
            "Abre em \"Viagem pela frente\", quem embarca antes no topo; \"Todos que compraram\" traz os antigos.",
          ],
          status: "nao-testado", obs: "Precisa da 0536 no banco.", arquivos: ["src/rel/clientes/QuadroCadastrosPage.tsx", "supabase/migrations/0536_quadro_de_cadastros.sql"],
        },
      ],
    },
    {
      nome: "Viagem e pós-viagem",
      etapas: [
        {
          id: "rel-em-viagem", titulo: "Cliente em viagem", quem: "Relacionamento", tela: "Esteira › Em viagem; Atendimento › ✈ Em viagem",
          oque: "Quem está viajando, onde está, onde dorme hoje e o próximo passo. As conversas dessas pessoas têm prioridade.",
          regras: ["Vai até o último voo da volta."],
          proximos: [{ id: "rel-retorno", quando: "voltou" }], status: "no-ar", arquivos: ["src/rel/viagens/EsteiraPage.tsx"],
        },
        {
          id: "rel-retorno", titulo: "Retorno: boas-vindas e pesquisa", quem: "Relacionamento", tela: "Minha rotina (etapa Retorno)",
          oque: "Boas-vindas de volta, envio da pesquisa e registro de recompra ou indicação.",
          regras: ["Janela: da volta até volta + 3 dias.", "Expedição: boas-vindas no grupo.", "Indicação: botão \"Cadastrar indicação\" no painel da conversa e na ficha do cliente (aba Compras). Vira lead quente do SDR."],
          proximos: [{ id: "rel-pesquisa" }, { id: "rel-recompra" }],
          status: "parcial", obs: "Manual. Indicação tem botão próprio desde 17/12.",
        },
        {
          id: "rel-pesquisa", titulo: "Pesquisa de satisfação", quem: "Cliente", tela: "página /pesquisa/<código>; Campanhas › Pesquisas",
          oque: "O time gera o link pra quem voltou nos últimos 60 dias. Nota 0–10, comentário e próximo destino. A tela calcula o NPS.",
          regras: ["Cada link responde uma vez.", "Nota 9+ com próximo destino = cliente quente."],
          proximos: [{ id: "rel-recompra" }], status: "no-ar", arquivos: ["api/rel-pesquisa.js"],
        },
        {
          id: "rel-recompra", titulo: "Recompra no pipeline do Rel", quem: "Relacionamento", tela: "Campanhas › Recompra; Pipeline de vendas",
          oque: "Quem voltou há 30–400 dias sem próxima viagem vira cartão: Oportunidade → Contato → Proposta → Negociação → Ganho/Perdido.",
          regras: ["O cliente fica com o Rel: não volta pro Comercial.", "Cartões automáticos (voltou, sem seguro, aniversário) existem mas estão desligados."],
          status: "parcial", obs: "Manual no ar; geradores automáticos desligados.", arquivos: ["src/rel/vendas/PipelinePage.tsx"],
        },
      ],
    },
    {
      nome: "Atendimento e comunicação",
      etapas: [
        {
          id: "rel-conversas", titulo: "WhatsApp do Rel", quem: "Relacionamento", tela: "Atendimento (Em viagem · Conversas · Grupos · Chamados)",
          oque: "O WhatsApp oficial do Rel dentro do QS. Cada vez que o cliente escreve abre um atendimento, que só fecha com Concluir e motivo.",
          regras: ["Volta em até 24h: reabre o mesmo atendimento.", "3 dias úteis sem resposta do cliente: fecha como \"sem retorno\".", "Mensagem nesse número nunca vira lead do Comercial sozinha. Indicação que escreve aqui vai pros SDRs pelo botão \"Enviar para os SDRs\" (painel à direita, em Indicações), com o nome de quem indicou (cliente com viagem comprada não vai).", "Botão ↗ abre solicitação a partir da conversa.", "Lista em páginas de 50 (Anterior/Próxima): o banco filtra e conta (Tudo, Pendentes, Não lidas, No Financeiro, Arquivadas, Em viagem e a busca); a cada 10 s atualiza só a página aberta."],
          proximos: [{ id: "rel-chamados", quando: "problema" }, { id: "apo-solicitacoes", quando: "pedido a outro setor" }, { id: "fin-atendimento", quando: "assunto de dinheiro" }],
          status: "no-ar", obs: "Páginas de 50 (09/12, 0517): não testado logado.", arquivos: ["src/rel/atendimento/AtendimentoPage.tsx", "api/_relEntrada.js", "supabase/migrations/0517_rel_conversas_paginadas.sql"],
        },
        {
          id: "rel-grupos", titulo: "Grupos de WhatsApp", quem: "Relacionamento", tela: "Atendimento › Grupos; card da viagem",
          oque: "Os grupos do número do Rel (ligação Evolution só de grupos): ler, responder, mandar mídia, administrar e ligar à viagem.",
          regras: ["Por essa ligação nunca sai mensagem pra uma pessoa.", "\"Conversar no privado\" abre o número oficial.", "Lista em páginas de 50, filtro e busca feitos no banco (09/12)."],
          status: "parcial", obs: "Leitura no ar; envio pelos grupos nunca confirmado; em 16/11 nenhum dos 194 grupos ligado a viagem.",
          arquivos: ["api/rel-grupos.js"],
        },
        {
          id: "rel-chamados", titulo: "Chamados de problema", quem: "Relacionamento", tela: "Atendimento › Chamados",
          oque: "Problema ou reclamação vira protocolo: Aberto → Em andamento → Aguardando → Resolvido.",
          regras: ["Resolver pede como foi resolvido.", "Vencido fica vermelho."],
          status: "no-ar", arquivos: ["src/rel/chamados/ChamadosPage.tsx"],
        },
        {
          id: "rel-link-documentos", titulo: "Cliente envia documentos", quem: "Cliente", tela: "página /documentos/<código>",
          oque: "O cliente abre no celular, sem login, e manda passaporte, RG e o que foi pedido, com foto da câmera.",
          regras: ["O link só mostra o primeiro nome.", "Arquivo vai pra armazenamento privado."],
          proximos: [{ id: "rel-revisao-ia" }], status: "no-ar", arquivos: ["src/rel/publico/DocumentosPublico.tsx"],
        },
        {
          id: "rel-disparos", titulo: "Disparos e fluxos (tipo ManyChat)", quem: "Relacionamento", tela: "Campanhas › Disparos",
          oque: "Mensagem em massa com modelo aprovado, fluxos com botões, etiquetas, link rastreado e Enviado/Entregue/Lido/Clicado. \"Subir lista\" cria fichas e etiqueta.",
          regras: ["400/dia, seg–sáb 9h–19h, 7 dias entre disparos pra mesma pessoa.", "Fluxo começa com bloco Template."],
          proximos: [{ id: "rel-conversas", quando: "cliente respondeu" }],
          status: "no-ar", obs: "Envio real desde 24/11; \"Subir lista\" não testado logado.", arquivos: ["src/rel/disparos/DisparosRelPage.tsx"],
        },
        {
          id: "rel-automacoes", titulo: "Mensagens automáticas por data", quem: "Sistema", tela: "Campanhas › Automações",
          oque: "Todo dia às 10h: aniversário, véspera e dia do embarque, pesquisa após a volta, \"1 ano da viagem\".",
          regras: ["Canal Tarefa: a mensagem cai no sino e alguém manda à mão.", "Canal WhatsApp: simulação.", "Toda automação nasce desligada."],
          proximos: [{ id: "rel-pesquisa" }],
          status: "parcial", obs: "Só o modo tarefa funciona; envio real precisa de REL_AUTOMACOES_ENVIO_REAL.", arquivos: ["api/_relAutomacoes.js"],
        },
      ],
    },
  ],
};

export const MKT: SetorFluxo = {
  id: "marketing",
  nome: "Marketing",
  cor: "#BE185D",
  resumo: "Links de entrada, conteúdo, grupos, e-mail, Instagram e tráfego. Boa parte está pronta no código esperando conexão.",
  blocos: [
    {
      nome: "Entrada e automações",
      etapas: [
        {
          id: "mkt-entradas", titulo: "Links de entrada e agendamento", quem: "Marketing", tela: "Marketing › Links de agendamento; Links e QR",
          oque: "Links de agendamento levam ao /agendar com UTMs (o lead e o card já nascem com elas). Links /e/<código> contam o clique e abrem WhatsApp ou Instagram num fluxo.",
          regras: ["Trocar o fluxo sem reimprimir o QR.", "Robô de pré-visualização não conta clique."],
          proximos: [{ id: "sdr-entrada-agendar", quando: "link de agendamento" }, { id: "mkt-automacoes", quando: "link /e" }],
          status: "parcial", obs: "Agendamento no ar; links /e dependem do número do Marketing.", arquivos: ["src/mkt/agendamento/LinksAgendamento.tsx"],
        },
        {
          id: "mkt-automacoes", titulo: "Fluxos automáticos", quem: "Sistema", tela: "Marketing › WhatsApp › Automações",
          oque: "Fluxos no número do Marketing: palavra-chave, boas-vindas, perguntas, esperas e \"pediu humano\".",
          regras: ["Responder pelo celular pausa o robô.", "Resposta ao Marketing nunca vira lead do SDR.", "A aba Conversas mostra 50 por página (‹ Anterior · Próxima ›); busca e filtros valem para todas as conversas, não só a página aberta."],
          proximos: [{ id: "mkt-disparo" }],
          status: "desligado", obs: "Não há número do Marketing cadastrado.", arquivos: ["api/_mktMotor.js"],
        },
        {
          id: "mkt-disparo", titulo: "Disparos oficiais", quem: "Marketing", tela: "Marketing › WhatsApp (disparos, recorrências, sequências)",
          oque: "Campanhas em massa com modelo aprovado pelo número do Marketing.",
          status: "desligado", obs: "Sem número e com simulação ligada. A tela \"Disparos em massa\" do Marketing é a mesma do Rel e funciona.",
          arquivos: ["api/_mktDisparoOficial.js"],
        },
        {
          id: "mkt-instagram", titulo: "Automações do Instagram", quem: "Sistema", tela: "Marketing › Instagram",
          oque: "Respostas automáticas a comentário, DM, menção e story do @ da agência.",
          regras: ["A aba DMs mostra 50 conversas por página (‹ Anterior · Próxima ›), com busca por @ ou nome."],
          proximos: [{ id: "mkt-automacoes" }],
          status: "desligado", obs: "Nenhuma conta conectada; faltam MKT_IG_APP_ID/SECRET/VERIFY_TOKEN.", arquivos: ["api/_mktInstagram.js"],
        },
      ],
    },
    {
      nome: "Canais e conteúdo",
      etapas: [
        {
          id: "mkt-grupos", titulo: "Campanhas em grupos", quem: "Marketing", tela: "Marketing › Grupos",
          oque: "Programa mensagens em vários grupos pelo chip do Marketing. O link /g/<nome> manda cada pessoa pro 1º grupo que não lotou.",
          regras: ["Envio só com MKT_GRUPOS_ENVIO na Vercel + \"envio ligado\" na tela.", "A virada: desligar o SendFlow e ligar o envio."],
          status: "desligado", obs: "Chip conectado, envio desligado; o SendFlow ainda faz esse papel.", arquivos: ["api/_mktGruposMotor.js"],
        },
        {
          id: "mkt-email", titulo: "E-mail marketing", quem: "Marketing", tela: "Marketing › E-mail",
          oque: "Editor em blocos, segmentos, sequências, abertura/clique e descadastro, com envio pelo Resend.",
          status: "desligado", obs: "Faltam RESEND_*, domínio e remetente; base vazia.", arquivos: ["api/_mktEmailMotor.js"],
        },
        {
          id: "mkt-trafego", titulo: "Tráfego Meta Ads com travas", quem: "Marketing", tela: "Marketing › Meta Ads",
          oque: "Lê as campanhas a cada 30 min, mostra verba e funil e avisa ou pausa a campanha que passou do limite.",
          status: "desligado", obs: "Faltam META_ADS_TOKEN e META_AD_ACCOUNT_ID.", arquivos: ["api/_mktTrafegoMotor.js"],
        },
        {
          id: "mkt-drive", titulo: "Drive do Marketing", quem: "Marketing", tela: "Marketing › Drive",
          oque: "Navega e busca no Drive compartilhado \"Marketing\" dentro do QS.",
          proximos: [{ id: "mkt-conteudo" }],
          status: "desligado", obs: "Faltam GOOGLE_SA_JSON e MKT_DRIVE_ID.", arquivos: ["api/_mktDriveSync.js"],
        },
        {
          id: "mkt-conteudo", titulo: "Planejamento e conteúdo", quem: "Marketing", tela: "Planejamento, Calendário, Quadro, Aprovações; portal da agência",
          oque: "Quadro de produção do orgânico: o tráfego pede peças, tudo passa por aprovação e a agência externa entra por portal próprio (#agencia).",
          regras: ["Menu muda pela visão: Orgânico, Tráfego ou Tudo.", "A agência só vê os cards dela."],
          status: "no-ar", arquivos: ["src/mkt/conteudo/QuadroPage.tsx", "src/agencia/AgenciaApp.tsx"],
        },
      ],
    },
  ],
};

export const APOIO: SetorFluxo = {
  id: "apoio",
  nome: "Ferramentas de todos",
  cor: "#334155",
  resumo: "O que vale pra todos os setores: pedidos entre áreas, avisos, Kanban do Bitrix, gestão e alarmes.",
  blocos: [
    {
      nome: "Entre setores",
      etapas: [
        {
          id: "apo-solicitacoes", titulo: "Solicitações entre setores", quem: "Todos", tela: "menu Solicitações + botão ↗ na conversa, viagem, ficha e lead",
          oque: "Pedido de um setor pro outro (cotação, emissão, alteração, documentos), sempre ligado a um cliente, com prazo em horas úteis.",
          regras: ["Nova → em andamento ⇄ aguardando → concluída/recusada/cancelada.", "Sem dono em 2h úteis: acende pro gestor.", "Anexos na criação, comentários e conclusão."],
          status: "no-ar", arquivos: ["src/solicitacoes/SolicitacoesPage.tsx"],
        },
        {
          id: "apo-reportar-ti", titulo: "Pedir pro TI (erro, alteração ou ideia)", quem: "Todos", tela: "botão direito em qualquer tela → Reportar para o TI · ou + Nova solicitação na Pipeline de Tecnologia",
          oque: "Pelo botão direito o Chrome pergunta \"Permitir\" e tira o print da aba (com um círculo onde a pessoa clicou). A pessoa escolhe o que é (Erro, Alteração ou Ideia nova), a prioridade, dá um nome e uma observação, e o pedido entra na Pipeline de Tecnologia em Novo.",
          regras: ["Vai junto: print, endereço da tela, área, tamanho da tela e navegador.", "Sem o Permitir: tela leve vai com print redesenhado; tela pesada (ex.: Fila de hoje) vai sem print.", "A pessoa pode tirar o print antes de enviar.", "Campo de texto, texto selecionado, link e Shift + botão direito continuam com o menu normal do navegador."],
          proximos: [{ id: "apo-reportes-ti" }],
          status: "nao-testado", obs: "No ar desde 09/12; falta testar com reporte real.",
          arquivos: ["src/reporteTi/BotaoDireito.tsx", "src/reporteTi/captura.ts", "supabase/migrations/0513_reportes_ti.sql"],
        },
        {
          id: "apo-reportes-ti", titulo: "Pipeline de Tecnologia", quem: "Gestor", tela: "Trocar de setor › Tecnologia · ou Como funciona › Pipeline de Tecnologia (#ti)",
          oque: "Todo pedido pro TI num quadro: Novo → Na fila → Em andamento → Em teste → Concluído (ou Descartado). O TI arrasta os cartões, define responsável, tipo e prioridade e responde. Em teste, quem pediu confere: Funcionou (vai pra Concluído) ou Ainda com problema (volta pra Em andamento com o porquê).",
          regras: ["TI = Master, Everton e Luiz Victor (lista no banco, não todos os admins); os outros veem só os próprios pedidos.", "Pedido novo → sino do TI; ficou com alguém → sino dessa pessoa.", "Em teste / Concluído / Descartado → sino de quem pediu, com a resposta.", "Voltou do teste → sino do responsável.", "Dentro da coluna: urgente primeiro, depois o mais antigo."],
          status: "nao-testado", obs: "Feito 09/12 (0514); falta testar logado.", arquivos: ["src/reporteTi/ReportesApp.tsx", "supabase/migrations/0514_pipeline_ti.sql"],
        },
        {
          id: "apo-avisos", titulo: "Avisos: sino e bip", quem: "Todos", tela: "sino de cada área",
          oque: "Avisos pessoais: pedido novo, comentário, prazo vencendo, reunião em 10 min, esteira do dia, expedição acima das vagas.",
          regras: ["Cada aviso sai uma vez.", "Lidos somem em 30 dias.", "O clique abre a tela certa, trocando de área."],
          status: "no-ar", arquivos: ["src/avisos/AvisosProvider.tsx", "api/avisos.js"],
        },
        {
          id: "apo-bolinha", titulo: "Bolinha do QS no Windows", quem: "Todos", tela: "app do Windows (\"Baixar a Bolinha\")",
          oque: "Bolinha por cima de todos os programas com o número de avisos e atalhos: Avisos, Nova solicitação, Buscar, Hoje e Perguntar.",
          status: "no-ar", arquivos: ["src/bolinha/BolinhaApp.tsx"],
        },
        {
          id: "apo-kanban", titulo: "Kanban dos 16 funis", quem: "Todos", tela: "item Kanban no menu de cada área",
          oque: "Cópia do Kanban do Bitrix (~25 mil negócios) com ficha e linha do tempo única. Arrastar, comentar e editar grava no Bitrix também.",
          regras: ["Cada setor vê os seus funis.", "Leitura do Bitrix a cada 2 min.", "Usuário novo do Bitrix precisa entrar no mapa de usuários."],
          status: "parcial", obs: "Arrastar/comentar não testados (escrevem no Bitrix real); permissões por papel só na branch kanban-bitrix.",
          arquivos: ["src/kanban/KanbanApp.tsx", "docs/KANBAN.md"],
        },
      ],
    },
    {
      nome: "Gestão e saúde do sistema",
      etapas: [
        {
          id: "apo-gestao", titulo: "Painel de Gestão", quem: "Gestor", tela: "#gestao",
          oque: "\"Precisa de atenção hoje\" com botão pra resolver, números de cada setor e quem fez o quê no SDR e Closer.",
          regras: ["Só admin, gestor e co-coordenador."], status: "no-ar", arquivos: ["src/gestao/GestaoApp.tsx"],
        },
        {
          id: "apo-alarmes", titulo: "Alarmes das rotinas", quem: "Sistema", tela: "sino de admin e gestores",
          oque: "A cada 15 min (seg–sáb 8h–20h) avisa quando algo quebra: WhatsApp parado, poucos leads, reunião que não subiu pro Bitrix, rotina parada.",
          regras: ["Só lê, não corrige."], status: "no-ar", arquivos: ["api/qs-alertas.js"],
        },
        {
          id: "apo-saude-whatsapp", titulo: "Saúde dos números do WhatsApp", quem: "Sistema", tela: "Configurações › WhatsApp (Meta) › Saúde dos números na Meta",
          oque: "Vigia cada número na Meta (qualidade, limite por dia, restrição, modelo pausado) e avisa antes e depois da punição.",
          regras: [
            "Aviso da Meta chega na hora pelo webhook; a cada ~20 min o QS também lê a situação de cada número.",
            "Alerta/atenção vira cartão no #ti (TI avisado) + sino do dono do número.",
            "Avisa antes: 10+ mensagens de marketing seguradas (131049/131050) ou 100+ modelos de marketing num número em 24 h.",
            "Número restringido: o QS barra modelo de marketing por ele (ou todo modelo, se a restrição for geral). Utilidade e conversa nas 24 h seguem.",
          ],
          proximos: [{ id: "apo-reportes-ti", quando: "alerta" }],
          status: "nao-testado", obs: "No ar 10/12 (0519). Vigia lendo os 4 números (todos verdes, 250/dia). Erro de ligação (SIP) não conta como problema de envio. Ainda não chegou aviso real de restrição.", arquivos: ["api/_metaSaude.js", "api/wa-calls.js", "src/components/sdr/settings/ConexaoMeta.tsx"],
        },
        {
          id: "apo-pessoa-bitrix", titulo: "Toda pessoa vira contato Bitrix", quem: "Sistema", tela: "ficha › Contato › \"Enviar agora\"",
          oque: "Pessoa criada no QS deveria nascer como contato no Bitrix, com fila de pendências.",
          status: "desligado", obs: "REL_PESSOA_BITRIX_LIGADO não existe; só o envio manual.", arquivos: ["api/_relPessoaBitrix.js"],
        },
        {
          id: "apo-prioridades", titulo: "Prioridades diárias", quem: "Relacionamento", tela: "#rel/prioridades (fora do menu)",
          oque: "Marca pacotes ou grupos prioritários e exige um check do dia por cartão.",
          status: "desligado", obs: "Saiu do menu em 16/11 por falta de uso; o endereço ainda abre.",
        },
      ],
    },
  ],
};
