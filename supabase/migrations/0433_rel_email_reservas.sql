-- 0433_rel_email_reservas.sql
-- -----------------------------------------------------------------------------
-- ALTERAÇÕES DE VOO PELO E-MAIL reservas@ (Bruno, 30/11/2026).
--   "reservas@agenciasetuforeuvou.com é onde recebemos todas as alterações de
--    voos — quero uma IA dentro do QS notificando qualquer alteração no voo de
--    qualquer pessoa, sem ter que ficar acessando o e-mail".
--
-- Decisões (30/11): leitura por IMAP com senha de app (env na Vercel); a IA
-- AVISA e alguém do Relacionamento confere e APLICA com 1 clique (a IA nunca
-- muda o voo sozinha); aviso só dentro do QS (aba + sino + faixa na ficha).
--
-- O QUE TEM AQUI
--   • rel_email_reservas: 1 linha por e-mail lido da caixa (nunca marca como
--     lido no Gmail: a caixa abre só leitura). status: novo → ignorado |
--     alteracao | nao_identificado | erro | resolvido.
--   • rel_alteracoes_voo: o que a IA achou, 1 linha por (e-mail, viagem,
--     trecho). `campos` = exatamente o que o "Aplicar" grava no trecho (mesmo
--     formato do rel_corrigir_trecho). Sem trecho = voo novo (insere).
--   • rel_email_reservas_estado: onde a leitura parou (UID do IMAP) e o último
--     erro — a tela mostra "última leitura há X min".
--   • RPCs: rel_alteracao_aplicar (passa pela CORREÇÃO MANUAL da 0227: fica no
--     histórico com desfazer e o Bitrix/Expedições não sobrescrevem),
--     rel_alteracao_descartar, rel_email_reservas_resolver, e
--     rel_alteracoes_avisar (service_role: sino pra quem é do Relacionamento).
--
-- Idempotente. Rollback no fim (comentado).
-- -----------------------------------------------------------------------------

-- ── 1. Tabelas ──────────────────────────────────────────────────────────────
create table if not exists rel_email_reservas (
  id            uuid primary key default gen_random_uuid(),
  message_id    text not null unique,
  imap_uid      bigint,
  de            text,
  assunto       text,
  recebido_em   timestamptz,
  corpo_texto   text,
  status        text not null default 'novo'
                check (status in ('novo', 'ignorado', 'alteracao', 'nao_identificado', 'erro', 'resolvido')),
  motivo        text,          -- por que foi ignorado / o erro
  ia_leitura    jsonb,         -- o JSON que a IA devolveu
  tentativas    int not null default 0,
  processado_em timestamptz,
  resolvido_por uuid references qs_users(id) on delete set null,
  criado_em     timestamptz not null default now()
);
create index if not exists rel_email_reservas_status_idx on rel_email_reservas (status, recebido_em desc);

create table if not exists rel_alteracoes_voo (
  id            uuid primary key default gen_random_uuid(),
  email_id      uuid not null references rel_email_reservas(id) on delete cascade,
  viagem_id     uuid not null references rel_viagens(id) on delete cascade,
  trecho_id     uuid references rel_viagem_trechos(id) on delete set null,
  tipo          text not null check (tipo in ('horario', 'cancelamento', 'troca_voo', 'novo_voo', 'outro')),
  resumo        text,
  antes         jsonb,         -- o trecho como estava (partida_em, fusos, nº, rota…)
  campos        jsonb,         -- o que o Aplicar grava (null = cancelamento)
  status        text not null default 'pendente' check (status in ('pendente', 'aplicada', 'descartada')),
  motivo        text,
  correcao_id   uuid,          -- rel_viagem_correcoes.id quando aplicada por correção
  resolvido_por uuid references qs_users(id) on delete set null,
  resolvido_em  timestamptz,
  criado_em     timestamptz not null default now()
);
create index if not exists rel_alteracoes_voo_pend_idx on rel_alteracoes_voo (status, criado_em desc);
create index if not exists rel_alteracoes_voo_viagem_idx on rel_alteracoes_voo (viagem_id, status);
-- o mesmo e-mail não gera 2x a mesma alteração do mesmo trecho
create unique index if not exists rel_alteracoes_voo_uq
  on rel_alteracoes_voo (email_id, viagem_id, coalesce(trecho_id, '00000000-0000-0000-0000-000000000000'::uuid), md5(coalesce(campos::text, '')));

