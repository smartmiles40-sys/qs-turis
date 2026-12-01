# Contrato "viagem do viajante" (migration 0440)

Uma porta única para o app do viajante ler a viagem e preencher a ficha, valendo para os dois modelos de viagem do QS:

| modelo | de onde vem | ref |
|---|---|---|
| `exp` | expedição/pacote em grupo (`expedicoes` + `passageiros`) | `exp:<passageiros.id>` |
| `rel` | viagem personalizada do Relacionamento (`rel_viagens`) | `rel:<rel_viagens.id>:<rel_clientes.id>` (`rel:<id>` sozinho = titular) |

As três funções são `SECURITY DEFINER` e **só `service_role` executa** (não há grant para anon/authenticated). Quem chama é a API (`api/app.js`), que:

1. descobre o `cliente_id` da pessoa logada;
2. chama `app_viagens_da_pessoa(cliente_id)`;
3. **só aceita uma ref que esteja nessa lista** antes de chamar `app_viagem` / `app_ficha_salvar`. A ref deve ser tratada como opaca: as funções não sabem quem está logado.

As assinaturas são fixas:

```sql
app_viagens_da_pessoa(p_cliente_id uuid) returns jsonb   -- array
app_viagem(p_ref text) returns jsonb                     -- objeto ou null
app_ficha_salvar(p_ref text, p_dados jsonb) returns jsonb
```

Os tipos TypeScript ficam em `src/lib/appViagem/tipos.ts`, e a regra "o que falta na ficha" fica em `faltaNaFicha` / `faltaDaFichaApp`, espelho de `_app_ficha()`.

---

## 1. `app_viagens_da_pessoa(p_cliente_id)`

Devolve um array, na ordem: em andamento, depois próximas (data crescente), depois passadas (data decrescente). Sem viagem, devolve `[]`.

Exemplo real resumido (01/12/2026, viajante anonimizado):

```json
[
  { "ref": "exp:ac8e2482-…", "modelo": "exp", "titulo": "Japão & China - 2027 (Mar/Abr) - G2", "destino": "Japão e China",
    "tipo": "expedicao", "codigo": "JAPOEC-MAR2027", "data_embarque": "2027-03-26", "data_retorno": "2027-04-11",
    "turma": null, "status_reserva": "Confirmado", "fase": "proxima" },
  { "ref": "exp:214c662f-…", "modelo": "exp", "titulo": "Amazônia - 2027 (Julho)", "tipo": "expedicao",
    "data_embarque": "2027-07-07", "data_retorno": "2027-07-11", "status_reserva": "Confirmado", "fase": "proxima" },
  { "ref": "exp:960ea4ab-…", "modelo": "exp", "titulo": "Peru - 2026 (Mai/Jun)", "fase": "passada" }
]
```

Para uma pessoa só com pacote personalizado:

```json
[ { "ref": "rel:5cf9e745-…:c1c52071-…", "modelo": "rel", "titulo": "Cancun", "destino": "Cancun", "tipo": "personalizado",
    "codigo": null, "data_embarque": "2026-12-31", "data_retorno": "2027-01-02", "turma": null, "status_reserva": null, "fase": "proxima" } ]
```

**Quem entra**
- `exp`: passageiro com `cliente_id`, `status_reserva` diferente de Cancelado/Lead, expedição não Cancelada. Pré-reserva aparece.
- `rel`: viagem não arquivada, não mesclada e não cancelada, em que a pessoa é titular (`rel_viagens.cliente_id`) ou está em `rel_viagem_passageiros`. Tudo passa por `cad_ficha_viva()`, então fichas mescladas continuam achando a viagem.

**Sem duplicar.** Uma `rel_viagem` fica fora da lista quando a mesma viagem já aparece como `exp`:
1. `rel_viagens.expedicoes_id` = expedição em que a pessoa é passageira;
2. sem ligação, mas o embarque fica a até 3 dias do embarque de uma expedição dela;
3. "casca" do Bitrix: `tipo = 'expedicao'`, sem ligação e sem datas, e a pessoa tem expedição por vir. No ensaio, "Amazônia/ Jul 2027" × AMZ-2027-07; há 113 cascas assim no banco.

`fase`: `proxima` | `em_andamento` | `passada`, calculada no fuso de São Paulo a partir de ida/volta.

---

## 2. `app_viagem(p_ref)`

Devolve `null` quando a ref é inválida, foi cancelada ou não pertence à pessoa da ref. Quando acha a viagem, devolve sempre as mesmas chaves nos dois modelos:

```text
versao_contrato, ref, modelo, viajante, cabecalho, roteiro[], voos[], transfers[], passeios[], hospedagem[],
informacoes[], avisos[], links[], pendencias[], pendencias_resumo, documentos[], ficha, viajam_junto[], contatos, eventos[]
```

