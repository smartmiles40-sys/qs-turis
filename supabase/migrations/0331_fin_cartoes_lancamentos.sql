-- 0331_fin_cartoes_lancamentos.sql
-- -----------------------------------------------------------------------------
-- CARTÕES DA EMPRESA (2/4): LANÇAMENTOS, FATURAS, PARCELAS E LIMITE (06/11/2026).
--
--   • fin_cartao_lancamentos → o gasto: cartão, data, descrição, fornecedor,
--     valor (BRL ou moeda estrangeira com câmbio e IOF → valor_brl), parcelas,
--     CENTRO DE CUSTO (obrigatório), categoria, expedição (opcional), quem pediu,
--     o pedido de pagamento da Central (0201) e observação.
--     Status: provisionado (reserva o limite: "vou gastar") → realizado (compra
--     feita) → conciliado (bateu com a fatura) · cancelado · estornado.
--   • fin_cartao_faturas → uma por cartão (o físico; virtual-filho cai na do
--     pai) e mês de FECHAMENTO. Nasce sozinha quando a 1ª parcela cai nela.
--     Paga (pago_em) = libera o limite.
--   • fin_cartao_parcelas → geradas pelo banco a partir do lançamento, cada uma
--     na fatura certa pelo dia de fechamento (MESMA regra de
--     src/fin/cartoes/contas.ts — os testes em tests/fin/ descrevem).
--   • fin_cartao_fatura_ajustes → diferenças da fatura (taxa, IOF, juros,
--     anuidade, estorno, crédito).
--   • fin_cartao_anexos → comprovante do gasto ou PDF da fatura (bucket privado
--     fin-cartoes; pasta = id do lançamento ou da fatura), padrão fin_pag_anexos.
--
-- LIMITE: usado = parcelas de lançamentos provisionados/realizados/conciliados
-- em faturas ainda NÃO pagas (+ ajustes dessas faturas). Lançar acima do
-- disponível exige motivo (estouro_motivo) — o banco recusa sem ele
-- (mensagem começa com "LIMITE:" pra tela reconhecer).
--
-- Débito: sem fatura e sem limite (não gera parcelas; sempre à vista).
-- Idempotente. Depende de 0126, 0201, 0330.
-- -----------------------------------------------------------------------------
set lock_timeout = '5s';

-- ── 1) Contas de data (iguais às de contas.ts) ──────────────────────────────
-- Dia `p_dia` no mês, sem passar do último dia (31 em fevereiro → 28/29).
create or replace function fin_cartao_dia(p_ano int, p_mes int, p_dia int) returns date
language sql immutable set search_path = public as $$
  select make_date(p_ano, p_mes, least(greatest(p_dia, 1),
         extract(day from (make_date(p_ano, p_mes, 1) + interval '1 month - 1 day'))::int));
$$;

-- Competência (1º dia do mês em que a fatura FECHA) de uma compra:
-- antes do dia de fechamento → este mês; no dia ou depois → mês seguinte.
create or replace function fin_cartao_competencia(p_data date, p_fech int) returns date
language sql immutable set search_path = public as $$
  select case when p_data < fin_cartao_dia(extract(year from p_data)::int, extract(month from p_data)::int, p_fech)
              then date_trunc('month', p_data)::date
              else (date_trunc('month', p_data) + interval '1 month')::date end;
$$;

-- Fechamento e vencimento da fatura de uma competência.
create or replace function fin_cartao_fatura_datas(p_comp date, p_fech int, p_venc int, out fechamento date, out vencimento date)
language plpgsql immutable set search_path = public as $$
declare
  v date := case when p_venc > p_fech then p_comp else (p_comp + interval '1 month')::date end;
begin
  fechamento := fin_cartao_dia(extract(year from p_comp)::int, extract(month from p_comp)::int, p_fech);
  vencimento := fin_cartao_dia(extract(year from v)::int, extract(month from v)::int, p_venc);
end $$;

