-- 0452 — IA de atendimento: voz FIEL de cada SDR (Bruno, 02/12/2026)
-- -----------------------------------------------------------------------------
-- "Você consegue depurar mais ainda as conversas dos SDRs para ficar o mais
--  próximo possível da maneira que eles falam?"
--
-- Até aqui a voz era um guia de estilo (160 mensagens soltas) + 3 conversas de
-- exemplo. Agora:
--   1. ia_atend_pares: cada vez que o cliente falou e o SDR respondeu (o turno
--      inteiro, com os balões e o intervalo entre eles). Preço, data, hora,
--      e-mail, telefone e o nome do cliente viram [valor]/[data]/[hora]/
--      [email]/[número]/[nome] — a IA copia o JEITO, nunca dado velho.
--   2. ia_atend_pares_parecidos: na hora de responder, as respostas reais
--      desse SDR pra mensagens parecidas (busca de texto em português),
--      preferindo a mesma situação (abertura de conversa / cliente voltando).
--   3. ia_atend_habitos: números finos — quantos balões por vez, intervalo
--      entre balões, começa com minúscula, ponto final, "!", vc×você,
--      pra×para, abreviações.
-- -----------------------------------------------------------------------------

create table if not exists public.ia_atend_pares (
  id          bigserial primary key,
  sdr_id      uuid not null references public.qs_users(id) on delete cascade,
  lead_id     uuid,
  cliente     text not null,
  resposta    jsonb not null,               -- ["balão 1", "balão 2"]
  gaps_s      integer[] not null default '{}',  -- segundos entre os balões da resposta
  demora_s    integer,                      -- do cliente até o 1º balão
  abertura    boolean not null default false,   -- 1ª resposta do SDR nessa conversa
  retomada    boolean not null default false,   -- cliente voltou depois de 12 h+
  em          timestamptz not null,
  tsv         tsvector generated always as (to_tsvector('portuguese', cliente)) stored
);
create index if not exists ia_atend_pares_sdr on public.ia_atend_pares (sdr_id, em desc);
create index if not exists ia_atend_pares_tsv on public.ia_atend_pares using gin (tsv);

alter table public.ia_atend_pares enable row level security;
drop policy if exists ia_atend_pares_ler on public.ia_atend_pares;
create policy ia_atend_pares_ler on public.ia_atend_pares for select to authenticated using ((select ia_atend_pode()));

-- Tira do texto o que é DADO (e fica velho) ou é do cliente.
create or replace function public.ia_atend_mascarar(p_texto text, p_nome text default null)
returns text language plpgsql immutable as $$
declare t text := coalesce(p_texto, '');
begin
  t := regexp_replace(t, '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}', '[email]', 'g');
  t := regexp_replace(t, 'https?://\S+', '[link]', 'g');
  t := regexp_replace(t, 'R\$\s?\d[\d.,]*(\s?mil)?', '[valor]', 'gi');
  t := regexp_replace(t, '\m\d{1,3}(\.\d{3})+(,\d{1,2})?\M', '[valor]', 'g');
  t := regexp_replace(t, '\m\d{1,3}\s?mil\M', '[valor]', 'gi');
  t := regexp_replace(t, '\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}', '[número]', 'g');
  t := regexp_replace(t, '\m\d{8,}\M', '[número]', 'g');
  t := regexp_replace(t, '\m\d{1,2}/\d{1,2}(/\d{2,4})?\M', '[data]', 'g');
  t := regexp_replace(t, '\m\d{1,2}(:\d{2}|h\d{0,2})\M', '[hora]', 'gi');
  if p_nome is not null and length(p_nome) >= 3 and p_nome ~ '^[[:alpha:]À-ú]+$' then
    t := regexp_replace(t, '\m' || p_nome || '\M', '[nome]', 'gi');
  end if;
  return t;
end $$;

