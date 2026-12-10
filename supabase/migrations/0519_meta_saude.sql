-- =============================================================================
-- 0519 — SAÚDE DOS NÚMEROS NA META (Bruno, 10/12/2026)
-- "Yanca e Hugo tomaram restrição de marketing… temos que colocar algo para
--  monitorar ou até mesmo notificar esses erros."
--
-- A Meta já AVISAVA o QS (webhook account_update / phone_number_quality_update /
-- message_template_status_update) e o QS jogava fora. Agora:
--   qs_meta_saude        cada aviso da Meta (e cada alerta nosso) vira uma linha;
--                        `chave` única = o mesmo aviso não notifica duas vezes.
--   qs_meta_sinais       sinais miúdos pra contar: envio de modelo de marketing e
--                        falhas com código que pesam (131049, 131050, 131048…).
--                        Limpos depois de 30 dias.
--   qs_wa_numeros_meta   ganha a foto atual: qualidade, limite, pode enviar, e as
--                        TRAVAS (marketing_travado_ate / travado_tudo_ate) que o
--                        envio respeita (api/_metaSaude.js → graph()).
-- Só o servidor (service_role) lê e grava: RLS ligada sem política.
-- =============================================================================

alter table qs_wa_numeros_meta
  add column if not exists qualidade text,
  add column if not exists limite_tier text,
  add column if not exists pode_enviar text,
  add column if not exists saude_erros jsonb,
  add column if not exists marketing_travado_ate timestamptz,
  add column if not exists travado_tudo_ate timestamptz,
  add column if not exists restricao_motivo text,
  add column if not exists saude_em timestamptz;

create table if not exists qs_meta_saude (
  id bigserial primary key,
  phone_number_id text,
  waba_id text,
  tipo text not null check (tipo in ('restricao', 'restricao_fim', 'bloqueio', 'violacao', 'qualidade',
                                      'limite', 'modelo', 'falhas', 'volume', 'saude', 'conta')),
  nivel text not null default 'info' check (nivel in ('alto', 'medio', 'info')),
  titulo text not null check (length(titulo) <= 300),
  detalhe text check (detalhe is null or length(detalhe) <= 4000),
  codigo integer,
  valido_ate timestamptz,
  payload jsonb,
  chave text unique,
  notificados integer not null default 0,
  criado_em timestamptz not null default now()
);
create index if not exists qs_meta_saude_numero on qs_meta_saude (phone_number_id, criado_em desc);
create index if not exists qs_meta_saude_quando on qs_meta_saude (criado_em desc);
alter table qs_meta_saude enable row level security;

create table if not exists qs_meta_sinais (
  id bigserial primary key,
  phone_number_id text not null,
  tipo text not null check (tipo in ('envio_mkt', 'falha')),
  codigo integer,
  wamid text unique,
  modelo text,
  criado_em timestamptz not null default now()
);
create index if not exists qs_meta_sinais_numero on qs_meta_sinais (phone_number_id, tipo, criado_em desc);
alter table qs_meta_sinais enable row level security;

revoke all on qs_meta_saude, qs_meta_sinais from anon, authenticated;
