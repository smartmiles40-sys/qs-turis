-- 0537_data_da_venda_rel_ops.sql
-- -----------------------------------------------------------------------------
-- DATA DA VENDA REALIZADA TAMBÉM NO RELACIONAMENTO E NO OPERAÇÕES (17/12/2026).
--   Everton: "todas as áreas precisam seguir o mesmo padrão". A 0533 fez o
--   Comercial (cartão do closer). Aqui a venda (qs_vendas) ganha a mesma data,
--   pedida na tela "Subir venda" do Rel/Ops. Venda fechada dia 30 e lançada dia
--   1º fica no mês certo no Bitrix, no Dashboard, no Kanban e na comissão.
--
-- O que entra:
--   1) qs_vendas.data_venda_realizada (vazia nas vendas que já existem);
--   2) venda_data_venda(venda, dia): grava na venda, no cartão do closer ligado
--      (que volta a subir pro Bitrix) e na viagem do Relacionamento;
--   3) closer_data_venda (0533) passa a gravar também na venda do cartão;
--   4) comissão das vendas do Rel/Ops sem cartão (parte "e" da fin_com_fonte_qs)
--      usa essa data quando existir (senão, como antes).
-- Nenhum dado é apagado. Pode rodar de novo. Se fin_com_fonte_qs tiver mudado,
-- para com "[0537] … revisar à mão" e NADA é gravado.
-- -----------------------------------------------------------------------------
begin;

alter table qs_vendas add column if not exists data_venda_realizada date;
comment on column qs_vendas.data_venda_realizada is
  '0537: data da venda realizada, confirmada por quem lançou (Rel/Ops) ou pelo closer (0533). Vazia = vale o dia em que a venda foi reservada/lançada.';

create or replace function public.venda_data_venda(p_venda uuid, p_data date)
returns void
language plpgsql security definer set search_path to 'public' as $$
declare v qs_vendas; n qs_closer_negocios;
begin
  select * into v from qs_vendas where id = p_venda for update;
  if not found then raise exception 'venda-nao-encontrada'; end if;
  if v.negocio_id is not null then
    select * into n from qs_closer_negocios where id = v.negocio_id for update;
    if not (closer_pode_mexer(n.closer_id) or rel_tem_acesso() or ops_tem_acesso() or qs_is_manager()) then
      raise exception 'sem-permissao';
    end if;
  elsif not (rel_tem_acesso() or ops_tem_acesso() or qs_is_manager()) then
    raise exception 'sem-permissao';
  end if;
  if v.estado not in ('reservada', 'consolidada') then raise exception 'venda-em-negociacao'; end if;
  if p_data is null or p_data < date '2020-01-01' then raise exception 'data-da-venda-obrigatoria'; end if;
  if p_data > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'data-da-venda-futura'; end if;

  update qs_vendas set data_venda_realizada = p_data
   where id = p_venda and data_venda_realizada is distinct from p_data;
  if v.negocio_id is not null then
    update qs_closer_negocios
       set data_venda_realizada = p_data,
           bitrix_status = case when bitrix_status = 'sem_card' then bitrix_status else 'pendente' end
     where id = v.negocio_id and data_venda_realizada is distinct from p_data;
    if found then
      insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
      values (v.negocio_id, 'editado', 'Data da venda realizada: ' || to_char(p_data, 'DD/MM/YYYY') || ' (pela venda do Rel/Ops)', auth.uid());
    end if;
  end if;
  if v.viagem_id is not null then
    update rel_viagens set data_venda = p_data where id = v.viagem_id and data_venda is distinct from p_data;
  end if;
end $$;
revoke all on function public.venda_data_venda(uuid, date) from public, anon;
grant execute on function public.venda_data_venda(uuid, date) to authenticated;

-- 0533 + a venda do cartão recebe a mesma data.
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
  update qs_vendas set data_venda_realizada = p_data
   where negocio_id = p_id and data_venda_realizada is distinct from p_data;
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

-- Comissão: parte (e) — vendas do Rel/Ops SEM cartão.
do $$
declare
  def    text := replace(pg_get_functiondef('public.fin_com_fonte_qs(date,date)'::regprocedure), chr(13), '');
  velho  text := 'fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em))';
  marca  text := 'v.negocio_id is null and v.origem in (''rel'',''ops'')';
  corte  int;
  parte  text;
begin
  if def like '%v.data_venda_realizada%' then
    raise notice '[0537] a comissão do Rel/Ops já usa a data da venda: nada a fazer';
    return;
  end if;
  corte := position(marca in def);
  if corte = 0 then raise exception '[0537] fin_com_fonte_qs mudou (parte e) — revisar à mão'; end if;
  -- volta até o "union all" que abre a parte (e)
  corte := corte - position(reverse('union all') in reverse(left(def, corte))) - length('union all') + 2;
  parte := substr(def, corte);
  if left(parte, 9) <> 'union all' or (length(parte) - length(replace(parte, velho, ''))) / length(velho) <> 3 then
    raise exception '[0537] fin_com_fonte_qs mudou (parte e) — revisar à mão';
  end if;
  execute left(def, corte - 1) || replace(parte, velho, 'coalesce(v.data_venda_realizada, ' || velho || ')');
end $$;

commit;

-- Conferência: tem que dar "true".
select to_regprocedure('public.venda_data_venda(uuid,date)') is not null
   and pg_get_functiondef('public.fin_com_fonte_qs(date,date)'::regprocedure) like '%v.data_venda_realizada%' as data_da_venda_rel_ops_pronta;
