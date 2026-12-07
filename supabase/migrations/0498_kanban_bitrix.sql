-- 0498 — Kanban igual ao Bitrix, para todos os setores (07/12/2026)
-- -----------------------------------------------------------------------------
-- Bruno: "ter o modelo de kanban do bitrix, as mesmas informações e um formato
-- muito parecido, para a migração ser simples. Não altera nada do que já existe.
-- Todas as informações gravadas desde o primeiro contato, igual ao Bitrix."
--
-- Decisões (07/12):
--   - os 16 funis do Bitrix de uma vez (funil 0 + 15 categorias);
--   - arrastar no QS MOVE no Bitrix também (o QS é a ferramenta, o Bitrix o banco
--     até a troca) e o que muda no Bitrix volta pro QS pelo cron;
--   - linha do tempo única por cartão: o que o QS já grava + histórico de colunas
--     e comentários importados do Bitrix;
--   - campos configuráveis como no Bitrix: criar campo, tipo, grupo, ordem e o que
--     aparece no cartão. Campo pode ser do QS (só aqui) ou espelhar um UF do Bitrix.
--
-- TUDO ADITIVO: só tabelas/funções novas com prefixo kb_. Nenhuma tabela existente
-- é alterada. Escrita nos cartões só pelo servidor (api/kanban.js, service_role):
-- o front lê e chama a API pra mover/editar/comentar.
-- -----------------------------------------------------------------------------

-- ── Funis (= categorias de negócio do Bitrix) ───────────────────────────────
create table if not exists public.kb_funis (
  id                 text primary key,                 -- 'bx-25', 'bx-0'…
  bitrix_category_id integer unique,                   -- 0 = funil geral (Comercial 1)
  nome               text not null,
  setores            text[] not null default '{}',     -- quem vê (qs_users.setores); admin vê todos
  ordem              integer not null default 0,
  ativo              boolean not null default true,
  sincronizado_em    timestamptz,
  criado_em          timestamptz not null default now()
);

-- ── Colunas (= etapas do Bitrix; id = STATUS_ID do Bitrix, único no portal) ─
create table if not exists public.kb_etapas (
  id         text primary key,                          -- 'C25:WON', 'NEW'…
  funil_id   text not null references public.kb_funis(id) on delete cascade,
  nome       text not null,
  cor        text,                                      -- '#RRGGBB' do Bitrix
  ordem      integer not null default 0,
  semantica  text not null default 'aberta' check (semantica in ('aberta','ganho','perdido')),
  ativo      boolean not null default true
);
create index if not exists kb_etapas_funil on public.kb_etapas(funil_id, ordem);

-- ── Cartões (= negócios do Bitrix) ──────────────────────────────────────────
create table if not exists public.kb_cartoes (
  id                    uuid primary key default gen_random_uuid(),
  bitrix_deal_id        bigint unique,
  funil_id              text not null references public.kb_funis(id),
  etapa_id              text not null references public.kb_etapas(id),
  titulo                text not null default '',
  valor                 numeric(14,2) not null default 0,
  moeda                 text not null default 'BRL',
  responsavel_bitrix_id integer,
  responsavel_id        uuid references public.qs_users(id) on delete set null,
  contato_bitrix_id     bigint,
  contato_nome          text,
  telefone              text,
  email                 text,
  fonte                 text,                           -- SOURCE_ID / SOURCE_DESCRIPTION legível
  lead_id               uuid references public.qs_leads(id) on delete set null, -- via qs_leads.bitrix_id
  fechado               boolean not null default false,
  criado_em_bitrix      timestamptz,
  etapa_desde           timestamptz,                    -- quando entrou na coluna atual
  modificado_em_bitrix  timestamptz,
  campos_bitrix         jsonb not null default '{}',    -- UF_CRM_* crus do Bitrix
  campos_qs             jsonb not null default '{}',    -- valores dos campos criados no QS (chave = kb_campos.chave)
  bitrix_erro           text,                           -- última falha ao escrever no Bitrix (visível no cartão)
  sincronizado_em       timestamptz not null default now(),
  criado_em             timestamptz not null default now()
);
create index if not exists kb_cartoes_funil_etapa on public.kb_cartoes(funil_id, etapa_id);
create index if not exists kb_cartoes_resp on public.kb_cartoes(responsavel_id);
create index if not exists kb_cartoes_lead on public.kb_cartoes(lead_id);
create index if not exists kb_cartoes_mod on public.kb_cartoes(modificado_em_bitrix desc);

