-- 0488 — APP DO VIAJANTE: backfill do acesso das vendas JÁ consolidadas (03/12/2026)
-- -----------------------------------------------------------------------------
-- Depende da 0487. Dá o acesso (o mesmo de _app_acesso_da_venda) a quem está numa venda
-- consolidada (qs_vendas.estado = 'consolidada') com viagem que ainda não acabou
-- (ou sem data) e ainda não tem acesso por aquela venda. Marca origem = 'backfill'.
-- Boas-vindas fica 'pendente' (como uma consolidação nova) — NADA é enviado: o envio
-- continua desligado.
--
-- Contagem em 03/12 (SELECT no banco de produção): 0 vendas consolidadas em qs_vendas
-- (8 vendas: 7 em negociação, 1 cancelada) → este backfill hoje não muda nada; fica
-- pra quando for aplicado depois de vendas consolidadas existirem.
-- As viagens antigas (rel_viagens/passageiros que nunca passaram por qs_vendas) NÃO entram:
-- o acesso delas é decisão à parte (ver relatório).
--
-- Idempotente: rodar de novo não duplica (índice único (cliente_id, venda_id)).
-- -----------------------------------------------------------------------------
do $mig$
declare
  r record;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_n int := 0;
begin
  for r in
    select s.id
      from qs_vendas s
      left join rel_viagens rv on rv.id = s.viagem_id
     where s.estado = 'consolidada'
       and (coalesce(rv.data_retorno, rv.data_embarque) is null or coalesce(rv.data_retorno, rv.data_embarque) >= v_hoje
            or exists (select 1 from qs_venda_itens i join expedicoes e on e.id = nullif(i.dados ->> 'expedicao_id', '')::uuid
                        where i.venda_id = s.id and i.status <> 'cancelado'
                          and coalesce(e.data_retorno, e.data_embarque) >= v_hoje))
       and exists (select 1 from qs_venda_pessoas vp
                    where vp.venda_id = s.id and vp.removida_em is null
                      and not exists (select 1 from app_viajante_acessos a
                                       where a.venda_id = s.id and a.cliente_id = cad_ficha_viva(vp.cliente_id)))
  loop
    v_n := v_n + _app_acesso_da_venda(r.id);
  end loop;
  -- now() = início da transação: só as linhas nascidas aqui
  update app_viajante_acessos set origem = 'backfill' where criado_em = now() and origem = 'venda_consolidada';
  raise notice '0488: % acesso(s) criados pelo backfill', v_n;
end $mig$;
