-- 0470: as 3 funções da voz fiel (0452) eram SECURITY DEFINER e executáveis por anon.
-- Só o servidor (service_role, api/_iaAtend.js) chama.
revoke execute on function ia_atend_habitos(uuid), ia_atend_montar_pares(uuid,integer), ia_atend_pares_parecidos(uuid,text,text,integer) from public, anon, authenticated;
grant execute on function ia_atend_habitos(uuid), ia_atend_montar_pares(uuid,integer), ia_atend_pares_parecidos(uuid,text,text,integer) to service_role;
