# Dia D: o Operacional passa a usar só o QS

Atualizado em 03/12/2026. Cada passo marcado **[Bruno]** precisa do seu ok ou da sua mão.

**Objetivo:** a partir do dia D, o QS é a única fonte do Operacional (e do app do viajante). O sistema antigo
(`bnbpsuenlokhljrkvlke`) fica **somente leitura**.

**Hoje:** o time (Antônio, Pietra, Laura, Carolina) ainda edita no antigo. O espelho ao vivo antigo → QS está
desligado desde 27/11 14:10 UTC (0427).

## Atualização de 03/12 (o que já foi feito)

- **0439 a 0443 aplicadas** (01/12) e **0453 aplicada** (03/12): a recuperação agora pode rodar várias vezes sem
  inventar conflito (anota o que ela mesma gravou em `exp_recuperar_gravadas`).
- **Recuperação rodada de verdade em 03/12 ~17h UTC, no modo "só traz"** (`--sem-apagar`): 0 conflitos. Trouxe
  92 passageiros alterados/novos, 163 requisitos, 222 itens de checklist, 20 infos, 14 avisos, 7 quartos, 27
  ligações de rooming, 30 dias do roteiro do líder, 13 senhas do portal, 42 links `/a/`, 12 arquivos (+23 do
  Storage), 6 inscrições, 211 acessos ao portal, 340 linhas de log, 8 câmbios. Repetida logo depois: 0 conflitos,
  nada novo. **Nada foi apagado no QS.** O que o antigo apagou (2 passageiros duplicados, 12 requisitos trocados,
  19 ligações de rooming, 2 arquivos, 1 quarto, 1 foto, 1 inscrição) só sai do QS na rodada do dia D.
- Script local que faz a mesma rodada **sem depender da Vercel** (usa o `.env` da raiz, como o `diff-antigo-qs.mjs`):
  ```
  node scripts/ops-troca/recuperar.mjs --seco         # prévia: só conta
  node scripts/ops-troca/recuperar.mjs --sem-apagar   # traz, não apaga (pode rodar quantas vezes quiser)
  node scripts/ops-troca/recuperar.mjs                # dia D: traz + apaga o que sumiu do antigo
  ```
  Com isso a env `EXP_RECUPERAR_SEGREDO` só é necessária se quiser rodar pela URL da Vercel (passos com `curl`).
- Paridade das telas e o que foi portado em 03/12: `docs/ops-paridade.md`.

## Dia D em 10 linhas (resumo; o detalhe está nas seções 3 a 6)

1. Avisar o time: "das HH:MM às HH:MM ninguém edita Expedições".
2. `node scripts/ops-troca/recuperar.mjs --sem-apagar` (adianta).
3. **[Bruno]** Travar o antigo: `docs/ops-travar-antigo.sql` no SQL Editor do antigo (conferir 34 tabelas).
4. `node scripts/ops-troca/recuperar.mjs` (rodada final, agora com a limpeza) → `completo=true`, olhar conflitos.
5. Conferir contagens: `docs/ops-espelho-comparar.sql` nos dois bancos.
6. Encerrar a recuperação (`exp_recuperar.encerrada = true`).
7. **[Bruno]** Vercel do QS: `EXP_BITRIX_AUTO_LIGADO=1`; tirar `EXP_ESPELHO_LIGADO`; redeploy.
8. **[Bruno]** Desligar o fan-out do n8n das 09h que chama o antigo (`/api/bitrix/*`) e os crons do projeto antigo.
9. **[Bruno]** Portal: seguir "Portal no QS" (fim deste arquivo) ou, como plano B, trocar as 3 variáveis do
   Supabase no projeto antigo (seção 3, passo 8).
10. Teste final com o time (seção 3, passo 10) e aviso "agora é só no QS".

---

## 0. A diferença hoje (levantada em 01/12, só com SELECT, nos dois bancos)

Comparação linha a linha: tudo que o espelho ainda não leu (pelo cursor de cada tabela em `exp_espelho_estado`)
contra a mesma linha no QS, coluna por coluna, com os usuários já trocados pelo e-mail. Apagados = ids que vieram
do antigo (`exp_espelho_ids`) e não existem mais lá.

