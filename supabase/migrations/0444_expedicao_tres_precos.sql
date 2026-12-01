-- 0444 (aplicada como 0439_expedicao_tres_precos + 0439b + 0439c) — Três preços por expedição, definidos pelo Operacional (Bruno, 01/12/2026):
--   "Preço padrão · Preço de fechamento em call (condição especial) · Preço sem aéreo.
--    Temos que colocar para o operacional conseguir precificar todos esses valores,
--    assim já bloqueando dos closers colocarem valores diferentes do que é ofertado."
--
--   padrão            → expedicoes.preco_venda_brl      (condicao_pagamento 'padrao')
--   fechamento em call → expedicoes.preco_call_brl  NOVO (condicao_pagamento 'especial')
--   sem aéreo         → expedicoes.preco_sem_aereo_brl  (condicao_pagamento 'sem_aereo')
--
-- Trava no BANCO (não só na tela): passageiro de uma venda do QS (venda_id) gravado por
-- quem NÃO é do Operacional/gestão tem que ter exatamente o preço da condição dele. O
-- Operacional e a gestão seguem livres pra ajustar. Bitrix/cron (sem usuário) não passam aqui.

alter table expedicoes add column if not exists preco_call_brl numeric(12,2);
comment on column expedicoes.preco_call_brl is 'Preço por pessoa de fechamento em call (condição especial). Definido pelo Operacional.';

-- Lista de vagas da venda: agora com os 3 preços (o closer não lê expedicoes direto).
drop function if exists public.exp_vagas_para_venda(uuid);
create function public.exp_vagas_para_venda(p_venda uuid default null::uuid)
 returns table(id uuid, codigo text, nome text, destino text, data_embarque date, data_retorno date, status text,
               preco_venda_brl numeric, preco_sem_aereo_brl numeric, preco_call_brl numeric,
               pax_planejados integer, ocupados integer, vagas integer, na_fila integer, desta_venda integer, grupos jsonb)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  if not exists (select 1 from qs_users u where u.id = auth.uid() and u.is_active) then
    raise exception 'sem-permissao';
  end if;
  return query
    select e.id, e.codigo, e.nome, e.destino, e.data_embarque, e.data_retorno, e.status::text,
           e.preco_venda_brl, e.preco_sem_aereo_brl, e.preco_call_brl,
           coalesce(e.pax_planejados, 0), o.n, greatest(coalesce(e.pax_planejados, 0) - o.n, 0),
           f.n,
           case when p_venda is null then 0 else
             (select count(*)::int from passageiros p
               where p.expedicao_id = e.id and p.venda_id = p_venda and p.tipo = 'Pagante'
                 and p.status_reserva in ('Pré-reserva','Confirmado'))
             + exp_ocupados_na_fila(e.id, p_venda) end,
           coalesce((select jsonb_agg(jsonb_build_object(
                        'id', g.id, 'nome', g.nome,
                        'data_embarque', g.data_embarque, 'data_retorno', g.data_retorno,
                        'pax_planejados', g.pax_planejados,
                        'ocupados', (select count(*)::int from passageiros p2
                                      where p2.expedicao_id = e.id and p2.grupo_id = g.id and p2.tipo = 'Pagante'
                                        and p2.status_reserva in ('Pré-reserva','Confirmado')))
                      order by g.ordem, g.nome)
                       from grupos_expedicao g where g.expedicao_id = e.id), '[]'::jsonb)
      from expedicoes e
      cross join lateral (select exp_ocupados(e.id) as n) o
      cross join lateral (select exp_ocupados_na_fila(e.id, null) as n) f
     where coalesce(e.tipo, 'expedicao') = 'expedicao'
       and e.status::text in ('Planejamento','Vendas Abertas','Em andamento')
       and (e.data_embarque is null or e.data_embarque >= (now() at time zone 'America/Sao_Paulo')::date)
     order by e.data_embarque nulls last, e.codigo;
end;
$function$;
revoke all on function public.exp_vagas_para_venda(uuid) from public, anon;
grant execute on function public.exp_vagas_para_venda(uuid) to authenticated;

-- venda_subir: a condição escolhida por pessoa na tela (vj.condicao) manda; sem ela, a regra antiga.
do $$
declare
  v_def text := pg_get_functiondef('public.venda_subir'::regproc);
  v_old text := $q$when v_cesp then 'especial'$q$;
  v_new text := $q$when vj ->> 'condicao' in ('padrao','especial','sem_aereo') then vj ->> 'condicao' when v_cesp then 'especial'$q$;
