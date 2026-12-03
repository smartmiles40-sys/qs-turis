# API do App do Viajante — contrato

01/12/2026 · Fase 4 · **código pronto, nada ligado em produção.** Depende das migrations 0440 e 0442 (outras frentes)
e da 0443 (esta frente). Nenhuma delas aplicada ainda.

Público: quem for construir o app de celular (tecnologia a definir: Capacitor, React Native, PWA...).
O app fala **só** com esta API. Ele **nunca** recebe chave do Supabase.

- Base: `https://<domínio do QS>/api/app-viajante?acao=<rota>`
- Corpo: JSON (`Content-Type: application/json`). Respostas sempre JSON, `Cache-Control: no-store`.
- Autenticação: `Authorization: Bearer <token de acesso>` nas rotas marcadas com 🔒.
- Código: `api/app-viajante.js` (roteador) + `api/_appViajante.js` (lógica pura, testada em
  `tests/app-viajante/appViajante.test.ts`). Tabelas/funções do login: `supabase/migrations/0443_app_viajante_acesso.sql`.

---

## 1. Fluxo de login

A pessoa é identificada pela **ficha única** (`rel_clientes.id` = `cliente_id`). Tudo o que o app vê é resolvido a
partir dela.

### A) Código de 6 dígitos (padrão)
1. App: `POST ?acao=entrar` com **um** identificador: `{ "cpf": "529.982.247-25" }` **ou** `{ "email": "..." }`
   **ou** `{ "telefone": "..." }`. Opcional: `"canal": "whatsapp" | "email"`.
2. Servidor procura a ficha ativa. CPF é único. E-mail/telefone só valem se baterem com **uma** ficha (família
   costuma dividir e-mail/telefone; nesse caso nada é enviado: peça o CPF).
3. Gera um código de 6 dígitos (vale **10 min**, **5 tentativas**). Um pedido novo derruba os anteriores.
   O banco guarda só o HMAC do código.
4. O código vai para o **WhatsApp ou e-mail que já está na ficha**. O destino nunca vem do app (senão qualquer
   um mandaria o código de outra pessoa para o próprio número).
5. A resposta é **sempre a mesma**, exista ou não o cadastro (não dá pra descobrir quem é cliente).
6. App: `POST ?acao=confirmar` com o mesmo identificador + `"codigo"`. Recebe o par de tokens.

> **Envio ainda desligado.** O desenho está em `enviarAcesso()` (WhatsApp por modelo oficial da Meta de categoria
> AUTHENTICATION; e-mail pela Resend). Hoje nenhuma mensagem sai. Para testar o app rodando o QS **local**
> (`vercel dev`), `APP_VIAJANTE_CODIGO_NA_RESPOSTA=1` devolve o código em `teste.codigo`. Isso **nunca** funciona em
> preview nem em produção (o preview usa o banco de produção).

### B) Link mágico
- **Link que o QS já gera (ExpedAmigo, `/a/<codigo>`)**: o app abre o deep link, pega o código de 10 letras e chama
  `POST ?acao=entrar-link { "codigo": "abcdefgh23" }`. Vale enquanto o `acesso_links` valer (30 dias) e pode ser
  usado mais de uma vez (mesma regra do portal antigo). Funciona hoje para quem tem passageiro de expedição.
- **Link próprio do app**: `POST ?acao=entrar { "cpf": "...", "modo": "link" }` gera
  `<APP_VIAJANTE_URL>/entrar?t=<token>` (43 caracteres, **uso único**, **15 min**). O app chama
  `POST ?acao=entrar-link { "t": "<token>" }`.

### C) Sessão
- `acesso`: JWT HS256, curto (padrão **60 min**, `APP_VIAJANTE_ACESSO_MIN`). Vai no `Authorization`.
- `renovar`: JWT HS256, longo (padrão **30 dias**, `APP_VIAJANTE_RENOVAR_DIAS`). Guarde no armazenamento seguro do
  aparelho (Keychain/Keystore), nunca em `localStorage` de site.
