-- 0437_subir_venda_ajustes.sql
-- -----------------------------------------------------------------------------
-- AJUSTES DO SUBIR VENDA (30/11/2026) — frente A (banco) do contrato comum.
--
-- Partiu SEMPRE da definição VIGENTE em produção (pg_get_functiondef em 30/11).
-- As funções grandes (venda_subir, venda_consolidar, _venda_cancelar_exec,
-- ops_vendas_para_revisar) são REMENDADAS pelo texto vigente, como 0422–0428:
-- se um trecho não aparecer exatamente 1 vez, para tudo com
-- "… a função mudou; revise a migration 0437" e NADA é gravado.
-- As pequenas são reescritas inteiras (create or replace mantém dono e grants).
--
-- NOVO
--   • qs_vendas.vendedor_id   — quem vendeu (closer = dono do cartão; Rel/Ops escolhem).
--   • rel_viagens.venda_origem_id — a viagem do Rel que NASCEU desta venda (consolidar sem cartão).
--   • RPCs: exp_passageiros_ativos, venda_resumo_do_lead, fin_vendas_reservadas, venda_carregar.
--   • Ajudantes internos: _venda_nome_norm, _iata_brasil, _venda_valor_na_reuniao.
-- MUDA
--   1  venda_cliente_resolver   — com id, completa os campos vazios (cpf, nascimento, e-mail,
--                                 telefone, passaporte, validade); CPF de outra ficha não entra.
--   2  venda_subir              — (a) passageiro que já estava na expedição (Bitrix/planilha)
--                                 mantém condição/pagamento; (b) Lead vira Pré-reserva e conta vaga;
--                                 (c) só nome = reaproveita quem já está ativo na expedição;
--                                 (d) reservar recusa rateio > total; (e) total vai pra
--                                 qs_meetings.venda_valor; + vendedor_id; + Rel/Ops ligam a venda
--                                 a um cartão do closer (negocio_id).
--   3  venda_consolidar         — sem cartão: reaproveita a viagem ativa do Rel (mesma expedição
--                                 e cliente / vínculo da ponte); rateio > total trava; venda_valor.
--   4  _venda_viagem_recalcular — viagem que já existia só AMPLIA; a que nasceu da venda acompanha
--                                 também o valor.
--   5  _venda_cancelar_exec     — cancela a viagem que nasceu da venda mesmo sem cartão.
--   6  closer_negocio_mover     — Perdido/Venda cancelada passa por venda_cancelamento(...,'closer').
--   7  ops_vendas_para_revisar  — todas as origens; devolve vendedor e quem subiu.
--   8  qs_vendas_analise_v      — + estado; negociação/cancelada não aparecem como pendência.
--   9  _venda_internacional     — também quando um trecho aéreo tem aeroporto fora do Brasil.
--  10  fin_com_fonte_qs         — vendas do Rel/Ops com vendedor_id (closer = linha de closer;
--                                 Relacionamento = origem 'venda_relacionamento', % pendente).
--
-- Desfazer: reaplicar as definições anteriores (pg_get_functiondef de antes) e
--   drop function exp_passageiros_ativos(uuid), venda_resumo_do_lead(uuid), fin_vendas_reservadas(),
--     venda_carregar(uuid), _venda_valor_na_reuniao(uuid), _iata_brasil(text), _venda_nome_norm(text);
--   alter table qs_vendas drop column vendedor_id; alter table rel_viagens drop column venda_origem_id;
-- -----------------------------------------------------------------------------

-- ── Colunas ─────────────────────────────────────────────────────────────────
alter table qs_vendas add column if not exists vendedor_id uuid references qs_users(id) on delete set null;
comment on column qs_vendas.vendedor_id is
  '0437: quem vendeu. Venda do cartão = o closer dono do cartão; Rel/Ops escolhem no Subir venda.';
create index if not exists qs_vendas_vendedor_idx on qs_vendas (vendedor_id) where vendedor_id is not null;

update qs_vendas v set vendedor_id = n.closer_id
  from qs_closer_negocios n
 where n.id = v.negocio_id and v.vendedor_id is null and n.closer_id is not null;

alter table rel_viagens add column if not exists venda_origem_id uuid references qs_vendas(id) on delete set null;
comment on column rel_viagens.venda_origem_id is
  '0437: a venda (sem cartão) que criou esta viagem no venda_consolidar. Nula = a viagem já existia / veio do Bitrix.';

-- Viagens já criadas pelo venda_consolidar sem cartão: nasceram na mesma transação (criado_em = consolidada_em).
update rel_viagens rv set venda_origem_id = v.id
  from qs_vendas v
 where v.viagem_id = rv.id and v.negocio_id is null and v.consolidada_em is not null
   and rv.origem = 'manual' and rv.criado_em = v.consolidada_em and rv.venda_origem_id is null;

