-- docs/ops-recuperar-ensaio.sql (01/12/2026) — ENSAIO da 0439 sem gravar nada.
-- -----------------------------------------------------------------------------
-- Como usar (SQL Editor do QS, projeto eabfjomrnucymduqnbci):
--   cole a 0439 INTEIRA e, logo abaixo, este bloco, e rode TUDO NUMA EXECUÇÃO SÓ
--   (sem BEGIN/COMMIT). O bloco termina com um erro proposital "ENSAIO (nada foi
--   gravado) …" — o erro desfaz a execução inteira (tabela, funções, colunas e os
--   testes abaixo). A mensagem do erro traz os resultados.
--
-- Rodado em 01/12 por um agente, tudo dentro de UM bloco DO (os CREATE da 0439 via
-- execute, sem as 2 linhas "alter table … add column" e sem os 2 "update
-- exp_espelho_estado", pra não pegar trava em passageiros). Conferido depois: a tabela,
-- as funções e o ops_config 'exp_recuperar' NÃO existem e o quarto continua "9". Resultado:
--   r1 (antigo quer "Em andamento" numa expedição que o QS concluiu depois do corte)
--      → aplicadas 0, conflitos 1 (campo status registrado)
--   r2 (antigo e QS com o mesmo status)      → aplicadas 0, convergentes 1
--   r3 (quarto renumerado só no antigo)       → aplicadas 1, conflitos 0
--   r4 (quarto apagado no antigo, QS intacto) → apagadas 1
--   r5 (antigo apagou expedição que o QS mexeu depois do corte) → apagadas 0, conflitos 1
--   decidir 'qs' no conflito de r1            → marcado, nada muda na expedição
-- -----------------------------------------------------------------------------
do $$
declare
  v_corte timestamptz := (select (valor ->> 'corte')::timestamptz from ops_config where chave = 'exp_recuperar');
  r1 jsonb; r2 jsonb; r3 jsonb; r4 jsonb; r5 jsonb; c jsonb; v_exp text; v_num text;
begin
  -- 1. CONFLITO: o QS concluiu a expedição em 29/11 (depois do corte); o "antigo" quer outro status
  r1 := exp_recuperar_aplicar('expedicoes',
    '[{"id":"f50ba508-de2c-4026-8647-b2b2decdcc2e","status":"Em andamento","updated_at":"2026-11-29T03:00:36.042312+00:00"}]',
    array['id', 'status', 'updated_at'], v_corte);
  -- 2. CONVERGENTE: os dois lados chegaram em "Concluída"
  r2 := exp_recuperar_aplicar('expedicoes',
    '[{"id":"f50ba508-de2c-4026-8647-b2b2decdcc2e","status":"Concluída","updated_at":"2026-11-29T03:00:36.042312+00:00"}]',
    array['id', 'status', 'updated_at'], v_corte);
  -- 3. SEGURO: quarto renumerado só no antigo (QS sem mexer desde 26/09)
  r3 := exp_recuperar_aplicar('quartos',
    '[{"id":"e33a64b2-640f-4f3b-adac-addcdd40f41d","numero":"8","updated_at":"2026-11-30T16:31:22.317179+00:00"}]',
    array['id', 'numero', 'updated_at'], v_corte);
  -- 4. APAGADO NO ANTIGO, QS intacto → apaga
  r4 := exp_recuperar_apagar('quartos', array['348b4889-30f7-44f1-bb1d-1ba7b3ee97a4'], v_corte);
  -- 5. APAGADO NO ANTIGO, mas o QS mexeu depois do corte → NÃO apaga, registra
  r5 := exp_recuperar_apagar('expedicoes', array['f50ba508-de2c-4026-8647-b2b2decdcc2e'], v_corte);
  -- 6. decisão "fica o QS" no conflito do passo 1
  perform exp_recuperar_decidir(
    (select id from exp_recuperar_conflitos where tabela = 'expedicoes' and campo = 'status' and decidido_em is null),
    'qs', 'ensaio');

  select jsonb_agg(jsonb_build_object('tabela', tabela, 'campo', campo, 'tipo', tipo,
           'antigo', valor_antigo, 'qs', case when campo = '*' then null else valor_qs end, 'decisao', decisao))
    into c from exp_recuperar_conflitos;
  select status::text into v_exp from expedicoes where id = 'f50ba508-de2c-4026-8647-b2b2decdcc2e';
  select numero into v_num from quartos where id = 'e33a64b2-640f-4f3b-adac-addcdd40f41d';
  raise exception 'ENSAIO (nada foi gravado) r1=% | r2=% | r3=% | r4=% | r5=% | conflitos=% | expedicao.status=% | quarto.numero=%',
    r1, r2, r3, r4, r5, c, v_exp, v_num;
end $$;
