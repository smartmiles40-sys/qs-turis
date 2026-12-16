-- 0529 — Quarto preço da expedição: SEM AÉREO + fechamento em CALL (16/12/2026).
-- Quem vai sem aéreo e fecha em call tem os dois descontos, e a venda só deixava escolher um.
--   sem aéreo + call → expedicoes.preco_sem_aereo_call_brl (condicao_pagamento 'sem_aereo_call')
-- O valor é do Operacional, como os outros três (0444). Pode rodar duas vezes.

begin;

alter table public.expedicoes add column if not exists preco_sem_aereo_call_brl numeric(12,2);
comment on column public.expedicoes.preco_sem_aereo_call_brl is 'Preço por pessoa SEM aéreo de quem fecha em call. Definido pelo Operacional. 0529.';

alter table public.passageiros drop constraint if exists passageiros_condicao_pagamento_chk;
alter table public.passageiros add constraint passageiros_condicao_pagamento_chk
  check (condicao_pagamento in ('padrao', 'sem_aereo', 'sem_aereo_call', 'expedamigo', 'especial'));

-- Parte da versão que está no ar. Se ela mudou e o trecho não bate, para tudo e nada é gravado.
create or replace function pg_temp.trocar(p_def text, p_de text, p_para text, p_vezes int) returns text language plpgsql as $f$
begin
  if (length(p_def) - length(replace(p_def, p_de, ''))) / length(p_de) <> p_vezes then
    raise exception '0529: trecho não encontrado como esperado: %', left(p_de, 80);
  end if;
  return replace(p_def, p_de, p_para);
end $f$;

-- Lista de expedições da venda: devolve também o preço novo.
do $$
declare v text := pg_get_functiondef('public.exp_vagas_para_venda(uuid)'::regprocedure);
begin
  if position('preco_sem_aereo_call_brl' in v) > 0 then return; end if;
  v := pg_temp.trocar(v, 'preco_call_brl numeric,', 'preco_call_brl numeric, preco_sem_aereo_call_brl numeric,', 1);
  v := pg_temp.trocar(v, 'e.preco_call_brl,', 'e.preco_call_brl, e.preco_sem_aereo_call_brl,', 1);
  drop function public.exp_vagas_para_venda(uuid);
  execute v;
end $$;
revoke all on function public.exp_vagas_para_venda(uuid) from public, anon;
grant execute on function public.exp_vagas_para_venda(uuid) to authenticated;

-- Subir a venda: aceita a condição nova por pessoa.
do $$
declare v text := pg_get_functiondef('public.venda_subir'::regproc);
begin
  if position('sem_aereo_call' in v) > 0 then return; end if;
  execute pg_temp.trocar(v, $q$in ('padrao','especial','sem_aereo','expedamigo')$q$, $q$in ('padrao','especial','sem_aereo','sem_aereo_call','expedamigo')$q$, 2);
end $$;

-- A trava de preço: confere o valor da condição nova.
do $$
declare v text := pg_get_functiondef('public._pax_preco_da_tabela'::regproc);
begin
  if position('sem_aereo_call' in v) > 0 then return; end if;
  v := pg_temp.trocar(v, 'x.preco_sem_aereo_brl into e', 'x.preco_sem_aereo_brl, x.preco_sem_aereo_call_brl into e', 1);
  v := pg_temp.trocar(v, 'and coalesce(e.preco_sem_aereo_brl, 0) <= 0 then', 'and coalesce(e.preco_sem_aereo_brl, 0) <= 0 and coalesce(e.preco_sem_aereo_call_brl, 0) <= 0 then', 1);
  v := pg_temp.trocar(v, $q$when 'sem_aereo' then e.preco_sem_aereo_brl$q$, $q$when 'sem_aereo' then e.preco_sem_aereo_brl when 'sem_aereo_call' then e.preco_sem_aereo_call_brl$q$, 1);
  v := pg_temp.trocar(v, $q$when 'sem_aereo' then 'sem aéreo'$q$, $q$when 'sem_aereo' then 'sem aéreo' when 'sem_aereo_call' then 'sem aéreo + call'$q$, 1);
  execute v;
end $$;

commit;

notify pgrst, 'reload schema';
