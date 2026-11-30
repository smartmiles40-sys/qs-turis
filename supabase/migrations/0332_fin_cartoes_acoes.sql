-- 0332_fin_cartoes_acoes.sql
-- -----------------------------------------------------------------------------
-- CARTÕES DA EMPRESA (3/4): AS AÇÕES DO FINANCEIRO (06/11/2026).
--
--   fin_cartao_conciliar(parcela, ok, valor_fatura, motivo)
--       → marca item por item que bateu com a fatura. Se o valor da fatura for
--         diferente do previsto, pede o motivo (taxa, IOF, câmbio…). Quando
--         TODAS as parcelas do gasto batem, o gasto vira "conciliado".
--   fin_cartao_fatura_acao(fatura, 'pagar' | 'desfazer', data, valor, obs)
--       → pagar a fatura LIBERA o limite (o que estava nela deixa de ocupar).
--   fin_cartao_concluir_pedido(lancamento)
--       → o gasto nasceu de um pedido "Pagamento no cartão" / "Provisionar" da
--         Central (0201): conclui o pedido com o cartão, o valor e o centro de
--         custo — quem pediu recebe o aviso de sempre (0196).
--   fin_cartao_anexar(lancamento | fatura, path, nome)
--       → registra o comprovante (ou o PDF da fatura) já enviado ao bucket.
--
-- Todas: só o Financeiro (fin_tem_acesso). Idempotente. Depende de 0330/0331.
-- -----------------------------------------------------------------------------
set lock_timeout = '5s';

