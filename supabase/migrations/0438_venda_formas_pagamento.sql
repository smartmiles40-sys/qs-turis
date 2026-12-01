-- 0438 — Formas de pagamento da venda (Bruno, 01/12/2026):
--   "usamos aqui: Pix entrada, Pix, Crédito, Crédito recorrente, Link de pagamento,
--    Transferência bancária e só! É importante nada disso estar falhando."
--
-- qs_venda_pagamentos.forma passa a aceitar as 6 formas novas. As antigas
-- (cartao, boleto, dinheiro, outro) continuam válidas só pra não quebrar venda já gravada;
-- a tela nova não oferece mais.
--
-- Pro Financeiro (fin_parcelas tem a lista própria dele) a forma é traduzida:
--   pix_entrada → pix (1 parcela, observação "Pix entrada")
--   credito → cartao (NÃO recorrente: parcelado no cartão)
--   credito_recorrente → cartao (recorrente: cobrança todo mês)
--   link / transferencia / pix → iguais
-- e a observação de cada parcela leva o nome da forma, pra ninguém confundir.

alter table qs_venda_pagamentos drop constraint if exists qs_venda_pagamentos_forma_check;
alter table qs_venda_pagamentos add constraint qs_venda_pagamentos_forma_check check (forma in (
  'pix_entrada','pix','credito','credito_recorrente','link','transferencia',
  -- legado (vendas antigas)
  'cartao','boleto','dinheiro','outro'));

-- venda_subir: a mesma lista na conferência das linhas (troca só essa linha da função vigente).
do $$
declare
  v_def text := pg_get_functiondef('public.venda_subir'::regproc);
  v_old text := $q$not in ('pix','cartao','boleto','transferencia','dinheiro','link','outro')$q$;
  v_new text := $q$not in ('pix_entrada','pix','credito','credito_recorrente','link','transferencia','cartao','boleto','dinheiro','outro')$q$;
begin
  if position(v_old in v_def) = 0 then
    if position(v_new in v_def) > 0 then return; end if;  -- já aplicada
    raise exception '0438: não achei a conferência de forma na venda_subir';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- Linhas da venda → parcelas do Financeiro.
create or replace function public._venda_pagamentos_parcelas(p_venda uuid)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
           'valor', (case when k = pg.parcelas then pg.c - (pg.c / pg.parcelas) * (pg.parcelas - 1)
                          else pg.c / pg.parcelas end)::numeric / 100,
           'vencimento', to_char((pg.data + make_interval(months => k - 1))::date, 'YYYY-MM-DD'),
           'forma', case pg.forma when 'pix_entrada' then 'pix'
                                  when 'credito' then 'cartao'
                                  when 'credito_recorrente' then 'cartao'
                                  else pg.forma end,
           'recorrente', pg.forma in ('credito_recorrente', 'cartao'),
           'observacao', nullif(concat_ws(' · ',
                            case pg.forma when 'pix_entrada' then 'Pix entrada'
                                          when 'credito' then 'Crédito'
                                          when 'credito_recorrente' then 'Crédito recorrente'
                                          when 'link' then 'Link de pagamento'
                                          when 'transferencia' then 'Transferência bancária' end,
                            nullif(trim(coalesce(pg.obs, '')), ''),
                            case when pg.parcelas > 1 then 'Parcela ' || k || '/' || pg.parcelas end), ''))
         order by pg.ordem, pg.criado_em, k), '[]'::jsonb)
    from (select x.*, round(x.valor * 100)::bigint as c from qs_venda_pagamentos x where x.venda_id = p_venda) pg
    cross join lateral generate_series(1, pg.parcelas) k;
$function$;
