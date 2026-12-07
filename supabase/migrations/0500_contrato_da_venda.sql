-- supabase/migrations/0500_contrato_da_venda.sql
-- -----------------------------------------------------------------------------
-- CONTRATO DA VENDA (Bruno, 07/12/2026): "Subir vendas tem que ser igual ao do
-- comercial. O mesmo processo que for feito por um seja para todos." — Operacional
-- e Relacionamento passam a seguir os mesmos 3 passos do closer (Pix de entrada →
-- contrato → consolidar), com o MESMO contrato (ZapSign, um por pessoa, menor
-- assinado pelo responsável, modo manual). A venda deles não tem cartão do closer
-- (e NÃO entra no pipeline/Dashboard/comissão do closer), então o contrato passa a
-- poder pertencer à VENDA:
--
--   1) qs_contratos.venda_id (nova) e negocio_id deixa de ser obrigatório.
--      Regra: todo contrato tem cartão OU venda (check). Contrato de venda SEM
--      cartão = venda_id preenchido e negocio_id nulo. Venda ligada a um cartão
--      continua usando os contratos do cartão (negocio_id) — nada muda pra eles.
--   2) "Um gerando por vez" também por (venda, pessoa) quando não há cartão.
--   3) RLS de leitura: além do closer dono/gestão (0180), Rel/Ops/Financeiro/gestão
--      leem os contratos das vendas (venda_id) e os do cartão ligado a uma venda
--      que Rel/Ops subiram.
--   4) _contratos_por_pessoa_venda / _contrato_pessoas_sincronizar_venda: o mesmo
--      da 0352, pela venda (só atualiza qs_venda_pessoas — não há cartão).
--   5) contrato_registrar_status: IGUAL à da 0352 quando há cartão (texto copiado);
--      contrato sem cartão → só sincroniza as pessoas da venda (sem histórico de
--      cartão, sem mexer em qs_closer_negocios).
--      ⚠ Antes de aplicar, confira se a função no banco ainda é a da 0352:
--        select pg_get_functiondef('contrato_registrar_status(uuid,text,jsonb,uuid)'::regprocedure);
--   6) contrato_manual_venda(p_venda, p_acao, p_link, p_venda_pessoa): o "Mandei por
--      fora / Assinou por fora / Cancelar" da venda. Quem pode: Rel, Ops ou gestão
--      (a regra do venda_subir sem cartão) — ou o closer dono, se a venda tem cartão.
--      Venda com cartão: mesmo efeito do contrato_manual (contratos do cartão).
--
-- O servidor (api/closer.js) já entende `vendaId` em todas as ações de contrato;
-- sem esta migration a tela mostra "falta aplicar a 0500" (o closer não muda nada).
--
-- Volta:
--   drop function if exists contrato_manual_venda(uuid, text, text, uuid);
--   drop function if exists _contrato_pessoas_sincronizar_venda(uuid), _contratos_por_pessoa_venda(uuid);
--   → rodar de novo o bloco 5 (contrato_registrar_status) da 0352;
--   drop policy if exists qs_contratos_ler on qs_contratos; → recriar a da 0180;
--   drop index if exists qs_contratos_um_gerando_venda, qs_contratos_venda;
--   (só se NÃO houver contrato de venda:) alter table qs_contratos drop constraint qs_contratos_dono_check,
--     drop column venda_id, alter column negocio_id set not null;
-- -----------------------------------------------------------------------------

-- ── 1) O contrato pode ser da venda ─────────────────────────────────────────
alter table qs_contratos add column if not exists venda_id uuid references qs_vendas(id) on delete cascade;
alter table qs_contratos alter column negocio_id drop not null;
alter table qs_contratos drop constraint if exists qs_contratos_dono_check;
alter table qs_contratos add constraint qs_contratos_dono_check check (negocio_id is not null or venda_id is not null);
comment on column qs_contratos.venda_id is
  '0500: venda dona do contrato quando NÃO há cartão do closer (venda subida por Operacional/Relacionamento). Com cartão vale negocio_id.';
