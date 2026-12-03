-- 0491 — Toda expedição tem 2 líderes: aviso pro Operacional quando faltam (03/12/2026)
--
-- Bruno: "nós temos sempre 2 líderes! isso é importante de sabermos de quem é o
-- acesso". Em 03/12 as expedições de 2027 tinham ZERO passageiros com tipo
-- 'Líder' (as Tailândias de nov/2026 tinham 2 cada). Sem isso o app não sabe quem
-- é líder (acesso de líder × de viajante) e, se o líder entrou como 'Pagante',
-- ocupa vaga — o que explica expedições "22 pra 20" (0490).
--
-- qs_avisos_vagas() (0490) passa a:
--   • dizer no aviso de vagas que líder deve ser marcado como Líder;
--   • avisar o setor operacional das expedições de grupo (limite >= 10) que
--     ainda não embarcaram e têm menos de 2 líderes:
--       - resumo: 1 aviso por pessoa na hora e toda segunda (a partir das 8h);
--       - a 60 dias ou menos do embarque: 1 aviso por expedição (repete se o
--         número de líderes mudar e continuar faltando).
-- Líder = passageiro com tipo 'Líder' e reserva diferente de Cancelado.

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
  n_lid int := 0;
  sem_lider int := 0;
  lista text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'Sem permissão.';
  end if;

  -- 1) Mais gente que vagas.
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
        perform qs_aviso_criar(u, 'vagas', 'operacional',
          r.codigo || ': ' || r.ocupados || ' pessoas pra ' || r.limite || ' vagas',
          'Passou ' || (r.ocupados - r.limite) || ' do limite (embarque ' || to_char(r.data_embarque, 'DD/MM/YYYY') || '). '
            || 'Confira os passageiros: quem desistiu, cancele; se for um dos 2 líderes, mude o tipo pra Líder (líder não ocupa vaga).',
          '#ops/expedicoes/' || r.id || '?aba=passageiros', 'expedicoes', r.id::text,
          'vagas_acima:' || r.id || ':' || r.ocupados || ':' || r.limite);
        if segunda and hora >= 8 then
          perform qs_aviso_criar(u, 'vagas', 'operacional',
            'Ainda acima do limite: ' || r.codigo || ' (' || r.ocupados || '/' || r.limite || ')',
            'Continua com mais gente que vagas. Cancele quem desistiu ou marque os líderes como Líder.',
            '#ops/expedicoes/' || r.id || '?aba=passageiros', 'expedicoes', r.id::text,
            'vagas_semana:' || r.id || ':' || semana);
        end if;
      end loop;
      n := n + 1;
    exception when others then raise warning '[qs_avisos] vagas %: %', r.id, sqlerrm;
    end;
  end loop;

  -- 2) Expedição de grupo sem os 2 líderes cadastrados.
  begin
    create temp table if not exists _sem_lider (id uuid, codigo text, data_embarque date, lideres int) on commit drop;
    truncate _sem_lider;
    insert into _sem_lider
    select e.id, e.codigo, e.data_embarque,
           (select count(*)::int from passageiros p
             where p.expedicao_id = e.id and p.tipo = 'Líder' and p.status_reserva::text <> 'Cancelado')
      from expedicoes e
     where e.data_embarque >= hoje
       and coalesce(e.pax_planejados, 0) >= 10;
    delete from _sem_lider where lideres >= 2;
    select count(*) into sem_lider from _sem_lider;

    if sem_lider > 0 then
      select string_agg(codigo, ', ' order by data_embarque) into lista
        from (select codigo, data_embarque from _sem_lider order by data_embarque limit 6) x;
      for u in select x from qs_avisos_recebedores('operacional') x loop
        -- Resumo (na hora em que o número muda e toda segunda).
        perform qs_aviso_criar(u, 'vagas', 'operacional',
          sem_lider || case when sem_lider = 1 then ' expedição sem' else ' expedições sem' end || ' os 2 líderes cadastrados',
          'Toda expedição tem 2 líderes: cadastre-os como passageiro do tipo Líder (é isso que dá o acesso de líder no app e não ocupa vaga). '
            || 'Próximas: ' || lista || case when sem_lider > 6 then '…' else '' end,
          '#ops/expedicoes', 'expedicoes', null,
          'lideres_resumo:' || sem_lider || ':' || case when segunda and hora >= 8 then semana else 'x' end);
      end loop;

      -- Perto do embarque: uma por expedição.
      for r in select * from _sem_lider where data_embarque <= hoje + 60 order by data_embarque loop
        for u in select x from qs_avisos_recebedores('operacional') x loop
          perform qs_aviso_criar(u, 'vagas', 'operacional',
            r.codigo || ': ' || case when r.lideres = 0 then 'sem líderes cadastrados' else 'só 1 líder cadastrado' end,
            'Embarca em ' || to_char(r.data_embarque, 'DD/MM/YYYY') || '. Cadastre os 2 líderes como passageiro do tipo Líder pra eles terem o acesso de líder no app.',
            '#ops/expedicoes/' || r.id || '?aba=passageiros', 'expedicoes', r.id::text,
            'lideres_falta:' || r.id || ':' || r.lideres);
        end loop;
        n_lid := n_lid + 1;
      end loop;
    end if;
  exception when others then raise warning '[qs_avisos] lideres: %', sqlerrm;
  end;

  return jsonb_build_object('acima', n, 'sem_lider', sem_lider, 'sem_lider_perto', n_lid);
end
$$;

revoke all on function public.qs_avisos_vagas() from public, anon, authenticated;
grant execute on function public.qs_avisos_vagas() to service_role;

-- Os avisos de vagas já entregues em 03/12 ganham o texto novo (ainda não lidos).
update qs_avisos
   set texto = replace(texto,
     'Provavelmente alguém desistiu e continua na lista: confira os passageiros e cancele quem saiu, ou aumente as vagas.',
     'Confira os passageiros: quem desistiu, cancele; se for um dos 2 líderes, mude o tipo pra Líder (líder não ocupa vaga).')
 where tipo = 'vagas' and chave like 'vagas_acima:%';
