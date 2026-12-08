-- 0511 — Rooming: DE ONDE VEM "X divide com Y" (Bruno, 08/12/2026).
--
-- O quarto de quem com quem sai de 4 lugares e a tela não dizia qual:
--   • conexao_viagem_id ........ marcado pelo Ops no rooming ("viajam juntos");
--   • quarto_par_id ............ par de quarto que veio da venda;
--   • acompanhante_nome / acompanhante_divide_quarto ... o viajante na inscrição;
--   • acompanhante_dividir_com / quarto_desejado ....... inscrição, app do
--     viajante (0440 grava no mesmo campo) ou venda.
--
-- Daqui pra frente cada mudança nesses campos fica registrada no próprio
-- passageiro, em rooming_origem = { campo: { por, em } }:
--   por = quem estava logado no QS (auth.uid()); null = pelo sistema
--         (formulário de inscrição, app do viajante, importação);
--   em  = quando.
-- Campo esvaziado sai do registro. O que já existia antes desta migration fica
-- sem registro (a tela diz "antes do registro").

alter table passageiros add column if not exists rooming_origem jsonb not null default '{}'::jsonb;

create or replace function passageiros_rooming_origem() returns trigger
language plpgsql as $$
declare
  campos constant text[] := array[
    'conexao_viagem_id', 'quarto_par_id', 'acompanhante_nome',
    'acompanhante_divide_quarto', 'acompanhante_dividir_com', 'quarto_desejado'];
  c text;
  antes text;
  depois text;
  novo jsonb := to_jsonb(new);
  velho jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  reg jsonb := coalesce(new.rooming_origem, '{}'::jsonb);
begin
  foreach c in array campos loop
    depois := nullif(btrim(coalesce(novo ->> c, '')), '');
    antes := nullif(btrim(coalesce(velho ->> c, '')), '');
    if depois is distinct from antes then
      if depois is null then
        reg := reg - c;
      else
        reg := reg || jsonb_build_object(c, jsonb_build_object('por', auth.uid(), 'em', now()));
      end if;
    end if;
  end loop;
  new.rooming_origem := reg;
  return new;
end $$;

drop trigger if exists passageiros_rooming_origem on passageiros;
create trigger passageiros_rooming_origem
  before insert or update on passageiros
  for each row execute function passageiros_rooming_origem();
