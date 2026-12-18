-- 0538_cpf_chave_da_ficha.sql — 17/12/2026 (escrita como 0537; o número 0537 ficou com a data da venda do Everton.
-- As marcas "0537" dentro das funções ficam assim de propósito: já estão no banco desde 18/12.)
-- -----------------------------------------------------------------------------
-- CPF é a chave da pessoa; passaporte é a segunda chave (pedido de 17/12).
--   1. Juntar fichas passa a levar TUDO: antes vendas, plano de pagamento,
--      contrato, proposta, cobrança, laudo etc. ficavam presos na ficha antiga.
--   2. Juntar com um clique: quem pode editar a ficha junta quando o CPF (ou o
--      passaporte) é o mesmo. Sem documento, só quem tem a permissão de juntar.
--   3. Venda com CPF não cai mais na ficha de outra pessoa só porque o telefone
--      ou o e-mail é igual (marido e esposa com o mesmo celular).
-- Nenhuma ficha é juntada e nenhum dado é alterado ao rodar. Pode rodar de novo.
-- -----------------------------------------------------------------------------
begin;

-- ── 1. O que é da ficha que sai passa pra ficha que fica ─────────────────────
create or replace function public._cad_juntar_levar(p_manter uuid, p_remover uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  alvo text[];
  antes text := current_setting('cad.juntando', true);
begin
  if p_manter is null or p_remover is null or p_manter = p_remover then return; end if;

  -- As duas fichas como pessoas diferentes da mesma venda: juntar contaria a pessoa duas vezes.
  if to_regclass('public.qs_venda_pessoas') is not null and exists (
       select 1 from qs_venda_pessoas r join qs_venda_pessoas m on m.venda_id = r.venda_id and m.cliente_id = p_manter
        where r.cliente_id = p_remover and r.removida_em is null) then
    raise exception 'As duas fichas estão na mesma venda, como duas pessoas. Tire uma delas da venda e junte de novo.' using errcode = '22023';
  end if;

  perform set_config('cad.juntando', 'on', true);   -- o acesso do app segue como está (sem novo convite)
  foreach alvo slice 1 in array array[
    ['qs_vendas','cliente_id'], ['qs_venda_itens','cliente_id'], ['qs_venda_pessoas','responsavel_cliente_id'],
    ['qs_venda_propostas','cliente_id'], ['qs_propostas','cliente_id'],
    ['qs_contratos','cliente_id'], ['qs_contratos','assinante_cliente_id'],
    ['fin_planos','cliente_id'], ['fin_atendimentos','cliente_id'], ['fin_cobrancas','cliente_id'], ['fin_documentos_fiscais','cliente_id'],
    ['qs_solicitacoes','cliente_id'], ['qs_leads','indicado_por_cliente_id'],
    ['rel_oportunidades','cliente_id'], ['rel_agenda','cliente_id'], ['rel_notas','cliente_id'],
    ['rel_bitrix_arquivos','cliente_id'], ['rel_bitrix_comentarios','cliente_id'], ['rel_expedicoes_vinculo','cliente_id'],
    ['rel_fluxo_execucoes','cliente_id'], ['qs_disparo_envios','cliente_id'],
    ['cad_laudos_medicos','cliente_id'], ['cad_documentos_viagem','cliente_id'],
    ['mkt_contatos','rel_cliente_id'], ['mkt_disparo_sequencia_inscricoes','cliente_id']
  ] loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = alvo[1] and column_name = alvo[2] and data_type = 'uuid') then
      execute format('update public.%1$I set %2$I = $1 where %2$I = $2', alvo[1], alvo[2]) using p_manter, p_remover;
    end if;
  end loop;

  -- Tabelas em que a mesma pessoa não pode repetir: leva só o que a outra ainda não tem.
  if to_regclass('public.app_viajante_acessos') is not null then
    update app_viajante_acessos a set cliente_id = p_manter
     where a.cliente_id = p_remover
       and not exists (select 1 from app_viajante_acessos b where b.cliente_id = p_manter and b.venda_id = a.venda_id);
  end if;
  if to_regclass('public.qs_venda_pessoas') is not null then
    update qs_venda_pessoas a set cliente_id = p_manter
     where a.cliente_id = p_remover
       and not exists (select 1 from qs_venda_pessoas b where b.cliente_id = p_manter and b.venda_id = a.venda_id);
  end if;
  if to_regclass('public.rel_cliente_etiquetas') is not null then
    update rel_cliente_etiquetas a set cliente_id = p_manter
     where a.cliente_id = p_remover
       and not exists (select 1 from rel_cliente_etiquetas b where b.cliente_id = p_manter and b.etiqueta = a.etiqueta);
  end if;
  perform set_config('cad.juntando', coalesce(antes, ''), true);
