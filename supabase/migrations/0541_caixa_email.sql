-- 0541_caixa_email.sql
-- -----------------------------------------------------------------------------
-- CAIXA DE E-MAIL NO QS (18/12/2026). Tela parecida com o Gmail que lê e envia
-- pelo e-mail de cada pessoa na TurboCloud (IMAP/SMTP em mail.agenciasetuforeuvou.com).
--   • qs_email_contas: o e-mail conectado de cada usuário (um por pessoa) e onde
--     a leitura parou em cada pasta. A SENHA NÃO FICA AQUI: vai para o Vault.
--   • qs_email_mensagens: cópia dos e-mails (Entrada, Enviados, Lixeira).
--     Cada um enxerga só os próprios (RLS). Quem grava é o servidor (api/email.js).
--   • qs_email_guardar_senha / qs_email_senha / qs_email_apagar_senha: só o
--     servidor (service_role) chama.
-- Idempotente: pode rodar de novo.
-- -----------------------------------------------------------------------------

create table if not exists public.qs_email_contas (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  email        text not null,
  imap_host    text not null default 'mail.agenciasetuforeuvou.com',
  smtp_host    text not null default 'mail.agenciasetuforeuvou.com',
  pastas       jsonb not null default '{}'::jsonb,   -- {"entrada":{"caminho":"INBOX","validade":1,"ultimo_uid":10}, ...}
  status       text not null default 'ok' check (status in ('ok', 'erro')),
  erro         text,
  ultimo_sync  timestamptz,
  criado_em    timestamptz not null default now()
);

create table if not exists public.qs_email_mensagens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  pasta        text not null check (pasta in ('entrada', 'enviados', 'lixeira')),
  validade     bigint not null,          -- UIDVALIDITY da pasta no servidor
  uid          bigint not null,          -- UID da mensagem na pasta
  message_id   text,
  em_resposta_a text,
  de_nome      text,
  de_email     text,
  para         jsonb not null default '[]'::jsonb,
  cc           jsonb not null default '[]'::jsonb,
  assunto      text,
  data         timestamptz,
  trecho       text,
  corpo_html   text,
  corpo_texto  text,
  lido         boolean not null default false,
  tem_anexo    boolean not null default false,
  anexos       jsonb not null default '[]'::jsonb,
  criado_em    timestamptz not null default now(),
  unique (user_id, pasta, validade, uid)
);

create index if not exists qs_email_mensagens_lista on public.qs_email_mensagens (user_id, pasta, data desc);

alter table public.qs_email_contas enable row level security;
alter table public.qs_email_mensagens enable row level security;

drop policy if exists qs_email_contas_le on public.qs_email_contas;
create policy qs_email_contas_le on public.qs_email_contas
  for select to authenticated using (user_id = auth.uid());

drop policy if exists qs_email_mensagens_le on public.qs_email_mensagens;
create policy qs_email_mensagens_le on public.qs_email_mensagens
  for select to authenticated using (user_id = auth.uid());

revoke insert, update, delete on public.qs_email_contas from anon, authenticated;
revoke insert, update, delete on public.qs_email_mensagens from anon, authenticated;
revoke all on public.qs_email_contas from anon;
revoke all on public.qs_email_mensagens from anon;
grant select on public.qs_email_contas to authenticated;
grant select on public.qs_email_mensagens to authenticated;

-- Senha do e-mail no Vault (criptografada). Nome: qs_email_<user_id>.
create or replace function public.qs_email_guardar_senha(p_user uuid, p_senha text)
returns void
language plpgsql security definer set search_path = public, vault, pg_temp
as $$
declare v_id uuid; v_nome text := 'qs_email_' || p_user::text;
begin
  if coalesce(p_senha, '') = '' then raise exception 'senha-vazia' using errcode = '22023'; end if;
  select id into v_id from vault.secrets where name = v_nome;
  if v_id is null then
    perform vault.create_secret(p_senha, v_nome, 'Caixa de e-mail do QS (0541)');
  else
    perform vault.update_secret(v_id, p_senha, v_nome);
  end if;
end;
$$;

create or replace function public.qs_email_senha(p_user uuid)
returns text
language sql stable security definer set search_path = public, vault, pg_temp
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'qs_email_' || p_user::text limit 1;
$$;

create or replace function public.qs_email_apagar_senha(p_user uuid)
returns void
language sql security definer set search_path = public, vault, pg_temp
as $$
  delete from vault.secrets where name = 'qs_email_' || p_user::text;
$$;

revoke all on function public.qs_email_guardar_senha(uuid, text) from public, anon, authenticated;
revoke all on function public.qs_email_senha(uuid) from public, anon, authenticated;
revoke all on function public.qs_email_apagar_senha(uuid) from public, anon, authenticated;
grant execute on function public.qs_email_guardar_senha(uuid, text) to service_role;
grant execute on function public.qs_email_senha(uuid) to service_role;
grant execute on function public.qs_email_apagar_senha(uuid) to service_role;

-- Conferência: deve mostrar ok = true.
select
  to_regclass('public.qs_email_contas') is not null
  and to_regclass('public.qs_email_mensagens') is not null
  and to_regprocedure('public.qs_email_senha(uuid)') is not null
  and not has_function_privilege('authenticated', 'public.qs_email_senha(uuid)', 'execute')
  as ok;
