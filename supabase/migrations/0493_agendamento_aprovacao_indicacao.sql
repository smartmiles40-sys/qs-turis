-- 0493 — Agendamento fora do horário com APROVAÇÃO do gestor + INDICAÇÃO vai pro closer certo
-- (Bruno, 04/12/2026)
--
-- 1) FORA DO HORÁRIO / FIM DE SEMANA
--    SDR que marca reunião 1h ou mais fora da janela comercial (09:00–19:30 →
--    20:30 em diante ou 08:00 pra trás) ou no sábado/domingo não agenda direto:
--    a reunião nasce 'aguardando_aprovacao'. O horário fica SEGURADO na agenda do
--    closer (entra na trava de choque), mas nada mais acontece — sem cartão do
--    closer, sem Bitrix, sem Meet, sem transferência do lead — até o gestor
--    aprovar. Recusou → vira 'cancelada' e o SDR é avisado pra remarcar.
--    A regra do horário mora no front (closerAgenda.precisaAprovacao); o banco
--    garante só o que não pode furar: SDR não aprova o próprio pedido.
--
-- 2) INDICAÇÃO
--    O lead guarda QUEM indicou (indicado_por_lead_id / indicado_por_nome) e o
--    agendamento vai pro closer que vendeu pra quem indicou
--    (qs_closer_da_indicacao). Sem venda achada, cai no rodízio normal.

-- ── 1. Status novo + trava de choque segurando o horário ────────────────────
alter table qs_meetings drop constraint if exists qs_meetings_status_check;
alter table qs_meetings add constraint qs_meetings_status_check check (status = any (array[
  'agendada','confirmada','realizada','no_show','reagendada','cancelada','arquivada','desistencia','aguardando_aprovacao'
]::text[]));

alter table qs_meetings drop constraint if exists qs_meetings_closer_no_overlap;
alter table qs_meetings add constraint qs_meetings_closer_no_overlap exclude using gist (
  closer_id with =, tstzrange(scheduled_at, ends_at, '[)') with &&
) where (closer_id is not null and ends_at is not null
         and status = any (array['agendada','confirmada','realizada','aguardando_aprovacao']::text[]));

alter table qs_meetings add column if not exists aprovacao text
  check (aprovacao is null or aprovacao in ('pendente','aprovada','recusada'));
alter table qs_meetings add column if not exists aprovacao_motivo text;      -- por que pediu (fora do horário / fim de semana)
alter table qs_meetings add column if not exists aprovacao_por uuid references qs_users(id);
alter table qs_meetings add column if not exists aprovacao_em timestamptz;
alter table qs_meetings add column if not exists aprovacao_recusa text;      -- motivo da recusa (obrigatório na tela)

create index if not exists qs_meetings_aguardando_idx on qs_meetings (scheduled_at)
  where status = 'aguardando_aprovacao';

-- ── 2. SDR não aprova o próprio pedido ──────────────────────────────────────
create or replace function qs_meetings_trava_aprovacao()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Banco/cron (sem usuário) passam.
  if auth.uid() is null then return new; end if;
  if old.status = 'aguardando_aprovacao'
     and new.status not in ('aguardando_aprovacao', 'cancelada')
     and not qs_is_manager() then
    raise exception 'Só o gestor do comercial aprova agendamento fora do horário.';
  end if;
  return new;
end $$;

drop trigger if exists trg_qs_meetings_trava_aprovacao on qs_meetings;
create trigger trg_qs_meetings_trava_aprovacao before update of status on qs_meetings
  for each row execute function qs_meetings_trava_aprovacao();

-- ── 3. Avisos (sino): pedido → gestores; resposta → SDR ─────────────────────
create or replace function qs_gestores_comercial()
returns setof uuid language sql stable security definer set search_path = public as $$
  with g as (
    select id, role from qs_users
     where is_active
       and (('comercial' = any(coalesce(coordena, '{}')))
            or (role = 'gestor' and 'comercial' = any(coalesce(setores, '{}')))
            or role = 'admin')
  )
  select id from g where role <> 'admin'
  union all
  select id from g where role = 'admin' and not exists (select 1 from g where role <> 'admin');
$$;

create or replace function qs_meetings_avisa_aprovacao()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  u uuid;
  quando text;
  nome text;
