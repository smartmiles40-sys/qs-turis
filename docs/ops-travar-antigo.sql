-- docs/ops-travar-antigo.sql (01/12/2026) — DEIXA O SISTEMA ANTIGO SOMENTE LEITURA.
-- -----------------------------------------------------------------------------
-- NÃO EXECUTADO. Rodar só no dia da troca (docs/ops-troca-dia-D.md, passo 5), no
-- SQL Editor do projeto ANTIGO (bnbpsuenlokhljrkvlke). NUNCA no QS.
--
-- Como trava: um gatilho "por comando" (FOR EACH STATEMENT) em TODAS as tabelas do
-- schema public, antes de insert/update/delete/truncate. Ele recusa o comando quando
-- a conexão veio da API do Supabase (session_user = 'authenticator'), que é por onde
-- passam TODAS as escritas do app antigo: telas do time (anon/authenticated), portal
-- /amigo e /lider, link /a/, /inscricao, rotas /api do app antigo, crons e a sync do
-- Bitrix (service_role também entra como 'authenticator'). Funções SECURITY DEFINER
-- chamadas pela API também caem (o session_user continua 'authenticator').
-- Leitura continua normal: o app antigo abre, só não grava (mostra erro ao salvar).
-- O SQL Editor (session_user postgres) continua podendo escrever, pra emergência.
--
-- O que NÃO trava: upload de arquivo direto no Storage do antigo (outra conexão).
-- Sem efeito prático: toda tela que sobe arquivo grava a linha em "arquivos" logo
-- depois, e essa gravação é recusada; o arquivo fica órfão no bucket antigo.
--
-- Por que gatilho e não REVOKE: um REVOKE em anon/authenticated não pega service_role
-- nem as funções SECURITY DEFINER (donas = postgres); o gatilho pega tudo e sai com 1 comando.
-- -----------------------------------------------------------------------------

create or replace function public._somente_leitura_troca()
returns trigger language plpgsql as $$
begin
  if session_user = 'authenticator' then
    raise exception 'Sistema antigo de Expedições em SOMENTE LEITURA desde a troca para o QS. Use o QS (Operacional → Expedições).'
      using errcode = '42501';
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  for t in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('drop trigger if exists zz_somente_leitura_troca on public.%I', t);
    execute format('create trigger zz_somente_leitura_troca before insert or update or delete or truncate on public.%I
                    for each statement execute function public._somente_leitura_troca()', t);
  end loop;
end $$;

-- Conferência (tem que dar 34 tabelas travadas em 01/12):
select count(*) as tabelas_travadas
  from pg_trigger where tgname = 'zz_somente_leitura_troca' and not tgisinternal;

-- -----------------------------------------------------------------------------
-- DESTRAVAR (volta da troca) — rode só este bloco:
-- do $$
-- declare t text;
-- begin
--   for t in select c.relname from pg_trigger g join pg_class c on c.oid = g.tgrelid
--             where g.tgname = 'zz_somente_leitura_troca' loop
--     execute format('drop trigger if exists zz_somente_leitura_troca on public.%I', t);
--   end loop;
-- end $$;
-- drop function if exists public._somente_leitura_troca();
-- -----------------------------------------------------------------------------