-- ── Ajudantes ───────────────────────────────────────────────────────────────
create or replace function _venda_nome_norm(p text)
returns text
language sql immutable
set search_path = public
as $$
  select nullif(regexp_replace(lower(trim(
           translate(coalesce(p, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ',
                                      'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn'))), '\s+', ' ', 'g'), '');
$$;

-- Aeroportos brasileiros (os comuns). Código de 3 letras fora desta lista = exterior.
create or replace function _iata_brasil(p text)
returns boolean
language sql immutable
set search_path = public
as $$
  select upper(trim(coalesce(p, ''))) = any (array[
    'GRU','CGH','VCP','GIG','SDU','BSB','CNF','PLU','POA','FLN','CWB','NVT','JOI','IGU','LDB','MGF','CXJ','PFB','CCM',
    'FOR','NAT','REC','SSA','BPS','IOS','JPA','MCZ','AJU','THE','SLZ','JDO','JJD','FEN','PNZ','CPV','LEC','PHB','VDC',
    'BEL','STM','MAO','PVH','RBR','BVB','MCP','MAB','ATM','TBT','CZS','TFF','ITB','SJL',
    'CGB','CGR','GYN','PMW','BYO','OPS','RVD','CLV',
    'VIX','UDI','RAO','SJP','BAU','PPB','ARU','SJK','MOC','IPN','GVR','UBA','IZA','VAG','JTC','QSC','CFB','MEA','CAW',
    'XAP','CAC','UNA','QPS','RIA','URG','BGX','PET','ERM','GEL','IMP','AUX','BRA','LAZ','CKS','ROO','JPR'
  ]);
$$;

-- (e) O total da venda vai para a reunião ligada ao cartão (desempenho do SDR).
-- Nunca apaga um valor MAIOR já lançado à mão. Erro aqui não derruba a venda.
create or replace function _venda_valor_na_reuniao(p_venda uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  update qs_meetings m set venda_valor = v.valor_total
    from qs_vendas v
    join qs_closer_negocios n on n.id = v.negocio_id
   where v.id = p_venda and m.id = n.meeting_id
     and v.estado in ('reservada','consolidada') and coalesce(v.valor_total, 0) > 0
     and (m.venda_valor is null or m.venda_valor < v.valor_total);
exception when others then
  raise warning '0437: venda % não gravou venda_valor na reunião: %', p_venda, sqlerrm;
end $$;

revoke all on function _venda_nome_norm(text) from public, anon;
revoke all on function _iata_brasil(text) from public, anon;
revoke all on function _venda_valor_na_reuniao(uuid) from public, anon, authenticated;

-- ── 1) venda_cliente_resolver ───────────────────────────────────────────────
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
    return v_id;
  end if;
  if v_nome is null or length(v_nome) < 2 then raise exception 'pessoa-sem-nome'; end if;
  insert into rel_clientes (nome, cpf, telefone, email, passaporte, passaporte_validade, nascimento, criado_por)
  values (v_nome, v_cpf, v_fone, v_mail, v_pass, v_pval, v_nasc, auth.uid())
  returning id into v_id;
  return v_id;
end;
$function$;

-- ── Remendo pelo texto vigente ──────────────────────────────────────────────
create or replace function pg_temp.qs_remendar(p_fn regprocedure, p_marca text, p_trocas text[])
returns void language plpgsql as $f$
declare
  d    text := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
  de   text;
  para text;
  n    int;
begin
  if position(p_marca in d) > 0 then
    raise notice '% já tem a marca % — nada a fazer.', p_fn, p_marca;
    return;
  end if;
  for k in 1 .. coalesce(array_length(p_trocas, 1), 0) / 2 loop
    de   := replace(p_trocas[2 * k - 1], E'\r\n', E'\n');
    para := replace(p_trocas[2 * k], E'\r\n', E'\n');
    n := (length(d) - length(replace(d, de, ''))) / length(de);
    if n <> 1 then
      raise exception '%: o trecho % aparece % vez(es) na versão vigente (esperado 1) — a função mudou; revise a migration %.', p_fn, k, n, p_marca;
    end if;
    d := replace(d, de, para);
  end loop;
  if position(p_marca in d) = 0 then raise exception '%: a marca % não entrou.', p_fn, p_marca; end if;
  execute d;
end $f$;

-- ── 2) venda_subir ──────────────────────────────────────────────────────────
select pg_temp.qs_remendar('venda_subir(jsonb)'::regprocedure, '0437', array[
-- variáveis
$a$  v_rresp   uuid;   -- 0423$a$,
$b$  v_rresp   uuid;   -- 0423
  v_vend    uuid;      -- 0437: quem vendeu
  v_ligar   boolean := false;   -- 0437: venda do Rel/Ops ligada agora a um cartão do closer
  v_pre     boolean;   -- 0437: passageiro que já estava na expedição antes da venda
  v_rat     numeric;   -- 0437: soma do rateio por pessoa$b$,

-- venda do Rel/Ops (sem cartão) + negocio_id = ligar ao cartão
$a$    elsif v_neg is not null then
      raise exception 'venda-de-outro-cartao';
    end if;$a$,
$b$    elsif v_neg is not null then
      -- 0437: venda do Rel/Ops sem cartão sendo ligada a um cartão do closer (passa a ser a venda do cartão).
      if vv.estado = 'cancelada' then raise exception 'venda-cancelada'; end if;
      if exists (select 1 from qs_vendas o where o.negocio_id = v_neg and o.id <> vv.id) then
        raise exception 'cartao-ja-tem-venda';
      end if;
      v_ligar := true;
    end if;$b$,

-- permissão com cartão
$a$    select * into vv from qs_vendas where negocio_id = v_neg for update;
    v_closer := closer_pode_mexer(n.closer_id);
    if not (v_closer or (coalesce(vv.estado in ('reservada','consolidada'), false) and (rel_tem_acesso() or ops_tem_acesso()))) then
      raise exception 'sem-permissao';
    end if;$a$,
$b$    if not v_ligar then
      select * into vv from qs_vendas where negocio_id = v_neg for update;
    end if;
    v_closer := closer_pode_mexer(n.closer_id);
    if not (v_closer or (coalesce(vv.estado in ('reservada','consolidada'), false) and (rel_tem_acesso() or ops_tem_acesso()))
            -- 0437: Rel/Ops sobem venda para um cartão sem venda, ligam a venda deles a um cartão,
            -- e seguem corrigindo a venda que eles mesmos subiram.
            or ((vv.id is null and v_origem in ('rel','ops')) or v_ligar or coalesce(vv.origem in ('rel','ops'), false))
               and (rel_tem_acesso() or ops_tem_acesso() or qs_is_manager())) then
      raise exception 'sem-permissao';
    end if;
    if v_ligar then
      update qs_vendas set negocio_id = v_neg, atualizado_em = now() where id = vv.id;
      perform set_config('qs.venda_itens_rpc', 'on', true);
      update qs_venda_itens set negocio_id = v_neg where venda_id = vv.id and negocio_id is null;
      perform set_config('qs.venda_itens_rpc', 'off', true);
      insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
      values (v_neg, 'editado', 'Venda do ' || case vv.origem when 'ops' then 'Operacional' else 'Relacionamento' end
              || ' ligada a este cartão.', auth.uid());
      vv.negocio_id := v_neg;
    end if;$b$,

-- (d) rateio maior que o total
$a$  if v_total <= 0 then raise exception 'valor-total-obrigatorio'; end if;$a$,
$b$  if v_total <= 0 then raise exception 'valor-total-obrigatorio'; end if;
  -- 0437 (d): reservar não aceita as pessoas somando MAIS que o total da venda.
  if v_acao = 'reservar' then
    select coalesce(sum(nullif(x ->> 'valor_contratado', '')::numeric), 0) into v_rat
      from jsonb_array_elements(v_viaj) x;
    if v_rat > v_total + 0.05 then raise exception 'rateio-maior-que-total'; end if;
  end if;$b$,

-- vendedor (antes das linhas de pagamento)
$a$  -- 0357: linhas de pagamento (substitui; ausente = mantém)$a$,
$b$  -- 0437: quem vendeu. Venda do closer = o closer dono do cartão; Rel/Ops escolhem (chave ausente = mantém).
  if v_origem = 'closer' and v_neg is not null then
    update qs_vendas set vendedor_id = n.closer_id where id = v_venda and vendedor_id is distinct from n.closer_id;
  else
    if p ? 'vendedor_id' then
      v_vend := nullif(p ->> 'vendedor_id', '')::uuid;
      if v_vend is not null and not exists (select 1 from qs_users where id = v_vend and is_active) then
        raise exception 'vendedor-invalido';
      end if;
      update qs_vendas set vendedor_id = v_vend where id = v_venda and vendedor_id is distinct from v_vend;
    end if;
    if v_neg is not null then
      update qs_vendas set vendedor_id = n.closer_id where id = v_venda and vendedor_id is null;
      -- 0437: ligada ao cartão = o Bitrix do cartão acompanha.
      update qs_closer_negocios set bitrix_status = 'pendente', bitrix_erro = null
       where id = v_neg and arquivado_em is null and v_ocupa
         and exists (select 1 from qs_leads l where l.id = lead_id and nullif(trim(l.bitrix_id), '') is not null);
    end if;
  end if;

  -- 0357: linhas de pagamento (substitui; ausente = mantém)$b$,

-- (c) só nome → quem já está ativo na mesma expedição
$a$        v_pcli := venda_cliente_resolver(jsonb_build_object('id', vj ->> 'cliente_id', 'nome', vj ->> 'nome',
                    'telefone', vj ->> 'telefone', 'email', vj ->> 'email', 'cpf', vj ->> 'cpf',
                    'nascimento', vj ->> 'nascimento'));$a$,
$b$        v_pcli := null;
        -- 0437 (c): veio só o nome → usa a ficha de quem já está ATIVO nesta expedição com o mesmo nome.
        if nullif(vj ->> 'cliente_id', '') is null
           and nullif(regexp_replace(coalesce(vj ->> 'cpf', ''), '\D', '', 'g'), '') is null
           and nullif(regexp_replace(coalesce(vj ->> 'telefone', ''), '\D', '', 'g'), '') is null
           and nullif(trim(coalesce(vj ->> 'email', '')), '') is null
           and _venda_nome_norm(vj ->> 'nome') is not null then
          select coalesce(c.mesclado_em_id, c.id) into v_pcli
            from passageiros px join rel_clientes c on c.id = px.cliente_id
           where px.expedicao_id = v_exp and px.status_reserva <> 'Cancelado'
             and _venda_nome_norm(px.nome_completo) = _venda_nome_norm(vj ->> 'nome')
           order by px.created_at limit 1;
        end if;
        if v_pcli is null then
          v_pcli := venda_cliente_resolver(jsonb_build_object('id', vj ->> 'cliente_id', 'nome', vj ->> 'nome',
                      'telefone', vj ->> 'telefone', 'email', vj ->> 'email', 'cpf', vj ->> 'cpf',
                      'nascimento', vj ->> 'nascimento',
                      'passaporte', vj ->> 'passaporte', 'passaporte_validade', vj ->> 'passaporte_validade'));
        end if;$b$,

-- (b) Lead não ocupa vaga → conta como pessoa nova na conferência
$a$        if not exists (select 1 from passageiros where expedicao_id = v_exp and cliente_id = v_pcli and status_reserva <> 'Cancelado')$a$,
$b$        if not exists (select 1 from passageiros where expedicao_id = v_exp and cliente_id = v_pcli
                          and status_reserva in ('Pré-reserva','Confirmado'))   -- 0437 (b): Lead não ocupa vaga$b$,

-- (a) quem já estava na expedição mantém condição/pagamento
$a$        update passageiros set
          valor_contratado_brl = coalesce(nullif(vj ->> 'valor_contratado', '')::numeric, valor_contratado_brl),$a$,
$b$        -- 0437 (a): já estava na expedição antes da venda (Bitrix/planilha) = mantém condição e pagamento;
        -- o valor só troca se vier um valor diferente.
        select (px.venda_id is null or coalesce(px.inscricao_origem, '') not like 'QS — venda%') into v_pre
          from passageiros px where px.id = v_pax;
        update passageiros set
          valor_contratado_brl = coalesce(nullif(vj ->> 'valor_contratado', '')::numeric, valor_contratado_brl),$b$,
$a$          condicao_pagamento = case when v_cesp then 'especial' when (vj ->> 'aereo_incluso')::boolean is false then 'sem_aereo' else 'padrao' end,
          condicao_obs = case when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') end, pagamento = v_pag,
          grupo_id = coalesce(v_grp, grupo_id)   -- 0426
         where id = v_pax;$a$,
$b$          condicao_pagamento = case when v_pre then condicao_pagamento
                                    when v_cesp then 'especial' when (vj ->> 'aereo_incluso')::boolean is false then 'sem_aereo' else 'padrao' end,
          condicao_obs = case when v_pre then condicao_obs
                              when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') end,
          pagamento = case when v_pre then pagamento else v_pag end,
          status_reserva = case when status_reserva = 'Lead' then 'Pré-reserva'::status_reserva else status_reserva end,   -- 0437 (b)
          grupo_id = coalesce(v_grp, grupo_id)   -- 0426
         where id = v_pax;$b$,

-- (e) total na reunião
$a$  perform set_config('qs.venda_itens_rpc', 'off', true);
  return jsonb_build_object('ok', true, 'venda_id', v_venda$a$,
$b$  perform set_config('qs.venda_itens_rpc', 'off', true);
  if v_ocupa then perform _venda_valor_na_reuniao(v_venda); end if;   -- 0437 (e)
  return jsonb_build_object('ok', true, 'venda_id', v_venda$b$
]);

-- ── 3) venda_consolidar ─────────────────────────────────────────────────────
select pg_temp.qs_remendar('venda_consolidar(uuid)'::regprocedure, '0437', array[
-- rateio > total trava; menor só avisa
$a$  if v_comv > 0 and v_itens > 0
     and ((v_comv = v_npes and abs(v_rat - v_itens) > 0.05) or v_rat > v_itens + 0.05) then
    av := av || ('Rateio: as pessoas somam ' || _brl_txt(v_rat) || ' e a venda é ' || _brl_txt(v_itens)
                 || ' — o valor da venda não muda; confira o valor de cada pessoa.');
  end if;$a$,
$b$  -- 0437 (rateio-maior-que-total): pessoas somando MAIS que o total trava; diferença pra menos só avisa.
  if v_comv > 0 and v_itens > 0 and v_rat > v_itens + 0.05 then
    f := f || ('Rateio: as pessoas somam ' || _brl_txt(v_rat) || ', mais que o total da venda (' || _brl_txt(v_itens)
               || ') — ajuste o valor de cada pessoa.');
  elsif v_comv > 0 and v_itens > 0 and v_comv = v_npes and abs(v_rat - v_itens) > 0.05 then
    av := av || ('Rateio: as pessoas somam ' || _brl_txt(v_rat) || ' e a venda é ' || _brl_txt(v_itens)
                 || ' — o valor da venda não muda; confira o valor de cada pessoa.');
  end if;$b$,

-- sem cartão: reaproveita a viagem ativa do Rel antes de criar outra
$a$    if v_viagem is null then
      insert into rel_viagens (titulo, destino,$a$,
$b$    -- 0437: antes de criar, reaproveita a viagem ATIVA do Rel desta pessoa nesta expedição
    -- (a que a ponte ponte_pax_para_rel já ligou aos passageiros desta venda, ou mesma expedição + mesmo cliente).
    if v_viagem is null then
      select rv.id into v_viagem
        from rel_viagens rv
       where rv.status = 'ativa' and rv.mesclada_em_id is null
         and (rv.id in (select x.viagem_id from rel_expedicoes_vinculo x join passageiros px on px.id = x.passageiro_id
                         where px.venda_id = v.id and px.status_reserva <> 'Cancelado')
              or (v.cliente_id is not null and exists (
                    select 1 from qs_venda_itens i
                     where i.venda_id = v.id and i.tipo = 'expedicao' and i.status <> 'cancelado'
                       and nullif(i.dados ->> 'expedicao_id', '') is not null
                       and ((rv.cliente_id = v.cliente_id and rv.expedicoes_id = nullif(i.dados ->> 'expedicao_id', '')::uuid)
                            or exists (select 1 from rel_expedicoes_vinculo x
                                        where x.viagem_id = rv.id and x.cliente_id = v.cliente_id
                                          and x.expedicao_id = nullif(i.dados ->> 'expedicao_id', '')::uuid)))))
       order by (rv.cliente_id = v.cliente_id) desc nulls last, rv.criado_em
       limit 1;
    end if;
    if v_viagem is null then
      insert into rel_viagens (titulo, destino,$b$,

-- marca a viagem que nasceu desta venda
$a$      returning id into v_viagem;
    else
      update rel_viagens set consolidada_em$a$,
$b$      returning id into v_viagem;
      update rel_viagens set venda_origem_id = v.id where id = v_viagem;   -- 0437: nasceu desta venda
    else
      update rel_viagens set consolidada_em$b$,

-- (e) total na reunião
$a$  return jsonb_build_object('ok', true, 'venda_id', v.id, 'viagem_id', v_viagem, 'plano_id', v_plano,$a$,
$b$  perform _venda_valor_na_reuniao(v.id);   -- 0437 (e)
  return jsonb_build_object('ok', true, 'venda_id', v.id, 'viagem_id', v_viagem, 'plano_id', v_plano,$b$
]);

-- ── 4) _venda_viagem_recalcular ─────────────────────────────────────────────
create or replace function public._venda_viagem_recalcular(p_venda uuid)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v       qs_vendas;
  rv      rel_viagens;
  v_ida   date;
  v_volta date;
  v_dest  text;
  v_npes  int;
  n_emb   date;
  n_ret   date;
  n_qtd   int;
  n_dest  text;
  n_val   numeric;   -- 0437
  v_nasc  boolean;   -- 0437: a viagem nasceu desta venda?
  v_mud   text[] := '{}';
begin
  if p_venda is null then return false; end if;
  select * into v from qs_vendas where id = p_venda;
  if not found or v.estado is distinct from 'consolidada' or v.viagem_id is null then return false; end if;
  select * into rv from rel_viagens where id = v.viagem_id;
  if found and rv.mesclada_em_id is not null then select * into rv from rel_viagens where id = rv.mesclada_em_id; end if;
  if rv.id is null or rv.status <> 'ativa' or coalesce(rv.datas_travadas, false) then return false; end if;

  -- 0437: nasceu da venda = criada pelo venda_consolidar sem cartão, ou a do cartão criada depois da venda.
  v_nasc := rv.venda_origem_id is not distinct from v.id
            or (v.negocio_id is not null and rv.closer_negocio_id = v.negocio_id and rv.criado_em >= v.criado_em);

  select least(min(i.data_inicio), min(e.data_embarque)), greatest(max(i.data_fim), max(e.data_retorno)),
         (array_agg(e.nome order by i.ordem) filter (where e.nome is not null))[1]
    into v_ida, v_volta, v_dest
    from qs_venda_itens i
    left join expedicoes e on e.id = case when (i.dados ->> 'expedicao_id') ~* '^[0-9a-f-]{36}$' then (i.dados ->> 'expedicao_id')::uuid end
   where (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id)) and i.status <> 'cancelado';
  select count(*) into v_npes from qs_venda_pessoas where venda_id = v.id and removida_em is null;

  if v_nasc then
    n_emb := coalesce(v_ida, rv.data_embarque);
    n_ret := coalesce(v_volta, rv.data_retorno);
    if n_emb is not null and n_ret is not null and n_ret < n_emb then n_ret := rv.data_retorno; end if;
    if n_emb is not null and n_ret is not null and n_ret < n_emb then n_ret := null; end if;
    n_qtd := case when v_npes > 0 then v_npes else rv.qtd_passageiros end;
    n_dest := coalesce(v_dest, rv.destino);
    n_val := case when coalesce(v.valor_total, 0) > 0 then v.valor_total else rv.valor end;
  else
    -- 0437: a viagem já existia (Bitrix/outra venda): só AMPLIA — nunca encolhe datas, pessoas ou troca o destino/valor.
    n_emb := least(v_ida, rv.data_embarque);
    n_ret := greatest(v_volta, rv.data_retorno);
    if n_emb is not null and n_ret is not null and n_ret < n_emb then n_emb := rv.data_embarque; n_ret := rv.data_retorno; end if;
    n_qtd := case when v_npes > 0 then greatest(v_npes, coalesce(rv.qtd_passageiros, 0)) else rv.qtd_passageiros end;
    n_dest := coalesce(nullif(trim(rv.destino), ''), v_dest);
    n_val := rv.valor;
  end if;

  if n_emb is distinct from rv.data_embarque or n_ret is distinct from rv.data_retorno then v_mud := v_mud || 'datas'::text; end if;
  if n_qtd is distinct from rv.qtd_passageiros then v_mud := v_mud || 'passageiros'::text; end if;
  if n_dest is distinct from rv.destino then v_mud := v_mud || 'destino'::text; end if;
  if n_val is distinct from rv.valor then v_mud := v_mud || 'valor'::text; end if;
  if cardinality(v_mud) = 0 then return false; end if;

  update rel_viagens set data_embarque = n_emb, data_retorno = n_ret, qtd_passageiros = n_qtd, destino = n_dest, valor = n_val
   where id = rv.id;

  if 'datas' = any (v_mud) then
    perform _ponte_evento_viagem(rv.id, 'datas',
      _ponte_data_txt(rv.data_embarque) || ' – ' || _ponte_data_txt(rv.data_retorno),
      _ponte_data_txt(n_emb) || ' – ' || _ponte_data_txt(n_ret),
      'Ponte venda: a venda consolidada mudou — datas acompanham os itens'
      || case when v_nasc then '.' else ' (viagem já existia: só amplia).' end);
  end if;
  if 'passageiros' = any (v_mud) or 'destino' = any (v_mud) or 'valor' = any (v_mud) then
    perform _ponte_evento_viagem(rv.id, 'item', null, null,
      'Ponte venda: a venda consolidada mudou — '
      || concat_ws('; ',
           case when 'passageiros' = any (v_mud) then 'passageiros ' || coalesce(rv.qtd_passageiros::text, '—') || ' → ' || n_qtd end,
           case when 'destino' = any (v_mud) then 'destino "' || coalesce(rv.destino, '—') || '" → "' || n_dest || '"' end,
           case when 'valor' = any (v_mud) then 'valor ' || _brl_txt(rv.valor) || ' → ' || _brl_txt(n_val) end) || '.');
  end if;
  return true;
exception when others then
  raise warning 'ponte: viagem da venda % não recalculou: %', p_venda, sqlerrm;
  return false;
end $function$;

-- ── 5) _venda_cancelar_exec ─────────────────────────────────────────────────
select pg_temp.qs_remendar('_venda_cancelar_exec(uuid,text,boolean)'::regprocedure, '0437', array[
$a$            and v.negocio_id is not null and rv.closer_negocio_id = v.negocio_id
$a$,
$b$            and ((v.negocio_id is not null and rv.closer_negocio_id = v.negocio_id)
                 or rv.venda_origem_id = v.id)   -- 0437: nasceu desta venda (sem cartão)
$b$
]);

-- ── 6) closer_negocio_mover ─────────────────────────────────────────────────
create or replace function public.closer_negocio_mover(p_id uuid, p_etapa text, p_motivo text default null::text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  n       qs_closer_negocios;
  v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
  v_ids   uuid[];   -- 0437
begin
  select * into n from qs_closer_negocios where id = p_id for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
  if p_etapa not in ('aguardando_reuniao','reagendamento','em_cotacao','em_negociacao','no_show',
                     'oportunidade_futura','aguardando_emissao','venda_cancelada','perdido','venda_realizada') then
    raise exception 'etapa-invalida';
  end if;
  if p_etapa = n.etapa then return; end if;
  if p_etapa = 'aguardando_emissao' and n.consolidada_em is null then raise exception 'use-a-ficha-de-fechamento'; end if;
  if p_etapa in ('venda_realizada','venda_cancelada') and n.consolidada_em is null then raise exception 'consolide-antes'; end if;
  if p_etapa in ('perdido','venda_cancelada') and v_motivo is null then raise exception 'motivo-obrigatorio'; end if;
  begin
    update qs_closer_negocios
       set etapa = p_etapa,
           motivo_perda = case when p_etapa in ('perdido','venda_cancelada') then v_motivo else null end,
           arquivado_em = null, arquivado_motivo = null
     where id = p_id;
  exception when unique_violation then
    raise exception 'ja-tem-cartao-aberto';
  end;
  insert into qs_closer_negocio_eventos (negocio_id, tipo, de_etapa, para_etapa, texto, autor_id)
  values (p_id, case when p_etapa in ('perdido','venda_cancelada') then 'perdido' else 'movido' end, n.etapa, p_etapa,
          case when p_etapa in ('perdido','venda_cancelada') then 'Motivo: ' || v_motivo else v_motivo end,
          auth.uid());

  if p_etapa in ('perdido','venda_cancelada') then
    -- 0437: o mesmo processo de cancelamento de todas as áreas (grava em qs_cancelamentos).
    select coalesce(array_agg(v.id), '{}') into v_ids
      from qs_vendas v
     where v.negocio_id = p_id and v.estado is distinct from 'cancelada'
       and (v.estado in ('reservada','consolidada')
            or exists (select 1 from passageiros px where px.venda_id = v.id and px.status_reserva <> 'Cancelado')
            or exists (select 1 from exp_venda_pax_pendentes q where q.venda_id = v.id and q.aplicado_em is null));
    if cardinality(v_ids) > 0 then
      perform venda_cancelamento(null, v_ids, null,
        case when p_etapa = 'perdido' then 'cartão movido para Perdido — ' else 'cartão movido para Venda cancelada — ' end || v_motivo,
        'closer');
    end if;
  end if;
end;
$function$;

-- ── 7) ops_vendas_para_revisar ──────────────────────────────────────────────
select pg_temp.qs_remendar('ops_vendas_para_revisar(boolean)'::regprocedure, '0437', array[
$a$          'espelho_ligado', v_espelho, 'estado', v.estado,$a$,
$b$          'espelho_ligado', v_espelho, 'estado', v.estado,
          'vendedor_id', coalesce(v.vendedor_id, n.closer_id), 'vendedor_nome', uv.name,   -- 0437
          'criado_por_nome', ucp.name,$b$,
$a$          left join qs_users ur on ur.id = v.revisado_por$a$,
$b$          left join qs_users ur on ur.id = v.revisado_por
          left join qs_users uv on uv.id = coalesce(v.vendedor_id, n.closer_id)
          left join qs_users ucp on ucp.id = v.criado_por$b$,
$a$         where v.origem = 'closer' and v.estado in ('reservada','consolidada')$a$,
$b$         where v.estado in ('reservada','consolidada')   -- 0437: todas as origens (closer, rel, ops)$b$
]);

-- ── 8) qs_vendas_analise_v ──────────────────────────────────────────────────
create or replace view qs_vendas_analise_v with (security_invoker = true) as
 select v.id,
    v.origem,
    v.negocio_id,
    v.viagem_id,
    v.cliente_id,
    v.valor_total,
    v.criado_em,
    v.criado_por,
    coalesce(v.analise_status, 'em_analise'::text) as analise_status,
    v.analise_em,
    v.analise_resumo,
    v.analise_solicitacao_id,
    c.nome as cliente_nome,
    u.name as criado_por_nome,
    s.numero as solicitacao_numero,
    s.status as solicitacao_status,
    ((select count(*) as count from qs_venda_itens i where i.venda_id = v.id))::integer as itens,
    v.estado   -- 0437
   from qs_vendas v
     left join rel_clientes c on c.id = v.cliente_id
     left join qs_users u on u.id = v.criado_por
     left join qs_solicitacoes s on s.id = v.analise_solicitacao_id
  -- 0437: negociação (ainda não é venda) e cancelada não aparecem como pendência.
  where v.estado is null or v.estado not in ('negociacao','cancelada');
