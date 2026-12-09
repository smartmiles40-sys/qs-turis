-- =============================================================================
-- 0513 — REPORTAR PARA O TI (Bruno, 09/12/2026)
-- "Em todas as áreas, botão direito → Reportar para o TI: tira um print, a
--  pessoa põe nome e observação, e vira uma tarefa pra mim saber o que tenho
--  que arrumar e se já corrigi."
--
--   qs_reportes_ti      cada reporte (quem, onde, print, situação, resposta)
--   bucket qs-reportes-ti   prints (privado; pasta = id de quem reportou)
--   avisos              reporte novo → sino do TI;
--                       corrigido/não é erro → sino de quem reportou
--
-- Quem vê: cada um vê os SEUS; o TI (lista qs_reportes_ti_equipe) vê todos e é
-- quem muda a situação e recebe o aviso. 09/12 o Bruno escolheu: Master,
-- Everton e Luiz Victor (NÃO todos os admins: há conta de fora da empresa e o
-- print pode mostrar dado de cliente).
-- =============================================================================

create table if not exists qs_reportes_ti (
  id            uuid primary key default gen_random_uuid(),
  criado_por    uuid default auth.uid() references qs_users(id) on delete set null,
  titulo        text not null check (length(btrim(titulo)) between 3 and 200),
  observacao    text check (observacao is null or length(observacao) <= 4000),
  print_path    text,
  -- Onde a pessoa estava quando reportou
  url           text,
  area          text,
  navegador     text,
  tela_tamanho  text,
  situacao      text not null default 'aberto'
                check (situacao in ('aberto', 'em_correcao', 'corrigido', 'nao_e_erro')),
  resposta      text check (resposta is null or length(resposta) <= 4000),
  resolvido_por uuid references qs_users(id) on delete set null,
  resolvido_em  timestamptz,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists qs_reportes_ti_situacao on qs_reportes_ti (situacao, criado_em desc);
create index if not exists qs_reportes_ti_autor on qs_reportes_ti (criado_por, criado_em desc);

-- O TI = quem conserta. Lista própria (muda sem deploy).
create table if not exists qs_reportes_ti_equipe (
  user_id uuid primary key references qs_users(id) on delete cascade,
  criado_em timestamptz not null default now()
);
alter table qs_reportes_ti_equipe enable row level security;
-- Ninguém lê/escreve pelo app; só as funções abaixo (security definer).
insert into qs_reportes_ti_equipe (user_id)
select id from qs_users where email in ('admin@setuforeuvou.com', 'everton@agenciasetuforeuvou.com', 'luiz.queiroz@agenciasetuforeuvou.com')
on conflict do nothing;

create or replace function qs_reporte_eh_ti() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from qs_reportes_ti_equipe e join qs_users u on u.id = e.user_id
                  where e.user_id = auth.uid() and u.is_active);
$$;
revoke all on function qs_reporte_eh_ti() from public, anon;
grant execute on function qs_reporte_eh_ti() to authenticated;

alter table qs_reportes_ti enable row level security;

drop policy if exists qs_reportes_ti_ler on qs_reportes_ti;
create policy qs_reportes_ti_ler on qs_reportes_ti for select to authenticated
  using (criado_por = (select auth.uid()) or (select qs_reporte_eh_ti()));

drop policy if exists qs_reportes_ti_criar on qs_reportes_ti;
create policy qs_reportes_ti_criar on qs_reportes_ti for insert to authenticated
  with check (criado_por = (select auth.uid()) and situacao = 'aberto' and resposta is null and resolvido_por is null);

drop policy if exists qs_reportes_ti_mudar on qs_reportes_ti;
create policy qs_reportes_ti_mudar on qs_reportes_ti for update to authenticated
  using ((select qs_reporte_eh_ti())) with check ((select qs_reporte_eh_ti()));

drop policy if exists qs_reportes_ti_apagar on qs_reportes_ti;
create policy qs_reportes_ti_apagar on qs_reportes_ti for delete to authenticated
  using ((select qs_reporte_eh_ti()));

