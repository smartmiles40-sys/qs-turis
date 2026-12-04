-- 0460_jornada_do_comercial.sql
-- -----------------------------------------------------------------------------
-- "O PROCESSO É UM SÓ" (Bruno, 03/12/2026): "a mesma informação que o SDR vai
-- ter, vai ser a que vai chegar para o relacionamento/operações".
--
-- O bloco "O que o Comercial sabe" (src/clientes/ContextoDoComercial.tsx) já
-- existia (0382: origem/UTM, formulário, notas do SDR, reuniões), mas faltava
-- quase tudo o que o SDR e o closer anotam DEPOIS do formulário:
--   • SDR: ficha SPIN/BANT (ia_atend_ficha_lead), temperatura, Instagram,
--     cidade, quanto conversou (WhatsApp e Direct) e a própria conversa;
--   • closer: Informações da venda (previa 0451: pax, destino, datas, obs),
--     valor/tipo previstos, contrato, pagamento, preferências, notas do cartão,
--     propostas anexadas e a venda (itens + quem vai).
-- Esta migration só LÊ (security definer, mesma porta de antes: Rel, Ops, Fin
-- ou gestão). Nenhuma tabela nova, nenhuma policy mexida.
--
--   _comercial_lead_json(lead)            — o lead inteiro, num jsonb (interna)
--   pessoa_contexto_comercial(cliente)    — mesma assinatura da 0382, agora com
--       tudo acima + os leads das compras em que a pessoa foi ACOMPANHANTE
--       (o Ops abre a ficha do marido e vê o que a esposa contou ao SDR).
--   viagem_contexto_comercial(viagem)     — o(s) lead(s) da venda DAQUELA viagem
--       primeiro, depois o resto da pessoa (ficha da viagem do Rel).
--   comercial_conversa(lead, limite)      — as últimas mensagens do WhatsApp e
--       do Direct do lead (só leitura; carregada ao clicar "Ver conversa").
-- -----------------------------------------------------------------------------

