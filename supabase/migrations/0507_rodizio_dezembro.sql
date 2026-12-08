-- 0507 — Rodízio: dezembro inteiro entra na conta (Bruno, 08/12/2026).
-- Os agendamentos de SDR feitos de 01/12 até a 0505 (1ª reunião, sem
-- remarcação, sem indicação) passam a valer na fila de expedição ou pacote.
-- Aplicada em 08/12: 30 agendamentos (expedição Talita 13 × Bruno Matheus 9;
-- pacote Talita 7 × Bruno Matheus 1).
update qs_meetings m
   set rodizio_fila   = case when m.produto::text = 'expedicao' then 'expedicao' else 'pacote' end,
       rodizio_da_vez = m.closer_id,
       rodizio_motivo = 'Agendado antes do rodízio 1 pra 1'
  from qs_users u
 where u.id = m.owner_id
   and u.role = 'sdr'
   and m.created_at >= '2026-12-01 00:00-03'
   and m.reagendado_de is null
   and coalesce(m.tipo, 'primeira') = 'primeira'
   and m.closer_id is not null
   and m.rodizio_fila is null
   and not exists (select 1 from qs_leads l where l.id = m.lead_id and l.indicado_por_lead_id is not null);