grant select, insert, update, delete on qs_reportes_ti to authenticated;

-- Carimbos: quem resolveu e quando (o cliente não precisa mandar).
create or replace function qs_reportes_ti_antes() returns trigger
language plpgsql set search_path = public as $$
begin
  new.atualizado_em := now();
  if tg_op = 'UPDATE' and new.situacao is distinct from old.situacao then
    if new.situacao in ('corrigido', 'nao_e_erro') then
      new.resolvido_em := now();
      new.resolvido_por := auth.uid();
    else
      new.resolvido_em := null;
      new.resolvido_por := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_qs_reportes_ti_antes on qs_reportes_ti;
create trigger trg_qs_reportes_ti_antes before insert or update on qs_reportes_ti
  for each row execute function qs_reportes_ti_antes();

-- Avisos no sino.
create or replace function qs_reportes_ti_avisar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_quem text;
  v_admin uuid;
begin
  if tg_op = 'INSERT' then
    select coalesce(name, 'Alguém') into v_quem from qs_users where id = new.criado_por;
    for v_admin in select e.user_id from qs_reportes_ti_equipe e join qs_users u on u.id = e.user_id
                   where u.is_active and e.user_id is distinct from new.criado_por loop
      perform qs_aviso_criar(v_admin, 'reporte_ti', null, 'Reporte pro TI: ' || new.titulo,
        coalesce(v_quem, 'Alguém') || coalesce(' · ' || new.area, ''), '#ti/' || new.id,
        'reporte_ti', new.id::text, 'reporte_ti_novo_' || new.id);
    end loop;
  elsif new.situacao is distinct from old.situacao and new.situacao in ('corrigido', 'nao_e_erro')
        and new.criado_por is not null and new.criado_por is distinct from auth.uid() then
    perform qs_aviso_criar(new.criado_por, 'reporte_ti',
      null,
      case new.situacao when 'corrigido' then 'Corrigido: ' else 'Respondido: ' end || new.titulo,
      coalesce(new.resposta, case new.situacao when 'corrigido' then 'O TI corrigiu o que você reportou.' else 'O TI respondeu o seu reporte.' end),
      '#ti/' || new.id, 'reporte_ti', new.id::text, 'reporte_ti_' || new.situacao || '_' || new.id || '_' || extract(epoch from now())::bigint);
  end if;
  return null;
end $$;
drop trigger if exists trg_qs_reportes_ti_avisar on qs_reportes_ti;
create trigger trg_qs_reportes_ti_avisar after insert or update on qs_reportes_ti
  for each row execute function qs_reportes_ti_avisar();

-- Prints: privado, só imagem, até 5 MB. Pasta = id de quem reportou.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('qs-reportes-ti', 'qs-reportes-ti', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists qs_reportes_ti_print_subir on storage.objects;
create policy qs_reportes_ti_print_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'qs-reportes-ti' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists qs_reportes_ti_print_ler on storage.objects;
create policy qs_reportes_ti_print_ler on storage.objects for select to authenticated
  using (bucket_id = 'qs-reportes-ti'
         and ((storage.foldername(name))[1] = (select auth.uid())::text or (select qs_reporte_eh_ti())));

drop policy if exists qs_reportes_ti_print_apagar on storage.objects;
create policy qs_reportes_ti_print_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'qs-reportes-ti' and (select qs_reporte_eh_ti()));

-- -----------------------------------------------------------------------------
-- CONFERÊNCIA:
--   select count(*) from pg_policies where tablename = 'qs_reportes_ti';   -- 4
--   select id, public from storage.buckets where id = 'qs-reportes-ti';     -- false
-- ROLLBACK (manual):
--   drop table if exists qs_reportes_ti, qs_reportes_ti_equipe cascade;
--   drop function if exists qs_reportes_ti_avisar(), qs_reportes_ti_antes(), qs_reporte_eh_ti();
--   delete from storage.buckets where id = 'qs-reportes-ti';  -- só se vazio
-- -----------------------------------------------------------------------------
