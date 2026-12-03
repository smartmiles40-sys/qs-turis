-- 0453_exp_recuperar_repetivel.sql
-- -----------------------------------------------------------------------------
-- 03/12/2026 · Troca do Operacional (docs/ops-troca-dia-D.md).
--
-- A recuperação antigo → QS (0439, rodada única do espelho) pode rodar MAIS DE UMA
-- VEZ (hoje adiantando o grosso, de novo na véspera e no dia D) sem inventar conflito.
--
-- O problema que esta migration resolve: o porteiro da 0439 entende "updated_at do QS
-- depois do corte" como "alguém do QS mexeu". Só que a própria recuperação grava no QS
-- o updated_at que veio do antigo (que também é depois do corte). Na 2ª rodada, se o
-- time mexeu de novo na mesma linha no antigo, o porteiro acharia que o QS mexeu e
-- seguraria a linha como conflito (falso).
--
-- Correção: cada linha que a recuperação grava fica anotada em exp_recuperar_gravadas
-- com o updated_at que ela escreveu. "O QS mexeu" passa a ser:
--   updated_at do QS > corte  E  updated_at do QS ≠ o que a recuperação gravou.
-- Se alguém do QS editar depois, o gatilho de updated_at muda o valor → volta a contar
-- como mexido (protegido). O corte continua o mesmo (27/11), então o que o QS mudou
-- entre 27/11 e hoje continua protegido.
--
-- Também: exp_recuperar_apagar ganha a mesma regra.
-- Idempotente. Volta: drop table exp_recuperar_gravadas + reaplicar as funções da 0439.
-- -----------------------------------------------------------------------------

create table if not exists public.exp_recuperar_gravadas (
  tabela      text not null,
  registro_id text not null,
  updated_at  timestamptz,
  gravada_em  timestamptz not null default now(),
  primary key (tabela, registro_id)
);
alter table public.exp_recuperar_gravadas enable row level security;
revoke all on public.exp_recuperar_gravadas from anon, authenticated;
comment on table public.exp_recuperar_gravadas is
  'Recuperação antigo→QS (0453): updated_at que a recuperação gravou em cada linha, pra rodar de novo sem conflito falso.';

-- O QS mexeu nesta linha depois do corte? (e não foi a própria recuperação que gravou)
create or replace function public._exp_recuperar_qs_mexeu(p_tabela text, p_id text, p_qs_upd timestamptz, p_corte timestamptz)
returns boolean language sql stable security definer set search_path = public as $$
  select p_qs_upd is not null and p_qs_upd > p_corte
     and not exists (select 1 from exp_recuperar_gravadas g
                      where g.tabela = p_tabela and g.registro_id = p_id
                        and g.updated_at is not distinct from p_qs_upd)
$$;