Legenda: **(a)** só mudou no antigo, pode aplicar · **(b)** mudou nos dois lados (CONFLITO) · **(c)** apagado no
antigo · **(d)** existe só no QS (nunca mexer).

| Tabela | lidas | (a) novas | (a) alteradas | já iguais | (b) | (c) | (d) |
|---|---:|---:|---:|---:|---:|---:|---:|
| passageiros | 51 | 4 | 29 | 18 | 0 | 1 | 0 |
| passageiro_requisitos | 44 | 42 | 2 | 0 | 0 | 12 | 0 |
| checklist_itens | 222 | 74 | 148 | 0 | 0 | 0 | 0 |
| expedicao_info | 20 | 20 | 0 | 0 | 0 | 0 | 0 |
| expedicao_avisos | 14 | 14 | 0 | 0 | 0 | 0 | 0 |
| arquivos | 8 | 8 | 0 | 0 | 0 | 2 | 0 |
| quartos | 7 | 1 | 6 | 0 | 0 | 1 | 0 |
| passageiro_quarto (rooming) | 1.099 (inteira) | 26 | 0 | 1.073 | 0 | 19 | 0 |
| expedicao_voos | 1 | 0 | 1 | 0 | 0 | 0 | 0 |
| inscricoes_pendentes | 1 | 1 | 0 | 0 | 0 | 1 | 0 |
| roteiro_dia_fotos | 0 | 0 | 0 | 0 | 0 | 1 | 0 |
| acesso_links | 58 (inteira) | 2 | 0 | 56 | 0 | 0 | 0 |
| expedamigo_acessos (log do portal) | 145 | 145 | 0 | 0 | 0 | 0 | 0 |
| audit_log | 122 | 122 | 0 | 0 | 0 | 0 | 0 |
| cambios | 8 (inteira) | 0 | 8 | 0 | 0 | 0 | 0 |
| expedicoes | 3 | 0 | 0 | 3 | 0 | 0 | 0 |
| demais 18 tabelas | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

Total a aplicar: **459 novas, 194 alteradas, 37 apagadas.** **Conflitos: 0.** **Só no QS: 0** nas 34 tabelas do
espelho. O que o QS criou sozinho (vendas, Rel, Bitrix etc.) fica em outras tabelas, que o espelho não toca.

O que explica os números:
- **expedicoes:** depois do corte o QS mudou só 3 expedições (Tailândia G1, Tailândia G2 e Gabriela & Bianca →
  "Concluída", pelo cron das 03:00 UTC). O antigo fez exatamente a mesma mudança. Os dois chegaram ao mesmo valor,
  então não é conflito.
- **passageiros (29 alteradas):** endereço, telefone e passaporte; Paulo Germano Borba e Davy Mioranza Cadore com
  cadastro inteiro; **4 trocaram de expedição** (Celia Irigoien e Lucia Vieira de 4909ce15 para faed6e5f; Anna
  Rudniak e Aniely da Cunha no sentido contrário). Por isso houve 12 requisitos apagados e recriados para essas 4.
- **4 passageiros novos:** Nalú Costa, Beatriz Rodrigues Galvão, Luis Antonio de Negreiros Caetano e Elizabete
  Ferreira (esta entrou hoje 12:00 pela sync do Bitrix do antigo).
- **1 passageiro apagado no antigo:** Roberta Nayara Moreira Quindere (567fe5fc). Era um dos 4 cadastros
  "Roberta Quindere" (duplicado). No QS ela tem 1 vínculo no Rel. A ponte cuida disso ao apagar.
- **checklist:** 148 itens Pendente → Concluído. O QS grava `concluido_em` na hora da cópia, porque o antigo não tem
  essa coluna.
- **requisitos:** o espelho estava parado nesta tabela desde 25/11 (o enum "Aéreo Nacional" faltava no QS, já
  corrigido). Os 42 novos são, na maioria, "Aéreo Nacional".
