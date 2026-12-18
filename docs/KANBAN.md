# Kanban igual ao Bitrix (07/12/2026)

Pedido do Bruno: ter no QS o kanban do Bitrix (mesmos funis, colunas e informações,
formato parecido) pra todos os setores, como preparação para sair do Bitrix.
**Nada do que existe muda**: é um módulo novo (`kb_*` no banco, `src/kanban/` no front,
`api/kanban.js` no servidor).

## Decisões do Bruno (07/12)
- Os **16 funis** do Bitrix de uma vez (funil 0 + 15 categorias). Lista e setores em `0498`.
- **Arrastar no QS move no Bitrix também.** O que mudar no Bitrix volta pro QS pelo cron.
- **Linha do tempo única** por cartão: o que o QS já grava do lead (WhatsApp, ligações,
  tarefas, notas, reuniões, entradas, eventos do closer) + histórico de colunas e
  comentários importados do Bitrix. Daqui pra frente tudo fica gravado no QS.
- **Campos configuráveis** como no Bitrix: criar campo (tipo, grupo, ordem, obrigatório),
  escolher o que aparece no cartão, e trazer campos do Bitrix (UF_CRM_*) pra ficha.

## Banco (0498)
| Tabela | O que é |
|---|---|
| `kb_funis` | categoria do Bitrix; `setores` = quem vê (admin vê tudo) |
| `kb_etapas` | coluna; `id` = STATUS_ID do Bitrix (`C25:WON`, `NEW`…); `semantica` aberta/ganho/perdido |
| `kb_cartoes` | negócio; `bitrix_deal_id` único; `campos_bitrix` (UF crus), `campos_qs` (campos criados no QS); `lead_id` = qs_leads.bitrix_id |
| `kb_campos` | definição dos campos; `origem` `sistema` (valor, responsável…), `bitrix` (chave = UF_CRM_*), `qs` (só no QS) |
| `kb_eventos` | linha do tempo do kanban (etapa, comentário, campo, responsável); `bitrix_ref` dedupe da importação |
| `kb_sync_estado` | cursor do cron e progresso da importação |

RLS: leitura por `kb_ve_funil(funil_id)`; config (`kb_campos`, `kb_funis`) por `kb_pode_configurar()` (admin).
**Cartões e eventos só são escritos pelo servidor** (service_role em `api/kanban.js`).

## Setores, descontinuados e estrutura pelo QS (0503, 07/12)
Pedido do Bruno: "distribuir por setor e o Operacional poder criar expedições e novos pipelines de expedição".

| Setor | Funis |
|---|---|
| comercial (SDRs/closers) | bx-25 Pré-Vendas, bx-0 Comercial 1, bx-19 Oportunidades Futuras |
| relacionamento | bx-3 Comercial 2, bx-11 Pós-Venda |
| operacional | bx-41 Operações + expedições bx-15 (2026), bx-29 (2027), bx-37 (2028) |
| todos | bx-39 Vendas Realizadas |
| marketing | bx-21 |
| **descontinuados** | bx-45 B2B, bx-35 ExpedAmigo, bx-5 Fornecedores, bx-7 ADM & Financeiro, bx-33 Tecnologia |

Colunas novas em `kb_funis` (o sync **nunca** grava nelas — ele só grava id, bitrix_category_id, nome, ativo e sincronizado_em):
- `descontinuado` — some do QS pra todo mundo. `kb_ve_funil` devolve false pra quem não é admin; o admin ainda lê (o quadro esconde, a tela **Configurar** mostra com "(descontinuado)" e o interruptor). Ninguém cria negócio, move pra lá nem mexe nas colunas. No Bitrix nada muda; cartões e histórico ficam. **Não usa `ativo`** porque o sync grava `ativo=true` toda hora.
- `grupo` — família ('expedicoes'). Funil novo do grupo herda `setores` e `estrutura_setores` do último funil do grupo e entra logo depois dele na `ordem`.
- `estrutura_setores` — setores que criam/renomeiam/recolorem/movem/apagam colunas daquele funil e criam funis novos do grupo.

**Setores efetivos** (`kb_meus_setores()`): papel `marketing` conta SÓ como setor marketing (o gatilho `qs_users_acerta_setores` sempre põe 'comercial' nesse papel, mas o Marketing vê só o funil de Marketing + Vendas Realizadas). Vale em `kb_ve_funil`, `kb_pode_estruturar` e `kb_pode_criar_funil`, no servidor (`setoresEfetivos` em `api/_kanbanMapa.js`) e no funil em que o Kanban abre.

Funções (security definer, só `authenticated`): `kb_pode_estruturar(p_funil)` (admin, ou setor ∩ estrutura_setores, funil ativo e não descontinuado) e `kb_pode_criar_funil(p_grupo)` (admin, ou estrutura algum funil vivo do grupo). O servidor confere a mesma regra em JS (`podeEstruturar` / `podeCriarFunil` em `api/_kanbanMapa.js`).