revoke all on qs_vendas_analise_v from anon;

-- ── 9) _venda_internacional ─────────────────────────────────────────────────
create or replace function public._venda_internacional(p_venda uuid)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  r  record;
  t  jsonb;
  c  text;
begin
  -- expedição com destino fora do Brasil (como antes)
  if exists (select 1
               from qs_vendas v
               join qs_venda_itens i on (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id))
               join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
              where v.id = p_venda and i.status <> 'cancelado' and i.tipo = 'expedicao'
                and not _destino_nacional(coalesce(nullif(trim(e.destino), ''), e.nome))) then
    return true;
  end if;
  -- 0437: trecho aéreo (dados.trechos, formato de src/venda/iata.ts) com aeroporto fora do Brasil
  for r in select i.dados -> 'trechos' as tr
             from qs_vendas v
             join qs_venda_itens i on (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id))
            where v.id = p_venda and i.status <> 'cancelado' and i.dados ? 'trechos' loop
    t := r.tr;
    if jsonb_typeof(t) = 'string' then
      begin t := (t #>> '{}')::jsonb; exception when others then t := null; end;
    end if;
    continue when t is null or jsonb_typeof(t) <> 'array';
    for c in select upper(trim(coalesce(x ->> k, '')))
               from jsonb_array_elements(t) x, unnest(array['origem_codigo','destino_codigo']) k
              where jsonb_typeof(x) = 'object' loop
      if c ~ '^[A-Z]{3}$' and not _iata_brasil(c) then return true; end if;
    end loop;
  end loop;
  return false;
end $function$;

-- ── 10) fin_com_fonte_qs ────────────────────────────────────────────────────
create or replace function public.fin_com_fonte_qs(p_ini date, p_fim date)
 returns table(bitrix_id text, origem text, nome text, pipeline text, fase text, tipo_venda text, nome_expedicao text, total numeric, custo numeric, data_venda date, sdr text, responsavel_reuniao text, data_reuniao_realizada date, no_show boolean, sdr_id uuid, closer_id uuid, data_quando_agendou date, venda_id uuid, lead_id uuid, revisado_em timestamp with time zone)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with sdrs as (select id, name from qs_users where role = 'sdr'),
  linhas as (
    -- a) Itens das vendas do closer — 0358: só venda reservada/consolidada; data = a da reserva
    --    0437: inclui a venda do Rel/Ops LIGADA a um cartão do closer (vira venda do cartão)
    select 'qs:' || i.id::text as bitrix_id, 'venda'::text as origem,
           coalesce(c.nome, m.lead_name, i.nome) as nome, 'QS'::text as pipeline,
           case when i.status = 'cancelado' then 'Cancelamento' else 'Vendido' end as fase,
           fin_com_tipo_rotulo(i.tipo) as tipo_venda,
           coalesce(e.nome, case when i.tipo = 'expedicao' then i.nome end) as nome_expedicao,
           i.valor as total, i.custo as custo,
           fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) as data_venda,
           s.name as sdr, uc.name as responsavel_reuniao, null::date as data_reuniao_realizada, false as no_show,
           s.id as sdr_id, n.closer_id as closer_id, null::date as data_quando_agendou,
           v.id as venda_id, n.lead_id as lead_id, v.revisado_em as revisado_em
      from qs_venda_itens i
      join qs_vendas v on v.id = i.venda_id and (v.origem = 'closer' or v.negocio_id is not null)
                      and v.estado in ('reservada','consolidada')
      join qs_closer_negocios n on n.id = v.negocio_id
      left join qs_meetings m on m.id = n.meeting_id
      left join sdrs s on s.id = m.owner_id
      left join qs_users uc on uc.id = n.closer_id
      left join rel_clientes c on c.id = v.cliente_id
      left join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
     where fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) >= p_ini
       and fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) < p_fim
    union all
    -- b) Reuniões realizadas das SDRs
    select 'rr:' || m.id::text, 'reuniao', m.lead_name, 'QS', 'Reunião realizada', null, null,
           null, null, null, s.name, uc.name, fin_com_dia_br(m.realizada_em), false,
           s.id, m.closer_id, null, null, m.lead_id, null
      from qs_meetings m
      join sdrs s on s.id = m.owner_id
      left join qs_users uc on uc.id = m.closer_id
     where m.status = 'realizada' and m.realizada_em is not null
       and fin_com_dia_br(m.realizada_em) >= p_ini and fin_com_dia_br(m.realizada_em) < p_fim
    union all
    -- c) Agendamentos originais das SDRs (bônus diário)
    select 'ag:' || m.id::text, 'agendamento', m.lead_name, 'QS', 'Agendamento', null, null,
           null, null, null, s.name, null, null, false,
           s.id, null, fin_com_dia_br(m.created_at), null, m.lead_id, null
      from qs_meetings m
      join sdrs s on s.id = m.owner_id
     where m.reagendado_de is null and coalesce(m.status, '') <> 'arquivada'
       and fin_com_dia_br(m.created_at) >= p_ini and fin_com_dia_br(m.created_at) < p_fim
    union all
    -- d) Cotação de aéreo da própria SDR aprovada pelo cliente = venda de aéreo dela
    select 'cotv:' || ct.id::text, 'cotacao', coalesce(l.full_name, ct.destino), 'QS', 'Cotação aprovada', 'Passagens aéreas', null,
           ct.valor_emitido, ct.custo_emitido, fin_com_dia_br(ct.decidida_em), s.name, 'Não se aplica', null, false,
           s.id, null, null, null, ct.lead_id, null
      from cotacoes ct
      join sdrs s on s.id = ct.sdr_id
      left join qs_leads l on l.id = ct.lead_id
     where ct.status = 'aprovada' and not ct.repassada_closer and ct.decidida_em is not null and coalesce(ct.valor_emitido, 0) > 0
       and fin_com_dia_br(ct.decidida_em) >= p_ini and fin_com_dia_br(ct.decidida_em) < p_fim
    union all
    -- e) 0437: vendas do Rel/Ops SEM cartão com quem vendeu (qs_vendas.vendedor_id).
    --    Vendedor closer = mesma linha do closer (origem 'venda'). Vendedor do Relacionamento (ou outro)
    --    = origem 'venda_relacionamento' — a regra de % ainda vai ser definida pelo Bruno (só registra).
    select 'qs:' || i.id::text,
           case when uv.role = 'closer' then 'venda' else 'venda_relacionamento' end,
           coalesce(c.nome, i.nome), 'QS',
           case when i.status = 'cancelado' then 'Cancelamento' else 'Vendido' end,
           fin_com_tipo_rotulo(i.tipo),
           coalesce(e.nome, case when i.tipo = 'expedicao' then i.nome end),
           i.valor, i.custo,
           fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)),
           null::text, uv.name, null::date, false,
           null::uuid, uv.id, null::date, v.id, null::uuid, v.revisado_em
      from qs_venda_itens i
      join qs_vendas v on v.id = i.venda_id and v.negocio_id is null and v.origem in ('rel','ops')
                      and v.vendedor_id is not null and v.estado in ('reservada','consolidada')
      join qs_users uv on uv.id = v.vendedor_id
      left join rel_clientes c on c.id = v.cliente_id
      left join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
     where fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) >= p_ini
       and fin_com_dia_br(coalesce(v.reservada_em, v.consolidada_em, v.criado_em)) < p_fim
  )
  select * from linhas x
   where fin_tem_acesso() or x.sdr_id = auth.uid() or x.closer_id = auth.uid();
