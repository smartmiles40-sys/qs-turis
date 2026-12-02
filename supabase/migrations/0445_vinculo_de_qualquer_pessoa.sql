-- 0445 — Vínculo com QUALQUER pessoa da venda + pessoa que veio do Bitrix já nasce ligada (Bruno, 02/12/2026).
--
--   "Fecharam 3 casais (6 pessoas): o casal 2 e o casal 3 são cônjuges entre si,
--    não do titular." Até aqui a pergunta era só "É o quê do titular?".
--
-- O QUE MUDA
--   1. qs_venda_pessoas.vinculo_de (uuid → qs_venda_pessoas.id). NULO = o vínculo é
--      com o TITULAR (tudo que já existe continua igual). Ex.: Pedro, vinculo 'conjuge',
--      vinculo_de = linha da Ana → "Cônjuge de Ana".
--   2. Na hora de salvar as pessoas novas ainda não têm id: a tela manda
--      `vinculo_de_chave` (a CHAVE da outra pessoa no mesmo payload) e o banco traduz
--      (chave → ficha → linha de qs_venda_pessoas). Chave vazia/nula ou do titular =
--      titular. Payload SEM a chave `vinculo_de_chave` (tela antiga em cache) = não mexe.
--   3. Quem é referenciado saiu da venda → o vínculo de quem dependia dele volta pro
--      titular (vinculo_de = null). Apagar a linha também (on delete set null).
--   4. cad_acompanhantes (família da ficha): o vínculo vai entre as DUAS pessoas
--      certas — antes a venda_subir gravava "cônjuge do titular" pra todo mundo.
--   5. Busca na hora (Subir venda): a pessoa escolhida do BITRIX vem com
--      `bitrix_contato_id` (+ RG e endereço quando o contato tem). Quando a ficha nasce
--      (ou já existe sem contato), ela já fica ligada a esse contato — o QS não cria
--      outro contato no Bitrix. Nunca sobrescreve: só preenche o que está vazio, e o
--      contato que já é de OUTRA ficha não é ligado de novo (índice único).
--
-- RPCs (todas a partir da versão VIGENTE no banco em 02/12, pg_get_functiondef):
--   _venda_cliente_extras (NOVA)        — bitrix_contato_id / rg / endereço, só o vazio
--   venda_cliente_resolver               — acha também pelo bitrix_contato_id; chama a de cima
--   _venda_pessoas_sincronizar           — grava vinculo_de + família da ficha entre as pessoas certas
--   venda_familia_salvar                 — repassa vinculo_de_chave e os extras
--   venda_familia                        — devolve vinculo_de, vinculo_de_nome e chave
--   venda_subir                          — 2 trechos trocados no lugar (bloco DO abaixo): não
--                                          liga ao titular quem é "de" outra pessoa e o json do
--                                          item guarda chave / vinculo_de_chave / condicao
--                                          (reabrir não perde o vínculo nem o "Fechamento em call")

-- ── 1. Coluna ───────────────────────────────────────────────────────────────
alter table qs_venda_pessoas
  add column if not exists vinculo_de uuid references qs_venda_pessoas(id) on delete set null;
comment on column qs_venda_pessoas.vinculo_de is
  '0445: de quem é o vínculo (outra pessoa desta venda). NULO = vínculo com o titular.';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'qs_venda_pessoas_vinculo_de_nao_si') then
    alter table qs_venda_pessoas add constraint qs_venda_pessoas_vinculo_de_nao_si check (vinculo_de is null or vinculo_de <> id);
  end if;
end $$;
create index if not exists qs_venda_pessoas_vinculo_de_idx on qs_venda_pessoas (vinculo_de) where vinculo_de is not null;

