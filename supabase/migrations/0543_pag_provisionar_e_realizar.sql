-- 0543_pag_provisionar_e_realizar.sql
-- -----------------------------------------------------------------------------
-- QUADRO DE SOLICITAÇÕES DE PAGAMENTO: Provisionado → Realizar pagamento
-- (Everton, 22/12/2026): "o financeiro vai fazer o check e vai provisionar…
-- conforme chegar perto da data, vai para a coluna Realizar pagamento".
--
-- 1) Pix e cartão agora podem ser PROVISIONADOS: o Financeiro confere e marca a
--    data em que vai pagar. O pedido continua aberto e só fecha no "Marcar como
--    pago" com comprovante (regra de sempre). Dá pra desfazer (desprovisionar).
-- 2) View fin_pag_agenda_v: a data que manda em cada pedido (data provisionada
--    do Pix/cartão ou a próxima parcela a pagar da provisão). A tela usa essa
--    data pra mover o card sozinho para "Realizar pagamento" 1 dia antes.
--
-- Não cria lançamento, não mexe em extrato/saldo, não muda quem tem acesso.
-- Idempotente: pode rodar de novo.
-- -----------------------------------------------------------------------------

alter table fin_pagamentos add column if not exists provisionado_para date;
alter table fin_pagamentos add column if not exists provisionado_em   timestamptz;
alter table fin_pagamentos add column if not exists provisionado_por  uuid references qs_users(id) on delete set null;