create index if not exists qs_contratos_venda on qs_contratos (venda_id, criado_em desc) where venda_id is not null;

-- ── 2) Um "gerando" por (venda, pessoa) sem cartão ──────────────────────────
create unique index if not exists qs_contratos_um_gerando_venda
  on qs_contratos (venda_id, coalesce(venda_pessoa_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where status = 'gerando' and negocio_id is null;

-- ── 3) Quem lê ──────────────────────────────────────────────────────────────
drop policy if exists qs_contratos_ler on qs_contratos;
create policy qs_contratos_ler on qs_contratos for select to authenticated
  using (
    -- 0180: closer dono do cartão ou gestão do Comercial.
    exists (select 1 from qs_closer_negocios n where n.id = negocio_id and (n.closer_id = (select auth.uid()) or (select qs_is_manager())))
    -- 0500: contrato da venda (sem cartão) — quem lê as vendas de Ops/Rel.
    or (venda_id is not null and ((select rel_tem_acesso()) or (select ops_tem_acesso()) or (select fin_tem_acesso()) or (select qs_is_manager())))
    -- 0500: cartão ligado a uma venda que Rel/Ops subiram — o painel da venda deles mostra os mesmos contratos.
    or (negocio_id is not null and ((select rel_tem_acesso()) or (select ops_tem_acesso()))
        and exists (select 1 from qs_vendas v where v.negocio_id = qs_contratos.negocio_id and v.origem in ('rel','ops')))
  );

-- ── 4) A família da venda, pessoa por pessoa (0352, pela venda) ─────────────
create or replace function _contratos_por_pessoa_venda(p_venda uuid)
returns table (venda_pessoa_id uuid, contrato_id uuid, status text, enviado_em timestamptz, assinado_em timestamptz)
language sql stable security definer set search_path = public as $$
  with comp as (
    select vp.id
      from qs_venda_pessoas vp
     where vp.venda_id = p_venda and vp.comprador and vp.removida_em is null
     limit 1
  ), k as (
    select coalesce(k.venda_pessoa_id, (select id from comp)) as pessoa, k.id, k.status, k.enviado_em, k.assinado_em, k.criado_em
      from qs_contratos k
     where k.venda_id = p_venda and k.negocio_id is null
  )
  select distinct on (k.pessoa) k.pessoa, k.id, k.status, k.enviado_em, k.assinado_em
    from k
    join qs_venda_pessoas vp on vp.id = k.pessoa and vp.removida_em is null
   order by k.pessoa, (k.status in ('gerando','enviado','visualizado','assinado','recusado')) desc, k.criado_em desc;
$$;
revoke all on function _contratos_por_pessoa_venda(uuid) from public, anon, authenticated;

create or replace function _contrato_pessoas_sincronizar_venda(p_venda uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update qs_venda_pessoas vp set
    contrato_id = x.contrato_id,
    contrato_status = x.status,
    atualizado_em = now()
    from _contratos_por_pessoa_venda(p_venda) x
   where vp.id = x.venda_pessoa_id
     and (vp.contrato_id is distinct from x.contrato_id or vp.contrato_status is distinct from x.status);
end $$;
revoke all on function _contrato_pessoas_sincronizar_venda(uuid) from public, anon, authenticated;

-- ── 5) O ÚNICO caminho que muda status (0352 + venda sem cartão) ────────────
create or replace function public.contrato_registrar_status(p_contrato uuid, p_status text, p_extra jsonb default '{}'::jsonb, p_autor uuid default null::uuid)
 returns text
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c        qs_contratos;
  n        qs_closer_negocios;
  v_extra  jsonb := coalesce(p_extra, '{}'::jsonb);
  v_viu    int := nullif(v_extra ->> 'visualizacoes', '')::int;
  v_texto  text;
  v_nome   text;
