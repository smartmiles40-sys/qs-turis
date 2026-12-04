-- 0497 — Rooming guiado (04/12/2026). NÃO APLICADA (aplicar antes de subir a tela nova).
-- O Bruno pediu o rooming "o mais automático possível e sem possibilidade de erro".
-- A tela virou um passo a passo (Quem fica com quem → Hotéis → Gerar quartos) e,
-- aqui no banco, os erros passam a ser IMPOSSÍVEIS — não só avisados na tela:
--
--  1. passageiros.sexo (F/M, opcional): só pra sugerir par entre quem quer dividir
--     quarto e não tem com quem. Sem sexo informado a tela não sugere ninguém.
--  2. exp_rooming_marcar(exp, pax[], tipo, sexo): grava o tipo de quarto pedido
--     (quarto_desejado, normalizado Single/Duplo/Twin/Triplo) e/ou o sexo.
--  3. exp_rooming_juntar(exp, pax[], tipo): o humano confirmou que essas pessoas
--     dividem o quarto → viram "viajam juntas" (conexao_viagem_id) + tipo. Máx. 4.
--  4. exp_rooming_separar(exp, pax[]): desfaz (conexão + par da venda).
--  5. exp_rooming_gerar(exp, grupos, hoteis): cria TODOS os quartos e alocações
--     numa transação só (numeração seguindo o hotel, trava por expedição), sem
--     mexer em quem já tem quarto no hotel.
--  6. Gatilho de conferência em passageiro_quarto (deferido: confere no fim da
--     transação, então "tira de um quarto e põe no outro" funciona): barra
--       · passageiro cancelado ou de outra expedição;
--       · quarto cancelado;
--       · mais gente que o tipo comporta (Single 1, Duplo/Twin 2, Triplo 3…);
--       · hotel de extensão pra quem não contratou;
--       · 2 quartos no mesmo hotel pra mesma pessoa;
--       · quem viaja junto (conexão) em quartos diferentes do mesmo hotel.
--     Vale pra QUALQUER escrita (RPC antiga, tela, API), não só a tela nova.
--  7. Gatilho em quartos (tipo/status/extensão mudou): mesma conferência do quarto.
--  8. Reserva cancelada sai sozinha dos quartos; extensão descontratada sai dos
--     quartos daquela extensão (security definer: vale mesmo quando quem cancela
--     é do Comercial e não enxerga as Expedições).
-- O espelho do sistema antigo (exp.espelho = 'on', 0317) passa direto, como nos
-- outros gatilhos. Linhas que JÁ estão erradas no banco não são tocadas: só são
-- conferidas quando alguém mexe nelas (o painel da tela mostra as antigas).
-- Idempotente (if not exists / create or replace / drop trigger if exists).
-- Volta:
--   drop trigger if exists exp_rooming_conferir on passageiro_quarto;
--   drop trigger if exists exp_rooming_conferir_q on quartos;
--   drop trigger if exists exp_rooming_cancelado_sai on passageiros;
--   drop trigger if exists exp_rooming_extensao_sai on passageiro_extensao;
--   drop function if exists exp_rooming_gerar(uuid, jsonb, jsonb), exp_rooming_juntar(uuid, uuid[], text),
--     exp_rooming_separar(uuid, uuid[]), exp_rooming_marcar(uuid, uuid[], text, text),
--     exp_rooming_conferir_alocacao(), exp_rooming_conferir_quarto(), exp_rooming_cancelado_sai(),
--     exp_rooming_extensao_sai();
--   alter table passageiros drop column if exists sexo;

-- 1. sexo -----------------------------------------------------------------------
alter table public.passageiros add column if not exists sexo text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'passageiros_sexo_check') then
    alter table public.passageiros add constraint passageiros_sexo_check check (sexo is null or sexo in ('F', 'M'));
  end if;
end $$;
comment on column public.passageiros.sexo is 'F/M (opcional). Só pra sugerir par de quarto no rooming (0497).';

