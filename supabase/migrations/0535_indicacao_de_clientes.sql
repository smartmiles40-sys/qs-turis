-- 0535_indicacao_de_clientes.sql — 17/12/2026
-- -----------------------------------------------------------------------------
-- INDICAÇÃO: cliente indica alguém (vira lead quente) e lead diz quem o indicou.
--   1) qs_leads guarda também a FICHA de quem indicou, quando e quem registrou
--      (indicado_por_lead_id / indicado_por_nome já existem desde a 0493);
--   2) qs_buscar_quem_indicou: busca em clientes E leads, devolve o mínimo
--      (nome + final do telefone), só para gente ativa da equipe;
--   3) qs_indicacoes_de: quem esta pessoa já indicou (cadastro do cliente e conversa).
-- Só cria coisa nova. Nenhum dado é alterado. Pode rodar de novo.
-- -----------------------------------------------------------------------------
begin;

alter table qs_leads add column if not exists indicado_por_cliente_id uuid references rel_clientes(id) on delete set null;
alter table qs_leads add column if not exists indicado_em timestamptz;
alter table qs_leads add column if not exists indicado_registrado_por uuid references qs_users(id) on delete set null;
create index if not exists qs_leads_indicado_cliente_idx on qs_leads (indicado_por_cliente_id) where indicado_por_cliente_id is not null;
create index if not exists qs_leads_indicado_lead_idx on qs_leads (indicado_por_lead_id) where indicado_por_lead_id is not null;

create or replace function public.qs_buscar_quem_indicou(p_q text)
returns table (cliente_id uuid, lead_id uuid, nome text, telefone_fim text)
language plpgsql stable security definer set search_path = public as $$
declare
  q   text := trim(coalesce(p_q, ''));
  pad text;
  dig text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if length(q) < 3 or not exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active) then return; end if;
  pad := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
  select * from (
    (select c.id, null::uuid, c.nome::text, right(c.telefone, 4)
       from rel_clientes c
      where c.mesclado_em_id is null and c.arquivado_em is null
        and (c.nome ilike pad or (length(dig) >= 6 and c.telefone like '%' || dig || '%'))
      order by c.nome limit 8)
    union all
    (select l.cliente_id, l.id, l.full_name::text, right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 4)
       from qs_leads l
      where l.cliente_id is null
        and (l.full_name ilike pad or (length(dig) >= 6 and regexp_replace(coalesce(l.phone, ''), '\D', '', 'g') like '%' || dig || '%'))
      order by l.full_name limit 6)
  ) x;
end $$;

create or replace function public.qs_indicacoes_de(p_cliente uuid default null, p_lead uuid default null)
returns table (lead_id uuid, nome text, telefone_fim text, status text, quando timestamptz, registrado_por text)
language plpgsql stable security definer set search_path = public as $$
declare v_cli uuid := p_cliente;
begin
  if not exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active) then return; end if;
  if p_lead is not null then
    if not (cad_lead_visivel(p_lead) or exists (select 1 from qs_leads z where z.id = p_lead and z.owner_id is null)) then return; end if;
    select z.cliente_id into v_cli from qs_leads z where z.id = p_lead;  -- sempre a ficha DESTE lead
  elsif v_cli is null or not cad_pode_ver(v_cli) then return;
  end if;
  return query
  select l.id, l.full_name::text, right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 4), l.status::text,
         coalesce(l.indicado_em, l.created_at), u.name::text
    from qs_leads l left join qs_users u on u.id = l.indicado_registrado_por
   where l.indicado_por_cliente_id = v_cli
      or l.indicado_por_lead_id = p_lead
      or l.indicado_por_lead_id in (select z.id from qs_leads z where z.cliente_id = v_cli)
   order by 5 desc limit 100;
end $$;

revoke all on function public.qs_buscar_quem_indicou(text) from public, anon;
revoke all on function public.qs_indicacoes_de(uuid, uuid) from public, anon;
grant execute on function public.qs_buscar_quem_indicou(text) to authenticated;
grant execute on function public.qs_indicacoes_de(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
commit;

select count(*) = 3 as ok from information_schema.columns
 where table_schema = 'public' and table_name = 'qs_leads'
   and column_name in ('indicado_por_cliente_id', 'indicado_em', 'indicado_registrado_por');
