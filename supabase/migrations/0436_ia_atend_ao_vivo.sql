-- 0436_ia_atend_ao_vivo.sql
-- -----------------------------------------------------------------------------
-- IA DE ATENDIMENTO NO NÚMERO DE VERDADE (Bruno, 30/11/2026): "Tela de início
-- pra ligar e desligar, horário de atendimento da IA, um botão de todos os
-- atendimentos que ela fez (na nossa visão 'Mariana - IA', pro cliente só o
-- nome dela em negrito) e embaixo pedir os ajustes".
--
-- Tudo nasce DESLIGADO: nada fala com cliente até alguém ligar a chave geral
-- E a chave do SDR, dentro do horário.
--
-- 1) ia_atend_config: ligada (chave geral) + horario {dias, inicio, fim}.
-- 2) ia_atend_conversas: quem é o SDR, quando começou, quantas mensagens,
--    desfecho, horários oferecidos e a trava contra resposta dupla.
-- 3) ia_atend_turnos: cada vez que a IA respondeu um cliente real (o que leu,
--    o que mandou, ferramentas, avisos, erro) — pra auditar.
-- -----------------------------------------------------------------------------

alter table ia_atend_config add column if not exists ligada boolean not null default false;
alter table ia_atend_config add column if not exists horario jsonb not null
  default '{"dias":[1,2,3,4,5],"inicio":"08:00","fim":"20:00"}'::jsonb;
alter table ia_atend_config add column if not exists ligada_por uuid references qs_users(id) on delete set null;
alter table ia_atend_config add column if not exists ligada_em timestamptz;

alter table ia_atend_perfis alter column ligado_no_numero set default false;
update ia_atend_perfis set ligado_no_numero = false where ligado_no_numero is null;

alter table ia_atend_conversas add column if not exists sdr_id uuid references qs_users(id) on delete set null;
alter table ia_atend_conversas add column if not exists iniciada_em timestamptz not null default now();
alter table ia_atend_conversas add column if not exists ultima_ia_em timestamptz;
alter table ia_atend_conversas add column if not exists msgs_ia integer not null default 0;
alter table ia_atend_conversas add column if not exists desfecho jsonb;
alter table ia_atend_conversas add column if not exists opcoes jsonb not null default '[]'::jsonb;
alter table ia_atend_conversas add column if not exists processando_ate timestamptz;
create index if not exists ia_atend_conversas_sdr on ia_atend_conversas (sdr_id, iniciada_em desc);

create table if not exists ia_atend_turnos (
  id          bigint generated always as identity primary key,
  lead_id     uuid not null references qs_leads(id) on delete cascade,
  sdr_id      uuid references qs_users(id) on delete set null,
  em          timestamptz not null default now(),
  cliente     text,
  baloes      jsonb not null default '[]'::jsonb,
  enviados    integer not null default 0,
  chamadas    jsonb not null default '[]'::jsonb,
  avisos      jsonb not null default '[]'::jsonb,
  uso         jsonb,
  ms          integer,
  estado      text,
  erro        text
);
create index if not exists ia_atend_turnos_lead on ia_atend_turnos (lead_id, em desc);

alter table ia_atend_turnos enable row level security;
drop policy if exists ia_atend_turnos_gestor on ia_atend_turnos;
create policy ia_atend_turnos_gestor on ia_atend_turnos for select to authenticated using (qs_is_manager());
revoke all on ia_atend_turnos from anon;
grant select on ia_atend_turnos to authenticated;