- **expedamigo_acessos:** também estava parado desde 25/11 (o evento `formulario_preenchido`, já corrigido).
- **Colunas que o espelho jogava fora sem avisar:** `passageiros.aereo_proprio` (2 marcados no antigo) e
  `roteiro_lider_dias.arquivo_ids` (30 dias com anexo). A 0439 cria as duas no QS e recua os cursores pra trazer.
- **Duplicados no antigo:** Davy Mioranza Cadore (2), Dalila Amorim Holanda Batista (2) e Roberta Quindere (3). A
  recuperação copia como está. Juntar duplicados é outro assunto.

Para repetir o levantamento no dia (só leitura, usa as chaves do `.env`):
`node scripts/ops-troca/diff-antigo-qs.mjs` → resumo por tabela no terminal + detalhe em `diff-antigo-qs.json`.

---

## 1. Peças prontas (nesta branch, nada aplicado)

| Peça | O que faz |
|---|---|
| `supabase/migrations/0439_exp_recuperar_antigo.sql` | Colunas que faltavam. Tabela `exp_recuperar_conflitos`. `ops_config 'exp_recuperar'` = { corte: 27/11 14:10:25.843Z, encerrada: false }. Porteiros `exp_recuperar_aplicar` e `exp_recuperar_apagar`. `exp_recuperar_decidir`. |
| `api/_expEspelho.js` + `api/expedicoes.js` | `GET /api/expedicoes?acao=espelho&rodada=unica`: roda **com o espelho desligado**, mas só com `Authorization: Bearer <CRON_SECRET>` **e** `x-recuperar-segredo: <EXP_RECUPERAR_SEGREDO>`. Tudo passa pelos porteiros. Sempre limpa os apagados. O cron da Vercel continua sem efeito. |
| `docs/ops-recuperar-ensaio.sql` | Ensaio da 0439 que desfaz tudo no final (rodado em 01/12: 5/5 casos certos, nada ficou gravado). |
| `docs/ops-travar-antigo.sql` | Trava o antigo (gatilho em todas as tabelas). O bloco de destravar está no fim. |
| `docs/ops-espelho-comparar.sql` | Contagem e assinatura por tabela. Rodar igual nos dois bancos. |
| `scripts/ops-troca/diff-antigo-qs.mjs` | Levantamento a/b/c/d acima, só leitura. |

**Regra do porteiro:** se a linha do QS tem `updated_at` depois do corte **e** algum campo difere do antigo, ela
**não é sobrescrita**. Cada campo diferente vira uma linha em `exp_recuperar_conflitos`. O mesmo vale para:
- linha que o QS apagou: não é recriada;
- linha nova cuja chave única já pertence a uma linha criada no QS: não é aplicada;
- linha apagada no antigo que o QS mexeu depois do corte: não é apagada.

Isso é confiável porque os gatilhos de `updated_at` dessas tabelas não rodam durante o espelho
(`exp.espelho = on`). Então `updated_at` depois do corte significa que alguém do QS mexeu.

---

## 2. Véspera

1. **[Bruno]** Ok pra aplicar a **0439** no QS (Supabase → SQL Editor, ou `apply_migration`). Ela não copia nada.
   Só cria as peças e recua 2 cursores.
2. **[Bruno]** Merge desta branch e deploy na Vercel.
3. **[Bruno]** Na Vercel do QS, criar `EXP_RECUPERAR_SEGREDO`: um texto longo aleatório, só para o dia D.
4. Ensaio sem gravar nada (prévia do que vai ser lido):
   ```
   curl -s "https://<qs>/api/expedicoes?acao=espelho&rodada=unica&seco=1" \
     -H "Authorization: Bearer $CRON_SECRET" -H "x-recuperar-segredo: $EXP_RECUPERAR_SEGREDO"
   ```
   Esperado: `rodada_unica: true` e `lidas` por tabela perto da seção 0, mais o que o time editar até lá.
5. Confirmar os logins do time no QS (seção 4) antes do dia.

