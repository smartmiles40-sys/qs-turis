-- 0523 — Crédito parcelado vira UMA cobrança no Financeiro (11/12)
-- Bruno: "quando parcelamos uma venda ele cria várias divisões (5000 em 5x cria 5 cobranças de 1000)".
--
-- No crédito quem cobra as parcelas do cliente é a operadora do cartão: a agência passa o
-- cartão UMA vez pelo valor total. Então a linha "Crédito" da venda gera 1 parcela no
-- Financeiro com o valor cheio, na data da linha, com a observação "Crédito em 5x".
-- Pix, link, transferência e crédito recorrente continuam como antes (1 cobrança por mês).

create or replace function public._venda_pagamentos_parcelas(p_venda uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'valor', (case when k = pg.n then pg.c - (pg.c / pg.n) * (pg.n - 1)
                          else pg.c / pg.n end)::numeric / 100,
           'vencimento', to_char((pg.data + make_interval(months => k - 1))::date, 'YYYY-MM-DD'),
           'forma', case pg.forma when 'pix_entrada' then 'pix'
                                  when 'credito' then 'cartao'
                                  when 'credito_recorrente' then 'cartao'
                                  else pg.forma end,
           'recorrente', pg.forma in ('credito_recorrente', 'cartao'),
           'observacao', nullif(concat_ws(' · ',
                            case pg.forma when 'pix_entrada' then 'Pix entrada'
                                          when 'credito' then 'Crédito' || case when pg.parcelas > 1 then ' em ' || pg.parcelas || 'x' else '' end
                                          when 'credito_recorrente' then 'Crédito recorrente'
                                          when 'link' then 'Link de pagamento'
                                          when 'transferencia' then 'Transferência bancária' end,
                            nullif(trim(coalesce(pg.obs, '')), ''),
                            case when pg.n > 1 then 'Parcela ' || k || '/' || pg.n end), ''))
         order by pg.ordem, pg.criado_em, k), '[]'::jsonb)
    from (select x.*, round(x.valor * 100)::bigint as c,
                 -- 0523: crédito (parcelado no cartão) = 1 cobrança só
                 case when x.forma = 'credito' then 1 else greatest(x.parcelas, 1) end as n
            from qs_venda_pagamentos x where x.venda_id = p_venda) pg
    cross join lateral generate_series(1, pg.n) k;
$function$;

-- Vendas já consolidadas com crédito parcelado: refaz as parcelas do Financeiro
-- (só quando nenhuma parcela do plano foi paga ainda — pago não se mexe).
do $$
declare
  r record;
  v_parc jsonb;
begin
  for r in
    select distinct pl.id as plano_id, pl.venda_id
      from fin_planos pl
      join qs_venda_pagamentos p on p.venda_id = pl.venda_id and p.forma = 'credito' and p.parcelas > 1
     where not exists (select 1 from fin_parcelas x where x.plano_id = pl.id and x.status <> 'a_receber')
  loop
    v_parc := _venda_pagamentos_parcelas(r.venda_id);
    delete from fin_parcelas where plano_id = r.plano_id;
    insert into fin_parcelas (plano_id, numero, valor, vencimento, forma, recorrente, observacao)
    select r.plano_id, o::int, (x ->> 'valor')::numeric, (x ->> 'vencimento')::date, x ->> 'forma',
           coalesce((x ->> 'recorrente')::boolean, false), x ->> 'observacao'
      from jsonb_array_elements(v_parc) with ordinality t(x, o);
  end loop;
end $$;
