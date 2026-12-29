-- F002 — Pedidos de cartão virtual (Everton, 29/12/2026)
-- A área pede o cartão dentro do Card da venda; o Financeiro cola o cartão virtual;
-- a área copia e usa. Os dados do cartão ficam criptografados (a chave fica só na
-- função cartao-virtual, nunca no banco) e são apagados 7 dias depois do pedido.
-- Depois disso fica só o final (4 números), para saber qual cartão pagou qual venda.

create table if not exists public.stfv_pedidos_cartao (
  id               uuid primary key default gen_random_uuid(),
  qs_ref           text not null,               -- id da venda no Agente Pro
  qs_ref_nome      text,                        -- "Cód. XXXX · Cliente"
  qs_setor         text,
  qs_usuario       text not null,               -- e-mail de quem pediu
  valor            numeric(12,2) not null check (valor > 0),
  fornecedor       text not null,
  finalidade       text,
  status           text not null default 'aguardando'
                   check (status in ('aguardando','liberado','usado','cancelado')),
  dados_cifrados   text,                        -- número, nome, validade e CVV criptografados
  final            text check (final is null or final ~ '^\d{4}$'),
  liberado_por     text,
  liberado_em      timestamptz,
  usado_por        text,
  usado_em         timestamptz,
  cancelado_por    text,
  cancelado_em     timestamptz,
  motivo           text,
  apagado_em       timestamptz,
  criado_em        timestamptz not null default now()
);
create index if not exists stfv_pedidos_cartao_ref    on public.stfv_pedidos_cartao (qs_ref);
create index if not exists stfv_pedidos_cartao_status on public.stfv_pedidos_cartao (status, criado_em desc);

create table if not exists public.stfv_pedidos_cartao_log (
  id         bigserial primary key,
  pedido_id  uuid not null references public.stfv_pedidos_cartao(id) on delete cascade,
  acao       text not null,   -- pedido, liberado, copiou_numero, copiou_nome, copiou_validade, copiou_cvv, usado, cancelado, apagado
  quem       text,
  em         timestamptz not null default now()
);
create index if not exists stfv_pedidos_cartao_log_pedido on public.stfv_pedidos_cartao_log (pedido_id, em);

-- Acesso: só quem é do Financeiro (stfv_membro) LÊ. Gravar, só pela função (service role).
alter table public.stfv_pedidos_cartao     enable row level security;
alter table public.stfv_pedidos_cartao_log enable row level security;
drop policy if exists stfv_pedidos_cartao_ler on public.stfv_pedidos_cartao;
create policy stfv_pedidos_cartao_ler on public.stfv_pedidos_cartao for select using (stfv_membro());
drop policy if exists stfv_pedidos_cartao_log_ler on public.stfv_pedidos_cartao_log;
create policy stfv_pedidos_cartao_log_ler on public.stfv_pedidos_cartao_log for select using (stfv_membro());
revoke all on public.stfv_pedidos_cartao, public.stfv_pedidos_cartao_log from anon;
grant select on public.stfv_pedidos_cartao, public.stfv_pedidos_cartao_log to authenticated;

-- Limpeza de 7 dias: apaga número, nome, validade e CVV; fica o final.
create or replace function public.stfv_pedidos_cartao_apagar() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  with apagados as (
    update public.stfv_pedidos_cartao
       set dados_cifrados = null, apagado_em = now()
     where dados_cifrados is not null
       and criado_em < now() - interval '7 days'
    returning id
  ), log as (
    insert into public.stfv_pedidos_cartao_log (pedido_id, acao, quem)
    select id, 'apagado', 'automático (7 dias)' from apagados
  )
  select count(*) into n from apagados;
  return n;
end $$;
revoke all on function public.stfv_pedidos_cartao_apagar() from public, anon, authenticated;

select cron.unschedule('stfv-pedidos-cartao-apagar')
 where exists (select 1 from cron.job where jobname = 'stfv-pedidos-cartao-apagar');
select cron.schedule('stfv-pedidos-cartao-apagar', '17 * * * *', $$select public.stfv_pedidos_cartao_apagar()$$);
