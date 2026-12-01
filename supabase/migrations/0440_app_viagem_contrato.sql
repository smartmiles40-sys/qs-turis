-- 0440 — APP DO VIAJANTE · FASE 1: contrato único "viagem do viajante" (01/12/2026)
--
-- O app (todos os clientes: expedição, pacote de grupo e pacote personalizado do Rel)
-- lê e grava SÓ no QS, por 3 funções com assinatura FIXA (a API api/app.js chama):
--   app_viagens_da_pessoa(p_cliente_id uuid) → jsonb (array)   lista passadas + futuras
--   app_viagem(p_ref text)                   → jsonb (objeto)  o pacote completo da tela
--   app_ficha_salvar(p_ref text, p_dados jsonb) → jsonb        grava o que o viajante preenche
--
-- REF estável (opaca pro app — guardar e devolver como veio):
--   'exp:<passageiros.id>'                       expedição / pacote de grupo (1 linha por pessoa)
--   'rel:<rel_viagens.id>:<rel_clientes.id>'     pacote personalizado do Rel, por PESSOA
--   'rel:<rel_viagens.id>'                       também aceito: vale como o TITULAR (rel_viagens.cliente_id)
--   Por quê o 3º pedaço: rel_viagens é uma linha por VIAGEM (família inteira); sem a
--   pessoa, a ficha/voos de um acompanhante cairiam no titular. 15 das 147 viagens
--   futuras sem expedição têm mais de 1 passageiro.
--
-- Segurança: todas SECURITY DEFINER e SEM grant pra anon/authenticated (só service_role).
-- Quem garante que a ref é da pessoa logada é a API (Fase 4): conferir que a ref está em
-- app_viagens_da_pessoa(<cliente do login>) antes de chamar app_viagem/app_ficha_salvar.
--
-- Eventos (Fase 3, migration 0442 cria viagem_eventos DEPOIS desta): app_viagem lê de
-- forma TOLERANTE (to_regclass + EXECUTE dinâmico + exception → '[]'). A 0442 NÃO precisa
-- recriar app_viagem; basta respeitar as colunas combinadas:
--   viagem_eventos(id, viagem_ref, expedicao_id, rel_viagem_id, passageiro_id, tipo, titulo,
--                  detalhe, dados, visivel_viajante, criado_em, criado_por)
--   Casam com a viagem: viagem_ref = ref (2 ou 3 pedaços) · passageiro_id = meu ·
--   expedicao_id = minha expedição com passageiro_id nulo (aviso pro grupo todo) ·
--   rel_viagem_id = minha viagem do Rel.
--
-- NÃO APLICADA. Rollback no fim do arquivo.

-- ═════════════════════════════════════════════════════════════════════════════
-- 1) Roteiro dia a dia do pacote personalizado (quem edita: Relacionamento)
-- ═════════════════════════════════════════════════════════════════════════════
create table if not exists rel_viagem_roteiro_dias (
  id            uuid primary key default gen_random_uuid(),
  viagem_id     uuid not null references rel_viagens(id) on delete cascade,
  dia           integer not null check (dia between 1 and 400),
  data          date,
  titulo        text,
  descricao     text,
  cidade        text,
  refeicoes     text,
  hospedagem    text,
  ordem         integer not null default 0,
  criado_por    uuid,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists rel_viagem_roteiro_dias_viagem_idx on rel_viagem_roteiro_dias (viagem_id, dia, ordem);

drop trigger if exists trg_rel_viagem_roteiro_dias_toca on rel_viagem_roteiro_dias;
create or replace function _rel_roteiro_toca() returns trigger language plpgsql as $$
begin new.atualizado_em := now(); return new; end $$;
create trigger trg_rel_viagem_roteiro_dias_toca before update on rel_viagem_roteiro_dias
  for each row execute function _rel_roteiro_toca();

alter table rel_viagem_roteiro_dias enable row level security;
-- mesmo desenho de rel_viagens: lê Rel/Fin/Ops; escreve Rel com a permissão de editar viagens
drop policy if exists rel_roteiro_ler on rel_viagem_roteiro_dias;
create policy rel_roteiro_ler on rel_viagem_roteiro_dias for select to authenticated
  using ((select rel_tem_acesso()) or (select fin_tem_acesso()) or (select ops_tem_acesso()));
drop policy if exists rel_roteiro_criar on rel_viagem_roteiro_dias;
create policy rel_roteiro_criar on rel_viagem_roteiro_dias for insert to authenticated
  with check ((select rel_tem_acesso()) and qs_pode('relacionamento.editar_viagens'));
drop policy if exists rel_roteiro_mudar on rel_viagem_roteiro_dias;
create policy rel_roteiro_mudar on rel_viagem_roteiro_dias for update to authenticated
  using ((select rel_tem_acesso()) and qs_pode('relacionamento.editar_viagens'))
  with check ((select rel_tem_acesso()) and qs_pode('relacionamento.editar_viagens'));
drop policy if exists rel_roteiro_apagar on rel_viagem_roteiro_dias;
create policy rel_roteiro_apagar on rel_viagem_roteiro_dias for delete to authenticated
  using ((select rel_tem_acesso()) and qs_pode('relacionamento.editar_viagens'));
-- barreira do app antigo do cliente (0210): cliente logado não enxerga nada direto
drop policy if exists app_cliente_barreira on rel_viagem_roteiro_dias;
create policy app_cliente_barreira on rel_viagem_roteiro_dias as restrictive for all to authenticated
  using (not (select app_eh_cliente())) with check (not (select app_eh_cliente()));
revoke all on rel_viagem_roteiro_dias from anon;

-- ═════════════════════════════════════════════════════════════════════════════
-- 2) Ficha POR VIAGEM no pacote personalizado (espelha o que passageiros tem)
-- ═════════════════════════════════════════════════════════════════════════════
alter table rel_viagem_passageiros
  add column if not exists quarto_desejado            text,
  add column if not exists dividir_quarto_com         text,
  add column if not exists condicoes_medicas          text,
  add column if not exists contato_emergencia_nome    text,
  add column if not exists contato_emergencia_fone    text,
  add column if not exists contato_emergencia_vinculo text,
  add column if not exists restricoes_alimentares     text,
  add column if not exists saude                      jsonb,
  add column if not exists ficha_atualizada_em        timestamptz;

-- ═════════════════════════════════════════════════════════════════════════════
-- 3) Ajudantes internos (sem grant pra ninguém além do dono/service_role)
-- ═════════════════════════════════════════════════════════════════════════════

/** Hoje em São Paulo. */
create or replace function _app_hoje() returns date language sql stable as
  $$ select (now() at time zone 'America/Sao_Paulo')::date $$;

/** 'proxima' | 'em_andamento' | 'passada'. */
create or replace function _app_fase(p_ida date, p_volta date) returns text language sql stable as $$
  select case when coalesce(p_volta, p_ida) is not null and coalesce(p_volta, p_ida) < _app_hoje() then 'passada'
              when p_ida is not null and p_ida <= _app_hoje() then 'em_andamento'
              else 'proxima' end $$;

/** O trecho do Rel é dessa pessoa? Lista vazia = de todos; senão casa 1º e último nome
    (o bilhete vem "SOBRENOME, NOME" ou "Nome Sobrenome"). */
create or replace function _app_nome_bate(p_lista text[], p_nome text) returns boolean language plpgsql immutable as $$
declare n text[]; e text; t text[];
begin
  if p_lista is null or cardinality(p_lista) = 0 then return true; end if;
  n := string_to_array(cad_nome(p_nome), ' ');
  if n is null or cardinality(n) = 0 then return false; end if;
  foreach e in array p_lista loop
    t := string_to_array(cad_nome(e), ' ');
    if t is not null and n[1] = any(t) and n[cardinality(n)] = any(t) then return true; end if;
  end loop;
  return false;
end $$;

