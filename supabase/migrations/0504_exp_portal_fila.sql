-- 0504 — 07/12/2026: QS ⇄ portal do viajante SÓ por API.
-- O portal (/amigo, /lider, /a/, /inscricao) volta a morar em sistema-expedicoes.vercel.app
-- e lê o banco de lá. O QS manda nos dados: tudo que muda aqui entra nesta fila e o cron
-- (/api/expedicoes?acao=portal-sync, api/_expPortalSync.js) leva pela API /api/qs-sync
-- do portal. O que o portal grava lá (senha, 1º acesso, inscrição, log) volta pela mesma API
-- e entra aqui por exp_espelho_aplicar (que liga exp.espelho → não volta pra fila).

create table if not exists public.exp_portal_fila (
  id bigserial primary key,
  tabela text not null,
  pk text not null,
  op text not null,
  em timestamptz not null default now(),
  tentativas int not null default 0,
  erro text
);
create index if not exists exp_portal_fila_tent on public.exp_portal_fila (tentativas, id);
alter table public.exp_portal_fila enable row level security;
revoke all on public.exp_portal_fila from anon, authenticated;

create or replace function public._exp_portal_fila() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('exp.espelho', true), '') = 'on' then return null; end if;
  insert into exp_portal_fila (tabela, pk, op)
  values (tg_table_name, (case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end) ->> tg_argv[0], tg_op);
  return null;
end $$;

do $$
declare t text; pk text;
begin
  foreach t in array array[
    'fornecedores:id','requisitos_destino:id','cambios:moeda','compras_bitrix:id','acesso_senhas:cpf',
    'expedicoes:id','grupos_expedicao:id','extensoes:id','quartos:id','roteiro_dias:id','roteiro_lider_dias:id',
    'passageiros:id','arquivos:id','documentos:id','passageiro_quarto:id','passageiro_extensao:id',
    'passageiro_requisitos:id','checklist_itens:id','custos:id','pagamentos:id','expedicao_avisos:id',
    'expedicao_info:id','expedicao_passeios:id','expedicao_voos:id','links_expedicao:id','passeios_opcionais:id',
    'passeio_opcional_compras:id','roteiro_dia_fotos:id','inscricoes_pendentes:id','inscricoes_decisoes:id',
    'acesso_links:id','expedamigo_acessos:id'
  ] loop
    pk := split_part(t, ':', 2); t := split_part(t, ':', 1);
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop trigger if exists zz_exp_portal_fila on public.%I', t);
    execute format('create trigger zz_exp_portal_fila after insert or update or delete on public.%I for each row execute function public._exp_portal_fila(%L)', t, pk);
  end loop;
end $$;
