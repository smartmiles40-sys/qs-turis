-- 0515 — SDR do cartão do closer (09/12)
-- Bruno: "o closer precisa conseguir mudar o SDR: quando eles criam um card, o SDR
-- entra com o nome do closer e isso impacta no fechamento".
--
-- Antes: o "SDR" da venda era o dono da reunião do cartão (qs_meetings.owner_id). Quando o
-- closer marca a reunião ele mesmo, o dono é o closer → a venda ficava sem SDR (comissão) e a
-- tela mostrava o closer como SDR (lia o dono do lead, que vira o closer no handover).
--
-- Agora: qs_closer_negocios.sdr_id é o SDR que leva o crédito da venda.
--   • Nasce sozinho: dono da reunião (se SDR) → dono do lead (se SDR) → último SDR do
--     histórico de handover → última reunião do lead marcada por SDR. Nada disso: vazio.
--   • O closer dono do cartão (ou o gestor) troca em "SDR · trocar" — fica no histórico.
--   • fin_com_fonte_qs (comissão pelo QS) e venda_blocos (resumo da venda) leem esse campo.

alter table qs_closer_negocios add column if not exists sdr_id uuid references qs_users(id) on delete set null;
alter table qs_closer_negocios add column if not exists sdr_trocado_em timestamptz;
create index if not exists qs_closer_negocios_sdr on qs_closer_negocios (sdr_id) where sdr_id is not null;

