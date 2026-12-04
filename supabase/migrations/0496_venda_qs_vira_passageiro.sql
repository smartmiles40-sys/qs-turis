-- 0496_venda_qs_vira_passageiro.sql
-- -----------------------------------------------------------------------------
-- VENDA DO QS ENTRA NA EXPEDIÇÃO COMO "VENDA NOVA", SEM DUPLICAR COM O BITRIX (04/12/2026).
--
-- Pedido do Bruno: "temos que puxar as novas vendas também, assim conseguimos manter
-- atualizado o QS". A venda feita no próprio QS (Subir venda: Pix de entrada → contrato →
-- consolidar) já criava o passageiro ao RESERVAR (venda_subir, 0357+), mas:
--   • não marcava nova_venda → não aparecia em "Vendas novas" nem no selo do quadro;
--   • só reconhecia quem já estava na expedição pela MESMA ficha (cliente_id). Quem veio
--     antes pela sync do Bitrix com outra ficha (ou sem ficha) virava 2º passageiro — ou o
--     insert quebrava no índice único de CPF por expedição (ux_passageiros_expedicao_cpf),
--     inclusive quando a pessoa tinha sido CANCELADA e comprou de novo;
--   • o passageiro da venda não levava o nº do negócio do Bitrix (bitrix_deal_id), então a
--     sync diária só o achava por CPF/contato/nome+nascimento — sem CPF, duplicava;
--   • o tipo de quarto não era obrigatório (é ele que alimenta o rooming automático).
--
-- O QUE FAZ (idempotente; pode rodar de novo):
--   1) _venda_deals_da_pessoa(venda, cliente)  — negócios do Bitrix desta pessoa nesta venda
--      (qs_venda_pessoas.bitrix_deal_id; comprador = negócio do lead do cartão).
--   2) _venda_deal_livre(venda, cliente)       — o 1º desses negócios que nenhum passageiro usa.
--   3) _venda_pax_existente(exp, cliente, venda) — quem JÁ é esta pessoa na expedição:
--      ficha ativa → negócio do Bitrix ativo → CPF (ativo; senão o cancelado, que é reativado).
--   4) venda_subir (remendada pelo texto VIGENTE, como 0437/0445 — se um trecho não aparecer
--      exatamente 1 vez, PARA e nada é gravado):
--        a) conta vaga e acha o passageiro por _venda_pax_existente (não duplica);
--        b) passageiro novo nasce com nova_venda = true e bitrix_deal_id (se houver);
--        c) passageiro reaproveitado: cliente_id = a ficha da venda, bitrix_deal_id preenchido
--           se vazio, Lead/Cancelado → Pré-reserva + nova_venda = true;
--        d) quarto obrigatório ao reservar: 'quarto-obrigatorio:<nome>'.
--   5) exp_pax_dos_deals_da_venda(deals[])      — (só service_role) negócio → passageiro da
--      venda do QS. A sync do Bitrix (api/_expBitrixSync.js) usa pra reconhecer o passageiro
--      que a venda criou antes e SÓ ATUALIZAR.
--   6) Trigger ab_pax_sem_duplicar_venda (BEFORE INSERT em passageiros): rede de segurança —
--      linha com negócio do Bitrix e sem venda_id, numa expedição onde esse negócio já é
--      passageiro de uma venda do QS, é recusada (23505 'passageiro-ja-veio-pela-venda').
--   7) Trigger zz_venda_pessoa_deal_no_pax (qs_venda_pessoas): quando o negócio do Bitrix da
--      pessoa nasce (api/_closerBitrixFamilia.js grava depois), copia pro passageiro dela.
--      + backfill único do mesmo.
--
-- Desfazer:
--   drop trigger ab_pax_sem_duplicar_venda on passageiros; drop trigger zz_venda_pessoa_deal_no_pax on qs_venda_pessoas;
--   drop function _pax_sem_duplicar_venda_trg(), _venda_pessoa_deal_no_pax_trg(), exp_pax_dos_deals_da_venda(text[]),
--     _venda_pax_existente(uuid, uuid, uuid), _venda_deal_livre(uuid, uuid), _venda_deals_da_pessoa(uuid, uuid);
--   e reaplicar a venda_subir anterior (pg_get_functiondef de antes da 0496).
-- -----------------------------------------------------------------------------

