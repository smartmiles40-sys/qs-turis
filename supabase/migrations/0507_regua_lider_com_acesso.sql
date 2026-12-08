-- 0507 — Régua "Pronta pro app": o item do líder vira "Líder com acesso à Área do Líder" (08/12/2026)
--
-- Bruno (08/12): "a ideia é que todo líder tenha um acesso com todas as informações dos
-- viajantes". A Área do Líder (sistema-expedicoes.vercel.app/lider) já mostra tudo dos
-- viajantes; o que faltava era a régua cobrar que o líder CONSIGA entrar. O roteiro do
-- líder saiu da tela do QS (Logística = só Rooming, 1bdecb8), então "Roteiro do líder
-- montado" deixou de fazer sentido.
--   fatos: + lideres_com_acesso (líder com linha em acesso_senhas com senha ou provisória)
--   item p_lider: x/y líderes com acesso; leva pra aba Passageiros.
-- Espelho em src/expedicoes/lib/prontidaoApp.ts.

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
    'roteiro_lider_dias', (select count(*) from roteiro_lider_dias rl where rl.expedicao_id = e.id),
    -- 0507: líderes que já conseguem entrar na Área do Líder (senha criada ou link/provisória ativa)
    'lideres_com_acesso', (select count(*) from pax join acesso_senhas s on s.cpf = regexp_replace(coalesce(pax.cpf, ''), '\D', '', 'g')
        where pax.tipo = 'Líder' and (s.senha_hash is not null or s.senha_provisoria is not null))
  )
  from e;
$$;

revoke all on function public.exp_prontidao_app_fatos(uuid) from public, anon, authenticated;

-- exp_prontidao_app: troca só o bloco do item p_lider (o resto da função fica igual à 0441).
do $do$
declare d text; novo text;
begin
  d := pg_get_functiondef('public.exp_prontidao_app(uuid)'::regprocedure);
  novo := replace(d, '      x := (f->>''roteiro_lider_dias'')::bigint;
      itens := itens || _exp_papp_item(''pre_embarque'',''p_lider'',''Roteiro do líder montado'', case when x > 0 then 1 else 0 end, x::text,
        ''Montar o roteiro do líder'',''logistica'',''roteiro'');', '      x := coalesce((f->>''lideres_com_acesso'')::bigint, 0);
      itens := itens || _exp_papp_item(''pre_embarque'',''p_lider'',''Líder com acesso à Área do Líder'',
        case when (f->>''lideres'')::bigint > 0 then least(1, x::numeric / (f->>''lideres'')::bigint) else 0 end, x || ''/'' || (f->>''lideres''),
        case when (f->>''lideres'')::bigint = 0 then ''Cadastrar o líder (passageiro do tipo Líder) e mandar o link de acesso''
             else ''Mandar o link de acesso pro líder (Acessos ao ExpedAmigo → Link de acesso)'' end,''passageiros'',null);');
  if novo = d then raise exception '0507: bloco do p_lider não encontrado em exp_prontidao_app'; end if;
  if position('declare' in novo) = 0 then raise exception '0507: função sem declare'; end if;
  execute novo;
end $do$;
