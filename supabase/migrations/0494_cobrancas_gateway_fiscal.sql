-- 0494 — COBRANÇAS PELO GATEWAY (Asaas, Pagar.me/Stone) + BASE FISCAL DA REFORMA TRIBUTÁRIA
-- -----------------------------------------------------------------------------
-- Bruno 04/12/2026: "vamos ter que colocar para já gerar tudo dentro do QS, pra
-- começarmos a preparar o ambiente pra reforma tributária… não vamos fazer a parte
-- de link de pagamento ainda, mas preciso modelar tudo já com essa estrutura".
--
-- SÓ ESTRUTURA: nenhuma tela/rota usa estas tabelas ainda. Nada muda no que existe.
-- Explicação completa em docs/PAGAMENTOS-GATEWAY-FISCAL.md.
--
--   fin_gateways          as contas de recebimento (Asaas, Pagar.me, Stone…). A CHAVE DA
--                         API NUNCA fica no banco: só o NOME da variável na Vercel.
--   fin_cobrancas         cada cobrança mandada ao cliente (Pix, boleto, cartão, link,
--                         recorrência). Liga na venda, na linha de pagamento da venda
--                         (o Pix de entrada nasce antes do plano) e na parcela do Financeiro.
--   fin_cobranca_eventos  o que o gateway avisou (webhook), guardado cru e sem repetir.
--   fin_fornecedores      pra quem a agência repassa (operadora, hotel, cia aérea…).
--   qs_venda_itens        + fornecedor_id, repasse_valor, natureza_fiscal: a base do
--                         regime de agência de turismo (receita própria × repasse).
--   fin_documentos_fiscais as notas (NFS-e) da venda, já com campos de CBS/IBS.
--
-- Escrita: só o servidor (service_role: rotas /api e webhooks). Leitura: Financeiro,
-- gestão e quem criou. Idempotente (pode rodar de novo).
-- -----------------------------------------------------------------------------

-- ── 1. Contas de recebimento ────────────────────────────────────────────────
create table if not exists fin_gateways (
  id              uuid primary key default gen_random_uuid(),
  provedor        text not null check (provedor in ('asaas','pagarme','stone','manual')),
  apelido         text not null,                       -- ex.: "Asaas principal (Everton)"
  ambiente        text not null default 'sandbox' check (ambiente in ('sandbox','producao')),
  -- Nome da env na Vercel com a chave (ex.: ASAAS_API_KEY_PRINCIPAL). Nunca a chave.
  credencial_env  text,
  webhook_env     text,                                -- env com o token que valida o webhook
  recebedor_nome  text,                                -- razão social que recebe
  recebedor_doc   text,                                -- CNPJ que recebe (vai pra nota)
  -- O que esta conta faz e qual é a padrão de cada forma.
  formas          text[] not null default '{}'::text[] check (formas <@ array['pix','boleto','cartao','link','recorrente']::text[]),
  padrao_para     text[] not null default '{}'::text[] check (padrao_para <@ array['pix','boleto','cartao','link','recorrente']::text[]),
  emite_nota      boolean not null default false,      -- o próprio gateway emite NFS-e (o Asaas emite)
  ativo           boolean not null default true,
  obs             text,
  criado_em       timestamptz not null default now(),
  criado_por      uuid default auth.uid(),
  atualizado_em   timestamptz not null default now()
);
-- Uma conta padrão por forma (entre as ativas) — checado no servidor; aqui só o índice de busca.
create index if not exists fin_gateways_ativos on fin_gateways (provedor) where ativo;

