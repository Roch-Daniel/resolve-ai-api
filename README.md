# Resolve Aí — API Backend

API REST do **Resolve Aí**, uma plataforma para registrar, acompanhar e gerenciar ocorrências de serviços, como manutenção, limpeza, segurança, infraestrutura, hidráulica e elétrica.

O backend é responsável por autenticação, autorização, persistência, regras de negócio, atendimento administrativo, histórico de auditoria e disponibilização dos dados para as aplicações Web e Mobile.

## Índice

- [Visão geral](#visão-geral)
- [Tecnologias](#tecnologias)
- [Arquitetura e estrutura](#arquitetura-e-estrutura)
- [Perfis e permissões](#perfis-e-permissões)
- [Modelo de domínio e relacionamentos](#modelo-de-domínio-e-relacionamentos)
- [Status, prioridades e categorias](#status-prioridades-e-categorias)
- [Autenticação e sessão](#autenticação-e-sessão)
- [Base URL e endpoints](#base-url-e-endpoints)
- [Categorias](#categorias)
- [Usuários e autenticação](#usuários-e-autenticação)
- [Ocorrências](#ocorrências)
- [Atendimento administrativo](#atendimento-administrativo)
- [Comentários e avaliações](#comentários-e-avaliações)
- [Consultas administrativas e paginação](#consultas-administrativas-e-paginação)
- [Dashboard e estatísticas](#dashboard-e-estatísticas)
- [Histórico e auditoria](#histórico-e-auditoria)
- [Respostas e erros HTTP](#respostas-e-erros-http)
- [Configuração local](#configuração-local)
- [Execução com Docker](#execução-com-docker)
- [Prisma e migrations](#prisma-e-migrations)
- [Provisionamento de gestor](#provisionamento-de-gestor)
- [Testes automatizados](#testes-automatizados)
- [Estado atual e próximas etapas](#estado-atual-e-próximas-etapas)
- [Regras para integração com Web/Mobile](#regras-para-integração-com-webmobile)

## Visão geral

O Resolve Aí conecta pessoas que identificam problemas às pessoas responsáveis por analisá-los e resolvê-los.

Fluxo resumido:

1. Um **SOLICITANTE** cria uma ocorrência, informando título, descrição, categoria e localização. Também pode enviar uma imagem.
2. A ocorrência nasce com status `analise_pendente`, sem prioridade e sem gestor responsável.
3. Um **GESTOR** consulta a fila de triagem, define a prioridade e assume a ocorrência.
4. O gestor responsável inicia e atualiza o atendimento. Pode registrar solução e observação, alterar prioridade e transferir a responsabilidade para outro gestor.
5. O atendimento pode ser concluído ou cancelado, respeitando as transições permitidas. Durante a triagem, qualquer gestor pode cancelar uma ocorrência ainda pendente e sem responsável.
6. O solicitante pode acompanhar o histórico, adicionar comentários enquanto a ocorrência estiver ativa e avaliar uma ocorrência finalizada.
7. As operações relevantes geram eventos de auditoria associados à ocorrência.

## Tecnologias

| Tecnologia                              | Utilização                           |
| --------------------------------------- | ------------------------------------ |
| Node.js 24                              | Runtime JavaScript/TypeScript        |
| NestJS 12                               | Framework da API                     |
| TypeScript                              | Linguagem                            |
| PostgreSQL 18                           | Banco de dados relacional            |
| Prisma 7.10.1                           | ORM, schema e migrations             |
| `@prisma/adapter-pg` e `pg`             | Conexão do Prisma com PostgreSQL     |
| Argon2id (`argon2`)                     | Hash e verificação de senhas         |
| `@nestjs/jwt`                           | Assinatura e verificação de JWT      |
| `class-validator` e `class-transformer` | Validação e transformação de DTOs    |
| Sharp                                   | Validação e decodificação de imagens |
| Docker e Docker Compose                 | Ambiente containerizado              |
| Vitest                                  | Testes unitários e e2e               |

As versões exatas instaladas estão em `package.json` e `package-lock.json`.

## Arquitetura e estrutura

O backend utiliza um **monólito modular NestJS**: uma única aplicação organizada em módulos por responsabilidade. Não há divisão em microserviços.

Estrutura principal do repositório:

```text
resolve-ai-api/
├── prisma/
│   ├── migrations/
│   ├── schema.prisma
│   └── migration_lock.toml
├── scripts/
│   └── provision-gestor.ts
├── src/
│   ├── database/
│   │   └── prisma/
│   ├── generated/
│   │   └── prisma/                 # Prisma Client gerado; não editar manualmente
│   ├── modules/
│   │   ├── auth/
│   │   ├── users/
│   │   ├── categories/
│   │   ├── occurrences/
│   │   ├── comments/
│   │   ├── evaluations/
│   │   ├── dashboard/
│   │   └── attachments/            # Estrutura inicial; fluxo ainda não implementado
│   ├── utils/
│   ├── app.module.ts
│   └── main.ts
├── test/                           # Testes e2e
├── Dockerfile
├── docker-compose.yml
├── .dockerignore
├── .env.example
├── prisma7.config.ts
├── vitest.config.ts
├── vitest.config.e2e.ts
└── package.json
```

### Responsabilidade dos módulos

| Módulo              | Responsabilidade atual                                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `AuthModule`        | Login, emissão e validação de JWT, sessões e logout/revogação.                                                    |
| `UsersModule`       | Cadastro público de solicitantes e consulta de gestores disponíveis para atribuição.                              |
| `CategoriesModule`  | Lista fixa de categorias e seus rótulos; endpoint público de consulta.                                            |
| `OccurrencesModule` | Criação, consultas, triagem, assunção, cancelamento, atendimento, transferência, solução, observação e histórico. |
| `CommentsModule`    | Inclusão de comentários do solicitante como eventos de histórico.                                                 |
| `EvaluationsModule` | Avaliação única de ocorrência finalizada pelo solicitante proprietário.                                           |
| `DashboardModule`   | Indicadores administrativos agregados a partir da tabela de ocorrências.                                          |
| `AttachmentsModule` | Estrutura inicial; o envio de imagem atualmente ocorre por `photoDataUrl` na criação da ocorrência.               |

### Responsabilidade das camadas

- **Controllers:** recebem requisições HTTP e encaminham os dados ao serviço.
- **DTOs:** definem e validam o formato dos dados recebidos.
- **Services:** concentram regras de negócio e operações com o banco.
- **Guards:** protegem rotas por autenticação e perfil.
- **PrismaService:** centraliza o acesso ao PostgreSQL.
- **Prisma schema/migrations:** definem o modelo relacional e a evolução do banco.

O prefixo global configurado em `main.ts` é `/api/v1`. O `ValidationPipe` global utiliza `transform`, `whitelist` e `forbidNonWhitelisted`; por isso, os DTOs transformam e validam os parâmetros, e propriedades não declaradas no DTO são rejeitadas.

## Perfis e permissões

A API utiliza exclusivamente estes perfis:

| Perfil        | Responsabilidade                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `SOLICITANTE` | Registrar ocorrências, consultar somente as próprias, comentar enquanto estiverem ativas e avaliar quando finalizadas.                  |
| `GESTOR`      | Consultar filas e indicadores administrativos, assumir ocorrências, atender, transferir responsabilidade e cancelar conforme as regras. |

O cadastro público **não aceita o campo `role`**. Todo usuário criado por `POST /users` recebe o perfil `SOLICITANTE`.

O backend obtém a identidade e o perfil da sessão autenticada. Não confia em `createdById`, `authorId`, `responsableId` ou `role` privilegiado enviado livremente pelo frontend.

## Modelo de domínio e relacionamentos

O schema principal está em `prisma/schema.prisma`. Os modelos persistidos são `User`, `AuthSession`, `Occurrence` e `HistoryEvent`.

### User

Armazena `id`, `name`, `email`, `passwordHash`, `role` e `createdAt`. A senha original não é armazenada; somente o hash Argon2id.

### AuthSession

Registra sessões de autenticação com identificador UUID, `userId`, `expiresAt`, `revokedAt` e `createdAt`. É utilizada pelo `JwtAuthGuard` para rejeitar sessões expiradas ou revogadas.

### Occurrence

Representa a solicitação. Campos principais:

- `id`: identificador numérico;
- `title`, `description`, `category` e `location`;
- `photoDataUrl`: imagem opcional em Data URL;
- `priority` e `status`;
- `createdById`: usuário que criou a ocorrência;
- `responsableId`: gestor responsável, quando atribuído;
- `solutionApplied`: solução registrada pelo gestor;
- `observation`: observação administrativa atual, opcional;
- `evaluated`, `rating` e `evaluationComment`;
- `version`: versão para controle otimista de concorrência;
- `finishedAt`: data de conclusão ou cancelamento;
- `createdAt` e `updatedAt`.

### HistoryEvent

Registra os eventos associados a uma ocorrência. Possui `occurrenceId`, `authorId`, tipo, timestamp, descrição, metadados JSONB e snapshots do nome e perfil do autor. Também mantém snapshots dos responsáveis anterior e novo quando há transferência.

Comentários e avaliações geram eventos nesse histórico. As observações administrativas ficam no campo atual `Occurrence.observation`, e cada alteração ou remoção gera um evento `observation_updated` com os valores anterior e novo nos metadados.

### Relacionamentos principais

Os relacionamentos são definidos no Prisma por `@relation()` e materializados no PostgreSQL por chaves estrangeiras:

| Relacionamento                                   | Cardinalidade | Chave estrangeira                                         |
| ------------------------------------------------ | ------------- | --------------------------------------------------------- |
| Usuário → ocorrências criadas                    | 1:N           | `Occurrence.createdById`                                  |
| Usuário → ocorrências atribuídas                 | 1:N           | `Occurrence.responsableId` (opcional)                     |
| Ocorrência → eventos de histórico                | 1:N           | `HistoryEvent.occurrenceId`                               |
| Usuário → eventos escritos                       | 1:N           | `HistoryEvent.authorId`                                   |
| Usuário → sessões                                | 1:N           | `AuthSession.userId`                                      |
| Usuário → eventos como responsável anterior/novo | 1:N           | `HistoryEvent.previousResponsibleId` / `newResponsibleId` |

As categorias são uma lista fixa em código, não uma tabela relacional. Comentários são armazenados nos metadados de `HistoryEvent`; avaliações são armazenadas diretamente em `Occurrence` e também registradas no histórico. Não há tabelas independentes `Category`, `Comment` ou `Evaluation` nesta versão.

## Status, prioridades e categorias

### Status da ocorrência

| Valor              | Significado                        |
| ------------------ | ---------------------------------- |
| `analise_pendente` | Aguardando análise de um gestor.   |
| `em_analise`       | Ocorrência assumida por um gestor. |
| `em_atendimento`   | Atendimento em andamento.          |
| `concluido`        | Atendimento concluído.             |
| `cancelado`        | Ocorrência cancelada.              |

Transições administrativas permitidas:

| Status atual       | Próximos status permitidos                               |
| ------------------ | -------------------------------------------------------- |
| `analise_pendente` | `em_analise` por assunção; `cancelado` durante triagem.  |
| `em_analise`       | `em_atendimento` ou `cancelado` pelo gestor responsável. |
| `em_atendimento`   | `concluido` ou `cancelado` pelo gestor responsável.      |
| `concluido`        | Estado final; não pode ser alterado.                     |
| `cancelado`        | Estado final; não pode ser alterado.                     |

Não são permitidos saltos, retrocessos ou alterações de uma ocorrência finalizada. A conclusão não exige o preenchimento de `solutionApplied`.

### Prioridades

- `baixa`
- `media`
- `alta`
- `critica`

Na criação, a prioridade começa como `null`. É definida quando o gestor assume a ocorrência.

### Categorias

O endpoint público `GET /api/v1/categories` retorna os valores e rótulos disponíveis:

| `value`          | `label`        |
| ---------------- | -------------- |
| `manutencao`     | Manutenção     |
| `limpeza`        | Limpeza        |
| `seguranca`      | Segurança      |
| `infraestrutura` | Infraestrutura |
| `hidraulica`     | Hidráulica     |
| `eletrica`       | Elétrica       |
| `outros`         | Outros         |

Os valores são centralizados em `src/modules/categories/constants/categories.constants.ts` e reutilizados pelo DTO de criação e pelos filtros. A consulta não exige token porque retorna apenas uma lista fixa e não sensível.

## Autenticação e sessão

A autenticação utiliza JWT Bearer, validade de 3.600 segundos (uma hora) e algoritmo HS256.

Fluxo implementado:

1. O usuário envia e-mail e senha para `POST /auth/sessions`.
2. A API normaliza o e-mail, localiza o usuário e verifica a senha com Argon2id.
3. Após autenticação válida, a API emite JWT com `sub` (ID do usuário) e `jti` (ID da sessão).
4. Uma sessão é registrada em `AuthSession` com data de expiração.
5. O `JwtAuthGuard` valida a assinatura, expiração e situação da sessão no PostgreSQL e carrega os dados atuais do usuário.
6. O `RolesGuard` verifica o perfil exigido pela rota.
7. O logout marca a sessão atual como revogada; tokens associados a sessões revogadas deixam de ser aceitos.

Para rotas protegidas, enviar:

```http
Authorization: Bearer <accessToken>
```

O cadastro e o login retornam `accessToken`, `tokenType`, `expiresIn` e os dados públicos do usuário. `passwordHash` nunca deve ser exposto.

## Base URL e endpoints

Base URL local:

```text
http://localhost:3000/api/v1
```

### Resumo das rotas implementadas

| Método   | Endpoint                              | Acesso                             | Finalidade                                                                               |
| -------- | ------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| `GET`    | `/` (sob o prefixo global)            | Público                            | Rota raiz de verificação básica da aplicação (`Hello World!`).                           |
| `GET`    | `/categories`                         | Público                            | Consultar categorias e rótulos.                                                          |
| `POST`   | `/users`                              | Público                            | Cadastrar solicitante e iniciar sessão.                                                  |
| `POST`   | `/auth/sessions`                      | Público                            | Login e emissão de JWT.                                                                  |
| `GET`    | `/auth/me`                            | Autenticado                        | Consultar o próprio perfil.                                                              |
| `DELETE` | `/auth/sessions/current`              | Autenticado                        | Revogar a sessão atual.                                                                  |
| `POST`   | `/occurrences`                        | `SOLICITANTE`                      | Criar ocorrência.                                                                        |
| `GET`    | `/occurrences`                        | `SOLICITANTE`                      | Listar ocorrências próprias, com filtros e paginação.                                    |
| `GET`    | `/occurrences/:id`                    | Conforme propriedade/perfil/estado | Consultar detalhes.                                                                      |
| `GET`    | `/occurrences/:id/history`            | Mesma autorização dos detalhes     | Consultar histórico cronológico.                                                         |
| `POST`   | `/occurrences/:id/assumption`         | `GESTOR`                           | Assumir ocorrência e definir prioridade.                                                 |
| `POST`   | `/occurrences/:id/cancellation`       | `GESTOR`                           | Cancelar durante triagem, se pendente e sem responsável.                                 |
| `PATCH`  | `/occurrences/:id/attendance`         | Gestor responsável atual           | Atualizar atendimento, transferir, registrar solução/observação ou concluir/cancelar.    |
| `POST`   | `/occurrences/:occurrenceId/comments` | Solicitante proprietário           | Adicionar comentário a ocorrência não finalizada.                                        |
| `POST`   | `/occurrences/:id/evaluation`         | Solicitante proprietário           | Avaliar uma ocorrência finalizada, uma única vez.                                        |
| `GET`    | `/admin/assignable-users`             | `GESTOR`                           | Consultar gestores disponíveis para transferência.                                       |
| `GET`    | `/admin/occurrences`                  | `GESTOR`                           | Consultar todas as ocorrências, com filtros e paginação.                                 |
| `GET`    | `/admin/occurrences/review`           | `GESTOR`                           | Consultar fila de triagem, com filtros e paginação.                                      |
| `GET`    | `/admin/occurrences/mine`             | `GESTOR`                           | Consultar atendimentos ativos atribuídos ao gestor autenticado, com filtros e paginação. |
| `GET`    | `/admin/occurrences/finished`         | `GESTOR`                           | Consultar ocorrências concluídas/canceladas, com filtros e paginação.                    |
| `GET`    | `/admin/occurrences/recent`           | `GESTOR`                           | Consultar as 2 ou 10 ocorrências mais recentes.                                          |
| `GET`    | `/admin/statistics`                   | `GESTOR`                           | Consultar indicadores administrativos.                                                   |

O prefixo `/api/v1` é configurado globalmente em `main.ts`; por isso, os caminhos da tabela são relativos à Base URL.

## Categorias

### Consultar categorias

`GET /api/v1/categories`

Rota pública, sem token. Retorna uma lista com `value` (valor enviado ao criar uma ocorrência) e `label` (texto para exibição na interface).

Exemplo de resposta:

```json
[
  { "value": "manutencao", "label": "Manutenção" },
  { "value": "limpeza", "label": "Limpeza" },
  { "value": "seguranca", "label": "Segurança" },
  { "value": "infraestrutura", "label": "Infraestrutura" },
  { "value": "hidraulica", "label": "Hidráulica" },
  { "value": "eletrica", "label": "Elétrica" },
  { "value": "outros", "label": "Outros" }
]
```

## Usuários e autenticação

### Cadastro de usuário

`POST /api/v1/users`

Exemplo:

```json
{
  "name": "Maria Silva",
  "email": "maria@example.com",
  "password": "Senha123",
  "confirmPassword": "Senha123"
}
```

Regras principais:

- nome entre 3 e 100 caracteres;
- e-mail válido, normalizado para minúsculas e sem espaços externos;
- senha com pelo menos 6 caracteres;
- confirmação igual à senha;
- e-mail único;
- perfil definido pelo servidor como `SOLICITANTE`.

O cadastro retorna os dados públicos do usuário e uma sessão JWT. Não é possível escolher `GESTOR` pelo cadastro público.

### Login

`POST /api/v1/auth/sessions`

```json
{
  "email": "maria@example.com",
  "password": "Senha123"
}
```

Resposta ilustrativa:

```json
{
  "accessToken": "<jwt>",
  "tokenType": "Bearer",
  "expiresIn": 3600,
  "user": {
    "id": 1,
    "name": "Maria Silva",
    "email": "maria@example.com",
    "role": "SOLICITANTE",
    "createdAt": "2026-12-20T00:42:06.470Z"
  }
}
```

### Consultar perfil autenticado

`GET /api/v1/auth/me`

Requer `Authorization: Bearer <accessToken>`. Retorna os dados públicos do usuário e da sessão autenticada.

### Logout

`DELETE /api/v1/auth/sessions/current`

Requer token válido. A sessão atual é marcada como revogada em `AuthSession`. Retorno: `204 No Content`.

## Ocorrências

### Criar uma ocorrência

`POST /api/v1/occurrences`

Requer token de `SOLICITANTE`.

Exemplo sem imagem:

```json
{
  "title": "Vazamento na cozinha",
  "description": "Existe um vazamento de água próximo à pia da cozinha.",
  "category": "hidraulica",
  "location": "Bloco 3 - Cozinha"
}
```

Regras principais:

- `title`: 5 a 200 caracteres;
- `description`: 10 a 2.000 caracteres;
- `category`: um dos valores retornados por `GET /categories`;
- `location`: texto obrigatório, até 200 caracteres;
- `photoDataUrl`: opcional, imagem JPEG, PNG ou WebP válida, entre 1 byte e 5 MiB após decodificação. Em base64 a imagem ocupa um terço a mais, então o corpo JSON aceita até cerca de 7,25 MB; acima disso a API retorna `413`;
- o autor é obtido da sessão autenticada;
- status inicial `analise_pendente`;
- prioridade e responsável inicialmente `null`;
- `evaluated` inicialmente `false` e `version` começa em `1`.

A criação e o evento inicial `occurrence_created` são gravados na mesma transação.

### Consultar ocorrências próprias

`GET /api/v1/occurrences`

Requer token de `SOLICITANTE`. O backend filtra por `createdById` igual ao usuário autenticado e retorna objeto paginado. Os parâmetros estão descritos em [Filtros e paginação](#filtros-e-paginação).

### Consultar detalhes

`GET /api/v1/occurrences/:id`

- `SOLICITANTE`: só pode consultar uma ocorrência própria.
- `GESTOR`: pode consultar ocorrência pendente sem responsável, atendimento ativo atribuído a si ou ocorrência finalizada.
- Um gestor não responsável não pode consultar como atendimento próprio uma ocorrência ativa atribuída a outro gestor.

Para solicitante que tenta consultar ocorrência de terceiro, o service retorna `404 Not Found`, evitando revelar a existência do registro.

### Consultar histórico

`GET /api/v1/occurrences/:id/history`

Aplica as mesmas regras de autorização dos detalhes. Retorna os eventos em ordem crescente de `timestamp`, com `id` crescente para desempate. Inclui eventos `comment_added`, `evaluated` e `observation_updated`.

## Atendimento administrativo

### Assumir uma ocorrência

`POST /api/v1/occurrences/:id/assumption`

Requer token de `GESTOR`.

Exemplo:

```json
{
  "priority": "alta"
}
```

Regras:

- a ocorrência precisa estar em `analise_pendente` e sem responsável;
- o gestor autenticado passa a ser o responsável; o cliente não envia o ID do responsável;
- a prioridade é definida e o status muda para `em_analise`;
- a versão é incrementada;
- são criados os eventos `priority_changed`, `assignee_assigned` e `status_changed` na mesma transação;
- a atualização condicional no banco impede que dois gestores assumam a mesma ocorrência.

Se a ocorrência não estiver mais disponível para assunção, a API retorna `409 Conflict`.

### Cancelar durante a triagem

`POST /api/v1/occurrences/:id/cancellation`

Requer token de `GESTOR`. **Qualquer gestor pode cancelar por esta rota**, porque a ocorrência ainda está pendente e não possui responsável.

Exemplo:

```json
{
  "cancellationReason": "Solicitação duplicada."
}
```

Regras:

- somente status `analise_pendente` com `responsableId: null`;
- motivo obrigatório, não vazio após `trim`, até 500 caracteres;
- status passa para `cancelado`;
- `finishedAt` é preenchido e `version` é incrementada;
- não define prioridade, responsável ou solução;
- registra evento `status_changed` com `previousStatus`, `newStatus` e `reason` nos metadados;
- atualização e histórico são realizados na mesma transação.

Como é um `POST` sem `@HttpCode` explícito, a resposta de sucesso padrão do NestJS é `201 Created`.

### Atualizar um atendimento

`PATCH /api/v1/occurrences/:id/attendance`

Requer token do **GESTOR atualmente responsável pela ocorrência**. Um gestor diferente recebe `403 Forbidden`.

Exemplo — iniciar o atendimento:

```json
{
  "version": 2,
  "status": "em_atendimento"
}
```

Exemplo — registrar solução e observação:

```json
{
  "version": 3,
  "solutionApplied": "Reparo da tubulação iniciado.",
  "observation": "Vistoria inicial realizada. Aguardando a peça de reposição."
}
```

Exemplo — transferir para outro gestor:

```json
{
  "version": 4,
  "responsable": 3
}
```

Exemplo — concluir:

```json
{
  "version": 5,
  "status": "concluido"
}
```

Os números de versão são ilustrativos. O cliente deve sempre enviar a versão atual retornada pela API.

Campos aceitos:

| Campo                | Obrigatório | Regra                                                                                                      |
| -------------------- | ----------- | ---------------------------------------------------------------------------------------------------------- |
| `version`            | Sim         | Versão conhecida pelo cliente; precisa corresponder à versão atual.                                        |
| `responsable`        | Não         | ID de outro usuário existente com perfil `GESTOR`; transfere a responsabilidade.                           |
| `priority`           | Não         | `baixa`, `media`, `alta` ou `critica`.                                                                     |
| `status`             | Não         | Somente transições permitidas.                                                                             |
| `solutionApplied`    | Não         | Texto de até 5.000 caracteres.                                                                             |
| `cancellationReason` | Condicional | Obrigatório ao mudar o status para `cancelado`; até 500 caracteres.                                        |
| `observation`        | Não         | Observação atual do atendimento, até 1.000 caracteres. String vazia após `trim` remove a observação atual. |

Transições permitidas:

| Status atual     | Próximos status permitidos      |
| ---------------- | ------------------------------- |
| `em_analise`     | `em_atendimento` ou `cancelado` |
| `em_atendimento` | `concluido` ou `cancelado`      |

Regras adicionais:

- somente o gestor responsável atual pode modificar o atendimento;
- o novo responsável precisa existir e ter perfil `GESTOR`;
- após transferência, o gestor anterior perde a permissão de alterar aquele atendimento;
- ocorrências finalizadas não podem ser modificadas;
- a solução não é obrigatória para concluir;
- alterações sem mudança efetiva não geram evento nem incrementam `version`;
- quando a ocorrência é finalizada, `finishedAt` recebe a data/hora da finalização;
- a atualização e os eventos correspondentes são gravados na mesma transação.

O controle otimista de concorrência utiliza `version` na atualização condicional. Se uma operação tiver alterado a ocorrência depois da leitura do cliente, a tentativa com versão antiga retorna `409 Conflict`.

Eventos gerados conforme a alteração: `priority_changed`, `assignee_changed`, `solution_updated`, `observation_updated` e/ou `status_changed`.

A resposta possui a forma geral:

```json
{
  "occurrence": {
    "id": 3,
    "status": "em_atendimento",
    "version": 4
  },
  "changed": true,
  "history": []
}
```

## Comentários e avaliações

### Adicionar comentário

`POST /api/v1/occurrences/:occurrenceId/comments`

Requer token de `SOLICITANTE` proprietário da ocorrência.

Exemplo:

```json
{
  "comment": "O vazamento ainda continua próximo à pia."
}
```

Regras:

- somente o solicitante que criou a ocorrência pode comentar;
- comentário obrigatório, de 1 a 1.000 caracteres após `trim`;
- não permite comentários em ocorrências `concluido` ou `cancelado`;
- o texto é registrado em `HistoryEvent.metadata.comment`;
- cria o evento `comment_added`, com snapshot do autor;
- o endpoint retorna `201 Created`.

Os comentários não são armazenados em tabela independente. Eles fazem parte da linha do tempo consultada em `GET /occurrences/:id/history`.

### Avaliar ocorrência

`POST /api/v1/occurrences/:id/evaluation`

Requer token de `SOLICITANTE` proprietário da ocorrência.

Exemplo:

```json
{
  "rating": 5,
  "comment": "O problema foi resolvido e o atendimento foi satisfatório."
}
```

Regras:

- somente o solicitante proprietário pode avaliar;
- a ocorrência precisa estar em `concluido` ou `cancelado`;
- `rating` é obrigatório, inteiro de 1 a 5;
- `comment` é opcional, até 1.000 caracteres;
- cada ocorrência pode ser avaliada uma única vez;
- atualiza `evaluated`, `rating` e `evaluationComment` na tabela `Occurrence`;
- incrementa `version`;
- registra o evento `evaluated` na mesma transação;
- retorna `200 OK` (o controller define `@HttpCode(HttpStatus.OK)`).

Uma segunda tentativa de avaliação retorna `409 Conflict`.

## Consultas administrativas e paginação

As rotas administrativas exigem token de `GESTOR`.

As listagens paginadas abaixo incluem `createdBy`, com o `id` e o `name` de quem abriu a ocorrência, para exibição na interface.

### Fila de triagem

`GET /api/v1/admin/occurrences/review`

Retorna ocorrências `analise_pendente` e sem responsável. Aceita filtros de prioridade, categoria, período, busca e paginação.

### Meus atendimentos

`GET /api/v1/admin/occurrences/mine`

Retorna ocorrências ativas (`em_analise` ou `em_atendimento`) atribuídas ao gestor autenticado. O ID do gestor é obtido do token, não de query string. Aceita filtros de status, prioridade, categoria, período, busca e paginação.

### Todas as ocorrências

`GET /api/v1/admin/occurrences`

Retorna ocorrências de todos os status, com filtros e paginação.

### Ocorrências finalizadas

`GET /api/v1/admin/occurrences/finished`

Retorna ocorrências `concluido` e `cancelado`. Aceita filtro opcional de status final, prioridade, categoria, período, busca e paginação. O período é calculado com base em `finishedAt`. A consulta também inclui os dados básicos do responsável para exibição e pesquisa por nome/ID.

### Ocorrências recentes

`GET /api/v1/admin/occurrences/recent?limit=2`

Retorna as ocorrências mais recentes, ordenadas por `createdAt` decrescente. O parâmetro `limit` aceita `2` ou `10` e, quando omitido, assume `10`. Essa rota retorna um array, não um objeto paginado.

### Gestores disponíveis para transferência

`GET /api/v1/admin/assignable-users`

Retorna usuários com perfil `GESTOR`, ordenados pelo nome. O backend valida novamente o perfil do usuário escolhido na transferência.

### Filtros e paginação

As listagens paginadas aceitam os seguintes parâmetros, quando aplicáveis à rota:

| Parâmetro  | Regra                                     |
| ---------- | ----------------------------------------- |
| `page`     | Número inteiro a partir de 1; padrão `1`. |
| `pageSize` | Número inteiro de 1 a 50; padrão `10`.    |
| `search`   | Texto de até 200 caracteres.              |
| `status`   | Status aceito pela rota.                  |
| `priority` | `baixa`, `media`, `alta` ou `critica`.    |
| `category` | Um dos valores de categoria disponíveis.  |
| `period`   | Número inteiro positivo de dias.          |

Os filtros são combinados. A busca é parcial e normaliza maiúsculas/minúsculas, acentos e espaços. Reconhece identificadores em formatos como `3`, `OCC-3`, `ocorrencia 3`, `chamado 3`, `protocolo 3` e `registro 3`. Nas ocorrências finalizadas, também considera nome e ID do responsável.

O período usa `createdAt` nas listagens comuns e `finishedAt` na listagem de finalizadas.

Exemplo:

```text
GET /api/v1/admin/occurrences?status=em_atendimento&priority=alta&category=hidraulica&page=1&pageSize=10
```

Formato de resposta paginada:

```json
{
  "items": [],
  "page": 1,
  "pageSize": 10,
  "total": 0,
  "totalPages": 1
}
```

**Nota de implementação:** no código atual, os filtros estruturais são aplicados pelo Prisma; a pesquisa textual é feita em memória, depois da consulta, e a paginação ocorre após a pesquisa. Isso preserva a busca sem acentos e por identificadores no conjunto retornado, mas pode consumir mais memória em bases grandes. A otimização futura é mover a pesquisa e a paginação para o PostgreSQL.

## Dashboard e estatísticas

`GET /api/v1/admin/statistics`

Requer token de `GESTOR`. Os indicadores são calculados por consultas agregadas do Prisma/PostgreSQL; não existe tabela de dashboard nem armazenamento duplicado de estatísticas.

Resposta:

```json
{
  "total": 3,
  "open": 1,
  "byStatus": {
    "analise_pendente": 0,
    "em_analise": 1,
    "em_atendimento": 0,
    "concluido": 1,
    "cancelado": 1
  },
  "byPriority": {
    "baixa": 0,
    "media": 0,
    "alta": 2,
    "critica": 0
  },
  "evaluated": 1,
  "completionRate": 33,
  "averageRating": "5.0"
}
```

Os números do exemplo são ilustrativos. Definições:

- `total`: total de ocorrências;
- `open`: pendentes + em análise (`analise_pendente` + `em_analise`);
- `byStatus`: quantidade em cada um dos cinco status, incluindo zeros;
- `byPriority`: quantidade em cada prioridade; ocorrências com prioridade `null` não entram na distribuição;
- `evaluated`: quantidade com `evaluated: true`;
- `completionRate`: `Math.round(concluidas / total * 100)`; retorna `0` quando `total` é zero;
- `averageRating`: média das notas existentes, como string com uma casa decimal; retorna `"0.0"` quando não há avaliações.

A taxa de conclusão utiliza todas as ocorrências no denominador, inclusive canceladas. O campo `open` não inclui `em_atendimento`, seguindo a fórmula definida para o indicador.

## Histórico e auditoria

O histórico é uma trilha de auditoria associada a cada ocorrência. Os eventos são inseridos durante operações de negócio e não possuem rotas de edição ou exclusão.

Tipos atuais:

| Tipo                  | Quando é registrado                                |
| --------------------- | -------------------------------------------------- |
| `occurrence_created`  | Criação da ocorrência.                             |
| `status_changed`      | Mudança de status, incluindo cancelamentos.        |
| `priority_changed`    | Alteração efetiva de prioridade.                   |
| `assignee_assigned`   | Primeira atribuição de gestor.                     |
| `assignee_changed`    | Transferência de responsabilidade.                 |
| `solution_updated`    | Alteração efetiva da solução aplicada.             |
| `observation_updated` | Alteração ou remoção da observação administrativa. |
| `comment_added`       | Inclusão de comentário do solicitante.             |
| `evaluated`           | Registro da avaliação do solicitante.              |

Cada evento contém autor, snapshot do nome e perfil, timestamp, descrição e metadados específicos. A resposta de histórico expõe o snapshot como `authorSnapshot`.

As operações críticas gravam alteração da ocorrência e evento correspondente na mesma transação Prisma. Uma mudança sem efeito não deve criar evento. O campo `version` é incrementado nas alterações efetivas previstas para controle otimista de concorrência.

## Respostas e erros HTTP

Os códigos mais utilizados pelas rotas e regras atuais:

| Código | Significado       | Exemplos                                                                                   |
| ------ | ----------------- | ------------------------------------------------------------------------------------------ |
| `200`  | OK                | Login, consultas, atualização de atendimento e avaliação.                                  |
| `201`  | Created           | Cadastro, criação de ocorrência, comentário e operações `POST` sem código sobrescrito.     |
| `204`  | No Content        | Logout.                                                                                    |
| `400`  | Bad Request       | DTO inválido, ID inválido, senha e confirmação diferentes ou motivo ausente.               |
| `401`  | Unauthorized      | Token ausente, inválido, expirado/revogado ou credenciais inválidas.                       |
| `403`  | Forbidden         | Usuário autenticado sem permissão ou gestor que não é responsável pelo atendimento.        |
| `404`  | Not Found         | Recurso inexistente; em alguns acessos de solicitante, também oculta recurso de terceiros. |
| `409`  | Conflict          | Ocorrência indisponível, transição inválida, avaliação duplicada ou versão desatualizada.  |
| `413`  | Payload Too Large | Corpo da requisição acima do limite de cerca de 7,25 MB.                                   |

O NestJS utiliza as exceções HTTP padrão. Um envelope de erro unificado com código de domínio e detalhes por campo ainda deve ser consolidado se for exigido pelo contrato final de integração.

## Configuração local

### Pré-requisitos

- Node.js 24;
- npm;
- Docker Desktop com Docker Compose;
- Git.

### Instalar dependências

Na raiz do projeto:

```bash
npm ci
```

### Configurar variáveis de ambiente

Copie `.env.example` para `.env` e ajuste os valores para o ambiente local. Não versione `.env` e não compartilhe segredos reais.

| Variável              | Finalidade                                                     |
| --------------------- | -------------------------------------------------------------- |
| `POSTGRES_USER`       | Usuário do PostgreSQL.                                         |
| `POSTGRES_PASSWORD`   | Senha do PostgreSQL.                                           |
| `POSTGRES_DB`         | Nome do banco.                                                 |
| `POSTGRES_PORT`       | Porta local publicada pelo Docker (padrão `5432`).             |
| `PORT`                | Porta da API (padrão `3000`).                                  |
| `JWT_SECRET`          | Segredo forte para assinar/verificar JWT.                      |
| `DATABASE_URL`        | Conexão usada pela aplicação no computador host (`localhost`). |
| `DATABASE_URL_DOCKER` | Conexão usada pelos containers (host `db`).                    |

Exemplo ilustrativo:

```env
POSTGRES_USER=resolve_ai
POSTGRES_PASSWORD=SUBSTITUA_POR_UMA_SENHA_FORTE
POSTGRES_DB=resolve_ai
POSTGRES_PORT=5432
PORT=3000
JWT_SECRET=SUBSTITUA_POR_UM_SEGREDO_ALEATORIO_FORTE
DATABASE_URL=postgresql://resolve_ai:SENHA@localhost:5432/resolve_ai?schema=public
DATABASE_URL_DOCKER=postgresql://resolve_ai:SENHA@db:5432/resolve_ai?schema=public
```

Substitua `SENHA` pela senha definida e faça o escape de caracteres especiais no URL quando necessário. Nunca use os valores ilustrativos em produção.

### Executar localmente

```bash
npm run start:dev
```

A API fica disponível em `http://localhost:3000/api/v1`.

## Execução com Docker

O Docker Compose possui três serviços:

| Serviço   | Responsabilidade                                          |
| --------- | --------------------------------------------------------- |
| `db`      | PostgreSQL 18.                                            |
| `migrate` | Executa `prisma migrate deploy` e encerra quando termina. |
| `api`     | Executa a aplicação NestJS compilada.                     |

Iniciar ou reconstruir:

```bash
docker compose up -d --build
```

Conferir estado:

```bash
docker compose ps -a
```

Ver logs:

```bash
docker compose logs --tail=100 api
docker compose logs --tail=100 db
```

O serviço `migrate` deve terminar com `Exited (0)` após aplicar as migrations. O banco e a API devem ficar `healthy` conforme os healthchecks do Compose.

> Evite `docker compose down -v` quando precisar preservar os dados: `-v` remove os volumes do Compose, incluindo o volume persistente do PostgreSQL.

## Prisma e migrations

O schema está em `prisma/schema.prisma`. O Prisma Client é gerado em `src/generated/prisma`; os arquivos gerados não devem ser editados manualmente.

Migrations atualmente presentes no repositório:

- `20261218015826_init` — estrutura inicial;
- `20261221003123_add_auth_sessions` — sessões de autenticação;
- `20261224204206_add_occurrence_attendance_fields` — campos e índices para atendimento;
- `20261226213036_add_occurrence_observation` — campo `observation` e evento `observation_updated`.

Comandos úteis:

```bash
# Formatar o schema
npx prisma format

# Validar o schema
npm run db:validate

# Gerar o Prisma Client
npm run db:generate

# Criar e aplicar migration em desenvolvimento
npm run db:migrate:dev -- --name nome_da_migration

# Aplicar migrations pendentes em ambiente de implantação
npm run db:migrate:deploy

# Conferir estado das migrations
npx prisma migrate status
```

Ao alterar `schema.prisma`, valide o schema, crie uma migration em desenvolvimento e gere novamente o Prisma Client. Em ambiente compartilhado/implantação, aplique migrations versionadas com `db:migrate:deploy`; não crie migrations independentes para a mesma alteração em cada máquina.

## Provisionamento de gestor

O cadastro público sempre cria `SOLICITANTE`. Para provisionar um gestor, o repositório contém o script `scripts/provision-gestor.ts`, executado pelo comando `npm run db:provision-gestor`.

O usuário precisa existir previamente. O script procura o e-mail informado e só altera o perfil quando `PROVISION_GESTOR_CONFIRM=YES` estiver definido. Ele utiliza a `DATABASE_URL` do ambiente atual; confira cuidadosamente essa variável antes de executar.

Exemplo no PowerShell:

```powershell
$env:GESTOR_EMAIL = "gestor@example.com"
$env:PROVISION_GESTOR_CONFIRM = "YES"
npm run db:provision-gestor
```

Exemplo em bash:

```bash
GESTOR_EMAIL="gestor@example.com" PROVISION_GESTOR_CONFIRM="YES" npm run db:provision-gestor
```

Esse procedimento é administrativo e não deve ser exposto como rota pública.

## Testes automatizados

O projeto utiliza Vitest. Scripts disponíveis:

```bash
# Executar testes unitários
npm test

# Executar em modo watch
npm run test:watch

# Executar com cobertura
npm run test:cov

# Executar testes e2e
npm run test:e2e

# Compilar o projeto
npm run build

# Executar lint
npm run lint
```

### Testes unitários existentes

Os testes unitários ficam próximos aos módulos em `src/`:

| Arquivo                                               | Quantidade | Cobertura principal                                                                                       |
| ----------------------------------------------------- | ---------: | --------------------------------------------------------------------------------------------------------- |
| `src/app.controller.spec.ts`                          |          1 | Resposta do controller raiz.                                                                              |
| `src/modules/dashboard/dashboard.service.spec.ts`     |          2 | Cálculo dos indicadores e cenário sem ocorrências.                                                        |
| `src/modules/evaluations/evaluations.service.spec.ts` |          4 | Avaliação válida, propriedade, status ativo e avaliação duplicada.                                        |
| `src/modules/comments/comments.service.spec.ts`       |          5 | Comentário válido, perfil, propriedade, ocorrência finalizada e inexistente.                              |
| `src/modules/occurrences/occurrences.service.spec.ts` |          8 | Autorização do responsável, versão antiga, transição inválida, ausência de mudança e conflitos simulados. |
| `src/utils/body-parser.util.spec.ts`                  |          4 | Envio de foto acima do limite padrão, próxima de 5 MiB, acima de 5 MiB e corpo grande demais.             |
| **Total reportado**                                   |     **24** | **6 arquivos de teste.**                                                                                  |

Os testes de services utilizam mocks do Prisma. Eles verificam o comportamento do código e o tratamento de conflitos simulados, mas não substituem uma execução concorrente contra PostgreSQL real.

### Teste e2e existente

O arquivo `test/app.e2e-spec.ts` possui 1 teste e2e da rota raiz (`GET /`) na aplicação de teste criada diretamente pelo `TestingModule`. Esse teste não executa o bootstrap de `main.ts`, portanto não aplica o prefixo global `/api/v1`; na execução normal da API, a rota raiz fica disponível em `GET /api/v1/`. A configuração e o comando e2e existem, mas ainda não há cobertura e2e completa de autenticação, autorização e fluxos de ocorrência.

### Validações reportadas durante o desenvolvimento

Em 26/12/2026, foram reportados:

- `npm run build`: concluído sem erros;
- `npm test`: 20 testes aprovados em 5 arquivos;
- `npm run test:e2e`: 1 teste aprovado.

Esses resultados representam a execução informada durante o desenvolvimento. Reexecute os comandos após atualizar ou clonar o repositório para validar o ambiente local.

## Estado atual e próximas etapas

### Implementado no código atual

- autenticação JWT, cadastro, consulta do perfil e logout com revogação de sessão;
- perfis `SOLICITANTE` e `GESTOR`, com provisionamento administrativo de gestor;
- consulta pública de categorias;
- criação e consulta de ocorrências próprias;
- consulta de detalhes e histórico com regras de acesso;
- fila de triagem e consulta de atendimentos do gestor;
- assunção, cancelamento durante triagem e atendimento administrativo;
- transferência de responsável, prioridade, transições de status, solução e observação;
- controle otimista de concorrência por `version`;
- comentários e avaliações;
- consultas administrativas gerais, finalizadas e recentes;
- filtros e paginação nas listagens aplicáveis;
- indicadores do dashboard;
- eventos de histórico e snapshots de auditoria;
- Docker, PostgreSQL, Prisma e migrations versionadas.

### Próximas etapas / pontos a concluir

1. Criar testes de integração com um PostgreSQL de teste separado, sem utilizar o banco de desenvolvimento.
2. Validar transações e rollback reais: alteração da ocorrência e criação do evento devem ser confirmadas ou revertidas juntas.
3. Testar concorrência real no PostgreSQL para assunção, atualização de atendimento e avaliação duplicada.
4. Ampliar testes e2e para cadastro/login, Guards, permissões, comentários, avaliações, listagens e dashboard.
5. Rever a estratégia de busca/paginação para mover a busca textual ao PostgreSQL quando o volume de dados justificar, evitando carregar todo o conjunto filtrado na memória.
6. Implementar o fluxo de anexos/arquivos se o contrato do frontend exigir upload separado; atualmente a imagem é recebida como `photoDataUrl` na criação da ocorrência.
7. Consolidar Swagger/OpenAPI e o contrato final com as equipes Web e Mobile.
8. Revisar o formato padronizado de erros, logs, lint e segurança antes da entrega.
9. Atualizar este README sempre que rotas, DTOs, regras ou migrations forem alteradas.

## Regras para integração com Web/Mobile

- O frontend não escolhe `createdById`, `authorId` ou perfil privilegiado.
- O backend identifica o usuário pela sessão JWT ativa.
- O cadastro público sempre cria `SOLICITANTE`.
- `GET /categories` é público; as operações de criação continuam protegidas.
- O solicitante só pode consultar, comentar e avaliar as próprias ocorrências, respeitando o status.
- Qualquer gestor pode cancelar uma ocorrência pendente sem responsável durante a triagem.
- Apenas o gestor responsável atual pode modificar o atendimento; após transferência, o gestor anterior perde essa permissão.
- Ocorrências finalizadas não podem receber novas alterações de atendimento nem comentários; o solicitante proprietário ainda pode avaliá-las uma única vez.
- Operações que alteram uma ocorrência e seu histórico correspondente devem ocorrer na mesma transação.
- O cliente deve enviar a versão atual da ocorrência em `PATCH /attendance`; conflitos retornam `409`.
- `finishedAt` é preenchido quando a ocorrência passa para `concluido` ou `cancelado`.
- Datas são retornadas em formato ISO 8601.
- IDs de ocorrência são numéricos; `OCC-{id}` é um código de exibição/pesquisa, não uma chave diferente no banco.
- Os valores de categoria, prioridade e status devem respeitar os valores documentados nesta API.

---

**Projeto:** Resolve Aí — API Backend  
**Prefixo da API:** `/api/v1`  
**Banco de dados:** PostgreSQL 18  
**ORM:** Prisma 7.10.1  
**Arquitetura:** Monólito modular NestJS