-- ── 1) Negócios do Bitrix desta pessoa nesta venda ─────────────────────────
create or replace function public._venda_deals_da_pessoa(p_venda uuid, p_cli uuid)
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct d) filter (where d is not null), '{}'::text[])
    from (
      select nullif(trim(vp.bitrix_deal_id), '') d
        from qs_venda_pessoas vp
       where vp.venda_id = p_venda and vp.cliente_id = p_cli and vp.removida_em is null
      union all
      -- comprador da venda do cartão: o negócio do lead
      select nullif(trim(l.bitrix_id), '')
        from qs_vendas v
        join qs_closer_negocios n on n.id = v.negocio_id
        join qs_leads l on l.id = n.lead_id
       where v.id = p_venda and v.cliente_id = p_cli
    ) x
$$;
revoke all on function public._venda_deals_da_pessoa(uuid, uuid) from public, anon, authenticated;

-- ── 2) O 1º negócio da pessoa que nenhum passageiro usa (bitrix_deal_id é único) ──
create or replace function public._venda_deal_livre(p_venda uuid, p_cli uuid)
returns text language sql stable security definer set search_path = public as $$
  select d from unnest(public._venda_deals_da_pessoa(p_venda, p_cli)) d
   where not exists (select 1 from passageiros px where px.bitrix_deal_id = d)
   order by d limit 1
$$;
revoke all on function public._venda_deal_livre(uuid, uuid) from public, anon, authenticated;

-- ── 3) Quem já é esta pessoa na expedição ──────────────────────────────────
create or replace function public._venda_pax_existente(p_exp uuid, p_cli uuid, p_venda uuid)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare
  v     uuid;
  v_cpf text;
  v_dls text[];
begin
  if p_exp is null or p_cli is null then return null; end if;
  -- a) mesma ficha, ativo
  select id into v from passageiros
   where expedicao_id = p_exp and cliente_id = p_cli and status_reserva <> 'Cancelado'
   order by created_at limit 1;
  if v is not null then return v; end if;
  -- b) mesmo negócio do Bitrix, ativo (veio pela sync antes da venda)
  v_dls := _venda_deals_da_pessoa(p_venda, p_cli);
  if cardinality(v_dls) > 0 then
    select id into v from passageiros
     where expedicao_id = p_exp and status_reserva <> 'Cancelado' and bitrix_deal_id = any (v_dls)
     order by created_at limit 1;
    if v is not null then return v; end if;
  end if;
  -- c) mesmo CPF: o ativo; senão o cancelado (o índice único de CPF por expedição vale
  --    também pra cancelado — criar outro quebraria; a venda reativa a linha).
  select nullif(regexp_replace(coalesce(cpf, ''), '\D', '', 'g'), '') into v_cpf from rel_clientes where id = p_cli;
  if length(v_cpf) = 11 then
    select id into v from passageiros
     where expedicao_id = p_exp and cpf is not null and regexp_replace(cpf, '\D', '', 'g') = v_cpf
     order by (status_reserva <> 'Cancelado') desc, created_at limit 1;
  end if;
  return v;
end $$;
revoke all on function public._venda_pax_existente(uuid, uuid, uuid) from public, anon, authenticated;

-- ── 4) venda_subir: remendo no texto vigente ───────────────────────────────
create or replace function pg_temp.qs_remendar(p_fn regprocedure, p_marca text, p_trocas text[])
returns void language plpgsql as $f$
declare
  d    text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
  de   text;
  para text;
  n    int;
begin
  if position(p_marca in d) > 0 then
    raise notice '% já tem a marca % — nada a fazer.', p_fn, p_marca;
    return;
  end if;
  for k in 1 .. coalesce(array_length(p_trocas, 1), 0) / 2 loop
    de   := replace(p_trocas[2 * k - 1], E'\r\n', E'\n');
    para := replace(p_trocas[2 * k], E'\r\n', E'\n');
    n := (length(d) - length(replace(d, de, ''))) / length(de);
    if n <> 1 then
      raise exception '%: o trecho % aparece % vez(es) na versão vigente (esperado 1) — a função mudou; revise a migration %.', p_fn, k, n, p_marca;
    end if;
    d := replace(d, de, para);
  end loop;
  if position(p_marca in d) = 0 then raise exception '%: a marca % não entrou.', p_fn, p_marca; end if;
  execute d;
end $f$;