begin
  if p_status not in ('enviado','visualizado','assinado','recusado','cancelado','erro') then raise exception 'status-invalido'; end if;
  select * into c from qs_contratos where id = p_contrato for update;
  if not found then raise exception 'contrato-nao-encontrado'; end if;

  -- Links/contagem chegam mesmo sem mudar de status (ex.: o PDF assinado arquivado depois).
  update qs_contratos set
    pdf_assinado_url = coalesce(nullif(v_extra ->> 'pdf_assinado_url', ''), pdf_assinado_url),
    link_assinatura  = coalesce(nullif(v_extra ->> 'link_assinatura', ''), link_assinatura),
    visualizacoes    = greatest(visualizacoes, coalesce(v_viu, 0))
   where id = c.id;

  -- Já está no mesmo status ou o novo é "pra trás": nada muda (idempotente).
  if c.status = p_status
     or (c.status = 'assinado')
     or (c.status = 'cancelado' and p_status <> 'assinado')
     or (c.status = 'recusado' and p_status not in ('assinado','cancelado'))
     or (p_status <> 'erro' and contrato_status_ordem(p_status) < contrato_status_ordem(c.status))
     or (p_status = 'erro' and c.status <> 'gerando') then
    return c.status;
  end if;

  update qs_contratos set
    status         = p_status,
    erro           = case when p_status = 'erro' then left(coalesce(v_extra ->> 'erro', 'Falhou.'), 1000) else null end,
    enviado_em     = case when p_status in ('enviado','visualizado','assinado') then coalesce(enviado_em, now()) else enviado_em end,
    visualizado_em = case when p_status in ('visualizado','assinado') then coalesce(visualizado_em, nullif(v_extra ->> 'quando', '')::timestamptz, now()) else visualizado_em end,
    assinado_em    = case when p_status = 'assinado' then coalesce(nullif(v_extra ->> 'quando', '')::timestamptz, now()) else assinado_em end,
    recusado_em    = case when p_status = 'recusado' then now() else recusado_em end,
    cancelado_em   = case when p_status = 'cancelado' then now() else cancelado_em end
   where id = c.id;

  -- 0500: contrato da VENDA (sem cartão do closer): só a situação de cada pessoa da venda.
  -- Sem histórico de cartão e sem qs_closer_negocios (a venda de Ops/Rel não é do pipeline).
  if c.negocio_id is null then
    if c.venda_id is not null then perform _contrato_pessoas_sincronizar_venda(c.venda_id); end if;
    return p_status;
  end if;

  if p_status = 'erro' then
    -- 0352: a pessoa mostra o erro só se ela não tem outro contrato vivo.
    perform _contrato_pessoas_sincronizar(c.negocio_id);
    return p_status;
  end if;

  -- 0352: no contrato por pessoa o histórico diz de quem é.
  if c.venda_pessoa_id is not null then
    select rc.nome into v_nome from qs_venda_pessoas vp join rel_clientes rc on rc.id = vp.cliente_id where vp.id = c.venda_pessoa_id;
  end if;
  v_texto := case p_status
    when 'enviado'     then 'Contrato enviado' || case when c.modo = 'manual' then ' (por fora do QS).' else ' pelo ZapSign.' end
    when 'visualizado' then 'O cliente abriu o contrato.'
    when 'assinado'    then 'Contrato ASSINADO.'
    when 'recusado'    then 'O cliente RECUSOU o contrato.' || coalesce(' ' || nullif(v_extra ->> 'motivo', ''), '')
    when 'cancelado'   then 'Contrato cancelado.' || coalesce(' ' || nullif(v_extra ->> 'motivo', ''), '')
  end || coalesce(' (' || nullif(trim(v_nome), '') || ')', '');
  insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id) values (c.negocio_id, 'contrato', v_texto, p_autor);

  -- 0352: situação de cada pessoa + RESUMO no cartão quando há contrato por pessoa.
  if _contrato_pessoas_sincronizar(c.negocio_id) is not null then
    return p_status;
  end if;

  -- Regra antiga (contrato único do cartão): só o contrato MAIS RECENTE que não
  -- falhou manda no status do cartão (o gatilho da 0174 recalcula a etapa).
  if not exists (select 1 from qs_contratos x where x.negocio_id = c.negocio_id and x.criado_em > c.criado_em
                  and x.status not in ('erro','cancelado')) then
    select * into n from qs_closer_negocios where id = c.negocio_id for update;
    update qs_closer_negocios set
      status_contrato      = p_status,
      contrato_enviado_em  = case when p_status = 'enviado' then now() else contrato_enviado_em end,
      contrato_assinado_em = case when p_status = 'assinado' then coalesce(nullif(v_extra ->> 'quando', '')::timestamptz, now())
                                  when p_status = 'enviado' then null
                                  else contrato_assinado_em end
     where id = c.negocio_id and (status_contrato is distinct from p_status or p_status = 'enviado');
  end if;
  return p_status;