begin
  if position($q$vj ->> 'condicao' in ('padrao'$q$ in v_def) > 0 then return; end if;  -- já aplicada
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 2 then
    raise exception '0439: esperava 2 regras de condição na venda_subir';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- A trava.
create or replace function public._pax_preco_da_tabela()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  e record;
  v_tab numeric;
  v_nome text;
begin
  if new.venda_id is null or new.tipo <> 'Pagante' or new.status_reserva = 'Cancelado' then return new; end if;
  if auth.uid() is null then return new; end if;                       -- cron/Bitrix/service
  if ops_tem_acesso() or qs_is_manager() then return new; end if;      -- quem precifica
  if tg_op = 'UPDATE' and new.valor_contratado_brl is not distinct from old.valor_contratado_brl
     and new.condicao_pagamento is not distinct from old.condicao_pagamento then return new; end if;
  select x.nome, x.preco_venda_brl, x.preco_call_brl, x.preco_sem_aereo_brl into e from expedicoes x where x.id = new.expedicao_id;
  if not found then return new; end if;
  if coalesce(e.preco_venda_brl, 0) <= 0 and coalesce(e.preco_call_brl, 0) <= 0 and coalesce(e.preco_sem_aereo_brl, 0) <= 0 then
    raise exception 'O Operacional ainda não precificou a expedição %. Peça pra cadastrar os preços (padrão, fechamento em call e sem aéreo) antes de vender.', e.nome;
  end if;
  v_tab := case coalesce(new.condicao_pagamento::text, 'padrao')
             when 'especial' then e.preco_call_brl
             when 'sem_aereo' then e.preco_sem_aereo_brl
             else e.preco_venda_brl end;
  v_nome := case coalesce(new.condicao_pagamento::text, 'padrao')
              when 'especial' then 'fechamento em call' when 'sem_aereo' then 'sem aéreo' else 'padrão' end;
  if coalesce(v_tab, 0) <= 0 then
    raise exception 'A expedição % não tem preço % cadastrado. Escolha outro preço ou peça pro Operacional cadastrar.', e.nome, v_nome;
  end if;
  if abs(coalesce(new.valor_contratado_brl, 0) - v_tab) > 0.009 then
    raise exception 'Valor de % fora da tabela: o preço % de % é R$ %. Só o Operacional ajusta valor diferente.',
      coalesce(new.nome_completo, 'passageiro'), v_nome, e.nome, to_char(v_tab, 'FM999G999G990D00');
  end if;
  return new;
end;
$function$;

drop trigger if exists zz_pax_preco_da_tabela on passageiros;
create trigger zz_pax_preco_da_tabela
  before insert or update of valor_contratado_brl, condicao_pagamento, venda_id, status_reserva on passageiros
  for each row execute function public._pax_preco_da_tabela();

-- Fechamento em call escolhido por pessoa (sem a condição especial da venda inteira):
-- a descrição da condição (exigida pelo _exp_trg_pax_valores) vira "Fechamento em call".
do $$
declare
  v_def text := pg_get_functiondef('public.venda_subir'::regproc);
  v_old text := $q$when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') end$q$;
  v_new text := $q$when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') when vj ->> 'condicao' = 'especial' then 'Fechamento em call' end$q$;
begin
  if position('Fechamento em call' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 2 then
    raise exception '0439: esperava 2 descrições de condição na venda_subir';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

-- ExpedAmigo (só o Operacional define): a venda repassa a condição sem trocar, e a trava
-- recusa quando alguém de fora do Ops tenta colocar (linha que já estava assim passa).
do $$
declare
  v_def text := pg_get_functiondef('public.venda_subir'::regproc);
  v_old text := $q$vj ->> 'condicao' in ('padrao','especial','sem_aereo') then$q$;
  v_new text := $q$vj ->> 'condicao' in ('padrao','especial','sem_aereo','expedamigo') then$q$;
begin
  if position(v_new in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 2 then
    raise exception '0439: esperava 2 condições por pessoa na venda_subir';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;

do $$
declare v_def text := pg_get_functiondef('public._pax_preco_da_tabela'::regproc);
begin
  if position('ExpedAmigo' in v_def) > 0 then return; end if;
  execute replace(v_def,
    $q$  v_tab := case coalesce(new.condicao_pagamento::text, 'padrao')$q$,
    $q$  if new.condicao_pagamento::text = 'expedamigo' then
    raise exception 'ExpedAmigo só o Operacional define. Escolha preço padrão, fechamento em call ou sem aéreo.';
  end if;
  v_tab := case coalesce(new.condicao_pagamento::text, 'padrao')$q$);
end $$;
