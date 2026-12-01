-- 0439_exp_recuperar_antigo.sql
-- -----------------------------------------------------------------------------
-- FASE 0 DA TROCA DO OPERACIONAL (01/12/2026): recuperar o que o time editou no
-- sistema ANTIGO de Expedições (bnbpsuenlokhljrkvlke) depois que o espelho foi
-- desligado (0427, 27/11 ~14:10 UTC), SEM pisar no que o QS mudou sozinho.
--
-- NÃO APLICADA. Precisa do ok do Bruno. Roteiro em docs/ops-troca-dia-D.md.
--
-- Diagnóstico de 01/12 (só leitura, nos dois bancos):
--   · a última rodada do espelho foi 27/11 14:10:25 UTC (ops_config 'exp_espelho'.rodada_em);
--   · no antigo, desde o cursor de cada tabela: 51 passageiros (4 novos, 29 com campo
--     diferente, 18 já iguais), 44 requisitos (42 novos, 2 alterados) + 12 apagados,
--     222 itens de checklist (74 novos, 148 Pendente→Concluído), 20 infos, 14 avisos,
--     8 arquivos, 7 quartos (+1 apagado), 26 ligações de rooming novas (+19 apagadas),
--     145 acessos do portal, 122 linhas de log, 8 câmbios;
--   · CONFLITO (mexido nos dois lados): 0. O QS só mexeu em 3 expedições depois do
--     corte (status → Concluída pelo cron das 03:00) e o antigo fez exatamente a
--     mesma coisa → convergiram;
--   · só no QS (nunca vieram do antigo) nas tabelas do espelho: 0 linhas;
--   · DUAS colunas do antigo não existem no QS (o espelho as descartava calado):
--     passageiros.aereo_proprio (2 marcados) e roteiro_lider_dias.arquivo_ids (30 dias).
--
-- O que esta migration faz (tudo aditivo; nada é copiado aqui — a cópia é a
-- rodada única do espelho, GET /api/expedicoes?acao=espelho&rodada=unica):
--   1. cria as 2 colunas que faltavam e recua o cursor de passageiros (24/11 22:00)
--      e de roteiro_lider_dias (do zero, 107 linhas) pra rodada única trazê-las;
--   2. exp_recuperar_conflitos: o que a rodada NÃO aplicou, pra decisão humana;
--   3. ops_config 'exp_recuperar': { corte, encerrada } — corte = última rodada do espelho;
--   4. exp_recuperar_aplicar: porteiro na frente do exp_espelho_aplicar (0326). Linha cuja
--      versão no QS mudou DEPOIS do corte e difere do antigo → não aplica, registra campo
--      a campo. Linha que o QS apagou (estava em exp_espelho_ids) → não recria, registra.
--      Linha nova cuja chave única já é de uma linha criada no QS → não aplica, registra.
--      O resto vai pro exp_espelho_aplicar de sempre (gatilhos quietos, só colunas do antigo).
--      Como funciona a detecção: os gatilhos de updated_at das tabelas do espelho
--      não rodam com exp.espelho = on, então updated_at > corte = alguém do QS mexeu.
--   5. exp_recuperar_apagar: idem pra apagados no antigo (não apaga o que o QS mexeu).
--   6. exp_recuperar_decidir(id, 'antigo'|'qs', obs): aplica a escolha de um conflito.
--
-- Volta (não apaga dado nenhum do Ops):
--   drop function if exists public.exp_recuperar_decidir(uuid, text, text);
--   drop function if exists public.exp_recuperar_apagar(text, text[], timestamptz);
--   drop function if exists public.exp_recuperar_aplicar(text, jsonb, text[], timestamptz);
--   drop function if exists public._exp_recuperar_chave_ocupada(text, jsonb);
--   drop function if exists public._exp_recuperar_conflito(text, text, text, text, jsonb, jsonb, timestamptz, timestamptz);
--   drop table if exists public.exp_recuperar_conflitos;
--   delete from public.ops_config where chave = 'exp_recuperar';
--   (as colunas aereo_proprio / arquivo_ids podem ficar: são do antigo e o app vai usar.)
-- Idempotente.
-- -----------------------------------------------------------------------------

-- 1. Colunas do antigo que faltavam --------------------------------------------
alter table public.passageiros        add column if not exists aereo_proprio boolean not null default false;
alter table public.roteiro_lider_dias add column if not exists arquivo_ids  text[];

comment on column public.passageiros.aereo_proprio is
  'Passageiro compra o próprio aéreo (veio do sistema antigo de Expedições; 0439).';
comment on column public.roteiro_lider_dias.arquivo_ids is
  'Arquivos (ids de arquivos) anexados ao dia do roteiro do líder (veio do sistema antigo; 0439).';