begin
  begin
    quando := to_char(new.scheduled_at at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI');
    nome := coalesce(nullif(trim(new.lead_name), ''), 'cliente');

    if new.status = 'aguardando_aprovacao'
       and (tg_op = 'INSERT' or old.status is distinct from 'aguardando_aprovacao') then
      for u in select qs_gestores_comercial() loop
        perform qs_aviso_criar(u, 'reuniao', 'comercial',
          'Aprovar agendamento: ' || nome || ' · ' || quando,
          coalesce(new.scheduled_by, 'SDR') || ' pediu' || coalesce(' — ' || new.aprovacao_motivo, ''),
          '#comercial/agenda/dia', 'qs_meetings', new.id::text, 'aprov-pedido:' || new.id);
      end loop;
    elsif tg_op = 'UPDATE' and old.status = 'aguardando_aprovacao' and new.owner_id is not null then
      if new.status in ('agendada', 'confirmada') then
        perform qs_aviso_criar(new.owner_id, 'reuniao', 'comercial',
          'Aprovado: ' || nome || ' · ' || quando,
          'O gestor aprovou o agendamento fora do horário — a reunião está marcada.',
          '#comercial/agenda/dia', 'qs_meetings', new.id::text, 'aprov-ok:' || new.id);
      elsif new.status = 'cancelada' and new.aprovacao = 'recusada' then
        perform qs_aviso_criar(new.owner_id, 'alerta', 'comercial',
          'Recusado: ' || nome || ' · ' || quando,
          'Remarque o cliente em outro horário.' || coalesce(' Motivo: ' || new.aprovacao_recusa, ''),
          '#comercial/agenda/dia', 'qs_meetings', new.id::text, 'aprov-nao:' || new.id);
      end if;
    end if;
  exception when others then
    raise warning '[0493] aviso de aprovação não criado (reunião %): %', new.id, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists trg_qs_meetings_avisa_aprovacao on qs_meetings;
create trigger trg_qs_meetings_avisa_aprovacao after insert or update of status on qs_meetings
  for each row execute function qs_meetings_avisa_aprovacao();

-- ── 4. Indicação: quem indicou e o closer dele ──────────────────────────────
alter table qs_leads add column if not exists indicado_por_lead_id uuid references qs_leads(id) on delete set null;
alter table qs_leads add column if not exists indicado_por_nome text;

-- O closer que VENDEU pra quem indicou; sem venda, o que atendeu (cartão mais
-- recente); sem cartão, o da última reunião realizada. null = rodízio.
create or replace function qs_closer_da_indicacao(p_indicador uuid)
returns table (closer_id uuid, closer_nome text, vendeu boolean)
language sql stable security definer set search_path = public as $$
  with c as (
    select n.closer_id, 1 as prio, coalesce(n.consolidada_em, n.atualizado_em, n.criado_em) as quando, true as vendeu
      from qs_closer_negocios n
     where n.lead_id = p_indicador and n.closer_id is not null
       and (n.etapa in ('venda_realizada', 'aguardando_emissao') or n.consolidada_em is not null)
    union all
    select n.closer_id, 2, coalesce(n.atualizado_em, n.criado_em), false
      from qs_closer_negocios n
     where n.lead_id = p_indicador and n.closer_id is not null
    union all
    select m.closer_id, 3, m.scheduled_at, false
      from qs_meetings m
     where m.lead_id = p_indicador and m.closer_id is not null and m.status = 'realizada'
  )
  select c.closer_id, u.name, c.vendeu
    from c join qs_users u on u.id = c.closer_id and u.is_active
   where auth.uid() is not null
   order by c.prio, c.quando desc nulls last
   limit 1;
$$;

-- Busca de quem indicou: o SDR não enxerga leads dos outros (RLS), então a
-- busca é uma função que devolve só o mínimo (nome, final do telefone, closer).
-- Clientes com venda vêm primeiro.
create or replace function qs_buscar_indicador(p_q text)
returns table (lead_id uuid, nome text, telefone_fim text, closer_id uuid, closer_nome text, vendeu boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  q text := trim(coalesce(p_q, ''));
  dig text := regexp_replace(coalesce(p_q, ''), '\D', '', 'g');
begin
  if auth.uid() is null or length(q) < 3 then return; end if;
  return query
  select l.id, l.full_name, right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 4),
         ci.closer_id, ci.closer_nome, coalesce(ci.vendeu, false)
    from (select x.id, x.full_name, x.phone from qs_leads x
           where (x.full_name ilike '%' || q || '%'
                  or (length(dig) >= 6 and regexp_replace(coalesce(x.phone, ''), '\D', '', 'g') like '%' || dig || '%'))
           limit 60) l
    left join lateral qs_closer_da_indicacao(l.id) ci on true
   order by coalesce(ci.vendeu, false) desc, (ci.closer_id is not null) desc, l.full_name
   limit 8;
end $$;

grant execute on function qs_closer_da_indicacao(uuid) to authenticated;
grant execute on function qs_buscar_indicador(text) to authenticated;
