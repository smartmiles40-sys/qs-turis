-- 0524 — Histórico de alterações das Expedições (11/12)
-- Bruno: "Nós temos o log de quem fez as alterações dentro das expedições?" → "pode fazer isso".
--
-- Antes: audit_log só guardava expedição, passageiros, requisitos, custos e pagamentos, e o
-- "quem" só saía pra quem tinha login no sistema antigo (tabela usuarios) — quem mexia pelo QS
-- ficava em branco (nos últimos 30 dias, 7 de 55 alterações de expedição tinham nome).
--
-- Agora:
--   • audit_log grava também o usuário do QS (qs_usuario_id), o nome de quem fez (quem_nome,
--     foto do nome na hora) e a expedição da linha (expedicao_id) — pra tela filtrar rápido.
--   • Histórico ligado também em: quartos, passageiro_quarto (Rooming), expedicao_voos,
--     expedicao_avisos, expedicao_info, expedicao_passeios e checklist_itens.
--   • exp_historico(): a aba "Histórico" da expedição (quem, quando, o quê, de → para),
--     em páginas de 50, com filtro por pessoa e por assunto. Dados de saúde só aparecem
--     pra quem pode ver saúde.
-- O que já passou sem nome continua sem nome.

alter table audit_log add column if not exists qs_usuario_id uuid;
alter table audit_log add column if not exists quem_nome text;
alter table audit_log add column if not exists expedicao_id uuid;
create index if not exists audit_log_expedicao on audit_log (expedicao_id, created_at desc) where expedicao_id is not null;
create index if not exists audit_log_expedicao_antes on audit_log ((dados_antes ->> 'expedicao_id')) where acao = 'update';

-- De qual expedição é a linha (pela própria linha, antes ou depois).
create or replace function public._audit_expedicao_id(p_tabela text, j jsonb)
returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid;
begin
  if j is null then return null; end if;
  begin
    if p_tabela = 'expedicoes' then return (j ->> 'id')::uuid; end if;
    if j ? 'expedicao_id' and nullif(j ->> 'expedicao_id', '') is not null then return (j ->> 'expedicao_id')::uuid; end if;
    if p_tabela = 'passageiro_requisitos' then
      select expedicao_id into v from passageiros where id = (j ->> 'passageiro_id')::uuid;
    elsif p_tabela = 'passageiro_quarto' then
      select expedicao_id into v from quartos where id = (j ->> 'quarto_id')::uuid;
      if v is null then select expedicao_id into v from passageiros where id = (j ->> 'passageiro_id')::uuid; end if;
    elsif p_tabela = 'pagamentos' then
      select expedicao_id into v from custos where id = (j ->> 'custo_id')::uuid;
    end if;
  exception when others then return null;
  end;
  return v;
end $$;

create or replace function public.audit_change()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_auth uuid; v_user uuid; v_qs uuid; v_nome text; v_exp uuid;
  j_old jsonb; j_new jsonb;
begin
  begin v_auth := auth.uid(); exception when others then v_auth := null; end;
  -- usuario_id tem FK pra usuarios (sistema antigo); o usuário do QS vai em qs_usuario_id.
  if v_auth is not null then
    select id, nome into v_user, v_nome from usuarios where id = v_auth;
    select id, coalesce(name, v_nome) into v_qs, v_nome from qs_users where id = v_auth;
    if v_qs is null then select nome into v_nome from usuarios where id = v_auth; end if;
  end if;
  if tg_op <> 'INSERT' then j_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then j_new := to_jsonb(new); end if;
  v_exp := _audit_expedicao_id(tg_table_name, coalesce(j_new, j_old));
  if v_exp is null and j_new is not null and j_old is not null then v_exp := _audit_expedicao_id(tg_table_name, j_old); end if;

  if (tg_op = 'INSERT') then
    insert into audit_log(tabela, registro_id, usuario_id, qs_usuario_id, quem_nome, expedicao_id, acao, dados_depois)
    values (tg_table_name, new.id, v_user, v_qs, v_nome, v_exp, 'insert', j_new);
    return new;
  elsif (tg_op = 'UPDATE') then
    if j_old = j_new then return new; end if;   -- salvou sem mudar nada: não polui o histórico
    insert into audit_log(tabela, registro_id, usuario_id, qs_usuario_id, quem_nome, expedicao_id, acao, dados_antes, dados_depois)
    values (tg_table_name, new.id, v_user, v_qs, v_nome, v_exp, 'update', j_old, j_new);
    return new;
  elsif (tg_op = 'DELETE') then
    insert into audit_log(tabela, registro_id, usuario_id, qs_usuario_id, quem_nome, expedicao_id, acao, dados_antes)
    values (tg_table_name, old.id, v_user, v_qs, v_nome, v_exp, 'delete', j_old);
    return old;
  end if;
  return null;