### Exemplo `exp` (Japão & China G2, resumido)

```json
{
  "versao_contrato": 1, "ref": "exp:ac8e2482-…", "modelo": "exp",
  "viajante": { "cliente_id": "90f36475-…", "passageiro_id": "ac8e2482-…", "nome": "Viajante A" },
  "cabecalho": { "titulo": "Japão & China - 2027 (Mar/Abr) - G2", "destino": "Japão e China", "codigo": "JAPOEC-MAR2027",
    "tipo": "expedicao", "data_embarque": "2027-03-26", "data_retorno": "2027-04-11", "fase": "proxima",
    "dias_para_embarque": 115, "turma": null, "extensoes": [], "status_reserva": "Confirmado",
    "aereo_incluso": null, "total_viajantes": 22, "quarto_desejado": null },
  "roteiro": [ { "dia": 1, "data": "2027-03-26", "titulo": "Embarque internacional", "cidade": "São Paulo → Pequim",
    "descricao": "A aventura começa em Guarulhos! …", "refeicoes": null, "hospedagem": null, "extensao": null } ],
  "voos": [ { "fonte": "expedicao", "escopo": "grupo", "tipo": "voo", "trecho": "Ida", "companhia": "Qatar", "numero": "774",
    "origem": "São Paulo (GRU)", "destino": "Doha (DOH)", "partida_texto": "26/03 01:10", "chegada_texto": "26/03 20:40",
    "partida_em": null, "localizador": "9QOFES", "observacoes": "Prazo de emissão até 13h - 12/02/2027", "arquivo_id": "b7b5…" } ],
  "transfers": [], "passeios": [],
  "hospedagem": [ { "fonte": "expedicao", "hotel": null, "cidade": "Pequim", "check_in": "…", "check_out": "…",
    "quarto": { "numero": "7", "tipo": "Twin" }, "extensao": null, "divide_com": ["Viajante B"] } ],
  "informacoes": [ { "titulo": "🛂 Documentação necessária", "conteudo": "Antes de embarcar, garanta…", "arquivos": [] } ],
  "avisos": [ "… 6 itens …" ], "links": [],
  "pendencias": [ { "id": "ec70…", "tipo": "Aéreo Internacional", "descricao": "Bilhete internacional emitido (localizador)",
    "status": "Pendente", "situacao": "pendente", "obrigatoriedade": "Obrigatório", "bloqueia_embarque": true,
    "validade": null, "observacoes": null, "arquivo_id": null } ],
  "pendencias_resumo": { "total": 3, "ok": 0, "abertas": 3, "bloqueiam_embarque": 3 },
  "documentos": [ { "id": "b7b5…", "fonte": "expedicao", "tipo": "Vouchers", "nome": "Contrato …pdf", "descricao": "Voucher",
    "mime": "application/pdf", "validade": null, "meu": false } ],
  "ficha": { "…": "ver seção 4", "falta": ["doc_passaporte", "endereco", "emergencia", "camiseta", "saude"], "pct": 58 },
  "viajam_junto": [ { "nome": "Viajante B", "divide_quarto": true } ],
  "contatos": { "operacional": { "nome": "Antônio", "email": "…", "whatsapp": null }, "relacionamento": null },
  "eventos": []
}
```

### Exemplo `rel` (Cancun, resumido)

```json
{
  "versao_contrato": 1, "ref": "rel:5cf9e745-…:c1c52071-…", "modelo": "rel",
  "viajante": { "cliente_id": "c1c52071-…", "passageiro_id": null, "nome": "Viajante C" },
  "cabecalho": { "titulo": "Cancun", "destino": "Cancun", "codigo": null, "tipo": "personalizado", "tipo_origem": "pacote",
    "data_embarque": "2026-12-31", "data_retorno": "2027-01-02", "fase": "proxima", "dias_para_embarque": 30,
    "turma": null, "extensoes": [], "status_reserva": null, "aereo_incluso": null, "total_viajantes": 1, "quarto_desejado": null },
  "roteiro": [ { "dia": 1, "data": "2026-12-31", "titulo": "Chegada em Cancún", "cidade": "Cancún", "refeicoes": "Jantar" } ],
  "voos": [ { "fonte": "rel", "escopo": "grupo", "tipo": "voo_internacional", "trecho": "Ida — data do Pós-Venda (Bitrix), horário a confirmar",
    "origem": "Florianópolis", "destino": "Cancun", "partida_em": "2026-12-31T03:00:00+00:00", "localizador": null } ],
  "transfers": [], "passeios": [],
  "hospedagem": [ { "fonte": "rel", "hotel": "Hotel y Museo Casa Turquesa", "cidade": "Cancún",
    "check_in": "2026-12-31T18:00:00+00:00", "check_out": "2027-01-07T15:00:00+00:00",
    "endereco": "Boulevard Kukulcan Km. 13.5, Cancún, México", "localizador": "2159…", "quarto": null,
    "divide_com": ["Acompanhante 1", "Acompanhante 2", "Acompanhante 3"] } ],
  "informacoes": [], "avisos": [], "links": [],
  "pendencias": [], "pendencias_resumo": { "total": 0, "ok": 0, "abertas": 0, "bloqueiam_embarque": 0 },
  "documentos": [ "… 31 itens …" ],
  "ficha": { "falta": ["passaporte", "passaporte_validade", "doc_passaporte", "endereco", "emergencia", "saude"], "pct": 45 },
  "viajam_junto": [], "contatos": { "operacional": null, "relacionamento": null }, "eventos": []
}
```

