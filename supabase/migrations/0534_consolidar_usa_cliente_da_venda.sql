-- 0534_consolidar_usa_cliente_da_venda.sql — 17/12/2026
-- -----------------------------------------------------------------------------
-- "Não deu pra consolidar: … rel_clientes_email_check"
--   Ao lançar, closer_consolidar procurava a ficha pelo telefone/e-mail do LEAD e,
--   sem achar, criava outra com o e-mail do lead sem conferir. E-mail mal escrito
--   no lead travava a venda (e, quando passava, podia nascer ficha repetida).
-- Agora: 1) usa a ficha do cliente que já está na VENDA;
--        2) se ainda precisar criar, e-mail/telefone inválido do lead fica vazio.
-- Nenhum dado é alterado. Pode rodar de novo. Se a função tiver mudado, para com
-- "[0534] … revisar à mão" e nada é gravado.
-- -----------------------------------------------------------------------------
begin;
do $mig$
declare
  d text := replace(pg_get_functiondef('public.closer_consolidar(uuid, jsonb)'::regprocedure), E'\r', '');
  trocas text[] := array[
    $a$  if v_fone <> '' then$a$,
    $b$  -- 0534: a ficha é a do cliente da venda; o lead só serve quando a venda não tem cliente
  select c.id into v_cliente from qs_vendas q join rel_clientes c on c.id = q.cliente_id
   where q.id = nullif(p_ficha ->> 'venda_id', '')::uuid and q.negocio_id = n.id and c.mesclado_em_id is null;
  if v_cliente is null and v_fone <> '' then$b$,
    $a$    values (v_nome, nullif(v_fone, ''), nullif(trim(l.email), ''), auth.uid())$a$,
    $b$    values (v_nome, cad_tel(l.phone), cad_email(l.email), auth.uid())$b$];
  i int;
begin
  if position('0534:' in d) > 0 then return; end if;
  for i in 1..2 loop
    if (length(d) - length(replace(d, trocas[2*i-1], ''))) <> length(trocas[2*i-1]) then
      raise exception '[0534] closer_consolidar mudou (trecho %) — revisar à mão', i;
    end if;
    d := replace(d, trocas[2*i-1], trocas[2*i]);
  end loop;
  execute d;
end $mig$;
commit;
select position('0534:' in pg_get_functiondef('public.closer_consolidar(uuid, jsonb)'::regprocedure)) > 0 as ok;