$function$;

-- ── RPCs novas ──────────────────────────────────────────────────────────────

-- Passageiros não cancelados de uma expedição (pra escolher "quem já está lá" no Subir venda).
create or replace function exp_passageiros_ativos(p_expedicao uuid)
returns table(passageiro_id uuid, cliente_id uuid, nome text, cpf text, valor_contratado_brl numeric,
              status text, venda_id uuid)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (qs_is_manager() or rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso()
          or exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active and u.role = 'closer')) then
    raise exception 'sem-permissao';
  end if;
  return query
    select p.id, p.cliente_id, p.nome_completo::text, p.cpf::text, p.valor_contratado_brl, p.status_reserva::text, p.venda_id
      from passageiros p
     where p.expedicao_id = p_expedicao and p.status_reserva <> 'Cancelado'
     order by p.nome_completo;
end $$;

-- Resumo da venda ativa do cartão do closer ligado ao lead (ficha do SDR). Sem venda ou sem acesso: null.
create or replace function venda_resumo_do_lead(p_lead_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v qs_vendas;
begin
  if p_lead_id is null then return null; end if;
  if not (qs_is_manager() or rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso()
          or exists (select 1 from qs_leads l where l.id = p_lead_id and l.owner_id = auth.uid())
          or exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active and u.role = 'closer')) then
    return null;
  end if;
  select q.* into v
    from qs_vendas q join qs_closer_negocios n on n.id = q.negocio_id
   where n.lead_id = p_lead_id and q.estado is distinct from 'cancelada'
   order by case q.estado when 'consolidada' then 0 when 'reservada' then 1 else 2 end, q.criado_em desc
   limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'venda_id', v.id, 'estado', v.estado, 'total', v.valor_total, 'consolidada_em', v.consolidada_em,
    'itens', coalesce((select jsonb_agg(jsonb_build_object('tipo', i.tipo, 'descricao', i.nome, 'valor', i.valor) order by i.ordem)
                         from qs_venda_itens i
                        where (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id))
                          and i.status <> 'cancelado'), '[]'::jsonb));
