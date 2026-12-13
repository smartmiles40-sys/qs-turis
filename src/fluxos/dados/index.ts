// Fluxos do QS — índice dos dados.
// REGRA (Bruno, 09/12/2026): mudou o QS → muda o fluxo no MESMO commit
// e escreve uma linha no topo de MUDANCAS (o mais novo em cima).
import type { Mudanca, SetorFluxo } from "../tipos";
import { COMERCIAL } from "./comercial";
import { CLOSER, FIN } from "./closer";
import { OPS } from "./ops";
import { REL, MKT, APOIO } from "./rel";

/** Ordem das abas = ordem do caminho do cliente. */
export const SETORES: SetorFluxo[] = [COMERCIAL, CLOSER, FIN, OPS, REL, MKT, APOIO];

/** A corrente da Visão geral: o caminho de uma pessoa de ponta a ponta. */
export const VISAO_GERAL: { setor: string; titulo: string; texto: string }[] = [
  { setor: "marketing", titulo: "Atrair", texto: "Conteúdo, tráfego e links rastreados trazem a pessoa (formulário, WhatsApp, Instagram, live)." },
  { setor: "comercial", titulo: "Lead chega e é distribuído", texto: "Entra pelo Bitrix, formulário ou WhatsApp. O QS confere se já existe, escolhe o SDR e cria o card no Bitrix." },
  { setor: "comercial", titulo: "Atendimento: IA ou SDR", texto: "A IA responde no WhatsApp do SDR e qualifica; o SDR segue a cadência (ligação, WhatsApp). Sem resposta → perda ou resgate." },
  { setor: "comercial", titulo: "Reunião marcada", texto: "SDR, IA ou o próprio cliente marcam. O sistema escolhe o closer pelo rodízio, cria o Meet e move o card no Bitrix." },
  { setor: "closer", titulo: "Reunião e negociação", texto: "O closer registra o desfecho (realizada, no-show, reagendou, desistiu) e negocia no pipeline espelhado no Bitrix." },
  { setor: "closer", titulo: "Subir venda", texto: "1º pagamento gerado no Card (Pix marca sozinho; expedição reserva a vaga) → contrato no ZapSign → consolidar. Ou perdido / cancelamento." },
  { setor: "financeiro", titulo: "Dinheiro", texto: "Contas a receber nascem da consolidação; links de pagamento, reembolso de cancelamento e comissões." },
  { setor: "operacoes", titulo: "Preparar a viagem", texto: "Passageiros, líderes, documentos, quartos, saúde, checklist e acesso ao portal/app do viajante." },
  { setor: "relacionamento", titulo: "Acompanhar o cliente", texto: "A viagem nasce no Rel: revisão, checagens D-30/D-7/D-3, check-in, em viagem e atendimento no WhatsApp." },
  { setor: "relacionamento", titulo: "Depois da viagem", texto: "Retorno, pesquisa de satisfação e recompra no pipeline do Rel — e a indicação volta pro começo." },
];

