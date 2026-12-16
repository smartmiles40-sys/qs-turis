-- 0532_venda_comprovante_pix.sql (renumerada de 0524: o nº 0524 já era de outra migration na main)
-- -----------------------------------------------------------------------------
-- COMPROVANTE DE PIX JÁ PAGO NA CHAVE (16/12/2026, Bruno).
--
-- Às vezes o passageiro paga DIRETO na chave Pix da empresa antes de a gente gerar
-- o QR. Aí não há QR pra o Financeiro reconhecer sozinho. Na linha de pagamento do
-- "Subir venda" (Pix entrada / Pix à vista), além de "Gerar Pix", o vendedor pode
-- "Anexar comprovante" — e só pode escolher UM dos dois por linha (regra na tela).
--
-- O comprovante NÃO conta como pago sozinho: entra como "a conferir" e o Financeiro
-- confere o arquivo. Conferido → conta como pago (igual a um Pix do QS recebido, pelo
-- qs_ref). Recusado → volta pro vendedor com o motivo.
--
-- Igual ao Pix/links: tudo preso ao qs_ref (Card/venda), então soma no mesmo lugar
-- do "1º pagamento" que libera o Finalizar (src/closer/NegocioPainel.tsx).
--
-- Desfazer:
--   drop function venda_comprovante_anexar, venda_comprovante_conferir,
--     venda_comprovantes_do_ref, venda_comprovantes_a_conferir;
--   drop table qs_venda_comprovantes;
--   delete from storage.buckets where id = 'venda-comprovantes';
-- -----------------------------------------------------------------------------

-- ── Bucket (privado; só QS logado sobe/lê; o arquivo abre por URL assinada) ──
insert into storage.buckets (id, name, public, file_size_limit)
values ('venda-comprovantes', 'venda-comprovantes', false, 10485760)
on conflict (id) do nothing;

drop policy if exists venda_comprov_ler on storage.objects;
drop policy if exists venda_comprov_subir on storage.objects;
create policy venda_comprov_ler on storage.objects for select to authenticated
  using (bucket_id = 'venda-comprovantes');
create policy venda_comprov_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'venda-comprovantes');

-- ── Tabela ──────────────────────────────────────────────────────────────────
create table if not exists qs_venda_comprovantes (
  id            uuid primary key default gen_random_uuid(),
  qs_ref        text not null,                         -- Card/venda (mesmo ref do Pix/links)
  venda_id      uuid references qs_vendas(id) on delete cascade,
  ordem         int  not null default 1,               -- qual "Pagamento N" da venda
  valor         numeric(12,2) not null check (valor > 0),
  cliente       text,
  arquivo_path  text not null,                         -- caminho no bucket venda-comprovantes
  status        text not null default 'a_conferir' check (status in ('a_conferir','conferido','recusado')),
  obs           text,
  criado_por    uuid default auth.uid(),
  criado_em     timestamptz not null default now(),
  conferido_por uuid,
  conferido_em  timestamptz,
  recusa_motivo text
);
comment on table qs_venda_comprovantes is
  '0524: comprovante de Pix pago direto na chave (Subir venda). Preso ao qs_ref como o Pix/links. Conferido pelo Financeiro = conta como pago.';
create index if not exists qs_venda_comprovantes_ref on qs_venda_comprovantes (qs_ref);
create index if not exists qs_venda_comprovantes_status on qs_venda_comprovantes (status) where status = 'a_conferir';

alter table qs_venda_comprovantes enable row level security;
drop policy if exists qs_venda_comprovantes_ler on qs_venda_comprovantes;
create policy qs_venda_comprovantes_ler on qs_venda_comprovantes for select to authenticated using (true);
revoke all on qs_venda_comprovantes from anon;
revoke insert, update, delete on qs_venda_comprovantes from authenticated;
grant select on qs_venda_comprovantes to authenticated;
grant all on qs_venda_comprovantes to service_role;

-- ── Anexar (o vendedor, ao montar a venda) ─────────────────────────────────
create or replace function public.venda_comprovante_anexar(
  p_ref text, p_ordem int, p_valor numeric, p_cliente text, p_path text, p_obs text default null
) returns qs_venda_comprovantes
language plpgsql security definer set search_path to 'public' as $$
declare
  v_ref text := nullif(trim(coalesce(p_ref, '')), '');
  v_vid uuid;
  r     qs_venda_comprovantes;
begin
  if auth.uid() is null then raise exception 'sem-permissao'; end if;
  if v_ref is null then raise exception 'sem-ref'; end if;
  if not (coalesce(p_valor, 0) > 0) then raise exception 'valor-invalido'; end if;
  if nullif(trim(coalesce(p_path, '')), '') is null then raise exception 'sem-arquivo'; end if;
  -- liga à venda viva deste ref, se houver (igual o Pix acha pela venda/Card).
  select id into v_vid from qs_vendas where id::text = v_ref and estado <> 'cancelada' limit 1;
  insert into qs_venda_comprovantes (qs_ref, venda_id, ordem, valor, cliente, arquivo_path, obs)
  values (v_ref, v_vid, greatest(1, coalesce(p_ordem, 1)), round(p_valor::numeric, 2),
          nullif(trim(coalesce(p_cliente, '')), ''), trim(p_path), nullif(trim(coalesce(p_obs, '')), ''))
  returning * into r;
  return r;
end $$;
revoke all on function public.venda_comprovante_anexar(text, int, numeric, text, text, text) from public, anon;
grant execute on function public.venda_comprovante_anexar(text, int, numeric, text, text, text) to authenticated;

-- ── Conferir (só Financeiro / gestão) ──────────────────────────────────────
create or replace function public.venda_comprovante_conferir(p_id uuid, p_decisao text, p_obs text default null)
returns qs_venda_comprovantes
language plpgsql security definer set search_path to 'public' as $$
declare r qs_venda_comprovantes;
begin
  if not (fin_tem_acesso() or qs_is_manager()) then raise exception 'sem-permissao'; end if;
  if p_decisao not in ('conferido','recusado') then raise exception 'decisao-invalida'; end if;
  update qs_venda_comprovantes set
    status        = p_decisao,
    conferido_por = auth.uid(),
    conferido_em  = now(),
    recusa_motivo = case when p_decisao = 'recusado' then nullif(trim(coalesce(p_obs, '')), '') else null end
   where id = p_id and status = 'a_conferir'
  returning * into r;
  if not found then raise exception 'comprovante-nao-encontrado-ou-ja-conferido'; end if;
  return r;
end $$;
revoke all on function public.venda_comprovante_conferir(uuid, text, text) from public, anon;
grant execute on function public.venda_comprovante_conferir(uuid, text, text) to authenticated;

-- ── Comprovantes de um Card/venda (pro gancho "pago" na tela) ──────────────
create or replace function public.venda_comprovantes_do_ref(p_ref text)
returns setof qs_venda_comprovantes
language sql stable security definer set search_path to 'public' as $$
  select * from qs_venda_comprovantes where qs_ref = p_ref order by criado_em desc;
$$;
revoke all on function public.venda_comprovantes_do_ref(text) from public, anon;
grant execute on function public.venda_comprovantes_do_ref(text) to authenticated;

-- ── Fila do Financeiro: comprovantes a conferir ────────────────────────────
create or replace function public.venda_comprovantes_a_conferir()
returns setof qs_venda_comprovantes
language sql stable security definer set search_path to 'public' as $$
  select * from qs_venda_comprovantes where status = 'a_conferir' order by criado_em;
$$;
revoke all on function public.venda_comprovantes_a_conferir() from public, anon;
grant execute on function public.venda_comprovantes_a_conferir() to authenticated;