-- ── O lead inteiro ──────────────────────────────────────────────────────────
create or replace function public._comercial_lead_json(p_lead uuid, p_via text default null, p_comprador text default null)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'id', l.id,
    'nome', coalesce(nullif(l.full_name, ''), btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, ''))),
    'status', l.status,
    'fonte', l.source,
    'chegou_em', coalesce(l.arrived_at, l.created_at),
    'dono', (select u.name from qs_users u where u.id = l.owner_id),
    'utm_source', l.utm_source, 'utm_medium', l.utm_medium, 'utm_campaign', l.utm_campaign,
    'utm_content', l.utm_content, 'utm_term', l.utm_term,
    'motivo_perda', (select lr.label from qs_loss_reasons lr where lr.id = l.loss_reason_id),
    'via', p_via,
    'comprador', p_comprador,
    'temperatura', nullif(btrim(coalesce(l.temperatura_sdr, '')), ''),
    'instagram', nullif(btrim(coalesce(l.instagram, '')), ''),
    'interesse', nullif(btrim(coalesce(l.segment, '')), ''),
    'cidade', nullif(concat_ws(' / ', nullif(btrim(coalesce(l.city, '')), ''), nullif(btrim(coalesce(l.state, '')), '')), ''),
    'respostas', coalesce((select case when jsonb_typeof(fa.answers) = 'array' then fa.answers end
                             from qs_lead_form_answers fa where fa.lead_id = l.id limit 1), '[]'::jsonb),
    'notas', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'texto', left(n.body, 600), 'criado_em', n.created_at,
                                          'autor', (select u.name from qs_users u where u.id = n.author_id))
                       order by n.created_at desc)
        from (select * from qs_notes n where n.lead_id = l.id order by n.created_at desc limit 5) n), '[]'::jsonb),
    'spin', (select case when jsonb_typeof(f.ficha) = 'object' and f.ficha <> '{}'::jsonb then f.ficha end
               from ia_atend_ficha_lead f where f.lead_id = l.id),
    'conversa', jsonb_build_object(
      'wa', (select count(*) from qs_wa_messages m where m.lead_id = l.id and m.deleted_at is null),
      'wa_primeira', (select min(m.sent_at) from qs_wa_messages m where m.lead_id = l.id and m.deleted_at is null),
      'wa_ultima', (select max(m.sent_at) from qs_wa_messages m where m.lead_id = l.id and m.deleted_at is null),
      'ig', (select count(*) from mkt_ig_mensagens im join mkt_ig_conversas ic on ic.id = im.conversa_id where ic.lead_id = l.id)
    ),
    'negocio', (
      select jsonb_build_object(
        'id', ng.id, 'etapa', ng.etapa, 'motivo_perda', ng.motivo_perda,
        'closer', (select u.name from qs_users u where u.id = ng.closer_id),
        'atualizado_em', ng.atualizado_em,
        'valor_previsto', coalesce(ng.pre_venda_valor, ng.valor_previsto),
        'tipo_venda', ng.tipo_venda,
        'previa', case when jsonb_typeof(ng.previa) = 'object' and ng.previa <> '{}'::jsonb then ng.previa end,
        'status_contrato', ng.status_contrato, 'contrato_assinado_em', ng.contrato_assinado_em,
        'status_pagamento', ng.status_pagamento, 'pago_em', ng.pago_em,
        'pre_venda_em', ng.pre_venda_em, 'consolidada_em', ng.consolidada_em,
        'proxima_acao', ng.proxima_acao, 'proxima_acao_em', ng.proxima_acao_em,
        'preferencias', case when jsonb_typeof(ng.ficha -> 'preferencias') = 'object' then ng.ficha -> 'preferencias' end,
        'propostas', (select count(*) from qs_venda_propostas vp where vp.negocio_id = ng.id or vp.lead_id = l.id),
        'notas', coalesce((
          select jsonb_agg(jsonb_build_object('id', e.id, 'texto', left(e.texto, 600), 'criado_em', e.criado_em,
                                              'autor', (select u.name from qs_users u where u.id = e.autor_id))
                           order by e.criado_em desc)
            from (select * from qs_closer_negocio_eventos e
                   where e.negocio_id = ng.id and e.tipo = 'nota' and nullif(btrim(coalesce(e.texto, '')), '') is not null
                   order by e.criado_em desc limit 5) e), '[]'::jsonb),
        'venda', (
          select jsonb_build_object(
            'id', q.id, 'estado', q.estado, 'total', q.valor_total, 'consolidada_em', q.consolidada_em,
            'observacoes', q.observacoes, 'condicao_obs', case when q.condicao_especial then q.condicao_obs end,
            'itens', coalesce((select jsonb_agg(jsonb_build_object('tipo', i.tipo, 'nome', i.nome, 'valor', i.valor,
                                                                   'inicio', i.data_inicio, 'fim', i.data_fim) order by i.ordem)
                                 from qs_venda_itens i
                                where (i.venda_id = q.id or i.negocio_id = ng.id) and i.status <> 'cancelado'), '[]'::jsonb),
            'pessoas', coalesce((select jsonb_agg(jsonb_build_object('nome', c.nome, 'comprador', p.comprador, 'vinculo', p.vinculo)
                                                  order by p.comprador desc, c.nome)
                                   from qs_venda_pessoas p join rel_clientes c on c.id = p.cliente_id
                                  where p.venda_id = q.id and p.removida_em is null), '[]'::jsonb))
            from qs_vendas q
           where q.negocio_id = ng.id and q.estado is distinct from 'cancelada'
           order by case q.estado when 'consolidada' then 0 when 'reservada' then 1 else 2 end, q.criado_em desc
           limit 1)
      )
        from qs_closer_negocios ng where ng.lead_id = l.id order by ng.atualizado_em desc limit 1)
  )
  from qs_leads l where l.id = p_lead;