create table if not exists rel_email_reservas_estado (
  id             int primary key default 1 check (id = 1),
  uidvalidity    text,
  ultimo_uid     bigint,
  ultima_leitura timestamptz,
  ultimo_erro    text,
  ultimo_erro_em timestamptz
);
insert into rel_email_reservas_estado (id) values (1) on conflict do nothing;

-- Trecho que veio do e-mail (voo novo aplicado): fonte própria.
alter table rel_viagem_trechos drop constraint if exists rel_viagem_trechos_fonte_check;
alter table rel_viagem_trechos add constraint rel_viagem_trechos_fonte_check
  check (fonte in ('manual', 'expedicoes', 'bitrix', 'ia', 'venda', 'email'));

-- ── 2. Acesso: só leitura pra quem é do Relacionamento; escrita pelas RPCs ──
alter table rel_email_reservas enable row level security;
alter table rel_alteracoes_voo enable row level security;
alter table rel_email_reservas_estado enable row level security;

drop policy if exists rel_email_reservas_ler on rel_email_reservas;
create policy rel_email_reservas_ler on rel_email_reservas for select to authenticated using (rel_tem_acesso());
drop policy if exists rel_alteracoes_voo_ler on rel_alteracoes_voo;
create policy rel_alteracoes_voo_ler on rel_alteracoes_voo for select to authenticated using (rel_tem_acesso());
drop policy if exists rel_email_reservas_estado_ler on rel_email_reservas_estado;
create policy rel_email_reservas_estado_ler on rel_email_reservas_estado for select to authenticated using (rel_tem_acesso());

revoke all on rel_email_reservas, rel_alteracoes_voo, rel_email_reservas_estado from anon, public;
revoke insert, update, delete, truncate on rel_email_reservas, rel_alteracoes_voo, rel_email_reservas_estado from authenticated;
grant select on rel_email_reservas, rel_alteracoes_voo, rel_email_reservas_estado to authenticated;