end $$;

-- Vendas reservadas que ainda não têm plano no Financeiro.
create or replace function fin_vendas_reservadas()
returns table(venda_id uuid, cliente_nome text, origem text, total numeric, reservada_em timestamptz,
              obs_financeiro text, pagamentos jsonb, expedicao text)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (fin_tem_acesso() or qs_is_manager()) then raise exception 'sem-permissao'; end if;
  return query
    select v.id, c.nome::text, v.origem, v.valor_total, v.reservada_em, v.obs_financeiro,
           coalesce((select jsonb_agg(jsonb_build_object('ordem', pg.ordem, 'forma', pg.forma, 'valor', pg.valor,
                                                         'data', pg.data, 'parcelas', pg.parcelas, 'obs', pg.obs) order by pg.ordem)
                       from qs_venda_pagamentos pg where pg.venda_id = v.id), '[]'::jsonb),
           (select string_agg(distinct coalesce(e.nome, i.nome), ', ')
              from qs_venda_itens i
              left join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
             where (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id))
               and i.tipo = 'expedicao' and i.status <> 'cancelado')
      from qs_vendas v
      left join rel_clientes c on c.id = v.cliente_id
     where v.estado = 'reservada'
       and not exists (select 1 from fin_planos pl
                        where pl.venda_id = v.id or (v.negocio_id is not null and pl.negocio_id = v.negocio_id))
     order by v.reservada_em desc nulls last;
