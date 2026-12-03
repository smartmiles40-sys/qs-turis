-- 0466 — PERDIDO NO CARTÃO DO CLOSER SÓ VIRA "VENDA CANCELADA" COM COMPROMISSO (03/12, Bruno)
--
-- Regra do Bruno: "a ideia do perdido é ir quem não seguiu com venda; se a pessoa
-- tinha feito o pix de entrada ou a vaga foi reservada, aí sim pode ir para venda
-- cancelada".
--
-- Antes (0437): mover pra Perdido chamava venda_cancelamento (grava qs_cancelamentos
-- e libera vaga) sempre que o cartão tinha qualquer venda com passageiro ou com
-- passageiro PENDENTE na fila — inclusive quem nunca pagou nem reservou.
--
-- Agora, Perdido só passa pelo processo único de cancelamento quando houve
-- COMPROMISSO, que é qualquer um destes:
--   • venda do cartão reservada ou consolidada (qs_vendas.estado);
--   • vaga ocupada na expedição: passageiro da venda em Pré-reserva/Confirmado
--     (status_reserva fora de 'Cancelado' e 'Lead');
--   • dinheiro entrou: cartão com pago_em / status_pagamento parcial ou pago,
--     parcela paga no Financeiro (fin_parcelas status pago, pago_em ou pago_valor > 0) de um
--     plano do cartão ou das vendas dele, ou passageiro com valor_pago_brl > 0.
-- Sem compromisso → só perdido normal (com motivo), SEM cancelamento.
-- "Venda cancelada" continua igual (já exige a venda consolidada).
-- Base: pg_get_functiondef da função vigente em 03/12 (0450 + 0437).

create or replace function public.closer_negocio_mover(p_id uuid, p_etapa text, p_motivo text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n       qs_closer_negocios;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_ids   uuid[];   -- 0437
  v_compromisso boolean := false;  -- 0466
begin
  select * into n from qs_closer_negocios where id = p_id for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
  if p_etapa not in ('aguardando_reuniao','reagendamento','em_cotacao','em_negociacao','no_show',
                     'oportunidade_futura','aguardando_emissao','venda_cancelada','perdido','venda_realizada') then
    raise exception 'etapa-invalida';
  end if;
  if p_etapa = n.etapa then return; end if;
  -- 0450: forecast obrigatório (tipo de venda + valor) em Em cotação e Em negociação.
  if p_etapa in ('em_cotacao','em_negociacao')
     and (nullif(n.tipo_venda, '') is null or coalesce(n.pre_venda_valor, n.valor_previsto, 0) <= 0) then
    raise exception 'forecast-incompleto';
  end if;
  if p_etapa = 'aguardando_emissao' and n.consolidada_em is null then raise exception 'use-a-ficha-de-fechamento'; end if;
  if p_etapa in ('venda_realizada','venda_cancelada') and n.consolidada_em is null then raise exception 'consolide-antes'; end if;
  if p_etapa in ('perdido','venda_cancelada') and v_motivo is null then raise exception 'motivo-obrigatorio'; end if;

  -- 0466: houve compromisso (vaga reservada ou dinheiro de entrada)?
  if p_etapa = 'perdido' then
    v_compromisso :=
         n.pago_em is not null
      or n.status_pagamento in ('parcial','pago')
      or exists (select 1 from qs_vendas v
                  where v.negocio_id = p_id and v.estado in ('reservada','consolidada'))
      or exists (select 1 from qs_vendas v join passageiros px on px.venda_id = v.id
                  where v.negocio_id = p_id and v.estado is distinct from 'cancelada'
                    and (px.status_reserva::text not in ('Cancelado','Lead') or coalesce(px.valor_pago_brl, 0) > 0))
      or exists (select 1 from fin_planos fp join fin_parcelas pa on pa.plano_id = fp.id
                  where (fp.negocio_id = p_id
                         or fp.venda_id in (select v.id from qs_vendas v where v.negocio_id = p_id))
                    and (pa.status::text = 'pago' or pa.pago_em is not null or coalesce(pa.pago_valor, 0) > 0));
  end if;

  begin
    update qs_closer_negocios
       set etapa = p_etapa,
           motivo_perda = case when p_etapa in ('perdido','venda_cancelada') then v_motivo else null end,
           arquivado_em = null, arquivado_motivo = null
     where id = p_id;
  exception when unique_violation then
    raise exception 'ja-tem-cartao-aberto';
  end;
  insert into qs_closer_negocio_eventos (negocio_id, tipo, de_etapa, para_etapa, texto, autor_id)
  values (p_id, case when p_etapa in ('perdido','venda_cancelada') then 'perdido' else 'movido' end, n.etapa, p_etapa,
          case when p_etapa in ('perdido','venda_cancelada') then 'Motivo: ' || v_motivo else v_motivo end,
          auth.uid());

  -- 0437 + 0466: processo único de cancelamento (qs_cancelamentos + libera vaga)
  -- só pra Venda cancelada ou Perdido COM compromisso.
  if p_etapa = 'venda_cancelada' or (p_etapa = 'perdido' and v_compromisso) then
    select coalesce(array_agg(v.id), '{}') into v_ids
      from qs_vendas v
     where v.negocio_id = p_id and v.estado is distinct from 'cancelada'
       and (v.estado in ('reservada','consolidada')
            or exists (select 1 from passageiros px where px.venda_id = v.id and px.status_reserva <> 'Cancelado')
            or exists (select 1 from exp_venda_pax_pendentes q where q.venda_id = v.id and q.aplicado_em is null)
            or exists (select 1 from fin_planos fp join fin_parcelas pa on pa.plano_id = fp.id
                        where fp.venda_id = v.id and (pa.status::text = 'pago' or pa.pago_em is not null or coalesce(pa.pago_valor, 0) > 0)));
    if cardinality(v_ids) > 0 then
      perform venda_cancelamento(null, v_ids, null,
        case when p_etapa = 'perdido' then 'cartão movido para Perdido (tinha entrada paga ou vaga reservada) — ' else 'cartão movido para Venda cancelada — ' end || v_motivo,
        'closer');
    end if;
  end if;
end;
$function$;
