-- 0540_kanban_venda_do_cartao.sql (18/12/2026)
-- -----------------------------------------------------------------------------
-- KANBAN COMO TELA PRINCIPAL DO CLOSER (funil Comercial 1).
-- O cartão do Kanban (negócio do Bitrix) mostra os selos da venda do QS e
-- abre o painel do Pipeline. Para isso precisa saber, por negócio do Bitrix,
-- se há cartão no Pipeline (qs_closer_negocios), de quem é e em que pé está.
--
-- A leitura de qs_closer_negocios é só do próprio closer e da gestão (RLS).
-- No Kanban todos veem todos os cartões (decisão de 18/12), então esta função
-- devolve um RESUMO (etapa, selos, próxima ação, quem é o dono) para quem vê o
-- funil, sem os dados da venda. Abrir a venda continua só para o dono e a
-- gestão (o painel lê pelas regras de sempre).
--
-- p_deals: ids dos negócios do Bitrix (texto, só dígitos). Até 500.
-- -----------------------------------------------------------------------------

create or replace function public.kb_vendas_dos_cartoes(p_deals text[])
returns table (
  deal_id text,
  negocio_id uuid,
  closer_id uuid,
  closer_nome text,
  etapa text,
  consolidada_em timestamptz,
  pre_venda_em timestamptz,
  proxima_acao text,
  proxima_acao_em timestamptz,
  tipo_venda text,
  valor_previsto numeric,
  pre_venda_valor numeric,
  pessoas int,
  contratos_total int,
  contratos_assinados int,
  pode_ver boolean,
  pode_mexer boolean
)
language plpgsql
stable security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then raise exception 'sem-permissao'; end if;
  if p_deals is null or cardinality(p_deals) = 0 then return; end if;
  if cardinality(p_deals) > 500 then raise exception 'lista-grande-demais'; end if;
  -- Quem não vê o funil Comercial 1 no Kanban não recebe nada.
  if not kb_ve_funil('bx-0') then return; end if;

  return query
  select distinct on (l.bitrix_id)
         l.bitrix_id::text,
         n.id, n.closer_id, u.name::text, n.etapa::text,
         n.consolidada_em, n.pre_venda_em, n.proxima_acao, n.proxima_acao_em,
         n.tipo_venda, n.valor_previsto, n.pre_venda_valor,
         coalesce(f.pessoas, 0)::int, coalesce(f.total, 0)::int, coalesce(f.assinados, 0)::int,
         (n.closer_id = auth.uid() or qs_is_manager()),
         closer_pode_mexer(n.closer_id)
    from qs_leads l
    join qs_closer_negocios n on n.lead_id = l.id and n.arquivado_em is null
    left join qs_users u on u.id = n.closer_id
    left join lateral (
      select count(*) filter (where vp.removida_em is null) as pessoas,
             count(*) filter (where vp.removida_em is null
                                and vp.contrato_status in ('enviado', 'visualizado', 'assinado', 'recusado')) as total,
             count(*) filter (where vp.removida_em is null and vp.contrato_status = 'assinado') as assinados
        from qs_venda_pessoas vp
       where vp.venda_id = (select v.id from qs_vendas v where v.negocio_id = n.id order by v.criado_em desc limit 1)
    ) f on true
   where l.bitrix_id = any(p_deals)
   order by l.bitrix_id, n.etapa_em desc nulls last;
end $function$;

revoke all on function public.kb_vendas_dos_cartoes(text[]) from public, anon;
grant execute on function public.kb_vendas_dos_cartoes(text[]) to authenticated;

-- Conferência: deve dar true.
select exists (select 1 from pg_proc where proname = 'kb_vendas_dos_cartoes') as ok;