-- ── 2. Extras da ficha (Bitrix / RG / endereço) — só o vazio ────────────────
create or replace function public._venda_cliente_extras(p_id uuid, p jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_bx   text;
  v_rg   text;
  v_end  boolean;
begin
  if p_id is null or p is null or jsonb_typeof(p) <> 'object' then return; end if;
  v_bx := nullif(regexp_replace(coalesce(p ->> 'bitrix_contato_id', ''), '\D', '', 'g'), '');
  v_rg := nullif(left(trim(coalesce(p ->> 'rg', '')), 30), '');
  v_end := nullif(trim(coalesce(p ->> 'endereco_rua', '') || coalesce(p ->> 'endereco_cidade', '') || coalesce(p ->> 'endereco_cep', '')), '') is not null;
  -- Contato que já é de outra ficha não entra (rel_clientes_bitrix_uq).
  if v_bx is not null and exists (select 1 from rel_clientes o where o.id <> p_id and o.bitrix_contato_id = v_bx and o.mesclado_em_id is null) then
    v_bx := null;
  end if;
  if v_bx is null and v_rg is null and not v_end then return; end if;
  update rel_clientes c set
    bitrix_contato_id = coalesce(nullif(trim(c.bitrix_contato_id), ''), v_bx),
    rg = coalesce(nullif(trim(c.rg), ''), v_rg),
    -- Endereço só entra inteiro e só se a ficha não tem NADA de endereço (não mistura dois endereços).
    endereco_cep         = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_cep', '')), 20), '') else c.endereco_cep end,
    endereco_rua         = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_rua', '')), 300), '') else c.endereco_rua end,
    endereco_numero      = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_numero', '')), 30), '') else c.endereco_numero end,
    endereco_complemento = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_complemento', '')), 200), '') else c.endereco_complemento end,
    endereco_bairro      = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_bairro', '')), 120), '') else c.endereco_bairro end,
    endereco_cidade      = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_cidade', '')), 120), '') else c.endereco_cidade end,
    endereco_estado      = case when v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = ''
                                then nullif(left(trim(coalesce(p ->> 'endereco_estado', '')), 60), '') else c.endereco_estado end
   where c.id = p_id
     and (nullif(trim(c.bitrix_contato_id), '') is null and v_bx is not null
          or nullif(trim(c.rg), '') is null and v_rg is not null
          or v_end and coalesce(c.endereco_rua, '') || coalesce(c.endereco_cidade, '') || coalesce(c.endereco_cep, '') = '');
end $function$;
revoke all on function public._venda_cliente_extras(uuid, jsonb) from public, anon, authenticated;

-- ── 3. venda_cliente_resolver: + bitrix_contato_id (acha e liga) ────────────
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
  -- 0445: escolhida do Bitrix e já existe ficha com esse contato → é ela.
  if v_id is null and v_bx is not null then
    select id into v_id from rel_clientes where bitrix_contato_id = v_bx and mesclado_em_id is null and arquivado_em is null
     order by criado_em limit 1;
  end if;
  if v_id is null and v_fone is not null then
    v_id := rel_cliente_do_telefone(v_fone);
  end if;
  if v_id is null and v_mail is not null then
    select id into v_id from rel_clientes where email = v_mail and mesclado_em_id is null and arquivado_em is null
     order by titular_id nulls first, criado_em limit 1;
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

-- ── 4. _venda_pessoas_sincronizar: + vinculo_de ─────────────────────────────
create or replace function public._venda_pessoas_sincronizar(p_venda uuid, p_cli uuid, p_viaj jsonb, p_chaves jsonb, p_mapa jsonb, p_ref date)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  vj      jsonb;
  rec     record;
  r       jsonb;
  k       text;
  v_acc   jsonb := '{}'::jsonb;
  v_pcli  uuid;
  v_vin   text;
  v_nasc  date;
  v_menor boolean;
  v_resp  uuid;
  v_val   numeric;
  v_ant   qs_venda_pessoas;
  v_mud   int := 0;
  v_n     int;
  v_comp  boolean;
  v_ccomp text[];    -- 0445: chaves de quem é o comprador no payload
  v_outro boolean;   -- 0445: o vínculo é com OUTRA pessoa (não o titular)
  v_decli uuid;      -- 0445: ficha da pessoa de quem é o vínculo
  v_de    uuid;      -- 0445: linha (qs_venda_pessoas) de quem é o vínculo
begin
  if p_venda is null or p_cli is null then return 0; end if;
  if jsonb_typeof(p_viaj) <> 'array' then p_viaj := '[]'::jsonb; end if;
  p_chaves := coalesce(p_chaves, '{}'::jsonb);
  p_mapa := coalesce(p_mapa, '{}'::jsonb);
  select coalesce(array_agg(x ->> 'chave'), '{}') into v_ccomp
    from jsonb_array_elements(p_viaj) x
   where jsonb_typeof(x) = 'object' and coalesce((x ->> 'comprador')::boolean, false) and nullif(x ->> 'chave', '') is not null;

  for vj in select * from jsonb_array_elements(p_viaj) loop
    v_outro := nullif(vj ->> 'vinculo_de_chave', '') is not null
               and vj ->> 'vinculo_de_chave' is distinct from vj ->> 'chave'
               and not ((vj ->> 'vinculo_de_chave') = any(v_ccomp));
    if coalesce((vj ->> 'comprador')::boolean, false) then
      v_pcli := p_cli;
    elsif nullif(vj ->> 'chave', '') is not null and p_chaves ? (vj ->> 'chave') then
      v_pcli := (p_chaves ->> (vj ->> 'chave'))::uuid;
    else
      continue when nullif(trim(coalesce(vj ->> 'nome', '')), '') is null and nullif(vj ->> 'cliente_id', '') is null;
      v_pcli := venda_cliente_resolver(jsonb_build_object('id', vj ->> 'cliente_id', 'nome', vj ->> 'nome',
                  'telefone', vj ->> 'telefone', 'email', vj ->> 'email', 'cpf', vj ->> 'cpf',
                  'nascimento', vj ->> 'nascimento', 'bitrix_contato_id', vj ->> 'bitrix_contato_id'));
      v_vin := nullif(trim(coalesce(vj ->> 'vinculo', '')), '');
      -- 0445: quem é "de" outra pessoa NÃO vira família do titular (a ligação certa vai no fim).
      if v_vin in ('conjuge','filho','pai_mae','irmao','amigo','outro') and v_pcli is not null and v_pcli <> p_cli and not v_outro then
        update cad_acompanhantes set vinculo = v_vin
         where cliente_id = p_cli and acompanhante_id = v_pcli and vinculo <> v_vin;
        update cad_acompanhantes set vinculo = cad_vinculo_inverso(v_vin)
         where cliente_id = v_pcli and acompanhante_id = p_cli and vinculo <> cad_vinculo_inverso(v_vin);
        insert into cad_acompanhantes (cliente_id, acompanhante_id, vinculo)
        values (p_cli, v_pcli, v_vin)
        on conflict do nothing;
      end if;
    end if;
    continue when v_pcli is null;
    -- 0445: veio do Bitrix (busca na hora) → a ficha fica ligada ao contato; RG/endereço só no vazio.
    if v_pcli <> p_cli then perform _venda_cliente_extras(v_pcli, vj); end if;
    if nullif(vj ->> 'chave', '') is not null then
      p_chaves := p_chaves || jsonb_build_object(vj ->> 'chave', v_pcli);
    end if;
    k := v_pcli::text;
    r := coalesce(v_acc -> k, jsonb_build_object('cliente_id', v_pcli, 'comprador', v_pcli = p_cli, 'itens', '[]'::jsonb));
    if r ->> 'chave' is null and nullif(vj ->> 'chave', '') is not null then r := r || jsonb_build_object('chave', vj ->> 'chave'); end if;
    if v_pcli <> p_cli and nullif(trim(coalesce(vj ->> 'vinculo', '')), '') in ('conjuge','filho','pai_mae','irmao','amigo','outro') then
      r := r || jsonb_build_object('vinculo', trim(vj ->> 'vinculo'));
    end if;
    -- 0445: a tela disse de quem é o vínculo (chave presente, mesmo vazia). Entre itens, quem aponta pra alguém ganha.
    if vj ? 'vinculo_de_chave' and (not coalesce((r ->> 'vinculo_de_def')::boolean, false) or v_outro) then
      r := r || jsonb_build_object('vinculo_de_def', true, 'vinculo_de_chave', case when v_outro then vj ->> 'vinculo_de_chave' end);
    end if;
    if jsonb_typeof(vj -> 'aereo_incluso') = 'boolean' then r := r || jsonb_build_object('aereo_incluso', vj -> 'aereo_incluso'); end if;
    if nullif(vj ->> 'chave', '') is not null and nullif(p_mapa ->> (vj ->> 'chave'), '') is not null then
      r := r || jsonb_build_object('passageiro_id', p_mapa ->> (vj ->> 'chave'));
    end if;
    if nullif(vj ->> 'responsavel_chave', '') is not null then r := r || jsonb_build_object('responsavel_chave', vj ->> 'responsavel_chave'); end if;
    if nullif(vj ->> 'valor_contratado', '') is not null then
      r := r || jsonb_build_object('valor', coalesce(nullif(r ->> 'valor', '')::numeric, 0) + (vj ->> 'valor_contratado')::numeric);
    end if;
    if nullif(vj ->> 'item', '') is not null then
      r := jsonb_set(r, '{itens}', (r -> 'itens') || to_jsonb((vj ->> 'item')::int));
    end if;
    v_acc := v_acc || jsonb_build_object(k, r);
  end loop;

  if not v_acc ? p_cli::text then
    v_acc := v_acc || jsonb_build_object(p_cli::text, jsonb_build_object('cliente_id', p_cli, 'comprador', true, 'itens', '[]'::jsonb));
  end if;

  for rec in select key, value from jsonb_each(v_acc) loop
    v_pcli := rec.key::uuid;
    r := rec.value;
    v_comp := v_pcli = p_cli;
    select nascimento into v_nasc from rel_clientes where id = v_pcli;
    v_menor := case when v_nasc is null then null else v_nasc > (p_ref - interval '18 years')::date end;
    v_resp := null;
    if v_menor and not v_comp then
      v_resp := coalesce(nullif(p_chaves ->> coalesce(r ->> 'responsavel_chave', ''), '')::uuid, p_cli);
      if v_resp = v_pcli then v_resp := p_cli; end if;
    end if;
    v_val := nullif(r ->> 'valor', '')::numeric;
    select * into v_ant from qs_venda_pessoas where venda_id = p_venda and cliente_id = v_pcli;
    if not found then
      insert into qs_venda_pessoas (venda_id, cliente_id, comprador, chave, vinculo, menor, responsavel_cliente_id, valor,
                                    aereo_incluso, itens, passageiro_id, bitrix_status)
      values (p_venda, v_pcli, v_comp, r ->> 'chave', case when v_comp then null else r ->> 'vinculo' end, v_menor, v_resp, v_val,
              (r ->> 'aereo_incluso')::boolean,
              coalesce((select array_agg(distinct x::int order by x::int) from jsonb_array_elements_text(r -> 'itens') x), '{}'),
              nullif(r ->> 'passageiro_id', '')::uuid,
              case when v_comp then 'nao_se_aplica' else 'pendente' end);
      v_mud := v_mud + 1;
    else
      if v_ant.comprador is distinct from v_comp or v_ant.valor is distinct from v_val
         or v_ant.vinculo is distinct from (case when v_comp then null else r ->> 'vinculo' end)
         or v_ant.removida_em is not null or v_ant.menor is distinct from v_menor then
        v_mud := v_mud + 1;
        update qs_venda_pessoas set bitrix_status = case
                 when v_comp then 'nao_se_aplica'
                 else 'pendente' end
         where id = v_ant.id;
      end if;
      update qs_venda_pessoas set
        comprador = v_comp,
        chave = coalesce(r ->> 'chave', chave),
        vinculo = case when v_comp then null else coalesce(r ->> 'vinculo', vinculo) end,
        vinculo_de = case when v_comp then null else vinculo_de end,   -- 0445: o de quem vem logo abaixo
        menor = v_menor,
        responsavel_cliente_id = v_resp,
        valor = v_val,
        aereo_incluso = coalesce((r ->> 'aereo_incluso')::boolean, aereo_incluso),
        itens = coalesce((select array_agg(distinct x::int order by x::int) from jsonb_array_elements_text(r -> 'itens') x), '{}'),
        passageiro_id = coalesce(nullif(r ->> 'passageiro_id', '')::uuid, passageiro_id),
        removida_em = null,
        atualizado_em = now()
       where id = v_ant.id;
    end if;
  end loop;

  update qs_venda_pessoas set
    removida_em = now(),
    bitrix_status = case when bitrix_deal_id is not null then 'removida' else 'nao_se_aplica' end,
    atualizado_em = now()
   where venda_id = p_venda and removida_em is null and not (v_acc ? cliente_id::text);
  get diagnostics v_n = row_count;

  -- 0445: de quem é o vínculo (chave → ficha → linha desta venda). Titular / chave perdida / ele mesmo = nulo.
  for rec in select key, value from jsonb_each(v_acc) loop
    r := rec.value;
    continue when not coalesce((r ->> 'vinculo_de_def')::boolean, false);
    v_pcli := rec.key::uuid;
    continue when v_pcli = p_cli;
    v_de := null;
    v_decli := nullif(p_chaves ->> coalesce(r ->> 'vinculo_de_chave', ''), '')::uuid;
    if v_decli is not null and v_decli <> p_cli and v_decli <> v_pcli then
      select id into v_de from qs_venda_pessoas where venda_id = p_venda and cliente_id = v_decli and removida_em is null and not comprador;
    end if;
    update qs_venda_pessoas set vinculo_de = v_de, atualizado_em = now()
     where venda_id = p_venda and cliente_id = v_pcli and vinculo_de is distinct from v_de;
    -- Família da ficha entre as duas pessoas certas (mesma regra da ligação com o titular).
    v_vin := r ->> 'vinculo';
    if v_de is not null and v_vin in ('conjuge','filho','pai_mae','irmao','amigo','outro') then
      update cad_acompanhantes set vinculo = v_vin
       where cliente_id = v_decli and acompanhante_id = v_pcli and vinculo <> v_vin;
      update cad_acompanhantes set vinculo = cad_vinculo_inverso(v_vin)
       where cliente_id = v_pcli and acompanhante_id = v_decli and vinculo <> cad_vinculo_inverso(v_vin);
      insert into cad_acompanhantes (cliente_id, acompanhante_id, vinculo)
      values (v_decli, v_pcli, v_vin)
      on conflict do nothing;
    end if;
  end loop;
  -- Quem era referenciado saiu (ou virou o titular): o vínculo de quem dependia dele volta pro titular.
  update qs_venda_pessoas d set vinculo_de = null, atualizado_em = now()
   where d.venda_id = p_venda and d.vinculo_de is not null
     and (d.comprador or exists (select 1 from qs_venda_pessoas x where x.id = d.vinculo_de and (x.removida_em is not null or x.comprador or x.venda_id <> p_venda)));

  return v_mud + v_n;
end $function$;

-- ── 5. venda_familia_salvar: + vinculo_de_chave e extras ────────────────────
create or replace function public.venda_familia_salvar(p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_neg    uuid := nullif(p ->> 'negocio_id', '')::uuid;
  v_pes    jsonb := case when jsonb_typeof(p -> 'pessoas') = 'array' then p -> 'pessoas' end;
  n        qs_closer_negocios;
  v        qs_vendas;
  v_cli    uuid;
  pe       jsonb;
  v_pcli   uuid;
  v_ant    qs_venda_pessoas;
  v_viaj   jsonb := '[]'::jsonb;
  v_val    numeric;
  v_it     int;
  v_prim   boolean;
  v_comp   boolean;
  v_tem_c  boolean := false;
  v_vin    text;
  v_antes  uuid[];
  v_depois uuid[];
  v_sairam uuid[] := '{}';
  v_ref    date;
  v_mud    int;
begin
  if v_neg is null then raise exception 'negocio-obrigatorio'; end if;
  if v_pes is null then raise exception 'pessoas-invalidas'; end if;
  if jsonb_array_length(v_pes) > 60 then raise exception 'pessoas-demais'; end if;

  select * into n from qs_closer_negocios where id = v_neg for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
  if n.etapa in ('perdido','venda_cancelada') then raise exception 'negocio-perdido'; end if;

  perform _venda_do_negocio_garantir(v_neg);
  select * into v from qs_vendas where negocio_id = v_neg for update;
  if v.estado = 'cancelada' then raise exception 'venda-cancelada'; end if;
  v_cli := v.cliente_id;

  -- pessoa_id (linha de qs_venda_pessoas desta venda) → cliente_id/comprador, quando a tela mandar.
  select coalesce(jsonb_agg(case
           when jsonb_typeof(x) = 'object' and nullif(x ->> 'pessoa_id', '') is not null and vp.id is not null
             then x || jsonb_build_object('cliente_id', coalesce(nullif(x ->> 'cliente_id', ''), vp.cliente_id::text),
                                          'comprador', coalesce((x ->> 'comprador')::boolean, false) or vp.comprador,
                                          'chave', coalesce(nullif(x ->> 'chave', ''), vp.chave))
           else x end order by o), '[]'::jsonb)
    into v_pes
    from jsonb_array_elements(v_pes) with ordinality t(x, o)
    left join qs_venda_pessoas vp on vp.venda_id = v.id
          and vp.id::text = case when jsonb_typeof(x) = 'object' then x ->> 'pessoa_id' end;

  -- Venda sem comprador ainda (lead sem nome/contato): o comprador da tela vira o titular.
  if v_cli is null then
    select x into pe from jsonb_array_elements(v_pes) x
     where coalesce((x ->> 'comprador')::boolean, false) and not coalesce((x ->> 'removida')::boolean, false) limit 1;
    if pe is not null then
      v_cli := venda_cliente_resolver(jsonb_build_object('id', pe ->> 'cliente_id', 'nome', pe ->> 'nome',
                 'telefone', pe ->> 'telefone', 'email', pe ->> 'email', 'cpf', pe ->> 'cpf', 'nascimento', pe ->> 'nascimento',
                 'bitrix_contato_id', pe ->> 'bitrix_contato_id'));
    end if;
    if v_cli is null then raise exception 'comprador-sem-ficha'; end if;
    update qs_vendas set cliente_id = v_cli, atualizado_em = now() where id = v.id;
  end if;

  -- Quem já está na venda (só com nome/chave) é reconhecido — não duplica ficha.
  v_pes := _venda_viajantes_com_ficha(v.id, v_pes);
  select coalesce(array_agg(cliente_id), '{}') into v_antes
    from qs_venda_pessoas where venda_id = v.id and removida_em is null;

  for pe in select * from jsonb_array_elements(v_pes) loop
    continue when jsonb_typeof(pe) <> 'object';
    continue when coalesce((pe ->> 'removida')::boolean, false);
    if coalesce((pe ->> 'comprador')::boolean, false) then
      v_pcli := v_cli;
    else
      continue when nullif(trim(coalesce(pe ->> 'nome', '')), '') is null and nullif(pe ->> 'cliente_id', '') is null;
      v_pcli := venda_cliente_resolver(jsonb_build_object('id', pe ->> 'cliente_id', 'nome', pe ->> 'nome',
                  'telefone', pe ->> 'telefone', 'email', pe ->> 'email', 'cpf', pe ->> 'cpf', 'nascimento', pe ->> 'nascimento',
                  'bitrix_contato_id', pe ->> 'bitrix_contato_id'));
    end if;
    continue when v_pcli is null;
    perform _venda_cliente_completar(v_pcli, pe);
    perform _venda_cliente_extras(v_pcli, pe);   -- 0445: Bitrix / RG / endereço (só o vazio)
    v_comp := v_pcli = v_cli;
    if v_comp then v_tem_c := true; end if;
    v_vin := nullif(trim(coalesce(pe ->> 'vinculo', '')), '');
    if v_vin is not null and v_vin not in ('conjuge','filho','pai_mae','irmao','amigo','outro') then
      raise exception 'vinculo-invalido';
    end if;
    v_ant := null;
    select * into v_ant from qs_venda_pessoas where venda_id = v.id and cliente_id = v_pcli;
    v_val := case when nullif(pe ->> 'valor', '') is not null then (pe ->> 'valor')::numeric else v_ant.valor end;
    if v_val is not null and v_val < 0 then raise exception 'valor-invalido'; end if;
    -- Uma linha por item em que a pessoa já estava (o sincronizar junta e soma); o valor vai só na 1ª.
    v_prim := true;
    for v_it in select unnest(case when cardinality(coalesce(v_ant.itens, '{}'::int[])) = 0 then array[null::int] else v_ant.itens end) loop
      v_viaj := v_viaj || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'chave', coalesce(nullif(pe ->> 'chave', ''), v_ant.chave),
        'comprador', v_comp,
        'cliente_id', v_pcli,
        'nome', pe ->> 'nome',
        'vinculo', case when v_comp then null else coalesce(v_vin, v_ant.vinculo) end,
        'item', v_it,
        'valor_contratado', case when v_prim then v_val end))
        -- 0445: de quem é o vínculo (chave de outra pessoa da lista; vazio = titular). Ausente = não mexe.
        || case when pe ? 'vinculo_de_chave' and not v_comp
                then jsonb_build_object('vinculo_de_chave', nullif(pe ->> 'vinculo_de_chave', '')) else '{}'::jsonb end);
      v_prim := false;
    end loop;
  end loop;

  -- O comprador não veio na lista: fica como está (valor/itens dele preservados).
  if not v_tem_c then
    v_ant := null;
    select * into v_ant from qs_venda_pessoas where venda_id = v.id and cliente_id = v_cli;
    v_prim := true;
    for v_it in select unnest(case when cardinality(coalesce(v_ant.itens, '{}'::int[])) = 0 then array[null::int] else v_ant.itens end) loop
      v_viaj := v_viaj || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
        'chave', v_ant.chave, 'comprador', true, 'cliente_id', v_cli, 'item', v_it,
        'valor_contratado', case when v_prim then v_ant.valor end)));
      v_prim := false;
    end loop;
  end if;

  select coalesce(min(i.data_inicio), (now() at time zone 'America/Sao_Paulo')::date) into v_ref
    from qs_venda_itens i where (i.venda_id = v.id or i.negocio_id = v_neg) and i.status <> 'cancelado';
  v_mud := _venda_pessoas_sincronizar(v.id, v_cli, v_viaj, '{}'::jsonb, '{}'::jsonb, v_ref);

  -- Quem saiu: passageiro cancelado (vaga volta) e some do json dos itens (a tela restaura de lá).
  select coalesce(array_agg(cliente_id), '{}') into v_depois
    from qs_venda_pessoas where venda_id = v.id and removida_em is null;
  select coalesce(array_agg(x), '{}') into v_sairam from unnest(v_antes) x where not (x = any(v_depois));
  if cardinality(v_sairam) > 0 then
    perform _venda_pax_cancelar(v.id, null, v_sairam, 'Saiu da venda (família do cartão).');
    perform set_config('qs.venda_itens_rpc', 'on', true);
    update qs_venda_itens i set passageiros = (
        select coalesce(jsonb_agg(x order by o), '[]'::jsonb)
          from jsonb_array_elements(i.passageiros) with ordinality t(x, o)
         where not coalesce(nullif(x ->> 'cliente_id', '')::uuid = any(v_sairam), false))
     where (i.venda_id = v.id or i.negocio_id = v_neg) and jsonb_typeof(i.passageiros) = 'array'
       and exists (select 1 from jsonb_array_elements(i.passageiros) x
                    where coalesce(nullif(x ->> 'cliente_id', '')::uuid = any(v_sairam), false));
    perform set_config('qs.venda_itens_rpc', 'off', true);
  end if;

  -- Mudou alguém → o espelho do cartão leva os cards filhos pro Bitrix (a tela chama o espelhar logo depois; o cron cobre).
  if v_mud > 0 then
    update qs_closer_negocios set bitrix_status = 'pendente', bitrix_erro = null
     where id = v_neg and arquivado_em is null
       and exists (select 1 from qs_leads l where l.id = lead_id and nullif(trim(l.bitrix_id), '') is not null);
  end if;

  return jsonb_build_object('ok', true, 'venda_id', v.id, 'estado', v.estado,
    'pessoas', (select count(*) from qs_venda_pessoas where venda_id = v.id and removida_em is null),
    'ids', coalesce((select jsonb_agg(jsonb_build_object('chave', vp.chave, 'pessoa_id', vp.id,
                                                         'cliente_id', vp.cliente_id, 'comprador', vp.comprador)
                                      order by vp.comprador desc, vp.criado_em)
                       from qs_venda_pessoas vp where vp.venda_id = v.id and vp.removida_em is null), '[]'::jsonb),
    'removidas', cardinality(v_sairam));
