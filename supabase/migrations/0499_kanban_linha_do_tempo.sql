-- 0499 — Kanban: linha do tempo ÚNICA do cartão (07/12/2026)
-- -----------------------------------------------------------------------------
-- Reescreve kb_linha_do_tempo (MESMA assinatura e colunas da 0498, o front não
-- muda) juntando num lugar só:
--   - kb_eventos: colunas, comentários, campos, responsável, criação — do QS e
--     importados do Bitrix;
--   - o que o QS já grava do LEAD ligado ao cartão (kb_cartoes.lead_id):
--       qs_lead_entradas  → 'entrada'
--       qs_notes          → 'nota'
--       qs_tasks          → 'tarefa'   (só concluídas, com o resultado)
--       qs_call_logs      → 'ligacao'
--       qs_meetings       → 'reuniao'
--       qs_wa_messages    → 'whatsapp' (caixa oficial, entrada e saída)
--       qs_whatsapp_messages → 'whatsapp' / 'ligacao' (kind = call)
--       qs_closer_negocio_eventos (via qs_closer_negocios do lead) → 'closer'
--
-- SECURITY INVOKER: cada pedaço respeita a RLS da tabela de origem — quem não
-- vê o lead não vê as mensagens dele (só os eventos do kanban).
--
-- Coluna "de" das mudanças de coluna: quando a importação não soube (1ª linha
-- de cada leva do histórico do Bitrix), é calculada aqui pela mudança anterior
-- do mesmo cartão. Mudança feita no QS que o Bitrix também registrou (sem a
-- referência casada) aparece uma vez só: a do QS (que diz quem fez).
--
-- Colunas conferidas em produção em 07/12 (information_schema). Só funções e
-- índice novos; nenhuma tabela existente muda.
-- -----------------------------------------------------------------------------

