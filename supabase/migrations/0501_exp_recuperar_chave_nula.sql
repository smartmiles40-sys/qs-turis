-- 0501 (07/12/2026, APLICADA no dia da troca): a checagem de "chave já ocupada" da recuperação
-- antigo → QS comparava com IS NOT DISTINCT FROM, então duas linhas com bitrix_deal_id NULO
-- contavam como a mesma chave (falso "chave_duplicada": Beatriz Galvão × Karina Guedes na
-- Islândia G1). Unique do Postgres trata nulo como diferente: se algum campo da chave é nulo
-- na linha nova, a chave não colide.
create or replace function public._exp_recuperar_chave_ocupada(p_tabela text, p_linha jsonb)
returns text language plpgsql stable security definer set search_path to 'public' as $function$
declare
  v_pk text := _exp_espelho_pk(p_tabela);
  v_chaves text[] := array(select jsonb_object_keys(p_linha));
  v_uq record; v_cond text; v_id text;
begin
  for v_uq in
    select array_agg(a.attname::text order by k.ord) cols
      from pg_constraint u
      cross join lateral unnest(u.conkey) with ordinality k(attnum, ord)
      join pg_attribute a on a.attrelid = u.conrelid and a.attnum = k.attnum
     where u.contype = 'u' and u.conrelid = ('public.' || p_tabela)::regclass
     group by u.oid
  loop
    if not (v_uq.cols <@ v_chaves) then continue; end if;
    if exists (select 1 from unnest(v_uq.cols) c where p_linha -> c is null or jsonb_typeof(p_linha -> c) = 'null') then continue; end if;
    select string_agg(format('t.%1$I = n.%1$I', c), ' and ') into v_cond from unnest(v_uq.cols) c;
    execute format(
      'select t.%2$I::text from public.%1$I t, jsonb_populate_record(null::public.%1$I, $1) n
        where %3$s and t.%2$I::text <> n.%2$I::text
          and not exists (select 1 from public.exp_espelho_ids e where e.tabela = %4$L and e.id = t.%2$I::text)
        limit 1', p_tabela, v_pk, v_cond, p_tabela) into v_id using p_linha;
    if v_id is not null then return v_id; end if;
  end loop;
  return null;
end $function$;
