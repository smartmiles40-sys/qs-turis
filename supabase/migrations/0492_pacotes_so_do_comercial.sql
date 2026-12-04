-- 0492 — Pacotes do Operacional: só os pacotes personalizados que o comercial vende (04/12/2026)
-- -----------------------------------------------------------------------------
-- Bruno: "A parte Pacotes deve ter somente os pacotes personalizados que o
-- comercial vende e não deve ter aéreo e etc."
--
-- A tela lia rel_viagens_v.servico = 'pacote'. Esse serviço vem de
-- rel_servico_auto(), que confia no TIPO do card (pipeline de pacote) antes do
-- que o Bitrix diz da venda — por isso entravam passagem aérea, seguro e
-- "Outros" que só passaram pelo funil de pacote (25 de 123 em 04/12).
--
-- Regra (só pra tela Pacotes; o Relacionamento segue igual):
--   - "Venda realizada - Tipo" = "Pacote de Viagens"; ou
--   - esse campo vazio e "Tipo de venda" = "Pacotes de Viagens"; ou
--   - alguém marcou à mão o serviço como pacote (servico_manual).
-- Security invoker: quem chama só enxerga o que já podia ler (rel_viagens_ops_ler).
-- -----------------------------------------------------------------------------
create or replace function public.ops_pacotes_comerciais()
returns setof uuid
language sql
stable
security invoker
set search_path to 'public'
as $$
  select v.id
  from rel_viagens v
  where v.status <> 'arquivada'
    and (
      v.servico_manual = 'pacote'
      or (
        v.servico_manual is null
        and coalesce(
              nullif(v.bitrix_dados->>'Venda realizada - Tipo [UF_CRM_1746631919796]', ''),
              case when v.bitrix_dados->>'Tipo de venda [UF_CRM_1743296167520]' = 'Pacotes de Viagens'
                   then 'Pacote de Viagens' end
            ) = 'Pacote de Viagens'
      )
    )
$$;

revoke all on function public.ops_pacotes_comerciais() from public, anon;
grant execute on function public.ops_pacotes_comerciais() to authenticated;
