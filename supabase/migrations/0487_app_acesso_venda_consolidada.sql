-- 0487 — APP DO VIAJANTE: acesso automático quando a venda é CONSOLIDADA (03/12/2026)
-- -----------------------------------------------------------------------------
-- Decisão do Bruno (03/12): "vamos dar o acesso ao aplicativo automaticamente quando
-- a pessoa consolidar a venda dela". Venda consolidada → cada viajante da venda
-- (comprador + acompanhantes de qs_venda_pessoas) ganha ACESSO ao app e já vê a viagem
-- (o app nunca mostra valores: app_viagem da 0440 não devolve preço). O Ops completa o resto.
--
-- COMO FICA
--   app_viajante_acessos   uma linha por (pessoa, venda): quem, quando, origem
--                          ('venda_consolidada' | 'manual' | 'backfill'), revogação e a
--                          FILA DA BOAS-VINDAS (boas_vindas_status = 'pendente' → nada é
--                          enviado hoje; quando o envio for ligado, o remetente lê
--                          app_boas_vindas_pendentes() e gera o link na hora).
--   app_viajante_codigos   + coluna acesso_id: o link mágico de CONVITE (tipo 'link', 30 dias,
--                          uso único) fica amarrado ao acesso. Quem gera é a API (só ela
--                          conhece APP_VIAJANTE_SEGREDO — o banco guarda só o HMAC, igual à 0443).
--
-- GATILHOS (não reescrevem venda_consolidar / closer_consolidar / venda_cancelar):
--   qs_vendas AFTER UPDATE OF estado
--     → 'consolidada': _app_acesso_da_venda(venda)  (roda a CADA consolidação: idempotente,
--        pega quem entrou depois; venda_consolidar sempre faz SET estado = 'consolidada')
--     → 'cancelada'  : _app_acesso_revogar_venda(venda, 'venda_cancelada')
--   qs_venda_pessoas AFTER INSERT / UPDATE OF removida_em, cliente_id (venda já consolidada)
--     → pessoa nova ganha acesso; pessoa removida perde ('pessoa_removida').
--   Os dois engolem erro (RAISE WARNING): o acesso ao app NUNCA trava consolidar/cancelar.
--
-- O QUE _app_acesso_da_venda FAZ (idempotente — consolidar 2x não duplica nada):
--   1. garante o acesso (pessoa viva via cad_ficha_viva, mesclas seguidas) — a ficha
--      rel_clientes JÁ existe: qs_venda_pessoas.cliente_id é NOT NULL e o venda_consolidar
--      exige CPF/nascimento de todo mundo;
--   2. acesso revogado da mesma venda (re-consolidar) volta a valer; a boas-vindas
--      cancelada volta pra 'pendente';
--   3. passageiro de expedição da venda (passageiros.venda_id / qs_venda_pessoas.passageiro_id)
--      ganha cliente_id (se estava vazio) e liberado_expedamigo = true (portal antigo,
--      mesmo modelo do botão "Liberar ExpedAmigo").
--   A viagem aparece em app_viagens_da_pessoa SEM mudança: ela já lista passageiros
--   (cliente_id) e rel_viagens/rel_viagem_passageiros (a 0422 põe a família inteira lá).
--
-- CANCELAMENTO (venda_cancelar / venda_cancelamento → _venda_cancelar_exec → estado 'cancelada'):
--   acessos da venda revogados ('venda_cancelada'), boas-vindas pendente → 'cancelada',
--   links de convite não usados queimados, liberado_expedamigo = false nos passageiros da venda.
--   A viagem SAI do app: passageiros já viram 'Cancelado' (some da parte exp) e, na parte
--   rel, app_viagens_da_pessoa ganha um filtro (_app_viagem_revogada): viagem do Rel cuja
--   única ligação da pessoa era uma venda cancelada não aparece mais — mesmo quando a
--   rel_viagens continua ativa por ter outras vendas. Sessões NÃO caem (a pessoa pode ter
--   outras viagens); quem derruba tudo é o "Revogar" da equipe.
--
-- EQUIPE (Ops/Rel — RPCs com permissão dentro; o componente AcessoAppDoPassageiro usa):
--   app_acesso_da_pessoa(cliente)        → resumo: tem acesso? desde/origem/já entrou?/boas-vindas
--   app_acesso_revogar(cliente, motivo)  → revoga todos os acessos ('equipe'), queima links,
--                                          derruba as sessões abertas. A API passa a recusar
--                                          o login de quem foi revogado pela equipe e não tem
--                                          acesso ativo (nova venda consolidada devolve o acesso).
--   app_acesso_pode_gerenciar()          → auth.uid() se Ops/Rel/gestão, senão null (a API usa).
--   app_acesso_registrar_link(...)       → só service_role: a API grava o HMAC do convite.
--   app_boas_vindas_pendentes(limite)    → só service_role: fila pro remetente futuro.
--
-- NÃO APLICADA. Rollback no fim do arquivo.
-- -----------------------------------------------------------------------------