-- Monta (ou refaz) o banco de pares de UM SDR.
create or replace function public.ia_atend_montar_pares(p_sdr uuid, p_dias integer default 120)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_n integer;
begin
  if not (ia_atend_pode() or session_user in ('postgres', 'supabase_admin')) then raise exception 'sem-permissao'; end if;
  delete from ia_atend_pares where sdr_id = p_sdr;

  with base as (
    select m.lead_id, m.direction, m.sent_at,
           regexp_replace(coalesce(m.transcricao, m.content, ''), '^\*[^*\n]{2,40}\*\s*\n', '') c,
           coalesce(m.sender_name, '') ilike 'autom%' or coalesce(m.sender_name, '') like '% - IA' as robo
      from qs_wa_messages m
     where m.linha_user_id = p_sdr and m.lead_id is not null and m.deleted_at is null
       and m.sent_at > now() - make_interval(days => p_dias)
  ),
  script as (  -- texto repetido 6+ vezes = modelo/disparo, não é a voz dele(a)
    select c from base where direction = 'out' group by c having count(*) >= 6
  ),
  marcada0 as (
    select b.*, (b.direction = 'out' and (b.robo or b.c in (select c from script))) as lixo,
           (b.direction is distinct from lag(b.direction) over (partition by b.lead_id order by b.sent_at))::int as virou
      from base b
     where length(trim(b.c)) > 0
  ),
  marcada as (
    select m0.*, sum(m0.virou) over (partition by m0.lead_id order by m0.sent_at rows unbounded preceding) as grp
      from marcada0 m0
  ),
  turnos as (
    select lead_id, grp, min(direction) direction, bool_or(lixo) lixo,
           min(sent_at) ini, max(sent_at) fim,
           array_agg(c order by sent_at) textos, array_agg(sent_at order by sent_at) horas
      from marcada group by lead_id, grp
  ),
  pares as (
    select t.lead_id, t.textos cli, r.textos resp, r.horas, t.fim cli_fim, r.ini resp_ini,
           not exists (select 1 from turnos o where o.lead_id = t.lead_id and o.direction = 'out' and o.grp < r.grp) as abertura,
           coalesce(t.ini - (select max(p.fim) from turnos p where p.lead_id = t.lead_id and p.grp = t.grp - 1), interval '0') >= interval '12 hours' as retomada
      from turnos t
      join turnos r on r.lead_id = t.lead_id and r.grp = t.grp + 1
     where t.direction = 'in' and r.direction = 'out' and not r.lixo
       and r.ini - t.fim < interval '24 hours'
       and array_length(r.textos, 1) <= 4
  )
  insert into ia_atend_pares (sdr_id, lead_id, cliente, resposta, gaps_s, demora_s, abertura, retomada, em)
  select p_sdr, p.lead_id,
         left(ia_atend_mascarar(array_to_string(p.cli, E'\n'), l.first_name), 600),
         (select jsonb_agg(left(ia_atend_mascarar(x, l.first_name), 500) order by i) from unnest(p.resp) with ordinality u(x, i)),
         coalesce((select array_agg(extract(epoch from p.horas[i] - p.horas[i - 1])::int order by i)
                     from generate_subscripts(p.horas, 1) i where i > 1), '{}'),
         extract(epoch from p.resp_ini - p.cli_fim)::int,
         p.abertura, p.retomada, p.resp_ini
    from pares p
    left join qs_leads l on l.id = p.lead_id
   order by p.resp_ini desc
   limit 4000;

  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Respostas reais desse SDR pra mensagens parecidas com a de agora.
create or replace function public.ia_atend_pares_parecidos(p_sdr uuid, p_texto text, p_situacao text default null, p_n integer default 5)
returns table (cliente text, resposta jsonb, gaps_s integer[], abertura boolean, retomada boolean)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare q tsquery;
begin
  if not (ia_atend_pode() or session_user in ('postgres', 'supabase_admin')) then raise exception 'sem-permissao'; end if;
  begin
    q := nullif(replace(plainto_tsquery('portuguese', coalesce(p_texto, ''))::text, '&', '|'), '')::tsquery;
  exception when others then q := null;
  end;
  return query
  with cand as (
    select p.*, case when q is null then 0 else ts_rank(p.tsv, q) end rk
      from ia_atend_pares p
     where p.sdr_id = p_sdr
       and (q is null or p.tsv @@ q
            or (p_situacao = 'nova' and p.abertura)
            or (p_situacao = 'retomando' and p.retomada))
  )
  select c.cliente, c.resposta, c.gaps_s, c.abertura, c.retomada
    from cand c
   order by ((p_situacao = 'nova' and c.abertura) or (p_situacao = 'retomando' and c.retomada)) desc,
            c.rk desc,
            abs(length(c.cliente) - length(coalesce(p_texto, ''))) asc,
            c.em desc
   limit greatest(1, least(p_n, 10));