- Cada login cria uma linha em `app_viajante_sessoes` (uma por aparelho). Toda chamada confere que a sessão não foi
  encerrada, então `sair` derruba na hora.
- **Rotação:** cada `renovar` devolve um par novo e o token de renovação antigo morre. Se um token de renovação já
  usado aparecer de novo, a sessão é derrubada (sinal de cópia).
- Quando receber `401 sessao-expirada`, chame `renovar`. Se `renovar` der 401, volte para a tela de login.

```
App                         API                                Banco (service_role)
 │ POST entrar {cpf}         │                                  │
 │──────────────────────────▶│ rel_clientes (ficha ativa)       │
 │                           │ app_viajante_codigos (HMAC)      │
 │◀── 200 {ok, mensagem} ────│ (envio: desligado)               │
 │ POST confirmar {cpf,cod}  │                                  │
 │──────────────────────────▶│ app_viajante_conferir_codigo ───▶│
 │◀── {acesso, renovar} ─────│ app_viajante_sessoes (insert)    │
 │ GET minhas-viagens 🔒     │                                  │
 │──────────────────────────▶│ app_viagens_da_pessoa(cliente) ─▶│
 │ GET viagem&ref= 🔒        │ ref ∈ minhas viagens? senão 404  │
 │──────────────────────────▶│ app_viagem(ref) ────────────────▶│
```

---

## 2. Rotas

`ref` = `exp:<passageiro_id>` (expedição/pacote de grupo) ou `rel:<rel_viagem_id>:<cliente_id>` (pacote personalizado do Relacionamento: cada viajante tem a sua; `rel:<rel_viagem_id>` sozinho = o titular). Use a `ref` exatamente como vier de `minhas-viagens`. O app só
recebe refs de `minhas-viagens`. **Toda rota com `ref` confere que a ref é da pessoa da sessão.** Ref de outra pessoa
(ou que não existe) responde `404 nao-encontrado`.

| rota | método | 🔒 | corpo / query | resposta 200 |
|---|---|---|---|---|
| `status` | GET | | | `{ ok, configurado, envio_ligado }` |
| `entrar` | POST | | `{ cpf \| email \| telefone, canal?, modo?: "codigo"\|"link" }` | `{ ok, mensagem, modo, expira_em_segundos }` |
| `confirmar` | POST | | `{ cpf \| email \| telefone, codigo }` | sessão (abaixo) |
| `entrar-link` | POST | | `{ t }` ou `{ codigo }` | sessão |
| `renovar` | POST | | `{ renovar: "<token de renovação>" }` | sessão |
| `sair` | POST | 🔒 | | `{ ok }` |
| `minhas-viagens` | GET | 🔒 | | `{ ok, viagens }` (o jsonb de `app_viagens_da_pessoa`, como vier) |
| `viagem` | GET | 🔒 | `&ref=` | `{ ok, ref, viagem }` (o jsonb de `app_viagem`) |
| `ficha-salvar` | POST | 🔒 | `{ ref, dados: {...} }` | `{ ok, ref, resultado }` (retorno de `app_ficha_salvar`) |
| `eventos` | GET | 🔒 | `&ref=&desde=<ISO>` (desde opcional) | `{ ok, ref, eventos }` (de `app_viagem_eventos`) |
| `marcar-lido` | POST | 🔒 | `{ ref, ids: [<id do evento>…] }` (até 200) ou `{ ref, todos: true }` | `{ ok, ref, marcados }` |
| `upload-url` | POST | 🔒 | `{ ref, tipo, mime, tamanho, nome }` | `{ ok, ref, tipo, path, url, metodo:"PUT", cabecalhos, expira_em_segundos }` |
| `upload-confirmar` | POST | 🔒 | `{ ref, tipo, mime, tamanho, nome, path, validade? }` | `{ ok, ref, arquivo_id, repetido? }` |