end $function$;

-- Liga o histórico no Rooming, voos, avisos, informações, passeios e checklist
-- (mesma regra das outras: a cópia automática do sistema antigo — exp.espelho — não entra).
do $$
declare t text;
begin
  foreach t in array array['quartos','passageiro_quarto','expedicao_voos','expedicao_avisos','expedicao_info','expedicao_passeios','checklist_itens'] loop
    execute format('drop trigger if exists trg_%1$s_audit on public.%1$I', t);
    execute format($f$create trigger trg_%1$s_audit after insert or delete or update on public.%1$I
      for each row when (coalesce(current_setting('exp.espelho', true), '') <> 'on') execute function audit_change()$f$, t);
  end loop;
end $$;

-- O que já existe: expedição e nome de quem fez (só os do sistema antigo tinham).
update audit_log a set expedicao_id = _audit_expedicao_id(a.tabela, coalesce(a.dados_depois, a.dados_antes))
 where a.expedicao_id is null;
update audit_log a set quem_nome = u.nome from usuarios u where u.id = a.usuario_id and a.quem_nome is null;

-- Nome do assunto da linha ("Quarto 12 · Lima", "Maria Souza · Passaporte"…).
create or replace function public._audit_rotulo(p_tabela text, j jsonb)
returns text language plpgsql stable security definer set search_path = public as $$
declare v text; pax text; q text;
begin
  if j is null then return null; end if;
  begin
    case p_tabela
      when 'expedicoes' then v := coalesce(j ->> 'nome', 'Expedição');
      when 'passageiros' then v := j ->> 'nome_completo';
      when 'passageiro_requisitos' then
        select nome_completo into pax from passageiros where id = (j ->> 'passageiro_id')::uuid;
        v := concat_ws(' · ', pax, coalesce(nullif(j ->> 'descricao', ''), j ->> 'tipo'));
      when 'quartos' then v := concat_ws(' · ', 'Quarto ' || coalesce(nullif(j ->> 'numero', ''), 's/ nº'), nullif(j ->> 'tipo', ''), nullif(j ->> 'hotel_cidade', ''));
      when 'passageiro_quarto' then
        select nome_completo into pax from passageiros where id = (j ->> 'passageiro_id')::uuid;
        select 'Quarto ' || coalesce(nullif(numero, ''), 's/ nº') || coalesce(' · ' || nullif(hotel_cidade, ''), '') into q from quartos where id = (j ->> 'quarto_id')::uuid;
        v := concat_ws(' → ', coalesce(pax, 'Passageiro'), coalesce(q, 'quarto'));
      when 'expedicao_voos' then v := concat_ws(' · ', nullif(j ->> 'trecho', ''), nullif(concat_ws(' ', j ->> 'companhia', j ->> 'numero_voo'), ''),
                                                nullif(concat_ws(' → ', nullif(j ->> 'origem', ''), nullif(j ->> 'destino', '')), ''));
      when 'expedicao_avisos' then v := j ->> 'titulo';
      when 'expedicao_info' then v := j ->> 'titulo';
      when 'expedicao_passeios' then v := j ->> 'nome';
      when 'checklist_itens' then v := j ->> 'tarefa';
      when 'custos' then v := concat_ws(' · ', nullif(j ->> 'servico', ''), nullif(j ->> 'categoria', ''));
      when 'pagamentos' then v := j ->> 'servico';
      else v := null;
    end case;
  exception when others then v := null;
  end;
  return nullif(trim(coalesce(v, '')), '');
end $$;

-- Assunto (como o time chama) de cada tabela.
create or replace function public._audit_assunto(p_tabela text)
returns text language sql immutable as $$
  select case p_tabela
    when 'expedicoes' then 'Expedição'
    when 'passageiros' then 'Passageiro'
    when 'passageiro_requisitos' then 'Documentos'
    when 'quartos' then 'Rooming'
    when 'passageiro_quarto' then 'Rooming'
    when 'expedicao_voos' then 'Voos'
    when 'expedicao_avisos' then 'Avisos'
    when 'expedicao_info' then 'Informações'
    when 'expedicao_passeios' then 'Passeios'
    when 'checklist_itens' then 'Checklist'
    when 'custos' then 'Custos'
    when 'pagamentos' then 'Custos'
    else p_tabela end;
