-- 0521 (10/12/2026, Bruno): o Relacionamento sobe arquivo nas Expedições.
-- Antes: quem é só do Rel entra em Expedições em modo leitura (is_readonly) e o
-- Drive (bucket arquivos-expedicoes + tabela arquivos) barrava o envio — a Laura
-- não conseguia subir nada. Agora o Rel envia, renomeia, move de pasta e apaga
-- ARQUIVOS; o resto de Expedições continua só leitura pra ele.

create or replace function public.exp_pode_mexer_arquivos()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exp_tem_acesso() and (not is_readonly() or qs_do_setor('relacionamento'));
$$;
grant execute on function public.exp_pode_mexer_arquivos() to authenticated;

-- Storage: os arquivos das expedições.
drop policy if exists exp_arquivos_enviar on storage.objects;
create policy exp_arquivos_enviar on storage.objects for insert to authenticated
  with check (bucket_id = any (array['arquivos-expedicoes', 'pasta_public']) and public.exp_pode_mexer_arquivos());

drop policy if exists exp_arquivos_trocar on storage.objects;
create policy exp_arquivos_trocar on storage.objects for update to authenticated
  using (bucket_id = any (array['arquivos-expedicoes', 'pasta_public']) and public.exp_pode_mexer_arquivos());

drop policy if exists exp_arquivos_apagar on storage.objects;
create policy exp_arquivos_apagar on storage.objects for delete to authenticated
  using (bucket_id = any (array['arquivos-expedicoes', 'pasta_public']) and public.exp_pode_mexer_arquivos());

-- Tabela arquivos: as travas de "modo leitura" (restritivas) passam a deixar o Rel.
-- Iguais às antigas (not is_readonly()), só com o Rel a mais. exp_escrever (permissiva) já incluía o Rel.
drop policy if exists ro_block_insert on public.arquivos;
create policy ro_block_insert on public.arquivos as restrictive for insert to authenticated
  with check (not (select public.is_readonly()) or (select public.qs_do_setor('relacionamento')));

drop policy if exists ro_block_update on public.arquivos;
create policy ro_block_update on public.arquivos as restrictive for update to authenticated
  using (not (select public.is_readonly()) or (select public.qs_do_setor('relacionamento')))
  with check (not (select public.is_readonly()) or (select public.qs_do_setor('relacionamento')));

drop policy if exists ro_block_delete on public.arquivos;
create policy ro_block_delete on public.arquivos as restrictive for delete to authenticated
  using (not (select public.is_readonly()) or (select public.qs_do_setor('relacionamento')));