end;
$function$;
revoke all on function contrato_registrar_status(uuid, text, jsonb, uuid) from public, anon, authenticated;
grant execute on function contrato_registrar_status(uuid, text, jsonb, uuid) to service_role;

-- ── 6) MODO MANUAL pela venda ───────────────────────────────────────────────
-- Mesmas regras do contrato_manual (0352). O "dono" dos contratos: o cartão, se a
-- venda tem um (k.negocio_id = v.negocio_id); senão a venda (k.venda_id, sem cartão).
create or replace function contrato_manual_venda(p_venda uuid, p_acao text, p_link text default null, p_venda_pessoa uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v       qs_vendas;
  n       qs_closer_negocios;
  c       qs_contratos;
  vp      qs_venda_pessoas;
  v_id    uuid;
  v_link  text := nullif(trim(coalesce(p_link, '')), '');
  v_comp  uuid;   -- qs_venda_pessoas.id do comprador
  v_ccli  uuid;   -- rel_clientes do comprador
  v_ass   uuid;   -- quem assina
  v_lead  uuid;
begin
  select * into v from qs_vendas where id = p_venda;
  if not found then raise exception 'venda-nao-encontrada'; end if;
  if v.negocio_id is not null then
    select * into n from qs_closer_negocios where id = v.negocio_id;
  end if;
  if not (rel_tem_acesso() or ops_tem_acesso() or qs_is_manager()
          or (n.id is not null and closer_pode_mexer(n.closer_id))) then
    raise exception 'sem-permissao';
  end if;
  if v.estado = 'cancelada' then raise exception 'venda-cancelada'; end if;
  if n.id is not null and n.etapa = 'perdido' then raise exception 'negocio-perdido'; end if;
  v_lead := coalesce(n.lead_id, (select l.id from qs_leads l where l.cliente_id = v.cliente_id order by l.created_at desc limit 1));

  select x.id, x.cliente_id into v_comp, v_ccli from qs_venda_pessoas x
   where x.venda_id = v.id and x.comprador and x.removida_em is null limit 1;
  if p_venda_pessoa is not null then
    select x.* into vp from qs_venda_pessoas x
     where x.id = p_venda_pessoa and x.venda_id = v.id and x.removida_em is null;
    if not found then raise exception 'pessoa-nao-esta-na-venda'; end if;
    v_ass := case when vp.menor then coalesce(vp.responsavel_cliente_id, case when vp.comprador then null else v_ccli end)
                  else vp.cliente_id end;
  end if;

  -- "gerando" esquecido há mais de 3 min = a função caiu: vira erro e libera.
  update qs_contratos k set status = 'erro', erro = 'Tempo esgotado ao gerar.'
   where (case when n.id is not null then k.negocio_id = n.id else k.venda_id = v.id and k.negocio_id is null end)
     and k.status = 'gerando' and k.criado_em < now() - interval '3 minutes';
  if p_acao in ('enviado','assinado') and exists (
       select 1 from qs_contratos k
        where (case when n.id is not null then k.negocio_id = n.id else k.venda_id = v.id and k.negocio_id is null end)
          and k.status = 'gerando'
          and (p_venda_pessoa is null or k.venda_pessoa_id = p_venda_pessoa
               or (k.venda_pessoa_id is null and p_venda_pessoa = v_comp))) then
    raise exception 'contrato-sendo-gerado';
  end if;

  select k.* into c from qs_contratos k
   where (case when n.id is not null then k.negocio_id = n.id else k.venda_id = v.id and k.negocio_id is null end)
     and k.status not in ('erro','cancelado','gerando')
     and (p_venda_pessoa is null or k.venda_pessoa_id = p_venda_pessoa
          or (k.venda_pessoa_id is null and p_venda_pessoa = v_comp))
   order by k.criado_em desc limit 1;

  if p_acao = 'enviado' then
    if v_link is null or v_link !~* '^https?://' then raise exception 'link-invalido'; end if;
    if c.id is not null and c.status = 'assinado' then raise exception 'contrato-ja-assinado'; end if;
    if c.id is not null then
      perform contrato_registrar_status(c.id, 'cancelado', jsonb_build_object('motivo', 'Substituído por um envio manual.'), auth.uid());
    end if;
    insert into qs_contratos (negocio_id, venda_id, lead_id, modo, status, link_assinatura, enviado_por, campos, venda_pessoa_id, cliente_id, assinante_cliente_id)
    values (n.id, case when n.id is null then v.id end, v_lead, 'manual', 'gerando', v_link, auth.uid(), '{}'::jsonb, p_venda_pessoa,
            coalesce(vp.cliente_id, case when p_venda_pessoa is null then v.cliente_id end), v_ass)
    returning id into v_id;
    perform contrato_registrar_status(v_id, 'enviado', '{}'::jsonb, auth.uid());
    return v_id;

  elsif p_acao = 'assinado' then
    if v_link is not null and v_link !~* '^https?://' then raise exception 'link-invalido'; end if;
    if c.id is null then
      insert into qs_contratos (negocio_id, venda_id, lead_id, modo, status, enviado_por, venda_pessoa_id, cliente_id, assinante_cliente_id)
      values (n.id, case when n.id is null then v.id end, v_lead, 'manual', 'gerando', auth.uid(), p_venda_pessoa,
              coalesce(vp.cliente_id, case when p_venda_pessoa is null then v.cliente_id end), v_ass)
      returning id into v_id;
      perform contrato_registrar_status(v_id, 'enviado', '{}'::jsonb, auth.uid());
    else
      v_id := c.id;
    end if;
    perform contrato_registrar_status(v_id, 'assinado', jsonb_build_object('pdf_assinado_url', v_link), auth.uid());
    return v_id;

  elsif p_acao = 'cancelar' then
    if c.id is null then raise exception 'sem-contrato'; end if;
    if c.status = 'assinado' then raise exception 'contrato-ja-assinado'; end if;
    perform contrato_registrar_status(c.id, 'cancelado', jsonb_build_object('motivo', v_link), auth.uid());
    -- Com cartão: a mesma regra do contrato_manual (contrato do cartão sem nenhum vivo → 'cancelado').
    if n.id is not null and p_venda_pessoa is null and contrato_resumo_cartao(n.id) is null then
      update qs_closer_negocios set status_contrato = 'cancelado' where id = n.id;
    end if;
    return c.id;
  end if;
  raise exception 'acao-invalida';
end;
$$;
revoke all on function contrato_manual_venda(uuid, text, text, uuid) from public, anon;
grant execute on function contrato_manual_venda(uuid, text, text, uuid) to authenticated;

-- Conferir depois de aplicar:
--   select count(*) from qs_contratos where negocio_id is null;            -- 0 (até a 1ª venda de Ops/Rel mandar contrato)
--   select polname from pg_policy where polrelid = 'qs_contratos'::regclass; -- qs_contratos_ler
--   select contrato_manual_venda('<venda sem cartão>', 'enviado', 'https://exemplo.com/contrato');  -- (logado como Rel/Ops)
