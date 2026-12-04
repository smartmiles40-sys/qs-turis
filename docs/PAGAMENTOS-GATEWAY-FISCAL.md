# Pagamentos pelo gateway + base fiscal (reforma tributária)

Pedido do Bruno em 04/12/2026: gerar Pix e links de pagamento **dentro do QS**
(contas do Everton: **Asaas** e **Pagar.me/Stone**) e preparar o ambiente para a
reforma tributária. **Fase atual: só a estrutura** (migration `0494`). Nenhuma tela
usa ainda.

## O caminho do dinheiro (como vai ficar)

```
Venda (qs_vendas)
 ├─ linhas de pagamento (qs_venda_pagamentos)  ← o Pix de entrada nasce aqui, antes do plano
 │     └─ fin_cobrancas  (tipo pix)  ──► Asaas cria o QR Code / copia e cola
 └─ consolidou → plano do Financeiro (fin_planos → fin_parcelas)
       └─ fin_cobrancas  (pix | boleto | cartao | link | recorrente) ──► Asaas / Pagar.me
                ▲
   webhook do gateway → fin_cobranca_eventos (cru, sem repetir) → baixa na cobrança
                                                                → baixa na parcela (fin_parcela_baixa)
                                                                → passo "Pix de entrada" ✓ no cartão
```

- **Uma cobrança = uma ordem de pagamento mandada ao cliente.** Liga na venda, na linha
  de pagamento da venda e/ou na parcela do Financeiro.
- **Recorrência:** a assinatura é a cobrança-mãe (`tipo = recorrente`,
  `externo_assinatura_id`); cada mês é uma filha (`cobranca_pai_id`).
- **Nunca cobrar em dobro:** `idempotencia` única. O mesmo valor vai como chave de
  idempotência pro gateway.
- **Webhook não processa duas vezes:** `(provedor, externo_evento_id)` único.
- **Baixa automática:** quando o gateway avisa "pago", a cobrança vira `paga` e a parcela
  recebe baixa pela mesma função do Financeiro de hoje (`fin_parcela_baixa`). Assim o
  passo 1 do cartão ("Pix de entrada") passa a ficar ✓ sozinho.

## Contas (fin_gateways) e segurança

- Cada conta (ex.: "Asaas principal", "Pagar.me cartão") é uma linha, com o que ela faz
  (`formas`) e de que forma é a padrão (`padrao_para`).
- **A chave da API NUNCA vai pro banco nem pro código.** Ela fica numa variável de
  ambiente da Vercel. A tabela guarda só o **nome** da variável (`credencial_env`, ex.:
  `ASAAS_API_KEY_PRINCIPAL`).
- Só o servidor (rotas `/api` e webhooks, com service_role) escreve nessas tabelas. O
  Financeiro e a gestão leem. Quem criou a cobrança vê a própria.
- Começa em `ambiente = sandbox` (o Asaas e a Pagar.me têm ambiente de teste) e só vira
  `producao` depois de testar ponta a ponta.

## Status da cobrança × gateway

| QS | Asaas (evento) | Pagar.me (evento) |
|---|---|---|
| criada | PAYMENT_CREATED | order.created / charge.created |
| paga | PAYMENT_RECEIVED / PAYMENT_CONFIRMED | charge.paid |
| vencida | PAYMENT_OVERDUE | (vencimento do boleto/Pix, conferido pelo QS) |
| parcial | — | charge.underpaid |
| cancelada | PAYMENT_DELETED | charge.canceled |
| estornada | PAYMENT_REFUNDED | charge.refunded |
| contestada | PAYMENT_CHARGEBACK_REQUESTED | charge.chargedback |

(Os nomes exatos dos eventos são conferidos na documentação de cada um quando
implementarmos.)

## Reforma tributária: o que já fica pronto

> Conferir com a contabilidade. O que segue é o que a LC 214/2025 prevê em linhas
> gerais. Regras, alíquotas e datas finais dependem de regulamentação.

1. **Receita da agência × repasse ao fornecedor.** Agência de turismo tem regime
   próprio: o imposto incide sobre o que é da agência, não sobre o que só passa por ela
   até a operadora, o hotel ou a companhia aérea. Para isso cada item vendido passa a
   guardar:
   - `qs_venda_itens.fornecedor_id`: para quem foi o repasse (`fin_fornecedores`, com
     CNPJ/CPF);
   - `repasse_valor`: quanto foi repassado;
   - `natureza_fiscal`: `intermediacao` (revenda/repasse), `servico_proprio`
     (ex.: expedição montada pela agência, concierge) ou `reembolso`.

   Sem isso a base de cálculo sai sobre o valor cheio. **Este é o ponto mais importante
   de começar a preencher já.**
2. **Split payment.** Na liquidação, o banco ou gateway pode separar a parte do imposto.
   `fin_cobrancas` guarda o que foi retido (`split_cbs`, `split_ibs`, `split_info`) e o
   que caiu líquido (`valor_liquido`, `taxa_gateway`), pra conciliar com a nota.
3. **Notas (fin_documentos_fiscais).** Uma NFS-e por venda, com total, repasse, base
   de cálculo e os tributos da transição lado a lado: ISS hoje, CBS/IBS entrando aos
   poucos (`aliq_*`/`valor_*`, `codigo_servico`, `classificacao_trib`). O Asaas emite
   NFS-e (`fin_gateways.emite_nota`), o que pode resolver a emissão na mesma integração.

## Fases de implementação (quando o Bruno liberar)

1. **Cadastro das contas.** Chaves do Asaas e da Pagar.me na Vercel (o Everton/Bruno
   coloca; ninguém manda a chave no chat), as linhas em `fin_gateways`, a URL do webhook
   em cada painel.
2. **Pix de entrada pelo Asaas.** O passo 1 do "Subir venda" gera o QR Code/copia e
   cola; o webhook dá baixa e o passo fica ✓ sozinho.
3. **Parcelas do Financeiro.** Botão "Gerar cobrança" em cada parcela (Pix, boleto, link
   de cartão), com a baixa automática.
4. **Recorrência no cartão** (Asaas ou Pagar.me): assinatura com as parcelas filhas.
5. **Fornecedor e repasse** em cada item do "Subir venda" e no Ops (pode começar antes,
   independente do gateway).
6. **Notas (NFS-e)** com a base certa, depois da conversa com a contabilidade.
