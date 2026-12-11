-- 0525 — Kanban dos Pacotes (11/12)
-- Bruno: "vamos lançar a visão de kanban para as viagens (pacotes), bem parecida com as
-- expedições, para fazer todo o acompanhamento de todas as atividades".
-- O kanban põe cada pacote na etapa da Esteira em que está (Bastão → Revisão → D-30 → D-7 →
-- D-3 → Check-in → Em viagem → Retorno). Operações já lê os pacotes (rel_viagens_ops_ler),
-- mas não lia as etapas: só leitura pra Operações. Quem conclui etapa continua sendo o Rel.
drop policy if exists rel_etapas_ops_ler on rel_viagem_etapas;
create policy rel_etapas_ops_ler on rel_viagem_etapas for select to authenticated
  using ((select ops_tem_acesso()));
