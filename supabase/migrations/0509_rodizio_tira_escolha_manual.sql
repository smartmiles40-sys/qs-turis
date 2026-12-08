-- 0509 — Rodízio: sai da conta o que o SDR agendou escolhendo o closer na mão
-- (até o agendamento automático, bec0a37, 02/12/2026 15:29). Bruno, 08/12.
-- Aplicada em 08/12: 10 agendamentos saíram. Ficou expedição Talita 9 ×
-- Bruno Matheus 6; pacote Talita 5 × Bruno Matheus 0.
update qs_meetings
   set rodizio_fila = null, rodizio_da_vez = null, rodizio_motivo = null
 where rodizio_motivo = 'Agendado antes do rodízio 1 pra 1'
   and created_at < '2026-12-02 15:29:35-03';