export const MUDANCAS: Mudanca[] = [
  { data: "13/12/2026", setor: "comercial", texto: "Card: botão verde grande GERAR PIX; \"Consolidar a venda\" virou \"Lançar venda\" (no Card, no painel da venda e na tela); saiu o \"Pagou fora do QS? Lançar à mão\" do passo 1 — pagamento feito fora do QS entra direto no Lançar venda." },
  { data: "13/12/2026", setor: "comercial", texto: "Pagamentos no Card (closer) e no painel da venda (Rel/Ops): todos os Pix num lugar só — gera quantos precisar, cada um marca ✓ sozinho quando cai (quando e quem pagou) e soma Pago/Falta contra o total. Acabou o \"Pix de entrada\" à parte: o passo 1 vira \"Receber o 1º pagamento\"; quando cai, \"Registrar na venda\" já vem com valor e data. Os Pix que caíram entram sozinhos nas linhas de pagamento (sem repetir). Cartão (Pagar.me/Asaas) na próxima fase." },
  { data: "13/12/2026", setor: "comercial", texto: "Como subir a venda: o passo 1 (Pix de entrada) ganhou \"Valor da entrada\" + \"Gerar Pix\" direto no Card do closer e no painel da venda (Rel/Ops) — gera o QR na reunião, sem abrir a venda. Ao abrir \"Lançar o Pix de entrada\", o mesmo Pix já vem e, quando cai, valor e data se preenchem sozinhos." },
  { data: "13/12/2026", setor: "comercial", texto: "Subir venda (Closer, Relacionamento e Operacional, a mesma tela): botão \"Gerar Pix\" no Pix de entrada e em toda linha de Pix do pagamento. O vendedor digita o valor, o QS gera QR Code + copia e cola na conta Conta Simples (sem taxa, sem mostrar a chave) e avisa sozinho quando cai, preenchendo a data. O Financeiro reconhece pelo valor + horário e, em empate, pelo nome de quem pagou × quem está na venda." },
  { data: "13/12/2026", setor: "financeiro", texto: "Financeiro - STFV: aba Pix (teste) — gera Pix com valor e identificação direto na chave da Conta Simples (sem taxa) e confere sozinho no extrato da Conta Simples se caiu. Teste antes de levar o botão para o closer." },
  { data: "12/12/2026", setor: "financeiro", texto: "Financeiro - STFV, correções da revisão: editar lançamento não recria mais as parcelas (mantém ajustes), série \"Todos\" não mexe em ocorrências pagas, recorrência começa no vencimento digitado (dia 31 vira último dia), conciliação não baixa duas vezes a mesma conta e desfazer apaga o lançamento criado, importação barra datas inválidas e desfaz lote com erro, pagamento vem com a data de hoje se vencido, banco recusa pagamento acima da parcela." },
  { data: "11/12/2026", setor: "relacionamento", texto: "Viagens › Painel mostra só pacote mesmo (serviço = Pacote): saem as expedições e o aéreo/hotel/seguro avulso — mapa, cards e quadro de partidas contam só os pacotes." },
  { data: "11/12/2026", setor: "operacoes", texto: "Pacotes ganham a visão Kanban (padrão, no Ops e no Rel): cada pacote na etapa da Esteira em que está (Bastão → Revisão → D-30 → D-7 → D-3 → Check-in → Em viagem → Retorno), no mesmo visual das Expedições, com atrasadas em vermelho, etapas feitas e tarefas atrasadas; Operações passa a ler as etapas (0525)." },
  { data: "11/12/2026", setor: "operacoes", texto: "Quadro Por expedição: as turmas da mesma expedição (G1, G2, G3…) voltam a ficar juntas na mesma coluna; expedições do mesmo destino em épocas diferentes (Japão e China mar × out) continuam separadas, em ordem de saída." },
  { data: "11/12/2026", setor: "operacoes", texto: "Quadro de Expedições: \"Por destino\" virou \"Por expedição\" — 1 coluna por expedição (destino + temporada) em ordem de saída; Japão e China de março e de outubro ficam em colunas separadas. Turmas que saem até 45 dias uma da outra continuam juntas (G1, G2…)." },
  { data: "11/12/2026", setor: "operacoes", texto: "Expedição ganha a aba Histórico: quem mexeu, quando, em quê e o que mudou (de → para), com filtro por assunto e pessoa. Agora grava o nome de quem mexe pelo QS e cobre também Rooming, voos, avisos, informações, passeios e checklist (0524)." },
  { data: "11/12/2026", setor: "comercial", texto: "IA de atendimento não marca mais fora do horário: sábado, domingo, feriado ou fora das 11h–17h vira as próximas opções em dia útil (antes ela pedia sábado/domingo, não achava e largava o cliente pro SDR); resposta com horário fora é refeita." },
  { data: "11/12/2026", setor: "closer", texto: "Subir venda: crédito parcelado no cartão vira UMA conta a receber no Financeiro com o valor cheio (\"Crédito em 5x\"), em vez de 5 cobranças de R$ 1.000; a venda de 09/12 é refeita junto (0523)." },
  { data: "11/12/2026", setor: "financeiro", texto: "Financeiro - STFV: Visão geral virou painel — saldo em contas com tendência e projeção de 30 dias, recebido e pago no mês contra o previsto, resultado contra o mês anterior, vencidos, receitas × despesas de 12 meses, despesas por categoria e por centro de custo, próximos vencimentos com botão de pagar/receber." },
  { data: "11/12/2026", setor: "financeiro", texto: "Financeiro - STFV, revisão contra o Conta Azul: Importar por planilha (contas a pagar/receber e cadastros, sem duplicar), todos os filtros e Personalizar colunas, Emitir recibo, lista de recorrências, conciliação nas Contas financeiras, página Relatórios (DRE com AV/AH, por centro de custo, visão de caixa e análises), gráfico na Visão geral e busca de CEP/CNPJ." },
  { data: "11/12/2026", setor: "financeiro", texto: "Financeiro - STFV, fase 2: Fluxo de caixa (diário e mensal, previsto × realizado), DRE Gerencial por competência, Inadimplentes, Conciliação bancária com extrato .OFX (sugestões Encontramos/Quase lá) e anexos nos lançamentos." },
  { data: "10/12/2026", setor: "financeiro", texto: "Financeiro - STFV, fase 1 (igual ao Conta Azul): Contas a pagar e a receber, Extrato de movimentações com transferências, Visão de competência, Contas financeiras com saldo, Categorias, Centros de custo, Clientes, Fornecedores e Histórico. Login próprio e banco separado do QS." },
  { data: "10/12/2026", setor: "ops", texto: "Extensão da viagem: no perfil do passageiro, \"+ Estende a viagem\" cria a extensão na expedição e um pacote personalizado ligado (aparece em Pacotes pro Rel montar voos/hotel/vouchers). Selo \"↪ extensão\" na lista de passageiros e no Rooming; a ficha do pacote mostra a expedição de origem (0522)." },
  { data: "10/12/2026", setor: "rel", texto: "Relacionamento sobe arquivo nas Expedições: envia, renomeia, muda de pasta e apaga arquivos (da expedição e do passageiro). O resto de Expedições continua só leitura pro Rel (0521)." },
  { data: "10/12/2026", setor: "financeiro", texto: "Nova área restrita \"Financeiro - STFV\" no Trocar de setor (#financeiro-stfv), só para o dono. Por enquanto vazia." },
  { data: "10/12/2026", setor: "ops", texto: "Perfil único em Expedições: lista de passageiros, matriz, prontidão, Rooming da Logística e Clube de viajantes abrem o MESMO perfil da pessoa. No Rooming, clicar no nome abre o perfil sem sair do quadro. Saíram a página completa, a gaveta de prontidão e o perfil antigo do Clube (o que só eles tinham foi pro perfil: pedir a outro setor, acesso ao app, aba Expedições e Excluir da base)." },
  { data: "10/12/2026", setor: "comercial", texto: "IA de atendimento revisa a resposta antes de mandar: não diz \"marquei\" sem ter marcado, não repete pergunta que o cliente já respondeu, promessa de \"vou checar\" vira tarefa pro SDR, roteiro longo vira resumo + link, e mensagem que não abre não aparece mais como \"unknown\"." },
  { data: "10/12/2026", setor: "comercial", texto: "Lead novo em 1 minuto: escreveu no WhatsApp do SDR = IA atende na hora (a qualquer hora); não escreveu = sai o modelo escolhido pelo número do SDR e a IA atende quando ele responder. Tela em IA de Atendimento › Início; desligada até escolher os modelos (0520)." },
  { data: "10/12/2026", setor: "apoio", texto: "Saúde dos números do WhatsApp: avisos da Meta (restrição, qualidade, limite, modelo pausado) viram cartão no #ti + sino do dono; alerta antes da punição; número restringido não manda marketing; quadro em Config › WhatsApp (Meta) (0519)." },
  { data: "09/12/2026", setor: "marketing", texto: "Conversas do WhatsApp e DMs do Instagram do Marketing em páginas de 50 (Anterior/Próxima): abre mais rápido; busca e filtros procuram em todas as conversas." },
  { data: "09/12/2026", setor: "comercial", texto: "Conversas (SDR e closer) em páginas de 50 (Anterior/Próxima) direto do banco: abre na hora em vez de baixar milhares de conversas; abas, filtros e busca valem na lista inteira (0518)." },
  { data: "09/12/2026", setor: "relacionamento", texto: "Atendimento (Conversas, Em viagem e Grupos; também no Financeiro) em páginas de 50 (Anterior/Próxima): o banco filtra e conta, a tela abre na hora e a cada 10 s atualiza só a página aberta (0517)." },
  { data: "09/12/2026", setor: "operacoes", texto: "Acessos ao portal em páginas de 50 (Anterior/Próxima): abre na hora em vez de baixar os 8 mil acessos (0516)." },
  { data: "09/12/2026", setor: "closer", texto: "Indicação sem SDR: closer que agenda não entra mais como SDR no Bitrix; trocar o SDR do cartão grava no Bitrix; comissão não paga SDR pra closer." },
  { data: "09/12/2026", setor: "operacoes", texto: "Log de acesso ao Portal do Viajante de volta ao menu (Ops › Gestão e Rel › Expedições): histórico inteiro, período, viagem e visão por pessoa com quem nunca entrou." },
  { data: "09/12/2026", setor: "apoio", texto: "Pipeline de Tecnologia também no Trocar de setor (item Tecnologia), pra todo mundo." },
  { data: "09/12/2026", setor: "closer", texto: "Cartão do closer ganha \"SDR · trocar\": o SDR nasce com quem agendou (nunca o closer) e o closer corrige quando entrou errado; a comissão pelo QS e o resumo da venda usam esse SDR (0515)." },
  { data: "09/12/2026", setor: "apoio", texto: "Reportes ao TI viram a Pipeline de Tecnologia (#ti): quadro Novo → Na fila → Em andamento → Em teste → Concluído/Descartado, tipo (erro/alteração/ideia), prioridade, responsável, + Nova solicitação sem print e quem pediu confere o teste (0514)." },
  { data: "09/12/2026", setor: "apoio", texto: "Novo: botão direito → Reportar para o TI em todas as áreas (print + nome + observação) e a lista Reportes ao TI (#ti) com Em correção / Corrigido / Não é erro." },
  { data: "09/12/2026", setor: "closer", texto: "Reunião realizada: SAL aceito vira evento \"SAL\" na Meta (API de Conversões) pelo cron /api/meta-sal (0512)." },
  { data: "09/12/2026", setor: "comercial", texto: "IA de atendimento passa a cobrir só quando o time não está: seg–sex das 20h às 8h e sábado/domingo o dia inteiro. Nova opção \"Dia inteiro (24 h) em\" na tela de horário." },
  { data: "09/12/2026", setor: "apoio", texto: "Fluxos do QS criados: 7 setores mapeados a partir do código (Lead/SDR, Closer, Financeiro, Operações, Relacionamento, Marketing e ferramentas de todos)." },
];

export { COMERCIAL, CLOSER, FIN, OPS, REL, MKT, APOIO };