### Resposta de sessão (`confirmar`, `entrar-link`, `renovar`)
```json
{
  "ok": true,
  "acesso":  { "token": "eyJhbGciOiJIUzI1NiIs...", "expira_em": "2026-12-01T16:00:00.000Z" },
  "renovar": { "token": "eyJhbGciOiJIUzI1NiIs...", "expira_em": "2026-12-31T15:00:00.000Z" },
  "pessoa":  { "cliente_id": "8f0c...-uuid", "primeiro_nome": "Ana" }
}
```

### Exemplos
```http
POST /api/app-viajante?acao=entrar
{ "cpf": "529.982.247-25" }

200 { "ok": true, "mensagem": "Se encontrarmos seu cadastro, enviamos o acesso pelo WhatsApp ou e-mail cadastrado.",
      "modo": "codigo", "expira_em_segundos": 600 }
```
```http
GET /api/app-viajante?acao=viagem&ref=exp:4b1c...-uuid
Authorization: Bearer eyJ...

200 { "ok": true, "ref": "exp:4b1c...", "viagem": { ...formato da 0440... } }
404 { "ok": false, "erro": "nao-encontrado", "mensagem": "Viagem não encontrada." }
```
```http
POST /api/app-viajante?acao=ficha-salvar
Authorization: Bearer eyJ...
{ "ref": "exp:4b1c...", "dados": { "passaporte": "FZ123456", "passaporte_validade": "2031-05-10",
  "contato_emergencia_nome": "João", "contato_emergencia_fone": "11988887777" } }

400 { "ok": false, "erro": "campo-nao-permitido", "mensagem": "...", "campos": ["cpf"] }
```

### Ficha: lista branca (servidor recusa qualquer outro campo)
Os nomes são os mesmos da `app_ficha_salvar` (0440), que decide onde cada um grava e valida de novo.

| grupo | campo | tipo / regra |
|---|---|---|
| pessoa (ficha única, vale pra todas as viagens) | `email` | e-mail válido |
| | `telefone` | 10–15 dígitos |
| | `nascimento`, `passaporte_validade` | `AAAA-MM-DD` (data real) |
| | `passaporte` | 5–12 letras/números (maiúsculas) · `rg` (30) |
| | `endereco_cep` (8 dígitos), `endereco_estado` (UF), `endereco_rua` (160), `endereco_numero` (20), `endereco_complemento` (80), `endereco_bairro` (80), `endereco_cidade` (80) | texto |
| perfil (copiado pras viagens futuras) | `nome_passaporte` (120), `sexo` (20), `nacionalidade` (60), `camiseta` (10), `profissao` (80), `instagram` (60), `pref_upgrade_classe` (40), `paises_visitados` (500) | texto |
| | `contato_emergencia_nome` (120), `contato_emergencia_fone` (10–15 dígitos), `contato_emergencia_vinculo` (40), `restricoes_alimentares` (500) | texto |
| | `pref_marcar_assento`, `ja_viajou_internacional` | booleano |
| | `milhas` | lista (até 20) de `{ programa, numero }` |
| | `saude` | objeto plano (até 40 chaves `a-z0-9_`; valores texto/booleano/número) — questionário de saúde |
| viagem (só esta viagem) | `quarto_desejado` (40), `dividir_quarto_com` (120), `condicoes_medicas` (1000) | texto |

Campo de pessoa vazio **não apaga** o que já existe (o banco devolve em `rejeitados`); no perfil, `null`/`""` apaga.
**CPF e nome não entram**: são a identidade da ficha; troca é com a equipe.