revoke all on function fin_cartao_dia(int, int, int) from public, anon;
revoke all on function fin_cartao_competencia(date, int) from public, anon;
revoke all on function fin_cartao_fatura_datas(date, int, int) from public, anon;
grant execute on function fin_cartao_dia(int, int, int), fin_cartao_competencia(date, int), fin_cartao_fatura_datas(date, int, int) to authenticated;

-- ── 2) Tabelas ──────────────────────────────────────────────────────────────
create table if not exists fin_cartao_lancamentos (
  id              uuid primary key default gen_random_uuid(),
  cartao_id       uuid not null references fin_cartoes(id) on delete restrict,
  data_compra     date not null,
  descricao       text not null check (length(trim(descricao)) between 2 and 200),
  fornecedor      text check (fornecedor is null or length(fornecedor) <= 120),
  moeda           text not null default 'BRL' check (moeda in ('BRL','USD','EUR','GBP','CLP','ARS','JPY')),
  valor_moeda     numeric(14,2) not null check (valor_moeda > 0),
  cambio          numeric(12,6) not null default 1 check (cambio > 0),
  iof_pct         numeric(6,3) not null default 0 check (iof_pct between 0 and 20),
  valor_brl       numeric(14,2) not null check (valor_brl > 0),
  parcelas        int not null default 1 check (parcelas between 1 and 48),
  centro_custo_id uuid not null references fin_centros_custo(id) on delete restrict,
  categoria_id    uuid references fin_categorias_gasto(id) on delete set null,
  expedicao_id    uuid references expedicoes(id) on delete set null,
  expedicao_nome  text,  -- foto do nome (o Financeiro não lê a tabela expedicoes)
  pedido_por_id   uuid references qs_users(id) on delete set null,
  pedido_setor    text check (pedido_setor is null or pedido_setor in ('comercial','marketing','operacional','relacionamento','financeiro','administrativo')),
  solicitacao_id  uuid references qs_solicitacoes(id) on delete set null,
  status          text not null default 'realizado' check (status in ('provisionado','realizado','conciliado','cancelado','estornado')),
  status_motivo   text check (status_motivo is null or length(status_motivo) <= 500),
  estouro_motivo  text check (estouro_motivo is null or length(estouro_motivo) <= 500),
  obs             text check (obs is null or length(obs) <= 1000),
  criado_em       timestamptz not null default now(),
  criado_por      uuid default auth.uid() references qs_users(id) on delete set null,
  atualizado_em   timestamptz not null default now(),
  atualizado_por  uuid references qs_users(id) on delete set null
);
create index if not exists fin_cartao_lanc_cartao on fin_cartao_lancamentos (cartao_id, data_compra desc);
create index if not exists fin_cartao_lanc_data on fin_cartao_lancamentos (data_compra desc);
create index if not exists fin_cartao_lanc_centro on fin_cartao_lancamentos (centro_custo_id, data_compra);
create index if not exists fin_cartao_lanc_exp on fin_cartao_lancamentos (expedicao_id) where expedicao_id is not null;
create index if not exists fin_cartao_lanc_sol on fin_cartao_lancamentos (solicitacao_id) where solicitacao_id is not null;

