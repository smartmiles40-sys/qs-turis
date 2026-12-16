-- 0528 — Pix agendado: o QS manda a cobrança pro cliente no dia do vencimento (15/12)
-- "Tem como colocarmos uma data para gerar esse pagamento? Lançar a venda e enviar o link
-- para o cliente automático no dia do vencimento?"
--
-- Uma linha = uma cobrança marcada (valor + dia) de um cartão do closer OU de uma venda do Rel/Ops.
-- O Pix só é gerado no dia (por isso as 48 h contam a partir do vencimento). `token` abre a
-- página pública /pix/<token>, com o botão de copiar.
--
--   agendado → enviando → enviado → pago | vencido
--   agendado ⇄ pausado · cancelado · falhou (não saiu: alguém precisa olhar)
--
-- Só cria coisa nova; não mexe em tabela existente. Pode rodar mais de uma vez.
-- Rodar isto NÃO liga o envio: ele nasce desligado (qs_settings 'pix_agendado').
-- Volta: drop table if exists public.qs_pix_agendados;

create table if not exists public.qs_pix_agendados (
  id            uuid primary key default gen_random_uuid(),
  token         uuid not null unique default gen_random_uuid(),
  negocio_id    uuid references public.qs_closer_negocios(id) on delete cascade,
  venda_id      uuid references public.qs_vendas(id) on delete cascade,
  setor         text not null check (setor in ('closer','rel','ops')),
  valor         numeric(12,2) not null check (valor > 0),
  vencimento    date not null,
  status        text not null default 'agendado' check (status in
                  ('agendado','pausado','enviando','enviado','pago','vencido','cancelado','falhou')),
  motivo        text,
  tentativas    int not null default 0,
  -- true = uma pessoa olhou um Pix parecido e clicou em Retomar
  conferido     boolean not null default false,
  -- O Pix do dia (função pix-qs do Financeiro - STFV)
  pix_id        text,
  copia_e_cola  text,
  pix_gerado_em timestamptz,
  enviado_em    timestamptz,
  wamid         text,
  lembrete_em   timestamptz,
  pago_em       timestamptz,
  criado_por    uuid references public.qs_users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint qs_pix_agendados_dono_check check (num_nonnulls(negocio_id, venda_id) = 1)
);

-- A mesma cobrança (venda + dia + valor) não entra duas vezes.
create unique index if not exists qs_pix_agendados_sem_repetir
  on public.qs_pix_agendados (coalesce(negocio_id, venda_id), vencimento, valor) where status <> 'cancelado';
create index if not exists qs_pix_agendados_fila on public.qs_pix_agendados (status, vencimento);

-- Ninguém lê direto pelo navegador: só o servidor (api/pix-agendado.js), que confere quem pode.
alter table public.qs_pix_agendados enable row level security;
revoke all on public.qs_pix_agendados from anon, authenticated;
grant select, insert, update, delete on public.qs_pix_agendados to service_role;

notify pgrst, 'reload schema';
