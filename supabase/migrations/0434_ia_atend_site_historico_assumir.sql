-- 0434 — IA de Atendimento, rodada 2 (Bruno, 30/11/2026)
-- -----------------------------------------------------------------------------
-- "Sejá fácil para qualquer pessoa fazer as alterações (cargos de supervisão)
--  Eu preciso que ela se atualize sozinha [...] roteiros atualizados, faixa de
--  investimento também! Temos que ter um botão para o SDR continuar o
--  atendimento no lugar da IA e é importante mantermos a ficha do SPIN para
--  todos os SDRs acompanharem pós primeiro contato"
--
-- 1. ia_atend_site: o que a IA sabe de cada expedição vem da página oficial
--    (setuforeuvouviagens.com.br/<slug>), relida sozinha (api/_iaSite.js).
--    Do time fica só `notas_time` (complemento, nunca sobrescrito pelo site).
-- 2. ia_atend_historico + ia_atend_desfazer(): toda mudança de regra, método,
--    modelo, estilo de SDR e nota de destino fica registrada com quem mudou e
--    dá pra voltar com um clique — quem supervisiona mexe sem medo.
-- 3. ia_atend_conversas: quem está respondendo cada lead (IA ou SDR). O SDR
--    assume e devolve pela tela da conversa. A Fase 5 (número real) só deixa a
--    IA responder quando estado = 'ia'.
-- 4. ia_atend_ficha_lead aberta pro time: quem enxerga o lead enxerga e edita a
--    ficha SPIN/BANT (mesma regra do qs_leads, pela própria RLS dele).
-- 5. Simulador: o gestor pode "assumir como SDR" (papel 'sdr', IA pausada).
-- -----------------------------------------------------------------------------

-- ── 1. Páginas do site ───────────────────────────────────────────────────────
create table if not exists ia_atend_site (
  slug        text primary key,
  url         text,
  tipo        text not null default 'expedicao' check (tipo in ('expedicao','pacote')),
  ativo       boolean not null default true,
  nome        text,
  asset       text,                 -- JS publicado da página: mudou o nome = mudou o conteúdo
  principal   jsonb,                -- dados crus da página (datas, faixa...)
  secoes      jsonb not null default '{}'::jsonb,  -- {resumo, roteiro, incluso, nao-incluso, investimento, faq, por-que-com-a-agencia}
  lido_em     timestamptz,
  mudou_em    timestamptz,
  erro        text,
  mudancas    jsonb not null default '[]'::jsonb,  -- últimas mudanças percebidas [{em, o_que}]
  notas_time  text not null default '',
  notas_por   uuid references qs_users(id) on delete set null,
  notas_em    timestamptz,
  criado_em   timestamptz not null default now()
);

insert into ia_atend_site (slug, tipo) values
  ('amazonia','expedicao'), ('japao-marco','expedicao'), ('japao-outubro','expedicao'), ('china','expedicao'),
  ('peru','expedicao'), ('tailandia','expedicao'), ('turquia-grecia','expedicao'), ('islandia','expedicao'),
  ('egito','expedicao'), ('italia','expedicao'),
  ('patagonia-austral','pacote'), ('patagonia-chilena','pacote'), ('atacama','pacote'), ('cancun-xcaret','pacote'), ('peru-classico','pacote')
on conflict (slug) do nothing;

-- As duas fichas antigas do Japão viraram duas páginas no site.
update ia_atend_vinculo v set slug = 'japao-outubro'
  from expedicoes e where e.id = v.expedicao_id and v.slug in ('japao','japao-china') and extract(month from e.data_embarque) >= 9;
update ia_atend_vinculo v set slug = 'japao-marco'
  from expedicoes e where e.id = v.expedicao_id and v.slug in ('japao','japao-china') and extract(month from e.data_embarque) < 9;

