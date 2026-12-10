-- =============================================================================
-- 0520 — ABERTURA DO LEAD NOVO EM 1 MINUTO (Bruno, 10/12/2026)
-- "Quando o lead chegar vamos ter 2 condições: se ele mandar mensagem em até
--  1 minuto, nós não mandamos template e a IA já faz o primeiro atendimento.
--  Se não mandar, enviamos uma mensagem padrão pra forçar ele a responder e
--  começarmos o atendimento com a IA."
--
-- Uma linha por lead novo que passou pelo vigia (api/_aberturaLead.js, cron de
-- 1 em 1 minuto). `lead_id` é a chave: o mesmo lead nunca recebe duas vezes.
--   estado: processando | cliente_escreveu | enviado | pulado | falhou
-- A configuração (ligado, modelo de cada SDR) fica em qs_settings.abertura_lead.
-- Só o servidor (service_role) lê e grava: RLS ligada sem política.
-- =============================================================================

create table if not exists qs_lead_abertura (
  lead_id uuid primary key references qs_leads(id) on delete cascade,
  sdr_id uuid,
  phone_number_id text,
  estado text not null default 'processando'
    check (estado in ('processando','cliente_escreveu','enviado','pulado','falhou')),
  motivo text check (char_length(motivo) <= 500),
  modelo text,
  wamid text,
  lead_criado_em timestamptz,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create index if not exists qs_lead_abertura_criado on qs_lead_abertura (criado_em desc);

alter table qs_lead_abertura enable row level security;
revoke all on qs_lead_abertura from anon, authenticated;