O roteiro do Cancun no exemplo é de ensaio, porque a tabela `rel_viagem_roteiro_dias` nasce vazia nesta migration.

### Mapa campo → tabela

| campo | `exp` | `rel` |
|---|---|---|
| `cabecalho` | `expedicoes` + `grupos_expedicao` (datas da turma vencem) + `passageiro_extensao`/`extensoes` + `passageiros` | `rel_viagens` (titulo/destino/datas/tipo) |
| `cabecalho.data_retorno` | volta da turma, estendida pelo último dia de extensão contratada | `rel_viagens.data_retorno` |
| `roteiro` | `roteiro_dias`: dias sem extensão (respeitando `apenas_sem_extensao`) + dias das extensões dele; data deslocada pela turma | **`rel_viagem_roteiro_dias` (nova)**; se vazia e houver `expedicoes_id`, cai em `roteiro_dias` |
| `voos` | `expedicao_voos` (grupo / dele / extensão) + trechos de voo da `rel_viagem` ligada que não sejam o voo do grupo | `rel_viagem_trechos` tipo `voo_internacional`/`voo_interno` |
| `transfers` | (vazio por enquanto) | `rel_viagem_trechos` tipo `transfer`/`trem` |
| `passeios` | `expedicao_passeios` | `rel_viagem_trechos` tipo `passeio` (data/hora local pelo `partida_fuso`) |
| `hospedagem` | `quartos` via `passageiro_quarto` + `passageiros.quarto_id`; `divide_com` = outros do quarto | `rel_viagem_trechos` tipo `hospedagem`; `divide_com` = outros nomes do trecho |
| `informacoes` / `avisos` | `expedicao_info` (até 2 arquivos) / `expedicao_avisos` | idem da expedição ligada, se houver |
| `links` | `links_expedicao` (se a tabela existir) | `[]` |
| `pendencias` | `passageiro_requisitos` → `situacao` ok/em_analise/refazer/pendente | `[]` (Fase 2) |
| `documentos` | `arquivos` dele + do grupo (Aéreos, Hospedagem, Vouchers, Seguros, Bilhetes) + `rel_documentos` pessoais | `rel_documentos` da viagem + pessoais (passaporte, rg_cnh, vacina, foto) |
| `viajam_junto` | pacote: todos; expedição: mesmo quarto ou mesma `venda_id` | titular + `rel_viagem_passageiros` |
| `contatos.operacional` | `expedicoes.responsavel_operacional_id` → `qs_users` | da expedição ligada, se houver |
| `contatos.relacionamento` | `rel_viagens.responsavel_id` da rel_viagem ligada | `rel_viagens.responsavel_id` |
| `eventos` | `viagem_eventos` (0442), leitura tolerante | idem |

Os trechos `rel` são filtrados pelo viajante: `passageiros` é uma lista de nomes. Lista vazia vale para todos; quando há nomes, o casamento é pelo 1º e último nome (`_app_nome_bate`). Trechos com `status_manual = 'cancelado'` ficam fora.

### Contrato com a 0442 (`viagem_eventos`)

`_app_eventos` só lê a tabela se ela existir (`to_regclass`), via `EXECUTE`. Qualquer erro devolve `[]`, então a 0440 funciona com ou sem a 0442, em qualquer ordem. Colunas esperadas: `id, tipo, titulo, detalhe, dados jsonb, criado_em, visivel_viajante bool, viagem_ref text, rel_viagem_id, passageiro_id, expedicao_id`.

Um evento entra quando `visivel_viajante` é verdadeiro e vale uma destas condições:
- `viagem_ref` = ref;
- é da `rel_viagem` dele;
- é do passageiro dele;
- é da expedição com `passageiro_id` nulo (evento de grupo).

O limite é de 200 eventos, do mais novo para o mais antigo. Se a 0442 usar outros nomes de coluna, basta recriar `_app_eventos`; `app_viagem` não muda.

---

## 3. `app_ficha_salvar(p_ref, p_dados)`

`p_dados` é um objeto com só os campos que mudaram. A resposta tem este formato:

