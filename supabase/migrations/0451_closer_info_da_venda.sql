-- 0451 — "Informações da venda" no cartão do closer (02/12)
-- -----------------------------------------------------------------------------
-- Bruno: "colocar para os closers colocarem informações da venda, de uma forma
-- rápida e fácil, assim como: quantidade de pax, valor da venda (caso seja
-- pacote, aéreo e etc) sem ter que fechar a venda, algo para ir atualizando
-- conforme eles forem tendo as informações daquele cliente".
--
--   • qs_closer_negocios.previa (jsonb): adultos, criancas, bebes, destino,
--     ida, volta, obs. NÃO é a ficha de fechamento (essa só nasce ao fechar);
--     a ficha já abre preenchida com isto.
--   • valor e tipo continuam em valor_previsto / tipo_venda (0450) — são eles
--     que vão pro Bitrix (o gatilho da 0450 marca o cartão pendente).
--   • closer_negocio_previa(): salva aos poucos (o campo que veio, o resto
--     fica). A tela salva sozinha enquanto o closer digita, então o histórico
--     ganha no máximo UMA linha "Informações da venda atualizadas" a cada 30 min.
-- -----------------------------------------------------------------------------
alter table public.qs_closer_negocios add column if not exists previa jsonb not null default '{}'::jsonb;

create or replace function public.closer_negocio_previa(p_id uuid, p_previa jsonb, p_valor jsonb default null, p_tipo jsonb default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  n qs_closer_negocios;
  v_limpo jsonb := '{}'::jsonb;
  k text;
  v_tipo text;
begin
  select * into n from qs_closer_negocios where id = p_id for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;

  -- Só as chaves conhecidas; vazio apaga a chave.
  foreach k in array array['adultos','criancas','bebes','destino','ida','volta','obs'] loop
    if p_previa ? k then
      if k in ('adultos','criancas','bebes') then
        v_limpo := v_limpo || jsonb_build_object(k, greatest(0, least(99, coalesce(nullif(regexp_replace(p_previa ->> k, '\D', '', 'g'), '')::int, 0))));
      elsif k in ('ida','volta') then
        v_limpo := v_limpo || jsonb_build_object(k, case when (p_previa ->> k) ~ '^\d{4}-\d{2}-\d{2}$' then p_previa ->> k end);
      else
        v_limpo := v_limpo || jsonb_build_object(k, nullif(left(trim(coalesce(p_previa ->> k, '')), case when k = 'obs' then 2000 else 200 end), ''));
      end if;
    end if;
  end loop;

  v_tipo := nullif(regexp_replace(coalesce(p_tipo #>> '{}', ''), '\D', '', 'g'), '');
  update qs_closer_negocios set
    previa = jsonb_strip_nulls(coalesce(previa, '{}'::jsonb) || v_limpo),
    valor_previsto = case when p_valor is not null then nullif(p_valor #>> '{}', '')::numeric else valor_previsto end,
    tipo_venda     = case when p_tipo  is not null then v_tipo else tipo_venda end
   where id = p_id;

  if not exists (select 1 from qs_closer_negocio_eventos e
                  where e.negocio_id = p_id and e.tipo = 'editado' and e.texto = 'Informações da venda atualizadas.'
                    and e.criado_em > now() - interval '30 minutes') then
    insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
    values (p_id, 'editado', 'Informações da venda atualizadas.', auth.uid());
  end if;
end;
$$;
revoke all on function public.closer_negocio_previa(uuid, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.closer_negocio_previa(uuid, jsonb, jsonb, jsonb) to authenticated;