create table if not exists fin_cartao_faturas (
  id             uuid primary key default gen_random_uuid(),
  cartao_id      uuid not null references fin_cartoes(id) on delete restrict,
  competencia    date not null check (extract(day from competencia) = 1),
  fechamento     date not null,
  vencimento     date not null,
  pago_em        date,
  valor_pago     numeric(14,2) check (valor_pago is null or valor_pago >= 0),
  pago_por       uuid references qs_users(id) on delete set null,
  obs            text check (obs is null or length(obs) <= 1000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid references qs_users(id) on delete set null,
  unique (cartao_id, competencia)
);
create index if not exists fin_cartao_faturas_venc on fin_cartao_faturas (vencimento) where pago_em is null;

create table if not exists fin_cartao_parcelas (
  id               uuid primary key default gen_random_uuid(),
  lancamento_id    uuid not null references fin_cartao_lancamentos(id) on delete cascade,
  numero           int not null check (numero >= 1),
  total            int not null check (total >= 1),
  valor            numeric(14,2) not null check (valor > 0),
  fatura_id        uuid not null references fin_cartao_faturas(id) on delete restrict,
  conciliado       boolean not null default false,
  conciliado_em    timestamptz,
  conciliado_por   uuid references qs_users(id) on delete set null,
  valor_fatura     numeric(14,2),  -- o que veio na fatura (se diferente do previsto)
  diferenca_motivo text check (diferenca_motivo is null or length(diferenca_motivo) <= 300),
  unique (lancamento_id, numero)
);
create index if not exists fin_cartao_parcelas_fatura on fin_cartao_parcelas (fatura_id);

create table if not exists fin_cartao_fatura_ajustes (
  id         uuid primary key default gen_random_uuid(),
  fatura_id  uuid not null references fin_cartao_faturas(id) on delete cascade,
  cartao_id  uuid references fin_cartoes(id) on delete set null,  -- preenchido pelo gatilho (histórico)
  tipo       text not null check (tipo in ('taxa','iof','juros','anuidade','estorno','credito','outro')),
  descricao  text not null check (length(trim(descricao)) between 2 and 200),
  valor      numeric(14,2) not null check (valor <> 0),  -- + cobrança a mais · − crédito/estorno
  centro_custo_id uuid references fin_centros_custo(id) on delete set null,
  criado_em  timestamptz not null default now(),
  criado_por uuid default auth.uid() references qs_users(id) on delete set null
);
create index if not exists fin_cartao_ajustes_fatura on fin_cartao_fatura_ajustes (fatura_id);

create table if not exists fin_cartao_anexos (
  id            uuid primary key default gen_random_uuid(),
  lancamento_id uuid references fin_cartao_lancamentos(id) on delete cascade,
  fatura_id     uuid references fin_cartao_faturas(id) on delete cascade,
  path          text not null unique,
  nome          text not null,
  enviado_por   uuid default auth.uid() references qs_users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  constraint fin_cartao_anexos_um check ((lancamento_id is null) <> (fatura_id is null))
);
create index if not exists fin_cartao_anexos_lanc on fin_cartao_anexos (lancamento_id) where lancamento_id is not null;
create index if not exists fin_cartao_anexos_fat on fin_cartao_anexos (fatura_id) where fatura_id is not null;

-- ── 3) Uso do limite ────────────────────────────────────────────────────────
-- Quanto a CONTA (cartão físico + virtuais) está usando: parcelas ativas em
-- faturas não pagas + ajustes dessas faturas. p_excluir = lançamento a ignorar.
create or replace function fin_cartao_uso_conta(p_conta uuid, p_excluir uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(p.valor)
                     from fin_cartao_parcelas p
                     join fin_cartao_lancamentos l on l.id = p.lancamento_id
                     join fin_cartao_faturas f on f.id = p.fatura_id
                    where f.cartao_id = p_conta and f.pago_em is null
                      and l.status in ('provisionado','realizado','conciliado')
                      and l.id is distinct from p_excluir), 0)
       + coalesce((select sum(a.valor) from fin_cartao_fatura_ajustes a join fin_cartao_faturas f on f.id = a.fatura_id
                    where f.cartao_id = p_conta and f.pago_em is null), 0);
$$;
-- Quanto UM cartão (o virtual com sublimite) está usando.
create or replace function fin_cartao_uso_proprio(p_cartao uuid, p_excluir uuid default null) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(p.valor), 0)
    from fin_cartao_parcelas p
    join fin_cartao_lancamentos l on l.id = p.lancamento_id
    join fin_cartao_faturas f on f.id = p.fatura_id
   where l.cartao_id = p_cartao and f.pago_em is null
     and l.status in ('provisionado','realizado','conciliado')
     and l.id is distinct from p_excluir;
