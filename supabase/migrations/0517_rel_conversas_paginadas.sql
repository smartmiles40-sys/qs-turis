-- =============================================================================
-- 0517 — CONVERSAS DO RELACIONAMENTO PAGINADAS (Bruno, 09/12/2026)
-- "Tá demorando muito pra carregar; tem que ter página 1 e etc. … o mesmo vale
-- para as conversas."
--
-- O Atendimento (Rel e Financeiro) baixava até 500 conversas inteiras da
-- rel_wa_fila a cada 10 s e filtrava/contava tudo no navegador. Agora o banco
-- devolve só a página pedida (50) já filtrada e ordenada, mais as contagens:
--
--   rel_conversas_pagina(...) -> jsonb {
--     total,                         -- quantas conversas o filtro tem (pra "Página 1 de N")
--     linhas,                        -- a página, no MESMO formato da rel_wa_fila
--     contagens: {                   -- respeitam a busca e a aba (Em viagem)
--       pendentes, nao_lidas, atrasadas, atrasadas_nomes[3],
--       arquivadas, arquivadas_nao_lidas },
--     abas: {                        -- sem busca, pras bolinhas das abas do topo
--       esperando, viagem_pendentes, lidas_conversas, lidas_viagem } }
--
-- Regras iguais às da tela (AtendimentoPage, até 09/12):
--   • Financeiro: só setor = 'financeiro'.
--   • Relacionamento: o que está com o Financeiro só aparece no chip "No Financeiro".
--   • Arquivadas: lista à parte (todas as do setor, sem chip).
--   • Em viagem: só cliente_id dentro de p_viajantes (a tela manda a lista de
--     quem está viajando — clientesEmViagem(), a cada 5 min); ordem = quem espera
--     resposta há mais tempo primeiro.
--   • Resto: fixadas em cima (a mais recente fixada primeiro), depois a conversa
--     mais recente (atualizado_em desc).
--   • Busca: telefone (só dígitos, p_fone) OU nome do contato / nome da ficha /
--     última mensagem (p_busca).
--
-- SECURITY INVOKER: lê a própria rel_wa_fila (security_invoker), então a RLS
-- de rel_wa_conversas (wa_ve_conversa(setor), 0127) e o "da pessoa logada"
-- (rel_wa_conversa_usuario por auth.uid()) valem exatamente como hoje. Só leitura.
--
-- Índice: com ~400 conversas o filtro varre a tabela em milissegundos; o caro
-- era baixar e desenhar tudo. Sem índice novo.
-- =============================================================================

