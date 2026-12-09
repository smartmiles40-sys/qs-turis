-- =============================================================================
-- 0514 — PIPELINE DE TECNOLOGIA (Bruno, 09/12/2026)
-- "Vamos criar a pipeline de tecnologia pra ir todas as solicitações de
--  alteração que precisam ser feitas, no modelo de pipeline."
--
-- Em cima do 0513 (qs_reportes_ti). Só acrescenta, nada some:
--   etapas     Novo → Na fila → Em andamento → Em teste → Concluído
--              (+ Descartado = o antigo "Não é erro")
--   tipo       erro | alteracao | nova (funcionalidade nova)
--   prioridade urgente | alta | normal | baixa
--   responsavel_id   quem do TI pegou
--   Em teste   o TI terminou → sino de quem pediu → a pessoa confere:
--              "Funcionou" (Concluído) ou "Ainda com problema" (volta pra Em andamento)
-- =============================================================================

alter table qs_reportes_ti drop constraint if exists qs_reportes_ti_situacao_check;
alter table qs_reportes_ti add constraint qs_reportes_ti_situacao_check
  check (situacao in ('aberto', 'na_fila', 'em_correcao', 'em_teste', 'corrigido', 'nao_e_erro'));

alter table qs_reportes_ti add column if not exists tipo text not null default 'erro'
  check (tipo in ('erro', 'alteracao', 'nova'));
alter table qs_reportes_ti add column if not exists prioridade text not null default 'normal'
  check (prioridade in ('urgente', 'alta', 'normal', 'baixa'));
alter table qs_reportes_ti add column if not exists responsavel_id uuid references qs_users(id) on delete set null;
alter table qs_reportes_ti add column if not exists retorno_autor text
  check (retorno_autor is null or length(retorno_autor) <= 2000);
alter table qs_reportes_ti add column if not exists etapa_em timestamptz not null default now();
create index if not exists qs_reportes_ti_resp on qs_reportes_ti (responsavel_id) where responsavel_id is not null;

-- Quem pede escolhe tipo e prioridade; o resto continua travado na criação.
drop policy if exists qs_reportes_ti_criar on qs_reportes_ti;
create policy qs_reportes_ti_criar on qs_reportes_ti for insert to authenticated
  with check (criado_por = (select auth.uid()) and situacao = 'aberto' and resposta is null
              and resolvido_por is null and responsavel_id is null and retorno_autor is null);

-- Nomes do TI (pro select de responsável).
create or replace function qs_reportes_ti_equipe_lista() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select u.id, u.name from qs_reportes_ti_equipe e join qs_users u on u.id = e.user_id
   where u.is_active order by u.name;
$$;
revoke all on function qs_reportes_ti_equipe_lista() from public, anon;
grant execute on function qs_reportes_ti_equipe_lista() to authenticated;

-- Carimbos: quando entrou na etapa; quem concluiu e quando.
create or replace function qs_reportes_ti_antes() returns trigger
language plpgsql set search_path = public as $$
begin
  new.atualizado_em := now();
  if tg_op = 'UPDATE' and new.situacao is distinct from old.situacao then
    new.etapa_em := now();
    if new.situacao in ('corrigido', 'nao_e_erro') then
      new.resolvido_em := now();
      new.resolvido_por := auth.uid();
    else
      new.resolvido_em := null;
      new.resolvido_por := null;
    end if;
  end if;
  return new;
end $$;