-- ── 2. Cobranças ────────────────────────────────────────────────────────────
create table if not exists fin_cobrancas (
  id                    uuid primary key default gen_random_uuid(),
  gateway_id            uuid references fin_gateways(id),
  provedor              text not null check (provedor in ('asaas','pagarme','stone','manual')),
  -- A que se refere (pelo menos um): a venda, a linha de pagamento dela, a parcela do Fin.
  venda_id              uuid references qs_vendas(id) on delete set null,
  venda_pagamento_id    uuid references qs_venda_pagamentos(id) on delete set null,
  parcela_id            uuid references fin_parcelas(id) on delete set null,
  negocio_id            uuid,
  cliente_id            uuid,
  -- Recorrência: a "assinatura" é a cobrança-mãe; cada mês é uma filha.
  cobranca_pai_id       uuid references fin_cobrancas(id) on delete set null,
  tipo                  text not null check (tipo in ('pix','boleto','cartao','link','recorrente')),
  descricao             text,
  valor                 numeric(12,2) not null check (valor > 0),
  parcelas              int not null default 1 check (parcelas between 1 and 48),
  vencimento            date,
  status                text not null default 'rascunho' check (status in
                          ('rascunho','criada','enviada','paga','parcial','vencida','cancelada','estornada','contestada','erro')),
  -- O que o gateway devolveu.
  externo_id            text,                          -- id da cobrança no Asaas/Pagar.me
  externo_cliente_id    text,                          -- id do cliente lá (Asaas customer)
  externo_assinatura_id text,
  link_url              text,
  pix_copia_cola        text,
  pix_qrcode            text,                          -- imagem (base64/url) do QR Code
  expira_em             timestamptz,
  -- Baixa.
  pago_em               timestamptz,
  valor_pago            numeric(12,2),
  valor_liquido         numeric(12,2),                 -- o que caiu na conta (depois da taxa)
  taxa_gateway          numeric(12,2),
  -- Reforma tributária: no split payment a parte do imposto sai na liquidação.
  -- Guardar o que o gateway/banco reteve permite conciliar com a nota.
  split_cbs             numeric(12,2),
  split_ibs             numeric(12,2),
  split_info            jsonb,                         -- detalhe cru do split, se vier
  documento_fiscal_id   uuid,                          -- a nota que cobre esta cobrança (FK abaixo)
  -- Segurança contra cobrança em dobro (clique duplo / reenvio).
  idempotencia          text not null default gen_random_uuid()::text,
  erro                  text,
  metadados             jsonb not null default '{}'::jsonb,
  criado_por            uuid default auth.uid(),
  criado_em             timestamptz not null default now(),
  atualizado_em         timestamptz not null default now(),
  constraint fin_cobrancas_ref check (venda_id is not null or venda_pagamento_id is not null or parcela_id is not null or cobranca_pai_id is not null)
);
create unique index if not exists fin_cobrancas_idem on fin_cobrancas (idempotencia);
create unique index if not exists fin_cobrancas_externo on fin_cobrancas (provedor, externo_id) where externo_id is not null;
create index if not exists fin_cobrancas_venda on fin_cobrancas (venda_id);
create index if not exists fin_cobrancas_parcela on fin_cobrancas (parcela_id);
create index if not exists fin_cobrancas_vpag on fin_cobrancas (venda_pagamento_id);
create index if not exists fin_cobrancas_abertas on fin_cobrancas (status, vencimento) where status in ('criada','enviada','parcial','vencida');

-- ── 3. Avisos do gateway (webhook) ──────────────────────────────────────────
create table if not exists fin_cobranca_eventos (
  id                 bigint generated always as identity primary key,
  provedor           text not null,
  externo_evento_id  text,                             -- id do evento no gateway (não processa 2x)
  evento             text not null,                    -- ex.: PAYMENT_RECEIVED, charge.paid
  externo_id         text,                             -- a cobrança lá
  cobranca_id        uuid references fin_cobrancas(id) on delete set null,
  payload            jsonb not null,
  recebido_em        timestamptz not null default now(),
  processado_em      timestamptz,
  erro               text
);
create unique index if not exists fin_cobranca_eventos_unico on fin_cobranca_eventos (provedor, externo_evento_id) where externo_evento_id is not null;
create index if not exists fin_cobranca_eventos_pendentes on fin_cobranca_eventos (recebido_em) where processado_em is null;

-- ── 4. Fornecedores (repasse) ───────────────────────────────────────────────
create table if not exists fin_fornecedores (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null,
  documento     text,                                  -- CNPJ/CPF (ou id estrangeiro)
  estrangeiro   boolean not null default false,
  pais          text,
  tipo          text check (tipo in ('operadora','hotel','aereo','receptivo','seguro','transporte','guia','outro')),
  ativo         boolean not null default true,
  obs           text,
  criado_em     timestamptz not null default now(),
  criado_por    uuid default auth.uid()
);
create unique index if not exists fin_fornecedores_doc on fin_fornecedores (documento) where documento is not null;

