-- 0442 — Linha do tempo do viajante: viagem_eventos (01/12/2026) — NÃO APLICADA
-- -----------------------------------------------------------------------------
-- O futuro APP DO VIAJANTE mostra "o que mudou na minha viagem". Até aqui não
-- havia histórico: expedicao_avisos é texto fixo e rel_viagem_eventos é rastro
-- interno do Rel (datas/fase). Esta migration cria:
--
--   1. viagem_eventos — CONTRATO (outra frente já depende, não mudar colunas):
--        id, viagem_ref ('exp:<passageiro_id>' | 'rel:<rel_viagem_id>' | null),
--        expedicao_id, rel_viagem_id, passageiro_id, tipo, titulo, detalhe,
--        dados jsonb, visivel_viajante, criado_em, criado_por.
--      Escopo do evento:
--        · expedição inteira → expedicao_id, sem passageiro, sem dados.grupo_id
--        · uma turma         → expedicao_id + dados.grupo_id
--        · um passageiro     → passageiro_id (+ expedicao_id) e viagem_ref 'exp:<pax>'
--        · uma viagem do Rel → rel_viagem_id e viagem_ref 'rel:<id>'
--      dados.extensao_id / dados.apenas_sem_extensao recortam pela extensão.
--      Evento automático: criado_por null e dados.auto = true (dados.por = quem mexeu).
--   2. viagem_eventos_lidos(ref, evento_id, lido_em) — estrutura pro "lido" e,
--      depois, pra notificação push (nada envia ainda).
--   3. Gatilhos que GERAM eventos (todos AFTER, SECURITY DEFINER, engolem o
--      próprio erro com RAISE WARNING — nunca quebram a gravação):
--        expedicao_voos ......... voo_criado / voo_alterado / voo_removido
--        rel_viagem_trechos ..... voo_* (voos) ou trecho_* (trem, transfer,
--                                 hospedagem…), + *_cancelado / *_reativado pelo
--                                 status_manual. Pula os trechos que são CÓPIA da
--                                 expedição (fonte 'expedicoes' / ref 'exp-voo:%'),
--                                 senão o mesmo voo apareceria duas vezes.
--        passageiro_quarto ...... quarto_definido / quarto_alterado / quarto_removido (oculto)
--        passageiro_requisitos .. requisito_status (só UPDATE do status para
--                                 Aprovado, Reprovado, Pendente, Vencido, Dispensado;
--                                 a criação em massa dos requisitos não gera nada)
--        expedicao_avisos ....... aviso_publicado / aviso_atualizado
--        roteiro_dias ........... roteiro_alterado (um evento junta os dias)
--        expedicao_info ......... info_nova / info_atualizada
--        expedicoes / grupos_expedicao (datas) ... datas_alteradas
--   4. viagem_eventos_publicar(...) — Ops/Rel publicam uma atualização manual.
--   5. app_viagem_eventos(ref, desde) e app_viagem_eventos_marcar_lidos(ref, ids)
--      — só service_role (o app fala com o banco pela API do servidor).
--
-- AGRUPAMENTO (pra não inundar o viajante): janela de 10 minutos, por alvo
-- (expedição/turma/passageiro/viagem) + tipo + chave.
--   · O mesmo voo editado várias vezes → UM "voo alterado", com o "antes" da
--     primeira edição e o "depois" da última. Se voltou ao que era, o evento some.
--   · Vários voos criados juntos → UM "N voos adicionados" (itens na lista).
--     Voo criado e editado/apagado logo depois → o item é corrigido/retirado.
--   · Roteiro: todos os dias mexidos na janela → UM "Roteiro atualizado".
--   · Quarto: tirar e pôr de novo (troca de quarto) → UM "quarto alterado";
--     voltou pro mesmo → some.
--   · Requisito que vai e volta → fica só o último status (ou some se voltou).
--   · Aviso/informação criada e editada em seguida → continua UM "novo".
--
-- NÃO RODAM durante:
--   · o espelho do sistema antigo (current_setting('exp.espelho') = 'on', 0317);
--   · uma carga em massa que peça silêncio: set local viagem.eventos = 'off'.
--
-- Conferir depois de aplicar:
--   select tipo, titulo, detalhe, criado_em from viagem_eventos order by criado_em desc limit 30;
-- -----------------------------------------------------------------------------

-- 1. Tabelas -----------------------------------------------------------------
create table if not exists public.viagem_eventos (
  id               uuid primary key default gen_random_uuid(),
  viagem_ref       text null,
  expedicao_id     uuid null references public.expedicoes(id) on delete cascade,
  rel_viagem_id    uuid null references public.rel_viagens(id) on delete cascade,
  passageiro_id    uuid null references public.passageiros(id) on delete cascade,
  tipo             text not null,
  titulo           text not null,
  detalhe          text,
  dados            jsonb default '{}'::jsonb,
  visivel_viajante boolean default true,
  criado_em        timestamptz default now(),
  criado_por       uuid null,
  constraint viagem_eventos_ref_ck check (viagem_ref is null or viagem_ref ~ '^(exp|rel):[0-9a-fA-F-]{36}$')
);

comment on table public.viagem_eventos is
  'Linha do tempo do viajante (0442). Automáticos: criado_por null + dados.auto. viagem_ref = exp:<passageiro_id> | rel:<rel_viagem_id>.';

create index if not exists viagem_eventos_exp_idx  on public.viagem_eventos (expedicao_id, criado_em desc) where expedicao_id is not null;
create index if not exists viagem_eventos_rel_idx  on public.viagem_eventos (rel_viagem_id, criado_em desc) where rel_viagem_id is not null;
create index if not exists viagem_eventos_pax_idx  on public.viagem_eventos (passageiro_id, criado_em desc) where passageiro_id is not null;
create index if not exists viagem_eventos_ref_idx  on public.viagem_eventos (viagem_ref, criado_em desc) where viagem_ref is not null;
-- achar o evento automático da janela pra agrupar
create index if not exists viagem_eventos_janela_idx on public.viagem_eventos (tipo, (dados->>'chave'), criado_em desc) where criado_por is null;

create table if not exists public.viagem_eventos_lidos (
  ref        text not null,
  evento_id  uuid not null references public.viagem_eventos(id) on delete cascade,
  lido_em    timestamptz not null default now(),
  primary key (ref, evento_id)
);
create index if not exists viagem_eventos_lidos_evento_idx on public.viagem_eventos_lidos (evento_id);