-- ── Campos configuráveis ────────────────────────────────────────────────────
create table if not exists public.kb_campos (
  id          uuid primary key default gen_random_uuid(),
  funil_id    text references public.kb_funis(id) on delete cascade,  -- null = vale pra todos os funis
  chave       text not null,                -- p/ origem 'qs': slug; p/ 'bitrix': o UF_CRM_*; p/ 'sistema': titulo, valor…
  rotulo      text not null,
  tipo        text not null default 'texto' check (tipo in
              ('texto','texto_longo','numero','dinheiro','data','data_hora','lista','multipla',
               'sim_nao','usuario','telefone','email','link')),
  opcoes      jsonb not null default '[]',  -- [{id, rotulo}] p/ lista/múltipla (Bitrix: ID do item)
  grupo       text not null default 'Geral',
  ordem       integer not null default 0,
  no_cartao   boolean not null default false,
  na_ficha    boolean not null default true,
  obrigatorio boolean not null default false,
  editavel    boolean not null default true,
  origem      text not null default 'qs' check (origem in ('qs','bitrix','sistema')),
  ativo       boolean not null default true,
  criado_em   timestamptz not null default now()
);
create unique index if not exists kb_campos_funil_chave on public.kb_campos(coalesce(funil_id,'*'), chave);

-- ── Linha do tempo própria do Kanban (mudança de coluna, comentário, campo…) ─
create table if not exists public.kb_eventos (
  id          uuid primary key default gen_random_uuid(),
  cartao_id   uuid not null references public.kb_cartoes(id) on delete cascade,
  tipo        text not null check (tipo in ('criado','etapa','comentario','responsavel','campo','atividade','sistema')),
  quando      timestamptz not null default now(),
  quem_id     uuid references public.qs_users(id) on delete set null,
  quem_nome   text,
  texto       text,
  dados       jsonb not null default '{}',  -- etapa: {de, para}; campo: {chave, de, para}…
  origem      text not null default 'qs' check (origem in ('qs','bitrix')),
  bitrix_ref  text unique                    -- dedupe da importação ('hist:123', 'com:456')
);
create index if not exists kb_eventos_cartao on public.kb_eventos(cartao_id, quando desc);

-- ── Estado da sincronização (cursor do cron, progresso da importação) ───────
create table if not exists public.kb_sync_estado (
  chave         text primary key,
  valor         jsonb not null default '{}',
  atualizado_em timestamptz not null default now()
);

-- ── Permissão ───────────────────────────────────────────────────────────────
-- Vê o funil: admin, ou tem algum setor do funil.
create or replace function public.kb_ve_funil(p_funil text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from qs_users u
     where u.id = auth.uid() and u.is_active
       and (u.role = 'admin'
            or exists (select 1 from kb_funis f where f.id = p_funil and f.setores && coalesce(u.setores,'{}')))
  );
$$;
-- Configura funis/colunas/campos: admin.
create or replace function public.kb_pode_configurar()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from qs_users where id = auth.uid() and is_active and role = 'admin');
$$;
revoke all on function public.kb_ve_funil(text) from public, anon;
revoke all on function public.kb_pode_configurar() from public, anon;
grant execute on function public.kb_ve_funil(text) to authenticated;
grant execute on function public.kb_pode_configurar() to authenticated;

alter table public.kb_funis       enable row level security;
alter table public.kb_etapas      enable row level security;
alter table public.kb_cartoes     enable row level security;
alter table public.kb_campos      enable row level security;
alter table public.kb_eventos     enable row level security;
alter table public.kb_sync_estado enable row level security;

drop policy if exists kb_funis_ler on public.kb_funis;
create policy kb_funis_ler on public.kb_funis for select to authenticated using (kb_ve_funil(id));
drop policy if exists kb_funis_cfg on public.kb_funis;
create policy kb_funis_cfg on public.kb_funis for update to authenticated using (kb_pode_configurar()) with check (kb_pode_configurar());

drop policy if exists kb_etapas_ler on public.kb_etapas;
create policy kb_etapas_ler on public.kb_etapas for select to authenticated using (kb_ve_funil(funil_id));

drop policy if exists kb_cartoes_ler on public.kb_cartoes;
create policy kb_cartoes_ler on public.kb_cartoes for select to authenticated using (kb_ve_funil(funil_id));

drop policy if exists kb_campos_ler on public.kb_campos;
create policy kb_campos_ler on public.kb_campos for select to authenticated
  using ((select qs_is_active_user()) and (funil_id is null or kb_ve_funil(funil_id)));
drop policy if exists kb_campos_cfg on public.kb_campos;
create policy kb_campos_cfg on public.kb_campos for all to authenticated
  using (kb_pode_configurar()) with check (kb_pode_configurar());

drop policy if exists kb_eventos_ler on public.kb_eventos;
create policy kb_eventos_ler on public.kb_eventos for select to authenticated
  using (exists (select 1 from kb_cartoes c where c.id = kb_eventos.cartao_id and kb_ve_funil(c.funil_id)));

drop policy if exists kb_sync_ler on public.kb_sync_estado;
create policy kb_sync_ler on public.kb_sync_estado for select to authenticated using (kb_pode_configurar());

-- barreira do app do viajante (mesma das tabelas do QS)
do $$ declare t text; begin
  foreach t in array array['kb_funis','kb_etapas','kb_cartoes','kb_campos','kb_eventos','kb_sync_estado'] loop
    execute format('drop policy if exists app_cliente_barreira on public.%I', t);
    execute format('create policy app_cliente_barreira on public.%I as restrictive for all to authenticated using (not (select app_eh_cliente()))', t);
  end loop;
