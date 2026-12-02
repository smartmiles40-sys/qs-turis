-- 0447 — Rel/Ops consolidam e cancelam a venda que ELES subiram num cartão do closer
-- -----------------------------------------------------------------------------
-- 02/12 (Bruno: "o pessoal vai começar a subir vendas agora"). Auditoria achou:
-- a venda_subir (0437) deixa Rel/Ops ligarem a venda a um cartão do closer e
-- reservar, mas venda_consolidar / venda_cancelar / closer_consolidar exigiam
-- closer_pode_mexer (só o closer dono ou a gestão) → "sem-permissao" e a venda
-- ficava presa em "reservada".
--
-- Agora: com cartão, passa quem pode mexer no cartão OU (a venda nasceu no
-- Rel/Ops — qs_vendas.origem in ('rel','ops') — e o usuário tem acesso ao
-- Rel/Ops). O closer_consolidar (chamado por dentro do venda_consolidar) aceita
-- a liberação via GUC local `qs.venda_libera_negocio` = id do cartão, que só o
-- venda_consolidar liga, dentro da mesma transação.
--
-- Feito por REPLACE na definição VIGENTE (pg_get_functiondef), com conferência:
-- se a linha esperada não existir, a migration falha em vez de passar calada.
-- -----------------------------------------------------------------------------
do $mig$
declare
  d text; d2 text;
  velho text := 'if not closer_pode_mexer(n.closer_id) then raise exception ''sem-permissao''; end if;';
  novo_venda text := 'if not (closer_pode_mexer(n.closer_id)
          or (exists (select 1 from qs_vendas x where x.id = p_venda and x.origem in (''rel'',''ops''))
              and (rel_tem_acesso() or ops_tem_acesso()))) then raise exception ''sem-permissao''; end if;
    perform set_config(''qs.venda_libera_negocio'', n.id::text, true);';
  novo_closer text := 'if not (closer_pode_mexer(n.closer_id)
          or coalesce(current_setting(''qs.venda_libera_negocio'', true), '''') = n.id::text) then raise exception ''sem-permissao''; end if;';
begin
  -- venda_consolidar
  d := pg_get_functiondef('public.venda_consolidar(uuid)'::regprocedure);
  d2 := replace(d, velho, novo_venda);
  if d2 = d then raise exception '0447: linha de permissão não achada em venda_consolidar'; end if;
  execute d2;

  -- venda_cancelar
  d := pg_get_functiondef('public.venda_cancelar(uuid, text)'::regprocedure);
  d2 := replace(d, velho, novo_venda);
  if d2 = d then raise exception '0447: linha de permissão não achada em venda_cancelar'; end if;
  execute d2;

  -- closer_consolidar (a linha dele termina com \r em alguns ambientes: replace ignora o \r que fica depois)
  d := pg_get_functiondef('public.closer_consolidar(uuid, jsonb)'::regprocedure);
  d2 := replace(d, velho, novo_closer);
  if d2 = d then raise exception '0447: linha de permissão não achada em closer_consolidar'; end if;
  execute d2;
end $mig$;
