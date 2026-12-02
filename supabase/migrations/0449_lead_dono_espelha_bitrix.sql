-- 0449 — Trocou o dono (SDR) do lead no QS → troca o responsável do card no Bitrix
-- -----------------------------------------------------------------------------
-- 02/12 (Bruno: "Transferência deve mudar sim"). Até aqui transferir/redistribuir
-- lead entre SDRs não mexia no ASSIGNED_BY_ID do card. Como a troca de dono
-- acontece por vários caminhos (transferir, redistribuição, afastar da mesa,
-- rodízio, IA…), quem marca é o BANCO: mudou owner_id de um lead com card →
-- carimba bitrix_dono_pendente_em. A rotina de 10 min (api/leads-sem-card
-- ?acao=retentar → api/_leadDonoBitrix.js) repassa pro Bitrix — SÓ enquanto o
-- card está na Pré-Vendas (funil 25); no Comercial o dono é o closer.
-- -----------------------------------------------------------------------------
alter table qs_leads
  add column if not exists bitrix_dono_pendente_em timestamptz,
  add column if not exists bitrix_dono_erro text;

create or replace function qs_leads_marca_dono_bitrix()
returns trigger language plpgsql as $$
begin
  if new.owner_id is not null
     and new.owner_id is distinct from old.owner_id
     and coalesce(new.bitrix_id, '') <> '' then
    new.bitrix_dono_pendente_em := now();
    new.bitrix_dono_erro := null;
  end if;
  return new;
end $$;

drop trigger if exists trg_qs_leads_marca_dono_bitrix on qs_leads;
create trigger trg_qs_leads_marca_dono_bitrix
  before update of owner_id on qs_leads
  for each row execute function qs_leads_marca_dono_bitrix();

create index if not exists qs_leads_bitrix_dono_pendente_idx
  on qs_leads (bitrix_dono_pendente_em) where bitrix_dono_pendente_em is not null;