-- Cada item vendido diz quanto é repasse ao fornecedor e quanto é receita da agência.
alter table qs_venda_itens add column if not exists fornecedor_id   uuid references fin_fornecedores(id);
alter table qs_venda_itens add column if not exists repasse_valor   numeric(12,2);   -- quanto vai pro fornecedor
alter table qs_venda_itens add column if not exists natureza_fiscal text
  check (natureza_fiscal in ('intermediacao','servico_proprio','reembolso'));       -- null = ainda não classificado

-- ── 5. Documentos fiscais (NFS-e) ───────────────────────────────────────────
create table if not exists fin_documentos_fiscais (
  id                 uuid primary key default gen_random_uuid(),
  venda_id           uuid references qs_vendas(id) on delete set null,
  cliente_id         uuid,
  gateway_id         uuid references fin_gateways(id),  -- quem emitiu (se foi o gateway)
  tipo               text not null default 'nfse' check (tipo in ('nfse','nfse_nacional','outro')),
  status             text not null default 'rascunho' check (status in ('rascunho','emitindo','emitida','cancelada','erro')),
  numero             text,
  serie              text,
  chave_acesso       text,
  emitida_em         timestamptz,
  competencia        date,
  -- Valores: o total do cliente, o que é repasse e a base de cálculo da agência.
  valor_total        numeric(12,2),
  valor_repasse      numeric(12,2),
  base_calculo       numeric(12,2),
  -- Tributos (transição 2026–2033: ISS convive com CBS/IBS).
  codigo_servico     text,                             -- item da lista / NBS
  classificacao_trib text,                             -- cClassTrib do IBS/CBS
  aliq_iss           numeric(7,4),  valor_iss  numeric(12,2),
  aliq_cbs           numeric(7,4),  valor_cbs  numeric(12,2),
  aliq_ibs           numeric(7,4),  valor_ibs  numeric(12,2),
  externo_id         text,
  pdf_path           text,
  xml_path           text,
  erro               text,
  metadados          jsonb not null default '{}'::jsonb,
  criado_por         uuid default auth.uid(),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);
create index if not exists fin_documentos_fiscais_venda on fin_documentos_fiscais (venda_id);
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'fin_cobrancas_doc_fk') then
    alter table fin_cobrancas add constraint fin_cobrancas_doc_fk foreign key (documento_fiscal_id) references fin_documentos_fiscais(id) on delete set null;
  end if;
end $$;

-- ── 6. Acesso: lê Financeiro/gestão/quem criou; escreve só o servidor ───────
alter table fin_gateways enable row level security;
alter table fin_cobrancas enable row level security;
alter table fin_cobranca_eventos enable row level security;
alter table fin_fornecedores enable row level security;
alter table fin_documentos_fiscais enable row level security;

drop policy if exists fin_gateways_ler on fin_gateways;
create policy fin_gateways_ler on fin_gateways for select to authenticated using (fin_tem_acesso() or qs_is_manager());
drop policy if exists fin_cobrancas_ler on fin_cobrancas;
create policy fin_cobrancas_ler on fin_cobrancas for select to authenticated using (fin_tem_acesso() or qs_is_manager() or criado_por = auth.uid());
-- eventos: só o servidor (payload cru pode ter dado pessoal)
drop policy if exists fin_fornecedores_ler on fin_fornecedores;
create policy fin_fornecedores_ler on fin_fornecedores for select to authenticated using (true);
drop policy if exists fin_documentos_fiscais_ler on fin_documentos_fiscais;
create policy fin_documentos_fiscais_ler on fin_documentos_fiscais for select to authenticated using (fin_tem_acesso() or qs_is_manager());

revoke all on fin_gateways, fin_cobrancas, fin_cobranca_eventos, fin_fornecedores, fin_documentos_fiscais from anon;
grant select on fin_gateways, fin_cobrancas, fin_fornecedores, fin_documentos_fiscais to authenticated;
grant all on fin_gateways, fin_cobrancas, fin_cobranca_eventos, fin_fornecedores, fin_documentos_fiscais to service_role;