-- ═════════════════════════════════════════════════════════════════════════════
-- 1) Tabela dos acessos
-- ═════════════════════════════════════════════════════════════════════════════
create table if not exists public.app_viajante_acessos (
  id                 uuid primary key default gen_random_uuid(),
  cliente_id         uuid not null references public.rel_clientes(id) on delete cascade,
  venda_id           uuid references public.qs_vendas(id) on delete set null,
  origem             text not null check (origem in ('venda_consolidada', 'manual', 'backfill')),
  criado_em          timestamptz not null default now(),
  criado_por         uuid,
  revogado_em        timestamptz,
  revogado_por       uuid,
  revogado_motivo    text check (revogado_motivo in ('venda_cancelada', 'pessoa_removida', 'equipe')),
  boas_vindas_status text not null default 'pendente'
                     check (boas_vindas_status in ('pendente', 'enviada', 'dispensada', 'cancelada', 'erro')),
  boas_vindas_obs    text,
  boas_vindas_em     timestamptz,
  boas_vindas_canal  text check (boas_vindas_canal in ('whatsapp', 'email')),
  link_gerado_em     timestamptz,
  link_gerado_por    uuid,
  check ((revogado_em is null) = (revogado_motivo is null))
);
comment on table public.app_viajante_acessos is
  'App do viajante: acesso por (pessoa, venda). Nasce na consolidação, cai no cancelamento. Fila da boas-vindas (pendente = não enviado). 0487.';

create unique index if not exists app_viajante_acessos_venda_uq
  on public.app_viajante_acessos (cliente_id, venda_id) where venda_id is not null;
create index if not exists app_viajante_acessos_cliente_idx on public.app_viajante_acessos (cliente_id);
create index if not exists app_viajante_acessos_venda_idx on public.app_viajante_acessos (venda_id) where venda_id is not null;
create index if not exists app_viajante_acessos_fila_idx
  on public.app_viajante_acessos (criado_em) where boas_vindas_status = 'pendente' and revogado_em is null;

-- RLS ligada e SEM policy: só pelas funções abaixo (equipe) e pela service_role (API).
alter table public.app_viajante_acessos enable row level security;
revoke all on public.app_viajante_acessos from public, anon, authenticated;
grant select, insert, update, delete on public.app_viajante_acessos to service_role;

-- Link de convite amarrado ao acesso (0443 guarda só o HMAC; continua assim).
alter table public.app_viajante_codigos
  add column if not exists acesso_id uuid references public.app_viajante_acessos(id) on delete set null;