$$;

-- A aba Histórico. p_assunto e p_quem filtram ('' ou null = todos; p_quem = '-' = sem nome).
create or replace function public.exp_historico(p_expedicao uuid, p_assunto text default null, p_quem text default null,
                                                p_limite int default 50, p_offset int default 0)
returns table (id uuid, em timestamptz, assunto text, acao text, alvo text, quem text, mudancas jsonb, total bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  v_saude boolean := exp_pode_ver_saude();
  v_ignorar text[] := array['updated_at','created_at','atualizado_em','criado_em','id','ordem',
                            'valor_atualizado_em','verificado_em','receita_enviada_em','nova_venda_em','concluido_em'];
  v_saude_campos text[] := array['saude','condicoes_medicas','restricoes_alimentares','saude_triagem_obs','perfil_viajante'];
begin
  if not exp_tem_acesso() then raise exception 'sem-permissao'; end if;
  return query
  with base as (
    select a.*, _audit_assunto(a.tabela) as ass,
           coalesce(a.quem_nome, case when a.origem = 'bitrix-webhook' then 'Bitrix (automático)' end) as q
      from audit_log a
     where (a.expedicao_id = p_expedicao
            -- passageiro que SAIU desta expedição (mudou de expedição) aparece nas duas
            or (a.acao = 'update' and a.dados_antes ->> 'expedicao_id' = p_expedicao::text))
       and a.tabela <> 'exp_checklist_modelo'
  ), filtrado as (
    select b.* from base b
     where (coalesce(p_assunto, '') = '' or b.ass = p_assunto)
       and (coalesce(p_quem, '') = '' or (p_quem = '-' and b.q is null) or b.q = p_quem)
       -- update que só mexeu em carimbo (updated_at etc.) não aparece
       and (b.acao <> 'update' or exists (select 1 from jsonb_object_keys(b.dados_depois) k
             where not (k = any(v_ignorar)) and (b.dados_antes -> k) is distinct from (b.dados_depois -> k)))
  )
  select f.id, f.created_at, f.ass, f.acao::text,
         coalesce(_audit_rotulo(f.tabela, coalesce(f.dados_depois, f.dados_antes)), f.ass),
         f.q,
         case when f.acao = 'update' then (
           select coalesce(jsonb_agg(jsonb_build_object(
                    'campo', k,
                    'de',   case when k = 'expedicao_id' then to_jsonb((select x.nome from expedicoes x where x.id::text = f.dados_antes ->> k))
                                when not v_saude and k = any(v_saude_campos) then to_jsonb('(dado de saúde)'::text) else f.dados_antes -> k end,
                    'para', case when k = 'expedicao_id' then to_jsonb((select x.nome from expedicoes x where x.id::text = f.dados_depois ->> k))
                                when not v_saude and k = any(v_saude_campos) then to_jsonb('(dado de saúde)'::text) else f.dados_depois -> k end)
                  order by k), '[]'::jsonb)
             from jsonb_object_keys(f.dados_depois) k
            where not (k = any(v_ignorar))
              and (f.dados_antes -> k) is distinct from (f.dados_depois -> k))
         else null end,
         count(*) over ()
    from filtrado f
   order by f.created_at desc, f.id desc
   limit greatest(1, least(coalesce(p_limite, 50), 200)) offset greatest(0, coalesce(p_offset, 0));
end $$;
grant execute on function public.exp_historico(uuid, text, text, int, int) to authenticated;

-- Quem já mexeu nesta expedição (pro filtro), com quantas alterações.
create or replace function public.exp_historico_pessoas(p_expedicao uuid)
returns table (quem text, qtd bigint)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not exp_tem_acesso() then raise exception 'sem-permissao'; end if;
  return query
  select coalesce(a.quem_nome, case when a.origem = 'bitrix-webhook' then 'Bitrix (automático)' end), count(*)
    from audit_log a
   where a.expedicao_id = p_expedicao and a.tabela <> 'exp_checklist_modelo'
   group by 1 order by 2 desc;
end $$;
grant execute on function public.exp_historico_pessoas(uuid) to authenticated;