$$;
revoke all on function fin_cartao_uso_conta(uuid, uuid) from public, anon, authenticated;
revoke all on function fin_cartao_uso_proprio(uuid, uuid) from public, anon, authenticated;

create or replace function fin_cartao_dinheiro(p numeric) returns text
language sql immutable set search_path = public as $$
  select 'R$ ' || translate(to_char(coalesce(p, 0), 'FM999,999,999,990.00'), ',.', '.,');
$$;

-- ── 4) Antes de gravar: normaliza, calcula o valor em reais e confere o limite ─
create or replace function fin_cartao_lanc_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c        fin_cartoes;
  pai      fin_cartoes;
  v_lim    numeric;
  v_disp   numeric;
  v_sub    numeric;
  v_ocupa  boolean;
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro lança gastos no cartão.'; end if;
  new.descricao := trim(new.descricao);
  new.fornecedor := nullif(trim(coalesce(new.fornecedor, '')), '');
  new.obs := nullif(trim(coalesce(new.obs, '')), '');
  new.estouro_motivo := nullif(trim(coalesce(new.estouro_motivo, '')), '');
  new.status_motivo := nullif(trim(coalesce(new.status_motivo, '')), '');

  select * into c from fin_cartoes where id = new.cartao_id;
  if c.id is null then raise exception 'Cartão não encontrado.'; end if;
  if (tg_op = 'INSERT' or new.cartao_id is distinct from old.cartao_id) and not c.ativo then
    raise exception 'O cartão % está desativado.', c.apelido;
  end if;
  if (tg_op = 'INSERT' or new.centro_custo_id is distinct from old.centro_custo_id)
     and not exists (select 1 from fin_centros_custo x where x.id = new.centro_custo_id and x.ativo) then
    raise exception 'Escolha um centro de custo ativo.';
  end if;
  if new.data_compra > (now() at time zone 'America/Sao_Paulo')::date + 400 then
    raise exception 'Data da compra muito longe no futuro.';
  end if;
  if c.tipo = 'debito' then new.parcelas := 1; end if;

  -- Valor em reais (BRL: câmbio 1, sem IOF).
  if new.moeda = 'BRL' then new.cambio := 1; new.iof_pct := 0; end if;
  new.valor_brl := round(new.valor_moeda * new.cambio * (1 + new.iof_pct / 100), 2);

  -- Foto do nome da expedição.
  if new.expedicao_id is null then new.expedicao_nome := null;
  elsif tg_op = 'INSERT' or new.expedicao_id is distinct from old.expedicao_id or new.expedicao_nome is null then
    select coalesce(nullif(e.nome, ''), e.codigo) into new.expedicao_nome from expedicoes e where e.id = new.expedicao_id;
    if not found then raise exception 'Essa expedição não existe mais.'; end if;
  end if;

  -- Status cancelado/estornado pede motivo.
  if new.status in ('cancelado','estornado') and (tg_op = 'INSERT' or old.status is distinct from new.status) and new.status_motivo is null then
    raise exception 'Diga o motivo do %.', case new.status when 'cancelado' then 'cancelamento' else 'estorno' end;
  end if;

  -- Limite: só quando este gasto passa a ocupar mais do que ocupava.
  v_ocupa := new.status in ('provisionado','realizado','conciliado');
  if v_ocupa and c.tipo <> 'debito' and (tg_op = 'INSERT'
      or new.cartao_id is distinct from old.cartao_id
      or new.valor_brl > old.valor_brl
      or old.status not in ('provisionado','realizado','conciliado')) then
    if c.pai_id is not null then select * into pai from fin_cartoes where id = c.pai_id; end if;
    v_lim := coalesce(pai.limite, c.limite);
    if c.pai_id is null then
      v_disp := c.limite - fin_cartao_uso_conta(c.id, case when tg_op = 'UPDATE' then new.id end);
    else
      v_disp := pai.limite - fin_cartao_uso_conta(pai.id, case when tg_op = 'UPDATE' then new.id end);
      if c.limite is not null then
        v_sub := c.limite - fin_cartao_uso_proprio(c.id, case when tg_op = 'UPDATE' then new.id end);
        v_disp := least(v_disp, v_sub);
      end if;
    end if;
    if v_lim is not null and new.valor_brl > v_disp and new.estouro_motivo is null then
      raise exception 'LIMITE: o cartão % (final %) tem % disponível e este gasto é de %. Para lançar mesmo assim, diga o motivo.',
        c.apelido, c.final, fin_cartao_dinheiro(greatest(v_disp, 0)), fin_cartao_dinheiro(new.valor_brl)
        using errcode = 'P0001';
    end if;
  end if;
  return new;