-- ═════════════════════════════════════════════════════════════════════════════
-- 2) Núcleo: dar / revogar acesso de uma venda
-- ═════════════════════════════════════════════════════════════════════════════
-- Pessoas da venda (vivas, sem repetir). p_cliente filtra uma pessoa só (gatilho de qs_venda_pessoas).
create or replace function public._app_acesso_da_venda(p_venda uuid, p_cliente uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int := 0;
begin
  if p_venda is null then return 0; end if;
  if not exists (select 1 from qs_vendas where id = p_venda and estado = 'consolidada') then return 0; end if;

  with pessoas as (
    select cad_ficha_viva(vp.cliente_id) as cliente_id, bool_or(coalesce(vp.menor, false)) as menor
      from qs_venda_pessoas vp
     where vp.venda_id = p_venda and vp.removida_em is null
       and (p_cliente is null or cad_ficha_viva(vp.cliente_id) = cad_ficha_viva(p_cliente))
     group by 1
  ), up as (
    insert into app_viajante_acessos (cliente_id, venda_id, origem, criado_por, boas_vindas_status, boas_vindas_obs)
    select p.cliente_id, p_venda, 'venda_consolidada', auth.uid(),
           case when p.menor then 'dispensada' else 'pendente' end,
           case when p.menor then 'Menor de idade: a boas-vindas vai pro responsável.' end
      from pessoas p
     where p.cliente_id is not null
    on conflict (cliente_id, venda_id) where venda_id is not null do update
       set revogado_em = null, revogado_por = null, revogado_motivo = null,
           boas_vindas_status = case when app_viajante_acessos.boas_vindas_status = 'cancelada'
                                     then excluded.boas_vindas_status else app_viajante_acessos.boas_vindas_status end
     where app_viajante_acessos.revogado_em is not null
    returning 1
  )
  select count(*) into v_n from up;

  -- Passageiro de expedição da venda: ficha + liberado no portal (modelo do botão "Liberar ExpedAmigo").
  update passageiros px
     set cliente_id = coalesce(px.cliente_id, (select cad_ficha_viva(vp.cliente_id) from qs_venda_pessoas vp
                                                where vp.venda_id = p_venda and vp.passageiro_id = px.id limit 1)),
         liberado_expedamigo = true
   where (px.venda_id = p_venda
          or px.id in (select vp.passageiro_id from qs_venda_pessoas vp
                        where vp.venda_id = p_venda and vp.removida_em is null and vp.passageiro_id is not null))
     and px.status_reserva <> 'Cancelado'
     and (p_cliente is null or cad_ficha_viva(px.cliente_id) = cad_ficha_viva(p_cliente)
          or px.id in (select vp.passageiro_id from qs_venda_pessoas vp
                        where vp.venda_id = p_venda and cad_ficha_viva(vp.cliente_id) = cad_ficha_viva(p_cliente)))
     and (px.cliente_id is null or not px.liberado_expedamigo);

  return v_n;
end $$;

create or replace function public._app_acesso_revogar_venda(p_venda uuid, p_motivo text, p_cliente uuid default null)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
begin
  if p_venda is null then return 0; end if;
  with r as (
    update app_viajante_acessos a
       set revogado_em = now(), revogado_por = auth.uid(), revogado_motivo = p_motivo,
           boas_vindas_status = case when a.boas_vindas_status = 'pendente' then 'cancelada' else a.boas_vindas_status end
     where a.venda_id = p_venda and a.revogado_em is null
       and (p_cliente is null or cad_ficha_viva(a.cliente_id) = cad_ficha_viva(p_cliente))
    returning a.id
  )
  select coalesce(array_agg(id), '{}') into v_ids from r;

  -- convite ainda não usado deixa de valer
  update app_viajante_codigos set usado_em = now()
   where acesso_id = any(v_ids) and usado_em is null;

  -- portal antigo: tira a liberação das linhas desta venda
  update passageiros px set liberado_expedamigo = false
   where px.liberado_expedamigo
     and (px.venda_id = p_venda
          or px.id in (select vp.passageiro_id from qs_venda_pessoas vp where vp.venda_id = p_venda and vp.passageiro_id is not null))
     and (p_cliente is null or cad_ficha_viva(px.cliente_id) = cad_ficha_viva(p_cliente));

  return cardinality(v_ids);
end $$;

-- A viagem do Rel só ligada à pessoa por venda(s) cancelada(s)/pessoa removida? (filtro do app)
create or replace function public._app_viagem_revogada(p_cliente uuid, p_viagem uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from app_viajante_acessos a join qs_vendas s on s.id = a.venda_id
                  where a.cliente_id = p_cliente and s.viagem_id = p_viagem
                    and a.revogado_motivo in ('venda_cancelada', 'pessoa_removida'))
     and not exists (select 1 from app_viajante_acessos a join qs_vendas s on s.id = a.venda_id
                      where a.cliente_id = p_cliente and s.viagem_id = p_viagem and a.revogado_em is null)
$$;

revoke all on function public._app_acesso_da_venda(uuid, uuid) from public, anon, authenticated;
revoke all on function public._app_acesso_revogar_venda(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public._app_viagem_revogada(uuid, uuid) from public, anon, authenticated;

-- ═════════════════════════════════════════════════════════════════════════════
-- 3) Gatilhos
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function public._app_acesso_trg_venda()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if new.estado = 'consolidada' then
      perform _app_acesso_da_venda(new.id);
    elsif new.estado = 'cancelada' and old.estado is distinct from 'cancelada' then
      perform _app_acesso_revogar_venda(new.id, 'venda_cancelada');
    end if;
  exception when others then
    raise warning '[0487] acesso do app (venda %): % %', new.id, sqlstate, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_app_acesso_venda on public.qs_vendas;
create trigger zz_app_acesso_venda
  after update of estado on public.qs_vendas
  for each row when (new.estado in ('consolidada', 'cancelada'))
  execute function public._app_acesso_trg_venda();

create or replace function public._app_acesso_trg_pessoa()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if not exists (select 1 from qs_vendas where id = new.venda_id and estado = 'consolidada') then return null; end if;
    if tg_op = 'UPDATE' and old.cliente_id is distinct from new.cliente_id then
      perform _app_acesso_revogar_venda(new.venda_id, 'pessoa_removida', old.cliente_id);
    end if;
    if new.removida_em is null then
      perform _app_acesso_da_venda(new.venda_id, new.cliente_id);
    elsif tg_op = 'INSERT' or old.removida_em is null then
      perform _app_acesso_revogar_venda(new.venda_id, 'pessoa_removida', new.cliente_id);
    end if;
  exception when others then
    raise warning '[0487] acesso do app (pessoa da venda %): % %', new.venda_id, sqlstate, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_app_acesso_pessoa on public.qs_venda_pessoas;
create trigger zz_app_acesso_pessoa
  after insert or update of removida_em, cliente_id on public.qs_venda_pessoas
  for each row execute function public._app_acesso_trg_pessoa();

revoke all on function public._app_acesso_trg_venda() from public, anon, authenticated;
revoke all on function public._app_acesso_trg_pessoa() from public, anon, authenticated;

-- ═════════════════════════════════════════════════════════════════════════════
-- 4) app_viagens_da_pessoa: viagem do Rel de venda cancelada sai do app
--    (REPLACE na definição VIGENTE, com conferência — igual à 0447)
-- ═════════════════════════════════════════════════════════════════════════════
do $mig$
declare
  d text; d2 text;
  ancora text := 'where v.arquivado_em is null and v.mesclada_em_id is null and coalesce(v.status, ''ativa'') <> ''cancelada''';
