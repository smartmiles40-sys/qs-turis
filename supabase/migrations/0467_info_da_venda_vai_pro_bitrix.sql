-- 0467 — "INFORMAÇÕES DA VENDA" DO CARTÃO DO CLOSER → BITRIX (03/12, Bruno)
--
-- Até a 0451 só tipo e valor (forecast, 0450) subiam pro card do Bitrix. Agora
-- pax, destino e datas de ida/volta (qs_closer_negocios.previa) também sobem,
-- pelo MESMO caminho: mudou → cartão 'pendente' → cron api/closer.js?acao=cron-bitrix
-- (planejarEspelho em api/_closerBitrixPlano.js monta os campos:
--   Quantidade de passageiros UF_CRM_1756146545056 · Destino UF_CRM_1746633298495 ·
--   Data de Ida UF_CRM_1746633380991 · Data de Volta UF_CRM_1746633410333).
-- A observação (obs) é só do QS: mudar só ela não marca pendente.

create or replace function public.qs_closer_negocios_forecast_pendente()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if (new.valor_previsto is distinct from old.valor_previsto
      or new.tipo_venda is distinct from old.tipo_venda
      -- 0467: informações da venda (sem a obs) também vão pro Bitrix.
      or (coalesce(new.previa, '{}'::jsonb) - 'obs') is distinct from (coalesce(old.previa, '{}'::jsonb) - 'obs'))
     and new.arquivado_em is null and new.bitrix_status in ('ok', 'erro') then
    new.bitrix_status := 'pendente';
    new.bitrix_erro := null;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_qs_closer_negocios_forecast on public.qs_closer_negocios;
create trigger trg_qs_closer_negocios_forecast
  before update of valor_previsto, tipo_venda, previa on public.qs_closer_negocios
  for each row execute function public.qs_closer_negocios_forecast_pendente();