-- 2. marcar tipo pedido / sexo ----------------------------------------------------
-- p_tipo: null = não mexe · '' = limpa · Single/Duplo/Twin/Triplo
-- p_sexo: null = não mexe · '' = limpa · F/M
create or replace function public.exp_rooming_marcar(p_exp uuid, p_pax uuid[], p_tipo text, p_sexo text)
returns int language plpgsql set search_path to 'public' as $$
declare v_n int;
begin
  perform exp_rooming_checar_escrita();
  if coalesce(array_length(p_pax, 1), 0) = 0 then raise exception 'Nenhum passageiro escolhido.'; end if;
  if p_tipo is not null and p_tipo <> '' and p_tipo not in ('Single', 'Duplo', 'Twin', 'Triplo') then
    raise exception 'Tipo de quarto inválido: %', p_tipo;
  end if;
  if p_sexo is not null and p_sexo <> '' and p_sexo not in ('F', 'M') then raise exception 'Sexo inválido: %', p_sexo; end if;
  if (select count(*) from passageiros where id = any(p_pax) and expedicao_id = p_exp) <> (select count(distinct x) from unnest(p_pax) x) then
    raise exception 'Passageiro não é desta expedição.';
  end if;
  update passageiros set
    quarto_desejado = case when p_tipo is null then quarto_desejado else nullif(p_tipo, '') end,
    sexo            = case when p_sexo is null then sexo else nullif(p_sexo, '') end
   where id = any(p_pax) and expedicao_id = p_exp;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- 3. juntar (confirmado por gente) -----------------------------------------------
create or replace function public.exp_rooming_juntar(p_exp uuid, p_pax uuid[], p_tipo text)
returns void language plpgsql set search_path to 'public' as $$
declare v_tok uuid; v_n int; v_nome text;
begin
  perform exp_rooming_checar_escrita();
  if coalesce(array_length(p_pax, 1), 0) < 2 then raise exception 'Escolha ao menos 2 pessoas.'; end if;
  select nome_completo into v_nome from passageiros
   where id = any(p_pax) and (expedicao_id is distinct from p_exp or status_reserva::text = 'Cancelado') limit 1;
  if v_nome is not null then raise exception '% está cancelado(a) ou não é desta expedição.', v_nome; end if;
  perform exp_rooming_conexao(p_exp, '{}'::uuid[], p_pax);
  select conexao_viagem_id into v_tok from passageiros where id = p_pax[1];
  select count(*) into v_n from passageiros
   where expedicao_id = p_exp and conexao_viagem_id = v_tok and status_reserva::text <> 'Cancelado';
  if v_n > 4 then raise exception 'Ficariam % pessoas no mesmo quarto — o maior quarto é para 4.', v_n; end if;
  if p_tipo is not null and p_tipo <> '' then
    if p_tipo not in ('Single', 'Duplo', 'Twin', 'Triplo') then raise exception 'Tipo de quarto inválido: %', p_tipo; end if;
    if exp_rooming_capacidade(p_tipo) < v_n then raise exception 'Um quarto % não comporta % pessoas.', p_tipo, v_n; end if;
    update passageiros set quarto_desejado = p_tipo
     where expedicao_id = p_exp and conexao_viagem_id = v_tok and quarto_desejado is distinct from p_tipo;
  end if;
end $$;

-- 4. separar ---------------------------------------------------------------------
create or replace function public.exp_rooming_separar(p_exp uuid, p_pax uuid[])
returns int language plpgsql set search_path to 'public' as $$
declare v_n int;
begin
  perform exp_rooming_checar_escrita();
  update passageiros set conexao_viagem_id = null, quarto_par_id = null
   where expedicao_id = p_exp and id = any(p_pax) and (conexao_viagem_id is not null or quarto_par_id is not null);
  get diagnostics v_n = row_count;
  -- quem sobrou sozinho numa conexão deixa de ter conexão
  update passageiros p set conexao_viagem_id = null
   where p.expedicao_id = p_exp and p.conexao_viagem_id is not null
     and (select count(*) from passageiros o where o.expedicao_id = p_exp and o.conexao_viagem_id = p.conexao_viagem_id) < 2;
  return v_n;
end $$;

