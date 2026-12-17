-- 0533_data_da_venda_realizada.sql
-- -----------------------------------------------------------------------------
-- DATA DA VENDA REALIZADA NO CARTÃO DO CLOSER (17/12/2026).
--   É por ela que o Financeiro separa as vendas do mês. Antes o QS não pedia a
--   data nem mandava pro Bitrix ("Data da venda realizada" ficava vazia).
--
-- O que entra:
--   1) coluna nova no cartão, vazia para os cartões que já existem;
--   2) closer_data_venda: grava a data (dono do cartão ou gestão), no cartão e
--      na viagem do Relacionamento, com registro no histórico;
--   3) a comissão pelo QS usa essa data quando ela existir (senão, como antes).
-- Nenhum dado é apagado. Pode rodar de novo. Se fin_com_fonte_qs tiver mudado,
-- para com "[0533] … revisar à mão" e NADA é gravado.
-- -----------------------------------------------------------------------------
begin;

alter table qs_closer_negocios add column if not exists data_venda_realizada date;
comment on column qs_closer_negocios.data_venda_realizada is
  '0533: data da venda realizada, confirmada pelo closer ao finalizar. Vazia = vale o dia em que a venda foi reservada/lançada.';

create or replace function public.closer_data_venda(p_id uuid, p_data date)
returns void
language plpgsql security definer set search_path to 'public' as $$
declare n qs_closer_negocios;
begin
  select * into n from qs_closer_negocios where id = p_id for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
  if n.consolidada_em is null then raise exception 'consolide-antes'; end if;
  if p_data is null or p_data < date '2020-01-01' then raise exception 'data-da-venda-obrigatoria'; end if;
  if p_data > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'data-da-venda-futura'; end if;
  if p_data is not distinct from n.data_venda_realizada then return; end if;
  update qs_closer_negocios
     set data_venda_realizada = p_data,
         bitrix_status = case when bitrix_status = 'sem_card' then bitrix_status else 'pendente' end
   where id = p_id;
  if n.viagem_id is not null then
    update rel_viagens set data_venda = p_data where id = n.viagem_id and data_venda is distinct from p_data;
  end if;
  insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
  values (p_id, 'editado', 'Data da venda realizada: ' || to_char(p_data, 'DD/MM/YYYY')
          || case when n.data_venda_realizada is not null then ' (antes ' || to_char(n.data_venda_realizada, 'DD/MM/YYYY') || ')' else '' end,
          auth.uid());
end $$;
revoke all on function public.closer_data_venda(uuid, date) from public, anon;
grant execute on function public.closer_data_venda(uuid, date) to authenticated;

-- Comissão pelo QS: só a parte (a), das vendas com cartão do closer.
do $$
declare
  def    text := replace(pg_get_functiondef('public.fin_com_fonte_qs(date,date)'::regprocedure), chr(13), '');
  velho  text := 'fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em))';
  corte  int;
  parte  text;
begin
  if def like '%n.data_venda_realizada%' then
    raise notice '[0533] a comissão já usa a data da venda: nada a fazer';
    return;
  end if;
  corte := position('union all' in def);
  parte := left(def, greatest(corte - 1, 0));
  if corte = 0 or parte not like '%join qs_closer_negocios n on n.id = v.negocio_id%'
     or (length(parte) - length(replace(parte, velho, ''))) / length(velho) <> 3 then
    raise exception '[0533] fin_com_fonte_qs mudou — revisar à mão';
  end if;
  execute replace(parte, velho, 'coalesce(n.data_venda_realizada, ' || velho || ')') || substr(def, corte);
end $$;

commit;

-- Conferência: tem que dar "true".
select to_regprocedure('public.closer_data_venda(uuid,date)') is not null
   and pg_get_functiondef('public.fin_com_fonte_qs(date,date)'::regprocedure) like '%n.data_venda_realizada%' as data_da_venda_pronta;
