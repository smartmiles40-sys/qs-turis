# QS — regras do projeto

## Fluxos do QS (desde 09/12/2026) — OBRIGATÓRIO
O QS tem um mapa de tudo que existe nele: tela "Fluxos do QS" (menu "Como funciona" de toda área, endereço `#fluxos`).
Os dados ficam em `src/fluxos/dados/` (um arquivo por setor: comercial, closer [+ financeiro], ops, rel [+ marketing e apoio]).

**Toda mudança de comportamento no QS atualiza o fluxo no MESMO commit:**
1. Ajusta/cria/remove a etapa em `src/fluxos/dados/<setor>.ts` (texto simples, pro time — não pra programador).
2. Corrige o `status` (no-ar · parcial · nao-testado · desligado) e o `obs` quando algo for ligado/desligado/testado.
3. Escreve uma linha no TOPO de `MUDANCAS` em `src/fluxos/dados/index.ts` (data, setor, o que mudou, commit).
4. Ids são únicos no QS inteiro e começam pelo setor (`sdr-`, `clo-`, `fin-`, `ops-`, `rel-`, `mkt-`, `apo-`).
   Seta pra outro setor = só usar o id da etapa de lá.

Conferir setas quebradas/ids repetidos: carregar `SETORES` e checar que todo `proximos[].id` existe (ver commit que criou os Fluxos).
