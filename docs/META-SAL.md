# SAL → Meta (0498)

Quando o especialista aceita o lead na reunião (`qs_meetings.sal = 'aceito'`), o QS avisa a Meta. É o sinal de lead qualificado que faltava: até aqui a Meta só enxergava quem preencheu o formulário.

## Caminho

```
closer marca SAL aceito (tela)  →  qs_meetings.sal / sal_at
cron /api/meta-sal (10 em 10 min)  →  POST no servidor de tags (Stape, Data Client)
tag "Meta CAPI - SAL" (container GTM-N84RCX8K)  →  API de Conversões, pixel 2183251135850367
```

## O que vai no evento

`event_name: SAL`, `event_id: sal-<id da reunião>`, `event_time` (hora do aceite), `email`, `phone`, `first_name`, `external_id` (id do lead no QS), `value: 0`, `currency: BRL`, `produto`. E-mail, telefone e nome saem em texto por HTTPS só para o nosso servidor de tags; o hash SHA256 é feito na tag antes de ir para a Meta.

## Regras

- Só SAL aceito dos últimos 7 dias (a Meta recusa evento mais velho). Na primeira rodada depois do deploy vão os aceitos da última semana.
- Até 5 tentativas por reunião. O último erro fica em `sal_meta_erro`.
- Lead sem e-mail e sem telefone não é enviado.
- Desmarcar o SAL depois não desfaz o evento.

## Conferir

```sql
select sal_at, sal_meta_enviado_em, sal_meta_tentativas, sal_meta_erro
from qs_meetings where sal = 'aceito' order by sal_at desc limit 20;
```

## Configuração

- `CRON_SECRET` (já existe).
- `META_SAL_URL` (opcional): troca o endereço do servidor de tags. Padrão: `https://stape-japao.setuforeuvouviagens.com.br/data?event_name=SAL`.