Funil em que o Kanban abre: o 1º **só do setor** de quem abriu (pela `ordem`), depois os compartilhados — Operacional abre em Operações, Marketing no bx-21 (não no Vendas Realizadas). `funilInicial` em `src/kanban/logica.ts`.

### Ações de estrutura (POST, `api/_kanbanEstrutura.js`)
Todas: Bitrix primeiro → **relê o Bitrix e confere** → só então grava `kb_funis`/`kb_etapas` com o que o Bitrix tem. Bitrix recusou = QS intacto, HTTP 422 e `erro` legível. `console.info` com quem fez.

| acao | corpo | resposta | faz |
|---|---|---|---|
| `criar-funil` | `{nome, grupo:'expedicoes', colunas?: string[]}` | `{ok, funil_id:'bx-<n>', bitrix_category_id, etapas}` | exige `kb_pode_criar_funil(grupo)`. `crm.category.add` (entityTypeId 2, `{name, sort:500}`) → relê `crm.category.get`; as colunas padrão do Bitrix viram as pedidas (renomeia na ordem, apaga as que sobram, cria as que faltam com `crm.status.add`, renumera SORT de 10 em 10); fica 1 ganho ("Negócio ganho") e 1 perdido ("Negócio perdido"); sem `colunas` = uma coluna "Expedições". Relê e confere nomes/ordem. Falhou no meio → `crm.category.delete` (desfaz) e, se nem isso der, o erro avisa o número do funil que ficou no Bitrix. Depois: upsert em `kb_funis` (herda setores) + `kb_etapas` + sync da estrutura forçada (melhor esforço). |
| `criar-etapa` | `{funil_id, nome, cor?: '#RRGGBB', depois_de?: etapa_id}` | `{ok, funil_id, etapa_id}` | exige `kb_pode_estruturar`. `crm.status.add` com `ENTITY_ID` `DEAL_STAGE`/`DEAL_STAGE_<cat>`, `STATUS_ID` gerado (`C<cat>:UC_XXXXXX`, ≤ 20 letras como os do Bitrix), `SORT` no meio entre a vizinha da esquerda e a da direita; sem espaço, renumera todas (`crm.status.update`) de 10 em 10. Sem `depois_de`: fim das abertas, sempre antes de ganho/perdido. Nunca manda `SEMANTICS`. |
| `editar-etapa` | `{etapa_id, nome?, cor?, ordem?: 'esquerda'\|'direita'}` | `{ok, funil_id, etapa_id}` | acha o ID numérico no `crm.status.list` e faz `crm.status.update`. Mover troca o SORT com a vizinha aberta; ganho/perdido não se movem (renomear/cor pode) e nenhuma aberta passa pra depois deles. |
| `apagar-etapa` | `{etapa_id}` | `{ok, funil_id, etapa_id}` | só se **nenhum** cartão (aberto ou fechado) estiver nela no QS **e** `crm.deal.list` (filtro `STAGE_ID`) devolver 0 no Bitrix (senão 409). Nunca ganho/perdido, nem a última aberta, nem coluna fixa do Bitrix (`SYSTEM=Y`, ex. a 1ª do funil — dá pra renomear). `crm.status.delete`; no QS a coluna fica `ativo=false`. |

Códigos: 400 pedido inválido · 403 setor sem permissão · 404 funil/coluna não existe · 409 coluna com negócio / coluna sumiu do Bitrix · 422 Bitrix recusou.
**Risco conhecido:** se o webhook do Bitrix não tiver permissão pra `crm.category.add`/`crm.status.*`, a pessoa vê: "O acesso do QS ao Bitrix não tem permissão pra mexer em funis/colunas. Peça ao admin pra liberar o CRM completo no webhook do Bitrix."

Front: quem pode estruturar vê o "⋯" no cabeçalho de cada coluna (Renomear, Cor, Mover ← →, Apagar — só habilitado com a coluna vazia e sem filtros, com o motivo escrito) e a coluna fantasma "+ Nova coluna" no fim. Quem pode criar funil vê "+ Novo funil de expedições" no seletor de funil (nome sugerido "Expedições <próximo ano>", colunas uma por linha). Configurar Kanban (admin): interruptor Descontinuado, Grupo e "quem mexe nas colunas".

**Ordem de subida:** aplicar a 0503 antes (ou junto) do deploy — sem ela, os botões novos simplesmente não aparecem (as RPCs falham e o front trata como "não pode") e o quadro segue igual.

## API — `api/kanban.js` (uma função, roteada por `acao`)
Autorização: `Authorization: Bearer <jwt do Supabase>` (mesmo padrão das outras APIs do QS).
O servidor confere `kb_ve_funil` do usuário pro funil do cartão.

