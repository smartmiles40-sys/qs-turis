-- 0433_cancelamento_unico.sql
-- -----------------------------------------------------------------------------
-- CANCELAR VENDA: UM PROCESSO SÓ, PARA TODAS AS ÁREAS (30/11/2026).
--
-- Problema (conferência das vagas 2027 em 30/11): TODOS os passageiros de 2027
-- vieram do Bitrix pelo sistema de Expedições (venda_id nulo). O cancelamento
-- que existia (venda_cancelar, 0367/0428) só cancela venda feita no QS e só tinha
-- botão no Closer. Desistência combinada no Bitrix nunca saía do QS → vaga
-- presa (Amazônia 2027 com 4 a mais, Turquia G3 com 1 a mais) → risco de
-- overbook. Decisões do Bruno (30/11):
--   • o campo de desistência do Bitrix ninguém usa → o QS é quem cancela;
--   • cancelar tira de TUDO (Expedições, Rel, Financeiro, comissão, portal);
--   • TODAS as áreas cancelam (Closer, Operacional, Rel, Financeiro, gestão),
--     com motivo obrigatório e registro de quem/quando/área;
--   • dinheiro já pago: o Financeiro decide (reembolso, multa, crédito).
--
-- O que já existia e é reaproveitado (nada disso muda):
--   • _venda_cancelar_exec (0367+0428): venda do QS inteira (passageiros, fila
--     do espelho, itens, parcelas a receber, viagem do Rel, cartão/Bitrix).
--   • passageiro → 'Cancelado' já dispara a ponte Expedições → Rel
--     (_ponte_trg_pax_rel → _ponte_viagem_perdeu_pax: a viagem sem mais ninguém
--     vira 'cancelada'), a baixa de requisitos e o log de valores.
--
-- Novo:
--   • qs_cancelamentos — o registro (1 linha por cancelamento) + a decisão do
--     Financeiro sobre o valor pago (fin_status sem_valor | a_decidir | decidido).
--   • cancelamento_pode() — quem pode cancelar.
--   • venda_cancelamento_previa(p_passageiros, p_vendas, p_viagem) — monta a
--     lista do que vai sair (pessoas da mesma venda/negócio/viagem sugeridas
--     juntas), o valor pago e as viagens tocadas. Só leitura.
--   • venda_cancelamento(p_passageiros, p_vendas, p_viagens, p_motivo, p_area)
--     — o botão. Vendas do QS → _venda_cancelar_exec; passageiros do Bitrix →
--     'Cancelado' (a ponte faz o Rel); portal do passageiro expira; viagem do Rel
--     pedida que ficou sem ninguém → 'cancelada'; parcelas a receber das viagens
--     canceladas → 'cancelado' (pago fica, aviso no plano); grava o registro.
--   • cancelamento_decidir_fin(p_id, p_decisao, p_valor, p_obs) — Financeiro.
--
-- Idempotente. Volta: drop das 4 funções e da tabela qs_cancelamentos
-- (nada mais depende delas; os cancelamentos já feitos continuam feitos).
-- -----------------------------------------------------------------------------

create table if not exists qs_cancelamentos (
  id                 uuid primary key default gen_random_uuid(),
  criado_em          timestamptz not null default now(),
  criado_por         uuid,
  criado_por_nome    text,
  area               text not null check (area in ('closer','operacional','relacionamento','financeiro','gestao')),
  motivo             text not null,
  venda_ids          uuid[] not null default '{}',
  passageiro_ids     uuid[] not null default '{}',
  viagem_ids         uuid[] not null default '{}',
  expedicao_ids      uuid[] not null default '{}',
  pessoas            jsonb not null default '[]'::jsonb,   -- [{id, nome, expedicao, valor_pago}]
  titulo             text,                                 -- "Fulano + 1 · Amazônia - 2027 (Julho)"
  valor_pago         numeric not null default 0,
  parcelas_canceladas int not null default 0,
  resumo             jsonb not null default '{}'::jsonb,
  fin_status         text not null default 'sem_valor' check (fin_status in ('sem_valor','a_decidir','decidido')),
  fin_decisao        text check (fin_decisao in ('reembolso_total','reembolso_parcial','reter_multa','credito','sem_reembolso')),
  fin_valor_devolver numeric,
  fin_obs            text,
  fin_decidido_por   uuid,
  fin_decidido_em    timestamptz
);
create index if not exists qs_cancelamentos_criado on qs_cancelamentos (criado_em desc);
create index if not exists qs_cancelamentos_fin on qs_cancelamentos (fin_status) where fin_status = 'a_decidir';
create index if not exists qs_cancelamentos_pax on qs_cancelamentos using gin (passageiro_ids);

