-- 0441_exp_pronta_app.sql
-- -----------------------------------------------------------------------------
-- "PRONTA PRO APP" (01/12, Fase 2 do app do viajante).
-- O app do viajante lê do QS roteiro, voos, hospedagem/quarto, informações,
-- documentos e a ficha de cada viajante. Esta migration dá ao Operacional a
-- régua do ciclo da expedição, por etapa, com critérios OBJETIVOS:
--
--   Montagem → Vendas e passageiros → Documentos → Quartos (Hospedagem no pacote)
--   → Voos → Roteiro e informações → Pré-embarque → Em viagem → Pós-viagem
--
--   exp_prontidao_app_fatos(id)  → jsonb com as contagens (interna, sem grant)
--   exp_prontidao_app(id)        → jsonb {pct, nivel, abre_vazio, etapas[{pct, itens[{ok, falta, alvo}]}], fatos}
--   exp_prontidao_app_lista()    → jsonb[] das expedições/pacotes futuros ou em andamento
--
-- ESPELHO de src/expedicoes/lib/prontidaoApp.ts (a tela calcula igual quando esta
-- função ainda não existe). Mudou regra aqui → mude lá e no teste.
-- Acesso: só quem tem ops_tem_acesso() (padrão da 0126). Sem grant pra anon.
-- Só leitura: não grava nada, não cria tabela.
-- -----------------------------------------------------------------------------