end $$;
revoke all on function fin_cartao_lanc_antes() from public, anon, authenticated;

-- ── 5) Depois de gravar: (re)gera as parcelas nas faturas certas ────────────
create or replace function fin_cartao_lanc_parcelas() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  c       fin_cartoes;
  v_conta uuid;
  v_fech  int;
  v_venc  int;
  v_comp0 date;
  v_comp  date;
  v_fat   uuid;
  v_pago  date;
  v_cent  bigint;
  v_base  bigint;
  v_sobra bigint;
  d       record;
  i       int;
begin
  if tg_op = 'UPDATE' and new.cartao_id is not distinct from old.cartao_id and new.data_compra is not distinct from old.data_compra
     and new.valor_brl is not distinct from old.valor_brl and new.parcelas is not distinct from old.parcelas then
    return new;  -- só mudou status/centro/descrição: parcelas ficam
  end if;
  if tg_op = 'UPDATE' then
    if exists (select 1 from fin_cartao_parcelas p join fin_cartao_faturas f on f.id = p.fatura_id
                where p.lancamento_id = new.id and (p.conciliado or f.pago_em is not null)) then
      raise exception 'Este gasto já tem parcela conciliada ou em fatura paga — desfaça a conciliação/pagamento antes de mudar cartão, data, valor ou parcelas.';
    end if;
    delete from fin_cartao_parcelas where lancamento_id = new.id;
  end if;

  select * into c from fin_cartoes where id = new.cartao_id;
  if c.tipo = 'debito' then return new; end if;  -- débito: sem fatura
  v_conta := coalesce(c.pai_id, c.id);
  select dia_fechamento, dia_vencimento into v_fech, v_venc from fin_cartoes where id = v_conta;

  v_comp0 := fin_cartao_competencia(new.data_compra, v_fech);
  v_cent := round(new.valor_brl * 100)::bigint;
  v_base := v_cent / new.parcelas;            -- divisão inteira
  v_sobra := v_cent - v_base * new.parcelas;  -- centavos que sobram → 1ª parcela
  for i in 1..new.parcelas loop
    v_comp := (v_comp0 + make_interval(months => i - 1))::date;
    select * into d from fin_cartao_fatura_datas(v_comp, v_fech, v_venc);
    insert into fin_cartao_faturas (cartao_id, competencia, fechamento, vencimento)
    values (v_conta, v_comp, d.fechamento, d.vencimento)
    on conflict (cartao_id, competencia) do nothing;
    select id, pago_em into v_fat, v_pago from fin_cartao_faturas where cartao_id = v_conta and competencia = v_comp;
    if v_pago is not null then
      raise exception 'A fatura de % do cartão % já foi paga. Confira a data da compra (ou desfaça o pagamento da fatura antes).',
        to_char(v_comp, 'MM/YYYY'), c.apelido;
    end if;
    insert into fin_cartao_parcelas (lancamento_id, numero, total, valor, fatura_id)
    values (new.id, i, new.parcelas, (case when i = 1 then v_base + v_sobra else v_base end)::numeric / 100, v_fat);
  end loop;
  return new;
