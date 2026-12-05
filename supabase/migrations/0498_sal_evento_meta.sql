-- 0498 — SAL vira evento na Meta (Everton, 05/12/2026)
--
-- Quando o especialista aceita o lead na reunião (qs_meetings.sal = 'aceito'),
-- o QS avisa o servidor de tags (Stape), que repassa o evento "SAL" pra Meta
-- pela API de Conversões. É o sinal de "lead qualificado de verdade" que falta
-- pra Meta: hoje ela só enxerga quem preencheu o formulário.
--
-- Quem envia é o cron /api/meta-sal (a cada 10 min). Estas colunas são o
-- marcador dele: o que já foi, quantas vezes tentou e o último erro.
-- Nada aqui muda o comportamento da tela — só acrescenta colunas.

alter table qs_meetings add column if not exists sal_meta_enviado_em timestamptz;
alter table qs_meetings add column if not exists sal_meta_tentativas integer not null default 0;
alter table qs_meetings add column if not exists sal_meta_erro text;

comment on column qs_meetings.sal_meta_enviado_em is 'Quando o evento SAL desta reunião chegou no servidor de tags (Stape → Meta). Nulo = ainda não foi.';
comment on column qs_meetings.sal_meta_tentativas is 'Quantas vezes o cron /api/meta-sal tentou enviar. Para de tentar em 5.';
comment on column qs_meetings.sal_meta_erro is 'Último erro do envio do SAL pra Meta (ou o motivo de ter pulado).';

-- A fila do cron: SAL aceito que ainda não foi.
create index if not exists qs_meetings_sal_meta_fila_idx
  on qs_meetings (sal_at)
  where sal = 'aceito' and sal_meta_enviado_em is null;