/** Contato de um usuário do QS pro app (nome, e-mail, WhatsApp). */
create or replace function _app_contato(p_user uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('nome', u.name, 'email', u.email, 'whatsapp', u.whatsapp_number)
    from qs_users u where u.id = p_user and coalesce(u.is_active, true) $$;

/** Decifra a ref. Devolve nulo quando a ref não existe, foi cancelada ou não é da pessoa. */
create or replace function _app_ref(p_ref text,
  out modelo text, out passageiro_id uuid, out rel_viagem_id uuid, out cliente_id uuid, out expedicao_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare partes text[] := string_to_array(btrim(coalesce(p_ref, '')), ':'); u1 uuid; u2 uuid;
begin
  if cardinality(partes) not between 2 and 3 then return; end if;
  begin
    u1 := partes[2]::uuid;
    if cardinality(partes) = 3 then u2 := partes[3]::uuid; end if;
  exception when others then return;
  end;
  if partes[1] = 'exp' and cardinality(partes) = 2 then
    select 'exp', p.id, null, cad_ficha_viva(p.cliente_id), p.expedicao_id
      into modelo, passageiro_id, rel_viagem_id, cliente_id, expedicao_id
      from passageiros p join expedicoes e on e.id = p.expedicao_id
     where p.id = u1 and p.cliente_id is not null
       and coalesce(p.status_reserva::text, '') not in ('Cancelado', 'Lead')
       and coalesce(e.status::text, '') <> 'Cancelada';
  elsif partes[1] = 'rel' then
    select 'rel', null, v.id, coalesce(cad_ficha_viva(u2), cad_ficha_viva(v.cliente_id)), v.expedicoes_id
      into modelo, passageiro_id, rel_viagem_id, cliente_id, expedicao_id
      from rel_viagens v
     where v.id = u1 and v.arquivado_em is null and v.mesclada_em_id is null
       and coalesce(v.status, 'ativa') <> 'cancelada'
       and (u2 is null and v.cliente_id is not null
            or cad_ficha_viva(v.cliente_id) = cad_ficha_viva(u2)
            or exists (select 1 from rel_viagem_passageiros vp
                        where vp.viagem_id = v.id and cad_ficha_viva(vp.cliente_id) = cad_ficha_viva(u2)));
  end if;
end $$;

/**
 * A FICHA do viajante numa viagem: campos (pessoa + perfil + viagem) e o que falta.
 * Regras = src/rel/clientes/ficha/regras.ts (calcularCompletude) — o espelho em TS é
 * src/lib/appViagem/tipos.ts (faltaNaFicha), testado em tests/appViagem/.
 *   perfil efetivo = rel_clientes.perfil (ficha, 0228) e, campo a campo, o que a pessoa
 *   respondeu NESTA viagem e depois nas outras idas (igual perfilEfetivo do front).
 */
create or replace function _app_ficha(p_cliente uuid, p_pax uuid, p_rvp uuid, p_exige_camiseta boolean, p_volta date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  c rel_clientes;
  insc jsonb := '{}'::jsonb;
  fic jsonb := '{}'::jsonb;
  pf jsonb;
  viagem jsonb := '{}'::jsonb;
  r record;
  saude jsonb;
  foto boolean;
  hoje date := _app_hoje();
  base date;
  motivo_val text;
  itens jsonb;
  obrig text[] := array['problema_saude', 'medicamento_diario', 'alergia_medicamento', 'anafilaxia_emergencia',
    'alergia_alimentar', 'restricao_alimentar', 'limitacao_fisica', 'cirurgia_importante', 'enjoo_transporte',
    'medo_altura', 'ronca_cpap', 'vacina_febre_amarela'];
  k text;
  saude_ok boolean := true;
  t text;
begin
  select * into c from rel_clientes where id = cad_ficha_viva(p_cliente);
  if c.id is null then return null; end if;

  -- o que a pessoa respondeu nas idas (menor prioridade primeiro; esta viagem por último)
  for r in
    select p.* from passageiros p left join expedicoes e on e.id = p.expedicao_id
     where p.cliente_id = c.id and coalesce(p.status_reserva::text, '') <> 'Cancelado'
     order by (p.id = p_pax) nulls first, coalesce(e.data_embarque, p.created_at::date) nulls first
  loop
    insc := insc || jsonb_strip_nulls(jsonb_build_object(
      'contato_emergencia_nome', nullif(btrim(r.contato_emergencia_nome), ''),
      'contato_emergencia_fone', nullif(btrim(r.contato_emergencia_fone), ''),
      'contato_emergencia_vinculo', nullif(btrim(r.contato_emergencia_vinculo), ''),
      'restricoes_alimentares', nullif(btrim(r.restricoes_alimentares), ''),
      'camiseta', nullif(btrim(r.perfil_viajante->>'camiseta'), ''),
      'profissao', nullif(btrim(r.perfil_viajante->>'profissao'), ''),
      'instagram', nullif(btrim(r.perfil_viajante->>'instagram'), ''),
      'pref_marcar_assento', r.pref_marcar_assento,
      'pref_upgrade_classe', nullif(btrim(r.pref_upgrade_classe), ''),
      'ja_viajou_internacional', r.ja_viajou_internacional,
      'paises_visitados', nullif(btrim(r.paises_visitados), ''),
      'saude', case when jsonb_typeof(r.saude) = 'object' and r.saude <> '{}'::jsonb then r.saude end));
    if r.id = p_pax then
      viagem := jsonb_build_object('quarto_desejado', nullif(btrim(r.quarto_desejado), ''),
        'dividir_quarto_com', nullif(btrim(r.acompanhante_dividir_com), ''),
        'condicoes_medicas', nullif(btrim(r.condicoes_medicas), ''));
    end if;
  end loop;
  if p_rvp is not null then
    select * into r from rel_viagem_passageiros where id = p_rvp;
    if found then
      insc := insc || jsonb_strip_nulls(jsonb_build_object(
        'contato_emergencia_nome', nullif(btrim(r.contato_emergencia_nome), ''),
        'contato_emergencia_fone', nullif(btrim(r.contato_emergencia_fone), ''),
        'contato_emergencia_vinculo', nullif(btrim(r.contato_emergencia_vinculo), ''),
        'restricoes_alimentares', nullif(btrim(r.restricoes_alimentares), ''),
        'saude', case when jsonb_typeof(r.saude) = 'object' and r.saude <> '{}'::jsonb then r.saude end));
      viagem := jsonb_build_object('quarto_desejado', nullif(btrim(r.quarto_desejado), ''),
        'dividir_quarto_com', nullif(btrim(r.dividir_quarto_com), ''),
        'condicoes_medicas', nullif(btrim(r.condicoes_medicas), ''));
    end if;
  end if;
  if viagem = '{}'::jsonb then
    viagem := jsonb_build_object('quarto_desejado', null, 'dividir_quarto_com', null, 'condicoes_medicas', null);
  end if;

  -- a ficha (0228) ganha do que veio das idas; texto vazio não conta
  pf := case when jsonb_typeof(c.perfil) = 'object' then c.perfil else '{}'::jsonb end;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into fic
    from jsonb_each(pf)
   where key = any(cad_campos_perfil()) and key <> 'rg'
     and jsonb_typeof(value) <> 'null'
     and not (jsonb_typeof(value) = 'string' and btrim(value #>> '{}') = '')
     and not (jsonb_typeof(value) = 'object' and value = '{}'::jsonb)
     and not (jsonb_typeof(value) = 'array' and jsonb_array_length(value) = 0);
  pf := insc || fic;
  saude := coalesce(pf->'saude', '{}'::jsonb);

  foto := exists (select 1 from rel_documentos d where d.cliente_id = c.id and d.tipo = 'passaporte'
                   and coalesce(d.status, '') <> 'recusado' and d.arquivo_path is not null)
       or exists (select 1 from passageiros p where p.cliente_id = c.id and p.passaporte_arquivo_id is not null);

  foreach k in array obrig loop
    if nullif(btrim(coalesce(saude->>k, '')), '') is null then saude_ok := false; end if;
  end loop;

  -- regra dos 6 meses: vale 6 meses depois da volta DESTA viagem (ou de hoje, se já passou)
  if c.passaporte_validade is not null then
    base := case when p_volta is not null and p_volta >= hoje then p_volta else hoje end;
    if c.passaporte_validade < hoje then motivo_val := 'Vencido';
    elsif c.passaporte_validade < (base + interval '6 months')::date then
      motivo_val := case when p_volta is not null and p_volta >= hoje
                         then 'Vence menos de 6 meses depois da volta da viagem' else 'Vence em menos de 6 meses' end;
    end if;
  end if;

  itens := jsonb_build_array(
    jsonb_build_object('chave', 'nome', 'rotulo', 'nome completo', 'secao', 'pessoais',
      'ok', coalesce(cardinality(array_remove(regexp_split_to_array(btrim(coalesce(c.nome, '')), '\s+'), '')), 0) >= 2),
    jsonb_build_object('chave', 'cpf', 'rotulo', 'CPF', 'secao', 'pessoais', 'ok', nullif(btrim(coalesce(c.cpf, '')), '') is not null),
    jsonb_build_object('chave', 'nascimento', 'rotulo', 'nascimento', 'secao', 'pessoais', 'ok', c.nascimento is not null),
    jsonb_build_object('chave', 'telefone', 'rotulo', 'telefone', 'secao', 'pessoais', 'ok', nullif(btrim(coalesce(c.telefone, '')), '') is not null),
    jsonb_build_object('chave', 'email', 'rotulo', 'e-mail', 'secao', 'pessoais', 'ok', nullif(btrim(coalesce(c.email, '')), '') is not null),
    jsonb_build_object('chave', 'passaporte', 'rotulo', 'passaporte', 'secao', 'documentos', 'ok', nullif(btrim(coalesce(c.passaporte, '')), '') is not null),
    jsonb_strip_nulls(jsonb_build_object('chave', 'passaporte_validade', 'rotulo', 'validade do passaporte', 'secao', 'documentos',
      'ok', c.passaporte_validade is not null and motivo_val is null, 'motivo', motivo_val)),
    jsonb_build_object('chave', 'doc_passaporte', 'rotulo', 'foto do passaporte', 'secao', 'documentos', 'ok', foto),
    jsonb_build_object('chave', 'endereco', 'rotulo', 'endereço', 'secao', 'endereco',
      'ok', nullif(btrim(coalesce(c.endereco_cep, '')), '') is not null and nullif(btrim(coalesce(c.endereco_rua, '')), '') is not null
            and nullif(btrim(coalesce(c.endereco_cidade, '')), '') is not null),
    jsonb_build_object('chave', 'emergencia', 'rotulo', 'contato de emergência', 'secao', 'viagem',
      'ok', nullif(btrim(coalesce(pf->>'contato_emergencia_nome', '')), '') is not null
            and nullif(btrim(coalesce(pf->>'contato_emergencia_fone', '')), '') is not null)
  );
  if p_exige_camiseta then
    itens := itens || jsonb_build_array(jsonb_build_object('chave', 'camiseta', 'rotulo', 'tamanho de camiseta', 'secao', 'viagem',
      'ok', nullif(btrim(coalesce(pf->>'camiseta', '')), '') is not null));
  end if;
  itens := itens || jsonb_build_array(jsonb_build_object('chave', 'saude', 'rotulo', 'questionário de saúde', 'secao', 'saude', 'ok', saude_ok));

  return jsonb_build_object(
    'cliente_id', c.id,
    'pessoa', jsonb_build_object(
      'nome', c.nome, 'cpf', c.cpf, 'rg', c.rg, 'nascimento', c.nascimento, 'telefone', c.telefone, 'email', c.email,
      'passaporte', c.passaporte, 'passaporte_validade', c.passaporte_validade, 'foto_passaporte_enviada', foto,
      'endereco', jsonb_build_object('cep', c.endereco_cep, 'rua', c.endereco_rua, 'numero', c.endereco_numero,
        'complemento', c.endereco_complemento, 'bairro', c.endereco_bairro, 'cidade', c.endereco_cidade, 'estado', c.endereco_estado)),
    'perfil', jsonb_build_object(
      'nome_passaporte', pf->'nome_passaporte', 'sexo', pf->'sexo', 'nacionalidade', pf->'nacionalidade',
      'contato_emergencia_nome', pf->'contato_emergencia_nome', 'contato_emergencia_fone', pf->'contato_emergencia_fone',
      'contato_emergencia_vinculo', pf->'contato_emergencia_vinculo', 'restricoes_alimentares', pf->'restricoes_alimentares',
      'camiseta', pf->'camiseta', 'profissao', pf->'profissao', 'instagram', pf->'instagram',
      'pref_marcar_assento', pf->'pref_marcar_assento', 'pref_upgrade_classe', pf->'pref_upgrade_classe',
      'ja_viajou_internacional', pf->'ja_viajou_internacional', 'paises_visitados', pf->'paises_visitados',
      'milhas', coalesce(pf->'milhas', '[]'::jsonb), 'saude', saude),
    'viagem', viagem,
    'exige_camiseta', p_exige_camiseta,
    'itens', itens,
    'falta', (select coalesce(jsonb_agg(i->'chave'), '[]'::jsonb) from jsonb_array_elements(itens) i where not (i->>'ok')::boolean),
    'pct', (select round(100.0 * count(*) filter (where (i->>'ok')::boolean) / greatest(count(*), 1))::int from jsonb_array_elements(itens) i)
  );
end $$;

/** Eventos da Fase 3 (viagem_eventos, 0442) — tolerante: sem tabela ou coluna diferente → []. */
create or replace function _app_eventos(p_ref text, p_expedicao uuid, p_pax uuid, p_rel uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb := '[]'::jsonb;
begin
  if to_regclass('public.viagem_eventos') is null then return r; end if;
  begin
    execute $q$
      select coalesce(jsonb_agg(jsonb_build_object(
               'id', x.id, 'tipo', x.tipo, 'titulo', x.titulo, 'detalhe', x.detalhe,
               'dados', coalesce(x.dados, '{}'::jsonb), 'criado_em', x.criado_em)
             order by x.criado_em desc), '[]'::jsonb)
        from (select * from public.viagem_eventos ev
               where coalesce(ev.visivel_viajante, false)
                 and (ev.viagem_ref = $1
                      or ($4 is not null and (ev.viagem_ref = 'rel:' || $4::text or ev.rel_viagem_id = $4))
                      or ($3 is not null and ev.passageiro_id = $3)
                      or ($2 is not null and ev.expedicao_id = $2 and ev.passageiro_id is null))
               order by ev.criado_em desc
               limit 200) x
    $q$ into r using p_ref, p_expedicao, p_pax, p_rel;
  exception when others then
    r := '[]'::jsonb;
  end;
  return coalesce(r, '[]'::jsonb);
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 4) app_viagens_da_pessoa — todas as viagens da pessoa nos dois modelos
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function app_viagens_da_pessoa(p_cliente_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c uuid := cad_ficha_viva(p_cliente_id); r jsonb;
begin
  if c is null then return '[]'::jsonb; end if;
  with exp as (
    select 'exp:' || p.id as ref, 'exp'::text as modelo,
           e.nome as titulo, e.destino, coalesce(e.tipo, 'expedicao') as tipo, e.codigo,
           coalesce(g.data_embarque, e.data_embarque) as ida, coalesce(g.data_retorno, e.data_retorno) as volta,
           coalesce(g.nome, nullif(btrim(e.grupo_rotulo), '')) as turma, p.status_reserva::text as status_reserva,
           e.id as expedicao_id
      from passageiros p
      join expedicoes e on e.id = p.expedicao_id
      left join grupos_expedicao g on g.id = p.grupo_id
     where p.cliente_id = c
       and coalesce(p.status_reserva::text, '') not in ('Cancelado', 'Lead')
       and coalesce(e.status::text, '') <> 'Cancelada'
  ), rel as (
    select 'rel:' || v.id || ':' || c as ref, 'rel'::text as modelo,
           coalesce(nullif(btrim(v.titulo), ''), v.destino, 'Viagem') as titulo, v.destino,
           'personalizado'::text as tipo, null::text as codigo,
           v.data_embarque as ida, v.data_retorno as volta, null::text as turma, null::text as status_reserva,
           v.expedicoes_id as expedicao_id
      from rel_viagens v
     where v.arquivado_em is null and v.mesclada_em_id is null and coalesce(v.status, 'ativa') <> 'cancelada'
       and (cad_ficha_viva(v.cliente_id) = c
            or exists (select 1 from rel_viagem_passageiros vp where vp.viagem_id = v.id and cad_ficha_viva(vp.cliente_id) = c))
       -- não lista em dobro: a mesma viagem já aparece como passageiro de expedição/pacote
       --   1) ligada à expedição (expedicoes_id) em que a pessoa é passageira;
       --   2) sem ligação, mas com embarque a até 3 dias do embarque de uma expedição dela;
       --   3) "casca" do Bitrix: tipo expedicao, sem ligação e sem datas, e a pessoa tem
       --      expedição ainda por vir (ensaio 01/12: "Amazônia/ Jul 2027" × AMZ-2027-07).
       and not exists (
         select 1 from exp x
          where x.expedicao_id = v.expedicoes_id
             or (v.expedicoes_id is null and v.data_embarque is not null and x.ida is not null
                 and abs(x.ida - v.data_embarque) <= 3)
             or (v.expedicoes_id is null and v.data_embarque is null and v.tipo = 'expedicao'
                 and coalesce(x.volta, x.ida) >= _app_hoje()))
  ), todas as (
    select * from exp union all select * from rel
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'ref', t.ref, 'modelo', t.modelo, 'titulo', t.titulo, 'destino', t.destino, 'tipo', t.tipo,
           'codigo', t.codigo, 'data_embarque', t.ida, 'data_retorno', t.volta, 'turma', t.turma,
           'status_reserva', t.status_reserva, 'fase', _app_fase(t.ida, t.volta))
         order by case _app_fase(t.ida, t.volta) when 'em_andamento' then 0 when 'proxima' then 1 else 2 end,
                  case when _app_fase(t.ida, t.volta) = 'passada' then null else t.ida end nulls last,
                  t.ida desc nulls last), '[]'::jsonb)
    into r from todas t;
  return r;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 5) app_viagem — o pacote completo que o app mostra
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function app_viagem(p_ref text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  x record;
  p passageiros;
  e expedicoes;
  g grupos_expedicao;
  v rel_viagens;
  c rel_clientes;
  rvp uuid;
  exts uuid[] := '{}';
  desloc int := 0;
  ida date; volta date;
  cab jsonb; roteiro jsonb; voos jsonb := '[]'::jsonb; transfers jsonb := '[]'::jsonb; passeios jsonb := '[]'::jsonb;
  hosp jsonb := '[]'::jsonb; infos jsonb := '[]'::jsonb; avisos jsonb := '[]'::jsonb; links jsonb := '[]'::jsonb;
  pend jsonb := '[]'::jsonb; docs jsonb := '[]'::jsonb; junto jsonb := '[]'::jsonb; contatos jsonb;
  ficha jsonb; total_grupo int;
  rel_ligada uuid; resp_rel uuid;
  numeros_grupo text[];
begin
  select * into x from _app_ref(p_ref);
  if x.modelo is null then return null; end if;
  select * into c from rel_clientes where id = x.cliente_id;

  -- ─────────────────────────── EXPEDIÇÃO / PACOTE DE GRUPO ───────────────────────────
  if x.modelo = 'exp' then
    select * into p from passageiros where id = x.passageiro_id;
    select * into e from expedicoes where id = p.expedicao_id;
    if p.grupo_id is not null then select * into g from grupos_expedicao where id = p.grupo_id; end if;
    select coalesce(array_agg(pe.extensao_id), '{}') into exts from passageiro_extensao pe where pe.passageiro_id = p.id;
    if g.id is not null and g.data_embarque is not null and e.data_embarque is not null then
      desloc := g.data_embarque - e.data_embarque;
    end if;
    ida := coalesce(g.data_embarque, e.data_embarque);
    volta := coalesce(g.data_retorno, e.data_retorno);

    -- roteiro: base (todos) + só-sem-extensão (se não estende) + dias das MINHAS extensões; data puxada pra turma
    select coalesce(jsonb_agg(jsonb_build_object(
             'dia', d.dia, 'data', coalesce(d.data + desloc, ida + (d.dia - 1)),
             'titulo', d.titulo, 'descricao', d.descricao, 'cidade', d.cidade,
             'refeicoes', d.refeicoes, 'hospedagem', d.hospedagem,
             'extensao', case when d.extensao_id is not null then jsonb_build_object('id', xt.id, 'nome', xt.nome) end)
           order by coalesce(d.data + desloc, ida + (d.dia - 1)) nulls last, d.dia, d.ordem), '[]'::jsonb)
      into roteiro
      from roteiro_dias d left join extensoes xt on xt.id = d.extensao_id
     where d.expedicao_id = e.id
       and ((d.extensao_id is null and (not coalesce(d.apenas_sem_extensao, false) or cardinality(exts) = 0))
            or d.extensao_id = any(exts));
    select greatest(volta, max((r->>'data')::date)) into volta from jsonb_array_elements(roteiro) r where r->'extensao' is not null;
    volta := coalesce(volta, coalesce(g.data_retorno, e.data_retorno));

    -- voos: do grupo (minha turma/extensão) + os meus (passageiro_id) + bilhetes lidos na viagem do Rel ligada
    select coalesce(jsonb_agg(jsonb_build_object(
             'fonte', 'expedicao', 'escopo', case when f.passageiro_id is not null then 'meu' when f.extensao_id is not null then 'extensao' else 'grupo' end,
             'tipo', 'voo', 'trecho', f.trecho, 'companhia', f.companhia, 'numero', f.numero_voo,
             'origem', f.origem, 'destino', f.destino, 'origem_codigo', null, 'destino_codigo', null,
             'partida_texto', f.partida, 'chegada_texto', f.chegada, 'partida_em', null, 'chegada_em', null,
             'localizador', f.localizador, 'assento', null, 'classe', null, 'bagagem', null,
             'terminal_partida', null, 'terminal_chegada', null, 'checkin_abre_em', null,
             'observacoes', f.observacoes, 'arquivo_id', f.arquivo_id)
           order by f.ordem, f.partida), '[]'::jsonb),
           array_agg(cad_dig(f.numero_voo)) filter (where f.passageiro_id is null)
      into voos, numeros_grupo
      from expedicao_voos f
     where f.expedicao_id = e.id
       and (f.grupo_id is null or f.grupo_id = p.grupo_id)
       and (f.passageiro_id is null or f.passageiro_id = p.id)
       and (f.extensao_id is null or f.extensao_id = any(exts))
       and (not coalesce(f.apenas_sem_extensao, false) or cardinality(exts) = 0);

    select rv.id, rv.responsavel_id into rel_ligada, resp_rel
      from rel_viagens rv
     where rv.expedicoes_id = e.id and rv.arquivado_em is null and rv.mesclada_em_id is null
       and coalesce(rv.status, 'ativa') <> 'cancelada'
       and (cad_ficha_viva(rv.cliente_id) = c.id
            or exists (select 1 from rel_viagem_passageiros vp where vp.viagem_id = rv.id and cad_ficha_viva(vp.cliente_id) = c.id))
     order by rv.responsavel_id is null, rv.criado_em desc limit 1;
    if rel_ligada is not null then
      voos := voos || coalesce((select jsonb_agg(jsonb_build_object(
             'fonte', 'rel', 'escopo', 'meu', 'tipo', 'voo', 'trecho', t.descricao, 'companhia', t.companhia, 'numero', t.numero,
             'origem', t.origem, 'destino', t.destino, 'origem_codigo', t.origem_codigo, 'destino_codigo', t.destino_codigo,
             'partida_texto', null, 'chegada_texto', null, 'partida_em', t.partida_em, 'chegada_em', t.chegada_em,
             'localizador', t.localizador, 'assento', t.assento, 'classe', t.classe, 'bagagem', t.bagagem,
             'terminal_partida', t.terminal_partida, 'terminal_chegada', t.terminal_chegada, 'checkin_abre_em', t.checkin_abre_em,
             'observacoes', t.observacoes, 'arquivo_id', null) order by t.partida_em nulls last)
        from rel_viagem_trechos t
       where t.viagem_id = rel_ligada and t.tipo in ('voo_internacional', 'voo_interno')
         and _app_nome_bate(t.passageiros, coalesce(p.nome_completo, c.nome))
         and not coalesce(cad_dig(t.numero) = any(array_remove(coalesce(numeros_grupo, '{}'), null)), false)), '[]'::jsonb);
    end if;

    -- hospedagem: meus quartos (passageiro_quarto + quarto_id antigo) e quem divide
    select coalesce(jsonb_agg(jsonb_build_object(
             'fonte', 'expedicao', 'hotel', null, 'cidade', q.hotel_cidade, 'check_in', q.check_in, 'check_out', q.check_out,
             'endereco', null, 'localizador', null,
             'quarto', jsonb_build_object('numero', q.numero, 'tipo', q.tipo::text),
             'extensao', case when q.extensao_id is not null then (select jsonb_build_object('id', xt.id, 'nome', xt.nome) from extensoes xt where xt.id = q.extensao_id) end,
             'divide_com', (select coalesce(jsonb_agg(distinct o.nome_completo), '[]'::jsonb)
                              from passageiros o
                             where o.id <> p.id and coalesce(o.status_reserva::text, '') <> 'Cancelado'
                               and (o.quarto_id = q.id or exists (select 1 from passageiro_quarto oq where oq.passageiro_id = o.id and oq.quarto_id = q.id))))
           order by q.check_in nulls last, q.numero), '[]'::jsonb)
      into hosp
      from quartos q
     where q.id in (select pq.quarto_id from passageiro_quarto pq where pq.passageiro_id = p.id union select p.quarto_id where p.quarto_id is not null);

    select coalesce(jsonb_agg(jsonb_build_object('nome', ps.nome, 'data', ps.data + desloc, 'horario', ps.horario, 'local', ps.local,
             'incluso', ps.incluso, 'observacoes', ps.observacoes, 'arquivo_id', ps.arquivo_id) order by ps.data nulls last, ps.ordem), '[]'::jsonb)
      into passeios from expedicao_passeios ps where ps.expedicao_id = e.id;

    select coalesce(jsonb_agg(jsonb_build_object('titulo', i.titulo, 'conteudo', i.conteudo,
             'arquivos', coalesce(jsonb_path_query_array(jsonb_build_array(
                case when i.arquivo_id is not null then jsonb_build_object('id', i.arquivo_id, 'label', i.arquivo_label) end,
                case when i.arquivo_id_2 is not null then jsonb_build_object('id', i.arquivo_id_2, 'label', i.arquivo_label_2) end), '$[*] ? (@ != null)'), '[]'::jsonb))
           order by i.ordem), '[]'::jsonb)
      into infos from expedicao_info i where i.expedicao_id = e.id;
    select coalesce(jsonb_agg(jsonb_build_object('tipo', a.tipo, 'titulo', a.titulo, 'conteudo', a.conteudo) order by a.ordem), '[]'::jsonb)
      into avisos from expedicao_avisos a where a.expedicao_id = e.id;
    if to_regclass('public.links_expedicao') is not null then
      execute 'select coalesce(jsonb_agg(jsonb_build_object(''label'', l.label, ''url'', l.url) order by l.ordem), ''[]''::jsonb)
                 from links_expedicao l where l.expedicao_id = $1' into links using e.id;
    end if;

    -- pendências do viajante (requisitos)
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', rq.id, 'tipo', rq.tipo::text, 'descricao', rq.descricao, 'status', rq.status::text,
             'situacao', case when rq.status::text in ('Aprovado', 'Dispensado') then 'ok'
                              when rq.status::text in ('Enviado', 'Em análise') then 'em_analise'
                              when rq.status::text in ('Vencido', 'Reprovado') then 'refazer' else 'pendente' end,
             'obrigatoriedade', rq.obrigatoriedade::text, 'bloqueia_embarque', coalesce(rq.bloqueia_embarque, false),
             'validade', rq.validade, 'observacoes', rq.observacoes, 'arquivo_id', rq.arquivo_id)
           order by coalesce(rq.bloqueia_embarque, false) desc, rq.tipo::text), '[]'::jsonb)
      into pend from passageiro_requisitos rq where rq.passageiro_id = p.id;

    -- documentos: meus arquivos + os do grupo que interessam ao viajante + rel_documentos da pessoa
    select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'fonte', 'expedicao', 'tipo', a.categoria::text, 'nome', a.nome,
             'descricao', a.descricao, 'mime', a.mime, 'validade', null, 'meu', a.passageiro_id is not null) order by a.created_at desc), '[]'::jsonb)
      into docs from arquivos a
     where a.expedicao_id = e.id
       and (a.passageiro_id = p.id
            or (a.passageiro_id is null and a.categoria::text in ('Aéreos', 'Hospedagem', 'Vouchers', 'Seguros', 'Bilhetes')));

    -- quem viaja junto: pacote de família = todos; expedição = mesma venda ou mesmo quarto
    select count(*) into total_grupo from passageiros o
     where o.expedicao_id = e.id and coalesce(o.status_reserva::text, '') not in ('Cancelado', 'Lead')
       and (p.grupo_id is null or o.grupo_id is not distinct from p.grupo_id);
    select coalesce(jsonb_agg(jsonb_build_object('nome', o.nome_completo, 'divide_quarto', o.divide) order by o.nome_completo), '[]'::jsonb)
      into junto
      from (select o.nome_completo,
                   exists (select 1 from passageiro_quarto a join passageiro_quarto b on b.quarto_id = a.quarto_id
                            where a.passageiro_id = p.id and b.passageiro_id = o.id)
                   or (o.quarto_id is not null and o.quarto_id = p.quarto_id) as divide,
                   o.venda_id, o.cliente_id
              from passageiros o
             where o.expedicao_id = e.id and o.id <> p.id
               and coalesce(o.status_reserva::text, '') not in ('Cancelado', 'Lead')) o
     where coalesce(e.tipo, 'expedicao') = 'pacote' or o.divide or (p.venda_id is not null and o.venda_id = p.venda_id);

    contatos := jsonb_build_object('operacional', _app_contato(e.responsavel_operacional_id),
                                   'relacionamento', _app_contato(resp_rel));
    ficha := _app_ficha(c.id, p.id, null, coalesce(e.tipo, 'expedicao') = 'expedicao', volta);

    cab := jsonb_build_object(
      'titulo', e.nome, 'destino', e.destino, 'codigo', e.codigo, 'tipo', coalesce(e.tipo, 'expedicao'),
      'data_embarque', ida, 'data_retorno', volta, 'fase', _app_fase(ida, volta),
      'dias_para_embarque', case when ida is not null then ida - _app_hoje() end,
      'turma', case when g.id is not null then jsonb_build_object('id', g.id, 'nome', g.nome)
                    when nullif(btrim(e.grupo_rotulo), '') is not null then jsonb_build_object('id', null, 'nome', e.grupo_rotulo) end,
      'extensoes', (select coalesce(jsonb_agg(jsonb_build_object('id', xt.id, 'nome', xt.nome, 'descricao', xt.descricao) order by xt.ordem), '[]'::jsonb)
                      from extensoes xt where xt.id = any(exts)),
      'status_reserva', p.status_reserva::text, 'aereo_incluso', p.aereo_incluso,
      'total_viajantes', total_grupo, 'quarto_desejado', p.quarto_desejado);

    return jsonb_build_object(
      'versao_contrato', 1, 'ref', p_ref, 'modelo', 'exp',
      'viajante', jsonb_build_object('cliente_id', c.id, 'passageiro_id', p.id, 'nome', coalesce(p.nome_completo, c.nome)),
      'cabecalho', cab, 'roteiro', roteiro, 'voos', voos, 'transfers', transfers, 'passeios', passeios,
      'hospedagem', hosp, 'informacoes', infos, 'avisos', avisos, 'links', links,
      'pendencias', pend,
      'pendencias_resumo', jsonb_build_object(
        'total', jsonb_array_length(pend),
        'ok', (select count(*) from jsonb_array_elements(pend) z where z->>'situacao' = 'ok'),
        'abertas', (select count(*) from jsonb_array_elements(pend) z where z->>'situacao' <> 'ok'),
        'bloqueiam_embarque', (select count(*) from jsonb_array_elements(pend) z where z->>'situacao' <> 'ok' and (z->>'bloqueia_embarque')::boolean)),
      'documentos', docs || coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'fonte', 'rel', 'tipo', d.tipo, 'nome', d.arquivo_nome,
                       'descricao', d.descricao, 'mime', d.mime, 'validade', d.validade, 'meu', true) order by d.enviado_em desc)
                     from rel_documentos d
                    where d.cliente_id = c.id and d.arquivo_path is not null and coalesce(d.status, '') <> 'recusado'
                      and (d.viagem_id is null and d.tipo in ('passaporte', 'rg_cnh', 'vacina', 'foto') or d.viagem_id = rel_ligada)), '[]'::jsonb),
      'ficha', ficha, 'viajam_junto', junto, 'contatos', contatos,
      'eventos', _app_eventos(p_ref, e.id, p.id, rel_ligada));
  end if;

  -- ─────────────────────────── PACOTE PERSONALIZADO (Rel) ───────────────────────────
  select * into v from rel_viagens where id = x.rel_viagem_id;
  select vp.id into rvp from rel_viagem_passageiros vp where vp.viagem_id = v.id and cad_ficha_viva(vp.cliente_id) = c.id limit 1;
  ida := v.data_embarque; volta := v.data_retorno;

  select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'data', coalesce(d.data, ida + (d.dia - 1)), 'titulo', d.titulo,
           'descricao', d.descricao, 'cidade', d.cidade, 'refeicoes', d.refeicoes, 'hospedagem', d.hospedagem, 'extensao', null)
         order by coalesce(d.data, ida + (d.dia - 1)) nulls last, d.dia, d.ordem), '[]'::jsonb)
    into roteiro from rel_viagem_roteiro_dias d where d.viagem_id = v.id;
  -- viagem do Rel ligada a uma expedição e ainda sem roteiro próprio: mostra o da expedição (base)
  if jsonb_array_length(roteiro) = 0 and v.expedicoes_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('dia', d.dia, 'data', d.data, 'titulo', d.titulo, 'descricao', d.descricao,
             'cidade', d.cidade, 'refeicoes', d.refeicoes, 'hospedagem', d.hospedagem, 'extensao', null)
           order by d.data nulls last, d.dia, d.ordem), '[]'::jsonb)
      into roteiro from roteiro_dias d where d.expedicao_id = v.expedicoes_id and d.extensao_id is null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'fonte', 'rel', 'escopo', case when coalesce(cardinality(t.passageiros), 0) = 0 then 'grupo' else 'meu' end,
           'tipo', t.tipo, 'trecho', t.descricao, 'companhia', t.companhia, 'numero', t.numero,
           'origem', t.origem, 'destino', t.destino, 'origem_codigo', t.origem_codigo, 'destino_codigo', t.destino_codigo,
           'partida_texto', null, 'chegada_texto', null, 'partida_em', t.partida_em, 'chegada_em', t.chegada_em,
           'localizador', t.localizador, 'assento', t.assento, 'classe', t.classe, 'bagagem', t.bagagem,
           'terminal_partida', t.terminal_partida, 'terminal_chegada', t.terminal_chegada, 'checkin_abre_em', t.checkin_abre_em,
           'observacoes', t.observacoes, 'arquivo_id', null) order by t.partida_em nulls last)
         filter (where t.tipo in ('voo_internacional', 'voo_interno')), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('tipo', t.tipo, 'descricao', t.descricao, 'origem', t.origem, 'destino', t.destino,
           'partida_em', t.partida_em, 'chegada_em', t.chegada_em, 'companhia', t.companhia, 'numero', t.numero,
           'localizador', t.localizador, 'ponto_encontro', t.ponto_encontro, 'contato', t.contato, 'endereco', t.endereco,
           'observacoes', t.observacoes) order by t.partida_em nulls last)
         filter (where t.tipo in ('transfer', 'trem')), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('nome', t.descricao,
           -- hora local: partida_fuso vem '+04:00' (ISO); AT TIME ZONE leria invertido (POSIX), então soma o intervalo
           'data', ((t.partida_em at time zone 'UTC') + coalesce(nullif(t.partida_fuso, '')::interval, interval '-3 hours'))::date,
           'horario', to_char((t.partida_em at time zone 'UTC') + coalesce(nullif(t.partida_fuso, '')::interval, interval '-3 hours'), 'HH24:MI'),
           'local', coalesce(t.ponto_encontro, t.endereco), 'incluso', true, 'observacoes', t.observacoes, 'arquivo_id', null)
           order by t.partida_em nulls last) filter (where t.tipo = 'passeio'), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('fonte', 'rel', 'hotel', t.descricao, 'cidade', coalesce(t.destino, t.origem),
           'check_in', t.partida_em, 'check_out', t.chegada_em, 'endereco', t.endereco, 'localizador', t.localizador,
           'quarto', null, 'extensao', null,
           'divide_com', to_jsonb(array(select n from unnest(coalesce(t.passageiros, '{}')) n where not _app_nome_bate(array[n], c.nome))))
           order by t.partida_em nulls last) filter (where t.tipo = 'hospedagem'), '[]'::jsonb)
    into voos, transfers, passeios, hosp
    from rel_viagem_trechos t
   where t.viagem_id = v.id and coalesce(t.status_manual, '') <> 'cancelado'
     and _app_nome_bate(t.passageiros, c.nome);
  -- passaporte, pendências do personalizado: ainda não há requisitos por viagem (Fase 2) → []

  if v.expedicoes_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object('titulo', i.titulo, 'conteudo', i.conteudo, 'arquivos', '[]'::jsonb) order by i.ordem), '[]'::jsonb)
      into infos from expedicao_info i where i.expedicao_id = v.expedicoes_id;
    select coalesce(jsonb_agg(jsonb_build_object('tipo', a.tipo, 'titulo', a.titulo, 'conteudo', a.conteudo) order by a.ordem), '[]'::jsonb)
      into avisos from expedicao_avisos a where a.expedicao_id = v.expedicoes_id;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'fonte', 'rel', 'tipo', d.tipo, 'nome', d.arquivo_nome,
           'descricao', d.descricao, 'mime', d.mime, 'validade', d.validade, 'meu', d.cliente_id is not null) order by d.enviado_em desc), '[]'::jsonb)
    into docs from rel_documentos d
   where d.arquivo_path is not null and coalesce(d.status, '') <> 'recusado'
     and ((d.viagem_id = v.id and (d.cliente_id is null or cad_ficha_viva(d.cliente_id) = c.id))
          or (cad_ficha_viva(d.cliente_id) = c.id and d.viagem_id is null and d.tipo in ('passaporte', 'rg_cnh', 'vacina', 'foto')));

  select coalesce(jsonb_agg(jsonb_build_object('nome', rc.nome, 'divide_quarto', null) order by rc.nome), '[]'::jsonb)
    into junto
    from rel_clientes rc
   where rc.id <> c.id
     and rc.id in (select cad_ficha_viva(vp.cliente_id) from rel_viagem_passageiros vp where vp.viagem_id = v.id
                   union select cad_ficha_viva(v.cliente_id));

  contatos := jsonb_build_object(
    'operacional', case when v.expedicoes_id is not null then
                     (select _app_contato(e2.responsavel_operacional_id) from expedicoes e2 where e2.id = v.expedicoes_id) end,
    'relacionamento', _app_contato(v.responsavel_id));
  ficha := _app_ficha(c.id, null, rvp, false, volta);

  cab := jsonb_build_object(
    'titulo', coalesce(nullif(btrim(v.titulo), ''), v.destino, 'Viagem'), 'destino', v.destino, 'codigo', null,
    'tipo', 'personalizado', 'tipo_origem', v.tipo,
    'data_embarque', ida, 'data_retorno', volta, 'fase', _app_fase(ida, volta),
    'dias_para_embarque', case when ida is not null then ida - _app_hoje() end,
    'turma', null, 'extensoes', '[]'::jsonb, 'status_reserva', null, 'aereo_incluso', null,
    'total_viajantes', jsonb_array_length(junto) + 1,
    'quarto_desejado', ficha->'viagem'->'quarto_desejado');

  return jsonb_build_object(
    'versao_contrato', 1, 'ref', p_ref, 'modelo', 'rel',
    'viajante', jsonb_build_object('cliente_id', c.id, 'passageiro_id', null, 'nome', c.nome),
    'cabecalho', cab, 'roteiro', roteiro, 'voos', voos, 'transfers', transfers, 'passeios', passeios,
    'hospedagem', hosp, 'informacoes', infos, 'avisos', avisos, 'links', links,
    'pendencias', pend,
    'pendencias_resumo', jsonb_build_object('total', 0, 'ok', 0, 'abertas', 0, 'bloqueiam_embarque', 0),
    'documentos', docs, 'ficha', ficha, 'viajam_junto', junto, 'contatos', contatos,
    'eventos', _app_eventos(p_ref, v.expedicoes_id, null, v.id));
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 6) app_ficha_salvar — grava o que o viajante preenche (lista branca)
--    PESSOA (rel_clientes, vale pra todas as viagens; o gatilho cad_trg_ficha espalha
--      pros passageiros): cpf, rg, nascimento, telefone, email, passaporte,
--      passaporte_validade, endereco_* · campo vazio NUNCA apaga o que existe.
--    PERFIL (rel_clientes.perfil, 0228 — igual cad_salvar_perfil, que não dá pra
--      reaproveitar porque exige usuário logado do QS): nome_passaporte, sexo,
--      nacionalidade, contato_emergencia_*, restricoes_alimentares, camiseta,
--      profissao, instagram, pref_marcar_assento, pref_upgrade_classe,
--      ja_viajou_internacional, paises_visitados, milhas, saude{...}
--      + cópia na linha DESTA viagem e nas idas futuras (o Ops lê de passageiros).
--    VIAGEM (passageiros / rel_viagem_passageiros): quarto_desejado,
--      dividir_quarto_com, condicoes_medicas.
--    Nome não muda pelo app (é o do passaporte; o Ops confere).
-- ═════════════════════════════════════════════════════════════════════════════
create or replace function app_ficha_salvar(p_ref text, p_dados jsonb)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  x record;
  c uuid;
  rvp uuid;
  volta date;
  exige_camiseta boolean := false;
  k text; ks text; val jsonb; txt text; norm text;
  pessoa_txt text[] := array['rg', 'endereco_rua', 'endereco_numero', 'endereco_complemento', 'endereco_bairro', 'endereco_cidade', 'endereco_estado'];
  perfil_cols text[] := array['nome_passaporte', 'sexo', 'nacionalidade', 'contato_emergencia_nome', 'contato_emergencia_fone',
    'contato_emergencia_vinculo', 'restricoes_alimentares', 'camiseta', 'profissao', 'instagram', 'pref_marcar_assento',
    'pref_upgrade_classe', 'ja_viajou_internacional', 'paises_visitados', 'milhas', 'saude'];
  bool_cols text[] := array['pref_marcar_assento', 'ja_viajou_internacional'];
  viagem_cols text[] := array['quarto_desejado', 'dividir_quarto_com', 'condicoes_medicas'];
  pessoa jsonb := '{}'::jsonb;      -- coluna → valor normalizado (texto)
  poe jsonb := '{}'::jsonb; tira text[] := '{}';
  saude_poe jsonb := '{}'::jsonb; saude_tira text[] := '{}';
  milhas jsonb;
  viagem jsonb := '{}'::jsonb;
  salvos text[] := '{}';
  rejeitados jsonb := '[]'::jsonb;
  d date;
  guarda text := current_setting('cad.sync', true);
