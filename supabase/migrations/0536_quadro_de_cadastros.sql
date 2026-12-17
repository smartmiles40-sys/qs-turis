-- 0536_quadro_de_cadastros.sql — 17/12/2026
-- -----------------------------------------------------------------------------
-- QUADRO DE CADASTROS (Relacionamento): quem já comprou, em duas colunas,
-- "Dados incompletos" e "Dados completos". A coluna é CALCULADA: preencheu o que
-- faltava, o cartão muda sozinho.
--   Todos: nome completo, CPF e nascimento.
--   Quem comprou: também telefone, e-mail e endereço (CEP, rua e cidade).
--   Viagem internacional: passaporte e validade (vencido antes da volta = falta).
--   Valem as viagens que ainda não acabaram; sem nenhuma, as que a pessoa já fez.
-- Só cria duas funções de leitura. Nenhum dado é alterado. Pode rodar de novo.
-- -----------------------------------------------------------------------------
begin;

create or replace function public.rel_destino_brasil(p text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(_destino_nacional(p) or
    lower(translate(p, 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'))
      ~ '\m(sao paulo|belo horizonte|minas gerais|brasilia|goiania|goias|caldas novas|curitiba|parana|florianopolis|santa catarina|balneario camboriu|porto alegre|canela|rio grande do sul|(?<!el )(?<!san )salvador|porto seguro|trancoso|morro de sao paulo|recife|porto de galinhas|pernambuco|maceio|maragogi|alagoas|aracaju|sergipe|natal(?!\s+(em|na|no|nos|nas)\M)|pipa|rio grande do norte|joao pessoa|paraiba|fortaleza|jericoacoara|ceara|teresina|piaui|sao luis|maranhao|belem|cuiaba|mato grosso|campo grande|vitoria|espirito santo|buzios|paraty|angra dos reis|palmas|tocantins|porto velho|rondonia|rio branco|acre|macapa|amapa|boa vista|roraima)\M',
    false);
$$;

create or replace function public.rel_quadro_cadastros(
  p_busca text default null, p_quando text default 'frente', p_falta text default null, p_limite int default 60)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v    jsonb;
  hoje date := rel_hoje();
  q    text := trim(coalesce(p_busca, ''));
  dig  text := regexp_replace(coalesce(p_busca, ''), '\D', '', 'g');
  lim  int  := least(greatest(coalesce(p_limite, 60), 1), 1000);
begin
  if not rel_tem_acesso() then raise exception 'Sem acesso ao Relacionamento.'; end if;
  q := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  with viagens as (
    select v.id, v.titulo, v.cliente_id comprador, v.data_embarque emb,
           greatest(coalesce(v.data_retorno, v.data_embarque), v.data_embarque) volta,
           case
             when t.intl then true
             when v.tipo in ('expedicao', 'pacote') then not rel_destino_brasil(coalesce(nullif(trim(v.destino), ''), nullif(trim(v.expedicao), ''), v.titulo))
             when t.voo then false                       -- só voo interno
             else nullif(trim(v.destino), '') is not null and not rel_destino_brasil(v.destino)
           end intl
      from rel_viagens v
      left join lateral (
        select bool_or(x.tipo = 'voo_internacional') intl, bool_or(x.tipo = 'voo_interno') voo
          from rel_viagem_trechos x where x.viagem_id = v.id) t on true
     where v.status = 'ativa' and v.mesclada_em_id is null
  ),
  pares as (
    select id viagem_id, comprador cliente_id from viagens where comprador is not null
    union
    select p.viagem_id, p.cliente_id from rel_viagem_passageiros p join viagens v on v.id = p.viagem_id
  ),
  ida as (
    select p.cliente_id, v.*, v.volta >= hoje frente, v.comprador is not distinct from p.cliente_id comprou
      from pares p join viagens v on v.id = p.viagem_id
  ),
  -- O que a pessoa já fez, e a viagem que aparece no cartão.
  resumo as (
    select cliente_id, bool_or(comprou) comprou, coalesce(bool_or(frente), false) frente, bool_or(emb is null) sem_data,
           coalesce(bool_or(intl) filter (where frente), bool_or(intl)) intl,
           max(volta) filter (where frente and intl) volta_intl
      from ida group by cliente_id
  ),
  cartao as (
    select distinct on (i.cliente_id) i.cliente_id, i.id viagem_id, i.titulo, i.emb, i.comprador, i.comprou comprou_esta
      from ida i
     order by i.cliente_id, coalesce(i.frente, false) desc, (i.emb is null) desc,
              case when i.frente then i.emb end, i.emb desc, i.id
  ),
  pessoas as (
    select c.id, c.nome, r.comprou, r.intl, k.viagem_id, k.titulo viagem, k.emb embarque,
           case when k.comprou_esta then null else t.nome end comprador,
           case when r.frente then 'frente' when r.sem_data then 'sem_data' else 'passada' end quando,
           array_remove(array[
             case when cardinality(regexp_split_to_array(trim(c.nome), '\s+')) < 2 then 'nome' end,
             case when c.cpf is null then 'cpf' end,
             case when c.nascimento is null then 'nascimento' end,
             case when r.comprou and c.telefone is null then 'telefone' end,
             case when r.comprou and c.email is null then 'email' end,
             case when r.comprou and (coalesce(trim(c.endereco_cep), '') = '' or coalesce(trim(c.endereco_rua), '') = ''
                                      or coalesce(trim(c.endereco_cidade), '') = '') then 'endereco' end,
             case when r.intl and c.passaporte is null then 'passaporte' end,
             case when r.intl and c.passaporte is not null and c.passaporte_validade is null then 'passaporte_validade' end,
             case when r.intl and c.passaporte is not null and c.passaporte_validade < r.volta_intl then 'passaporte_vencido' end
           ], null) faltando
      from resumo r
      join rel_clientes c on c.id = r.cliente_id and c.mesclado_em_id is null and c.arquivado_em is null
      join cartao k on k.cliente_id = r.cliente_id
      left join rel_clientes t on t.id = k.comprador
  ),
  achados as (
    select p.*, cardinality(p.faltando) = 0 completo
      from pessoas p join rel_clientes c on c.id = p.id
     where trim(coalesce(p_busca, '')) = '' or p.nome ilike q or p.viagem ilike q or p.comprador ilike q
        or (length(dig) >= 4 and (c.cpf like '%' || dig || '%' or c.telefone like '%' || dig || '%'))
  ),
  base as (select * from achados where p_quando = 'todos' or quando = p_quando),
  visiveis as (
    select b.*, row_number() over (partition by completo
             order by case when quando = 'frente' then 0 when quando = 'sem_data' then 1 else 2 end,
                      case when quando = 'frente' then embarque end, embarque desc nulls last, nome, id) pos
      from base b where completo or p_falta is null or p_falta = any(faltando)
  )
  select jsonb_build_object(
    'quando', (select jsonb_build_object('frente', count(*) filter (where quando = 'frente'),
                                         'sem_data', count(*) filter (where quando = 'sem_data'), 'todos', count(*)) from achados),
    'faltas', (select coalesce(jsonb_object_agg(f, n), '{}'::jsonb) from (select f, count(*) n from base, unnest(faltando) f group by f) x),
    'incompletos_total', (select count(*) from visiveis where not completo),
    'completos_total', (select count(*) from visiveis where completo),
    'incompletos', (select coalesce(jsonb_agg(to_jsonb(x) - 'pos' - 'completo' order by pos), '[]'::jsonb) from visiveis x where not completo and pos <= lim),
    'completos', (select coalesce(jsonb_agg(to_jsonb(x) - 'pos' - 'completo' order by pos), '[]'::jsonb) from visiveis x where completo and pos <= lim)
  ) into v;
  return v;
end $$;

revoke all on function public.rel_destino_brasil(text) from public, anon;
revoke all on function public.rel_quadro_cadastros(text, text, text, int) from public, anon;
grant execute on function public.rel_destino_brasil(text) to authenticated;
grant execute on function public.rel_quadro_cadastros(text, text, text, int) to authenticated;

notify pgrst, 'reload schema';
commit;

select count(*) = 2 as ok from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public' and p.proname in ('rel_destino_brasil', 'rel_quadro_cadastros');