end $$;
revoke all on function fin_cartao_lanc_parcelas() from public, anon, authenticated;

drop trigger if exists trg_fin_cartao_lanc_antes on fin_cartao_lancamentos;
create trigger trg_fin_cartao_lanc_antes before insert or update on fin_cartao_lancamentos for each row execute function fin_cartao_lanc_antes();
drop trigger if exists trg_fin_cartao_lanc_carimbo on fin_cartao_lancamentos;
create trigger trg_fin_cartao_lanc_carimbo before update on fin_cartao_lancamentos for each row execute function fin_cartao_carimbo();
drop trigger if exists trg_fin_cartao_lanc_parcelas on fin_cartao_lancamentos;
create trigger trg_fin_cartao_lanc_parcelas after insert or update on fin_cartao_lancamentos for each row execute function fin_cartao_lanc_parcelas();
drop trigger if exists trg_fin_cartao_lanc_hist on fin_cartao_lancamentos;
create trigger trg_fin_cartao_lanc_hist after insert or update or delete on fin_cartao_lancamentos for each row execute function fin_cartao_auditar('lancamento');

drop trigger if exists trg_fin_cartao_faturas_carimbo on fin_cartao_faturas;
create trigger trg_fin_cartao_faturas_carimbo before update on fin_cartao_faturas for each row execute function fin_cartao_carimbo();
drop trigger if exists trg_fin_cartao_faturas_hist on fin_cartao_faturas;
create trigger trg_fin_cartao_faturas_hist after update on fin_cartao_faturas for each row execute function fin_cartao_auditar('fatura');
drop trigger if exists trg_fin_cartao_parcelas_hist on fin_cartao_parcelas;
create trigger trg_fin_cartao_parcelas_hist after update on fin_cartao_parcelas for each row execute function fin_cartao_auditar('parcela');

-- Ajuste: guarda o cartão (pro histórico) e não entra em fatura paga.
create or replace function fin_cartao_ajuste_antes() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  f fin_cartao_faturas;
begin
  select * into f from fin_cartao_faturas where id = coalesce(new.fatura_id, old.fatura_id);
  if f.pago_em is not null then raise exception 'Fatura já paga — desfaça o pagamento antes de mexer nas diferenças.'; end if;
  if tg_op = 'DELETE' then return old; end if;
  new.cartao_id := f.cartao_id;
  new.descricao := trim(new.descricao);
  return new;
end $$;
revoke all on function fin_cartao_ajuste_antes() from public, anon, authenticated;
drop trigger if exists trg_fin_cartao_ajuste_antes on fin_cartao_fatura_ajustes;
create trigger trg_fin_cartao_ajuste_antes before insert or update or delete on fin_cartao_fatura_ajustes for each row execute function fin_cartao_ajuste_antes();
drop trigger if exists trg_fin_cartao_ajuste_hist on fin_cartao_fatura_ajustes;
create trigger trg_fin_cartao_ajuste_hist after insert or update or delete on fin_cartao_fatura_ajustes for each row execute function fin_cartao_auditar('ajuste');

-- Mudou o dia de fechamento/vencimento do cartão: acerta as datas das faturas
-- ainda não pagas (as parcelas continuam nas competências em que estão).
create or replace function fin_cartoes_redatar_faturas() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.dia_fechamento is distinct from old.dia_fechamento or new.dia_vencimento is distinct from old.dia_vencimento then
    update fin_cartao_faturas f
       set fechamento = (fin_cartao_fatura_datas(f.competencia, new.dia_fechamento, new.dia_vencimento)).fechamento,
           vencimento = (fin_cartao_fatura_datas(f.competencia, new.dia_fechamento, new.dia_vencimento)).vencimento
     where f.cartao_id = new.id and f.pago_em is null and new.dia_fechamento is not null and new.dia_vencimento is not null;
  end if;
  return new;
