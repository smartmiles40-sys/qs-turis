-- 0522 (10/12/2026, Bruno): extensão da expedição → pacote personalizado.
-- "Quando um cliente no último dia vai fazer outro itinerário (extensão para um
--  pacote personalizado), isso tem que estar em algum lugar e dentro das
--  expedições também." Escolha: Expedição + Pacotes.
--
-- A extensão continua sendo a do sistema antigo (extensoes + passageiro_extensao:
-- só quem contratou vê os dias/voos/hotel dela no app). Agora ela pode ter um
-- PACOTE PERSONALIZADO ligado (rel_viagens, serviço "pacote"): aparece em Pacotes
-- e o Relacionamento monta voos/hotel/vouchers lá.
--
-- Tabela à parte (e não colunas em extensoes) porque extensoes vai inteira
-- (select=*) pro portal antigo pelo qs-sync, e lá essas colunas não existem.

create table if not exists public.extensao_pacote (
  extensao_id uuid primary key references public.extensoes(id) on delete cascade,
  viagem_id   uuid references public.rel_viagens(id) on delete set null,
  data_inicio date,
  data_fim    date,
  criado_por  uuid default auth.uid(),
  criado_em   timestamptz not null default now(),
  check (data_fim is null or data_inicio is null or data_fim >= data_inicio)
);
create index if not exists extensao_pacote_viagem_idx on public.extensao_pacote (viagem_id);

alter table public.extensao_pacote enable row level security;
drop policy if exists extensao_pacote_ler on public.extensao_pacote;
create policy extensao_pacote_ler on public.extensao_pacote for select to authenticated
  using ((select public.exp_tem_acesso()) or (select public.rel_tem_acesso()));
-- Escrita só pelas funções abaixo (security definer).

/** Cliente do Rel de um passageiro: o vínculo direto ou, sem ele, pelo CPF. */
create or replace function public._exp_cliente_do_pax(p_pax uuid)
returns uuid language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    p.cliente_id,
    (select c.id from rel_clientes c
      where nullif(regexp_replace(coalesce(p.cpf, ''), '\D', '', 'g'), '') is not null
        and regexp_replace(coalesce(c.cpf, ''), '\D', '', 'g') = regexp_replace(p.cpf, '\D', '', 'g')
        and c.mesclado_em_id is null
      order by c.criado_em limit 1))
  from passageiros p where p.id = p_pax;
$$;

/** Põe no pacote todo mundo que contratou a extensão (quem já está fica). */
create or replace function public.exp_extensao_sincronizar(p_extensao uuid)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare v_viagem uuid; n int := 0;
begin
  if not exp_tem_acesso() then raise exception 'Sem acesso às Expedições'; end if;
  select viagem_id into v_viagem from extensao_pacote where extensao_id = p_extensao;
  if v_viagem is null then return 0; end if;
  insert into rel_viagem_passageiros (viagem_id, cliente_id)
  select distinct v_viagem, _exp_cliente_do_pax(pe.passageiro_id)
    from passageiro_extensao pe
   where pe.extensao_id = p_extensao and _exp_cliente_do_pax(pe.passageiro_id) is not null
  on conflict (viagem_id, cliente_id) do nothing;
  get diagnostics n = row_count;
  update rel_viagens set qtd_passageiros = (select count(*) from rel_viagem_passageiros where viagem_id = v_viagem)
   where id = v_viagem;
  return n;
end $$;

/**
 * "Estende a viagem" no perfil do passageiro.
 *  p_extensao null → cria a extensão na expedição dele (p_nome obrigatório).
 *  Marca o passageiro, guarda as datas e garante o pacote personalizado ligado.
 */
