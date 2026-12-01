-- 0443_app_viajante_acesso.sql
-- -----------------------------------------------------------------------------
-- APP DO VIAJANTE (Fase 4, 01/12/2026) — acesso do viajante pelo celular.
-- NÃO APLICADA. Depende só de rel_clientes (ficha única). Não mexe em nada existente.
--
--   app_viajante_codigos  códigos de 6 dígitos e links mágicos do app (só o HASH,
--                         HMAC com APP_VIAJANTE_SEGREDO; o código em claro nunca chega ao banco)
--   app_viajante_sessoes  uma linha por aparelho logado: revogar = sair na hora;
--                         `geracao` gira a cada renovação (token de renovação usado 2x = roubo → derruba a sessão)
--
-- Funções (SECURITY DEFINER, só service_role — quem chama é api/app-viajante.js):
--   app_viajante_conferir_codigo(p_cliente_id, p_hash) → true/false (conta tentativa; 5 erradas queimam o código)
--   app_viajante_usar_link(p_hash)                     → cliente_id (link de uso único) ou null
--   app_viajante_renovar(p_sid, p_geracao)             → nova geração ou null (revoga se a geração não bate)
--
-- Rate limit: reaproveita qs_lp_rate_bump (já existe, janela de 1 hora) com chaves 'app:*'.
-- Gancho responsável/master (líder de grupo): coluna papel em app_viajante_sessoes.
-- -----------------------------------------------------------------------------

create table if not exists public.app_viajante_codigos (
  id          uuid primary key default gen_random_uuid(),
  cliente_id  uuid not null references public.rel_clientes(id) on delete cascade,
  tipo        text not null check (tipo in ('codigo', 'link')),
  canal       text check (canal in ('whatsapp', 'email')),
  hash        text not null check (hash ~ '^[0-9a-f]{64}$'),
  expira_em   timestamptz not null,
  usado_em    timestamptz,
  tentativas  int not null default 0,
  criado_em   timestamptz not null default now()
);
comment on table public.app_viajante_codigos is
  'App do viajante: códigos de 6 dígitos e links mágicos (só o HMAC). Só service_role. 0443.';

create index if not exists app_viajante_codigos_cliente_idx
  on public.app_viajante_codigos (cliente_id, criado_em desc) where usado_em is null;
create unique index if not exists app_viajante_codigos_link_uq
  on public.app_viajante_codigos (hash) where tipo = 'link';

create table if not exists public.app_viajante_sessoes (
  id               uuid primary key default gen_random_uuid(),
  cliente_id       uuid not null references public.rel_clientes(id) on delete cascade,
  papel            text not null default 'viajante' check (papel in ('viajante', 'responsavel', 'master')),
  origem           text not null check (origem in ('codigo', 'link', 'acesso_link')),
  geracao          int  not null default 1,
  aparelho         text check (char_length(aparelho) <= 200),
  criado_em        timestamptz not null default now(),
  renovado_em      timestamptz,
  revogada_em      timestamptz,
  revogada_motivo  text check (revogada_motivo in ('saiu', 'reuso-de-token', 'equipe', 'bloqueado'))
);
comment on table public.app_viajante_sessoes is
  'App do viajante: sessões por aparelho (revogação e rotação do token de renovação). Só service_role. 0443.';

create index if not exists app_viajante_sessoes_cliente_idx
  on public.app_viajante_sessoes (cliente_id) where revogada_em is null;

-- RLS ligada e SEM policy: anon/authenticated não leem nem escrevem nada.
alter table public.app_viajante_codigos enable row level security;
alter table public.app_viajante_sessoes enable row level security;
revoke all on public.app_viajante_codigos from public, anon, authenticated;
revoke all on public.app_viajante_sessoes from public, anon, authenticated;
grant select, insert, update, delete on public.app_viajante_codigos to service_role;
grant select, insert, update, delete on public.app_viajante_sessoes to service_role;

-- ── Conferir código de 6 dígitos (atômico) ───────────────────────────────────
create or replace function public.app_viajante_conferir_codigo(p_cliente_id uuid, p_hash text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id   uuid;
  v_hash text;
begin
  select id, hash into v_id, v_hash
    from app_viajante_codigos
   where cliente_id = p_cliente_id
     and tipo = 'codigo'
     and usado_em is null
     and expira_em > now()
     and tentativas < 5
   order by criado_em desc
   limit 1
   for update;

  if v_id is null then
    return false;
  end if;

  if v_hash = p_hash then
    update app_viajante_codigos set usado_em = now(), tentativas = tentativas + 1 where id = v_id;
    -- os outros códigos pendentes da pessoa deixam de valer
    update app_viajante_codigos set usado_em = now()
     where cliente_id = p_cliente_id and usado_em is null and id <> v_id;
    return true;
  end if;

  update app_viajante_codigos set tentativas = tentativas + 1 where id = v_id;

  if random() < 0.05 then
    delete from app_viajante_codigos where criado_em < now() - interval '7 days';
  end if;
  return false;
end;
$$;

-- ── Usar link mágico do app (uso único) ─────────────────────────────────────
create or replace function public.app_viajante_usar_link(p_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cliente uuid;
begin
  update app_viajante_codigos
     set usado_em = now()
   where tipo = 'link' and hash = p_hash and usado_em is null and expira_em > now()
  returning cliente_id into v_cliente;
  return v_cliente;
end;
$$;

-- ── Renovar sessão (rotação da geração) ─────────────────────────────────────
create or replace function public.app_viajante_renovar(p_sid uuid, p_geracao int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ger int;
  v_rev timestamptz;
begin
  select geracao, revogada_em into v_ger, v_rev
    from app_viajante_sessoes where id = p_sid for update;
  if v_ger is null or v_rev is not null then
    return null;
  end if;
  if v_ger <> p_geracao then
    -- token de renovação antigo usado de novo: alguém copiou → derruba a sessão
    update app_viajante_sessoes set revogada_em = now(), revogada_motivo = 'reuso-de-token' where id = p_sid;
    return null;
  end if;
  update app_viajante_sessoes set geracao = geracao + 1, renovado_em = now() where id = p_sid;
  return v_ger + 1;
end;
$$;

revoke all on function public.app_viajante_conferir_codigo(uuid, text) from public, anon, authenticated;
revoke all on function public.app_viajante_usar_link(text) from public, anon, authenticated;
revoke all on function public.app_viajante_renovar(uuid, int) from public, anon, authenticated;
grant execute on function public.app_viajante_conferir_codigo(uuid, text) to service_role;
grant execute on function public.app_viajante_usar_link(text) to service_role;
grant execute on function public.app_viajante_renovar(uuid, int) to service_role;