create or replace function public.exp_prontidao_app_fatos(p_expedicao_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with e as (
    select * from expedicoes where id = p_expedicao_id
  ),
  hoje as (select (now() at time zone 'America/Sao_Paulo')::date as d),
  pax as (
    select p.* from passageiros p
    where p.expedicao_id = p_expedicao_id and p.status_reserva in ('Confirmado', 'Pré-reserva')
  ),
  req as (
    select r.* from passageiro_requisitos r join pax on pax.id = r.passageiro_id
  ),
  ck as (
    select c.* from checklist_itens c where c.expedicao_id = p_expedicao_id
  ),
  voo as (
    select v.* from expedicao_voos v where v.expedicao_id = p_expedicao_id and v.passageiro_id is null
  ),
  rot as (
    select r.* from roteiro_dias r where r.expedicao_id = p_expedicao_id
  ),
  qt as (
    select q.* from quartos q where q.expedicao_id = p_expedicao_id
  )
  select jsonb_build_object(
    'id', e.id,
    'codigo', e.codigo,
    'nome', e.nome,
    'tipo', coalesce(e.tipo, 'expedicao'),
    'status', e.status,
    'data_embarque', e.data_embarque,
    'data_retorno', e.data_retorno,
    'pax_planejados', coalesce(e.pax_planejados, 0),
    'tem_resp_op', e.responsavel_operacional_id is not null,
    'n_grupos', (select count(*) from grupos_expedicao g where g.expedicao_id = e.id),
    'pax_sem_grupo', (select count(*) from pax where pax.grupo_id is null),
    'pax_ativos', (select count(*) from pax),
    'pagantes', (select count(*) from pax where pax.tipo = 'Pagante'),
    'pagantes_sem_valor', (select count(*) from pax where pax.tipo = 'Pagante' and coalesce(pax.valor_contratado_brl, 0) <= 0),
    'pax_com_saldo', (select count(*) from pax where pax.tipo = 'Pagante' and coalesce(pax.saldo_brl, 0) > 0),
    'lideres', (select count(*) from pax where pax.tipo = 'Líder'),
    'pax_ficha_incompleta', (select count(*) from pax where
        coalesce(btrim(pax.nome_completo), '') = ''
        or pax.data_nascimento is null
        or (coalesce(btrim(pax.cpf), '') = '' and coalesce(btrim(pax.passaporte), '') = '')
        or (coalesce(btrim(pax.telefone), '') = '' and coalesce(btrim(pax.email), '') = '')),
    'pax_liberados', (select count(*) from pax where coalesce(pax.liberado_expedamigo, false)),
    'pax_sem_emergencia', (select count(*) from pax where coalesce(btrim(pax.contato_emergencia_nome), '') = '' or coalesce(btrim(pax.contato_emergencia_fone), '') = ''),
    'pax_sem_requisitos', (select count(*) from pax where not exists (select 1 from req where req.passageiro_id = pax.id)),
    'req_obrig_total', (select count(*) from req where req.obrigatoriedade = 'Obrigatório'),
    'req_obrig_ok', (select count(*) from req where req.obrigatoriedade = 'Obrigatório' and req.status in ('Aprovado', 'Dispensado')),
    'req_problema', (select count(*) from req where req.status in ('Vencido', 'Reprovado')),
    'quartos', (select count(*) from qt),
    'quartos_incompletos', (select count(*) from qt where coalesce(btrim(qt.hotel_cidade), '') = '' or qt.check_in is null or qt.check_out is null),
    'pax_sem_quarto', (select count(*) from pax where pax.quarto_id is null and not exists (select 1 from passageiro_quarto pq where pq.passageiro_id = pax.id)),
    'tem_voucher', e.hospedagem_voucher_arquivo_id is not null,
    'roteiro_total', (select count(*) from rot),
    'roteiro_dias_base', (select count(distinct rot.dia) from rot where rot.extensao_id is null),
    'roteiro_dias_sem_texto', (select count(*) from rot where coalesce(btrim(rot.titulo), '') = '' or coalesce(btrim(rot.descricao), '') = ''),
    'roteiro_dias_hospedagem', (select count(*) from rot where coalesce(btrim(rot.hospedagem), '') <> ''),
    'voos_grupo', (select count(*) from voo),
    'voos_incompletos', (select count(*) from voo where coalesce(btrim(voo.companhia), '') = '' or coalesce(btrim(voo.numero_voo), '') = ''
        or coalesce(btrim(voo.origem), '') = '' or coalesce(btrim(voo.destino), '') = '' or coalesce(btrim(voo.partida), '') = ''),
    'voos_sem_localizador', (select count(*) from voo where coalesce(btrim(voo.localizador), '') = ''),
    'info', (select count(*) from expedicao_info i where i.expedicao_id = e.id),
    'avisos', (select count(*) from expedicao_avisos a where a.expedicao_id = e.id),
    'ck_total', (select count(*) from ck),
    'ck_atrasadas', (select count(*) from ck, hoje where ck.status <> 'Concluído' and ck.prazo is not null and ck.prazo < hoje.d),
    'ck_semana_pend', (select count(*) from ck where ck.etapa = 'Na semana' and ck.status <> 'Concluído'),
    'ck_pos_total', (select count(*) from ck where ck.etapa = 'Pós-viagem'),
    'ck_pos_pend', (select count(*) from ck where ck.etapa = 'Pós-viagem' and ck.status <> 'Concluído'),
    'roteiro_lider_dias', (select count(*) from roteiro_lider_dias rl where rl.expedicao_id = e.id)
  )
  from e;
$$;

revoke all on function public.exp_prontidao_app_fatos(uuid) from public, anon, authenticated;

-- Um item da régua (interna).
create or replace function public._exp_papp_item(
  p_etapa text, p_id text, p_rotulo text, p_parcial numeric, p_detalhe text, p_falta text, p_aba text, p_secao text
) returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_id, 'etapa', p_etapa, 'rotulo', p_rotulo,
    'ok', greatest(0, least(1, p_parcial)) >= 1,
    'parcial', greatest(0, least(1, p_parcial)),
    'peso', 1,
    'detalhe', p_detalhe,
    'falta', case when greatest(0, least(1, p_parcial)) >= 1 then null else p_falta end,
    'alvo', jsonb_build_object('aba', p_aba, 'secao', p_secao)
  );
$$;

revoke all on function public._exp_papp_item(text, text, text, numeric, text, text, text, text) from public, anon, authenticated;

-- "3 passageiros sem quarto" / "1 passageiro sem quarto" (interna).
create or replace function public._exp_papp_plural(p_q bigint, p_um text, p_varios text)
returns text language sql immutable set search_path = public
as $$ select p_q::text || ' ' || case when p_q = 1 then p_um else p_varios end; $$;

revoke all on function public._exp_papp_plural(bigint, text, text) from public, anon, authenticated;