-- ─────────────────────────────────────────────────────────────────────────────
create or replace function cancelamento_pode()
returns boolean language sql stable security definer set search_path = public as $$
  select rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso() or qs_is_manager()
      or exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active and u.role in ('admin','gestor','closer'));
$$;
revoke all on function cancelamento_pode() from public, anon;
grant execute on function cancelamento_pode() to authenticated;

alter table qs_cancelamentos enable row level security;
drop policy if exists qs_cancelamentos_ler on qs_cancelamentos;
create policy qs_cancelamentos_ler on qs_cancelamentos for select to authenticated using (cancelamento_pode());
-- Escrita só pelas RPCs (security definer).

-- ─────────────────────────────────────────────────────────────────────────────
-- Prévia: quem sai, quanto já foi pago, que viagens são tocadas. Só leitura.
--   Ponto de partida: passageiros e/ou vendas e/ou uma viagem do Rel.
--   Sugere juntos (sugerido = true, a tela já marca): da mesma venda do QS, do
--   mesmo negócio do Bitrix na mesma expedição e — partindo de uma viagem — todos
--   os passageiros ativos ligados a ela.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function venda_cancelamento_previa(p_passageiros uuid[] default null, p_vendas uuid[] default null,
                                                     p_viagem uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_base   uuid[] := coalesce(p_passageiros, '{}');
  v_vendas uuid[] := coalesce(p_vendas, '{}');
  v_pax    jsonb;
  v_vjs    jsonb;
  v_vds    jsonb;
begin
  if not cancelamento_pode() then raise exception 'sem-permissao'; end if;

  if p_viagem is not null then
    v_base := v_base || coalesce((select array_agg(x.passageiro_id) from rel_expedicoes_vinculo x
                                   where x.viagem_id = p_viagem), '{}');
    v_vendas := v_vendas || coalesce((select array_agg(q.id) from qs_vendas q
                                       where q.viagem_id = p_viagem and q.estado <> 'cancelada'), '{}');
  end if;
  -- vendas do QS dos passageiros escolhidos
  v_vendas := v_vendas || coalesce((select array_agg(distinct p.venda_id) from passageiros p
                                     where p.id = any(v_base) and p.venda_id is not null), '{}');

  with alvo as (
    select p.*, true as escolhido from passageiros p where p.id = any(v_base)
  ), juntos as (
    -- mesma venda do QS
    select p.*, false as escolhido from passageiros p where p.venda_id = any(v_vendas) and not (p.id = any(v_base))
    union
    -- mesmo negócio do Bitrix na mesma expedição (casal/família no mesmo card)
    select p.*, false from passageiros p
      join alvo a on a.expedicao_id = p.expedicao_id
                 and nullif(regexp_replace(coalesce(a.bitrix_deal_id, ''), '\D', '', 'g'), '') is not null
                 and regexp_replace(coalesce(p.bitrix_deal_id, ''), '\D', '', 'g') = regexp_replace(a.bitrix_deal_id, '\D', '', 'g')
     where not (p.id = any(v_base))
  ), todos as (
    select distinct on (id) * from (select * from alvo union all select * from juntos) t order by id, escolhido desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'nome', t.nome_completo, 'tipo', t.tipo, 'status', t.status_reserva,
           'expedicao_id', t.expedicao_id, 'expedicao', e.nome, 'embarque', e.data_embarque,
           'venda_id', t.venda_id, 'bitrix_deal_id', t.bitrix_deal_id,
           'valor_contratado', coalesce(t.valor_contratado_brl, 0),
           'valor_pago', case when t.venda_id is null then coalesce(t.valor_pago_brl, 0) else 0 end,
           'escolhido', t.escolhido,
           'ja_cancelado', t.status_reserva::text = 'Cancelado',
           'sugerido', t.status_reserva::text <> 'Cancelado' and t.tipo::text <> 'Líder'
                       and (t.escolhido or t.venda_id is not null or p_viagem is not null)
         ) order by e.data_embarque nulls last, t.nome_completo), '[]'::jsonb)
    into v_pax
    from todos t left join expedicoes e on e.id = t.expedicao_id;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', q.id, 'estado', q.estado, 'negocio_id', q.negocio_id, 'viagem_id', q.viagem_id,
           'pago', coalesce((select sum(coalesce(x.pago_valor, x.valor)) from fin_planos pl join fin_parcelas x on x.plano_id = pl.id
                              where (pl.venda_id = q.id or (q.negocio_id is not null and pl.negocio_id = q.negocio_id))
                                and x.status = 'pago'), 0),
           'a_receber', coalesce((select sum(x.valor) from fin_planos pl join fin_parcelas x on x.plano_id = pl.id
                              where (pl.venda_id = q.id or (q.negocio_id is not null and pl.negocio_id = q.negocio_id))
                                and x.status = 'a_receber'), 0)
         )), '[]'::jsonb)
    into v_vds
    from qs_vendas q where q.id = any(v_vendas) and q.estado <> 'cancelada';

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id, 'titulo', v.titulo, 'status', v.status, 'embarque', v.data_embarque,
           'a_receber', coalesce((select sum(x.valor) from fin_planos pl join fin_parcelas x on x.plano_id = pl.id
                                   where pl.viagem_id = v.id and pl.venda_id is null and x.status = 'a_receber'), 0),
           'pago', coalesce((select sum(coalesce(x.pago_valor, x.valor)) from fin_planos pl join fin_parcelas x on x.plano_id = pl.id
                              where pl.viagem_id = v.id and pl.venda_id is null and x.status = 'pago'), 0)
         )), '[]'::jsonb)
    into v_vjs
    from rel_viagens v
   where v.id in (select coalesce(rv.mesclada_em_id, rv.id) from rel_viagens rv
                   where rv.id = p_viagem
                      or rv.id in (select x.viagem_id from rel_expedicoes_vinculo x where x.passageiro_id = any(v_base))
                      or rv.id in (select q.viagem_id from qs_vendas q where q.id = any(v_vendas)));

  return jsonb_build_object('passageiros', v_pax, 'vendas', v_vds, 'viagens', v_vjs);
