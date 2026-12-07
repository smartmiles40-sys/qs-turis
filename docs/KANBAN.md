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
- **Limitações anotadas:** negócio apagado no Bitrix continua como cartão; comentário novo num negócio que não mudou `DATE_MODIFY` só chega pelo `puxar-historico`; mudança de responsável feita no Bitrix atualiza o cartão mas não vira evento na linha do tempo (o `crm.stagehistory` não guarda quem moveu — mudança de coluna vinda do Bitrix aparece sem nome).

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
