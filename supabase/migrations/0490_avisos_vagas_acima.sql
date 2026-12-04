-- 0490 — Aviso pro Operacional quando uma expedição passa do limite de vagas (03/12/2026)
--
-- Bruno: "Provavelmente saiu, temos que fazer de alguma forma para notificar o
-- time de operações". Em 03/12 havia 4 expedições com mais gente que vagas
-- (JAPOEC-MAR2027 22/20, PER-2027-06 22/20, EGI-2027-09 22/20, JAPCHI-2027-10
-- 21/20) — o mais provável é alguém que desistiu e continua como Pré-reserva /
-- Confirmado na lista.
--
-- qs_avisos_vagas() roda no cron de avisos (api/avisos.js, a cada 5 min) e manda
-- pro sininho/Bolinha de TODO mundo do setor operacional (qs_avisos_recebedores):
--   • na hora em que a expedição passa do limite, e de novo se o número mudar
--     (a chave leva ocupados/limite);
--   • enquanto continuar acima, um lembrete por semana (segunda, a partir das 8h).
-- Conta igual à venda: exp_ocupados() = pagantes Pré-reserva/Confirmado + fila.
-- Só expedições que ainda não embarcaram e com limite cadastrado (> 0).

create or replace function public.qs_avisos_vagas()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  u uuid;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  hora int := extract(hour from (now() at time zone 'America/Sao_Paulo'))::int;
  semana text := to_char((now() at time zone 'America/Sao_Paulo')::date, 'IYYY-IW');
  segunda boolean := extract(isodow from (now() at time zone 'America/Sao_Paulo'))::int = 1;
  n int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'Sem permissão.';
  end if;

  for r in
    select e.id, e.codigo, e.data_embarque,
           e.pax_planejados limite, exp_ocupados(e.id) ocupados
      from expedicoes e
     where e.data_embarque >= hoje
       and coalesce(e.pax_planejados, 0) > 0
       and exp_ocupados(e.id) > e.pax_planejados
  loop
    begin
      for u in select x from qs_avisos_recebedores('operacional') x loop
        -- Quando passa do limite (ou o número muda).
        perform qs_aviso_criar(u, 'vagas', 'operacional',
          r.codigo || ': ' || r.ocupados || ' pessoas pra ' || r.limite || ' vagas',
          'Passou ' || (r.ocupados - r.limite) || ' do limite (embarque ' || to_char(r.data_embarque, 'DD/MM/YYYY') || '). '
            || 'Provavelmente alguém desistiu e continua na lista: confira os passageiros e cancele quem saiu, ou aumente as vagas.',
          '#ops/expedicoes/' || r.id || '?aba=passageiros', 'expedicoes', r.id::text,
          'vagas_acima:' || r.id || ':' || r.ocupados || ':' || r.limite);
        -- Lembrete semanal enquanto não resolver.
        if segunda and hora >= 8 then
          perform qs_aviso_criar(u, 'vagas', 'operacional',
            'Ainda acima do limite: ' || r.codigo || ' (' || r.ocupados || '/' || r.limite || ')',
            'Continua com mais gente que vagas. Confira quem desistiu e cancele, ou aumente as vagas.',
            '#ops/expedicoes/' || r.id || '?aba=passageiros', 'expedicoes', r.id::text,
            'vagas_semana:' || r.id || ':' || semana);
        end if;
      end loop;
      n := n + 1;
    exception when others then raise warning '[qs_avisos] vagas %: %', r.id, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('acima', n);
end
$$;

revoke all on function public.qs_avisos_vagas() from public, anon, authenticated;
grant execute on function public.qs_avisos_vagas() to service_role;
