-- 0503 — Kanban: funis por setor, descontinuados e o Operacional estruturando
--        os funis de expedição (07/12/2026)
-- -----------------------------------------------------------------------------
-- Bruno (07/12): "distribuir por setor e o Operacional poder criar expedições e
-- novos pipelines de expedição".
--
-- O que entra (TUDO ADITIVO, só nas tabelas kb_*):
--   kb_funis.descontinuado     some do QS pra todo mundo (o admin ainda vê na
--                              tela Configurar). NÃO usa `ativo` porque o sync
--                              grava ativo=true toda hora. Os dados ficam.
--   kb_funis.grupo             família do funil ('expedicoes'): funil novo do
--                              mesmo grupo herda setores e quem estrutura.
--   kb_funis.estrutura_setores setores que podem criar/renomear/recolorir/
--                              reordenar/apagar colunas daquele funil e criar
--                              funis novos do mesmo grupo.
--   kb_pode_estruturar(funil) / kb_pode_criar_funil(grupo)  — o front pergunta
--                              pra mostrar os botões; o servidor (api/kanban.js)
--                              confere a mesma regra antes de mexer no Bitrix.
--   kb_ve_funil                quem não é admin não vê funil descontinuado.
--   kb_meus_setores()          setores "efetivos": papel marketing = só marketing
--                              (usado nas três funções acima).
--
-- O sync (api/_kanbanSync.js) só grava id, bitrix_category_id, nome, ativo e
-- sincronizado_em: as colunas novas aqui NUNCA são tocadas por ele.
-- -----------------------------------------------------------------------------

alter table public.kb_funis add column if not exists descontinuado boolean not null default false;
alter table public.kb_funis add column if not exists grupo text;
alter table public.kb_funis add column if not exists estrutura_setores text[] not null default '{}';

-- Setores "efetivos" de quem está logado. Papel 'marketing' conta SÓ como
-- marketing: o gatilho qs_users_acerta_setores sempre põe 'comercial' nesse
-- papel, mas o Bruno quer que o pessoal do Marketing veja só o Marketing no
-- Kanban (regra já aplicada em produção no kb_ve_funil em 07/12).
create or replace function public.kb_meus_setores()
returns text[] language sql stable security definer set search_path to 'public' as $$
  select case when u.role = 'marketing' then array['marketing']::text[] else coalesce(u.setores, '{}'::text[]) end
    from qs_users u
   where u.id = auth.uid() and u.is_active
$$;

-- Vê o funil: admin sempre (inclusive descontinuado — o quadro esconde, a tela
-- Configurar mostra); os outros pelo setor efetivo e só se o funil não foi descontinuado.
create or replace function public.kb_ve_funil(p_funil text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from qs_users u
     where u.id = auth.uid() and u.is_active
       and (u.role = 'admin'
            or exists (select 1 from kb_funis f
                        where f.id = p_funil and not f.descontinuado
                          and f.setores && coalesce(kb_meus_setores(), '{}')))
  );
$$;

-- Pode mexer nas colunas do funil: admin, ou um setor efetivo da pessoa está em
-- estrutura_setores (funil ativo e não descontinuado).
create or replace function public.kb_pode_estruturar(p_funil text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from qs_users u
     where u.id = auth.uid() and u.is_active
       and (u.role = 'admin'
            or exists (select 1 from kb_funis f
                        where f.id = p_funil and f.ativo and not f.descontinuado
                          and f.estrutura_setores && coalesce(kb_meus_setores(), '{}')))
  );
$$;

-- Pode criar funil novo do grupo: admin, ou estrutura algum funil vivo do grupo.
create or replace function public.kb_pode_criar_funil(p_grupo text)
returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (
    select 1 from qs_users u
     where u.id = auth.uid() and u.is_active
       and (u.role = 'admin'
            or exists (select 1 from kb_funis f
                        where f.grupo = p_grupo and f.ativo and not f.descontinuado
                          and f.estrutura_setores && coalesce(kb_meus_setores(), '{}')))
  );
$$;

revoke all on function public.kb_meus_setores() from public, anon;
revoke all on function public.kb_ve_funil(text) from public, anon;
revoke all on function public.kb_pode_estruturar(text) from public, anon;
revoke all on function public.kb_pode_criar_funil(text) from public, anon;
grant execute on function public.kb_meus_setores() to authenticated;
grant execute on function public.kb_ve_funil(text) to authenticated;
grant execute on function public.kb_pode_estruturar(text) to authenticated;
grant execute on function public.kb_pode_criar_funil(text) to authenticated;

-- ── Dados: distribuição do Bruno (07/12). Idempotente (pode rodar de novo). ──
-- (setores/ordem já foram aplicados direto no banco em 07/12; reaplicar dá no mesmo)
-- Comercial (SDRs/closers)
update public.kb_funis set setores = '{comercial}'      where id in ('bx-25','bx-0','bx-19');
-- Relacionamento
update public.kb_funis set setores = '{relacionamento}' where id in ('bx-3','bx-11');
-- Operacional: Operações + os 3 funis de expedição (2026, 2027, 2028)
update public.kb_funis set setores = '{operacional}'    where id = 'bx-41';
update public.kb_funis
   set setores = '{operacional}', grupo = 'expedicoes', estrutura_setores = '{operacional}'
 where id in ('bx-15','bx-29','bx-37');
-- Todos os setores
update public.kb_funis set setores = '{comercial,relacionamento,operacional,financeiro,marketing}' where id = 'bx-39';
-- Marketing
update public.kb_funis set setores = '{marketing}'      where id = 'bx-21';
-- Descontinuados: somem do QS (no Bitrix nada muda; cartões e histórico ficam)
update public.kb_funis set descontinuado = true, setores = '{}' where id in ('bx-45','bx-35','bx-5','bx-7','bx-33');