end $function$;

-- ── 6. venda_familia: + vinculo_de / vinculo_de_nome / chave ────────────────
create or replace function public.venda_familia(p_negocios uuid[])
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_amplo boolean;
begin
  if auth.uid() is null then raise exception 'sem-permissao'; end if;
  if p_negocios is null or cardinality(p_negocios) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_negocios) > 500 then raise exception 'lista-grande-demais'; end if;
  v_amplo := qs_is_manager() or rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'negocio_id', v.negocio_id, 'venda_id', v.id, 'estado', v.estado, 'internacional', _venda_internacional(v.id), 'valor_total', v.valor_total, 'data_ref', ref.d,
             'pessoas', coalesce((
               select jsonb_agg(jsonb_build_object(
                        'id', vp.id, 'cliente_id', vp.cliente_id, 'comprador', vp.comprador, 'vinculo', vp.vinculo,
                        'vinculo_de', vp.vinculo_de, 'vinculo_de_nome', cd.nome, 'chave', vp.chave,   -- 0445
                        'nome', c.nome, 'cpf', c.cpf, 'nascimento', c.nascimento, 'telefone', c.telefone, 'email', c.email, 'passaporte', c.passaporte, 'passaporte_validade', c.passaporte_validade,
                        'idade', case when c.nascimento is null then null else extract(year from age(ref.d, c.nascimento))::int end,
                        'menor', vp.menor, 'responsavel_cliente_id', vp.responsavel_cliente_id, 'responsavel_nome', cr.nome,
                        'valor', vp.valor, 'aereo_incluso', vp.aereo_incluso, 'itens', to_jsonb(vp.itens),
                        'passageiro_id', vp.passageiro_id,
                        'bitrix_deal_id', vp.bitrix_deal_id, 'bitrix_status', vp.bitrix_status, 'bitrix_erro', vp.bitrix_erro,
                        'bitrix_em', vp.bitrix_em, 'contrato_status', vp.contrato_status, 'contrato_id', vp.contrato_id,
                        'removida_em', vp.removida_em)
                      order by vp.comprador desc, vp.removida_em nulls first, vp.criado_em)
                 from qs_venda_pessoas vp
                 join rel_clientes c on c.id = vp.cliente_id
                 left join rel_clientes cr on cr.id = vp.responsavel_cliente_id
                 left join qs_venda_pessoas vd on vd.id = vp.vinculo_de
                 left join rel_clientes cd on cd.id = vd.cliente_id
                where vp.venda_id = v.id), '[]'::jsonb))
           order by v.criado_em)
      from qs_vendas v
      join qs_closer_negocios n on n.id = v.negocio_id
      cross join lateral (
        select coalesce((select min(i.data_inicio) from qs_venda_itens i where i.venda_id = v.id and i.status <> 'cancelado'),
                        (v.criado_em at time zone 'America/Sao_Paulo')::date) as d) ref
     where v.negocio_id = any(p_negocios)
       and (v_amplo or closer_pode_mexer(n.closer_id))), '[]'::jsonb);
