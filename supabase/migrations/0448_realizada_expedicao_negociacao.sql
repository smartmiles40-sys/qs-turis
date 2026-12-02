-- 0448 — Reunião realizada: EXPEDIÇÃO → Em negociação; o resto (pacote…) → Em cotação
-- -----------------------------------------------------------------------------
-- 02/12 (Bruno): "Reunião realizada depende, pq se for expedição é em negociação
-- e em cotação o que é pacote". Até aqui o gatilho do banco mandava TODA reunião
-- realizada pra 'em_cotacao', enquanto o desfecho no Bitrix mandava o card pra
-- "Em Negociação" — e o espelho do closer puxava de volta pra "Em cotação" em
-- até 10 min. Agora as duas pontas usam a mesma regra (api/_etapaRealizada.js):
--   o "Tipo de venda" que o closer marcou no desfecho manda (69 = Expedições);
--   sem ele, é expedição se produto = 'expedicao' OU tem expedicao_id (0450, 02/12).
--
-- REPLACE na definição VIGENTE de qs_meetings_cria_negocio, com conferência.
-- -----------------------------------------------------------------------------
do $mig$
declare
  d text; d2 text;
  procura text[] := array[
    $a$when new.status = 'realizada' then 'em_cotacao'$a$,
    $a$case alvo when 'em_cotacao' then 'Reunião realizada — o cartão entrou no pipeline.'$a$,
    $a$when 'em_cotacao' then 'Reunião realizada.'$a$
  ];
  troca text[] := array[
    $a$when new.status = 'realizada' and (case when nullif(trim(new.venda_tipo), '') is not null then trim(new.venda_tipo) = '69'
                                     else (new.produto::text = 'expedicao' or new.expedicao_id is not null) end) then 'em_negociacao'
    when new.status = 'realizada' then 'em_cotacao'$a$,
    $a$case alvo when 'em_cotacao' then 'Reunião realizada — o cartão entrou no pipeline.'
                        when 'em_negociacao' then 'Reunião de expedição realizada — o cartão entrou no pipeline em Em negociação.'$a$,
    $a$when 'em_cotacao' then 'Reunião realizada.'
      when 'em_negociacao' then 'Reunião de expedição realizada.'$a$
  ];
  i int;
begin
  d := pg_get_functiondef('public.qs_meetings_cria_negocio()'::regprocedure);
  for i in 1 .. array_length(procura, 1) loop
    d2 := replace(d, procura[i], troca[i]);
    if d2 = d then raise exception '0448: trecho % não achado em qs_meetings_cria_negocio', i; end if;
    d := d2;
  end loop;
  execute d;
end $mig$;