select pg_temp.qs_remendar('venda_subir(jsonb)'::regprocedure, '0496', array[
-- (a) conta vaga: a mesma pessoa vinda do Bitrix/CPF não ocupa vaga de novo
$a$        if not exists (select 1 from passageiros where expedicao_id = v_exp and cliente_id = v_pcli
                          and status_reserva in ('Pré-reserva','Confirmado'))   -- 0437 (b): Lead não ocupa vaga$a$,
$b$        if not exists (select 1 from passageiros where id = _venda_pax_existente(v_exp, v_pcli, v_venda)
                          and status_reserva in ('Pré-reserva','Confirmado'))   -- 0437 (b): Lead não ocupa vaga · 0496: Bitrix/CPF$b$,

-- (a) acha o passageiro: ficha → negócio do Bitrix → CPF
$a$      select id into v_pax from passageiros where expedicao_id = v_exp and cliente_id = v_pcli and status_reserva <> 'Cancelado'
       order by created_at limit 1;$a$,
$b$      v_pax := _venda_pax_existente(v_exp, v_pcli, v_venda);   -- 0496: ficha → negócio do Bitrix → CPF (não duplica)$b$,

-- (d) quarto obrigatório no passageiro novo
$a$      elsif v_pax is null then
        insert into passageiros (expedicao_id, cliente_id, nome_completo, tipo, status_reserva, telefone, email, cpf,$a$,
$b$      elsif v_pax is null then
        if nullif(trim(coalesce(vj ->> 'quarto_desejado', '')), '') is null then   -- 0496: alimenta o rooming
          raise exception 'quarto-obrigatorio:%', coalesce(nullif(trim(coalesce(vj ->> 'nome', '')), ''), (select c.nome from rel_clientes c where c.id = v_pcli), '?');
        end if;
        insert into passageiros (expedicao_id, cliente_id, nome_completo, tipo, status_reserva, telefone, email, cpf,$b$,

-- (b) nasce como venda nova, com o negócio do Bitrix
$a$                                 condicao_obs, pagamento, observacoes, grupo_id)   -- 0426$a$,
$b$                                 condicao_obs, pagamento, observacoes, grupo_id,   -- 0426
                                 nova_venda, bitrix_deal_id)   -- 0496$b$,
$a$               nullif(trim(coalesce(p ->> 'observacoes', '')), ''), v_grp
          from rel_clientes c where c.id = v_pcli$a$,
$b$               nullif(trim(coalesce(p ->> 'observacoes', '')), ''), v_grp,
               true, _venda_deal_livre(v_venda, v_pcli)   -- 0496
          from rel_clientes c where c.id = v_pcli$b$,

-- (c)+(d) reaproveitado: quarto obrigatório; cancelado volta com a condição desta venda
$a$        select (px.venda_id is null or coalesce(px.inscricao_origem, '') not like 'QS — venda%') into v_pre$a$,
$b$        if nullif(trim(coalesce(vj ->> 'quarto_desejado', '')), '') is null
           and nullif(trim(coalesce((select px.quarto_desejado from passageiros px where px.id = v_pax), '')), '') is null then   -- 0496
          raise exception 'quarto-obrigatorio:%', coalesce(nullif(trim(coalesce(vj ->> 'nome', '')), ''), (select px.nome_completo from passageiros px where px.id = v_pax), '?');
        end if;
        select ((px.venda_id is null or coalesce(px.inscricao_origem, '') not like 'QS — venda%')
                and px.status_reserva <> 'Cancelado') into v_pre   -- 0496: cancelado volta com a condição desta venda$b$,

-- (c) liga à ficha da venda + negócio do Bitrix + volta pra fila de vendas novas
$a$          venda_id = v_venda, venda_item_id = v_item_id,
          aereo_incluso = coalesce((vj ->> 'aereo_incluso')::boolean, aereo_incluso),$a$,
$b$          venda_id = v_venda, venda_item_id = v_item_id,
          cliente_id = coalesce(v_pcli, cliente_id),   -- 0496: veio do Bitrix/CPF = passa a ser a ficha da venda
          bitrix_deal_id = coalesce(bitrix_deal_id, _venda_deal_livre(v_venda, v_pcli)),   -- 0496
          nova_venda = case when status_reserva in ('Lead','Cancelado') then true else nova_venda end,   -- 0496
          aereo_incluso = coalesce((vj ->> 'aereo_incluso')::boolean, aereo_incluso),$b$,
$a$          status_reserva = case when status_reserva = 'Lead' then 'Pré-reserva'::status_reserva else status_reserva end,   -- 0437 (b)$a$,
$b$          status_reserva = case when status_reserva in ('Lead','Cancelado') then 'Pré-reserva'::status_reserva else status_reserva end,   -- 0437 (b) · 0496: cancelado que comprou de novo$b$
]);