create or replace function public.exp_prontidao_app(p_expedicao_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  f jsonb;
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  pacote boolean;
  emb date; ret date;
  dias_para int; dias_viagem int := 0;
  fase text;
  perto boolean;
  ativos bigint; q bigint; voos bigint; base bigint; rt bigint; t bigint; x bigint;
  itens jsonb := '[]'::jsonb;
  etapas jsonb := '[]'::jsonb;
  et text; its jsonb; raw numeric; soma numeric := 0; n_contam int := 0;
  pct int; vazios jsonb := '[]'::jsonb;
  ordem text[] := array['montagem','vendas','documentos','quartos','voos','roteiro','pre_embarque','em_viagem','pos_viagem'];
  rotulos jsonb := jsonb_build_object('montagem','Montagem','vendas','Vendas e passageiros','documentos','Documentos','quartos','Quartos',
    'voos','Voos','roteiro','Roteiro e informações','pre_embarque','Pré-embarque','em_viagem','Em viagem','pos_viagem','Pós-viagem');
  motivos jsonb := jsonb_build_object('documentos','Sem passageiros ainda','pre_embarque','Conta a partir de 120 dias do embarque',
    'em_viagem','Conta durante a viagem','pos_viagem','Conta depois do retorno');
begin
  if not ops_tem_acesso() then
    raise exception 'sem acesso ao Operacional' using errcode = '42501';
  end if;

  f := exp_prontidao_app_fatos(p_expedicao_id);
  if f is null then return null; end if;

  pacote := f->>'tipo' = 'pacote';
  emb := (f->>'data_embarque')::date;
  ret := (f->>'data_retorno')::date;
  dias_para := case when emb is null then null else emb - hoje end;
  fase := case when emb is null then 'sem_data' when ret is not null and ret < hoje then 'concluida' when emb <= hoje then 'em_viagem' else 'futura' end;
  if emb is not null and ret is not null and ret >= emb then dias_viagem := ret - emb + 1; end if;
  perto := dias_para is not null and dias_para <= 120;
  ativos := (f->>'pax_ativos')::bigint;
  q := (f->>'quartos')::bigint;
  voos := (f->>'voos_grupo')::bigint;
  base := (f->>'roteiro_dias_base')::bigint;
  rt := (f->>'roteiro_total')::bigint;

  -- 1. Montagem
  itens := itens || _exp_papp_item('montagem','m_datas','Datas de embarque e retorno',
    case when emb is not null and ret is not null and ret >= emb then 1 else 0 end,
    case when emb is not null and ret is not null and ret >= emb then 'ok' else 'faltando' end,
    'Preencher embarque e retorno (retorno depois do embarque)','geral','editar');
  itens := itens || _exp_papp_item('montagem','m_vagas','Vagas planejadas',
    case when (f->>'pax_planejados')::int > 0 then 1 else 0 end, f->>'pax_planejados', 'Informar quantas vagas a viagem tem','geral','editar');
  itens := itens || _exp_papp_item('montagem','m_resp','Responsável operacional',
    case when (f->>'tem_resp_op')::boolean then 1 else 0 end, case when (f->>'tem_resp_op')::boolean then 'ok' else 'sem' end,
    'Escolher o responsável operacional','geral','editar');
  if (f->>'n_grupos')::int > 0 and ativos > 0 then
    x := (f->>'pax_sem_grupo')::bigint;
    itens := itens || _exp_papp_item('montagem','m_turmas','Todos numa turma (G1/G2…)', (ativos - x)::numeric / ativos,
      (ativos - x) || '/' || ativos, _exp_papp_plural(x, 'passageiro sem turma', 'passageiros sem turma'),
      case when pacote then 'passageiros' else 'logistica' end, case when pacote then null else 'divisoes' end);
  end if;
  if not pacote then
    t := (f->>'ck_total')::bigint;
    itens := itens || _exp_papp_item('montagem','m_checklist','Checklist da operação criado', case when t > 0 then 1 else 0 end,
      case when t > 0 then t || ' tarefas' else 'vazio' end, 'Gerar o checklist a partir do padrão','checklist',null);
  end if;

  -- 2. Vendas e passageiros
  itens := itens || _exp_papp_item('vendas','v_pax','Passageiros cadastrados', case when ativos > 0 then 1 else 0 end, ativos::text,
    'Nenhum passageiro confirmado ou pré-reservado','passageiros',null);
  if not pacote then
    x := (f->>'lideres')::bigint;
    itens := itens || _exp_papp_item('vendas','v_lider','Líder escalado', case when x > 0 then 1 else 0 end, x::text,
      'Cadastrar o líder como passageiro do tipo Líder','passageiros',null);
  end if;
  t := (f->>'pagantes')::bigint;
  if t > 0 then
    x := (f->>'pagantes_sem_valor')::bigint;
    itens := itens || _exp_papp_item('vendas','v_valor','Pagantes com valor contratado', (t - x)::numeric / t, (t - x) || '/' || t,
      _exp_papp_plural(x, 'pagante sem valor', 'pagantes sem valor'),'financeiro',null);
  end if;
  if ativos > 0 then
    x := (f->>'pax_ficha_incompleta')::bigint;
    itens := itens || _exp_papp_item('vendas','v_ficha','Ficha do viajante completa', (ativos - x)::numeric / ativos, (ativos - x) || '/' || ativos,
      _exp_papp_plural(x, 'ficha incompleta', 'fichas incompletas') || ' (nascimento, CPF/passaporte ou contato)','passageiros',null);
    x := (f->>'pax_liberados')::bigint;
    itens := itens || _exp_papp_item('vendas','v_acesso','Acesso ao app liberado', x::numeric / ativos, x || '/' || ativos,
      _exp_papp_plural(ativos - x, 'passageiro sem acesso', 'passageiros sem acesso') || ' ao app','portal','app-acesso');
  end if;

  -- 3. Documentos
  if ativos > 0 then
    x := (f->>'pax_sem_requisitos')::bigint;
    itens := itens || _exp_papp_item('documentos','d_req','Requisitos gerados pra todos', (ativos - x)::numeric / ativos, (ativos - x) || '/' || ativos,
      _exp_papp_plural(x, 'passageiro sem lista de documentos', 'passageiros sem lista de documentos'),'passageiros',null);
    t := (f->>'req_obrig_total')::bigint;
    if perto and t > 0 then
      x := (f->>'req_obrig_ok')::bigint;
      itens := itens || _exp_papp_item('documentos','d_aprov','Documentos obrigatórios aprovados', x::numeric / t, x || '/' || t,
        _exp_papp_plural(t - x, 'documento obrigatório pendente', 'documentos obrigatórios pendentes'),'passageiros',null);
    end if;
    x := (f->>'req_problema')::bigint;
    itens := itens || _exp_papp_item('documentos','d_problema','Nenhum documento vencido ou reprovado', case when x = 0 then 1 else 0 end, x::text,
      _exp_papp_plural(x, 'documento vencido/reprovado', 'documentos vencidos/reprovados'),'passageiros',null);
  end if;

  -- 4. Quartos (expedição) / Hospedagem (pacote)
  if not pacote then
    itens := itens || _exp_papp_item('quartos','q_quartos','Quartos cadastrados', case when q > 0 then 1 else 0 end, q::text,
      'Montar os quartos do rooming','logistica','rooming');
    if q > 0 then
      x := (f->>'quartos_incompletos')::bigint;
      itens := itens || _exp_papp_item('quartos','q_dados','Hotel e datas em todos os quartos', (q - x)::numeric / q, (q - x) || '/' || q,
        _exp_papp_plural(x, 'quarto sem hotel ou datas', 'quartos sem hotel ou datas'),'logistica','rooming');
      if ativos > 0 then
        x := (f->>'pax_sem_quarto')::bigint;
        itens := itens || _exp_papp_item('quartos','q_alocados','Todos alocados num quarto', (ativos - x)::numeric / ativos, (ativos - x) || '/' || ativos,
          _exp_papp_plural(x, 'passageiro sem quarto', 'passageiros sem quarto'),'logistica','rooming');
      end if;
    end if;
  else
    itens := itens || _exp_papp_item('quartos','q_hosp','Hospedagem informada nos dias',
      case when (f->>'roteiro_dias_hospedagem')::int > 0 or q > 0 then 1 else 0 end,
      case when (f->>'roteiro_dias_hospedagem')::int > 0 or q > 0 then 'ok' else 'vazio' end,
      'Preencher a hospedagem nos dias do roteiro','portal','app-roteiro');
  end if;
  itens := itens || _exp_papp_item('quartos','q_voucher','Voucher da hospedagem anexado',
    case when (f->>'tem_voucher')::boolean then 1 else 0 end, case when (f->>'tem_voucher')::boolean then 'anexado' else 'sem' end,
    'Anexar o voucher da hospedagem','portal','app-hospedagem');

  -- 5. Voos
  itens := itens || _exp_papp_item('voos','f_voos','Voos do grupo (ida e volta)', least(voos, 2)::numeric / 2, voos::text,
    case when voos > 0 then 'Só 1 voo cadastrado (falta ida ou volta)' else 'Cadastrar os voos do grupo' end,'portal','app-voos');
  if voos > 0 then
    x := (f->>'voos_incompletos')::bigint;
    itens := itens || _exp_papp_item('voos','f_dados','Voos com companhia, número, trecho e horário', (voos - x)::numeric / voos, (voos - x) || '/' || voos,
      _exp_papp_plural(x, 'voo incompleto', 'voos incompletos'),'portal','app-voos');
  end if;

  -- 6. Roteiro e informações
  itens := itens || _exp_papp_item('roteiro','r_dias','Roteiro dia a dia cobre a viagem',
    case when dias_viagem > 0 then base::numeric / dias_viagem when base > 0 then 1 else 0 end,
    case when dias_viagem > 0 then least(base, dias_viagem) || '/' || dias_viagem || ' dias' else base::text end,
    case when dias_viagem > 0 then _exp_papp_plural(greatest(0, dias_viagem - base), 'dia sem roteiro', 'dias sem roteiro') else 'Montar o roteiro dia a dia' end,
    'portal','app-roteiro');
  if rt > 0 then
    x := (f->>'roteiro_dias_sem_texto')::bigint;
    itens := itens || _exp_papp_item('roteiro','r_texto','Dias com título e descrição', (rt - x)::numeric / rt, (rt - x) || '/' || rt,
      _exp_papp_plural(x, 'dia sem título ou descrição', 'dias sem título ou descrição'),'portal','app-roteiro');
  end if;
  itens := itens || _exp_papp_item('roteiro','r_info','Informações do destino', case when (f->>'info')::int > 0 then 1 else 0 end, f->>'info',
    'Escrever as informações do destino (clima, moeda, tomada…)','portal','app-info');
  itens := itens || _exp_papp_item('roteiro','r_avisos','Avisos pro grupo', case when (f->>'avisos')::int > 0 then 1 else 0 end, f->>'avisos',
    'Publicar pelo menos um aviso (ex.: o que levar)','portal','app-avisos');

  -- 7. Pré-embarque (a partir de 120 dias do embarque)
  if perto then
    if ativos > 0 then
      x := (f->>'pax_sem_emergencia')::bigint;
      itens := itens || _exp_papp_item('pre_embarque','p_emerg','Contato de emergência de todos', (ativos - x)::numeric / ativos, (ativos - x) || '/' || ativos,
        _exp_papp_plural(x, 'passageiro sem contato de emergência', 'passageiros sem contato de emergência'),'passageiros',null);
    end if;
    if (f->>'ck_total')::int > 0 then
      x := (f->>'ck_atrasadas')::bigint;
      itens := itens || _exp_papp_item('pre_embarque','p_checklist','Checklist sem tarefa atrasada', case when x = 0 then 1 else 0 end, x::text,
        _exp_papp_plural(x, 'tarefa atrasada', 'tarefas atrasadas') || ' no checklist','checklist',null);
    end if;
    if not pacote then
      x := (f->>'roteiro_lider_dias')::bigint;
      itens := itens || _exp_papp_item('pre_embarque','p_lider','Roteiro do líder montado', case when x > 0 then 1 else 0 end, x::text,
        'Montar o roteiro do líder','logistica','roteiro');
    end if;
    if voos > 0 then
      x := (f->>'voos_sem_localizador')::bigint;
      itens := itens || _exp_papp_item('pre_embarque','p_localizador','Localizador nos voos', (voos - x)::numeric / voos, (voos - x) || '/' || voos,
        _exp_papp_plural(x, 'voo sem localizador', 'voos sem localizador'),'portal','app-voos');
    end if;
  end if;

  -- 8. Em viagem
  if fase in ('em_viagem', 'concluida') and (f->>'ck_total')::int > 0 then
    x := (f->>'ck_semana_pend')::bigint;
    itens := itens || _exp_papp_item('em_viagem','e_semana','Tarefas da semana do embarque concluídas', case when x = 0 then 1 else 0 end, x::text,
      _exp_papp_plural(x, 'tarefa de "Na semana" aberta', 'tarefas de "Na semana" abertas'),'checklist',null);
  end if;

  -- 9. Pós-viagem
  if fase = 'concluida' then
    if (f->>'ck_pos_total')::int > 0 then
      x := (f->>'ck_pos_pend')::bigint;
      itens := itens || _exp_papp_item('pos_viagem','o_checklist','Tarefas de pós-viagem concluídas', case when x = 0 then 1 else 0 end, x::text,
        _exp_papp_plural(x, 'tarefa de pós-viagem aberta', 'tarefas de pós-viagem abertas'),'checklist',null);
    end if;
    if (f->>'pagantes')::int > 0 then
      x := (f->>'pax_com_saldo')::bigint;
      itens := itens || _exp_papp_item('pos_viagem','o_saldo','Saldos quitados', case when x = 0 then 1 else 0 end, x::text,
        _exp_papp_plural(x, 'pagante com saldo em aberto', 'pagantes com saldo em aberto'),'financeiro',null);
    end if;
  end if;

  -- Etapas: % = média ponderada dos itens; total = média das etapas que contam.
  foreach et in array ordem loop
    select coalesce(jsonb_agg(i), '[]'::jsonb) into its from jsonb_array_elements(itens) i where i->>'etapa' = et;
    select case when count(*) = 0 then null else sum((i->>'parcial')::numeric * (i->>'peso')::numeric) / sum((i->>'peso')::numeric) end
      into raw from jsonb_array_elements(its) i;
    if raw is not null then soma := soma + raw; n_contam := n_contam + 1; end if;
    etapas := etapas || jsonb_build_object(
      'id', et,
      'rotulo', case when et = 'quartos' and pacote then 'Hospedagem' else rotulos->>et end,
      'aplicavel', raw is not null,
      'motivo', case when raw is null then coalesce(motivos->>et, 'Nada a conferir') end,
      'pct', case when raw is null then null else round(raw * 100)::int end,
      'completa', raw is not null and not exists (select 1 from jsonb_array_elements(its) i where not (i->>'ok')::boolean),
      'itens', its
    );
  end loop;

  pct := case when n_contam = 0 then 0 else round(soma / n_contam * 100)::int end;
  if rt = 0 then vazios := vazios || '"roteiro"'::jsonb; end if;
  if voos = 0 then vazios := vazios || '"voos"'::jsonb; end if;
  if (f->>'info')::int = 0 then vazios := vazios || '"informações"'::jsonb; end if;

  return jsonb_build_object(
    'expedicao_id', f->>'id',
    'codigo', f->>'codigo',
    'nome', f->>'nome',
    'tipo', f->>'tipo',
    'data_embarque', emb,
    'data_retorno', ret,
    'fase', fase,
    'dias_para_embarque', dias_para,
    'pct', pct,
    'nivel', case when pct >= 90 then 'pronta' when pct >= 60 then 'quase' else 'falta' end,
    'abre_vazio', jsonb_array_length(vazios) > 0,
    'vazios', vazios,
    'faltam', (select count(*) from jsonb_array_elements(itens) i where not (i->>'ok')::boolean),
    'etapas', etapas,
    'fonte', 'banco',
    'fatos', f
  );
end;
$$;

-- Todas as futuras ou em andamento (retorno >= hoje, ou sem data), menos canceladas.
-- Ordem: embarque mais próximo; empate → pior %.
create or replace function public.exp_prontidao_app_lista()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  out jsonb;
begin
  if not ops_tem_acesso() then
    raise exception 'sem acesso ao Operacional' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(r - 'fatos' order by (r->>'data_embarque') is null, r->>'data_embarque', (r->>'pct')::int), '[]'::jsonb)
    into out
    from (
      select exp_prontidao_app(e.id) as r
      from expedicoes e
      where e.status is distinct from 'Cancelada'
        and (coalesce(e.data_retorno, e.data_embarque) >= hoje or e.data_embarque is null)
    ) s;
  return out;
end;
$$;

revoke all on function public.exp_prontidao_app(uuid) from public, anon;
revoke all on function public.exp_prontidao_app_lista() from public, anon;
grant execute on function public.exp_prontidao_app(uuid) to authenticated;
grant execute on function public.exp_prontidao_app_lista() to authenticated;