begin
  d := pg_get_functiondef('public.app_viagens_da_pessoa(uuid)'::regprocedure);
  if position('_app_viagem_revogada' in d) > 0 then return; end if;  -- já aplicada
  d2 := replace(d, ancora, ancora || E'\n       and not _app_viagem_revogada(c, v.id)   -- 0487: venda cancelada tira a viagem do app');
  if d2 = d then raise exception '0487: âncora não achada em app_viagens_da_pessoa'; end if;
  execute d2;
end $mig$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 5) Equipe (Ops / Rel / gestão)
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function public.app_acesso_pode_gerenciar()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select case when auth.uid() is not null and (ops_tem_acesso() or rel_tem_acesso() or qs_is_manager())
              then auth.uid() end
$$;

-- Resumo pro componente. p_cliente pode ser ficha mesclada (segue pra viva).
create or replace function public.app_acesso_da_pessoa(p_cliente_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  c uuid;
  r jsonb;
begin
  if app_acesso_pode_gerenciar() is null then raise exception 'sem-permissao'; end if;
  c := cad_ficha_viva(p_cliente_id);
  if c is null or not exists (select 1 from rel_clientes where id = c) then return null; end if;
  select jsonb_build_object(
    'cliente_id', c,
    'tem_acesso', exists (select 1 from app_viajante_acessos a where a.cliente_id = c and a.revogado_em is null),
    'desde', (select min(a.criado_em) from app_viajante_acessos a where a.cliente_id = c and a.revogado_em is null),
    'origem', (select a.origem from app_viajante_acessos a where a.cliente_id = c and a.revogado_em is null order by a.criado_em limit 1),
    'revogado_pela_equipe', (not exists (select 1 from app_viajante_acessos a where a.cliente_id = c and a.revogado_em is null)
                             and exists (select 1 from app_viajante_acessos a where a.cliente_id = c and a.revogado_motivo = 'equipe')),
    'primeiro_acesso_em', (select min(s.criado_em) from app_viajante_sessoes s where s.cliente_id = c),
    'ultimo_acesso_em', (select max(coalesce(s.renovado_em, s.criado_em)) from app_viajante_sessoes s where s.cliente_id = c),
    'sessoes_abertas', (select count(*) from app_viajante_sessoes s where s.cliente_id = c and s.revogada_em is null),
    'link_gerado_em', (select max(a.link_gerado_em) from app_viajante_acessos a where a.cliente_id = c),
    'link_pendente', exists (select 1 from app_viajante_codigos k join app_viajante_acessos a on a.id = k.acesso_id
                              where a.cliente_id = c and k.usado_em is null and k.expira_em > now()),
    'acessos', coalesce((select jsonb_agg(jsonb_build_object(
                  'id', a.id, 'venda_id', a.venda_id, 'origem', a.origem, 'criado_em', a.criado_em,
                  'revogado_em', a.revogado_em, 'revogado_motivo', a.revogado_motivo,
                  'boas_vindas_status', a.boas_vindas_status, 'boas_vindas_em', a.boas_vindas_em,
                  'viagem', (select coalesce(nullif(btrim(rv.titulo), ''), rv.destino)
                               from qs_vendas s join rel_viagens rv on rv.id = s.viagem_id where s.id = a.venda_id))
                order by a.criado_em desc)
                from app_viajante_acessos a where a.cliente_id = c), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- Revogar tudo da pessoa (equipe): acessos, convites não usados e sessões abertas.
create or replace function public.app_acesso_revogar(p_cliente_id uuid, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  eu uuid := app_acesso_pode_gerenciar();
  c uuid;
  n_ac int; n_lk int; n_se int;
begin
  if eu is null then raise exception 'sem-permissao'; end if;
  c := cad_ficha_viva(p_cliente_id);
  if c is null then raise exception 'cliente-nao-encontrado'; end if;
  update app_viajante_acessos
     set revogado_em = now(), revogado_por = eu, revogado_motivo = 'equipe',
         boas_vindas_status = case when boas_vindas_status = 'pendente' then 'cancelada' else boas_vindas_status end,
         boas_vindas_obs = coalesce(left(nullif(btrim(coalesce(p_motivo, '')), ''), 300), boas_vindas_obs)
   where cliente_id = c and revogado_em is null;
  get diagnostics n_ac = row_count;
  update app_viajante_codigos set usado_em = now() where cliente_id = c and usado_em is null;
  get diagnostics n_lk = row_count;
  update app_viajante_sessoes set revogada_em = now(), revogada_motivo = 'equipe'
   where cliente_id = c and revogada_em is null;
  get diagnostics n_se = row_count;
  return jsonb_build_object('ok', true, 'acessos_revogados', n_ac, 'links_queimados', n_lk, 'sessoes_encerradas', n_se);
end $$;

-- Só a API (service_role): grava o HMAC do convite e devolve o acesso usado.
-- Sem acesso ativo → cria um 'manual' (é a equipe liberando na mão). Convites anteriores não usados caem.
create or replace function public.app_acesso_registrar_link(p_cliente_id uuid, p_hash text, p_expira_em timestamptz, p_por uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  c uuid := cad_ficha_viva(p_cliente_id);
  v_ac uuid;
begin
  if c is null or not exists (select 1 from rel_clientes where id = c and arquivado_em is null) then
    raise exception 'cliente-nao-encontrado';
  end if;
  if p_hash !~ '^[0-9a-f]{64}$' or p_expira_em <= now() or p_expira_em > now() + interval '91 days' then
    raise exception 'dados-invalidos';
  end if;
  select id into v_ac from app_viajante_acessos
   where cliente_id = c and revogado_em is null order by criado_em desc limit 1;
  if v_ac is null then
    insert into app_viajante_acessos (cliente_id, origem, criado_por, boas_vindas_status, boas_vindas_obs)
    values (c, 'manual', p_por, 'dispensada', 'Liberado pela equipe (link copiado).')
    returning id into v_ac;
  end if;
  update app_viajante_codigos set usado_em = now()
   where cliente_id = c and tipo = 'link' and acesso_id is not null and usado_em is null;
  insert into app_viajante_codigos (cliente_id, tipo, canal, hash, expira_em, acesso_id)
  values (c, 'link', null, p_hash, p_expira_em, v_ac);
  update app_viajante_acessos set link_gerado_em = now(), link_gerado_por = p_por where id = v_ac;
  return v_ac;
end $$;

-- Fila da boas-vindas (pro remetente futuro). Nada lê isto hoje.
create or replace function public.app_boas_vindas_pendentes(p_limite int default 50)
returns table (acesso_id uuid, cliente_id uuid, nome text, telefone text, email text, venda_id uuid, viagem text, criado_em timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select a.id, a.cliente_id, rc.nome, rc.telefone, rc.email, a.venda_id,
         (select coalesce(nullif(btrim(rv.titulo), ''), rv.destino) from qs_vendas s join rel_viagens rv on rv.id = s.viagem_id where s.id = a.venda_id),
         a.criado_em
    from app_viajante_acessos a
    join rel_clientes rc on rc.id = a.cliente_id and rc.arquivado_em is null and rc.mesclado_em_id is null
   where a.boas_vindas_status = 'pendente' and a.revogado_em is null
   order by a.criado_em
   limit greatest(1, least(coalesce(p_limite, 50), 500))
$$;

revoke all on function public.app_acesso_pode_gerenciar() from public, anon;
revoke all on function public.app_acesso_da_pessoa(uuid) from public, anon;
revoke all on function public.app_acesso_revogar(uuid, text) from public, anon;
revoke all on function public.app_acesso_registrar_link(uuid, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.app_boas_vindas_pendentes(int) from public, anon, authenticated;
grant execute on function public.app_acesso_pode_gerenciar() to authenticated;
grant execute on function public.app_acesso_da_pessoa(uuid) to authenticated;
grant execute on function public.app_acesso_revogar(uuid, text) to authenticated;
grant execute on function public.app_acesso_registrar_link(uuid, text, timestamptz, uuid) to service_role;
grant execute on function public.app_boas_vindas_pendentes(int) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual):
-- drop trigger if exists zz_app_acesso_venda on qs_vendas;
-- drop trigger if exists zz_app_acesso_pessoa on qs_venda_pessoas;
-- (app_viagens_da_pessoa: tirar a linha "and not _app_viagem_revogada(c, v.id)" pela definição vigente)
-- drop function if exists app_boas_vindas_pendentes(int), app_acesso_registrar_link(uuid, text, timestamptz, uuid),
--   app_acesso_revogar(uuid, text), app_acesso_da_pessoa(uuid), app_acesso_pode_gerenciar(),
--   _app_acesso_trg_pessoa(), _app_acesso_trg_venda(), _app_viagem_revogada(uuid, uuid),
--   _app_acesso_revogar_venda(uuid, text, uuid), _app_acesso_da_venda(uuid, uuid);
-- alter table app_viajante_codigos drop column if exists acesso_id;
-- drop table if exists app_viajante_acessos;
