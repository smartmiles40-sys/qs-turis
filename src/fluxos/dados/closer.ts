// Fluxo do CLOSER e da VENDA: da reunião marcada até a venda consolidada.
// Ids começam com "clo-".
import type { SetorFluxo } from "../tipos";

export const CLOSER: SetorFluxo = {
  id: "closer",
  nome: "Closer e venda",
  cor: "#1D4ED8",
  resumo: "Da reunião marcada até a venda consolidada: desfecho, pipeline espelhado no Bitrix e o Subir venda em 3 passos (Pix → contrato → consolidar).",
  blocos: [
    {
      nome: "Reunião",
      etapas: [
        {
          id: "clo-cartao-nasce", titulo: "Cartão nasce com a reunião", quem: "Sistema", tela: "automático (Closer › Pipeline › Aguardando reunião)",
          oque: "Quando o SDR agenda, o rodízio 1 pra 1 escolhe o closer e abre um cartão no pipeline dele. Se for expedição, já nasce com tipo Expedições e o preço da call por pessoa.",
          regras: ["Duas filas no rodízio: expedição e pacote. Só conta agendamento feito por SDR.", "O SDR não vê nem escolhe o closer.", "Pacote nasce com tipo Pacotes e sem valor.", "Uma pessoa só pode ter um cartão aberto.", "Cliente com card antigo no Bitrix entra por \"Trazer do Bitrix\"."],
          proximos: [{ id: "clo-agenda" }],
          status: "nao-testado", obs: "Rodízio no ar desde 08/12, sem teste logado como SDR.",
          arquivos: ["supabase/migrations/0450_forecast_do_cartao.sql", "src/closer/RodizioPage.tsx"],
        },
        {
          id: "clo-agenda", titulo: "Agenda e desfechos", quem: "Closer", tela: "Closer › Agenda (Agenda do dia, Reuniões, Mês, Meus desfechos, Falta agendar)",
          oque: "O closer vê as reuniões, entra no Meet e registra o desfecho de cada uma. \"Falta agendar\" lista quem está sem horário.",
          regras: ["Agenda trancada: reunião de dia anterior sem desfecho bloqueia as outras.", "Reunião sem link tem o botão \"Criar sala do Meet\"."],
          proximos: [{ id: "clo-realizada", quando: "aconteceu" }, { id: "clo-no-show", quando: "faltou" }, { id: "clo-reagendar", quando: "mudou horário" }, { id: "clo-nao-sal", quando: "desistiu" }],
          status: "no-ar", arquivos: ["src/closer/ReunioesCloser.tsx", "src/components/sdr/agenda/MeetingDetailModal.tsx"],
        },
        {
          id: "clo-realizada", titulo: "Reunião realizada", quem: "Closer", tela: "janela da reunião › Reunião realizada",
          oque: "O closer confirma valor previsto, o que o cliente quer e se é SAL (qualificado). O cartão anda sozinho e o Bitrix recebe os campos e muda de etapa.",
          regras: ["Valor e tipo obrigatórios (já vêm preenchidos).", "SAL obrigatório na 1ª reunião.", "Expedição → Em negociação; outro tipo → Em cotação.", "Falhou o envio pro Bitrix: aparece \"Reenviar pro Bitrix\".", "SAL aceito vira evento \"SAL\" na Meta (Stape → API de Conversões) pelo cron /api/meta-sal, de 10 em 10 min; só aceitos dos últimos 7 dias, até 5 tentativas (0512)."],
          proximos: [{ id: "clo-pipeline" }, { id: "clo-nao-sal", quando: "não é SAL" }],
          status: "no-ar", arquivos: ["src/components/sdr/agenda/DesfechoVenda.tsx", "api/_etapaRealizada.js", "api/meta-sal.js"],
        },
        {
          id: "clo-no-show", titulo: "Cliente não compareceu", quem: "Closer", tela: "janela da reunião › Não compareceu",
          oque: "O cartão vai pra No-show, o evento do Google Agenda é cancelado e o cliente aparece em \"Falta agendar\".",
          regras: ["Não pergunta SAL.", "Bitrix: \"No Show? = Sim\" e etapa No-Show."],
          proximos: [{ id: "clo-reagendar", quando: "marcou de novo" }, { id: "clo-perdido", quando: "desistiu" }],
          status: "no-ar", arquivos: ["src/lib/qs/meetings.ts"],
        },
        {
          id: "clo-reagendar", titulo: "Reagendar a reunião", quem: "Closer", tela: "janela da reunião ou Agenda › Falta agendar",
          oque: "Nova reunião ligada à anterior; o cartão vai pra Reagendamento e o desfecho é registrado de novo quando acontecer.",
          regras: ["Bitrix: data de reagendamento e etapa Reagendamento."],
          proximos: [{ id: "clo-agenda" }], status: "no-ar", arquivos: ["src/closer/ReunioesCloser.tsx"],
        },
        {
          id: "clo-nao-sal", titulo: "Não é SAL / desistiu", quem: "Closer", tela: "janela da reunião",
          oque: "\"Não é SAL\" ou \"Desistência\" (com motivo) marcam o lead como perdido e encerram as atividades abertas.",
          regras: ["Motivo obrigatório.", "Desistência vai pra coluna Cancelamento/Desistência do Bitrix."],
          status: "no-ar", arquivos: ["src/lib/qs/meetings.ts"],
        },
      ],
    },
    {
      nome: "Negociação",
      etapas: [
        {
          id: "clo-pipeline", titulo: "Pipeline espelhado no Bitrix", quem: "Closer", tela: "Closer › Pipeline (10 colunas, arrastar move)",
          oque: "Cada cliente é um cartão; toda mudança de etapa vai pro Bitrix na hora. A cada 10 min reenvia o que ficou pendente.",
          regras: ["Em cotação / Em negociação exigem tipo e valor.", "Proposta, contrato ou link de pagamento levam o cartão sozinho de Cotação pra Negociação.", "Aguardando emissão, Venda realizada e Venda cancelada só depois do Subir venda.", "Nunca puxa de volta card que já foi pra venda no Bitrix.", "Vai pro Bitrix: etapa, valor, tipo, motivo, responsável, pax/destino/datas.", "Kanban como tela principal (18/12, 0540): no Kanban › Comercial 1, o cartão mostra os selos da venda (Venda registrada, Fechada, Família, Contratos, Próxima ação) e a ficha tem \"Lançar Venda\": se o cliente ainda não tem venda, cria (o Trazer do Bitrix) e já abre o mesmo painel do Pipeline com o Registrar venda aberto, com o menu do lado (18/12). Arrastar no Kanban move o Pipeline com as mesmas regras (motivo, tipo e valor, Em Emissão e Venda realizada pelo painel) e o Pipeline manda pro Bitrix. Todos veem todos os cartões; só o closer dono ou a gestão movem e abrem a venda. As colunas \"Leads - Qualificação\" e \"SQL - Orçamentos e Propostas\" não existem no Pipeline: cartão com venda não vai pra elas.", "Menu (18/12): o Pipeline saiu do menu do Closer; no lugar, em Vendas, entrou o Kanban. Início e o endereço antigo (#closer/pipeline) abrem o Kanban no Comercial 1. Link pra uma venda (#closer/pipeline/<id>) continua abrindo o painel dela."],
          proximos: [{ id: "clo-perfil" }, { id: "clo-perdido", quando: "moveu pra Perdido" }],
          status: "no-ar", arquivos: ["src/closer/PipelinePage.tsx", "api/closer.js", "api/_closerBitrixPlano.js"],
        },
        {
          id: "clo-perfil", titulo: "Perfil do cliente", quem: "Closer", tela: "Pipeline › cartão aberto (Fechamento · Informações · Histórico)",
          oque: "Tudo do cliente numa tela: Ligar, WhatsApp, Abrir no Bitrix, os 3 passos da venda, contrato, próximo contato, ficha SPIN, conversa, propostas e reuniões.",
          regras: ["Mudar etapa pelo topo respeita as travas do pipeline.", "Trocar o responsável vai pro Bitrix.", "SDR do cartão: nasce com a SDR que agendou (ou a última SDR que teve o lead), nunca com o closer. O closer dono do cartão (ou o gestor) troca em \"SDR · trocar\" ou deixa \"sem SDR\"; é esse nome que conta na comissão e no resumo da venda.", "Cliente de indicação (o closer agendou, não tem SDR): o Bitrix fica sem SDR em \"Quem fez o agendamento\" — o nome do closer não vai mais pra lá. Trocar o SDR grava no Bitrix também (sem SDR = \"Não se aplica\").", "Comissão: closer no campo SDR do Bitrix não ganha comissão de SDR."],
          proximos: [{ id: "clo-info-venda" }, { id: "clo-quem-vai" }, { id: "clo-proposta" }, { id: "clo-pix" }],
          status: "no-ar", obs: "Trocar SDR (0515): ainda não testado logado.", arquivos: ["src/closer/NegocioPainel.tsx"],
        },
        {
          id: "clo-info-venda", titulo: "Informações da venda", quem: "Closer", tela: "cartão › Fechamento › coluna direita",
          oque: "Pax, valor, tipo, destino, datas e observações, salvos sozinhos 1 s depois de digitar.",
          regras: ["Tipo e valor são o forecast e vão pro Bitrix.", "Campo vazio não apaga o que está no Bitrix.", "Trava depois de consolidar, perder ou cancelar."],
          status: "no-ar", arquivos: ["src/closer/InfoDaVenda.tsx"],
        },
        {
          id: "clo-quem-vai", titulo: "Quem vai junto", quem: "Closer", tela: "cartão › Mais detalhes › Quem vai",
          oque: "Cadastra acompanhantes com vínculo (busca no QS e no Bitrix). Cada um ganha um card filho no Bitrix, na mesma coluna do principal.",
          regras: ["O pai fica só com o valor que sobra (o Dashboard não conta em dobro).", "Pai muda de etapa → filhos mudam juntos.", "O card filho copia do titular vendedor, SDR, responsável pela reunião, expedição e data da venda (só o que estiver vazio).", "Quem sai da venda libera a vaga."],
          status: "no-ar", arquivos: ["src/venda/EditarQuemVai.tsx", "api/_closerBitrixFamilia.js"],
        },
        {
          id: "clo-proposta", titulo: "Proposta / cotação", quem: "Closer", tela: "Closer › Propostas (\"Em breve\")",
          oque: "Gerar proposta pelo QS (com IA) está desligado. Hoje a proposta é feita por fora e anexada, se quiser, no Subir venda.",
          regras: ["Anexar proposta nunca bloqueia a venda."],
          status: "desligado", obs: "PROPOSTAS_NO_QS=false; a IA depende de PROPOSTAS_IA_LIGADA e migrations 0280/0290.",
          arquivos: ["src/propostas/disponivel.ts", "api/_propostaIa.js"],
        },
        {
          id: "clo-perdido", titulo: "Perdido (com motivo)", quem: "Closer", tela: "pipeline ou cartão › Perdido",
          oque: "O cliente não seguiu. O motivo vira a opção mais parecida do \"Motivo de perda\" no Bitrix.",
          regras: ["Se houve compromisso (vaga reservada, Pix ou parcela paga), vira cancelamento de venda.", "Bitrix: LOSE + motivo."],
          proximos: [{ id: "clo-cancelar", quando: "tinha compromisso" }],
          status: "no-ar", arquivos: ["supabase/migrations/0466_perdido_so_cancela_com_compromisso.sql"],
        },
      ],
    },
    {
      nome: "Subir venda (3 passos)",
      etapas: [
        {
          id: "clo-pix", titulo: "1. Receber o 1º pagamento", quem: "Closer", tela: "Card › Como subir a venda › Pagamentos › GERAR PIX",
          oque: "13/12: o closer digita o valor e gera o Pix no próprio Card (QR + copia e cola, Conta Simples, sem taxa). Quando cai, o Card marca sozinho (pago, quando, quem pagou) e soma Pago/Falta. 16/12: se o passageiro pagou DIRETO na chave Pix antes de gerar o QR, a linha de Pix (entrada / à vista) deixa \"Já pagou — anexar comprovante\" em vez de \"Gerar Pix\" — só um dos dois por linha. Depois, \"Registrar na venda\": o que vendeu (expedição: a turma) — valor e data já vêm preenchidos. Na expedição isso reserva a vaga; a venda passa a contar no Dashboard e o Bitrix vai pra \"Em Emissão / Pix Expedição\".",
          regras: ["Pix gerado no QS é conferido no extrato da Conta Simples (valor + horário; empate → nome de quem pagou × quem está na venda). Sem certeza: a Milena confere no Financeiro.", "A chave Pix da empresa nunca aparece na tela.", "Pagou direto na chave Pix: anexe o comprovante na linha (em vez de gerar o Pix). Entra como \"a conferir\": o Financeiro confere em Contas a receber e, conferido, conta como pago (soma no 1º pagamento que libera o Finalizar).", "Todos os Pix que caíram entram sozinhos nas linhas de pagamento da venda, sem repetir.", "Link de cartão (Pagar.me/Asaas): sai no nome e no CPF de QUEM PAGA aquela linha — a pessoa escolhida em \"De quem é este pagamento?\" (22/12). \"Um paga por todos\" ou linha sem pessoa = o comprador. Falta o CPF dessa pessoa: preencher em Quem viaja junto. O atalho de gravar CPF na ficha só aparece pro comprador, pra não gravar na ficha errada.", "Ainda não: reservar a vaga sozinho com o Card fechado (precisa de função nova no banco do QS) e cartão Pagar.me/Asaas.", "Faltou algo pra reservar: salva e avisa \"vaga ainda NÃO reservada\".", "Bitrix: comentário \"⚡ VAGA RESERVADA\"."],
          proximos: [{ id: "clo-reserva", quando: "expedição" }, { id: "clo-contrato" }, { id: "fin-comprovante-conferir", quando: "comprovante anexado" }, { id: "clo-pix-nao-caiu", quando: "dinheiro não entrou" }],
          status: "nao-testado", obs: "Pagamentos no Card (Pix) no ar desde 13/12; falta testar com Pix real pelo Card. Comprovante (16/12) não testado logado.",
          arquivos: ["src/venda/SubirVenda.tsx", "src/venda/passosDaVenda.ts", "src/venda/GerarPixVenda.tsx", "src/venda/GerarComprovanteVenda.tsx", "src/venda/juntarPix.ts", "supabase/migrations/0524_venda_comprovante_pix.sql"],
        },
        {
          id: "clo-reserva", titulo: "Reserva: expedição × pacote", quem: "Sistema", tela: "automático (Ops › Vendas novas)",
          oque: "Expedição: cada pessoa vira passageiro em Pré-reserva e ocupa a vaga. Pacote não tem vaga: lançar o Pix só salva a venda.",
          regras: ["Tipo de quarto obrigatório.", "A reserva não expira; só sai cancelando.", "Pacote só conta no Dashboard ao consolidar.", "O valor por pessoa vem da tabela do Operacional (padrão · fechamento em call · sem aéreo · sem aéreo + call) e o closer só escolhe QUAL vale. Desconto ou qualquer valor fora da tabela: só Operacional ou gestão, de qualquer tela — inclusive abrindo a venda pelo Kanban do closer (22/12). Quem ajusta tem de escrever POR QUÊ, e desde 23/12 esse motivo chega mesmo na ficha da pessoa, em \"Condição especial\" (Expedições › Valores e revisão da venda). Antes ficava só no rascunho da tela: a ficha mostrava o rótulo fixo \"Fechamento em call\". Quem já estava na expedição antes da venda (Bitrix/planilha) mantém o texto que tinha."],
          proximos: [{ id: "ops-venda-vira-passageiro" }, { id: "clo-contrato" }],
          status: "no-ar", arquivos: ["supabase/migrations/0496_venda_qs_vira_passageiro.sql", "supabase/migrations/0545_motivo_da_condicao_na_ficha.sql"],
        },
        {
          id: "clo-contrato", titulo: "2. Enviar o contrato", quem: "Closer", tela: "cartão › Contrato › Enviar para todos",
          oque: "O QS gera o PDF e manda pelo ZapSign, um por pessoa. O cliente assina no celular, o ZapSign avisa o QS e o QS toca o sino de quem mandou o contrato e do closer dono do cartão.",
          regras: ["A forma de pagamento do contrato vem das LINHAS do Subir venda (23/12), não de um resumo à parte. Em venda de 2+ pessoas, cada um leva as linhas marcadas com o nome dele; se nenhuma estiver marcada, vale a venda toda (e o closer é avisado pra marcar). Uma linha só de entrada sai como entrada, com valor e data — antes virava \"À vista\" pelo valor cheio da venda.", "Assinou, o sino toca (23/12): quem enviou o contrato e o closer dono do cartão recebem o aviso na hora, com o nome de quem assinou, a viagem e, na família, quantos contratos já voltaram (\"2 de 4\"). Clicar abre o cartão. Vale pelos três caminhos: o ZapSign avisando, a conferência de hora em hora e o \"Assinou por fora\" do modo manual — quem marcou na mão não recebe aviso de si mesmo.", "Menor: o responsável assina.", "Contrato assinado não pode ser cancelado.", "Dados corrigidos no contrato voltam pra ficha.", "Salvar rascunho guarda o que foi digitado (um por pessoa), sem enviar nada nem mudar a etapa; some quando o contrato é enviado.", "\"Enviar para todos\" usa o rascunho de quem tem.", "Na família dá pra copiar os dados da viagem do contrato de outra pessoa; dados pessoais e valor nunca são copiados.", "Modo manual pra contrato feito por fora.", "Rel e Ops também mandam contrato."],
          proximos: [{ id: "clo-consolidar" }],
          status: "no-ar", obs: "Precisa de ZAPSIGN_API_TOKEN na Vercel; sem ele, só modo manual.",
          arquivos: ["src/closer/ContratoBloco.tsx", "api/_contrato.js", "api/_contratoRascunho.js", "supabase/migrations/0544_aviso_contrato_assinado.sql"],
        },
        {
          id: "clo-consolidar", titulo: "3. Lançar venda", quem: "Closer", tela: "Card › Lançar venda",
          oque: "O sistema confere tudo. Completo: a viagem nasce no Rel, as contas a receber nascem no Financeiro e o cartão vai pra Aguardando emissão.",
          regras: ["Bloqueia sem: CPF e nascimento de todos, telefone ou e-mail do comprador, valor em cada item, vaga reservada (expedição).", "Soma dos pagamentos tem que fechar com o total (até R$ 0,05).", "Contrato assinado NÃO é exigido.", "Linha de Pix: precisa do Pix gerado OU do comprovante anexado (16/12). Comprovante recusado pelo Financeiro não vale.", "Passaporte não trava: quem coleta é o Relacionamento, depois da venda (a viagem no Rel avisa o que falta).", "Crédito parcelado (ex.: R$ 5.000 em 5x) vira UMA conta a receber do valor cheio, \"Crédito em 5x\": a operadora é quem cobra as parcelas. Pix/link/transferência parcelados seguem 1 conta por mês.", "Consolidar de novo é seguro.", "Bitrix: Em Emissão com valor e resumo."],
          proximos: [{ id: "clo-passagem" }, { id: "fin-contas-receber" }, { id: "clo-venda-realizada", quando: "depois de emitir" }],
          status: "nao-testado", obs: "Nunca consolidada de verdade até 04/12.",
          arquivos: ["src/venda/SubirVenda.tsx", "src/venda/vendaFinal.ts"],
        },
        {
          id: "clo-passagem", titulo: "Venda passa a Rel e Ops", quem: "Sistema", tela: "automático",
          oque: "A viagem nasce no Rel com quem cuida, datas, destino e viajantes. Cada viajante ganha acesso ao app. O Ops vê a venda pra revisar.",
          regras: ["Sem dono escolhido, cai na fila \"sem dono\" do Rel.", "Mudanças depois de consolidar não mexem em parcelas; o Financeiro é avisado."],
          proximos: [{ id: "rel-venda-vira-viagem" }, { id: "ops-acesso-app-automatico" }, { id: "ops-revisar-venda" }],
          status: "nao-testado", arquivos: ["supabase/migrations/0388_ponte_venda_pos_consolidacao.sql"],
        },
        {
          id: "clo-venda-realizada", titulo: "Marcar venda realizada", quem: "Closer", tela: "cartão › seletor de etapa",
          oque: "Com o contrato assinado e o 1º pagamento confirmado, o closer abre \"Revisar e finalizar venda\", confirma a data da venda realizada e o cartão vai pra Venda realizada.",
          regras: ["Só com a venda consolidada.", "17/12: a data da venda realizada é obrigatória e não pode ser futura. Já vem com o dia em que a venda foi lançada e dá pra corrigir, inclusive depois de finalizar.", "A data vai pro Bitrix no card do titular e nos da família; é por ela que o Financeiro separa o mês e a comissão conta.", "Nada faz essa mudança sozinho."],
          status: "no-ar",
        },
      ],
    },
    {
      nome: "Exceções",
      etapas: [
        {
          id: "clo-pix-nao-caiu", titulo: "Pix não caiu", quem: "Closer", tela: "cartão › Subir venda › Corrigir",
          oque: "Não há conferência automática. O closer corrige o lançamento, pede o link ao Financeiro ou cancela a venda.",
          regras: ["A vaga continua presa até alguém cancelar.", "Com o gateway ligado, a confirmação vai ser automática."],
          proximos: [{ id: "fin-pedidos-pagamento" }, { id: "clo-cancelar" }],
          status: "parcial", obs: "Só manual; depende do gateway desligado.",
        },
        {
          id: "clo-cancelar", titulo: "Cancelar venda", quem: "Closer", tela: "janela Cancelar venda (cartão, Rel, Ops ou Financeiro)",
          oque: "Um botão igual em todas as áreas. Tira de tudo: vaga, viagem do Rel, parcelas, comissão, portal e app. O Bitrix vai pra Cancelamento/Desistência.",
          regras: ["Motivo obrigatório. SDR não cancela.", "Valor já pago vai pro Financeiro decidir.", "O closer dono pode reabrir."],
          proximos: [{ id: "fin-cancelamento", quando: "havia valor pago" }],
          status: "no-ar", arquivos: ["src/cancelamento/CancelarVendaModal.tsx", "api/_closerCancelamento.js"],
        },
      ],
    },
  ],
};

