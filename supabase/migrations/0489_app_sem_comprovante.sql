-- 0489_app_sem_comprovante.sql
-- -----------------------------------------------------------------------------
-- 03/12/2026 (Bruno: "o app não mostra valores"). app_viagem listava em
-- `documentos` os rel_documentos do tipo 'comprovante' (comprovantes de pagamento
-- vindos do Bitrix), que podem mostrar valor. Tira esse tipo das DUAS leituras de
-- rel_documentos do app_viagem (expedição/pacote de grupo e pacote personalizado).
-- Feito por REPLACE na definição VIGENTE, conferindo que trocou exatamente 2 vezes.
-- -----------------------------------------------------------------------------
do $$
declare
  d text;
  antes constant text := 'coalesce(d.status, '''') <> ''recusado''';
  depois constant text := 'coalesce(d.status, '''') <> ''recusado'' and d.tipo <> ''comprovante''';
  n int;
begin
  d := pg_get_functiondef('public.app_viagem(text)'::regprocedure);
  if position(depois in d) > 0 then
    raise notice '0489: app_viagem já sem comprovante, nada a fazer';
    return;
  end if;
  n := (length(d) - length(replace(d, antes, ''))) / length(antes);
  if n <> 2 then
    raise exception '0489: esperava 2 leituras de rel_documentos em app_viagem, achei %', n;
  end if;
  execute replace(d, antes, depois);
end $$;