create or replace function public.exp_recuperar_aplicar(p_tabela text, p_linhas jsonb, p_colunas text[], p_corte timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pk      text := _exp_espelho_pk(p_tabela);
  v_tem_upd boolean;
  v_x jsonb; v_id text; v_qs jsonb; v_novo jsonb; v_dono text; v_c text;
  v_dif     text[];
  v_manter  jsonb := '[]'::jsonb;
  v_conf int := 0; v_conv int := 0;
  v_r jsonb;
begin
  if not (p_tabela = any (_exp_espelho_tabelas())) then raise exception 'Tabela fora do espelho: %', p_tabela; end if;
  if p_corte is null then raise exception 'p_corte é obrigatório (ops_config exp_recuperar.corte)'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' then raise exception 'p_linhas tem que ser uma lista'; end if;

  select exists (select 1 from information_schema.columns c
                  where c.table_schema = 'public' and c.table_name = p_tabela and c.column_name = 'updated_at')
    into v_tem_upd;

  for v_x in select * from jsonb_array_elements(p_linhas) loop
    v_id := v_x ->> v_pk;
    if v_id is null then continue; end if;
    execute format('select to_jsonb(t) from public.%I t where t.%I::text = $1', p_tabela, v_pk) into v_qs using v_id;

    if v_qs is null then
      if exists (select 1 from exp_espelho_ids e where e.tabela = p_tabela and e.id = v_id) then
        perform _exp_recuperar_conflito(p_tabela, v_id, '*', 'apagado_no_qs', v_x, null,
                                        (v_x ->> 'updated_at')::timestamptz, null);
        v_conf := v_conf + 1;
        continue;
      end if;
      v_dono := _exp_recuperar_chave_ocupada(p_tabela, v_x);
      if v_dono is not null then
        execute format('select to_jsonb(t) from public.%I t where t.%I::text = $1', p_tabela, v_pk) into v_qs using v_dono;
        perform _exp_recuperar_conflito(p_tabela, v_id, '*', 'chave_duplicada', v_x, v_qs,
                                        (v_x ->> 'updated_at')::timestamptz, (v_qs ->> 'updated_at')::timestamptz);
        v_conf := v_conf + 1;
        continue;
      end if;
      v_manter := v_manter || jsonb_build_array(v_x);
      continue;
    end if;

    if v_tem_upd and _exp_recuperar_qs_mexeu(p_tabela, v_id, (v_qs ->> 'updated_at')::timestamptz, p_corte) then
      execute format('select to_jsonb(jsonb_populate_record(null::public.%I, $1))', p_tabela) into v_novo using v_x;
      select array_agg(c order by c) into v_dif
        from unnest(p_colunas) c
       where c not in (v_pk, 'updated_at', 'created_at')
         and v_x ? c and v_qs ? c
         and (v_novo -> c) is distinct from (v_qs -> c);
      if v_dif is null then
        v_conv := v_conv + 1;
        continue;
      end if;
      foreach v_c in array v_dif loop
        perform _exp_recuperar_conflito(p_tabela, v_id, v_c, 'mexido_nos_dois', v_novo -> v_c, v_qs -> v_c,
                                        (v_x ->> 'updated_at')::timestamptz, (v_qs ->> 'updated_at')::timestamptz);
      end loop;
      v_conf := v_conf + 1;
      continue;
    end if;

    v_manter := v_manter || jsonb_build_array(v_x);
  end loop;

  if jsonb_array_length(v_manter) > 0 then
    v_r := exp_espelho_aplicar(p_tabela, v_manter, p_colunas);
    if v_tem_upd then
      -- anota o updated_at que ficou gravado (o do antigo; os gatilhos ficam quietos no espelho)
      execute format(
        'insert into public.exp_recuperar_gravadas (tabela, registro_id, updated_at, gravada_em)
         select %1$L, t.%2$I::text, t.updated_at, now()
           from public.%1$I t
          where t.%2$I::text in (select x ->> %3$L from jsonb_array_elements($1) x)
         on conflict (tabela, registro_id) do update set updated_at = excluded.updated_at, gravada_em = now()',
        p_tabela, v_pk, v_pk) using v_manter;
    end if;
  else
    v_r := jsonb_build_object('aplicadas', 0, 'arquivos_na_fila', 0);
  end if;
  return v_r || jsonb_build_object('recebidas', jsonb_array_length(p_linhas), 'conflitos', v_conf, 'convergentes', v_conv);
end $$;

create or replace function public.exp_recuperar_apagar(p_tabela text, p_ids text[], p_corte timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pk      text := _exp_espelho_pk(p_tabela);
  v_tem_upd boolean;
  v_id text; v_qs jsonb;
  v_manter text[] := '{}';
  v_conf int := 0;
  v_r jsonb;
begin
  if not (p_tabela = any (_exp_espelho_apagaveis())) then raise exception 'O espelho não apaga em %', p_tabela; end if;
  if p_corte is null then raise exception 'p_corte é obrigatório (ops_config exp_recuperar.corte)'; end if;
  select exists (select 1 from information_schema.columns c
                  where c.table_schema = 'public' and c.table_name = p_tabela and c.column_name = 'updated_at')
    into v_tem_upd;

  foreach v_id in array coalesce(p_ids, '{}') loop
    if v_tem_upd then
      execute format('select to_jsonb(t) from public.%I t where t.%I::text = $1', p_tabela, v_pk) into v_qs using v_id;
      if v_qs is not null and _exp_recuperar_qs_mexeu(p_tabela, v_id, (v_qs ->> 'updated_at')::timestamptz, p_corte) then
        perform _exp_recuperar_conflito(p_tabela, v_id, '*', 'apagado_no_antigo', null, v_qs,
                                        null, (v_qs ->> 'updated_at')::timestamptz);
        v_conf := v_conf + 1;
        continue;
      end if;
    end if;
    v_manter := v_manter || v_id;
  end loop;

  if cardinality(v_manter) > 0 then
    v_r := exp_espelho_apagar(p_tabela, v_manter);
    delete from exp_recuperar_gravadas g where g.tabela = p_tabela and g.registro_id = any (v_manter);
  else
    v_r := jsonb_build_object('apagadas', 0, 'ignoradas', 0, 'falhas', '[]'::jsonb);
  end if;
  return v_r || jsonb_build_object('conflitos', v_conf);
end $$;

revoke all on function public._exp_recuperar_qs_mexeu(text, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.exp_recuperar_aplicar(text, jsonb, text[], timestamptz) from public, anon, authenticated;
revoke all on function public.exp_recuperar_apagar(text, text[], timestamptz) from public, anon, authenticated;
grant execute on function public.exp_recuperar_aplicar(text, jsonb, text[], timestamptz) to service_role;
grant execute on function public.exp_recuperar_apagar(text, text[], timestamptz) to service_role;