-- ── 2. Histórico com desfazer ────────────────────────────────────────────────
create table if not exists ia_atend_historico (
  id      bigint generated always as identity primary key,
  alvo    text not null,         -- 'config.regras_base' | 'perfil.estilo:<sdr>' | 'site.notas_time:<slug>' ...
  rotulo  text not null,
  antes   text,
  depois  text,
  por     uuid,
  em      timestamptz not null default now()
);
create index if not exists ia_atend_historico_em on ia_atend_historico (em desc);

create or replace function ia_atend_hist_config() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.regras_base is distinct from old.regras_base then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('config.regras_base', 'Regras gerais', old.regras_base, new.regras_base, auth.uid());
  end if;
  if new.metodo is distinct from old.metodo then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('config.metodo', 'Método SPIN + BANT', old.metodo, new.metodo, auth.uid());
  end if;
  if new.modelo is distinct from old.modelo then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('config.modelo', 'Modelo do atendimento', old.modelo, new.modelo, auth.uid());
  end if;
  if new.modelo_revisor is distinct from old.modelo_revisor then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('config.modelo_revisor', 'Modelo do revisor', old.modelo_revisor, new.modelo_revisor, auth.uid());
  end if;
  if new.revisor_ligado is distinct from old.revisor_ligado then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('config.revisor_ligado', 'Revisor diário', old.revisor_ligado::text, new.revisor_ligado::text, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists ia_atend_hist_config on ia_atend_config;
create trigger ia_atend_hist_config after update on ia_atend_config for each row execute function ia_atend_hist_config();

create or replace function ia_atend_hist_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
declare nome text := coalesce((select split_part(name, ' ', 1) from qs_users where id = new.sdr_id), 'SDR');
begin
  if new.estilo is distinct from old.estilo then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por)
    values ('perfil.estilo:' || new.sdr_id, 'Jeito de escrever de ' || nome || case when auth.uid() is null then ' (recálculo automático)' else '' end, old.estilo, new.estilo, auth.uid());
  end if;
  if new.instrucoes is distinct from old.instrucoes then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por) values ('perfil.instrucoes:' || new.sdr_id, 'Observações sobre ' || nome, old.instrucoes, new.instrucoes, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists ia_atend_hist_perfil on ia_atend_perfis;
create trigger ia_atend_hist_perfil after update on ia_atend_perfis for each row execute function ia_atend_hist_perfil();

create or replace function ia_atend_hist_site() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.notas_time is distinct from old.notas_time then
    insert into ia_atend_historico (alvo, rotulo, antes, depois, por)
    values ('site.notas_time:' || new.slug, 'Observações do time — ' || coalesce(new.nome, new.slug), old.notas_time, new.notas_time, auth.uid());
  end if;
  return new;
end $$;
drop trigger if exists ia_atend_hist_site on ia_atend_site;
create trigger ia_atend_hist_site after update on ia_atend_site for each row execute function ia_atend_hist_site();

-- Volta o campo pro valor ANTES daquela mudança (a volta também entra no histórico).
create or replace function ia_atend_desfazer(p_id bigint) returns text
language plpgsql security definer set search_path = public as $$
declare h ia_atend_historico; campo text; chave text;
begin
  if not ia_atend_pode() then raise exception 'Só a coordenação do comercial.'; end if;
  select * into h from ia_atend_historico where id = p_id;
  if h.id is null then raise exception 'Mudança não encontrada.'; end if;
  campo := split_part(split_part(h.alvo, ':', 1), '.', 2);
  chave := nullif(split_part(h.alvo, ':', 2), '');
  if h.alvo like 'config.%' then
    if campo = 'revisor_ligado' then
      update ia_atend_config set revisor_ligado = coalesce(h.antes::boolean, false), atualizado_em = now(), atualizado_por = auth.uid() where id = 1;
    elsif campo in ('regras_base','metodo','modelo','modelo_revisor') then
      execute format('update ia_atend_config set %I = $1, atualizado_em = now(), atualizado_por = $2 where id = 1', campo) using coalesce(h.antes, ''), auth.uid();
    end if;
  elsif h.alvo like 'perfil.%' and campo in ('estilo','instrucoes') then
    execute format('update ia_atend_perfis set %I = $1, atualizado_em = now() %s where sdr_id = $2', campo,
                   case when campo = 'estilo' then ', estilo_travado = true' else '' end) using h.antes, chave::uuid;
  elsif h.alvo like 'site.notas_time:%' then
    update ia_atend_site set notas_time = coalesce(h.antes, ''), notas_por = auth.uid(), notas_em = now() where slug = chave;
  else
    raise exception 'Essa mudança não dá pra desfazer daqui.';
  end if;
  return h.rotulo;
end $$;

-- ── 3. Quem responde cada lead: IA ou SDR ────────────────────────────────────
create table if not exists ia_atend_conversas (
  lead_id       uuid primary key references qs_leads(id) on delete cascade,
  estado        text not null default 'ia' check (estado in ('ia','humano')),
  assumida_por  uuid references qs_users(id) on delete set null,
  assumida_em   timestamptz,
  motivo        text,
  devolvida_por uuid references qs_users(id) on delete set null,
  devolvida_em  timestamptz,
  atualizada_em timestamptz not null default now()
);

-- ── 4. Ficha SPIN/BANT: aberta pra quem enxerga o lead ───────────────────────
alter table ia_atend_ficha_lead add column if not exists autores jsonb not null default '{}'::jsonb; -- {campo: {por, nome, em, ia}}
alter table ia_atend_ficha_lead add column if not exists atualizada_por uuid references qs_users(id) on delete set null;

-- ── 5. Simulador: SDR assume ─────────────────────────────────────────────────
alter table ia_atend_sim_msgs drop constraint if exists ia_atend_sim_msgs_papel_check;
alter table ia_atend_sim_msgs add constraint ia_atend_sim_msgs_papel_check check (papel in ('cliente','ia','sistema','sdr'));
alter table ia_atend_simulacoes add column if not exists ia_pausada boolean not null default false;

-- ── RLS ──────────────────────────────────────────────────────────────────────
alter table ia_atend_site enable row level security;
alter table ia_atend_historico enable row level security;
alter table ia_atend_conversas enable row level security;

drop policy if exists ia_atend_site_gestor on ia_atend_site;
create policy ia_atend_site_gestor on ia_atend_site for all to authenticated using (qs_is_manager()) with check (qs_is_manager());
drop policy if exists ia_atend_historico_gestor on ia_atend_historico;
create policy ia_atend_historico_gestor on ia_atend_historico for select to authenticated using (qs_is_manager());

-- Lead visível (pela RLS do próprio qs_leads) = conversa e ficha visíveis/editáveis.
drop policy if exists ia_atend_conversas_time on ia_atend_conversas;
create policy ia_atend_conversas_time on ia_atend_conversas for all to authenticated
  using (exists (select 1 from qs_leads l where l.id = lead_id))
  with check (exists (select 1 from qs_leads l where l.id = lead_id));
drop policy if exists ia_atend_ficha_lead_time on ia_atend_ficha_lead;
create policy ia_atend_ficha_lead_time on ia_atend_ficha_lead for all to authenticated
  using (exists (select 1 from qs_leads l where l.id = lead_id))
  with check (exists (select 1 from qs_leads l where l.id = lead_id));

revoke all on ia_atend_site, ia_atend_historico, ia_atend_conversas from anon;
grant select, insert, update, delete on ia_atend_site, ia_atend_conversas, ia_atend_ficha_lead to authenticated;
grant select on ia_atend_historico to authenticated;
grant all on ia_atend_site, ia_atend_historico, ia_atend_conversas to service_role;
revoke all on function ia_atend_desfazer(bigint) from public, anon;
grant execute on function ia_atend_desfazer(bigint) to authenticated;