end $$;

-- Hábitos finos de escrita (vão pro perfil de voz).
create or replace function public.ia_atend_habitos(p_sdr uuid)
returns jsonb language sql stable security definer set search_path to 'public' as $$
  with p as (select * from ia_atend_pares where sdr_id = p_sdr),
  b as (select jsonb_array_elements_text(resposta) t from p),
  g as (select unnest(gaps_s) s from p)
  select case when (select count(*) from p) < 30 then null else jsonb_build_object(
    'turnos', (select count(*) from p),
    'baloes_1', (select round(100.0 * avg((jsonb_array_length(resposta) = 1)::int)) from p),
    'baloes_2', (select round(100.0 * avg((jsonb_array_length(resposta) = 2)::int)) from p),
    'baloes_3mais', (select round(100.0 * avg((jsonb_array_length(resposta) >= 3)::int)) from p),
    'gap_mediano_s', (select percentile_cont(0.5) within group (order by s) from g where s between 1 and 600),
    'pct_minuscula', (select round(100.0 * avg((t ~ '^[a-zà-ú]')::int)) from b),
    'pct_ponto_final', (select round(100.0 * avg((t ~ '\.\s*$')::int)) from b),
    'pct_exclamacao', (select round(100.0 * avg((t ~ '!')::int)) from b),
    'pct_vc', (select round(100.0 * sum((t ~* '\mvc\M')::int) / nullif(sum((t ~* '\m(vc|você|voce)\M')::int), 0)) from b),
    'pct_pra', (select round(100.0 * sum((t ~* '\m(pra|pro)\M')::int) / nullif(sum((t ~* '\m(pra|pro|para)\M')::int), 0)) from b),
    'abreviacoes', (select coalesce(jsonb_agg(a.w order by a.n desc), '[]'::jsonb) from (
        select m[1] w, count(*) n from b, regexp_matches(lower(t), '\m(vc|tb|tbm|pq|td|blz|obg|msg|q|hj|ngm|cmg|ctz|vdd|mt|mto|tmj|fds)\M', 'g') m
         group by 1 having count(*) >= 5 order by 2 desc limit 8) a)
  ) end
$$;

grant execute on function public.ia_atend_pares_parecidos(uuid, text, text, integer) to authenticated;
grant execute on function public.ia_atend_habitos(uuid) to authenticated;
grant execute on function public.ia_atend_montar_pares(uuid, integer) to authenticated;