-- Quem é o SDR "natural" de um cartão (mesma ordem do quemLevaOCredito de api/_agenda.js).
create or replace function closer_sdr_sugerido(p_lead uuid, p_meeting uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(
    (select m.owner_id from qs_meetings m join qs_users u on u.id = m.owner_id and u.role = 'sdr' where m.id = p_meeting),
    (select l.owner_id from qs_leads l join qs_users u on u.id = l.owner_id and u.role = 'sdr' where l.id = p_lead),
    (select h.from_user_id from qs_handovers h join qs_users u on u.id = h.from_user_id and u.role = 'sdr'
      where h.lead_id = p_lead order by h.created_at desc limit 1),
    (select m.owner_id from qs_meetings m join qs_users u on u.id = m.owner_id and u.role = 'sdr'
      where m.lead_id = p_lead order by m.created_at desc limit 1)
  );
$$;

-- Preenche no nascimento (e quando a reunião do cartão muda e ninguém escolheu o SDR à mão).
create or replace function trg_closer_negocio_sdr() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.sdr_id is null then new.sdr_id := closer_sdr_sugerido(new.lead_id, new.meeting_id); end if;
  elsif new.meeting_id is distinct from old.meeting_id and new.sdr_trocado_em is null
        and new.sdr_id is not distinct from old.sdr_id then
    new.sdr_id := coalesce(closer_sdr_sugerido(new.lead_id, new.meeting_id), old.sdr_id);
  end if;
  return new;
end $$;
drop trigger if exists closer_negocio_sdr on qs_closer_negocios;
create trigger closer_negocio_sdr before insert or update of meeting_id on qs_closer_negocios
  for each row execute function trg_closer_negocio_sdr();

-- Cartões que já existem.
update qs_closer_negocios set sdr_id = closer_sdr_sugerido(lead_id, meeting_id) where sdr_id is null;

-- Trocar o SDR (null = "sem SDR": venda que o closer trouxe sozinho).
create or replace function closer_negocio_trocar_sdr(p_negocio uuid, p_sdr uuid, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  n qs_closer_negocios;
  de_nome text; para_nome text;
begin
  select * into n from qs_closer_negocios where id = p_negocio;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not (qs_is_manager() or n.closer_id = auth.uid()) then raise exception 'sem-permissao'; end if;
  if p_sdr is not null then
    select name into para_nome from qs_users where id = p_sdr and role = 'sdr';
    if para_nome is null then raise exception 'sdr-invalido'; end if;
  end if;
  if n.sdr_id is not distinct from p_sdr then return; end if;
  select name into de_nome from qs_users where id = n.sdr_id;

  update qs_closer_negocios set sdr_id = p_sdr, sdr_trocado_em = now() where id = p_negocio;

  insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
  values (p_negocio, 'editado',
          'SDR: ' || coalesce(de_nome, 'sem SDR') || ' → ' || coalesce(para_nome, 'sem SDR')
            || coalesce(' · ' || nullif(trim(coalesce(p_motivo, '')), ''), ''),
          auth.uid());
end $$;
grant execute on function closer_negocio_trocar_sdr(uuid, uuid, text) to authenticated;

-- SDRs que podem ser escolhidos (inclui inativos: a venda pode ser de quem já saiu).
create or replace function closer_sdrs_escolhiveis()
returns table (id uuid, name text, is_active boolean)
language sql stable security definer set search_path = public as $$
  select u.id, u.name, u.is_active from qs_users u where u.role = 'sdr' order by u.is_active desc, u.name;
$$;
grant execute on function closer_sdrs_escolhiveis() to authenticated;

-- Comissão pelo QS: o SDR da venda do closer vem do cartão (linha a). Resto igual à 0437.
create or replace function fin_com_fonte_qs(p_ini date, p_fim date)
 returns table(bitrix_id text, origem text, nome text, pipeline text, fase text, tipo_venda text, nome_expedicao text, total numeric, custo numeric, data_venda date, sdr text, responsavel_reuniao text, data_reuniao_realizada date, no_show boolean, sdr_id uuid, closer_id uuid, data_quando_agendou date, venda_id uuid, lead_id uuid, revisado_em timestamp with time zone)
 language sql stable security definer set search_path to 'public'
as $function$
  with sdrs as (select id, name from qs_users where role = 'sdr'),
  linhas as (
    -- a) Itens das vendas do closer — 0515: SDR = o do cartão (qs_closer_negocios.sdr_id)
    select 'qs:' || i.id::text as bitrix_id, 'venda'::text as origem,
           coalesce(c.nome, m.lead_name, i.nome) as nome, 'QS'::text as pipeline,
           case when i.status = 'cancelado' then 'Cancelamento' else 'Vendido' end as fase,
           fin_com_tipo_rotulo(i.tipo) as tipo_venda,
           coalesce(e.nome, case when i.tipo = 'expedicao' then i.nome end) as nome_expedicao,
           i.valor as total, i.custo as custo,
           fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) as data_venda,
           s.name as sdr, uc.name as responsavel_reuniao, null::date as data_reuniao_realizada, false as no_show,
           s.id as sdr_id, n.closer_id as closer_id, null::date as data_quando_agendou,
           v.id as venda_id, n.lead_id as lead_id, v.revisado_em as revisado_em
      from qs_venda_itens i
      join qs_vendas v on v.id = i.venda_id and (v.origem = 'closer' or v.negocio_id is not null)
                      and v.estado in ('reservada','consolidada')
      join qs_closer_negocios n on n.id = v.negocio_id
      left join qs_meetings m on m.id = n.meeting_id
      left join sdrs s on s.id = n.sdr_id
      left join qs_users uc on uc.id = n.closer_id
      left join rel_clientes c on c.id = v.cliente_id
      left join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
     where fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) >= p_ini
       and fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) < p_fim
    union all
    -- b) Reuniões realizadas das SDRs
    select 'rr:' || m.id::text, 'reuniao', m.lead_name, 'QS', 'Reunião realizada', null, null,
           null, null, null, s.name, uc.name, fin_com_dia_br(m.realizada_em), false,
           s.id, m.closer_id, null, null, m.lead_id, null
      from qs_meetings m
      join sdrs s on s.id = m.owner_id
      left join qs_users uc on uc.id = m.closer_id
     where m.status = 'realizada' and m.realizada_em is not null
       and fin_com_dia_br(m.realizada_em) >= p_ini and fin_com_dia_br(m.realizada_em) < p_fim
    union all
    -- c) Agendamentos originais das SDRs (bônus diário)
    select 'ag:' || m.id::text, 'agendamento', m.lead_name, 'QS', 'Agendamento', null, null,
           null, null, null, s.name, null, null, false,
           s.id, null, fin_com_dia_br(m.created_at), null, m.lead_id, null
      from qs_meetings m
      join sdrs s on s.id = m.owner_id
     where m.reagendado_de is null and coalesce(m.status, '') <> 'arquivada'
       and fin_com_dia_br(m.created_at) >= p_ini and fin_com_dia_br(m.created_at) < p_fim
    union all
    -- d) Cotação de aéreo da própria SDR aprovada pelo cliente = venda de aéreo dela
    select 'cotv:' || ct.id::text, 'cotacao', coalesce(l.full_name, ct.destino), 'QS', 'Cotação aprovada', 'Passagens aéreas', null,
           ct.valor_emitido, ct.custo_emitido, fin_com_dia_br(ct.decidida_em), s.name, 'Não se aplica', null, false,
           s.id, null, null, null, ct.lead_id, null
      from cotacoes ct
      join sdrs s on s.id = ct.sdr_id
      left join qs_leads l on l.id = ct.lead_id
     where ct.status = 'aprovada' and not ct.repassada_closer and ct.decidida_em is not null and coalesce(ct.valor_emitido, 0) > 0
       and fin_com_dia_br(ct.decidida_em) >= p_ini and fin_com_dia_br(ct.decidida_em) < p_fim
    union all
    -- e) 0437: vendas do Rel/Ops SEM cartão com quem vendeu (qs_vendas.vendedor_id).
    select 'qs:' || i.id::text,
           case when uv.role = 'closer' then 'venda' else 'venda_relacionamento' end,
           coalesce(c.nome, i.nome), 'QS',
           case when i.status = 'cancelado' then 'Cancelamento' else 'Vendido' end,
           fin_com_tipo_rotulo(i.tipo),
           coalesce(e.nome, case when i.tipo = 'expedicao' then i.nome end),
           i.valor, i.custo,
           fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)),
           null::text, uv.name, null::date, false,
           null::uuid, uv.id, null::date, v.id, null::uuid, v.revisado_em
      from qs_venda_itens i
      join qs_vendas v on v.id = i.venda_id and v.negocio_id is null and v.origem in ('rel','ops')
                      and v.vendedor_id is not null and v.estado in ('reservada','consolidada')
      join qs_users uv on uv.id = v.vendedor_id
      left join rel_clientes c on c.id = v.cliente_id
      left join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
     where fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) >= p_ini
       and fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) < p_fim
  )
  select * from linhas x
   where fin_tem_acesso() or x.sdr_id = auth.uid() or x.closer_id = auth.uid();
