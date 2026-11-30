-- Teste da 0437 (rodar SÓ junto com a migration, dentro de begin; … ; e SEM commit).
-- Uso: begin; <conteúdo da 0437> ; <este arquivo>
-- O bloco termina com raise exception 'RESULTADO …' de propósito: devolve o resultado
-- e desfaz TUDO (migration + dados de teste). Nada fica gravado.
-- claims ANTES de trocar o papel (como authenticated, o RLS esconde qs_users e o sub vira nulo)
select set_config('request.jwt.claims',
  json_build_object('sub', (select id from qs_users where role = 'admin' and is_active order by created_at limit 1),
                    'role', 'authenticated')::text, true);
set local role authenticated;

do $t$
declare
  o       jsonb := '{}';
  r       jsonb;
  v_adm   uuid := auth.uid();
  v_exp   uuid;
  px      passageiros;
  px2     passageiros;
  pd      passageiros;
  v_val   numeric;
  v_val2  numeric;
  v_venda uuid;
  v_cli   uuid;
  v_c2    uuid;
  v_neg   uuid;
  v_lead  uuid;
  n       int;
begin
  -- Expedição LOTADA com passageiro que veio do Bitrix (venda_id nulo)
  select e.id into v_exp from expedicoes e
   where coalesce(e.pax_planejados, 0) > 0 and exp_ocupados(e.id) >= e.pax_planejados
     and (select count(*) from passageiros p where p.expedicao_id = e.id and p.venda_id is null and p.tipo = 'Pagante'
            and p.status_reserva in ('Pré-reserva','Confirmado') and p.cliente_id is not null) >= 2
   order by e.codigo limit 1;
  select * into px from passageiros where expedicao_id = v_exp and venda_id is null and tipo = 'Pagante'
     and status_reserva in ('Pré-reserva','Confirmado') and cliente_id is not null order by created_at limit 1;
  select * into px2 from passageiros where expedicao_id = v_exp and venda_id is null and tipo = 'Pagante'
     and status_reserva in ('Pré-reserva','Confirmado') and cliente_id is not null and id <> px.id
     and cliente_id <> px.cliente_id order by created_at limit 1;
  v_val := coalesce(px.valor_contratado_brl, 0);   -- igual ao atual: não pode mudar
  v_val2 := coalesce(nullif(px2.valor_contratado_brl, 0), 1000);
  o := o || jsonb_build_object('exp', v_exp, 'vagas', (select pax_planejados from expedicoes where id = v_exp) - exp_ocupados(v_exp),
                               'antes', jsonb_build_object('valor', px.valor_contratado_brl, 'cond', px.condicao_pagamento,
                                                           'obs', px.condicao_obs, 'pag', px.pagamento));

  -- T2 (d): rateio maior que o total
  begin
    perform venda_subir(jsonb_build_object('origem','rel','acao','reservar',
      'cliente', jsonb_build_object('id', px.cliente_id),
      'itens', jsonb_build_array(jsonb_build_object('tipo','expedicao','nome','Teste 0437','valor', v_val + v_val2,
                                 'dados', jsonb_build_object('expedicao_id', v_exp))),
      'viajantes', jsonb_build_array(jsonb_build_object('chave','a','item',1,'comprador',true,'valor_contratado', v_val + v_val2 + 500))));
    o := o || '{"T2_rateio":"NAO RECUSOU"}';
  exception when others then o := o || jsonb_build_object('T2_rateio', sqlerrm);
  end;

  -- T1 (a)+(c): pax existente + outro só pelo NOME (maiúsculo), expedição lotada, condição especial
  r := venda_subir(jsonb_build_object('origem','rel','acao','reservar','vendedor_id', v_adm,
    'cliente', jsonb_build_object('id', px.cliente_id),
    'itens', jsonb_build_array(jsonb_build_object('tipo','expedicao','nome','Teste 0437','valor', v_val + v_val2,
                               'dados', jsonb_build_object('expedicao_id', v_exp))),
    'viajantes', jsonb_build_array(
       jsonb_build_object('chave','a','item',1,'comprador',true,'valor_contratado', v_val),
       jsonb_build_object('chave','b','item',1,'nome', upper(px2.nome_completo), 'vinculo','amigo',
                          'valor_contratado', v_val2)),
    'pagamento', jsonb_build_object('forma','pix','obs','teste'),
    'pagamentos', jsonb_build_array(jsonb_build_object('forma','pix','valor', v_val + v_val2,
                                                       'data','2026-12-10','parcelas',1)),
    'condicao_especial', true, 'condicao_obs', 'teste 0437'));
  v_venda := (r ->> 'venda_id')::uuid;
  select * into pd from passageiros where id = px.id;
  o := o || jsonb_build_object('T1', r, 'T1_depois', jsonb_build_object('valor', pd.valor_contratado_brl, 'cond', pd.condicao_pagamento,
            'obs', pd.condicao_obs, 'pag', pd.pagamento, 'venda_ok', pd.venda_id = v_venda),
            'T1_c_mesma_ficha', (select venda_id = v_venda from passageiros where id = px2.id),
            'T1_c_pax_novos', (select count(*) from passageiros where expedicao_id = v_exp and venda_id = v_venda),
            'T1_vendedor', (select vendedor_id = v_adm from qs_vendas where id = v_venda));

  -- (b) Lead vira Pré-reserva (expedição com Lead; abre vaga só no teste)
  select * into pd from passageiros where status_reserva = 'Lead' and cliente_id is not null and expedicao_id is not null limit 1;
  if pd.id is not null then
    begin
      perform venda_subir(jsonb_build_object('origem','ops','acao','reservar','cliente', jsonb_build_object('id', pd.cliente_id),
        'itens', jsonb_build_array(jsonb_build_object('tipo','expedicao','nome','Lead 0437','valor', 100,
                                   'dados', jsonb_build_object('expedicao_id', pd.expedicao_id))),
        'viajantes', jsonb_build_array(jsonb_build_object('chave','a','item',1,'comprador',true,'valor_contratado', 100))));
      o := o || jsonb_build_object('T4_lead_lotada', 'passou (havia vaga)');
    exception when others then o := o || jsonb_build_object('T4_lead_lotada', sqlerrm);
    end;
    reset role;
    update expedicoes set pax_planejados = exp_ocupados(id) + 1 where id = pd.expedicao_id;
    set local role authenticated;
    r := venda_subir(jsonb_build_object('origem','ops','acao','reservar','cliente', jsonb_build_object('id', pd.cliente_id),
        'itens', jsonb_build_array(jsonb_build_object('tipo','expedicao','nome','Lead 0437','valor', 100,
                                   'dados', jsonb_build_object('expedicao_id', pd.expedicao_id))),
        'viajantes', jsonb_build_array(jsonb_build_object('chave','a','item',1,'comprador',true,'valor_contratado', 100))));
    o := o || jsonb_build_object('T4_lead_com_vaga', (select status_reserva::text from passageiros where id = pd.id),
                                 'T4_ocupados_vs_plan', exp_ocupados(pd.expedicao_id) || '/' || (select pax_planejados from expedicoes where id = pd.expedicao_id));
  end if;

  -- T5: venda_cliente_resolver com id completa CPF/nascimento/passaporte vazios
  -- venda_cliente_resolver é interno (sem grant pro authenticated, como em produção): roda como dono.
  reset role;
  select id into v_cli from rel_clientes where cpf is null and nascimento is null and mesclado_em_id is null limit 1;
  v_c2 := venda_cliente_resolver(jsonb_build_object('id', v_cli, 'cpf', '529.982.247-25', 'nascimento', '1980-05-01',
                                                    'passaporte', 'AB123456', 'passaporte_validade', '2031-01-01'));
  set local role authenticated;
  o := o || jsonb_build_object('T5', (select jsonb_build_object('mesmo_id', v_c2 = v_cli, 'cpf', cpf, 'nasc', nascimento,
                                                                'pass', passaporte, 'val', passaporte_validade,
                                                                'cpf_de_outro', exists (select 1 from rel_clientes o2 where o2.cpf = '52998224725' and o2.id <> v_cli))
                                        from rel_clientes where id = v_cli));

  -- RPCs novas
  o := o || jsonb_build_object('T6_ativos', (select count(*) from exp_passageiros_ativos(v_exp)),
                               'T6_amostra', (select to_jsonb(a) from exp_passageiros_ativos(v_exp) a limit 1));
  select n2.lead_id into v_lead from qs_vendas q join qs_closer_negocios n2 on n2.id = q.negocio_id where q.estado = 'reservada' limit 1;
  o := o || jsonb_build_object('T7_resumo', venda_resumo_do_lead(v_lead));
  o := o || jsonb_build_object('T8_fin_reservadas', (select jsonb_agg(jsonb_build_object('origem', f.origem, 'total', f.total, 'exp', f.expedicao, 'pags', jsonb_array_length(f.pagamentos)))
                                                       from fin_vendas_reservadas() f));
  o := o || jsonb_build_object('T9_ops', (select jsonb_agg(jsonb_build_object('origem', x ->> 'origem', 'vendedor', x ->> 'vendedor_nome', 'subiu', x ->> 'criado_por_nome'))
                                            from jsonb_array_elements(ops_vendas_para_revisar(false)) x));
  o := o || jsonb_build_object('T10_carregar', (select jsonb_build_object('chaves', (select jsonb_agg(k) from jsonb_object_keys(c) k),
                                                       'itens', jsonb_array_length(c -> 'itens'), 'pessoas', jsonb_array_length(c -> 'pessoas'),
                                                       'pax', jsonb_array_length(c -> 'passageiros'), 'pags', jsonb_array_length(c -> 'pagamentos'))
                                                  from venda_carregar(v_venda) c));
  o := o || jsonb_build_object('T_view', (select jsonb_agg(jsonb_build_object('estado', estado, 'status', analise_status)) from qs_vendas_analise_v));
  o := o || jsonb_build_object('T_fin_com', (select jsonb_agg(jsonb_build_object('origem', f.origem, 'resp', f.responsavel_reuniao, 'total', f.total))
                                               from fin_com_fonte_qs('2026-11-01', '2026-12-31') f where f.origem like 'venda%'));

  -- T11: consolidar sem cartão (completa as fichas só no teste) → reaproveita a viagem do Rel?
  reset role;
  update rel_clientes c set cpf = coalesce(c.cpf, lpad((10000000000 + (random() * 89999999999)::bigint)::text, 11, '0')),
         nascimento = coalesce(c.nascimento, '1980-01-01'), passaporte = coalesce(c.passaporte, 'XY987654'),
         passaporte_validade = greatest(coalesce(c.passaporte_validade, '2032-01-01'), '2032-01-01')
   where c.id in (select cliente_id from qs_venda_pessoas where venda_id = v_venda);
  set local role authenticated;
  o := o || jsonb_build_object('T11_viagem_antes', (select jsonb_agg(x.viagem_id) from rel_expedicoes_vinculo x where x.passageiro_id = px.id));
  r := venda_consolidar(v_venda);
  o := o || jsonb_build_object('T11_consolidar', r,
            'T11_reaproveitou', (select (r ->> 'viagem_id')::uuid in (select x.viagem_id from rel_expedicoes_vinculo x where x.passageiro_id in (px.id, px2.id))),
            'T11_venda_origem', (select venda_origem_id from rel_viagens where id = (r ->> 'viagem_id')::uuid));

  -- T12: internacional pelo trecho aéreo
  r := venda_subir(jsonb_build_object('origem','rel','acao','salvar','cliente', jsonb_build_object('id', px.cliente_id),
        'itens', jsonb_build_array(jsonb_build_object('tipo','aereo','nome','Aéreo 0437','valor', 10, 'data_inicio','2027-03-01',
                   'dados', jsonb_build_object('trechos', jsonb_build_array(jsonb_build_object('origem_codigo','GRU','destino_codigo','LIS')))))));
  o := o || jsonb_build_object('T12_GRU_LIS', _venda_internacional((r ->> 'venda_id')::uuid));
  r := venda_subir(jsonb_build_object('origem','rel','acao','salvar','cliente', jsonb_build_object('id', px.cliente_id),
        'itens', jsonb_build_array(jsonb_build_object('tipo','aereo','nome','Aéreo 0437 b','valor', 10, 'data_inicio','2027-03-01',
                   'dados', jsonb_build_object('trechos', jsonb_build_array(jsonb_build_object('origem_codigo','GRU','destino_codigo','SSA')))))));
  o := o || jsonb_build_object('T12_GRU_SSA', _venda_internacional((r ->> 'venda_id')::uuid));

  -- T13: venda do cartão reservada → valor na reunião; cartão para Perdido → cancelamento único
  select q.negocio_id into v_neg from qs_vendas q where q.estado = 'reservada' and q.negocio_id is not null limit 1;
  if v_neg is not null then
    reset role;
    perform _venda_valor_na_reuniao((select id from qs_vendas where negocio_id = v_neg));
    o := o || jsonb_build_object('T13_venda_valor', (select m.venda_valor from qs_meetings m join qs_closer_negocios n2 on n2.meeting_id = m.id where n2.id = v_neg));
    set local role authenticated;
    perform closer_negocio_mover(v_neg, 'perdido', 'teste 0437');
    o := o || jsonb_build_object('T13_mover', (select jsonb_build_object('estado', q.estado,
                  'cancelamento', exists (select 1 from qs_cancelamentos c where q.id = any(c.venda_ids) and c.area = 'closer'))
                from qs_vendas q where q.negocio_id = v_neg));
  end if;

  raise exception 'RESULTADO 0437: %', o::text;
end $t$;
