-- 0450 — Forecast do cartão do closer: TIPO DE VENDA + VALOR, o mais automático possível
-- -----------------------------------------------------------------------------
-- 02/12 (Bruno): "tudo que entra em reunião vira forecast, se é pacote temos que
-- colocar o valor" + "as vezes a pessoa entra só querendo um aéreo, mas no final
-- ela muda pra pacote, o closer tem que mudar isso". No Bitrix (Comercial 1)
-- "Valor" e "Tipo de venda" são obrigatórios desde a 1ª etapa — mas o QS move o
-- card pela API, que pula a regra: em 02/12 eram 144 cartões em Em cotação, 0
-- com valor.
--
--   1. qs_closer_negocios.tipo_venda — o id do "Tipo de venda" do Bitrix
--      (UF_CRM_1743296167520: 69 Expedições, 67 Pacotes, 71 Aéreo…).
--   2. Gatilho na reunião: ao AGENDAR já nasce o forecast — expedição escolhida
--      → tipo 69 + valor = preço da call (por pessoa) da expedição; pacote → 67
--      sem valor. No DESFECHO, o que o closer informou (venda_tipo/venda_valor)
--      manda — é aí que "entrou querendo aéreo, saiu pacote" vira verdade.
--   3. closer_negocio_salvar aceita tipo_venda (o closer muda no cartão).
--   4. closer_negocio_mover: Em cotação / Em negociação só com tipo E valor.
--   5. Mudou valor/tipo → o cartão fica "pendente" pro Bitrix (o cron leva).
--   6. Backfill dos cartões abertos.
-- -----------------------------------------------------------------------------

alter table public.qs_closer_negocios add column if not exists tipo_venda text;

-- Preço que entra no forecast: o da call (o que o closer oferece), senão o de venda.
create or replace function public.qs_preco_expedicao(p_id uuid)
returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(nullif(e.preco_call_brl, 0), nullif(e.preco_venda_brl, 0)) from expedicoes e where e.id = p_id
$$;
grant execute on function public.qs_preco_expedicao(uuid) to authenticated;

-- O tipo que a reunião indica: o que o closer marcou no desfecho manda; senão o
-- produto que o SDR escolheu ao agendar.
create or replace function public.qs_tipo_venda_da_reuniao(p_venda_tipo text, p_produto text, p_expedicao uuid)
returns text language sql immutable as $$
  select coalesce(
    nullif(trim(p_venda_tipo), ''),
    case when p_produto = 'expedicao' or p_expedicao is not null then '69'
         when p_produto = 'pacote' then '67' end)
$$;

create or replace function public.qs_meetings_forecast()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_tipo  text;
  v_valor numeric;
begin
  if new.status in ('cancelada', 'reagendada') then return null; end if;
  v_tipo := qs_tipo_venda_da_reuniao(new.venda_tipo, new.produto::text, new.expedicao_id);
  v_valor := case when coalesce(new.venda_valor, 0) > 0 then new.venda_valor
                  when new.expedicao_id is not null then qs_preco_expedicao(new.expedicao_id) end;
  if v_tipo is null and v_valor is null then return null; end if;

  -- O desfecho (venda_tipo/venda_valor preenchidos) SOBRESCREVE; o resto só preenche vazio.
  update qs_closer_negocios n set
    tipo_venda     = case when nullif(trim(new.venda_tipo), '') is not null then trim(new.venda_tipo)
                          else coalesce(n.tipo_venda, v_tipo) end,
    valor_previsto = case when coalesce(new.venda_valor, 0) > 0 then new.venda_valor
                          else coalesce(n.valor_previsto, v_valor) end
   where n.lead_id = new.lead_id
     and n.arquivado_em is null
     and n.consolidada_em is null
     and n.etapa not in ('venda_realizada', 'venda_cancelada', 'perdido', 'aguardando_emissao');
  return null;
end;
$$;

-- "zz": AFTER-triggers rodam em ordem alfabética — este vem depois do
-- trg_qs_meetings_cria_negocio, que é quem cria o cartão no agendamento.
drop trigger if exists trg_qs_meetings_zz_forecast on public.qs_meetings;
create trigger trg_qs_meetings_zz_forecast
  after insert or update of status, venda_valor, venda_tipo, produto, expedicao_id on public.qs_meetings
  for each row execute function public.qs_meetings_forecast();