create or replace function public.exp_extensao_estender(
  p_pax uuid, p_extensao uuid default null, p_nome text default null,
  p_de date default null, p_ate date default null, p_descricao text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_pax passageiros%rowtype; v_exp expedicoes%rowtype; v_ext extensoes%rowtype;
  v_cli uuid; v_resp uuid; v_viagem uuid; v_de date; v_ate date;
begin
  if not exp_pode_editar() then raise exception 'Só o Operacional e o Financeiro criam extensão'; end if;
  select * into v_pax from passageiros where id = p_pax;
  if not found then raise exception 'Passageiro não encontrado'; end if;
  select * into v_exp from expedicoes where id = v_pax.expedicao_id;

  if p_extensao is null then
    if coalesce(trim(p_nome), '') = '' then raise exception 'Dê um nome à extensão'; end if;
    insert into extensoes (expedicao_id, nome, descricao, ordem)
    values (v_exp.id, trim(p_nome), nullif(trim(coalesce(p_descricao, '')), ''),
            coalesce((select max(ordem) + 1 from extensoes where expedicao_id = v_exp.id), 0))
    returning * into v_ext;
  else
    select * into v_ext from extensoes where id = p_extensao and expedicao_id = v_exp.id;
    if not found then raise exception 'Extensão não é desta expedição'; end if;
  end if;

  insert into passageiro_extensao (passageiro_id, extensao_id) values (p_pax, v_ext.id)
  on conflict (passageiro_id, extensao_id) do nothing;

  insert into extensao_pacote (extensao_id, data_inicio, data_fim)
  values (v_ext.id, coalesce(p_de, v_exp.data_retorno), p_ate)
  on conflict (extensao_id) do update
    set data_inicio = coalesce(p_de, extensao_pacote.data_inicio),
        data_fim = coalesce(p_ate, extensao_pacote.data_fim);
  select viagem_id, data_inicio, data_fim into v_viagem, v_de, v_ate from extensao_pacote where extensao_id = v_ext.id;

  -- Pacote apagado/arquivado → cria outro.
  if v_viagem is not null and not exists (select 1 from rel_viagens where id = v_viagem and status <> 'arquivada') then
    v_viagem := null;
  end if;

  v_cli := _exp_cliente_do_pax(p_pax);
  if v_viagem is null then
    -- Mesmo dono do Rel que já cuida desse cliente nesta expedição.
    select responsavel_id into v_resp from rel_viagens
     where expedicoes_id = v_exp.id and status <> 'arquivada' and responsavel_id is not null
     order by (cliente_id = v_cli) desc nulls last, criado_em limit 1;
    insert into rel_viagens (titulo, destino, tipo, servico_manual, servico_por, servico_em, origem,
                             data_embarque, data_retorno, cliente_id, responsavel_id, qtd_passageiros, observacoes)
    values (left(v_ext.nome || ' — ' || coalesce(v_pax.nome_completo, 'passageiro'), 200),
            v_ext.nome, 'pacote', 'pacote', auth.uid(), now(), 'manual',
            v_de, v_ate, v_cli, v_resp, 1,
            'Extensão da expedição ' || v_exp.nome || ' (' || coalesce(v_exp.codigo, '') || '). '
              || 'Sai do grupo em ' || coalesce(to_char(v_de, 'DD/MM/YYYY'), 'data a definir')
              || '. Criado pelo Operacional no perfil do passageiro.')
    returning id into v_viagem;
    update extensao_pacote set viagem_id = v_viagem where extensao_id = v_ext.id;
  elsif v_de is not null or v_ate is not null then
    update rel_viagens set data_embarque = coalesce(v_de, data_embarque), data_retorno = coalesce(v_ate, data_retorno)
     where id = v_viagem and not coalesce(datas_travadas, false);
  end if;

  perform exp_extensao_sincronizar(v_ext.id);
  return jsonb_build_object('extensao_id', v_ext.id, 'viagem_id', v_viagem, 'sem_cliente', v_cli is null);
end $$;

grant execute on function public.exp_extensao_estender(uuid, uuid, text, date, date, text) to authenticated;
grant execute on function public.exp_extensao_sincronizar(uuid) to authenticated;
revoke execute on function public._exp_cliente_do_pax(uuid) from public, anon;