end $$;
revoke all on function fin_cartoes_redatar_faturas() from public, anon, authenticated;
drop trigger if exists trg_fin_cartoes_redatar on fin_cartoes;
create trigger trg_fin_cartoes_redatar after update of dia_fechamento, dia_vencimento on fin_cartoes for each row execute function fin_cartoes_redatar_faturas();

-- ── 6) RLS ──────────────────────────────────────────────────────────────────
alter table fin_cartao_lancamentos    enable row level security;
alter table fin_cartao_faturas        enable row level security;
alter table fin_cartao_parcelas       enable row level security;
alter table fin_cartao_fatura_ajustes enable row level security;
alter table fin_cartao_anexos         enable row level security;

drop policy if exists fin_cartao_lanc_ler on fin_cartao_lancamentos;
create policy fin_cartao_lanc_ler on fin_cartao_lancamentos for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_cartao_lanc_criar on fin_cartao_lancamentos;
create policy fin_cartao_lanc_criar on fin_cartao_lancamentos for insert to authenticated with check ((select fin_tem_acesso()));
drop policy if exists fin_cartao_lanc_editar on fin_cartao_lancamentos;
create policy fin_cartao_lanc_editar on fin_cartao_lancamentos for update to authenticated using ((select fin_tem_acesso())) with check ((select fin_tem_acesso()));

drop policy if exists fin_cartao_faturas_ler on fin_cartao_faturas;
create policy fin_cartao_faturas_ler on fin_cartao_faturas for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_cartao_parcelas_ler on fin_cartao_parcelas;
create policy fin_cartao_parcelas_ler on fin_cartao_parcelas for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_cartao_anexos_ler on fin_cartao_anexos;
create policy fin_cartao_anexos_ler on fin_cartao_anexos for select to authenticated using ((select fin_tem_acesso()));

drop policy if exists fin_cartao_ajustes_ler on fin_cartao_fatura_ajustes;
create policy fin_cartao_ajustes_ler on fin_cartao_fatura_ajustes for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_cartao_ajustes_criar on fin_cartao_fatura_ajustes;
create policy fin_cartao_ajustes_criar on fin_cartao_fatura_ajustes for insert to authenticated with check ((select fin_tem_acesso()));
drop policy if exists fin_cartao_ajustes_apagar on fin_cartao_fatura_ajustes;
create policy fin_cartao_ajustes_apagar on fin_cartao_fatura_ajustes for delete to authenticated using ((select fin_tem_acesso()));

revoke all on fin_cartao_lancamentos, fin_cartao_faturas, fin_cartao_parcelas, fin_cartao_fatura_ajustes, fin_cartao_anexos from anon;
revoke insert, update, delete, truncate on fin_cartao_faturas, fin_cartao_parcelas, fin_cartao_anexos from authenticated;
revoke delete, truncate on fin_cartao_lancamentos from authenticated;
revoke update, truncate on fin_cartao_fatura_ajustes from authenticated;
grant select, insert, update on fin_cartao_lancamentos to authenticated;
grant select, insert, delete on fin_cartao_fatura_ajustes to authenticated;
grant select on fin_cartao_faturas, fin_cartao_parcelas, fin_cartao_anexos to authenticated;

-- ── 7) Bucket dos comprovantes (privado; só o Financeiro) ───────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fin-cartoes', 'fin-cartoes', false, 15728640,
        array['application/pdf','image/png','image/jpeg','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

drop policy if exists fin_cartoes_arq_ler on storage.objects;
create policy fin_cartoes_arq_ler on storage.objects for select to authenticated
  using (bucket_id = 'fin-cartoes' and (select fin_tem_acesso()));
drop policy if exists fin_cartoes_arq_subir on storage.objects;
create policy fin_cartoes_arq_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'fin-cartoes' and (select fin_tem_acesso()));
drop policy if exists fin_cartoes_arq_apagar on storage.objects;
create policy fin_cartoes_arq_apagar on storage.objects for delete to authenticated
  using (bucket_id = 'fin-cartoes' and (select fin_tem_acesso()));