$$;

revoke all on function public._comercial_lead_json(uuid, text, text) from public, anon, authenticated;

-- ── Quem pode ver (igual à 0382) ────────────────────────────────────────────
create or replace function public._comercial_pode_ver()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select auth.uid() is not null and (rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso() or qs_is_manager());
$$;
revoke all on function public._comercial_pode_ver() from public, anon;
grant execute on function public._comercial_pode_ver() to authenticated;

-- ── Leads das compras em que a pessoa foi junto (acompanhante) ──────────────
create or replace function public._comercial_leads_acompanhante(p_cliente uuid)
returns table (lead_id uuid, comprador text, em timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $$
  with fichas as (
    select id from rel_clientes where id = p_cliente or mesclado_em_id = p_cliente
  ), compras as (
    -- venda do QS: a pessoa está em "Quem vai"
    select n.lead_id, q.cliente_id as comprador_id, q.criado_em as em
      from qs_venda_pessoas vp
      join qs_vendas q on q.id = vp.venda_id
      join qs_closer_negocios n on n.id = q.negocio_id
     where vp.cliente_id in (select id from fichas) and vp.removida_em is null and not vp.comprador
       and q.estado is distinct from 'cancelada'
    union
    -- viagem do Rel: a pessoa é passageira e a viagem tem cartão do closer
    select n.lead_id, v.cliente_id, coalesce(v.data_venda::timestamptz, v.criado_em)
      from rel_viagem_passageiros rp
      join rel_viagens v on v.id = rp.viagem_id
      join qs_closer_negocios n on n.id = v.closer_negocio_id or n.viagem_id = v.id
     where rp.cliente_id in (select id from fichas)
       and v.cliente_id is not null and v.cliente_id not in (select id from fichas)
    union
    select n.lead_id, v.cliente_id, coalesce(v.data_venda::timestamptz, v.criado_em)
      from rel_viagem_passageiros rp
      join rel_viagens v on v.id = rp.viagem_id
      join qs_vendas q on q.viagem_id = v.id and q.estado is distinct from 'cancelada'
      join qs_closer_negocios n on n.id = q.negocio_id
     where rp.cliente_id in (select id from fichas)
       and v.cliente_id is not null and v.cliente_id not in (select id from fichas)
  )
  select distinct on (k.lead_id) k.lead_id, c.nome, k.em
    from compras k left join rel_clientes c on c.id = k.comprador_id
   where k.lead_id is not null and (k.comprador_id is null or k.comprador_id not in (select id from fichas))
   order by k.lead_id, k.em desc;
$$;
revoke all on function public._comercial_leads_acompanhante(uuid) from public, anon, authenticated;

-- ── Pessoa (mesma assinatura da 0382) ───────────────────────────────────────
create or replace function public.pessoa_contexto_comercial(p_cliente uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_leads uuid[];
  v jsonb;
begin
  if not _comercial_pode_ver() then
    raise exception 'Sem acesso ao contexto do Comercial.' using errcode = '42501';
  end if;
  if not exists (select 1 from rel_clientes where id = p_cliente) then return null; end if;

  select coalesce(array_agg(x), '{}') into v_leads from public.pessoa_leads(p_cliente) x;

  select jsonb_build_object('leads', coalesce(jsonb_agg(j order by ordem, em desc), '[]'::jsonb)) into v
    from (
      select _comercial_lead_json(l.id) j, 0 ordem, coalesce(l.arrived_at, l.created_at) em
        from qs_leads l where l.id = any (v_leads)
      union all
      select _comercial_lead_json(a.lead_id, 'acompanhante', a.comprador), 1, a.em
        from _comercial_leads_acompanhante(p_cliente) a
       where not (a.lead_id = any (v_leads))
    ) s
   where j is not null;
  return v;
end $$;
revoke all on function public.pessoa_contexto_comercial(uuid) from public, anon;
grant execute on function public.pessoa_contexto_comercial(uuid) to authenticated;

-- ── Viagem: o lead da venda desta viagem primeiro ───────────────────────────
create or replace function public.viagem_contexto_comercial(p_viagem uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_cli uuid;
  v_bx text;
  v_cn uuid;
  v_da uuid[];
  v_pessoa uuid[];
  v jsonb;
begin
  if not _comercial_pode_ver() then
    raise exception 'Sem acesso ao contexto do Comercial.' using errcode = '42501';
  end if;
  select cliente_id, nullif(btrim(bitrix_deal_id), ''), closer_negocio_id into v_cli, v_bx, v_cn
    from rel_viagens where id = p_viagem;
  if not found then return null; end if;

  select coalesce(array_agg(distinct x), '{}') into v_da from (
    select n.lead_id x from qs_closer_negocios n where n.id = v_cn or n.viagem_id = p_viagem
    union
    select n.lead_id from qs_vendas q join qs_closer_negocios n on n.id = q.negocio_id
     where q.viagem_id = p_viagem and q.estado is distinct from 'cancelada'
    union
    select n.lead_id from qs_venda_itens i join qs_closer_negocios n on n.id = i.negocio_id
     where i.viagem_id = p_viagem and i.status <> 'cancelado'
    union
    select l.id from qs_leads l where v_bx is not null and l.bitrix_id = v_bx
  ) s where x is not null;

  if v_cli is not null then
    select coalesce(array_agg(x), '{}') into v_pessoa from public.pessoa_leads(v_cli) x;
  else
    v_pessoa := '{}';
  end if;

  select jsonb_build_object('leads', coalesce(jsonb_agg(j order by ordem, em desc), '[]'::jsonb)) into v
    from (
      select _comercial_lead_json(l.id, 'esta_viagem') j, 0 ordem, coalesce(l.arrived_at, l.created_at) em
        from qs_leads l where l.id = any (v_da)
      union all
      select _comercial_lead_json(l.id), 1, coalesce(l.arrived_at, l.created_at)
        from qs_leads l where l.id = any (v_pessoa) and not (l.id = any (v_da))
    ) s
   where j is not null;
  return v;
end $$;
revoke all on function public.viagem_contexto_comercial(uuid) from public, anon;
grant execute on function public.viagem_contexto_comercial(uuid) to authenticated;

-- ── A conversa do Comercial com o lead (só leitura) ─────────────────────────
create or replace function public.comercial_conversa(p_lead uuid, p_limite integer default 80)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_lim integer := least(greatest(coalesce(p_limite, 80), 1), 300);
begin
  if not _comercial_pode_ver() then
    raise exception 'Sem acesso ao contexto do Comercial.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('canal', canal, 'cliente', cliente, 'texto', texto, 'em', em, 'quem', quem) order by em)
      from (
        select * from (
          select 'whatsapp'::text canal, m.direction = 'in' cliente,
                 left(coalesce(nullif(btrim(m.content), ''), nullif(btrim(m.transcricao), ''),
                               case when m.attachments is not null and m.attachments::text not in ('[]', 'null', '{}') then '[anexo]' end, ''), 1500) texto,
                 coalesce(m.sent_at, m.created_at) em, case when m.direction = 'in' then null else m.sender_name end quem
            from qs_wa_messages m
           where m.lead_id = p_lead and m.deleted_at is null
          union all
          select 'instagram', im.direcao = 'entrada', left(coalesce(nullif(btrim(im.texto), ''), '[' || coalesce(im.tipo, 'mensagem') || ']'), 1500),
                 im.criado_em, null
            from mkt_ig_mensagens im join mkt_ig_conversas ic on ic.id = im.conversa_id
           where ic.lead_id = p_lead
        ) t
        order by em desc
        limit v_lim
      ) u
  ), '[]'::jsonb);
end $$;
revoke all on function public.comercial_conversa(uuid, integer) from public, anon;
grant execute on function public.comercial_conversa(uuid, integer) to authenticated;