-- ── Ajuste depois do 1º teste (02/12): nome do cliente escapava (first_name
-- vazio, apelido "Lary"), resposta pegava balão de HORAS depois (follow-up),
-- turno longo do cliente (encaminhado + spam) ganhava a busca. ─────────────
drop function if exists public.ia_atend_mascarar(text, text);
create or replace function public.ia_atend_mascarar(p_texto text, p_nomes text[] default '{}')
returns text language plpgsql immutable as $$
declare t text := coalesce(p_texto, ''); n text;
begin
  t := regexp_replace(t, '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}', '[email]', 'g');
  t := regexp_replace(t, 'https?://\S+', '[link]', 'g');
  t := regexp_replace(t, 'R\$\s?\d[\d.,]*(\s?mil)?', '[valor]', 'gi');
  t := regexp_replace(t, '\m\d{1,3}(\.\d{3})+(,\d{1,2})?\M', '[valor]', 'g');
  t := regexp_replace(t, '\m\d{1,3}\s?mil\M', '[valor]', 'gi');
  t := regexp_replace(t, '\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}', '[número]', 'g');
  t := regexp_replace(t, '\m\d{8,}\M', '[número]', 'g');
  t := regexp_replace(t, '\m\d{1,2}/\d{1,2}(/\d{2,4})?\M', '[data]', 'g');
  t := regexp_replace(t, '\m\d{1,2}(:\d{2}|h\d{0,2})\M', '[hora]', 'gi');
  foreach n in array coalesce(p_nomes, '{}') loop
    n := trim(n);
    if n is null or length(n) < 3 or n !~ '^[[:alpha:]À-ú]+$' then continue; end if;
    t := regexp_replace(t, '\m' || n || '\M', '[nome]', 'gi');
    -- apelido: "Laryssa" → "Lary", "Gabriela" → "Gabi"
    if length(n) >= 6 then t := regexp_replace(t, '\m' || initcap(left(n, 4)) || '[[:lower:]]{0,2}\M', '[nome]', 'g'); end if;
  end loop;
  -- nome depois de cumprimento/reação: "Bom dia Graciela", "Maravilha Laryssa", "certo Helaine?"
  t := regexp_replace(t, '((?:[Oo]i+e?|[Oo]l[áa]|[Bb]o[ma] (?:[Dd]ia|[Tt]arde|[Nn]oite)|[Mm]aravilha|[Pp]erfeito|[Cc]erto|[Cc]ombinado|[Ee]ntendi|[Oo]brigad[oa]|[Ee]xcelente|[Pp]oxa|[Ss]how|[Ii]sso)[,!]?\s+)[A-ZÀ-Ú][a-zà-ú]{2,}\M(?=\s*[,!?.:]|\s*$|\s+tudo)', '\1[nome]', 'g');
  return t;
end $$;

