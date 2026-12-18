-- 0539_exp_edita_individual.sql (18/12/2026)
-- -----------------------------------------------------------------------------
-- Liberar UMA pessoa para editar as Expedições sem mudar o papel dela.
--
-- Hoje quem edita as Expedições é quem é do Operacional ou do Financeiro
-- (is_readonly() = false). O Relacionamento vê tudo só para leitura (sobe
-- arquivos e decide inscrições — 0521). O papel 'relacionamento' não aceita
-- outro setor (o gatilho qs_users_acerta_setores reescreve), então a liberação
-- é uma marca no cadastro: qs_users.exp_edita.
--
-- Com a marca (e o usuário ativo), is_readonly() devolve false e a pessoa
-- edita as Expedições como o Operacional: as 28 tabelas cujas policies usam
-- is_readonly() são todas do módulo de Expedições. Nada mais muda para ela.
--
-- Quem marca: só gestor/admin (policy users_write de qs_users = qs_is_manager()).
-- Para liberar:  update qs_users set exp_edita = true  where id = '<uuid>';
-- Para tirar:    update qs_users set exp_edita = false where id = '<uuid>';
-- -----------------------------------------------------------------------------

alter table public.qs_users add column if not exists exp_edita boolean not null default false;
comment on column public.qs_users.exp_edita is
  'Edita as Expedições mesmo sem ser do Operacional/Financeiro (0539). Só gestor/admin marca.';

create or replace function public.is_readonly()
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select case
    when exists (select 1 from qs_users where id = auth.uid() and is_active and exp_edita) then false
    else coalesce(
      (select papel::text in ('relacionamento', 'leitura') from usuarios where id = auth.uid()),
      not (qs_do_setor('operacional') or qs_do_setor('financeiro'))
    )
  end;
$function$;

-- Conferência: deve dar true.
select
  exists (select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'qs_users' and column_name = 'exp_edita')
  and position('exp_edita' in pg_get_functiondef('public.is_readonly()'::regprocedure)) > 0
  as ok;
