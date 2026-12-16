-- 0531: COMPROVANTE DE PIX SÓ PARA A EQUIPE (16/12/2026).
-- A 0524 liberou os comprovantes para qualquer login. Aqui entra a mesma barreira
-- do app do cliente (0210) que as outras tabelas já têm. Para a equipe nada muda.
-- Não apaga nem altera comprovante. Pode rodar mais de uma vez.
begin;

drop policy if exists app_cliente_barreira on qs_venda_comprovantes;
create policy app_cliente_barreira on qs_venda_comprovantes as restrictive for all to authenticated
  using (not (select app_eh_cliente())) with check (not (select app_eh_cliente()));

-- Só mexe na pasta venda-comprovantes; os outros arquivos seguem iguais.
drop policy if exists venda_comprov_barreira_cliente on storage.objects;
create policy venda_comprov_barreira_cliente on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'venda-comprovantes' or not (select app_eh_cliente()))
  with check (bucket_id <> 'venda-comprovantes' or not (select app_eh_cliente()));

create or replace function public.venda_comprovantes_do_ref(p_ref text)
returns setof qs_venda_comprovantes
language sql stable security definer set search_path to 'public' as $$
  select * from qs_venda_comprovantes
   where qs_ref = p_ref and not (select app_eh_cliente()) order by criado_em desc;
$$;

create or replace function public.venda_comprovantes_a_conferir()
returns setof qs_venda_comprovantes
language sql stable security definer set search_path to 'public' as $$
  select * from qs_venda_comprovantes
   where status = 'a_conferir' and not (select app_eh_cliente()) order by criado_em;
$$;

-- Anexar passa pela função (que ignora as policies): a barreira vai num gatilho.
create or replace function public.qs_venda_comprovantes_barra_cliente() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if app_eh_cliente() then raise exception 'sem-permissao'; end if;
  return new;
end $$;
revoke all on function public.qs_venda_comprovantes_barra_cliente() from public, anon, authenticated;
drop trigger if exists qs_venda_comprovantes_barra_cliente on qs_venda_comprovantes;
create trigger qs_venda_comprovantes_barra_cliente before insert on qs_venda_comprovantes
  for each row execute function public.qs_venda_comprovantes_barra_cliente();

commit;

select count(*) = 2 as comprovante_so_equipe from pg_policies
 where (schemaname, tablename, policyname) in
   (('public', 'qs_venda_comprovantes', 'app_cliente_barreira'),
    ('storage', 'objects', 'venda_comprov_barreira_cliente'));