-- 2. RLS ---------------------------------------------------------------------
alter table public.viagem_eventos       enable row level security;
alter table public.viagem_eventos_lidos enable row level security;

revoke all on public.viagem_eventos       from anon, public;
revoke all on public.viagem_eventos_lidos from anon, authenticated, public;
grant select, insert, update, delete on public.viagem_eventos to authenticated;
grant all on public.viagem_eventos, public.viagem_eventos_lidos to service_role;

drop policy if exists viagem_eventos_ler on public.viagem_eventos;
create policy viagem_eventos_ler on public.viagem_eventos for select to authenticated
  using ((select ops_tem_acesso()) or (select rel_tem_acesso()) or (select exp_tem_acesso()));

drop policy if exists viagem_eventos_criar on public.viagem_eventos;
create policy viagem_eventos_criar on public.viagem_eventos for insert to authenticated
  with check ((select ops_tem_acesso()) or (select rel_tem_acesso()) or (select exp_pode_escrever()));

drop policy if exists viagem_eventos_mudar on public.viagem_eventos;
create policy viagem_eventos_mudar on public.viagem_eventos for update to authenticated
  using ((select ops_tem_acesso()) or (select rel_tem_acesso()) or (select exp_pode_escrever()))
  with check ((select ops_tem_acesso()) or (select rel_tem_acesso()) or (select exp_pode_escrever()));

drop policy if exists viagem_eventos_apagar on public.viagem_eventos;
create policy viagem_eventos_apagar on public.viagem_eventos for delete to authenticated
  using ((select ops_tem_acesso()) or (select rel_tem_acesso()) or (select exp_pode_escrever()));

-- mesmo muro das outras tabelas: o login de CLIENTE do app nunca lê direto
drop policy if exists app_cliente_barreira on public.viagem_eventos;
create policy app_cliente_barreira on public.viagem_eventos as restrictive for all to authenticated
  using (not (select app_eh_cliente())) with check (not (select app_eh_cliente()));
-- viagem_eventos_lidos: sem policy = só service_role (pelas funções app_*).

-- 3. Texto: voo normalizado → rótulo / o que mudou ---------------------------
-- ESPELHO em src/viagem-eventos/regras.ts (rotuloVoo / detalheVoo / instanteNoFuso).
create or replace function public._viagem_txt(p text) returns text
language sql immutable as $$ select nullif(btrim(coalesce(p, '')), '') $$;

create or replace function public._viagem_voo_rotulo(v jsonb) returns text
language sql immutable set search_path = public as $$
  select coalesce(
           _viagem_txt(concat_ws(' ', _viagem_txt(v->>'companhia'), _viagem_txt(v->>'numero'))),
           _viagem_txt(v->>'trecho'), _viagem_txt(v->>'rotulo_tipo'), 'Voo')
      || case when _viagem_txt(v->>'origem') is not null and _viagem_txt(v->>'destino') is not null
              then ' (' || _viagem_txt(v->>'origem') || ' → ' || _viagem_txt(v->>'destino') || ')' else '' end
$$;

