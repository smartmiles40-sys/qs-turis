-- F001_venda_contas_receber.sql — BANCO DO FINANCEIRO - STFV (nymdzxjcucdjsxrmazzx)
-- -----------------------------------------------------------------------------
-- VENDA → CONTAS A RECEBER (Everton, 23/12/2026): "se a gente já tem o código da
-- venda, porque o Pix foi gerado pela venda… já pode conciliar com base naquela
-- venda". Rodar no SQL Editor do projeto do FINANCEIRO (não no do QS).
--
-- 1) stfv_lancamentos ganha a ligação com a venda do Agente Pro:
--      qs_venda_id  → id da venda (qs_vendas.id)
--      qs_refs      → os códigos que os Pix/links dessa venda carregam
--                     (venda, Card do closer, cliente) — é por eles que a
--                     conciliação acha os títulos da venda
--      qs_situacao  → a_conferir · conferido · cancelado
-- 2) stfv_centro_expedicao: qual centro de custo é de cada expedição (os nomes
--    dos centros não batem 1:1 com as expedições; a Milena escolhe uma vez).
--
-- Não lança nada, não mexe em saldo. Idempotente: pode rodar de novo.
-- -----------------------------------------------------------------------------

alter table stfv_lancamentos add column if not exists qs_venda_id uuid;
alter table stfv_lancamentos add column if not exists qs_refs     text[];
alter table stfv_lancamentos add column if not exists qs_situacao text;
alter table stfv_lancamentos drop constraint if exists stfv_lancamentos_qs_situacao_check;
alter table stfv_lancamentos add constraint stfv_lancamentos_qs_situacao_check
  check (qs_situacao is null or qs_situacao in ('a_conferir', 'conferido', 'cancelado'));
create index if not exists stfv_lanc_qs_venda on stfv_lancamentos (qs_venda_id) where qs_venda_id is not null;
create index if not exists stfv_lanc_qs_refs  on stfv_lancamentos using gin (qs_refs) where qs_refs is not null;

create table if not exists stfv_centro_expedicao (
  expedicao_id    uuid primary key,
  expedicao_nome  text,
  centro_custo_id uuid not null references stfv_centros_custo(id) on delete cascade,
  atualizado_em   timestamptz not null default now()
);
alter table stfv_centro_expedicao enable row level security;
drop policy if exists stfv_membro_all on stfv_centro_expedicao;
create policy stfv_membro_all on stfv_centro_expedicao for all to authenticated
  using ((select stfv_membro())) with check ((select stfv_membro()));
revoke all on stfv_centro_expedicao from anon;
grant select, insert, update, delete on stfv_centro_expedicao to authenticated;

notify pgrst, 'reload schema';
