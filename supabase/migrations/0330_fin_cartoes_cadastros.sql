-- 0330_fin_cartoes_cadastros.sql
-- -----------------------------------------------------------------------------
-- CARTÕES DA EMPRESA + CENTRO DE CUSTO (Bruno, 06/11/2026):
--   "Vamos cadastrar todos os cartões que hoje usamos e toda vez que tivermos
--    gastos no cartão deve ser provisionado qual foi o cartão que foi usado, e
--    criarmos o centro de custo. […] precisamos ter sempre todas as informações
--    muito bem amarradas, até mesmo para não estourarmos limites e conseguirmos
--    fazer todo centro de custos! Isso eu preciso que seja muito completo."
--
-- Esta é a parte de CADASTROS (as outras: 0331 lançamentos/faturas, 0332 ações,
-- 0333 visões):
--   • fin_centros_custo     → as ÁREAS (Comercial, Marketing, Operacional,
--                             Relacionamento, Financeiro, Administrativo). O
--                             Financeiro cria, renomeia e desativa.
--   • fin_categorias_gasto  → aéreo, hospedagem, tráfego pago… (pros relatórios).
--   • fin_cartoes           → só os 4 ÚLTIMOS dígitos (nunca número, CVV ou
--                             validade). Virtual pode ser "filho" de um físico e
--                             DIVIDIR o limite dele (fatura e dias são do pai;
--                             o limite do filho, se tiver, é um sublimite).
--                             Cadastro e limite: só quem CONFIGURA (admin e
--                             gestor do Financeiro — fin_pode_configurar, 0126).
--   • fin_cartao_historico  → quem criou / alterou / cancelou o quê (auditoria
--                             por gatilho, também usado na 0331).
--
-- Acesso: só Financeiro e admin (fin_tem_acesso). Nada para anon.
-- Idempotente.
-- -----------------------------------------------------------------------------
set lock_timeout = '5s';

-- ── 1) Carimbo de "atualizado em/por" ───────────────────────────────────────
create or replace function fin_cartao_carimbo() returns trigger
language plpgsql set search_path = public as $$
begin
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;
revoke all on function fin_cartao_carimbo() from public, anon, authenticated;

-- ── 2) Histórico (auditoria) ────────────────────────────────────────────────
create table if not exists fin_cartao_historico (
  id            bigserial primary key,
  entidade      text not null check (entidade in ('centro','categoria','cartao','lancamento','fatura','ajuste','parcela')),
  registro_id   uuid not null,
  lancamento_id uuid,
  cartao_id     uuid,
  acao          text not null,
  mudancas      jsonb,
  autor_id      uuid default auth.uid(),
  autor_nome    text,
  em            timestamptz not null default now()
);
create index if not exists fin_cartao_hist_reg on fin_cartao_historico (entidade, registro_id, em desc);
create index if not exists fin_cartao_hist_lanc on fin_cartao_historico (lancamento_id, em desc) where lancamento_id is not null;
create index if not exists fin_cartao_hist_cartao on fin_cartao_historico (cartao_id, em desc) where cartao_id is not null;

-- Um gatilho só pra todas as tabelas: TG_ARGV[0] = entidade.
-- No UPDATE grava só os campos que mudaram ({campo: {de, para}}).
create or replace function fin_cartao_auditar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_ent   text := tg_argv[0];
  v_novo  jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_velho jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_reg   jsonb := coalesce(v_novo, v_velho);
  v_mud   jsonb;
  v_acao  text;
begin
  if tg_op = 'INSERT' then
    v_acao := 'criou';
    v_mud := v_novo - 'criado_em' - 'atualizado_em' - 'atualizado_por' - 'criado_por';
  elsif tg_op = 'DELETE' then
    v_acao := 'apagou';
    v_mud := v_velho;
  else
    select jsonb_object_agg(n.key, jsonb_build_object('de', o.value, 'para', n.value)) into v_mud
      from jsonb_each(v_novo) n join jsonb_each(v_velho) o using (key)
     where n.value is distinct from o.value and n.key not in ('atualizado_em', 'atualizado_por');
    if v_mud is null then return new; end if;  -- nada de verdade mudou
    v_acao := case
      when v_mud ? 'status' and v_novo->>'status' = 'cancelado' then 'cancelou'
      when v_mud ? 'status' and v_novo->>'status' = 'estornado' then 'estornou'
      when v_mud ? 'status' and v_novo->>'status' = 'conciliado' then 'conciliou'
      when v_mud ? 'ativo' and (v_novo->>'ativo')::boolean = false then 'desativou'
      when v_mud ? 'ativo' and (v_novo->>'ativo')::boolean = true then 'reativou'
      when v_mud ? 'pago_em' and v_novo->>'pago_em' is not null then 'pagou'
      when v_mud ? 'pago_em' and v_novo->>'pago_em' is null then 'desfez o pagamento'
      when v_mud ? 'conciliado' and (v_novo->>'conciliado')::boolean then 'conciliou'
      when v_mud ? 'conciliado' then 'desfez a conciliação'
      else 'alterou' end;
  end if;
  insert into fin_cartao_historico (entidade, registro_id, lancamento_id, cartao_id, acao, mudancas, autor_id, autor_nome)
  values (v_ent, (v_reg->>'id')::uuid,
          case when v_ent = 'lancamento' then (v_reg->>'id')::uuid else nullif(v_reg->>'lancamento_id', '')::uuid end,
          case when v_ent = 'cartao' then (v_reg->>'id')::uuid else nullif(v_reg->>'cartao_id', '')::uuid end,
          v_acao, v_mud, auth.uid(), qs_eu_nome());
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function fin_cartao_auditar() from public, anon, authenticated;