-- Cursores recuados só pra trazer as colunas novas (reler o que já é igual não grava nada:
-- o upsert do espelho só atualiza quando algo difere).
update public.exp_espelho_estado
   set cursor_ts = '2026-11-24T22:00:00+00:00', cursor_id = null
 where tabela = 'passageiros'
   and (cursor_ts is null or cursor_ts::timestamptz > '2026-11-24T22:00:00+00:00'::timestamptz)
   and not exists (select 1 from public.passageiros where aereo_proprio);
update public.exp_espelho_estado
   set cursor_ts = null, cursor_id = null
 where tabela = 'roteiro_lider_dias'
   and not exists (select 1 from public.roteiro_lider_dias where arquivo_ids is not null);

-- 2. Conflitos pra decisão humana ------------------------------------------------
create table if not exists public.exp_recuperar_conflitos (
  id                 uuid primary key default gen_random_uuid(),
  tabela             text not null,
  registro_id        text not null,
  campo              text not null,               -- '*' = a linha inteira
  tipo               text not null check (tipo in ('mexido_nos_dois', 'apagado_no_antigo', 'apagado_no_qs', 'chave_duplicada')),
  valor_antigo       jsonb,                        -- o que o antigo quer gravar (campo, ou a linha)
  valor_qs           jsonb,                        -- o que o QS tem hoje (campo, ou a linha)
  antigo_updated_at  timestamptz,
  qs_updated_at      timestamptz,
  detectado_em       timestamptz not null default now(),
  decisao            text check (decisao in ('antigo', 'qs')),
  decidido_em        timestamptz,
  decidido_por       uuid,
  obs                text
);
create unique index if not exists exp_recuperar_conflitos_aberto
  on public.exp_recuperar_conflitos (tabela, registro_id, campo) where decidido_em is null;
alter table public.exp_recuperar_conflitos enable row level security;
revoke all on public.exp_recuperar_conflitos from anon, authenticated;

comment on table public.exp_recuperar_conflitos is
  'Fase 0 da troca (0439): o que a rodada única do espelho NÃO aplicou porque o QS também mexeu. Decidir com exp_recuperar_decidir.';

-- 3. Corte e trava da rodada única ------------------------------------------------
insert into public.ops_config (chave, valor, atualizado_em)
values ('exp_recuperar',
        jsonb_build_object(
          'corte', coalesce((select valor ->> 'rodada_em' from public.ops_config where chave = 'exp_espelho'), '2026-11-27T14:10:25.843Z'),
          'encerrada', false),
        now())
on conflict (chave) do nothing;

-- 4. Porteiro do aplicar ------------------------------------------------------------
create or replace function public._exp_recuperar_conflito(
  p_tabela text, p_id text, p_campo text, p_tipo text, p_antigo jsonb, p_qs jsonb,
  p_antigo_upd timestamptz, p_qs_upd timestamptz)
returns void language sql security definer set search_path = public as $$
  insert into exp_recuperar_conflitos (tabela, registro_id, campo, tipo, valor_antigo, valor_qs, antigo_updated_at, qs_updated_at)
  values (p_tabela, p_id, p_campo, p_tipo, p_antigo, p_qs, p_antigo_upd, p_qs_upd)
  on conflict (tabela, registro_id, campo) where decidido_em is null
  do update set tipo = excluded.tipo, valor_antigo = excluded.valor_antigo, valor_qs = excluded.valor_qs,
                antigo_updated_at = excluded.antigo_updated_at, qs_updated_at = excluded.qs_updated_at,
                detectado_em = now()
$$;