create or replace function public.kb_linha_do_tempo(p_cartao uuid, p_limite integer default 300)
returns table (quando timestamptz, tipo text, titulo text, texto text, quem text, origem text, dados jsonb)
language sql stable security invoker set search_path to 'public' as $$
  with c as (
    select k.id, k.lead_id from kb_cartoes k where k.id = p_cartao
  ),
  -- coluna anterior de cada mudança (pra quando dados.de veio vazio)
  hist as (
    select e.id,
           lag(e.dados->>'para') over (order by e.quando, e.id) as anterior
      from kb_eventos e
     where e.cartao_id = p_cartao and e.tipo in ('etapa','criado')
  ),
  ev as (
    select e.*, coalesce(nullif(e.dados->>'de',''), h.anterior) as de_id
      from kb_eventos e
      left join hist h on h.id = e.id
     where e.cartao_id = p_cartao
       -- a mesma mudança vinda do Bitrix, quando o QS já registrou (com o nome de quem fez)
       and not (e.origem = 'bitrix' and e.tipo = 'etapa' and exists (
             select 1 from kb_eventos q
              where q.cartao_id = e.cartao_id and q.origem = 'qs' and q.tipo = 'etapa'
                and q.dados->>'para' = e.dados->>'para'
                and abs(extract(epoch from (q.quando - e.quando))) < 600))
  ),
  linhas as (
    -- ── Kanban (QS + Bitrix) ────────────────────────────────────────────────
    (select ev.quando as quando,
            ev.tipo as tipo,
            case ev.tipo
              when 'etapa' then case when (ev.dados->>'trocou_funil')::boolean then 'Mudou de funil' else 'Mudou de coluna' end
              when 'comentario' then 'Comentário'
              when 'responsavel' then 'Mudou o responsável'
              when 'campo' then 'Campo alterado' || coalesce(': ' || nullif(ev.dados->>'rotulo',''), '')
              when 'criado' then 'Negócio criado'
              when 'atividade' then 'Atividade'
              else 'Registro' end as titulo,
            case ev.tipo
              when 'etapa' then
                coalesce('De "' || de.nome || '" ', '') || 'para "' || coalesce(pa.nome, ev.dados->>'para', '?') || '"'
                || case when (ev.dados->>'trocou_funil')::boolean then coalesce(' (funil ' || f.nome || ')', '') else '' end
              when 'criado' then coalesce(ev.texto, 'Em "' || coalesce(pa.nome, ev.dados->>'para') || '"'
                || coalesce(' (funil ' || f.nome || ')', ''))
              when 'responsavel' then coalesce(ev.dados->>'de_nome', 'ninguém') || ' → ' || coalesce(ev.dados->>'para_nome', 'ninguém')
              when 'campo' then coalesce(ev.dados->>'de', 'vazio') || ' → ' || coalesce(ev.dados->>'para', 'vazio')
              else ev.texto end as texto,
            ev.quem_nome as quem,
            ev.origem as origem,
            ev.dados || jsonb_build_object('de_nome', de.nome, 'para_nome', pa.nome, 'de', ev.de_id) as dados
       from ev
       left join kb_etapas de on de.id = ev.de_id and ev.tipo = 'etapa'
       left join kb_etapas pa on pa.id = ev.dados->>'para' and ev.tipo in ('etapa','criado')
       left join kb_funis f on f.id = ev.dados->>'funil'
      order by ev.quando desc
      limit p_limite)

    union all
    -- ── Entrada do lead no QS ───────────────────────────────────────────────
    (select le.chegou_em, 'entrada',
            case when le.retorno then 'Lead voltou a entrar' else 'Lead entrou no QS' end,
            null::text, u.name, 'qs', jsonb_build_object('retorno', le.retorno)
       from c join qs_lead_entradas le on le.lead_id = c.lead_id
       left join qs_users u on u.id = le.sdr_id)

    union all
    -- ── Notas ───────────────────────────────────────────────────────────────
    (select n.created_at, 'nota', 'Nota', n.body, u.name, 'qs', jsonb_build_object('tags', to_jsonb(n.tags))
       from c join qs_notes n on n.lead_id = c.lead_id
       left join qs_users u on u.id = n.author_id
      order by n.created_at desc limit p_limite)

    union all
    -- ── Atividades concluídas (com o resultado) ─────────────────────────────
    (select coalesce(t.completed_at, t.scheduled_at, t.created_at), 'tarefa',
            'Atividade concluída' || coalesce(' — ' || replace(t.channel_type, '_', ' '), ''),
            nullif(concat_ws(' · ', replace(t.contact_result, '_', ' '), nullif(t.notes, '')), ''),
            u.name, 'qs',
            jsonb_build_object('canal', t.channel_type, 'resultado', t.contact_result, 'extra', t.is_extra)
       from c join qs_tasks t on t.lead_id = c.lead_id and t.status = 'concluida'
       left join qs_users u on u.id = t.owner_id
      order by coalesce(t.completed_at, t.scheduled_at, t.created_at) desc limit p_limite)

    union all
    -- ── Ligações (discador) ─────────────────────────────────────────────────
    (select cl.created_at, 'ligacao',
            case when cl.answered then 'Ligação atendida' else 'Ligação não atendida' end,
            case when coalesce(cl.duration_sec, 0) > 0
                 then (cl.duration_sec / 60) || ' min ' || (cl.duration_sec % 60) || ' s' end,
            u.name, 'qs',
            jsonb_build_object('telefone', cl.phone, 'duracao_seg', cl.duration_sec, 'provedor', cl.provider, 'atendida', cl.answered)
       from c join qs_call_logs cl on cl.lead_id = c.lead_id
       left join qs_users u on u.id = cl.owner_id
      order by cl.created_at desc limit p_limite)

    union all
    -- ── Reuniões ────────────────────────────────────────────────────────────
    (select m.created_at, 'reuniao',
            'Reunião ' || coalesce(m.status, 'agendada'),
            concat_ws(' — ', nullif(m.title, ''),
                      to_char(m.scheduled_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY "às" HH24:MI')),
            u.name, 'qs',
            jsonb_build_object('status', m.status, 'marcada_para', m.scheduled_at, 'link', m.meeting_link,
                               'closer_id', m.closer_id, 'tipo', m.tipo)
       from c join qs_meetings m on m.lead_id = c.lead_id
       left join qs_users u on u.id = m.owner_id
      order by m.created_at desc limit p_limite)

    union all
    -- ── WhatsApp (caixa oficial / Chatwoot) ─────────────────────────────────
    (select coalesce(w.sent_at, w.created_at), 'whatsapp',
            case when w.direction = 'in' then 'WhatsApp recebido' else 'WhatsApp enviado' end,
            coalesce(nullif(w.content, ''), nullif(w.transcricao, ''),
                     case when jsonb_array_length(coalesce(nullif(w.attachments, 'null'::jsonb), '[]'::jsonb)) > 0 then '[anexo]' end),
            case when w.direction = 'in' then null else w.sender_name end, 'qs',
            jsonb_build_object('direcao', w.direction, 'status', w.status)
       from c join qs_wa_messages w on w.lead_id = c.lead_id and w.deleted_at is null
      order by coalesce(w.sent_at, w.created_at) desc limit p_limite)

    union all
    -- ── WhatsApp (número do SDR) e ligações por WhatsApp ────────────────────
    (select x.created_at,
            case when x.kind = 'call' then 'ligacao' else 'whatsapp' end,
            case when x.kind = 'call' then 'Ligação pelo WhatsApp'
                 when x.direction = 'in' then 'WhatsApp recebido' else 'WhatsApp enviado' end,
            x.body, u.name, 'qs',
            jsonb_build_object('direcao', x.direction, 'status', x.status, 'kind', x.kind)
       from c join qs_whatsapp_messages x on x.lead_id = c.lead_id
       left join qs_users u on u.id = x.owner_id
      order by x.created_at desc limit p_limite)

    union all
    -- ── Cartão do closer ────────────────────────────────────────────────────
    (select ce.criado_em, 'closer',
            'Closer: ' || case ce.tipo
              when 'movido' then 'mudou de etapa' when 'criado' then 'cartão criado'
              when 'pre_venda' then 'pré-venda' when 'contrato' then 'contrato'
              when 'nota' then 'nota' when 'itens' then 'itens da venda'
              when 'editado' then 'cartão editado' when 'bitrix' then 'Bitrix'
              when 'automatico' then 'automático' else coalesce(ce.tipo, 'registro') end,
            coalesce(nullif(ce.texto, ''),
                     case when ce.de_etapa is not null or ce.para_etapa is not null
                          then coalesce(ce.de_etapa, '?') || ' → ' || coalesce(ce.para_etapa, '?') end),
            u.name, 'qs',
            jsonb_build_object('tipo', ce.tipo, 'de', ce.de_etapa, 'para', ce.para_etapa, 'negocio_id', ce.negocio_id)
       from c join qs_closer_negocios n on n.lead_id = c.lead_id
       join qs_closer_negocio_eventos ce on ce.negocio_id = n.id
       left join qs_users u on u.id = ce.autor_id
      order by ce.criado_em desc limit p_limite)
  )
  select l.quando, l.tipo, l.titulo, l.texto, l.quem, l.origem, l.dados
    from linhas l
   where l.quando is not null
   order by l.quando desc
   limit greatest(coalesce(p_limite, 300), 1)
$$;
revoke all on function public.kb_linha_do_tempo(uuid, integer) from public, anon;
grant execute on function public.kb_linha_do_tempo(uuid, integer) to authenticated;

-- Índice pra achar o cartão do closer pelo lead (o único que existia é parcial:
-- só os abertos). Cria só se não houver nenhum índice começando por lead_id.
do $$ begin
  if not exists (
    select 1 from pg_index i
      join pg_class t on t.oid = i.indrelid and t.relname = 'qs_closer_negocios'
      join pg_namespace s on s.oid = t.relnamespace and s.nspname = 'public'
      join pg_attribute a on a.attrelid = t.oid and a.attnum = i.indkey[0]
     where a.attname = 'lead_id' and i.indpred is null
  ) then
    create index kb_qs_closer_negocios_lead on public.qs_closer_negocios(lead_id);
  end if;
end $$;

-- Índice do histórico importado: achar a mudança anterior por cartão/tipo.
create index if not exists kb_eventos_cartao_tipo on public.kb_eventos(cartao_id, tipo, quando);