## 3. Dia D (nesta ordem; ~45 min sem ninguém mexer em Expedições)

1. **Avisar o time** (Antônio, Pietra, Laura, Carolina, e o Rel, que vê o pós-venda): "das HH:MM às HH:MM, não
   editem Expedições em lugar nenhum. A partir das HH:MM, só no QS."
2. **1ª recuperação** (com o antigo ainda aberto, para adiantar o grosso):
   ```
   curl -s "https://<qs>/api/expedicoes?acao=espelho&rodada=unica" \
     -H "Authorization: Bearer $CRON_SECRET" -H "x-recuperar-segredo: $EXP_RECUPERAR_SEGREDO"
   ```
   Repetir até `completo: true` (cada chamada para em ~45 s; o cursor continua de onde parou). Olhar
   `conflitos`, `avisos` e `tabelas.*.erro`.
3. **Ver os conflitos** (no QS):
   ```sql
   select tabela, registro_id, campo, tipo, valor_antigo, valor_qs, qs_updated_at
     from exp_recuperar_conflitos where decidido_em is null order by tabela, registro_id, campo;
   ```
   Para cada linha, **[Bruno ou o time]** decide:
   `select exp_recuperar_decidir('<id>', 'antigo'|'qs', 'motivo');`.
   Em 01/12 eram **0**. Em `chave_duplicada`: resolver à mão qual linha fica e depois decidir `'qs'`.
4. **Conferir as contagens:** rodar `docs/ops-espelho-comparar.sql` nos dois bancos e comparar linhas e assinatura.
   Diferenças esperadas: `audit_log` (o QS tem histórico próprio a mais) e as tabelas onde sobrou conflito sem
   decisão. Qualquer outra diferença: olhar `exp_espelho_estado.ultimo_erro` antes de seguir.
5. **[Bruno] Travar o antigo:** `docs/ops-travar-antigo.sql` no SQL Editor do **antigo**. Conferir
   `tabelas_travadas = 34`. Teste: tentar salvar qualquer coisa no app antigo tem que dar "SOMENTE LEITURA".
6. **Recuperação final** (pega o que alguém salvou entre o passo 2 e o 5): repetir o curl do passo 2 até
   `completo: true`, rever o passo 3 e repetir o passo 4. Agora tem que bater (menos `audit_log`).
7. **Encerrar a recuperação:**
   ```sql
   update ops_config set valor = valor || '{"encerrada": true}'::jsonb, atualizado_em = now() where chave = 'exp_recuperar';
   ```
   **[Bruno]** Na Vercel do QS: apagar `EXP_RECUPERAR_SEGREDO`, **desligar `EXP_ESPELHO_LIGADO`** (enquanto for `1`,
   os botões "gerar link"/"liberar portal" do QS respondem 423 "modo validação") e fazer redeploy.
8. **[Bruno] Apontar o portal `/amigo` e `/lider` para o QS.** Os portais continuam morando no app antigo
   (`sistema-expedicoes.vercel.app`). Na Vercel desse projeto, trocar as 3 variáveis do Supabase (URL, anon,
   service_role) pelas do QS e fazer redeploy. Antes, anotar as atuais (são a volta).
   - O login do `/amigo`/`/lider` usa `acesso_senhas`, que já está copiada (0 diferenças). Ninguém precisa de senha nova.
   - Os links longos `/amigo/acesso?t=` e `/inscricao?t=` antigos deixam de valer, porque a chave muda (ver
     `docs/APP-CLIENTE.md`). Os links curtos `/a/` continuam valendo.
   - Com as variáveis trocadas, as **telas internas** do app antigo passam a gravar no QS. Avisar o time para
     não usá-las.
   - O app antigo tem crons próprios (`/api/cambios/sync`, `/api/expedicoes/atualizar-status`, `/api/bitrix/*`). Com
     as variáveis trocadas, eles passariam a gravar no QS em dobro com os crons do QS. **Tirar esses crons do
     projeto antigo** (Settings → Cron Jobs → desativar) antes do redeploy.
