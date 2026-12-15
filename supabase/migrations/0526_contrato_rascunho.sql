-- 0526 — Rascunho do contrato (15/12)
-- O time comercial: "no local que colocamos os campos para emitir um contrato, não tem um botão
-- de salvar as informações, então toda vez que for sair eu tenho que colocar de novo os mesmos campos".
--
-- Guarda o que foi digitado na tela do contrato ANTES de enviar. Um rascunho por contrato:
--   • do cartão do closer (negocio_id) OU da venda do Rel/Ops sem cartão (venda_id, como na 0502);
--   • com venda_pessoa_id = o contrato daquela pessoa (0352); sem = o contrato único.
-- NÃO é contrato: não manda nada, não muda status nem etapa. Some quando o contrato é enviado.
-- `sugestao` = o que o QS sugeria na hora de salvar; serve pra saber o que a pessoa mudou à mão
-- (o resto continua acompanhando a venda e o cadastro).
--
-- Tem CPF e endereço: ninguém lê direto pelo navegador. Só o servidor (api/closer.js), que já
-- confere quem pode mexer no cartão/venda. Por isso RLS ligado e nenhuma policy.
--
-- Só cria coisa nova; não mexe em tabela existente. Pode rodar mais de uma vez.
-- Volta (apaga os rascunhos salvos): drop table if exists public.qs_contrato_rascunhos;

create table if not exists public.qs_contrato_rascunhos (
  id              uuid primary key default gen_random_uuid(),
  negocio_id      uuid references public.qs_closer_negocios(id) on delete cascade,
  venda_id        uuid references public.qs_vendas(id) on delete cascade,
  venda_pessoa_id uuid references public.qs_venda_pessoas(id) on delete cascade,
  -- Uma linha por contrato (o servidor grava por cima usando esta chave).
  chave           text generated always as
                    (coalesce(negocio_id, venda_id)::text || ':' || coalesce(venda_pessoa_id::text, '')) stored,
  campos          jsonb not null,
  sugestao        jsonb not null default '{}'::jsonb,
  salvo_por       uuid references public.qs_users(id) on delete set null,
  salvo_em        timestamptz not null default now(),
  constraint qs_contrato_rascunhos_dono_check check (num_nonnulls(negocio_id, venda_id) = 1),
  constraint qs_contrato_rascunhos_campos_check check (jsonb_typeof(campos) = 'object' and jsonb_typeof(sugestao) = 'object'),
  constraint qs_contrato_rascunhos_chave_uq unique (chave)
);

create index if not exists qs_contrato_rascunhos_negocio on public.qs_contrato_rascunhos (negocio_id);
create index if not exists qs_contrato_rascunhos_venda   on public.qs_contrato_rascunhos (venda_id);

alter table public.qs_contrato_rascunhos enable row level security;
revoke all on public.qs_contrato_rascunhos from anon, authenticated;
grant select, insert, update, delete on public.qs_contrato_rascunhos to service_role;

notify pgrst, 'reload schema';
