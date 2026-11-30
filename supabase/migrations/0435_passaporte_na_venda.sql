-- 0435_passaporte_na_venda.sql (era 0362 no branch subir-venda-final; renumerada em 30/11)
-- -----------------------------------------------------------------------------
-- PASSAPORTE NA BASE DA VENDA (Bruno, 12/11/2026):
--   "tem muita coisa escondida… informações adicionais pra colocar o passaporte
--    (que são informações importantes) — quero deixar tudo na cara do pessoal".
--   Decisão: passaporte + validade BLOQUEIAM a consolidação SÓ em viagem
--   internacional (expedição com destino fora do Brasil). Nacional não pede.
--
-- O que muda (aditivo; remenda as funções vigentes pelo texto, como a 0358):
--   1) _destino_nacional(text)  — "Amazônia", "Brasil (Amazônia)", "Pantanal"… = nacional.
--   2) _venda_internacional(uuid) — a venda tem expedição com destino fora do Brasil.
--   3) venda_familia  — cada pessoa passa a trazer passaporte e validade (da ficha
--      única rel_clientes) e a venda traz 'internacional'.
--   4) venda_consolidar — em viagem internacional, cada pessoa precisa de
--      passaporte e validade, e o passaporte não pode estar vencido.
--
-- Rodar inteiro no SQL Editor. Se alguma função tiver mudado desde a 0358, o
-- bloco para com "[0435] … mudou — revisar à mão" e NADA é gravado.
-- Desfazer: reaplicar venda_familia/venda_consolidar da 0357/0358 e
--   drop function _venda_internacional(uuid), _destino_nacional(text);
-- -----------------------------------------------------------------------------

create or replace function _destino_nacional(p text)
returns boolean
language sql immutable
as $$
  select coalesce(
    lower(translate(p, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))
      ~ '(brasil|amazon|pantanal|noronha|jalapao|chapada|lencois|bonito|gramado|nordeste|bahia|rio de janeiro|foz do iguacu|serra gaucha|manaus|alter do chao)',
    false);
$$;

create or replace function _venda_internacional(p_venda uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce(bool_or(not _destino_nacional(coalesce(nullif(trim(e.destino), ''), e.nome))), false)
    from qs_vendas v
    join qs_venda_itens i on (i.venda_id = v.id or (v.negocio_id is not null and i.negocio_id = v.negocio_id))
    join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
   where v.id = p_venda and i.status <> 'cancelado' and i.tipo = 'expedicao';
$$;
revoke all on function _destino_nacional(text) from public, anon;
revoke all on function _venda_internacional(uuid) from public, anon;
grant execute on function _destino_nacional(text) to authenticated;
grant execute on function _venda_internacional(uuid) to authenticated;

do $$
declare
  def  text;
  novo text;
begin
  -- ── venda_familia: passaporte + validade por pessoa; 'internacional' por venda ──
  def := pg_get_functiondef('public.venda_familia(uuid[])'::regprocedure);
  if def not like '%''passaporte_validade''%' then
    novo := replace(def, $q$'email', c.email,$q$,
                         $q$'email', c.email, 'passaporte', c.passaporte, 'passaporte_validade', c.passaporte_validade,$q$);
    novo := replace(novo, $q$'venda_id', v.id, 'estado', v.estado,$q$,
                          $q$'venda_id', v.id, 'estado', v.estado, 'internacional', _venda_internacional(v.id),$q$);
    if novo not like '%''passaporte_validade'', c.passaporte_validade%' or novo not like '%_venda_internacional(v.id)%' then
      raise exception '[0435] venda_familia mudou — revisar à mão';
    end if;
    execute novo;
  end if;

  -- ── venda_consolidar: passaporte obrigatório em viagem internacional ──
  def := pg_get_functiondef('public.venda_consolidar(uuid)'::regprocedure);
  if def not like '%_venda_internacional(v.id)%' then
    novo := replace(def, $q$v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;$q$,
                         $q$v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date; v_inter boolean := false;$q$);
    novo := replace(novo, $q$select count(*) into v_npes from qs_venda_pessoas where venda_id = v.id and removida_em is null;$q$,
                          $q$v_inter := _venda_internacional(v.id); select count(*) into v_npes from qs_venda_pessoas where venda_id = v.id and removida_em is null;$q$);
    novo := replace(novo, $q$for r in select vp.comprador, vp.vinculo, rc.nome, rc.cpf, rc.nascimento, rc.telefone, rc.email$q$,
                          $q$for r in select vp.comprador, vp.vinculo, rc.nome, rc.cpf, rc.nascimento, rc.telefone, rc.email, rc.passaporte, rc.passaporte_validade$q$);
    novo := replace(novo, $q$if r.nascimento is null then f := f || (v_nome || ': falta a data de nascimento'); end if;$q$,
                          $q$if r.nascimento is null then f := f || (v_nome || ': falta a data de nascimento'); end if;
    if v_inter then
      if nullif(trim(coalesce(r.passaporte, '')), '') is null then f := f || (v_nome || ': falta o passaporte (viagem internacional)');
      elsif r.passaporte_validade is null then f := f || (v_nome || ': falta a validade do passaporte');
      elsif r.passaporte_validade < v_hoje then f := f || (v_nome || ': passaporte vencido');
      end if;
    end if;$q$);
    if novo not like '%v_inter boolean := false;%'
       or novo not like '%v_inter := _venda_internacional(v.id);%'
       or novo not like '%rc.passaporte, rc.passaporte_validade%'
       or novo not like '%falta o passaporte (viagem internacional)%' then
      raise exception '[0435] venda_consolidar mudou — revisar à mão';
    end if;
    execute novo;
  end if;
end $$;
revoke all on function venda_familia(uuid[]) from public, anon;
grant execute on function venda_familia(uuid[]) to authenticated;
revoke all on function venda_consolidar(uuid) from public, anon;
grant execute on function venda_consolidar(uuid) to authenticated;