create or replace function public._viagem_voo_detalhe(a jsonb, d jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare
  partes text[] := '{}';
  va text; vd text;
begin
  va := _viagem_txt(concat_ws(' ', _viagem_txt(a->>'companhia'), _viagem_txt(a->>'numero')));
  vd := _viagem_txt(concat_ws(' ', _viagem_txt(d->>'companhia'), _viagem_txt(d->>'numero')));
  if va is distinct from vd then partes := partes || ('Voo: ' || coalesce(va, '—') || ' → ' || coalesce(vd, '—')); end if;

  va := case when _viagem_txt(a->>'origem') is not null or _viagem_txt(a->>'destino') is not null
             then coalesce(_viagem_txt(a->>'origem'), '?') || '–' || coalesce(_viagem_txt(a->>'destino'), '?') end;
  vd := case when _viagem_txt(d->>'origem') is not null or _viagem_txt(d->>'destino') is not null
             then coalesce(_viagem_txt(d->>'origem'), '?') || '–' || coalesce(_viagem_txt(d->>'destino'), '?') end;
  if va is distinct from vd then partes := partes || ('Rota: ' || coalesce(va, '—') || ' → ' || coalesce(vd, '—')); end if;

  if _viagem_txt(a->>'partida') is distinct from _viagem_txt(d->>'partida') then
    partes := partes || ('Partida: ' || coalesce(_viagem_txt(a->>'partida'), '—') || ' → ' || coalesce(_viagem_txt(d->>'partida'), '—')); end if;
  if _viagem_txt(a->>'chegada') is distinct from _viagem_txt(d->>'chegada') then
    partes := partes || ('Chegada: ' || coalesce(_viagem_txt(a->>'chegada'), '—') || ' → ' || coalesce(_viagem_txt(d->>'chegada'), '—')); end if;
  if _viagem_txt(a->>'localizador') is distinct from _viagem_txt(d->>'localizador') then
    partes := partes || ('Localizador: ' || coalesce(_viagem_txt(a->>'localizador'), '—') || ' → ' || coalesce(_viagem_txt(d->>'localizador'), '—')); end if;
  if _viagem_txt(a->>'ponto_encontro') is distinct from _viagem_txt(d->>'ponto_encontro') then
    partes := partes || ('Ponto de encontro: ' || coalesce(_viagem_txt(a->>'ponto_encontro'), '—') || ' → ' || coalesce(_viagem_txt(d->>'ponto_encontro'), '—')); end if;

  return case when cardinality(partes) = 0 then null else array_to_string(partes, '; ') end;
end $$;

-- "dd/mm/aaaa hh:mm" no fuso do trecho. Os fusos do Rel são DESLOCAMENTOS
-- ("-03:00"): AT TIME ZONE '-03:00' seria POSIX (= UTC+3!), por isso soma o intervalo.
create or replace function public._viagem_ts_txt(ts timestamptz, fuso text) returns text
language plpgsql stable as $$
begin
  if ts is null then return null; end if;
  begin
    return to_char((ts at time zone 'UTC') + coalesce(nullif(btrim(fuso), ''), '-03:00')::interval, 'DD/MM/YYYY HH24:MI');
  exception when others then
    return to_char((ts at time zone 'UTC') - interval '3 hours', 'DD/MM/YYYY HH24:MI');
  end;
end $$;

create or replace function public._viagem_voo_exp(r public.expedicao_voos) returns jsonb
language sql stable as $$
  select jsonb_build_object('companhia', r.companhia, 'numero', r.numero_voo, 'origem', r.origem, 'destino', r.destino,
    'partida', r.partida, 'chegada', r.chegada, 'localizador', r.localizador, 'trecho', r.trecho, 'rotulo_tipo', 'Voo')
$$;

create or replace function public._viagem_trecho_rotulo_tipo(p_tipo text) returns text
language sql immutable as $$
  select case p_tipo when 'voo_internacional' then 'Voo' when 'voo_interno' then 'Voo' when 'trem' then 'Trem'
    when 'transfer' then 'Transfer' when 'hospedagem' then 'Hospedagem' when 'passeio' then 'Passeio'
    when 'seguro' then 'Seguro' else 'Item' end
$$;

create or replace function public._viagem_voo_rel(r public.rel_viagem_trechos) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('companhia', r.companhia, 'numero', r.numero,
    'origem', coalesce(_viagem_txt(r.origem_codigo), r.origem), 'destino', coalesce(_viagem_txt(r.destino_codigo), r.destino),
    'partida', _viagem_ts_txt(r.partida_em, r.partida_fuso), 'chegada', _viagem_ts_txt(r.chegada_em, r.chegada_fuso),
    'localizador', r.localizador, 'ponto_encontro', r.ponto_encontro, 'trecho', r.descricao,
    'rotulo_tipo', _viagem_trecho_rotulo_tipo(r.tipo), 'status', r.status_manual)
$$;

-- 4. Núcleo do agrupamento ----------------------------------------------------
-- O evento automático "vivo" (na janela de 10 min) daquele alvo + tipo + chave.
create or replace function public._viagem_evento_achar(p_tipos text[], p_chave text,
  p_exp uuid, p_rel uuid, p_pax uuid, p_grupo uuid) returns uuid
language sql stable set search_path = public as $$
  select e.id from viagem_eventos e
   where e.tipo = any(p_tipos) and e.criado_por is null and e.dados->>'chave' = p_chave
     -- evento de passageiro: a expedição é preenchida pelo _viagem_evento_novo, não entra na comparação
     and (p_pax is not null or e.expedicao_id is not distinct from p_exp) and e.rel_viagem_id is not distinct from p_rel
     and e.passageiro_id is not distinct from p_pax and (e.dados->>'grupo_id') is not distinct from (p_grupo::text)
     and e.criado_em > now() - interval '10 minutes'
   order by e.criado_em desc limit 1
$$;

create or replace function public._viagem_evento_novo(p_exp uuid, p_rel uuid, p_pax uuid, p_grupo uuid,
  p_tipo text, p_titulo text, p_detalhe text, p_dados jsonb, p_visivel boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_exp uuid := p_exp;
begin
  if v_exp is null and p_pax is not null then select expedicao_id into v_exp from passageiros where id = p_pax; end if;
  insert into viagem_eventos (viagem_ref, expedicao_id, rel_viagem_id, passageiro_id, tipo, titulo, detalhe, dados, visivel_viajante, criado_por)
  values (case when p_pax is not null then 'exp:' || p_pax when p_rel is not null then 'rel:' || p_rel end,
          v_exp, p_rel, p_pax, p_tipo, left(p_titulo, 300), left(p_detalhe, 4000),
          coalesce(p_dados, '{}') || jsonb_strip_nulls(jsonb_build_object('auto', true, 'grupo_id', p_grupo, 'por', auth.uid())),
          coalesce(p_visivel, true), null)
  returning id into v_id;
  return v_id;
end $$;

-- Lista que junta itens (voos novos, dias do roteiro). p_op: 'add' (insere ou
-- troca o item k), 'set' (só troca se o item já estiver lá), 'del' (tira).
-- Devolve true se mexeu num evento da janela.
create or replace function public._viagem_evento_itens(p_tipo text, p_chave text, p_exp uuid, p_rel uuid, p_pax uuid, p_grupo uuid,
  p_k text, p_t text, p_d text, p_op text, p_titulo1 text, p_titulo_n text, p_extra jsonb default '{}') returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid; v_itens jsonb; v_tem boolean; v_item jsonb := jsonb_build_object('k', p_k, 't', p_t, 'd', p_d);
  n int; v_tit text; v_det text;
begin
  v_id := _viagem_evento_achar(array[p_tipo], p_chave, p_exp, p_rel, p_pax, p_grupo);
  if v_id is null then
    if p_op <> 'add' then return false; end if;
    perform _viagem_evento_novo(p_exp, p_rel, p_pax, p_grupo, p_tipo, format(p_titulo1, p_t), p_d,
      coalesce(p_extra, '{}') || jsonb_build_object('chave', p_chave, 'itens', jsonb_build_array(v_item)));
    return true;
  end if;

  select coalesce(dados->'itens', '[]') into v_itens from viagem_eventos where id = v_id for update;
  v_tem := exists (select 1 from jsonb_array_elements(v_itens) x where x->>'k' = p_k);
  if p_op = 'set' and not v_tem then return false; end if;
  if p_op = 'del' and not v_tem then return false; end if;

  if p_op = 'del' then
    select coalesce(jsonb_agg(x order by o), '[]') into v_itens from jsonb_array_elements(v_itens) with ordinality t(x, o) where x->>'k' <> p_k;
  elsif v_tem then
    select jsonb_agg(case when x->>'k' = p_k then v_item else x end order by o) into v_itens from jsonb_array_elements(v_itens) with ordinality t(x, o);
  else
    v_itens := v_itens || jsonb_build_array(v_item);
  end if;

  n := jsonb_array_length(v_itens);
  if n = 0 then delete from viagem_eventos where id = v_id; return true; end if;
  if n > 50 then v_itens := v_itens - 0; n := 50; end if;
  if n = 1 then
    v_tit := format(p_titulo1, v_itens->0->>'t'); v_det := v_itens->0->>'d';
  else
    v_tit := format(p_titulo_n, n);
    select string_agg((x->>'t') || coalesce(' — ' || nullif(x->>'d', ''), ''), E'\n' order by o) into v_det
      from jsonb_array_elements(v_itens) with ordinality t(x, o) where o <= 8;
    if n > 8 then v_det := v_det || E'\n… e mais ' || (n - 8); end if;
  end if;
  update viagem_eventos set titulo = left(v_tit, 300), detalhe = left(v_det, 4000),
         dados = dados || jsonb_build_object('itens', v_itens) where id = v_id;
  return true;
end $$;

-- Evento de MUDANÇA (antes → depois). p_tipos = a família que se agrupa
-- (ex.: voo_alterado/voo_cancelado/voo_reativado). O "antes" fica o da primeira
-- mudança da janela; o texto é recalculado por _viagem_evento_compor. Se no fim
-- nada mudou de verdade, o evento da janela é apagado.
create or replace function public._viagem_evento_compor(p_tipo_base text, a jsonb, d jsonb,
  out tipo text, out titulo text, out detalhe text, out visivel boolean)
language plpgsql immutable set search_path = public as $$
declare v_det text; v_classe text; v_rot text; v_st_a text; v_st_d text;
begin
  visivel := true;
  if p_tipo_base in ('voo', 'trecho') then
    v_classe := p_tipo_base; v_rot := _viagem_voo_rotulo(d);
    v_det := _viagem_voo_detalhe(a, d);
    v_st_a := coalesce(a->>'status', ''); v_st_d := coalesce(d->>'status', '');
    if v_st_d = 'cancelado' and v_st_a <> 'cancelado' then
      tipo := v_classe || '_cancelado';
      titulo := case when v_classe = 'voo' then 'Voo cancelado: ' else 'Cancelado: ' end || v_rot;
      detalhe := v_det;
    elsif v_st_a = 'cancelado' and v_st_d <> 'cancelado' then
      tipo := v_classe || '_reativado';
      titulo := case when v_classe = 'voo' then 'Voo confirmado de novo: ' else 'Confirmado de novo: ' end || v_rot;
      detalhe := v_det;
    elsif v_det is not null then
      tipo := v_classe || '_alterado';
      titulo := case when v_classe = 'voo' then 'Voo alterado: ' else 'Alteração: ' end || v_rot;
      detalhe := v_det;
    end if;
  elsif p_tipo_base = 'datas' then
    if (a->>'embarque') is distinct from (d->>'embarque') or (a->>'retorno') is distinct from (d->>'retorno') then
      tipo := 'datas_alteradas';
      titulo := 'Datas da viagem alteradas';
      detalhe := array_to_string(array_remove(array[
        case when (a->>'embarque') is distinct from (d->>'embarque')
             then 'Embarque: ' || coalesce(to_char((a->>'embarque')::date, 'DD/MM/YYYY'), '—') || ' → ' || coalesce(to_char((d->>'embarque')::date, 'DD/MM/YYYY'), '—') end,
        case when (a->>'retorno') is distinct from (d->>'retorno')
             then 'Retorno: ' || coalesce(to_char((a->>'retorno')::date, 'DD/MM/YYYY'), '—') || ' → ' || coalesce(to_char((d->>'retorno')::date, 'DD/MM/YYYY'), '—') end
      ], null), '; ');
    end if;
  elsif p_tipo_base = 'quarto' then
    if (a->>'rotulo') is distinct from (d->>'rotulo') then
      if a->>'rotulo' is null then
        tipo := 'quarto_definido'; titulo := 'Seu quarto foi definido'; detalhe := d->>'rotulo';
      elsif d->>'rotulo' is null then
        tipo := 'quarto_removido'; titulo := 'Quarto em reorganização'; detalhe := 'Antes: ' || (a->>'rotulo'); visivel := false;
      else
        tipo := 'quarto_alterado'; titulo := 'Seu quarto mudou'; detalhe := (a->>'rotulo') || ' → ' || (d->>'rotulo');
      end if;
    end if;
  elsif p_tipo_base = 'requisito' then
    if (a->>'status') is distinct from (d->>'status') then
      tipo := 'requisito_status';
      titulo := coalesce(d->>'nome', 'Documento') || case d->>'status'
        when 'Aprovado' then ' aprovado' when 'Reprovado' then ' recusado — precisa enviar de novo'
        when 'Pendente' then ' pendente' when 'Vencido' then ' vencido — precisa renovar'
        when 'Dispensado' then ' dispensado — não precisa mais' else ': ' || coalesce(d->>'status', '—') end;
      detalhe := _viagem_txt(d->>'descricao');
    end if;
  end if;
end $$;

create or replace function public._viagem_evento_mudanca(p_tipo_base text, p_tipos text[], p_chave text,
  p_exp uuid, p_rel uuid, p_pax uuid, p_grupo uuid, p_antes jsonb, p_depois jsonb, p_extra jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_antes jsonb; c record;
begin
  v_id := _viagem_evento_achar(p_tipos, p_chave, p_exp, p_rel, p_pax, p_grupo);
  if v_id is not null then select dados->'antes' into v_antes from viagem_eventos where id = v_id for update;
  else v_antes := p_antes; end if;
  select * into c from _viagem_evento_compor(p_tipo_base, coalesce(v_antes, '{}'), coalesce(p_depois, '{}'));
  if c.tipo is null then
    if v_id is not null then delete from viagem_eventos where id = v_id; end if;
    return;
  end if;
  if v_id is not null then
    update viagem_eventos set tipo = c.tipo, titulo = left(c.titulo, 300), detalhe = left(c.detalhe, 4000), visivel_viajante = c.visivel,
           dados = dados || coalesce(p_extra, '{}') || jsonb_build_object('depois', p_depois, 'n', coalesce((dados->>'n')::int, 1) + 1)
     where id = v_id;
  else
    perform _viagem_evento_novo(p_exp, p_rel, p_pax, p_grupo, c.tipo, c.titulo, c.detalhe,
      coalesce(p_extra, '{}') || jsonb_build_object('chave', p_chave, 'antes', p_antes, 'depois', p_depois, 'n', 1), c.visivel);
  end if;
end $$;

-- Gatilhos ficam calados no espelho e quando a carga pede silêncio.
create or replace function public._viagem_eventos_calado() returns boolean
language sql stable as $$
  select coalesce(current_setting('exp.espelho', true), '') = 'on'
      or coalesce(current_setting('viagem.eventos', true), '') = 'off'
$$;

-- 5. Gatilhos -----------------------------------------------------------------

-- 5.1 Voos da expedição
create or replace function public._viagem_trg_exp_voo() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.expedicao_voos; v_a jsonb; v_d jsonb; v_extra jsonb; v_grupo uuid; v_pax uuid; v_feito boolean;
  v_det text;
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    r := case when tg_op = 'DELETE' then old else new end;
    v_pax := r.passageiro_id; v_grupo := case when r.passageiro_id is null then r.grupo_id end;
    v_extra := jsonb_strip_nulls(jsonb_build_object('voo_id', r.id, 'extensao_id', r.extensao_id,
                 'apenas_sem_extensao', case when r.apenas_sem_extensao then true end));
    if tg_op = 'INSERT' then
      v_d := _viagem_voo_exp(new);
      v_det := concat_ws(' · ', 'Partida ' || _viagem_txt(new.partida), 'Chegada ' || _viagem_txt(new.chegada));
      perform _viagem_evento_itens('voo_criado', 'novos:' || coalesce(new.extensao_id::text, 'base'), new.expedicao_id, null, v_pax, v_grupo,
        new.id::text, _viagem_voo_rotulo(v_d), nullif(v_det, ''), 'add', 'Novo voo: %s', '%s voos adicionados', v_extra - 'voo_id');
    elsif tg_op = 'UPDATE' then
      v_a := _viagem_voo_exp(old); v_d := _viagem_voo_exp(new);
      if _viagem_voo_detalhe(v_a, v_d) is null then return null; end if;
      v_det := concat_ws(' · ', 'Partida ' || _viagem_txt(new.partida), 'Chegada ' || _viagem_txt(new.chegada));
      -- criado agora há pouco? só corrige o item da lista "novos"
      v_feito := _viagem_evento_itens('voo_criado', 'novos:' || coalesce(new.extensao_id::text, 'base'), new.expedicao_id, null, v_pax, v_grupo,
        new.id::text, _viagem_voo_rotulo(v_d), nullif(v_det, ''), 'set', 'Novo voo: %s', '%s voos adicionados');
      if not v_feito then
        perform _viagem_evento_mudanca('voo', array['voo_alterado', 'voo_cancelado', 'voo_reativado'], 'voo:' || new.id,
          new.expedicao_id, null, v_pax, v_grupo, v_a, v_d, v_extra);
      end if;
    else -- DELETE
      v_a := _viagem_voo_exp(old);
      delete from viagem_eventos where id = _viagem_evento_achar(array['voo_alterado'], 'voo:' || old.id, old.expedicao_id, null, v_pax, v_grupo);
      v_feito := _viagem_evento_itens('voo_criado', 'novos:' || coalesce(old.extensao_id::text, 'base'), old.expedicao_id, null, v_pax, v_grupo,
        old.id::text, null, null, 'del', 'Novo voo: %s', '%s voos adicionados');
      if not v_feito and exists (select 1 from expedicoes where id = old.expedicao_id) then
        perform _viagem_evento_novo(old.expedicao_id, null, v_pax, v_grupo, 'voo_removido', 'Voo removido: ' || _viagem_voo_rotulo(v_a),
          nullif(concat_ws(' · ', 'Partida prevista ' || _viagem_txt(old.partida)), ''),
          v_extra || jsonb_build_object('chave', 'voo:' || old.id, 'antes', v_a));
      end if;
    end if;
  exception when others then
    raise warning 'viagem_eventos: voo da expedição %: %', coalesce(new.id, old.id), sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.expedicao_voos;
create trigger zz_viagem_eventos after insert or update or delete on public.expedicao_voos
  for each row execute function public._viagem_trg_exp_voo();

-- 5.2 Trechos do Rel (voo, trem, transfer, hospedagem…)
create or replace function public._viagem_trg_rel_trecho() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.rel_viagem_trechos; v_a jsonb; v_d jsonb; v_classe text; v_feito boolean; v_det text; v_extra jsonb;
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    r := case when tg_op = 'DELETE' then old else new end;
    -- cópia do voo da expedição (ponte 0385): o evento já sai pela expedição
    if r.fonte = 'expedicoes' or coalesce(r.ref_externa, '') like 'exp-voo:%' then return null; end if;
    if not exists (select 1 from rel_viagens where id = r.viagem_id) then return null; end if;
    v_classe := case when r.tipo in ('voo_internacional', 'voo_interno') then 'voo' else 'trecho' end;
    v_extra := jsonb_build_object('trecho_id', r.id, 'trecho_tipo', r.tipo);
    if tg_op = 'INSERT' then
      v_d := _viagem_voo_rel(new);
      v_det := concat_ws(' · ', 'Partida ' || (v_d->>'partida'), 'Chegada ' || (v_d->>'chegada'));
      perform _viagem_evento_itens(v_classe || '_criado', 'novos', null, new.viagem_id, null, null,
        new.id::text, _viagem_voo_rotulo(v_d), nullif(v_det, ''), 'add',
        case when v_classe = 'voo' then 'Novo voo: %s' else 'Adicionado à viagem: %s' end,
        case when v_classe = 'voo' then '%s voos adicionados' else '%s itens adicionados à viagem' end);
    elsif tg_op = 'UPDATE' then
      v_a := _viagem_voo_rel(old); v_d := _viagem_voo_rel(new);
      if _viagem_voo_detalhe(v_a, v_d) is null and (v_a->>'status') is not distinct from (v_d->>'status') then return null; end if;
      v_det := concat_ws(' · ', 'Partida ' || (v_d->>'partida'), 'Chegada ' || (v_d->>'chegada'));
      v_feito := _viagem_evento_itens(v_classe || '_criado', 'novos', null, new.viagem_id, null, null,
        new.id::text, _viagem_voo_rotulo(v_d), nullif(v_det, ''), 'set',
        case when v_classe = 'voo' then 'Novo voo: %s' else 'Adicionado à viagem: %s' end,
        case when v_classe = 'voo' then '%s voos adicionados' else '%s itens adicionados à viagem' end);
      if not v_feito then
        perform _viagem_evento_mudanca(v_classe, array[v_classe || '_alterado', v_classe || '_cancelado', v_classe || '_reativado'],
          'trecho:' || new.id, null, new.viagem_id, null, null, v_a, v_d, v_extra);
      end if;
    else
      v_a := _viagem_voo_rel(old);
      delete from viagem_eventos where id = _viagem_evento_achar(array[v_classe || '_alterado'], 'trecho:' || old.id, null, old.viagem_id, null, null);
      v_feito := _viagem_evento_itens(v_classe || '_criado', 'novos', null, old.viagem_id, null, null,
        old.id::text, null, null, 'del',
        case when v_classe = 'voo' then 'Novo voo: %s' else 'Adicionado à viagem: %s' end,
        case when v_classe = 'voo' then '%s voos adicionados' else '%s itens adicionados à viagem' end);
      if not v_feito then
        perform _viagem_evento_novo(null, old.viagem_id, null, null, v_classe || '_removido',
          case when v_classe = 'voo' then 'Voo removido: ' else 'Removido da viagem: ' end || _viagem_voo_rotulo(v_a),
          nullif(concat_ws(' · ', 'Partida prevista ' || (v_a->>'partida')), ''),
          v_extra || jsonb_build_object('chave', 'trecho:' || old.id, 'antes', v_a));
      end if;
    end if;
  exception when others then
    raise warning 'viagem_eventos: trecho do Rel %: %', coalesce(new.id, old.id), sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.rel_viagem_trechos;
create trigger zz_viagem_eventos after insert or update or delete on public.rel_viagem_trechos
  for each row execute function public._viagem_trg_rel_trecho();

-- 5.3 Quarto do passageiro
create or replace function public._viagem_quarto_rotulo(p_quarto uuid) returns text
language sql stable set search_path = public as $$
  select nullif(concat_ws(' · ', q.tipo::text, _viagem_txt(q.hotel_cidade),
           case when _viagem_txt(q.numero) is not null then 'quarto ' || _viagem_txt(q.numero) end), '')
    from quartos q where q.id = p_quarto
$$;

create or replace function public._viagem_trg_pax_quarto() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_pax uuid; v_a text; v_d text;
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    v_pax := case when tg_op = 'DELETE' then old.passageiro_id else new.passageiro_id end;
    if tg_op = 'UPDATE' and old.quarto_id is not distinct from new.quarto_id and old.passageiro_id = new.passageiro_id then return null; end if;
    if not exists (select 1 from passageiros where id = v_pax) then return null; end if;
    v_a := case when tg_op <> 'INSERT' then _viagem_quarto_rotulo(old.quarto_id) end;
    v_d := case when tg_op <> 'DELETE' then _viagem_quarto_rotulo(new.quarto_id) end;
    perform _viagem_evento_mudanca('quarto', array['quarto_definido', 'quarto_alterado', 'quarto_removido'], 'quarto:' || v_pax,
      null, null, v_pax, null, jsonb_build_object('rotulo', v_a), jsonb_build_object('rotulo', v_d),
      jsonb_strip_nulls(jsonb_build_object('quarto_id', case when tg_op <> 'DELETE' then new.quarto_id end)));
  exception when others then
    raise warning 'viagem_eventos: quarto do passageiro %: %', v_pax, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.passageiro_quarto;
create trigger zz_viagem_eventos after insert or update or delete on public.passageiro_quarto
  for each row execute function public._viagem_trg_pax_quarto();

-- 5.4 Requisitos (documentos) do passageiro — só mudança de status
create or replace function public._viagem_trg_requisito() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    if old.status is not distinct from new.status then return null; end if;
    if new.status::text not in ('Aprovado', 'Reprovado', 'Pendente', 'Vencido', 'Dispensado')
       and not exists (select 1 from viagem_eventos where id = _viagem_evento_achar(array['requisito_status'], 'req:' || new.id, null, null, new.passageiro_id, null)) then
      return null;  -- Enviado / Em análise: interno (a não ser que desfaça um evento da janela)
    end if;
    perform _viagem_evento_mudanca('requisito', array['requisito_status'], 'req:' || new.id,
      null, null, new.passageiro_id, null,
      jsonb_build_object('status', old.status::text),
      jsonb_build_object('status', new.status::text, 'nome', new.tipo::text, 'descricao', new.descricao),
      jsonb_build_object('requisito_id', new.id, 'requisito_tipo', new.tipo::text));
  exception when others then
    raise warning 'viagem_eventos: requisito %: %', new.id, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.passageiro_requisitos;
create trigger zz_viagem_eventos after update of status on public.passageiro_requisitos
  for each row execute function public._viagem_trg_requisito();

-- 5.5 Avisos e informações úteis (mesma regra: novo / atualizado)
create or replace function public._viagem_trg_aviso_info() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_novo text; v_atu text; v_chave text; v_id uuid; v_tit text; v_det text; v_extra jsonb := '{}';
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    if tg_table_name = 'expedicao_avisos' then v_novo := 'aviso_publicado'; v_atu := 'aviso_atualizado';
    else v_novo := 'info_nova'; v_atu := 'info_atualizada'; end if;
    v_chave := tg_table_name || ':' || coalesce(new.id, old.id);

    if tg_op = 'DELETE' then
      -- criado e apagado na janela: some sem deixar rastro
      delete from viagem_eventos where id = _viagem_evento_achar(array[v_novo, v_atu], v_chave, old.expedicao_id, null, null, null);
      return null;
    end if;
    if tg_op = 'UPDATE' and old.titulo is not distinct from new.titulo and old.conteudo is not distinct from new.conteudo then return null; end if;
    if tg_table_name = 'expedicao_info' then
      v_extra := jsonb_strip_nulls(jsonb_build_object('extensao_id', to_jsonb(new) ->> 'extensao_id'));
    end if;

    v_tit := coalesce(_viagem_txt(new.titulo), case when v_novo = 'aviso_publicado' then 'Aviso' else 'Informação útil' end);
    v_det := left(_viagem_txt(new.conteudo), 1500);
    v_id := _viagem_evento_achar(array[v_novo, v_atu], v_chave, new.expedicao_id, null, null, null);
    if v_id is not null then
      update viagem_eventos set titulo = case when tipo = 'aviso_publicado' then 'Novo aviso: ' when tipo = 'info_nova' then 'Nova informação: ' else 'Atualizado: ' end || v_tit,
             detalhe = v_det where id = v_id;
    else
      perform _viagem_evento_novo(new.expedicao_id, null, null, null,
        case when tg_op = 'INSERT' then v_novo else v_atu end,
        case when tg_op = 'INSERT' then (case when v_novo = 'aviso_publicado' then 'Novo aviso: ' else 'Nova informação: ' end) else 'Atualizado: ' end || v_tit,
        v_det, v_extra || jsonb_build_object('chave', v_chave, 'origem_id', new.id));
    end if;
  exception when others then
    raise warning 'viagem_eventos: % %: %', tg_table_name, coalesce(new.id, old.id), sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.expedicao_avisos;
create trigger zz_viagem_eventos after insert or update or delete on public.expedicao_avisos
  for each row execute function public._viagem_trg_aviso_info();
drop trigger if exists zz_viagem_eventos on public.expedicao_info;
create trigger zz_viagem_eventos after insert or update or delete on public.expedicao_info
  for each row execute function public._viagem_trg_aviso_info();

-- 5.6 Roteiro: um evento junta todos os dias mexidos na janela
create or replace function public._viagem_trg_roteiro() returns trigger
language plpgsql security definer set search_path = public as $$
declare r public.roteiro_dias; v_t text; v_d text; v_ext jsonb;
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    r := case when tg_op = 'DELETE' then old else new end;
    if tg_op = 'UPDATE' and (old.dia, old.data, old.titulo, old.descricao, old.cidade, old.refeicoes, old.hospedagem)
                            is not distinct from (new.dia, new.data, new.titulo, new.descricao, new.cidade, new.refeicoes, new.hospedagem) then
      return null;
    end if;
    if not exists (select 1 from expedicoes where id = r.expedicao_id) then return null; end if;
    v_t := concat_ws(' · ', 'Dia ' || r.dia, _viagem_txt(r.cidade)) || case when tg_op = 'DELETE' then ' (saiu do roteiro)' else '' end;
    v_d := _viagem_txt(r.titulo);
    v_ext := jsonb_strip_nulls(jsonb_build_object('extensao_id', r.extensao_id,
               'apenas_sem_extensao', case when r.apenas_sem_extensao then true end));
    perform _viagem_evento_itens('roteiro_alterado', 'roteiro:' || coalesce(r.extensao_id::text, 'base'), r.expedicao_id, null, null, null,
      r.id::text, v_t, v_d, 'add', 'Roteiro atualizado: %s', 'Roteiro atualizado (%s dias)', v_ext);
  exception when others then
    raise warning 'viagem_eventos: roteiro %: %', coalesce(new.id, old.id), sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos on public.roteiro_dias;
create trigger zz_viagem_eventos after insert or update or delete on public.roteiro_dias
  for each row execute function public._viagem_trg_roteiro();

-- 5.7 Datas da expedição e da turma
create or replace function public._viagem_trg_datas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_exp uuid; v_grupo uuid;
begin
  if _viagem_eventos_calado() then return null; end if;
  begin
    if tg_table_name = 'expedicoes' then v_exp := new.id; v_grupo := null;
    else v_exp := (to_jsonb(new) ->> 'expedicao_id')::uuid; v_grupo := new.id; end if;
    perform _viagem_evento_mudanca('datas', array['datas_alteradas'], 'datas', v_exp, null, null, v_grupo,
      jsonb_build_object('embarque', old.data_embarque, 'retorno', old.data_retorno),
      jsonb_build_object('embarque', new.data_embarque, 'retorno', new.data_retorno));
  exception when others then
    raise warning 'viagem_eventos: datas % %: %', tg_table_name, new.id, sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists zz_viagem_eventos_datas on public.expedicoes;
create trigger zz_viagem_eventos_datas after update of data_embarque, data_retorno on public.expedicoes
  for each row when (old.data_embarque is distinct from new.data_embarque or old.data_retorno is distinct from new.data_retorno)
  execute function public._viagem_trg_datas();
drop trigger if exists zz_viagem_eventos_datas on public.grupos_expedicao;
create trigger zz_viagem_eventos_datas after update of data_embarque, data_retorno on public.grupos_expedicao
  for each row when (old.data_embarque is distinct from new.data_embarque or old.data_retorno is distinct from new.data_retorno)
  execute function public._viagem_trg_datas();

-- 6. Publicar atualização manual (Ops/Rel) -----------------------------------
-- Para quem: p_passageiro_id (um pax) > p_grupo_id (turma) > p_expedicao_id
-- (todos) — ou p_rel_viagem_id (viagem do Rel). Devolve o id do evento.
create or replace function public.viagem_eventos_publicar(
  p_titulo text, p_detalhe text default null,
  p_expedicao_id uuid default null, p_grupo_id uuid default null, p_passageiro_id uuid default null,
  p_rel_viagem_id uuid default null, p_visivel boolean default true, p_tipo text default 'manual'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_exp uuid := p_expedicao_id; v_grupo uuid := p_grupo_id; v_id uuid; v_g_exp uuid;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or ops_tem_acesso() or rel_tem_acesso() or exp_pode_escrever()) then
    raise exception 'sem permissão para publicar atualização' using errcode = '42501';
  end if;
  if _viagem_txt(p_titulo) is null then raise exception 'título obrigatório'; end if;
  if p_rel_viagem_id is not null and (p_expedicao_id is not null or p_grupo_id is not null or p_passageiro_id is not null) then
    raise exception 'escolha a viagem do Rel OU a expedição/turma/passageiro';
  end if;

  if p_passageiro_id is not null then
    select expedicao_id into v_exp from passageiros where id = p_passageiro_id;
    if not found then raise exception 'passageiro não encontrado'; end if;
    if p_expedicao_id is not null and p_expedicao_id <> v_exp then raise exception 'passageiro é de outra expedição'; end if;
    v_grupo := null;
  elsif p_grupo_id is not null then
    select expedicao_id into v_g_exp from grupos_expedicao where id = p_grupo_id;
    if not found then raise exception 'turma não encontrada'; end if;
    if p_expedicao_id is not null and p_expedicao_id <> v_g_exp then raise exception 'turma é de outra expedição'; end if;
    v_exp := v_g_exp;
  elsif p_rel_viagem_id is not null then
    if not exists (select 1 from rel_viagens where id = p_rel_viagem_id) then raise exception 'viagem não encontrada'; end if;
  elsif v_exp is null then
    raise exception 'diga para quem é a atualização';
  end if;

  insert into viagem_eventos (viagem_ref, expedicao_id, rel_viagem_id, passageiro_id, tipo, titulo, detalhe, dados, visivel_viajante, criado_por)
  values (case when p_passageiro_id is not null then 'exp:' || p_passageiro_id when p_rel_viagem_id is not null then 'rel:' || p_rel_viagem_id end,
          v_exp, p_rel_viagem_id, p_passageiro_id, coalesce(_viagem_txt(p_tipo), 'manual'),
          left(btrim(p_titulo), 300), left(_viagem_txt(p_detalhe), 4000),
          jsonb_strip_nulls(jsonb_build_object('grupo_id', v_grupo, 'manual', true)),
          coalesce(p_visivel, true), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.viagem_eventos_publicar(text, text, uuid, uuid, uuid, uuid, boolean, text) from public, anon;
grant execute on function public.viagem_eventos_publicar(text, text, uuid, uuid, uuid, uuid, boolean, text) to authenticated, service_role;

-- 7. Leitura do app (service_role) -------------------------------------------
-- p_ref: 'exp:<passageiro_id>' → eventos do passageiro + da turma dele + da
--         expedição inteira (respeitando a extensão que ele comprou).
--        'rel:<rel_viagem_id>' → eventos da viagem + das expedições dos
--         passageiros vinculados a ela (rel_expedicoes_vinculo).
-- Mais recentes primeiro, no máximo 200, só visivel_viajante.
create or replace function public.app_viagem_eventos(p_ref text, p_desde timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tipo text; v_id uuid; v_out jsonb;
  v_base text;               -- 'tipo:id' = a viagem (01/12 junção: a ref do personalizado pode vir 'rel:<viagem>:<cliente>', 0440)
  v_pax uuid[] := '{}';      -- passageiros (tabela passageiros) cobertos pela ref
  v_rel uuid := null;
begin
  if p_ref is null or p_ref !~ '^(exp:[0-9a-fA-F-]{36}|rel:[0-9a-fA-F-]{36}(:[0-9a-fA-F-]{36})?)$' then
    return jsonb_build_object('ok', false, 'erro', 'ref inválida');
  end if;
  p_ref := lower(p_ref);     -- "lido" fica por esta ref (por viajante); eventos vêm pela viagem (v_base)
  v_tipo := split_part(p_ref, ':', 1); v_id := split_part(p_ref, ':', 2)::uuid;
  v_base := v_tipo || ':' || v_id::text;

  if v_tipo = 'exp' then
    if not exists (select 1 from passageiros where id = v_id) then return jsonb_build_object('ok', false, 'erro', 'não encontrado'); end if;
    v_pax := array[v_id];
  else
    if not exists (select 1 from rel_viagens where id = v_id) then return jsonb_build_object('ok', false, 'erro', 'não encontrado'); end if;
    v_rel := v_id;
    select coalesce(array_agg(distinct x.passageiro_id), '{}') into v_pax
      from rel_expedicoes_vinculo x where x.viagem_id = v_id and x.passageiro_id is not null;
  end if;

  with pax as (
    select p.id, p.expedicao_id, p.grupo_id from passageiros p where p.id = any(v_pax)
  ), ev as (
    select distinct on (e.id) e.*
      from viagem_eventos e
     where e.visivel_viajante is not false
       and (p_desde is null or e.criado_em > p_desde)
       and (
            e.viagem_ref in (p_ref, v_base)
         or (v_rel is not null and e.rel_viagem_id = v_rel)
         or e.passageiro_id = any(v_pax)
         or exists (
              select 1 from pax
               where e.passageiro_id is null and e.rel_viagem_id is null and e.expedicao_id = pax.expedicao_id
                 and ((e.dados->>'grupo_id') is null or (e.dados->>'grupo_id') = pax.grupo_id::text)
                 and ((e.dados->>'extensao_id') is null
                      or exists (select 1 from passageiro_extensao pe where pe.passageiro_id = pax.id and pe.extensao_id::text = e.dados->>'extensao_id'))
                 and (coalesce(e.dados->>'apenas_sem_extensao', 'false') <> 'true'
                      or not exists (select 1 from passageiro_extensao pe where pe.passageiro_id = pax.id))
            )
       )
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', ev.id, 'tipo', ev.tipo, 'titulo', ev.titulo, 'detalhe', ev.detalhe, 'criado_em', ev.criado_em,
           'escopo', case when ev.passageiro_id is not null then 'passageiro' when ev.rel_viagem_id is not null then 'viagem'
                          when ev.dados->>'grupo_id' is not null then 'turma' else 'expedicao' end,
           'manual', ev.criado_por is not null or coalesce(ev.dados->>'manual', '') = 'true',
           'dados', coalesce(ev.dados, '{}') - array['por', 'chave', 'auto', 'manual', 'grupo_id', 'n'],
           'lido', exists (select 1 from viagem_eventos_lidos l where l.ref = p_ref and l.evento_id = ev.id)
         ) order by ev.criado_em desc), '[]')
    into v_out
    from (select * from ev order by criado_em desc limit 200) ev;

  return jsonb_build_object('ok', true, 'ref', p_ref, 'eventos', v_out,
    'nao_lidos', (select count(*) from jsonb_array_elements(v_out) x where not (x->>'lido')::boolean));
end $$;

create or replace function public.app_viagem_eventos_marcar_lidos(p_ref text, p_ids uuid[]) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_ref is null or p_ref !~ '^(exp:[0-9a-fA-F-]{36}|rel:[0-9a-fA-F-]{36}(:[0-9a-fA-F-]{36})?)$' then return 0; end if;
  p_ref := lower(p_ref);     -- 01/12 junção: lido é por viajante (ref do personalizado traz o cliente)
  insert into viagem_eventos_lidos (ref, evento_id)
  select p_ref, e.id from viagem_eventos e where e.id = any(coalesce(p_ids, '{}'))
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 01/12 (junção): a 0440 lê eventos em app_viagem() por um _app_eventos simples (sem
-- turma/extensão). Agora que a tabela existe, ele passa a usar a mesma regra do app.
create or replace function public._app_eventos(p_ref text, p_expedicao uuid, p_pax uuid, p_rel uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  r := public.app_viagem_eventos(p_ref, null);
  return case when coalesce((r->>'ok')::boolean, false) then coalesce(r->'eventos', '[]'::jsonb) else '[]'::jsonb end;
exception when others then
  return '[]'::jsonb;
end $$;
revoke all on function public._app_eventos(text, uuid, uuid, uuid) from public, anon, authenticated;

revoke all on function public.app_viagem_eventos(text, timestamptz) from public, anon, authenticated;
grant execute on function public.app_viagem_eventos(text, timestamptz) to service_role;
revoke all on function public.app_viagem_eventos_marcar_lidos(text, uuid[]) from public, anon, authenticated;
grant execute on function public.app_viagem_eventos_marcar_lidos(text, uuid[]) to service_role;

-- Internas: ninguém chama direto (os gatilhos rodam como dono).
revoke all on function public._viagem_evento_novo(uuid, uuid, uuid, uuid, text, text, text, jsonb, boolean) from public, anon, authenticated;
revoke all on function public._viagem_evento_itens(text, text, uuid, uuid, uuid, uuid, text, text, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._viagem_evento_mudanca(text, text[], text, uuid, uuid, uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public._viagem_evento_achar(text[], text, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public._viagem_trg_exp_voo() from public, anon, authenticated;
revoke all on function public._viagem_trg_rel_trecho() from public, anon, authenticated;
revoke all on function public._viagem_trg_pax_quarto() from public, anon, authenticated;
revoke all on function public._viagem_trg_requisito() from public, anon, authenticated;
revoke all on function public._viagem_trg_aviso_info() from public, anon, authenticated;
revoke all on function public._viagem_trg_roteiro() from public, anon, authenticated;
revoke all on function public._viagem_trg_datas() from public, anon, authenticated;

notify pgrst, 'reload schema';
