-- 0465 — BUSCA SEM ACENTO (03/12, Bruno)
-- "Jose" acha "José", "Fatima" acha "Fátima" — em todas as buscas por nome de
-- cliente (rel_clientes) e de lead (qs_leads).
--
-- Como: a extensão unaccent NÃO está instalada neste banco e a função dela não é
-- IMMUTABLE (não serve pra coluna gerada). Em vez dela, qs_sem_acento() usa só
-- lower() + translate() — as duas são imutáveis de verdade, então dá pra guardar
-- o nome já "limpo" numa coluna gerada:
--   rel_clientes.nome_busca   = qs_sem_acento(nome)
--   qs_leads.full_name_busca  = qs_sem_acento(full_name)
-- A tela/servidor tira o acento do termo do mesmo jeito (semAcento no front,
-- NFD + remove marcas) e filtra nessas colunas com ilike.
-- Também as RPCs de busca no banco passam a comparar sem acento:
--   qs_sol_buscar_clientes (Solicitações) e venda_cartoes_abertos (Subir venda).
-- A busca continua aberta a qualquer logado (decisão do Bruno, 03/12).

create or replace function public.qs_sem_acento(p text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select translate(lower(coalesce(p, '')),
    'áàâãäåāéèêëēíìîïīóòôõöøōúùûüūçñýÿ',
    'aaaaaaaeeeeeiiiiiooooooouuuuucnyy')
$$;

comment on function public.qs_sem_acento(text) is
  '0465: minúsculas e sem acento (José → jose). Imutável; usada nas colunas *_busca e nas buscas por nome.';

alter table public.rel_clientes
  add column if not exists nome_busca text generated always as (public.qs_sem_acento(nome)) stored;

alter table public.qs_leads
  add column if not exists full_name_busca text generated always as (public.qs_sem_acento(full_name)) stored;

comment on column public.rel_clientes.nome_busca is '0465: nome sem acento e minúsculo, só pra busca (gerada).';
comment on column public.qs_leads.full_name_busca is '0465: full_name sem acento e minúsculo, só pra busca (gerada).';

-- Solicitações: busca de cliente (mesma regra de antes, nome/e-mail agora sem acento).
create or replace function public.qs_sol_buscar_clientes(p_termo text)
 returns table(id uuid, nome text, telefone_fim text, email_mascarado text, vendas integer)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare t text := trim(coalesce(p_termo, '')); d text := regexp_replace(coalesce(p_termo, ''), '\D', '', 'g');
        ts text := qs_sem_acento(trim(coalesce(p_termo, '')));
begin
  if not exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active) then raise exception 'Sem acesso.'; end if;
  if length(t) < 2 then return; end if;
  return query
    select c.id, c.nome,
           nullif(right(regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g'), 4), '') as telefone_fim,
           case when c.email like '%@%' then left(c.email, 2) || '•••@' || split_part(c.email, '@', 2) end as email_mascarado,
           (select count(*)::int from rel_viagens v where v.cliente_id = c.id) as vendas
      from rel_clientes c
     where c.mesclado_em_id is null and c.arquivado_em is null
       and ( (length(d) >= 4 and length(d) = length(regexp_replace(t, '[\s.\-/()+]', '', 'g'))
               and (regexp_replace(coalesce(c.telefone, ''), '\D', '', 'g') like '%' || d || '%' or regexp_replace(coalesce(c.cpf, ''), '\D', '', 'g') like '%' || d || '%'))
          or c.nome_busca like '%' || ts || '%'
          or c.email ilike '%' || t || '%')
     order by (c.nome_busca like ts || '%') desc, c.nome
     limit 15;
end $function$;

-- Subir venda: cartões abertos do closer pelo nome do lead (sem acento).
create or replace function public.venda_cartoes_abertos(p_busca text)
 returns table(id uuid, nome text, closer text, etapa text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare ts text := qs_sem_acento(trim(coalesce(p_busca, '')));
begin
  if not (qs_is_manager() or rel_tem_acesso() or ops_tem_acesso()) then
    raise exception 'sem-permissao';
  end if;
  if length(trim(coalesce(p_busca, ''))) < 3 then return; end if;
  return query
    select n.id,
           coalesce(nullif(trim(l.full_name), ''), nullif(trim(concat_ws(' ', l.first_name, l.last_name)), ''), 'Sem nome')::text,
           cu.name::text, n.etapa::text
      from qs_closer_negocios n
      join qs_leads l on l.id = n.lead_id
      left join qs_users cu on cu.id = n.closer_id
     where n.arquivado_em is null
       and n.etapa not in ('perdido', 'venda_cancelada')
       and (l.full_name_busca like '%' || ts || '%'
            or qs_sem_acento(concat_ws(' ', l.first_name, l.last_name)) like '%' || ts || '%')
     order by n.criado_em desc nulls last
     limit 20;
end $function$;
