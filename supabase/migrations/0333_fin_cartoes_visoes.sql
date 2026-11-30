-- 0333_fin_cartoes_visoes.sql
-- -----------------------------------------------------------------------------
-- CARTÕES DA EMPRESA (4/4): AS VISÕES DAS TELAS (06/11/2026).
--
--   fin_cartoes_v            → cada cartão com limite total, usado (realizado +
--                              provisionado + parcelas futuras não pagas) e disponível
--   fin_cartao_lancamentos_v → gastos com os nomes (cartão, centro, categoria,
--                              quem pediu, pedido) e o andamento da conciliação
--   fin_cartao_parcelas_v    → cada parcela com a fatura onde cai (Faturas e
--                              relatório "pelo mês da fatura")
--   fin_cartao_faturas_v     → fatura por cartão e mês: total, conciliados,
--                              diferenças e situação (aberta / fechada / paga)
--
-- Todas security_invoker: o RLS das tabelas (só Financeiro e admin) vale aqui.
-- Idempotente. Depende de 0330/0331.
-- -----------------------------------------------------------------------------
set lock_timeout = '5s';

drop view if exists fin_cartoes_v;
create view fin_cartoes_v with (security_invoker = true) as
with uso as (
  select l.cartao_id,
         sum(p.valor) filter (where l.status <> 'provisionado') as realizado,
         sum(p.valor) filter (where l.status = 'provisionado')  as provisionado
    from fin_cartao_parcelas p
    join fin_cartao_lancamentos l on l.id = p.lancamento_id
    join fin_cartao_faturas f on f.id = p.fatura_id
   where f.pago_em is null and l.status in ('provisionado','realizado','conciliado')
   group by l.cartao_id
), aj as (
  select f.cartao_id, sum(a.valor) as valor
    from fin_cartao_fatura_ajustes a join fin_cartao_faturas f on f.id = a.fatura_id
   where f.pago_em is null group by f.cartao_id
), base as (
  select c.*, coalesce(c.pai_id, c.id) as conta_id,
         coalesce(u.realizado, 0) as proprio_realizado, coalesce(u.provisionado, 0) as proprio_provisionado
    from fin_cartoes c left join uso u on u.cartao_id = c.id
), conta as (
  select b.conta_id, sum(b.proprio_realizado) as realizado, sum(b.proprio_provisionado) as provisionado
    from base b group by b.conta_id
), calc as (
  select b.*,
         pai.apelido as pai_apelido, pai.final as pai_final,
         coalesce(pai.dia_fechamento, b.dia_fechamento) as fechamento_dia,
         coalesce(pai.dia_vencimento, b.dia_vencimento) as vencimento_dia,
         -- a conta inteira (físico + virtuais + diferenças em faturas abertas)
         case when b.tipo = 'debito' then null else coalesce(pai.limite, b.limite) end as conta_limite,
         ct.realizado + coalesce(aj.valor, 0) as conta_realizado,
         ct.provisionado as conta_provisionado
    from base b
    left join fin_cartoes pai on pai.id = b.pai_id
    left join conta ct on ct.conta_id = b.conta_id
    left join aj on aj.cartao_id = b.conta_id
)
select c.id, c.apelido, c.banco, c.bandeira, c.final, c.titular, c.tipo, c.pai_id, c.limite, c.dia_fechamento, c.dia_vencimento,
       c.centro_custo_padrao_id, c.responsavel_id, c.ativo, c.obs, c.criado_em, c.atualizado_em,
       c.conta_id, c.pai_apelido, c.pai_final, c.fechamento_dia, c.vencimento_dia,
       cc.nome as centro_custo_padrao_nome, u.name as responsavel_nome,
       c.proprio_realizado, c.proprio_provisionado,
       c.conta_limite, c.conta_realizado, c.conta_provisionado,
       -- O que a tela mostra pra ESTE cartão:
       --   físico/independente → a conta; virtual com sublimite → o dele (e o disponível
       --   é o menor entre o dele e o do físico); virtual sem sublimite → a conta.
       case when c.tipo = 'debito' then null when c.pai_id is not null and c.limite is not null then c.limite else c.conta_limite end as limite_total,
       case when c.pai_id is not null and c.limite is not null then c.proprio_realizado else c.conta_realizado end as usado_realizado,
       case when c.pai_id is not null and c.limite is not null then c.proprio_provisionado else c.conta_provisionado end as usado_provisionado,
       case when c.tipo = 'debito' or c.conta_limite is null then null
            when c.pai_id is not null and c.limite is not null
              then least(c.limite - c.proprio_realizado - c.proprio_provisionado, c.conta_limite - c.conta_realizado - c.conta_provisionado)
            else c.conta_limite - c.conta_realizado - c.conta_provisionado end as disponivel,
       (select count(*) from fin_cartoes f where f.pai_id = c.id)::int as virtuais
  from calc c
  left join fin_centros_custo cc on cc.id = c.centro_custo_padrao_id
  left join qs_users u on u.id = c.responsavel_id;
revoke all on fin_cartoes_v from anon;
grant select on fin_cartoes_v to authenticated;

