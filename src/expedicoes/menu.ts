// src/expedicoes/menu.ts
// Grupo "Expedições" do menu lateral (mesmos itens do app antigo, menos Câmbios).
// 23/10 (cadastro único): Passageiros (Clube), Clientes & compras e Acessos ExpedAmigo
// saíram daqui — viraram abas da FICHA do cliente (grupo "Clientes" do OpsApp). As
// telas continuam no endereço antigo pra link salvo não quebrar. "Usuários
// (Expedições)" é a equipe, não cliente: foi pro grupo Time.
// Fica fora do ExpedicoesArea pra o menu não puxar as telas pro pacote principal.
import { ICONES_AREA, type GrupoDoMenu } from "@/area/CascaDeArea";

export function grupoExpedicoes(contagens: { avisos?: number; inscricoes?: number; receitas?: number; saude?: number; novasVendas?: number } = {}): GrupoDoMenu {
  return {
    id: "expedicoes", rotulo: "Expedições", icone: ICONES_AREA.aviao, itens: [
      // Redesign (out/2026): o "Início" das expedições virou o Início de Operações
      // (topo do menu) e a ordem segue o HANDOFF.md.
      { id: "expedicoes", rotulo: "Expedições" },
      { id: "pacotes", rotulo: "Pacotes" },
      // 01/12: o que falta em cada viagem futura pro app do viajante abrir completo (0441)
      { id: "pronto-app", rotulo: "Pronto pro app" },
      // 05/11: quem a sync do Bitrix trouxe novo pra uma expedição e ninguém conferiu ainda
      { id: "novas-vendas", rotulo: "Novas vendas", badge: contagens.novasVendas || undefined },
      { id: "inscricoes", rotulo: "Inscrições", badge: contagens.inscricoes || undefined },
      // 16/11 (Bruno, limpeza): "Avisos" saiu do menu — os avisos moram na Visão geral
      // da expedição. #ops/avisos continua abrindo a tela antiga.
      // 30/10 (Bruno): "Receitas" saiu do menu — a receita mora na ficha do cliente (aba Saúde).
      // O alerta "Receitas a enviar" fica dentro das Inscrições; a rota antiga redireciona.
      // 30/10: fila do médico — conta os laudos a fazer de quem embarca em até 45 dias
      { id: "saude", rotulo: "Saúde · médico", badge: contagens.saude || undefined, alerta: true },
      { id: "fornecedores", rotulo: "Fornecedores" },
      // 30/10: "Checklist padrão" saiu do menu — virou a aba Checklist do cockpit
      // (botão "Editar o padrão"). O endereço #ops/checklist-padrao redireciona.
    ],
  };
}