export const FIN: SetorFluxo = {
  id: "financeiro",
  nome: "Financeiro",
  cor: "#3730A3",
  resumo: "O dinheiro da venda: contas a receber, links de pagamento, reembolso de cancelamento e comissões.",
  blocos: [
    {
      nome: "Receber",
      etapas: [
        {
          id: "fin-vendas-reservadas", titulo: "Vendas reservadas", quem: "Financeiro", tela: "Financeiro › Contas a receber › Vendas reservadas",
          oque: "O que já reservou mas ainda não tem parcelas, com o recado do vendedor e o que fazer (criar link, cadastrar recorrência).",
          regras: ["Só leitura.", "As parcelas só nascem na consolidação."],
          proximos: [{ id: "fin-contas-receber", quando: "consolidou" }], status: "no-ar", arquivos: ["src/fin/receber/VendasReservadas.tsx"],
        },
        {
          id: "fin-comprovante-conferir", titulo: "Comprovantes a conferir", quem: "Financeiro", tela: "Financeiro › Contas a receber › Comprovantes a conferir",
          oque: "Pix pago direto na chave, com comprovante anexado no Subir venda. O Financeiro abre o comprovante e confere (conta como pago) ou recusa (volta pro vendedor com o motivo).",
          regras: ["Conferido conta como pago na hora — soma no 1º pagamento que libera o Finalizar (pelo ref da venda, igual Pix/links).", "Só o Financeiro confere.", "Recusado volta pro vendedor anexar o certo."],
          proximos: [{ id: "fin-contas-receber" }],
          status: "nao-testado", obs: "Migration 0524 (não testada logada).",
          arquivos: ["src/fin/receber/ComprovantesAConferir.tsx", "src/venda/GerarComprovanteVenda.tsx", "supabase/migrations/0524_venda_comprovante_pix.sql"],
        },
        {
          id: "fin-contas-receber", titulo: "Contas a receber e baixa", quem: "Financeiro", tela: "Financeiro › Contas a receber",
          oque: "Parcelas de cada venda consolidada por vencimento. O Financeiro dá baixa com data, valor e observação.",
          regras: ["\"Atrasado\" = vencido e não pago.", "Só o Financeiro dá ou desfaz baixa.", "Parcelas pagas aparecem no cartão do closer."],
          proximos: [{ id: "fin-planos-divergentes" }, { id: "fin-pix-vencimento", quando: "parcela em Pix agendada" }],
          status: "no-ar", arquivos: ["src/fin/receber/ContasReceberPage.tsx"],
        },
        {
          id: "fin-pix-vencimento", titulo: "Pix no dia do vencimento", quem: "Sistema", tela: "Card ou venda lançada › Pix no dia do vencimento",
          oque: "O vendedor escolhe quais parcelas em Pix o QS cobra sozinho. Às 9h do dia, o QS gera o Pix e manda pelo WhatsApp do Relacionamento, com um link que tem o botão Copiar Pix. Quem não pagou recebe um lembrete no dia seguinte.",
          regras: ["O Pix vale 48 h a partir do envio.", "Antes de mandar, confere: venda cancelada, parcela paga ou mudada, Pix do mesmo valor já recebido, cliente que pediu para não receber.", "Na dúvida não manda: pausa e avisa quem agendou, o closer e o Financeiro.", "Nunca reenvia sozinho uma mensagem que pode ter saído.", "Não baixa a parcela: a baixa continua com o Financeiro.", "Liga em Financeiro › Modelos de mensagem (só admin)."],
          status: "desligado", obs: "Espera a função pix-qs aceitar o servidor do QS (FIN_PIX_QS_SECRET), os modelos fin_pix_vencimento e fin_pix_lembrete aprovados na Meta e o SQL 0528.",
          arquivos: ["api/pix-agendado.js", "api/_pixAgendado.js", "src/venda/PixNoVencimento.tsx", "src/fin/modelos/PixVencimentoAdmin.tsx", "supabase/migrations/0528_pix_agendado.sql"],
        },
        {
          id: "fin-planos-divergentes", titulo: "Planos que não batem", quem: "Financeiro", tela: "Contas a receber › Planos divergentes",
          oque: "Avisa quando o plano de pagamento não bate mais com a venda depois de alguma mudança.",
          regras: ["Nada de dinheiro muda sozinho: o Financeiro ajusta."], status: "no-ar",
        },
        {
          id: "fin-pedidos-pagamento", titulo: "Pedidos de link/Pix/cartão", quem: "Financeiro", tela: "Financeiro › Pagamentos ← cartão do closer",
          oque: "O closer pede o link ao Financeiro; o Financeiro assume, cola o link e ele aparece no cartão do closer.",
          regras: ["Tudo manual, sem gateway."], proximos: [{ id: "fin-contas-receber" }], status: "no-ar",
          arquivos: ["src/fin/pagamentos/PagamentosPage.tsx"],
        },
        {
          id: "fin-atendimento", titulo: "Cliente mandado ao Financeiro", quem: "Financeiro", tela: "Financeiro › Atendimentos ← \"Enviar ao Financeiro\"",
          oque: "Qualquer área manda o cliente pro Financeiro, que conversa pelo WhatsApp do Rel.",
          regras: ["Enquanto está com o Financeiro, sai da fila do Rel.", "Resolver devolve a conversa ao Rel."],
          proximos: [{ id: "fin-pedidos-pagamento" }], status: "nao-testado", arquivos: ["src/fin/atendimentos/AtendimentosPage.tsx"],
        },
        {
          id: "fin-gateway", titulo: "Cobrança Asaas/Pagar.me", quem: "Sistema", tela: "nenhuma ainda",
          oque: "Estrutura pronta pra gerar Pix, boleto e link dentro do QS e dar baixa automática (inclusive o passo 1 do closer).",
          regras: ["Chaves só na Vercel.", "Nunca cobrar em dobro."],
          status: "desligado", obs: "Só as tabelas (0494); telas e webhook não feitos.", arquivos: ["docs/PAGAMENTOS-GATEWAY-FISCAL.md"],
        },
      ],
    },
    {
      nome: "Cancelamentos, comissões e gastos",
      etapas: [
        {
          id: "fin-cancelamento", titulo: "Decide o reembolso", quem: "Financeiro", tela: "Financeiro › Cancelamentos",
          oque: "Pra cada cancelamento com valor pago: reembolso total, parcial, reter multa, virar crédito ou sem reembolso.",
          regras: ["Parcial, multa e crédito pedem valor.", "O Ops vê a lista, mas não decide."],
          status: "no-ar", arquivos: ["src/cancelamento/CancelamentosPage.tsx"],
        },
        {
          id: "fin-comissoes", titulo: "Comissões SDR e closer", quem: "Financeiro", tela: "Financeiro › Comissões; \"Minhas comissões\" pro time",
          oque: "Planilha card a card: reuniões, vendas, faixas e bônus. O Financeiro ajusta, digita o lucro, fecha o mês e marca pago.",
          regras: ["Closer: R$ 500/250/150 por expedição + % do lucro (regra de cada closer na aba Regras).", "Sem lucro digitado, comissão R$ 0.", "Venda cancelada sai.", "O Rel não tem comissão."],
          status: "parcial", obs: "A atualização automática depende das envs do Dashboard.", arquivos: ["src/fin/comissoes/ComissoesPage.tsx"],
        },
        {
          id: "fin-cartoes", titulo: "Cartões da empresa", quem: "Financeiro", tela: "Financeiro › Cartões / Gastos",
          oque: "Cartões da empresa com limite, usado e disponível, e as compras feitas neles.",
          regras: ["Só os 4 últimos dígitos.", "Só gestor do Financeiro ou admin cadastra."],
          status: "no-ar", obs: "Fora de foco (\"etapa 2\").",
        },
      ],
    },
  ],
};