begin
  select * into x from _app_ref(p_ref);
  if x.modelo is null then return jsonb_build_object('ok', false, 'erro', 'viagem_nao_encontrada'); end if;
  if jsonb_typeof(coalesce(p_dados, '{}'::jsonb)) <> 'object' then
    return jsonb_build_object('ok', false, 'erro', 'dados_invalidos');
  end if;
  c := x.cliente_id;

  for k, val in select * from jsonb_each(coalesce(p_dados, '{}'::jsonb)) loop
    txt := case when jsonb_typeof(val) in ('string', 'number') then btrim(val #>> '{}') end;

    -- ── PESSOA ──
    if k in ('cpf', 'email', 'telefone', 'passaporte', 'nascimento', 'passaporte_validade', 'endereco_cep') or k = any(pessoa_txt) then
      if coalesce(txt, '') = '' then
        rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'vazio_nao_apaga');
        continue;
      end if;
      norm := case k
        when 'cpf' then cad_cpf(txt)
        when 'email' then cad_email(txt)
        when 'telefone' then cad_tel(txt)
        when 'passaporte' then cad_pass(txt)
        when 'endereco_cep' then case when length(cad_dig(txt)) = 8 then regexp_replace(cad_dig(txt), '^(\d{5})(\d{3})$', '\1-\2') end
        else left(txt, 200) end;
      if k in ('nascimento', 'passaporte_validade') then
        norm := null;
        begin
          if txt ~ '^\d{4}-\d{2}-\d{2}$' then d := txt::date; norm := d::text; end if;
        exception when others then norm := null;
        end;
        if norm is not null and k = 'nascimento' and (d >= _app_hoje() or d < date '1900-01-01') then norm := null; end if;
        if norm is not null and k = 'passaporte_validade' and d < date '2000-01-01' then norm := null; end if;
      end if;
      if norm is null then
        rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'valor_invalido');
        continue;
      end if;
      pessoa := pessoa || jsonb_build_object(k, norm);

    -- ── PERFIL (pessoa, 0228) ──
    elsif k = any(perfil_cols) then
      if k = 'saude' then
        if jsonb_typeof(val) <> 'object' then
          rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'valor_invalido'); continue;
        end if;
        for ks in select jsonb_object_keys(val) loop
          if not (ks = any(cad_campos_saude())) then
            rejeitados := rejeitados || jsonb_build_object('campo', 'saude.' || ks, 'motivo', 'campo_nao_permitido');
          elsif jsonb_typeof(val->ks) = 'null' or btrim(val->>ks) = '' then
            saude_tira := saude_tira || ks;
          else
            saude_poe := saude_poe || jsonb_build_object(ks, left(btrim(val->>ks), 2000));
          end if;
        end loop;
      elsif k = 'milhas' then
        if jsonb_typeof(val) = 'null' then tira := tira || k;
        elsif jsonb_typeof(val) <> 'array' then
          rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'valor_invalido'); continue;
        else
          select coalesce(jsonb_agg(jsonb_build_object('programa', left(btrim(coalesce(m->>'programa', '')), 80),
                                                       'numero', left(btrim(coalesce(m->>'numero', '')), 40))), '[]'::jsonb)
            into milhas from jsonb_array_elements(val) m
           where jsonb_typeof(m) = 'object' and (btrim(coalesce(m->>'programa', '')) <> '' or btrim(coalesce(m->>'numero', '')) <> '');
          if jsonb_array_length(milhas) = 0 then tira := tira || k; else poe := poe || jsonb_build_object(k, milhas); end if;
        end if;
      elsif k = any(bool_cols) then
        if jsonb_typeof(val) = 'boolean' then poe := poe || jsonb_build_object(k, val);
        elsif jsonb_typeof(val) = 'null' then tira := tira || k;
        else rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'valor_invalido'); continue;
        end if;
      elsif jsonb_typeof(val) = 'null' or coalesce(txt, '') = '' then
        tira := tira || k;
      else
        poe := poe || jsonb_build_object(k, left(txt, 2000));
      end if;

    -- ── VIAGEM ──
    elsif k = any(viagem_cols) then
      viagem := viagem || jsonb_build_object(k, nullif(left(coalesce(txt, ''), 2000), ''));

    else
      rejeitados := rejeitados || jsonb_build_object('campo', k, 'motivo', 'campo_nao_permitido');
      continue;
    end if;
    salvos := salvos || k;
  end loop;

  -- PESSOA → rel_clientes (cad_trg_ficha espalha pros passageiros)
  for k, val in select * from jsonb_each(pessoa) loop
    execute format('update rel_clientes set %1$I = $1::%2$s, atualizado_em = now() where id = $2 and %1$I is distinct from $1::%2$s',
                   k, case when k in ('nascimento', 'passaporte_validade') then 'date' else 'text' end)
      using val #>> '{}', c;
  end loop;

  -- PERFIL → rel_clientes.perfil (+ cópia nas idas futuras, igual cad_salvar_perfil)
  if poe <> '{}'::jsonb or cardinality(tira) > 0 or saude_poe <> '{}'::jsonb or cardinality(saude_tira) > 0 then
    update rel_clientes
       set perfil = (coalesce(case when jsonb_typeof(perfil) = 'object' then perfil end, '{}'::jsonb) - tira) || poe
                    || case when saude_poe <> '{}'::jsonb or cardinality(saude_tira) > 0
                            then jsonb_build_object('saude', (coalesce(case when jsonb_typeof(perfil->'saude') = 'object' then perfil->'saude' end, '{}'::jsonb) - saude_tira) || saude_poe)
                            else '{}'::jsonb end
                    || jsonb_build_object('atualizado_em', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                                          'atualizado_por', null, 'atualizado_via', 'app_viajante')
     where id = c;

    perform set_config('cad.sync', 'on', true);
    update passageiros q
       set contato_emergencia_nome = case when 'contato_emergencia_nome' = any(salvos) then poe->>'contato_emergencia_nome' else q.contato_emergencia_nome end,
           contato_emergencia_fone = case when 'contato_emergencia_fone' = any(salvos) then poe->>'contato_emergencia_fone' else q.contato_emergencia_fone end,
           contato_emergencia_vinculo = case when 'contato_emergencia_vinculo' = any(salvos) then poe->>'contato_emergencia_vinculo' else q.contato_emergencia_vinculo end,
           restricoes_alimentares = case when 'restricoes_alimentares' = any(salvos) then poe->>'restricoes_alimentares' else q.restricoes_alimentares end,
           saude = case when saude_poe <> '{}'::jsonb or cardinality(saude_tira) > 0
                        then (coalesce(case when jsonb_typeof(q.saude) = 'object' then q.saude end, '{}'::jsonb) - saude_tira) || saude_poe else q.saude end,
           -- só NESTA viagem: camiseta/profissão/instagram e preferências de voo
           perfil_viajante = case when q.id = x.passageiro_id and (poe ?| array['camiseta', 'profissao', 'instagram'] or tira && array['camiseta', 'profissao', 'instagram'])
                                  then (coalesce(case when jsonb_typeof(q.perfil_viajante) = 'object' then q.perfil_viajante end, '{}'::jsonb)
                                        - array(select unnest(tira) intersect select unnest(array['camiseta', 'profissao', 'instagram'])))
                                       || (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(poe) where key in ('camiseta', 'profissao', 'instagram'))
                                  else q.perfil_viajante end,
           pref_marcar_assento = case when q.id = x.passageiro_id and 'pref_marcar_assento' = any(salvos) then (poe->>'pref_marcar_assento')::boolean else q.pref_marcar_assento end,
           pref_upgrade_classe = case when q.id = x.passageiro_id and 'pref_upgrade_classe' = any(salvos) then poe->>'pref_upgrade_classe' else q.pref_upgrade_classe end,
           ja_viajou_internacional = case when q.id = x.passageiro_id and 'ja_viajou_internacional' = any(salvos) then (poe->>'ja_viajou_internacional')::boolean else q.ja_viajou_internacional end,
           paises_visitados = case when q.id = x.passageiro_id and 'paises_visitados' = any(salvos) then poe->>'paises_visitados' else q.paises_visitados end
      from expedicoes e
     where q.cliente_id = c and e.id = q.expedicao_id
       and coalesce(q.status_reserva::text, '') <> 'Cancelado'
       and (q.id = x.passageiro_id
            or coalesce(e.data_retorno, e.data_embarque, current_date) >= _app_hoje());
    perform set_config('cad.sync', coalesce(guarda, 'off'), true);
  end if;

  -- VIAGEM
  if x.modelo = 'exp' then
    if viagem <> '{}'::jsonb then
      update passageiros
         set quarto_desejado = case when viagem ? 'quarto_desejado' then viagem->>'quarto_desejado' else quarto_desejado end,
             acompanhante_dividir_com = case when viagem ? 'dividir_quarto_com' then viagem->>'dividir_quarto_com' else acompanhante_dividir_com end,
             condicoes_medicas = case when viagem ? 'condicoes_medicas' then viagem->>'condicoes_medicas' else condicoes_medicas end
       where id = x.passageiro_id;
    end if;
    select coalesce(g.data_retorno, e.data_retorno), coalesce(e.tipo, 'expedicao') = 'expedicao'
      into volta, exige_camiseta
      from passageiros p join expedicoes e on e.id = p.expedicao_id left join grupos_expedicao g on g.id = p.grupo_id
     where p.id = x.passageiro_id;
  else
    select data_retorno into volta from rel_viagens where id = x.rel_viagem_id;
    if viagem <> '{}'::jsonb or poe ?| array['contato_emergencia_nome', 'contato_emergencia_fone', 'contato_emergencia_vinculo', 'restricoes_alimentares']
       or tira && array['contato_emergencia_nome', 'contato_emergencia_fone', 'contato_emergencia_vinculo', 'restricoes_alimentares']
       or saude_poe <> '{}'::jsonb or cardinality(saude_tira) > 0 then
      insert into rel_viagem_passageiros (viagem_id, cliente_id) values (x.rel_viagem_id, c)
        on conflict (viagem_id, cliente_id) do nothing;
      update rel_viagem_passageiros r
         set quarto_desejado = case when viagem ? 'quarto_desejado' then viagem->>'quarto_desejado' else r.quarto_desejado end,
             dividir_quarto_com = case when viagem ? 'dividir_quarto_com' then viagem->>'dividir_quarto_com' else r.dividir_quarto_com end,
             condicoes_medicas = case when viagem ? 'condicoes_medicas' then viagem->>'condicoes_medicas' else r.condicoes_medicas end,
             contato_emergencia_nome = case when 'contato_emergencia_nome' = any(salvos) then poe->>'contato_emergencia_nome' else r.contato_emergencia_nome end,
             contato_emergencia_fone = case when 'contato_emergencia_fone' = any(salvos) then poe->>'contato_emergencia_fone' else r.contato_emergencia_fone end,
             contato_emergencia_vinculo = case when 'contato_emergencia_vinculo' = any(salvos) then poe->>'contato_emergencia_vinculo' else r.contato_emergencia_vinculo end,
             restricoes_alimentares = case when 'restricoes_alimentares' = any(salvos) then poe->>'restricoes_alimentares' else r.restricoes_alimentares end,
             saude = case when saude_poe <> '{}'::jsonb or cardinality(saude_tira) > 0
                          then (coalesce(case when jsonb_typeof(r.saude) = 'object' then r.saude end, '{}'::jsonb) - saude_tira) || saude_poe else r.saude end,
             ficha_atualizada_em = now()
       where r.viagem_id = x.rel_viagem_id and r.cliente_id = c;
    end if;
    select vp.id into rvp from rel_viagem_passageiros vp where vp.viagem_id = x.rel_viagem_id and cad_ficha_viva(vp.cliente_id) = c limit 1;
  end if;

  return jsonb_build_object(
    'ok', true,
    'salvos', to_jsonb(salvos),
    'rejeitados', rejeitados,
    'ficha', _app_ficha(c, x.passageiro_id, rvp, exige_camiseta, volta));