$function$;

-- Resumo da venda ("De onde veio a venda"): com cartão, o SDR é o do cartão.
create or replace function venda_blocos(p_venda uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $function$
declare
  v       qs_vendas;
  n       qs_closer_negocios;
  l       qs_leads;
  m       qs_meetings;
  v_ag    timestamptz;
  v_resp  uuid;
  v_sdr   uuid;
begin
  select * into v from qs_vendas where id = p_venda;
  if not found then raise exception 'venda-nao-encontrada'; end if;
  if v.negocio_id is not null then select * into n from qs_closer_negocios where id = v.negocio_id; end if;
  if not (qs_is_manager() or rel_tem_acesso() or fin_tem_acesso() or ops_tem_acesso()
          or coalesce(v.criado_por = auth.uid(), false) or coalesce(n.closer_id = auth.uid(), false)) then
    raise exception 'sem-permissao';
  end if;

  if n.lead_id is not null then
    select * into l from qs_leads where id = n.lead_id;
  elsif v.cliente_id is not null then
    select * into l from qs_leads where cliente_id = v.cliente_id order by created_at desc limit 1;
  end if;

  if n.meeting_id is not null then select * into m from qs_meetings where id = n.meeting_id; end if;
  if m.id is null and l.id is not null then
    select q.* into m from qs_meetings q join qs_users u on u.id = q.owner_id and u.role = 'sdr'
     where q.lead_id = l.id order by q.created_at desc limit 1;
  end if;
  if m.id is not null then
    with recursive c as (
      select id, reagendado_de, created_at, 1 as nivel from qs_meetings where id = m.id
      union all
      select q.id, q.reagendado_de, q.created_at, c.nivel + 1 from qs_meetings q join c on q.id = c.reagendado_de where c.nivel < 50
    ) select min(created_at) into v_ag from c;
  end if;

  -- 0515: com cartão, vale o SDR do cartão (o closer pode ter trocado); sem cartão, o da reunião.
  v_sdr := case when n.id is not null then n.sdr_id else m.owner_id end;

  select responsavel_id into v_resp from rel_viagens where id = coalesce(v.viagem_id, n.viagem_id);
  if v_resp is null and jsonb_typeof(n.ficha) = 'object' then
    begin v_resp := nullif(n.ficha ->> 'rel_responsavel_id', '')::uuid; exception when others then v_resp := null; end;
  end if;

  return jsonb_build_object(
    'marketing', case when l.id is null then null else jsonb_build_object(
        'origem', l.source, 'utm_source', l.utm_source, 'utm_medium', l.utm_medium, 'utm_campaign', l.utm_campaign,
        'utm_content', l.utm_content, 'utm_term', l.utm_term, 'lp', null, 'lead_id', l.id, 'lead_criado_em', l.created_at) end,
    'sdr', case when v_sdr is null then null else jsonb_build_object(
        'id', v_sdr, 'nome', (select name from qs_users where id = v_sdr),
        'agendou_em', v_ag, 'reuniao_em', m.scheduled_at, 'realizada_em', m.realizada_em) end,
    'closer', case when n.closer_id is null then null else jsonb_build_object(
        'id', n.closer_id, 'nome', (select name from qs_users where id = n.closer_id)) end,
    'pos_venda', case when v_resp is null then null else jsonb_build_object(
        'id', v_resp, 'nome', (select name from qs_users where id = v_resp)) end);
end $function$;
