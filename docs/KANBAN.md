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
| `sincronizar` | `{funil_id?}` (admin) | força a sincronização agora |

GET:
| acao | faz |
|---|---|
| `cron` (header do cron da Vercel / `CRON_SECRET`) | estrutura (funis+etapas) 1x/h, importação inicial retomável, depois incremental por `DATE_MODIFY` + histórico de etapas + comentários |
| `status` (admin) | progresso da importação e último sync |

Respostas: `{ ok: true, ... }` ou `{ ok: false, erro: "texto pra pessoa" }`.

## Front — `src/kanban/`
- Lê direto do Supabase: `kb_funis`, `kb_etapas`, `kb_cartoes` (por coluna, paginado), `kb_campos`, `rpc('kb_linha_do_tempo', {p_cartao})`.
- Escreve só pela API acima.
- Entrada pelo menu de cada área ("Kanban") e pelo endereço `#kanban/<funil_id>`.