### Upload de documento (foto do passaporte etc.)
O arquivo **não passa pela Vercel** (teto de 4,5 MB): vai direto para o Storage por URL assinada.
1. `POST upload-url { ref, tipo, mime, tamanho, nome }`.
   - `tipo`: `passaporte`, `rg_cnh`, `visto`, `vacina`, `seguro`, `comprovante`, `foto`, `outro`.
   - `mime`: `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `image/heif`, `application/pdf`. Até **15 MB**.
2. `PUT <url>` com o arquivo no corpo e os `cabecalhos` devolvidos (`Content-Type` = o mesmo `mime`, `x-upsert: false`).
   A URL vale 2 h.
3. `POST upload-confirmar` com os mesmos campos + o `path` recebido. O servidor confere que o arquivo chegou, que o
   tipo e o tamanho batem, e registra.

Onde cai (o servidor monta o caminho; o app nunca escolhe a pasta):
- `exp:` → bucket `arquivos-expedicoes`, `<expedicao_id>/passageiros/<passageiro_id>/<Pasta>/<uuid>-<nome>.<ext>`,
  linha em `arquivos` (categoria `Documentos pessoais` / `Vistos` / `Seguros` / `Outros`). Mesmo formato das telas do QS.
- `rel:` → bucket `rel-documentos`, `<cliente_id>/<ms>-<tipo>-app-<sorteio>.<ext>`, linha em `rel_documentos`
  (`enviado_por = 'cliente'`, `viagem_id` = a viagem), igual ao link de documentos `/documentos/<token>`.

---

## 3. Erros

Sempre `{ "ok": false, "erro": "<código>", "mensagem": "<texto pra mostrar>", ...extra }`.

| HTTP | erro | quando |
|---|---|---|
| 400 | `dados-invalidos` | campo faltando/errado (`campos` lista os nomes, nunca os valores) |
| 400 | `campo-nao-permitido` | ficha com campo fora da lista branca (`campos`) |
| 400 | `codigo-invalido` | código errado, expirado, esgotado, ou link inválido |
| 401 | `nao-autenticado` / `token-invalido` | sem token / token adulterado → login |
| 401 | `sessao-expirada` | token de acesso venceu → `renovar` |
| 401 | `sessao-encerrada` | saiu, foi derrubada (reuso de token, bloqueio) → login |
| 403 | `proibido` | acesso bloqueado pela equipe, ou origem (CORS) não permitida |
| 404 | `nao-encontrado` | ref não é da pessoa ou não existe |
| 404 | `acao-desconhecida` | `?acao=` inválida |
| 405 | `metodo-nao-permitido` | GET/POST trocado |
| 409 | `arquivo-nao-chegou` | confirmar upload antes do PUT terminar |
| 413 | `arquivo-grande` | > 15 MB |
| 429 | `muitas-tentativas` | rate limit (espere e tente de novo) |
| 500 | `erro-interno` | falha inesperada (nada do banco é repassado) |
| 502 | `falha-storage` | Storage não deu a URL assinada |
| 503 | `em-preparacao` | RPC/tabela ainda não aplicada (0440/0442/0443) ou papel ainda não suportado |
| 503 | `nao-configurado` | falta `APP_VIAJANTE_SEGREDO` |

### Limites (por hora no banco via `qs_lp_rate_bump` + por minuto em memória)
| o quê | teto |
|---|---|
| `entrar` por IP | 20/h (5/min) |
| `entrar` por identificador digitado | 5/h |
| códigos por pessoa | 5/h (cada um com 5 tentativas) |
| `confirmar` por IP | 30/h (10/min) |
| `entrar-link` por IP | 30/h (10/min) |
| `renovar` por IP | 120/h (30/min) |
| `upload-url` por pessoa | 40/h |
| `ficha-salvar` por pessoa | 120/h |

As chaves do rate limit são HMAC (IP/CPF nunca ficam em claro no banco).

### CORS
Só as origens de `APP_VIAJANTE_ORIGENS` (vírgula) + `capacitor://localhost`, `ionic://localhost`, `https://localhost`
(app nativo). Fora de produção também `http://localhost:*` comuns. Origem fora da lista → 403. App nativo sem
`Origin` passa (CORS é coisa de navegador; a segurança é o token). Sem cookies: nada de CSRF.

---

## 4. Segurança (o que foi pensado)
- **Nenhuma chave do Supabase no app.** A API autentica e chama as RPCs `SECURITY DEFINER` com a service_role.
  As tabelas da 0443 têm RLS ligada sem policy e `revoke` de anon/authenticated.
