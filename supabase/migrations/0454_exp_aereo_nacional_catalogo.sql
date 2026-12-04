-- 0454_exp_aereo_nacional_catalogo.sql
-- -----------------------------------------------------------------------------
-- 03/12/2026 · Paridade com o sistema antigo (1ba3125 / c1cfbab, 24–25/11, Antônio):
-- requisito "Aéreo Nacional" (conexão brasileira até o embarque internacional) entra no
-- catálogo BASE de toda expedição. O enum já tem o valor (veio pela 0439). A regra de
-- quem é bloqueado (só quem NÃO é da cidade de São Paulo; voucher anexado = ok) fica no
-- TS (src/expedicoes/lib/prontidao/regras.ts), igual ao antigo.
-- Efeito: passageiro NOVO no QS (venda, inscrição, Bitrix) já nasce com a instância
-- "Pendente" (o gatilho chama _exp_instanciar_requisitos). Ninguém existente é mexido.
-- Idempotente (create or replace).
-- -----------------------------------------------------------------------------
create or replace function public.exp_catalogo_requisitos(p_destino text)
 returns table(ordem integer, tipo tipo_requisito, descricao text, obrigatoriedade obrigatoriedade, bloqueia_embarque boolean, observacoes text)
 language sql immutable set search_path to 'public'
as $function$
  with base(ordem, tipo, descricao, obrig, bloq, obs) as (values
    (1, 'Passaporte', 'Passaporte válido (≥ 6 meses após o retorno) + foto/PDF anexado', 'Obrigatório', true, null::text),
    (2, 'Dados Pessoais', 'Cadastro completo (CPF, nascimento, contato)', 'Obrigatório', true, null),
    (3, 'Contrato', 'Contrato assinado', 'Obrigatório', true, null),
    (4, 'Seguro', 'Seguro viagem emitido cobrindo todo o período', 'Obrigatório', true, null),
    (5, 'Aéreo Internacional', 'Bilhete internacional emitido (localizador)', 'Obrigatório', true, null),
    (5, 'Aéreo Nacional', 'Bilhete do voo nacional emitido (conexão até o embarque internacional)', 'Obrigatório', true,
        'Só quem embarca de fora de São Paulo. Marcar "Dispensado" para quem não usa voo nacional.')
  ),
  extra(dest, ordem, tipo, descricao, obrig, bloq, obs) as (values
    ('Peru', 6, 'Vacina', 'Certificado Internacional de Vacinação (febre amarela)', 'Condicional', true, 'Recomendada para selva/Machu Picchu; conferir exigência.'::text),
    ('Peru', 7, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Peru', 8, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Peru', 9, 'Ingresso Machu Picchu', 'Ingresso de Machu Picchu (anexo)', 'Recomendado', false, null),
    ('Peru', 10, 'Ingresso Trem Machu Picchu', 'Ingresso de trem para Machu Picchu — ida e volta (anexos)', 'Recomendado', false, null),
    ('Argentina', 6, 'RG', 'RG válido (≤ 10 anos) — alternativa ao passaporte no Mercosul', 'Recomendado', false, null),
    ('Argentina', 7, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Argentina', 8, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Chile', 6, 'RG', 'RG válido (≤ 10 anos) — alternativa ao passaporte no Mercosul', 'Recomendado', false, null),
    ('Chile', 7, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Chile', 8, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Japão', 6, 'Visto', 'Visto de turismo (confirmar isenção vigente para BR)', 'Condicional', true, 'Verificar regra de isenção atual antes de instanciar como obrigatório.'),
    ('Japão', 7, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Japão', 8, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Egito', 6, 'Visto', 'Visto do Egito (e-visa ou on arrival)', 'Obrigatório', true, null),
    ('Egito', 7, 'Vacina', 'Certificado Internacional de Vacinação (febre amarela)', 'Condicional', true, 'Exigível conforme regiões visitadas / país de origem.'),
    ('Egito', 8, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Egito', 9, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Tailândia', 6, 'Vacina', 'Certificado Internacional de Vacinação (febre amarela)', 'Condicional', true, 'Febre amarela exigível conforme país de origem/regiões — conferir.'),
    ('Tailândia', 7, 'Aéreo Doméstico', 'Trecho doméstico no destino emitido', 'Condicional', false, null),
    ('Tailândia', 8, 'Voo Interno', 'Voo interno (trecho aéreo) emitido', 'Condicional', false, null),
    ('Itália', 6, 'Visto', 'Autorização ETIAS (quando exigível) — Schengen', 'Recomendado', false, 'ETIAS para isentos de visto; confirmar data de entrada em vigor.')
  )
  select x.ordem, x.tipo::tipo_requisito, x.descricao, x.obrig::obrigatoriedade, x.bloq, x.obs
    from (select ordem, tipo, descricao, obrig, bloq, obs from base
          union all
          select ordem, tipo, descricao, obrig, bloq, obs from extra where dest = p_destino) x
   order by x.ordem;
$function$;
