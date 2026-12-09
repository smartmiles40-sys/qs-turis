-- =============================================================================
-- 0518 — CONVERSAS DO SDR/CLOSER PAGINADAS (Bruno, 09/12/2026)
-- "Tá demorando muito pra carregar; tem que ter página 1 e etc., não demora
--  tanto pra carregar a página, o mesmo vale para as conversas"
--
-- A lista "Conversas" (WhatsApp + Instagram numa lista só) baixava, ao abrir:
--   • WhatsApp: últimos 30 dias + TODA conversa com não lida ou com o cliente
--     falando por último, de qualquer data — de 1.000 em 1.000, até 10 mil;
--   • Instagram: as 300 mais recentes, de novo a cada 30 s;
-- e filtrava/contava tudo no navegador. Agora o banco devolve só a página
-- pedida (50) já filtrada (aba, atendente, esperando resposta, canal, busca),
-- na ordem certa entre os dois canais, com o total e as contagens das abas.
--
--   qs_conversas_pagina(...)   uma página da lista + total + contagens
--   qs_wa_nao_lidas_minhas()   soma das não lidas do badge (sem baixar linhas)
--
-- SECURITY INVOKER: a RLS vale exatamente como hoje pra cada pessoa/papel —
-- qs_wa_threads (0200), qs_leads, mkt_ig_conversas/mkt_ig_contas (0430/0431),
-- qs_wa_pins (só as do próprio usuário), qs_meetings. Só leitura.
-- As abas/filtros continuam sendo organização, não segurança (igual antes).
--
-- REGRAS (as mesmas que a tela aplicava em memória):
--   dono WhatsApp  = qs_leads.owner_id
--   dono Instagram = dono do lead, senão a dona da conta (mkt_ig_contas.dono_id)
--   Instagram sem lead e sem dona da conta fica de fora (é do Marketing)
--   aba 'meus'    = equipe ? dono NÃO é closer (inclui sem dono) : dono = eu
--   aba 'closers' = dono é closer;  'todos' = tudo que a RLS deixa ver
--   esperando WA  = cliente falou e não houve saída depois (last_in_at > last_out_at)
--   esperando IG  = não lida, ou entrada >= última mensagem (−1 s)
--   ordem         = fixadas (WhatsApp, do próprio usuário) no topo, depois a
--                   mensagem mais recente, desempate pela chave (paginação estável)
--
-- CONFERÊNCIA (depois de aplicar, logado como SDR / gestor / closer):
--   select qs_conversas_pagina('todos', true, null, false, 'todos', null, 0, 50)->'total';
--     → igual a  (select count(*) from qs_wa_threads)
--              + (select count(*) from mkt_ig_conversas c left join mkt_ig_contas a on a.id = c.conta_id
--                  where c.lead_id is not null or a.dono_id is not null)
--   select jsonb_array_length(qs_conversas_pagina()->'linhas');   → até 50
--   select qs_wa_nao_lidas_minhas();  → mesmo número do badge de antes
--   explain analyze select qs_conversas_pagina('todos', true, null, true, 'todos', null, 0, 50);
--
-- ROLLBACK:
--   drop function if exists public.qs_conversas_pagina(text, boolean, uuid, boolean, text, text, int, int);
--   drop function if exists public.qs_wa_nao_lidas_minhas();
--   drop index if exists public.idx_qs_wa_threads_nao_lidas;
--   drop index if exists public.mkt_ig_conversas_ultima_idx;
--   (o front antigo não depende de nada disto; o novo mostra erro na lista sem a função)
-- =============================================================================

-- Badge: só as conversas com não lida (fração pequena da tabela).
create index if not exists idx_qs_wa_threads_nao_lidas
  on public.qs_wa_threads (lead_id) where unread > 0;

-- Instagram por última mensagem, de todas as contas juntas.
create index if not exists mkt_ig_conversas_ultima_idx
  on public.mkt_ig_conversas (ultima_mensagem_em desc nulls last);

