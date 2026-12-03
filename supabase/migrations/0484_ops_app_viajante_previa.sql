-- 0484_ops_app_viajante_previa.sql
-- -----------------------------------------------------------------------------
-- APP DO VIAJANTE DENTRO DO QS (03/12/2026) — leitura pro Operacional.
-- Aba "App do viajante" do cockpit: prévia em moldura de celular ("ver como" um
-- passageiro), quem já entrou no app e quem leu cada atualização.
--
-- app_viagem / app_viajante_sessoes / viagem_eventos_lidos são só service_role
-- (0440/0442/0443). Aqui entram 3 funções SÓ DE LEITURA, SECURITY DEFINER, com a
-- porta ops_tem_acesso() (admin ou setor operacional) — mesmo padrão da 0441:
--
--   ops_app_viagem_previa(p_passageiro_id)  → o MESMO jsonb que o app recebe
--        (app_viagem('exp:<id>')). O contrato do app não tem valores (decisão 01/12);
--        por garantia, qualquer chave com "valor"/"saldo"/"preco" é removida no 1º nível
--        do cabeçalho.
--   ops_app_acessos(p_expedicao_id)         → por passageiro: liberado no ExpedAmigo,
--        sessões do app novo (ativas, 1º e último acesso) e eventos do ExpedAmigo antigo
--        (/amigo, por CPF). Não devolve hash, aparelho nem token.
--   ops_app_eventos_lidos(p_expedicao_id)   → por evento da expedição: quantos e quais
--        passageiros marcaram como lido (ref 'exp:<passageiro_id>').
--
-- Não cria tabela, não grava nada. Rollback no fim do arquivo.
-- -----------------------------------------------------------------------------

create or replace function public.ops_app_viagem_previa(p_passageiro_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare r jsonb;
begin
  if not ops_tem_acesso() then
    raise exception 'sem acesso ao Operacional' using errcode = '42501';
  end if;
  if p_passageiro_id is null or not exists (select 1 from passageiros where id = p_passageiro_id) then
    return null;
  end if;
  r := app_viagem('exp:' || p_passageiro_id::text);
  if r is null then return null; end if;
  -- cinto de segurança: o app não mostra valor
  if jsonb_typeof(r->'cabecalho') = 'object' then
    r := jsonb_set(r, '{cabecalho}', (
      select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
        from jsonb_each(r->'cabecalho') as t(k, v)
       where k !~* '(valor|saldo|preco|preço)'));
  end if;
  return r;
end;
$$;

create or replace function public.ops_app_acessos(p_expedicao_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare r jsonb;
begin
  if not ops_tem_acesso() then
    raise exception 'sem acesso ao Operacional' using errcode = '42501';
  end if;
  with pax as (
    select p.id, p.cliente_id, coalesce(p.liberado_expedamigo, false) as liberado,
           nullif(regexp_replace(coalesce(p.cpf, ''), '\D', '', 'g'), '') as cpf_d,
           cad_ficha_viva(p.cliente_id) as ficha
      from passageiros p
     where p.expedicao_id = p_expedicao_id
  ), ses as (
    select pax.id,
           count(s.*) filter (where s.revogada_em is null) as ativas,
           min(s.criado_em) as primeiro,
           max(greatest(s.criado_em, coalesce(s.renovado_em, s.criado_em))) as ultimo
      from pax
      left join app_viajante_sessoes s on pax.ficha is not null and cad_ficha_viva(s.cliente_id) = pax.ficha
     group by pax.id
  ), amigo as (
    select pax.id,
           count(a.*) as eventos,
           max(a.created_at) as ultimo
      from pax
      left join expedamigo_acessos a on pax.cpf_d is not null and a.cpf = pax.cpf_d
                                    and (a.expedicao_id is null or a.expedicao_id = p_expedicao_id)
     group by pax.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'passageiro_id', pax.id,
           'tem_ficha', pax.ficha is not null,
           'liberado_expedamigo', pax.liberado,
           'app_sessoes_ativas', coalesce(ses.ativas, 0),
           'app_primeiro_acesso', ses.primeiro,
           'app_ultimo_acesso', ses.ultimo,
           'amigo_eventos', coalesce(amigo.eventos, 0),
           'amigo_ultimo_acesso', amigo.ultimo)), '[]'::jsonb)
    into r
    from pax left join ses on ses.id = pax.id left join amigo on amigo.id = pax.id;
  return r;
end;
$$;

create or replace function public.ops_app_eventos_lidos(p_expedicao_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare r jsonb;
begin
  if not ops_tem_acesso() then
    raise exception 'sem acesso ao Operacional' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('evento_id', x.evento_id, 'lidos', x.n, 'passageiros', x.pax)), '[]'::jsonb)
    into r
    from (
      select l.evento_id, count(*) as n,
             jsonb_agg(split_part(l.ref, ':', 2) order by l.lido_em) as pax
        from viagem_eventos_lidos l
        join viagem_eventos e on e.id = l.evento_id
       where e.expedicao_id = p_expedicao_id
         and l.ref like 'exp:%'
       group by l.evento_id
    ) x;
  return r;
end;
$$;

revoke all on function public.ops_app_viagem_previa(uuid) from public, anon;
revoke all on function public.ops_app_acessos(uuid) from public, anon;
revoke all on function public.ops_app_eventos_lidos(uuid) from public, anon;
grant execute on function public.ops_app_viagem_previa(uuid) to authenticated, service_role;
grant execute on function public.ops_app_acessos(uuid) to authenticated, service_role;
grant execute on function public.ops_app_eventos_lidos(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';

-- Rollback:
--   drop function if exists public.ops_app_viagem_previa(uuid);
--   drop function if exists public.ops_app_acessos(uuid);
--   drop function if exists public.ops_app_eventos_lidos(uuid);
