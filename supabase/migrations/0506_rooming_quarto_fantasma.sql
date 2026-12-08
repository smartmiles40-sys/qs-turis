-- 0506 — Rooming: quem sai da expedição sai também dos quartos (08/12/2026)
--
-- Bug (Bruno, 08/12): duplicar quarto em "Japão & China 2027 (Mar/Abr) G2" dava
-- "Erica Luiza Coelho Neves não é desta expedição". Motivo: em 13/11 a passageira
-- foi tirada da expedição (expedicao_id ficou nulo), mas a alocação dela no Quarto 11
-- ficou pra trás. A tela não mostra quem não é da expedição, mas a vaga seguia ocupada,
-- e o duplicar copiava ela junto → a trava da 0497 recusava.
-- Em 08/12 havia 33 alocações assim (9 pessoas, em TAI-G3/G4-2026-11, JAPCHI-2026-10-B
-- e JAPOEC-MAR2027).
--
-- 1. Duplicar copia só quem é da expedição e não está cancelado (nunca mais trava por fantasma).
-- 2. Mudou a expedição do passageiro (ou tirou dela) → sai dos quartos da expedição antiga,
--    do mesmo jeito que o cancelado já saía (0497, 8a).
-- 3. Limpeza das alocações fantasma que já existem — guardadas antes em
--    passageiro_quarto_fantasma_0506 (dá pra devolver se alguém tiver que voltar).

-- 1 ------------------------------------------------------------------------------
create or replace function public.exp_rooming_duplicar(p_exp uuid, p_ids uuid[], p_hotel text, p_ci date, p_co date)
returns int language plpgsql set search_path to 'public' as $$
declare v_ext uuid; v_chave text; v_max bigint; v_n int;
begin
  perform exp_rooming_checar_escrita();
  if exp_rooming_hotel(p_hotel) is null then raise exception 'Informe o hotel de destino.'; end if;
  if p_ci is not null and p_co is not null and p_co < p_ci then raise exception 'O check-out não pode ser antes do check-in.'; end if;
  select extensao_id into v_ext from quartos where expedicao_id = p_exp and id = any(p_ids) limit 1;
  v_chave := exp_rooming_chave(p_hotel, p_ci, p_co, v_ext);
  select coalesce(max(nullif(regexp_replace(numero, '\D', '', 'g'), '')::bigint), 0) into v_max
    from quartos where expedicao_id = p_exp and exp_rooming_chave(hotel_cidade, check_in, check_out, extensao_id) = v_chave;
  with src as (
    select q.id as origem, gen_random_uuid() as novo, q.tipo, q.status, q.observacoes, q.extensao_id,
           row_number() over (order by nullif(regexp_replace(q.numero, '\D', '', 'g'), '')::bigint nulls last, q.numero, q.created_at, q.id) as pos
      from quartos q where q.expedicao_id = p_exp and q.id = any(p_ids)
  ), ins as (
    insert into quartos (id, expedicao_id, numero, tipo, hotel_cidade, check_in, check_out, status, observacoes, extensao_id)
    select novo, p_exp, (v_max + pos)::text, tipo, exp_rooming_hotel(p_hotel), p_ci, p_co, status, observacoes, extensao_id from src
    returning id
  ), aloc as (
    insert into passageiro_quarto (passageiro_id, quarto_id)
    select distinct on (pq.passageiro_id) pq.passageiro_id, s.novo
      from passageiro_quarto pq
      join src s on s.origem = pq.quarto_id
      join passageiros p on p.id = pq.passageiro_id
     where p.expedicao_id = p_exp                      -- 0506: só quem é desta expedição
       and p.status_reserva::text <> 'Cancelado'        -- 0506: cancelado não é copiado
       and not exists (select 1 from passageiro_quarto o join quartos q2 on q2.id = o.quarto_id
                        where o.passageiro_id = pq.passageiro_id and q2.expedicao_id = p_exp
                          and exp_rooming_chave(q2.hotel_cidade, q2.check_in, q2.check_out, q2.extensao_id) = v_chave)
     order by pq.passageiro_id, s.pos
    returning 1
  )
  select (select count(*) from ins) into v_n;
  return v_n;
end $$;

-- 2 ------------------------------------------------------------------------------
create or replace function public.exp_rooming_cancelado_sai()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  if new.status_reserva::text = 'Cancelado' and old.status_reserva::text is distinct from 'Cancelado' then
    delete from passageiro_quarto where passageiro_id = new.id;
  end if;
  -- 0506: saiu da expedição (ou mudou de expedição) → sai dos quartos que não são da expedição atual.
  if new.expedicao_id is distinct from old.expedicao_id then
    delete from passageiro_quarto pq using quartos q
     where q.id = pq.quarto_id and pq.passageiro_id = new.id
       and q.expedicao_id is distinct from new.expedicao_id;
  end if;
  return null;
end $$;

drop trigger if exists exp_rooming_cancelado_sai on public.passageiros;
create trigger exp_rooming_cancelado_sai
  after update of status_reserva, expedicao_id on public.passageiros
  for each row execute function public.exp_rooming_cancelado_sai();

-- 3 ------------------------------------------------------------------------------
create table if not exists public.passageiro_quarto_fantasma_0506 as
  select pq.*, p.nome_completo, p.expedicao_id as pax_expedicao_id, q.expedicao_id as quarto_expedicao_id, now() as removido_em
    from passageiro_quarto pq
    join passageiros p on p.id = pq.passageiro_id
    join quartos q on q.id = pq.quarto_id
   where p.expedicao_id is distinct from q.expedicao_id
      or p.status_reserva::text = 'Cancelado';
alter table public.passageiro_quarto_fantasma_0506 enable row level security;   -- só service_role lê

delete from passageiro_quarto pq
 using passageiros p, quartos q
 where p.id = pq.passageiro_id and q.id = pq.quarto_id
   and (p.expedicao_id is distinct from q.expedicao_id or p.status_reserva::text = 'Cancelado');