9. **[Bruno] Bitrix:**
   - Desligar a sync do Bitrix do antigo: o cron das 12:00 UTC que criou a Elizabete hoje e qualquer webhook ou
     workflow do n8n que chama o app antigo (`/api/bitrix/*`). Com o passo 5, essas gravações já falham; desligar
     evita erro em série.
   - Na Vercel do QS, ligar **`EXP_BITRIX_AUTO_LIGADO=1`** e fazer redeploy. A partir daí,
     `?acao=sincronizar-todas` (12:00/12:15/12:30 UTC) grava no QS em vez de só fazer prévia.
   - No dia seguinte, conferir a primeira rodada em Operacional → Expedições → Novas vendas.
10. **Teste final:** login de cada pessoa do time no QS; abrir uma expedição; mudar um passageiro; ver o rooming;
    `/amigo` com um CPF real; `/lider` com um master; um link `/a/` recente; baixar um arquivo.
11. **Avisar o time:** "pronto, agora é só no QS".

## 4. Logins do time no QS (conferido em 01/12)

| Pessoa | Antigo (usuarios) | QS (qs_users) | Situação |
|---|---|---|---|
| Antônio | antonio.carlos@agenciasetuforeuvou.com (admin) | "Antônio", operacional | ok |
| Pietra | pietra.moreira@agenciasetuforeuvou.com (admin) | "Pietra", operacional | ok |
| Carolina | carolina_taketomi@yahoo.com.br (admin) | carolina_taketomi@yahoo.com.br, operacional | ok. Ela tem também `carolina@agenciasetuforeuvou.com` no login do QS, sem `qs_users`. Confirmar com ela qual usa. |
| Laura Assunção | **lauraassuncao@ageciasetuforeuvou.com** ("agecia", erro de digitação), admin | só existe **lauradeassuncao@agenciasetuforeuvou.com**, papel **relacionamento** | **falta decidir** |

Laura: **[Bruno]** decide se é a mesma pessoa do Rel. Se for, dar acesso ao Operacional para o login que já existe
(papel/co-papel no `qs_users`, pela tela de usuários). Se não for, criar o login dela com o e-mail certo. Em
qualquer caso, corrigir o e-mail com erro na cópia de `usuarios` do QS, para os itens "responsável" dela serem
ligados ao login certo (não executado):
```sql
-- QS. Conferir antes: select id, nome, email from usuarios where email ilike 'lauraassuncao@%';
update usuarios set email = 'lauradeassuncao@agenciasetuforeuvou.com'   -- ou o e-mail certo que ela usar
 where email = 'lauraassuncao@ageciasetuforeuvou.com';
```

## 5. Volta (se algo der errado no dia)

1. Antigo: rodar o bloco DESTRAVAR do fim de `docs/ops-travar-antigo.sql`.
2. Vercel do app antigo: voltar as 3 variáveis anotadas no passo 8, religar os crons e fazer redeploy.
3. Vercel do QS: tirar `EXP_BITRIX_AUTO_LIGADO` e fazer redeploy.
4. O que a recuperação copiou para o QS fica (é o mesmo dado do antigo). Nada do QS foi sobrescrito sem registro:
   o que não foi aplicado está em `exp_recuperar_conflitos`.

## 6. Cuidados conhecidos

- A trava pega tudo que passa pela API do Supabase. **Não** pega uma conexão Postgres direta (por exemplo, um nó
  Postgres no n8n com usuário `postgres`). Conferir no n8n se existe alguma antes do passo 5.
- O porteiro decide pelo `updated_at`. Tabelas sem `updated_at` (rooming `passageiro_quarto`,
  `passageiro_extensao`, `passeio_opcional_compras`, `acesso_links`, logs) não têm como saber se o QS mexeu. Nelas
  vale o antigo, como no espelho de sempre. Linha criada no QS nunca é apagada (não está em `exp_espelho_ids`), e
  uma linha nova do antigo que bata na chave única de uma linha do QS vira conflito `chave_duplicada`.
- Se uma tabela der erro na rodada, o cursor dela não anda e as outras seguem. Corrigir e chamar de novo.