create or replace function public.qs_conversas_pagina(
  p_aba text default 'todos',           -- 'meus' | 'closers' | 'todos'
  p_equipe boolean default false,       -- visão de equipe (gestão/closer): 'meus' = o que não está com closer
  p_dono uuid default null,             -- filtro "atendente" (só a visão de equipe manda)
  p_so_esperando boolean default false, -- "Esperando resposta"
  p_canal text default 'todos',         -- 'todos' | 'whatsapp' | 'instagram'
  p_busca text default null,            -- nome, telefone (3+ dígitos) ou @
  p_de int default 0,
  p_qtd int default 50
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with
  closers as (select u.id from qs_users u where u.role = 'closer'),
  fixadas as (select p.lead_id from qs_wa_pins p where p.user_id = auth.uid()),
  q as (
    select
      -- texto da busca (sem @ na frente), com %, _ e \ escapados pro LIKE
      nullif(replace(replace(replace(ltrim(btrim(lower(coalesce(p_busca, ''))), '@'),
             '\', '\\'), '%', '\%'), '_', '\_'), '') t,
      nullif(regexp_replace(coalesce(p_busca, ''), '\D', '', 'g'), '') dig
  ),
  wa as (
    select 'wa'::text tipo, t.lead_id chave, t.last_at quando, l.owner_id dono,
           (t.last_in_at is not null and (t.last_out_at is null or t.last_out_at < t.last_in_at)) esperando,
           (f.lead_id is not null) fixada,
           lower(concat_ws(' ', l.full_name, l.first_name)) txt,
           regexp_replace(coalesce(l.phone, ''), '\D', '', 'g') fone
      from qs_wa_threads t
      left join qs_leads l on l.id = t.lead_id
      left join fixadas f on f.lead_id = t.lead_id
     where p_canal in ('todos', 'whatsapp')
  ),
  ig as (
    select 'ig'::text tipo, c.id chave, c.ultima_mensagem_em quando, coalesce(l.owner_id, a.dono_id) dono,
           (c.nao_lidas > 0
            or (c.ultima_entrada_em is not null
                and c.ultima_entrada_em >= coalesce(c.ultima_mensagem_em, '-infinity'::timestamptz) - interval '1 second')) esperando,
           false fixada,
           lower(concat_ws(' ', l.full_name, c.nome, c.username)) txt,
           ''::text fone
      from mkt_ig_conversas c
      left join qs_leads l on l.id = c.lead_id
      left join mkt_ig_contas a on a.id = c.conta_id
     where p_canal in ('todos', 'instagram')
       and (c.lead_id is not null or a.dono_id is not null)
  ),
  base as (
    select b.*, (b.dono is not null and b.dono in (select id from closers)) com_closer
      from (select * from wa union all select * from ig) b
  ),
  na_aba as (
    select b.* from base b
     where case p_aba
             when 'meus' then case when p_equipe then not b.com_closer else b.dono = auth.uid() end
             when 'closers' then b.com_closer
             else true
           end
       and (p_dono is null or b.dono = p_dono)
  ),
  lista as (
    select n.* from na_aba n cross join q
     where (not p_so_esperando or n.esperando)
       and (q.t is null
            or n.txt like '%' || q.t || '%'
            or (q.dig is not null and length(q.dig) >= 3 and n.fone like '%' || q.dig || '%'))
  ),
  pagina as (
    select * from lista
     order by fixada desc, quando desc nulls last, chave
    offset greatest(p_de, 0) limit least(greatest(p_qtd, 1), 200)
  )
  select jsonb_build_object(
    'total', (select count(*) from lista),
    'contagens', (select jsonb_build_object(
                    'meus', count(*) filter (where case when p_equipe then not com_closer else dono = auth.uid() end),
                    'closers', count(*) filter (where com_closer),
                    'todos', count(*))
                    from base),
    'esperando', (select count(*) from na_aba where esperando),
    'linhas', coalesce((
      select jsonb_agg(
               case when p.tipo = 'wa' then
                 jsonb_build_object('tipo', 'wa', 't',
                   to_jsonb(t) || jsonb_build_object('lead',
                     case when l.id is null then null else jsonb_build_object(
                       'id', l.id, 'full_name', l.full_name, 'first_name', l.first_name,
                       'phone', l.phone, 'status', l.status, 'owner_id', l.owner_id) end))
               else
                 jsonb_build_object('tipo', 'ig', 't', jsonb_build_object(
                   'id', c.id, 'lead_id', c.lead_id, 'username', c.username, 'nome', c.nome,
                   'nao_lidas', c.nao_lidas, 'ultima_previa', c.ultima_previa,
                   'ultima_entrada_em', c.ultima_entrada_em, 'ultima_mensagem_em', c.ultima_mensagem_em,
                   'qs_leads', case when li.id is null then null else jsonb_build_object(
                     'full_name', li.full_name, 'owner_id', li.owner_id, 'instagram', li.instagram, 'status', li.status) end,
                   'mkt_ig_contas', case when a.id is null then null else jsonb_build_object(
                     'dono_id', a.dono_id, 'username', a.username) end))
               end
               order by p.fixada desc, p.quando desc nulls last, p.chave)
        from pagina p
        left join qs_wa_threads t on p.tipo = 'wa' and t.lead_id = p.chave
        left join qs_leads l on l.id = t.lead_id
        left join mkt_ig_conversas c on p.tipo = 'ig' and c.id = p.chave
        left join qs_leads li on li.id = c.lead_id
        left join mkt_ig_contas a on a.id = c.conta_id
    ), '[]'::jsonb)
  );
$$;

comment on function public.qs_conversas_pagina(text, boolean, uuid, boolean, text, text, int, int) is
  'Lista "Conversas" (WhatsApp + Instagram) paginada no banco: total, contagens das abas, esperando e a página pedida. SECURITY INVOKER — a RLS de cada tabela vale igual (0518).';

revoke all on function public.qs_conversas_pagina(text, boolean, uuid, boolean, text, text, int, int) from public, anon;
grant execute on function public.qs_conversas_pagina(text, boolean, uuid, boolean, text, text, int, int) to authenticated;

-- Badge de não lidas: mesma regra do countUnread de antes, somada no banco.
--   admin/gestor → todas as não lidas que a RLS mostra (total da operação)
--   os demais    → só as dos leads DELES; o closer também as dos clientes com
--                  reunião agendada/confirmada com ele
create or replace function public.qs_wa_nao_lidas_minhas()
returns int
language sql stable security invoker set search_path = public as $$
  with eu as (
    select auth.uid() id,
           coalesce((select u.role from qs_users u where u.id = auth.uid()), 'sdr') papel
  )
  select coalesce(sum(t.unread), 0)::int
    from qs_wa_threads t cross join eu
   where t.unread > 0
     and eu.id is not null
     and (eu.papel in ('admin', 'gestor')
          or exists (select 1 from qs_leads l where l.id = t.lead_id and l.owner_id = eu.id)
          or (eu.papel = 'closer' and exists (
                select 1 from qs_meetings m
                 where m.lead_id = t.lead_id and m.closer_id = eu.id
                   and m.status in ('agendada', 'confirmada'))));
$$;

comment on function public.qs_wa_nao_lidas_minhas() is
  'Soma das não lidas do WhatsApp pro badge do usuário logado, sem baixar linhas. SECURITY INVOKER (0518).';

revoke all on function public.qs_wa_nao_lidas_minhas() from public, anon;
grant execute on function public.qs_wa_nao_lidas_minhas() to authenticated;