create or replace function public.ia_atend_montar_pares(p_sdr uuid, p_dias integer default 120)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_n integer;
begin
  if not (ia_atend_pode() or session_user in ('postgres', 'supabase_admin')) then raise exception 'sem-permissao'; end if;
  delete from ia_atend_pares where sdr_id = p_sdr;

  with base as (
    select m.lead_id, m.direction, m.sent_at,
           regexp_replace(coalesce(m.transcricao, m.content, ''), '^\*[^*\n]{2,40}\*\s*\n', '') c,
           coalesce(m.sender_name, '') ilike 'autom%' or coalesce(m.sender_name, '') like '% - IA' as robo
      from qs_wa_messages m
     where m.linha_user_id = p_sdr and m.lead_id is not null and m.deleted_at is null
       and m.sent_at > now() - make_interval(days => p_dias)
  ),
  script as (select c from base where direction = 'out' group by c having count(*) >= 6),
  -- a mesma mensagem gravada 2x (eco do celular + API) conta 1 vez só
  unicas as (
    select * from (
      select b.*, (b.c = lag(b.c) over w and b.direction = lag(b.direction) over w
                   and b.sent_at - lag(b.sent_at) over w < interval '3 minutes') as repetida
        from base b where length(trim(b.c)) > 0
      window w as (partition by b.lead_id order by b.sent_at)
    ) x where not x.repetida or x.repetida is null
  ),
  marcada0 as (
    select b.*, (b.direction = 'out' and (b.robo or b.c in (select c from script))) as lixo,
           (b.direction is distinct from lag(b.direction) over (partition by b.lead_id order by b.sent_at))::int as virou
      from unicas b
  ),
  marcada as (
    select m0.*, sum(m0.virou) over (partition by m0.lead_id order by m0.sent_at rows unbounded preceding) as grp
      from marcada0 m0
  ),
  turnos as (
    select lead_id, grp, min(direction) direction, bool_or(lixo) lixo,
           min(sent_at) ini, max(sent_at) fim,
           array_agg(c order by sent_at) textos, array_agg(sent_at order by sent_at) horas
      from marcada group by lead_id, grp
  ),
  pares as (
    select t.lead_id, t.textos cli, r.textos resp, r.horas, t.fim cli_fim, r.ini resp_ini,
           not exists (select 1 from turnos o where o.lead_id = t.lead_id and o.direction = 'out' and o.grp < r.grp) as abertura,
           coalesce(t.ini - (select max(p.fim) from turnos p where p.lead_id = t.lead_id and p.grp = t.grp - 1), interval '0') >= interval '12 hours' as retomada,
           -- a resposta acaba no 1º intervalo de mais de 10 min (o resto é follow-up, outra situação)
           coalesce((select min(j) - 1 from generate_subscripts(r.horas, 1) j where j > 1 and r.horas[j] - r.horas[j - 1] > interval '10 minutes'),
                    array_length(r.horas, 1)) as corte
      from turnos t
      join turnos r on r.lead_id = t.lead_id and r.grp = t.grp + 1
     where t.direction = 'in' and r.direction = 'out' and not r.lixo
       and r.ini - t.fim < interval '24 hours'
  ),
  validos as (select * from pares where corte between 1 and 4)
  insert into ia_atend_pares (sdr_id, lead_id, cliente, resposta, gaps_s, demora_s, abertura, retomada, em)
  select p_sdr, p.lead_id,
         -- do cliente, só as 4 últimas linhas (o que ele perguntou AGORA)
         left(ia_atend_mascarar(array_to_string(p.cli[greatest(1, array_length(p.cli, 1) - 3):], E'\n'), nm.nomes), 400),
         (select jsonb_agg(left(ia_atend_mascarar(p.resp[i], nm.nomes), 500) order by i) from generate_series(1, p.corte) i),
         coalesce((select array_agg(extract(epoch from p.horas[i] - p.horas[i - 1])::int order by i) from generate_series(2, p.corte) i), '{}'),
         extract(epoch from p.resp_ini - p.cli_fim)::int,
         p.abertura, p.retomada, p.resp_ini
    from validos p
    left join qs_leads l on l.id = p.lead_id
    cross join lateral (
      select array_remove(array[
        l.first_name, l.last_name, split_part(trim(l.full_name), ' ', 1), split_part(trim(l.full_name), ' ', 2),
        (select split_part(trim(w.sender_name), ' ', 1) from qs_wa_messages w where w.lead_id = p.lead_id and w.direction = 'in' and w.sender_name is not null limit 1)
      ], null) nomes
    ) nm
   order by p.resp_ini desc
   limit 4000;

  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Busca: rank normalizado pelo tamanho (texto longo não ganha só por ter mais palavras).
create or replace function public.ia_atend_pares_parecidos(p_sdr uuid, p_texto text, p_situacao text default null, p_n integer default 5)
returns table (cliente text, resposta jsonb, gaps_s integer[], abertura boolean, retomada boolean)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare q tsquery;
begin
  if not (ia_atend_pode() or session_user in ('postgres', 'supabase_admin')) then raise exception 'sem-permissao'; end if;
  begin
    q := nullif(replace(plainto_tsquery('portuguese', coalesce(p_texto, ''))::text, '&', '|'), '')::tsquery;
  exception when others then q := null;
  end;
  return query
  with cand as (
    select p.*, case when q is null then 0 else ts_rank(p.tsv, q, 2) end rk
      from ia_atend_pares p
     where p.sdr_id = p_sdr
       and (q is null or p.tsv @@ q
            or (p_situacao = 'nova' and p.abertura)
            or (p_situacao = 'retomando' and p.retomada))
  )
  select c.cliente, c.resposta, c.gaps_s, c.abertura, c.retomada
    from cand c
   order by ((p_situacao = 'nova' and c.abertura) or (p_situacao = 'retomando' and c.retomada)) desc,
            c.rk desc,
            abs(length(c.cliente) - length(coalesce(p_texto, ''))) asc,
            c.em desc
   limit greatest(1, least(p_n, 10));
end $$;
grant execute on function public.ia_atend_pares_parecidos(uuid, text, text, integer) to authenticated;
grant execute on function public.ia_atend_montar_pares(uuid, integer) to authenticated;
