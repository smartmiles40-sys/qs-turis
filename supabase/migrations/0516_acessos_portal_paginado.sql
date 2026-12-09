-- =============================================================================
-- 0516 — ACESSOS AO PORTAL PAGINADOS (Bruno, 09/12/2026)
-- "Tá demorando muito pra carregar tudo; tem que ter página 1 e etc."
--
-- A tela Acessos ao portal baixava os ~8 mil eventos + todos os passageiros e
-- montava tudo no navegador. Agora o banco devolve só a página pedida (50) já
-- com nome, viagem e as contagens do filtro.
--
--   exp_acessos_pagina(...)   cada acesso (filtro: período, evento, viagem, busca)
--   exp_acessos_pessoas(...)  por pessoa (último acesso, entradas, quem não entrou)
--
-- SECURITY INVOKER: a RLS de expedamigo_acessos/passageiros/expedicoes vale
-- igual (lê quem tem exp_tem_acesso()). Só leitura.
-- =============================================================================

create index if not exists idx_expedamigo_acessos_exp_criado
  on expedamigo_acessos (expedicao_id, created_at desc);

create or replace function exp_acessos_pagina(
  p_desde timestamptz default null,
  p_evento text default null,
  p_exp uuid default null,
  p_busca text default null,
  p_de int default 0,
  p_qtd int default 50
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with pax as (
    -- um nome por CPF: o da viagem filtrada, senão o cadastro mais antigo
    select distinct on (d) d, nome_completo
      from (select regexp_replace(cpf, '\D', '', 'g') d, nome_completo, created_at,
                   (p_exp is not null and expedicao_id = p_exp) da_exp
              from passageiros where cpf is not null) x
     order by d, da_exp desc, created_at
  ),
  cpfs_exp as (
    select regexp_replace(cpf, '\D', '', 'g') d from passageiros where p_exp is not null and expedicao_id = p_exp and cpf is not null
  ),
  base as (
    select a.* from expedamigo_acessos a
     where (p_desde is null or a.created_at >= p_desde)
       and (p_exp is null or a.expedicao_id = p_exp
            or (a.expedicao_id is null and a.cpf in (select d from cpfs_exp)))
  ),
  q as (select nullif(btrim(lower(coalesce(p_busca, ''))), '') t,
               nullif(regexp_replace(coalesce(p_busca, ''), '\D', '', 'g'), '') dig),
  lista as (
    select b.id, b.created_at, b.cpf, b.evento, b.expedicao_id, e.nome expedicao_nome, p.nome_completo nome
      from base b
      left join pax p on p.d = b.cpf
      left join expedicoes e on e.id = b.expedicao_id
      cross join q
     where (p_evento is null or b.evento = p_evento)
       and (q.t is null
            or lower(coalesce(p.nome_completo, '')) like '%' || q.t || '%'
            or lower(coalesce(e.nome, '')) like '%' || q.t || '%'
            or (q.dig is not null and b.cpf like '%' || q.dig || '%'))
  )
  select jsonb_build_object(
    'total', (select count(*) from lista),
    'pessoas', (select count(distinct cpf) from base),
    'acessos', (select count(*) from base),
    'contagem', coalesce((select jsonb_object_agg(evento, n) from (select evento, count(*) n from base group by evento) c), '{}'::jsonb),
    'linhas', coalesce((select jsonb_agg(l order by l.created_at desc, l.id)
                          from (select * from lista order by created_at desc, id
                                offset greatest(p_de, 0) limit least(greatest(p_qtd, 1), 200)) l), '[]'::jsonb)
  );
$$;

create or replace function exp_acessos_pessoas(
  p_desde timestamptz default null,
  p_exp uuid default null,
  p_busca text default null,
  p_so_nunca boolean default false,
  p_de int default 0,
  p_qtd int default 50
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with pax as (
    select regexp_replace(cpf, '\D', '', 'g') d, nome_completo, expedicao_id, liberado_expedamigo, created_at
      from passageiros where cpf is not null
  ),
  liberados as (
    select distinct d from pax where liberado_expedamigo and (p_exp is null or expedicao_id = p_exp)
  ),
  base as (
    select a.cpf, a.evento, a.created_at from expedamigo_acessos a
     where (p_desde is null or a.created_at >= p_desde)
       and (p_exp is null or a.expedicao_id = p_exp
            or (a.expedicao_id is null and a.cpf in (select d from pax where expedicao_id = p_exp)))
  ),
  agg as (
    select cpf,
           count(*) eventos,
           count(*) filter (where evento in ('login', 'primeiro_acesso')) logins,
           count(*) filter (where evento = 'viagem_aberta') viagens,
           count(*) filter (where evento in ('download_pdf', 'download_voucher')) downloads,
           min(created_at) primeiro, max(created_at) ultimo
      from base group by cpf
  ),
  gente as (
    select coalesce(g.cpf, l.d) cpf, (l.d is not null) liberado,
           coalesce(g.eventos, 0) eventos, coalesce(g.logins, 0) logins, coalesce(g.viagens, 0) viagens,
           coalesce(g.downloads, 0) downloads, g.primeiro, g.ultimo
      from agg g full join liberados l on l.d = g.cpf
  ),
  com_nome as (
    select g.*, p.nome_completo nome, e.nome expedicao
      from gente g
      left join lateral (
        select nome_completo, expedicao_id from pax
         where pax.d = g.cpf order by (p_exp is not null and expedicao_id = p_exp) desc, liberado_expedamigo desc, created_at desc limit 1
      ) p on true
      left join expedicoes e on e.id = p.expedicao_id
  ),
  q as (select nullif(btrim(lower(coalesce(p_busca, ''))), '') t,
               nullif(regexp_replace(coalesce(p_busca, ''), '\D', '', 'g'), '') dig),
  lista as (
    select c.* from com_nome c cross join q
     where (not p_so_nunca or c.eventos = 0)
       and (q.t is null
            or lower(coalesce(c.nome, '')) like '%' || q.t || '%'
            or lower(coalesce(c.expedicao, '')) like '%' || q.t || '%'
            or (q.dig is not null and c.cpf like '%' || q.dig || '%'))
  )
  select jsonb_build_object(
    'total', (select count(*) from lista),
    'nunca', (select count(*) from com_nome where liberado and eventos = 0),
    'linhas', coalesce((select jsonb_agg(l order by l.ultimo desc nulls last, l.nome)
                          from (select * from lista order by ultimo desc nulls last, nome, cpf
                                offset greatest(p_de, 0) limit least(greatest(p_qtd, 1), 200)) l), '[]'::jsonb)
  );
$$;

revoke all on function exp_acessos_pagina(timestamptz, text, uuid, text, int, int) from public, anon;
revoke all on function exp_acessos_pessoas(timestamptz, uuid, text, boolean, int, int) from public, anon;
grant execute on function exp_acessos_pagina(timestamptz, text, uuid, text, int, int) to authenticated;
grant execute on function exp_acessos_pessoas(timestamptz, uuid, text, boolean, int, int) to authenticated;

-- CONFERÊNCIA:
--   select exp_acessos_pagina(now() - interval '7 days') -> 'total';
--   select exp_acessos_pessoas(null, null, null, true) -> 'total';
-- ROLLBACK: drop function exp_acessos_pagina(...), exp_acessos_pessoas(...); drop index idx_expedamigo_acessos_exp_criado;
