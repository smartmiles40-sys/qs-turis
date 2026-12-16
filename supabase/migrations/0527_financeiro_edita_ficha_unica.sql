-- 0527 — Financeiro edita a FICHA ÚNICA do cliente (Everton, 15/12/2026).
-- "Para todo o sistema, todos os módulos, o cadastro do cliente precisa ser o mesmo."
-- O Financeiro já VIA a ficha (cad_pode_ver, 0213); agora também edita, igual Rel e Ops.
create or replace function public.cad_pode_editar(p uuid)
 returns boolean language plpgsql stable security definer set search_path to 'public' as $function$
declare v uuid := cad_ficha_viva(p);
begin
  if v is null then return false; end if;
  if rel_tem_acesso() or ops_tem_acesso() or fin_tem_acesso() then return true; end if;
  return exists (
    select 1 from qs_leads l
     where l.cliente_id in (select v union select acompanhante_id from cad_acompanhantes_de(v))
       and cad_lead_visivel(l.id));
end $function$;
