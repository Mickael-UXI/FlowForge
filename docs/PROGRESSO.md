# Progresso e verificação

Verificações feitas em 31/12/2026 (UTC) com Node 22, pnpm 10.28, PostgreSQL 16, Redis e Chromium, só com
dados sintéticos.

## Resultado das verificações

Sequência completa do CI executada em um clone novo, sem `.env` e com banco vazio:

| Comando | Resultado |
| --- | --- |
| `pnpm install --frozen-lockfile` | concluído |
| `pnpm lint` e `pnpm typecheck` | sem erros |
| `pnpm test` | 172 testes de unidade aprovados |
| `pnpm conferir` | 18 de 18 cenários |
| `pnpm test:integration` | 73 aprovados |
| `pnpm setup:local` e `pnpm build` | concluídos |
| `pnpm start` + `pnpm smoke` | site, API e uma execução pelo worker compilado |
| `pnpm test:e2e` | 21 aprovados |
| `pnpm demo` | todas as conferências aprovadas |

Separadamente, `infra/docker-compose.yml` subiu PostgreSQL e Redis saudáveis, criou o banco de testes e,
contra eles, passaram `setup:local`, os testes de integração, o build e o `smoke`.

## Critérios de aceitação

"Atendido" significa que há um teste automático ou uma execução real que o demonstra, no ambiente local.

| # | Critério | Situação | Evidência |
| --- | --- | --- | --- |
| T01 | Instalação, conta, sessão e workspace isolado | Atendido | Clone limpo; `api.int` (workspace privado com conexão de demonstração). |
| T02 | Arrastar, ligar, mover, desfazer, refazer, reabrir | Atendido | `e2e/editor`. |
| T03 | Ciclo, bloco solto e porta errada com erro preciso | Atendido | `engine/graph`, `api.int`, `runtime/triggers`, `e2e/editor`. |
| T04 | Copiar e exportar modelo sem dados privados | Atendido | `api.int`, `engine/portability`. |
| T05 | 49999 segue como normal, sem API | Atendido | `runtime/execution`, `pnpm demo`. |
| T06 | 503 e 200: espera de 1 s, duas tentativas, um registro | Atendido | `runtime/execution`, `pnpm demo`. |
| T07 | 503 três vezes (3 tentativas) e 422 (1 tentativa) | Atendido | `runtime/execution`, `pnpm demo`. |
| T08 | Reentrega e origem inválida | Atendido | `runtime/triggers`, `api.int`, `pnpm demo`. |
| T09 | Publicar v2 durante execução da v1 | Atendido | `runtime/triggers`, `api.int`. |
| T10 | Zero, falso, nulo e campo ausente | Atendido | `runtime/execution`, `engine/conditions`. |
| T11 | "Escolher caso": só a saída escolhida ou a padrão | Atendido | Três cenários de `origem-contatos` no executor real (T21). |
| T12 | Dois agendadores, um disparo | Atendido | `runtime/triggers`. |
| T13 | Fuso, pausa e retomada | Atendido | `runtime/triggers`, `engine/schedule`. |
| T14 | Reinício do worker durante uma espera | Atendido | `runtime/execution`; reinício do processo real no meio da espera, com um único registro. |
| T15 | Cancelar durante a espera de nova tentativa | Atendido | `runtime/execution`. |
| T16 | Resposta perdida e reconciliação | Atendido | `runtime/execution` (consulta só existe na API de demonstração). |
| T17 | Histórico reconecta pelo cursor | Atendido | `api.int`; fluxo de eventos recebido através do proxy da aplicação web. |
| T18 | Troca de workspace e acesso revogado | Atendido | `api.int`, `e2e/layout`. |
| T19 | Substituir e revogar credencial | Atendido | `api.int`, `runtime/execution`. |
| T20 | Duas abas em conflito | Atendido | `api.int`, `e2e/editor`. |
| T21 | Oito modelos e 18 entradas no executor real | Atendido | `runtime/execution`. |
| T22 | Fila interrompida depois de gravar | Atendido | `runtime/execution`. |
| T23 | Celular e somente teclado | Atendido | `e2e/mobile` e `e2e/layout`, no Chromium com tela de 360 px; sem aparelho físico. |
| T24 | Instalar, compilar e demonstrar em ambiente limpo | Atendido | Tabela acima. |

O kit de oito modelos, `cenarios.json` e `conferir.mjs` foi escrito junto com o projeto.

## Defeitos encontrados na verificação e corrigidos

- O limite de login podia ser contornado forjando `X-Forwarded-For`.
- A API e o worker compilados não iniciavam (build interrompido e dependências não declaradas).
- A lista de modelos ignorava o cursor de paginação.
- Ações do editor ficavam cortadas em 360 e 768 px, e o histórico empurrava o desenho para fora da tela.
- Problemas já corrigidos continuavam na lista "Problemas".
- A comparação mostrava "Igual" para blocos com resultados diferentes.
- "Tema" e "Sair" ficavam invisíveis no tema claro do sistema.
- Botões e campos usavam a fonte padrão do navegador.
- Teclas digitadas logo após o atalho `/` podiam cair fora da busca.

A revisão técnica posterior corrigiu mais sete ocorrências, entre elas três de perda ou conflito de rascunho no
editor. Estão registradas, com a matriz dos 40 critérios e as medições, em
[REVISAO-FLOWFORGE.md](REVISAO-FLOWFORGE.md).

## Pendente ou não verificado

- Chamadas a APIs externas reais e envio de e-mail por SMTP.
- Implantação em servidor: hospedagem, TLS, proxy reverso, backup e monitoramento.
- Versões mais novas das *actions* do CI (o workflow usa as tags `v4`).
- Outros navegadores além do Chromium e leitores de tela.

## Próxima ação verificável

Aplicar o novo desenho da interface e repetir os testes de navegador e as medições de tela (B01, B02 e B07).