-- Quem pediu confere o que está Em teste (não precisa ser do TI).
create or replace function qs_reporte_confirmar(p_id uuid, p_ok boolean, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r qs_reportes_ti;
begin
  select * into r from qs_reportes_ti where id = p_id for update;
  if not found then raise exception 'Solicitação não encontrada.'; end if;
  if r.criado_por is distinct from auth.uid() and not qs_reporte_eh_ti() then
    raise exception 'Só quem pediu pode conferir.';
  end if;
  if r.situacao <> 'em_teste' then raise exception 'Essa solicitação não está em teste.'; end if;
  update qs_reportes_ti
     set situacao = case when p_ok then 'corrigido' else 'em_correcao' end,
         retorno_autor = nullif(btrim(left(coalesce(p_obs, ''), 2000)), '')
   where id = p_id;
end $$;
revoke all on function qs_reporte_confirmar(uuid, boolean, text) from public, anon;
grant execute on function qs_reporte_confirmar(uuid, boolean, text) to authenticated;

-- Avisos no sino.
create or replace function qs_reportes_ti_avisar() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_quem text;
  v_admin uuid;
  v_ts text := extract(epoch from now())::bigint::text;
begin
  if tg_op = 'INSERT' then
    select coalesce(name, 'Alguém') into v_quem from qs_users where id = new.criado_por;
    for v_admin in select e.user_id from qs_reportes_ti_equipe e join qs_users u on u.id = e.user_id
                   where u.is_active and e.user_id is distinct from new.criado_por loop
      perform qs_aviso_criar(v_admin, 'reporte_ti', null,
        case new.tipo when 'erro' then 'Erro reportado: ' when 'alteracao' then 'Pedido de alteração: ' else 'Ideia nova: ' end || new.titulo,
        coalesce(v_quem, 'Alguém') || coalesce(' · ' || new.area, '') || case when new.prioridade = 'urgente' then ' · URGENTE' else '' end,
        '#ti/' || new.id, 'reporte_ti', new.id::text, 'reporte_ti_novo_' || new.id);
    end loop;
    return null;
  end if;

  -- Pegou pra alguém do TI → sino dessa pessoa.
  if new.responsavel_id is not null and new.responsavel_id is distinct from old.responsavel_id
     and new.responsavel_id is distinct from auth.uid() then
    perform qs_aviso_criar(new.responsavel_id, 'reporte_ti', null, 'Ficou com você: ' || new.titulo,
      'Pipeline de Tecnologia', '#ti/' || new.id, 'reporte_ti', new.id::text,
      'reporte_ti_resp_' || new.id || '_' || v_ts);
  end if;

  if new.situacao is distinct from old.situacao then
    -- Pronto pra testar / concluído / descartado → sino de quem pediu.
    if new.situacao in ('em_teste', 'corrigido', 'nao_e_erro')
       and new.criado_por is not null and new.criado_por is distinct from auth.uid() then
      perform qs_aviso_criar(new.criado_por, 'reporte_ti', null,
        case new.situacao when 'em_teste' then 'Pronto pra você testar: '
                          when 'corrigido' then 'Concluído: ' else 'Respondido: ' end || new.titulo,
        coalesce(new.resposta, case new.situacao
          when 'em_teste' then 'O TI terminou. Confira e diga se funcionou.'
          when 'corrigido' then 'O TI concluiu o que você pediu.'
          else 'O TI respondeu a sua solicitação.' end),
        '#ti/' || new.id, 'reporte_ti', new.id::text, 'reporte_ti_' || new.situacao || '_' || new.id || '_' || v_ts);
    end if;
    -- Quem pediu devolveu ("ainda com problema") → sino do responsável (ou do TI todo).
    if old.situacao = 'em_teste' and new.situacao = 'em_correcao' and auth.uid() = new.criado_por then
      for v_admin in select x from unnest(case when new.responsavel_id is not null then array[new.responsavel_id]
                       else array(select e.user_id from qs_reportes_ti_equipe e) end) as x loop
        perform qs_aviso_criar(v_admin, 'reporte_ti', null, 'Voltou do teste: ' || new.titulo,
          coalesce(new.retorno_autor, 'Quem pediu disse que ainda está com problema.'),
          '#ti/' || new.id, 'reporte_ti', new.id::text, 'reporte_ti_volta_' || new.id || '_' || v_ts);
      end loop;
    end if;
  end if;
  return null;
end $$;

-- -----------------------------------------------------------------------------
-- CONFERÊNCIA:
--   select tipo, prioridade, situacao, count(*) from qs_reportes_ti group by 1,2,3;
--   select * from qs_reportes_ti_equipe_lista();
-- ROLLBACK (manual): as colunas novas podem ficar; voltar o check exige
--   update qs_reportes_ti set situacao = 'aberto' where situacao in ('na_fila','em_teste');
-- -----------------------------------------------------------------------------