end $$;
revoke all on function venda_cancelamento_previa(uuid[], uuid[], uuid) from public, anon;
grant execute on function venda_cancelamento_previa(uuid[], uuid[], uuid) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- O botão "Cancelar venda".
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function venda_cancelamento(p_passageiros uuid[], p_vendas uuid[], p_viagens uuid[],
                                              p_motivo text, p_area text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_mot     text := nullif(trim(coalesce(p_motivo, '')), '');
  v_area    text := coalesce(nullif(trim(p_area), ''), 'gestao');
  v_hoje    text := to_char((now() at time zone 'America/Sao_Paulo')::date, 'DD/MM/YYYY');
  v_marca   text;
  v_vendas  uuid[];
  v_legado  uuid[];
  v_todos   uuid[];
  v_viagens uuid[];
  v_exps    uuid[];
  v_pessoas jsonb;
  v_pago    numeric := 0;
  v_nparc   int := 0;
  v_k       int;
  v_npax    int := 0;
  v_vcanc   int := 0;
  v_r       jsonb;
  v_res     jsonb := '[]'::jsonb;
  v_id      uuid;
  v_nome    text;
  v_titulo  text;
  vid       uuid;
  n         qs_closer_negocios;
  v_amplo   boolean := rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso() or qs_is_manager();
begin
  if not cancelamento_pode() then raise exception 'sem-permissao'; end if;
  if v_mot is null or length(v_mot) < 3 then raise exception 'motivo-obrigatorio'; end if;
  if v_area not in ('closer','operacional','relacionamento','financeiro','gestao') then raise exception 'area-invalida'; end if;
  select name into v_nome from qs_users where id = auth.uid();
  v_marca := '[QS ' || v_hoje || '] ';

  -- Vendas do QS: as pedidas + as dos passageiros escolhidos (cancela a venda inteira).
  select coalesce(array_agg(distinct q.id), '{}') into v_vendas
    from qs_vendas q
   where q.estado <> 'cancelada'
     and (q.id = any(coalesce(p_vendas, '{}'))
          or q.id in (select p.venda_id from passageiros p where p.id = any(coalesce(p_passageiros, '{}'))));
  -- Passageiros do Bitrix (sem venda do QS) ainda ativos.
  select coalesce(array_agg(p.id), '{}') into v_legado
    from passageiros p
   where p.id = any(coalesce(p_passageiros, '{}')) and p.venda_id is null and p.status_reserva::text <> 'Cancelado';
  -- Todos que vão sair (para o registro).
  select coalesce(array_agg(p.id), '{}') into v_todos
    from passageiros p
   where (p.id = any(v_legado) or p.venda_id = any(v_vendas)) and p.status_reserva::text <> 'Cancelado';

  if cardinality(v_vendas) = 0 and cardinality(v_legado) = 0 and cardinality(coalesce(p_viagens, '{}')) = 0 then
    raise exception 'nada-para-cancelar';
  end if;

  -- Fotografia antes (nome, expedição, pago) + viagens tocadas.
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'nome', p.nome_completo, 'expedicao', e.nome,
                                               'valor_pago', case when p.venda_id is null then coalesce(p.valor_pago_brl, 0) else 0 end)
                            order by p.nome_completo), '[]'::jsonb),
         coalesce(sum(case when p.venda_id is null then coalesce(p.valor_pago_brl, 0) else 0 end), 0),
         coalesce(array_agg(distinct p.expedicao_id) filter (where p.expedicao_id is not null), '{}')
    into v_pessoas, v_pago, v_exps
    from passageiros p left join expedicoes e on e.id = p.expedicao_id
   where p.id = any(v_todos);
  v_pago := v_pago + coalesce((select sum(coalesce(x.pago_valor, x.valor))
                                 from qs_vendas q join fin_planos pl on (pl.venda_id = q.id or (q.negocio_id is not null and pl.negocio_id = q.negocio_id))
                                 join fin_parcelas x on x.plano_id = pl.id
                                where q.id = any(v_vendas) and x.status = 'pago'), 0);
  select coalesce(array_agg(distinct vv), '{}') into v_viagens from (
    select coalesce(rv.mesclada_em_id, rv.id) vv from rel_viagens rv
     where rv.id = any(coalesce(p_viagens, '{}'))
        or rv.id in (select x.viagem_id from rel_expedicoes_vinculo x where x.passageiro_id = any(v_legado))
        or rv.id in (select q.viagem_id from qs_vendas q where q.id = any(v_vendas))
  ) s where vv is not null;

  -- 1) Vendas do QS (o processo completo que já existia). Trava cartão → venda.
  foreach v_id in array v_vendas loop
    select n2.* into n from qs_vendas q join qs_closer_negocios n2 on n2.id = q.negocio_id where q.id = v_id for update of n2;
    if found and not v_amplo and not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
    v_r := _venda_cancelar_exec(v_id, v_mot, true);
    v_nparc := v_nparc + coalesce((v_r ->> 'parcelas_canceladas')::int, 0);
    v_npax  := v_npax + coalesce((v_r ->> 'passageiros_cancelados')::int, 0);
    v_res := v_res || jsonb_build_array(v_r);
  end loop;

  -- 2) Passageiros do Bitrix: 'Cancelado' (a vaga volta; a ponte tira do Rel).
  --    A marca "[QS dd/mm/aaaa]" diz à ponte que o cancelamento veio do QS.
  update passageiros p set
    status_reserva = 'Cancelado'::status_reserva,
    observacoes = concat_ws(E'\n', nullif(p.observacoes, ''), v_marca || 'Venda cancelada (' || v_area || '): ' || v_mot)
   where p.id = any(v_legado) and p.status_reserva::text <> 'Cancelado';
  get diagnostics v_k = row_count;
  v_npax := v_npax + v_k;

  -- 3) Portal do passageiro: o link expira.
  update acesso_links set expira_em = now()
   where passageiro_id = any(v_todos) and (expira_em is null or expira_em > now());

  -- 4) Viagens do Rel pedidas que ficaram sem ninguém ativo → canceladas.
  foreach vid in array coalesce(p_viagens, '{}') loop
    select coalesce(mesclada_em_id, id) into vid from rel_viagens where id = vid;
    if vid is not null
       and exists (select 1 from rel_viagens where id = vid and status = 'ativa')
       and not exists (select 1 from rel_expedicoes_vinculo x join passageiros pa on pa.id = x.passageiro_id
                        where x.viagem_id = vid and pa.status_reserva::text in ('Pré-reserva','Confirmado'))
       and not exists (select 1 from qs_vendas q where q.viagem_id = vid and q.estado <> 'cancelada') then
      update rel_viagens set status = 'cancelada',
             observacoes = concat_ws(E'\n', nullif(observacoes, ''), '[Aviso QS ' || v_hoje || '] Venda cancelada: ' || v_mot || '.')
       where id = vid;
      perform _ponte_evento_viagem(vid, 'item', 'ativa', 'cancelada',
        'Cancelamento QS (' || v_area || ', ' || coalesce(v_nome, '?') || '): ' || v_mot);
    end if;
  end loop;

  -- 5) Financeiro das viagens (planos sem venda do QS — os da venda o passo 1 já fez):
  --    viagem cancelada → a receber vira cancelado; ainda ativa → só o aviso (confere o valor).
  update fin_parcelas x set status = 'cancelado', baixa_obs = left('Venda cancelada no QS: ' || v_mot, 500), atualizado_em = now()
    from fin_planos pl join rel_viagens rv on rv.id = pl.viagem_id
   where pl.id = x.plano_id and pl.venda_id is null and rv.id = any(v_viagens) and rv.status = 'cancelada'
     and x.status = 'a_receber';
  get diagnostics v_k = row_count;
  v_nparc := v_nparc + v_k;
  update fin_planos pl set
    observacao = concat_ws(E'\n', nullif(pl.observacao, ''),
      '[Aviso QS ' || v_hoje || '] Cancelamento: ' || v_mot
      || case when rv.status = 'cancelada' then '. Viagem cancelada; parcelas a receber canceladas. Valor pago: o Financeiro decide em Cancelamentos.'
              else '. Saíram: ' || coalesce((select string_agg(j ->> 'nome', ', ') from jsonb_array_elements(v_pessoas) j), '?')
                   || ' — a viagem continua; conferir as parcelas.' end),
    atualizado_em = now()
    from rel_viagens rv
   where rv.id = pl.viagem_id and pl.venda_id is null and rv.id = any(v_viagens);

  select count(*) into v_vcanc from rel_viagens where id = any(v_viagens) and status = 'cancelada';

  v_titulo := coalesce(v_pessoas -> 0 ->> 'nome', (select titulo from rel_viagens where id = any(v_viagens) limit 1), 'Venda')
              || case when jsonb_array_length(v_pessoas) > 1 then ' + ' || (jsonb_array_length(v_pessoas) - 1) else '' end
              || coalesce(' · ' || (v_pessoas -> 0 ->> 'expedicao'), '');

  insert into qs_cancelamentos (criado_por, criado_por_nome, area, motivo, venda_ids, passageiro_ids, viagem_ids, expedicao_ids,
                                pessoas, titulo, valor_pago, parcelas_canceladas, resumo, fin_status)
  values (auth.uid(), v_nome, v_area, v_mot, v_vendas, v_todos, v_viagens, v_exps,
          v_pessoas, left(v_titulo, 300), v_pago, v_nparc,
          jsonb_build_object('vendas', v_res, 'passageiros_cancelados', v_npax, 'viagens_canceladas', v_vcanc),
          case when v_pago > 0 then 'a_decidir' else 'sem_valor' end)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'passageiros_cancelados', v_npax, 'vendas_canceladas', cardinality(v_vendas),
                            'viagens_canceladas', v_vcanc, 'parcelas_canceladas', v_nparc, 'valor_pago', v_pago,
                            'vagas_liberadas', v_npax);