-- ── 3. Aplicar (1 clique) ───────────────────────────────────────────────────
create or replace function rel_alteracao_aplicar(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare a rel_alteracoes_voo; e rel_email_reservas; motivo text; cid uuid; novo uuid; c jsonb;
begin
  select * into a from rel_alteracoes_voo where id = p_id for update;
  if not found then raise exception 'Alteração não encontrada.'; end if;
  if a.status <> 'pendente' then raise exception 'Essa alteração já foi %.', a.status; end if;
  select * into e from rel_email_reservas where id = a.email_id;
  motivo := 'E-mail reservas@ de ' || to_char(coalesce(e.recebido_em, e.criado_em) at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI')
            || coalesce(': ' || left(e.assunto, 120), '');
  perform rel_correcao_checar(motivo);

  if a.tipo = 'cancelamento' then
    if a.trecho_id is null then raise exception 'O voo cancelado não está mais na viagem.'; end if;
    cid := rel_trecho_situacao(a.trecho_id, 'cancelado', motivo);
  elsif a.trecho_id is not null then
    if a.campos is null or a.campos = '{}'::jsonb then raise exception 'Nada pra aplicar.'; end if;
    cid := rel_corrigir_trecho(a.trecho_id, a.campos, motivo);
  else
    -- voo novo (troca de voo / conexão nova): entra como trecho corrigido à mão
    c := a.campos;
    if c is null or (c->>'partida_em') is null then raise exception 'O voo novo veio sem data/hora.'; end if;
    insert into rel_viagem_trechos (viagem_id, tipo, fonte, origem, destino, origem_codigo, destino_codigo,
                                    partida_em, chegada_em, partida_fuso, chegada_fuso, companhia, numero, localizador,
                                    observacoes, corrigido_em, corrigido_por)
    values (a.viagem_id, coalesce(c->>'tipo', 'voo_internacional'), 'email',
            c->>'origem', c->>'destino', c->>'origem_codigo', c->>'destino_codigo',
            (c->>'partida_em')::timestamptz, nullif(c->>'chegada_em', '')::timestamptz,
            c->>'partida_fuso', c->>'chegada_fuso', c->>'companhia', c->>'numero', c->>'localizador',
            motivo, now(), auth.uid())
    returning id into novo;
  end if;

  update rel_alteracoes_voo
     set status = 'aplicada', resolvido_por = auth.uid(), resolvido_em = now(), correcao_id = cid,
         trecho_id = coalesce(trecho_id, novo)
   where id = p_id;
  return 'aplicada';
end;
$$;

create or replace function rel_alteracao_descartar(p_id uuid, p_motivo text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not rel_tem_acesso() then raise exception 'Sem acesso ao Relacionamento.'; end if;
  update rel_alteracoes_voo
     set status = 'descartada', motivo = nullif(trim(coalesce(p_motivo, '')), ''), resolvido_por = auth.uid(), resolvido_em = now()
   where id = p_id and status = 'pendente';
  if not found then raise exception 'Essa alteração não está mais pendente.'; end if;
end;
$$;

-- E-mail que a IA não ligou a nenhuma viagem: "já resolvi".
create or replace function rel_email_reservas_resolver(p_email uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not rel_tem_acesso() then raise exception 'Sem acesso ao Relacionamento.'; end if;
  update rel_email_reservas set status = 'resolvido', resolvido_por = auth.uid() where id = p_email;
end;
$$;

-- ── 4. Sino: 1 aviso por e-mail pra quem é do Relacionamento ────────────────
-- Chamado pelo servidor (service_role) depois de processar o e-mail.
create or replace function rel_alteracoes_avisar(p_email uuid)
returns int language plpgsql security definer set search_path = public as $$
declare e rel_email_reservas; n_viagens int; v_viagem uuid; v_nome text; titulo text; texto text; link text; k int := 0;
begin
  select * into e from rel_email_reservas where id = p_email;
  if not found or e.status not in ('alteracao', 'nao_identificado') then return 0; end if;
  select count(distinct viagem_id), min(viagem_id::text)::uuid into n_viagens, v_viagem
    from rel_alteracoes_voo where email_id = p_email and status = 'pendente';
  if e.status = 'alteracao' and n_viagens = 0 then return 0; end if;
  if n_viagens = 1 then
    select coalesce(cliente_nome, titulo) into v_nome from rel_viagens_v where id = v_viagem;
    titulo := 'Alteração de voo: ' || coalesce(v_nome, 'viagem');
    link := '#rel/viagem/' || v_viagem;
  elsif n_viagens > 1 then
    titulo := 'Alteração de voo em ' || n_viagens || ' viagens';
    link := '#rel/viagens?aba=alteracoes';
  else
    titulo := 'Alteração de voo sem viagem achada';
    link := '#rel/viagens?aba=alteracoes';
  end if;
  texto := left(coalesce(e.ia_leitura->>'resumo', e.assunto, ''), 240);

  insert into qs_avisos (user_id, tipo, area, titulo, texto, link, origem, origem_id, chave)
  select u.id, 'alteracao_voo', 'relacionamento', titulo, texto, link, 'rel_email_reservas', p_email::text, 'alt-voo:' || p_email
    from qs_users u
   where u.is_active
     and (('relacionamento' = any(u.setores) and u.role <> 'admin')
          or (u.role = 'admin' and not exists (select 1 from qs_users x where x.is_active and x.role <> 'admin' and 'relacionamento' = any(x.setores))))
  on conflict (user_id, chave) do nothing;
  get diagnostics k = row_count;
  return k;
end;
$$;

revoke all on function rel_alteracao_aplicar(uuid), rel_alteracao_descartar(uuid, text), rel_email_reservas_resolver(uuid), rel_alteracoes_avisar(uuid) from public, anon;
grant execute on function rel_alteracao_aplicar(uuid), rel_alteracao_descartar(uuid, text), rel_email_reservas_resolver(uuid) to authenticated;
revoke execute on function rel_alteracoes_avisar(uuid) from authenticated;
grant execute on function rel_alteracoes_avisar(uuid) to service_role;

-- ── Rollback ────────────────────────────────────────────────────────────────
-- drop function if exists rel_alteracoes_avisar(uuid), rel_email_reservas_resolver(uuid),
--   rel_alteracao_descartar(uuid, text), rel_alteracao_aplicar(uuid);
-- drop table if exists rel_alteracoes_voo, rel_email_reservas, rel_email_reservas_estado;
-- alter table rel_viagem_trechos drop constraint if exists rel_viagem_trechos_fonte_check;
-- alter table rel_viagem_trechos add constraint rel_viagem_trechos_fonte_check
--   check (fonte in ('manual', 'expedicoes', 'bitrix', 'ia', 'venda'));
