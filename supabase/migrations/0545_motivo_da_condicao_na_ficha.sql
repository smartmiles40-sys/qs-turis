-- 0545 · 23/12/2026 — O motivo da condição de preço vai pra ficha da pessoa
--
-- Desde 22/12 o Subir venda EXIGE o motivo quando o valor de alguém sai da tabela
-- ("desconto de indicação", "cortesia acordada"…). O texto é digitado por pessoa,
-- fica guardado no rascunho e no json do item — mas NÃO chegava em
-- passageiros.condicao_obs: a venda_subir nem recebia o campo.
--
-- Resultado: quem abria a ficha depois lia só "Fechamento em call" (o rótulo fixo
-- da condição especial) ou nada, e o motivo escrito com cuidado pelo Operacional
-- sumia da vista de quem precisa dele (Expedições › Valores, revisão da venda).
--
-- Aqui a venda_subir passa a usar o motivo da PESSOA quando ele vem, tanto ao criar
-- a ficha quanto ao atualizar. Sem motivo, nada muda: vale a condição especial da
-- venda inteira e, por último, o rótulo "Fechamento em call" (que o
-- _exp_trg_pax_valores exige quando a condição é especial).
--
-- Ordem das regras (a primeira que serve ganha):
--   1. pessoa que já estava na expedição antes da venda  → não mexe (0437)
--   2. motivo escrito pra ESTA pessoa                    → é o que vai pra ficha  ← novo
--   3. condição especial da venda inteira                → o texto da venda
--   4. condição de preço "especial" da pessoa            → "Fechamento em call"
--
-- Front: src/venda/api.ts passa a mandar condicao_obs em cada viajante.

do $$
declare
  v_def text := pg_get_functiondef('public.venda_subir'::regproc);
  v_old text := $q$when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') when vj ->> 'condicao' = 'especial' then 'Fechamento em call' end$q$;
  v_new text := $q$when nullif(btrim(coalesce(vj ->> 'condicao_obs', '')), '') is not null then btrim(vj ->> 'condicao_obs') when v_cesp then coalesce(nullif(btrim(coalesce(v_cobs, '')), ''), 'Condição especial — ver a venda') when vj ->> 'condicao' = 'especial' then 'Fechamento em call' end$q$;
begin
  if position($q$vj ->> 'condicao_obs'$q$ in v_def) > 0 then return; end if;   -- já aplicada
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 2 then
    raise exception '0545: esperava 2 descrições de condição na venda_subir (criar e atualizar a ficha)';
  end if;
  execute replace(v_def, v_old, v_new);
end $$;