- **Dono da ref sempre conferido** em `app_viagens_da_pessoa(cliente_id da sessão)` antes de ler, salvar,
  marcar lido ou subir arquivo. Upload: caminho montado e reconferido pelo servidor.
- **Sem enumeração:** `entrar` responde igual com ou sem cadastro; `confirmar` dá o mesmo erro para "não existe" e
  "código errado". (Resta diferença de tempo de resposta; o rate limit segura.)
- **Força bruta:** 5 tentativas por código, código novo derruba o anterior, 5 códigos/h por pessoa → ~25 chutes por
  hora em 1 milhão.
- **Logs:** nunca CPF, passaporte, telefone, e-mail, código ou token. Erro do banco só com `code`/`status` (a
  mensagem do Postgres pode ecoar a linha). Sentry já não coleta corpo/cabeçalho/query (`_sentry.js`).
- **Token:** só `alg: HS256` (recusa `none` e outros), confere `iss`, `aud`, `typ`, `sub`, `sid`, `papel`, `exp`.
  Segredo com 32+ caracteres.
- **Bloqueio pela equipe:** `app_cliente_acessos.bloqueado_em` impede login e renovação (o token de acesso em uso
  vence em até 60 min).
- **Link do ExpedAmigo** (`/a/<codigo>`) entra no app enquanto valer, igual ao portal antigo: quem repassar o link
  repassa o acesso.

### Gancho: responsável e líder de grupo (fase seguinte)
O token já carrega `papel` (`viajante` | `responsavel` | `master`) e a sessão tem a coluna `papel`. Hoje só
`viajante` é emitido; os outros respondem `503 em-preparacao`. Para ligar: em `viagensDaSessao()`
(`api/app-viajante.js`), somar as refs dos dependentes (`rel_clientes.titular_id`) ou do grupo
(`exp_masters_portal`). É o **único** lugar que decide o que a sessão vê.

---

## 5. Dependências de contrato (outras frentes)
| função/tabela | migration | usada em |
|---|---|---|
| `app_viagens_da_pessoa(p_cliente_id uuid) → jsonb` | 0440 | `minhas-viagens` e conferência de dono. **Cada viagem precisa trazer o campo `"ref"`** (a API acha `ref` em qualquer nível do jsonb). |
| `app_viagem(p_ref text) → jsonb` | 0440 | `viagem` |
| `app_ficha_salvar(p_ref text, p_dados jsonb) → jsonb` | 0440 | `ficha-salvar` |
| `app_viagem_eventos(p_ref text, p_desde timestamptz) → jsonb` | 0442 | `eventos` |
| `app_viagem_eventos_marcar_lidos(p_ref text, p_ids uuid[]) → int` | 0442 | `marcar-lido` (lido por evento e por viajante) |
| `app_viajante_codigos`, `app_viajante_sessoes`, `app_viajante_conferir_codigo`, `app_viajante_usar_link`, `app_viajante_renovar` | 0443 | login/sessão |
| `qs_lp_rate_bump(p_chave, p_teto)` | já existe | rate limit |
| `app_cliente_acessos.bloqueado_em` | já existe | bloqueio |

Sem a 0440/0442/0443 aplicadas, as rotas respondem `503 em-preparacao` (não 500).

---

## 6. Checklist de envs (Vercel do QS) — nenhuma criada ainda
| env | obrigatória | o quê |
|---|---|---|
| `APP_VIAJANTE_SEGREDO` | **sim** | segredo do JWT e dos HMAC. 32+ caracteres aleatórios (`openssl rand -base64 48`). Trocar = derruba todas as sessões e invalida códigos pendentes. |
| `APP_VIAJANTE_ORIGENS` | se o app tiver versão web | origens permitidas no CORS, separadas por vírgula (ex. `https://app.setuforeuvou.com.br`) |
| `APP_VIAJANTE_URL` | para o modo `link` | base do link mágico do app (`<URL>/entrar?t=...`); deep link/universal link |
| `APP_VIAJANTE_ACESSO_MIN` | não (60) | duração do token de acesso, em minutos (5–1440) |
| `APP_VIAJANTE_RENOVAR_DIAS` | não (30) | duração do token de renovação, em dias (1–90) |
| `APP_VIAJANTE_ENVIO_LIGADO` | não | `1` quando o envio do código existir (hoje só registra que haveria envio) |
| `APP_VIAJANTE_CODIGO_NA_RESPOSTA` | **nunca na Vercel** | `1` só em `vercel dev` local, para testar o app sem envio |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | já existem | |