## 7. Portal no QS (porte de 03/12, ainda NÃO ligado)

O Portal do Viajante do app antigo agora existe também no QS, com a mesma cara e os mesmos dados:

| Endereço no QS | O que é |
|---|---|
| `/amigo` | ExpedAmigo do viajante (CPF + senha, PDF da viagem, instalável no celular) |
| `/amigo/acesso?t=…` | 1º acesso pelo link mágico: cria a senha (e grava o CPF se faltar) |
| `/a/<codigo>` | link curto do 1º acesso, redireciona pro `/amigo/acesso?t=…` |
| `/lider` | Área do Líder (passageiros, prontidão, roteiro do líder, documentos, offline) |
| `/inscricao` (e `?t=…` vindo do portal) | formulário de inscrição |
| `/primeiro-acesso` | no antigo era a troca de senha de FUNCIONÁRIO; no QS só manda pro `/amigo` |

Tudo passa por **uma** função, `api/portal.js` (`?acao=…`). Nenhum dado sai sem conferir CPF + senha
(`acesso_senhas`, mesmo hash do antigo, então as senhas que já existem continuam valendo). O token do link mágico
usa o mesmo segredo do `api/expedicoes.js` (`SUPABASE_SERVICE_ROLE_KEY`); o token da inscrição e o recibo de
upload usam `APP_VIAJANTE_SEGREDO` (cai na service key se faltar). Os anexos da inscrição sobem direto no Storage
por URL assinada (a função da Vercel corta em 4,5 MB). Com `EXP_ESPELHO_LIGADO=1`, tudo que grava devolve 423 e a
leitura funciona normal: **antes do dia D o portal do QS é só vitrine**, dá pra testar sem risco.

**Envs:** `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (já existem). Opcionais: `APP_VIAJANTE_SEGREDO` e
`VITE_PORTAL_FOTOS_BASE` (as fotos dos destinos vêm hoje do app antigo, `…/assets/destinos`; se o antigo sair do
ar, copiar a pasta pra um bucket público e apontar esta env).

### Como testar (antes do dia D)

1. Abrir `https://qs.setuforeuvouviagens.com.br/amigo` e entrar com um CPF + senha que já funcionam no antigo.
   Conferir a lista de viagens, abrir uma viagem, roteiro, vouchers e "Baixar PDF".
2. `/lider` com um CPF de líder (e com um Master): expedições, passageiros, prontidão, baixar documento.
3. `/inscricao`: escolher a expedição, CPF + nascimento. O envio dá 423 enquanto o espelho estiver ligado (esperado).
4. Testes automáticos: `node --import ./tests/registrar-ts.mjs --test tests/portal/*.test.ts`.

### Passo do dia D (NÃO executar antes; fazer depois do passo que desliga o espelho)

1. Vercel do QS: criar `EXP_PORTAL_URL` e `VITE_EXP_PORTAL_URL` = `https://qs.setuforeuvouviagens.com.br` e fazer
   redeploy. A partir daí os links que o QS gera (link mágico, mensagem de boas-vindas, botões do Operacional)
   apontam pro portal do QS.
2. App antigo: redirecionar `/amigo`, `/amigo/acesso`, `/lider`, `/a/*` e `/inscricao` (mantendo a query `?t=`)
   para o mesmo caminho no domínio do QS (redirect 308 no `vercel.json` do antigo). Assim os links já mandados
   por WhatsApp continuam abrindo.
3. Conferir com um CPF real: `/a/<codigo>` de um link antigo, login no `/amigo` e no `/lider`, e um envio de
   inscrição de teste (apagar a pendência depois).
4. **Volta:** apagar as duas envs do passo 1 (redeploy) e tirar o redirect do antigo.

Cuidados: quem instalou o ExpedAmigo ou o Líder no celular pelo domínio antigo cai no redirect e continua
funcionando, mas o atalho fica com o endereço antigo (reinstalar pelo QS resolve). O offline da Área do Líder
guarda os dados por domínio: no QS o líder precisa baixar de novo.