end $$;

-- Abre qualquer venda por id (Rel/Ops/Fin/gestão; closer só a do cartão dele).
-- Formato: { venda: <linha de qs_vendas + cliente_nome, vendedor_nome, closer_id, lead_id>,
--            itens: [<linhas de qs_venda_itens, como listarItensDaVenda lê>],
--            pagamentos: [{ordem, forma, valor, data, parcelas, obs}],
--            pessoas: [<qs_venda_pessoas + nome/cpf/nascimento/telefone/email/passaporte/passaporte_validade>],
--            passageiros: [<mesmas colunas de passageirosDosItens + venda_item_id>] }
create or replace function venda_carregar(p_venda_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  v qs_vendas;
  n qs_closer_negocios;
begin
  select * into v from qs_vendas where id = p_venda_id;
  if not found then raise exception 'venda-nao-encontrada'; end if;
  if v.negocio_id is not null then select * into n from qs_closer_negocios where id = v.negocio_id; end if;
  if not (qs_is_manager() or rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso()
          or (n.id is not null and closer_pode_mexer(n.closer_id))
          or v.criado_por = auth.uid()) then
    raise exception 'sem-permissao';
  end if;
  return jsonb_build_object(
    'venda', to_jsonb(v) || jsonb_build_object(
               'cliente_nome', (select nome from rel_clientes where id = v.cliente_id),
               'vendedor_nome', (select name from qs_users where id = coalesce(v.vendedor_id, n.closer_id)),
               'closer_id', n.closer_id, 'lead_id', n.lead_id),
    'itens', coalesce((select jsonb_agg(to_jsonb(i) order by i.ordem)
                         from qs_venda_itens i
                        where i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id)), '[]'::jsonb),
    'pagamentos', coalesce((select jsonb_agg(jsonb_build_object('ordem', pg.ordem, 'forma', pg.forma, 'valor', pg.valor,
                                                               'data', pg.data, 'parcelas', pg.parcelas, 'obs', pg.obs) order by pg.ordem)
                              from qs_venda_pagamentos pg where pg.venda_id = v.id), '[]'::jsonb),
    'pessoas', coalesce((select jsonb_agg(to_jsonb(vp) || jsonb_build_object(
                                  'nome', c.nome, 'cpf', c.cpf, 'nascimento', c.nascimento, 'telefone', c.telefone,
                                  'email', c.email, 'passaporte', c.passaporte, 'passaporte_validade', c.passaporte_validade)
                                order by vp.comprador desc, vp.criado_em)
                           from qs_venda_pessoas vp join rel_clientes c on c.id = vp.cliente_id
                          where vp.venda_id = v.id and vp.removida_em is null), '[]'::jsonb),
    'passageiros', coalesce((select jsonb_agg(jsonb_build_object(
                                  'id', p.id, 'venda_item_id', p.venda_item_id, 'cliente_id', p.cliente_id,
                                  'nome_completo', p.nome_completo, 'telefone', p.telefone, 'email', p.email, 'cpf', p.cpf,
                                  'data_nascimento', p.data_nascimento, 'valor_contratado_brl', p.valor_contratado_brl,
                                  'valor_pago_brl', p.valor_pago_brl, 'aereo_incluso', p.aereo_incluso,
                                  'quarto_desejado', p.quarto_desejado, 'quarto_par_id', p.quarto_par_id,
                                  'acompanhante_dividir_com', p.acompanhante_dividir_com, 'status_reserva', p.status_reserva,
                                  'grupo_id', p.grupo_id) order by p.created_at)
                               from passageiros p
                              where p.venda_item_id in (select i.id from qs_venda_itens i
                                                         where i.venda_id = v.id
                                                            or (v.negocio_id is not null and i.negocio_id = v.negocio_id))),
                            '[]'::jsonb));