## 7. Para ligar (ordem)
1. Aplicar 0440, 0442 (outras frentes) e 0443.
2. Conferir com a 0440 que `app_viagens_da_pessoa` devolve `ref` em cada viagem, e com a 0442 o formato de
   `viagem_eventos_lidos`.
3. Criar `APP_VIAJANTE_SEGREDO` (e as outras que fizerem sentido).
4. Decidir e implementar o envio do código (modelo de autenticação na Meta + Resend). Até lá só entra quem tem link
   `/a/` do ExpedAmigo.

## 8. Acesso automático na venda consolidada (0487/0488, 03/12/2026)
Decisão do Bruno: venda consolidada → o cliente e os acompanhantes da venda já ganham acesso ao app e veem a viagem
(sem valores). Detalhes no cabeçalho de `supabase/migrations/0487_app_acesso_venda_consolidada.sql`.

- **Banco**: `app_viajante_acessos` (uma linha por pessoa × venda: origem `venda_consolidada | manual | backfill`,
  revogação e a fila da boas-vindas). Gatilhos em `qs_vendas` (estado → `consolidada` dá; → `cancelada` tira) e
  em `qs_venda_pessoas` (pessoa entra/sai de venda já consolidada). Passageiro de expedição da venda ganha
  `cliente_id` e `liberado_expedamigo`. Viagem do Rel cuja única ligação da pessoa era venda cancelada sai de
  `app_viagens_da_pessoa`.
- **Convite**: o mesmo link mágico do app (`<APP_VIAJANTE_URL>/entrar?t=<token>`, entra por `entrar-link`),
  só que com validade longa (`APP_VIAJANTE_CONVITE_DIAS`, padrão 30) e amarrado ao acesso
  (`app_viajante_codigos.acesso_id`). Uso único: depois do 1º clique a sessão renova sozinha por 30 dias.
  Gerar outro derruba o anterior. O banco guarda só o HMAC — por isso quem gera é a API, nunca o gatilho.
- **`POST ?acao=equipe-link`** `{ cliente_id }` ou `{ passageiro_id }` — **só equipe do QS**: `Authorization: Bearer
  <token do Supabase Auth>`; a permissão é `app_acesso_pode_gerenciar()` rodando com esse token (Ops/Rel/gestão).
  Chamada da mesma origem do QS (sem CORS). Resposta `{ ok, link, expira_em, dias, cliente_id, primeiro_nome }`.
  Sem acesso ativo, cria um acesso `manual` (a equipe liberando na mão). Limite: 20/min e 200/h por pessoa da equipe.
- **Revogar** (equipe, RPC `app_acesso_revogar`): tira todos os acessos, queima convites e derruba as sessões.
  Daí em diante `entrar`/`entrar-link`/`renovar` recusam a pessoa até uma venda nova ser consolidada.
- **Boas-vindas**: fila em `app_boas_vindas_pendentes(limite)` (service_role). Nada envia hoje. Quando o envio
  existir: para cada linha, gerar o convite (mesma lógica do `equipe-link`), mandar, e gravar
  `boas_vindas_status = 'enviada' | 'erro'`, `boas_vindas_em`, `boas_vindas_canal`.

| env nova | obrigatória | o quê |
|---|---|---|
| `APP_VIAJANTE_CONVITE_DIAS` | não (30) | validade do link de convite (1–90 dias) |
| `APP_VIAJANTE_URL` | **sim para o convite** | sem ela o `equipe-link` responde 503 |