-- 5. gerar os quartos de uma vez -------------------------------------------------
-- p_grupos: [[pax, pax], …] — viram "viajam juntas" antes de alocar.
-- p_hoteis: [{hotel, check_in, check_out, extensao_id, quartos: [{tipo, pax: [uuid…]}]}]
create or replace function public.exp_rooming_gerar(p_exp uuid, p_grupos jsonb, p_hoteis jsonb)
returns int language plpgsql set search_path to 'public' as $$
declare
  g jsonb; h jsonb; qj jsonb; v_ids uuid[]; v_tipo text; v_cap int; v_hotel text; v_ci date; v_co date; v_ext uuid;
  v_chave text; v_max bigint; v_q uuid; v_total int := 0; v_nome text; v_n int;
begin
  perform exp_rooming_checar_escrita();
  if not exists (select 1 from expedicoes where id = p_exp) then raise exception 'Expedição não encontrada.'; end if;
  -- uma geração por vez por expedição (numeração dos quartos não embaralha)
  perform pg_advisory_xact_lock(hashtext('exp_rooming:' || p_exp::text));

  for g in select value from jsonb_array_elements(coalesce(p_grupos, '[]'::jsonb)) loop
    v_ids := array(select distinct (x #>> '{}')::uuid from jsonb_array_elements(g) x);
    if coalesce(array_length(v_ids, 1), 0) >= 2 then
      if array_length(v_ids, 1) > 4 then raise exception 'Grupo com mais de 4 pessoas não cabe num quarto.'; end if;
      perform exp_rooming_conexao(p_exp, '{}'::uuid[], v_ids);
    end if;
  end loop;

  for h in select value from jsonb_array_elements(coalesce(p_hoteis, '[]'::jsonb)) loop
    v_hotel := exp_rooming_hotel(h ->> 'hotel');
    if v_hotel is null then raise exception 'Todo hotel precisa de um nome.'; end if;
    v_ci := nullif(h ->> 'check_in', '')::date;
    v_co := nullif(h ->> 'check_out', '')::date;
    if v_ci is null or v_co is null then raise exception 'O hotel % está sem data de entrada ou saída.', v_hotel; end if;
    if v_co < v_ci then raise exception 'No hotel % a saída é antes da entrada.', v_hotel; end if;
    v_ext := nullif(h ->> 'extensao_id', '')::uuid;
    if v_ext is not null and not exists (select 1 from extensoes where id = v_ext and expedicao_id = p_exp) then
      raise exception 'A extensão do hotel % não é desta expedição.', v_hotel;
    end if;
    v_chave := exp_rooming_chave(v_hotel, v_ci, v_co, v_ext);
    select coalesce(max(nullif(regexp_replace(numero, '\D', '', 'g'), '')::bigint), 0) into v_max
      from quartos where expedicao_id = p_exp and exp_rooming_chave(hotel_cidade, check_in, check_out, extensao_id) = v_chave;

    for qj in select value from jsonb_array_elements(coalesce(h -> 'quartos', '[]'::jsonb)) loop
      v_tipo := qj ->> 'tipo';
      if v_tipo is null or v_tipo not in ('Single', 'Duplo', 'Twin', 'Triplo', 'Compartilhado') then
        raise exception 'Tipo de quarto inválido: %', coalesce(v_tipo, '(vazio)');
      end if;
      v_ids := array(select distinct (x #>> '{}')::uuid from jsonb_array_elements(coalesce(qj -> 'pax', '[]'::jsonb)) x);
      v_n := coalesce(array_length(v_ids, 1), 0);
      if v_n = 0 then continue; end if;
      v_cap := exp_rooming_capacidade(v_tipo);
      if v_n > v_cap then raise exception 'Um quarto % comporta % e veio com % pessoas.', v_tipo, v_cap, v_n; end if;
      if (select count(*) from passageiros where id = any(v_ids)) <> v_n then raise exception 'Passageiro não encontrado. Atualize a tela.'; end if;
      select nome_completo into v_nome from passageiros
       where id = any(v_ids) and (expedicao_id is distinct from p_exp or status_reserva::text = 'Cancelado') limit 1;
      if v_nome is not null then raise exception '% está cancelado(a) ou não é desta expedição.', v_nome; end if;
      select p.nome_completo into v_nome
        from passageiros p join passageiro_quarto pq on pq.passageiro_id = p.id join quartos q2 on q2.id = pq.quarto_id
       where p.id = any(v_ids) and q2.expedicao_id = p_exp
         and exp_rooming_chave(q2.hotel_cidade, q2.check_in, q2.check_out, q2.extensao_id) = v_chave
       limit 1;
      if v_nome is not null then raise exception '% já tem quarto no hotel %. Atualize a tela e gere de novo.', v_nome, v_hotel; end if;
      v_max := v_max + 1;
      insert into quartos (expedicao_id, numero, tipo, hotel_cidade, check_in, check_out, status, extensao_id)
      values (p_exp, v_max::text, v_tipo::tipo_quarto, v_hotel, v_ci, v_co, 'ativo', v_ext)
      returning id into v_q;
      insert into passageiro_quarto (passageiro_id, quarto_id) select x, v_q from unnest(v_ids) x;
      v_total := v_total + 1;
    end loop;
  end loop;
  return v_total;   -- extensão/capacidade/conexão: conferidas pelo gatilho no fim da transação
end $$;

-- 6. conferência de cada alocação (deferida) ---------------------------------------
create or replace function public.exp_rooming_conferir_alocacao()
returns trigger language plpgsql set search_path to 'public' as $$
declare q quartos; p passageiros; v_n int; v_cap int; v_chave text; v_outro text;
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  -- deferida: a linha pode ter sido apagada antes do fim da transação
  if not exists (select 1 from passageiro_quarto where id = new.id) then return null; end if;
  select * into q from quartos where id = new.quarto_id;
  select * into p from passageiros where id = new.passageiro_id;
  if q.id is null or p.id is null then return null; end if;

  if p.expedicao_id is distinct from q.expedicao_id then raise exception '% não é desta expedição.', p.nome_completo; end if;
  if p.status_reserva::text = 'Cancelado' then
    raise exception '% está com a reserva cancelada e não pode ocupar quarto.', p.nome_completo;
  end if;
  if lower(coalesce(q.status, '')) = 'cancelado' then raise exception 'O quarto % está cancelado e não recebe ninguém.', q.numero; end if;

  v_cap := exp_rooming_capacidade(q.tipo::text);
  select count(*) into v_n from passageiro_quarto where quarto_id = q.id;
  if v_n > v_cap then
    raise exception 'O quarto % é % e cabem % pessoa(s) — ficaria com %.', q.numero, q.tipo, v_cap, v_n;
  end if;

  if q.extensao_id is not null
     and not exists (select 1 from passageiro_extensao pe where pe.passageiro_id = p.id and pe.extensao_id = q.extensao_id) then
    raise exception '% não contratou a extensão deste hotel.', p.nome_completo;
  end if;

  v_chave := exp_rooming_chave(q.hotel_cidade, q.check_in, q.check_out, q.extensao_id);
  if exists (select 1 from passageiro_quarto o join quartos q2 on q2.id = o.quarto_id
              where o.passageiro_id = p.id and o.quarto_id <> q.id and q2.expedicao_id = q.expedicao_id
                and exp_rooming_chave(q2.hotel_cidade, q2.check_in, q2.check_out, q2.extensao_id) = v_chave) then
    raise exception '% ficaria com 2 quartos no mesmo hotel.', p.nome_completo;
  end if;

  if p.conexao_viagem_id is not null then
    select o.nome_completo into v_outro
      from passageiros o
      join passageiro_quarto oq on oq.passageiro_id = o.id
      join quartos q3 on q3.id = oq.quarto_id
     where o.expedicao_id = p.expedicao_id and o.conexao_viagem_id = p.conexao_viagem_id and o.id <> p.id
       and o.status_reserva::text <> 'Cancelado'
       and q3.id <> q.id and q3.expedicao_id = q.expedicao_id
       and exp_rooming_chave(q3.hotel_cidade, q3.check_in, q3.check_out, q3.extensao_id) = v_chave
     limit 1;
    if v_outro is not null then
      raise exception '% e % viajam juntos e não podem ficar em quartos separados no mesmo hotel.', p.nome_completo, v_outro;
    end if;
  end if;
  return null;
end $$;

drop trigger if exists exp_rooming_conferir on public.passageiro_quarto;
create constraint trigger exp_rooming_conferir
  after insert or update on public.passageiro_quarto
  deferrable initially deferred
  for each row execute function public.exp_rooming_conferir_alocacao();

-- 7. conferência do quarto quando muda tipo/status/extensão -----------------------
create or replace function public.exp_rooming_conferir_quarto()
returns trigger language plpgsql set search_path to 'public' as $$
declare q quartos; v_n int; v_cap int; v_nome text;
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  select * into q from quartos where id = new.id;
  if q.id is null then return null; end if;
  select count(*) into v_n from passageiro_quarto where quarto_id = q.id;
  if v_n = 0 then return null; end if;
  if lower(coalesce(q.status, '')) = 'cancelado' then
    raise exception 'O quarto % tem % pessoa(s). Tire todos antes de cancelar.', q.numero, v_n;
  end if;
  v_cap := exp_rooming_capacidade(q.tipo::text);
  if v_n > v_cap then
    raise exception 'O quarto % tem % pessoa(s) e um % comporta %. Tire alguém antes de trocar o tipo.', q.numero, v_n, q.tipo, v_cap;
  end if;
  if q.extensao_id is not null then
    select p.nome_completo into v_nome from passageiro_quarto pq join passageiros p on p.id = pq.passageiro_id
     where pq.quarto_id = q.id
       and not exists (select 1 from passageiro_extensao pe where pe.passageiro_id = p.id and pe.extensao_id = q.extensao_id)
     limit 1;
    if v_nome is not null then raise exception '% não contratou a extensão deste hotel.', v_nome; end if;
  end if;
  return null;
end $$;

drop trigger if exists exp_rooming_conferir_q on public.quartos;
create constraint trigger exp_rooming_conferir_q
  after update of tipo, status, extensao_id on public.quartos
  deferrable initially deferred
  for each row execute function public.exp_rooming_conferir_quarto();

-- 8a. reserva cancelada sai dos quartos -------------------------------------------
create or replace function public.exp_rooming_cancelado_sai()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  if new.status_reserva::text = 'Cancelado' and old.status_reserva::text is distinct from 'Cancelado' then
    delete from passageiro_quarto where passageiro_id = new.id;
  end if;
  return null;
end $$;

drop trigger if exists exp_rooming_cancelado_sai on public.passageiros;
create trigger exp_rooming_cancelado_sai
  after update of status_reserva on public.passageiros
  for each row execute function public.exp_rooming_cancelado_sai();

-- 8b. extensão descontratada sai dos quartos da extensão ---------------------------
create or replace function public.exp_rooming_extensao_sai()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  delete from passageiro_quarto pq using quartos q
   where q.id = pq.quarto_id and pq.passageiro_id = old.passageiro_id and q.extensao_id = old.extensao_id;
  return null;
end $$;

drop trigger if exists exp_rooming_extensao_sai on public.passageiro_extensao;
create trigger exp_rooming_extensao_sai
  after delete on public.passageiro_extensao
  for each row execute function public.exp_rooming_extensao_sai();

-- permissões --------------------------------------------------------------------
revoke execute on function
  public.exp_rooming_marcar(uuid, uuid[], text, text), public.exp_rooming_juntar(uuid, uuid[], text),
  public.exp_rooming_separar(uuid, uuid[]), public.exp_rooming_gerar(uuid, jsonb, jsonb),
  public.exp_rooming_conferir_alocacao(), public.exp_rooming_conferir_quarto(),
  public.exp_rooming_cancelado_sai(), public.exp_rooming_extensao_sai()
  from public, anon;
grant execute on function
  public.exp_rooming_marcar(uuid, uuid[], text, text), public.exp_rooming_juntar(uuid, uuid[], text),
  public.exp_rooming_separar(uuid, uuid[]), public.exp_rooming_gerar(uuid, jsonb, jsonb)
  to authenticated;
-- gatilhos rodam como quem escreve (invoker) → precisa de execute
grant execute on function public.exp_rooming_conferir_alocacao(), public.exp_rooming_conferir_quarto() to authenticated;
-- exp_rooming_conexao é chamada por dentro (já tem grant na 0168)