end $$;

revoke all on function exp_passageiros_ativos(uuid) from public, anon;
revoke all on function venda_resumo_do_lead(uuid) from public, anon;
revoke all on function fin_vendas_reservadas() from public, anon;
revoke all on function venda_carregar(uuid) from public, anon;
grant execute on function exp_passageiros_ativos(uuid) to authenticated;
grant execute on function venda_resumo_do_lead(uuid) to authenticated;
grant execute on function fin_vendas_reservadas() to authenticated;
grant execute on function venda_carregar(uuid) to authenticated;

-- Cartões do closer em aberto, por nome do lead (Rel/Ops ligam a venda a um cartão; o RLS só deixa o dono ler).
create or replace function venda_cartoes_abertos(p_busca text)
returns table(id uuid, nome text, closer text, etapa text)
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (qs_is_manager() or rel_tem_acesso() or ops_tem_acesso()) then
    raise exception 'sem-permissao';
  end if;
  if length(trim(coalesce(p_busca, ''))) < 3 then return; end if;
  return query
    select n.id,
           coalesce(nullif(trim(l.full_name), ''), nullif(trim(concat_ws(' ', l.first_name, l.last_name)), ''), 'Sem nome')::text,
           cu.name::text, n.etapa::text
      from qs_closer_negocios n
      join qs_leads l on l.id = n.lead_id
      left join qs_users cu on cu.id = n.closer_id
     where n.arquivado_em is null
       and n.etapa not in ('perdido', 'venda_cancelada')
       and (l.full_name ilike '%' || trim(p_busca) || '%'
            or concat_ws(' ', l.first_name, l.last_name) ilike '%' || trim(p_busca) || '%')
     order by n.created_at desc nulls last
     limit 20;
end $$;
revoke all on function venda_cartoes_abertos(text) from public, anon;
grant execute on function venda_cartoes_abertos(text) to authenticated;

notify pgrst, 'reload schema';