POST, corpo JSON:
| acao | corpo | faz |
|---|---|---|
| `mover` | `{cartao_id, etapa_id}` | move no Bitrix (`crm.item.update` categoryId+stageId, relê e confere) → grava `kb_cartoes` + evento `etapa`. Falhou = não muda no QS, devolve erro legível. Pode trocar de funil. |
| `comentar` | `{cartao_id, texto}` | `crm.timeline.comment.add` + evento `comentario` |
| `campo` | `{cartao_id, chave, valor}` | sistema (`valor`, `titulo`, `responsavel`=uuid qs_users): grava no Bitrix + QS; `bitrix`: `crm.deal.update` do UF; `qs`: só `campos_qs`. Evento `campo`/`responsavel`. |
| `criar` | `{funil_id, etapa_id, titulo, valor?, responsavel_id?, contato_nome?, telefone?, email?}` | cria o negócio no Bitrix (e contato) e o cartão no QS |
| `campos-bitrix` | `{funil_id?}` (admin) | lista UF_CRM_* do Bitrix `[{chave, rotulo, tipo, opcoes}]` pra tela de config |
| `sincronizar` | `{funil_id?}` (admin) | força a sincronização agora (estrutura refeita; com `funil_id`, relê os abertos daquele funil). Devolve o mesmo resumo do cron. |
| `puxar-historico` | `{cartao_id}` | **(novo, 07/12)** traz do Bitrix, na hora, TODO o histórico de colunas e os comentários desse cartão e atualiza o negócio. O front chama ao abrir a ficha (sobretudo de negócio FECHADO, cujos comentários a importação não traz). Resposta `{ok, cartao_id, etapas, comentarios}` (quantos foram gravados; repetidos são ignorados). |

Respostas de cada POST (além de `ok`): `mover` → `{cartao_id, funil_id, etapa_id}` (ou `sem_mudanca:true`);
`comentar` → `{cartao_id, comentario_bitrix_id}`; `campo` → `{cartao_id, chave, valor}` (valor como o Bitrix gravou);
`criar` → `{cartao_id, bitrix_deal_id}`; `campos-bitrix` → `{campos: [{chave, rotulo, tipo, tipo_bitrix, multiplo, opcoes:[{id,rotulo}], somente_leitura}]}`
(os UF do Bitrix são do portal inteiro — o `funil_id` é ignorado).

Códigos HTTP: 400 pedido inválido · 401 sem login · 403 sem acesso ao funil (ou não-admin) · 404 cartão não existe ·
**422 o Bitrix recusou** (o QS não mudou; o motivo vai em `erro` e fica em `kb_cartoes.bitrix_erro`) · 503 falta env.
**Use `ok` do corpo, não o status**, pra decidir o que mostrar.

Detalhes:
- `comentar`: no Bitrix o autor é o dono do webhook, então o texto vai assinado (`— Nome (QS)`); na linha do tempo do QS fica sem assinatura, com `quem_nome`.
- `campo`: `valor` aceita número ou texto brasileiro (`"1.500,50"`). `sim_nao` → `Y/N`; `multipla` → lista. Campo com `editavel=false` ou de sistema calculado (fonte, dias na coluna…) é recusado.
- `campo responsavel` / `criar responsavel_id`: a pessoa precisa ter usuário no Bitrix (casado por e-mail; o mapa reserva é `qs_settings.bitrix_usuarios`, porque o webhook não tem escopo `user`).
- `obrigatorio` de `kb_campos` ainda **não bloqueia** o mover (ideia anotada).

GET:
| acao | faz |
|---|---|
| `cron` (header do cron da Vercel / `CRON_SECRET`) | estrutura (funis+etapas) 1x/h, importação inicial retomável, depois incremental por `DATE_MODIFY` + histórico de etapas + comentários |
| `status` (admin, Bearer jwt) | `{ok, importacao:{fase, contagem, cursores, iniciada_em, terminada_em, ultimo_erro?}, estrutura:{em,…}, historico:{ultimo_id}, incremental:{desde, ultimo_em, mexidos}}` |

### Como a sincronização anda (api/_kanbanSync.js)
- Cron `/api/kanban?acao=cron` a cada 2 min, ~45 s por rodada, trava pra não rodar duas juntas.
- Importação: estrutura → **abertos** → **fechados** → **histórico de colunas** (uma passada global por ID — mais barato que negócio a negócio) → **comentários dos abertos** → `pronta`.
  Negócios vêm por batch "encadeado" (`start=-1` + `>ID` + `$result[cN][49][ID]`): 2.500 por chamada.
  Ensaio real (07/12, Bitrix de verdade só leitura, banco simulado): **1ª rodada 8.095 abertos + 10.000 fechados em 34 s; 2ª rodada termina os 24.830 negócios**.
  Histórico (~211 mil linhas): ~15–25 mil por rodada → ~10–14 rodadas (~20–30 min). Comentários dos ~8 mil abertos: 200 negócios por passo → ~15 min.
  **Tudo pronto em ~1 hora** depois de ligar. O quadro já fica utilizável depois da 1ª rodada (abertos).
