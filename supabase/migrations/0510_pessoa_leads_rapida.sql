-- 0510 — pessoa_leads sem estourar o tempo (08/12/2026)
--
-- Revisão de 08/12: cliente_resumo_setores, pessoa_contexto_comercial, viagem_contexto_comercial e
-- pessoa_linha_do_tempo davam HTTP 500 (statement timeout de 8 s) pra toda ficha COM e-mail — 33x em 24h.
-- Motivo: no ramo de e-mail o planejador empurrava o filtro pessoa_do_lead_dados(...) = p_cliente pra
-- dentro da varredura de qs_leads (rodava a função pra ~6 mil leads) e a comparação lower(email) não
-- usava o índice qs_leads_email_norm_idx, que é em lower(btrim(email)).
--   · candidatos vira MATERIALIZED: primeiro acha os poucos leads com o mesmo telefone/e-mail,
--     só depois confere cada um com pessoa_do_lead_dados.
--   · e-mail comparado com lower(btrim(...)) dos dois lados (usa o índice; tolera espaço sobrando).
-- Resultado igual ao da 0380, só a ordem de execução muda.

create or replace function public.pessoa_leads(p_cliente uuid)
returns setof uuid
language sql
stable security definer
set search_path to 'public'
as $function$
  with c as (
    select id, telefone, email from rel_clientes where id = p_cliente
  ), fichas as (
    select id from rel_clientes where id = p_cliente or mesclado_em_id = p_cliente
  ), ligados as (
    select l.id from qs_leads l where l.cliente_id in (select id from fichas)
  ), candidatos as materialized (
    select l.id, l.phone, l.email
      from qs_leads l, c
     where l.cliente_id is null and c.telefone is not null and l.phone is not null
       and qs_tel_chave(l.phone) = qs_tel_chave(c.telefone)
    union
    select l.id, l.phone, l.email
      from qs_leads l, c
     where l.cliente_id is null and c.email is not null and l.email is not null
       and lower(btrim(l.email)) = lower(btrim(c.email))
  ), do_bitrix as (
    select l.id
      from qs_leads l
      join rel_viagens v on v.bitrix_deal_id = l.bitrix_id
     where v.cliente_id = p_cliente and l.bitrix_id is not null and l.cliente_id is null
  )
  select id from ligados
  union
  select k.id from candidatos k where public.pessoa_do_lead_dados(null, k.phone, k.email) = p_cliente
  union
  select id from do_bitrix;
$function$;