end $$;

-- ── Funis e quem vê (setores) — nomes/colunas reais vêm do Bitrix no 1º sync ─
insert into public.kb_funis (id, bitrix_category_id, nome, setores, ordem) values
  ('bx-25', 25, 'Pré-Vendas - Comercial',            '{comercial}',       1),
  ('bx-0',   0, 'Comercial 1 - Se tu for eu vou',    '{comercial}',       2),
  ('bx-19', 19, 'Oportunidades Futuras',             '{comercial}',       3),
  ('bx-45', 45, 'B2B',                               '{comercial}',       4),
  ('bx-3',   3, 'Comercial 2 - Relacionamento',      '{relacionamento}',  5),
  ('bx-11', 11, 'Processo Pós Venda - Viagem',       '{relacionamento,operacional}', 6),
  ('bx-35', 35, 'Jornada do ExpedAmigo',             '{relacionamento}',  7),
  ('bx-39', 39, 'Vendas Realizadas',                 '{relacionamento,comercial,financeiro}', 8),
  ('bx-29', 29, 'Expedições 2027',                   '{operacional,relacionamento}', 9),
  ('bx-37', 37, 'Expedições 2028',                   '{operacional,relacionamento}', 10),
  ('bx-15', 15, 'Expedições Se tu for eu vou',       '{operacional,relacionamento}', 11),
  ('bx-41', 41, 'Operações',                         '{operacional}',     12),
  ('bx-5',   5, 'Conversa Fornecedores',             '{operacional}',     13),
  ('bx-7',   7, 'Processo ADM & Financeiro',         '{financeiro}',      14),
  ('bx-21', 21, 'Marketing - Agencia',               '{marketing}',       15),
  ('bx-33', 33, 'Tecnologia',                        '{}',                16)
on conflict (id) do nothing;

-- ── Campos "de sistema" (os que todo cartão tem) — aparecem no cartão por padrão
insert into public.kb_campos (funil_id, chave, rotulo, tipo, grupo, ordem, no_cartao, na_ficha, editavel, origem) values
  (null, 'valor',          'Valor',             'dinheiro', 'Negócio', 1, true,  true,  true,  'sistema'),
  (null, 'responsavel',    'Responsável',       'usuario',  'Negócio', 2, true,  true,  true,  'sistema'),
  (null, 'contato',        'Contato',           'texto',    'Negócio', 3, true,  true,  false, 'sistema'),
  (null, 'telefone',       'Telefone',          'telefone', 'Negócio', 4, false, true,  false, 'sistema'),
  (null, 'email',          'E-mail',            'email',    'Negócio', 5, false, true,  false, 'sistema'),
  (null, 'fonte',          'Fonte',             'texto',    'Negócio', 6, true,  true,  false, 'sistema'),
  (null, 'dias_na_coluna', 'Dias na coluna',    'numero',   'Negócio', 7, true,  false, false, 'sistema'),
  (null, 'criado_em',      'Criado em',         'data',     'Negócio', 8, false, true,  false, 'sistema'),
  (null, 'proxima_tarefa', 'Próxima atividade (QS)', 'texto', 'QS',  9, true,  true,  false, 'sistema'),
  (null, 'temperatura',    'Temperatura (QS)',  'texto',    'QS',     10, true,  true,  false, 'sistema')
on conflict do nothing;

-- ── Linha do tempo única do cartão ──────────────────────────────────────────
-- kb_eventos (colunas, comentários, campos — QS e Bitrix) + tudo que o QS já
-- grava do lead ligado (lead_id). Security invoker: cada parte respeita a RLS
-- da tabela de origem — quem não vê o lead não vê as mensagens dele.
-- (Corpo definido em 0498b pela frente de sincronização, que confere as colunas
--  de cada tabela de origem; aqui fica só a assinatura estável usada pelo front.)
create or replace function public.kb_linha_do_tempo(p_cartao uuid, p_limite integer default 300)
returns table (quando timestamptz, tipo text, titulo text, texto text, quem text, origem text, dados jsonb)
language sql stable security invoker set search_path to 'public' as $$
  select e.quando, e.tipo,
         case e.tipo when 'etapa' then 'Mudou de coluna' when 'comentario' then 'Comentário'
                     when 'responsavel' then 'Mudou o responsável' when 'campo' then 'Campo alterado'
                     when 'criado' then 'Negócio criado' else 'Registro' end,
         e.texto, e.quem_nome, e.origem, e.dados
    from kb_eventos e
   where e.cartao_id = p_cartao
   order by e.quando desc
   limit p_limite
$$;
revoke all on function public.kb_linha_do_tempo(uuid, integer) from public, anon;
grant execute on function public.kb_linha_do_tempo(uuid, integer) to authenticated;