create or replace function fin_pag_acao(p_id uuid, p_acao text, p_link text default null, p_data date default null,
  p_valor numeric default null, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  s      qs_solicitacoes;
  f      jsonb;
  k      text;
  v_link text := nullif(trim(coalesce(p_link, '')), '');
  v_obs  text := nullif(trim(coalesce(p_obs, '')), '');
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_data date;
  v_val  numeric;
  v_moe  text;
  v_n    int;
  v_freq text;
  v_ven  date;
  v_txt  text;
  i      int;
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro resolve pedidos de pagamento.'; end if;
  select * into s from qs_solicitacoes where id = p_id for update;
  if s.id is null then raise exception 'Solicitação não encontrada.'; end if;
  if s.para_setor <> 'financeiro' then raise exception 'Esse pedido não é do Financeiro.'; end if;
  if s.status not in ('nova','em_andamento','aguardando') then raise exception 'Essa solicitação já foi fechada.'; end if;
  k := fin_pag_tipo_do(s.tipo_id);
  if k is null then raise exception 'Isso não é um pedido de pagamento.'; end if;
  f := coalesce(s.formulario, '{}'::jsonb);
  v_moe := coalesce(f->>'moeda', 'BRL');

  if p_acao = 'link' then
    if k <> 'link' then raise exception 'Esse pedido não é de link de pagamento.'; end if;
    if v_link is null or v_link !~* '^https?://\S+$' then raise exception 'Cole o link completo (começando com https://).'; end if;
    insert into fin_pagamentos (solicitacao_id, link, obs, feito_por, feito_em)
    values (s.id, v_link, v_obs, auth.uid(), now())
    on conflict (solicitacao_id) do update set link = excluded.link, obs = coalesce(excluded.obs, fin_pagamentos.obs),
      feito_por = excluded.feito_por, feito_em = now();
    v_txt := 'Link de pagamento: ' || v_link || coalesce(E'\n' || v_obs, '');

  elsif p_acao = 'pago' then
    if k not in ('pix','cartao') then raise exception 'Use "provisionar" (provisão) ou "colar o link" (link).'; end if;
    v_data := coalesce(p_data, v_hoje);
    if v_data > v_hoje then raise exception 'A data do pagamento não pode ser no futuro.'; end if;
    if p_valor is not null and p_valor <= 0 then raise exception 'Valor inválido.'; end if;
    v_val := coalesce(p_valor, nullif(f->>'valor', '')::numeric);
    if not exists (select 1 from fin_pag_anexos a where a.solicitacao_id = s.id and a.tipo = 'comprovante') then
      raise exception 'Anexe o comprovante antes de marcar como pago.';
    end if;
    insert into fin_pagamentos (solicitacao_id, pago_em, pago_valor, pago_moeda, obs, feito_por, feito_em)
    values (s.id, v_data, v_val, v_moe, v_obs, auth.uid(), now())
    on conflict (solicitacao_id) do update set pago_em = excluded.pago_em, pago_valor = excluded.pago_valor,
      pago_moeda = excluded.pago_moeda, obs = coalesce(excluded.obs, fin_pagamentos.obs), feito_por = excluded.feito_por, feito_em = now();
    v_txt := case k when 'pix' then 'Pix pago' else 'Pago no cartão' end || ' em ' || to_char(v_data, 'DD/MM/YYYY')
             || ' — ' || fin_pag_dinheiro(v_val, v_moe) || '. Comprovante anexado.' || coalesce(E'\n' || v_obs, '');

  elsif p_acao = 'provisionar' and k in ('pix','cartao') then
    -- 0543: Pix/cartão conferido e agendado. NÃO conclui: o pedido segue aberto
    -- e só fecha no "Marcar como pago" com comprovante, como sempre.
    v_ven := coalesce(p_data, nullif(f->>'data_limite', '')::date);
    if v_ven is null then raise exception 'Escolha a data em que vai pagar.'; end if;
    if s.status = 'aguardando' and s.aguardando_quem = 'solicitante' then
      raise exception 'Esse pedido está esperando ajuste de quem pediu.';
    end if;
    if s.status = 'nova' then perform qs_sol_acao(s.id, 'aceitar', null, null); end if;
    insert into fin_pagamentos (solicitacao_id, provisionado_para, provisionado_em, provisionado_por, obs, feito_por, feito_em)
    values (s.id, v_ven, now(), auth.uid(), v_obs, auth.uid(), now())
    on conflict (solicitacao_id) do update set provisionado_para = excluded.provisionado_para, provisionado_em = now(),
      provisionado_por = auth.uid(), obs = coalesce(excluded.obs, fin_pagamentos.obs);
    insert into qs_solicitacao_eventos (solicitacao_id, tipo, texto, autor_nome)
    values (s.id, 'comentario', 'Provisionado pelo Financeiro: pagamento previsto para ' || to_char(v_ven, 'DD/MM/YYYY') || '.'
            || coalesce(E'\n' || v_obs, ''), qs_eu_nome());
    update qs_solicitacoes set atualizado_em = now(), atualizado_por = auth.uid() where id = s.id;
    return;

  elsif p_acao = 'desprovisionar' then
    if k not in ('pix','cartao') then raise exception 'Só Pix e cartão voltam de provisionado.'; end if;
    update fin_pagamentos set provisionado_para = null, provisionado_em = null, provisionado_por = null where solicitacao_id = s.id;
    insert into qs_solicitacao_eventos (solicitacao_id, tipo, texto, autor_nome)
    values (s.id, 'comentario', 'Saiu de provisionado e voltou para Em andamento.' || coalesce(E'\n' || v_obs, ''), qs_eu_nome());
    update qs_solicitacoes set atualizado_em = now(), atualizado_por = auth.uid() where id = s.id;
    return;

  elsif p_acao = 'provisionar' then
    if k <> 'provisao' then raise exception 'Esse pedido não é de provisão.'; end if;
    if exists (select 1 from fin_pag_parcelas x where x.solicitacao_id = s.id and x.status = 'pago') then
      raise exception 'Já tem parcela paga nesta provisão — ajuste as parcelas na tela de Pagamentos.';
    end if;
    v_val := nullif(f->>'valor', '')::numeric;
    v_n := coalesce(nullif(f->>'parcelas', '')::int, 1);
    v_freq := coalesce(f->>'frequencia', 'mensal');
    v_ven := (f->>'vencimento')::date;
    delete from fin_pag_parcelas where solicitacao_id = s.id and status <> 'pago';
    for i in 1..v_n loop
      insert into fin_pag_parcelas (solicitacao_id, numero, valor, moeda, vencimento)
      values (s.id, i, v_val, v_moe,
              case when i = 1 or v_n = 1 then v_ven
                   when v_freq = 'semanal' then v_ven + (i - 1) * 7
                   when v_freq = 'quinzenal' then v_ven + (i - 1) * 14
                   else (v_ven + make_interval(months => i - 1))::date end);
    end loop;
    insert into fin_pagamentos (solicitacao_id, obs, feito_por, feito_em)
    values (s.id, v_obs, auth.uid(), now())
    on conflict (solicitacao_id) do update set obs = coalesce(excluded.obs, fin_pagamentos.obs), feito_por = excluded.feito_por, feito_em = now();
    v_txt := 'Provisionado: ' || v_n || ' parcela' || case when v_n > 1 then 's' else '' end || ' de ' || fin_pag_dinheiro(v_val, v_moe)
             || case when v_n > 1 then ' (' || v_freq || ')' else '' end
             || ', 1º vencimento ' || to_char(v_ven, 'DD/MM/YYYY') || '.' || coalesce(E'\n' || v_obs, '');
  else
    raise exception 'Ação desconhecida: %', p_acao;
  end if;

  -- Conclui pela Central: mesmo histórico, avisos (0196) e link no cartão do closer (0181).
  perform qs_sol_acao(s.id, 'concluir', v_txt, null);
end $$;
revoke all on function fin_pag_acao(uuid, text, text, date, numeric, text) from public, anon;
grant execute on function fin_pag_acao(uuid, text, text, date, numeric, text) to authenticated;

create or replace view fin_pag_agenda_v with (security_invoker = true) as
select p.solicitacao_id,
       p.provisionado_para,
       null::date as proximo_venc
  from fin_pagamentos p
 where p.provisionado_para is not null
union all
select x.solicitacao_id,
       null::date,
       min(x.vencimento)
  from fin_pag_parcelas x
 where x.status = 'a_pagar'
 group by x.solicitacao_id;
revoke all on fin_pag_agenda_v from anon;
grant select on fin_pag_agenda_v to authenticated;

notify pgrst, 'reload schema';