-- ── 5) Negócio do Bitrix → passageiro da venda do QS (pra sync do Bitrix) ──
create or replace function public.exp_pax_dos_deals_da_venda(p_deals text[])
returns table (deal text, passageiro_id uuid, expedicao_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct on (x.deal, x.passageiro_id) x.deal, x.passageiro_id, x.expedicao_id
    from (
      -- pessoa da venda com negócio próprio (acompanhante / família)
      select trim(vp.bitrix_deal_id) deal, px.id passageiro_id, px.expedicao_id
        from qs_venda_pessoas vp
        join passageiros px on px.id = vp.passageiro_id
       where trim(vp.bitrix_deal_id) = any (p_deals) and vp.removida_em is null
         and px.status_reserva <> 'Cancelado'
      union all
      -- comprador da venda do cartão: negócio do lead
      select trim(l.bitrix_id), px.id, px.expedicao_id
        from qs_leads l
        join qs_closer_negocios n on n.lead_id = l.id
        join qs_vendas v on v.negocio_id = n.id and v.estado <> 'cancelada'
        join passageiros px on px.venda_id = v.id and px.cliente_id = v.cliente_id and px.status_reserva <> 'Cancelado'
       where trim(l.bitrix_id) = any (p_deals)
    ) x
   where x.deal is not null and x.deal <> ''
$$;
revoke all on function public.exp_pax_dos_deals_da_venda(text[]) from public, anon, authenticated;
grant execute on function public.exp_pax_dos_deals_da_venda(text[]) to service_role;
comment on function public.exp_pax_dos_deals_da_venda(text[]) is
  '0496: negócio do Bitrix → passageiro criado pela venda do QS (qs_venda_pessoas / lead do cartão). Usado pela sync Bitrix → expedições pra não duplicar.';

-- ── 6) Rede de segurança: a sync (ou alguém) não cria 2º passageiro da mesma venda ──
create or replace function public._pax_sem_duplicar_venda_trg()
returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if new.bitrix_deal_id is null or new.venda_id is not null or new.expedicao_id is null
     or coalesce(current_setting('exp.espelho', true), '') = 'on' then
    return new;
  end if;
  select x.passageiro_id into v from exp_pax_dos_deals_da_venda(array[trim(new.bitrix_deal_id)]) x
   where x.expedicao_id = new.expedicao_id limit 1;
  if v is not null then
    raise exception using errcode = '23505', message = 'passageiro-ja-veio-pela-venda',
      detail = 'O negócio ' || new.bitrix_deal_id || ' já é o passageiro ' || v || ' (venda do QS) nesta expedição.';
  end if;
  return new;
end $$;

drop trigger if exists ab_pax_sem_duplicar_venda on public.passageiros;
-- "ab_" = logo depois do aa_exp_venda_pax_segurar (ordem alfabética dos BEFORE).
create trigger ab_pax_sem_duplicar_venda before insert on public.passageiros
  for each row execute function public._pax_sem_duplicar_venda_trg();

-- ── 7) Negócio da pessoa nasceu depois → vai pro passageiro dela ────────────
create or replace function public._venda_pessoa_deal_no_pax_trg()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if nullif(trim(coalesce(new.bitrix_deal_id, '')), '') is null or new.passageiro_id is null or new.removida_em is not null then
    return null;
  end if;
  begin
    update passageiros px set bitrix_deal_id = trim(new.bitrix_deal_id)
     where px.id = new.passageiro_id and px.bitrix_deal_id is null
       and not exists (select 1 from passageiros o where o.bitrix_deal_id = trim(new.bitrix_deal_id));
  exception when others then
    raise warning '0496: negócio % não foi pro passageiro %: %', new.bitrix_deal_id, new.passageiro_id, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_venda_pessoa_deal_no_pax on public.qs_venda_pessoas;
create trigger zz_venda_pessoa_deal_no_pax after insert or update of bitrix_deal_id, passageiro_id, removida_em on public.qs_venda_pessoas
  for each row execute function public._venda_pessoa_deal_no_pax_trg();

-- Backfill (uma vez): quem já tem negócio e passageiro ligado.
update passageiros px set bitrix_deal_id = s.deal
  from (select distinct on (trim(vp.bitrix_deal_id)) vp.passageiro_id, trim(vp.bitrix_deal_id) deal
          from qs_venda_pessoas vp
         where vp.passageiro_id is not null and vp.removida_em is null and nullif(trim(coalesce(vp.bitrix_deal_id, '')), '') is not null
         order by trim(vp.bitrix_deal_id), vp.criado_em) s
 where px.id = s.passageiro_id and px.bitrix_deal_id is null
   and not exists (select 1 from passageiros o where o.bitrix_deal_id = s.deal);
