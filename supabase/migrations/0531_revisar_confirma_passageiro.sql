-- 0531_revisar_confirma_passageiro.sql (renumerada de 0516: o nº 0516 já era de outra migration na main)
-- -----------------------------------------------------------------------------
-- A REVISÃO DO OPERACIONAL CONFIRMA OS PASSAGEIROS DA VENDA (15/12/2026, Bruno).
--
-- Antes: a venda do QS reservava a vaga e criava o passageiro como "Vaga reservada"
-- (Pré-reserva). A vaga já ficava presa (lotação conta Pré-reserva, 0368), mas a
-- pessoa só virava "Confirmado" na mão (ou quando a expedição era concluída) — então
-- não contava no card de "vendidos" (que soma só Confirmado, src/expedicoes/lib/agregados.ts).
--
-- Agora: quando o Operacional marca "Revisado" em Ops › Vendas novas › Para revisar,
-- os passageiros daquela venda que estão em Pré-reserva viram Confirmado — e passam a
-- contar no card. A revisão vira o passo que confirma. A vaga continua presa o tempo
-- todo; a pessoa continua aparecendo na expedição como "Vaga reservada" até a revisão.
--
-- Desfazer a revisão NÃO volta pra Pré-reserva: confirmar é um caminho só de ida (se
-- precisar, o Operacional muda o status na mão no painel de passageiros) — assim um
-- "desfazer" não rebaixa alguém que já estava legitimamente confirmado por outra via.
--
-- Só muda venda_marcar_revisada (0329). Reaplicar a versão anterior = desfazer.
-- -----------------------------------------------------------------------------

create or replace function public.venda_marcar_revisada(p_venda uuid, p_obs text default null, p_desfazer boolean default false)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not (ops_tem_acesso() or qs_is_manager()) then raise exception 'sem-permissao'; end if;
  if p_desfazer then
    update qs_vendas set revisado_em = null, revisado_por = null, revisao_obs = null where id = p_venda;
    if not found then raise exception 'venda-nao-encontrada'; end if;
    -- 0516: desfazer a revisão não mexe no status do passageiro (confirmar é só de ida).
  else
    update qs_vendas set revisado_em = now(), revisado_por = auth.uid(),
           revisao_obs = nullif(trim(coalesce(p_obs, '')), '') where id = p_venda;
    if not found then raise exception 'venda-nao-encontrada'; end if;
    -- 0516: revisar confirma os passageiros desta venda (Vaga reservada → Confirmado).
    -- Líder não tem venda_id, então fica de fora; Cancelado também (só pega Pré-reserva).
    update passageiros
       set status_reserva = 'Confirmado'::status_reserva
     where venda_id = p_venda and status_reserva = 'Pré-reserva'::status_reserva;
  end if;
end $function$;