create or replace function rel_conversas_pagina(
  p_setor text default 'relacionamento',
  p_chip text default 'tudo',
  p_arquivadas boolean default false,
  p_em_viagem boolean default false,
  p_viajantes uuid[] default '{}',
  p_busca text default null,
  p_fone text default null,
  p_de int default 0,
  p_qtd int default 50
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with q as (
    select nullif(btrim(coalesce(p_busca, '')), '') t,
           nullif(regexp_replace(coalesce(p_fone, ''), '\D', '', 'g'), '') dig
  ),
  base as materialized (
    select f.id, f.setor, f.atualizado_em, f.fixada_em, f.aguardando_desde,
           f.cliente_nome, f.nome_contato, f.telefone, f.atendente_nome,
           coalesce(f.arquivada, false) arquivada,
           coalesce(f.silenciada, false) silenciada,
           coalesce(f.cliente_id = any(coalesce(p_viajantes, '{}'::uuid[])), false) viajando,
           (coalesce(f.nao_lidas, 0) > 0 or coalesce(f.marcada_nao_lida, false)) nao_lida,
           (f.estado is distinct from 'resolvida' and not coalesce(f.sem_sla, false)) pendente,
           -- o relógio (minutos úteis) só é calculado pra quem está esperando
           case when f.aguardando_desde is not null and not coalesce(f.sem_sla, false)
                then f.minutos_esperando > f.meta_min else false end atrasada,
           (p_setor = 'financeiro' or f.setor is distinct from 'financeiro') do_setor,
           case
             when q.dig is not null then f.telefone ilike '%' || q.dig || '%'
             when q.t is not null then f.nome_contato ilike '%' || q.t || '%'
                                    or f.cliente_nome ilike '%' || q.t || '%'
                                    or f.ultima_mensagem ilike '%' || q.t || '%'
             else true
           end bate
      from rel_wa_fila f cross join q
     where p_setor <> 'financeiro' or f.setor = 'financeiro'
  ),
  -- o que a lista mostra (mesma regra do filtro da tela)
  lista as (
    select b.*,
           row_number() over (order by
             case when p_em_viagem and not p_arquivadas then b.aguardando_desde is null else false end,
             case when p_em_viagem and not p_arquivadas then b.aguardando_desde end asc nulls last,
             case when p_em_viagem and not p_arquivadas then null else b.fixada_em end desc nulls last,
             b.atualizado_em desc, b.id) n
      from base b
     where b.bate
       and case
             when p_arquivadas then b.arquivada and (not p_em_viagem or b.viajando)
             when p_setor = 'relacionamento' and p_chip = 'no_fin' then not b.arquivada and b.setor = 'financeiro'
             else not b.arquivada and b.do_setor and (not p_em_viagem or b.viajando)
                  and case p_chip when 'pendentes' then b.pendente when 'nao_lidas' then b.nao_lida else true end
           end
  ),
  pagina as (
    select id, n from lista
     where n > greatest(p_de, 0) and n <= greatest(p_de, 0) + least(greatest(p_qtd, 1), 200)
  ),
  -- contadores dos chips / alerta / arquivadas: com a busca, dentro da aba
  cont as (
    select * from base where bate and (not p_em_viagem or viajando)
  )
  select jsonb_build_object(
    'total', (select count(*) from lista),
    'linhas', coalesce((
      select jsonb_agg(to_jsonb(f) order by p.n)
        from rel_wa_fila f join pagina p on p.id = f.id
       where f.id = any(array(select id from pagina))
    ), '[]'::jsonb),
    'contagens', (
      select jsonb_build_object(
        'pendentes', count(*) filter (where not arquivada and do_setor and pendente),
        'nao_lidas', count(*) filter (where not arquivada and do_setor and nao_lida),
        'atrasadas', count(*) filter (where not arquivada and do_setor and atrasada),
        'arquivadas', count(*) filter (where arquivada),
        'arquivadas_nao_lidas', count(*) filter (where arquivada and nao_lida),
        'atrasadas_nomes', coalesce((
          select jsonb_agg(jsonb_build_object('cliente_nome', x.cliente_nome, 'nome_contato', x.nome_contato,
                                              'telefone', x.telefone, 'atendente_nome', x.atendente_nome)
                           order by x.atualizado_em desc)
            from (select * from cont where not arquivada and do_setor and atrasada
                   order by atualizado_em desc limit 3) x), '[]'::jsonb))
        from cont),
    'abas', (
      select jsonb_build_object(
        'esperando', count(*) filter (where not arquivada and do_setor and aguardando_desde is not null),
        'viagem_pendentes', count(*) filter (where not arquivada and setor is distinct from 'financeiro' and viajando and pendente),
        'lidas_conversas', count(*) filter (where not arquivada and not silenciada and setor is distinct from 'financeiro' and nao_lida),
        'lidas_viagem', count(*) filter (where not arquivada and not silenciada and setor is distinct from 'financeiro' and nao_lida and viajando))
        from base)
  );
$$;

revoke all on function rel_conversas_pagina(text, text, boolean, boolean, uuid[], text, text, int, int) from public, anon;
grant execute on function rel_conversas_pagina(text, text, boolean, boolean, uuid[], text, text, int, int) to authenticated;

-- CONFERÊNCIA (logado como alguém do Rel, ex.: pelo SQL do app):
--   select rel_conversas_pagina() -> 'total';                       -- = conversas não arquivadas fora do Financeiro
--   select jsonb_array_length(rel_conversas_pagina() -> 'linhas');  -- <= 50
--   select rel_conversas_pagina('relacionamento', 'tudo', false, false, '{}', null, null, 50, 50) -> 'linhas' -> 0 ->> 'id';  -- página 2
--   select rel_conversas_pagina('financeiro') -> 'contagens';
-- ROLLBACK: drop function rel_conversas_pagina(text, text, boolean, boolean, uuid[], text, text, int, int);
--   (a tela antiga não usa a função; voltar o front = voltar o commit.)