alter table fin_cartao_historico enable row level security;
drop policy if exists fin_cartao_hist_ler on fin_cartao_historico;
create policy fin_cartao_hist_ler on fin_cartao_historico for select to authenticated using ((select fin_tem_acesso()));
revoke all on fin_cartao_historico from anon;
revoke insert, update, delete, truncate on fin_cartao_historico from authenticated;
grant select on fin_cartao_historico to authenticated;
revoke all on sequence fin_cartao_historico_id_seq from anon, authenticated;

-- ── 3) Centros de custo ─────────────────────────────────────────────────────
create table if not exists fin_centros_custo (
  id             uuid primary key default gen_random_uuid(),
  nome           text not null check (length(trim(nome)) between 2 and 60),
  ordem          int not null default 100,
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  criado_por     uuid default auth.uid() references qs_users(id) on delete set null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid references qs_users(id) on delete set null
);
create unique index if not exists fin_centros_custo_nome on fin_centros_custo (lower(trim(nome)));

insert into fin_centros_custo (nome, ordem)
select v.nome, v.ordem
  from (values ('Comercial', 1), ('Marketing', 2), ('Operacional', 3), ('Relacionamento', 4), ('Financeiro', 5), ('Administrativo', 6)) v(nome, ordem)
 where not exists (select 1 from fin_centros_custo c where lower(trim(c.nome)) = lower(v.nome));

-- ── 4) Categorias de gasto ──────────────────────────────────────────────────
create table if not exists fin_categorias_gasto (
  id             uuid primary key default gen_random_uuid(),
  nome           text not null check (length(trim(nome)) between 2 and 60),
  ordem          int not null default 100,
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  criado_por     uuid default auth.uid() references qs_users(id) on delete set null,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid references qs_users(id) on delete set null
);
create unique index if not exists fin_categorias_gasto_nome on fin_categorias_gasto (lower(trim(nome)));

insert into fin_categorias_gasto (nome, ordem)
select v.nome, v.ordem
  from (values ('Aéreo', 1), ('Hospedagem', 2), ('Passeios e ingressos', 3), ('Transporte terrestre', 4), ('Seguro viagem', 5),
               ('Tráfego pago', 6), ('Ferramentas e assinaturas', 7), ('Taxas e tarifas', 8), ('Alimentação', 9),
               ('Brindes e materiais', 10), ('Outros', 99)) v(nome, ordem)
 where not exists (select 1 from fin_categorias_gasto c where lower(trim(c.nome)) = lower(v.nome));

-- ── 5) Cartões ──────────────────────────────────────────────────────────────
create table if not exists fin_cartoes (
  id                     uuid primary key default gen_random_uuid(),
  apelido                text not null check (length(trim(apelido)) between 2 and 60),
  banco                  text check (banco is null or length(banco) <= 60),
  bandeira               text check (bandeira is null or bandeira in ('visa','mastercard','elo','amex','hipercard','outra')),
  final                  text not null check (final ~ '^\d{4}$'),
  titular                text not null check (length(trim(titular)) between 2 and 80),
  tipo                   text not null check (tipo in ('credito','debito','virtual')),
  pai_id                 uuid references fin_cartoes(id) on delete restrict,
  limite                 numeric(14,2) check (limite is null or limite > 0),
  dia_fechamento         int check (dia_fechamento between 1 and 31),
  dia_vencimento         int check (dia_vencimento between 1 and 31),
  centro_custo_padrao_id uuid references fin_centros_custo(id) on delete set null,
  responsavel_id         uuid references qs_users(id) on delete set null,
  ativo                  boolean not null default true,
  obs                    text check (obs is null or length(obs) <= 500),
  criado_em              timestamptz not null default now(),
  criado_por             uuid default auth.uid() references qs_users(id) on delete set null,
  atualizado_em          timestamptz not null default now(),
  atualizado_por         uuid references qs_users(id) on delete set null,
  -- Só virtual pode ser filho; filho usa a fatura e os dias do pai.
  constraint fin_cartoes_pai check (pai_id is null or (tipo = 'virtual' and pai_id <> id)),
  -- Crédito (e virtual com fatura própria) precisa de limite e dos dois dias.
  constraint fin_cartoes_fatura check (tipo = 'debito' or pai_id is not null
    or (limite is not null and dia_fechamento is not null and dia_vencimento is not null)),
  -- Nunca o número inteiro do cartão na observação.
  constraint fin_cartoes_sem_numero check (regexp_replace(coalesce(obs, ''), '[\s.\-]', '', 'g') !~ '\d{12,}')
);
create index if not exists fin_cartoes_pai_idx on fin_cartoes (pai_id) where pai_id is not null;