- Incremental (depois de `pronta`): negócios com `DATE_MODIFY >= último ponto − 2 min`, comentários desses negócios (até 150 por rodada) e histórico novo (> último ID).
- Erro no meio: o que andou fica salvo, `ultimo_erro` vai pro status e a próxima rodada continua do mesmo ponto.
- Faxina (1x/h, estado `faxina`): cartão aberto cujo negócio foi apagado no Bitrix é apagado do QS (só o que o Bitrix confirmou que não existe; se "sumir" mais de 5% de uma vez, não apaga e avisa).
- **Limitações anotadas:** comentário novo num negócio que não mudou `DATE_MODIFY` só chega pelo `puxar-historico`; mudança de responsável feita no Bitrix atualiza o cartão mas não vira evento na linha do tempo (o `crm.stagehistory` não guarda quem moveu — mudança de coluna vinda do Bitrix aparece sem nome).

### Linha do tempo (0499)
`kb_linha_do_tempo(p_cartao, p_limite)` junta `kb_eventos` + o que o QS grava do lead ligado.
`tipo`: `entrada`, `whatsapp`, `ligacao`, `tarefa`, `nota`, `reuniao`, `etapa`, `comentario`, `campo`, `responsavel`, `closer`, `criado`.
Em `etapa`/`criado`, `dados` traz `de`, `para`, `de_nome`, `para_nome`, `funil` (e `trocou_funil`). `origem`: `qs` ou `bitrix`.
Mudança feita no QS que o Bitrix também registrou aparece uma vez só (a do QS, com o nome de quem fez).

Respostas: `{ ok: true, ... }` ou `{ ok: false, erro: "texto pra pessoa" }`.

## Front — `src/kanban/`
- Lê direto do Supabase: `kb_funis`, `kb_etapas`, `kb_cartoes` (por coluna, paginado), `kb_campos`, `rpc('kb_linha_do_tempo', {p_cartao})`.
- Escreve só pela API acima.
- Entrada pelo menu de cada área ("Kanban") e pelo endereço `#kanban/<funil_id>`.

## Kanban como tela principal do closer (18/12/2026, 0540)
Pedido (18/12): "quero que só fique 1 deles" — no fim, o Kanban substitui a TELA do Pipeline.
O Pipeline (`qs_closer_negocios`) continua sendo o motor: venda, família, Pix, contrato,
comissão, Dashboard e o envio ao Bitrix leem dele. Só no funil **Comercial 1 (bx-0)**.

- **Ligação cartão → venda:** negócio do Bitrix → `qs_leads.bitrix_id` → `qs_closer_negocios`
  (não arquivado). Card de familiar (campo "Número do ID pai", `UF_CRM_1790891281841`) usa o do titular.
- **Resumo pra todos:** `kb_vendas_dos_cartoes(p_deals text[])` (0540, security definer, só pra
  quem vê o bx-0): etapa, selos, próxima ação, dono, `pode_ver` (dono ou gestão) e `pode_mexer`
  (`closer_pode_mexer`). A venda em si continua lida só pelo dono e pela gestão (RLS de sempre).
- **Cartão:** selos (`selosDaVenda`). **Ficha:** `BarraDaVenda` — "Abrir a venda" abre o
  `NegocioPainel` por cima do Kanban (`PainelDaVenda`, com o estilo do closer de `src/closer/estilo.ts`);
  sem venda, "Começar a venda" = `importar` do `api/closer.js` (closer → fica com ele; gestão → com o
  responsável do cartão, se for closer).
- **Arrastar/setas da ficha** num cartão com venda: `decidirSoltar` (mesmas regras do
  `PipelinePage.soltar`) → `closer_negocio_mover` + espelhar no Bitrix → `puxar-historico` relê o
  negócio. A coluna final é a que o Pipeline escolhe pela etapa. Coluna sem etapa no Pipeline
  ("Leads - Qualificação", "SQL - Orçamentos e Propostas") recusa. Cartão sem venda: como antes (só Bitrix).
- `etapaDaColuna` é cópia de `etapaParaColuna` (api/_closerBitrixPlano.js); o teste
  `tests/kanban/vendaPipeline.test.ts` confere as duas com as colunas reais.
- Próximo passo combinado: closers usam os dois por alguns dias; depois o Pipeline sai do menu
  e o link antigo cai no Kanban.
