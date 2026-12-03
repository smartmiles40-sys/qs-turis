-- 0456 — Vacina UNIVERSAL da pessoa (porte do aac9741 do app antigo).
--
-- O Certificado de Febre Amarela (arquivo + validade + aprovação) vale pra TODAS as
-- expedições da pessoa; o requisito "Vacina" continua sendo uma instância por expedição
-- porque um destino pode DISPENSAR a vacina.
--   - "Dispensado" é decisão POR DESTINO → nunca é tocado nem propagado.
--   - HERANÇA (_exp_espalhar_vacina): slot ainda sem arquivo herda certificado + validade +
--     aprovação da pessoa (usado pelos gatilhos ao semear requisitos de uma expedição nova).
--   - ESPELHO (exp_propagar_vacina): mexeu no arquivo/status/validade numa expedição,
--     vale em todas as outras linhas da pessoa (sobrescreve).
-- Mesma regra do TS em src/expedicoes/lib/prontidao/vacina-sync.ts.

-- Núcleo: aplica um patch (arquivo_id/status/validade) nos slots "Vacina" da pessoa.
create or replace function public._exp_propagar_vacina(p_cpf text, p_patch jsonb, p_sobrescrever boolean, p_exceto uuid default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare
  v_dig text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_status text := p_patch->>'status';
  v_prop_status boolean := (p_patch ? 'status') and coalesce(v_status, '') <> '' and v_status <> 'Dispensado';
  n integer := 0;
begin
  if length(v_dig) <> 11 then return 0; end if;
  if not (p_patch ? 'arquivo_id' or p_patch ? 'validade' or v_prop_status) then return 0; end if;
  update passageiro_requisitos pr
     set arquivo_id = case when p_patch ? 'arquivo_id' then nullif(p_patch->>'arquivo_id', '')::uuid else pr.arquivo_id end,
         validade   = case when p_patch ? 'validade' then nullif(p_patch->>'validade', '')::date else pr.validade end,
         status     = case when v_prop_status then v_status::status_requisito else pr.status end,
         verificado_em = case when v_prop_status and v_status in ('Aprovado', 'Reprovado') then now() else pr.verificado_em end
    from passageiros p
   where p.id = pr.passageiro_id
     and regexp_replace(coalesce(p.cpf, ''), '\D', '', 'g') = v_dig
     and pr.tipo = 'Vacina'
     and pr.status <> 'Dispensado'
     and (p_exceto is null or pr.id <> p_exceto)
     and (p_sobrescrever or pr.arquivo_id is null);
  get diagnostics n = row_count;
  return n;
end $function$;

-- HERANÇA: preenche os slots vazios com o estado canônico da pessoa.
create or replace function public._exp_espalhar_vacina(p_cpf text, p_cert uuid default null)
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare
  v_dig text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_ids uuid[];
  v_cert uuid := p_cert;
  v_validade date;
  v_status text;
begin
  if length(v_dig) <> 11 then return 0; end if;
  select array_agg(id) into v_ids from passageiros where regexp_replace(coalesce(cpf, ''), '\D', '', 'g') = v_dig;
  if v_ids is null then return 0; end if;
  if v_cert is null then
    select arquivo_id into v_cert from passageiro_requisitos
     where passageiro_id = any(v_ids) and tipo = 'Vacina' and arquivo_id is not null
     order by updated_at desc nulls last limit 1;
  end if;
  if v_cert is null then
    select id into v_cert from arquivos
     where passageiro_id = any(v_ids) and descricao ilike '%Febre Amarela%' order by created_at desc limit 1;
  end if;
  if v_cert is null then return 0; end if;
  -- Validade canônica: a mais recente não-nula. Status: Aprovado se algum slot já foi aprovado.
  select max(validade) into v_validade from passageiro_requisitos
   where passageiro_id = any(v_ids) and tipo = 'Vacina' and status <> 'Dispensado';
  v_status := case when exists (select 1 from passageiro_requisitos
                                 where passageiro_id = any(v_ids) and tipo = 'Vacina' and status = 'Aprovado')
                   then 'Aprovado' else 'Enviado' end;
  return _exp_propagar_vacina(
    v_dig,
    jsonb_strip_nulls(jsonb_build_object('arquivo_id', v_cert, 'status', v_status, 'validade', v_validade)),
    false);
end $function$;

-- ESPELHO: chamado pela tela depois de salvar o requisito "Vacina" de uma linha.
-- Lê o estado já gravado nessa linha e replica os campos pedidos nas outras linhas da pessoa.
create or replace function public.exp_propagar_vacina(p_requisito uuid, p_campos text[])
returns integer language plpgsql security definer set search_path to 'public' as $function$
declare r record; v_patch jsonb := '{}'::jsonb;
begin
  if not exp_tem_acesso() or is_readonly() then raise exception 'Seu perfil é só de leitura nas Expedições — essa ação não é permitida.'; end if;
  select pr.id, pr.tipo, pr.arquivo_id, pr.status, pr.validade, p.cpf
    into r
    from passageiro_requisitos pr join passageiros p on p.id = pr.passageiro_id
   where pr.id = p_requisito;
  if not found or r.tipo::text <> 'Vacina' then return 0; end if;
  if 'arquivo_id' = any(p_campos) then v_patch := v_patch || jsonb_build_object('arquivo_id', r.arquivo_id); end if;
  if 'validade' = any(p_campos) then v_patch := v_patch || jsonb_build_object('validade', r.validade); end if;
  if 'status' = any(p_campos) then v_patch := v_patch || jsonb_build_object('status', r.status::text); end if;
  return _exp_propagar_vacina(r.cpf, v_patch, true, r.id);
end $function$;

revoke execute on function public._exp_propagar_vacina(text, jsonb, boolean, uuid), public._exp_espalhar_vacina(text, uuid)
  from public, anon, authenticated;
revoke execute on function public.exp_propagar_vacina(uuid, text[]) from public, anon;
grant execute on function public.exp_propagar_vacina(uuid, text[]) to authenticated;