exception when others then
  perform set_config('cad.sync', coalesce(guarda, 'off'), true);
  raise;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 7) Permissões: NINGUÉM além de service_role (nada de anon/authenticated)
-- ═════════════════════════════════════════════════════════════════════════════
revoke all on function _app_hoje() from public, anon, authenticated;
revoke all on function _app_fase(date, date) from public, anon, authenticated;
revoke all on function _app_nome_bate(text[], text) from public, anon, authenticated;
revoke all on function _app_contato(uuid) from public, anon, authenticated;
revoke all on function _app_ref(text) from public, anon, authenticated;
revoke all on function _app_ficha(uuid, uuid, uuid, boolean, date) from public, anon, authenticated;
revoke all on function _app_eventos(text, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function _rel_roteiro_toca() from public, anon, authenticated;
revoke all on function app_viagens_da_pessoa(uuid) from public, anon, authenticated;
revoke all on function app_viagem(text) from public, anon, authenticated;
revoke all on function app_ficha_salvar(text, jsonb) from public, anon, authenticated;
grant execute on function app_viagens_da_pessoa(uuid) to service_role;
grant execute on function app_viagem(text) to service_role;
grant execute on function app_ficha_salvar(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (rodar à mão se precisar desfazer):
-- drop function if exists app_ficha_salvar(text, jsonb);
-- drop function if exists app_viagem(text);
-- drop function if exists app_viagens_da_pessoa(uuid);
-- drop function if exists _app_eventos(text, uuid, uuid, uuid);
-- drop function if exists _app_ficha(uuid, uuid, uuid, boolean, date);
-- drop function if exists _app_ref(text);
-- drop function if exists _app_contato(uuid);
-- drop function if exists _app_nome_bate(text[], text);
-- drop function if exists _app_fase(date, date);
-- drop function if exists _app_hoje();
-- drop table if exists rel_viagem_roteiro_dias;
-- drop function if exists _rel_roteiro_toca();
-- alter table rel_viagem_passageiros drop column if exists quarto_desejado, drop column if exists dividir_quarto_com,
--   drop column if exists condicoes_medicas, drop column if exists contato_emergencia_nome,
--   drop column if exists contato_emergencia_fone, drop column if exists contato_emergencia_vinculo,
--   drop column if exists restricoes_alimentares, drop column if exists saude, drop column if exists ficha_atualizada_em;
