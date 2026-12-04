# Operacional: o que o time faz no sistema antigo × o que existe no QS

Auditoria de 03/12/2026. Fontes: código do antigo (`smartmiles40-sys/sistema-expedicoes`, até 8662dbd de 02/12),
banco antigo (`bnbpsuenlokhljrkvlke`) e QS (`eabfjomrnucymduqnbci`).

**Resumo:** as telas internas foram portadas em 21/10 e revisadas até 06/11. O que o Antônio fez no antigo depois
disso foi portado em 03/12 (tabela 2). O banco do QS tem **todas** as colunas e valores de enum do antigo (conferido
coluna a coluna em 03/12: 0 faltando). O portal do viajante (`/amigo`, `/lider`, `/a/`, `/inscricao`) ganhou
versão no QS (tabela 3). O que fica de fora está na tabela 4.

## 1. Telas internas (portadas em 21/10, `src/expedicoes`)

| Antigo (rota) | No QS (Operacional) | Situação |
|---|---|---|
| `/dashboard` | Início de Operações | ok |
| `/expedicoes` (lista + criar/editar) | Expedições | ok |
| `/expedicoes/[id]` cockpit: Passageiros, Prontidão, Rooming, Checklist, Documentos/Arquivos (Drive), Portal (ExpedAmigo), Roteiro do líder, Grupos, Links, Financeiro (custos/pagamentos) | mesmas abas no cockpit (`#ops/expedicoes/<id>`) | ok |
| `/expedicoes/[id]/passageiros/[paxId]` (perfil, editar, prontidão, vacina, passaporte) | Perfil do passageiro | ok |
| `/pacotes` | Pacotes | ok |
| `/novas-vendas` (fila da sync do Bitrix) | Novas vendas | ok |
| `/inscricoes` (+ triagem de saúde, receitas) | Inscrições + Saúde · médico | ok |
| `/receitas` | dentro de Inscrições / ficha (aba Saúde) | ok (decisão de 30/10) |
| `/passageiros` (Clube), `/clientes` | ficha do cliente (grupo Clientes) | ok (decisão de 23/10) |
| `/acessos-expedamigo` | Acessos ao Portal do Viajante + aba na ficha | ok |
| `/avisos` | Visão geral da expedição (rota antiga abre) | ok (decisão de 16/11) |
| `/fornecedores` | Fornecedores | ok |
| `/configuracoes` (usuários, masters do portal) | Time → Usuários (Expedições), Masters do portal | ok |
| `/cambios` | — | **fora** (decisão de 21/10; nenhuma tela do QS lê câmbio) |

## 2. O que o antigo ganhou depois do porte (06/11 → 02/12) e foi portado em 03/12

| Commit do antigo | O quê | No QS |
|---|---|---|
| 1ba3125 + c1cfbab (24–25/11) | Requisito **Aéreo Nacional**: obrigatório, só bloqueia quem não é da cidade de São Paulo, exige voucher | regra em `lib/prontidao/regras.ts`, anexo no drawer de prontidão, catálogo do banco (0454) |
| af33d96 (23/11) | `passageiros.aereo_proprio` ("compra o próprio aéreo"): esconde o voo do grupo no portal | coluna (0439), editor do passageiro, portal no QS |
| aac9741 (12/11) | Vacina universal da pessoa (mexeu numa expedição, vale em todas) | ver relatório da frente de telas |
| 51c110e (13/11) | Vouchers do passageiro no portal com nome de exibição editável | Drive + portal no QS |
| 4013f7f / 3e6840d / bfb8a5b (09–12/11) | Roteiro do líder com vouchers e horários por dia; correções da Área do Líder | aba Roteiro do líder + `/lider` no QS |
| 565d5fd (18/11) | Botão "Extrair p/ Claude" (dossiê da viagem/passageiro) | ver relatório da frente de telas |
| f77fa36 (25/11) | "Acessos ExpedAmigo" vira "Portal do Viajante" + evento `formulario_preenchido` | título, filtro e ficha |
| 8662dbd (02/12) | Mensagem nova de boas-vindas do portal | `acessoAmigo.ts` e `api/expedicoes.js` |

## 3. Portal do viajante e rotas públicas

| Antigo | No QS | Situação |
|---|---|---|
| `/amigo` (login CPF + senha, viagem, PDF, vouchers) | `/amigo` (SPA) + `api/portal.js` | pronto, **não divulgado** até o dia D |
| `/amigo/acesso`, `/primeiro-acesso`, `/a/<código>` | idem | os curtos `/a/` continuam valendo (estão no banco) |
| `/lider` (Área do Líder) | `/lider` | pronto, não divulgado |
| `/inscricao` | `/inscricao` | pronto, não divulgado |
| `/login`, `/acesso` (portão da equipe) | login do QS | não precisa |

## 4. Automações do antigo

| Antigo | No QS | Situação |
|---|---|---|
| Fan-out do n8n 09h → `/api/bitrix/sync-todas` + `/sync-contato` (pax novos das vendas) | `?acao=sincronizar-todas` (cron 12:00/12:15/12:30 UTC, lê o Bitrix direto, mesmos campos) | roda em **prévia**; grava só com `EXP_BITRIX_AUTO_LIGADO=1` (dia D) |
| `/api/expedicoes/atualizar-status` (cron 03:00) | `?acao=atualizar-status` (cron) | ok, já roda |
| `/api/cambios/sync` (cron 06:00) | — | fora (ver tabela 1) |
| `/api/expedamigo/onboarding-diario`, `/bitrix/passageiro-sync`, `/expedicao-sync`, `/importar-compras` | — | **desligados no próprio antigo** desde 05/11 (da4d0ba); nada a portar |

## 5. Dados

- Recuperação antigo → QS (tudo que o time mexeu desde 27/11): rodada em 03/12 no modo **só traz** (sem apagar),
  0 conflitos. Repetível (0453). A limpeza do que foi apagado no antigo fica pra rodada do dia D.
- Ver `docs/ops-troca-dia-D.md`.