end $function$;

-- ── 7. venda_subir: 2 trechos trocados na versão VIGENTE (não recopia as ~600 linhas) ──
-- Se o texto mudou desde 02/12 (alguém regravou a venda_subir), a migration PARA aqui
-- sem mexer em nada — aí é refazer este bloco a partir da versão nova.
do $do$
declare
  v_def text := pg_get_functiondef('public.venda_subir(jsonb)'::regprocedure);
  -- (a) quem é "de" outra pessoa não vira família do titular na ficha (a _venda_pessoas_sincronizar liga as duas pessoas certas).
  a_de   constant text := $x$and v_pcli is not null and v_pcli <> v_cli then$x$;
  a_para constant text := $x$and v_pcli is not null and v_pcli <> v_cli
           and not (nullif(vj ->> 'vinculo_de_chave', '') is not null and vj ->> 'vinculo_de_chave' is distinct from vj ->> 'chave'
                    and exists (select 1 from jsonb_array_elements(v_viaj) xo where xo ->> 'chave' = vj ->> 'vinculo_de_chave'
                                   and not coalesce((xo ->> 'comprador')::boolean, false))) then   -- 0445$x$;
  -- (b) o json do item guarda a chave e o "de quem" — reabrir o Subir venda não perde o vínculo.
  b_de   constant text := $x$'vinculo', (select a.vinculo from cad_acompanhantes_de(v_cli) a where a.acompanhante_id = px.cliente_id limit 1))$x$;
  -- (c) auditoria 02/12: faltava a condição de preço no json — reabrir uma venda "Fechamento em call"
  --     voltava pro preço padrão e o gatilho zz_pax_preco_da_tabela recusava o Consolidar.
  b_para constant text := $x$'condicao', px.condicao_pagamento,   -- 0445 (auditoria 02/12)
                 'vinculo', coalesce(
                    (select nullif(xo ->> 'vinculo', '') from jsonb_array_elements(v_viaj) xo
                      where coalesce(nullif(xo ->> 'item', '')::int, i) = i and not coalesce((xo ->> 'comprador')::boolean, false)
                        and v_nomes ->> (xo ->> 'chave') = px.cliente_id::text and nullif(xo ->> 'vinculo', '') is not null limit 1),
                    (select a.vinculo from cad_acompanhantes_de(v_cli) a where a.acompanhante_id = px.cliente_id limit 1)),
                 'chave', (select xo ->> 'chave' from jsonb_array_elements(v_viaj) xo
                            where coalesce(nullif(xo ->> 'item', '')::int, i) = i and v_nomes ->> (xo ->> 'chave') = px.cliente_id::text limit 1),
                 'vinculo_de_chave', (select nullif(xo ->> 'vinculo_de_chave', '') from jsonb_array_elements(v_viaj) xo
                            where coalesce(nullif(xo ->> 'item', '')::int, i) = i and v_nomes ->> (xo ->> 'chave') = px.cliente_id::text
                              and nullif(xo ->> 'vinculo_de_chave', '') is not null limit 1))   -- 0445$x$;
  ocorre int;
begin
  if position('0445' in v_def) > 0 then
    raise notice '0445: venda_subir já tem os trechos — nada a fazer.';
    return;
  end if;
  ocorre := (length(v_def) - length(replace(v_def, a_de, ''))) / length(a_de);
  if ocorre <> 1 then raise exception '0445: trecho (a) da venda_subir apareceu % vezes (esperado 1). Refaça o bloco a partir da versão atual.', ocorre; end if;
  ocorre := (length(v_def) - length(replace(v_def, b_de, ''))) / length(b_de);
  if ocorre <> 1 then raise exception '0445: trecho (b) da venda_subir apareceu % vezes (esperado 1). Refaça o bloco a partir da versão atual.', ocorre; end if;
  v_def := replace(replace(v_def, a_de, a_para), b_de, b_para);
  execute v_def;
end $do$;