-- Mudou valor ou tipo → o card do Bitrix precisa saber (o cron espelha 'pendente').
create or replace function public.qs_closer_negocios_forecast_pendente()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if (new.valor_previsto is distinct from old.valor_previsto or new.tipo_venda is distinct from old.tipo_venda)
     and new.arquivado_em is null and new.bitrix_status in ('ok', 'erro') then
    new.bitrix_status := 'pendente';
    new.bitrix_erro := null;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_qs_closer_negocios_forecast on public.qs_closer_negocios;
create trigger trg_qs_closer_negocios_forecast
  before update of valor_previsto, tipo_venda on public.qs_closer_negocios
  for each row execute function public.qs_closer_negocios_forecast_pendente();

-- O closer muda o tipo no cartão.
create or replace function public.closer_negocio_salvar(p_id uuid, p_dados jsonb)
returns void language plpgsql security definer set search_path to 'public' as $function$
declare
  n qs_closer_negocios;
  v_tipo text;
begin
  select * into n from qs_closer_negocios where id = p_id for update;
  if not found then raise exception 'negocio-nao-encontrado'; end if;
  if not closer_pode_mexer(n.closer_id) then raise exception 'sem-permissao'; end if;
  v_tipo := nullif(regexp_replace(coalesce(p_dados ->> 'tipo_venda', ''), '\D', '', 'g'), '');
  update qs_closer_negocios set
    valor_previsto  = case when p_dados ? 'valor_previsto' then nullif(p_dados ->> 'valor_previsto', '')::numeric else valor_previsto end,
    tipo_venda      = case when p_dados ? 'tipo_venda' then v_tipo else tipo_venda end,
    proxima_acao    = case when p_dados ? 'proxima_acao' then nullif(trim(p_dados ->> 'proxima_acao'), '') else proxima_acao end,
    proxima_acao_em = case when p_dados ? 'proxima_acao_em' then nullif(p_dados ->> 'proxima_acao_em', '')::timestamptz else proxima_acao_em end
   where id = p_id;
  insert into qs_closer_negocio_eventos (negocio_id, tipo, texto, autor_id)
  values (p_id, 'editado',
          coalesce(nullif(trim(p_dados ->> 'proxima_acao'), ''),
                   case when p_dados ? 'tipo_venda' and v_tipo is distinct from n.tipo_venda then 'Tipo de venda atualizado.' end,
                   'Valor/próxima ação atualizados.'),
          auth.uid());
end;
$function$;

-- Em cotação / Em negociação só com o forecast completo (igual ao Bitrix).
do $mig$
declare
  d text; d2 text;
  procura text := $a$if p_etapa = n.etapa then return; end if;$a$;
  troca text := $a$if p_etapa = n.etapa then return; end if;
  -- 0450: forecast obrigatório (tipo de venda + valor) em Em cotação e Em negociação.
  if p_etapa in ('em_cotacao','em_negociacao')
     and (nullif(n.tipo_venda, '') is null or coalesce(n.pre_venda_valor, n.valor_previsto, 0) <= 0) then
    raise exception 'forecast-incompleto';
  end if;$a$;
begin
  d := pg_get_functiondef('public.closer_negocio_mover(uuid,text,text)'::regprocedure);
  if position('forecast-incompleto' in d) > 0 then return; end if;
  d2 := replace(d, procura, troca);
  if d2 = d then raise exception '0450: trecho não achado em closer_negocio_mover'; end if;
  execute d2;
end $mig$;

-- Backfill: a reunião mais recente (não cancelada/reagendada) de cada cartão aberto.
with ult as (
  select distinct on (m.lead_id) m.lead_id,
         qs_tipo_venda_da_reuniao(m.venda_tipo, m.produto::text, m.expedicao_id) tipo,
         case when coalesce(m.venda_valor, 0) > 0 then m.venda_valor
              when m.expedicao_id is not null then qs_preco_expedicao(m.expedicao_id) end valor
    from qs_meetings m
   where m.status not in ('cancelada', 'reagendada')
   order by m.lead_id, m.scheduled_at desc
)
update qs_closer_negocios n set
  tipo_venda     = coalesce(n.tipo_venda, u.tipo),
  valor_previsto = coalesce(n.valor_previsto, u.valor)
  from ult u
 where u.lead_id = n.lead_id
   and n.arquivado_em is null and n.consolidada_em is null
   and n.etapa not in ('venda_realizada', 'venda_cancelada', 'perdido', 'aguardando_emissao')
   and ((n.tipo_venda is null and u.tipo is not null) or (n.valor_previsto is null and u.valor is not null));

-- A regra "o tipo do desfecho manda na etapa" (agendou expedição, saiu pacote →
-- Em cotação) foi pra 0448, que ainda não estava aplicada em 02/12.
