-- 0530_passaporte_nao_trava_venda.sql
-- -----------------------------------------------------------------------------
-- LANÇAR VENDA NÃO EXIGE MAIS O PASSAPORTE (16/12/2026).
--   A 0435 travava a venda_consolidar em viagem internacional sem passaporte e
--   validade. Quem coleta o passaporte é o Relacionamento, depois da venda: a
--   tela da viagem no Rel já avisa quem está sem, sem validade ou vencido.
--
-- O que muda: só sai esse bloco da venda_consolidar. CPF, nascimento, contato,
-- valor, vaga e pagamento continuam travando. Nenhum dado é apagado.
--
-- Rodar inteiro no SQL Editor. Pode rodar de novo. Se a função tiver mudado,
-- para com "[0530] … revisar à mão" e NADA é gravado.
-- Desfazer: repor o bloco "if v_inter then … end if;" da 0435.
-- -----------------------------------------------------------------------------
do $$
declare
  def  text := replace(pg_get_functiondef('public.venda_consolidar(uuid)'::regprocedure), chr(13), '');
  novo text;
begin
  if def not like '%falta o passaporte (viagem internacional)%' then
    raise notice '[0530] o passaporte já não trava a venda: nada a fazer';
    return;
  end if;
  novo := replace(def, replace($q$
    if v_inter then
      if nullif(trim(coalesce(r.passaporte, '')), '') is null then f := f || (v_nome || ': falta o passaporte (viagem internacional)');
      elsif r.passaporte_validade is null then f := f || (v_nome || ': falta a validade do passaporte');
      elsif r.passaporte_validade < v_hoje then f := f || (v_nome || ': passaporte vencido');
      end if;
    end if;$q$, chr(13), ''), '');
  if novo = def or novo like '%falta o passaporte%' or novo like '%passaporte vencido%' then
    raise exception '[0530] venda_consolidar mudou — revisar à mão';
  end if;
  execute novo;
end $$;

-- Conferência: tem que dar "false".
select pg_get_functiondef('public.venda_consolidar(uuid)'::regprocedure) like '%falta o passaporte%' as passaporte_ainda_trava;