end $$;
revoke all on function public._cad_juntar_levar(uuid, uuid) from public, anon, authenticated;

create or replace function public.rel_clientes_ao_juntar()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.mesclado_em_id is not null and old.mesclado_em_id is null then
    perform rel_juntar_repontar(new.mesclado_em_id, new.id);
    perform _cad_juntar_levar(new.mesclado_em_id, new.id);   -- 0537
  end if;
  return new;
end $$;

-- O gatilho do acesso do app não age durante a junção (senão cancelaria o convite
-- enviado ou devolveria acesso que a equipe tirou).
do $mig$
declare d text; i int;
begin
  if to_regprocedure('public._app_acesso_trg_pessoa()') is null then return; end if;
  d := replace(pg_get_functiondef('public._app_acesso_trg_pessoa()'::regprocedure), E'\r', '');
  if position('0537' in d) > 0 then return; end if;
  i := position(E'\nbegin\n  begin\n' in d);
  if i = 0 then raise exception '[0537] _app_acesso_trg_pessoa mudou — revisar à mão'; end if;
  d := overlay(d placing E'\nbegin\n  if coalesce(current_setting(''cad.juntando'', true), '''') = ''on'' then return null; end if;   -- 0537\n  begin\n'
               from i for length(E'\nbegin\n  begin\n'));
  execute d;
end $mig$;

-- ── 2. Juntar ────────────────────────────────────────────────────────────────
create or replace function public._cad_juntar(p_manter uuid, p_remover uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  m rel_clientes;
  r rel_clientes;
  v_sem_end boolean;
  v_nome text;
begin
  if p_manter = p_remover then raise exception 'Escolha duas fichas diferentes.'; end if;
  perform 1 from rel_clientes where id in (p_manter, p_remover) order by id for update;
  select * into m from rel_clientes where id = p_manter;
  select * into r from rel_clientes where id = p_remover;
  if m.id is null or r.id is null then raise exception 'Ficha não encontrada.'; end if;
  if m.mesclado_em_id is not null or r.mesclado_em_id is not null then
    raise exception 'Uma das fichas já foi juntada a outra.';
  end if;
  if m.cpf is not null and r.cpf is not null and m.cpf <> r.cpf then
    raise exception 'As fichas têm CPFs diferentes — não são a mesma pessoa.';
  end if;

  update rel_clientes set mesclado_em_id = p_manter, titular_id = null where id = p_remover;

  update rel_clientes set titular_id = p_manter
   where titular_id = p_remover and id <> p_manter and mesclado_em_id is null;
  if m.titular_id = p_remover then
    update rel_clientes set titular_id = null where id = p_manter;
    m.titular_id := null;
  end if;

  -- Endereço entra inteiro, e só se a ficha que fica não tem nenhum (não mistura dois).
  v_sem_end := coalesce(m.endereco_cep, '') || coalesce(m.endereco_rua, '') || coalesce(m.endereco_cidade, '') = '';
  -- Nome: "Mari" ou "Cliente 4396" dá lugar ao nome completo da outra ficha.
  v_nome := case when trim(m.nome) ~* '^cliente( \d+| do bitrix)$'
                   or (trim(m.nome) !~ '\s' and trim(r.nome) ~ '\s' and trim(r.nome) !~* '^cliente( \d+| do bitrix)$')
                 then r.nome else m.nome end;

  update rel_clientes set
    nome                  = v_nome,
    cpf                   = coalesce(m.cpf, r.cpf),
    passaporte            = coalesce(m.passaporte, r.passaporte),
    passaporte_validade   = case when m.passaporte is null or m.passaporte = r.passaporte
                                 then coalesce(m.passaporte_validade, r.passaporte_validade) else m.passaporte_validade end,
    rg                    = coalesce(nullif(trim(m.rg), ''), r.rg),
    nascimento            = coalesce(m.nascimento, r.nascimento),
    telefone              = coalesce(m.telefone, r.telefone),
    email                 = coalesce(m.email, r.email),
    endereco_cep          = case when v_sem_end then r.endereco_cep else m.endereco_cep end,
    endereco_rua          = case when v_sem_end then r.endereco_rua else m.endereco_rua end,
    endereco_numero       = case when v_sem_end then r.endereco_numero else m.endereco_numero end,
    endereco_complemento  = case when v_sem_end then r.endereco_complemento else m.endereco_complemento end,
    endereco_bairro       = case when v_sem_end then r.endereco_bairro else m.endereco_bairro end,
    endereco_cidade       = case when v_sem_end then r.endereco_cidade else m.endereco_cidade end,
    endereco_estado       = case when v_sem_end then r.endereco_estado else m.endereco_estado end,
    perfil                = coalesce(r.perfil, '{}'::jsonb) || coalesce(m.perfil, '{}'::jsonb),
    optout_em             = coalesce(m.optout_em, r.optout_em),   -- quem pediu pra não receber continua sem receber
    bitrix_contato_id     = coalesce(m.bitrix_contato_id, r.bitrix_contato_id),
    lgpd_consentimento_em = coalesce(m.lgpd_consentimento_em, r.lgpd_consentimento_em),
    titular_id            = coalesce(m.titular_id, case when r.titular_id <> p_manter then r.titular_id end),
    parentesco            = case when m.titular_id is not null then m.parentesco
                                 when r.titular_id is not null and r.titular_id <> p_manter then r.parentesco end,
    observacoes           = nullif(concat_ws(E'\n\n', m.observacoes, r.observacoes,
                              case when r.telefone <> m.telefone then 'Outro telefone: ' || r.telefone end,
                              case when r.email <> m.email then 'Outro e-mail: ' || r.email end,
                              case when r.passaporte <> m.passaporte then 'Outro passaporte: ' || r.passaporte end), '')
   where id = p_manter;

  insert into rel_auditoria (tabela, registro_id, acao, antes, depois)
  values ('rel_clientes', p_manter, 'JUNTAR', to_jsonb(r), jsonb_build_object('juntado_em', p_manter));
end $$;
revoke all on function public._cad_juntar(uuid, uuid) from public, anon, authenticated;

-- A de sempre (mesma permissão de antes), agora levando tudo.
create or replace function public.rel_juntar_clientes(p_manter uuid, p_remover uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not rel_tem_acesso() then raise exception 'Sem acesso ao Relacionamento.' using errcode = '42501'; end if;
  if not qs_pode('relacionamento.juntar_clientes') then
    raise exception 'Seu cargo não junta fichas — peça pra gestora.' using errcode = '42501';
  end if;
  perform _cad_juntar(p_manter, p_remover);
end $$;

-- De quem é este CPF/passaporte? (pra mostrar as duas fichas antes de juntar)
create or replace function public.cad_ficha_repetida(p_ficha uuid, p_cpf text default null, p_passaporte text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v uuid := cad_ficha_viva(p_ficha); e rel_clientes; o rel_clientes; v_chave text;
begin
  if not cad_pode_editar(v) then raise exception 'Sem permissão pra editar este cadastro.' using errcode = '42501'; end if;
  select * into e from rel_clientes where id = v;
  if cad_cpf(p_cpf) is not null then
    select * into o from rel_clientes where cpf = cad_cpf(p_cpf) and mesclado_em_id is null and id <> v limit 1;
    if o.id is not null then v_chave := 'CPF'; end if;
  end if;
  if o.id is null and cad_pass(p_passaporte) is not null then
    select * into o from rel_clientes where passaporte = cad_pass(p_passaporte) and mesclado_em_id is null and id <> v limit 1;
    if o.id is not null then v_chave := 'passaporte'; end if;
  end if;
  if o.id is null then return null; end if;
  return jsonb_build_object(
    'chave', v_chave,
    'esta', _cad_resumo_ficha(e.id), 'outra', _cad_resumo_ficha(o.id),
    'cpf_diferente', coalesce(e.cpf <> o.cpf, false),
    'conferir', rel_nome_primeiro(e.nome) is distinct from rel_nome_primeiro(o.nome) or coalesce(e.nascimento <> o.nascimento, false));
end $$;

create or replace function public._cad_resumo_ficha(p uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', c.id, 'nome', c.nome, 'telefone_fim', right(c.telefone, 4), 'nascimento', c.nascimento,
    'tem_cpf', c.cpf is not null, 'criado_em', c.criado_em,
    'viagens', (select count(*) from rel_viagens v where v.cliente_id = c.id and v.mesclada_em_id is null))
    from rel_clientes c where c.id = p
$$;
revoke all on function public._cad_resumo_ficha(uuid) from public, anon, authenticated;

-- Um clique. Fica a ficha que está aberta (p_ficha); a outra entra nela.
create or replace function public.cad_juntar(p_ficha uuid, p_outra uuid, p_cpf text default null, p_passaporte text default null,
  p_sem_documento boolean default false, p_conferido boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v uuid := cad_ficha_viva(p_ficha); w uuid := cad_ficha_viva(p_outra);
  a rel_clientes; b rel_clientes;
  v_cpf text := cad_cpf(p_cpf); v_pass text := cad_pass(p_passaporte);
  v_gestora boolean := rel_tem_acesso() and qs_pode('relacionamento.juntar_clientes');
begin
  if not cad_pode_editar(v) then raise exception 'Sem permissão pra editar este cadastro.' using errcode = '42501'; end if;
  if v = w then return v; end if;   -- já estavam juntas
  select * into a from rel_clientes where id = v;
  select * into b from rel_clientes where id = w;
  if a.id is null or b.id is null then raise exception 'Ficha não encontrada.'; end if;

  if cad_txt(p_cpf) is not null then
    if v_cpf is null or not rel_cpf_valido(v_cpf) then raise exception 'CPF inválido — confira os números.' using errcode = '22023'; end if;
    if a.cpf <> v_cpf or b.cpf <> v_cpf then raise exception 'Este CPF é diferente do que está na ficha — não é a mesma pessoa.' using errcode = '22023'; end if;
    -- Nenhuma das duas tinha CPF: digitar um não prova nada; só quem tem a permissão.
    if b.cpf is null and not v_gestora then raise exception 'Seu cargo não junta estas fichas — peça pro Relacionamento.' using errcode = '42501'; end if;
  elsif v_pass is not null then
    if b.passaporte is null and v_gestora and coalesce(a.passaporte = v_pass, true) then null;   -- a gestora confere o passaporte de uma das duas
    elsif b.passaporte is distinct from v_pass then raise exception 'Este passaporte é diferente do que está na ficha.' using errcode = '22023'; end if;
  elsif p_sem_documento then
    if not v_gestora then raise exception 'Seu cargo não junta fichas sem CPF — peça pro Relacionamento.' using errcode = '42501'; end if;
  else
    raise exception 'Informe o CPF (ou o passaporte) pra juntar.' using errcode = '22023';
  end if;

  if not p_conferido and (rel_nome_primeiro(a.nome) is distinct from rel_nome_primeiro(b.nome) or coalesce(a.nascimento <> b.nascimento, false)) then
    raise exception 'O nome ou o nascimento das fichas é diferente. Confira e confirme que é a mesma pessoa.' using errcode = '22023';
  end if;

  perform _cad_juntar(v, w);
  if v_cpf is not null then update rel_clientes set cpf = v_cpf where id = v and cpf is null;
  elsif v_pass is not null then update rel_clientes set passaporte = v_pass where id = v and passaporte is null; end if;
  return v;
end $$;

revoke all on function public.cad_ficha_repetida(uuid, text, text) from public, anon;
revoke all on function public.cad_juntar(uuid, uuid, text, text, boolean, boolean) from public, anon;
grant execute on function public.cad_ficha_repetida(uuid, text, text) to authenticated;
grant execute on function public.cad_juntar(uuid, uuid, text, text, boolean, boolean) to authenticated;

-- ── 3. A venda acha a ficha certa ────────────────────────────────────────────
-- Com CPF em mãos, uma ficha achada por telefone/e-mail só serve se não tiver CPF
-- e o primeiro nome bater. CPF diferente = outra pessoa, sempre.
create or replace function public._cad_pode_ser(p_ficha_cpf text, p_ficha_nome text, p_cpf text, p_nome text)
returns boolean language sql immutable set search_path = public as $$
  select p_cpf is null or coalesce(p_ficha_cpf = p_cpf, p_nome is null
         or rel_nome_primeiro(p_ficha_nome) = rel_nome_primeiro(p_nome)
         or trim(p_ficha_nome) ~* '^cliente( \d+| do bitrix)$')
$$;

-- Antes de trocar a função, confere se a lógica no banco é a esperada (0445),
-- ignorando comentários e espaços. Se alguém mudou a lógica, para aqui sem mexer em nada.
do $mig$
declare s text;
begin
  select prosrc into s from pg_proc where oid = 'public.venda_cliente_resolver(jsonb)'::regprocedure;
  if position('0537' in s) = 0
     and md5(regexp_replace(regexp_replace(s, '--[^' || chr(10) || ']*', '', 'g'), '[[:space:]]', '', 'g'))
         <> 'd20e97a93f939ce92ff5fbe630f420f3' then
    raise exception '[0537] venda_cliente_resolver mudou — revisar à mão';
  end if;
end $mig$;

create or replace function public.venda_cliente_resolver(p jsonb)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_id    uuid := nullif(p ->> 'id', '')::uuid;
  v_nome  text := nullif(regexp_replace(trim(coalesce(p ->> 'nome', '')), '\s+', ' ', 'g'), '');
  v_cpf   text := nullif(regexp_replace(coalesce(p ->> 'cpf', ''), '\D', '', 'g'), '');
  v_fone  text := regexp_replace(coalesce(p ->> 'telefone', ''), '\D', '', 'g');
  v_mail  text := nullif(lower(trim(coalesce(p ->> 'email', ''))), '');
  v_pass  text := nullif(upper(regexp_replace(coalesce(p ->> 'passaporte', ''), '[^A-Za-z0-9]', '', 'g')), '');
  v_bx    text := nullif(regexp_replace(coalesce(p ->> 'bitrix_contato_id', ''), '\D', '', 'g'), '');   -- 0445
  v_nasc  date;
  v_pval  date;   -- 0437
  v_m     uuid;
  v_cpfok boolean;   -- 0437
begin
  begin v_nasc := nullif(p ->> 'nascimento', '')::date; exception when others then v_nasc := null; end;
  begin v_pval := nullif(coalesce(p ->> 'passaporte_validade', p ->> 'validade_passaporte'), '')::date; exception when others then v_pval := null; end;
  if length(v_fone) in (10, 11) then v_fone := '55' || v_fone; end if;
  if v_fone !~ '^\d{10,15}$' then v_fone := null; end if;
  if v_cpf is not null and v_cpf !~ '^\d{11}$' then v_cpf := null; end if;
  if v_mail is not null and v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_mail := null; end if;
  if v_pass is not null and v_pass !~ '^[A-Z0-9]{5,12}$' then v_pass := null; end if;

  if v_id is not null then
    select coalesce(mesclado_em_id, id) into v_m from rel_clientes where id = v_id;
    v_id := v_m;   -- 0437: id que não existe não volta (antes devolvia o id inexistente sem CPF)
  end if;
  if v_id is null and v_cpf is not null then
    select id into v_id from rel_clientes where cpf = v_cpf and mesclado_em_id is null and arquivado_em is null
     order by titular_id nulls first, criado_em limit 1;
  end if;
  -- 0537: passaporte é a segunda chave (CPF diferente continua sendo outra pessoa).
  if v_id is null and v_pass is not null then
    select id into v_id from rel_clientes where passaporte = v_pass and mesclado_em_id is null and arquivado_em is null
       and (v_cpf is null or cpf is null or cpf = v_cpf) limit 1;
  end if;
  -- 0445: escolhida do Bitrix e já existe ficha com esse contato → é ela.
  if v_id is null and v_bx is not null then
    select id into v_id from rel_clientes where bitrix_contato_id = v_bx and mesclado_em_id is null and arquivado_em is null
       and _cad_pode_ser(cpf, nome, v_cpf, v_nome)   -- 0537
     order by criado_em limit 1;
  end if;
  if v_id is null and v_fone is not null and v_cpf is null then
    v_id := rel_cliente_do_telefone(v_fone);
  elsif v_id is null and v_fone is not null then   -- 0537: com CPF, confere antes
    select id into v_id from rel_clientes
     where rel_fone_chave(telefone) = rel_fone_chave(v_fone) and mesclado_em_id is null and arquivado_em is null
       and _cad_pode_ser(cpf, nome, v_cpf, v_nome)
     order by titular_id nulls first, criado_em limit 1;
  end if;
  if v_id is null and v_mail is not null then
    select id into v_id from rel_clientes where email = v_mail and mesclado_em_id is null and arquivado_em is null
       and _cad_pode_ser(cpf, nome, v_cpf, v_nome)   -- 0537
     order by titular_id nulls first, criado_em limit 1;
  end if;
  -- 0537: passaporte que já é de outra ficha não entra (antes travava a venda).
  if v_pass is not null and exists (select 1 from rel_clientes o where o.passaporte = v_pass and o.mesclado_em_id is null and o.id is distinct from v_id) then
    v_pass := null;
  end if;
  if v_id is not null then
    -- 0437: vale também com id informado — completa só o que está vazio na ficha.
    -- CPF que já é de OUTRA ficha não entra (o resto completa normalmente).
    v_cpfok := v_cpf is not null and not exists (select 1 from rel_clientes o where o.id <> v_id and o.cpf = v_cpf);
    update rel_clientes set
      cpf = case when v_cpfok then coalesce(cpf, v_cpf) else cpf end,
      telefone = coalesce(telefone, v_fone), email = coalesce(email, v_mail),
      passaporte = coalesce(passaporte, v_pass), nascimento = coalesce(nascimento, v_nasc),
      passaporte_validade = coalesce(passaporte_validade, v_pval)
     where id = v_id
       and (cpf is null and v_cpfok or telefone is null and v_fone is not null or email is null and v_mail is not null
            or passaporte is null and v_pass is not null or nascimento is null and v_nasc is not null
            or passaporte_validade is null and v_pval is not null);
    perform _venda_cliente_extras(v_id, p);   -- 0445
    return v_id;
  end if;
  if v_nome is null or length(v_nome) < 2 then raise exception 'pessoa-sem-nome'; end if;
  insert into rel_clientes (nome, cpf, telefone, email, passaporte, passaporte_validade, nascimento, criado_por)
  values (v_nome, v_cpf, v_fone, v_mail, v_pass, v_pval, v_nasc, auth.uid())
  returning id into v_id;
  perform _venda_cliente_extras(v_id, p);   -- 0445: nasce já ligada ao contato do Bitrix
  return v_id;
end;
$function$;

commit;
select position('0537' in pg_get_functiondef('public.venda_cliente_resolver(jsonb)'::regprocedure)) > 0
   and to_regprocedure('public.cad_juntar(uuid, uuid, text, text, boolean, boolean)') is not null as ok;