drop view if exists fin_cartao_lancamentos_v;
create view fin_cartao_lancamentos_v with (security_invoker = true) as
select l.*,
       c.apelido as cartao_apelido, c.final as cartao_final, c.tipo as cartao_tipo, coalesce(c.pai_id, c.id) as conta_id,
       cc.nome as centro_custo_nome, cat.nome as categoria_nome,
       up.name as pedido_por_nome, uc.name as criado_por_nome,
       s.numero as solicitacao_numero, s.titulo as solicitacao_titulo, s.status as solicitacao_status,
       (select count(*) from fin_cartao_parcelas p where p.lancamento_id = l.id)::int as parcelas_geradas,
       (select count(*) from fin_cartao_parcelas p where p.lancamento_id = l.id and p.conciliado)::int as parcelas_conciliadas,
       (select min(f.competencia) from fin_cartao_parcelas p join fin_cartao_faturas f on f.id = p.fatura_id where p.lancamento_id = l.id) as primeira_fatura,
       (select min(f.vencimento) from fin_cartao_parcelas p join fin_cartao_faturas f on f.id = p.fatura_id where p.lancamento_id = l.id) as primeiro_vencimento,
       (select count(*) from fin_cartao_anexos a where a.lancamento_id = l.id)::int as anexos
  from fin_cartao_lancamentos l
  join fin_cartoes c on c.id = l.cartao_id
  left join fin_centros_custo cc on cc.id = l.centro_custo_id
  left join fin_categorias_gasto cat on cat.id = l.categoria_id
  left join qs_users up on up.id = l.pedido_por_id
  left join qs_users uc on uc.id = l.criado_por
  left join qs_solicitacoes s on s.id = l.solicitacao_id;
revoke all on fin_cartao_lancamentos_v from anon;
grant select on fin_cartao_lancamentos_v to authenticated;

drop view if exists fin_cartao_parcelas_v;
create view fin_cartao_parcelas_v with (security_invoker = true) as
select p.id, p.lancamento_id, p.numero, p.total, p.valor, p.fatura_id, p.conciliado, p.conciliado_em, p.valor_fatura, p.diferenca_motivo,
       uconc.name as conciliado_por_nome,
       l.cartao_id, c.apelido as cartao_apelido, c.final as cartao_final,
       l.data_compra, l.descricao, l.fornecedor, l.moeda, l.valor_moeda, l.status, l.solicitacao_id,
       l.centro_custo_id, cc.nome as centro_custo_nome, l.categoria_id, cat.nome as categoria_nome,
       l.expedicao_id, l.expedicao_nome, l.pedido_setor,
       f.cartao_id as conta_id, f.competencia, f.fechamento, f.vencimento, f.pago_em as fatura_pago_em
  from fin_cartao_parcelas p
  join fin_cartao_lancamentos l on l.id = p.lancamento_id
  join fin_cartoes c on c.id = l.cartao_id
  join fin_cartao_faturas f on f.id = p.fatura_id
  left join fin_centros_custo cc on cc.id = l.centro_custo_id
  left join fin_categorias_gasto cat on cat.id = l.categoria_id
  left join qs_users uconc on uconc.id = p.conciliado_por;
revoke all on fin_cartao_parcelas_v from anon;
grant select on fin_cartao_parcelas_v to authenticated;

drop view if exists fin_cartao_faturas_v;
create view fin_cartao_faturas_v with (security_invoker = true) as
with itens as (
  select p.fatura_id,
         count(*) filter (where l.status in ('provisionado','realizado','conciliado')) as itens,
         count(*) filter (where l.status in ('provisionado','realizado','conciliado') and p.conciliado) as conciliados,
         count(*) filter (where l.status = 'provisionado') as provisionados,
         sum(coalesce(p.valor_fatura, p.valor)) filter (where l.status in ('realizado','conciliado')) as total_realizado,
         sum(p.valor) filter (where l.status = 'provisionado') as total_provisionado,
         sum(coalesce(p.valor_fatura, p.valor) - p.valor) filter (where l.status in ('provisionado','realizado','conciliado') and p.conciliado) as diferenca_itens
    from fin_cartao_parcelas p join fin_cartao_lancamentos l on l.id = p.lancamento_id
   group by p.fatura_id
), aj as (
  select fatura_id, sum(valor) as total, count(*) as n from fin_cartao_fatura_ajustes group by fatura_id
)
select f.*,
       c.apelido as cartao_apelido, c.final as cartao_final, c.banco as cartao_banco, c.bandeira as cartao_bandeira,
       up.name as pago_por_nome,
       coalesce(i.itens, 0)::int as itens, coalesce(i.conciliados, 0)::int as conciliados, coalesce(i.provisionados, 0)::int as provisionados,
       coalesce(i.total_realizado, 0) as total_realizado,
       coalesce(i.total_provisionado, 0) as total_provisionado,
       coalesce(i.diferenca_itens, 0) as diferenca_itens,
       coalesce(aj.total, 0) as total_ajustes, coalesce(aj.n, 0)::int as ajustes,
       coalesce(i.total_realizado, 0) + coalesce(i.total_provisionado, 0) + coalesce(aj.total, 0) as total,
       (select count(*) from fin_cartao_anexos a where a.fatura_id = f.id)::int as anexos,
       case when f.pago_em is not null then 'paga'
            when (now() at time zone 'America/Sao_Paulo')::date >= f.fechamento then 'fechada'
            else 'aberta' end as situacao,
       (f.vencimento - (now() at time zone 'America/Sao_Paulo')::date) as dias_para_vencer
  from fin_cartao_faturas f
  join fin_cartoes c on c.id = f.cartao_id
  left join itens i on i.fatura_id = f.id
  left join aj on aj.fatura_id = f.id
  left join qs_users up on up.id = f.pago_por;
revoke all on fin_cartao_faturas_v from anon;
grant select on fin_cartao_faturas_v to authenticated;