end $$;
revoke all on function venda_cancelamento(uuid[], uuid[], uuid[], text, text) from public, anon;
grant execute on function venda_cancelamento(uuid[], uuid[], uuid[], text, text) to authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- Financeiro decide o que fazer com o valor pago.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function cancelamento_decidir_fin(p_id uuid, p_decisao text, p_valor numeric, p_obs text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not (fin_tem_acesso() or qs_is_manager()) then raise exception 'sem-permissao'; end if;
  if p_decisao not in ('reembolso_total','reembolso_parcial','reter_multa','credito','sem_reembolso') then
    raise exception 'decisao-invalida';
  end if;
  if p_decisao in ('reembolso_parcial') and coalesce(p_valor, 0) <= 0 then raise exception 'valor-obrigatorio'; end if;
  update qs_cancelamentos set
    fin_status = 'decidido', fin_decisao = p_decisao,
    fin_valor_devolver = case p_decisao when 'reembolso_total' then valor_pago
                                        when 'sem_reembolso' then 0
                                        when 'reter_multa' then greatest(valor_pago - coalesce(p_valor, 0), 0)
                                        else p_valor end,
    fin_obs = nullif(trim(coalesce(p_obs, '')), ''),
    fin_decidido_por = auth.uid(), fin_decidido_em = now()
   where id = p_id;
  if not found then raise exception 'nao-encontrado'; end if;
end $$;
revoke all on function cancelamento_decidir_fin(uuid, text, numeric, text) from public, anon;
grant execute on function cancelamento_decidir_fin(uuid, text, numeric, text) to authenticated;

-- Conferência (só leitura):
--   select * from venda_cancelamento_previa(array['<passageiro>']::uuid[], null, null);
--   select criado_em, area, titulo, valor_pago, fin_status from qs_cancelamentos order by criado_em desc;

-- ─────────────────────────────────────────────────────────────────────────────
-- Busca de passageiro ativo para cancelar (tela Cancelamentos — o Financeiro não
-- lê `passageiros` pela RLS de Expedições). Nome (sem acento, via translate — o banco não tem unaccent) ou CPF.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function venda_cancelamento_buscar(p_termo text)
returns table(id uuid, nome text, cpf text, expedicao text, embarque date, status text, venda_id uuid, bitrix_deal_id text)
language plpgsql stable security definer set search_path = public as $$
declare
  t   text := lower(translate(trim(coalesce(p_termo, '')), 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'));
  dig text := regexp_replace(coalesce(p_termo, ''), '\D', '', 'g');
begin
  if not cancelamento_pode() then raise exception 'sem-permissao'; end if;
  if length(t) < 3 then return; end if;
  return query
    select p.id, p.nome_completo, p.cpf, e.nome, e.data_embarque, p.status_reserva::text, p.venda_id, p.bitrix_deal_id
      from passageiros p join expedicoes e on e.id = p.expedicao_id
     where p.status_reserva::text in ('Pré-reserva', 'Confirmado') and p.tipo::text <> 'Líder'
       and (coalesce(e.data_retorno, e.data_embarque) is null
            or coalesce(e.data_retorno, e.data_embarque) >= (now() at time zone 'America/Sao_Paulo')::date)
       and (lower(translate(p.nome_completo, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')) like '%' || t || '%'
            or (length(dig) >= 6 and regexp_replace(coalesce(p.cpf, ''), '\D', '', 'g') like dig || '%'))
     order by e.data_embarque nulls last, p.nome_completo
     limit 30;
end $$;
revoke all on function venda_cancelamento_buscar(text) from public, anon;
grant execute on function venda_cancelamento_buscar(text) to authenticated;
