-- 0505 — Rodízio dos especialistas: 1 pra 1, só o que o SDR agenda, duas filas
-- (Bruno, 08/12/2026)
--
-- O que estava errado no rodízio de 02/12 (closerAgenda.escolherNoHorario):
--   • contava TODA reunião do closer no mês — inclusive as que o próprio
--     closer marca (retorno, retomada) — e só as que "ocupam" (cancelada e
--     no-show saíam da conta), pelo MÊS DA REUNIÃO, não pela ordem em que os
--     agendamentos foram feitos. Resultado: sequências de 4, 5 pra mesma pessoa;
--   • expedição e pacote numa fila só.
--
-- A regra nova:
--   • duas filas: EXPEDIÇÃO e PACOTE (pacote + "outros");
--   • só entra na fila o que o SDR agenda pelo sistema (modo automático). O que
--     closer ou gestor marcam não entra, nem remarcação (segue com o mesmo);
--   • 1 pra 1: vai pra quem recebeu MENOS da fila no mês (todo agendamento
--     conta, mesmo que depois cancele); empate → quem NÃO recebeu o último;
--   • o desempate só muda a ordem quando o "da vez" já tem reunião nesse
--     horário: aí vai pro outro e o "da vez" continua primeiro na fila.
--
-- Cada agendamento guarda a fila, quem era a vez e o motivo — é isso que o
-- closer vê na tela "Rodízio" pra conferir a contagem.

alter table qs_meetings add column if not exists rodizio_fila text
  check (rodizio_fila is null or rodizio_fila in ('expedicao','pacote'));
alter table qs_meetings add column if not exists rodizio_da_vez uuid references qs_users(id);
alter table qs_meetings add column if not exists rodizio_motivo text;

create index if not exists qs_meetings_rodizio_idx on qs_meetings (rodizio_fila, created_at)
  where rodizio_fila is not null;

-- A fila do mês, legível por qualquer usuário logado (SDR decide com ela; o
-- closer confere). Devolve os agendamentos desde p_desde + o último de cada
-- fila antes disso (anterior = true), que decide o empate na virada do mês.
-- Pedido recusado pelo gestor não conta (não virou reunião).
create or replace function qs_rodizio_fila(p_desde timestamptz)
returns table (
  id uuid, criado_em timestamptz, fila text, closer_id uuid, closer_nome text,
  da_vez_id uuid, da_vez_nome text, motivo text, agendado_por text,
  lead_nome text, reuniao_em timestamptz, status text, anterior boolean
)
language sql stable security definer set search_path = public as $$
  with base as (
    select m.*, coalesce(m.aprovacao, '') <> 'recusada' as vale
      from qs_meetings m
     where m.rodizio_fila is not null and m.reagendado_de is null
  ),
  ultimos as (
    select distinct on (b.rodizio_fila) b.id
      from base b
     where b.vale and b.created_at < p_desde
     order by b.rodizio_fila, b.created_at desc
  )
  select b.id, b.created_at, b.rodizio_fila, b.closer_id, c.name, b.rodizio_da_vez, v.name,
         b.rodizio_motivo, b.scheduled_by, b.lead_name, b.scheduled_at, b.status,
         b.created_at < p_desde
    from base b
    left join qs_users c on c.id = b.closer_id
    left join qs_users v on v.id = b.rodizio_da_vez
   where auth.uid() is not null
     and b.vale
     and (b.created_at >= p_desde or b.id in (select id from ultimos))
   order by b.created_at;
$$;

grant execute on function qs_rodizio_fila(timestamptz) to authenticated;