-- ── 1) Conciliação item a item ──────────────────────────────────────────────
create or replace function fin_cartao_conciliar(p_parcela uuid, p_ok boolean, p_valor_fatura numeric default null, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  p       fin_cartao_parcelas;
  l       fin_cartao_lancamentos;
  v_pago  date;
  v_mot   text := nullif(trim(coalesce(p_motivo, '')), '');
  v_falta int;
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro concilia.'; end if;
  select * into p from fin_cartao_parcelas where id = p_parcela for update;
  if p.id is null then raise exception 'Item da fatura não encontrado.'; end if;
  select * into l from fin_cartao_lancamentos where id = p.lancamento_id for update;
  select pago_em into v_pago from fin_cartao_faturas where id = p.fatura_id;
  if l.status in ('cancelado','estornado') then raise exception 'Gasto cancelado/estornado não se concilia — registre a diferença na fatura.'; end if;

  if p_ok then
    if p_valor_fatura is not null and p_valor_fatura <= 0 then raise exception 'Valor da fatura inválido.'; end if;
    if p_valor_fatura is not null and p_valor_fatura <> p.valor and v_mot is null then
      raise exception 'O valor na fatura é diferente do previsto — diga o motivo (IOF, câmbio, taxa…).';
    end if;
    update fin_cartao_parcelas
       set conciliado = true, conciliado_em = now(), conciliado_por = auth.uid(),
           valor_fatura = case when p_valor_fatura is not null and p_valor_fatura <> p.valor then p_valor_fatura end,
           diferenca_motivo = case when p_valor_fatura is not null and p_valor_fatura <> p.valor then v_mot end
     where id = p.id;
    select count(*) into v_falta from fin_cartao_parcelas where lancamento_id = l.id and not conciliado;
    -- Apareceu na fatura: a compra aconteceu. Todas as parcelas batidas → conciliado.
    if v_falta = 0 then
      update fin_cartao_lancamentos set status = 'conciliado' where id = l.id and status <> 'conciliado';
    elsif l.status = 'provisionado' then
      update fin_cartao_lancamentos set status = 'realizado' where id = l.id;
    end if;
  else
    if v_pago is not null then raise exception 'Fatura já paga — desfaça o pagamento antes de desfazer a conciliação.'; end if;
    update fin_cartao_parcelas set conciliado = false, conciliado_em = null, conciliado_por = null, valor_fatura = null, diferenca_motivo = null
     where id = p.id;
    update fin_cartao_lancamentos set status = 'realizado' where id = l.id and status = 'conciliado';
  end if;
end $$;
revoke all on function fin_cartao_conciliar(uuid, boolean, numeric, text) from public, anon;
grant execute on function fin_cartao_conciliar(uuid, boolean, numeric, text) to authenticated;

-- ── 2) Pagar / desfazer o pagamento da fatura ───────────────────────────────
create or replace function fin_cartao_fatura_acao(p_fatura uuid, p_acao text, p_data date default null, p_valor numeric default null, p_obs text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  f      fin_cartao_faturas;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_obs  text := nullif(trim(coalesce(p_obs, '')), '');
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro paga fatura.'; end if;
  select * into f from fin_cartao_faturas where id = p_fatura for update;
  if f.id is null then raise exception 'Fatura não encontrada.'; end if;
  if p_acao = 'pagar' then
    if f.pago_em is not null then raise exception 'Essa fatura já está paga.'; end if;
    if coalesce(p_data, v_hoje) > v_hoje then raise exception 'A data do pagamento não pode ser no futuro.'; end if;
    if p_valor is null or p_valor < 0 then raise exception 'Diga o valor pago.'; end if;
    update fin_cartao_faturas set pago_em = coalesce(p_data, v_hoje), valor_pago = p_valor, pago_por = auth.uid(),
           obs = coalesce(v_obs, obs) where id = f.id;
  elsif p_acao = 'desfazer' then
    if f.pago_em is null then raise exception 'Essa fatura não está paga.'; end if;
    update fin_cartao_faturas set pago_em = null, valor_pago = null, pago_por = null, obs = coalesce(v_obs, obs) where id = f.id;
  else
    raise exception 'Ação desconhecida: %', p_acao;
  end if;
end $$;
revoke all on function fin_cartao_fatura_acao(uuid, text, date, numeric, text) from public, anon;
grant execute on function fin_cartao_fatura_acao(uuid, text, date, numeric, text) to authenticated;

-- ── 3) Concluir o pedido da Central a partir do lançamento ──────────────────
create or replace function fin_cartao_concluir_pedido(p_lanc uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  l     fin_cartao_lancamentos;
  c     fin_cartoes;
  s     qs_solicitacoes;
  v_cc  text;
  v_txt text;
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro conclui pedidos de pagamento.'; end if;
  select * into l from fin_cartao_lancamentos where id = p_lanc;
  if l.id is null then raise exception 'Lançamento não encontrado.'; end if;
  if l.solicitacao_id is null then raise exception 'Esse gasto não está ligado a um pedido.'; end if;
  if l.status in ('cancelado','estornado') then raise exception 'Gasto cancelado não conclui pedido.'; end if;
  select * into s from qs_solicitacoes where id = l.solicitacao_id for update;
  if s.id is null then raise exception 'O pedido não existe mais.'; end if;
  if s.para_setor <> 'financeiro' then raise exception 'Esse pedido não é do Financeiro.'; end if;
  if s.status not in ('nova','em_andamento','aguardando') then return; end if;  -- já fechado: nada a fazer
  select * into c from fin_cartoes where id = l.cartao_id;
  select nome into v_cc from fin_centros_custo where id = l.centro_custo_id;

  insert into fin_pagamentos (solicitacao_id, pago_em, pago_valor, pago_moeda, obs, feito_por, feito_em)
  values (s.id, case when l.status = 'provisionado' then null else l.data_compra end, l.valor_moeda, l.moeda,
          'Cartão ' || c.apelido || ' (final ' || c.final || ')', auth.uid(), now())
  on conflict (solicitacao_id) do update set pago_em = excluded.pago_em, pago_valor = excluded.pago_valor, pago_moeda = excluded.pago_moeda,
    obs = excluded.obs, feito_por = excluded.feito_por, feito_em = now();

  v_txt := case when l.status = 'provisionado' then 'Provisionado no cartão ' else 'Pago no cartão ' end
           || c.apelido || ' (final ' || c.final || ') em ' || to_char(l.data_compra, 'DD/MM/YYYY') || ' — '
           || fin_pag_dinheiro(l.valor_moeda, l.moeda)
           || case when l.moeda <> 'BRL' then ' (' || fin_cartao_dinheiro(l.valor_brl) || ' com câmbio e IOF)' else '' end
           || case when l.parcelas > 1 then ' em ' || l.parcelas || 'x' else '' end
           || '. Centro de custo: ' || coalesce(v_cc, '—') || '.';
  perform qs_sol_acao(s.id, 'concluir', v_txt, null);
end $$;
revoke all on function fin_cartao_concluir_pedido(uuid) from public, anon;
grant execute on function fin_cartao_concluir_pedido(uuid) to authenticated;

-- ── 4) Registrar um arquivo já enviado ao bucket fin-cartoes ────────────────
create or replace function fin_cartao_anexar(p_lanc uuid, p_fatura uuid, p_path text, p_nome text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id    uuid;
  v_pasta text := coalesce(p_lanc, p_fatura)::text;
begin
  if not fin_tem_acesso() then raise exception 'Só o Financeiro anexa.'; end if;
  if (p_lanc is null) = (p_fatura is null) then raise exception 'Anexe a um gasto OU a uma fatura.'; end if;
  if p_lanc is not null and not exists (select 1 from fin_cartao_lancamentos where id = p_lanc) then raise exception 'Gasto não encontrado.'; end if;
  if p_fatura is not null and not exists (select 1 from fin_cartao_faturas where id = p_fatura) then raise exception 'Fatura não encontrada.'; end if;
  if coalesce(p_path, '') not like v_pasta || '/%' then raise exception 'Arquivo fora da pasta certa.'; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'fin-cartoes' and o.name = p_path) then
    raise exception 'O arquivo não chegou — tente enviar de novo.';
  end if;
  insert into fin_cartao_anexos (lancamento_id, fatura_id, path, nome, enviado_por)
  values (p_lanc, p_fatura, p_path, left(coalesce(nullif(trim(p_nome), ''), 'arquivo'), 160), auth.uid())
  returning id into v_id;
  insert into fin_cartao_historico (entidade, registro_id, lancamento_id, acao, mudancas, autor_id, autor_nome)
  values (case when p_lanc is not null then 'lancamento' else 'fatura' end, coalesce(p_lanc, p_fatura), p_lanc,
          'anexou', jsonb_build_object('arquivo', left(coalesce(p_nome, ''), 160)), auth.uid(), qs_eu_nome());
  return v_id;
end $$;
revoke all on function fin_cartao_anexar(uuid, uuid, text, text) from public, anon;
grant execute on function fin_cartao_anexar(uuid, uuid, text, text) to authenticated;