create or replace function fin_cartoes_validar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  p fin_cartoes;
begin
  new.apelido := trim(new.apelido);
  new.titular := trim(new.titular);
  new.final := trim(new.final);
  if new.tipo = 'debito' then
    new.dia_fechamento := null; new.dia_vencimento := null; new.pai_id := null;
  end if;
  if new.pai_id is not null then
    select * into p from fin_cartoes where id = new.pai_id;
    if p.id is null then raise exception 'O cartão principal não existe.'; end if;
    if p.tipo = 'debito' then raise exception 'Cartão de débito não divide limite com virtual.'; end if;
    if p.pai_id is not null then raise exception 'O cartão principal já é virtual de outro — escolha o físico.'; end if;
    new.dia_fechamento := null; new.dia_vencimento := null;  -- usa os do pai
  end if;
  if tg_op = 'UPDATE' and new.pai_id is distinct from old.pai_id
     and exists (select 1 from fin_cartoes f where f.pai_id = new.id) and new.pai_id is not null then
    raise exception 'Este cartão tem virtuais pendurados nele — ele não pode virar virtual de outro.';
  end if;
  return new;
end $$;
revoke all on function fin_cartoes_validar() from public, anon, authenticated;

drop trigger if exists trg_fin_cartoes_validar on fin_cartoes;
create trigger trg_fin_cartoes_validar before insert or update on fin_cartoes for each row execute function fin_cartoes_validar();

-- Carimbo + histórico nas três tabelas.
drop trigger if exists trg_fin_centros_carimbo on fin_centros_custo;
create trigger trg_fin_centros_carimbo before update on fin_centros_custo for each row execute function fin_cartao_carimbo();
drop trigger if exists trg_fin_categorias_carimbo on fin_categorias_gasto;
create trigger trg_fin_categorias_carimbo before update on fin_categorias_gasto for each row execute function fin_cartao_carimbo();
drop trigger if exists trg_fin_cartoes_carimbo on fin_cartoes;
create trigger trg_fin_cartoes_carimbo before update on fin_cartoes for each row execute function fin_cartao_carimbo();

drop trigger if exists trg_fin_centros_hist on fin_centros_custo;
create trigger trg_fin_centros_hist after insert or update or delete on fin_centros_custo for each row execute function fin_cartao_auditar('centro');
drop trigger if exists trg_fin_categorias_hist on fin_categorias_gasto;
create trigger trg_fin_categorias_hist after insert or update or delete on fin_categorias_gasto for each row execute function fin_cartao_auditar('categoria');
drop trigger if exists trg_fin_cartoes_hist on fin_cartoes;
create trigger trg_fin_cartoes_hist after insert or update or delete on fin_cartoes for each row execute function fin_cartao_auditar('cartao');

-- ── 6) RLS ──────────────────────────────────────────────────────────────────
alter table fin_centros_custo    enable row level security;
alter table fin_categorias_gasto enable row level security;
alter table fin_cartoes          enable row level security;

-- Centros e categorias: o Financeiro todo lê, cria e edita (desativar = ativo false; não apaga).
drop policy if exists fin_centros_ler on fin_centros_custo;
create policy fin_centros_ler on fin_centros_custo for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_centros_criar on fin_centros_custo;
create policy fin_centros_criar on fin_centros_custo for insert to authenticated with check ((select fin_tem_acesso()));
drop policy if exists fin_centros_editar on fin_centros_custo;
create policy fin_centros_editar on fin_centros_custo for update to authenticated using ((select fin_tem_acesso())) with check ((select fin_tem_acesso()));

drop policy if exists fin_categorias_ler on fin_categorias_gasto;
create policy fin_categorias_ler on fin_categorias_gasto for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_categorias_criar on fin_categorias_gasto;
create policy fin_categorias_criar on fin_categorias_gasto for insert to authenticated with check ((select fin_tem_acesso()));
drop policy if exists fin_categorias_editar on fin_categorias_gasto;
create policy fin_categorias_editar on fin_categorias_gasto for update to authenticated using ((select fin_tem_acesso())) with check ((select fin_tem_acesso()));

-- Cartões: o Financeiro lê; cadastrar/alterar limite só quem configura.
drop policy if exists fin_cartoes_ler on fin_cartoes;
create policy fin_cartoes_ler on fin_cartoes for select to authenticated using ((select fin_tem_acesso()));
drop policy if exists fin_cartoes_criar on fin_cartoes;
create policy fin_cartoes_criar on fin_cartoes for insert to authenticated with check ((select fin_pode_configurar()));
drop policy if exists fin_cartoes_editar on fin_cartoes;
create policy fin_cartoes_editar on fin_cartoes for update to authenticated using ((select fin_pode_configurar())) with check ((select fin_pode_configurar()));

revoke all on fin_centros_custo, fin_categorias_gasto, fin_cartoes from anon;
revoke delete, truncate on fin_centros_custo, fin_categorias_gasto, fin_cartoes from authenticated;
grant select, insert, update on fin_centros_custo, fin_categorias_gasto, fin_cartoes to authenticated;
