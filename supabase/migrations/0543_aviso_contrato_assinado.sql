-- 0543_aviso_contrato_assinado.sql
-- -----------------------------------------------------------------------------
-- AVISO DE CONTRATO ASSINADO (Toni, 23/12/2026): "tem algum aviso quando o
-- passageiro assina?". Não tinha. O ZapSign avisava o QS, o QS gravava o status
-- e pronto — quem mandou o contrato só descobria abrindo o cartão. O único
-- aviso real era o e-mail que o ZapSign manda pro assinante da agência.
--
-- Agora, quando um contrato entra em 'assinado', o sino do QS toca pra:
--   • quem ENVIOU o contrato (qs_contratos.enviado_por);
--   • o CLOSER dono do cartão (qs_closer_negocios.closer_id).
--
-- Vale pros três caminhos que mudam o status: o webhook do ZapSign, a rede de
-- segurança de hora em hora (conferirContratosAbertos) e o "Assinou por fora"
-- do modo manual — porque o gatilho é na TABELA, não na rota.
--
-- REGRAS DA CASA (0196)
--   • Nunca avisa 2x: chave única (user_id, 'contrato_assinado:<contrato>').
--   • Nunca avisa quem fez a ação (auth.uid()) — no "Assinou por fora", quem
--     marcou não recebe. Pelo webhook auth.uid() é null: todo mundo recebe.
--   • Gatilho NUNCA derruba a ação principal: qualquer erro vira warning e o
--     contrato segue gravado.
--
-- Idempotente (pode rodar de novo).
-- -----------------------------------------------------------------------------

create or replace function public.qs_aviso_contrato_assinado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_closer  uuid;
  v_lead    uuid;
  v_cartao  uuid;
  v_nome    text;
  v_viagem  text;
  v_link    text;
  v_texto   text;
  v_total   int;
  v_assin   int;
  u         uuid;
begin
  begin
    select n.closer_id, n.lead_id into v_closer, v_lead
      from qs_closer_negocios n
     where n.id = new.negocio_id;

    -- O cartão do Kanban (funil Comercial 1) é onde o bloco Contrato mora.
    if v_lead is not null then
      select k.id into v_cartao
        from kb_cartoes k
       where k.lead_id = v_lead and k.funil_id = 'bx-0'
       limit 1;
    end if;

    v_link := case
      when v_cartao is not null then '#kanban/bx-0?de=closer&cartao=' || v_cartao
      else '#closer/pipeline/' || new.negocio_id
    end;

    v_nome   := nullif(btrim(coalesce(new.campos->>'nome', '')), '');
    -- Contrato de expedição guarda 'expedicao'; o de pacote guarda 'destino'.
    v_viagem := nullif(btrim(coalesce(nullif(new.campos->>'expedicao', ''), new.campos->>'destino', '')), '');

    -- 0352: um contrato por pessoa. Na família vale dizer quanto já voltou.
    select count(*) filter (where vp.removida_em is null
                              and vp.contrato_status in ('enviado','visualizado','assinado','recusado')),
           count(*) filter (where vp.removida_em is null and vp.contrato_status = 'assinado')
      into v_total, v_assin
      from qs_venda_pessoas vp
     where vp.venda_id = (select v.id from qs_vendas v
                           where v.negocio_id = new.negocio_id
                           order by v.criado_em desc limit 1);

    v_texto := coalesce(v_nome, 'O cliente') || ' assinou o contrato'
      || coalesce(' de ' || v_viagem, '') || '. O PDF assinado já está no cartão.'
      || case when coalesce(v_total, 0) > 1
              then ' Contratos assinados: ' || v_assin || ' de ' || v_total || '.'
              else '' end;

    for u in
      select x from (values (new.enviado_por), (v_closer)) t(x)
       where x is not null and x is distinct from auth.uid()
    loop
      perform qs_aviso_criar(
        u, 'contrato', 'comercial',
        'Contrato assinado' || coalesce(' — ' || v_nome, ''),
        v_texto, v_link, 'qs_contratos', new.id::text,
        'contrato_assinado:' || new.id);
    end loop;
  exception when others then
    raise warning '[qs_avisos] contrato assinado %: %', new.id, sqlerrm;
  end;
  return null;
end $$;

revoke execute on function public.qs_aviso_contrato_assinado() from public, anon, authenticated;

drop trigger if exists zz_aviso_contrato_assinado on qs_contratos;
create trigger zz_aviso_contrato_assinado
after update on qs_contratos
for each row
when (new.status = 'assinado' and old.status is distinct from 'assinado')
execute function public.qs_aviso_contrato_assinado();

-- Conferência: deve dar true.
select exists (
  select 1 from pg_trigger
   where tgname = 'zz_aviso_contrato_assinado'
     and tgrelid = 'public.qs_contratos'::regclass
) as ok;