```json
{ "ok": true, "salvos": ["camiseta", "endereco_cep", "quarto_desejado"],
  "rejeitados": [ { "campo": "cpf", "motivo": "valor_invalido" }, { "campo": "email", "motivo": "vazio_nao_apaga" },
                  { "campo": "saude.hack", "motivo": "campo_nao_permitido" }, { "campo": "senha", "motivo": "campo_nao_permitido" } ],
  "ficha": { "…ficha recalculada…" } }
```

Quando a chamada falha inteira, a resposta é `{ "ok": false, "erro": "viagem_nao_encontrada" | "dados_invalidos" }`.

| grupo | campos | grava em | regra |
|---|---|---|---|
| pessoa | `cpf, email, telefone, passaporte, nascimento, passaporte_validade, endereco_cep, rg, endereco_rua/numero/complemento/bairro/cidade/estado` | `rel_clientes` (o gatilho `cad_trg_ficha` espalha para os passageiros) | normaliza com `cad_cpf/cad_email/cad_tel/cad_pass`; data `AAAA-MM-DD`; CEP com 8 dígitos; **vazio não apaga** |
| perfil | `nome_passaporte, sexo, nacionalidade, contato_emergencia_*, restricoes_alimentares, camiseta, profissao, instagram, pref_marcar_assento, pref_upgrade_classe, ja_viajou_internacional, paises_visitados, milhas[], saude{}` | `rel_clientes.perfil` (merge, `atualizado_via = 'app_viajante'`) | emergência/restrições/saúde copiadas para as inscrições futuras + esta; camiseta/profissão/instagram/prefs vão só nesta inscrição `exp`; chaves de saúde só de `cad_campos_saude()`; null/"" apaga |
| viagem | `quarto_desejado, dividir_quarto_com, condicoes_medicas` | `exp`: `passageiros` (`dividir_quarto_com` → `acompanhante_dividir_com`); `rel`: `rel_viagem_passageiros` (colunas novas, upsert) | valem só para esta viagem |

`nome` não muda pelo app, porque é o nome do contrato/passaporte e cabe ao time.

---

## 4. Objeto `ficha`

```json
{
  "cliente_id": "…",
  "pessoa": { "nome", "cpf", "rg", "nascimento", "telefone", "email", "passaporte", "passaporte_validade",
              "foto_passaporte_enviada", "endereco": { "cep", "rua", "numero", "complemento", "bairro", "cidade", "estado" } },
  "perfil": { "nome_passaporte", "sexo", "nacionalidade", "contato_emergencia_nome", "contato_emergencia_fone",
              "contato_emergencia_vinculo", "restricoes_alimentares", "camiseta", "profissao", "instagram",
              "pref_marcar_assento", "pref_upgrade_classe", "ja_viajou_internacional", "paises_visitados", "milhas": [], "saude": {} },
  "viagem": { "quarto_desejado", "dividir_quarto_com", "condicoes_medicas" },
  "exige_camiseta": true,
  "itens": [ { "chave": "passaporte_validade", "rotulo": "validade do passaporte", "secao": "documentos", "ok": false,
               "motivo": "Vence menos de 6 meses depois da volta da viagem" } ],
  "falta": ["doc_passaporte", "endereco"],
  "pct": 58
}
```

O `perfil` junta o que veio das inscrições (`passageiros` / `rel_viagem_passageiros`) com o que está em `rel_clientes.perfil`. A ficha central vence.

Itens, na ordem: `nome` (2+ palavras), `cpf`, `nascimento`, `telefone`, `email`, `passaporte`, `passaporte_validade` (vencido ou menos de 6 meses depois da volta desta viagem), `doc_passaporte` (foto em `rel_documentos` tipo passaporte não recusada ou `passageiros.passaporte_arquivo_id`), `endereco` (cep + rua + cidade), `emergencia` (nome + telefone), `camiseta` (só em expedição), `saude` (as 12 perguntas obrigatórias, sem gravidez). É a mesma regra de `calcularCompletude` (`src/rel/clientes/ficha/regras.ts`), e o teste `tests/appViagem/ficha.test.ts` confere a paridade.

---

## 5. Tabela e colunas novas

- `rel_viagem_roteiro_dias`: `viagem_id` → `rel_viagens` (cascade), `dia`, `data`, `titulo`, `descricao`, `cidade`, `refeicoes`, `hospedagem`, `ordem`. A RLS é igual à de `rel_viagens`: lê quem tem rel/fin/ops; escreve rel com `relacionamento.editar_viagens`. Tem `app_cliente_barreira` restritiva e revoke de anon.
- `rel_viagem_passageiros` + `quarto_desejado, dividir_quarto_com, condicoes_medicas, contato_emergencia_nome/fone/vinculo, restricoes_alimentares, saude jsonb, ficha_atualizada_em`.