-- Id de uma linha CRIADA NO QS (fora de exp_espelho_ids) que já ocupa uma chave única
-- que a linha do antigo vai usar. (Linha vinda do antigo com a mesma chave = "recriada",
-- o exp_espelho_aplicar já troca sozinho.)
create or replace function public._exp_recuperar_chave_ocupada(p_tabela text, p_linha jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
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
    select string_agg(format('t.%1$I is not distinct from n.%1$I', c), ' and ') into v_cond from unnest(v_uq.cols) c;
    execute format(
      'select t.%2$I::text from public.%1$I t, jsonb_populate_record(null::public.%1$I, $1) n
        where %3$s and t.%2$I::text <> n.%2$I::text
          and not exists (select 1 from public.exp_espelho_ids e where e.tabela = %4$L and e.id = t.%2$I::text)
        limit 1', p_tabela, v_pk, v_cond, p_tabela) into v_id using p_linha;
    if v_id is not null then return v_id; end if;
  end loop;
  return null;
end $$;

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
      -- o QS apagou uma linha que veio do antigo: não recria sem alguém decidir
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

    if v_tem_upd and (v_qs ->> 'updated_at')::timestamptz > p_corte then
      -- o QS mexeu depois do corte: compara campo a campo (tipado igual ao QS)
      execute format('select to_jsonb(jsonb_populate_record(null::public.%I, $1))', p_tabela) into v_novo using v_x;
      select array_agg(c order by c) into v_dif
        from unnest(p_colunas) c
       where c not in (v_pk, 'updated_at', 'created_at')
         and v_x ? c and v_qs ? c
         and (v_novo -> c) is distinct from (v_qs -> c);
      if v_dif is null then
        v_conv := v_conv + 1;           -- os dois lados chegaram no mesmo valor: nada a fazer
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
  else
    v_r := jsonb_build_object('aplicadas', 0, 'arquivos_na_fila', 0);
  end if;
  return v_r || jsonb_build_object('recebidas', jsonb_array_length(p_linhas), 'conflitos', v_conf, 'convergentes', v_conv);
end $$;

-- 5. Porteiro do apagar ----------------------------------------------------------------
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
      if v_qs is not null and (v_qs ->> 'updated_at')::timestamptz > p_corte then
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
  else
    v_r := jsonb_build_object('apagadas', 0, 'ignoradas', 0, 'falhas', '[]'::jsonb);
  end if;
  return v_r || jsonb_build_object('conflitos', v_conf);
end $$;

-- 6. Decisão de um conflito ---------------------------------------------------------------
-- 'qs'     → fica o que o QS tem (só registra a decisão).
-- 'antigo' → mexido_nos_dois: grava o valor do antigo naquele campo;
--            apagado_no_antigo: apaga no QS; apagado_no_qs: recria a linha do antigo;
--            chave_duplicada: NÃO resolve sozinho (decidir à mão qual linha fica).
create or replace function public.exp_recuperar_decidir(p_conflito uuid, p_decisao text, p_obs text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c   exp_recuperar_conflitos%rowtype;
  v_pk text; v_n int := 0; v_r jsonb := '{}'::jsonb;
begin
  if p_decisao not in ('antigo', 'qs') then raise exception 'Decisão tem que ser antigo ou qs'; end if;
  select * into c from exp_recuperar_conflitos where id = p_conflito for update;
  if c.id is null then raise exception 'Conflito % não existe', p_conflito; end if;
  if c.decidido_em is not null then raise exception 'Conflito % já foi decidido (%)', p_conflito, c.decisao; end if;
  v_pk := _exp_espelho_pk(c.tabela);

  if p_decisao = 'antigo' then
    if c.tipo = 'mexido_nos_dois' then
      perform set_config('exp.espelho', 'on', true);
      execute format('update public.%1$I t set %2$I = n.%2$I from jsonb_populate_record(null::public.%1$I, $1) n
                       where t.%3$I::text = $2', c.tabela, c.campo, v_pk)
        using jsonb_build_object(c.campo, c.valor_antigo), c.registro_id;
      get diagnostics v_n = row_count;
      perform set_config('exp.espelho', 'off', true);
      v_r := jsonb_build_object('atualizadas', v_n);
    elsif c.tipo = 'apagado_no_antigo' then
      v_r := exp_espelho_apagar(c.tabela, array[c.registro_id]);
    elsif c.tipo = 'apagado_no_qs' then
      v_r := exp_espelho_aplicar(c.tabela, jsonb_build_array(c.valor_antigo), array(select jsonb_object_keys(c.valor_antigo)));
    else
      raise exception 'chave_duplicada: resolva à mão (qual das duas linhas fica) e decida "qs" depois';
    end if;
  end if;

  update exp_recuperar_conflitos
     set decisao = p_decisao, decidido_em = now(), decidido_por = auth.uid(), obs = coalesce(p_obs, obs)
   where id = p_conflito;
  return v_r || jsonb_build_object('decisao', p_decisao);
end $$;

revoke all on function public._exp_recuperar_conflito(text, text, text, text, jsonb, jsonb, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public._exp_recuperar_chave_ocupada(text, jsonb) from public, anon, authenticated;
revoke all on function public.exp_recuperar_aplicar(text, jsonb, text[], timestamptz) from public, anon, authenticated;
revoke all on function public.exp_recuperar_apagar(text, text[], timestamptz) from public, anon, authenticated;
revoke all on function public.exp_recuperar_decidir(uuid, text, text) from public, anon, authenticated;
grant execute on function public.exp_recuperar_aplicar(text, jsonb, text[], timestamptz) to service_role;
grant execute on function public.exp_recuperar_apagar(text, text[], timestamptz) to service_role;
grant execute on function public.exp_recuperar_decidir(uuid, text, text) to service_role;
